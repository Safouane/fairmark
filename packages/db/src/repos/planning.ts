import { newId } from '@fairmark/core/ids';
import {
  addDays,
  coverage,
  defaultYear,
  isIsoDate,
  isIsoWeek,
  isoWeek,
  nextLesson,
  occurrences,
  weekMonday,
  type Break,
  type Coverage,
  type IsoDate,
  type IsoWeek,
  type LessonLog,
  type PlannedLesson,
} from '@fairmark/core/planning';
import type { Store } from '../store.ts';
import { RepoError } from './banks.ts';

const nowIso = () => new Date().toISOString();
const upsertMeta = 'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value';
const oneLine = (s: string | null | undefined, max = 500) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// ── School year and breaks ─────────────────────────────────────────────────────────────────

export interface CalendarBreak extends Break {
  id: string;
  label: string;
}

export interface SchoolCalendar {
  start: IsoDate;
  end: IsoDate;
  breaks: CalendarBreak[];
}

export async function getCalendar(db: Store, today: IsoDate): Promise<SchoolCalendar> {
  const def = defaultYear(today);
  const start = (await db.getMeta('year_start')) ?? def.start;
  const end = (await db.getMeta('year_end')) ?? def.end;
  const rows = await db.select<{ id: string; start_date: string; end_date: string; label: string }>('SELECT * FROM calendar_breaks ORDER BY start_date');
  return { start, end, breaks: rows.map((r) => ({ id: r.id, start: r.start_date, end: r.end_date, label: r.label })) };
}

export async function setSchoolYear(db: Store, start: IsoDate, end: IsoDate): Promise<void> {
  if (!isIsoDate(start) || !isIsoDate(end) || end <= start) throw new RepoError('invalid', 'Invalid school year', 'err.dates');
  await db.write((tx) => {
    tx.exec(upsertMeta, ['year_start', start]);
    tx.exec(upsertMeta, ['year_end', end]);
    tx.log({ kind: 'calendar.year_set', entity: null, payload: { start, end }, evidence: [] });
  });
}

export async function addBreak(db: Store, b: { start: IsoDate; end: IsoDate; label: string }): Promise<string> {
  const label = oneLine(b.label, 120);
  if (!isIsoDate(b.start) || !isIsoDate(b.end) || b.end < b.start) throw new RepoError('invalid', 'Invalid dates', 'err.dates');
  if (!label) throw new RepoError('invalid', 'A name is required', 'err.titleRequired');
  const id = newId();
  await db.write((tx) => {
    tx.exec('INSERT INTO calendar_breaks (id, start_date, end_date, label) VALUES (?, ?, ?, ?)', [id, b.start, b.end, label]);
    tx.log({ kind: 'calendar.break_added', entity: `calendar_break:${id}`, payload: { start: b.start, end: b.end, label }, evidence: [] });
  });
  return id;
}

export async function removeBreak(db: Store, id: string): Promise<void> {
  await db.write(async (tx) => {
    const [b] = await db.select<{ start_date: string; end_date: string; label: string }>('SELECT * FROM calendar_breaks WHERE id = ?', [id]);
    if (!b) throw new RepoError('not_found', 'Not found', 'err.notFound');
    tx.exec('DELETE FROM calendar_breaks WHERE id = ?', [id]);
    tx.log({ kind: 'calendar.break_removed', entity: `calendar_break:${id}`, payload: { start: b.start_date, end: b.end_date, label: b.label }, evidence: [] });
  });
}

// ── Timetable ──────────────────────────────────────────────────────────────────────────────

export interface TimetableSlot {
  id: string;
  classId: string;
  className: string;
  weekday: number;
  start: string;
  end: string;
  createdAt: string;
}

