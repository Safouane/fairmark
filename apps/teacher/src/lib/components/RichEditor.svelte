<script lang="ts">
  import { Editor } from '@tiptap/core';
  import StarterKit from '@tiptap/starter-kit';
  import Mathematics from '@tiptap/extension-mathematics';
  import { Placeholder } from '@tiptap/extensions';
  import katex from 'katex';
  import { onDestroy, onMount } from 'svelte';
  import Bold from '@lucide/svelte/icons/bold';
  import Italic from '@lucide/svelte/icons/italic';
  import List from '@lucide/svelte/icons/list';
  import ListOrdered from '@lucide/svelte/icons/list-ordered';
  import Sigma from '@lucide/svelte/icons/sigma';
  import SquareDashed from '@lucide/svelte/icons/square-dashed';
  import Undo2 from '@lucide/svelte/icons/undo-2';
  import Redo2 from '@lucide/svelte/icons/redo-2';
  import ImageIcon from '@lucide/svelte/icons/image';
  import { BlankNode } from '#lib/editor/blank-node.ts';
  import { MediaImage } from '#lib/editor/media-node.ts';
  import { addImage, resolveMedia } from '#lib/media/resolve.ts';
  import { pickFiles } from '#lib/media/pick.ts';
  import { t } from '#lib/prefs.svelte.ts';
  import { errorMessage, toasts } from '#lib/toast.svelte.ts';

  let {
    html,
    onChange,
    onBlanks,
    allowBlanks = false,
    placeholder,
    label,
  }: {
    html: string;
    onChange: (html: string) => void;
    onBlanks?: (ids: string[]) => void;
    allowBlanks?: boolean;
    placeholder: string;
    label: string;
  } = $props();

  let element: HTMLDivElement;
  let editor = $state<Editor | null>(null);
  let tick = $state(0); // re-evaluates toolbar active states
  let math = $state<{ latex: string; pos: number | null; block: boolean } | null>(null);
  let mathInput = $state<HTMLInputElement | null>(null);
  let fileInput = $state<HTMLInputElement | null>(null);
  let processing = $state(false);
  /** Alt-text box for the image just inserted (or clicked). */
  let altEdit = $state<{ pos: number; alt: string } | null>(null);
  let altInput = $state<HTMLInputElement | null>(null);

  const blankIds = (ed: Editor): string[] => {
    const ids: string[] = [];
    ed.state.doc.descendants((n) => {
      if (n.type.name === 'blank' && n.attrs.id) ids.push(String(n.attrs.id));
    });
    return ids;
  };

  onMount(() => {
    editor = new Editor({
      element,
      content: html,
      extensions: [
        StarterKit.configure({ heading: false, horizontalRule: false, link: false, underline: false }),
        Placeholder.configure({ placeholder }),
        Mathematics.configure({
          katexOptions: { throwOnError: false },
          inlineOptions: { onClick: (node, pos) => (math = { latex: String(node.attrs.latex ?? ''), pos, block: false }) },
          blockOptions: { onClick: (node, pos) => (math = { latex: String(node.attrs.latex ?? ''), pos, block: true }) },
        }),
        BlankNode,
        MediaImage.configure({
          resolve: resolveMedia,
          pick: async () => {
            const [file] = await pickFiles('image/*');
            if (!file) return null;
            try {
              return (await addImage(file)).sha256;
            } catch (err) {
              toasts.show(errorMessage(err), { tone: 'error' });
              return null;
            }
          },
          labels: { missing: (name) => t('import.imageMissingIn', { name }), choose: t('import.chooseImage') },
        }),
      ],
      editorProps: {
        attributes: { 'aria-label': label, role: 'textbox', 'aria-multiline': 'true', class: 'prose' },
        // Screenshots and photos can be pasted or dropped straight into the question.
        handlePaste: (_view, event) => {
          const files = imageFiles(event.clipboardData?.files);
          if (!files.length) return false;
          void insertImages(files, null);
          return true;
        },
        handleDrop: (view, event) => {
          const files = imageFiles(event.dataTransfer?.files);
          if (!files.length) return false;
          event.preventDefault();
          const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? null;
          void insertImages(files, at);
          return true;
        },
        handleClickOn: (_view, pos, node) => {
          if (node.type.name !== 'mediaImage') return false;
          altEdit = { pos, alt: String(node.attrs.alt ?? '') };
          return false;
        },
      },
      // Deferred: TipTap can dispatch while Svelte is rendering (e.g. on hot reload), where state writes are not allowed.
      onTransaction: () => queueMicrotask(() => tick++),
      onUpdate: ({ editor: ed }) => {
        onChange(ed.isEmpty ? '' : ed.getHTML());
        onBlanks?.(blankIds(ed));
      },
    });
    onBlanks?.(blankIds(editor));
  });

  onDestroy(() => editor?.destroy());

  const active = (name: string) => {
    void tick; // re-run when the selection or document changes
    return editor?.isActive(name) ?? false;
  };

  function insertBlank() {
    if (!editor) return;
    const used = new Set(blankIds(editor));
    let n = 1;
    while (used.has(`b${n}`)) n++;
    // Insert at the caret and put the caret right after the blank (an inline atom has size 1).
    const at = editor.state.selection.to;
    editor
      .chain()
      .focus()
      .insertContentAt(at, { type: 'blank', attrs: { id: `b${n}` } })
      .setTextSelection(at + 1)
      .run();
  }

  const imageFiles = (list: FileList | null | undefined): File[] => [...(list ?? [])].filter((f) => f.type.startsWith('image/'));

  /** Compress, store and insert images at `at` (or the caret), then ask for a description. */
  async function insertImages(files: File[], at: number | null) {
    if (!editor || !files.length) return;
    processing = true;
    try {
      let pos = at ?? editor.state.selection.to;
      for (const file of files) {
        const info = await addImage(file);
        const alt = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
        editor.chain().focus().insertContentAt(pos, { type: 'mediaImage', attrs: { media: info.sha256, alt } }).run();
        // find where the node landed (block insertion may shift it past a paragraph boundary)
        let found = -1;
        editor.state.doc.descendants((n, p) => {
          if (found < 0 && n.type.name === 'mediaImage' && n.attrs.media === info.sha256 && p >= pos - 2) found = p;
        });
        if (found >= 0) {
          altEdit = { pos: found, alt };
          pos = found + 1;
        }
      }
      queueMicrotask(() => altInput?.select());
    } catch (err) {
      toasts.show(errorMessage(err), { tone: 'error' });
    } finally {
      processing = false;
    }
  }

  function applyAlt() {
    if (!editor || !altEdit) return;
    const { pos, alt } = altEdit;
    editor.chain().focus().setNodeSelection(pos).updateAttributes('mediaImage', { alt: alt.trim() }).run();
    altEdit = null;
  }

  /** Where a new formula goes: the caret position when the formula box was opened. */
  let caret = 0;

  async function openMath() {
    caret = editor?.state.selection.to ?? 0;
    math = { latex: '', pos: null, block: false };
    queueMicrotask(() => mathInput?.focus());
  }

  function applyMath() {
    if (!editor || !math) return;
    const latex = math.latex.trim();
    if (math.pos === null) {
      const at = caret;
      if (latex) editor.chain().focus().insertContentAt(at, { type: 'inlineMath', attrs: { latex } }).setTextSelection(at + 1).run();
      else editor.chain().focus().setTextSelection(at).run();
    } else if (latex) {
      const chain = editor.chain().focus().setNodeSelection(math.pos);
      if (math.block) chain.updateBlockMath({ latex }).run();
      else chain.updateInlineMath({ latex }).run();
    } else {
      editor.chain().focus().setNodeSelection(math.pos).deleteSelection().run();
    }
    math = null;
  }

  const mathPreview = $derived.by(() => {
    if (!math?.latex.trim()) return '';
    try {
      return katex.renderToString(math.latex, { throwOnError: false });
    } catch {
      return '';
    }
  });
