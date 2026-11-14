import type { ExamSnapshot, SnapshotItem } from '../schema/exam.ts';
import { OPEN_TYPES } from '../schema/formats.ts';
import { normalizeAnswer } from './normalize.ts';
import { untokenizeAnswers } from '../exam/tokens.ts';

export type ItemStatus = 'graded' | 'unanswered' | 'needs_ai' | 'invalid';

export interface ItemResult {
  pos: number;
  status: ItemStatus;
  /** Points awarded by the deterministic engine (0 for open questions until AI or teacher grading). */
  points: number;
  max: number;
  /** Fraction of the item answered correctly, 0–1 (deterministic items only). */
  ratio: number;
  /** Explains invalid responses (wrong shape for the item type). */
  note?: string;
}

export interface SubmissionResult {
  items: ItemResult[];
  autoPoints: number;
  maxPoints: number;
  /** Positions that still need AI or teacher grading. */
  pendingAi: number[];
}

/** Rounds to hundredths so 0.1 + 0.2 style float noise never reaches a grade sheet. */
export const round2 = (x: number): number => Math.round((x + Number.EPSILON) * 100) / 100;

function isEmpty(r: unknown): boolean {
  if (r === undefined || r === null) return true;
  if (typeof r === 'string') return r.trim() === '';
  if (Array.isArray(r)) return r.length === 0;
  if (typeof r === 'object') return Object.keys(r as object).length === 0;
  return false;
}

const isRecord = (r: unknown): r is Record<string, unknown> => typeof r === 'object' && r !== null && !Array.isArray(r);

/**
 * Scores one item from the frozen snapshot. Pure and deterministic: the student runtime
 * (IMMEDIATE mode) and the teacher app run this same function (audit finding D6).
 */
export function gradeItem(item: SnapshotItem, response: unknown): ItemResult {
  const base = { pos: item.pos, max: item.points };
  const result = (ratio: number, status: ItemStatus = 'graded', note?: string): ItemResult => ({
    ...base,
    status,
    ratio,
    points: round2(ratio * item.points),
    ...(note ? { note } : {}),
  });

  if (isEmpty(response)) return result(0, 'unanswered');
  const p = item.payload;

  if ((OPEN_TYPES as readonly string[]).includes(p.type)) {
    return typeof response === 'string' ? result(0, 'needs_ai') : result(0, 'invalid', 'Expected free text');
  }

  switch (p.type) {
    case 'MCQ_SINGLE':
    case 'TRUE_FALSE': {
      if (typeof response !== 'string') return result(0, 'invalid', 'Expected one option id');
      return result(p.options.some((o) => o.id === response && o.correct) ? 1 : 0);
    }

    case 'MCQ_MULTI': {
      if (!Array.isArray(response)) return result(0, 'invalid', 'Expected a list of option ids');
      const selected = new Set(response.map(String));
      const correct = new Set(p.options.filter((o) => o.correct).map((o) => o.id));
      // Selecting more options than there are correct answers scores 0 (prevents "tick everything").
      if (selected.size > correct.size) return result(0);
      let hits = 0;
      for (const id of selected) if (correct.has(id)) hits++;
      return result(hits / correct.size);
    }

    case 'MATCHING': {
      if (!isRecord(response)) return result(0, 'invalid', 'Expected left → right pairs');
      let hits = 0;
      for (const pair of p.pairs) if (response[pair.id] === pair.id) hits++;
      return result(hits / p.pairs.length);
    }

    case 'BLANKS': {
      if (!isRecord(response)) return result(0, 'invalid', 'Expected one answer per blank');
      let hits = 0;
      for (const blank of p.blanks) {
        const given = response[blank.id];
        if (typeof given !== 'string') continue;
        const opts = { caseSensitive: blank.caseSensitive, ignoreArabicDiacritics: blank.ignoreArabicDiacritics };
        const g = normalizeAnswer(given, opts);
        if (g !== '' && blank.accept.some((a) => normalizeAnswer(a, opts) === g)) hits++;
      }
      return result(hits / p.blanks.length);
    }

    default:
      return result(0, 'invalid', 'Unknown question type');
  }
}

/** Scores every item of a submission against its exam snapshot. */
export function gradeSubmission(snapshot: ExamSnapshot, answers: Record<string, unknown>): SubmissionResult {
  const plain = untokenizeAnswers(snapshot.items, answers);
  const items = snapshot.items.map((item) => gradeItem(item, plain[String(item.pos)]));
  return {
    items,
    autoPoints: round2(items.reduce((s, r) => s + r.points, 0)),
    maxPoints: round2(snapshot.items.reduce((s, i) => s + i.points, 0)),
    pendingAi: items.filter((r) => r.status === 'needs_ai').map((r) => r.pos),
  };
}

/** Converts points to the Moroccan /20 scale used on grade sheets. */
export function toTwenty(points: number, max: number): number {
  return max > 0 ? round2((points / max) * 20) : 0;
}
