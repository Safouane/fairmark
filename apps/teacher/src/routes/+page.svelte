<script lang="ts">
  import { goto } from '$app/navigation';
  import {
    allCoverage,
    createIntervention,
    ensureSessions,
    gradingOverview,
    listSessions,
    listSlots,
    supportSuggestions,
    unloggedSessions,
    type ClassCoverage,
    type GradingOverview,
    type LessonSession,
    type Suggestion,
  } from '@fairmark/db';
  import { addDays, isoWeek, weekMonday } from '@fairmark/core/planning';
  import CalendarClock from '@lucide/svelte/icons/calendar-clock';
  import HandHelping from '@lucide/svelte/icons/hand-helping';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import Card from '#lib/components/Card.svelte';
  import RecordCard from '#lib/components/RecordCard.svelte';
  import SessionCard from '#lib/components/SessionCard.svelte';
  import { aiWorker } from '#lib/ai-worker.svelte.ts';
  import { app } from '#lib/app-state.svelte.ts';
  import { classContexts, todayIso, type ClassContext } from '#lib/planning.ts';
  import { prefs, t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';

  const today = todayIso();
  let hasTimetable = $state<boolean | null>(null);
  let sessions = $state<LessonSession[]>([]);
  let unlogged = $state<LessonSession[]>([]);
  let contexts = $state<Map<string, ClassContext>>(new Map());
  let coverage = $state<ClassCoverage[]>([]);
  let grading = $state<GradingOverview[]>([]);
  let suggestions = $state<Suggestion[]>([]);
  let showUnlogged = $state(false);

  $effect(() => {
    void app.revision;
    void (async () => {
      const db = await app.db;
      hasTimetable = (await listSlots(db)).length > 0;
      // the cahier de textes is generated for last week and this one
      if (hasTimetable) await ensureSessions(db, addDays(weekMonday(isoWeek(today)), -7), addDays(weekMonday(isoWeek(today)), 6), today);
      sessions = await listSessions(db, { from: today, to: today });
      unlogged = await unloggedSessions(db, today);
      contexts = await classContexts(db, [...sessions, ...unlogged].map((s) => s.classId), today);
      coverage = await allCoverage(db, today);
      grading = await gradingOverview(db);
      suggestions = await supportSuggestions(db);
    })();
  });

  const dateLabel = $derived(new Intl.DateTimeFormat(prefs.lang === 'ar' ? 'ar-MA' : prefs.lang, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date()));
  const pct = (x: number) => `${Math.round(x * 100)} %`;
  const run = $derived(aiWorker.runs[0]);

  async function createGroup(s: Suggestion) {
    try {
      const id = await createIntervention(app.store!, {
        kind: 'remediation',
        title: t('support.defaultTitle', { objective: s.objectiveCode ?? s.objectiveTitle }),
        studentIds: s.studentIds,
        objectiveIds: [s.objectiveId],
        sourceExamVersionId: s.examVersionId,
      });
      await app.changed();
      goto(`/support/${id}`);
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    }
  }
</script>

<svelte:head>
  <title>{t('today.title')} · Fairmark</title>
</svelte:head>

<div class="page">
  <header>
    <h1>{t('today.title')}</h1>
    <p class="date">{dateLabel}</p>
  </header>

  {#if unlogged.length}
    <section class="readiness" role="status">
      <CalendarClock size={18} aria-hidden="true" />
      <span>{t('today.unlogged', { n: unlogged.length })}</span>
      <button class="btn" onclick={() => (showUnlogged = !showUnlogged)} aria-expanded={showUnlogged}>{showUnlogged ? t('common.close') : t('today.fillIn')}</button>
    </section>
    {#if showUnlogged}
      <div class="list">
        {#each unlogged as s (s.id)}
          <SessionCard session={s} showDate suggestion={contexts.get(s.classId)?.suggestion ?? null} lessons={contexts.get(s.classId)?.lessons ?? []} />
        {/each}
      </div>
    {/if}
  {/if}

  <div class="grid">
    <Card title={t('today.sessions')}>
      {#if hasTimetable === false}
        <p class="empty">{t('today.noTimetable')} <a href="/planner?tab=timetable">{t('today.setUp')}</a></p>
      {:else if sessions.length === 0}
        <p class="empty">{t('today.noSessions')}</p>
      {:else}
        <div class="list">
          {#each sessions as s (s.id)}
            <SessionCard session={s} suggestion={contexts.get(s.classId)?.suggestion ?? null} lessons={contexts.get(s.classId)?.lessons ?? []} />
          {/each}
        </div>
      {/if}
    </Card>

    <Card title={t('today.coverage')}>
      {#if coverage.length === 0}
        <p class="empty">{t('today.coverage.empty')} <a href="/planner?tab=progression">{t('today.setUp')}</a></p>
      {:else}
        <ul class="coverage">
          {#each coverage as c (c.classId)}
            <li>
              <div class="row">
                <strong>{c.className}</strong>
                <span class="tabular muted">{c.done} / {c.total}</span>
                {#if c.behind.length}<span class="late">{t('today.behind', { n: c.behind.length })}</span>{/if}
              </div>
              <div class="meter" title={t('today.coverageHint', { done: pct(c.ratio), expected: pct(c.expected) })}>
                <span class="fill" style:width="{c.ratio * 100}%"></span>
                <span class="expected" style:inset-inline-start="{c.expected * 100}%"></span>
              </div>
              {#if c.next}<p class="small muted" dir="auto">{t('today.next')} : {c.next.title}</p>{/if}
            </li>
          {/each}
        </ul>
        <a class="small" href="/planner?tab=log">{t('today.openLog')}</a>
      {/if}
    </Card>

    <Card title={t('today.grading')}>
      {#if run}
        <a class="ai-run" href="/results?exam={run.examId}">
          <Sparkles size={15} aria-hidden="true" />
          <span>{t('ai.panel')} · {run.modelName}</span>
          <span class="tabular">{run.done} / {run.total}</span>
        </a>
      {/if}
      {#if grading.length === 0 && !run}
        <p class="empty">{t('today.grading.empty')}</p>
      {:else}
        <ul class="grading">
          {#each grading as g (g.examId)}
            <li>
              <a href="/results?exam={g.examId}">{g.title}</a>
              <span class="small">
                {#if g.needsAi}<span class="warn">{t('results.pending', { n: g.needsAi })}</span>{/if}
                {#if g.needsReview}<span class="warn">{t('ai.reviewCount', { n: g.needsReview })}</span>{/if}
              </span>
            </li>
          {/each}
        </ul>
      {/if}
    </Card>

    <Card title={t('today.support')}>
      {#if suggestions.length === 0}
        <p class="empty">{t('today.support.empty')}</p>
      {:else}
        <ul class="suggestions">
          {#each suggestions.slice(0, 3) as s (s.objectiveId)}
            <li>
              <p>{t('support.suggestion', { n: s.students.length, pct: pct(0.5), objective: s.objectiveCode ?? s.objectiveTitle })}</p>
              <p class="small muted" dir="auto">{s.objectiveTitle} · {s.examTitle}</p>
              <button class="btn" onclick={() => createGroup(s)}><HandHelping size={15} /> {t('support.create')}</button>
            </li>
          {/each}
        </ul>
        {#if suggestions.length > 3}<a class="small" href="/support">{t('today.moreSuggestions', { n: suggestions.length - 3 })}</a>{/if}
      {/if}
    </Card>

    <RecordCard />
  </div>
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-5);
  }
  header {
    display: flex;
    align-items: baseline;
    gap: var(--space-4);
    flex-wrap: wrap;
  }
  h1 {
    font-size: var(--text-xl);
  }
  .date {
    color: var(--text-muted);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
    gap: var(--space-4);
    align-items: start;
  }
  .empty,
  .muted {
    color: var(--text-muted);
  }
  .small {
    font-size: var(--text-xs);
  }
  p {
    margin: 0;
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .readiness {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-3) var(--space-4);
    border: 1px solid var(--warning);
    border-radius: var(--radius-md);
    color: var(--text);
    background: var(--surface);
  }
  .readiness :global(svg) {
    color: var(--warning);
  }
  .coverage,
  .grading,
  .suggestions {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .row {
    display: flex;
    gap: var(--space-2);
    align-items: baseline;
  }
  .late {
    color: var(--warning);
    font-size: var(--text-xs);
    margin-inline-start: auto;
  }
  .meter {
    position: relative;
    height: 8px;
    border-radius: 999px;
    background: var(--surface-sunken);
    margin: 4px 0;
  }
  .fill {
    position: absolute;
    inset-block: 0;
    inset-inline-start: 0;
    border-radius: 999px;
    background: var(--primary);
  }
  .expected {
    position: absolute;
    top: -3px;
    bottom: -3px;
    width: 2px;
    background: var(--text);
  }
  .grading li {
    display: flex;
    flex-direction: column;
  }
  .grading .small {
    display: flex;
    gap: var(--space-2);
  }
  .warn {
    color: var(--warning);
  }
  .ai-run {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    color: var(--primary);
    text-decoration: none;
    font-weight: 600;
  }
  .suggestions li {
    display: flex;
    flex-direction: column;
    gap: 4px;
    align-items: flex-start;
  }
</style>
