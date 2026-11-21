import { mergeAttributes, Node } from '@tiptap/core';

export interface MediaImageOptions {
  /** sha256 → displayable URL (data: URL from the local database). */
  resolve: (sha256: string) => Promise<string | null>;
  /** Asks the teacher for a picture and stores it; returns its sha256, or null when cancelled. */
  pick: () => Promise<string | null>;
  labels: { missing: (name: string) => string; choose: string };
}

/**
 * Block image stored by content hash. Serialized as `<img data-media="<sha256>" alt="…">`
 * with no `src`: the bytes live once in the `media` table and are inlined at export.
 *
 * A question imported from a file whose picture was not provided keeps a placeholder,
 * `<img data-missing="fig1.png" alt="…">`, shown here with a button to choose the picture.
 * Exams cannot be published while one remains.
 */
export const MediaImage = Node.create<MediaImageOptions>({
  name: 'mediaImage',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addOptions() {
    return { resolve: async () => null, pick: async () => null, labels: { missing: (n: string) => n, choose: '…' } };
  },

  addAttributes() {
    return {
      media: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-media'),
        renderHTML: (attrs) => (attrs.media ? { 'data-media': attrs.media } : {}),
      },
      missing: {
        default: null,
        parseHTML: (el) => (el.getAttribute('data-media') ? null : el.getAttribute('data-missing')),
        renderHTML: (attrs) => (attrs.media || !attrs.missing ? {} : { 'data-missing': attrs.missing }),
      },
      alt: {
        default: '',
        parseHTML: (el) => el.getAttribute('alt') ?? '',
        renderHTML: (attrs) => ({ alt: attrs.alt }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'img[data-media]' }, { tag: 'img[data-missing]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['img', mergeAttributes(HTMLAttributes)];
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('figure');
      dom.className = 'media-figure';
      if (!node.attrs.media) {
        dom.classList.add('missing', 'placeholder');
        const text = document.createElement('span');
        text.textContent = this.options.labels.missing(String(node.attrs.missing ?? ''));
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn';
        button.textContent = this.options.labels.choose;
        button.addEventListener('click', async (e) => {
          e.preventDefault();
          e.stopPropagation();
          const sha = await this.options.pick();
          const pos = typeof getPos === 'function' ? getPos() : undefined;
          if (!sha || pos === undefined) return;
          editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, media: sha, missing: null }));
        });
        dom.append(text, button);
        return { dom, update: () => false, stopEvent: (e) => (e.target as HTMLElement).closest?.('button') !== null };
      }
      const img = document.createElement('img');
      img.alt = String(node.attrs.alt ?? '');
      img.draggable = false;
      dom.append(img);
      void this.options.resolve(String(node.attrs.media)).then((src) => {
        if (src) img.src = src;
        else dom.classList.add('missing');
      });
      return {
        dom,
        update: (updated) => {
          if (updated.type.name !== 'mediaImage' || updated.attrs.media !== node.attrs.media) return false;
          img.alt = String(updated.attrs.alt ?? '');
          return true;
        },
      };
    };
  },
});
