const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  laquo: '«',
  raquo: '»',
  hellip: '…',
  ndash: '–',
  mdash: '—',
  rsquo: '’',
  lsquo: '‘',
  euro: '€',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    const key = code.toLowerCase();
    return Object.hasOwn(ENTITIES, key) ? ENTITIES[key]! : m;
  });
}

/**
 * Plain text of a question stem, used for search and list rows (never for display of the
 * question itself). Keeps the LaTeX source of math nodes so "x^2" is searchable, turns
 * blanks into "___", and collapses whitespace. Works without a DOM (Node, workers).
 */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<x-blank\b[^>]*>\s*<\/x-blank>/gi, ' ___ ')
      .replace(/<[^>]*\bdata-latex="([^"]*)"[^>]*>(?:.*?)<\/[a-z]+>/gi, (_, latex: string) => ` ${decodeEntities(latex)} `)
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, ' ')
      .replace(/<img\b[^>]*\balt="([^"]*)"[^>]*>/gi, ' $1 ')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

/** First `max` characters on a word boundary, with an ellipsis. */
export function snippet(text: string, max = 160): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const at = cut.lastIndexOf(' ');
  return `${(at > max * 0.6 ? cut.slice(0, at) : cut).trimEnd()}…`;
}

/**
 * Turns what a teacher types in the search box into a safe FTS5 query: every word must
 * appear (AND), each as a prefix, so "équa second" finds "Équation du second degré".
 * Returns null when there is nothing searchable.
 */
export function toFtsQuery(input: string): string | null {
  const words = input
    .normalize('NFC')
    .split(/[^\p{L}\p{N}_^]+/u)
    .map((w) => w.trim())
    .filter((w) => w.length > 0)
    .slice(0, 12);
  if (words.length === 0) return null;
  return words.map((w) => `"${w.replace(/"/g, '""')}"*`).join(' ');
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * One-line fields (options, matching pairs) are edited as plain text where `$…$` marks a
 * formula. Stored as safe HTML using the same math markup as the rich-text editor.
 */
export function inlineToHtml(text: string): string {
  return text
    .trim()
    .split(/(\$[^$\n]+\$)/g)
    .map((p) => (p.length > 2 && p.startsWith('$') && p.endsWith('$') ? `<span data-type="inline-math" data-latex="${escapeHtml(p.slice(1, -1).trim())}"></span>` : escapeHtml(p)))
    .join('');
}

/** Inverse of `inlineToHtml`, for editing a stored option again. */
export function htmlToInline(html: string): string {
  return decodeEntities(
    html.replace(/<span\b[^>]*\bdata-latex="([^"]*)"[^>]*>\s*<\/span>/gi, (_, latex: string) => `$${decodeEntities(latex)}$`).replace(/<[^>]+>/g, ''),
  );
}
