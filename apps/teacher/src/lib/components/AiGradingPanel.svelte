<script lang="ts">
  import {
    adoptRun,
    compareRun,
    countPendingAi,
    listModels,
    listRuns,
    modelForVersion,
    modelQualities,
    reviewQueue,
    setRunState,
    startRun,
    type AiModel,
    type Comparison,
    type ExamDetail,
    type ReviewRow,
    type RunProgress,
  } from '@fairmark/db';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import Pause from '@lucide/svelte/icons/pause';
  import Play from '@lucide/svelte/icons/play';
  import Square from '@lucide/svelte/icons/square';
  import GitCompare from '@lucide/svelte/icons/git-compare';
  import { aiWorker } from '#lib/ai-worker.svelte.ts';
  import { app } from '#lib/app-state.svelte.ts';
  import { t } from '#lib/prefs.svelte.ts';
  import type { QualityResult } from '@fairmark/core/ai';
  import SortSelect from '#lib/components/SortSelect.svelte';
  import { TableSort } from '#lib/sort.svelte.ts';

  const reviewSort = new TableSort<'student' | 'question' | 'points' | 'confidence' | 'reason'>('ai.review');
  const runSort = new TableSort<'date' | 'model' | 'purpose' | 'state' | 'done' | 'speed'>('ai.runs');
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';

  let { exam }: { exam: ExamDetail } = $props();

  let versionId = $state('');
  let models = $state<AiModel[]>([]);
  let modelId = $state('');
  let compareId = $state('');
  let pending = $state(0);
  let runs = $state<RunProgress[]>([]);
  let review = $state<ReviewRow[]>([]);
  let comparisons = $state<Record<string, Comparison>>({});
  let comparing = $state(false);
  let qualities = $state<Record<string, QualityResult>>({});

  $effect(() => {
    if (!exam.versions.some((v) => v.id === versionId)) versionId = exam.versions[0]?.id ?? '';
  });

  $effect(() => {
    const vid = versionId;
    void app.revision;
    if (!vid) return;
    void (async () => {
      const db = await app.db;
      models = await listModels(db);
      qualities = await modelQualities(db);
      const preferred = await modelForVersion(db, vid);
      if (!models.some((m) => m.id === modelId)) modelId = preferred?.id ?? models[0]?.id ?? '';
      if (!models.some((m) => m.id === compareId) || compareId === modelId) compareId = models.find((m) => m.id !== modelId)?.id ?? '';
      pending = await countPendingAi(db, vid);
      runs = await listRuns(db, vid);
      review = await reviewQueue(db, vid);
      const done = runs.filter((r) => r.purpose === 'compare' && r.state === 'done');
      comparisons = Object.fromEntries(await Promise.all(done.map(async (r) => [r.runId, await compareRun(db, r.runId)] as const)));
    })();
  });

  const active = $derived(runs.find((r) => r.state === 'running' || r.state === 'paused') ?? null);

  async function act(fn: () => Promise<unknown>, done?: string) {
    try {
      await fn();
      await app.changed();
      if (done) toasts.show(done, { tone: 'success' });
      void aiWorker.kick();
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    }
  }

  const start = () => act(() => startRun(app.store!, { examVersionId: versionId, modelId, purpose: 'grade' }), t('ai.started'));
  const startCompare = () =>
    act(async () => {
      await startRun(app.store!, { examVersionId: versionId, modelId: compareId, purpose: 'compare' });
      comparing = false;
    }, t('ai.started'));

  function eta(s: number | null): string {
    if (s === null) return '';
    if (s < 60) return t('ai.dur.lt');
    const h = Math.floor(s / 3600);
    const m = Math.round((s % 3600) / 60);
    return h ? t('ai.dur.h', { h, m: String(m).padStart(2, '0') }) : t('ai.dur.m', { m });
  }
  const pct = (x: number) => `${Math.round(x * 100)} %`;
  const differs = (c: Comparison) => c.rows.filter((r) => r.current !== null && r.candidate !== null && Math.abs(r.current - r.candidate) > 1e-9).length;
</script>

