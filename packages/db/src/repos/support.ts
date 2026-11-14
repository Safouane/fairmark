import { objectiveMastery } from '@fairmark/core/analytics';
import { newId } from '@fairmark/core/ids';
import { groupMean, isIsoDate, suggestGroups, type GroupSuggestion, type IsoDate, type ObjectiveResult } from '@fairmark/core/planning';
import type { Store } from '../store.ts';
import { RepoError } from './banks.ts';
import { getExamVersion } from './exams.ts';
import { scoredSubmissions } from './submissions.ts';

const nowIso = () => new Date().toISOString();
const oneLine = (s: string | null | undefined, max = 500) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export type InterventionKind = 'remediation' | 'support' | 'enrichment';

/** Per-objective, per-student results of one exam version (pending AI answers left out). */
export async function objectiveResults(db: Store, versionId: string): Promise<ObjectiveResult[]> {
  const v = await getExamVersion(db, versionId);
  if (!v) return [];
  const subs = await scoredSubmissions(db, versionId);
  return objectiveMastery(v.snapshot, subs).map((m) => ({ examVersionId: versionId, examTitle: v.snapshot.title, objectiveId: m.objectiveId, perStudent: m.perStudent }));
}

/** Versions with submissions received in a window, newest first. */
async function versionsReceived(db: Store, o: { after?: string; before?: string }): Promise<string[]> {
  const rows = await db.select<{ exam_version_id: string }>(
    `SELECT exam_version_id FROM submissions WHERE (? IS NULL OR received_at > ?) AND (? IS NULL OR received_at < ?)
      GROUP BY exam_version_id ORDER BY MAX(received_at) DESC`,
    [o.after ?? null, o.after ?? null, o.before ?? null, o.before ?? null],
  );
  return rows.map((r) => r.exam_version_id);
}

export interface Suggestion extends GroupSuggestion {
  objectiveCode: string | null;
  objectiveTitle: string;
  students: { id: string; name: string; classId: string; className: string }[];
}

/**
 * "7 students below 50 % on AN.2.2 — create a support group?" from recent assessments (by
 * default the last 60 days). Students already in an open group for the objective are left out.
 */
export async function supportSuggestions(db: Store, o: { since?: string; threshold?: number; minStudents?: number } = {}): Promise<Suggestion[]> {
  const since = o.since ?? new Date(Date.now() - 60 * 86_400_000).toISOString();
  const versions = await versionsReceived(db, { after: since });
  const results = (await Promise.all(versions.map((v) => objectiveResults(db, v)))).flat();
  const helped = new Set(
    (
      await db.select<{ node_id: string; student_id: string }>(
        `SELECT io.node_id, ist.student_id FROM interventions i JOIN intervention_objectives io ON io.intervention_id = i.id
           JOIN intervention_students ist ON ist.intervention_id = i.id WHERE i.status = 'open'`,
      )
    ).map((r) => `${r.node_id}|${r.student_id}`),
  );
  const raw = suggestGroups(results, { threshold: o.threshold, minStudents: o.minStudents, alreadyHelped: (obj, st) => helped.has(`${obj}|${st}`) });
  // one suggestion per objective: the most recent assessment wins
  const seen = new Set<string>();
  const unique = raw.filter((s) => (seen.has(s.objectiveId) ? false : (seen.add(s.objectiveId), true)));
  if (!unique.length) return [];
  const ids = [...new Set(unique.flatMap((s) => s.studentIds))];
  const students = new Map(
    (
      await db.select<{ id: string; last_name: string; first_name: string; class_id: string; class_name: string }>(
        `SELECT s.id, s.last_name, s.first_name, s.class_id, c.name AS class_name FROM students s JOIN classes c ON c.id = s.class_id WHERE s.id IN (${ids.map(() => '?').join(',')})`,
        ids,
      )
    ).map((r) => [r.id, { id: r.id, name: `${r.last_name} ${r.first_name}`, classId: r.class_id, className: r.class_name }]),
  );
  const objectives = new Map(
    (await db.select<{ id: string; code: string | null; title: string }>(`SELECT id, code, title FROM curriculum_nodes WHERE id IN (${unique.map(() => '?').join(',')})`, unique.map((s) => s.objectiveId))).map((r) => [r.id, r]),
  );
  return unique
    .filter((s) => objectives.has(s.objectiveId))
    .map((s) => ({
      ...s,
      objectiveCode: objectives.get(s.objectiveId)!.code,
      objectiveTitle: objectives.get(s.objectiveId)!.title,
      students: s.studentIds
        .map((id) => students.get(id))
        .filter((x): x is Suggestion['students'][number] => !!x)
        .sort((a, b) => a.className.localeCompare(b.className) || a.name.localeCompare(b.name)),
    }));
}

