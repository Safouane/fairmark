const TATWEEL = /ـ/g;
/** Arabic harakat, tanwin, shadda, sukun, superscript alef. */
const ARABIC_DIACRITICS = /[ً-ْٰ]/g;
const SPACES = /\s+/gu;

export interface NormalizeOptions {
  caseSensitive?: boolean;
  ignoreArabicDiacritics?: boolean;
}

/**
 * Normalizes a typed answer before comparison:
 * - Unicode NFC, so "règle" typed as e + combining grave still matches,
 * - trims and collapses whitespace,
 * - removes Arabic tatweel (purely typographic),
 * - optionally removes Arabic diacritics and folds case.
 * Latin accents stay significant: "regle" is not "règle".
 */
export function normalizeAnswer(text: string, opts: NormalizeOptions = {}): string {
  let s = text.normalize('NFC').replace(TATWEEL, '').replace(SPACES, ' ').trim();
  if (opts.ignoreArabicDiacritics) s = s.replace(ARABIC_DIACRITICS, '');
  if (!opts.caseSensitive) s = s.toLowerCase();
  return s;
}
