<script lang="ts">
  import { logSession, reopenSession, type LessonSession } from '@fairmark/db';
  import Check from '@lucide/svelte/icons/check';
  import CheckCheck from '@lucide/svelte/icons/check-check';
  import MoreHorizontal from '@lucide/svelte/icons/ellipsis';
  import Undo from '@lucide/svelte/icons/undo-2';
  import { app } from '#lib/app-state.svelte.ts';
  import { prefs, t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';
  import type { LessonOption } from '#lib/planning.ts';

  let {
    session,
    suggestion = null,
    lessons = [],
    showDate = false,
  }: {
    session: LessonSession;
    /** What the progression says this session should cover. */
    suggestion?: { nodeId: string; title: string; continuing: boolean } | null;
    /** The class's lessons, to pick another one. */
    lessons?: LessonOption[];
    showDate?: boolean;
  } = $props();

  type Mode = null | 'more' | 'postponed' | 'cancelled' | 'reopen';
  let mode = $state<Mode>(null);
  let nodeId = $state('');
  let done = $state(false);
  let note = $state('');
  let reason = $state('');
  let busy = $state(false);

  const dateFmt = $derived(new Intl.DateTimeFormat(prefs.lang === 'ar' ? 'ar-MA' : prefs.lang, { weekday: 'short', day: 'numeric', month: 'short' }));
  const fmtDate = (d: string) => dateFmt.format(new Date(`${d}T12:00:00`));

  function open(m: Mode) {
    mode = mode === m ? null : m;
    nodeId = suggestion?.nodeId ?? lessons[0]?.nodeId ?? '';
    done = false;
    note = '';
    reason = '';
  }

  async function run(fn: () => Promise<unknown>, message: string) {
    busy = true;
    try {
      await fn();
      mode = null;
      await app.changed();
      toasts.show(message, { tone: 'success', ms: 2500 });
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    } finally {
      busy = false;
    }
  }

  const deliver = (id: string, finished: boolean, text = '') =>
    run(() => logSession(app.store!, session.id, { status: 'delivered', nodes: [{ nodeId: id, done: finished }], note: text }), t('session.logged'));
  const skip = (status: 'postponed' | 'cancelled') => run(() => logSession(app.store!, session.id, { status, reason }), t('session.logged'));
  const reopen = () => run(() => reopenSession(app.store!, session.id, reason), t('session.reopened'));
</script>

<article class="session {session.status}">
  <header>
    <div class="when">
      {#if showDate}<span class="date">{fmtDate(session.date)}</span>{/if}
      <span class="period tabular" dir="ltr">{session.period ?? '—'}</span>
    </div>
    <strong class="class">{session.className}</strong>
    <span class="grow"></span>
    {#if session.status !== 'planned'}
      <span class="badge {session.status}">{t(`session.status.${session.status}`)}</span>
    {/if}
  </header>

  {#if session.status === 'planned'}
    {#if suggestion}
      <p class="lesson">
        <span dir="auto">{suggestion.title}</span>
        {#if suggestion.continuing}<span class="muted">· {t('session.continuing')}</span>{/if}
      </p>
      <div class="actions">
        <button class="btn primary" disabled={busy} onclick={() => deliver(suggestion.nodeId, false)} title={t('session.deliveredHint')}><Check size={15} /> {t('session.delivered')}</button>
        <button class="btn" disabled={busy} onclick={() => deliver(suggestion.nodeId, true)}><CheckCheck size={15} /> {t('session.deliveredDone')}</button>
        <button class="btn ghost icon" aria-label={t('session.more')} title={t('session.more')} aria-expanded={mode !== null} onclick={() => open('more')}><MoreHorizontal size={16} /></button>
      </div>
    {:else}
      <p class="muted small">{lessons.length ? t('session.noSuggestion') : t('session.noProgression')}</p>
      <div class="actions">
        <button class="btn primary" disabled={busy || !lessons.length} onclick={() => open('more')}>{t('session.log')}</button>
      </div>
    {/if}

    {#if mode === 'more'}
      <form class="more" onsubmit={(e) => (e.preventDefault(), deliver(nodeId, done, note))}>
        {#if lessons.length}
          <label class="field">
            <span>{t('session.lesson')}</span>
            <select class="select" bind:value={nodeId} required>
              {#each lessons as l (l.nodeId)}<option value={l.nodeId}>{l.code ? `${l.code} · ` : ''}{l.title}</option>{/each}
            </select>
          </label>
          <label class="check"><input type="checkbox" bind:checked={done} /> {t('session.lessonFinished')}</label>
          <label class="field">
            <span>{t('session.note')}</span>
            <input class="input" bind:value={note} placeholder={t('session.notePlaceholder')} maxlength="1000" />
          </label>
          <div class="actions">
            <button class="btn primary" type="submit" disabled={busy || !nodeId}>{t('session.delivered')}</button>
          </div>
        {/if}
        <div class="actions">
          <button class="btn ghost" type="button" onclick={() => (mode = 'postponed')}>{t('session.postpone')}</button>
          <button class="btn ghost" type="button" onclick={() => (mode = 'cancelled')}>{t('session.cancel')}</button>
        </div>
      </form>
    {/if}
    {#if mode === 'postponed' || mode === 'cancelled'}
      {@const status = mode}
      <form class="more" onsubmit={(e) => (e.preventDefault(), skip(status))}>
        <label class="field">
          <span>{t('session.reason')}</span>
          <!-- svelte-ignore a11y_autofocus -->
          <input class="input" bind:value={reason} required autofocus placeholder={t('session.reasonPlaceholder')} />
        </label>
        <div class="actions">
          <button class="btn primary" type="submit" disabled={busy}>{t(status === 'postponed' ? 'session.postpone' : 'session.cancel')}</button>
          <button class="btn ghost" type="button" onclick={() => (mode = null)}>{t('editor.cancel')}</button>
        </div>
      </form>
    {/if}
  {:else}
    {#if session.nodes.length}
      <ul class="taught">
        {#each session.nodes as n (n.nodeId)}
          <li dir="auto">{n.code ? `${n.code} · ` : ''}{n.title}{#if n.done} <span class="done">· {t('session.finished')}</span>{/if}</li>
        {/each}
      </ul>
    {/if}
    {#if session.reason}<p class="muted small">{t('session.reason')} : {session.reason}</p>{/if}
    {#if session.note}<p class="small" dir="auto">{session.note}</p>{/if}
    {#if mode === 'reopen'}
      <form class="more" onsubmit={(e) => (e.preventDefault(), reopen())}>
        <label class="field">
          <span>{t('session.reopenReason')}</span>
          <!-- svelte-ignore a11y_autofocus -->
          <input class="input" bind:value={reason} required autofocus />
        </label>
        <div class="actions">
          <button class="btn primary" type="submit" disabled={busy}>{t('session.reopen')}</button>
          <button class="btn ghost" type="button" onclick={() => (mode = null)}>{t('editor.cancel')}</button>
        </div>
      </form>
    {:else}
      <div class="actions"><button class="btn ghost" onclick={() => open('reopen')}><Undo size={14} /> {t('session.reopen')}</button></div>
    {/if}
  {/if}
</article>

<style>
  .session {
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    padding: var(--space-3);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    background: var(--surface);
  }
  .session.delivered {
    border-inline-start: 3px solid var(--success);
  }
  .session.postponed,
  .session.cancelled {
    border-inline-start: 3px solid var(--warning);
  }
  header {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
    flex-wrap: wrap;
  }
  .when {
    display: flex;
    gap: var(--space-2);
    color: var(--text-muted);
    font-size: var(--text-sm);
  }
  .date {
    font-weight: 600;
    color: var(--text);
  }
  .grow {
    flex: 1;
  }
  p {
    margin: 0;
  }
  .lesson {
    font-weight: 500;
  }
  .muted {
    color: var(--text-muted);
  }
  .small {
    font-size: var(--text-xs);
  }
  .actions {
    display: flex;
    gap: var(--space-2);
    flex-wrap: wrap;
    align-items: center;
  }
  .more {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    border-top: 1px dashed var(--border);
    padding-top: var(--space-2);
  }
  .badge {
    font-size: var(--text-xs);
    padding: 1px 8px;
    border-radius: 999px;
    border: 1px solid currentColor;
  }
  .badge.delivered {
    color: var(--success);
  }
  .badge.postponed,
  .badge.cancelled {
    color: var(--warning);
  }
  .taught {
    margin: 0;
    padding-inline-start: var(--space-4);
    font-size: var(--text-sm);
  }
  .done {
    color: var(--success);
  }
</style>
