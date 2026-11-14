import { mergeAttributes, Node } from '@tiptap/core';

/**
 * Inline, atomic "blank" for fill-in-the-blank questions. Serialized as
 * `<x-blank data-id="b1"></x-blank>`: never bracket syntax, so it cannot collide with
 * LaTeX `\[ … \]` (v1 audit D7). The accepted answers live in the question payload.
 */
export const BlankNode = Node.create({
  name: 'blank',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-id'),
        renderHTML: (attrs) => ({ 'data-id': attrs.id }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'x-blank' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['x-blank', mergeAttributes(HTMLAttributes)];
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('span');
      dom.className = 'blank-chip';
      dom.contentEditable = 'false';
      dom.textContent = String(node.attrs.id ?? '?');
      return { dom };
    };
  },
});
