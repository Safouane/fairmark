import { buildQuestionFile, imagesOf, questionDedupKey, type ExportEntry, type ImportQuestion } from '@fairmark/core/exchange';
import { newId } from '@fairmark/core/ids';
import { canonicalize } from '@fairmark/core/log';
import { mediaIdsInHtml } from '@fairmark/core/media';
import { ExamConfig, Question, type Lang, type QuestionPayload } from '@fairmark/core/schema';
import { htmlToText } from '@fairmark/core/text';
import type { Store } from '../store.ts';
import { RepoError } from './banks.ts';
import { flattenObjectives, listCurriculum } from './curriculum.ts';
import { getMediaDataUrl } from './media.ts';

/** Dedup key → an existing question (the first one found), over every bank. */
export async function questionDedupIndex(db: Store): Promise<Map<string, { id: string; bankId: string }>> {
  const rows = await db.select<{ id: string; bank_id: string; stem_html: string; payload: string }>(
    `SELECT q.id, q.bank_id, q.stem_html, q.payload FROM questions q JOIN banks b ON b.id = q.bank_id
      WHERE q.deleted_at IS NULL AND b.deleted_at IS NULL ORDER BY q.created_at`,
  );
  const index = new Map<string, { id: string; bankId: string }>();
  for (const r of rows) {
    const key = questionDedupKey(r.stem_html, JSON.parse(r.payload) as QuestionPayload);
    if (!index.has(key)) index.set(key, { id: r.id, bankId: r.bank_id });
  }
  return index;
}

/** Objective code (case-insensitive) → curriculum node id. */
export async function objectiveCodeIndex(db: Store): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const o of flattenObjectives(await listCurriculum(db))) if (o.code) out.set(o.code.trim().toLowerCase(), o.id);
  return out;
}

export type ExamEntry = { kind: 'new'; index: number } | { kind: 'existing'; questionId: string };

export interface QuestionFileImportInput {
  /** An existing bank, or the name of a bank to create. */
  bank: { id: string } | { name: string };
  /** The questions the teacher kept, already checked by the converter, in file order. */
  questions: ImportQuestion[];
  /** Optional draft exam: imported questions (by position in `questions`) and existing ones (duplicates), in file order. */
  exam?: { title: string; durationMin?: number | null; lang?: Lang; items: ExamEntry[] } | null;
  source: { name: string; sha256: string };
  /** What the teacher left out, for the log. */
  skipped: { errors: number; duplicates: number; unticked: number };
}

export interface QuestionFileImportResult {
  bankId: string;
  questionIds: string[];
  examId: string | null;
}

/**
 * Imports a question file in one transaction: everything or nothing. Pictures must already be
 * stored (putMedia) because a question may only show images the database has.
 */
