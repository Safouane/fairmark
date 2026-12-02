import { buildQuestionFile, canPlace, imagesOf, questionDedupKey, type ExamRef, type ExportEntry, type ImportQuestion, type NodeKind, type PlannedNode, type PlannedRename } from '@fairmark/core/exchange';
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

export type ExamEntry = ExamRef;

/** One draft exam to create: imported questions (by position in `questions`) and existing ones (duplicates), in order. */
export interface ImportExam {
  title: string;
  durationMin?: number | null;
  lang?: Lang;
  /** Parallel papers of one test share a series (A/B…). */
  series?: string | null;
  items: (ExamEntry & { pointsOverride?: number | null })[];
}

export interface QuestionFileImportInput {
  /** An existing bank, or the name of a bank to create: where questions without their own bank go. */
  bank: { id: string } | { name: string };
  /**
   * Files holding several banks: the bank name of each question (same order as `questions`),
   * null for "the default bank above". An existing bank with that name (any letter case) is used,
   * otherwise it is created.
   */
  bankNames?: (string | null)[];
  /** The questions the teacher kept, already checked by the converter, in file order. */
  questions: ImportQuestion[];
  /** Optional draft exam (the legacy `exam` block of a file). */
  exam?: ImportExam | null;
  /** Further draft exams (the `exams` of a file), created after `exam`. */
  exams?: ImportExam[];
  /**
   * Curriculum from the file, planned by `planCurriculum` (node ids allocated up front).
   * `rename` holds only the title updates the teacher ticked.
   */
  curriculum?: { create: PlannedNode[]; rename: PlannedRename[] } | null;
  source: { name: string; sha256: string };
  /** What the teacher left out, for the log. */
  skipped: { errors: number; duplicates: number; unticked: number };
}

export interface QuestionFileImportResult {
  /** The bank most questions went to (for opening it afterwards). */
  bankId: string;
  /** Banks created by this import, by name. */
  createdBanks: string[];
  questionIds: string[];
  /** The first exam created (kept for callers that create only one). */
  examId: string | null;
  examIds: string[];
  /** Exams not created because one with the same title and series already exists. */
  skippedExams: { title: string; series: string | null; existingId: string }[];
  curriculum: { created: number; renamed: number };
}

