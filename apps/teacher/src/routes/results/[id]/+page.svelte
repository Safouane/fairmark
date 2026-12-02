<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { deleteSubmission, getSubmission, overrideAnswer, type AnswerDetail, type SubmissionDetail } from '@fairmark/db';
  import { submissionScore } from '@fairmark/core/analytics';
  import ArrowLeft from '@lucide/svelte/icons/arrow-left';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { app } from '#lib/app-state.svelte.ts';
  import { prefs, t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';
  import { richHtml } from '#lib/rich-html.ts';
  import ResponseView from '#lib/components/ResponseView.svelte';
  import AiGradeView from '#lib/components/AiGradeView.svelte';

  const id = $derived(page.params.id!);
  let sub = $state<SubmissionDetail | null>(null);
  let edit = $state<{ answerId: string; points: string; reason: string } | null>(null);
  let removing = $state<{ reason: string } | null>(null);

  $effect(() => {
    const sid = id;
    void app.revision;
    void (async () => (sub = await getSubmission(await app.db, sid)))();
  });

  const score = $derived(
    sub ? submissionScore({ id: sub.id, studentIds: [], items: sub.answers.map((a) => ({ pos: a.pos, points: a.finalPoints, max: a.maxPoints, status: a.status, response: a.response })) }) : null,
  );

  async function saveOverride(clear = false) {
    if (!edit) return;
    try {
      const pts = clear ? null : Number(edit.points.replace(',', '.'));
      if (!clear && !Number.isFinite(pts)) throw new Error(t('err.pointsRange'));
      await overrideAnswer(await app.db, edit.answerId, pts, edit.reason);
      edit = null;
      await app.changed();
      toasts.show(t('results.overrideSaved'), { tone: 'success' });
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    }
  }

  async function remove() {
    if (!sub || !removing) return;
    try {
      await deleteSubmission(await app.db, sub.id, removing.reason);
      await app.changed();
      toasts.show(t('results.deleted'), { tone: 'success' });
      goto('/results');
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    }
  }

  const statusKey = (a: AnswerDetail) => (a.overridePoints !== null ? 'reviewed' : a.status) as 'graded';
  const fmt = $derived(new Intl.DateTimeFormat(prefs.lang === 'ar' ? 'ar-MA' : prefs.lang, { dateStyle: 'medium', timeStyle: 'short' }));
  const focusEvents = $derived(sub?.events.filter((e) => e.kind === 'blur' || e.kind === 'hidden') ?? []);
</script>

<svelte:head><title>{t('results.detail')} · Fairmark</title></svelte:head>

{#if sub && score}
  <div class="page">
    <header class="head">
      <a class="btn ghost icon" href="/results" aria-label={t('results.title')}><ArrowLeft size={18} /></a>
      <div class="who">
        <h1>{sub.students.map((s) => `${s.lastName} ${s.firstName}`).join(' & ')}</h1>
        <p class="muted">
          {sub.students[0]?.className} · {sub.snapshot.title} · v{sub.snapshot.n} · {t('results.receivedAt', { date: fmt.format(new Date(sub.receivedAt)) })}
          {#if sub.device} · {sub.device}{/if}
        </p>
      </div>
      <div class="score">
        <span class="big tabular">{score.on20.toFixed(2)}</span><span class="muted">/ 20</span>
        <span class="muted tabular">{score.points} / {score.max} pts</span>
        {#if score.pending}<span class="badge warn">{t('results.pending', { n: score.pending })}</span>{/if}
      </div>
    </header>

    {#if focusEvents.length}
      <p class="telemetry">{t('results.focusDetail', { n: focusEvents.length })}</p>
    {/if}

    {#each sub.snapshot.items as item, i (item.pos)}
      {@const a = sub.answers.find((x) => x.pos === item.pos)}
      <section class="item" id="q{item.pos}">
        <header class="item-head">
          <span class="num">{t('question.label', { n: i + 1 })}</span>
          <span class="muted">{t(`type.${item.payload.type}`)}</span>
          <span class="grow"></span>
          {#if a}
            <span class="status {statusKey(a)}">{t(`results.st.${statusKey(a)}`)}</span>
            <span class="pts tabular">{(a.status === 'needs_ai' || (a.status === 'needs_review' && a.aiPoints === null)) && a.overridePoints === null ? '–' : a.finalPoints} / {a.maxPoints}</span>
            <button class="btn" onclick={() => (edit = { answerId: a.id, points: String(a.overridePoints ?? a.finalPoints), reason: a.overrideReason ?? '' })}>{t('results.adjust')}</button>
          {/if}
        </header>
        <div class="stem rich-content" use:richHtml={{ html: item.stemHtml }}></div>
        <ResponseView {item} response={a?.response} paper={sub.device === 'paper'} />
        {#if a?.ai}<AiGradeView ai={a.ai} {item} />{/if}
        {#if a?.overrideReason}
          <p class="reason">{t('results.overrideReason', { from: a.autoPoints ?? a.aiPoints ?? '–', to: a.overridePoints ?? '', reason: a.overrideReason })}</p>
        {/if}
        {#if item.modelAnswer && (item.payload.type === 'SHORT_ANSWER' || item.payload.type === 'ESSAY' || item.payload.type === 'CODE')}
          <details class="model"><summary>{t('editor.modelAnswer')}</summary><p>{item.modelAnswer}</p></details>
        {/if}
        {#if edit && a && edit.answerId === a.id}
          <form class="override" onsubmit={(e) => (e.preventDefault(), saveOverride())}>
            <label class="field"><span>{t('results.newPoints', { max: a.maxPoints })}</span><input class="input pts-in" inputmode="decimal" bind:value={edit.points} required /></label>
            <label class="field grow"><span>{t('results.reason')}</span><input class="input" bind:value={edit.reason} required placeholder={t('results.reasonHint')} /></label>
            <button class="btn primary" type="submit">{t('editor.save')}</button>
            {#if a.overridePoints !== null}<button class="btn" type="button" onclick={() => saveOverride(true)}>{t('results.clearOverride')}</button>{/if}
            <button class="btn ghost" type="button" onclick={() => (edit = null)}>{t('editor.cancel')}</button>
          </form>
        {/if}
      </section>
    {/each}

    <section class="danger-zone">
      {#if removing}
        <form class="override" onsubmit={(e) => (e.preventDefault(), remove())}>
          <label class="field grow"><span>{t('results.deleteReason')}</span><input class="input" bind:value={removing.reason} required /></label>
          <button class="btn primary" type="submit">{t('bank.delete')}</button>
          <button class="btn ghost" type="button" onclick={() => (removing = null)}>{t('editor.cancel')}</button>
        </form>
      {:else}
        <button class="btn ghost danger" onclick={() => (removing = { reason: '' })}><Trash2 size={16} /> {t('results.deleteSubmission')}</button>
        <p class="muted">{t('results.deleteHint')}</p>
      {/if}
      <p class="muted hash">sha256 {sub.fileSha256}</p>
    </section>
  </div>
{:else}
  <p class="muted">{t('common.loading')}</p>
{/if}

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    max-width: 960px;
  }
  .head {
    display: flex;
    align-items: flex-start;
    gap: var(--space-3);
  }
  .who {
    flex: 1;
  }
  h1 {
    font-size: var(--text-xl);
  }
  .score {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
  }
  .big {
    font: 700 2rem / 1 var(--font-display);
    color: var(--primary);
  }
  .muted {
    color: var(--text-muted);
    font-size: var(--text-xs);
  }
  a.btn {
    text-decoration: none;
  }
  .telemetry {
    color: var(--warning);
    font-size: var(--text-xs);
  }
  .item {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .item-head {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }
  .num {
    font-weight: 700;
    color: var(--primary);
  }
  .grow {
    flex: 1;
  }
  .pts {
    font-weight: 700;
  }
  .status {
    font-size: var(--text-xs);
    font-weight: 600;
    border-radius: var(--radius-full);
    padding: 1px 8px;
    border: 1px solid var(--border-strong);
  }
  .status.needs_ai,
  .status.needs_review {
    color: var(--warning);
    border-color: var(--warning);
  }
  .status.reviewed {
    color: var(--info);
    border-color: var(--info);
  }
  .status.graded {
    color: var(--success);
    border-color: var(--success);
  }
  .badge {
    font-size: var(--text-xs);
    border: 1px solid var(--warning);
    color: var(--warning);
    border-radius: var(--radius-full);
    padding: 1px 8px;
    margin-top: 4px;
  }
  .reason {
    font-size: var(--text-xs);
    color: var(--info);
  }
  .model p {
    white-space: pre-wrap;
    color: var(--text-muted);
  }
  .override {
    display: flex;
    gap: var(--space-2);
    align-items: flex-end;
    flex-wrap: wrap;
    border-top: 1px dashed var(--border);
    padding-top: var(--space-3);
  }
  .override .grow {
    flex: 1;
    min-width: 220px;
  }
  .pts-in {
    width: 90px;
  }
  .danger-zone {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .hash {
    font-family: var(--font-mono);
    overflow-wrap: anywhere;
  }
</style>
