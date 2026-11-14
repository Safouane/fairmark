import { describe, expect, it } from 'vitest';
import { canonicalize, sha256Hex } from '../log/index.ts';
import { MESSAGES } from '../i18n/index.ts';
import { blankIdsInStem, Question, QuestionPayload } from './question.ts';
import { Submission, SUBMISSION_FORMAT } from './submission.ts';

describe('QuestionPayload', () => {
  it('requires exactly one correct option for single choice and true/false', () => {
    const opts = (a: boolean, b: boolean) => [
      { id: 'a', html: 'A', correct: a },
      { id: 'b', html: 'B', correct: b },
    ];
    expect(QuestionPayload.safeParse({ type: 'MCQ_SINGLE', options: opts(true, false) }).success).toBe(true);
    expect(QuestionPayload.safeParse({ type: 'MCQ_SINGLE', options: opts(true, true) }).success).toBe(false);
    expect(QuestionPayload.safeParse({ type: 'TRUE_FALSE', options: opts(false, false) }).success).toBe(false);
    expect(QuestionPayload.safeParse({ type: 'MCQ_MULTI', options: opts(false, false) }).success).toBe(false);
  });

  it('rejects duplicate ids', () => {
    const r = QuestionPayload.safeParse({
      type: 'MATCHING',
      pairs: [
        { id: 'x', leftHtml: 'a', rightHtml: 'b' },
        { id: 'x', leftHtml: 'c', rightHtml: 'd' },
      ],
    });
    expect(r.success).toBe(false);
  });
});

describe('Question with blanks', () => {
  const base = {
    id: 'q1',
    points: 2,
    payload: { type: 'BLANKS', blanks: [{ id: 'b1', accept: ['chat'] }] },
  };

  it('finds blanks in the stem and leaves LaTeX brackets alone', () => {
    const stem = String.raw`<p>\[ x^2 \] Le <x-blank data-id="b1"></x-blank> dort [ici].</p>`;
    expect(blankIdsInStem(stem)).toEqual(['b1']);
    expect(Question.safeParse({ ...base, stemHtml: stem }).success).toBe(true);
  });

  it('reports blanks missing from the text or undefined in the payload', () => {
    expect(Question.safeParse({ ...base, stemHtml: '<p>Le chat</p>' }).success).toBe(false);
    expect(Question.safeParse({ ...base, stemHtml: '<p><x-blank data-id="b1"></x-blank> <x-blank data-id="b2"></x-blank></p>' }).success).toBe(false);
  });
});

describe('Submission', () => {
  const body = {
    format: SUBMISSION_FORMAT,
    examVersionId: '01JD0000000000000000000000',
    snapshotSha256: 'a'.repeat(64),
    students: ['s_tc3_014'],
    startedAt: '2026-11-14T08:30:00+01:00',
    submittedAt: '2026-11-14T09:20:00+01:00',
    durationS: 3000,
    answers: { '1': 'o2', '2': ['o1', 'o3'], '3': { b1: 'chat' }, '4': 'Réponse libre' },
    events: [{ t: 120, kind: 'blur' }],
  };

  it('accepts a well-formed file', () => {
    const contentSha256 = sha256Hex(canonicalize(body));
    expect(Submission.safeParse({ ...body, contentSha256 }).success).toBe(true);
  });

  it('rejects unknown formats, more than two students and non-numeric answer keys', () => {
    const contentSha256 = 'b'.repeat(64);
    expect(Submission.safeParse({ ...body, contentSha256, format: 'examforger.submission/0' }).success).toBe(false);
    expect(Submission.safeParse({ ...body, contentSha256, students: ['a', 'b', 'c'] }).success).toBe(false);
    expect(Submission.safeParse({ ...body, contentSha256, answers: { abc: 'x' } }).success).toBe(false);
  });
});

describe('i18n', () => {
  it('has every message in every language', () => {
    const keys = Object.keys(MESSAGES.fr).sort();
    expect(Object.keys(MESSAGES.en).sort()).toEqual(keys);
    expect(Object.keys(MESSAGES.ar).sort()).toEqual(keys);
  });
});
