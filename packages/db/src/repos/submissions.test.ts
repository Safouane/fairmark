import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyzeItems, objectiveMastery, scoreStats } from '@fairmark/core/analytics';
import { sealSubmission } from '@fairmark/core/exam';
import { sha256Hex } from '@fairmark/core/log';
import { SUBMISSION_FORMAT, type ExamSnapshot } from '@fairmark/core/schema';
import { migrate } from '../migrate.ts';
import { NodeSqliteDriver } from '../node-driver.ts';
import { Store } from '../store.ts';
import { countPendingAi } from './ai.ts';
import { createBank } from './banks.ts';
import { createNode } from './curriculum.ts';
import { createExam, getExamVersion, publishExam, setExamItems } from './exams.ts';
import { saveQuestion } from './questions.ts';
import { importRoster, listClasses, listStudents } from './roster.ts';
import { collectionChecklist, deleteSubmission, getPaperGrid, getSubmission, importSubmissions, listResults, mergeSeriesResults, overrideAnswer, savePaperMarks, scoredSubmissions } from './submissions.ts';

let driver: NodeSqliteDriver;
let db: Store;
let snapshot: ExamSnapshot;
let examId: string;
let classId: string;
let students: string[];

/** What the student page writes, sealed the same way. */
function studentFile(snap: ExamSnapshot, ids: string[], answers: Record<string, unknown>, minute = 0) {
  const start = Date.parse('2026-11-16T08:30:00Z') + minute * 60_000;
  return sealSubmission({
    format: SUBMISSION_FORMAT,
    examVersionId: snap.examVersionId,
    snapshotSha256: '',
    students: ids,
    startedAt: new Date(start).toISOString(),
    submittedAt: new Date(start + 40 * 60_000).toISOString(),
    durationS: 2400,
    device: 'PC-07',
    answers: answers as never,
    events: [{ t: 300, kind: 'blur' }, { t: 310, kind: 'focus' }],
  });
}

async function file(ids: string[], answers: Record<string, unknown>, minute = 0, name?: string) {
  const v = (await getExamVersion(db, snapshot.examVersionId))!;
  const body = studentFile(snapshot, ids, answers, minute);
  const sealed = sealSubmission({ ...(({ contentSha256, ...rest }) => rest)(body), snapshotSha256: v.sha256 });
  return { name: name ?? `${ids.join('+')}.efsub.json`, text: JSON.stringify(sealed, null, 1) };
}

beforeEach(async () => {
  driver = new NodeSqliteDriver();
  await migrate(driver);
  db = new Store(driver);
  const bankId = await createBank(db, { name: 'Maths' });
  const base = { points: 2, difficulty: 'MEDIUM' as const, objectiveIds: [] };
  const q1 = (await saveQuestion(db, { bankId, question: { ...base, stemHtml: '<p>2+2</p>', payload: { type: 'MCQ_SINGLE', options: [{ id: 'a', html: '4', correct: true }, { id: 'b', html: '5', correct: false }] } } })).id;
  const q2 = (await saveQuestion(db, { bankId, question: { ...base, stemHtml: '<p>Expliquer</p>', payload: { type: 'SHORT_ANSWER' } } })).id;
  examId = await createExam(db, { title: 'Contrôle 3' });
  await setExamItems(db, examId, [{ questionId: q1 }, { questionId: q2 }]);
  const v = await publishExam(db, examId);
  snapshot = (await getExamVersion(db, v.id))!.snapshot;
  await importRoster(db, {
    schoolYear: '2026-2027',
    classes: [
      {
        name: 'TC-3',
        students: [
          { orderNumber: 1, massarCode: 'J130000001', lastName: 'Alaoui', firstName: 'Nadia' },
          { orderNumber: 2, massarCode: 'J130000002', lastName: 'Benali', firstName: 'Omar' },
          { orderNumber: 3, massarCode: null, lastName: 'Tazi', firstName: 'Salma' },
        ],
      },
    ],
  });
  classId = (await listClasses(db))[0]!.id;
  students = (await listStudents(db, classId)).map((s) => s.id);
});
afterEach(() => driver.close());