</script>

<div class="rich">
  <!-- mousedown is cancelled so clicking a tool never steals the caret from the text -->
  <div class="toolbar" role="toolbar" tabindex="-1" aria-label={label} onmousedown={(e) => e.preventDefault()}>
    <button type="button" class:on={active('bold')} title={t('editor.bold')} aria-label={t('editor.bold')} onclick={() => editor?.chain().focus().toggleBold().run()}><Bold size={16} /></button>
    <button type="button" class:on={active('italic')} title={t('editor.italic')} aria-label={t('editor.italic')} onclick={() => editor?.chain().focus().toggleItalic().run()}><Italic size={16} /></button>
    <button type="button" class:on={active('bulletList')} title={t('editor.bullets')} aria-label={t('editor.bullets')} onclick={() => editor?.chain().focus().toggleBulletList().run()}><List size={16} /></button>
    <button type="button" class:on={active('orderedList')} title={t('editor.numbered')} aria-label={t('editor.numbered')} onclick={() => editor?.chain().focus().toggleOrderedList().run()}><ListOrdered size={16} /></button>
    <span class="sep"></span>
    <button type="button" class="text" onclick={openMath}><Sigma size={16} /> {t('editor.math')}</button>
    {#if allowBlanks}
      <button type="button" class="text" onclick={insertBlank}><SquareDashed size={16} /> {t('editor.blank')}</button>
    {/if}
    <button type="button" class="text" disabled={processing} onclick={() => fileInput?.click()}>
      <ImageIcon size={16} /> {processing ? t('editor.imageProcessing') : t('editor.image')}
    </button>
    <input
      bind:this={fileInput}
      class="visually-hidden"
      type="file"
      accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
      multiple
      tabindex="-1"
      aria-hidden="true"
      onchange={(e) => {
        const files = imageFiles(e.currentTarget.files);
        e.currentTarget.value = '';
        void insertImages(files, null);
      }}
    />
    <span class="grow"></span>
    <button type="button" title="Ctrl+Z" aria-label="Undo" onclick={() => editor?.chain().focus().undo().run()}><Undo2 size={16} /></button>
    <button type="button" title="Ctrl+Y" aria-label="Redo" onclick={() => editor?.chain().focus().redo().run()}><Redo2 size={16} /></button>
  </div>

  {#if math}
    <div class="math-row">
      <input
        bind:this={mathInput}
        bind:value={math.latex}
        dir="ltr"
        spellcheck="false"
        placeholder={t('editor.mathPrompt')}
        aria-label={t('editor.mathPrompt')}
        onkeydown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            applyMath();
          } else if (e.key === 'Escape') math = null;
        }}
      />
      <span class="math-preview" dir="ltr">{@html mathPreview}</span>
      <button type="button" class="primary" onclick={applyMath}>{t('editor.insert')}</button>
      <button type="button" class="text" onclick={() => (math = null)}>{t('editor.cancel')}</button>
    </div>
  {/if}

  {#if altEdit}
    <div class="math-row">
      <label class="alt-label" for="alt-input">{t('editor.imageAlt')}</label>
      <input
        id="alt-input"
        bind:this={altInput}
        bind:value={altEdit.alt}
        placeholder={t('editor.imageAltHint')}
        onkeydown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            applyAlt();
          } else if (e.key === 'Escape') altEdit = null;
        }}
      />
      <button type="button" class="primary" onclick={applyAlt}>{t('editor.save')}</button>
      <button type="button" class="text" onclick={() => (altEdit = null)}>{t('common.close')}</button>
    </div>
  {/if}

  <div class="surface" bind:this={element}></div>
