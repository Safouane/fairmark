import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GB, type AiGrade } from '@fairmark/core/ai';
import { sealSubmission } from '@fairmark/core/exam';
import { SUBMISSION_FORMAT, type ExamSnapshot } from '@fairmark/core/schema';
import { migrate } from '../migrate.ts';
import { NodeSqliteDriver } from '../node-driver.ts';
import { Store } from '../store.ts';
import {
  activeRuns,
  addModel,
  adoptRun,
  claimJob,
  compareRun,
  completeJob,
  countPendingAi,
  failJob,
  getActiveModelId,
  listModels,
  listRuns,
  MAX_ATTEMPTS,
  modelAgreement,
  modelForVersion,
  recoverJobs,
  removeModel,
  reviewQueue,
  runContext,
  runProgress,
  setActiveModel,
  setRunState,
  startRun,
} from './ai.ts';
import { createBank } from './banks.ts';
import { createExam, getExamVersion, publishExam, setExamItems, updateExam } from './exams.ts';
import { saveQuestion } from './questions.ts';
import { importRoster, listClasses, listStudents } from './roster.ts';
import { getSubmission, importSubmissions, listResults, overrideAnswer } from './submissions.ts';

let driver: NodeSqliteDriver;
let db: Store;
let snapshot: ExamSnapshot;
let examId: string;
let students: string[];

async function submit(studentId: string, answers: Record<string, unknown>) {
  const v = (await getExamVersion(db, snapshot.examVersionId))!;
  const start = Date.parse('2026-11-16T08:30:00Z');
  const body = sealSubmission({
    format: SUBMISSION_FORMAT,
    examVersionId: snapshot.examVersionId,
    snapshotSha256: v.sha256,
    students: [studentId],
    startedAt: new Date(start).toISOString(),
    submittedAt: new Date(start + 40 * 60_000).toISOString(),
    durationS: 2400,
    device: 'PC-01',
    answers: answers as never,
    events: [],
  });
  const r = await importSubmissions(db, [{ name: `${studentId}.json`, text: JSON.stringify(body) }]);
  if (r.counts.imported !== 1) throw new Error(JSON.stringify(r.entries));
  return r;
}

const grade = (points: number | null, over: Partial<AiGrade> = {}): AiGrade => ({
  points,
  ratio: points === null ? null : points / 4,
  criteria: points === null ? [] : [{ id: 'overall', met: points / 4, evidence: 'croît', points }],
  feedback: 'Bien.',
  confidence: 0.9,
  needsReview: points === null || points === 0,
  reviewReason: points === null ? 'unparseable' : points === 0 ? 'zero_on_answer' : null,
  ...over,
});

/** Grades every queued job of a run with the given points, the way the worker does. */
async function drain(runId: string, points: (response: string) => number | null) {
  for (let job = await claimJob(db, runId); job; job = await claimJob(db, runId)) await completeJob(db, job.jobId, grade(points(job.response)), '{}', 1200);
}

beforeEach(async () => {
  driver = new NodeSqliteDriver();
  await migrate(driver);
  db = new Store(driver);
  const bankId = await createBank(db, { name: 'Maths' });
  const q1 = (await saveQuestion(db, { bankId, question: { points: 1, difficulty: 'EASY', objectiveIds: [], stemHtml: '<p>2+2</p>', payload: { type: 'MCQ_SINGLE', options: [{ id: 'a', html: '4', correct: true }, { id: 'b', html: '5', correct: false }] } } })).id;
  const q2 = (await saveQuestion(db, { bankId, question: { points: 4, difficulty: 'MEDIUM', objectiveIds: [], stemHtml: '<p>Étudier les variations</p>', payload: { type: 'SHORT_ANSWER' } } })).id;
  examId = await createExam(db, { title: 'Contrôle 4' });
  await setExamItems(db, examId, [{ questionId: q1 }, { questionId: q2 }]);
  snapshot = (await getExamVersion(db, (await publishExam(db, examId)).id))!.snapshot;
  await importRoster(db, {
    schoolYear: '2026-2027',
    classes: [{ name: 'TC-3', students: ['Alaoui', 'Benali', 'Tazi'].map((lastName, i) => ({ orderNumber: i + 1, massarCode: null, lastName, firstName: 'X' })) }],
  });
  students = (await listStudents(db, (await listClasses(db))[0]!.id)).map((s) => s.id);
  await submit(students[0]!, { '1': 'a', '2': 'bonne réponse' });
  await submit(students[1]!, { '1': 'b', '2': 'réponse partielle' });
  await submit(students[2]!, { '1': 'a' }); // open question left blank: nothing for the AI
});
afterEach(() => driver.close());