export interface InterventionSummary {
  id: string;
  kind: InterventionKind;
  title: string;
  status: 'open' | 'closed';
  classId: string | null;
  className: string | null;
  students: number;
  objectives: number;
  sessions: number;
  createdAt: string;
  closedAt: string | null;
}

export async function listInterventions(db: Store): Promise<InterventionSummary[]> {
  const rows = await db.select<{ id: string; kind: InterventionKind; title: string; status: 'open' | 'closed'; class_id: string | null; class_name: string | null; students: number; objectives: number; sessions: number; created_at: string; closed_at: string | null }>(
    `SELECT i.id, i.kind, i.title, i.status, i.class_id, c.name AS class_name, i.created_at, i.closed_at,
            (SELECT COUNT(*) FROM intervention_students s WHERE s.intervention_id = i.id) AS students,
            (SELECT COUNT(*) FROM intervention_objectives o WHERE o.intervention_id = i.id) AS objectives,
            (SELECT COUNT(*) FROM intervention_sessions x WHERE x.intervention_id = i.id) AS sessions
       FROM interventions i LEFT JOIN classes c ON c.id = i.class_id ORDER BY i.status = 'closed', i.created_at DESC`,
  );
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    title: r.title,
    status: r.status,
    classId: r.class_id,
    className: r.class_name,
    students: Number(r.students),
    objectives: Number(r.objectives),
    sessions: Number(r.sessions),
    createdAt: r.created_at,
    closedAt: r.closed_at,
  }));
}

export interface NewIntervention {
  kind: InterventionKind;
  title: string;
  plan?: string;
  studentIds: string[];
  objectiveIds: string[];
  sourceExamVersionId?: string | null;
}

export async function createIntervention(db: Store, n: NewIntervention): Promise<string> {
  const title = oneLine(n.title, 200);
  if (!title) throw new RepoError('invalid', 'A title is required', 'err.titleRequired');
  const studentIds = [...new Set(n.studentIds)];
  const objectiveIds = [...new Set(n.objectiveIds)];
  if (!studentIds.length) throw new RepoError('invalid', 'Choose at least one student', 'err.studentsRequired');
  const id = newId();
  await db.write(async (tx) => {
    const classes = await db.select<{ class_id: string; n: number }>(
      `SELECT class_id, COUNT(*) AS n FROM students WHERE id IN (${studentIds.map(() => '?').join(',')}) GROUP BY class_id ORDER BY n DESC`,
      studentIds,
    );
    if (classes.reduce((a, c) => a + Number(c.n), 0) !== studentIds.length) throw new RepoError('not_found', 'Unknown student', 'err.notFound');
    tx.exec('INSERT INTO interventions (id, kind, title, plan, status, created_at, class_id, source_exam_version_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
      id,
      n.kind,
      title,
      n.plan?.trim() || null,
      'open',
      nowIso(),
      classes[0]?.class_id ?? null,
      n.sourceExamVersionId ?? null,
    ]);
    for (const s of studentIds) tx.exec('INSERT INTO intervention_students (intervention_id, student_id) VALUES (?, ?)', [id, s]);
    for (const o of objectiveIds) tx.exec('INSERT INTO intervention_objectives (intervention_id, node_id) VALUES (?, ?)', [id, o]);
    tx.log({
      kind: 'intervention.created',
      entity: `intervention:${id}`,
      payload: { kind: n.kind, title, students: studentIds, objectives: objectiveIds, sourceExamVersionId: n.sourceExamVersionId ?? null, plan: n.plan?.trim() || null },
      evidence: [],
    });
  });
  return id;
}

