<script lang="ts">
  import { page } from '$app/state';
  import { addInterventionSession, closeIntervention, getIntervention, listExams, getExam, setFollowUp, type InterventionDetail } from '@fairmark/db';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import Plus from '@lucide/svelte/icons/plus';
  import { app } from '#lib/app-state.svelte.ts';
  import { todayIso } from '#lib/planning.ts';
  import { prefs, t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';
  import SortButton from '#lib/components/SortButton.svelte';
  import { TableSort } from '#lib/sort.svelte.ts';

  const objSort = new TableSort<'objective' | 'before' | 'after'>('support.detail.objectives');
  const stuSort = new TableSort<'student' | 'before' | 'after'>('support.detail.students');

  const id = $derived(page.params.id!);
  let g = $state<InterventionDetail | null>(null);
  let versions = $state<{ id: string; label: string }[]>([]);
  let session = $state({ date: todayIso(), note: '' });
  let outcome = $state('');
  let closing = $state(false);

  $effect(() => {
    const iid = id;
    void app.revision;
    void (async () => {
      const db = await app.db;
      g = await getIntervention(db, iid);
      const exams = (await listExams(db)).filter((e) => e.versions > 0);
      const all: { id: string; label: string }[] = [];
      for (const e of exams) for (const v of (await getExam(db, e.id))?.versions ?? []) all.push({ id: v.id, label: `${e.title} · v${v.n}` });
      versions = all;
    })();
  });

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

  const pct = (x: number | null) => (x === null ? '–' : `${Math.round(x * 100)} %`);
  const delta = (b: number | null, a: number | null) => (b === null || a === null ? null : Math.round((a - b) * 100));
  const dateFmt = $derived(new Intl.DateTimeFormat(prefs.lang === 'ar' ? 'ar-MA' : prefs.lang, { dateStyle: 'medium' }));
  const fmtDay = (d: string) => dateFmt.format(new Date(`${d}T12:00:00`));
  const objectiveName = (oid: string) => {
    const o = g?.objectiveList.find((x) => x.id === oid);
    return o ? `${o.code ? `${o.code} · ` : ''}${o.title}` : oid;
  };
</script>

<svelte:head><title>{g?.title ?? t('nav.support')} · Fairmark</title></svelte:head>

{#if g}
  {@const d = delta(g.mastery.overall.before.mean, g.mastery.overall.after.mean)}
  <div class="page">
    <header class="head">
      <a class="btn ghost icon" href="/support" aria-label={t('nav.support')}><ArrowLeft size={18} class="flip" /></a>
      <div>
        <h1 dir="auto">{g.title}</h1>
        <p class="muted">{t(`support.kind.${g.kind}`)} · {g.className ?? '—'} · {t('support.createdOn', { date: dateFmt.format(new Date(g.createdAt)) })} · <span class="badge {g.status}">{t(`support.status.${g.status}`)}</span></p>
      </div>
    </header>

    <div class="grid">
      <section class="panel">
        <h2>{t('support.mastery')}</h2>
        <div class="kpis">
          <div><span class="k">{t('support.before')}</span><span class="v tabular">{pct(g.mastery.overall.before.mean)}</span></div>
          <div><span class="k">{t('support.after')}</span><span class="v tabular">{pct(g.mastery.overall.after.mean)}</span></div>
          {#if d !== null}<div><span class="k">{t('support.change')}</span><span class="v tabular" class:up={d > 0} class:down={d < 0}>{d > 0 ? '+' : ''}{d} pts</span></div>{/if}
        </div>
        <p class="small muted">{t('support.masteryHint')}</p>
        {#if g.mastery.byObjective.length > 1}
          <table>
            <thead><tr><th aria-sort={objSort.aria('objective')}><SortButton sort={objSort} key="objective">{t('support.objectives')}</SortButton></th><th class="num" aria-sort={objSort.aria('before')}><SortButton sort={objSort} key="before" align="end">{t('support.before')}</SortButton></th><th class="num" aria-sort={objSort.aria('after')}><SortButton sort={objSort} key="after" align="end">{t('support.after')}</SortButton></th></tr></thead>
            <tbody>
              {#each objSort.apply(g.mastery.byObjective, { objective: (o) => objectiveName(o.objectiveId), before: (o) => o.before.mean, after: (o) => o.after.mean }) as o (o.objectiveId)}<tr><td dir="auto">{objectiveName(o.objectiveId)}</td><td class="num tabular">{pct(o.before.mean)}</td><td class="num tabular">{pct(o.after.mean)}</td></tr>{/each}
            </tbody>
          </table>
        {/if}
        <label class="field">
          <span>{t('support.followUp')}</span>
          <select class="select" value={g.followUpExamVersionId ?? ''} onchange={(e) => act(async () => setFollowUp(await app.db, g!.id, e.currentTarget.value || null))}>
            <option value="">{t('support.followUpAuto')}</option>
            {#each versions as v (v.id)}<option value={v.id}>{v.label}</option>{/each}
          </select>
        </label>
      </section>

      <section class="panel">
        <h2>{t('support.students')} ({g.studentList.length})</h2>
        <table>
          <thead><tr><th aria-sort={stuSort.aria('student')}><SortButton sort={stuSort} key="student">{t('results.student')}</SortButton></th><th class="num" aria-sort={stuSort.aria('before')}><SortButton sort={stuSort} key="before" align="end">{t('support.before')}</SortButton></th><th class="num" aria-sort={stuSort.aria('after')}><SortButton sort={stuSort} key="after" align="end">{t('support.after')}</SortButton></th></tr></thead>
          <tbody>
            {#each stuSort.apply(g.studentList, { student: (x) => x.name, before: (x) => g!.mastery.byStudent.find((m) => m.studentId === x.id)?.before, after: (x) => g!.mastery.byStudent.find((m) => m.studentId === x.id)?.after }) as s (s.id)}
              {@const m = g.mastery.byStudent.find((x) => x.studentId === s.id)}
              <tr><td>{s.name}</td><td class="num tabular">{pct(m?.before ?? null)}</td><td class="num tabular">{pct(m?.after ?? null)}</td></tr>
            {/each}
          </tbody>
        </table>
        <h3>{t('support.objectives')}</h3>
        <ul class="plain">{#each g.objectiveList as o (o.id)}<li dir="auto">{o.code ? `${o.code} · ` : ''}{o.title}</li>{:else}<li class="muted">—</li>{/each}</ul>
        {#if g.plan}<h3>{t('support.plan')}</h3><p dir="auto">{g.plan}</p>{/if}
      </section>

      <section class="panel wide">
        <h2>{t('support.sessions')} ({g.sessionList.length})</h2>
        {#if g.sessionList.length}
          <ul class="plain sessions">
            {#each g.sessionList as s (s.id)}<li><strong>{fmtDay(s.date)}</strong> <span dir="auto">{s.note ?? ''}</span></li>{/each}
          </ul>
        {:else}
          <p class="muted">{t('support.noSessions')}</p>
        {/if}
        {#if g.status === 'open'}
          <form class="row" onsubmit={async (e) => (e.preventDefault(), (await act(async () => addInterventionSession(await app.db, g!.id, $state.snapshot(session)), t('support.sessionAdded'))) && (session = { date: todayIso(), note: '' }))}>
            <label class="field"><span>{t('log.date')}</span><input class="input" type="date" bind:value={session.date} required /></label>
            <label class="field grow"><span>{t('session.note')}</span><input class="input" bind:value={session.note} placeholder={t('support.sessionPlaceholder')} /></label>
            <button class="btn" type="submit"><Plus size={15} /> {t('support.addSession')}</button>
          </form>

          {#if closing}
            <form class="row" onsubmit={(e) => (e.preventDefault(), act(async () => closeIntervention(await app.db, g!.id, outcome), t('support.closedToast')))}>
              <label class="field grow"><span>{t('support.outcome')}</span><input class="input" bind:value={outcome} required placeholder={t('support.outcomePlaceholder')} /></label>
              <button class="btn primary" type="submit">{t('support.close')}</button>
              <button class="btn ghost" type="button" onclick={() => (closing = false)}>{t('editor.cancel')}</button>
            </form>
          {:else}
            <div><button class="btn ghost" onclick={() => (closing = true)}>{t('support.close')}…</button></div>
          {/if}
        {:else if g.outcome}
          <p><strong>{t('support.outcome')} :</strong> <span dir="auto">{g.outcome}</span></p>
        {/if}
      </section>
    </div>
  </div>
{:else}
  <p class="muted">{t('common.loading')}</p>
{/if}

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .head {
    display: flex;
    gap: var(--space-3);
    align-items: center;
  }
  h1 {
    font-size: var(--text-xl);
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
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
    gap: var(--space-4);
    align-items: start;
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
  .wide {
    grid-column: 1 / -1;
  }
  .kpis {
    display: flex;
    gap: var(--space-5);
  }
  .kpis div {
    display: flex;
    flex-direction: column;
  }
  .k {
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .v {
    font-size: var(--text-xl);
    font-weight: 700;
  }
  .up {
    color: var(--success);
  }
  .down {
    color: var(--danger);
  }
  table {
    border-collapse: collapse;
    width: 100%;
  }
  th,
  td {
    text-align: start;
    padding: 4px var(--space-2);
    border-bottom: 1px solid var(--border);
  }
  th {
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .num {
    text-align: end;
  }
  .plain {
    margin: 0;
    padding-inline-start: var(--space-4);
  }
  .sessions li {
    padding: 2px 0;
  }
  .row {
    display: flex;
    gap: var(--space-3);
    align-items: flex-end;
    flex-wrap: wrap;
  }
  .grow {
    flex: 1;
    min-width: 200px;
  }
  .badge {
    font-size: var(--text-xs);
    padding: 1px 8px;
    border-radius: 999px;
    border: 1px solid currentColor;
  }
  .badge.open {
    color: var(--info);
  }
  :global([dir='rtl']) .head :global(.flip) {
    transform: scaleX(-1);
  }
</style>