export async function importQuestionFile(db: Store, input: QuestionFileImportInput): Promise<QuestionFileImportResult> {
  const now = new Date().toISOString();
  const checked = input.questions.map((q, i) => {
    const parsed = Question.safeParse({ ...q, id: newId() });
    if (!parsed.success) throw new RepoError('invalid', `question ${i + 1}: ${parsed.error.issues.map((x) => `${x.path.join('.')}: ${x.message}`).join('; ')}`);
    return parsed.data;
  });
  if (checked.length === 0 && !input.exam?.items.length) throw new RepoError('invalid', 'Nothing to import', 'import.err.nothing');

  return db.write(async (tx) => {
    let bankId: string;
    if ('id' in input.bank) {
      const [b] = await db.select<{ id: string }>('SELECT id FROM banks WHERE id = ? AND deleted_at IS NULL', [input.bank.id]);
      if (!b) throw new RepoError('not_found', 'Bank not found', 'err.notFound');
      bankId = b.id;
    } else {
      const name = input.bank.name.replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!name) throw new RepoError('invalid', 'A bank needs a name', 'err.titleRequired');
      bankId = newId();
      tx.exec('INSERT INTO banks (id, name, created_at) VALUES (?, ?, ?)', [bankId, name, now]);
      tx.log({ kind: 'bank.created', entity: `bank:${bankId}`, payload: { name }, evidence: [] });
    }

    const media = [...new Set(checked.flatMap((q) => mediaIdsInHtml(q.stemHtml)))];
    if (media.length) {
      const [found] = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM media WHERE sha256 IN (SELECT value FROM json_each(?))', [JSON.stringify(media)]);
      if (Number(found?.n) !== media.length) throw new RepoError('invalid', 'A question references an image that is not stored', 'err.imageMissing');
    }
    const objectiveIds = [...new Set(checked.flatMap((q) => q.objectiveIds))];
    if (objectiveIds.length) {
      const [found] = await db.select<{ n: number }>("SELECT COUNT(*) AS n FROM curriculum_nodes WHERE kind = 'objective' AND id IN (SELECT value FROM json_each(?))", [JSON.stringify(objectiveIds)]);
      if (Number(found?.n) !== objectiveIds.length) throw new RepoError('invalid', 'Unknown objective', 'err.notFound');
    }

    for (const q of checked) {
      tx.exec(
        `INSERT INTO questions (id, bank_id, type, stem_html, stem_text, payload, points, difficulty, model_answer, rubric, revision, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [q.id, bankId, q.payload.type, q.stemHtml, htmlToText(q.stemHtml), canonicalize(q.payload), q.points, q.difficulty, q.modelAnswer ?? null, q.rubric ? canonicalize(q.rubric) : null, now, now],
      );
      for (const nodeId of new Set(q.objectiveIds)) tx.exec('INSERT INTO question_objectives (question_id, node_id) VALUES (?, ?)', [q.id, nodeId]);
    }

    let examId: string | null = null;
    if (input.exam && input.exam.items.length) {
      const title = input.exam.title.replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!title) throw new RepoError('invalid', 'An exam needs a title', 'err.titleRequired');
      const existing = input.exam.items.filter((e) => e.kind === 'existing').map((e) => (e as { questionId: string }).questionId);
      if (existing.length) {
        const [found] = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM questions WHERE deleted_at IS NULL AND id IN (SELECT value FROM json_each(?))', [JSON.stringify([...new Set(existing)])]);
        if (Number(found?.n) !== new Set(existing).size) throw new RepoError('invalid', 'The exam refers to a deleted question', 'err.examMissingQuestion');
      }
      const ids = input.exam.items.map((e) => {
        if (e.kind === 'existing') return e.questionId;
        const q = checked[e.index];
        if (!q) throw new RepoError('invalid', 'The exam refers to a question that is not imported');
        return q.id;
      });
      const unique = [...new Set(ids)];
      const config = ExamConfig.parse({ ...(input.exam.durationMin ? { durationMin: input.exam.durationMin } : {}), ...(input.exam.lang ? { lang: input.exam.lang } : {}) });
      examId = newId();
      tx.exec('INSERT INTO exams (id, title, settings, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [examId, title, JSON.stringify(config), 'draft', now, now]);
      unique.forEach((qid, i) => tx.exec('INSERT INTO exam_items (exam_id, position, question_id, points_override) VALUES (?, ?, ?, NULL)', [examId, i + 1, qid]));
      tx.log({ kind: 'exam.created', entity: `exam:${examId}`, payload: { title, fromFile: input.source.name }, evidence: [] });
      tx.log({ kind: 'exam.items_changed', entity: `exam:${examId}`, payload: { count: unique.length, questionIds: unique }, evidence: [] });
    }

    tx.log({
      kind: 'questions.imported',
      entity: `bank:${bankId}`,
      payload: {
        file: input.source.name,
        questions: checked.length,
        skippedErrors: input.skipped.errors,
        skippedDuplicates: input.skipped.duplicates,
        skippedUnticked: input.skipped.unticked,
        examId,
      },
      evidence: [input.source.sha256],
    });
    return { bankId, questionIds: checked.map((q) => q.id), examId };
  });
}

/** One bank as a lossless question file (pictures embedded, objectives as codes). */
export async function exportBankFile(db: Store, bankId: string, language: Lang): Promise<{ file: Record<string, unknown>; bankName: string; count: number }> {
  const [bank] = await db.select<{ name: string }>('SELECT name FROM banks WHERE id = ? AND deleted_at IS NULL', [bankId]);
  if (!bank) throw new RepoError('not_found', 'Bank not found', 'err.notFound');
  const rows = await db.select<{ id: string; stem_html: string; payload: string; points: number; difficulty: string; model_answer: string | null; rubric: string | null }>(
    'SELECT id, stem_html, payload, points, difficulty, model_answer, rubric FROM questions WHERE bank_id = ? AND deleted_at IS NULL ORDER BY created_at, id',
    [bankId],
  );
  const links = await db.select<{ question_id: string; code: string | null }>(
    `SELECT qo.question_id, n.code FROM question_objectives qo JOIN curriculum_nodes n ON n.id = qo.node_id
      WHERE qo.question_id IN (SELECT id FROM questions WHERE bank_id = ? AND deleted_at IS NULL)`,
    [bankId],
  );
  const codes = new Map<string, string[]>();
  for (const l of links) if (l.code) codes.set(l.question_id, [...(codes.get(l.question_id) ?? []), l.code]);
  const entries: ExportEntry[] = rows.map((r) => ({
    question: {
      stemHtml: r.stem_html,
      points: Number(r.points),
      difficulty: r.difficulty as 'EASY' | 'MEDIUM' | 'HARD',
      payload: JSON.parse(r.payload) as QuestionPayload,
      ...(r.model_answer ? { modelAnswer: r.model_answer } : {}),
      ...(r.rubric ? { rubric: JSON.parse(r.rubric) } : {}),
      objectiveIds: [],
    },
    objectiveCodes: (codes.get(r.id) ?? []).sort(),
  }));
  const images: Record<string, string> = {};
  for (const sha of imagesOf(entries)) {
    const url = await getMediaDataUrl(db, sha);
    if (url) images[sha] = url;
  }
  return { file: buildQuestionFile({ bank: bank.name, language, entries, images }), bankName: bank.name, count: entries.length };
}