describe('model library', () => {
  it('adds models with a tier, makes the first one active, and swaps without re-grading', async () => {
    const small = await addModel(db, { name: 'Llama 3.2 1B', kind: 'gguf', location: 'C:/models/Llama-3.2-1B-Instruct-Q4_K_M.gguf', sizeBytes: 0.8 * GB, sha256: 'a'.repeat(64) });
    const big = await addModel(db, { name: 'gemma3:4b', kind: 'ollama', location: 'gemma3:4b' });
    expect((await listModels(db)).map((m) => [m.name, m.tier])).toEqual([['Llama 3.2 1B', 'light'], ['gemma3:4b', 'standard']]);
    expect(await getActiveModelId(db)).toBe(small);
    await setActiveModel(db, big);
    expect((await modelForVersion(db, snapshot.examVersionId))!.id).toBe(big);
    await expect(addModel(db, { name: 'again', kind: 'ollama', location: 'gemma3:4b' })).rejects.toMatchObject({ code: 'duplicate' });
    await removeModel(db, big);
    expect(await getActiveModelId(db)).toBeNull();
    expect((await listModels(db)).map((m) => m.id)).toEqual([small]);
    expect((await db.readLog()).map((e) => e.kind).filter((k) => k.startsWith('ai.'))).toEqual(['ai.model_added', 'ai.model_added', 'ai.model_activated', 'ai.model_removed']);
  });

  it('lets an exam pick its own model', async () => {
    const a = await addModel(db, { name: 'A 1B', kind: 'ollama', location: 'a:1b' });
    const b = await addModel(db, { name: 'B 4B', kind: 'ollama', location: 'b:4b' });
    expect((await modelForVersion(db, snapshot.examVersionId))!.id).toBe(a);
    const exam = await updateExam(db, examId, { config: { ai: { reviewBelowConfidence: 0.6, allowPartial: true, fullCreditThreshold: 0.8, feedback: 'CONCISE', modelId: b } } } as never);
    void exam;
    const v2 = await publishExam(db, examId);
    expect((await modelForVersion(db, v2.id))!.id).toBe(b);
  });
});

describe('grading runs', () => {
  it('grades pending open answers, fills the results and logs start and finish', async () => {
    const model = await addModel(db, { name: 'Gemma 4 E2B', kind: 'gguf', location: 'C:/m/gemma-4-E2B.gguf', sizeBytes: 3.2 * GB, sha256: 'b'.repeat(64) });
    expect(await countPendingAi(db, snapshot.examVersionId)).toBe(2);
    const run = await startRun(db, { examVersionId: snapshot.examVersionId, modelId: model, purpose: 'grade' });
    await expect(startRun(db, { examVersionId: snapshot.examVersionId, modelId: model, purpose: 'grade' })).rejects.toMatchObject({ code: 'in_use' });
    expect((await runContext(db, run))!.snapshot.examVersionId).toBe(snapshot.examVersionId);
    expect(await activeRuns(db)).toHaveLength(1);

    await drain(run, (r) => (r.includes('bonne') ? 4 : 0));
    const p = await runProgress(db, run);
    expect(p).toMatchObject({ state: 'done', total: 2, done: 2, review: 1, avgMs: 1200, etaS: null });
    expect(await countPendingAi(db, snapshot.examVersionId)).toBe(0);

    const rows = await listResults(db, examId);
    const alaoui = rows.find((r) => r.students[0]!.lastName === 'Alaoui')!;
    expect(alaoui).toMatchObject({ points: 5, pending: 0 });
    const detail = (await getSubmission(db, alaoui.submissionId))!;
    expect(detail.answers[1]).toMatchObject({ aiPoints: 4, status: 'graded', ai: { modelName: 'Gemma 4 E2B', promptVersion: 'fairmark-grader/2', feedback: 'Bien.' } });

    const queue = await reviewQueue(db, snapshot.examVersionId);
    expect(queue).toEqual([expect.objectContaining({ pos: 2, aiPoints: 0, reason: 'zero_on_answer', students: 'Benali X' })]);
    const kinds = (await db.readLog()).map((e) => e.kind);
    expect(kinds).toContain('ai.run_started');
    expect(kinds).toContain('ai.run_finished');
    expect((await listRuns(db, snapshot.examVersionId))[0]).toMatchObject({ runId: run, modelName: 'Gemma 4 E2B' });
  });

  it('retries failed attempts, recovers after a crash, and can pause and cancel', async () => {
    const model = await addModel(db, { name: 'm', kind: 'ollama', location: 'm:1b' });
    const run = await startRun(db, { examVersionId: snapshot.examVersionId, modelId: model, purpose: 'grade' });
    const job = (await claimJob(db, run))!;
    expect(await recoverJobs(db)).toBe(1); // app closed mid-answer
    for (let i = 1; i < MAX_ATTEMPTS; i++) { // the crashed attempt counts too
      const again = (await claimJob(db, run))!;
      expect(again.jobId).toBe(job.jobId);
      await failJob(db, again.jobId, 'timeout');
    }
    expect((await runProgress(db, run)).failed).toBe(1);
    await setRunState(db, run, 'paused');
    expect(await claimJob(db, run)).toBeNull();
    await setRunState(db, run, 'cancelled');
    expect(await runProgress(db, run)).toMatchObject({ state: 'cancelled', cancelled: 1, failed: 1 });
    // failed and cancelled answers are still pending: a new run picks them up
    expect(await countPendingAi(db, snapshot.examVersionId)).toBe(2);
  });

  it('sends unusable replies to review and retries them in the next run', async () => {
    const model = await addModel(db, { name: 'tiny', kind: 'ollama', location: 'tiny:1b' });
    const first = await startRun(db, { examVersionId: snapshot.examVersionId, modelId: model, purpose: 'grade' });
    await drain(first, () => null);
    expect((await reviewQueue(db, snapshot.examVersionId)).map((r) => r.reason)).toEqual(['unparseable', 'unparseable']);
    const second = await startRun(db, { examVersionId: snapshot.examVersionId, modelId: model, purpose: 'grade' });
    expect((await runProgress(db, second)).total).toBe(2);
  });
});