export async function addInterventionSession(db: Store, id: string, s: { date: IsoDate; note: string }): Promise<string> {
  if (!isIsoDate(s.date)) throw new RepoError('invalid', 'Invalid date', 'err.dates');
  const note = oneLine(s.note, 1000);
  const sid = newId();
  await db.write(async (tx) => {
    const [i] = await db.select<{ status: string }>('SELECT status FROM interventions WHERE id = ?', [id]);
    if (!i) throw new RepoError('not_found', 'Not found', 'err.notFound');
    if (i.status !== 'open') throw new RepoError('invalid', 'This group is closed', 'err.closed');
    tx.exec('INSERT INTO intervention_sessions (id, intervention_id, date, note, created_at) VALUES (?, ?, ?, ?, ?)', [sid, id, s.date, note || null, nowIso()]);
    tx.log({ kind: 'intervention.session', entity: `intervention:${id}`, payload: { sessionId: sid, date: s.date, note: note || null }, evidence: [] });
  });
  return sid;
}

/** The assessment that measures the group's progress afterwards. */
export async function setFollowUp(db: Store, id: string, versionId: string | null): Promise<void> {
  await db.write(async (tx) => {
    const [i] = await db.select<{ follow_up_exam_version_id: string | null }>('SELECT follow_up_exam_version_id FROM interventions WHERE id = ?', [id]);
    if (!i) throw new RepoError('not_found', 'Not found', 'err.notFound');
    if (i.follow_up_exam_version_id === versionId) return;
    tx.exec('UPDATE interventions SET follow_up_exam_version_id = ? WHERE id = ?', [versionId, id]);
    tx.log({ kind: 'intervention.follow_up_set', entity: `intervention:${id}`, payload: { examVersionId: versionId }, evidence: [] });
  });
}

export async function closeIntervention(db: Store, id: string, outcome: string): Promise<void> {
  const text = oneLine(outcome, 1000);
  if (!text) throw new RepoError('invalid', 'Describe the outcome', 'err.outcomeRequired');
  await db.write(async (tx) => {
    const [i] = await db.select<{ status: string }>('SELECT status FROM interventions WHERE id = ?', [id]);
    if (!i) throw new RepoError('not_found', 'Not found', 'err.notFound');
    if (i.status === 'closed') return;
    const m = await interventionMastery(db, id);
    tx.exec("UPDATE interventions SET status = 'closed', closed_at = ?, outcome = ? WHERE id = ?", [nowIso(), text, id]);
    tx.log({ kind: 'intervention.closed', entity: `intervention:${id}`, payload: { outcome: text, before: m.overall.before.mean, after: m.overall.after.mean }, evidence: [] });
  });
}

export interface MasteryPoint {
  mean: number | null;
  n: number;
}

export interface InterventionMastery {
  overall: { before: MasteryPoint; after: MasteryPoint };
  byObjective: { objectiveId: string; before: MasteryPoint; after: MasteryPoint }[];
  byStudent: { studentId: string; before: number | null; after: number | null }[];
}

/**
 * Before / after mastery on the group's objectives. Before: assessments received before the
 * group was created. After: the follow-up assessment when set, else assessments received since.
 */
