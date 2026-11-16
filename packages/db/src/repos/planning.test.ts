import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sealSubmission } from '@fairmark/core/exam';
import { SUBMISSION_FORMAT } from '@fairmark/core/schema';
import { migrate } from '../migrate.ts';
import { NodeSqliteDriver } from '../node-driver.ts';
import { seedDemoCurriculum, seedDemoPlanning } from '../seed.ts';
import { Store } from '../store.ts';
import { createBank } from './banks.ts';
import { createExam, getExamVersion, publishExam, setExamItems } from './exams.ts';
import {
  addBreak,
  addSession,
  addSlot,
  allCoverage,
  classCoverage,
  copyProgression,
  ensureSessions,
  getCalendar,
  getProgression,
  listSessions,
  logSession,
  removeSlot,
  reopenSession,
  setClassSubject,
  setProgression,
  setSchoolYear,
  unloggedSessions,
} from './planning.ts';
import { saveQuestion } from './questions.ts';
import { importRoster, listClasses, listStudents } from './roster.ts';
import { importSubmissions } from './submissions.ts';
import { addInterventionSession, closeIntervention, createIntervention, getIntervention, listInterventions, setFollowUp, supportSuggestions } from './support.ts';

let driver: NodeSqliteDriver;
let db: Store;
let classA: string;
let classB: string;
let subjectId: string;
let objectives: string[];

beforeEach(async () => {
  driver = new NodeSqliteDriver();
  await migrate(driver);
  db = new Store(driver);
  objectives = await seedDemoCurriculum(db);
  subjectId = (await db.select<{ id: string }>("SELECT id FROM curriculum_nodes WHERE kind = 'subject'"))[0]!.id;
  await importRoster(db, {
    schoolYear: '2026-2027',
    classes: [
      { name: 'TC-1', students: ['Alaoui', 'Benali', 'Tazi', 'Idrissi', 'Fassi'].map((lastName, i) => ({ orderNumber: i + 1, massarCode: null, lastName, firstName: 'X' })) },
      { name: 'TC-2', students: [{ orderNumber: 1, massarCode: null, lastName: 'Chraibi', firstName: 'Y' }] },
    ],
  });
  [classA, classB] = (await listClasses(db)).map((c) => c.id) as [string, string];
  await setSchoolYear(db, '2026-09-07', '2027-06-30');
  await addBreak(db, { start: '2026-10-26', end: '2026-11-01', label: 'Vacances' });
});
afterEach(() => driver.close());

describe('progression', () => {
  it('lists the subject lessons in order, sets weeks in one logged change, and copies to another class', async () => {
    await setClassSubject(db, classA, subjectId);
    const p = await getProgression(db, classA);
    expect(p.lessons.map((l) => l.title).slice(0, 3)).toEqual(['Généralités sur les fonctions', 'Dérivation', 'Limites']);
    expect(await setProgression(db, classA, p.lessons.slice(0, 3).map((l, i) => ({ nodeId: l.nodeId, week: ['2026-W37', '2026-W40', '2026-W46'][i]! })))).toBe(3);
    expect(await setProgression(db, classA, [{ nodeId: p.lessons[0]!.nodeId, week: '2026-W37' }])).toBe(0); // no change, no log
    expect((await db.readLog()).filter((e) => e.kind === 'progression.set')).toHaveLength(1);
    expect(await copyProgression(db, classA, classB)).toBe(3);
    expect((await getProgression(db, classB)).lessons.filter((l) => l.week).map((l) => l.week)).toEqual(['2026-W37', '2026-W40', '2026-W46']);
  });
});

