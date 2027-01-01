import { agreement, PROMPT_VERSION, tierFor, type AiGrade, type Agreement, type ModelKind, type ModelTier, type QualityResult } from '@fairmark/core/ai';
import { newId } from '@fairmark/core/ids';
import type { ExamSnapshot } from '@fairmark/core/schema';
import type { Store } from '../store.ts';
import { RepoError } from './banks.ts';
import { getExamVersion } from './exams.ts';

const nowIso = () => new Date().toISOString();
const ACTIVE_KEY = 'ai_active_model';
/** A job is retried this many times (runtime crash, timeout) before it is marked failed. */
export const MAX_ATTEMPTS = 3;

// ── Model library ──────────────────────────────────────────────────────────────────────────

export interface AiModel {
  id: string;
  name: string;
  kind: ModelKind;
  location: string;
  sizeBytes: number | null;
  sha256: string | null;
  tier: ModelTier;
  ctx: number;
  addedAt: string;
}

interface ModelRow {
  id: string;
  name: string;
  kind: ModelKind;
  location: string;
  size_bytes: number | null;
  sha256: string | null;
  tier: ModelTier;
  ctx: number;
  added_at: string;
}

const toModel = (r: ModelRow): AiModel => ({
  id: r.id,
  name: r.name,
  kind: r.kind,
  location: r.location,
  sizeBytes: r.size_bytes === null ? null : Number(r.size_bytes),
  sha256: r.sha256,
  tier: r.tier,
  ctx: Number(r.ctx),
  addedAt: r.added_at,
});

const TIER_ORDER = "CASE tier WHEN 'light' THEN 0 WHEN 'standard' THEN 1 ELSE 2 END";

export async function listModels(db: Store): Promise<AiModel[]> {
  return (await db.select<ModelRow>(`SELECT * FROM ai_models WHERE removed_at IS NULL ORDER BY ${TIER_ORDER}, name`)).map(toModel);
}

export async function getModel(db: Store, id: string): Promise<AiModel | null> {
  const [r] = await db.select<ModelRow>('SELECT * FROM ai_models WHERE id = ?', [id]);
  return r ? toModel(r) : null;
}

export interface NewModel {
  name: string;
  kind: ModelKind;
  location: string;
  sizeBytes?: number | null;
  sha256?: string | null;
  ctx?: number;
}

/** Adds a model to the library. The first model added becomes the active one. */
export async function addModel(db: Store, m: NewModel): Promise<string> {
  const name = m.name.trim();
  if (!name || !m.location.trim()) throw new RepoError('invalid', 'Model name and location are required', 'err.invalid');
  const id = newId();
  const tier = tierFor(`${name} ${m.location}`, m.sizeBytes ?? null);
  await db.write(async (tx) => {
    const [dup] = await db.select<{ id: string }>('SELECT id FROM ai_models WHERE kind = ? AND location = ? AND removed_at IS NULL', [m.kind, m.location]);
    if (dup) throw new RepoError('duplicate', 'This model is already in the library', 'err.modelDuplicate');
    tx.exec('INSERT INTO ai_models (id, name, kind, location, size_bytes, sha256, tier, ctx, added_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      id,
      name,
      m.kind,
      m.location,
      m.sizeBytes == null ? null : Math.round(m.sizeBytes),
      m.sha256 ?? null,
      tier,
      m.ctx ?? 4096,
      nowIso(),
    ]);
    const active = await db.getMeta(ACTIVE_KEY);
    if (!active) tx.exec('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [ACTIVE_KEY, id]);
    tx.log({ kind: 'ai.model_added', entity: `ai_model:${id}`, payload: { name, kind: m.kind, tier, sizeBytes: m.sizeBytes ?? null }, evidence: m.sha256 ? [m.sha256] : [] });
  });
  return id;
}

