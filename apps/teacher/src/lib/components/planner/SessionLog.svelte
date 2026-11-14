<script lang="ts">
  import { addSession, ensureSessions, listClasses, listSessions, type ClassSummary, type LessonSession } from '@fairmark/db';
  import { addDays, addWeeks, isoWeek, weekMonday } from '@fairmark/core/planning';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Plus from '@lucide/svelte/icons/plus';
  import SessionCard from '#lib/components/SessionCard.svelte';
  import { app } from '#lib/app-state.svelte.ts';
  import { classContexts, todayIso, type ClassContext } from '#lib/planning.ts';
  import { prefs, t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';

  const today = todayIso();
  let week = $state(isoWeek(today));
  let classId = $state('');
  let classes = $state<ClassSummary[]>([]);
  let sessions = $state<LessonSession[]>([]);
  let contexts = $state<Map<string, ClassContext>>(new Map());
  let extra = $state<{ classId: string; date: string; period: string } | null>(null);

  const monday = $derived(weekMonday(week));
  const sunday = $derived(addDays(monday, 6));

  $effect(() => {
    const from = monday;
    const to = sunday;
    const cid = classId;
    void app.revision;
    void (async () => {
      const db = await app.db;
      classes = await listClasses(db);
      await ensureSessions(db, from, to, today);
      sessions = await listSessions(db, { from, to, classId: cid || undefined });
      contexts = await classContexts(db, sessions.map((s) => s.classId), today);
    })();
  });

  const fmt = $derived(new Intl.DateTimeFormat(prefs.lang === 'ar' ? 'ar-MA' : prefs.lang, { day: 'numeric', month: 'long' }));
  const range = $derived(`${fmt.format(new Date(`${monday}T12:00:00`))} – ${fmt.format(new Date(`${sunday}T12:00:00`))}`);
  const counts = $derived({
    delivered: sessions.filter((s) => s.status === 'delivered').length,
    planned: sessions.filter((s) => s.status === 'planned' && s.date < today).length,
    other: sessions.filter((s) => s.status === 'postponed' || s.status === 'cancelled').length,
  });

  async function submitExtra(e: SubmitEvent) {
    e.preventDefault();
    if (!extra) return;
    try {
      await addSession(await app.db, $state.snapshot(extra));
      extra = null;
      await app.changed();
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    }
  }
</script>

<div class="log">
  <div class="bar">
    <button class="btn ghost icon" aria-label={t('log.prev')} title={t('log.prev')} onclick={() => (week = addWeeks(week, -1))}><ChevronLeft size={18} class="flip" /></button>
    <strong class="range">{range}</strong>
    <button class="btn ghost icon" aria-label={t('log.next')} title={t('log.next')} onclick={() => (week = addWeeks(week, 1))}><ChevronRight size={18} class="flip" /></button>
    {#if week !== isoWeek(today)}<button class="btn ghost" onclick={() => (week = isoWeek(today))}>{t('log.thisWeek')}</button>{/if}
    <select class="select" bind:value={classId} aria-label={t('top.class')}>
      <option value="">{t('log.allClasses')}</option>
      {#each classes as c (c.id)}<option value={c.id}>{c.name}</option>{/each}
    </select>
    <span class="grow"></span>
    <span class="muted small">{t('log.counts', { delivered: counts.delivered, other: counts.other, missing: counts.planned })}</span>
    <button class="btn" onclick={() => (extra = { classId: classId || classes[0]?.id || '', date: today, period: '' })}><Plus size={15} /> {t('log.extra')}</button>
  </div>

  {#if extra}
    <form class="extra" onsubmit={submitExtra}>
      <label class="field"><span>{t('top.class')}</span><select class="select" bind:value={extra.classId} required>{#each classes as c (c.id)}<option value={c.id}>{c.name}</option>{/each}</select></label>
      <label class="field"><span>{t('log.date')}</span><input class="input" type="date" bind:value={extra.date} required /></label>
      <label class="field"><span>{t('log.period')}</span><input class="input" bind:value={extra.period} placeholder="14:30–16:30" /></label>
      <button class="btn primary" type="submit">{t('log.add')}</button>
      <button class="btn ghost" type="button" onclick={() => (extra = null)}>{t('editor.cancel')}</button>
    </form>
  {/if}

  {#if sessions.length === 0}
    <p class="muted">{t('log.empty')}</p>
  {:else}
    <div class="list">
      {#each sessions as s (s.id)}
        <SessionCard session={s} showDate suggestion={s.date <= today ? (contexts.get(s.classId)?.suggestion ?? null) : null} lessons={contexts.get(s.classId)?.lessons ?? []} />
      {/each}
    </div>
  {/if}
</div>

<style>
  .log {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .bar,
  .extra {
    display: flex;
    gap: var(--space-2);
    align-items: center;
    flex-wrap: wrap;
  }
  .extra {
    align-items: flex-end;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: var(--space-3);
  }
  .range {
    min-width: 14em;
    text-align: center;
  }
  .grow {
    flex: 1;
  }
  .muted {
    color: var(--text-muted);
  }
  .small {
    font-size: var(--text-xs);
  }
  .list {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
    gap: var(--space-2);
    align-items: start;
  }
  :global([dir='rtl']) .log :global(.flip) {
    transform: scaleX(-1);
  }
</style>