describe('importing answer files', () => {
  it('imports, grades closed questions and leaves open ones for AI', async () => {
    const report = await importSubmissions(db, [await file([students[0]!], { '1': 'a', '2': 'La fonction croît.' })]);
    expect(report.counts.imported).toBe(1);
    const [row] = await listResults(db, examId);
    expect(row).toMatchObject({ points: 2, max: 2, on20: 20, pending: 1, focusLost: 1, device: 'PC-07' });
    expect(row!.students[0]).toMatchObject({ lastName: 'Alaoui', className: 'TC-3', orderNumber: 1 });
    const detail = (await getSubmission(db, row!.submissionId))!;
    expect(detail.answers.map((a) => [a.pos, a.status, a.autoPoints])).toEqual([[1, 'graded', 2], [2, 'needs_ai', null]]);
  });

  it('reports every kind of problem and imports the good files anyway', async () => {
    const good = await file([students[0]!], { '1': 'a' });
    const tampered = JSON.parse((await file([students[1]!], { '1': 'b' })).text);
    tampered.answers['1'] = 'a'; // a student edits the file after saving it
    const wrongVersion = JSON.parse((await file([students[2]!], { '1': 'a' })).text);
    const fakeSeal = sealSubmission({ ...(({ contentSha256, ...r }) => r)(wrongVersion), examVersionId: 'NOPE' });
    const mismatch = sealSubmission({ ...(({ contentSha256, ...r }) => r)(wrongVersion), snapshotSha256: 'f'.repeat(64) });
    const stranger = await file(['not-in-roster'], { '1': 'a' });

    const report = await importSubmissions(db, [
      good,
      { ...good, name: 'copy.efsub.json' },
      { name: 'tampered.json', text: JSON.stringify(tampered) },
      { name: 'broken.json', text: '{"format": "examforger.submission/1"' },
      { name: 'other.json', text: JSON.stringify({ hello: 'world' }) },
      { name: 'unknown.json', text: JSON.stringify(fakeSeal) },
      { name: 'mismatch.json', text: JSON.stringify(mismatch) },
      stranger,
    ]);
    expect(report.counts).toMatchObject({ imported: 1, duplicate: 1, tampered: 1, invalid: 2, unknown_version: 1, version_mismatch: 1, unknown_student: 1 });
    // importing the same files again changes nothing
    const again = await importSubmissions(db, [good]);
    expect(again.counts).toMatchObject({ imported: 0, duplicate: 1 });
    const log = (await db.readLog()).filter((e) => e.kind === 'submissions.imported');
    expect(log).toHaveLength(2);
    expect(log[0]!.evidence).toHaveLength(1);
  });

  it('keeps the first file on a conflict; the teacher can delete it and import the corrected one', async () => {
    const first = await file([students[0]!], { '1': 'b' }, 0);
    const second = await file([students[0]!], { '1': 'a' }, 5);
    const r = await importSubmissions(db, [second, first]);
    expect(r.counts).toMatchObject({ imported: 1, conflict: 1 });
    expect(r.entries.find((e) => e.outcome === 'imported')!.file).toBe(first.name);
    const kept = (await listResults(db, examId))[0]!;
    expect(kept.on20).toBe(0);
    await expect(deleteSubmission(db, kept.submissionId, '')).rejects.toThrow(/reason/);
    await deleteSubmission(db, kept.submissionId, 'Mauvais fichier remis');
    const again = await importSubmissions(db, [second]);
    expect(again.counts.imported).toBe(1);
    // 2/2 on the MCQ, open question left unanswered (counts as 0/2, not as pending) → 10/20
    expect((await listResults(db, examId))[0]!).toMatchObject({ points: 2, max: 4, on20: 10, pending: 0 });
  });

  it('records pair submissions for both students and drives the checklist', async () => {
    await importSubmissions(db, [await file([students[0]!, students[1]!], { '1': 'a' })]);
    const list = await collectionChecklist(db, examId, classId);
    expect(list.map((r) => [r.lastName, !!r.submissionId])).toEqual([['Alaoui', true], ['Benali', true], ['Tazi', false]]);
    const row = (await listResults(db, examId))[0]!;
    expect(row.students.map((s) => s.lastName).sort()).toEqual(['Alaoui', 'Benali']);
  });
});