/** Soft-removes a model: its past grades keep pointing at it. */
export async function removeModel(db: Store, id: string): Promise<void> {
  await db.write(async (tx) => {
    const m = await getModel(db, id);
    if (!m) throw new RepoError('not_found', 'Model not found', 'err.notFound');
    const [busy] = await db.select<{ n: number }>("SELECT COUNT(*) AS n FROM ai_runs WHERE model_id = ? AND state IN ('running', 'paused')", [id]);
    if (Number(busy?.n) > 0) throw new RepoError('in_use', 'This model is grading', 'err.modelBusy');
    tx.exec('UPDATE ai_models SET removed_at = ? WHERE id = ?', [nowIso(), id]);
    if ((await db.getMeta(ACTIVE_KEY)) === id) tx.exec('DELETE FROM meta WHERE key = ?', [ACTIVE_KEY]);
    tx.log({ kind: 'ai.model_removed', entity: `ai_model:${id}`, payload: { name: m.name }, evidence: [] });
  });
}

export async function getActiveModelId(db: Store): Promise<string | null> {
  return db.getMeta(ACTIVE_KEY);
}

/** Swaps the active model. Takes effect for the next run; nothing is re-graded. */
export async function setActiveModel(db: Store, id: string): Promise<void> {
  const m = await getModel(db, id);
  if (!m) throw new RepoError('not_found', 'Model not found', 'err.notFound');
  await db.write(async (tx) => {
    tx.exec('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [ACTIVE_KEY, id]);
    tx.log({ kind: 'ai.model_activated', entity: `ai_model:${id}`, payload: { name: m.name }, evidence: [] });
  });
}

/** The exam's own model when it set one (and it is still in the library), else the active model. */
export async function modelForVersion(db: Store, versionId: string): Promise<AiModel | null> {
  const v = await getExamVersion(db, versionId);
  const own = v?.snapshot.ai.modelId ? await getModel(db, v.snapshot.ai.modelId) : null;
  if (own) {
    const [r] = await db.select<{ removed_at: string | null }>('SELECT removed_at FROM ai_models WHERE id = ?', [own.id]);
    if (!r?.removed_at) return own;
  }
  const active = await getActiveModelId(db);
  return active ? getModel(db, active) : null;
}

// ── Runs and jobs ──────────────────────────────────────────────────────────────────────────

export type RunPurpose = 'grade' | 'compare';
export type RunState = 'running' | 'paused' | 'done' | 'cancelled';

/** Open answers still waiting for an AI grade (never graded, or the model's reply was unusable). */
const PENDING_SQL = `a.response IS NOT NULL AND a.auto_points IS NULL AND a.override_points IS NULL AND a.ai_points IS NULL AND a.status IN ('needs_ai', 'needs_review')`;
/** Every open answer, graded or not (a comparison run looks at all of them). */
const OPEN_SQL = `a.response IS NOT NULL AND a.auto_points IS NULL AND a.status IN ('needs_ai', 'needs_review', 'graded', 'reviewed')`;

export async function countPendingAi(db: Store, versionId: string): Promise<number> {
  const [r] = await db.select<{ n: number }>(`SELECT COUNT(*) AS n FROM answers a JOIN submissions s ON s.id = a.submission_id WHERE s.exam_version_id = ? AND ${PENDING_SQL}`, [versionId]);
  return Number(r?.n ?? 0);
}

/**
 * Queues one model over one exam version. A 'grade' run fills in answers that have no AI grade;
 * a 'compare' run re-grades every open answer with another model without touching any grade,
 * so the teacher can compare and adopt it, or not.
 */
export async function startRun(db: Store, o: { examVersionId: string; modelId: string; purpose: RunPurpose }): Promise<string> {
  const model = await getModel(db, o.modelId);
  if (!model) throw new RepoError('not_found', 'Model not found', 'err.notFound');
  const id = newId();
  await db.write(async (tx) => {
    const [busy] = await db.select<{ n: number }>("SELECT COUNT(*) AS n FROM ai_runs WHERE exam_version_id = ? AND state IN ('running', 'paused')", [o.examVersionId]);
    if (Number(busy?.n) > 0) throw new RepoError('in_use', 'This exam is already being graded', 'err.runBusy');
    const answers = await db.select<{ id: string }>(
      `SELECT a.id FROM answers a JOIN submissions s ON s.id = a.submission_id
        WHERE s.exam_version_id = ? AND ${o.purpose === 'grade' ? PENDING_SQL : OPEN_SQL} ORDER BY a.item_position, s.received_at`,
      [o.examVersionId],
    );
    if (answers.length === 0) throw new RepoError('invalid', 'Nothing to grade', 'err.nothingToGrade');
    const now = nowIso();
    tx.exec('INSERT INTO ai_runs (id, exam_version_id, model_id, model_name, model_sha256, prompt_version, purpose, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
      id,
      o.examVersionId,
      model.id,
      model.name,
      model.sha256,
      PROMPT_VERSION,
      o.purpose,
      now,
    ]);
    for (const a of answers) tx.exec('INSERT INTO grading_jobs (id, run_id, answer_id, queued_at) VALUES (?, ?, ?, ?)', [newId(), id, a.id, now]);
    tx.log({
      kind: 'ai.run_started',
      entity: `exam_version:${o.examVersionId}`,
      payload: { runId: id, purpose: o.purpose, model: model.name, kind: model.kind, promptVersion: PROMPT_VERSION, answers: answers.length },
      evidence: model.sha256 ? [model.sha256] : [],
    });
  });
  return id;
}

