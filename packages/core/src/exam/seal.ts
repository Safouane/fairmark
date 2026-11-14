import { canonicalize } from '../log/canonical.ts';
import { sha256LiteHex } from '../log/sha256-lite.ts';
import type { Submission } from '../schema/submission.ts';

export type SubmissionBody = Omit<Submission, 'contentSha256'>;

/** Seals a submission: the hash detects corruption or hand-editing of the file in transit. (ES2017-safe) */
export function sealSubmission(body: SubmissionBody): Submission {
  return { ...body, contentSha256: sha256LiteHex(canonicalize(body)) };
}

export function submissionIntact(s: Submission): boolean {
  const { contentSha256, ...body } = s;
  return sha256LiteHex(canonicalize(body)) === contentSha256;
}
