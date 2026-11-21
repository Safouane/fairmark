/**
 * The simple text markup of question files → Fairmark question HTML (the same markup the editor
 * produces). Kept small on purpose, because an AI has to write it reliably:
 *
 *   $…$ or \(…\)          formula in the line          $$…$$ or \[…\]   formula on its own line
 *   **bold**  *italic*  `code`                           ```lang … ```    code block
 *   - item / 1. item      lists                          new line         new paragraph
 *   \$                    a literal dollar sign          {{…}}            a blank (blanks questions)
 */

const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s: string) => escapeText(s).replace(/"/g, '&quot;');

export const inlineMath = (latex: string) => `<span data-type="inline-math" data-latex="${escapeAttr(latex.trim())}"></span>`;
export const blockMath = (latex: string) => `<div data-type="block-math" data-latex="${escapeAttr(latex.trim())}"></div>`;

const DOLLAR = '\uE000'; // private-use placeholder for \$ while formulas are found

export interface MarkupOptions {
  /**
   * Called for every {{…}} found in the text; returns the blank id to insert, or null to keep
   * the braces as plain text (questions that are not fill-in-the-blanks).
   */
  blank?: (inner: string) => string | null;
}

/** Every formula in a piece of markup, for checking them before import. */
export function formulasIn(text: string): string[] {
  const t = text.replace(/\\\$/g, DOLLAR);
  const out: string[] = [];
  const re = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^$\n]+?)\$/g;
  for (const m of t.matchAll(re)) out.push((m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim());
  return out.filter(Boolean);
}

/** One line of text (no block elements): formulas, blanks, bold, italic, code. */
export function inlineMarkup(text: string, opts: MarkupOptions = {}): string {
  const t = text.replace(/\\\$/g, DOLLAR);
  const re = /\{\{([^{}]+)\}\}|\\\((.+?)\\\)|\$([^$\n]+?)\$|`([^`\n]+)`|\*\*(.+?)\*\*|(?<![\p{L}\p{N}*])\*([^*\n]+?)\*(?![\p{L}\p{N}*])/gu;
  let out = '';
  let last = 0;
  for (const m of t.matchAll(re)) {
    out += plain(t.slice(last, m.index));
    last = m.index! + m[0].length;
    if (m[1] !== undefined) {
      const id = opts.blank?.(m[1]);
      out += id ? `<x-blank data-id="${id}"></x-blank>` : plain(m[0]);
    } else if (m[2] !== undefined) out += inlineMath(m[2].replace(new RegExp(DOLLAR, 'g'), '\\$'));
    else if (m[3] !== undefined) out += inlineMath(m[3].replace(new RegExp(DOLLAR, 'g'), '\\$'));
    else if (m[4] !== undefined) out += `<code>${plain(m[4])}</code>`;
    else if (m[5] !== undefined) out += `<strong>${inlineMarkup(m[5].replace(new RegExp(DOLLAR, 'g'), '\\$'), opts)}</strong>`;
    else if (m[6] !== undefined) out += `<em>${inlineMarkup(m[6].replace(new RegExp(DOLLAR, 'g'), '\\$'), opts)}</em>`;
  }
  return out + plain(t.slice(last));
}

const plain = (s: string) => escapeText(s.replace(new RegExp(DOLLAR, 'g'), '$'));

/** A whole question text → block HTML (paragraphs, lists, code blocks, display formulas). */
export function blockMarkup(text: string, opts: MarkupOptions = {}): string {
  const src = text.replace(/\r\n?/g, '\n').replace(/\\\$/g, DOLLAR);
  const blocks: string[] = [];
  // 1. Code blocks and display formulas become placeholders on lines of their own.
  const withMarks = src
    .replace(/```[\w+#.-]*[ \t]*\n?([\s\S]*?)```/g, (_, code: string) => mark(`<pre><code>${escapeText(code.replace(/\n$/, '').replace(new RegExp(DOLLAR, 'g'), '\\$'))}</code></pre>`))
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, l: string) => mark(blockMath(l.replace(new RegExp(DOLLAR, 'g'), '\\$'))))
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, l: string) => mark(blockMath(l.replace(new RegExp(DOLLAR, 'g'), '\\$'))));
  function mark(html: string) {
    blocks.push(html);
    return `\n\uE001${blocks.length - 1}\uE001\n`;
  }

  // 2. Lines → paragraphs and lists.
  const out: string[] = [];
  let list: { tag: 'ul' | 'ol'; items: string[] } | null = null;
  const flush = () => {
    if (list) out.push(`<${list.tag}>${list.items.map((i) => `<li><p>${i}</p></li>`).join('')}</${list.tag}>`);
    list = null;
  };
  for (const rawLine of withMarks.split('\n')) {
    const line = rawLine.trim();
    if (!line) {
      flush();
      continue;
    }
    const block = /^\uE001(\d+)\uE001$/.exec(line);
    if (block) {
      flush();
      out.push(blocks[Number(block[1])]!);
      continue;
    }
    const li = /^(?:[-•*]\s+|(\d+)[.)]\s+)(.*)$/.exec(line);
    if (li) {
      const tag = li[1] !== undefined ? 'ol' : 'ul';
      if (!list || list.tag !== tag) {
        flush();
        list = { tag, items: [] };
      }
      list.items.push(inlineMarkup(restore(li[2]!), opts));
      continue;
    }
    flush();
    out.push(`<p>${inlineMarkup(restore(line), opts)}</p>`);
  }
  flush();
  return out.join('');
}

/** Puts \$ back so inlineMarkup sees the escape (it handles it itself). */
const restore = (s: string) => s.replace(new RegExp(DOLLAR, 'g'), '\\$');