describe('comparing models', () => {
  it('compares another model without touching grades, measures agreement with the teacher, and adopts on request', async () => {
    const light = await addModel(db, { name: 'light 1B', kind: 'ollama', location: 'l:1b' });
    const std = await addModel(db, { name: 'standard 4B', kind: 'ollama', location: 's:4b' });
    await drain(await startRun(db, { examVersionId: snapshot.examVersionId, modelId: light, purpose: 'grade' }), (r) => (r.includes('bonne') ? 2 : 1));

    // the teacher reviews both answers themselves
    const subs = await listResults(db, examId);
    const answerOf = async (name: string) => (await getSubmission(db, subs.find((r) => r.students[0]!.lastName === name)!.submissionId))!.answers[1]!;
    await overrideAnswer(db, (await answerOf('Alaoui')).id, 4, 'Réponse complète');
    const benali = await answerOf('Benali');

    const cmp = await startRun(db, { examVersionId: snapshot.examVersionId, modelId: std, purpose: 'compare' });
    await drain(cmp, (r) => (r.includes('bonne') ? 4 : 2));
    expect((await answerOf('Benali')).aiPoints).toBe(1); // untouched until adopted

    const c = await compareRun(db, cmp);
    expect(c.rows.map((r) => [r.current, r.teacher, r.candidate])).toEqual([[4, 4, 4], [1, null, 2]]);
    expect(c.vsTeacher).toMatchObject({ n: 1, mae: 0 });

    const agreementByModel = await modelAgreement(db);
    expect(agreementByModel.find((m) => m.modelId === std)).toMatchObject({ n: 1, mae: 0, graded: 2, avgS: 1.2 });
    expect(agreementByModel.find((m) => m.modelId === light)).toMatchObject({ n: 1, mae: 0.5 });

    expect(await adoptRun(db, cmp)).toBe(2);
    const after = await answerOf('Benali');
    expect(after).toMatchObject({ aiPoints: 2, status: 'graded', ai: { modelName: 'standard 4B' } });
    expect(after.id).toBe(benali.id);
    const alaoui = await answerOf('Alaoui');
    expect(alaoui).toMatchObject({ overridePoints: 4, finalPoints: 4, status: 'reviewed' }); // the teacher's grade wins
    await expect(adoptRun(db, cmp)).rejects.toMatchObject({ code: 'invalid' });
  });
});

describe('model quality check', () => {
  it('stores the latest check per model, logs it, and ignores checks made with an older prompt', async () => {
    const { setModelQuality, modelQualities } = await import('./ai.ts');
    const { PROMPT_VERSION } = await import('@fairmark/core/ai');
    const id = await addModel(db, { name: 'gemma-3-1b', kind: 'gguf', location: 'C:/m/g1b.gguf', sizeBytes: 8e8 });
    const result = { n: 8, unusable: 0, qwk: 0.17, mae: 0.44, within10: 0.37, avgS: 16.7, verdict: 'poor' as const, promptVersion: PROMPT_VERSION, at: '2026-11-15T16:00:00Z' };
    await setModelQuality(db, id, result);
    expect(await modelQualities(db)).toEqual({ [id]: result });
    await setModelQuality(db, id, { ...result, promptVersion: 'fairmark-grader/0' });
    expect(await modelQualities(db)).toEqual({});
    expect((await db.readLog()).filter((e) => e.kind === 'ai.model_checked')).toHaveLength(2);
  });
});
