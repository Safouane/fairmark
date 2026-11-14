<script lang="ts">
  import { toasts } from '#lib/toast.svelte.ts';
</script>

<div class="toasts" aria-live="polite">
  {#each toasts.items as toast (toast.id)}
    <div class="toast {toast.tone}" role={toast.tone === 'error' ? 'alert' : 'status'}>
      <span>{toast.message}</span>
      {#if toast.action}
        <button
          onclick={async () => {
            toasts.dismiss(toast.id);
            await toast.action?.run();
          }}>{toast.action.label}</button
        >
      {/if}
      <button class="x" aria-label="×" onclick={() => toasts.dismiss(toast.id)}>×</button>
    </div>
  {/each}
</div>

<style>
  .toasts {
    position: fixed;
    inset-block-end: var(--space-5);
    inset-inline-start: 50%;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    z-index: 50;
  }
  :global([dir='rtl']) .toasts {
    transform: translateX(50%);
  }
  .toast {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    background: var(--text);
    color: var(--bg);
    padding: var(--space-2) var(--space-3) var(--space-2) var(--space-4);
    border-radius: var(--radius-sm);
    box-shadow: 0 6px 24px rgb(0 0 0 / 0.18);
    min-width: 280px;
    white-space: pre-line;
  }
  .toast.error {
    background: var(--danger);
    color: #fff;
  }
  .toast span {
    flex: 1;
  }
  button {
    background: none;
    border: 0;
    color: inherit;
    font-weight: 700;
    cursor: pointer;
    padding: 4px 8px;
    border-radius: var(--radius-sm);
    text-decoration: underline;
  }
  .x {
    text-decoration: none;
    opacity: 0.7;
  }
</style>
