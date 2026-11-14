<script lang="ts" generics="T">
  import type { Snippet } from 'svelte';

  /**
   * Fixed-row-height virtual list: only the visible rows (plus a small overscan) exist in the
   * DOM, so 5,000 questions cost the same as 20. v1 rendered every row (~760,000 DOM nodes).
   */
  let {
    items,
    rowHeight,
    key,
    row,
    onEndReached,
    selectedIndex = -1,
    label,
  }: {
    items: T[];
    rowHeight: number;
    key: (item: T) => string;
    row: Snippet<[T, number]>;
    onEndReached?: () => void;
    selectedIndex?: number;
    label: string;
  } = $props();

  let viewport: HTMLDivElement;
  let scrollTop = $state(0);
  let height = $state(600);
  const OVERSCAN = 6;

  const start = $derived(Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN));
  const end = $derived(Math.min(items.length, Math.ceil((scrollTop + height) / rowHeight) + OVERSCAN));
  const visible = $derived(items.slice(start, end));

  $effect(() => {
    if (onEndReached && end >= items.length - OVERSCAN && items.length > 0) onEndReached();
  });

  // Keep the keyboard selection in view.
  $effect(() => {
    if (selectedIndex < 0 || !viewport) return;
    const top = selectedIndex * rowHeight;
    if (top < viewport.scrollTop) viewport.scrollTop = top;
    else if (top + rowHeight > viewport.scrollTop + height) viewport.scrollTop = top + rowHeight - height;
  });

  /** Called by the parent when the filter changes. */
  export function scrollToTop() {
    if (viewport) viewport.scrollTop = 0;
  }
</script>

<div
  class="viewport"
  bind:this={viewport}
  bind:clientHeight={height}
  onscroll={() => (scrollTop = viewport.scrollTop)}
  role="listbox"
  aria-label={label}
  tabindex="-1"
>
  <div class="spacer" style:height="{items.length * rowHeight}px">
    <div class="window" style:transform="translateY({start * rowHeight}px)">
      {#each visible as item, i (key(item))}
        <div class="row" style:height="{rowHeight}px">{@render row(item, start + i)}</div>
      {/each}
    </div>
  </div>
</div>

<style>
  .viewport {
    overflow-y: auto;
    height: 100%;
    contain: strict;
    outline: none;
  }
  .spacer {
    position: relative;
  }
  .window {
    position: absolute;
    inset-inline: 0;
    top: 0;
    will-change: transform;
  }
  .row {
    overflow: hidden;
  }
</style>
