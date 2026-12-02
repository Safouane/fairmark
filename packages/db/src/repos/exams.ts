import { newId } from '@fairmark/core/ids';
import { assignMatchTokens, snapshotHash } from '@fairmark/core/exam';
import { ExamConfig, ExamSnapshot, OPEN_TYPES, type QuestionType, type SnapshotItem } from '@fairmark/core/schema';
import { snippet } from '@fairmark/core/text';
import type { Store } from '../store.ts';
import { RepoError } from './banks.ts';
import { getQuestion } from './questions.ts';

export interface ExamSummary {
  id: string;
  title: string;
  status: 'draft' | 'published' | 'archived';
  itemCount: number;
  totalPoints: number;
  versions: number;
  /** True when the exam changed after its last publication (a new version is needed). */
  changedSincePublish: boolean;
  updatedAt: string;
  /** Parallel papers of one test share a series (config.series). */
  series: string | null;
}

export interface ExamItemView {
  position: number;
  questionId: string;
  pointsOverride: number | null;
  points: number;
  type: QuestionType | null;
  snippet: string;
  revision: number | null;
  /** The question was deleted from the bank; it cannot be published. */
  missing: boolean;
}

export interface ExamVersionSummary {
  id: string;
  n: number;
  publishedAt: string;
  snapshotSha256: string;
}

export interface ExamDetail {
  id: string;
  title: string;
  status: ExamSummary['status'];
  config: ExamConfig;
  items: ExamItemView[];
  versions: ExamVersionSummary[];
  updatedAt: string;
  changedSincePublish: boolean;
}

const nowIso = () => new Date().toISOString();

export async function listExams(db: Store): Promise<ExamSummary[]> {
  const rows = await db.select<{ id: string; title: string; status: ExamSummary['status']; updated_at: string; n: number; pts: number | null; v: number; last: string | null; qmax: string | null; series: string | null }>(
    `SELECT e.id, e.title, e.status, e.updated_at, json_extract(e.settings, '$.series') AS series,
            (SELECT COUNT(*) FROM exam_items i WHERE i.exam_id = e.id) AS n,
            (SELECT SUM(COALESCE(i.points_override, q.points)) FROM exam_items i JOIN questions q ON q.id = i.question_id WHERE i.exam_id = e.id) AS pts,
            (SELECT COUNT(*) FROM exam_versions v WHERE v.exam_id = e.id) AS v,
            (SELECT MAX(published_at) FROM exam_versions v WHERE v.exam_id = e.id) AS last,
            (SELECT MAX(q.updated_at) FROM exam_items i JOIN questions q ON q.id = i.question_id WHERE i.exam_id = e.id) AS qmax
       FROM exams e WHERE e.status != 'archived' ORDER BY e.updated_at DESC`,
  );
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    status: r.status,
    itemCount: Number(r.n),
    totalPoints: Number(r.pts ?? 0),
    versions: Number(r.v),
    changedSincePublish: r.last !== null && (r.updated_at > r.last || (r.qmax ?? '') > r.last),
    updatedAt: r.updated_at,
    series: typeof r.series === 'string' && r.series.trim() ? r.series : null,
  }));
}

