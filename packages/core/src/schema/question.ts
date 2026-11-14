import { z } from 'zod';

/** Short stable identifier (ULID, nanoid or "o1"-style ids inside a question). */
export const Id = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/, 'Use letters, digits, "_" or "-" only');

export const QuestionType = z.enum([
  'MCQ_SINGLE',
  'MCQ_MULTI',
  'TRUE_FALSE',
  'MATCHING',
  'BLANKS',
  'SHORT_ANSWER',
  'ESSAY',
  'CODE',
]);
export type QuestionType = z.infer<typeof QuestionType>;

/** Types scored by the deterministic engine. The others go to AI or the teacher. */
export const DETERMINISTIC_TYPES: readonly QuestionType[] = ['MCQ_SINGLE', 'MCQ_MULTI', 'TRUE_FALSE', 'MATCHING', 'BLANKS'];
export const OPEN_TYPES: readonly QuestionType[] = ['SHORT_ANSWER', 'ESSAY', 'CODE'];

export const Difficulty = z.enum(['EASY', 'MEDIUM', 'HARD']);

const Option = z.object({ id: Id, html: z.string().min(1), correct: z.boolean() });
const Pair = z.object({ id: Id, leftHtml: z.string().min(1), rightHtml: z.string().min(1) });
const Blank = z.object({
  id: Id,
  /** Every accepted spelling. Compared after normalization (see grading/normalize). */
  accept: z.array(z.string().min(1)).min(1),
  caseSensitive: z.boolean().default(false),
  /** Ignore Arabic short vowels (harakat). Off by default: grammar exercises may test them. */
  ignoreArabicDiacritics: z.boolean().default(false),
});
export const RubricCriterion = z.object({ id: Id, description: z.string().min(1), points: z.number().positive() });

const choiceMembers = {
  MCQ_SINGLE: z.object({ type: z.literal('MCQ_SINGLE'), options: z.array(Option).min(2).max(12) }),
  TRUE_FALSE: z.object({ type: z.literal('TRUE_FALSE'), options: z.array(Option).length(2) }),
  MCQ_MULTI: z.object({ type: z.literal('MCQ_MULTI'), options: z.array(Option).min(2).max(12) }),
};

export const QuestionPayload = z
  .discriminatedUnion('type', [
    choiceMembers.MCQ_SINGLE,
    choiceMembers.TRUE_FALSE,
    choiceMembers.MCQ_MULTI,
    z.object({ type: z.literal('MATCHING'), pairs: z.array(Pair).min(2).max(12) }),
    z.object({
      type: z.literal('BLANKS'),
      /** typed: students type each answer; wordbank: students drag from a shuffled list. */
      mode: z.enum(['typed', 'wordbank']).default('typed'),
      blanks: z.array(Blank).min(1).max(30),
      /** Extra wrong words shown in the word bank. */
      distractors: z.array(z.string().min(1)).max(20).default([]),
    }),
    z.object({ type: z.literal('SHORT_ANSWER') }),
    z.object({ type: z.literal('ESSAY') }),
    z.object({ type: z.literal('CODE'), language: z.string().max(32).optional() }),
  ])
  .superRefine((p, ctx) => {
    if ('options' in p) {
      const correct = p.options.filter((o) => o.correct).length;
      if ((p.type === 'MCQ_SINGLE' || p.type === 'TRUE_FALSE') && correct !== 1) {
        ctx.addIssue({ code: 'custom', path: ['options'], message: 'Exactly one option must be correct' });
      }
      if (p.type === 'MCQ_MULTI' && correct < 1) {
        ctx.addIssue({ code: 'custom', path: ['options'], message: 'At least one option must be correct' });
      }
      assertUniqueIds(p.options, ctx, 'options');
    }
    if (p.type === 'MATCHING') assertUniqueIds(p.pairs, ctx, 'pairs');
    if (p.type === 'BLANKS') assertUniqueIds(p.blanks, ctx, 'blanks');
  });
export type QuestionPayload = z.infer<typeof QuestionPayload>;

function assertUniqueIds(items: { id: string }[], ctx: z.RefinementCtx, path: string) {
  const seen = new Set<string>();
  for (const it of items) {
    if (seen.has(it.id)) ctx.addIssue({ code: 'custom', path: [path], message: `Duplicate id "${it.id}"` });
    seen.add(it.id);
  }
}

/**
 * Blanks are marked in the stem as `<x-blank data-id="b1"></x-blank>` elements, never with bracket
 * syntax, so they cannot collide with LaTeX `\[ … \]` (v1 audit finding D7).
 */
const BLANK_TAG = /<x-blank\b[^>]*\bdata-id="([A-Za-z0-9_-]+)"[^>]*>\s*<\/x-blank>/g;

export function blankIdsInStem(stemHtml: string): string[] {
  return [...stemHtml.matchAll(BLANK_TAG)].map((m) => m[1]!);
}

export const Question = z
  .object({
    id: Id,
    stemHtml: z.string().min(1),
    points: z.number().positive().max(100),
    difficulty: Difficulty.default('MEDIUM'),
    payload: QuestionPayload,
    modelAnswer: z.string().optional(),
    rubric: z.array(RubricCriterion).optional(),
    objectiveIds: z.array(Id).default([]),
  })
  .superRefine((q, ctx) => {
    if (q.payload.type === 'BLANKS') {
      const inStem = blankIdsInStem(q.stemHtml);
      const defined = q.payload.blanks.map((b) => b.id);
      const missing = defined.filter((id) => !inStem.includes(id));
      const unknown = inStem.filter((id) => !defined.includes(id));
      if (missing.length) ctx.addIssue({ code: 'custom', path: ['stemHtml'], message: `Blanks not placed in the text: ${missing.join(', ')}` });
      if (unknown.length) ctx.addIssue({ code: 'custom', path: ['stemHtml'], message: `Text references undefined blanks: ${unknown.join(', ')}` });
    }
  });
export type Question = z.infer<typeof Question>;
