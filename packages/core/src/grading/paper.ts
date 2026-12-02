/**
 * Marks of an exam sat on paper, typed by the teacher item by item. Each mark becomes a graded
 * answer of the frozen snapshot, so results, item analysis and objective mastery work as for
 * answer files. Pure: the grid screen checks with it as the teacher types, the database repo
 * checks again before writing.
 */
import { z } from 'zod';
import type { ExamSnapshot, SnapshotItem } from '../schema/exam.ts';
import { gradeItem, round2 } from './grade.ts';

export const PAPER_FORMAT = 'fairmark-paper/1';

/**
 * One cell of the grid:
 * - `{ points }` points given directly (0 ≤ points ≤ item points, in quarter points);
 * - `{ blank: true }` nothing written (stored as unanswered, 0 points);
 * - `{ choice }` the option ticked on the paper, by letter (a = first option) or option id,
 *   several letters for multiple answers ("ac"); graded like an answer file;
 * - `{ criteria: { id: points } }` points per rubric criterion (missing criteria count 0).
 */
export const PaperMark = z.union([
  z.object({ points: z.number() }).strict(),
  z.object({ blank: z.literal(true) }).strict(),
  z.object({ choice: z.string().min(1).max(200) }).strict(),
  z.object({ criteria: z.record(z.string().max(64), z.number()) }).strict(),
]);
export type PaperMark = z.infer<typeof PaperMark>;

export type PaperIssueCode = 'missing' | 'shape' | 'range' | 'step' | 'choiceType' | 'choiceUnknown' | 'choiceCount' | 'criteriaNone' | 'criterionUnknown' | 'criterionRange';

export interface PaperIssue {
  pos: number;
  code: PaperIssueCode;
  params?: Record<string, string | number>;
}

export interface PaperAnswer {
  pos: number;
  /** Stored in `answers.response`: option id(s) for a choice, `{ paper: mark }` for points and criteria, null when blank. */
  response: string | string[] | { paper: PaperMark } | null;
  points: number;
  max: number;
  status: 'graded' | 'unanswered';
  /** The mark, normalised (lower-case letters, every criterion listed), for comparing and logging. */
  mark: PaperMark;
}

const LETTERS = 'abcdefghijkl';
const quarter = (x: number) => Math.abs(x * 4 - Math.round(x * 4)) < 1e-9;
const choiceTypes = new Set(['MCQ_SINGLE', 'MCQ_MULTI', 'TRUE_FALSE']);

/** Option ids named by a choice (letters, or ids separated by commas), or null when one is unknown. */
export function choiceIds(item: SnapshotItem, choice: string): string[] | null {
  const p = item.payload;
  if (!('options' in p)) return null;
  const c = choice.trim();
  const byId = p.options.find((o) => o.id === c);
  if (byId) return [byId.id];
  if (/^[a-l]+$/i.test(c)) {
    const ids: string[] = [];
    for (const ch of c.toLowerCase()) {
      const o = p.options[LETTERS.indexOf(ch)];
      if (!o) return null;
      if (!ids.includes(o.id)) ids.push(o.id);
    }
    return ids;
  }
  const parts = c.split(/[\s,;]+/).filter(Boolean);
  if (parts.length > 1 && parts.every((x) => p.options.some((o) => o.id === x))) return [...new Set(parts)];
  return null;
}

/** Letters for option ids (a = first option of the snapshot), in option order. */
export function choiceLetters(item: SnapshotItem, ids: readonly string[]): string {
  const p = item.payload;
  if (!('options' in p)) return '';
  return p.options.map((o, i) => (ids.includes(o.id) ? LETTERS[i] : '')).join('');
}

