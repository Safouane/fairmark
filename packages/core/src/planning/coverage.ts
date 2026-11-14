import { round2 } from '../grading/grade.ts';
import type { Sheet } from '../roster.ts';
import { weeksBetween, type IsoWeek } from './calendar.ts';

/** One lesson of a class's annual progression. `order` is its place in the curriculum. */
export interface PlannedLesson {
  nodeId: string;
  week: IsoWeek;
  order: number;
}

/** What the cahier de textes says about a lesson: taught in some sessions, finished or not. */
export interface LessonLog {
  nodeId: string;
  sessions: number;
  done: boolean;
}

export interface Coverage {
  total: number;
  done: number;
  started: number;
  /** Lessons planned up to and including the current week. */
  plannedToDate: number;
  /** Lessons planned by now and not finished. */
  behind: string[];
  /** Finished, though planned for a later week. */
  ahead: string[];
  /** done / total */
  ratio: number;
  /** plannedToDate / total: where the class should be. */
  expected: number;
}

const byPlan = (a: PlannedLesson, b: PlannedLesson) => (a.week === b.week ? a.order - b.order : a.week < b.week ? -1 : 1);

/** Planned vs actual: the first thing an inspector checks. */
export function coverage(plan: PlannedLesson[], logs: LessonLog[], currentWeek: IsoWeek): Coverage {
  const log = new Map(logs.map((l) => [l.nodeId, l]));
  const sorted = [...plan].sort(byPlan);
  const due = sorted.filter((p) => weeksBetween(p.week, currentWeek) >= 0);
  const done = sorted.filter((p) => log.get(p.nodeId)?.done);
  const total = sorted.length;
  return {
    total,
    done: done.length,
    started: sorted.filter((p) => (log.get(p.nodeId)?.sessions ?? 0) > 0 && !log.get(p.nodeId)?.done).length,
    plannedToDate: due.length,
    behind: due.filter((p) => !log.get(p.nodeId)?.done).map((p) => p.nodeId),
    ahead: done.filter((p) => weeksBetween(p.week, currentWeek) < 0).map((p) => p.nodeId),
    ratio: total ? round2(done.length / total) : 0,
    expected: total ? round2(due.length / total) : 0,
  };
}

/**
 * What the next session of a class should cover: the lesson in progress (not marked finished),
 * else the first unfinished lesson of the progression.
 */
export function nextLesson(plan: PlannedLesson[], logs: LessonLog[]): { nodeId: string; continuing: boolean } | null {
  const log = new Map(logs.map((l) => [l.nodeId, l]));
  const sorted = [...plan].sort(byPlan);
  const inProgress = sorted.find((p) => (log.get(p.nodeId)?.sessions ?? 0) > 0 && !log.get(p.nodeId)?.done);
  if (inProgress) return { nodeId: inProgress.nodeId, continuing: true };
  const next = sorted.find((p) => !log.get(p.nodeId)?.done);
  return next ? { nodeId: next.nodeId, continuing: false } : null;
}

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * Reads an annual progression from a spreadsheet: any row that names a lesson (by code or by
 * title) and gives a school week ("12", "S12", "Semaine 12", "الأسبوع 12").
 */
export function parseProgression(sheets: Sheet[], lessons: { id: string; code: string | null; title: string }[]): { rows: { nodeId: string; week: number }[]; unmatched: string[] } {
  const byKey = new Map<string, string>();
  for (const l of lessons) {
    byKey.set(norm(l.title), l.id);
    if (l.code) byKey.set(norm(l.code), l.id);
  }
  const rows: { nodeId: string; week: number }[] = [];
  const unmatched: string[] = [];
  const seen = new Set<string>();
  for (const sheet of sheets)
    for (const row of sheet.rows) {
      const cells = row.map((c) => (c === null || c === undefined ? '' : String(c).trim())).filter(Boolean);
      if (cells.length < 2) continue;
      let week: number | null = null;
      let nodeId: string | null = null;
      let label: string | null = null;
      for (const c of cells) {
        const w = /^(?:s|sem(?:aine)?|week|w|الأسبوع|أسبوع)?\s*\.?\s*(\d{1,2})$/i.exec(c);
        if (week === null && w && Number(w[1]) >= 1 && Number(w[1]) <= 45) {
          week = Number(w[1]);
          continue;
        }
        const id = byKey.get(norm(c));
        if (id && !nodeId) nodeId = id;
        else if (!label && /\p{L}/u.test(c) && c.length > 3) label = c;
      }
      if (week === null) continue;
      if (nodeId && !seen.has(nodeId)) {
        seen.add(nodeId);
        rows.push({ nodeId, week });
      } else if (!nodeId && label) unmatched.push(label);
    }
  return { rows, unmatched };
}

// ── Support groups ─────────────────────────────────────────────────────────────────────────

export interface ObjectiveResult {
  examVersionId: string;
  examTitle: string;
  objectiveId: string;
  perStudent: { studentId: string; ratio: number }[];
}

export interface GroupSuggestion {
  examVersionId: string;
  examTitle: string;
  objectiveId: string;
  studentIds: string[];
  /** Mean mastery of the suggested students on this objective. */
  mean: number;
}

/**
 * After an assessment: "7 students below 50 % on objective 3.2 — create a support group?"
 * Students already in an open group for that objective are left out.
 */
export function suggestGroups(results: ObjectiveResult[], o: { threshold?: number; minStudents?: number; alreadyHelped?: (objectiveId: string, studentId: string) => boolean } = {}): GroupSuggestion[] {
  const threshold = o.threshold ?? 0.5;
  const min = o.minStudents ?? 3;
  const out: GroupSuggestion[] = [];
  for (const r of results) {
    const low = r.perStudent.filter((p) => p.ratio < threshold && !o.alreadyHelped?.(r.objectiveId, p.studentId));
    if (low.length < min) continue;
    out.push({
      examVersionId: r.examVersionId,
      examTitle: r.examTitle,
      objectiveId: r.objectiveId,
      studentIds: low.map((p) => p.studentId),
      mean: round2(low.reduce((a, p) => a + p.ratio, 0) / low.length),
    });
  }
  return out.sort((a, b) => b.studentIds.length - a.studentIds.length || a.mean - b.mean);
}

/** Mean mastery of a group, from per-student ratios (several assessments are averaged per student first). */
export function groupMean(rows: { studentId: string; ratio: number }[], studentIds: string[]): { mean: number | null; n: number } {
  const want = new Set(studentIds);
  const per = new Map<string, number[]>();
  for (const r of rows) if (want.has(r.studentId)) per.set(r.studentId, [...(per.get(r.studentId) ?? []), r.ratio]);
  const means = [...per.values()].map((v) => v.reduce((a, b) => a + b, 0) / v.length);
  return { mean: means.length ? round2(means.reduce((a, b) => a + b, 0) / means.length) : null, n: means.length };
}
