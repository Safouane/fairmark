<script lang="ts">
  import { goto } from '$app/navigation';
  import {
    createIntervention,
    flattenObjectives,
    listClasses,
    listCurriculum,
    listInterventions,
    listStudents,
    supportSuggestions,
    type ClassSummary,
    type InterventionKind,
    type InterventionSummary,
    type Student,
    type Suggestion,
  } from '@fairmark/db';
  import HandHelping from '@lucide/svelte/icons/hand-helping';
  import Plus from '@lucide/svelte/icons/plus';
  import { app } from '#lib/app-state.svelte.ts';
  import { prefs, t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';
  import SortButton from '#lib/components/SortButton.svelte';
  import SortSelect from '#lib/components/SortSelect.svelte';
  import { TableSort } from '#lib/sort.svelte.ts';

  const sort = new TableSort<'title' | 'kind' | 'class' | 'students' | 'sessions' | 'status' | 'created'>('support.groups');
  const suggestionSort = new TableSort<'objective' | 'students' | 'mean' | 'exam'>('support.suggestions');

  const KINDS: InterventionKind[] = ['remediation', 'support', 'enrichment'];
  let groups = $state<InterventionSummary[]>([]);
  let suggestions = $state<Suggestion[]>([]);
  let classes = $state<ClassSummary[]>([]);
  let objectives = $state<{ id: string; code: string | null; title: string; path: string }[]>([]);
  let form = $state<{ kind: InterventionKind; title: string; plan: string; classId: string; studentIds: string[]; objectiveIds: string[] } | null>(null);
  let students = $state<Student[]>([]);

  $effect(() => {
    void app.revision;
    void (async () => {
      const db = await app.db;
      groups = await listInterventions(db);
      suggestions = await supportSuggestions(db);
      classes = await listClasses(db);
      objectives = flattenObjectives(await listCurriculum(db));
    })();
  });

  $effect(() => {
    const cid = form?.classId;
    if (!cid) return;
    void (async () => (students = await listStudents(await app.db, cid)))();
  });

  const pct = (x: number) => `${Math.round(x * 100)} %`;
  const dateFmt = $derived(new Intl.DateTimeFormat(prefs.lang === 'ar' ? 'ar-MA' : prefs.lang, { dateStyle: 'medium' }));

  async function create(input: Parameters<typeof createIntervention>[1]) {
    try {
      const id = await createIntervention(app.store!, input);
      await app.changed();
      goto(`/support/${id}`);
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    }
  }

  const fromSuggestion = (s: Suggestion) =>
    create({ kind: 'remediation', title: t('support.defaultTitle', { objective: s.objectiveCode ?? s.objectiveTitle }), studentIds: s.studentIds, objectiveIds: [s.objectiveId], sourceExamVersionId: s.examVersionId });

  function toggle(list: string[], id: string): string[] {
    return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  }
</script>

<svelte:head><title>{t('nav.support')} · Fairmark</title></svelte:head>

<div class="page">
  <header class="head">
    <h1>{t('nav.support')}</h1>
    <span class="grow"></span>
    <button class="btn primary" onclick={() => (form = { kind: 'remediation', title: '', plan: '', classId: classes[0]?.id ?? '', studentIds: [], objectiveIds: [] })}><Plus size={16} /> {t('support.new')}</button>
  </header>
  <p class="muted intro">{t('support.intro')}</p>

  {#if form}
    <form class="panel" onsubmit={(e) => (e.preventDefault(), create({ ...$state.snapshot(form!), studentIds: form!.studentIds, objectiveIds: form!.objectiveIds }))}>
      <div class="row">
        <label class="field grow"><span>{t('support.title')}</span><input class="input" bind:value={form.title} required /></label>
        <label class="field"><span>{t('support.kind')}</span><select class="select" bind:value={form.kind}>{#each KINDS as k (k)}<option value={k}>{t(`support.kind.${k}`)}</option>{/each}</select></label>
        <label class="field"><span>{t('top.class')}</span><select class="select" bind:value={form.classId}>{#each classes as c (c.id)}<option value={c.id}>{c.name}</option>{/each}</select></label>
      </div>
      <fieldset>
        <legend>{t('support.students')} ({form.studentIds.length})</legend>
        <div class="checks">
          {#each students as s (s.id)}
            <label class="check"><input type="checkbox" checked={form.studentIds.includes(s.id)} onchange={() => (form!.studentIds = toggle(form!.studentIds, s.id))} /> {s.lastName} {s.firstName}</label>
          {/each}
        </div>
      </fieldset>
      <fieldset>
        <legend>{t('support.objectives')} ({form.objectiveIds.length})</legend>
        <div class="checks objectives">
          {#each objectives as o (o.id)}
            <label class="check" title={o.path}><input type="checkbox" checked={form.objectiveIds.includes(o.id)} onchange={() => (form!.objectiveIds = toggle(form!.objectiveIds, o.id))} /> {o.code ? `${o.code} · ` : ''}{o.title}</label>
          {/each}
        </div>
      </fieldset>
      <label class="field"><span>{t('support.plan')}</span><textarea class="input" rows="3" bind:value={form.plan} placeholder={t('support.planPlaceholder')}></textarea></label>
      <div class="row">
        <button class="btn primary" type="submit" disabled={!form.studentIds.length}>{t('support.createGroup')}</button>
        <button class="btn ghost" type="button" onclick={() => (form = null)}>{t('editor.cancel')}</button>
      </div>
    </form>
  {/if}

  {#if suggestions.length}
    <section class="panel">
      <div class="list-head">
        <h2>{t('support.suggested')}</h2>
        <SortSelect
          sort={suggestionSort}
          options={[
            { key: 'objective', label: t('sort.col.objective') },
            { key: 'students', label: t('support.students') },
            { key: 'mean', label: t('sort.col.average') },
            { key: 'exam', label: t('dossier.r.exam') },
          ]}
        />
      </div>
      <ul class="suggestions">
        {#each suggestionSort.apply(suggestions, { objective: (s) => s.objectiveCode ?? s.objectiveTitle, students: (s) => s.students.length, mean: (s) => s.mean, exam: (s) => s.examTitle }) as s (s.objectiveId)}
          <li>
            <div class="grow">
              <p>{t('support.suggestion', { n: s.students.length, pct: pct(0.5), objective: s.objectiveCode ?? s.objectiveTitle })}</p>
              <p class="small muted" dir="auto">{s.objectiveTitle} · {s.examTitle} · {t('support.groupMean', { pct: pct(s.mean) })}</p>
              <p class="small" dir="auto">{s.students.map((x) => x.name).join(' · ')}</p>
            </div>
            <button class="btn" onclick={() => fromSuggestion(s)}><HandHelping size={15} /> {t('support.create')}</button>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  <section class="panel">
    <h2>{t('support.groups')}</h2>
    {#if groups.length === 0}
      <p class="muted">{t('support.empty')}</p>
    {:else}
      <table>
        <thead>
          <tr>
            <th aria-sort={sort.aria('title')}><SortButton {sort} key="title">{t('support.title')}</SortButton></th>
            <th aria-sort={sort.aria('kind')}><SortButton {sort} key="kind">{t('support.kind')}</SortButton></th>
            <th aria-sort={sort.aria('class')}><SortButton {sort} key="class">{t('top.class')}</SortButton></th>
            <th class="num" aria-sort={sort.aria('students')}><SortButton {sort} key="students" align="end">{t('support.students')}</SortButton></th>
            <th class="num" aria-sort={sort.aria('sessions')}><SortButton {sort} key="sessions" align="end">{t('support.sessions')}</SortButton></th>
            <th aria-sort={sort.aria('status')}><SortButton {sort} key="status">{t('results.status')}</SortButton></th>
            <th aria-sort={sort.aria('created')}><SortButton {sort} key="created">{t('support.created')}</SortButton></th>
          </tr>
        </thead>
        <tbody>
          {#each sort.apply(groups, { title: (g) => g.title, kind: (g) => t(`support.kind.${g.kind}`), class: (g) => g.className, students: (g) => g.students, sessions: (g) => g.sessions, status: (g) => t(`support.status.${g.status}`), created: (g) => g.createdAt }) as g (g.id)}
            <tr class="clickable" onclick={() => goto(`/support/${g.id}`)}>
              <td><a href="/support/{g.id}" dir="auto">{g.title}</a></td>
              <td>{t(`support.kind.${g.kind}`)}</td>
              <td>{g.className ?? '—'}</td>
              <td class="num tabular">{g.students}</td>
              <td class="num tabular">{g.sessions}</td>
              <td><span class="badge {g.status}">{t(`support.status.${g.status}`)}</span></td>
              <td class="muted">{dateFmt.format(new Date(g.createdAt))}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </section>
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .head,
  .row {
    display: flex;
    align-items: flex-end;
    gap: var(--space-3);
    flex-wrap: wrap;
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
  .grow {
    flex: 1;
  }
  p {
    margin: 0;
  }
  .muted {
    color: var(--text-muted);
  }
  .intro {
    max-width: 75ch;
  }
  .small {
    font-size: var(--text-xs);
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
  fieldset {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: var(--space-2) var(--space-3);
  }
  .checks {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    gap: 2px var(--space-3);
    max-height: 220px;
    overflow: auto;
  }
  .checks.objectives {
    grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  }
  .list-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
  .suggestions {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .suggestions li {
    display: flex;
    gap: var(--space-3);
    align-items: center;
    border-bottom: 1px solid var(--border);
    padding-bottom: var(--space-2);
  }
  table {
    border-collapse: collapse;
    width: 100%;
  }
  th,
  td {
    text-align: start;
    padding: 6px var(--space-2);
    border-bottom: 1px solid var(--border);
  }
  th {
    font-size: var(--text-xs);
    color: var(--text-muted);
  }
  .num {
    text-align: end;
  }
  .clickable {
    cursor: pointer;
  }
  .clickable:hover {
    background: var(--surface-sunken);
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
  .badge.closed {
    color: var(--text-muted);
  }
</style>