export async function interventionMastery(db: Store, id: string): Promise<InterventionMastery> {
  const [i] = await db.select<{ created_at: string; follow_up_exam_version_id: string | null }>('SELECT created_at, follow_up_exam_version_id FROM interventions WHERE id = ?', [id]);
  if (!i) throw new RepoError('not_found', 'Not found', 'err.notFound');
  const students = (await db.select<{ student_id: string }>('SELECT student_id FROM intervention_students WHERE intervention_id = ?', [id])).map((r) => r.student_id);
  const objectives = (await db.select<{ node_id: string }>('SELECT node_id FROM intervention_objectives WHERE intervention_id = ?', [id])).map((r) => r.node_id);
  const collect = async (versions: string[]) => (await Promise.all(versions.map((v) => objectiveResults(db, v)))).flat().filter((r) => objectives.includes(r.objectiveId));
  const before = await collect(await versionsReceived(db, { before: i.created_at }));
  const after = await collect(i.follow_up_exam_version_id ? [i.follow_up_exam_version_id] : await versionsReceived(db, { after: i.created_at }));
  const rows = (rs: ObjectiveResult[]) => rs.flatMap((r) => r.perStudent);
  const perStudent = (rs: ObjectiveResult[], sid: string) => groupMean(rows(rs), [sid]).mean;
  return {
    overall: { before: groupMean(rows(before), students), after: groupMean(rows(after), students) },
    byObjective: objectives.map((o) => ({
      objectiveId: o,
      before: groupMean(rows(before.filter((r) => r.objectiveId === o)), students),
      after: groupMean(rows(after.filter((r) => r.objectiveId === o)), students),
    })),
    byStudent: students.map((s) => ({ studentId: s, before: perStudent(before, s), after: perStudent(after, s) })),
  };
}

export interface InterventionDetail extends InterventionSummary {
  plan: string | null;
  outcome: string | null;
  sourceExamVersionId: string | null;
  followUpExamVersionId: string | null;
  studentList: { id: string; name: string; className: string }[];
  objectiveList: { id: string; code: string | null; title: string }[];
  sessionList: { id: string; date: IsoDate; note: string | null }[];
  mastery: InterventionMastery;
}

export async function getIntervention(db: Store, id: string): Promise<InterventionDetail | null> {
  const summary = (await listInterventions(db)).find((x) => x.id === id);
  if (!summary) return null;
  const [i] = await db.select<{ plan: string | null; outcome: string | null; source_exam_version_id: string | null; follow_up_exam_version_id: string | null }>(
    'SELECT plan, outcome, source_exam_version_id, follow_up_exam_version_id FROM interventions WHERE id = ?',
    [id],
  );
  const studentList = await db.select<{ id: string; last_name: string; first_name: string; class_name: string }>(
    `SELECT s.id, s.last_name, s.first_name, c.name AS class_name FROM intervention_students x JOIN students s ON s.id = x.student_id JOIN classes c ON c.id = s.class_id
      WHERE x.intervention_id = ? ORDER BY c.name, s.order_number, s.last_name`,
    [id],
  );
  const objectiveList = await db.select<{ id: string; code: string | null; title: string }>(
    'SELECT n.id, n.code, n.title FROM intervention_objectives x JOIN curriculum_nodes n ON n.id = x.node_id WHERE x.intervention_id = ? ORDER BY n.code, n.title',
    [id],
  );
  const sessionList = await db.select<{ id: string; date: string; note: string | null }>('SELECT id, date, note FROM intervention_sessions WHERE intervention_id = ? ORDER BY date, created_at', [id]);
  return {
    ...summary,
    plan: i!.plan,
    outcome: i!.outcome,
    sourceExamVersionId: i!.source_exam_version_id,
    followUpExamVersionId: i!.follow_up_exam_version_id,
    studentList: studentList.map((s) => ({ id: s.id, name: `${s.last_name} ${s.first_name}`, className: s.class_name })),
    objectiveList,
    sessionList,
    mastery: await interventionMastery(db, id),
  };
}
