import { round2 } from '../grading/grade.ts';
import type { ExamSnapshot } from '../schema/exam.ts';

/** One graded submission as the analytics need it (built from the `answers` table). */
export interface ScoredSubmission {
  id: string;
  studentIds: string[];
  items: { pos: number; points: number; max: number; status: string; response: unknown }[];
}

const PENDING = new Set(['needs_ai', 'needs_review']);

/** Points out of /20; items still waiting for AI or review are left out of both sides. */
export function submissionScore(s: ScoredSubmission): { points: number; max: number; on20: number; pending: number } {
  let points = 0;
  let max = 0;
  let pending = 0;
  for (const it of s.items) {
    if (PENDING.has(it.status)) {
      pending++;
      continue;
    }
    points += it.points;
    max += it.max;
  }
  return { points: round2(points), max: round2(max), on20: max > 0 ? round2((points / max) * 20) : 0, pending };
}

export interface ScoreStats {
  count: number;
  mean: number;
  median: number;
  sd: number;
  min: number;
  max: number;
  /** Share of submissions at 10/20 or more. */
  passRate: number;
  /** Counts per /20 band: [0,5) [5,8) [8,10) [10,12) [12,14) [14,17) [17,20]. */
  bins: number[];
}

export const SCORE_BANDS = [0, 5, 8, 10, 12, 14, 17, 20] as const;

export function scoreStats(subs: ScoredSubmission[]): ScoreStats {
  const marks = subs.map((s) => submissionScore(s).on20).sort((a, b) => a - b);
  const n = marks.length;
  const bins = new Array(SCORE_BANDS.length - 1).fill(0) as number[];
  for (const m of marks) {
    let b = SCORE_BANDS.findIndex((edge, i) => i > 0 && m < edge) - 1;
    if (b < 0) b = bins.length - 1; // exactly 20
    bins[b]!++;
  }
  if (n === 0) return { count: 0, mean: 0, median: 0, sd: 0, min: 0, max: 0, passRate: 0, bins };
  const mean = marks.reduce((a, b) => a + b, 0) / n;
  const median = n % 2 ? marks[(n - 1) / 2]! : (marks[n / 2 - 1]! + marks[n / 2]!) / 2;
  const sd = Math.sqrt(marks.reduce((a, m) => a + (m - mean) ** 2, 0) / n);
  return { count: n, mean: round2(mean), median: round2(median), sd: round2(sd), min: marks[0]!, max: marks[n - 1]!, passRate: round2(marks.filter((m) => m >= 10).length / n), bins };
}

export interface ItemStats {
  pos: number;
  questionId: string;
  type: string;
  max: number;
  /** Number of submissions with a final score for this item (pending AI excluded). */
  scored: number;
  answeredRate: number;
  /** Mean fraction of the points obtained (classical difficulty index p). */
  difficulty: number;
  /** Upper 27 % minus lower 27 % mean fraction (classical discrimination index D). */
  discrimination: number | null;
  /** MCQ and true/false: how often each option was picked, overall and in the upper and lower groups. */
  options?: { id: string; correct: boolean; picked: number; upper: number; lower: number }[];
  flags: ('very_hard' | 'very_easy' | 'weak_discrimination' | 'negative_discrimination' | 'distractor_beats_key')[];
}

/**
 * Classical item analysis. Upper and lower groups are the top and bottom 27 % of students by
 * total mark (at least 1 student each); with fewer than 6 submissions discrimination is null.
 */
export function analyzeItems(snapshot: ExamSnapshot, subs: ScoredSubmission[]): ItemStats[] {
  const ranked = subs.map((s) => ({ s, mark: submissionScore(s).on20 })).sort((a, b) => b.mark - a.mark);
  const g = Math.max(1, Math.round(ranked.length * 0.27));
  const upper = new Set(ranked.slice(0, g).map((r) => r.s.id));
  const lower = new Set(ranked.slice(-g).map((r) => r.s.id));
  const enough = ranked.length >= 6;

  return snapshot.items.map((item) => {
    const rows = subs.map((s) => ({ sid: s.id, it: s.items.find((x) => x.pos === item.pos) })).filter((r) => r.it && !PENDING.has(r.it.status));
    const ratio = (it: { points: number; max: number }) => (it.max > 0 ? it.points / it.max : 0);
    const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
    const difficulty = mean(rows.map((r) => ratio(r.it!)));
    const answeredRate = rows.length ? rows.filter((r) => r.it!.status !== 'unanswered').length / rows.length : 0;
    const up = rows.filter((r) => upper.has(r.sid)).map((r) => ratio(r.it!));
    const low = rows.filter((r) => lower.has(r.sid)).map((r) => ratio(r.it!));
    const discrimination = enough && up.length && low.length ? mean(up) - mean(low) : null;

    const stats: ItemStats = {
      pos: item.pos,
      questionId: item.questionId,
      type: item.payload.type,
      max: item.points,
      scored: rows.length,
      answeredRate: round2(answeredRate),
      difficulty: round2(difficulty),
      discrimination: discrimination === null ? null : round2(discrimination),
      flags: [],
    };

    const p = item.payload;
    if ('options' in p) {
      stats.options = p.options.map((o) => {
        const picks = rows.filter((r) => {
          const resp = r.it!.response;
          return Array.isArray(resp) ? resp.includes(o.id) : resp === o.id;
        });
        return { id: o.id, correct: o.correct, picked: picks.length, upper: picks.filter((r) => upper.has(r.sid)).length, lower: picks.filter((r) => lower.has(r.sid)).length };
      });
      const key = stats.options.filter((o) => o.correct);
      const bestKey = Math.max(0, ...key.map((o) => o.picked));
      if (stats.options.some((o) => !o.correct && o.picked > bestKey && o.picked >= 2)) stats.flags.push('distractor_beats_key');
    }
    if (rows.length >= 5) {
      if (difficulty < 0.2) stats.flags.push('very_hard');
      if (difficulty > 0.9) stats.flags.push('very_easy');
    }
    if (discrimination !== null) {
      if (discrimination < 0) stats.flags.push('negative_discrimination');
      else if (discrimination < 0.2) stats.flags.push('weak_discrimination');
    }
    return stats;
  });
}

export interface ObjectiveMastery {
  objectiveId: string;
  items: number[];
  /** Class mean fraction of the points on this objective's items. */
  mean: number;
  perStudent: { studentId: string; ratio: number }[];
}

/** Mastery per learning objective, from the items tagged with it (pending AI items left out). */
export function objectiveMastery(snapshot: ExamSnapshot, subs: ScoredSubmission[]): ObjectiveMastery[] {
  const byObjective = new Map<string, number[]>();
  for (const it of snapshot.items) for (const o of it.objectiveIds) byObjective.set(o, [...(byObjective.get(o) ?? []), it.pos]);
  return [...byObjective.entries()].map(([objectiveId, positions]) => {
    const perStudent: { studentId: string; ratio: number }[] = [];
    for (const s of subs) {
      let pts = 0;
      let max = 0;
      for (const it of s.items) {
        if (!positions.includes(it.pos) || PENDING.has(it.status)) continue;
        pts += it.points;
        max += it.max;
      }
      if (max > 0) for (const sid of s.studentIds) perStudent.push({ studentId: sid, ratio: round2(pts / max) });
    }
    const mean = perStudent.length ? perStudent.reduce((a, r) => a + r.ratio, 0) / perStudent.length : 0;
    return { objectiveId, items: positions, mean: round2(mean), perStudent };
  });
}
