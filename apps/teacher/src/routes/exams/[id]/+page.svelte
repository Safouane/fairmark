<script lang="ts">
  import { page } from '$app/state';
  import { getExam, listClasses, listModels, listQuestions, publishExam, setExamItems, updateExam, type AiModel, type ClassSummary, type ExamDetail, type QuestionListItem } from '@fairmark/db';
  import type { ExamConfig } from '@fairmark/core/schema';
  import { LANG_LABELS, LANGS } from '@fairmark/core/i18n';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import ChevronUp from '@lucide/svelte/icons/chevron-up';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import X from '@lucide/svelte/icons/x';
  import Plus from '@lucide/svelte/icons/plus';
  import Download from '@lucide/svelte/icons/download';
  import Printer from '@lucide/svelte/icons/printer';
  import Send from '@lucide/svelte/icons/send';
  import { app } from '#lib/app-state.svelte.ts';
  import { prefs, t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';
  import { exportExam } from '#lib/export/exam-file.ts';
  import { saveTextFile } from '#lib/platform/save-file.ts';

  const id = $derived(page.params.id!);
  let exam = $state<ExamDetail | null>(null);
  let title = $state('');
  let config = $state<ExamConfig | null>(null);
  let classes = $state<ClassSummary[]>([]);
  let models = $state<AiModel[]>([]);
  let exportClass = $state<Record<string, string>>({});
  let busy = $state(false);

  // question picker
  let picking = $state(false);
  let search = $state('');
  let results = $state<QuestionListItem[]>([]);

  async function load() {
    const db = await app.db;
    const e = await getExam(db, id);
    exam = e;
    if (e) {
      title = e.title;
      config = $state.snapshot(e.config) as ExamConfig;
    }
    classes = await listClasses(db);
    models = await listModels(db);
  }

  $effect(() => {
    void id;
    void load();
  });

  $effect(() => {
    if (!picking) return;
    const q = search;
    const timer = setTimeout(async () => {
      results = (await listQuestions(await app.db, { search: q || null }, { limit: 60 })).items;
    }, 150);
    return () => clearTimeout(timer);
  });

  async function run(fn: () => Promise<unknown>) {
    try {
      await fn();
      await app.changed();
      await load();
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error', ms: 7000 });
    }
  }

  const saveItems = (items: { questionId: string; pointsOverride: number | null }[]) => run(async () => setExamItems(await app.db, id, items));
  const currentItems = () => (exam?.items ?? []).map((i) => ({ questionId: i.questionId, pointsOverride: i.pointsOverride }));

  function move(i: number, d: -1 | 1) {
    const items = currentItems();
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    [items[i], items[j]] = [items[j]!, items[i]!];
    void saveItems(items);
  }

  function remove(i: number) {
    const items = currentItems();
    items.splice(i, 1);
    void saveItems(items);
  }

  function setPoints(i: number, value: string) {
    const items = currentItems();
    const n = Number(value);
    items[i]!.pointsOverride = value.trim() === '' || !(n > 0) ? null : n;
    void saveItems(items);
  }

  function add(q: QuestionListItem) {
    void saveItems([...currentItems(), { questionId: q.id, pointsOverride: null }]);
  }

  let configTimer: ReturnType<typeof setTimeout> | undefined;
  function saveConfig() {
    clearTimeout(configTimer);
    configTimer = setTimeout(() => {
      if (!config) return;
      const next = $state.snapshot(config) as ExamConfig;
      next.series = next.series?.replace(/\s+/g, ' ').trim().slice(0, 64) || null;
      void run(async () => updateExam(await app.db, id, { title, config: next }));
    }, 300);
  }

  async function publish() {
    busy = true;
    await run(async () => {
      const v = await publishExam(await app.db, id);
      toasts.show(t('builder.published', { n: v.n }), { tone: 'success' });
    });
    busy = false;
  }

  async function exportVersion(versionId: string) {
    busy = true;
    await run(async () => {
      const classId = exportClass[versionId] || null;
      const file = await exportExam(await app.db, versionId, classId, (f) => saveTextFile(f.fileName, f.html, { name: 'Page HTML', extensions: ['html'] }));
      if (file) toasts.show(t('builder.exported', { name: file.fileName }), { tone: 'success' });
    });
    busy = false;
  }

  const hasOpen = $derived(exam?.items.some((i) => i.type === 'SHORT_ANSWER' || i.type === 'ESSAY' || i.type === 'CODE') ?? false);
  const inExam = $derived(new Set(exam?.items.map((i) => i.questionId) ?? []));
  const total = $derived(exam?.items.reduce((s, i) => s + i.points, 0) ?? 0);
  const nextN = $derived((exam?.versions[0]?.n ?? 0) + 1);
  const canPublish = $derived(!!exam && exam.items.length > 0 && !exam.items.some((i) => i.missing) && (exam.versions.length === 0 || exam.changedSincePublish));
  const fmt = $derived(new Intl.DateTimeFormat(prefs.lang === 'ar' ? 'ar-MA' : prefs.lang, { dateStyle: 'medium', timeStyle: 'short' }));
</script>

<svelte:head><title>{title || t('exams.title')} · Fairmark</title></svelte:head>

{#if exam && config}
  <div class="page">
    <header class="head">
      <a class="btn ghost icon" href="/exams" aria-label={t('exams.title')}><ArrowLeft size={18} /></a>
      <input class="title-input" bind:value={title} onchange={saveConfig} aria-label={t('exams.titlePlaceholder')} />
      <button class="btn primary" disabled={!canPublish || busy} onclick={publish}><Send size={16} /> {t('builder.publish', { n: nextN })}</button>
    </header>
    <p class="hint">{t('builder.publishHint')}</p>

    <div class="grid">
      <section class="main">
        <div class="section-head">
          <h2>{t('builder.questions')}</h2>
          <span class="muted tabular">{t('builder.total', { n: total })}</span>
          <button class="btn" onclick={() => (picking = !picking)}><Plus size={16} /> {t('builder.add')}</button>
        </div>

        {#if picking}
          <div class="picker">
            <!-- svelte-ignore a11y_autofocus -->
            <input class="input" type="search" bind:value={search} placeholder={t('bank.search')} aria-label={t('bank.search')} autofocus />
            <ul>
              {#each results as q (q.id)}
                <li>
                  <span class="snip">{q.snippet}</span>
                  <span class="muted">{t(`type.${q.type}`)} · {t('bank.points', { n: q.points })}</span>
                  {#if inExam.has(q.id)}
                    <span class="muted">{t('builder.added')}</span>
                  {:else}
                    <button class="btn" onclick={() => add(q)}>{t('builder.addThis')}</button>
                  {/if}
                </li>
              {/each}
            </ul>
          </div>
        {/if}

        {#if exam.items.length === 0}
          <p class="muted">{t('builder.noItems')}</p>
        {:else}
          <ol class="items">
            {#each exam.items as item, i (item.questionId)}
              <li class:missing={item.missing}>
                <span class="num tabular">{i + 1}</span>
                <div class="body">
                  <span class="snip">{item.missing ? t('builder.missing') : item.snippet}</span>
                  {#if item.type}<span class="muted">{t(`type.${item.type}`)}</span>{/if}
                </div>
                <label class="pts" title={t('builder.pointsOverride')}>
                  <input class="input" type="number" min="0.25" step="0.25" value={item.points} onchange={(e) => setPoints(i, e.currentTarget.value)} aria-label={t('builder.pointsOverride')} />
                  <span class="muted">pt</span>
                </label>
                <button class="btn ghost icon" aria-label={t('curr.moveUp')} disabled={i === 0} onclick={() => move(i, -1)}><ChevronUp size={16} /></button>
                <button class="btn ghost icon" aria-label={t('curr.moveDown')} disabled={i === exam.items.length - 1} onclick={() => move(i, 1)}><ChevronDown size={16} /></button>
                <button class="btn ghost icon" aria-label={t('editor.remove')} onclick={() => remove(i)}><X size={16} /></button>
              </li>
            {/each}
          </ol>
        {/if}
      </section>

      <aside class="side">
        <section class="panel">
          <h2>{t('builder.settings')}</h2>
          <label class="field">
            <span>{t('builder.mode')}</span>
            <select class="select" bind:value={config.mode} onchange={saveConfig}>
              {#each ['BLIND', 'IMMEDIATE', 'HYBRID'] as const as m (m)}<option value={m}>{t(`builder.mode.${m}`)}</option>{/each}
            </select>
          </label>
          {#if hasOpen && config.mode !== 'HYBRID'}<p class="muted">{t('builder.forcedHybrid')}</p>{/if}
          <div class="row">
            <label class="field">
              <span>{t('builder.duration')}</span>
              <input class="input" type="number" min="5" max="600" bind:value={config.durationMin} onchange={saveConfig} />
            </label>
            <label class="field">
              <span>{t('builder.lang')}</span>
              <select class="select" bind:value={config.lang} onchange={saveConfig}>
                {#each LANGS as l (l)}<option value={l}>{LANG_LABELS[l]}</option>{/each}
              </select>
            </label>
          </div>
          <label class="field">
            <span>{t('builder.view')}</span>
            <select class="select" bind:value={config.settings.view} onchange={saveConfig}>
              <option value="paged">{t('builder.view.paged')}</option>
              <option value="scroll">{t('builder.view.scroll')}</option>
            </select>
          </label>
          <label class="check"><input type="checkbox" bind:checked={config.settings.shuffleItems} onchange={saveConfig} /> {t('builder.shuffleItems')}</label>
          <label class="check"><input type="checkbox" bind:checked={config.settings.shuffleOptions} onchange={saveConfig} /> {t('builder.shuffleOptions')}</label>
          <label class="check"><input type="checkbox" bind:checked={config.settings.pairMode} onchange={saveConfig} /> {t('builder.pairMode')}</label>
          <label class="field" title={t('builder.seriesHint')}>
            <span>{t('builder.series')}</span>
            <input class="input" maxlength="64" value={config.series ?? ''} oninput={(e) => (config!.series = e.currentTarget.value)} onchange={saveConfig} placeholder="3A-MOW-TEST" />
          </label>
        </section>

        {#if hasOpen}
          <section class="panel">
            <h2>{t('builder.ai')}</h2>
            <label class="field">
              <span>{t('builder.aiModel')}</span>
              <select class="select" bind:value={config.ai.modelId} onchange={saveConfig}>
                <option value={null}>{t('builder.aiModelDefault')}</option>
                {#each models as m (m.id)}<option value={m.id}>{m.name} · {t(`ai.tier.${m.tier}`)}</option>{/each}
              </select>
            </label>
            <label class="field">
              <span>{t('builder.aiFeedback')}</span>
              <select class="select" bind:value={config.ai.feedback} onchange={saveConfig}>
                {#each ['NONE', 'CONCISE', 'DETAILED'] as const as f (f)}<option value={f}>{t(`builder.aiFeedback.${f}`)}</option>{/each}
              </select>
            </label>
            <label class="check"><input type="checkbox" bind:checked={config.ai.allowPartial} onchange={saveConfig} /> {t('builder.aiPartial')}</label>
            <label class="field">
              <span>{t('builder.aiReview')}</span>
              <input
                class="input"
                type="number"
                min="0"
                max="100"
                step="5"
                value={Math.round(config.ai.reviewBelowConfidence * 100)}
                onchange={(e) => {
                  config!.ai.reviewBelowConfidence = Math.min(1, Math.max(0, Number(e.currentTarget.value) / 100));
                  saveConfig();
                }}
              />
            </label>
          </section>
        {/if}

        {#if exam.versions.length}
          <section class="panel">
            <h2>{t('builder.versions')}</h2>
            {#each exam.versions as v (v.id)}
              <div class="version">
                <div class="vhead">
                  <strong>{t('builder.version', { n: v.n })}</strong>
                  <span class="muted">{fmt.format(new Date(v.publishedAt))}</span>
                  <code class="hash" title={v.snapshotSha256}>{v.snapshotSha256.slice(0, 10)}</code>
                </div>
                <label class="field">
                  <span>{t('builder.exportFor')}</span>
                  <select class="select" bind:value={exportClass[v.id]}>
                    <option value="">{t('builder.noRoster')}</option>
                    {#each classes as c (c.id)}<option value={c.id}>{c.name} ({c.studentCount})</option>{/each}
                  </select>
                </label>
                <div class="vactions">
                  <button class="btn primary" disabled={busy} onclick={() => exportVersion(v.id)}><Download size={16} /> {t('builder.export')}</button>
                  <a class="btn" href="/exams/{exam.id}/print?v={v.id}"><Printer size={16} /> {t('builder.print')}</a>
                </div>
              </div>
            {/each}
          </section>
        {/if}
      </aside>
    </div>
  </div>
{:else}
  <p class="muted">{t('common.loading')}</p>
{/if}

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }
  .title-input {
    flex: 1;
    font: 700 var(--text-xl) / 1.2 var(--font-display);
    border: 1px solid transparent;
    background: transparent;
    border-radius: var(--radius-sm);
    padding: 4px 8px;
  }
  .title-input:hover,
  .title-input:focus {
    border-color: var(--border-strong);
    background: var(--surface);
  }
  .hint,
  .muted {
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  a.btn {
    text-decoration: none;
  }
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 340px;
    gap: var(--space-5);
    align-items: start;
  }
  .section-head {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    margin-bottom: var(--space-3);
  }
  .section-head .btn {
    margin-inline-start: auto;
  }
  h2 {
    font-size: var(--text-md);
  }
  .items {
    list-style: none;
    margin: 0;
    padding: 0;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }
  .items li {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
    border-bottom: 1px solid var(--border);
  }
  .items li:last-child {
    border-bottom: 0;
  }
  .items li.missing .snip {
    color: var(--danger);
  }
  .num {
    width: 2em;
    font-weight: 700;
    color: var(--primary);
  }
  .body {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .snip {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .pts {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .pts input {
    width: 72px;
  }
  .picker {
    border: 1px solid var(--primary);
    border-radius: var(--radius-md);
    background: var(--surface);
    padding: var(--space-3);
    margin-bottom: var(--space-3);
  }
  .picker input {
    width: 100%;
  }
  .picker ul {
    list-style: none;
    margin: var(--space-2) 0 0;
    padding: 0;
    max-height: 320px;
    overflow-y: auto;
  }
  .picker li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    gap: var(--space-3);
    align-items: center;
    padding: 6px 0;
    border-bottom: 1px dashed var(--border);
  }
  .side {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    position: sticky;
    top: 72px;
  }
  .panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: var(--space-2);
  }
  .version {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    border-top: 1px solid var(--border);
    padding-top: var(--space-3);
  }
  .version:first-of-type {
    border-top: 0;
    padding-top: 0;
  }
  .vhead {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
  .hash {
    font: 500 var(--text-xs) / 1 var(--font-mono);
    color: var(--text-muted);
  }
  .vactions {
    display: flex;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
  @media (max-width: 1100px) {
    .grid {
      grid-template-columns: 1fr;
    }
    .side {
      position: static;
    }
  }
</style>
