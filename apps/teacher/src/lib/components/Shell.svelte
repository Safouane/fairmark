<script lang="ts">
  import type { Snippet } from 'svelte';
  import { page } from '$app/state';
  import Search from '@lucide/svelte/icons/search';
  import { NAV, SETTINGS_NAV, type NavItem } from '#lib/nav.ts';
  import { t } from '#lib/prefs.svelte.ts';
  import { goto } from '$app/navigation';
  import { app } from '#lib/app-state.svelte.ts';
  import { aiWorker } from '#lib/ai-worker.svelte.ts';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import Logo from './Logo.svelte';
  import Toasts from './Toasts.svelte';

  let { children }: { children: Snippet } = $props();

  let searchBox = $state<HTMLInputElement | null>(null);

  function onGlobalKey(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      searchBox?.focus();
    }
  }

  function searchBank(e: SubmitEvent) {
    e.preventDefault();
    const q = searchBox?.value.trim() ?? '';
    goto(`/bank${q ? `?s=${encodeURIComponent(q)}` : ''}`);
  }

  const isActive = (item: NavItem) => (item.href === '/' ? page.url.pathname === '/' : page.url.pathname.startsWith(item.href));
</script>

{#snippet navLink(item: NavItem)}
  {#if item.phase}
    <span class="nav disabled" title={t('nav.soon', { phase: item.phase })} aria-disabled="true">
      <item.icon size={18} aria-hidden="true" />
      <span class="label">{t(item.key)}</span>
      <span class="soon">P{item.phase}</span>
    </span>
  {:else}
    <a class="nav" class:active={isActive(item)} href={item.href} aria-current={isActive(item) ? 'page' : undefined}>
      <item.icon size={18} aria-hidden="true" />
      <span class="label">{t(item.key)}</span>
    </a>
  {/if}
{/snippet}

<svelte:window onkeydown={onGlobalKey} />

<div class="shell">
  <nav class="rail" aria-label="Fairmark">
    <a class="brand" href="/" aria-label="Fairmark">
      <Logo size={28} />
      <span class="wordmark">Fairmark</span>
    </a>
    <div class="items">
      {#each NAV as item (item.href)}
        {@render navLink(item)}
      {/each}
    </div>
    <div class="items bottom">
      {@render navLink(SETTINGS_NAV)}
    </div>
  </nav>

  <div class="main">
    <header class="top">
      <span class="class-switch" title={t('nav.soon', { phase: 4 })}>{t('top.class')} · {t('top.noClass')}</span>
      <form class="search" role="search" onsubmit={searchBank}>
        <Search size={16} aria-hidden="true" />
        <input bind:this={searchBox} type="search" placeholder={t('top.search')} aria-label={t('top.search')} />
        <kbd>Ctrl K</kbd>
      </form>
      {#each aiWorker.runs.slice(0, 1) as r (r.runId)}
        <a class="ai-queue" class:paused={r.state === 'paused'} href="/results?exam={r.examId}" title={r.modelName}>
          <Sparkles size={14} aria-hidden="true" />
          <span class="tabular">{t('top.aiQueue', { done: r.done, total: r.total })}</span>
        </a>
      {/each}
    </header>
    {#if app.mode === 'preview' && app.phase === 'ready'}
      <p class="preview-banner" role="note">{t('preview.banner')}</p>
    {/if}
    <main class="content">
      {@render children()}
    </main>
  </div>
</div>
<Toasts />

<style>
  .ai-queue {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 10px;
    border-radius: 999px;
    border: 1px solid var(--primary);
    color: var(--primary);
    font-size: var(--text-xs);
    font-weight: 600;
    text-decoration: none;
    white-space: nowrap;
  }
  .ai-queue.paused {
    border-color: var(--warning);
    color: var(--warning);
  }
  .shell {
    display: grid;
    grid-template-columns: 232px minmax(0, 1fr);
    min-height: 100vh;
  }
  .rail {
    background: var(--surface-sunken);
    border-inline-end: 1px solid var(--border);
    padding: var(--space-4) var(--space-3);
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    position: sticky;
    top: 0;
    height: 100vh;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-1) var(--space-2) var(--space-4);
    color: var(--text);
    text-decoration: none;
  }
  .wordmark {
    font: 700 1.15rem/1 var(--font-display);
    letter-spacing: -0.01em;
  }
  .items {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .bottom {
    margin-top: auto;
  }
  .nav {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: 8px var(--space-3);
    border-radius: var(--radius-sm);
    color: var(--text-muted);
    text-decoration: none;
    font-weight: 500;
  }
  a.nav:hover {
    background: var(--surface);
    color: var(--text);
  }
  .nav.active {
    background: var(--surface);
    color: var(--text);
    font-weight: 600;
    box-shadow: inset 3px 0 0 var(--accent);
  }
  :global([dir='rtl']) .nav.active {
    box-shadow: inset -3px 0 0 var(--accent);
  }
  .nav.disabled {
    cursor: default;
  }
  .label {
    flex: 1;
    min-width: 0;
  }
  .soon {
    font-size: var(--text-xs);
    color: var(--text-muted);
    border: 1px solid var(--border);
    border-radius: var(--radius-full);
    padding: 0 6px;
  }
  .main {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .top {
    display: flex;
    align-items: center;
    gap: var(--space-4);
    padding: var(--space-3) var(--space-5);
    border-bottom: 1px solid var(--border);
    background: var(--bg);
    position: sticky;
    top: 0;
    z-index: 1;
  }
  .class-switch {
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    padding: 5px var(--space-3);
    color: var(--text-muted);
    white-space: nowrap;
  }
  .search {
    flex: 1;
    max-width: 480px;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    padding: 4px var(--space-3);
    color: var(--text-muted);
    background: var(--surface);
  }
  .search input {
    flex: 1;
    min-width: 0;
    border: 0;
    background: transparent;
    outline: none;
  }
  kbd {
    font: 500 var(--text-xs) / 1 var(--font-mono);
    border: 1px solid var(--border);
    border-radius: 4px;
    padding: 3px 5px;
  }
  .preview-banner {
    margin: 0;
    padding: 6px var(--space-5);
    font-size: var(--text-xs);
    background: color-mix(in srgb, var(--accent) 22%, var(--bg));
    color: var(--text);
    border-bottom: 1px solid var(--border);
  }
  .content {
    padding: var(--space-5);
    max-width: 1200px;
    width: 100%;
  }
  @media (max-width: 1100px) {
    .shell {
      grid-template-columns: 64px minmax(0, 1fr);
    }
    .wordmark,
    .label,
    .soon {
      display: none;
    }
    .nav {
      justify-content: center;
    }
  }
</style>
