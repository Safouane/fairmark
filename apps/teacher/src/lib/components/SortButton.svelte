<script lang="ts" generics="K extends string">
  import type { Snippet } from 'svelte';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import ArrowUpDown from '@lucide/svelte/icons/arrow-up-down';
  import { t } from '#lib/prefs.svelte.ts';
  import type { TableSort } from '#lib/sort.svelte.ts';

  /** A column header that sorts. Put it inside the <th>, which gets aria-sort={sort.aria(key)}. */
  let { sort, key, children, align = 'start' }: { sort: TableSort<K>; key: K; children: Snippet; align?: 'start' | 'end' } = $props();

  const active = $derived(sort.key === key);
</script>

<button
  type="button"
  class="sort"
  class:active
  class:end={align === 'end'}
  onclick={(e) => (e.stopPropagation(), sort.toggle(key))}
  title={active ? (sort.dir === 'asc' ? t('sort.ascending') : t('sort.descending')) : t('sort.by')}
>
  <span class="label">{@render children()}</span>
  <span class="arrow" aria-hidden="true">
    {#if active && sort.dir === 'asc'}<ArrowUp size={12} />{:else if active}<ArrowDown size={12} />{:else}<ArrowUpDown size={12} />{/if}
  </span>
</button>

<style>
  .sort {
    all: unset;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    cursor: pointer;
    color: inherit;
    font: inherit;
    border-radius: 4px;
    max-width: 100%;
  }
  .sort.end {
    flex-direction: row-reverse;
  }
  .sort:hover .label {
    text-decoration: underline;
  }
  .sort:focus-visible {
    outline: 2px solid var(--focus, var(--primary));
    outline-offset: 2px;
  }
  .arrow {
    display: inline-flex;
    opacity: 0.35;
    flex: none;
  }
  .active {
    color: var(--text);
  }
  .active .arrow {
    opacity: 1;
    color: var(--primary);
  }
  .sort:hover .arrow {
    opacity: 0.8;
  }
</style>
