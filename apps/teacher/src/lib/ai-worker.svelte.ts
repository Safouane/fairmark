import { buildGradingRequest, chatRequest, PROMPT_VERSION, replyText, runQualityCheck, scoreReply, threadsFor, type AiGrade, type QualityResult } from '@fairmark/core/ai';
import type { SnapshotItem } from '@fairmark/core/schema';
import { activeRuns, claimJob, completeJob, failJob, nextRunId, recoverJobs, runContext, setModelQuality, setRunState, type AiModel, type RunProgress, type Store } from '@fairmark/db';
import { app } from './app-state.svelte.ts';
import { http, OLLAMA_URL, serverStatus, startServer, stopServer, systemInfo } from './platform/llm.ts';

export type RuntimeState = 'idle' | 'loading' | 'ready' | 'error';

/** One answer can take a minute on a slow laptop; a stuck runtime is abandoned after this. */
const REQUEST_TIMEOUT_S = 300;
/** Loading a 3 GB model from a slow disk can take a while. */
const LOAD_TIMEOUT_MS = 240_000;
/** The model is unloaded after this much idle time, giving the memory back to the PC. */
const IDLE_UNLOAD_MS = 90_000;
/** Consecutive failures before a run is paused (instead of burning through every answer). */
const MAX_FAILURES_IN_A_ROW = 4;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Background grading queue. Runs in the app (async HTTP, never blocks the UI), one answer at a
 * time, against the run's model; survives restarts (jobs are in the database) and can be
 * paused or cancelled from the Results page. Swapping models needs no restart: the runtime is
 * restarted with the next run's model.
 */
class AiWorker {
  runtime = $state<RuntimeState>('idle');
  runtimeModel = $state<string | null>(null);
  /** Last runtime problem (an Error; may carry an i18n key, see errorMessage). */
  error = $state<unknown>(null);
  log = $state<string[]>([]);
  runs = $state<RunProgress[]>([]);
  #looping = false;
  #base: string | null = null;
  #baseKey: string | null = null;
  #idleTimer: ReturnType<typeof setTimeout> | undefined;
  #threads: number | null = null;

  /** At app start: put interrupted jobs back in the queue and resume. */
  async init() {
    const db = await app.db;
    await recoverJobs(db);
    await this.refresh();
    void this.kick();
  }

  async refresh() {
    this.runs = await activeRuns(await app.db);
  }

