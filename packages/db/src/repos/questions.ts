import { newId } from '@fairmark/core/ids';
import { canonicalize, sha256Hex } from '@fairmark/core/log';
import { Question, type QuestionType } from '@fairmark/core/schema';
import { htmlToText, snippet, toFtsQuery } from '@fairmark/core/text';
import { mediaIdsInHtml } from '@fairmark/core/media';
import type { SqlValue } from '../driver.ts';
import type { Store } from '../store.ts';
import { RepoError } from './banks.ts';

export interface QuestionListItem {
  id: string;
  bankId: string;
  bankName: string;
  type: QuestionType;
  difficulty: 'EASY' | 'MEDIUM' | 'HARD';
  points: number;
  snippet: string;
  revision: number;
  updatedAt: string;
}

export interface QuestionFilter {
  bankId?: string | null;
  type?: QuestionType | null;
  difficulty?: 'EASY' | 'MEDIUM' | 'HARD' | null;
  objectiveId?: string | null;
  search?: string | null;
}

export interface Page<T> {
  items: T[];
  /** Cursor for the next page, or null at the end. */
  next: string | null;
}

export interface StoredQuestion {
  bankId: string;
  question: Question;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

function whereClause(f: QuestionFilter): { sql: string; params: SqlValue[] } {
  const parts = ['q.deleted_at IS NULL', 'b.deleted_at IS NULL'];
  const params: SqlValue[] = [];
  if (f.bankId) {
    parts.push('q.bank_id = ?');
    params.push(f.bankId);
  }
  if (f.type) {
    parts.push('q.type = ?');
    params.push(f.type);
  }
  if (f.difficulty) {
    parts.push('q.difficulty = ?');
    params.push(f.difficulty);
  }
  if (f.objectiveId) {
    parts.push('EXISTS (SELECT 1 FROM question_objectives qo WHERE qo.question_id = q.id AND qo.node_id = ?)');
    params.push(f.objectiveId);
  }
  const fts = f.search ? toFtsQuery(f.search) : null;
  if (fts) {
    parts.push('q.id IN (SELECT question_id FROM questions_fts WHERE questions_fts MATCH ?)');
    params.push(fts);
  }
  return { sql: parts.join(' AND '), params };
}

export type QuestionSortKey = 'recent' | 'text' | 'type' | 'difficulty' | 'points' | 'bank' | 'updated';
export interface QuestionSort {
  key: QuestionSortKey;
  dir: 'asc' | 'desc';
}

/** SQL expression per sortable column (ties broken by id, so pages never overlap). */
const SORT_EXPR: Record<QuestionSortKey, string> = {
  recent: 'q.id',
  text: 'q.stem_text COLLATE NOCASE',
  type: 'q.type',
  difficulty: "CASE q.difficulty WHEN 'EASY' THEN 0 WHEN 'MEDIUM' THEN 1 ELSE 2 END",
  points: 'q.points',
  bank: 'b.name COLLATE NOCASE',
  updated: 'q.updated_at',
};

/**
 * Newest first by default, or sorted by any column. Keyset-paginated (no OFFSET scans): the
 * cursor is the last row's (sort value, id), so a 5,000-question bank pages in constant time.
 */
export async function listQuestions(db: Store, filter: QuestionFilter = {}, opts: { after?: string | null; limit?: number; sort?: QuestionSort } = {}): Promise<Page<QuestionListItem>> {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const sortKey: QuestionSortKey = opts.sort && opts.sort.key in SORT_EXPR ? opts.sort.key : 'recent';
  const dir = opts.sort ? (opts.sort.dir === 'asc' ? 'ASC' : 'DESC') : 'DESC';
  const expr = SORT_EXPR[sortKey];
  const w = whereClause(filter);
  const params: SqlValue[] = [...w.params];
  let cursor = '';
  if (opts.after) {
    const op = dir === 'ASC' ? '>' : '<';
    if (sortKey === 'recent') {
      cursor = ` AND q.id ${op} ?`;
      params.push(opts.after);
    } else {
      const [v, id] = JSON.parse(opts.after) as [SqlValue, string];
      cursor = ` AND (${expr}, q.id) ${op} (?, ?)`;
      params.push(v, id);
    }
  }
  params.push(limit + 1);
  const rows = await db.select<{
    id: string;
    bank_id: string;
    bank_name: string;
    type: QuestionType;
    difficulty: QuestionListItem['difficulty'];
    points: number;
    stem: string;
    revision: number;
    updated_at: string;
    sort_value: SqlValue;
  }>(
    `SELECT q.id, q.bank_id, b.name AS bank_name, q.type, q.difficulty, q.points, substr(q.stem_text, 1, 240) AS stem, q.revision, q.updated_at,
            ${expr} AS sort_value
       FROM questions q JOIN banks b ON b.id = q.bank_id
      WHERE ${w.sql}${cursor}
      ORDER BY ${expr} ${dir}, q.id ${dir}
      LIMIT ?`,
    params,
  );
  const items = rows.slice(0, limit).map((r) => ({
    id: r.id,
    bankId: r.bank_id,
    bankName: r.bank_name,
    type: r.type,
    difficulty: r.difficulty,
    points: Number(r.points),
    snippet: snippet(r.stem, 180),
    revision: Number(r.revision),
    updatedAt: r.updated_at,
  }));
  const last = rows[limit - 1];
  const next = rows.length > limit && last ? (sortKey === 'recent' ? last.id : JSON.stringify([last.sort_value, last.id])) : null;
  return { items, next };
}

export async function countQuestions(db: Store, filter: QuestionFilter = {}): Promise<number> {
  const w = whereClause(filter);
  const [row] = await db.select<{ n: number }>(`SELECT COUNT(*) AS n FROM questions q JOIN banks b ON b.id = q.bank_id WHERE ${w.sql}`, w.params);
  return Number(row?.n ?? 0);
}

export async function getQuestion(db: Store, id: string): Promise<StoredQuestion | null> {
  const [r] = await db.select<{
    id: string;
    bank_id: string;
    stem_html: string;
    payload: string;
    points: number;
    difficulty: string;
    model_answer: string | null;
    rubric: string | null;
    revision: number;
    created_at: string;
    updated_at: string;
  }>('SELECT * FROM questions WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!r) return null;
  const objectives = await db.select<{ node_id: string }>('SELECT node_id FROM question_objectives WHERE question_id = ? ORDER BY node_id', [id]);
  const question = Question.parse({
    id: r.id,
    stemHtml: r.stem_html,
    points: Number(r.points),
    difficulty: r.difficulty,
    payload: JSON.parse(r.payload),
    ...(r.model_answer ? { modelAnswer: r.model_answer } : {}),
    ...(r.rubric ? { rubric: JSON.parse(r.rubric) } : {}),
    objectiveIds: objectives.map((o) => o.node_id),
  });
  return { bankId: r.bank_id, question, revision: Number(r.revision), createdAt: r.created_at, updatedAt: r.updated_at };
}

/** sha256 of the canonical question: the log commits to the exact content without copying it. */
export const questionContentHash = (q: Question): string => sha256Hex(canonicalize(q));

export interface SaveQuestionInput {
  bankId: string;
  /** Validated with the core `Question` schema; `id` may be omitted for a new question. */
  question: Omit<Question, 'id'> & { id?: string };
}

export async function saveQuestion(db: Store, input: SaveQuestionInput): Promise<{ id: string; revision: number; created: boolean }> {
  const parsed = Question.safeParse({ ...input.question, id: input.question.id ?? newId() });
  if (!parsed.success) {
    throw new RepoError('invalid', parsed.error.issues.map((i) => `${i.path.join('.') || 'question'}: ${i.message}`).join('\n'));
  }
  const q = parsed.data;
  const stemText = htmlToText(q.stemHtml);
  if (!stemText && !/<img\b/i.test(q.stemHtml)) throw new RepoError('invalid', 'stemHtml: The question text is empty', 'editor.err.stem');
  const now = new Date().toISOString();
  const payload = canonicalize(q.payload);
  const rubric = q.rubric ? canonicalize(q.rubric) : null;

  return db.write(async (tx) => {
    const [bank] = await db.select<{ id: string }>('SELECT id FROM banks WHERE id = ? AND deleted_at IS NULL', [input.bankId]);
    if (!bank) throw new RepoError('not_found', 'Bank not found', 'err.notFound');
    // Every image the question shows must exist: an exported exam has to be self-contained.
    const media = mediaIdsInHtml(q.stemHtml);
    if (media.length) {
      const [found] = await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM media WHERE sha256 IN (SELECT value FROM json_each(?))', [JSON.stringify(media)]);
      if (Number(found?.n) !== media.length) throw new RepoError('invalid', 'stemHtml: references an image that is not stored', 'err.imageMissing');
    }
    const [existing] = await db.select<{ revision: number; bank_id: string }>('SELECT revision, bank_id FROM questions WHERE id = ? AND deleted_at IS NULL', [q.id]);
    const revision = existing ? Number(existing.revision) + 1 : 1;

    if (existing) {
      tx.exec(
        `UPDATE questions SET bank_id = ?, type = ?, stem_html = ?, stem_text = ?, payload = ?, points = ?, difficulty = ?,
                model_answer = ?, rubric = ?, revision = ?, updated_at = ? WHERE id = ?`,
        [input.bankId, q.payload.type, q.stemHtml, stemText, payload, q.points, q.difficulty, q.modelAnswer ?? null, rubric, revision, now, q.id],
      );
      tx.exec('DELETE FROM question_objectives WHERE question_id = ?', [q.id]);
    } else {
      tx.exec(
        `INSERT INTO questions (id, bank_id, type, stem_html, stem_text, payload, points, difficulty, model_answer, rubric, revision, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [q.id, input.bankId, q.payload.type, q.stemHtml, stemText, payload, q.points, q.difficulty, q.modelAnswer ?? null, rubric, revision, now, now],
      );
    }
    for (const nodeId of new Set(q.objectiveIds)) tx.exec('INSERT INTO question_objectives (question_id, node_id) VALUES (?, ?)', [q.id, nodeId]);

    tx.log({
      kind: existing ? 'question.updated' : 'question.created',
      entity: `question:${q.id}`,
      payload: {
        bankId: input.bankId,
        ...(existing && existing.bank_id !== input.bankId ? { movedFrom: existing.bank_id } : {}),
        type: q.payload.type,
        revision,
        contentSha256: questionContentHash(q),
      },
      evidence: [],
    });
    return { id: q.id, revision, created: !existing };
  });
}

export async function deleteQuestion(db: Store, id: string): Promise<void> {
  await db.write(async (tx) => {
    const [row] = await db.select<{ bank_id: string }>('SELECT bank_id FROM questions WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!row) throw new RepoError('not_found', 'Question not found', 'err.notFound');
    tx.exec('UPDATE questions SET deleted_at = ? WHERE id = ?', [new Date().toISOString(), id]);
    tx.log({ kind: 'question.deleted', entity: `question:${id}`, payload: { bankId: row.bank_id }, evidence: [] });
  });
}

/** Undo of a delete (the UI offers it in a toast for a few seconds). */
export async function restoreQuestion(db: Store, id: string): Promise<void> {
  await db.write(async (tx) => {
    const [row] = await db.select<{ bank_id: string }>('SELECT bank_id FROM questions WHERE id = ? AND deleted_at IS NOT NULL', [id]);
    if (!row) throw new RepoError('not_found', 'Nothing to restore', 'err.notFound');
    tx.exec('UPDATE questions SET deleted_at = NULL WHERE id = ?', [id]);
    tx.log({ kind: 'question.restored', entity: `question:${id}`, payload: { bankId: row.bank_id }, evidence: [] });
  });
}

export async function duplicateQuestion(db: Store, id: string): Promise<string> {
  const source = await getQuestion(db, id);
  if (!source) throw new RepoError('not_found', 'Question not found', 'err.notFound');
  const { id: _old, ...rest } = source.question;
  const saved = await saveQuestion(db, { bankId: source.bankId, question: rest });
  return saved.id;
}
