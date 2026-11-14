<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import CurriculumTree from '#lib/components/planner/CurriculumTree.svelte';
  import ProgressionEditor from '#lib/components/planner/ProgressionEditor.svelte';
  import SessionLog from '#lib/components/planner/SessionLog.svelte';
  import TimetableEditor from '#lib/components/planner/TimetableEditor.svelte';
  import { t } from '#lib/prefs.svelte.ts';

  const TABS = ['log', 'progression', 'timetable', 'curriculum'] as const;
  type Tab = (typeof TABS)[number];
  const tab = $derived<Tab>(TABS.includes(page.url.searchParams.get('tab') as Tab) ? (page.url.searchParams.get('tab') as Tab) : 'log');
</script>

<svelte:head><title>{t('nav.planner')} · Fairmark</title></svelte:head>

<div class="page">
  <h1>{t('nav.planner')}</h1>
  <div class="tabs" role="tablist">
    {#each TABS as x (x)}
      <button role="tab" aria-selected={tab === x} class:on={tab === x} onclick={() => goto(`/planner?tab=${x}`, { replace: true })}>{t(`planner.tab.${x}`)}</button>
    {/each}
  </div>
  {#if tab === 'log'}
    <SessionLog />
  {:else if tab === 'progression'}
    <ProgressionEditor />
  {:else if tab === 'timetable'}
    <TimetableEditor />
  {:else}
    <CurriculumTree />
  {/if}
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  h1 {
    font-size: var(--text-xl);
  }
  .tabs {
    display: flex;
    gap: var(--space-1);
    border-bottom: 1px solid var(--border);
  }
  .tabs button {
    background: none;
    border: 0;
    border-bottom: 2px solid transparent;
    padding: var(--space-2) var(--space-3);
    color: var(--text-muted);
    font: inherit;
    font-weight: 500;
    cursor: pointer;
  }
  .tabs button.on {
    color: var(--text);
    border-bottom-color: var(--primary);
    font-weight: 600;
  }
</style>