/** Checks one mark against its item and turns it into a graded answer. */
export function paperAnswer(item: SnapshotItem, raw: unknown): { answer: PaperAnswer | null; issues: PaperIssue[] } {
  const pos = item.pos;
  const max = item.points;
  const fail = (code: PaperIssueCode, params?: PaperIssue['params']) => ({ answer: null, issues: [{ pos, code, ...(params ? { params } : {}) }] });
  if (raw === undefined || raw === null) return fail('missing');
  const parsed = PaperMark.safeParse(raw);
  if (!parsed.success) return fail('shape');
  const m = parsed.data;

  if ('blank' in m) return { answer: { pos, response: null, points: 0, max, status: 'unanswered', mark: { blank: true } }, issues: [] };

  if ('points' in m) {
    if (!(Number.isFinite(m.points) && m.points >= 0 && m.points <= max + 1e-9)) return fail('range', { value: m.points, max });
    if (!quarter(m.points) && Math.abs(m.points - max) > 1e-9) return fail('step', { value: m.points });
    const points = round2(m.points);
    return { answer: { pos, response: { paper: { points } }, points, max, status: 'graded', mark: { points } }, issues: [] };
  }

  if ('choice' in m) {
    if (!choiceTypes.has(item.payload.type)) return fail('choiceType', { value: m.choice });
    const ids = choiceIds(item, m.choice);
    if (!ids || !ids.length) return fail('choiceUnknown', { value: m.choice });
    if (item.payload.type !== 'MCQ_MULTI' && ids.length !== 1) return fail('choiceCount', { value: m.choice });
    const response = item.payload.type === 'MCQ_MULTI' ? ids : ids[0]!;
    const graded = gradeItem(item, response);
    return { answer: { pos, response, points: graded.points, max, status: 'graded', mark: { choice: choiceLetters(item, ids) } }, issues: [] };
  }

  const rubric = item.rubric ?? [];
  if (!rubric.length) return fail('criteriaNone');
  const unknown = Object.keys(m.criteria).find((id) => !rubric.some((c) => c.id === id));
  if (unknown) return fail('criterionUnknown', { id: unknown });
  const criteria: Record<string, number> = {};
  for (const c of rubric) {
    const v = m.criteria[c.id] ?? 0;
    if (!(Number.isFinite(v) && v >= 0 && v <= c.points + 1e-9)) return fail('criterionRange', { id: c.id, value: v, max: c.points });
    if (!quarter(v) && Math.abs(v - c.points) > 1e-9) return fail('step', { value: v });
    criteria[c.id] = v;
  }
  // Scaled to the item like an AI grade: criteria may total more or less than the item's points.
  const total = rubric.reduce((s, c) => s + c.points, 0);
  const sum = Object.values(criteria).reduce((s, v) => s + v, 0);
  const points = total > 0 ? round2(Math.min(max, (sum / total) * max)) : 0;
  return { answer: { pos, response: { paper: { criteria } }, points, max, status: 'graded', mark: { criteria } }, issues: [] };
}

/**
 * Every item of the snapshot needs a mark (`marks` keyed by item position). Returns the answers
 * when all marks are valid, else the problems found (and no answers).
 */
export function paperAnswers(snapshot: ExamSnapshot, marks: Record<string, unknown>): { answers: PaperAnswer[]; issues: PaperIssue[] } {
  const answers: PaperAnswer[] = [];
  const issues: PaperIssue[] = [];
  for (const item of snapshot.items) {
    const r = paperAnswer(item, marks[String(item.pos)]);
    if (r.answer) answers.push(r.answer);
    issues.push(...r.issues);
  }
  return issues.length ? { answers: [], issues } : { answers, issues };
}

/** The mark behind a stored paper answer (to show the grid again, and to see what changed). */
export function storedPaperMark(item: SnapshotItem, stored: { response: unknown; autoPoints: number | null; status: string }): PaperMark {
  if (stored.status === 'unanswered') return { blank: true };
  const r = stored.response;
  if (typeof r === 'string') return { choice: choiceLetters(item, [r]) || r };
  if (Array.isArray(r)) return { choice: choiceLetters(item, r.map(String)) };
  if (r && typeof r === 'object' && 'paper' in r) {
    const inner = PaperMark.safeParse((r as { paper: unknown }).paper);
    if (inner.success) return inner.data;
  }
  return { points: Number(stored.autoPoints ?? 0) };
}

/** Same mark once normalised (key order and letter case ignored). */
export function sameMark(a: PaperMark, b: PaperMark): boolean {
  if ('blank' in a || 'blank' in b) return 'blank' in a && 'blank' in b;
  if ('points' in a || 'points' in b) return 'points' in a && 'points' in b && Math.abs(a.points - b.points) < 1e-9;
  if ('choice' in a || 'choice' in b) return 'choice' in a && 'choice' in b && a.choice.toLowerCase() === b.choice.toLowerCase();
  const ka = Object.keys(a.criteria);
  const kb = Object.keys(b.criteria);
  return ka.length === kb.length && ka.every((k) => Math.abs((a.criteria[k] ?? 0) - (b.criteria[k] ?? NaN)) < 1e-9);
}
