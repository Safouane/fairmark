<script lang="ts">
  import { addBreak, addSlot, getCalendar, listClasses, listSlots, removeBreak, removeSlot, setSchoolYear, type ClassSummary, type SchoolCalendar, type TimetableSlot } from '@fairmark/db';
  import Plus from '@lucide/svelte/icons/plus';
  import X from '@lucide/svelte/icons/x';
  import { app } from '#lib/app-state.svelte.ts';
  import { todayIso } from '#lib/planning.ts';
  import { prefs, t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';

  const today = todayIso();
  let classes = $state<ClassSummary[]>([]);
  let slots = $state<TimetableSlot[]>([]);
  let cal = $state<SchoolCalendar | null>(null);
  let year = $state({ start: '', end: '' });
  let slot = $state({ classId: '', weekday: 1, start: '08:30', end: '10:30' });
  let brk = $state({ start: '', end: '', label: '' });

  $effect(() => {
    void app.revision;
    void (async () => {
      const db = await app.db;
      classes = await listClasses(db);
      slots = await listSlots(db);
      cal = await getCalendar(db, today);
      year = { start: cal.start, end: cal.end };
      if (!slot.classId && classes[0]) slot.classId = classes[0].id;
    })();
  });

  // Monday 2026-11-09 … Saturday: localized weekday names
  const dayName = $derived((d: number) => new Intl.DateTimeFormat(prefs.lang === 'ar' ? 'ar-MA' : prefs.lang, { weekday: 'long' }).format(new Date(`2026-11-${String(8 + d).padStart(2, '0')}T12:00:00`)));
  const dateFmt = $derived(new Intl.DateTimeFormat(prefs.lang === 'ar' ? 'ar-MA' : prefs.lang, { day: 'numeric', month: 'short', year: 'numeric' }));
  const fmt = (d: string) => dateFmt.format(new Date(`${d}T12:00:00`));
  const DAYS = [1, 2, 3, 4, 5, 6];

  async function act(fn: () => Promise<unknown>, done?: string) {
    try {
      await fn();
      await app.changed();
      if (done) toasts.show(done, { tone: 'success' });
      return true;
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
      return false;
    }
  }

  async function submitSlot(e: SubmitEvent) {
    e.preventDefault();
    await act(async () => addSlot(await app.db, $state.snapshot(slot)));
  }

  async function submitBreak(e: SubmitEvent) {
    e.preventDefault();
    if (await act(async () => addBreak(await app.db, $state.snapshot(brk)))) brk = { start: '', end: '', label: '' };
  }
</script>

<div class="tt">
  <section class="panel">
    <h2>{t('tt.week')}</h2>
    <p class="muted small">{t('tt.weekHint')}</p>
    <div class="days">
      {#each DAYS as d (d)}
        <div class="day">
          <h3>{dayName(d)}</h3>
          {#each slots.filter((s) => s.weekday === d) as s (s.id)}
            <div class="slot">
              <span class="tabular" dir="ltr">{s.start}–{s.end}</span>
              <strong>{s.className}</strong>
              <button class="btn ghost icon" aria-label={t('ai.remove')} title={t('ai.remove')} onclick={() => act(async () => removeSlot(await app.db, s.id, today))}><X size={14} /></button>
            </div>
          {:else}
            <p class="muted small">—</p>
          {/each}
        </div>
      {/each}
    </div>
    {#if classes.length}
      <form class="row" onsubmit={submitSlot}>
        <label class="field"><span>{t('top.class')}</span><select class="select" bind:value={slot.classId}>{#each classes as c (c.id)}<option value={c.id}>{c.name}</option>{/each}</select></label>
        <label class="field"><span>{t('tt.day')}</span><select class="select" bind:value={slot.weekday}>{#each DAYS as d (d)}<option value={d}>{dayName(d)}</option>{/each}</select></label>
        <label class="field"><span>{t('tt.start')}</span><input class="input" type="time" bind:value={slot.start} required /></label>
        <label class="field"><span>{t('tt.end')}</span><input class="input" type="time" bind:value={slot.end} required /></label>
        <button class="btn primary" type="submit"><Plus size={15} /> {t('tt.addSlot')}</button>
      </form>
    {:else}
      <p class="muted">{t('prog.noClasses')} <a href="/students">{t('nav.students')}</a></p>
    {/if}
  </section>

  <section class="panel">
    <h2>{t('tt.year')}</h2>
    <form class="row" onsubmit={(e) => (e.preventDefault(), act(async () => setSchoolYear(await app.db, year.start, year.end), t('ai.saved')))}>
      <label class="field"><span>{t('tt.yearStart')}</span><input class="input" type="date" bind:value={year.start} required /></label>
      <label class="field"><span>{t('tt.yearEnd')}</span><input class="input" type="date" bind:value={year.end} required /></label>
      <button class="btn" type="submit">{t('editor.save')}</button>
    </form>

    <h3>{t('tt.breaks')}</h3>
    {#if cal?.breaks.length}
      <ul class="breaks">
        {#each cal.breaks as b (b.id)}
          <li>
            <strong dir="auto">{b.label}</strong>
            <span class="muted">{fmt(b.start)} → {fmt(b.end)}</span>
            <button class="btn ghost icon" aria-label={t('ai.remove')} title={t('ai.remove')} onclick={() => act(async () => removeBreak(await app.db, b.id))}><X size={14} /></button>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="muted small">{t('tt.noBreaks')}</p>
    {/if}
    <form class="row" onsubmit={submitBreak}>
      <label class="field grow"><span>{t('tt.breakLabel')}</span><input class="input" bind:value={brk.label} required placeholder={t('tt.breakPlaceholder')} /></label>
      <label class="field"><span>{t('tt.from')}</span><input class="input" type="date" bind:value={brk.start} required /></label>
      <label class="field"><span>{t('tt.to')}</span><input class="input" type="date" bind:value={brk.end} required /></label>
      <button class="btn" type="submit"><Plus size={15} /> {t('tt.addBreak')}</button>
    </form>
  </section>
</div>

<style>
  .tt {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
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
  h2 {
    font: 600 var(--text-xs) / 1.2 var(--font-body);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-muted);
    margin: 0;
  }
  h3 {
    font-size: var(--text-sm);
    margin: 0;
  }
  .day h3 {
    text-transform: capitalize;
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
  .days {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: var(--space-2);
  }
  @media (max-width: 1100px) {
    .days {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }
  .day {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: var(--space-2);
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-height: 90px;
  }
  .slot {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-size: var(--text-sm);
    background: var(--surface-sunken);
    border-radius: var(--radius-sm);
    padding: 2px 2px 2px var(--space-2);
  }
  .slot strong {
    flex: 1;
  }
  .row {
    display: flex;
    gap: var(--space-3);
    align-items: flex-end;
    flex-wrap: wrap;
  }
  .grow {
    flex: 1;
    min-width: 180px;
  }
  .breaks {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .breaks li {
    display: flex;
    gap: var(--space-3);
    align-items: center;
  }
</style>