const oneLine = (s: string, max: number) => s.replace(/\s+/g, ' ').trim().slice(0, max);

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
  const exams = [...(input.exam ? [input.exam] : []), ...(input.exams ?? [])].filter((e) => e.items.length);
  const create = input.curriculum?.create ?? [];
  const rename = input.curriculum?.rename ?? [];
  if (checked.length === 0 && !exams.length && !create.length && !rename.length) throw new RepoError('invalid', 'Nothing to import', 'import.err.nothing');

  return db.write(async (tx) => {
    // ── Curriculum first: questions and exams may refer to the new objectives.
    // Statements are queued until commit, so nodes created here are checked against the plan itself.
    const planned = new Map<string, NodeKind>();
    let renamed = 0;
    if (create.length || rename.length) {
      const codes = create.map((n) => n.code.trim().toLowerCase());
      if (new Set(codes).size !== codes.length) throw new RepoError('invalid', 'A curriculum code appears twice in the file', 'import.err.curriculum');
      const taken = await db.select<{ code: string }>('SELECT code FROM curriculum_nodes WHERE lower(trim(code)) IN (SELECT value FROM json_each(?))', [JSON.stringify(codes)]);
      if (taken.length) throw new RepoError('invalid', `Curriculum code already exists: ${taken.map((t) => t.code).join(', ')}`, 'import.err.curriculum');
      const parentIds = [...new Set(create.map((n) => n.parentId).filter((p): p is string => !!p))];
      const known = new Map(
        (await db.select<{ id: string; kind: NodeKind }>('SELECT id, kind FROM curriculum_nodes WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(parentIds)])).map((r) => [r.id, r.kind]),
      );
      for (const n of create) {
        const title = oneLine(n.title, 200);
        if (!title || !n.code.trim()) throw new RepoError('invalid', 'A curriculum node needs a code and a title', 'import.err.curriculum');
        const parentKind = n.parentId ? (planned.get(n.parentId) ?? known.get(n.parentId) ?? null) : null;
        if (n.parentId && !parentKind) throw new RepoError('invalid', `Parent of ${n.code} not found`, 'import.err.curriculum');
        if (!canPlace(n.kind, parentKind)) throw new RepoError('invalid', `A ${n.kind} cannot be placed under ${parentKind ?? 'the root'}`, 'err.invalidParent');
        tx.exec('INSERT INTO curriculum_nodes (id, parent_id, kind, code, title, position) VALUES (?, ?, ?, ?, ?, ?)', [n.id, n.parentId, n.kind, n.code.trim(), title, n.position]);
        tx.log({ kind: 'curriculum.node_created', entity: `curriculum_node:${n.id}`, payload: { parentId: n.parentId, kind: n.kind, code: n.code.trim(), title, fromFile: input.source.name }, evidence: [] });
        planned.set(n.id, n.kind);
      }
      for (const r of rename) {
        const to = oneLine(r.to, 200);
        const [row] = await db.select<{ title: string; code: string | null }>('SELECT title, code FROM curriculum_nodes WHERE id = ?', [r.id]);
        if (!row) throw new RepoError('not_found', 'Curriculum node not found', 'err.notFound');
        if (!to || row.title === to) continue;
        tx.exec('UPDATE curriculum_nodes SET title = ? WHERE id = ?', [to, r.id]);
        renamed++;
        tx.log({ kind: 'curriculum.node_updated', entity: `curriculum_node:${r.id}`, payload: { from: { title: row.title, code: row.code }, to: { title: to, code: row.code }, fromFile: input.source.name }, evidence: [] });
      }
    }

    // ── Banks. Banks created here are remembered by name.
    const byName = new Map<string, string>();
    const createdBanks: string[] = [];
    const bankNamed = async (raw: string): Promise<string> => {
      const name = raw.replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!name) throw new RepoError('invalid', 'A bank needs a name', 'err.titleRequired');
      const key = name.toLowerCase();
      const known = byName.get(key);
      if (known) return known;
      const [b] = await db.select<{ id: string }>('SELECT id FROM banks WHERE lower(name) = lower(?) AND deleted_at IS NULL ORDER BY created_at LIMIT 1', [name]);
      let id = b?.id;
      if (!id) {
        id = newId();
        tx.exec('INSERT INTO banks (id, name, created_at) VALUES (?, ?, ?)', [id, name, now]);
        tx.log({ kind: 'bank.created', entity: `bank:${id}`, payload: { name }, evidence: [] });
        createdBanks.push(name);
      }
      byName.set(key, id);
      return id;
    };
    let defaultId: string | null = null;
    const defaultBank = async (): Promise<string> => {
      if (defaultId) return defaultId;
      if ('id' in input.bank) {
        const [b] = await db.select<{ id: string }>('SELECT id FROM banks WHERE id = ? AND deleted_at IS NULL', [input.bank.id]);
        if (!b) throw new RepoError('not_found', 'Bank not found', 'err.notFound');
        defaultId = b.id;
      } else defaultId = await bankNamed(input.bank.name);
      return defaultId;
    };
    const bankIds: string[] = [];
    for (let i = 0; i < checked.length; i++) {
      const named = input.bankNames?.[i];
      bankIds.push(named ? await bankNamed(named) : await defaultBank());
    }
    if (checked.length === 0 && exams.length) await defaultBank();
    const perBank = new Map<string, number>();
    for (const id of bankIds) perBank.set(id, (perBank.get(id) ?? 0) + 1);
    const bankId = [...perBank].sort((a, b) => b[1] - a[1])[0]?.[0] ?? (exams.length || 'id' in input.bank ? await defaultBank() : '');

    // ── Questions.
    const media = [...new Set(checked.flatMap((q) => mediaIdsInHtml(q.stemHtml)))];
    if (media.length) {
      const [found] = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM media WHERE sha256 IN (SELECT value FROM json_each(?))', [JSON.stringify(media)]);
      if (Number(found?.n) !== media.length) throw new RepoError('invalid', 'A question references an image that is not stored', 'err.imageMissing');
    }
    const objectiveIds = [...new Set(checked.flatMap((q) => q.objectiveIds))];
    const fromPlan = objectiveIds.filter((id) => planned.get(id) === 'objective');
    const stored = objectiveIds.filter((id) => !planned.has(id));
    if (stored.length) {
      const [found] = await db.select<{ n: number }>("SELECT COUNT(*) AS n FROM curriculum_nodes WHERE kind = 'objective' AND id IN (SELECT value FROM json_each(?))", [JSON.stringify(stored)]);
      if (Number(found?.n) !== stored.length) throw new RepoError('invalid', 'Unknown objective', 'err.notFound');
    }
    if (fromPlan.length + stored.length !== objectiveIds.length) throw new RepoError('invalid', 'A question is linked to a curriculum node that is not an objective', 'err.notFound');

    for (const [k, q] of checked.entries()) {
      const bankId = bankIds[k]!;
      tx.exec(
        `INSERT INTO questions (id, bank_id, type, stem_html, stem_text, payload, points, difficulty, model_answer, rubric, revision, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [q.id, bankId, q.payload.type, q.stemHtml, htmlToText(q.stemHtml), canonicalize(q.payload), q.points, q.difficulty, q.modelAnswer ?? null, q.rubric ? canonicalize(q.rubric) : null, now, now],
      );
      for (const nodeId of new Set(q.objectiveIds)) tx.exec('INSERT INTO question_objectives (question_id, node_id) VALUES (?, ?)', [q.id, nodeId]);
    }

    // ── Draft exams, one per entry. One with the same title and series as an exam already here is not made again.
    const examIds: string[] = [];
    const skippedExams: QuestionFileImportResult['skippedExams'] = [];
    if (exams.length) {
      const existing = [...new Set(exams.flatMap((e) => e.items.filter((x) => x.kind === 'existing').map((x) => (x as { questionId: string }).questionId)))];
      const existingPoints = new Map(
        (await db.select<{ id: string; points: number }>('SELECT id, points FROM questions WHERE deleted_at IS NULL AND id IN (SELECT value FROM json_each(?))', [JSON.stringify(existing)])).map((r) => [r.id, Number(r.points)]),
      );
      if (existingPoints.size !== existing.length) throw new RepoError('invalid', 'The exam refers to a deleted question', 'err.examMissingQuestion');
      const present = await db.select<{ id: string; title: string; series: string | null }>(
        "SELECT id, title, json_extract(settings, '$.series') AS series FROM exams WHERE status != 'archived'",
      );
      const sameKey = (title: string, series: string | null) => `${title.toLowerCase()}\u0000${(series ?? '').toLowerCase()}`;
      const seen = new Map(present.map((p) => [sameKey(p.title, p.series || null), p.id]));

      for (const exam of exams) {
        const title = oneLine(exam.title, 200);
        if (!title) throw new RepoError('invalid', 'An exam needs a title', 'err.titleRequired');
        const series = exam.series ? oneLine(exam.series, 64) || null : null;
        const items = exam.items.map((e) => {
          let qid: string;
          let points: number;
          if (e.kind === 'existing') {
            qid = e.questionId;
            points = existingPoints.get(qid)!;
          } else {
            const q = checked[e.index];
            if (!q) throw new RepoError('invalid', `Exam "${title}" refers to a question that is not imported`, 'import.err.examReference');
            qid = q.id;
            points = q.points;
          }
          const o = e.pointsOverride;
          if (o != null && !(Number.isFinite(o) && o > 0 && o <= 100)) throw new RepoError('invalid', `Exam "${title}": invalid points`, 'err.points');
          return { questionId: qid, pointsOverride: o != null && Math.abs(o - points) > 1e-9 ? o : null };
        });
        const unique = items.filter((it, i) => items.findIndex((x) => x.questionId === it.questionId) === i);
        const key = sameKey(title, series);
        const already = seen.get(key);
        if (already) {
          skippedExams.push({ title, series, existingId: already });
          continue;
        }
        const config = ExamConfig.parse({ ...(exam.durationMin ? { durationMin: exam.durationMin } : {}), ...(exam.lang ? { lang: exam.lang } : {}), series });
        const examId = newId();
        seen.set(key, examId);
        examIds.push(examId);
        tx.exec('INSERT INTO exams (id, title, settings, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [examId, title, JSON.stringify(config), 'draft', now, now]);
        unique.forEach((it, i) => tx.exec('INSERT INTO exam_items (exam_id, position, question_id, points_override) VALUES (?, ?, ?, ?)', [examId, i + 1, it.questionId, it.pointsOverride]));
        tx.log({ kind: 'exam.created', entity: `exam:${examId}`, payload: { title, fromFile: input.source.name, ...(series ? { series } : {}) }, evidence: [] });
        tx.log({
          kind: 'exam.items_changed',
          entity: `exam:${examId}`,
          payload: { count: unique.length, questionIds: unique.map((x) => x.questionId), ...(unique.some((x) => x.pointsOverride !== null) ? { points: unique.map((x) => x.pointsOverride) } : {}) },
          evidence: [],
        });
      }
    }

    const curriculum = { created: create.length, renamed };
    tx.log({
      kind: 'questions.imported',
      entity: perBank.size <= 1 && bankId ? `bank:${bankId}` : null,
      payload: {
        file: input.source.name,
        banks: Object.fromEntries(perBank),
        questions: checked.length,
        skippedErrors: input.skipped.errors,
        skippedDuplicates: input.skipped.duplicates,
        skippedUnticked: input.skipped.unticked,
        examId: examIds[0] ?? null,
        ...(examIds.length > 1 ? { examIds } : {}),
        ...(skippedExams.length ? { skippedExams: skippedExams.map((e) => e.existingId) } : {}),
        ...(create.length || renamed ? { curriculum } : {}),
      },
      evidence: [input.source.sha256],
    });
    return { bankId, createdBanks, questionIds: checked.map((q) => q.id), examId: examIds[0] ?? null, examIds, skippedExams, curriculum };
  });
}

/**
 * One bank (or every bank, with `bankId` null) as a lossless question file: pictures embedded,
 * objectives as codes. With every bank, each question carries its bank name so an import
 * recreates the same banks.
 */
export async function exportBankFile(db: Store, bankId: string | null, language: Lang): Promise<{ file: Record<string, unknown>; bankName: string | null; banks: number; count: number }> {
  const banks = await db.select<{ id: string; name: string }>(
    `SELECT id, name FROM banks WHERE deleted_at IS NULL ${bankId ? 'AND id = ?' : ''} ORDER BY name COLLATE NOCASE`,
    bankId ? [bankId] : [],
  );
  if (bankId && !banks.length) throw new RepoError('not_found', 'Bank not found', 'err.notFound');
  const nameOf = new Map(banks.map((b) => [b.id, b.name]));
  const scope = `SELECT id FROM questions WHERE deleted_at IS NULL AND bank_id IN (SELECT value FROM json_each(?))`;
  const ids = JSON.stringify(banks.map((b) => b.id));
  const rows = await db.select<{ id: string; bank_id: string; stem_html: string; payload: string; points: number; difficulty: string; model_answer: string | null; rubric: string | null }>(
    `SELECT id, bank_id, stem_html, payload, points, difficulty, model_answer, rubric FROM questions WHERE id IN (${scope}) ORDER BY created_at, id`,
    [ids],
  );
  const links = await db.select<{ question_id: string; code: string | null }>(
    `SELECT qo.question_id, n.code FROM question_objectives qo JOIN curriculum_nodes n ON n.id = qo.node_id WHERE qo.question_id IN (${scope})`,
    [ids],
  );
  const codes = new Map<string, string[]>();
  for (const l of links) if (l.code) codes.set(l.question_id, [...(codes.get(l.question_id) ?? []), l.code]);
  const order = new Map(banks.map((b, i) => [b.id, i]));
  rows.sort((a, b) => order.get(a.bank_id)! - order.get(b.bank_id)!); // stable: creation order within a bank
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
    ...(bankId ? {} : { bank: nameOf.get(r.bank_id)! }),
  }));
  const images: Record<string, string> = {};
  for (const sha of imagesOf(entries)) {
    const url = await getMediaDataUrl(db, sha);
    if (url) images[sha] = url;
  }
  const bankName = bankId ? banks[0]!.name : null;
  return { file: buildQuestionFile({ bank: bankName, language, entries, images }), bankName, banks: banks.length, count: entries.length };
}
