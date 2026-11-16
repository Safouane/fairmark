<script lang="ts" generics="K extends string">
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import { t } from '#lib/prefs.svelte.ts';
  import type { TableSort } from '#lib/sort.svelte.ts';

  /** "Sort by …" for lists without column headers. */
  let { sort, options }: { sort: TableSort<K>; options: { key: K; label: string }[] } = $props();
</script>

<span class="sort-select">
  <label>
    <span class="muted">{t('sort.by')}</span>
    <select class="select small" value={sort.key ?? ''} onchange={(e) => sort.set((e.currentTarget.value || null) as K | null, sort.dir)}>
      <option value="">{t('sort.natural')}</option>
      {#each options as o (o.key)}<option value={o.key}>{o.label}</option>{/each}
    </select>
  </label>
  {#if sort.key}
    <button
      type="button"
      class="btn ghost icon dir"
      title={sort.dir === 'asc' ? t('sort.ascending') : t('sort.descending')}
      aria-label={sort.dir === 'asc' ? t('sort.ascending') : t('sort.descending')}
      onclick={() => sort.set(sort.key, sort.dir === 'asc' ? 'desc' : 'asc')}
    >
      {#if sort.dir === 'asc'}<ArrowUp size={14} />{:else}<ArrowDown size={14} />{/if}
    </button>
  {/if}
</span>

<style>
  .sort-select {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    font-size: var(--text-xs);
  }
  label {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
  }
  .muted {
    color: var(--text-muted);
  }
  .select.small {
    padding: 2px 6px;
    width: auto;
    font-size: var(--text-xs);
  }
  .dir {
    padding: 2px;
  }
</style>
