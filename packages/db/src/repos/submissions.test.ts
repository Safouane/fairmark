import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { analyzeItems, scoreStats } from '@fairmark/core/analytics';
import { sealSubmission } from '@fairmark/core/exam';
import { SUBMISSION_FORMAT, type ExamSnapshot } from '@fairmark/core/schema';
import { migrate } from '../migrate.ts';
import { NodeSqliteDriver } from '../node-driver.ts';
import { Store } from '../store.ts';
import { createBank } from './banks.ts';
import { createExam, getExamVersion, publishExam, setExamItems } from './exams.ts';
import { saveQuestion } from './questions.ts';
import { importRoster, listClasses, listStudents } from './roster.ts';
import { collectionChecklist, deleteSubmission, getSubmission, importSubmissions, listResults, overrideAnswer, scoredSubmissions } from './submissions.ts';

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
