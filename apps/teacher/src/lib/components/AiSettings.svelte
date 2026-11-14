<script lang="ts">
  import { GB, memoryFit, SUGGESTED_MODELS, type Fit, type ModelTier } from '@fairmark/core/ai';
  import type { SnapshotItem } from '@fairmark/core/schema';
  import { addModel, getActiveModelId, listModels, modelAgreement, removeModel, setActiveModel, type AiModel, type ModelAgreement } from '@fairmark/db';
  import FilePlus from '@lucide/svelte/icons/file-plus';
  import Search from '@lucide/svelte/icons/search';
  import FlaskConical from '@lucide/svelte/icons/flask-conical';
  import Trash from '@lucide/svelte/icons/trash-2';
  import Cpu from '@lucide/svelte/icons/cpu';
  import { aiWorker } from '#lib/ai-worker.svelte.ts';
  import { app } from '#lib/app-state.svelte.ts';
  import { prefs, t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';
  import { importModelFile, ollamaModels, pickModelFile, systemInfo, type OllamaModel, type SystemInfo } from '#lib/platform/llm.ts';
  import { isTauri } from '@tauri-apps/api/core';

  let models = $state<AiModel[]>([]);
  let activeId = $state<string | null>(null);
  let agreements = $state<Record<string, ModelAgreement>>({});
  let sys = $state<SystemInfo | null>(null);
  let copy = $state(true);
  let importing = $state(false);
  let testing = $state<string | null>(null);
  let ollama = $state<OllamaModel[] | null | undefined>(undefined);
  let serverPath = $state('');
  const desktop = isTauri();

  $effect(() => {
    void app.revision;
    void (async () => {
      const db = await app.db;
      models = await listModels(db);
      activeId = await getActiveModelId(db);
      agreements = Object.fromEntries((await modelAgreement(db)).map((a) => [a.modelId, a]));
      serverPath = (await db.getMeta('ai_server_path')) ?? '';
    })();
  });

  $effect(() => {
    void (async () => (sys = await systemInfo()))();
  });

  const gb = (n: number) => (n / GB).toLocaleString(prefs.lang === 'ar' ? 'ar-MA' : prefs.lang, { maximumFractionDigits: 1 });
  const fitOf = (m: AiModel): Fit | null => (sys && m.sizeBytes ? memoryFit(m.sizeBytes, { total: sys.totalMemory, available: sys.availableMemory }, m.ctx) : null);
  const pct = (x: number) => `${Math.round(x * 100)} %`;

  async function act(fn: () => Promise<unknown>, done?: string) {
    try {
      await fn();
      await app.changed();
      if (done) toasts.show(done, { tone: 'success' });
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    }
  }

  async function addFile() {
    const path = await pickModelFile();
    if (!path) return;
    importing = true;
    try {
      const f = await importModelFile(path, copy);
      await act(() => addModel(app.store!, { name: f.name.replace(/\.gguf$/i, ''), kind: 'gguf', location: f.path, sizeBytes: f.size, sha256: f.sha256 }), t('ai.added'));
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    } finally {
      importing = false;
    }
  }

  async function findOllama() {
    ollama = await ollamaModels();
  }

  const ollamaNew = $derived((ollama ?? []).filter((o) => !models.some((m) => m.kind === 'ollama' && m.location === o.name)));

  /** Grades a known answer with the model: shows the speed on this PC and that the model works. */
  async function test(m: AiModel) {
    testing = m.id;
    const item: SnapshotItem = {
      pos: 1,
      questionId: 'test',
      revision: 1,
      points: 4,
      stemHtml: '<p>Étudier les variations de la fonction f(x) = x² − 3x + 2 sur ℝ.</p>',
      payload: { type: 'SHORT_ANSWER' },
      modelAnswer: "f'(x) = 2x − 3 ; f décroît sur ]−∞ ; 1,5] puis croît sur [1,5 ; +∞[ ; minimum f(1,5) = −0,25.",
      rubric: [
        { id: 'c1', description: "Dérivée correcte : f'(x) = 2x − 3", points: 1 },
        { id: 'c2', description: 'Sens de variation correct de part et d’autre de 1,5', points: 2 },
        { id: 'c3', description: 'Minimum identifié en x = 1,5', points: 1 },
      ],
      objectiveIds: [],
    };
    try {
      const base = await aiWorker.ensureRuntime(m);
      const ai = { allowPartial: true, fullCreditThreshold: 0.8, reviewBelowConfidence: 0.6, feedback: 'CONCISE' as const };
      const r = await aiWorker.gradeOne(base, m, item, "f'(x) = 2x − 3, nulle en 1,5 : f décroît avant 1,5 et croît après, minimum en x = 1,5.", 'fr', ai);
      toasts.show(t('ai.testResult', { points: r.grade.points ?? '–', max: 4, s: Math.round(r.ms / 100) / 10 }), { tone: r.grade.points === null ? 'error' : 'success', ms: 8000 });
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error', ms: 8000 });
    } finally {
      testing = null;
      void aiWorker.kick(); // schedules the idle unload
    }
  }

  async function saveServerPath() {
    await act(async () => (await app.db).setMeta('ai_server_path', serverPath.trim()), t('ai.saved'));
  }
</script>

<div class="ai">
  <p class="muted">{t('ai.intro')}</p>

  <div class="machine">
    <Cpu size={16} aria-hidden="true" />
    {#if sys}
      <span>{t('ai.machine', { total: gb(sys.totalMemory), free: gb(sys.availableMemory), cores: sys.physicalCores })}</span>
    {:else}
      <span class="muted">{t('ai.machinePreview')}</span>
    {/if}
    <span class="grow"></span>
    <span class="runtime {aiWorker.runtime}" role="status">
      {#if aiWorker.runtime === 'loading'}{t('ai.runtime.loading', { model: aiWorker.runtimeModel ?? '' })}
      {:else if aiWorker.runtime === 'ready'}{t('ai.runtime.ready', { model: aiWorker.runtimeModel ?? '' })}
      {:else if aiWorker.runtime === 'error'}{t('ai.runtime.error')}
      {:else}{t('ai.runtime.idle')}{/if}
    </span>
    {#if aiWorker.runtime === 'ready' && desktop}<button class="btn ghost" onclick={() => aiWorker.unload()}>{t('ai.unload')}</button>{/if}
  </div>
  {#if aiWorker.error}<p class="bad" role="alert">{errorMessage(aiWorker.error)}</p>{/if}

  {#if models.length === 0}
    <div class="empty">
      <p>{t('ai.empty')}</p>
      <p class="muted">{t('ai.tiersHelp')}</p>
      <dl class="suggest">
        {#each Object.entries(SUGGESTED_MODELS) as [tier, names] (tier)}
          <dt>{t(`ai.tier.${tier as ModelTier}`)}</dt>
          <dd>{names.join(' · ')}</dd>
        {/each}
      </dl>
    </div>
  {:else}
    <ul class="models">
      {#each models as m (m.id)}
        {@const fit = fitOf(m)}
        {@const ag = agreements[m.id]}
        <li class:active={m.id === activeId}>
          <div class="line1">
            <strong class="name" dir="auto">{m.name}</strong>
            <span class="tier {m.tier}">{t(`ai.tier.${m.tier}`)}</span>
            <span class="tag">{t(`ai.kind.${m.kind}`)}</span>
            {#if m.sizeBytes}<span class="muted tabular">{gb(m.sizeBytes)} Go</span>{/if}
            {#if fit}<span class="fit {fit}">{t(`ai.fit.${fit}`)}</span>{/if}
            <span class="grow"></span>
            {#if m.id === activeId}
              <span class="on">{t('ai.active')}</span>
            {:else}
              <button class="btn" onclick={() => act(() => setActiveModel(app.store!, m.id))}>{t('ai.use')}</button>
            {/if}
            <button class="btn ghost" disabled={testing !== null || aiWorker.runs.some((r) => r.state === 'running')} onclick={() => test(m)}><FlaskConical size={15} /> {testing === m.id ? t('ai.testing') : t('ai.test')}</button>
            <button class="btn ghost icon" title={t('ai.remove')} aria-label={t('ai.remove')} onclick={() => act(() => removeModel(app.store!, m.id), t('ai.removed'))}><Trash size={15} /></button>
          </div>
          <div class="line2 muted">
            {#if ag && ag.n > 0}{t('ai.agreement', { within: pct(ag.within10), qwk: ag.qwk.toFixed(2), n: ag.n })}{:else}{t('ai.agreementNone')}{/if}
            {#if ag?.avgS}· {t('ai.speed', { s: ag.avgS })}{/if}
            {#if m.kind === 'gguf'}<code class="path" dir="ltr" title={m.location}>{m.location}</code>{/if}
          </div>
        </li>
      {/each}
    </ul>
    <p class="muted small">{t('ai.tiersHelp')}</p>
  {/if}

  <div class="add">
    {#if desktop}
      <button class="btn primary" disabled={importing} onclick={addFile}><FilePlus size={16} /> {importing ? t('ai.importing') : t('ai.addFile')}</button>
      <label class="check"><input type="checkbox" bind:checked={copy} /> {t('ai.copyFile')}</label>
    {/if}
    <button class="btn" onclick={findOllama}><Search size={16} /> {t('ai.ollamaDetect')}</button>
  </div>
  {#if ollama === null}
    <p class="muted">{t('ai.ollamaNone')}</p>
  {:else if ollama}
    {#if ollamaNew.length === 0}
      <p class="muted">{t('ai.ollamaAll')}</p>
    {:else}
      <ul class="ollama">
        {#each ollamaNew as o (o.name)}
          <li>
            <code>{o.name}</code> <span class="muted tabular">{gb(o.size)} Go</span>
            <button class="btn" onclick={() => act(() => addModel(app.store!, { name: o.name, kind: 'ollama', location: o.name, sizeBytes: o.size }), t('ai.added'))}>{t('ai.add')}</button>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}

  {#if desktop}
    <details>
      <summary>{t('ai.advanced')}</summary>
      <label class="field">
        <span>{t('ai.serverPath')}</span>
        <input class="input" dir="ltr" bind:value={serverPath} placeholder="C:\llama-vulkan\llama-server.exe" />
      </label>
      <p class="muted small">{t('ai.serverPathHint')}</p>
      <div><button class="btn" onclick={saveServerPath}>{t('ai.save')}</button></div>
    </details>
  {/if}
</div>

<style>
  .ai {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .muted {
    color: var(--text-muted);
  }
  .small {
    font-size: var(--text-xs);
  }
  .bad {
    color: var(--danger);
  }
  .grow {
    flex: 1;
  }
  .machine {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
  .runtime {
    font-size: var(--text-xs);
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid var(--border);
    color: var(--text-muted);
  }
  .runtime.ready {
    color: var(--success);
    border-color: var(--success);
  }
  .runtime.loading {
    color: var(--warning);
    border-color: var(--warning);
  }
  .runtime.error {
    color: var(--danger);
    border-color: var(--danger);
  }
  .empty {
    border: 1px dashed var(--border-strong);
    border-radius: var(--radius-sm);
    padding: var(--space-3);
  }
  .suggest {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: var(--space-1) var(--space-3);
    margin: var(--space-2) 0 0;
  }
  .suggest dt {
    font-weight: 600;
  }
  .suggest dd {
    margin: 0;
    color: var(--text-muted);
  }
  .models,
  .ollama {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .models li {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: var(--space-2) var(--space-3);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .models li.active {
    border-color: var(--primary);
    box-shadow: inset 3px 0 0 var(--primary);
  }
  .line1 {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
  .line2 {
    font-size: var(--text-xs);
    display: flex;
    gap: var(--space-2);
    flex-wrap: wrap;
    align-items: baseline;
  }
  .name {
    overflow-wrap: anywhere;
  }
  .path {
    font-size: var(--text-xs);
    max-width: 420px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tier,
  .tag,
  .fit,
  .on {
    font-size: var(--text-xs);
    padding: 1px 8px;
    border-radius: 999px;
    border: 1px solid var(--border);
    white-space: nowrap;
  }
  .tier.light {
    color: var(--success);
    border-color: var(--success);
  }
  .tier.standard {
    color: var(--info);
    border-color: var(--info);
  }
  .tier.large {
    color: var(--accent);
    border-color: var(--accent);
  }
  .fit.ok {
    color: var(--success);
  }
  .fit.tight {
    color: var(--warning);
  }
  .fit.no {
    color: var(--danger);
    border-color: var(--danger);
  }
  .on {
    background: var(--primary);
    color: var(--primary-fg);
    border-color: var(--primary);
    font-weight: 600;
  }
  .add {
    display: flex;
    gap: var(--space-3);
    align-items: center;
    flex-wrap: wrap;
  }
  .ollama li {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  details summary {
    cursor: pointer;
    color: var(--text-muted);
  }
  details[open] {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
</style>