export interface RunContext {
  runId: string;
  purpose: RunPurpose;
  state: RunState;
  snapshot: ExamSnapshot;
  model: AiModel;
}

/** What the worker needs once per run: the frozen exam and the model to load. */
export async function runContext(db: Store, runId: string): Promise<RunContext | null> {
  const [r] = await db.select<{ id: string; exam_version_id: string; model_id: string; purpose: RunPurpose; state: RunState }>('SELECT * FROM ai_runs WHERE id = ?', [runId]);
  if (!r) return null;
  const v = await getExamVersion(db, r.exam_version_id);
  const model = await getModel(db, r.model_id);
  if (!v || !model) return null;
  return { runId: r.id, purpose: r.purpose, state: r.state, snapshot: v.snapshot, model };
}

/** The run the worker should process next (oldest running run), if any. */
export async function nextRunId(db: Store): Promise<string | null> {
  const [r] = await db.select<{ id: string }>("SELECT id FROM ai_runs WHERE state = 'running' ORDER BY created_at LIMIT 1");
  return r?.id ?? null;
}

export interface ClaimedJob {
  jobId: string;
  answerId: string;
  pos: number;
  /** The student's free text. */
  response: string;
}

/**
 * Claims the next queued job of a running run. Returns null when there is nothing left, and then
 * closes the run (one 'ai.run_finished' log event with the counts, model and prompt version).
 */
export async function claimJob(db: Store, runId: string): Promise<ClaimedJob | null> {
  return db.write(async (tx) => {
    const [run] = await db.select<{ state: RunState; exam_version_id: string; model_name: string; model_sha256: string | null; prompt_version: string; purpose: RunPurpose }>(
      'SELECT state, exam_version_id, model_name, model_sha256, prompt_version, purpose FROM ai_runs WHERE id = ?',
      [runId],
    );
    if (!run || run.state !== 'running') return null;
    const [j] = await db.select<{ id: string; answer_id: string; item_position: number; response: string | null }>(
      `SELECT j.id, j.answer_id, a.item_position, a.response FROM grading_jobs j JOIN answers a ON a.id = j.answer_id
        WHERE j.run_id = ? AND j.state = 'queued' ORDER BY j.queued_at, a.item_position, j.id LIMIT 1`,
      [runId],
    );
    if (j) {
      tx.exec("UPDATE grading_jobs SET state = 'running', attempts = attempts + 1, started_at = ? WHERE id = ?", [nowIso(), j.id]);
      const text = j.response === null ? '' : (JSON.parse(j.response) as unknown);
      return { jobId: j.id, answerId: j.answer_id, pos: Number(j.item_position), response: typeof text === 'string' ? text : JSON.stringify(text) };
    }
    const [running] = await db.select<{ n: number }>("SELECT COUNT(*) AS n FROM grading_jobs WHERE run_id = ? AND state = 'running'", [runId]);
    if (Number(running?.n) === 0) {
      const p = await runProgress(db, runId);
      tx.exec("UPDATE ai_runs SET state = 'done', finished_at = ? WHERE id = ?", [nowIso(), runId]);
      tx.log({
        kind: 'ai.run_finished',
        entity: `exam_version:${run.exam_version_id}`,
        payload: { runId, purpose: run.purpose, model: run.model_name, promptVersion: run.prompt_version, done: p.done, review: p.review, failed: p.failed, avgMs: p.avgMs },
        evidence: run.model_sha256 ? [run.model_sha256] : [],
      });
    }
    return null;
  });
}

