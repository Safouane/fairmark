<script lang="ts">
  import Check from '@lucide/svelte/icons/check';
  import Copy from '@lucide/svelte/icons/copy';
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import ShieldX from '@lucide/svelte/icons/shield-x';
  import { app } from '#lib/app-state.svelte.ts';
  import { t } from '#lib/prefs.svelte.ts';
  import Card from './Card.svelte';

  let copied = $state(false);
  let verifying = $state(false);

  async function verify() {
    verifying = true;
    try {
      await app.verify();
    } finally {
      verifying = false;
    }
  }

  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch {
      /* clipboard refused: the code stays selectable */
    }
  }
</script>

<Card title={t('record.title')} wide>
  {#if app.phase === 'unavailable'}
    <p class="muted">{t('record.desktopOnly')}</p>
  {:else if app.phase === 'error'}
    <p class="danger" role="alert">{app.error}</p>
  {:else if app.log}
    <div class="row">
      <div class="stat">
        <span class="big tabular">{app.log.length}</span>
        <span class="muted">{t('record.entries', { n: app.log.length })}</span>
      </div>

      {#if app.verdict}
        {#if app.verdict.ok}
          <p class="verdict ok"><ShieldCheck size={18} aria-hidden="true" /> {t('record.verified')}</p>
        {:else}
          <p class="verdict bad" role="alert"><ShieldX size={18} aria-hidden="true" /> {t('record.broken', { seq: app.verdict.seq })}</p>
        {/if}
      {/if}

      <button class="btn" onclick={verify} disabled={verifying}>{t('record.verify')}</button>
    </div>

    {#if app.log.code}
      <div class="code-row">
        <span class="muted">{t('record.code')}</span>
        <code class="code" dir="ltr">{app.log.code}</code>
        <button class="btn ghost" onclick={() => copy(app.log!.code!)}>
          {#if copied}<Check size={16} aria-hidden="true" /> {t('record.copied')}{:else}<Copy size={16} aria-hidden="true" /> {t('record.copy')}{/if}
        </button>
      </div>
      <p class="muted hint">{t('record.hint')}</p>
    {/if}
  {:else}
    <p class="muted">…</p>
  {/if}
</Card>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: var(--space-5);
    flex-wrap: wrap;
  }
  .stat {
    display: flex;
    align-items: baseline;
    gap: var(--space-2);
  }
  .big {
    font: 700 var(--text-2xl) / 1 var(--font-display);
  }
  .muted {
    color: var(--text-muted);
  }
  .danger {
    color: var(--danger);
  }
  .verdict {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    font-weight: 600;
  }
  .ok {
    color: var(--success);
  }
  .bad {
    color: var(--danger);
  }
  .btn {
    margin-inline-start: auto;
    background: var(--primary);
    color: var(--primary-fg);
    border: 0;
    border-radius: var(--radius-sm);
    padding: 7px var(--space-4);
    font-weight: 600;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
  }
  .btn:hover:not(:disabled) {
    background: var(--primary-hover);
  }
  .btn:disabled {
    opacity: 0.6;
    cursor: progress;
  }
  .btn.ghost {
    margin-inline-start: 0;
    background: transparent;
    color: var(--primary);
    border: 1px solid var(--border-strong);
  }
  .code-row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    flex-wrap: wrap;
  }
  .code {
    font: 600 var(--text-md) / 1 var(--font-mono);
    letter-spacing: 0.04em;
    padding: var(--space-2) var(--space-3);
    border: 1px dashed var(--border-strong);
    border-radius: var(--radius-sm);
    user-select: all;
  }
  .hint {
    font-size: var(--text-xs);
    max-width: 70ch;
  }
</style>
