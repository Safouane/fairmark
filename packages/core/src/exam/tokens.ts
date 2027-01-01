import type { SnapshotItem } from '../schema/exam.ts';

/** Converts MATCHING answers from student tokens back to pair ids before grading. (zod-free, ES2017-safe) */
export function untokenizeAnswers(items: readonly SnapshotItem[], answers: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...answers };
  for (const it of items) {
    const tokens = it.matchTokens;
    const a = answers[String(it.pos)];
    if (!tokens || !a || typeof a !== 'object' || Array.isArray(a)) continue;
    const back: Record<string, string> = {};
    for (const pairId of Object.keys(tokens)) back[tokens[pairId]!] = pairId;
    const converted: Record<string, string> = {};
    const given = a as Record<string, unknown>;
    for (const left of Object.keys(given)) {
      const tk = given[left];
      if (typeof tk === 'string') {
        converted[left] = Object.prototype.hasOwnProperty.call(back, tk) ? back[tk]! : '';
      }
    }
    out[String(it.pos)] = converted;
  }
  return out;
}
