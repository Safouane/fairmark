import { mergeAttributes, Node } from '@tiptap/core';

export interface MediaImageOptions {
  /** sha256 → displayable URL (data: URL from the local database). */
  resolve: (sha256: string) => Promise<string | null>;
}

/**
 * Block image stored by content hash. Serialized as `<img data-media="<sha256>" alt="…">`
 * with no `src`: the bytes live once in the `media` table and are inlined at export.
 */
export const MediaImage = Node.create<MediaImageOptions>({
  name: 'mediaImage',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addOptions() {
    return { resolve: async () => null };
  },

  addAttributes() {
    return {
      media: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-media'),
        renderHTML: (attrs) => ({ 'data-media': attrs.media }),
      },
      alt: {
        default: '',
        parseHTML: (el) => el.getAttribute('alt') ?? '',
        renderHTML: (attrs) => ({ alt: attrs.alt }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'img[data-media]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['img', mergeAttributes(HTMLAttributes)];
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('figure');
      dom.className = 'media-figure';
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
