/** Crockford base32: no I, L, O or U, so a code copied by hand into a paper cahier stays readable. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** First `chars` × 5 bits of a hex hash, in Crockford base32. */
export function base32Prefix(hex: string, chars = 10): string {
  let bits = '';
  for (const c of hex) {
    bits += Number.parseInt(c, 16).toString(2).padStart(4, '0');
    if (bits.length >= chars * 5) break;
  }
  let out = '';
  for (let i = 0; i < chars; i++) out += ALPHABET[Number.parseInt(bits.slice(i * 5, i * 5 + 5), 2)];
  return out;
}

/**
 * Short code anchoring the log head outside the machine, e.g. "2026-11-14 · K7QM-3ZP9-XA".
 * The date is the local calendar date of the checkpoint.
 */
export function checkpointCode(localDate: string, headHash: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate)) throw new Error('localDate must be YYYY-MM-DD');
  if (!/^[0-9a-f]{64}$/.test(headHash)) throw new Error('headHash must be a sha256 hex string');
  const p = base32Prefix(headHash, 10);
  return `${localDate} · ${p.slice(0, 4)}-${p.slice(4, 8)}-${p.slice(8, 10)}`;
}

/** Normalizes a code typed back by a person (case, spaces, look-alike letters) for comparison. */
export function normalizeCheckpointCode(code: string): string {
  return code
    .toUpperCase()
    .replace(/[\s·-]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
}
