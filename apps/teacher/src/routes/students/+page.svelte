<script lang="ts">
  import { importRoster, listClasses, listStudents, schoolYearOf, type ClassSummary, type Student } from '@fairmark/db';
  import { MASSAR_MAPPING, parseRoster, type RosterMapping, type Sheet } from '@fairmark/core/roster';
  import FileUp from '@lucide/svelte/icons/file-up';
  import FlaskConical from '@lucide/svelte/icons/flask-conical';
  import { app } from '#lib/app-state.svelte.ts';
  import { t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';
  import { pickWorkbook, sampleWorkbook } from '#lib/platform/workbook.ts';
  import SortButton from '#lib/components/SortButton.svelte';
  import { TableSort } from '#lib/sort.svelte.ts';

  const sort = new TableSort<'order' | 'code' | 'last' | 'first'>('students');

  const schoolYear = schoolYearOf(new Date());
  let classes = $state<ClassSummary[]>([]);
  let selectedId = $state<string | null>(null);
  let students = $state<Student[]>([]);

  /** Import in progress: the raw sheets stay in memory so the mapping can be adjusted live. */
  let pending = $state<{ fileName: string; sheets: Sheet[] } | null>(null);
  let mapping = $state<RosterMapping>({ ...MASSAR_MAPPING });
  let classNames = $state<Record<string, string>>({});
  let importing = $state(false);

  const parsed = $derived.by(() => {
    if (!pending) return null;
    try {
      return parseRoster(pending.sheets, mapping);
    } catch (err) {
      return { classes: [], warnings: [errorMessage(err)] };
    }
  });
  const totalStudents = $derived(parsed?.classes.reduce((s, c) => s + c.students.length, 0) ?? 0);

  $effect(() => {
    void app.revision;
    void (async () => {
      classes = await listClasses(await app.db, schoolYear);
      if (!selectedId || !classes.some((c) => c.id === selectedId)) selectedId = classes[0]?.id ?? null;
    })();
  });
  $effect(() => {
    const id = selectedId;
    void app.revision;
    void (async () => (students = id ? await listStudents(await app.db, id) : []))();
  });

  function begin(book: { fileName: string; sheets: Sheet[] } | null) {
    if (!book) return;
    pending = book;
    mapping = { ...MASSAR_MAPPING };
    classNames = Object.fromEntries(book.sheets.map((s) => [s.name, s.name]));
  }

  async function chooseFile() {
    try {
      begin(await pickWorkbook());
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    }
  }

  async function confirmImport() {
    if (!parsed || !pending) return;
    importing = true;
    try {
      const r = await importRoster(await app.db, {
        schoolYear,
        source: pending.fileName,
        classes: parsed.classes.map((c) => ({ name: classNames[c.sheet] ?? c.name, students: c.students })),
      });
      pending = null;
      await app.changed();
      toasts.show(t('students.done', { added: r.studentsAdded, updated: r.studentsUpdated, unchanged: r.studentsUnchanged }), { tone: 'success' });
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    } finally {
      importing = false;
    }
  }

  const selected = $derived(classes.find((c) => c.id === selectedId) ?? null);
</script>

<svelte:head><title>{t('students.title')} · Fairmark</title></svelte:head>

<div class="page">
  <header class="head">
    <h1>{t('students.title')}</h1>
    <span class="muted">{t('students.schoolYear', { y: schoolYear })}</span>
    <span class="grow"></span>
    {#if app.mode === 'preview'}
      <button class="btn" onclick={() => begin(sampleWorkbook())}><FlaskConical size={16} /> {t('students.loadSample')}</button>
    {:else}
      <button class="btn primary" onclick={chooseFile}><FileUp size={16} /> {t('students.import')}</button>
    {/if}
  </header>

  {#if pending && parsed}
    <section class="import" aria-label={t('students.preview')}>
      <header>
        <h2>{t('students.preview')} · <span class="file">{pending.fileName}</span></h2>
      </header>
      <div class="mapping">
        <label class="field"><span>{t('students.startRow')}</span><input class="input num" type="number" min="1" bind:value={mapping.startRow} /></label>
        <label class="field"><span>{t('students.colOrder')}</span><input class="input col" bind:value={mapping.colOrder} dir="ltr" /></label>
        <label class="field"><span>{t('students.colCode')}</span><input class="input col" value={mapping.colCode ?? ''} oninput={(e) => (mapping.colCode = e.currentTarget.value.trim() || null)} dir="ltr" /></label>
        <label class="field"><span>{t('students.colLast')}</span><input class="input col" bind:value={mapping.colLast} dir="ltr" /></label>
        <label class="field"><span>{t('students.colFirst')}</span><input class="input col" bind:value={mapping.colFirst} dir="ltr" /></label>
      </div>

      <div class="classes">
        {#each parsed.classes as c (c.sheet)}
          <div class="class-card">
            <label class="field">
              <span>{t('students.className')}</span>
              <input class="input" bind:value={classNames[c.sheet]} />
            </label>
            <p class="muted">{t('students.count', { n: c.students.length })}</p>
            <ol class="sample">
              {#each c.students.slice(0, 4) as s, i (i)}<li><span class="tabular">{s.orderNumber ?? '–'}</span> {s.lastName} {s.firstName}</li>{/each}
              {#if c.students.length > 4}<li class="muted">…</li>{/if}
            </ol>
          </div>
        {/each}
      </div>

      {#if parsed.warnings.length}
        <details class="warnings" open={parsed.classes.length === 0}>
          <summary>{t('students.warnings')} ({parsed.warnings.length})</summary>
          <ul>{#each parsed.warnings as w (w)}<li>{w}</li>{/each}</ul>
        </details>
      {/if}

      <div class="actions">
        <button class="btn ghost" onclick={() => (pending = null)}>{t('editor.cancel')}</button>
        <button class="btn primary" disabled={totalStudents === 0 || importing} onclick={confirmImport}>{t('students.confirm', { n: totalStudents })}</button>
      </div>
    </section>
  {/if}

  {#if classes.length === 0 && !pending}
    <p class="muted empty">{t('students.noClasses')}</p>
  {:else if classes.length}
    <div class="cols">
      <nav class="class-list" aria-label={t('top.class')}>
        {#each classes as c (c.id)}
          <button class:on={c.id === selectedId} onclick={() => (selectedId = c.id)}>
            <span>{c.name}</span><span class="n tabular">{c.studentCount}</span>
          </button>
        {/each}
      </nav>
      <div class="table-wrap">
        {#if selected}
          <table>
            <caption class="visually-hidden">{selected.name}</caption>
            <thead>
              <tr>
                <th scope="col" aria-sort={sort.aria('order')}><SortButton {sort} key="order">{t('students.order')}</SortButton></th>
                <th scope="col" aria-sort={sort.aria('code')}><SortButton {sort} key="code">{t('students.code')}</SortButton></th>
                <th scope="col" aria-sort={sort.aria('last')}><SortButton {sort} key="last">{t('students.last')}</SortButton></th>
                <th scope="col" aria-sort={sort.aria('first')}><SortButton {sort} key="first">{t('students.first')}</SortButton></th>
              </tr>
            </thead>
            <tbody>
              {#each sort.apply(students, { order: (x) => x.orderNumber, code: (x) => x.massarCode, last: (x) => x.lastName, first: (x) => x.firstName }) as s (s.id)}
                <tr><td class="tabular">{s.orderNumber ?? '–'}</td><td class="code" dir="ltr">{s.massarCode ?? '–'}</td><td>{s.lastName}</td><td>{s.firstName}</td></tr>
              {/each}
            </tbody>
          </table>
        {:else}
          <p class="muted">{t('students.selectClass')}</p>
        {/if}
      </div>
    </div>
  {/if}
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .head {
    display: flex;
    align-items: baseline;
    gap: var(--space-3);
  }
  h1 {
    font-size: var(--text-xl);
  }
  .grow {
    flex: 1;
  }
  .muted {
    color: var(--text-muted);
  }
  .empty {
    padding: var(--space-5) 0;
    max-width: 70ch;
  }
  .import {
    border: 1px solid var(--primary);
    border-radius: var(--radius-md);
    background: var(--surface);
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .import h2 {
    font-size: var(--text-md);
  }
  .file {
    font-family: var(--font-mono);
    font-weight: 400;
    font-size: var(--text-sm);
  }
  .mapping {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-3);
  }
  .num {
    width: 90px;
  }
  .col {
    width: 70px;
    text-transform: uppercase;
  }
  .classes {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
    gap: var(--space-3);
  }
  .class-card {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: var(--space-3);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .sample {
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: var(--text-xs);
  }
  .sample span {
    display: inline-block;
    width: 2em;
    color: var(--text-muted);
  }
  .warnings {
    color: var(--warning);
  }
  .warnings ul {
    margin: 4px 0 0;
    font-size: var(--text-xs);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }
  .cols {
    display: grid;
    grid-template-columns: 220px minmax(0, 1fr);
    gap: var(--space-4);
    align-items: start;
  }
  .class-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .class-list button {
    display: flex;
    justify-content: space-between;
    border: 0;
    background: none;
    padding: 8px var(--space-3);
    border-radius: var(--radius-sm);
    cursor: pointer;
    color: var(--text-muted);
    text-align: start;
  }
  .class-list button.on {
    background: var(--primary-soft);
    color: var(--primary);
    font-weight: 600;
  }
  .n {
    font-size: var(--text-xs);
  }
  .table-wrap {
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    text-align: start;
    padding: 8px var(--space-3);
    border-bottom: 1px solid var(--border);
  }
  th {
    font-size: var(--text-xs);
    color: var(--text-muted);
    font-weight: 600;
  }
  tbody tr:last-child td {
    border-bottom: 0;
  }
  .code {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }
</style>
