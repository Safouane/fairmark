/**
 * School calendar arithmetic on plain local dates ("YYYY-MM-DD"), never on Date objects in a
 * time zone: a session on Monday stays on Monday whatever the PC's clock settings.
 */

/** Local date as YYYY-MM-DD. */
export type IsoDate = string;
/** ISO-8601 week, e.g. "2026-W46". */
export type IsoWeek = string;

const DAY = 86_400_000;
const toUtc = (d: IsoDate) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
const fromUtc = (ms: number): IsoDate => new Date(ms).toISOString().slice(0, 10);

export const isIsoDate = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s) && fromUtc(toUtc(s)) === s;
export const isIsoWeek = (s: string): boolean => /^\d{4}-W\d{2}$/.test(s);

export function addDays(d: IsoDate, n: number): IsoDate {
  return fromUtc(toUtc(d) + n * DAY);
}

export function daysBetween(a: IsoDate, b: IsoDate): number {
  return Math.round((toUtc(b) - toUtc(a)) / DAY);
}

/** 1 = Monday … 7 = Sunday. */
export function weekday(d: IsoDate): number {
  return ((new Date(toUtc(d)).getUTCDay() + 6) % 7) + 1;
}

/** The local calendar date of a timestamp in the given (or the PC's) time zone. */
export function localIsoDate(ms: number, tz?: string): IsoDate {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function isoWeek(d: IsoDate): IsoWeek {
  const thursday = addDays(d, 4 - weekday(d));
  const year = Number(thursday.slice(0, 4));
  const week = Math.floor(daysBetween(`${year}-01-01`, thursday) / 7) + 1;
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** Monday of an ISO week. */
export function weekMonday(w: IsoWeek): IsoDate {
  const year = Number(w.slice(0, 4));
  const week = Number(w.slice(6));
  const jan4 = `${year}-01-04`;
  return addDays(addDays(jan4, 1 - weekday(jan4)), (week - 1) * 7);
}

export const addWeeks = (w: IsoWeek, n: number): IsoWeek => isoWeek(addDays(weekMonday(w), n * 7));

/** Weeks from a to b (negative when b is before a). */
export const weeksBetween = (a: IsoWeek, b: IsoWeek): number => Math.round(daysBetween(weekMonday(a), weekMonday(b)) / 7);

export interface Break {
  start: IsoDate;
  end: IsoDate;
}

export const inBreak = (d: IsoDate, breaks: Break[]): boolean => breaks.some((b) => d >= b.start && d <= b.end);

/** A week counts as a holiday week when every school day (Mon–Fri) falls in a break. */
export function isBreakWeek(w: IsoWeek, breaks: Break[]): boolean {
  const mon = weekMonday(w);
  for (let i = 0; i < 5; i++) if (!inBreak(addDays(mon, i), breaks)) return false;
  return true;
}

/**
 * School week number (S1, S2…) as teachers and official progressions count them: weeks since
 * the start of the year, holiday weeks not counted. Returns null for a holiday week or a date
 * before the year starts.
 */
export function schoolWeekNumber(yearStart: IsoDate, w: IsoWeek, breaks: Break[]): number | null {
  const first = isoWeek(yearStart);
  if (weeksBetween(first, w) < 0 || isBreakWeek(w, breaks)) return null;
  let n = 0;
  for (let x = first; weeksBetween(x, w) >= 0; x = addWeeks(x, 1)) if (!isBreakWeek(x, breaks)) n++;
  return n;
}

/** Inverse of schoolWeekNumber: the ISO week of school week n. */
export function schoolWeekToIso(yearStart: IsoDate, n: number, breaks: Break[]): IsoWeek {
  let x = isoWeek(yearStart);
  let count = 0;
  for (let guard = 0; guard < 120; guard++, x = addWeeks(x, 1)) {
    if (isBreakWeek(x, breaks)) continue;
    if (++count === n) return x;
  }
  return x;
}

export interface Slot {
  id: string;
  classId: string;
  /** 1 = Monday … 7 = Sunday. */
  weekday: number;
  start: string;
  end: string;
}

export interface Occurrence {
  slotId: string;
  classId: string;
  date: IsoDate;
  period: string;
}

/** Every timetable slot occurrence between two dates (inclusive), outside breaks. */
export function occurrences(slots: Slot[], from: IsoDate, to: IsoDate, breaks: Break[]): Occurrence[] {
  const out: Occurrence[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (inBreak(d, breaks)) continue;
    const wd = weekday(d);
    for (const s of slots) if (s.weekday === wd) out.push({ slotId: s.id, classId: s.classId, date: d, period: `${s.start}–${s.end}` });
  }
  return out.sort((a, b) => (a.date === b.date ? a.period.localeCompare(b.period) : a.date < b.date ? -1 : 1));
}

/** Default school year: 1 September → 30 June, from the date's school year. */
export function defaultYear(today: IsoDate): { start: IsoDate; end: IsoDate } {
  const y = Number(today.slice(0, 4));
  const startYear = Number(today.slice(5, 7)) >= 9 ? y : y - 1;
  return { start: `${startYear}-09-01`, end: `${startYear + 1}-06-30` };
}

/**
 * Spreads lessons over the school weeks: `weeks[i]` school weeks for lesson i (default 1),
 * starting at school week `from`. Holiday weeks are skipped. Returns the ISO week of each lesson.
 */
export function distribute(count: number, o: { yearStart: IsoDate; breaks: Break[]; from?: number; weeks?: number[] | number }): IsoWeek[] {
  const out: IsoWeek[] = [];
  let n = o.from ?? 1;
  for (let i = 0; i < count; i++) {
    out.push(schoolWeekToIso(o.yearStart, n, o.breaks));
    const len = Array.isArray(o.weeks) ? (o.weeks[i] ?? 1) : (o.weeks ?? 1);
    n += Math.max(1, Math.round(len));
  }
  return out;
}