/** Stores a model's grade. A 'grade' run also fills the answer; a teacher override always wins. */
export async function completeJob(db: Store, jobId: string, grade: AiGrade, raw: string, ms: number): Promise<void> {
  await db.write(async (tx) => {
    const [j] = await db.select<{ answer_id: string; purpose: RunPurpose; job_state: string; run_state: string }>(
      'SELECT j.answer_id, r.purpose, j.state AS job_state, r.state AS run_state FROM grading_jobs j JOIN ai_runs r ON r.id = j.run_id WHERE j.id = ?',
      [jobId],
    );
    if (!j || j.job_state !== 'running' || j.run_state === 'cancelled') return; // deleted or cancelled meanwhile
    tx.exec("UPDATE grading_jobs SET state = 'done', points = ?, confidence = ?, review_reason = ?, detail = ?, raw = ?, error = NULL, ms = ?, finished_at = ? WHERE id = ?", [
      grade.points,
      grade.confidence,
      grade.reviewReason,
      JSON.stringify({ criteria: grade.criteria, feedback: grade.feedback }),
      raw.slice(0, 20_000),
      Math.round(ms),
      nowIso(),
      jobId,
    ]);
    if (j.purpose === 'grade') applyGrade(tx, j.answer_id, jobId, grade.points, grade.needsReview);
  });
}

function applyGrade(tx: { exec(sql: string, p?: (string | number | null)[]): void }, answerId: string, jobId: string, points: number | null, needsReview: boolean) {
  tx.exec("UPDATE answers SET ai_points = ?, ai_job_id = ?, status = CASE WHEN override_points IS NULL THEN ? ELSE status END WHERE id = ?", [
    points,
    jobId,
    needsReview || points === null ? 'needs_review' : 'graded',
    answerId,
  ]);
}

/** Records a failed attempt (runtime crashed, timed out…); retried up to MAX_ATTEMPTS. */
export async function failJob(db: Store, jobId: string, error: string): Promise<void> {
  await db.write(async (tx) => {
    const [j] = await db.select<{ attempts: number }>('SELECT attempts FROM grading_jobs WHERE id = ?', [jobId]);
    if (!j) return;
    const final = Number(j.attempts) >= MAX_ATTEMPTS;
    tx.exec('UPDATE grading_jobs SET state = ?, error = ?, finished_at = ? WHERE id = ?', [final ? 'failed' : 'queued', error.slice(0, 500), final ? nowIso() : null, jobId]);
  });
}

/** Pause, resume or cancel a run. Cancelling keeps every grade already made. */
export async function setRunState(db: Store, runId: string, state: 'running' | 'paused' | 'cancelled'): Promise<void> {
  await db.write(async (tx) => {
    const [r] = await db.select<{ state: RunState; exam_version_id: string; model_name: string }>('SELECT state, exam_version_id, model_name FROM ai_runs WHERE id = ?', [runId]);
    if (!r) throw new RepoError('not_found', 'Run not found', 'err.notFound');
    if (r.state === 'done' || r.state === 'cancelled') return;
    if (state === 'cancelled') {
      tx.exec("UPDATE grading_jobs SET state = 'cancelled' WHERE run_id = ? AND state IN ('queued', 'running')", [runId]);
      tx.exec("UPDATE ai_runs SET state = 'cancelled', finished_at = ? WHERE id = ?", [nowIso(), runId]);
      tx.log({ kind: 'ai.run_cancelled', entity: `exam_version:${r.exam_version_id}`, payload: { runId, model: r.model_name }, evidence: [] });
      return;
    }
    tx.exec('UPDATE ai_runs SET state = ? WHERE id = ?', [state, runId]);
  });
}