describe('teacher overrides', () => {
  it('require a reason, stay within the maximum, and are logged', async () => {
    await importSubmissions(db, [await file([students[0]!], { '1': 'b', '2': 'Texte' })]);
    const sub = (await getSubmission(db, (await listResults(db, examId))[0]!.submissionId))!;
    const open = sub.answers.find((a) => a.pos === 2)!;
    await expect(overrideAnswer(db, open.id, 1.5, '  ')).rejects.toThrow(/reason/);
    await expect(overrideAnswer(db, open.id, 3, 'trop')).rejects.toThrow(/range/);
    await overrideAnswer(db, open.id, 1.5, 'Idée juste, justification incomplète');
    let row = (await listResults(db, examId))[0]!;
    expect(row).toMatchObject({ points: 1.5, max: 4, pending: 0, overridden: 1 });
    await overrideAnswer(db, open.id, null, '');
    row = (await listResults(db, examId))[0]!;
    expect(row).toMatchObject({ pending: 1, overridden: 0 });
    const kinds = (await db.readLog()).map((e) => e.kind);
    expect(kinds).toContain('grade.overridden');
    expect(kinds).toContain('grade.override_cleared');
    expect(await db.verifyLog()).toMatchObject({ ok: true });
  });
});

describe('analytics from stored answers', () => {
  it('feeds item analysis and score statistics', async () => {
    await importSubmissions(db, [await file([students[0]!], { '1': 'a' }, 0), await file([students[1]!], { '1': 'b' }, 1), await file([students[2]!], { '1': 'a' }, 2)]);
    const subs = await scoredSubmissions(db, snapshot.examVersionId);
    expect(subs).toHaveLength(3);
    expect(scoreStats(subs)).toMatchObject({ count: 3, passRate: 0.67 });
    const items = analyzeItems(snapshot, subs);
    expect(items[0]).toMatchObject({ difficulty: 0.67 });
    expect(items[0]!.options!.find((o) => o.id === 'b')!.picked).toBe(1);
  });
});

describe('performance', () => {
  it('imports and grades 500 submissions of a 40-question exam in under 5 s', async () => {
    const bankId = await createBank(db, { name: 'Perf' });
    const ids: string[] = [];
    for (let i = 0; i < 40; i++)
      ids.push(
        (await saveQuestion(db, {
          bankId,
          question: { points: 1, difficulty: 'MEDIUM', objectiveIds: [], stemHtml: `<p>Q${i}</p>`, payload: { type: 'MCQ_MULTI', options: [{ id: 'a', html: 'A', correct: true }, { id: 'b', html: 'B', correct: true }, { id: 'c', html: 'C', correct: false }] } },
        })).id,
      );
    const bigExam = await createExam(db, { title: 'Perf' });
    await setExamItems(db, bigExam, ids.map((q) => ({ questionId: q })));
    const v = await publishExam(db, bigExam);
    const ver = (await getExamVersion(db, v.id))!;
    await importRoster(db, {
      schoolYear: '2026-2027',
      classes: Array.from({ length: 15 }, (_, c) => ({ name: `C${c}`, students: Array.from({ length: 34 }, (_, i) => ({ orderNumber: i + 1, massarCode: null, lastName: `N${c}-${i}`, firstName: 'P' })) })),
    });
    const all = (await db.select<{ id: string }>('SELECT id FROM students')).map((r) => r.id).slice(0, 500);
    const files = all.map((sid, k) => {
      const body = sealSubmission({
        format: SUBMISSION_FORMAT,
        examVersionId: v.id,
        snapshotSha256: ver.sha256,
        students: [sid],
        startedAt: '2026-11-16T08:30:00.000Z',
        submittedAt: new Date(Date.parse('2026-11-16T09:10:00Z') + k).toISOString(),
        durationS: 2400,
        answers: Object.fromEntries(ver.snapshot.items.map((it) => [String(it.pos), k % 2 ? ['a', 'b'] : ['a']])),
        events: [],
      });
      return { name: `${sid}.json`, text: JSON.stringify(body) };
    });
    const t = performance.now();
    const report = await importSubmissions(db, files);
    const ms = performance.now() - t;
    console.log(`  500 submissions × 40 questions: ${ms.toFixed(0)} ms`);
    expect(report.counts.imported).toBe(500);
    expect(ms).toBeLessThan(5000);
    const rows = await listResults(db, bigExam);
    expect(rows).toHaveLength(500);
    expect(rows[0]!.on20).toBe(20);
  }, 60_000);
});

