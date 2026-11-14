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
});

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
});
export type SnapshotItem = z.infer<typeof SnapshotItem>;

/** Immutable, published content of one exam version. Grading only ever reads this (audit D1, D2). */
export const ExamSnapshot = z.object({
  examVersionId: Id,
  examId: Id,
  n: z.number().int().positive(),
  title: z.string().min(1),
  lang: Lang,
  durationMin: z.number().int().positive().max(600),
  mode: ExamMode,
  settings: z.object({
    shuffleItems: z.boolean().default(false),
    shuffleOptions: z.boolean().default(true),
    pairMode: z.boolean().default(false),
    view: z.enum(['paged', 'scroll']).default('paged'),
  }),
  ai: AiConfig,
  items: z.array(SnapshotItem).min(1),
});
export type ExamSnapshot = z.infer<typeof ExamSnapshot>;
