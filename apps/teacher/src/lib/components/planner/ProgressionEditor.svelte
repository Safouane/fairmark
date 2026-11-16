<script lang="ts">
  import {
    classCoverage,
    copyProgression,
    getCalendar,
    getProgression,
    listClasses,
    listCurriculum,
    setClassSubject,
    setProgression,
    type ClassCoverage,
    type ClassSummary,
    type ProgressionLesson,
    type SchoolCalendar,
  } from '@fairmark/db';
  import { distribute, isoWeek, parseProgression, schoolWeekNumber, schoolWeekToIso, weekMonday, type IsoWeek } from '@fairmark/core/planning';
  import Wand from '@lucide/svelte/icons/wand-sparkles';
  import Copy from '@lucide/svelte/icons/copy';
  import FileSpreadsheet from '@lucide/svelte/icons/file-spreadsheet';
  import { isTauri } from '@tauri-apps/api/core';
  import { app } from '#lib/app-state.svelte.ts';
  import { todayIso } from '#lib/planning.ts';
  import { pickWorkbook } from '#lib/platform/workbook.ts';
  import { prefs, t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';
  import SortButton from '#lib/components/SortButton.svelte';
  import { TableSort } from '#lib/sort.svelte.ts';

  /** Sorting applies inside each unit, so units stay in curriculum order. */
  const sort = new TableSort<'lesson' | 'week' | 'state'>('planner.progression');

  const today = todayIso();
  let classes = $state<ClassSummary[]>([]);
  let subjects = $state<{ id: string; title: string }[]>([]);
  let classId = $state('');
  let subjectId = $state('');
  let lessons = $state<ProgressionLesson[]>([]);
  let cal = $state<SchoolCalendar | null>(null);
  let cov = $state<ClassCoverage | null>(null);
  /** Unsaved edits: nodeId → week (null = not planned). */
  let draft = $state<Record<string, IsoWeek | null>>({});
  let from = $state(1);
  let perLesson = $state(2);
  let copyFrom = $state('');
  let unmatched = $state<string[]>([]);

  $effect(() => {
    void app.revision;
    void (async () => {
      const db = await app.db;
      classes = await listClasses(db);
      subjects = (await listCurriculum(db)).map((n) => ({ id: n.id, title: n.title }));
      cal = await getCalendar(db, today);
      if (!classId && classes[0]) classId = classes[0].id;
    })();
  });

  $effect(() => {
    const cid = classId;
    void app.revision;
    if (!cid) return;
    void (async () => {
      const db = await app.db;
      const p = await getProgression(db, cid);
      subjectId = p.subjectId ?? '';
      lessons = p.lessons;
      cov = p.lessons.some((l) => l.week) ? await classCoverage(db, cid, today) : null;
    })();
  });

  // a different class: forget unsaved edits
  $effect(() => {
    void classId;
    draft = {};
    unmatched = [];
  });

  const weekOf = (l: ProgressionLesson) => (l.nodeId in draft ? draft[l.nodeId]! : l.week);
  const dirty = $derived(Object.keys(draft).length > 0);
  const dateFmt = $derived(new Intl.DateTimeFormat(prefs.lang === 'ar' ? 'ar-MA' : prefs.lang, { day: 'numeric', month: 'short' }));

  /** School weeks of the year (holiday weeks skipped), for the week pickers. */
  const weeks = $derived.by(() => {
    if (!cal) return [] as { iso: IsoWeek; n: number; label: string }[];
    const out: { iso: IsoWeek; n: number; label: string }[] = [];
    const last = isoWeek(cal.end);
    for (let n = 1; n <= 45; n++) {
      const iso = schoolWeekToIso(cal.start, n, cal.breaks);
      if (iso > last) break;
      out.push({ iso, n, label: `S${n} · ${dateFmt.format(new Date(`${weekMonday(iso)}T12:00:00`))}` });
    }
    return out;
  });
  const currentWeekN = $derived(cal ? schoolWeekNumber(cal.start, isoWeek(today), cal.breaks) : null);

  async function act(fn: () => Promise<unknown>, done?: string) {
    try {
      await fn();
      await app.changed();
      if (done) toasts.show(done, { tone: 'success' });
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    }
  }

  const chooseSubject = () => act(async () => setClassSubject(await app.db, classId, subjectId));

  function autoFill() {
    if (!cal) return;
    const isoWeeks = distribute(lessons.length, { yearStart: cal.start, breaks: cal.breaks, from, weeks: perLesson });
    const last = isoWeek(cal.end);
    draft = Object.fromEntries(lessons.map((l, i) => [l.nodeId, isoWeeks[i]! <= last ? isoWeeks[i]! : null]));
  }

  const save = () =>
    act(async () => {
      const n = await setProgression(await app.db, classId, Object.entries(draft).map(([nodeId, week]) => ({ nodeId, week })));
      draft = {};
      toasts.show(t('prog.saved', { n }), { tone: 'success' });
    });

  async function importSheet() {
    if (!cal) return;
    try {
      const wb = await pickWorkbook();
      if (!wb) return;
      const r = parseProgression(wb.sheets, lessons.map((l) => ({ id: l.nodeId, code: l.code, title: l.title })));
      draft = { ...draft, ...Object.fromEntries(r.rows.map((x) => [x.nodeId, schoolWeekToIso(cal!.start, x.week, cal!.breaks)])) };
      unmatched = r.unmatched;
      toasts.show(t('prog.imported', { n: r.rows.length }), { tone: r.rows.length ? 'success' : 'error' });
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    }
  }

  const units = $derived([...new Set(lessons.map((l) => l.unitTitle))]);
</script>

<div class="prog">
  <div class="bar">
    <label class="field">
      <span>{t('top.class')}</span>
      <select class="select" bind:value={classId}>
        {#each classes as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
      </select>
    </label>
    <label class="field">
      <span>{t('prog.subject')}</span>
      <select class="select" bind:value={subjectId} onchange={chooseSubject}>
        <option value="" disabled>—</option>
        {#each subjects as s (s.id)}<option value={s.id}>{s.title}</option>{/each}
      </select>
    </label>
    {#if currentWeekN}<span class="now muted">{t('prog.currentWeek', { n: currentWeekN })}</span>{/if}
  </div>

  {#if !classes.length}
    <p class="muted">{t('prog.noClasses')} <a href="/students">{t('nav.students')}</a></p>
  {:else if !subjectId}
    <p class="muted">{t('prog.chooseSubject')}</p>
  {:else if !lessons.length}
    <p class="muted">{t('prog.noLessons')}</p>
  {:else}
    {#if cov}
      <div class="summary">
        <strong class="tabular">{cov.done} / {cov.total}</strong>
        <span class="muted">{t('prog.summary', { expected: cov.plannedToDate, started: cov.started })}</span>
        {#if cov.behindLessons.length}<span class="late">{t('today.behind', { n: cov.behindLessons.length })}</span>{/if}
      </div>
    {/if}

    <div class="tools">
      <span>{t('prog.autoFill')}</span>
      <label class="inline">{t('prog.from')} <select class="select small" bind:value={from}>{#each weeks as w (w.n)}<option value={w.n}>S{w.n}</option>{/each}</select></label>
      <label class="inline">{t('prog.weeksPerLesson')} <input class="input small" type="number" min="1" max="10" bind:value={perLesson} /></label>
      <button class="btn" onclick={autoFill}><Wand size={15} /> {t('prog.fill')}</button>
      <span class="sep"></span>
      <select class="select small" bind:value={copyFrom} aria-label={t('prog.copyFrom')}>
        <option value="">{t('prog.copyFrom')}</option>
        {#each classes.filter((c) => c.id !== classId) as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
      </select>
      <button class="btn" disabled={!copyFrom} onclick={() => act(async () => copyProgression(await app.db, copyFrom, classId), t('prog.copied'))}><Copy size={15} /> {t('prog.copy')}</button>
      {#if isTauri()}<button class="btn" onclick={importSheet}><FileSpreadsheet size={15} /> {t('prog.import')}</button>{/if}
    </div>
    {#if unmatched.length}<p class="small warn">{t('prog.unmatched', { list: unmatched.slice(0, 8).join(' · ') })}</p>{/if}

    <table>
      <thead>
        <tr>
          <th aria-sort={sort.aria('lesson')}><SortButton {sort} key="lesson">{t('curr.kind.lesson')}</SortButton></th>
          <th aria-sort={sort.aria('week')}><SortButton {sort} key="week">{t('prog.week')}</SortButton></th>
          <th aria-sort={sort.aria('state')}><SortButton {sort} key="state">{t('prog.state')}</SortButton></th>
        </tr>
      </thead>
      {#each units as u (u)}
        <tbody>
          <tr class="unit"><th colspan="3" dir="auto">{u}</th></tr>
          {#each sort.apply(lessons.filter((l) => l.unitTitle === u), {
            lesson: (l) => `${l.code ?? ''} ${l.title}`.trim(),
            week: (l) => weekOf(l),
            state: (l) => (cov?.behindLessons.some((b) => b.nodeId === l.nodeId) ? 0 : cov?.next?.nodeId === l.nodeId ? 1 : 2),
          }) as l (l.nodeId)}
            {@const w = weekOf(l)}
            {@const behind = cov?.behindLessons.some((b) => b.nodeId === l.nodeId)}
            <tr class:edited={l.nodeId in draft}>
              <td dir="auto">{#if l.code}<span class="code" dir="ltr">{l.code}</span> {/if}{l.title}</td>
              <td>
                <select class="select small" value={w ?? ''} onchange={(e) => (draft = { ...draft, [l.nodeId]: e.currentTarget.value || null })} aria-label={t('prog.week')}>
                  <option value="">—</option>
                  {#each weeks as wk (wk.iso)}<option value={wk.iso}>{wk.label}</option>{/each}
                  {#if w && !weeks.some((wk) => wk.iso === w)}<option value={w}>{w}</option>{/if}
                </select>
              </td>
              <td class="small">{#if behind}<span class="late">{t('prog.behind')}</span>{:else if cov?.next?.nodeId === l.nodeId}<span class="muted">{t('today.next')}</span>{/if}</td>
            </tr>
          {/each}
        </tbody>
      {/each}
    </table>

    <div class="save" class:show={dirty}>
      <button class="btn primary" disabled={!dirty} onclick={save}>{t('editor.save')}</button>
      <button class="btn ghost" disabled={!dirty} onclick={() => ((draft = {}), (unmatched = []))}>{t('editor.cancel')}</button>
      {#if dirty}<span class="muted small">{t('prog.unsaved', { n: Object.keys(draft).length })}</span>{/if}
    </div>
  {/if}
</div>

<style>
  .prog {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .bar,
  .tools,
  .summary,
  .save {
    display: flex;
    gap: var(--space-3);
    align-items: flex-end;
    flex-wrap: wrap;
  }
  .tools {
    align-items: center;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: var(--space-2) var(--space-3);
  }
  .inline {
    display: inline-flex;
    gap: var(--space-1);
    align-items: center;
    color: var(--text-muted);
  }
  .small {
    font-size: var(--text-xs);
  }
  .select.small,
  .input.small {
    padding: 3px 6px;
    width: auto;
  }
  .input.small {
    width: 4.5em;
  }
  .sep {
    width: 1px;
    align-self: stretch;
    background: var(--border);
  }
  .muted {
    color: var(--text-muted);
  }
  .late,
  .warn {
    color: var(--warning);
  }
  .now {
    align-self: center;
  }
  p {
    margin: 0;
  }
  table {
    border-collapse: collapse;
    width: 100%;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
  }
  th,
  td {
    text-align: start;
    padding: 4px var(--space-3);
    border-bottom: 1px solid var(--border);
  }
  thead th {
    font-size: var(--text-xs);
    color: var(--text-muted);
    font-weight: 600;
  }
  tr.unit th {
    background: var(--surface-sunken);
    font-weight: 600;
  }
  tr.edited td {
    background: color-mix(in srgb, var(--primary) 8%, transparent);
  }
  .code {
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .save {
    position: sticky;
    bottom: 0;
    background: var(--bg);
    padding: var(--space-2) 0;
    align-items: center;
  }
</style>
