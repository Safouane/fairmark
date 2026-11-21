<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import {
    countQuestions,
    createBank,
    deleteQuestion,
    duplicateQuestion,
    flattenObjectives,
    getQuestion,
    listBanks,
    listCurriculum,
    listQuestions,
    restoreQuestion,
    exportBankFile,
    type Bank,
    type QuestionFilter,
    type QuestionListItem,
    type StoredQuestion,
  } from '@fairmark/db';
  import { QuestionType } from '@fairmark/core/schema';
  import { untrack } from 'svelte';
  import Plus from '@lucide/svelte/icons/plus';
  import Search from '@lucide/svelte/icons/search';
  import Pencil from '@lucide/svelte/icons/pencil';
  import CopyIcon from '@lucide/svelte/icons/copy';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import FileUp from '@lucide/svelte/icons/file-up';
  import FileDown from '@lucide/svelte/icons/file-down';
  import { saveTextFile } from '#lib/platform/save-file.ts';
  import { app } from '#lib/app-state.svelte.ts';
  import { prefs, t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';
  import VirtualList from '#lib/components/VirtualList.svelte';
  import QuestionPreview from '#lib/components/QuestionPreview.svelte';
  import SortButton from '#lib/components/SortButton.svelte';
  import { TableSort } from '#lib/sort.svelte.ts';

  /** Sorted by the database (keyset pages), so even 5,000+ questions sort instantly. */
  const sort = new TableSort<'text' | 'type' | 'difficulty' | 'points' | 'bank' | 'updated'>('bank');
  const sortSpec = () => (sort.key ? { key: sort.key, dir: sort.dir } : undefined);

  const ROW = 68;
  const PAGE = 100;

  let banks = $state<Bank[]>([]);
  let objectives = $state<ReturnType<typeof flattenObjectives>>([]);
  let filter = $state<QuestionFilter>({ bankId: page.url.searchParams.get('bank'), search: page.url.searchParams.get('s') });
  let searchInput = $state(page.url.searchParams.get('s') ?? '');
  let items = $state<QuestionListItem[]>([]);
  let next = $state<string | null>(null);
  let total = $state(0);
  let loading = $state(false);
  let selectedIndex = $state(-1);
  let selected = $state<StoredQuestion | null>(null);
  let newBankName = $state('');
  let showNewBank = $state(false);
  let list = $state<ReturnType<typeof VirtualList> | null>(null);
  let generation = 0;

  async function loadSide() {
    const db = await app.db;
    [banks, objectives] = await Promise.all([listBanks(db), listCurriculum(db).then(flattenObjectives)]);
  }

  async function reload() {
    const db = await app.db;
    const gen = ++generation;
    loading = true;
    const f = $state.snapshot(filter);
    const [pageData, count] = await Promise.all([listQuestions(db, f, { limit: PAGE, sort: sortSpec() }), countQuestions(db, f)]);
    if (gen !== generation) return; // a newer query superseded this one
    items = pageData.items;
    next = pageData.next;
    total = count;
    loading = false;
    list?.scrollToTop();
    const want = page.url.searchParams.get('q');
    const idx = want ? items.findIndex((i) => i.id === want) : -1;
    select(idx >= 0 ? idx : items.length ? 0 : -1);
  }

  async function loadMore() {
    if (!next || loading) return;
    loading = true;
    const db = await app.db;
    const gen = generation;
    const p = await listQuestions(db, $state.snapshot(filter), { after: next, limit: PAGE, sort: sortSpec() });
    if (gen === generation) {
      items = [...items, ...p.items];
      next = p.next;
    }
    loading = false;
  }

  async function select(i: number) {
    selectedIndex = i;
    const item = items[i];
    selected = item ? await getQuestion(await app.db, item.id) : null;
  }

  // Debounced search: one query per pause in typing, not per keystroke.
  let timer: ReturnType<typeof setTimeout> | undefined;
  function onSearch(v: string) {
    searchInput = v;
    clearTimeout(timer);
    timer = setTimeout(() => (filter = { ...filter, search: v.trim() || null }), 150);
  }

  // The top-bar search (Ctrl+K) navigates here with ?s=…, also while this page is open.
  let lastS = page.url.searchParams.get('s');
  $effect(() => {
    const s = page.url.searchParams.get('s');
    if (s === lastS) return;
    lastS = s;
    searchInput = s ?? '';
    filter = { ...untrack(() => filter), search: s };
  });

  $effect(() => {
    void app.revision;
    void loadSide();
  });
  $effect(() => {
    void filter;
    void sort.key;
    void sort.dir;
    void app.revision;
    void reload();
  });

  async function addBank(e: SubmitEvent) {
    e.preventDefault();
    try {
      const id = await createBank(await app.db, { name: newBankName });
      newBankName = '';
      showNewBank = false;
      filter = { ...filter, bankId: id };
      await app.changed();
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    }
  }

  async function remove(item: QuestionListItem) {
    const db = await app.db;
    await deleteQuestion(db, item.id);
    await app.changed();
    toasts.show(t('bank.deleted'), {
      action: {
        label: t('bank.undo'),
        run: async () => {
          await restoreQuestion(db, item.id);
          await app.changed();
        },
      },
    });
  }

  async function duplicate(item: QuestionListItem) {
    const id = await duplicateQuestion(await app.db, item.id);
    await app.changed();
    toasts.show(t('bank.duplicated'), { tone: 'success' });
    goto(`/bank/${id}`);
  }

  /** The selected bank as a question file another Fairmark (or a colleague) can import. */
  async function exportBank() {
    try {
      const { file, bankName, count } = await exportBankFile(await app.db, filter.bankId ?? null, prefs.lang);
      const name = bankName ? `${bankName.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'banque'}.json` : `${t('import.allBanksFile')}.json`;
      if (await saveTextFile(name, JSON.stringify(file, null, 2), { name: 'JSON', extensions: ['json'] })) toasts.show(t('import.exported', { n: count }), { tone: 'success' });
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    }
  }

  function onKey(e: KeyboardEvent) {
    if ((e.target as HTMLElement).closest('input, textarea, select')) return;
    if (e.key === 'ArrowDown' || e.key === 'j') {
      e.preventDefault();
      void select(Math.min(items.length - 1, selectedIndex + 1));
    } else if (e.key === 'ArrowUp' || e.key === 'k') {
      e.preventDefault();
      void select(Math.max(0, selectedIndex - 1));
    } else if ((e.key === 'Enter' || e.key === 'e') && items[selectedIndex]) {
      goto(`/bank/${items[selectedIndex]!.id}`);
    } else if (e.key === 'Delete' && items[selectedIndex]) {
      void remove(items[selectedIndex]!);
    }
  }

  const numberFmt = $derived(new Intl.NumberFormat(prefs.lang === 'ar' ? 'ar-MA' : prefs.lang));
  const newHref = $derived(`/bank/new${filter.bankId ? `?bank=${filter.bankId}` : ''}`);
</script>

<svelte:head><title>{t('bank.title')} · Fairmark</title></svelte:head>
<svelte:window onkeydown={onKey} />

<div class="bank">
  <header class="head">
    <h1>{t('bank.title')}</h1>
    <span class="count tabular">{t('bank.count', { n: numberFmt.format(total) })}</span>
    <span class="grow"></span>
    <button class="btn ghost" onclick={exportBank}><FileDown size={16} /> {filter.bankId ? t('import.export') : t('import.exportAll')}</button>
    <a class="btn" href="/bank/import{filter.bankId ? `?bank=${filter.bankId}` : ''}"><FileUp size={16} /> {filter.bankId ? t('import.intoBank') : t('import.button')}</a>
    <a class="btn primary" href={newHref} class:disabled={banks.length === 0} aria-disabled={banks.length === 0}><Plus size={16} /> {t('bank.new')}</a>
  </header>

  <div class="cols">
    <aside class="side" aria-label={t('bank.filters')}>
      <h2>{t('bank.banks')}</h2>
      <nav class="banks">
        <button class:on={!filter.bankId} onclick={() => (filter = { ...filter, bankId: null })}>
          <span>{t('bank.allBanks')}</span>
        </button>
        {#each banks as b (b.id)}
          <button class:on={filter.bankId === b.id} onclick={() => (filter = { ...filter, bankId: b.id })}>
            <span class="name bidi">{b.name}</span>
            <span class="n tabular">{numberFmt.format(b.questionCount)}</span>
          </button>
        {/each}
      </nav>
      {#if showNewBank}
        <form class="new-bank" onsubmit={addBank}>
          <!-- svelte-ignore a11y_autofocus -->
          <input class="input" bind:value={newBankName} placeholder={t('bank.bankName')} aria-label={t('bank.bankName')} autofocus />
          <button class="btn" type="submit">{t('bank.create')}</button>
        </form>
      {:else}
        <button class="btn ghost" onclick={() => (showNewBank = true)}><Plus size={16} /> {t('bank.newBank')}</button>
      {/if}
      <a class="btn ghost" href="/bank/import"><FileUp size={16} /> {t('import.importBank')}</a>

      <h2>{t('bank.filters')}</h2>
      <select class="select" aria-label={t('editor.type')} value={filter.type ?? ''} onchange={(e) => (filter = { ...filter, type: (e.currentTarget.value || null) as QuestionFilter['type'] })}>
        <option value="">{t('bank.anyType')}</option>
        {#each QuestionType.options as ty (ty)}<option value={ty}>{t(`type.${ty}`)}</option>{/each}
      </select>
      <select class="select" aria-label={t('editor.difficulty')} value={filter.difficulty ?? ''} onchange={(e) => (filter = { ...filter, difficulty: (e.currentTarget.value || null) as QuestionFilter['difficulty'] })}>
        <option value="">{t('bank.anyDifficulty')}</option>
        {#each ['EASY', 'MEDIUM', 'HARD'] as const as d (d)}<option value={d}>{t(`diff.${d}`)}</option>{/each}
      </select>
      <select class="select" aria-label={t('editor.objectives')} value={filter.objectiveId ?? ''} onchange={(e) => (filter = { ...filter, objectiveId: e.currentTarget.value || null })}>
        <option value="">{t('bank.anyObjective')}</option>
        {#each objectives as o (o.id)}<option value={o.id}>{o.code ? `${o.code} · ` : ''}{o.title}</option>{/each}
      </select>
    </aside>

    <section class="list-col">
      <label class="search">
        <Search size={16} aria-hidden="true" />
        <input type="search" placeholder={t('bank.search')} aria-label={t('bank.search')} value={searchInput} oninput={(e) => onSearch(e.currentTarget.value)} />
      </label>
      <div class="sort-bar">
        <SortButton {sort} key="text">{t('sort.col.text')}</SortButton>
        <SortButton {sort} key="type">{t('editor.type')}</SortButton>
        <SortButton {sort} key="difficulty">{t('editor.difficulty')}</SortButton>
        <SortButton {sort} key="points">{t('results.points')}</SortButton>
        <SortButton {sort} key="bank">{t('sort.col.bank')}</SortButton>
        <SortButton {sort} key="updated">{t('sort.col.updated')}</SortButton>
      </div>
      <div class="list">
        {#if banks.length === 0 && app.phase === 'ready'}
          <p class="empty">{t('bank.noBanks')}</p>
        {:else if items.length === 0 && !loading}
          <p class="empty">{t('bank.empty')}</p>
        {:else}
          <VirtualList bind:this={list} {items} rowHeight={ROW} key={(q) => q.id} {selectedIndex} onEndReached={loadMore} label={t('bank.title')}>
            {#snippet row(q, i)}
              <button class="item" class:selected={i === selectedIndex} onclick={() => select(i)} ondblclick={() => goto(`/bank/${q.id}`)} role="option" aria-selected={i === selectedIndex}>
                <span class="snippet bidi">{q.snippet}</span>
                <span class="meta">
                  <span class="type">{t(`type.${q.type}`)}</span>
                  <span>{t(`diff.${q.difficulty}`)}</span>
                  <span class="tabular">{t('bank.points', { n: q.points })}</span>
                  {#if !filter.bankId}<span class="bank-name bidi">{q.bankName}</span>{/if}
                </span>
              </button>
            {/snippet}
          </VirtualList>
        {/if}
      </div>
    </section>

    <aside class="preview-col" aria-live="polite">
      {#if selected && items[selectedIndex]}
        {@const item = items[selectedIndex]!}
        <div class="actions">
          <a class="btn primary" href="/bank/{item.id}"><Pencil size={16} /> {t('bank.edit')}</a>
          <button class="btn" onclick={() => duplicate(item)}><CopyIcon size={16} /> {t('bank.duplicate')}</button>
          <button class="btn ghost danger" onclick={() => remove(item)} title="Delete"><Trash2 size={16} /> {t('bank.delete')}</button>
        </div>
        <QuestionPreview question={selected.question} {objectives} />
        <p class="rev muted">{item.bankName} · {t('bank.revision', { n: selected.revision })}</p>
      {:else}
        <p class="empty">{t('bank.selectHint')}</p>
      {/if}
    </aside>
  </div>
</div>

<style>
  .bank {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    height: calc(100vh - 57px - 2 * var(--space-5));
    min-height: 480px;
  }
  .head {
    display: flex;
    align-items: baseline;
    gap: var(--space-3);
  }
  h1 {
    font-size: var(--text-xl);
  }
  .count {
    color: var(--text-muted);
  }
  .grow {
    flex: 1;
  }
  a.btn {
    text-decoration: none;
  }
  a.disabled {
    pointer-events: none;
    opacity: 0.55;
  }
  .cols {
    display: grid;
    grid-template-columns: 220px minmax(0, 1fr) minmax(0, 380px);
    gap: var(--space-4);
    flex: 1;
    min-height: 0;
  }
  .side {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    overflow-y: auto;
  }
  .side h2 {
    font: 600 var(--text-xs) / 1.4 var(--font-body);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-muted);
    margin-top: var(--space-2);
  }
  .banks {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .banks button {
    display: flex;
    gap: var(--space-2);
    justify-content: space-between;
    border: 0;
    background: none;
    text-align: start;
    padding: 6px var(--space-2);
    border-radius: var(--radius-sm);
    color: var(--text-muted);
    cursor: pointer;
  }
  .banks button:hover {
    background: var(--surface);
    color: var(--text);
  }
  .banks button.on {
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .n {
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  .new-bank {
    display: flex;
    gap: var(--space-2);
  }
  .new-bank input {
    flex: 1;
  }
  .list-col {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-height: 0;
  }
  .search {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--surface);
    padding: 6px var(--space-3);
    color: var(--text-muted);
  }
  .search input {
    flex: 1;
    border: 0;
    background: transparent;
    outline: none;
    color: var(--text);
  }
  .list {
    flex: 1;
    min-height: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
    overflow: hidden;
  }
  .sort-bar {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-4);
    padding: var(--space-1) var(--space-4);
    font-size: var(--text-xs);
    font-weight: 600;
    color: var(--text-muted);
  }
  .item {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 4px;
    width: 100%;
    height: 100%;
    border: 0;
    border-bottom: 1px solid var(--border);
    background: none;
    text-align: start;
    padding: 0 var(--space-4);
    cursor: pointer;
    color: var(--text);
  }
  .item:hover {
    background: var(--bg);
  }
  .item.selected {
    background: var(--primary-soft);
    box-shadow: inset 3px 0 0 var(--accent);
  }
  :global([dir='rtl']) .item.selected {
    box-shadow: inset -3px 0 0 var(--accent);
  }
  .snippet {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    display: flex;
    gap: var(--space-3);
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .type {
    color: var(--primary);
    font-weight: 600;
  }
  .bank-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .preview-col {
    overflow-y: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .actions {
    display: flex;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
  .empty,
  .muted {
    color: var(--text-muted);
  }
  .empty {
    padding: var(--space-5);
  }
  .rev {
    font-size: var(--text-xs);
  }
  @media (max-width: 1280px) {
    .cols {
      grid-template-columns: 200px minmax(0, 1fr) minmax(0, 320px);
    }
  }
</style>