<section class="panel">
  <h2><Sparkles size={15} aria-hidden="true" /> {t('ai.panel')}</h2>

  {#if exam.versions.length > 1}
    <select class="select" bind:value={versionId} aria-label={t('results.version')}>
      {#each exam.versions as v (v.id)}<option value={v.id}>{t('builder.version', { n: v.n })}</option>{/each}
    </select>
  {/if}

  {#if active}
    {@const frac = active.total ? (active.done + active.failed + active.cancelled) / active.total : 0}
    <div class="run" role="status">
      <div class="run-head">
        <strong dir="auto">{active.modelName}</strong>
        <span class="muted">{t(`ai.purpose.${active.purpose}`)} · {t(`ai.state.${active.state}`)}</span>
      </div>
      <div class="progress"><span style:width="{frac * 100}%"></span></div>
      <p class="tabular">
        {active.done} / {active.total}
        {#if active.state === 'running' && active.etaS !== null}· {t('ai.eta', { time: eta(active.etaS) })}{/if}
        {#if active.review}· <span class="warn">{t('ai.reviewCount', { n: active.review })}</span>{/if}
        {#if active.failed}· <span class="bad">{t('ai.failed', { n: active.failed })}</span>{/if}
      </p>
      {#if aiWorker.runtime === 'loading'}<p class="muted small">{t('ai.runtime.loading', { model: aiWorker.runtimeModel ?? '' })}</p>{/if}
      {#if aiWorker.error && active.state === 'paused'}<p class="bad small" role="alert">{errorMessage(aiWorker.error)}</p>{/if}
      <div class="row">
        {#if active.state === 'running'}
          <button class="btn" onclick={() => act(() => setRunState(app.store!, active.runId, 'paused'))}><Pause size={15} /> {t('ai.pause')}</button>
        {:else}
          <button class="btn primary" onclick={() => act(() => setRunState(app.store!, active.runId, 'running'))}><Play size={15} /> {t('ai.resume')}</button>
        {/if}
        <button class="btn ghost" onclick={() => act(() => setRunState(app.store!, active.runId, 'cancelled'))}><Square size={15} /> {t('ai.cancel')}</button>
      </div>
    </div>
  {:else if models.length === 0}
    <p class="muted">{t('ai.noModel')} <a href="/settings">→</a></p>
  {:else}
    <p class="count">{pending ? t('ai.pending', { n: pending }) : t('ai.nonePending')}</p>
    {#if pending}
      <label class="field">
        <span>{t('ai.model')}</span>
        <select class="select" bind:value={modelId}>
          {#each models as m (m.id)}<option value={m.id}>{m.name} · {t(`ai.tier.${m.tier}`)}</option>{/each}
        </select>
      </label>
      {#if modelId && !qualities[modelId]}
        <p class="small muted">{t('ai.warnUnchecked')} <a href="/settings">→</a></p>
      {:else if modelId && qualities[modelId]?.verdict === 'poor'}
        <p class="small bad" role="alert">{t('ai.warnPoor')}</p>
      {:else if modelId && qualities[modelId]?.verdict === 'fair'}
        <p class="small warn">{t('ai.warnFair')}</p>
      {/if}
      <button class="btn primary" disabled={!modelId} onclick={start}><Sparkles size={15} /> {t('ai.grade')}</button>
    {/if}
    {#if models.length > 1 && runs.some((r) => r.purpose === 'grade' && r.done > 0)}
      {#if comparing}
        <p class="muted small">{t('ai.compareHint')}</p>
        <label class="field">
          <span>{t('ai.model')}</span>
          <select class="select" bind:value={compareId}>
            {#each models as m (m.id)}<option value={m.id}>{m.name} · {t(`ai.tier.${m.tier}`)}</option>{/each}
          </select>
        </label>
        <div class="row">
          <button class="btn primary" disabled={!compareId} onclick={startCompare}>{t('ai.compareStart')}</button>
          <button class="btn ghost" onclick={() => (comparing = false)}>{t('common.close')}</button>
        </div>
      {:else}
        <button class="btn ghost" onclick={() => (comparing = true)}><GitCompare size={15} /> {t('ai.compare')}</button>
      {/if}
    {/if}
  {/if}

  {#each runs.filter((r) => comparisons[r.runId] && !r.adoptedAt) as r (r.runId)}
    {@const c = comparisons[r.runId]!}
    <div class="compare">
      <strong dir="auto">{t('ai.purpose.compare')} · {r.modelName}</strong>
      {#if c.vsTeacher.n}<p class="small">{t('ai.vsTeacher', { within: pct(c.vsTeacher.within10), mae: pct(c.vsTeacher.mae), n: c.vsTeacher.n })}</p>{/if}
      {#if c.vsCurrent.n}<p class="small">{t('ai.vsCurrent', { within: pct(c.vsCurrent.within10), n: c.vsCurrent.n })}</p>{/if}
      <p class="small muted">{t('ai.differs', { n: differs(c) })}</p>
      <button class="btn" onclick={() => act(async () => toasts.show(t('ai.adopted', { n: await adoptRun(app.store!, r.runId) }), { tone: 'success' }))}>{t('ai.adopt')}</button>
    </div>
  {/each}

  {#if review.length}
    <div class="list-head">
      <h3>{t('ai.review')} ({review.length})</h3>
      <SortSelect
        sort={reviewSort}
        options={[
          { key: 'student', label: t('results.student') },
          { key: 'question', label: t('sort.col.question') },
          { key: 'points', label: t('results.points') },
          { key: 'confidence', label: t('sort.col.confidence') },
          { key: 'reason', label: t('sort.col.reason') },
        ]}
      />
    </div>
    <p class="muted small">{t('ai.reviewHint')}</p>
    <ul class="review">
      {#each reviewSort.apply(review, { student: (r) => r.students, question: (r) => r.pos, points: (r) => r.aiPoints, confidence: (r) => r.confidence, reason: (r) => (r.reason ? t(`ai.reason.${r.reason as 'unparseable'}`) : null) }) as r (r.answerId)}
        <li>
          <a href="/results/{r.submissionId}#q{r.pos}">
            <span class="who" dir="auto">{r.students || '—'}</span>
            <span class="tabular">Q{r.pos} · {r.aiPoints ?? '–'} / {r.maxPoints}</span>
          </a>
          {#if r.reason}<span class="reason">{t(`ai.reason.${r.reason as 'unparseable'}`)}</span>{/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#if runs.length}
    <details>
      <summary>{t('ai.runs')} ({runs.length})</summary>
      <SortSelect
        sort={runSort}
        options={[
          { key: 'date', label: t('log.date') },
          { key: 'model', label: t('ai.model') },
          { key: 'purpose', label: t('support.kind') },
          { key: 'state', label: t('results.status') },
          { key: 'done', label: t('sort.col.graded') },
          { key: 'speed', label: t('sort.col.speed') },
        ]}
      />
      <ul class="runs">
        {#each runSort.apply(runs, { date: (r) => r.createdAt, model: (r) => r.modelName, purpose: (r) => t(`ai.purpose.${r.purpose}`), state: (r) => t(`ai.state.${r.state}`), done: (r) => r.done, speed: (r) => r.avgMs }) as r (r.runId)}
          <li>
            <span dir="auto">{r.modelName}</span>
            <span class="muted small">{t(`ai.purpose.${r.purpose}`)} · {t(`ai.state.${r.state}`)}{r.adoptedAt ? ` · ${t('ai.adoptedOn')}` : ''} · {r.done}/{r.total}{r.avgMs ? ` · ${t('ai.speed', { s: Math.round(r.avgMs / 100) / 10 })}` : ''}</span>
          </li>
        {/each}
      </ul>
    </details>
  {/if}
</section>

<style>
  .panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  h2 {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font: 600 var(--text-xs) / 1.2 var(--font-body);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-muted);
    margin: 0;
  }
  h3 {
    font-size: var(--text-sm);
    margin: var(--space-2) 0 0;
  }
  p {
    margin: 0;
  }
  .muted {
    color: var(--text-muted);
  }
  .small {
    font-size: var(--text-xs);
  }
  .warn {
    color: var(--warning);
  }
  .bad {
    color: var(--danger);
  }
  .row {
    display: flex;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
  .run,
  .compare {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: var(--space-3);
  }
  .run-head {
    display: flex;
    flex-direction: column;
  }
  .progress {
    height: 8px;
    border-radius: 999px;
    background: var(--surface-sunken);
    overflow: hidden;
  }
  .progress span {
    display: block;
    height: 100%;
    background: var(--primary);
    transition: width 0.4s;
  }
  .list-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
  .review,
  .runs {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 320px;
    overflow: auto;
  }
  .review li {
    display: flex;
    flex-direction: column;
    padding: 4px 0;
    border-bottom: 1px solid var(--border);
  }
  .review a {
    display: flex;
    justify-content: space-between;
    gap: var(--space-2);
    color: var(--text);
    text-decoration: none;
  }
  .review a:hover .who {
    text-decoration: underline;
  }
  .reason {
    font-size: var(--text-xs);
    color: var(--warning);
  }
  .runs li {
    display: flex;
    flex-direction: column;
  }
  details summary {
    cursor: pointer;
    color: var(--text-muted);
  }
  @media (prefers-reduced-motion: reduce) {
    .progress span {
      transition: none;
    }
  }
</style>
