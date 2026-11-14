<script lang="ts">
  import type { Snippet } from 'svelte';

  let { title, children, wide = false }: { title: string; children: Snippet; wide?: boolean } = $props();
</script>

<section class="card" class:wide>
  <h2>{title}</h2>
  {@render children()}
</section>

<style>
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: var(--space-4);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    min-width: 0;
  }
  .wide {
    grid-column: 1 / -1;
  }
  h2 {
    font: 600 var(--text-xs) / 1.2 var(--font-body);
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-muted);
  }
  :global(:lang(ar)) h2 {
    letter-spacing: 0;
    font-size: var(--text-sm);
  }
</style>