describe('sessions and coverage', () => {
  it('generates sessions from the timetable, logs one-click deliveries and measures coverage', async () => {
    expect((await getCalendar(db, '2026-11-14')).breaks).toHaveLength(1);
    await setClassSubject(db, classA, subjectId);
    const lessons = (await getProgression(db, classA)).lessons;
    await setProgression(db, classA, lessons.slice(0, 3).map((l, i) => ({ nodeId: l.nodeId, week: ['2026-W37', '2026-W40', '2026-W46'][i]! })));
    const mon = await addSlot(db, { classId: classA, weekday: 1, start: '08:30', end: '10:30' });
    await addSlot(db, { classId: classA, weekday: 4, start: '14:30', end: '16:30' });
    await expect(addSlot(db, { classId: classB, weekday: 1, start: '09:00', end: '10:00' })).rejects.toMatchObject({ code: 'duplicate' });

    // a slot added on Saturday 14 November generates sessions from that week's Monday on, not before
    // (creation date pinned: the test must not depend on the day it runs)
    await db.write((tx) => tx.exec("UPDATE timetable_slots SET created_at = '2026-11-14T08:00:00.000Z'"));
    const created = await ensureSessions(db, '2026-09-01', '2026-11-20', '2026-11-14');
    expect(created).toBe(4); // Mon 9, Thu 12, Mon 16, Thu 19 November
    expect(await ensureSessions(db, '2026-09-01', '2026-11-20', '2026-11-14')).toBe(0);
    const week = await listSessions(db, { from: '2026-11-09', to: '2026-11-15' });
    expect(week.map((s) => [s.date, s.period, s.status])).toEqual([['2026-11-09', '08:30–10:30', 'planned'], ['2026-11-12', '14:30–16:30', 'planned']]);
    expect((await unloggedSessions(db, '2026-11-14')).length).toBe(2);

    const before = (await classCoverage(db, classA, '2026-11-14'))!;
    expect(before).toMatchObject({ total: 3, done: 0, plannedToDate: 3, next: { title: 'Généralités sur les fonctions', continuing: false } });

    await logSession(db, week[0]!.id, { status: 'delivered', nodes: [{ nodeId: lessons[0]!.nodeId, done: false }], note: 'Activité 1' });
    expect((await classCoverage(db, classA, '2026-11-14'))!.next).toMatchObject({ title: 'Généralités sur les fonctions', continuing: true });
    await expect(logSession(db, week[1]!.id, { status: 'postponed' })).rejects.toMatchObject({ code: 'invalid' }); // a reason is required
    await logSession(db, week[1]!.id, { status: 'delivered', nodes: [{ nodeId: lessons[0]!.nodeId, done: true }] });
    await expect(logSession(db, week[1]!.id, { status: 'delivered', nodes: [{ nodeId: lessons[1]!.nodeId, done: true }] })).rejects.toMatchObject({ code: 'invalid' });

    const after = (await classCoverage(db, classA, '2026-11-14'))!;
    expect(after).toMatchObject({ done: 1, ratio: 0.33, behindLessons: [{ title: 'Dérivation' }, { title: 'Limites' }], next: { title: 'Dérivation', continuing: false } });
    expect(await unloggedSessions(db, '2026-11-14')).toHaveLength(0);

    // a mistaken entry is corrected, not erased
    await reopenSession(db, week[1]!.id, 'Mauvaise classe');
    expect((await classCoverage(db, classA, '2026-11-14'))!.done).toBe(0);
    const extra = await addSession(db, { classId: classA, date: '2026-11-14', period: 'Rattrapage' });
    await logSession(db, extra, { status: 'cancelled', reason: 'Grève' });
    expect((await classCoverage(db, classA, '2026-11-14'))!.gaps).toEqual([{ date: '2026-11-14', status: 'cancelled', reason: 'Grève' }]);
    expect((await allCoverage(db, '2026-11-14')).map((c) => c.className)).toEqual(['TC-1']);

    const kinds = (await db.readLog()).map((e) => e.kind);
    expect(kinds.filter((k) => k.startsWith('lesson.'))).toEqual(['lesson.delivered', 'lesson.delivered', 'lesson.reopened', 'lesson.cancelled']);
    const delivered = (await db.readLog()).find((e) => e.kind === 'lesson.delivered')!;
    expect(delivered.payload).toMatchObject({ className: 'TC-1', date: '2026-11-09', lessons: [{ title: 'Généralités sur les fonctions', done: false }], note: 'Activité 1' });

    // removing a slot drops its future planned sessions, keeps the logged ones
    await removeSlot(db, mon, '2026-11-14');
    expect((await listSessions(db, { from: '2026-11-01', to: '2026-11-30', classId: classA })).map((s) => s.date)).toEqual(['2026-11-09', '2026-11-12', '2026-11-14', '2026-11-19']);
  });

  it('skips holidays and dates outside the school year', async () => {
    await addSlot(db, { classId: classA, weekday: 2, start: '10:00', end: '12:00' });
    await db.write((tx) => tx.exec("UPDATE timetable_slots SET created_at = '2026-09-01T00:00:00Z'"));
    await ensureSessions(db, '2026-08-25', '2026-11-05', '2026-11-05');
    const dates = (await listSessions(db, { from: '2026-08-01', to: '2026-12-31' })).map((s) => s.date);
    expect(dates[0]).toBe('2026-09-08');
    expect(dates).not.toContain('2026-10-27');
    expect(dates.at(-1)).toBe('2026-11-03');
  });
});

