<script lang="ts">
  import { createNode, deleteNode, listCurriculum, moveNode, updateNode, type CurriculumNode, type NodeKind } from '@fairmark/db';
  import Plus from '@lucide/svelte/icons/plus';
  import ChevronUp from '@lucide/svelte/icons/chevron-up';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Pencil from '@lucide/svelte/icons/pencil';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import { app } from '#lib/app-state.svelte.ts';
  import { t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';

  const CHILD: Record<NodeKind, NodeKind | null> = { subject: 'unit', unit: 'lesson', lesson: 'objective', objective: null };

  let tree = $state<CurriculumNode[]>([]);
  /** Inline form: adding a child under `parentId`, or editing `editId`. */
  let draft = $state<{ mode: 'add'; parentId: string | null; kind: NodeKind; title: string; code: string } | { mode: 'edit'; id: string; title: string; code: string } | null>(null);

  $effect(() => {
    void app.revision;
    void (async () => (tree = await listCurriculum(await app.db)))();
  });

  async function run(fn: () => Promise<unknown>) {
    try {
      await fn();
      await app.changed();
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    }
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!draft) return;
    const d = $state.snapshot(draft);
    await run(async () => {
      const db = await app.db;
      if (d.mode === 'add') await createNode(db, { parentId: d.parentId, kind: d.kind, title: d.title, code: d.code });
      else await updateNode(db, d.id, { title: d.title, code: d.code });
      draft = null;
    });
  }
</script>

<svelte:head><title>{t('curr.title')} · Fairmark</title></svelte:head>

{#snippet form()}
  {#if draft}
    <form class="draft" onsubmit={submit}>
      <input class="input code" bind:value={draft.code} placeholder={t('curr.code')} aria-label={t('curr.code')} dir="ltr" />
      <!-- svelte-ignore a11y_autofocus -->
      <input class="input title" bind:value={draft.title} placeholder={t('curr.titleField')} aria-label={t('curr.titleField')} autofocus required />
      <button class="btn primary" type="submit">{draft.mode === 'add' ? t('bank.create') : t('editor.save')}</button>
      <button class="btn ghost" type="button" onclick={() => (draft = null)}>{t('editor.cancel')}</button>
    </form>
  {/if}
{/snippet}

{#snippet branch(nodes: CurriculumNode[], depth: number)}
  <ul class="level" style:--depth={depth}>
    {#each nodes as n, i (n.id)}
      <li>
        {#if draft?.mode === 'edit' && draft.id === n.id}
          {@render form()}
        {:else}
          <div class="node {n.kind}">
            <span class="kind">{t(`curr.kind.${n.kind}`)}</span>
            {#if n.code}<span class="code-tag" dir="ltr">{n.code}</span>{/if}
            <span class="title">{n.title}</span>
            <span class="tools">
              {#if CHILD[n.kind]}
                {@const child = CHILD[n.kind]!}
                <button class="btn ghost" onclick={() => (draft = { mode: 'add', parentId: n.id, kind: child, title: '', code: '' })}>
                  <Plus size={14} /> {t('curr.addChild', { kind: t(`curr.kind.${child}`).toLowerCase() })}
                </button>
                {#if n.kind === 'unit'}
                  <button class="btn ghost" onclick={() => (draft = { mode: 'add', parentId: n.id, kind: 'objective', title: '', code: '' })}>
                    <Plus size={14} /> {t('curr.addChild', { kind: t('curr.kind.objective').toLowerCase() })}
                  </button>
                {/if}
              {/if}
              <button class="btn ghost icon" title={t('curr.moveUp')} aria-label={t('curr.moveUp')} disabled={i === 0} onclick={() => run(async () => moveNode(await app.db, n.id, 'up'))}><ChevronUp size={16} /></button>
              <button class="btn ghost icon" title={t('curr.moveDown')} aria-label={t('curr.moveDown')} disabled={i === nodes.length - 1} onclick={() => run(async () => moveNode(await app.db, n.id, 'down'))}><ChevronDown size={16} /></button>
              <button class="btn ghost icon" title={t('curr.rename')} aria-label={t('curr.rename')} onclick={() => (draft = { mode: 'edit', id: n.id, title: n.title, code: n.code ?? '' })}><Pencil size={16} /></button>
              <button class="btn ghost icon danger" title={t('bank.delete')} aria-label={t('bank.delete')} onclick={() => run(async () => deleteNode(await app.db, n.id))}><Trash2 size={16} /></button>
            </span>
          </div>
        {/if}
        {#if draft?.mode === 'add' && draft.parentId === n.id}
          <div class="add-under" style:--depth={depth + 1}>{@render form()}</div>
        {/if}
        {#if n.children.length}{@render branch(n.children, depth + 1)}{/if}
      </li>
    {/each}
  </ul>
{/snippet}

<div class="page">
  <header class="head">
    <h1>{t('curr.title')}</h1>
    <span class="grow"></span>
    <button class="btn primary" onclick={() => (draft = { mode: 'add', parentId: null, kind: 'subject', title: '', code: '' })}><Plus size={16} /> {t('curr.addSubject')}</button>
  </header>
  <p class="intro">{t('curr.intro')}</p>

  {#if draft?.mode === 'add' && draft.parentId === null}{@render form()}{/if}

  {#if tree.length === 0}
    <p class="muted">{t('curr.empty')}</p>
  {:else}
    <div class="tree">{@render branch(tree, 0)}</div>
  {/if}
</div>

<style>
  .page {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--space-3);
  }
  h1 {
    font-size: var(--text-xl);
  }
  .grow {
    flex: 1;
  }
  .intro,
  .muted {
    color: var(--text-muted);
    max-width: 75ch;
  }
  .tree {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: var(--space-2);
  }
  .level {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .node {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: 6px var(--space-3);
    padding-inline-start: calc(var(--space-3) + var(--depth) * 24px);
    border-radius: var(--radius-sm);
    min-height: 40px;
  }
  .node:hover {
    background: var(--bg);
  }
  .node .tools {
    margin-inline-start: auto;
    display: flex;
    gap: 2px;
    opacity: 0;
  }
  .node:hover .tools,
  .node:focus-within .tools {
    opacity: 1;
  }
  .kind {
    font-size: var(--text-xs);
    color: var(--text-muted);
    width: 70px;
    flex: none;
  }
  .subject .title {
    font-weight: 700;
    font-family: var(--font-display);
  }
  .unit .title {
    font-weight: 600;
  }
  .objective .kind {
    color: var(--primary);
  }
  .code-tag {
    font: 600 var(--text-xs) / 1 var(--font-mono);
    background: var(--primary-soft);
    color: var(--primary);
    padding: 3px 6px;
    border-radius: 4px;
  }
  .title {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .draft {
    display: flex;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
  }
  .add-under .draft {
    padding-inline-start: calc(var(--space-3) + var(--depth) * 24px);
  }
  .draft .code {
    width: 110px;
  }
  .draft .title {
    flex: 1;
  }
</style>
