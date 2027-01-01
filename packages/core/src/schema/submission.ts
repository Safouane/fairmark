import { z } from 'zod';
import { Id } from './question.ts';

/**
 * A student response for one item:
 * - MCQ_SINGLE / TRUE_FALSE: option id
 * - MCQ_MULTI: option ids
 * - MATCHING: { leftPairId: chosenRightPairId }
 * - BLANKS: { blankId: text }
 * - open types: free text
 */
export const ItemResponse = z.union([z.string().max(20_000), z.array(z.string().max(64)).max(50), z.record(z.string().max(64), z.string().max(500))]);
export type ItemResponse = z.infer<typeof ItemResponse>;

export const SubmissionEvent = z.object({
  /** Seconds since the exam started. */
  t: z.number().nonnegative(),
  kind: z.enum(['blur', 'focus', 'hidden', 'visible', 'resume', 'save']),
});

import { SUBMISSION_FORMAT } from './formats.ts';
export { SUBMISSION_FORMAT };

/** The file a student saves at the end of an exam (see docs/02-architecture.md). */
export const Submission = z.object({
  format: z.literal(SUBMISSION_FORMAT),
  examVersionId: Id,
  snapshotSha256: z.string().regex(/^[0-9a-f]{64}$/),
  students: z.array(Id).min(1).max(2).refine((ids) => new Set(ids).size === ids.length, 'Duplicate student id'),
  startedAt: z.iso.datetime({ offset: true }),
  submittedAt: z.iso.datetime({ offset: true }),
  durationS: z.number().int().nonnegative(),
  device: z.string().max(40).optional(),
  /** Keyed by item position, as a string. */
  answers: z.record(z.string().regex(/^\d+$/), ItemResponse),
  events: z.array(SubmissionEvent).max(5_000).default([]),
  /** sha256 of the canonical JSON of every other field: detects corruption, not forgery. */
  contentSha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type Submission = z.infer<typeof Submission>;
