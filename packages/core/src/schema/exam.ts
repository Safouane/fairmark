import { z } from 'zod';
import { Id, QuestionPayload, RubricCriterion } from './question.ts';

export const ExamMode = z.enum(['IMMEDIATE', 'BLIND', 'HYBRID']);
export type ExamMode = z.infer<typeof ExamMode>;

export const Lang = z.enum(['fr', 'en', 'ar']);
export type Lang = z.infer<typeof Lang>;

export const AiConfig = z.object({
  /** Score below which an AI grade is sent to the review queue (0–1). */
  reviewBelowConfidence: z.number().min(0).max(1).default(0.6),
  /** When false, an open answer scores all or nothing (threshold applied in code, never by the LLM). */
  allowPartial: z.boolean().default(true),
  fullCreditThreshold: z.number().min(0).max(1).default(0.8),
  feedback: z.enum(['NONE', 'CONCISE', 'DETAILED']).default('CONCISE'),
  /** Per-exam model override (a model library id); null = the app's active model. */
  modelId: z.string().nullable().default(null),
});
export type AiConfig = z.infer<typeof AiConfig>;

export const SnapshotItem = z.object({
  pos: z.number().int().positive(),
  questionId: Id,
  revision: z.number().int().nonnegative(),
  points: z.number().positive(),
  stemHtml: z.string(),
  payload: QuestionPayload,
  modelAnswer: z.string().optional(),
  rubric: z.array(RubricCriterion).optional(),
  objectiveIds: z.array(Id).default([]),
  /**
   * MATCHING only: opaque token shown to students for each right-hand side, fixed at publish.
   * Students answer `{ leftPairId: token }`, so the HTML never reveals which right side
   * belongs to which left side.
   */
  matchTokens: z.record(Id, Id).optional(),
});
export type SnapshotItem = z.infer<typeof SnapshotItem>;

export const ExamSettings = z.object({
  shuffleItems: z.boolean().default(false),
  shuffleOptions: z.boolean().default(true),
  pairMode: z.boolean().default(false),
  view: z.enum(['paged', 'scroll']).default('paged'),
});
export type ExamSettings = z.infer<typeof ExamSettings>;

/**
 * Editable exam configuration (stored on the draft; mode, duration, language, settings and AI are
 * copied into each published snapshot, `series` is not, so it never changes a snapshot hash).
 */
export const ExamConfig = z.object({
  mode: ExamMode.default('BLIND'),
  durationMin: z.number().int().positive().max(600).default(55),
  lang: Lang.default('fr'),
  /** Parallel papers of one test (A/B, OFF/SEC1…) share a series: their results can be exported merged. */
  series: z.string().max(64).nullable().default(null),
  settings: ExamSettings.default({ shuffleItems: false, shuffleOptions: true, pairMode: false, view: 'paged' }),
  ai: AiConfig.default({ reviewBelowConfidence: 0.6, allowPartial: true, fullCreditThreshold: 0.8, feedback: 'CONCISE', modelId: null }),
});
export type ExamConfig = z.infer<typeof ExamConfig>;

/** Immutable, published content of one exam version. Grading only ever reads this (audit D1, D2). */
export const ExamSnapshot = z.object({
  examVersionId: Id,
  examId: Id,
  n: z.number().int().positive(),
  title: z.string().min(1),
  lang: Lang,
  durationMin: z.number().int().positive().max(600),
  mode: ExamMode,
  settings: ExamSettings,
  ai: AiConfig,
  items: z.array(SnapshotItem).min(1),
});
export type ExamSnapshot = z.infer<typeof ExamSnapshot>;