/** After a crash or restart: jobs that were in flight go back to the queue. */
export async function recoverJobs(db: Store): Promise<number> {
  const [r] = await db.select<{ n: number }>("SELECT COUNT(*) AS n FROM grading_jobs WHERE state = 'running'");
  if (Number(r?.n) > 0) await db.write((tx) => tx.exec("UPDATE grading_jobs SET state = 'queued' WHERE state = 'running'"));
  return Number(r?.n ?? 0);
}

export interface RunProgress {
  runId: string;
  examId: string;
  examVersionId: string;
  modelId: string;
  modelName: string;
  purpose: RunPurpose;
  state: RunState;
  promptVersion: string;
  createdAt: string;
  adoptedAt: string | null;
  total: number;
  done: number;
  queued: number;
  running: number;
  failed: number;
  cancelled: number;
  /** Done but sent to the teacher's review queue. */
  review: number;
  avgMs: number | null;
  /** Seconds left at the current pace. */
  etaS: number | null;
}

interface RunRow {
  id: string;
  exam_id: string;
  exam_version_id: string;
  model_id: string;
  model_name: string;
  purpose: RunPurpose;
  state: RunState;
  prompt_version: string;
  created_at: string;
  adopted_at: string | null;
}

const RUN_SQL = 'SELECT r.*, v.exam_id FROM ai_runs r JOIN exam_versions v ON v.id = r.exam_version_id';

const PROGRESS_SQL = `SELECT run_id, COUNT(*) AS total,
    SUM(state = 'done') AS done, SUM(state = 'queued') AS queued, SUM(state = 'running') AS running,
    SUM(state = 'failed') AS failed, SUM(state = 'cancelled') AS cancelled,
    SUM(state = 'done' AND review_reason IS NOT NULL) AS review, AVG(CASE WHEN state = 'done' THEN ms END) AS avg_ms
  FROM grading_jobs`;

function toProgress(r: RunRow, c: Record<string, number | null> | undefined): RunProgress {
  const n = (k: string) => Number(c?.[k] ?? 0);
  const avg = c?.avg_ms == null ? null : Math.round(Number(c.avg_ms));
  const left = n('queued') + n('running');
  return {
    runId: r.id,
    examId: r.exam_id,
    examVersionId: r.exam_version_id,
    modelId: r.model_id,
    modelName: r.model_name,
    purpose: r.purpose,
    state: r.state,
    promptVersion: r.prompt_version,
    createdAt: r.created_at,
    adoptedAt: r.adopted_at,
    total: n('total'),
    done: n('done'),
    queued: n('queued'),
    running: n('running'),
    failed: n('failed'),
    cancelled: n('cancelled'),
    review: n('review'),
    avgMs: avg,
    etaS: avg === null || left === 0 ? null : Math.round((avg * left) / 1000),
  };
}

export async function runProgress(db: Store, runId: string): Promise<RunProgress> {
  const [r] = await db.select<RunRow>(`${RUN_SQL} WHERE r.id = ?`, [runId]);
  if (!r) throw new RepoError('not_found', 'Run not found', 'err.notFound');
  const [c] = await db.select<Record<string, number | null>>(`${PROGRESS_SQL} WHERE run_id = ?`, [runId]);
  return toProgress(r, c);
}

