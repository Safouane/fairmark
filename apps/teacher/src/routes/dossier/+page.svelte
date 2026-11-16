<script lang="ts">
  import { ANCHOR_KINDS, getCalendar, listAnchors, listClasses, recordAnchor, unloggedSessions, type Anchor, type AnchorKind, type ClassSummary } from '@fairmark/db';
  import { LANG_LABELS, LANGS } from '@fairmark/core/i18n';
  import type { Lang } from '@fairmark/core/schema';
  import FolderLock from '@lucide/svelte/icons/folder-lock';
  import Printer from '@lucide/svelte/icons/printer';
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import ShieldX from '@lucide/svelte/icons/shield-x';
  import X from '@lucide/svelte/icons/x';
  import { app } from '#lib/app-state.svelte.ts';
  import { exportDossier, previewReport, type DossierOptions } from '#lib/dossier/export.ts';
  import { todayIso } from '#lib/planning.ts';
  import { prefs, t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';
  import SortButton from '#lib/components/SortButton.svelte';
  import { TableSort } from '#lib/sort.svelte.ts';

  const anchorSort = new TableSort<'date' | 'kind' | 'code' | 'seq' | 'note'>('dossier.anchors');

  const today = todayIso();
  let classes = $state<ClassSummary[]>([]);
  let anchors = $state<Anchor[]>([]);
  let unlogged = $state(0);
  let busy = $state(false);
  let preview = $state<string | null>(null);
  let frame = $state<HTMLIFrameElement | null>(null);
  let form = $state({ teacher: '', school: '', subject: '', from: '', to: today, classIds: [] as string[], lang: prefs.lang as Lang, pseudonymize: false, includeAnswers: true });
  let anchor = $state({ code: '', kind: 'inspection' as AnchorKind, note: '' });
  let loaded = false;

  $effect(() => {
    void app.revision;
    void (async () => {
      const db = await app.db;
      classes = await listClasses(db);
      anchors = (await listAnchors(db)).slice(0, 30);
      unlogged = (await unloggedSessions(db, today)).length;
      if (!loaded) {
        loaded = true;
        const cal = await getCalendar(db, today);
        form.from = cal.start;
        form.teacher = (await db.getMeta('teacher_name')) ?? '';
        form.school = (await db.getMeta('school_name')) ?? '';
        form.subject = (await db.getMeta('dossier_subject')) ?? '';
        form.classIds = classes.map((c) => c.id);
      }
    })();
  });

  $effect(() => {
    if (app.phase === 'ready' && !app.verdict) void app.verify();
  });

  async function options(): Promise<DossierOptions> {
    const db = await app.db;
    await db.setMeta('teacher_name', form.teacher.trim());
    await db.setMeta('school_name', form.school.trim());
    await db.setMeta('dossier_subject', form.subject.trim());
    const f = $state.snapshot(form);
    return { scope: { from: f.from, to: f.to, classIds: f.classIds }, lang: f.lang, pseudonymize: f.pseudonymize, includeAnswers: f.includeAnswers, teacher: f.teacher.trim(), school: f.school.trim(), subject: f.subject.trim(), appVersion: app.info?.version ?? 'dev' };
  }

  async function run(fn: () => Promise<void>) {
    busy = true;
    try {
      await fn();
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    } finally {
      busy = false;
    }
  }

  const openPreview = () => run(async () => void (preview = await previewReport(await app.db, await options())));
  const doExport = () =>
    run(async () => {
      const r = await exportDossier(await app.db, await options());
      await app.changed();
      if (r.saved) toasts.show(t('dossier.exported', { code: r.headCode, n: r.files }), { tone: 'success', ms: 10_000 });
    });
  const saveAnchor = () =>
    run(async () => {
      const seq = await recordAnchor(await app.db, anchor.code, anchor.kind, anchor.note);
      anchor = { code: '', kind: anchor.kind, note: '' };
      await app.changed();
      toasts.show(t('dossier.anchorSaved', { seq }), { tone: 'success' });
    });

  const toggle = (id: string) => (form.classIds = form.classIds.includes(id) ? form.classIds.filter((x) => x !== id) : [...form.classIds, id]);
  const dateFmt = $derived(new Intl.DateTimeFormat(prefs.lang === 'ar' ? 'ar-MA' : prefs.lang, { dateStyle: 'medium', timeStyle: 'short' }));
</script>

<svelte:head><title>{t('nav.dossier')} · Fairmark</title></svelte:head>

<div class="page">
  <h1>{t('dossier.title')}</h1>
  <p class="muted intro">{t('dossier.intro')}</p>

  <div class="grid">
    <section class="panel">
      <h2>{t('dossier.readiness')}</h2>
      <p class="line">
        {#if app.verdict?.ok}<ShieldCheck size={18} class="ok" /> {t('dossier.chainOk', { n: app.verdict.length })}
        {:else if app.verdict}<ShieldX size={18} class="bad" /> <span class="bad">{t('dossier.chainBad')}</span>
        {:else}{t('common.loading')}{/if}
      </p>
      {#if unlogged}<p class="line warn">{t('today.unlogged', { n: unlogged })} · <a href="/">{t('today.fillIn')}</a></p>{:else}<p class="line">{t('dossier.logComplete')}</p>{/if}
      {#if app.log?.code}<p class="line">{t('dossier.todayCode')} <code dir="ltr">{app.log.code}</code></p>{/if}
    </section>

    <form class="panel wide" onsubmit={(e) => (e.preventDefault(), doExport())}>
      <h2>{t('dossier.export')}</h2>
      <div class="row">
        <label class="field grow"><span>{t('dossier.teacher')}</span><input class="input" bind:value={form.teacher} /></label>
        <label class="field grow"><span>{t('dossier.school')}</span><input class="input" bind:value={form.school} /></label>
        <label class="field grow"><span>{t('prog.subject')}</span><input class="input" bind:value={form.subject} /></label>
      </div>
      <div class="row">
        <label class="field"><span>{t('tt.from')}</span><input class="input" type="date" bind:value={form.from} required /></label>
        <label class="field"><span>{t('tt.to')}</span><input class="input" type="date" bind:value={form.to} required /></label>
        <label class="field"><span>{t('settings.language')}</span><select class="select" bind:value={form.lang}>{#each LANGS as l (l)}<option value={l}>{LANG_LABELS[l]}</option>{/each}</select></label>
      </div>
      <fieldset>
        <legend>{t('dossier.classes')}</legend>
        <div class="checks">
          {#each classes as c (c.id)}<label class="check"><input type="checkbox" checked={form.classIds.includes(c.id)} onchange={() => toggle(c.id)} /> {c.name}</label>{/each}
        </div>
      </fieldset>
      <label class="check"><input type="checkbox" bind:checked={form.pseudonymize} /> {t('dossier.pseudonymize')}</label>
      <label class="check"><input type="checkbox" bind:checked={form.includeAnswers} /> {t('dossier.includeAnswers')}</label>
      <p class="muted small">{t('dossier.contents')}</p>
      <div class="row">
        <button class="btn primary" type="submit" disabled={busy || !form.classIds.length}><FolderLock size={16} /> {t('dossier.exportButton')}</button>
        <button class="btn" type="button" disabled={busy || !form.classIds.length} onclick={openPreview}><Printer size={16} /> {t('dossier.preview')}</button>
      </div>
    </form>

    <section class="panel wide">
      <h2>{t('dossier.anchors')}</h2>
      <p class="muted small">{t('dossier.anchorsHint')}</p>
      <form class="row" onsubmit={(e) => (e.preventDefault(), saveAnchor())}>
        <label class="field"><span>{t('dossier.code')}</span><input class="input" dir="ltr" bind:value={anchor.code} required placeholder="K7QM-3ZP9-XA" /></label>
        <label class="field"><span>{t('support.kind')}</span><select class="select" bind:value={anchor.kind}>{#each ANCHOR_KINDS as k (k)}<option value={k}>{t(`dossier.anchor.${k}`)}</option>{/each}</select></label>
        <label class="field grow"><span>{t('session.note')}</span><input class="input" bind:value={anchor.note} /></label>
        <button class="btn" type="submit" disabled={busy}>{t('dossier.anchorSave')}</button>
      </form>
      {#if anchors.length}
        <table>
          <thead>
            <tr>
              <th aria-sort={anchorSort.aria('date')}><SortButton sort={anchorSort} key="date">{t('log.date')}</SortButton></th>
              <th aria-sort={anchorSort.aria('kind')}><SortButton sort={anchorSort} key="kind">{t('support.kind')}</SortButton></th>
              <th aria-sort={anchorSort.aria('code')}><SortButton sort={anchorSort} key="code">{t('dossier.code')}</SortButton></th>
              <th aria-sort={anchorSort.aria('seq')}><SortButton sort={anchorSort} key="seq">#</SortButton></th>
              <th aria-sort={anchorSort.aria('note')}><SortButton sort={anchorSort} key="note">{t('session.note')}</SortButton></th>
            </tr>
          </thead>
          <tbody>
            {#each anchorSort.apply(anchors, { date: (a) => a.at, kind: (a) => t(`dossier.anchor.${a.kind as 'checkpoint'}`), code: (a) => a.code, seq: (a) => a.targetSeq, note: (a) => a.note }) as a (a.seq)}
              <tr><td>{dateFmt.format(new Date(a.at))}</td><td>{t(`dossier.anchor.${a.kind as AnchorKind | 'checkpoint'}`)}</td><td><code dir="ltr">{a.code}</code></td><td class="tabular">{a.targetSeq}</td><td>{a.note ?? ''}</td></tr>
            {/each}
          </tbody>
        </table>
      {/if}
    </section>
  </div>
</div>

{#if preview}
  <div class="overlay" role="dialog" aria-modal="true" aria-label={t('dossier.preview')}>
    <div class="bar">
      <strong>{t('dossier.preview')}</strong>
      <span class="muted small">{t('dossier.printHint')}</span>
      <span class="grow"></span>
      <button class="btn primary" onclick={() => frame?.contentWindow?.print()}><Printer size={16} /> {t('dossier.print')}</button>
      <button class="btn ghost icon" aria-label={t('common.close')} onclick={() => (preview = null)}><X size={18} /></button>
    </div>
    <iframe bind:this={frame} title={t('dossier.preview')} srcdoc={preview}></iframe>
  </div>
{/if}

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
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
  p {
    margin: 0;
  }
  .muted {
    color: var(--text-muted);
  }
  .intro {
    max-width: 80ch;
  }
  .small {
    font-size: var(--text-xs);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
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
  .line {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .line :global(.ok) {
    color: var(--success);
  }
  .bad,
  .line :global(.bad) {
    color: var(--danger);
  }
  .warn {
    color: var(--warning);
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
  fieldset {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: var(--space-2) var(--space-3);
  }
  .checks {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-4);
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
  .overlay {
    position: fixed;
    inset: 0;
    z-index: 50;
    background: var(--bg);
    display: flex;
    flex-direction: column;
  }
  .overlay .bar {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-4);
    border-bottom: 1px solid var(--border);
    background: var(--surface);
  }
  iframe {
    flex: 1;
    border: 0;
    background: #fff;
  }
</style>