export async function listSlots(db: Store): Promise<TimetableSlot[]> {
  const rows = await db.select<{ id: string; class_id: string; class_name: string; weekday: number; start_time: string; end_time: string; created_at: string }>(
    `SELECT t.id, t.class_id, c.name AS class_name, t.weekday, t.start_time, t.end_time, t.created_at
       FROM timetable_slots t JOIN classes c ON c.id = t.class_id WHERE t.removed_at IS NULL ORDER BY t.weekday, t.start_time`,
  );
  return rows.map((r) => ({ id: r.id, classId: r.class_id, className: r.class_name, weekday: Number(r.weekday), start: r.start_time, end: r.end_time, createdAt: r.created_at }));
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export async function addSlot(db: Store, s: { classId: string; weekday: number; start: string; end: string }): Promise<string> {
  if (!(s.weekday >= 1 && s.weekday <= 7) || !TIME.test(s.start) || !TIME.test(s.end) || s.end <= s.start) throw new RepoError('invalid', 'Invalid time slot', 'err.slot');
  const id = newId();
  await db.write(async (tx) => {
    const overlap = await db.select<{ id: string }>(
      'SELECT id FROM timetable_slots WHERE removed_at IS NULL AND weekday = ? AND start_time < ? AND end_time > ?',
      [s.weekday, s.end, s.start],
    );
    if (overlap.length) throw new RepoError('duplicate', 'Overlaps another slot', 'err.slotOverlap');
    tx.exec('INSERT INTO timetable_slots (id, class_id, weekday, start_time, end_time, created_at) VALUES (?, ?, ?, ?, ?, ?)', [id, s.classId, s.weekday, s.start, s.end, nowIso()]);
    tx.log({ kind: 'timetable.slot_added', entity: `timetable_slot:${id}`, payload: { classId: s.classId, weekday: s.weekday, start: s.start, end: s.end }, evidence: [] });
  });
  return id;
}

/** Removes a slot from now on; sessions already generated (and logged) stay. Planned future ones go. */
export async function removeSlot(db: Store, id: string, today: IsoDate): Promise<void> {
  await db.write(async (tx) => {
    const [s] = await db.select<{ class_id: string; weekday: number; start_time: string; end_time: string }>('SELECT * FROM timetable_slots WHERE id = ? AND removed_at IS NULL', [id]);
    if (!s) throw new RepoError('not_found', 'Not found', 'err.notFound');
    tx.exec('UPDATE timetable_slots SET removed_at = ? WHERE id = ?', [nowIso(), id]);
    tx.exec("DELETE FROM lesson_sessions WHERE slot_id = ? AND status = 'planned' AND date >= ?", [id, today]);
    tx.log({ kind: 'timetable.slot_removed', entity: `timetable_slot:${id}`, payload: { classId: s.class_id, weekday: Number(s.weekday), start: s.start_time, end: s.end_time }, evidence: [] });
  });
}

// ── Progression ────────────────────────────────────────────────────────────────────────────

export async function getClassSubject(db: Store, classId: string): Promise<string | null> {
  const [r] = await db.select<{ subject_node_id: string }>('SELECT subject_node_id FROM class_subjects WHERE class_id = ?', [classId]);
  return r?.subject_node_id ?? null;
}

export async function setClassSubject(db: Store, classId: string, subjectId: string): Promise<void> {
  await db.write(async (tx) => {
    const [n] = await db.select<{ kind: string; title: string }>('SELECT kind, title FROM curriculum_nodes WHERE id = ?', [subjectId]);
    if (n?.kind !== 'subject') throw new RepoError('invalid', 'Not a subject', 'err.invalid');
    if ((await getClassSubject(db, classId)) === subjectId) return;
    tx.exec('INSERT INTO class_subjects (class_id, subject_node_id) VALUES (?, ?) ON CONFLICT(class_id) DO UPDATE SET subject_node_id = excluded.subject_node_id', [classId, subjectId]);
    tx.log({ kind: 'class.subject_set', entity: `class:${classId}`, payload: { subjectId, subject: n.title }, evidence: [] });
  });
}

export interface ProgressionLesson {
  nodeId: string;
  code: string | null;
  title: string;
  unitTitle: string;
  /** Curriculum order (units, then lessons). */
  order: number;
  week: IsoWeek | null;
}

/** The subject's lessons in curriculum order, with the week each is planned for this class. */
export async function getProgression(db: Store, classId: string): Promise<{ subjectId: string | null; lessons: ProgressionLesson[] }> {
  const subjectId = await getClassSubject(db, classId);
  if (!subjectId) return { subjectId: null, lessons: [] };
  const rows = await db.select<{ id: string; code: string | null; title: string; unit_title: string; week: string | null }>(
    `SELECT l.id, l.code, l.title, u.title AS unit_title, p.planned_week AS week
       FROM curriculum_nodes u JOIN curriculum_nodes l ON l.parent_id = u.id AND l.kind = 'lesson'
       LEFT JOIN progressions p ON p.node_id = l.id AND p.class_id = ?
      WHERE u.parent_id = ? AND u.kind = 'unit'
      ORDER BY u.position, u.title, l.position, l.title`,
    [classId, subjectId],
  );
  return { subjectId, lessons: rows.map((r, i) => ({ nodeId: r.id, code: r.code, title: r.title, unitTitle: r.unit_title, order: i, week: r.week })) };
}

/** Sets (or clears, with week null) the planned week of lessons for a class, as one logged change. */
export async function setProgression(db: Store, classId: string, entries: { nodeId: string; week: IsoWeek | null }[], source = 'edit'): Promise<number> {
  for (const e of entries) if (e.week !== null && !isIsoWeek(e.week)) throw new RepoError('invalid', 'Invalid week', 'err.invalid');
  return db.write(async (tx) => {
    const current = new Map((await db.select<{ node_id: string; planned_week: string }>('SELECT node_id, planned_week FROM progressions WHERE class_id = ?', [classId])).map((r) => [r.node_id, r.planned_week]));
    const changed = entries.filter((e) => (current.get(e.nodeId) ?? null) !== e.week);
    for (const e of changed) {
      if (e.week === null) tx.exec('DELETE FROM progressions WHERE class_id = ? AND node_id = ?', [classId, e.nodeId]);
      else
        tx.exec('INSERT INTO progressions (id, class_id, node_id, planned_week) VALUES (?, ?, ?, ?) ON CONFLICT(class_id, node_id) DO UPDATE SET planned_week = excluded.planned_week', [
          newId(),
          classId,
          e.nodeId,
          e.week,
        ]);
    }
    if (changed.length) tx.log({ kind: 'progression.set', entity: `class:${classId}`, payload: { source, entries: changed.map((e) => ({ nodeId: e.nodeId, week: e.week })) }, evidence: [] });
    return changed.length;
  });
}

/** Same level, same plan: copies one class's subject and progression to another. */
export async function copyProgression(db: Store, fromClassId: string, toClassId: string): Promise<number> {
  const from = await getProgression(db, fromClassId);
  if (!from.subjectId) throw new RepoError('invalid', 'No progression to copy', 'err.noProgression');
  await setClassSubject(db, toClassId, from.subjectId);
  const target = await getProgression(db, toClassId);
  const weeks = new Map(from.lessons.map((l) => [l.nodeId, l.week]));
  return setProgression(db, toClassId, target.lessons.map((l) => ({ nodeId: l.nodeId, week: weeks.get(l.nodeId) ?? null })), `copy:${fromClassId}`);
}

// ── Sessions (the cahier de textes) ────────────────────────────────────────────────────────

export type SessionStatus = 'planned' | 'delivered' | 'postponed' | 'cancelled';

export interface LessonSession {
  id: string;
  classId: string;
  className: string;
  date: IsoDate;
  period: string | null;
  status: SessionStatus;
  reason: string | null;
  note: string | null;
  slotId: string | null;
  nodes: { nodeId: string; code: string | null; title: string; done: boolean }[];
}

/**
 * Creates the planned sessions of the timetable between two dates (only those not created yet,
 * never before the week the slot was added, never outside the school year). Returns how many.
 */
export async function ensureSessions(db: Store, from: IsoDate, to: IsoDate, today: IsoDate): Promise<number> {
  const cal = await getCalendar(db, today);
  const lo = from < cal.start ? cal.start : from;
  const hi = to > cal.end ? cal.end : to;
  if (hi < lo) return 0;
  const slots = await listSlots(db);
  if (!slots.length) return 0;
  const occ = occurrences(slots, lo, hi, cal.breaks).filter((o) => {
    const s = slots.find((x) => x.id === o.slotId)!;
    return o.date >= weekMonday(isoWeek(s.createdAt.slice(0, 10)));
  });
  if (!occ.length) return 0;
  const existing = new Set(
    (await db.select<{ slot_id: string; date: string }>('SELECT slot_id, date FROM lesson_sessions WHERE slot_id IS NOT NULL AND date BETWEEN ? AND ?', [lo, hi])).map((r) => `${r.slot_id}|${r.date}`),
  );
  const missing = occ.filter((o) => !existing.has(`${o.slotId}|${o.date}`));
  if (!missing.length) return 0;
  await db.write((tx) => {
    const now = nowIso();
    for (const o of missing)
      tx.exec('INSERT OR IGNORE INTO lesson_sessions (id, class_id, date, period, status, updated_at, slot_id) VALUES (?, ?, ?, ?, ?, ?, ?)', [newId(), o.classId, o.date, o.period, 'planned', now, o.slotId]);
  });
  return missing.length;
}

export async function listSessions(db: Store, q: { from: IsoDate; to: IsoDate; classId?: string; status?: SessionStatus }): Promise<LessonSession[]> {
  const where = ['s.date BETWEEN ? AND ?'];
  const params: string[] = [q.from, q.to];
  if (q.classId) where.push('s.class_id = ?'), params.push(q.classId);
  if (q.status) where.push('s.status = ?'), params.push(q.status);
  const rows = await db.select<{ id: string; class_id: string; class_name: string; date: string; period: string | null; status: SessionStatus; reason: string | null; note: string | null; slot_id: string | null }>(
    `SELECT s.id, s.class_id, c.name AS class_name, s.date, s.period, s.status, s.reason, s.note, s.slot_id
       FROM lesson_sessions s JOIN classes c ON c.id = s.class_id WHERE ${where.join(' AND ')} ORDER BY s.date, s.period, c.name`,
    params,
  );
  if (!rows.length) return [];
  const nodes = await db.select<{ session_id: string; node_id: string; code: string | null; title: string; done: number }>(
    `SELECT sn.session_id, sn.node_id, n.code, n.title, sn.done FROM lesson_session_nodes sn JOIN curriculum_nodes n ON n.id = sn.node_id
      WHERE sn.session_id IN (SELECT s.id FROM lesson_sessions s WHERE ${where.join(' AND ')})`,
    params,
  );
  const bySession = new Map<string, LessonSession['nodes']>();
  for (const n of nodes) bySession.set(n.session_id, [...(bySession.get(n.session_id) ?? []), { nodeId: n.node_id, code: n.code, title: n.title, done: Number(n.done) === 1 }]);
  return rows.map((r) => ({
    id: r.id,
    classId: r.class_id,
    className: r.class_name,
    date: r.date,
    period: r.period,
    status: r.status,
    reason: r.reason,
    note: r.note,
    slotId: r.slot_id,
    nodes: bySession.get(r.id) ?? [],
  }));
}

/** An extra session outside the timetable (catch-up lesson, swapped hour…). */
export async function addSession(db: Store, s: { classId: string; date: IsoDate; period?: string | null }): Promise<string> {
  if (!isIsoDate(s.date)) throw new RepoError('invalid', 'Invalid date', 'err.dates');
  const id = newId();
  await db.write((tx) => {
    tx.exec('INSERT INTO lesson_sessions (id, class_id, date, period, status, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [id, s.classId, s.date, oneLine(s.period, 40) || null, 'planned', nowIso()]);
  });
  return id;
}

export interface SessionOutcome {
  status: 'delivered' | 'postponed' | 'cancelled';
  /** Delivered: what was taught, and whether the session finished each lesson. */
  nodes?: { nodeId: string; done: boolean }[];
  reason?: string;
  note?: string;
}

/**
 * The one-click action of the Today screen: delivered (with the lessons covered), postponed or
 * cancelled (with a reason). Logged with everything an inspector needs to read the entry alone.
 */
export async function logSession(db: Store, id: string, o: SessionOutcome): Promise<void> {
  const reason = oneLine(o.reason);
  const note = oneLine(o.note, 1000);
  if (o.status !== 'delivered' && !reason) throw new RepoError('invalid', 'A reason is required', 'err.reasonRequired');
  if (o.status === 'delivered' && !o.nodes?.length) throw new RepoError('invalid', 'Choose the lesson taught', 'err.lessonRequired');
  await db.write(async (tx) => {
    const [s] = await db.select<{ class_id: string; class_name: string; date: string; period: string | null; status: SessionStatus }>(
      'SELECT s.class_id, c.name AS class_name, s.date, s.period, s.status FROM lesson_sessions s JOIN classes c ON c.id = s.class_id WHERE s.id = ?',
      [id],
    );
    if (!s) throw new RepoError('not_found', 'Session not found', 'err.notFound');
    if (s.status !== 'planned') throw new RepoError('invalid', 'Already logged', 'err.alreadyLogged');
    const nodes = o.status === 'delivered' ? o.nodes! : [];
    const titles = nodes.length
      ? await db.select<{ id: string; code: string | null; title: string }>(`SELECT id, code, title FROM curriculum_nodes WHERE id IN (${nodes.map(() => '?').join(',')})`, nodes.map((n) => n.nodeId))
      : [];
    if (titles.length !== nodes.length) throw new RepoError('not_found', 'Lesson not found', 'err.notFound');
    tx.exec('UPDATE lesson_sessions SET status = ?, reason = ?, note = ?, updated_at = ? WHERE id = ?', [o.status, reason || null, note || null, nowIso(), id]);
    tx.exec('DELETE FROM lesson_session_nodes WHERE session_id = ?', [id]);
    for (const n of nodes) tx.exec('INSERT INTO lesson_session_nodes (session_id, node_id, done) VALUES (?, ?, ?)', [id, n.nodeId, n.done ? 1 : 0]);
    const t = new Map(titles.map((x) => [x.id, x]));
    tx.log({
      kind: `lesson.${o.status}`,
      entity: `lesson_session:${id}`,
      payload: {
        classId: s.class_id,
        className: s.class_name,
        date: s.date,
        period: s.period,
        lessons: nodes.map((n) => ({ nodeId: n.nodeId, code: t.get(n.nodeId)!.code, title: t.get(n.nodeId)!.title, done: n.done })),
        reason: reason || null,
        note: note || null,
      },
      evidence: [],
    });
  });
}

/** Corrects a mistaken entry: the session goes back to "planned", with a correction event (history is kept). */
export async function reopenSession(db: Store, id: string, reason: string): Promise<void> {
  const why = oneLine(reason);
  await db.write(async (tx) => {
    const [s] = await db.select<{ status: SessionStatus; date: string; class_id: string }>('SELECT status, date, class_id FROM lesson_sessions WHERE id = ?', [id]);
    if (!s) throw new RepoError('not_found', 'Session not found', 'err.notFound');
    if (s.status === 'planned') return;
    tx.exec("UPDATE lesson_sessions SET status = 'planned', reason = NULL, note = NULL, updated_at = ? WHERE id = ?", [nowIso(), id]);
    tx.exec('DELETE FROM lesson_session_nodes WHERE session_id = ?', [id]);
    tx.log({ kind: 'lesson.reopened', entity: `lesson_session:${id}`, payload: { classId: s.class_id, date: s.date, was: s.status, reason: why || null }, evidence: [] });
  });
}

// ── Coverage ───────────────────────────────────────────────────────────────────────────────

export async function lessonLogs(db: Store, classId: string): Promise<LessonLog[]> {
  const rows = await db.select<{ node_id: string; sessions: number; done: number }>(
    `SELECT sn.node_id, COUNT(*) AS sessions, MAX(sn.done) AS done FROM lesson_session_nodes sn JOIN lesson_sessions s ON s.id = sn.session_id
      WHERE s.class_id = ? AND s.status = 'delivered' GROUP BY sn.node_id`,
    [classId],
  );
  return rows.map((r) => ({ nodeId: r.node_id, sessions: Number(r.sessions), done: Number(r.done) === 1 }));
}

export interface ClassCoverage extends Coverage {
  classId: string;
  className: string;
  /** Lessons planned by now and not finished, with titles. */
  behindLessons: { nodeId: string; title: string; week: IsoWeek }[];
  /** Postponed or cancelled sessions this year, with their reasons. */
  gaps: { date: IsoDate; status: SessionStatus; reason: string | null }[];
  next: { nodeId: string; title: string; code: string | null; continuing: boolean } | null;
}

export async function classCoverage(db: Store, classId: string, today: IsoDate): Promise<ClassCoverage | null> {
  const [c] = await db.select<{ name: string }>('SELECT name FROM classes WHERE id = ?', [classId]);
  if (!c) return null;
  const { lessons } = await getProgression(db, classId);
  const plan: PlannedLesson[] = lessons.filter((l) => l.week).map((l) => ({ nodeId: l.nodeId, week: l.week!, order: l.order }));
  const logs = await lessonLogs(db, classId);
  const cov = coverage(plan, logs, isoWeek(today));
  const byId = new Map(lessons.map((l) => [l.nodeId, l]));
  const nx = nextLesson(plan, logs);
  const cal = await getCalendar(db, today);
  const gaps = await db.select<{ date: string; status: SessionStatus; reason: string | null }>(
    "SELECT date, status, reason FROM lesson_sessions WHERE class_id = ? AND status IN ('postponed', 'cancelled') AND date BETWEEN ? AND ? ORDER BY date",
    [classId, cal.start, cal.end],
  );
  return {
    ...cov,
    classId,
    className: c.name,
    behindLessons: cov.behind.map((id) => ({ nodeId: id, title: byId.get(id)!.title, week: byId.get(id)!.week! })),
    gaps,
    next: nx ? { nodeId: nx.nodeId, title: byId.get(nx.nodeId)!.title, code: byId.get(nx.nodeId)!.code, continuing: nx.continuing } : null,
  };
}

/** Coverage of every class that has a progression (Today and the dossier). */
export async function allCoverage(db: Store, today: IsoDate): Promise<ClassCoverage[]> {
  const classes = await db.select<{ class_id: string }>('SELECT DISTINCT class_id FROM progressions');
  const out = await Promise.all(classes.map((c) => classCoverage(db, c.class_id, today)));
  return out.filter((c): c is ClassCoverage => c !== null).sort((a, b) => a.className.localeCompare(b.className));
}

/** Sessions of the last two weeks still not filled in ("dossier readiness"). */
export async function unloggedSessions(db: Store, today: IsoDate): Promise<LessonSession[]> {
  const from = addDays(weekMonday(isoWeek(today)), -7);
  return listSessions(db, { from, to: addDays(today, -1), status: 'planned' });
}
