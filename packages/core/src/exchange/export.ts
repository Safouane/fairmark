import { mediaIdsInHtml } from '../media.ts';
import type { Lang } from '../schema/exam.ts';
import type { Question } from '../schema/question.ts';
import { htmlToText } from '../text.ts';
import { QUESTION_FILE_FORMAT, SIMPLE_TYPE } from './convert.ts';

export interface ExportEntry {
  question: Omit<Question, 'id'> & { id?: string };
  /** Objective codes (node ids differ between teachers, codes travel). */
  objectiveCodes: string[];
  /** Bank name, written on each question when the file holds several banks. */
  bank?: string;
}

/**
 * A bank as a question file another Fairmark imports without loss: each entry carries the stored
 * question (`fairmark`), a readable `text` for people and AIs, and the pictures are embedded once.
 */
export function buildQuestionFile(input: { bank: string | null; language: Lang; entries: ExportEntry[]; images: Record<string, string>; exportedAt?: string }): Record<string, unknown> {
  return {
    format: QUESTION_FILE_FORMAT,
    ...(input.bank ? { bank: input.bank } : {}),
    language: input.language,
    exported_at: input.exportedAt ?? new Date().toISOString(),
    questions: input.entries.map(({ question: q, objectiveCodes, bank }) => ({
      ...(bank ? { bank } : {}),
      type: SIMPLE_TYPE[q.payload.type],
      text: htmlToText(q.stemHtml),
      points: q.points,
      ...(objectiveCodes.length ? { objectives: objectiveCodes } : {}),
      fairmark: {
        stemHtml: q.stemHtml,
        points: q.points,
        difficulty: q.difficulty,
        payload: q.payload,
        ...(q.modelAnswer ? { modelAnswer: q.modelAnswer } : {}),
        ...(q.rubric ? { rubric: q.rubric } : {}),
      },
    })),
    images: input.images,
  };
}

/** sha256 of every picture the entries show, for embedding. */
export const imagesOf = (entries: ExportEntry[]): string[] => [...new Set(entries.flatMap((e) => mediaIdsInHtml(e.question.stemHtml)))];
