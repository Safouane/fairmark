import { z } from 'zod';
import { ExamMode, ExamSettings, Lang, SnapshotItem } from './exam.ts';
import { Id, QuestionType } from './question.ts';

import { PACKAGE_FORMAT } from './formats.ts';
export { PACKAGE_FORMAT };

const Html = z.string();

/** What a student's browser receives for one item: never the correct answers (except in IMMEDIATE mode, via `key`). */
export const PackageItem = z.object({
  pos: z.number().int().positive(),
  type: QuestionType,
  points: z.number().positive(),
  stemHtml: Html,
  options: z.array(z.object({ id: Id, html: Html })).optional(),
  left: z.array(z.object({ id: Id, html: Html })).optional(),
  right: z.array(z.object({ id: Id, html: Html })).optional(),
  blanks: z.array(z.object({ id: Id })).optional(),
  /** BLANKS in word-bank mode: every accepted first answer plus the distractors, sorted (not in blank order). */
  wordbank: z.array(z.string()).optional(),
  language: z.string().optional(),
});
export type PackageItem = z.infer<typeof PackageItem>;

export const RosterEntry = z.object({
  id: Id,
  label: z.string(),
  className: z.string(),
  order: z.number().int().nullable(),
});
export type RosterEntry = z.infer<typeof RosterEntry>;

/** Embedded in the exported exam HTML. See docs/02-architecture.md. */
export const ExamPackage = z.object({
  format: z.literal(PACKAGE_FORMAT),
  examVersionId: Id,
  snapshotSha256: z.string().regex(/^[0-9a-f]{64}$/),
  title: z.string(),
  lang: Lang,
  durationMin: z.number().int().positive(),
  mode: ExamMode,
  settings: ExamSettings,
  className: z.string().nullable(),
  roster: z.array(RosterEntry),
  items: z.array(PackageItem).min(1),
  /** IMMEDIATE mode only: grading data so the student sees a score right away. */
  key: z.array(SnapshotItem).nullable(),
  exportedAt: z.string(),
});
export type ExamPackage = z.infer<typeof ExamPackage>;