describe('support groups', () => {
  it('suggests a group from results, tracks sessions and measures before/after mastery', async () => {
    const students = await listStudents(db, classA);
    const bank = await createBank(db, { name: 'Maths' });
    const obj = objectives[3]!; // AN.2.2 Étudier les variations
    const q = (await saveQuestion(db, { bankId: bank, question: { points: 2, difficulty: 'MEDIUM', objectiveIds: [obj], stemHtml: '<p>f croît ?</p>', payload: { type: 'MCQ_SINGLE', options: [{ id: 'a', html: 'Oui', correct: true }, { id: 'b', html: 'Non', correct: false }] } } })).id;
    const examOf = async (title: string) => {
      const e = await createExam(db, { title });
      await setExamItems(db, e, [{ questionId: q }]);
      const v = await publishExam(db, e);
      return (await getExamVersion(db, v.id))!;
    };
    const submitAll = async (v: Awaited<ReturnType<typeof examOf>>, right: string[]) => {
      const files = students.map((s) => {
        const sealed = sealSubmission({
          format: SUBMISSION_FORMAT,
          examVersionId: v.snapshot.examVersionId,
          snapshotSha256: v.sha256,
          students: [s.id],
          startedAt: '2026-11-10T08:00:00Z',
          submittedAt: '2026-11-10T08:30:00Z',
          durationS: 1800,
          device: 'PC',
          answers: { '1': right.includes(s.lastName) ? 'a' : 'b' } as never,
          events: [],
        });
        return { name: `${s.lastName}-${v.snapshot.n}-${v.snapshot.title}.json`, text: JSON.stringify(sealed) };
      });
      expect((await importSubmissions(db, files)).counts.imported).toBe(5);
    };
    const first = await examOf('Contrôle 2');
    await submitAll(first, ['Alaoui', 'Benali']);

    const [s] = await supportSuggestions(db);
    expect(s).toMatchObject({ objectiveCode: 'AN.2.2', examTitle: 'Contrôle 2', mean: 0 });
    expect(s!.students.map((x) => x.name)).toEqual(['Fassi X', 'Idrissi X', 'Tazi X']);

    await new Promise((r) => setTimeout(r, 5)); // created after the first assessment
    const id = await createIntervention(db, { kind: 'remediation', title: 'Soutien variations', studentIds: s!.studentIds, objectiveIds: [obj], sourceExamVersionId: first.snapshot.examVersionId });
    expect(await supportSuggestions(db)).toEqual([]); // already being helped
    await addInterventionSession(db, id, { date: '2026-11-18', note: 'Exercices guidés' });

    await new Promise((r) => setTimeout(r, 5));
    const followUp = await examOf('Contrôle 2 bis');
    await submitAll(followUp, ['Alaoui', 'Benali', 'Tazi', 'Idrissi']);
    await setFollowUp(db, id, followUp.snapshot.examVersionId);
    const d = (await getIntervention(db, id))!;
    expect(d).toMatchObject({ className: 'TC-1', students: 3, sessions: 1, mastery: { overall: { before: { mean: 0, n: 3 }, after: { mean: 0.67, n: 3 } } } });
    expect(d.mastery.byStudent.map((x) => x.after)).toEqual([1, 1, 0]);

    await expect(closeIntervention(db, id, '  ')).rejects.toMatchObject({ code: 'invalid' });
    await closeIntervention(db, id, 'Progrès net pour 2 élèves sur 3');
    expect((await listInterventions(db))[0]).toMatchObject({ status: 'closed' });
    await expect(addInterventionSession(db, id, { date: '2026-12-01', note: '' })).rejects.toMatchObject({ code: 'invalid' });
    const closed = (await db.readLog()).find((e) => e.kind === 'intervention.closed')!;
    expect(closed.payload).toMatchObject({ before: 0, after: 0.67 });
  });
});

describe('preview demo', () => {
  it('seeds a believable term: behind schedule, one postponed session, two left to fill in', async () => {
    await seedDemoPlanning(db, '2026-11-14');
    const c = (await allCoverage(db, '2026-11-14')).find((x) => x.className === 'TC-3 (démo)')!;
    expect(c.done).toBeGreaterThan(0);
    expect(c.behind.length).toBeGreaterThan(0);
    expect(c.gaps).toHaveLength(1);
    expect(c.next).not.toBeNull();
    expect(await unloggedSessions(db, '2026-11-14')).toHaveLength(2);
    expect((await db.verifyLog()).ok).toBe(true);
  });
});
