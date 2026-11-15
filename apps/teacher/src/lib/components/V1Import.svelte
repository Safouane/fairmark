<script lang="ts">
  import type { V1ImportReport } from '@fairmark/db';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import FileUp from '@lucide/svelte/icons/file-up';
  import { isTauri } from '@tauri-apps/api/core';
  import { app } from '#lib/app-state.svelte.ts';
  import { pickFolder } from '#lib/platform/collect.ts';
  import { t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';
  import { loadV1File, loadV1Folder, runV1Import, summarize, type V1Source } from '#lib/v1-import.ts';

  const desktop = isTauri();
  let source = $state<V1Source | null>(null);
  let busy = $state(false);
  let step = $state<'backup' | 'images' | 'data' | null>(null);
  let fraction = $state(0);
  let report = $state<V1ImportReport | null>(null);
  let fileInput = $state<HTMLInputElement | null>(null);

  const summary = $derived(source ? summarize(source.dump) : null);

  async function load(fn: () => Promise<V1Source>) {
    busy = true;
    report = null;
    try {
      source = await fn();
    } catch (err) {
      toasts.show((err as Error)?.message === 'not_v1' ? t('v1.notV1') : errorMessage(err), { tone: 'error' });
    } finally {
      busy = false;
    }
  }

  async function chooseFolder() {
    const dir = await pickFolder();
    if (dir) await load(() => loadV1Folder(dir));
  }

  async function start() {
    if (!source) return;
    busy = true;
    try {
      report = await runV1Import(app.store!, source, (x, s) => ((fraction = x), (step = s)));
      source = null;
      await app.changed();
      toasts.show(t('v1.done'), { tone: 'success' });
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error', ms: 10_000 });
    } finally {
      busy = false;
      step = null;
    }
  }

  const reasonKey = (r: string) => `v1.reason.${r}` as 'v1.reason.unknown_type';
</script>

<div class="v1">
  <p class="muted">{t('v1.intro')}</p>

  {#if !source && !report}
    <div class="row">
      {#if desktop}
        <button class="btn" disabled={busy} onclick={chooseFolder}><FolderOpen size={16} /> {t('v1.chooseFolder')}</button>
      {:else}
        <button class="btn" disabled={busy} onclick={() => fileInput?.click()}><FileUp size={16} /> {t('v1.chooseFile')}</button>
        <input bind:this={fileInput} class="visually-hidden" type="file" accept=".sqlite3,.db,.sqlite" onchange={(e) => e.currentTarget.files?.[0] && load(() => loadV1File(e.currentTarget.files![0]!))} />
      {/if}
    </div>
    <p class="muted small">{desktop ? t('v1.folderHint') : t('v1.previewHint')}</p>
  {/if}

  {#if source && summary}
    <div class="found">
      <p><strong>{t('v1.found')}</strong> <code dir="ltr">{source.label}</code></p>
      <ul>
        <li>{t('v1.count.questions', { n: summary.questions, banks: summary.banks, images: summary.images })}</li>
        <li>{t('v1.count.exams', { n: summary.exams })}</li>
        <li>{t('v1.count.students', { n: summary.students })}</li>
        <li>{t('v1.count.results', { n: summary.results })}</li>
      </ul>
      <p class="muted small">{t('v1.before')}</p>
      <div class="row">
        <button class="btn primary" disabled={busy} onclick={start}>{t('v1.import')}</button>
        <button class="btn ghost" disabled={busy} onclick={() => (source = null)}>{t('editor.cancel')}</button>
      </div>
      {#if step}
        <p class="small" role="status">{t(`v1.step.${step}`)}{step === 'images' ? ` ${Math.round(fraction * 100)} %` : ''}</p>
      {/if}
    </div>
  {/if}

  {#if report}
    <div class="report" role="status">
      <p><strong>{t('v1.reportTitle')}</strong></p>
      <ul>
        <li>{t('v1.r.questions', { n: report.questions, banks: report.banks })}</li>
        <li>{t('v1.r.exams', { n: report.exams, v: report.versions })}</li>
        <li>{t('v1.r.students', { n: report.students, c: report.classes })}</li>
        <li>{t('v1.r.results', { n: report.submissions, ai: report.aiGrades, teacher: report.teacherChanges })}</li>
        <li class:ok={!report.mismatches.length} class:warn={report.mismatches.length > 0}>
          {report.mismatches.length ? t('v1.r.mismatches', { n: report.mismatches.length }) : t('v1.r.gradesKept')}
        </li>
      </ul>
      {#if report.mismatches.length}
        <ul class="small">
          {#each report.mismatches as m (m.student + m.exam)}<li>{m.exam} · {m.student} : v1 {m.v1} → {m.fairmark}</li>{/each}
        </ul>
        <p class="muted small">{t('v1.r.mismatchHint')}</p>
      {/if}
      {#if report.unlistedStudents.length}<p class="small">{t('v1.r.unlisted', { n: report.unlistedStudents.length, list: report.unlistedStudents.slice(0, 10).join(', ') })}</p>{/if}
      {#if report.missingImages}<p class="small warn">{t('v1.r.missingImages', { n: report.missingImages })}</p>{/if}
      {#if report.skipped.length}
        <details>
          <summary>{t('v1.r.skipped', { n: report.skipped.length })}</summary>
          <ul class="small">{#each report.skipped as s (s.v1Id)}<li>#{s.v1Id} « {s.text} » — {t(reasonKey(s.reason))}</li>{/each}</ul>
        </details>
      {/if}
      {#if report.warnings.length}<p class="muted small">{t('v1.r.adjusted', { n: report.warnings.length })}</p>{/if}
      <p class="muted small">{t('v1.r.next')}</p>
    </div>
  {/if}
</div>

<style>
  .v1 {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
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
  .row {
    display: flex;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
  .found,
  .report {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: var(--space-3);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  ul {
    margin: 0;
    padding-inline-start: var(--space-4);
  }
  .ok {
    color: var(--success);
  }
  .warn {
    color: var(--warning);
  }
  code {
    overflow-wrap: anywhere;
  }
</style>