  /** Starts the loop if it is not running (after a run is started or resumed). */
  async kick() {
    if (this.#looping) return;
    this.#looping = true;
    clearTimeout(this.#idleTimer);
    try {
      await this.loop(await app.db);
    } finally {
      this.#looping = false;
      await this.refresh();
      this.#idleTimer = setTimeout(() => void this.unload(), IDLE_UNLOAD_MS);
    }
  }

  async unload() {
    if (this.#looping) return;
    this.#base = this.#baseKey = null;
    this.runtimeModel = null;
    this.runtime = 'idle';
    await stopServer();
  }

  private async loop(db: Store) {
    for (let runId = await nextRunId(db); runId; runId = await nextRunId(db)) {
      const ctx = await runContext(db, runId);
      if (!ctx) {
        await setRunState(db, runId, 'cancelled');
        continue;
      }
      let base: string;
      try {
        base = await this.ensureRuntime(ctx.model);
      } catch (err) {
        this.error = err;
        await setRunState(db, runId, 'paused'); // the teacher picks a lighter model or frees memory
        await app.changed();
        continue;
      }
      const items = new Map<number, SnapshotItem>(ctx.snapshot.items.map((i) => [i.pos, i]));
      let failures = 0;
      for (let job = await claimJob(db, runId); job; job = await claimJob(db, runId)) {
        const item = items.get(job.pos);
        if (!item) {
          await failJob(db, job.jobId, 'item not in exam version');
          continue;
        }
        try {
          const { grade, raw, ms } = await this.gradeOne(base, ctx.model, item, job.response, ctx.snapshot.lang, ctx.snapshot.ai);
          await completeJob(db, job.jobId, grade, raw, ms);
          failures = 0;
          this.error = null;
        } catch (err) {
          await failJob(db, job.jobId, err instanceof Error ? err.message : String(err));
          this.error = err;
          if (++failures >= MAX_FAILURES_IN_A_ROW) {
            await setRunState(db, runId, 'paused');
            break;
          }
          // the runtime may have crashed (out of memory): restart it before the next answer
          this.#baseKey = null;
          try {
            base = await this.ensureRuntime(ctx.model);
          } catch (e) {
            this.error = e;
            await setRunState(db, runId, 'paused');
            break;
          }
        }
        await this.refresh();
        await app.changed();
      }
      await this.refresh();
      await app.changed();
    }
  }

  /** Grades one answer: prompt → runtime → points computed in code. */
  async gradeOne(base: string, model: AiModel, item: SnapshotItem, answer: string, lang: 'fr' | 'en' | 'ar', ai: Parameters<typeof scoreReply>[3] & { feedback: 'NONE' | 'CONCISE' | 'DETAILED' }): Promise<{ grade: AiGrade; raw: string; ms: number }> {
    const req = buildGradingRequest(item, answer, lang, ai);
    const { path, body } = chatRequest(model.kind, model.location, req, model.ctx);
    const t0 = performance.now();
    const res = await http('POST', base + path, body, REQUEST_TIMEOUT_S);
    const ms = performance.now() - t0;
    if (res.status !== 200) throw new AiError('ai.err.runtime', `HTTP ${res.status}: ${res.body.slice(0, 200)}`);
    const { text } = replyText(model.kind, JSON.parse(res.body));
    return { grade: scoreReply(text, item, req.criteria, ai), raw: text, ms };
  }

  /**
   * Quality check: grades the reference answers with this model on this PC (about 8 × the time
   * of one answer), stores and logs the result. Not while a grading run is in progress.
   */
  async checkQuality(model: AiModel, onProgress?: (done: number, total: number) => void): Promise<QualityResult> {
    if (this.#looping) throw new AiError('ai.err.runtime', 'busy');
    this.#looping = true;
    clearTimeout(this.#idleTimer);
    try {
      const base = await this.ensureRuntime(model);
      const ai = { allowPartial: true, fullCreditThreshold: 0.8, reviewBelowConfidence: 0.6, feedback: 'CONCISE' as const };
      const result = await runQualityCheck((c) => this.gradeOne(base, model, c.item, c.answer, c.lang, ai), PROMPT_VERSION, onProgress);
      await setModelQuality(await app.db, model.id, result);
      return result;
    } finally {
      this.#looping = false;
      void this.kick(); // resumes any pending run or schedules idle unload
    }
  }

  /** Loads the model if needed and returns the runtime's base URL. */
  async ensureRuntime(model: AiModel): Promise<string> {
    const serverPath = model.kind === 'gguf' ? await (await app.db).getMeta('ai_server_path') : null;
    const key = `${model.kind}:${model.location}:${model.ctx}:${serverPath ?? ''}`;
    if (this.#base && this.#baseKey === key) return this.#base;
    this.runtime = 'loading';
    this.runtimeModel = model.name;
    this.error = null;
    try {
      let base: string;
      if (model.kind === 'ollama') {
        base = OLLAMA_URL;
        const r = await http('GET', `${base}/api/tags`, undefined, 5).catch(() => null);
        if (!r || r.status !== 200) throw new AiError('ai.err.ollama');
      } else {
        if (this.#threads === null) this.#threads = threadsFor((await systemInfo())?.physicalCores ?? 4);
        base = await startServer({ modelPath: model.location, ctx: model.ctx, threads: this.#threads, serverPath });
        await this.waitHealthy(base);
      }
      this.#base = base;
      this.#baseKey = key;
      this.runtime = 'ready';
      return base;
    } catch (err) {
      this.runtime = 'error';
      this.#base = this.#baseKey = null;
      throw err;
    }
  }

  private async waitHealthy(base: string) {
    const until = Date.now() + LOAD_TIMEOUT_MS;
    while (Date.now() < until) {
      const st = await serverStatus();
      if (st) this.log = st.log;
      if (st && !st.running) throw loadFailure(st.log);
      const r = await http('GET', `${base}/health`, undefined, 5).catch(() => null);
      if (r?.status === 200) return;
      await sleep(1000);
    }
    throw new AiError('ai.err.loadTimeout');
  }
}

/** A readable reason when llama-server exits while loading (usually not enough memory). */
export function loadFailure(log: string[]): AiError {
  const text = log.join('\n');
  if (/out of memory|failed to allocate|unable to allocate|bad_alloc|cannot allocate/i.test(text)) return new AiError('ai.err.memory');
  if (/failed to load model|error loading model|invalid magic|unknown model architecture/i.test(text)) return new AiError('ai.err.badModel');
  return new AiError('ai.err.stopped', log[log.length - 1]);
}

/** An error the UI shows translated (errorMessage reads `key`). */
export class AiError extends Error {
  constructor(
    readonly key: string,
    detail?: string,
  ) {
    super(detail ? `${key}: ${detail}` : key);
  }
}

export const aiWorker = new AiWorker();