</div>

<style>
  .rich {
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--surface);
  }
  .rich:focus-within {
    outline: 2px solid var(--primary);
    outline-offset: 1px;
  }
  .toolbar {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 4px;
    border-bottom: 1px solid var(--border);
    flex-wrap: wrap;
  }
  .toolbar button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 0;
    background: none;
    border-radius: var(--radius-sm);
    padding: 6px 8px;
    color: var(--text-muted);
    cursor: pointer;
  }
  .toolbar button:hover,
  .toolbar button.on {
    background: var(--primary-soft);
    color: var(--primary);
  }
  .sep {
    width: 1px;
    height: 20px;
    background: var(--border);
    margin-inline: 4px;
  }
  .grow {
    flex: 1;
  }
  .math-row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2);
    border-bottom: 1px solid var(--border);
    background: var(--surface-sunken);
  }
  .math-row input {
    flex: 1;
    min-width: 0;
    font-family: var(--font-mono);
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    padding: 6px 8px;
    background: var(--surface);
  }
  .math-preview {
    min-width: 80px;
  }
  .math-row .primary {
    background: var(--primary);
    color: var(--primary-fg);
    border: 0;
    border-radius: var(--radius-sm);
    padding: 6px 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .math-row .text {
    background: none;
    border: 0;
    color: var(--text-muted);
    cursor: pointer;
  }
  .surface :global(.prose) {
    min-height: 140px;
    padding: var(--space-3) var(--space-4);
    outline: none;
    font-size: var(--text-md);
    line-height: 1.6;
  }
  .surface :global(.prose p) {
    margin: 0 0 0.5em;
  }
  .surface :global(p.is-editor-empty:first-child::before) {
    content: attr(data-placeholder);
    color: var(--text-muted);
    float: inline-start;
    height: 0;
    pointer-events: none;
  }
  .surface :global(.blank-chip) {
    display: inline-block;
    min-width: 3.5em;
    padding: 0 8px;
    margin: 0 2px;
    border: 1px dashed var(--primary);
    border-radius: var(--radius-sm);
    background: var(--primary-soft);
    color: var(--primary);
    font: 600 var(--text-xs) / 1.8 var(--font-mono);
    text-align: center;
  }
  .surface :global(.ProseMirror-selectednode) {
    outline: 2px solid var(--accent);
  }
  .alt-label {
    font-size: var(--text-xs);
    font-weight: 600;
    color: var(--text-muted);
    white-space: nowrap;
  }
  .toolbar button:disabled {
    opacity: 0.6;
    cursor: progress;
  }
  .surface :global(.media-figure) {
    margin: var(--space-2) 0;
    display: inline-block;
    max-width: 100%;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .surface :global(.media-figure img) {
    display: block;
    max-width: 100%;
    max-height: 360px;
    border-radius: var(--radius-sm);
  }
  .surface :global(.media-figure.missing) {
    min-width: 120px;
    min-height: 60px;
    border: 1px dashed var(--danger);
  }
  .surface :global(.media-figure.placeholder) {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-3);
    color: var(--danger);
    cursor: default;
  }
  .surface :global([data-type='inline-math']) {
    cursor: pointer;
    padding: 0 2px;
    border-radius: 4px;
  }
  .surface :global([data-type='inline-math']:hover) {
    background: var(--primary-soft);
  }
</style>
