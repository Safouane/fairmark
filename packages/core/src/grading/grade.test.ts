import { describe, expect, it } from 'vitest';
import { ExamSnapshot, type SnapshotItem } from '../schema/exam.ts';
import { gradeItem, gradeSubmission, round2, toTwenty } from './grade.ts';
import { normalizeAnswer } from './normalize.ts';

/**
 * The first four blocks port the cases from v1 `exam_manager/tests/test_grading_pytest.py`
 * so the new engine keeps v1's scoring rules (MCQ partial credit, over-selection penalty,
 * matching and fill-in-the-blank partial credit).
 */
const item = (pos: number, points: number, payload: SnapshotItem['payload'], stemHtml = '<p>Q</p>'): SnapshotItem => ({
  pos,
  questionId: `q${pos}`,
  revision: 1,
  points,
  stemHtml,
  payload,
  objectiveIds: [],
});

const mcq = item(1, 2, {
  type: 'MCQ_SINGLE',
  options: [
    { id: 'four', html: '4', correct: true },
    { id: 'five', html: '5', correct: false },
  ],
});
const multi = item(2, 3, {
  type: 'MCQ_MULTI',
  options: [
    { id: 'two', html: '2', correct: true },
    { id: 'fourm', html: '4', correct: true },
    { id: 'three', html: '3', correct: false },
  ],
});
const matching = item(3, 4, {
  type: 'MATCHING',
  pairs: [
    { id: 'fr', leftHtml: 'France', rightHtml: 'Paris' },
    { id: 'jp', leftHtml: 'Japan', rightHtml: 'Tokyo' },
  ],
});
const blanks = item(
  4,
  2,
  {
    type: 'BLANKS',
    mode: 'wordbank',
    distractors: [],
    blanks: [
      { id: 'b0', accept: ['cat'], caseSensitive: false, ignoreArabicDiacritics: false },
      { id: 'b1', accept: ['règle'], caseSensitive: false, ignoreArabicDiacritics: false },
    ],
  },
  '<p>The <x-blank data-id="b0"></x-blank> sat on the <x-blank data-id="b1"></x-blank>.</p>',
);

describe('v1 parity: MCQ single', () => {
  it('awards full points for the correct option', () => expect(gradeItem(mcq, 'four').points).toBe(2));
  it('awards 0 for a wrong or unknown option', () => {
    expect(gradeItem(mcq, 'five').points).toBe(0);
    expect(gradeItem(mcq, '999').points).toBe(0);
  });
});

describe('v1 parity: MCQ multi partial credit', () => {
  it('all correct → full points', () => expect(gradeItem(multi, ['two', 'fourm']).points).toBe(3));
  it('one of two correct → half', () => expect(gradeItem(multi, ['two']).points).toBe(1.5));
  it('over-selection → 0', () => expect(gradeItem(multi, ['two', 'fourm', 'three']).points).toBe(0));
  it('same count with one wrong → half', () => expect(gradeItem(multi, ['two', 'three']).points).toBe(1.5));
  it('duplicate ids are counted once', () => expect(gradeItem(multi, ['two', 'two']).points).toBe(1.5));
});

describe('v1 parity: matching partial credit', () => {
  it('2/2 pairs → full points', () => expect(gradeItem(matching, { fr: 'fr', jp: 'jp' }).points).toBe(4));
  it('1/2 pairs → half', () => expect(gradeItem(matching, { fr: 'fr', jp: 'fr' }).points).toBe(2));
});

describe('v1 parity: blanks with accents', () => {
  it('matches "règle" exactly', () => expect(gradeItem(blanks, { b0: 'cat', b1: 'règle' }).points).toBe(2));
  it('partial credit', () => expect(gradeItem(blanks, { b0: 'dog', b1: 'règle' }).points).toBe(1));
});

describe('blanks normalization (new)', () => {
  it('accepts NFD input (e + combining accent) and stray spaces/case', () => {
    expect(gradeItem(blanks, { b0: '  CAT ', b1: 'règle' }).points).toBe(2);
  });
  it('keeps Latin accents significant', () => expect(gradeItem(blanks, { b0: 'cat', b1: 'regle' }).points).toBe(1));
  it('never treats an empty answer as correct', () => expect(gradeItem(blanks, { b0: ' ', b1: '' }).status).toBe('graded'));
  it('strips tatweel always and harakat only when enabled', () => {
    expect(normalizeAnswer('كـتاب')).toBe('كتاب');
    expect(normalizeAnswer('كِتَابٌ')).toBe('كِتَابٌ');
    expect(normalizeAnswer('كِتَابٌ', { ignoreArabicDiacritics: true })).toBe('كتاب');
  });
});

describe('statuses and shapes', () => {
  const open = item(5, 5, { type: 'SHORT_ANSWER' });
  it('open answers wait for AI grading', () => expect(gradeItem(open, 'La fonction décroît').status).toBe('needs_ai'));
  it('empty answers are unanswered', () => {
    for (const empty of [undefined, null, '', '   ', [], {}]) expect(gradeItem(mcq, empty).status).toBe('unanswered');
  });
  it('wrong response shape is invalid, never an exception', () => {
    expect(gradeItem(mcq, ['four']).status).toBe('invalid');
    expect(gradeItem(multi, 'two').status).toBe('invalid');
    expect(gradeItem(matching, 'fr').status).toBe('invalid');
    expect(gradeItem(open, { a: 'b' }).status).toBe('invalid');
  });
});

describe('gradeSubmission', () => {
  const snapshot = ExamSnapshot.parse({
    examVersionId: 'v1',
    examId: 'e1',
    n: 1,
    title: 'Contrôle 1',
    lang: 'fr',
    durationMin: 55,
    mode: 'BLIND',
    settings: {},
    ai: {},
    items: [mcq, multi, matching, blanks, item(5, 5, { type: 'ESSAY' })],
  });
  it('sums points, totals the maximum and lists AI-pending items', () => {
    const r = gradeSubmission(snapshot, { '1': 'four', '2': ['two'], '3': { fr: 'fr', jp: 'jp' }, '4': { b0: 'cat' }, '5': 'Texte libre' });
    expect(r.autoPoints).toBe(2 + 1.5 + 4 + 1);
    expect(r.maxPoints).toBe(16);
    expect(r.pendingAi).toEqual([5]);
  });
  it('converts to the /20 scale', () => {
    expect(toTwenty(8.5, 16)).toBe(10.63);
    expect(toTwenty(1, 0)).toBe(0);
  });
  it('rounds float noise away', () => expect(round2(0.1 + 0.2)).toBe(0.3));
});
