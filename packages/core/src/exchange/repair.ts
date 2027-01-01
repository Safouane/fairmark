/**
 * AI chat answers are rarely clean JSON: the file is wrapped in ``` fences or prose, and LaTeX
 * backslashes are written once instead of twice. A single `\f` in "\frac" silently becomes a
 * form-feed character followed by "rac"; "\sqrt" makes the whole file unreadable. These
 * helpers recover what was meant and report every change, so the teacher sees what was fixed.
 */

/** Takes the JSON object (or list) out of an AI answer: drops ``` fences and any text around it. */
export function extractJson(text: string): string {
  let t = text.replace(/^\uFEFF/, '').trim();
  const fence = /```(?:json|JSON)?[ \t]*\r?\n([\s\S]*)\r?\n[ \t]*```/.exec(t);
  if (fence && (fence[1]!.includes('{') || fence[1]!.includes('['))) t = fence[1]!.trim();
  const obj = t.indexOf('{');
  const arr = t.indexOf('[');
  const [open, close] = arr >= 0 && (obj < 0 || arr < obj) ? ['[', ']'] : ['{', '}'];
  const start = t.indexOf(open);
  const end = t.lastIndexOf(close);
  return start >= 0 && end > start ? t.slice(start, end + 1) : t;
}

/**
 * LaTeX commands whose first letter is also a JSON escape (\b \f \n \r \t). Only these are
 * ambiguous: "\nabla" is a formula, "\nLigne 2" is a line break. Any other unknown escape
 * (\s, \a, \l, \(, \{ …) is always LaTeX and is doubled without needing this list.
 */
const AMBIGUOUS_COMMANDS = new Set([
  // \b
  'bar', 'beta', 'begin', 'bigcap', 'bigcup', 'binom', 'bmod', 'boldsymbol', 'bot', 'boxed', 'bullet', 'bf', 'big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr', 'backslash', 'because', 'breve',
  // \f
  'frac', 'forall', 'flat', 'frown', 'footnotesize', 'fbox',
  // \n
  'nabla', 'neq', 'ne', 'neg', 'ni', 'nu', 'notin', 'nmid', 'nleq', 'ngeq', 'nexists', 'newline', 'not', 'nsubseteq', 'nparallel', 'natural', 'nearrow', 'nwarrow', 'normalsize',
  // \r
  'rho', 'right', 'rightarrow', 'Rightarrow', 'rangle', 'rceil', 'rfloor', 'rbrace', 'rbrack', 'rm', 'rVert', 'rvert', 'Re', 'rightleftharpoons', 'rightharpoonup',
  // \t
  'tau', 'theta', 'Theta', 'times', 'tan', 'tanh', 'text', 'textbf', 'textit', 'textrm', 'texttt', 'tfrac', 'therefore', 'tilde', 'to', 'top', 'triangle', 'triangleleft', 'triangleright', 'tt', 'textsf', 'thinspace', 'textstyle',
]);

export interface RepairResult {
  text: string;
  /** Distinct LaTeX commands that had a single backslash, e.g. ["\\frac", "\\sqrt"]. */
  repaired: string[];
  /** How many backslashes were doubled in total. */
  count: number;
}

/**
 * Doubles the backslashes JSON would misread inside string literals. Valid escapes that are not
 * LaTeX (\" \\ \/ \uXXXX, and \n \t … not followed by a known command) are left alone.
 */
export function repairLatexEscapes(json: string): RepairResult {
  let out = '';
  let inString = false;
  let count = 0;
  const repaired = new Set<string>();
  for (let i = 0; i < json.length; i++) {
    const c = json[i]!;
    if (!inString) {
      if (c === '"') inString = true;
      out += c;
      continue;
    }
    if (c === '"') {
      inString = false;
      out += c;
      continue;
    }
    if (c !== '\\') {
      out += c;
      continue;
    }
    const next = json[i + 1] ?? '';
    const word = /^[A-Za-z]+/.exec(json.slice(i + 1, i + 40))?.[0] ?? '';
    let keep: boolean;
    if (next === '"' || next === '\\' || next === '/') keep = true;
    else if (next === 'u') keep = /^u[0-9a-fA-F]{4}/.test(json.slice(i + 1, i + 6)); // é yes, \underline no
    else if ('bfnrt'.includes(next) && next !== '') keep = !AMBIGUOUS_COMMANDS.has(word);
    else keep = false;
    if (keep) {
      out += c + next;
      i++;
      continue;
    }
    // A single backslash meant for LaTeX: write it the JSON way.
    out += '\\\\';
    count++;
    if (word) repaired.add(`\\${word}`);
    else if (next) repaired.add(`\\${next}`);
  }
  return { text: out, repaired: [...repaired].sort(), count };
}

export type JsonReadResult =
  | { ok: true; value: unknown; repaired: string[]; repairCount: number }
  | { ok: false; message: string; line: number | null };

/** extractJson → repairLatexEscapes → JSON.parse, with the line of a syntax error when it fails. */
export function readJsonLeniently(text: string): JsonReadResult {
  const raw = extractJson(text);
  const fixed = repairLatexEscapes(raw);
  try {
    return { ok: true, value: JSON.parse(fixed.text), repaired: fixed.repaired, repairCount: fixed.count };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const pos = /position (\d+)/.exec(message)?.[1];
    const lineMatch = /line (\d+)/.exec(message)?.[1];
    const line = lineMatch ? Number(lineMatch) : pos ? fixed.text.slice(0, Number(pos)).split('\n').length : null;
    return { ok: false, message, line };
  }
}
