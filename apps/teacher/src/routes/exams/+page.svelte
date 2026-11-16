<script lang="ts">
  import { goto } from '$app/navigation';
  import { archiveExam, createExam, listExams, restoreExam, type ExamSummary } from '@fairmark/db';
  import Plus from '@lucide/svelte/icons/plus';
  import Archive from '@lucide/svelte/icons/archive';
  import { app } from '#lib/app-state.svelte.ts';
  import { prefs, t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';
  import SortButton from '#lib/components/SortButton.svelte';
  import { TableSort } from '#lib/sort.svelte.ts';

  const sort = new TableSort<'title' | 'status' | 'questions' | 'points' | 'updated'>('exams');

  let exams = $state<ExamSummary[]>([]);
  let title = $state('');

  $effect(() => {
    void app.revision;
    void (async () => (exams = await listExams(await app.db)))();
  });

  async function create(e: SubmitEvent) {
    e.preventDefault();
    try {
      const id = await createExam(await app.db, { title, config: { lang: prefs.lang } });
      await app.changed();
      goto(`/exams/${id}`);
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    }
  }

  async function archive(x: ExamSummary) {
    const db = await app.db;
    await archiveExam(db, x.id);
    await app.changed();
    toasts.show(t('exams.archived'), {
      action: {
        label: t('bank.undo'),
        run: async () => {
          await restoreExam(db, x.id);
          await app.changed();
        },
      },
    });
  }

  const fmt = $derived(new Intl.DateTimeFormat(prefs.lang === 'ar' ? 'ar-MA' : prefs.lang, { dateStyle: 'medium', timeStyle: 'short' }));
</script>

<svelte:head><title>{t('exams.title')} · Fairmark</title></svelte:head>

<div class="page">
  <header class="head">
    <h1>{t('exams.title')}</h1>
  </header>

  <form class="new" onsubmit={create}>
    <input class="input" bind:value={title} placeholder={t('exams.titlePlaceholder')} aria-label={t('exams.titlePlaceholder')} required />
    <button class="btn primary" type="submit"><Plus size={16} /> {t('exams.new')}</button>
  </form>

  {#if exams.length === 0}
    <p class="muted">{t('exams.empty')}</p>
  {:else}
    <div class="head-row" role="presentation">
      <div class="cols">
        <SortButton {sort} key="title">{t('support.title')}</SortButton>
        <SortButton {sort} key="status">{t('results.status')}</SortButton>
        <span class="split"><SortButton {sort} key="questions">{t('sort.col.questions')}</SortButton> · <SortButton {sort} key="points">{t('results.points')}</SortButton></span>
        <SortButton {sort} key="updated">{t('sort.col.updated')}</SortButton>
      </div>
      <span class="spacer"></span>
    </div>
    <ul class="list">
      {#each sort.apply(exams, { title: (x) => x.title, status: (x) => (x.versions > 0 ? 1 : 0) * 1000 + x.versions, questions: (x) => x.itemCount, points: (x) => x.totalPoints, updated: (x) => x.updatedAt }) as x (x.id)}
        <li>
          <a class="row" href="/exams/{x.id}">
            <span class="title">{x.title}</span>
            <span class="badges">
              {#if x.versions > 0}
                <span class="badge ok">{t('exams.status.published', { n: x.versions })}</span>
              {:else}
                <span class="badge">{t('exams.status.draft')}</span>
              {/if}
              {#if x.changedSincePublish}<span class="badge warn">{t('exams.changed')}</span>{/if}
            </span>
            <span class="muted tabular">{t('exams.items', { n: x.itemCount, p: x.totalPoints })}</span>
            <span class="muted date">{fmt.format(new Date(x.updatedAt))}</span>
          </a>
          <button class="btn ghost icon" title={t('exams.archive')} aria-label={t('exams.archive')} onclick={() => archive(x)}><Archive size={16} /></button>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    max-width: 960px;
  }
  h1 {
    font-size: var(--text-xl);
  }
  .new {
    display: flex;
    gap: var(--space-2);
  }
  .new input {
    flex: 1;
  }
  .head-row {
    display: flex;
    align-items: center;
    font-size: var(--text-xs);
    color: var(--text-muted);
    font-weight: 600;
    margin-bottom: calc(-1 * var(--space-2));
  }
  .head-row .cols {
    flex: 1;
    display: grid;
    grid-template-columns: minmax(0, 1fr) 190px 150px 170px;
    gap: var(--space-4);
    padding: 0 var(--space-4);
  }
  .head-row .spacer {
    width: 40px;
  }
  .split {
    display: inline-flex;
    gap: 4px;
    align-items: center;
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 0;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }
  li {
    display: flex;
    align-items: center;
    border-bottom: 1px solid var(--border);
    padding-inline-end: var(--space-2);
  }
  li:last-child {
    border-bottom: 0;
  }
  .row {
    flex: 1;
    display: grid;
    grid-template-columns: minmax(0, 1fr) 190px 150px 170px;
    align-items: center;
    gap: var(--space-4);
    padding: var(--space-3) var(--space-4);
    color: var(--text);
    text-decoration: none;
  }
  .row:hover {
    background: var(--bg);
  }
  .title {
    font-weight: 600;
  }
  .badges {
    display: flex;
    gap: var(--space-2);
  }
  .badge {
    font-size: var(--text-xs);
    font-weight: 600;
    border-radius: var(--radius-full);
    padding: 2px 10px;
    border: 1px solid var(--border-strong);
    color: var(--text-muted);
    white-space: nowrap;
  }
  .badge.ok {
    border-color: var(--success);
    color: var(--success);
  }
  .badge.warn {
    border-color: var(--warning);
    color: var(--warning);
  }
  .muted {
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  .date {
    text-align: end;
  }
</style>
