/**
 * Constants shared with the student runtime. This module must stay free of zod and of any
 * syntax or API newer than ES2017 (the runtime targets old classroom browsers).
 */
export const SUBMISSION_FORMAT = 'examforger.submission/1';
export const PACKAGE_FORMAT = 'examforger.package/1';

/** Types scored by the deterministic engine. The others go to AI or the teacher. */
export const DETERMINISTIC_TYPES = ['MCQ_SINGLE', 'MCQ_MULTI', 'TRUE_FALSE', 'MATCHING', 'BLANKS'] as const;
export const OPEN_TYPES = ['SHORT_ANSWER', 'ESSAY', 'CODE'] as const;
