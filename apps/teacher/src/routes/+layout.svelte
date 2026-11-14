<script lang="ts">
  import '@fairmark/ui/fonts.css';
  import '@fairmark/ui/tokens.css';
  import '@fairmark/ui/base.css';
  import 'katex/dist/katex.min.css';
  import { onMount, type Snippet } from 'svelte';
  import Shell from '#lib/components/Shell.svelte';
  import { app } from '#lib/app-state.svelte.ts';
  import { aiWorker } from '#lib/ai-worker.svelte.ts';
  import { prefs } from '#lib/prefs.svelte.ts';

  let { children }: { children: Snippet } = $props();

  $effect(() => {
    prefs.apply();
  });

  onMount(() => {
    void app.start().then(() => {
      if (app.phase === 'ready') void aiWorker.init();
    });
  });
</script>

<Shell>
  {@render children()}
</Shell>