export async function createExam(db: Store, input: { title: string; config?: Partial<ExamConfig> }): Promise<string> {
  const title = input.title.replace(/\s+/g, ' ').trim();
  if (!title) throw new RepoError('invalid', 'An exam needs a title', 'err.titleRequired');
  const config = ExamConfig.parse(input.config ?? {});
  const id = newId();
  const now = nowIso();
  await db.write((tx) => {
    tx.exec('INSERT INTO exams (id, title, settings, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [id, title, JSON.stringify(config), 'draft', now, now]);
    tx.log({ kind: 'exam.created', entity: `exam:${id}`, payload: { title }, evidence: [] });
  });
  return id;
}

export async function getExam(db: Store, id: string): Promise<ExamDetail | null> {
  const [e] = await db.select<{ id: string; title: string; status: ExamSummary['status']; settings: string; updated_at: string }>('SELECT * FROM exams WHERE id = ?', [id]);
  if (!e) return null;
  const items = await db.select<{
    position: number;
    question_id: string;
    points_override: number | null;
    points: number | null;
    type: QuestionType | null;
    stem_text: string | null;
    revision: number | null;
    deleted_at: string | null;
    updated_at: string | null;
  }>(
    `SELECT i.position, i.question_id, i.points_override, q.points, q.type, substr(q.stem_text, 1, 200) AS stem_text, q.revision, q.deleted_at, q.updated_at
       FROM exam_items i LEFT JOIN questions q ON q.id = i.question_id WHERE i.exam_id = ? ORDER BY i.position`,
    [id],
  );
  const versions = await db.select<{ id: string; n: number; published_at: string; snapshot_sha256: string }>(
    'SELECT id, n, published_at, snapshot_sha256 FROM exam_versions WHERE exam_id = ? ORDER BY n DESC',
    [id],
  );
  const last = versions[0]?.published_at ?? null;
  return {
    id: e.id,
    title: e.title,
    status: e.status,
    config: ExamConfig.parse(JSON.parse(e.settings)),
    items: items.map((r) => ({
      position: Number(r.position),
      questionId: r.question_id,
      pointsOverride: r.points_override === null ? null : Number(r.points_override),
      points: Number(r.points_override ?? r.points ?? 0),
      type: r.type,
      snippet: snippet(r.stem_text ?? '', 140),
      revision: r.revision === null ? null : Number(r.revision),
      missing: r.type === null || r.deleted_at !== null,
    })),
    versions: versions.map((v) => ({ id: v.id, n: Number(v.n), publishedAt: v.published_at, snapshotSha256: v.snapshot_sha256 })),
    updatedAt: e.updated_at,
    // edited exam, or a question edited in the bank after the last publication
    changedSincePublish: last !== null && (e.updated_at > last || items.some((r) => (r.updated_at ?? '') > last)),
  };
}

export async function updateExam(db: Store, id: string, patch: { title?: string; config?: ExamConfig }): Promise<void> {
  const title = patch.title?.replace(/\s+/g, ' ').trim();
  if (patch.title !== undefined && !title) throw new RepoError('invalid', 'An exam needs a title', 'err.titleRequired');
  const config = patch.config ? ExamConfig.parse(patch.config) : null;
  await db.write(async (tx) => {
    const [e] = await db.select<{ title: string; settings: string }>('SELECT title, settings FROM exams WHERE id = ?', [id]);
    if (!e) throw new RepoError('not_found', 'Exam not found', 'err.notFound');
    const nextTitle = title ?? e.title;
    const nextSettings = config ? JSON.stringify(config) : e.settings;
    if (nextTitle === e.title && nextSettings === e.settings) return;
    tx.exec('UPDATE exams SET title = ?, settings = ?, updated_at = ? WHERE id = ?', [nextTitle, nextSettings, nowIso(), id]);
    tx.log({ kind: 'exam.updated', entity: `exam:${id}`, payload: { title: nextTitle, config: JSON.parse(nextSettings) }, evidence: [] });
  });
}

/** Replaces the ordered item list in one transaction (positions 1..n). */
export async function setExamItems(db: Store, id: string, items: { questionId: string; pointsOverride?: number | null }[]): Promise<void> {
  const seen = new Set<string>();
  for (const it of items) {
    if (seen.has(it.questionId)) throw new RepoError('duplicate', 'A question appears twice in the exam', 'err.duplicateItem');
    seen.add(it.questionId);
    if (it.pointsOverride != null && !(it.pointsOverride > 0)) throw new RepoError('invalid', 'Points must be positive', 'err.points');
  }
  await db.write(async (tx) => {
    const [e] = await db.select<{ id: string }>('SELECT id FROM exams WHERE id = ?', [id]);
    if (!e) throw new RepoError('not_found', 'Exam not found', 'err.notFound');
    tx.exec('DELETE FROM exam_items WHERE exam_id = ?', [id]);
    items.forEach((it, i) => tx.exec('INSERT INTO exam_items (exam_id, position, question_id, points_override) VALUES (?, ?, ?, ?)', [id, i + 1, it.questionId, it.pointsOverride ?? null]));
    tx.exec('UPDATE exams SET updated_at = ? WHERE id = ?', [nowIso(), id]);
    tx.log({ kind: 'exam.items_changed', entity: `exam:${id}`, payload: { count: items.length, questionIds: items.map((x) => x.questionId) }, evidence: [] });
  });
}

const TOKEN_ALPHABET = 'abcdefghjkmnpqrstvwxyz23456789';
function randomToken(): string {
  const b = new Uint8Array(8);
  globalThis.crypto.getRandomValues(b);
  return [...b].map((x) => TOKEN_ALPHABET[x % TOKEN_ALPHABET.length]).join('');
}

/**
 * Freezes the exam as it is now into an immutable version (snapshot + hash). Later edits to
 * the questions or the exam never change it; they produce version n+1 on the next publish.
 */
export async function publishExam(db: Store, id: string): Promise<ExamVersionSummary> {
  const exam = await getExam(db, id);
  if (!exam) throw new RepoError('not_found', 'Exam not found', 'err.notFound');
  if (exam.items.length === 0) throw new RepoError('invalid', 'The exam has no questions', 'err.examEmpty');
  if (exam.items.some((i) => i.missing)) throw new RepoError('invalid', 'The exam contains a deleted question', 'err.examMissingQuestion');

  const items: SnapshotItem[] = [];
  for (const it of exam.items) {
    const stored = await getQuestion(db, it.questionId);
    if (!stored) throw new RepoError('invalid', 'The exam contains a deleted question', 'err.examMissingQuestion');
    const q = stored.question;
    // An imported question whose picture never arrived: students must not see "look at the figure" without it.
    if (/<img\b[^>]*\bdata-missing=/i.test(q.stemHtml)) throw new RepoError('invalid', `Question ${it.position} still has a missing image`, 'err.examImageMissing');
    items.push({
      pos: it.position,
      questionId: q.id,
      revision: stored.revision,
      points: it.pointsOverride ?? q.points,
      stemHtml: q.stemHtml,
      payload: q.payload,
      ...(q.modelAnswer ? { modelAnswer: q.modelAnswer } : {}),
      ...(q.rubric ? { rubric: q.rubric } : {}),
      objectiveIds: q.objectiveIds,
    });
  }
  // Exams with open questions are graded in HYBRID mode (deterministic + AI/teacher).
  const hasOpen = items.some((i) => (OPEN_TYPES as readonly string[]).includes(i.payload.type));
  const mode = hasOpen && exam.config.mode !== 'HYBRID' ? 'HYBRID' : exam.config.mode;

  return db.write(async (tx) => {
    const [m] = await db.select<{ n: number | null }>('SELECT MAX(n) AS n FROM exam_versions WHERE exam_id = ?', [id]);
    const n = Number(m?.n ?? 0) + 1;
    const versionId = newId();
    const snapshot = ExamSnapshot.parse({
      examVersionId: versionId,
      examId: id,
      n,
      title: exam.title,
      lang: exam.config.lang,
      durationMin: exam.config.durationMin,
      mode,
      settings: exam.config.settings,
      ai: exam.config.ai,
      items: assignMatchTokens(items, randomToken),
    });
    const sha = snapshotHash(snapshot);
    const publishedAt = nowIso();
    tx.exec('INSERT INTO exam_versions (id, exam_id, n, snapshot, snapshot_sha256, published_at) VALUES (?, ?, ?, ?, ?, ?)', [
      versionId,
      id,
      n,
      JSON.stringify(snapshot),
      sha,
      publishedAt,
    ]);
    // updated_at = published_at, so "changed since publish" starts false
    tx.exec("UPDATE exams SET status = 'published', updated_at = ? WHERE id = ?", [publishedAt, id]);
    tx.log({
      kind: 'exam.published',
      entity: `exam_version:${versionId}`,
      payload: {
        examId: id,
        n,
        snapshotSha256: sha,
        mode,
        items: items.length,
        totalPoints: items.reduce((s, i) => s + i.points, 0),
        objectives: [...new Set(items.flatMap((i) => i.objectiveIds))],
      },
      evidence: [],
    });
    return { id: versionId, n, publishedAt, snapshotSha256: sha };
  });
}

export async function getExamVersion(db: Store, versionId: string): Promise<{ snapshot: ExamSnapshot; sha256: string } | null> {
  const [v] = await db.select<{ snapshot: string; snapshot_sha256: string }>('SELECT snapshot, snapshot_sha256 FROM exam_versions WHERE id = ?', [versionId]);
  if (!v) return null;
  const snapshot = ExamSnapshot.parse(JSON.parse(v.snapshot));
  if (snapshotHash(snapshot) !== v.snapshot_sha256) throw new RepoError('invalid', 'Exam version does not match its hash', 'err.versionCorrupt');
  return { snapshot, sha256: v.snapshot_sha256 };
}

/** Records that an exam file was generated for a class (the hash identifies the exact file). */
export async function recordExport(db: Store, input: { versionId: string; className: string | null; fileSha256: string; students: number; fileName: string }): Promise<void> {
  await db.write((tx) =>
    tx.log({
      kind: 'exam.exported',
      entity: `exam_version:${input.versionId}`,
      payload: { className: input.className, students: input.students, fileName: input.fileName, fileSha256: input.fileSha256 },
      evidence: [input.fileSha256],
    }),
  );
}

/** Archives an exam (published versions stay intact and keep accepting submissions). */
export async function archiveExam(db: Store, id: string): Promise<void> {
  await db.write(async (tx) => {
    const [e] = await db.select<{ title: string }>('SELECT title FROM exams WHERE id = ?', [id]);
    if (!e) throw new RepoError('not_found', 'Exam not found', 'err.notFound');
    tx.exec("UPDATE exams SET status = 'archived', updated_at = ? WHERE id = ?", [nowIso(), id]);
    tx.log({ kind: 'exam.archived', entity: `exam:${id}`, payload: { title: e.title }, evidence: [] });
  });
}

export async function restoreExam(db: Store, id: string): Promise<void> {
  await db.write(async (tx) => {
    const [e] = await db.select<{ n: number }>('SELECT (SELECT COUNT(*) FROM exam_versions WHERE exam_id = ?) AS n FROM exams WHERE id = ?', [id, id]);
    if (!e) throw new RepoError('not_found', 'Exam not found', 'err.notFound');
    tx.exec('UPDATE exams SET status = ?, updated_at = ? WHERE id = ?', [Number(e.n) > 0 ? 'published' : 'draft', nowIso(), id]);
    tx.log({ kind: 'exam.restored', entity: `exam:${id}`, payload: {}, evidence: [] });
  });
}
