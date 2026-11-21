import DOMPurify from 'dompurify';
import katex from 'katex';
import type { Action } from 'svelte/action';
import { resolveMedia } from './media/resolve.ts';
import { t } from './prefs.svelte.ts';

/**
 * Stored question HTML is only ever shown through this action: sanitized (no scripts,
 * no event handlers, no external resources), then math nodes rendered with KaTeX.
 * Student-supplied text never goes through here; it is always rendered as text (audit S1).
 */
const PURIFY = {
  ADD_TAGS: ['x-blank'],
  ADD_ATTR: ['data-type', 'data-latex', 'data-id', 'data-media', 'data-missing'],
  FORBID_TAGS: ['style', 'form', 'input', 'iframe', 'object', 'embed'],
  ALLOWED_URI_REGEXP: /^(?:data:image\/(?:png|jpe?g|webp|gif);|blob:|fmedia:|https?:\/\/fmedia\.localhost\/)/i,
};

export function sanitize(html: string): string {
  return DOMPurify.sanitize(html, PURIFY) as string;
}

export function renderMath(root: HTMLElement): void {
  root.querySelectorAll<HTMLElement>('[data-type="inline-math"], [data-type="block-math"]').forEach((el) => {
    const latex = el.getAttribute('data-latex') ?? '';
    try {
      katex.render(latex, el, { throwOnError: false, displayMode: el.dataset.type === 'block-math', output: 'htmlAndMathml' });
    } catch {
      el.textContent = latex;
    }
  });
}

/** Content-addressed images: the stored HTML has no src; the bytes come from the local database. */
function renderMedia(root: HTMLElement): void {
  root.querySelectorAll<HTMLImageElement>('img').forEach((img) => {
    const id = img.dataset.media;
    img.removeAttribute('src'); // never load anything that is not a stored image
    img.classList.add('media');
    if (!id) {
      // Imported question whose picture was not provided: say so instead of an empty frame.
      if (img.dataset.missing !== undefined) {
        const note = document.createElement('span');
        note.className = 'media-missing';
        note.textContent = t('import.imageMissingIn', { name: img.dataset.missing });
        img.replaceWith(note);
      }
      return;
    }
    void resolveMedia(id).then((src) => {
      if (src && img.dataset.media === id) img.src = src;
      else img.classList.add('missing');
    });
  });
}

function paint(node: HTMLElement, html: string, blankLabels?: Record<string, string>) {
  node.innerHTML = sanitize(html);
  renderMath(node);
  renderMedia(node);
  node.querySelectorAll<HTMLElement>('x-blank').forEach((el) => {
    const id = el.dataset.id ?? '';
    el.textContent = blankLabels?.[id] ?? '____';
    el.className = 'blank';
  });
}

export interface RichHtmlParams {
  html: string;
  /** Text shown inside each blank, e.g. the accepted answers in the teacher preview. */
  blanks?: Record<string, string>;
}

export const richHtml: Action<HTMLElement, RichHtmlParams> = (node, params) => {
  paint(node, params.html, params.blanks);
  return {
    update(p) {
      paint(node, p.html, p.blanks);
    },
  };
};