describe('marks of exams sat on paper', () => {
  async function paperExam() {
    const subject = await createNode(db, { parentId: null, kind: 'subject', title: 'PC' });
    const unit = await createNode(db, { parentId: subject, kind: 'unit', title: 'Électricité' });
    const objective = await createNode(db, { parentId: unit, kind: 'objective', title: "Loi d'Ohm", code: 'O1' });
    const bankId = await createBank(db, { name: 'Papier' });
    const qa = (await saveQuestion(db, { bankId, question: { stemHtml: '<p>U = ?</p>', points: 2, difficulty: 'MEDIUM', objectiveIds: [objective], payload: { type: 'MCQ_SINGLE', options: [{ id: 'x', html: 'RI', correct: true }, { id: 'y', html: 'R/I', correct: false }, { id: 'z', html: 'I/R', correct: false }] } } })).id;
    const qb = (
      await saveQuestion(db, {
        bankId,
        question: { stemHtml: '<p>Calculer R</p>', points: 3, difficulty: 'MEDIUM', objectiveIds: [objective], payload: { type: 'SHORT_ANSWER' }, rubric: [{ id: 'c1', description: 'relation', points: 1 }, { id: 'c2', description: 'calcul', points: 2 }] },
      })
    ).id;
    const id = await createExam(db, { title: 'Test papier', config: { series: 'S1' } });
    await setExamItems(db, id, [{ questionId: qa }, { questionId: qb }]);
    const v = await publishExam(db, id);
    return { examId: id, versionId: v.id, objective, snap: (await getExamVersion(db, v.id))!.snapshot };
  }

  it('creates graded copies that never go to the AI, and feeds results and analytics', async () => {
    const p = await paperExam();
    const [s0, s1, s2] = students as [string, string, string];
    const report = await savePaperMarks(db, p.versionId, [
      { studentId: s0, marks: { 1: { choice: 'a' }, 2: { criteria: { c1: 1, c2: 2 } } } },
      { studentId: s1, marks: { 1: { choice: 'B' }, 2: { points: 1.5 } } },
      { studentId: s2, marks: { 1: { blank: true }, 2: { points: 9 } } },
    ]);
    expect(report).toMatchObject({ created: 2, updated: 0, unchanged: 0 });
    expect(report.rejected).toMatchObject([{ studentId: s2, reason: 'invalid', issues: [{ pos: 2, code: 'range' }] }]);

    const rows = await listResults(db, p.examId);
    expect(rows.map((r) => [r.students[0]!.id, r.points, r.max, r.on20, r.pending, r.device])).toEqual([
      [s0, 5, 5, 20, 0, 'paper'],
      [s1, 1.5, 5, 6, 0, 'paper'],
    ]);
    expect(await countPendingAi(db, p.versionId)).toBe(0);

    const subs = await db.select<{ raw: string; file_sha256: string; device: string }>('SELECT raw, file_sha256, device FROM submissions');
    for (const s of subs) {
      expect(JSON.parse(s.raw)).toMatchObject({ format: 'fairmark-paper/1', examVersionId: p.versionId });
      expect(sha256Hex(s.raw)).toBe(s.file_sha256);
    }
    const last = (await db.readLog()).at(-1)!;
    expect(last).toMatchObject({ kind: 'paper.marks_saved', entity: `exam_version:${p.versionId}`, payload: { created: [{ studentId: s0, points: 5 }, { studentId: s1, points: 1.5 }], changed: [] } });
    expect([...last.evidence].sort()).toEqual(subs.map((s) => s.file_sha256).sort());

    // the ticked option counts in the distractor analysis, the objective gets its mastery
    const scored = await scoredSubmissions(db, p.versionId);
    const [item1] = analyzeItems(p.snap, scored);
    expect(item1!.options!.map((o) => [o.id, o.picked])).toEqual([['x', 1], ['y', 1], ['z', 0]]);
    expect(item1!.answeredRate).toBe(1);
    expect(objectiveMastery(p.snap, scored)).toMatchObject([{ objectiveId: p.objective, mean: 0.65 }]);
    expect(scoreStats(scored)).toMatchObject({ count: 2, mean: 13 });
    expect((await getSubmission(db, report.submissions[s0]!))!.answers.map((a) => [a.status, a.finalPoints])).toEqual([['graded', 2], ['graded', 3]]);
  });

  it('saving again changes only the cells that differ, keeps overrides and logs each change', async () => {
    const p = await paperExam();
    const [s0, s1] = students as [string, string];
    const first = await savePaperMarks(db, p.versionId, [
      { studentId: s0, marks: { 1: { choice: 'a' }, 2: { points: 3 } } },
      { studentId: s1, marks: { 1: { choice: 'b' }, 2: { points: 1.5 } } },
    ]);
    const answer1 = (await getSubmission(db, first.submissions[s1]!))!.answers[0]!;
    await overrideAnswer(db, answer1.id, 1, 'Raisonnement juste malgré la case');
    const length = (await db.status()).length;

    const again = await savePaperMarks(db, p.versionId, [
      { studentId: s0, marks: { 1: { choice: 'A' }, 2: { points: 3 } } },
      { studentId: s1, marks: { 1: { choice: 'a' }, 2: { points: 2 } } },
    ]);
    expect(again).toMatchObject({ created: 0, updated: 1, unchanged: 1, rejected: [] });
    expect(again.submissions[s1]).toBe(first.submissions[s1]);
    const log = await db.readLog(length + 1);
    expect(log.map((e) => e.kind)).toEqual(['paper.marks_saved']);
    expect(log[0]!.payload).toMatchObject({
      created: [],
      changed: [
        { studentId: s1, pos: 1, from: { choice: 'b' }, to: { choice: 'a' } },
        { studentId: s1, pos: 2, from: { points: 1.5 }, to: { points: 2 } },
      ],
    });
    const after = (await getSubmission(db, first.submissions[s1]!))!.answers;
    expect(after.map((a) => [a.autoPoints, a.overridePoints, a.finalPoints, a.status])).toEqual([[2, 1, 1, 'reviewed'], [2, null, 2, 'graded']]);

    const grid = (await getPaperGrid(db, p.versionId, classId))!;
    expect(grid.rows.map((r) => [r.orderNumber, r.source])).toEqual([[1, 'paper'], [2, 'paper'], [3, 'none']]);
    expect(grid.rows[1]).toMatchObject({ marks: { 1: { choice: 'a' }, 2: { points: 2 } }, overridden: [1] });

    // nothing changed: nothing written
    const length2 = (await db.status()).length;
    expect(await savePaperMarks(db, p.versionId, [{ studentId: s0, marks: grid.rows[0]!.marks }])).toMatchObject({ unchanged: 1 });
    expect((await db.status()).length).toBe(length2);
    expect(await db.verifyLog()).toMatchObject({ ok: true });
  });

  it('a student who handed in an answer file is a conflict', async () => {
    const p = await paperExam();
    const [s0, s1, s2] = students as [string, string, string];
    snapshot = p.snap;
    expect((await importSubmissions(db, [await file([s2], { '1': 'x', '2': 'R = U/I = 30' })])).counts.imported).toBe(1);
    const report = await savePaperMarks(db, p.versionId, [
      { studentId: s2, marks: { 1: { choice: 'a' }, 2: { points: 3 } } },
      { studentId: s0, marks: { 1: { blank: true }, 2: { blank: true } } },
      { studentId: s0, marks: { 1: { blank: true }, 2: { points: 1 } } },
      { studentId: 'nobody', marks: { 1: { blank: true }, 2: { blank: true } } },
      { studentId: s1, marks: { 1: { choice: 'a' } } },
    ]);
    expect(report.created).toBe(1);
    expect(report.rejected.map((r) => [r.studentId, r.reason])).toEqual([
      [s0, 'duplicate'],
      [s1, 'invalid'],
      [s2, 'conflict'],
      ['nobody', 'unknown_student'],
    ]);
    const grid = (await getPaperGrid(db, p.versionId, classId))!;
    expect(grid.rows.map((r) => r.source)).toEqual(['paper', 'none', 'file']);
    expect(grid.rows[0]!.marks).toEqual({ 1: { blank: true }, 2: { blank: true } });
  });

  it('merges the results of a series, refusing a student found in two papers', () => {
    const row = (id: string, on20: number) => ({ submissionId: `s-${id}`, examVersionId: 'v', versionN: 1, students: [{ id, lastName: id, firstName: 'x', className: 'TC-3', orderNumber: 1, massarCode: null }], points: on20, max: 20, on20, pending: 0, overridden: 0, durationS: 0, receivedAt: '', device: 'paper', focusLost: 0 });
    const ok = mergeSeriesResults([{ examId: 'A', title: 'Sujet A', rows: [row('a', 12)] }, { examId: 'B', title: 'Sujet B', rows: [row('b', 15)] }]);
    expect(ok.rows.map((r) => [r.students[0]!.id, r.examTitle])).toEqual([['b', 'Sujet B'], ['a', 'Sujet A']]);
    expect(ok.duplicates).toEqual([]);
    const bad = mergeSeriesResults([{ examId: 'A', title: 'Sujet A', rows: [row('a', 12)] }, { examId: 'B', title: 'Sujet B', rows: [row('a', 15)] }]);
    expect(bad.duplicates).toEqual([{ studentId: 'a', name: 'a x', exams: ['Sujet A', 'Sujet B'] }]);
  });
});