/** Runs of one exam version, newest first. */
export async function listRuns(db: Store, versionId: string): Promise<RunProgress[]> {
  const runs = await db.select<RunRow>(`${RUN_SQL} WHERE r.exam_version_id = ? ORDER BY r.created_at DESC`, [versionId]);
  if (!runs.length) return [];
  const counts = await db.select<Record<string, number | null> & { run_id: string }>(
    `${PROGRESS_SQL} WHERE run_id IN (SELECT id FROM ai_runs WHERE exam_version_id = ?) GROUP BY run_id`,
    [versionId],
  );
  const byRun = new Map(counts.map((c) => [c.run_id, c]));
  return runs.map((r) => toProgress(r, byRun.get(r.id)));
}

/** Runs still in progress anywhere (the queue indicator in the top bar). */
export async function activeRuns(db: Store): Promise<RunProgress[]> {
  const runs = await db.select<RunRow>(`${RUN_SQL} WHERE r.state IN ('running', 'paused') ORDER BY r.created_at`);
  return Promise.all(runs.map((r) => runProgress(db, r.id)));
}

// ── Comparing models ───────────────────────────────────────────────────────────────────────

export interface CompareRow {
  answerId: string;
  submissionId: string;
  pos: number;
  maxPoints: number;
  /** What the answer currently counts for. */
  current: number | null;
  /** The teacher's own grade, when they reviewed this answer. */
  teacher: number | null;
  /** What this run's model gave (null = unusable reply). */
  candidate: number | null;
}

export interface Comparison {
  rows: CompareRow[];
  /** Candidate vs the grades currently in use. */
  vsCurrent: Agreement;
  /** Candidate vs teacher-reviewed answers only (the number that matters). */
  vsTeacher: Agreement;
}

export async function compareRun(db: Store, runId: string): Promise<Comparison> {
  const rows = await db.select<{ answer_id: string; submission_id: string; item_position: number; max_points: number; ai_points: number | null; override_points: number | null; status: string; candidate: number | null }>(
    `SELECT a.id AS answer_id, a.submission_id, a.item_position, a.max_points, a.ai_points, a.override_points, a.status, j.points AS candidate
       FROM grading_jobs j JOIN answers a ON a.id = j.answer_id
      WHERE j.run_id = ? AND j.state = 'done' ORDER BY a.item_position, a.submission_id`,
    [runId],
  );
  const num = (x: number | null) => (x === null ? null : Number(x));
  const out: CompareRow[] = rows.map((r) => ({
    answerId: r.answer_id,
    submissionId: r.submission_id,
    pos: Number(r.item_position),
    maxPoints: Number(r.max_points),
    current: r.override_points !== null ? Number(r.override_points) : num(r.ai_points),
    teacher: num(r.override_points),
    candidate: num(r.candidate),
  }));
  const frac = (x: number | null, max: number) => (x === null || max <= 0 ? null : x / max);
  return {
    rows: out,
    vsCurrent: agreement(out.filter((r) => r.current !== null).map((r) => ({ teacher: frac(r.current, r.maxPoints)!, model: frac(r.candidate, r.maxPoints) }))),
    vsTeacher: agreement(out.filter((r) => r.teacher !== null).map((r) => ({ teacher: frac(r.teacher, r.maxPoints)!, model: frac(r.candidate, r.maxPoints) }))),
  };
}

/**
 * Adopts a finished comparison run: its grades replace the AI grades in use. Teacher overrides
 * stay as they are, and the previous AI grades remain in their own run (nothing is lost).
 */
export async function adoptRun(db: Store, runId: string): Promise<number> {
  return db.write(async (tx) => {
    const [r] = await db.select<RunRow>('SELECT * FROM ai_runs WHERE id = ?', [runId]);
    if (!r) throw new RepoError('not_found', 'Run not found', 'err.notFound');
    if (r.purpose !== 'compare' || r.state !== 'done' || r.adopted_at) throw new RepoError('invalid', 'Only a finished comparison can be adopted', 'err.invalid');
    const jobs = await db.select<{ id: string; answer_id: string; points: number | null; review_reason: string | null }>(
      "SELECT id, answer_id, points, review_reason FROM grading_jobs WHERE run_id = ? AND state = 'done'",
      [runId],
    );
    for (const j of jobs) applyGrade(tx, j.answer_id, j.id, j.points === null ? null : Number(j.points), j.review_reason !== null);
    tx.exec('UPDATE ai_runs SET adopted_at = ? WHERE id = ?', [nowIso(), runId]);
    tx.log({ kind: 'ai.run_adopted', entity: `exam_version:${r.exam_version_id}`, payload: { runId, model: r.model_name, answers: jobs.length }, evidence: [] });
    return jobs.length;
  });
}

