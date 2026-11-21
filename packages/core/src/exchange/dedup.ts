import { canonicalize } from '../log/canonical.ts';
import { sha256Hex } from '../log/hash.ts';
import { mediaIdsInHtml } from '../media.ts';
import type { QuestionPayload } from '../schema/question.ts';
import { htmlToText } from '../text.ts';

const norm = (html: string) => htmlToText(html).normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Same text, same formulas, same pictures and same answers → same key, whatever the internal
 * ids, option order or formatting. Used to skip questions already in the bank when a file is
 * imported twice.
 */
export function questionDedupKey(stemHtml: string, payload: QuestionPayload): string {
  let answers: unknown;
  switch (payload.type) {
    case 'MCQ_SINGLE':
    case 'MCQ_MULTI':
    case 'TRUE_FALSE':
      answers = payload.options.map((o) => [norm(o.html), o.correct]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
      break;
    case 'MATCHING':
      answers = payload.pairs.map((p) => [norm(p.leftHtml), norm(p.rightHtml)]).sort((a, b) => a[0]!.localeCompare(b[0]!));
      break;
    case 'BLANKS':
      answers = payload.blanks.map((b) => b.accept.map((a) => a.toLowerCase().trim()).sort());
      break;
    default:
      answers = null;
  }
  return sha256Hex(canonicalize({ type: payload.type, text: norm(stemHtml), media: mediaIdsInHtml(stemHtml).sort(), answers }));
}
