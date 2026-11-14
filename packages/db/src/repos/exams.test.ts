import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildPackage } from '@fairmark/core/exam';
import { gradeSubmission } from '@fairmark/core/grading';
import { migrate } from '../migrate.ts';
import { NodeSqliteDriver } from '../node-driver.ts';
import { Store } from '../store.ts';
import { createBank } from './banks.ts';
import { archiveExam, createExam, getExam, getExamVersion, listExams, publishExam, recordExport, restoreExam, setExamItems, updateExam } from './exams.ts';
import { deleteQuestion, saveQuestion } from './questions.ts';

let driver: NodeSqliteDriver;
let db: Store;
let bankId: string;
let q1: string;
let q2: string;
let q3: string;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(async () => {
  driver = new NodeSqliteDriver();
  await migrate(driver);
  db = new Store(driver);
  bankId = await createBank(db, { name: 'Maths' });
  const base = { points: 2, difficulty: 'MEDIUM' as const, objectiveIds: [] };
  q1 = (await saveQuestion(db, { bankId, question: { ...base, stemHtml: '<p>2+2 ?</p>', payload: { type: 'MCQ_SINGLE', options: [{ id: 'a', html: '4', correct: true }, { id: 'b', html: '5', correct: false }] } } })).id;
  q2 = (
    await saveQuestion(db, {
      bankId,
      question: { ...base, stemHtml: '<p>Associer</p>', payload: { type: 'MATCHING', pairs: [{ id: 'ma', leftHtml: 'Maroc', rightHtml: 'Rabat' }, { id: 'fr', leftHtml: 'France', rightHtml: 'Paris' }] } },
    })
  ).id;
  q3 = (await saveQuestion(db, { bankId, question: { ...base, stemHtml: '<p>Expliquer</p>', payload: { type: 'SHORT_ANSWER' } } })).id;
});
afterEach(() => driver.close());

describe('exams', () => {
  it('creates a draft, sets items with point overrides, and publishes an immutable version', async () => {
    const id = await createExam(db, { title: 'Contrôle 1', config: { durationMin: 50 } });
    await setExamItems(db, id, [{ questionId: q1 }, { questionId: q2, pointsOverride: 4 }]);
    const draft = await getExam(db, id);
    expect(draft).toMatchObject({ status: 'draft', config: { mode: 'BLIND', durationMin: 50, lang: 'fr' } });
    expect(draft!.items.map((i) => [i.position, i.points])).toEqual([[1, 2], [2, 4]]);

    const v1 = await publishExam(db, id);
    expect(v1.n).toBe(1);
    const stored = await getExamVersion(db, v1.id);
    expect(stored!.snapshot.items.map((i) => i.points)).toEqual([2, 4]);
    expect(stored!.snapshot.items[1]!.matchTokens).toBeDefined();
    expect((await listExams(db))[0]).toMatchObject({ status: 'published', versions: 1, totalPoints: 6, changedSincePublish: false });
  });

  it('keeps old versions unchanged when questions or the exam change, and flags the change', async () => {
    const id = await createExam(db, { title: 'Contrôle 2' });
    await setExamItems(db, id, [{ questionId: q1 }]);
    const v1 = await publishExam(db, id);
    await sleep(5);
    // the teacher edits the question in the bank after publishing
    await saveQuestion(db, {
      bankId,
      question: { id: q1, stemHtml: '<p>3+3 ?</p>', points: 5, difficulty: 'HARD', objectiveIds: [], payload: { type: 'MCQ_SINGLE', options: [{ id: 'a', html: '6', correct: true }, { id: 'b', html: '7', correct: false }] } },
    });
    expect((await getExam(db, id))!.changedSincePublish).toBe(true);
    const old = await getExamVersion(db, v1.id);
    expect(old!.snapshot.items[0]).toMatchObject({ stemHtml: '<p>2+2 ?</p>', points: 2, revision: 1 });
    const v2 = await publishExam(db, id);
    expect(v2.n).toBe(2);
    expect((await getExamVersion(db, v2.id))!.snapshot.items[0]).toMatchObject({ stemHtml: '<p>3+3 ?</p>', points: 5, revision: 2 });
    expect((await getExam(db, id))!.versions.map((v) => v.n)).toEqual([2, 1]);
  });

  it('switches to HYBRID when the exam has open questions', async () => {
    const id = await createExam(db, { title: 'Mixte', config: { mode: 'IMMEDIATE' } });
    await setExamItems(db, id, [{ questionId: q1 }, { questionId: q3 }]);
    const v = await publishExam(db, id);
    expect((await getExamVersion(db, v.id))!.snapshot.mode).toBe('HYBRID');
  });

  it('refuses to publish empty exams or exams with deleted questions', async () => {
    const id = await createExam(db, { title: 'Vide' });
    await expect(publishExam(db, id)).rejects.toThrow(/no questions/);
    await setExamItems(db, id, [{ questionId: q1 }]);
    await deleteQuestion(db, q1);
    expect((await getExam(db, id))!.items[0]!.missing).toBe(true);
    await expect(publishExam(db, id)).rejects.toThrow(/deleted question/);
  });

  it('rejects duplicate items and invalid points', async () => {
    const id = await createExam(db, { title: 'X' });
    await expect(setExamItems(db, id, [{ questionId: q1 }, { questionId: q1 }])).rejects.toThrow(/twice/);
    await expect(setExamItems(db, id, [{ questionId: q1, pointsOverride: 0 }])).rejects.toThrow(/positive/);
  });

  it('detects a tampered snapshot', async () => {
    const id = await createExam(db, { title: 'X' });
    await setExamItems(db, id, [{ questionId: q1 }]);
    const v = await publishExam(db, id);
    driver.db.exec('DROP TRIGGER exam_versions_no_update');
    driver.db.prepare("UPDATE exam_versions SET snapshot = json_set(snapshot, '$.items[0].points', 20) WHERE id = ?").run(v.id);
    await expect(getExamVersion(db, v.id)).rejects.toThrow(/hash/);
  });

  it('builds a gradable package end to end and logs publish and export', async () => {
    const id = await createExam(db, { title: 'Bout en bout' });
    await setExamItems(db, id, [{ questionId: q1 }, { questionId: q2 }]);
    await updateExam(db, id, { title: 'Bout en bout (TC-3)' });
    const v = await publishExam(db, id);
    const { snapshot } = (await getExamVersion(db, v.id))!;
    const pkg = buildPackage({ snapshot, roster: [], className: 'TC-3' });
    expect(pkg.title).toBe('Bout en bout (TC-3)');
    // the right-hand ids the student sees are tokens; answering correctly with them scores full marks
    const tokens = snapshot.items[1]!.matchTokens!;
    const result = gradeSubmission(snapshot, { '1': 'a', '2': { ma: tokens.ma!, fr: tokens.fr! } });
    expect(result.autoPoints).toBe(4);
    await recordExport(db, { versionId: v.id, className: 'TC-3', fileSha256: 'f'.repeat(64), students: 31, fileName: 'x.html' });
    const kinds = (await db.readLog()).map((e) => e.kind);
    expect(kinds.slice(-4)).toEqual(['exam.items_changed', 'exam.updated', 'exam.published', 'exam.exported']);
    expect(await db.verifyLog()).toMatchObject({ ok: true });
  });

  it('archives and restores', async () => {
    const id = await createExam(db, { title: 'Ancien' });
    await archiveExam(db, id);
    expect(await listExams(db)).toEqual([]);
    await restoreExam(db, id);
    expect((await listExams(db))[0]!.status).toBe('draft');
  });
});