export interface ModelAgreement extends Agreement {
  modelId: string;
  /** Average seconds per answer. */
  avgS: number | null;
  graded: number;
}

/**
 * How well each model agrees with the teacher, measured on answers the teacher reviewed
 * themselves (any run, any exam). Shown next to each model in Settings.
 */
export async function modelAgreement(db: Store): Promise<ModelAgreement[]> {
  const rows = await db.select<{ model_id: string; points: number | null; override_points: number | null; max_points: number; ms: number | null }>(
    `SELECT r.model_id, j.points, a.override_points, a.max_points, j.ms
       FROM grading_jobs j JOIN ai_runs r ON r.id = j.run_id JOIN answers a ON a.id = j.answer_id
      WHERE j.state = 'done'`,
  );
  const by = new Map<string, typeof rows>();
  for (const r of rows) by.set(r.model_id, [...(by.get(r.model_id) ?? []), r]);
  return [...by].map(([modelId, rs]) => {
    const reviewed = rs.filter((r) => r.override_points !== null && Number(r.max_points) > 0);
    const ms = rs.filter((r) => r.ms !== null).map((r) => Number(r.ms));
    return {
      modelId,
      graded: rs.length,
      avgS: ms.length ? Math.round(ms.reduce((a, b) => a + b, 0) / ms.length / 100) / 10 : null,
      ...agreement(reviewed.map((r) => ({ teacher: Number(r.override_points) / Number(r.max_points), model: r.points === null ? null : Number(r.points) / Number(r.max_points) }))),
    };
  });
}

// ── Review queue and grade details ─────────────────────────────────────────────────────────

export interface ReviewRow {
  answerId: string;
  submissionId: string;
  pos: number;
  maxPoints: number;
  aiPoints: number | null;
  confidence: number | null;
  reason: string | null;
  students: string;
}

/** Answers the teacher should look at (AI unsure, gave 0, or its reply was unusable). */
export async function reviewQueue(db: Store, versionId: string): Promise<ReviewRow[]> {
  const rows = await db.select<{ id: string; submission_id: string; item_position: number; max_points: number; ai_points: number | null; confidence: number | null; review_reason: string | null; students: string | null }>(
    `SELECT a.id, a.submission_id, a.item_position, a.max_points, a.ai_points, j.confidence, j.review_reason,
            (SELECT group_concat(st.last_name || ' ' || st.first_name, ' · ') FROM submission_students ss JOIN students st ON st.id = ss.student_id WHERE ss.submission_id = a.submission_id) AS students
       FROM answers a JOIN submissions s ON s.id = a.submission_id LEFT JOIN grading_jobs j ON j.id = a.ai_job_id
      WHERE s.exam_version_id = ? AND a.status = 'needs_review'
      ORDER BY a.item_position, students`,
    [versionId],
  );
  return rows.map((r) => ({
    answerId: r.id,
    submissionId: r.submission_id,
    pos: Number(r.item_position),
    maxPoints: Number(r.max_points),
    aiPoints: r.ai_points === null ? null : Number(r.ai_points),
    confidence: r.confidence === null ? null : Number(r.confidence),
    reason: r.review_reason,
    students: r.students ?? '',
  }));
}

export interface AiDetail {
  jobId: string;
  modelName: string;
  promptVersion: string;
  points: number | null;
  confidence: number | null;
  reviewReason: string | null;
  criteria: { id: string; met: number; evidence: string; points: number }[];
  feedback: string;
  ms: number | null;
  at: string | null;
}

/** The AI grade in use for each answer of a submission (criteria, evidence, feedback, model). */
export async function aiDetails(db: Store, submissionId: string): Promise<Map<string, AiDetail>> {
  const rows = await db.select<{ answer_id: string; job_id: string; model_name: string; prompt_version: string; points: number | null; confidence: number | null; review_reason: string | null; detail: string | null; ms: number | null; finished_at: string | null }>(
    `SELECT a.id AS answer_id, j.id AS job_id, r.model_name, r.prompt_version, j.points, j.confidence, j.review_reason, j.detail, j.ms, j.finished_at
       FROM answers a JOIN grading_jobs j ON j.id = a.ai_job_id JOIN ai_runs r ON r.id = j.run_id
      WHERE a.submission_id = ?`,
    [submissionId],
  );
  return new Map(
    rows.map((r) => {
      const d = r.detail ? (JSON.parse(r.detail) as { criteria?: AiDetail['criteria']; feedback?: string }) : {};
      return [
        r.answer_id,
        {
          jobId: r.job_id,
          modelName: r.model_name,
          promptVersion: r.prompt_version,
          points: r.points === null ? null : Number(r.points),
          confidence: r.confidence === null ? null : Number(r.confidence),
          reviewReason: r.review_reason,
          criteria: d.criteria ?? [],
          feedback: d.feedback ?? '',
          ms: r.ms === null ? null : Number(r.ms),
          at: r.finished_at,
        },
      ];
    }),
  );
}

export interface GradingOverview {
  examId: string;
  title: string;
  /** Open answers with no grade yet. */
  needsAi: number;
  /** Answers the teacher should check. */
  needsReview: number;
}

/** Exams with answers still to grade or to review (Today screen). */
export async function gradingOverview(db: Store): Promise<GradingOverview[]> {
  const rows = await db.select<{ exam_id: string; title: string; needs_ai: number; needs_review: number }>(
    `SELECT e.id AS exam_id, e.title, SUM(a.status = 'needs_ai') AS needs_ai, SUM(a.status = 'needs_review') AS needs_review
       FROM answers a JOIN submissions s ON s.id = a.submission_id JOIN exam_versions v ON v.id = s.exam_version_id JOIN exams e ON e.id = v.exam_id
      WHERE a.status IN ('needs_ai', 'needs_review') GROUP BY e.id ORDER BY MAX(s.received_at) DESC`,
  );
  return rows.map((r) => ({ examId: r.exam_id, title: r.title, needsAi: Number(r.needs_ai), needsReview: Number(r.needs_review) }));
}

// ── Quality check per model ────────────────────────────────────────────────────────────────

const qualityKey = (modelId: string) => `ai_quality:${modelId}`;

/** Stores the latest quality check of a model on this PC (shown in Settings and before grading). */
export async function setModelQuality(db: Store, modelId: string, result: QualityResult): Promise<void> {
  const m = await getModel(db, modelId);
  if (!m) throw new RepoError('not_found', 'Model not found', 'err.notFound');
  await db.write((tx) => {
    tx.exec('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [qualityKey(modelId), JSON.stringify(result)]);
    tx.log({ kind: 'ai.model_checked', entity: `ai_model:${modelId}`, payload: { model: m.name, verdict: result.verdict, qwk: result.qwk, mae: result.mae, avgS: result.avgS, n: result.n, promptVersion: result.promptVersion }, evidence: m.sha256 ? [m.sha256] : [] });
  });
}

/** Latest quality check per model id (only checks made with the current prompt version count). */
export async function modelQualities(db: Store): Promise<Record<string, QualityResult>> {
  const rows = await db.select<{ key: string; value: string }>("SELECT key, value FROM meta WHERE key LIKE 'ai_quality:%'");
  const out: Record<string, QualityResult> = {};
  for (const r of rows) {
    try {
      const q = JSON.parse(r.value) as QualityResult;
      if (q.promptVersion === PROMPT_VERSION) out[r.key.slice('ai_quality:'.length)] = q;
    } catch {
      /* ignore a damaged entry */
    }
  }
  return out;
}
