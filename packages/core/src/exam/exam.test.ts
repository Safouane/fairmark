import { describe, expect, it } from 'vitest';
import { gradeSubmission } from '../grading/grade.ts';
import { ExamSnapshot, type SnapshotItem } from '../schema/exam.ts';
import { ExamPackage } from '../schema/package.ts';
import { Submission, SUBMISSION_FORMAT } from '../schema/submission.ts';
import { assignMatchTokens, buildPackage, sealSubmission, snapshotHash, submissionIntact, untokenizeAnswers } from './package.ts';
import { seededShuffle } from './shuffle.ts';

const items: SnapshotItem[] = [
  {
    pos: 1,
    questionId: 'q1',
    revision: 1,
    points: 2,
    stemHtml: '<p>2 + 2 ?</p>',
    objectiveIds: [],
    payload: { type: 'MCQ_SINGLE', options: [{ id: 'a', html: '4', correct: true }, { id: 'b', html: '5', correct: false }] },
  },
  {
    pos: 2,
    questionId: 'q2',
    revision: 3,
    points: 4,
    stemHtml: '<p>Associer</p>',
    objectiveIds: [],
    payload: {
      type: 'MATCHING',
      pairs: [
        { id: 'ma', leftHtml: 'Maroc', rightHtml: 'Rabat' },
        { id: 'fr', leftHtml: 'France', rightHtml: 'Paris' },
        { id: 'jp', leftHtml: 'Japon', rightHtml: 'Tokyo' },
      ],
    },
  },
  {
    pos: 3,
    questionId: 'q3',
    revision: 1,
    points: 2,
    stemHtml: '<p>Le <x-blank data-id="b1"></x-blank> dort sur le <x-blank data-id="b2"></x-blank>.</p>',
    objectiveIds: [],
    payload: {
      type: 'BLANKS',
      mode: 'wordbank',
      distractors: ['chien'],
      blanks: [
        { id: 'b1', accept: ['chat'], caseSensitive: false, ignoreArabicDiacritics: false },
        { id: 'b2', accept: ['tapis', 'tapi'], caseSensitive: false, ignoreArabicDiacritics: false },
      ],
    },
    modelAnswer: undefined,
  },
  { pos: 4, questionId: 'q4', revision: 1, points: 5, stemHtml: '<p>Expliquer.</p>', objectiveIds: [], payload: { type: 'ESSAY' }, modelAnswer: 'secret model answer', rubric: [{ id: 'c1', description: 'secret criterion', points: 5 }] },
];

let n = 0;
const snapshot = (mode: 'BLIND' | 'IMMEDIATE') =>
  ExamSnapshot.parse({
    examVersionId: 'v1',
    examId: 'e1',
    n: 1,
    title: 'Contrôle 2',
    lang: 'fr',
    durationMin: 55,
    mode,
    settings: {},
    ai: {},
    items: assignMatchTokens(items, () => `t${(n++).toString(36).padStart(4, '0')}`),
  });

const roster = [{ id: 's1', label: 'El Amrani Yasmine', className: 'TC-3', order: 1 }];

describe('student package', () => {
  it('contains no correct answers, accepted answers, model answers or criteria in BLIND mode', () => {
    const pkg = ExamPackage.parse(buildPackage({ snapshot: snapshot('BLIND'), roster, className: 'TC-3' }));
    const text = JSON.stringify(pkg);
    for (const secret of ['"correct"', 'accept', 'secret model answer', 'secret criterion', 'Rabat"},{"id":"ma']) expect(text).not.toContain(secret);
    expect(pkg.key).toBeNull();
    expect(pkg.items[2]!.wordbank).toEqual(['chat', 'chien', 'tapis']);
  });

  it('hides the matching key behind tokens', () => {
    const s = snapshot('BLIND');
    const pkg = buildPackage({ snapshot: s, roster, className: null });
    const m = pkg.items[1]!;
    expect(m.left!.map((l) => l.id)).toEqual(['ma', 'fr', 'jp']);
    const rightIds = m.right!.map((r) => r.id);
    expect(rightIds.some((id) => ['ma', 'fr', 'jp'].includes(id))).toBe(false);
    // a perfect student answer, expressed with tokens, grades as full marks
    const tokens = s.items[1]!.matchTokens!;
    const answers = { '2': { ma: tokens.ma!, fr: tokens.fr!, jp: tokens.jp! } };
    expect(untokenizeAnswers(s.items, answers)).toEqual({ '2': { ma: 'ma', fr: 'fr', jp: 'jp' } });
    expect(gradeSubmission(s, answers).items[1]!.points).toBe(4);
    // submitting raw pair IDs directly must never bypass tokens
    const forged = { '2': { ma: 'ma', fr: 'fr', jp: 'jp' } };
    expect(gradeSubmission(s, forged).items[1]!.points).toBe(0);
  });

  it('includes the key only in IMMEDIATE mode', () => {
    const pkg = buildPackage({ snapshot: snapshot('IMMEDIATE'), roster, className: null });
    expect(pkg.key).toHaveLength(4);
  });

  it('pins the snapshot hash', () => {
    const s = snapshot('BLIND');
    expect(buildPackage({ snapshot: s, roster, className: null }).snapshotSha256).toBe(snapshotHash(s));
  });
});

describe('seeded shuffle', () => {
  it('is deterministic per seed and a permutation', () => {
    const xs = Array.from({ length: 20 }, (_, i) => i);
    const a = seededShuffle(xs, 'v1:s1:items');
    expect(seededShuffle(xs, 'v1:s1:items')).toEqual(a);
    expect([...a].sort((x, y) => x - y)).toEqual(xs);
    expect(seededShuffle(xs, 'v1:s2:items')).not.toEqual(a);
  });
});

describe('sealed submissions', () => {
  it('validate and detect any change to the file', () => {
    const sub = sealSubmission({
      format: SUBMISSION_FORMAT,
      examVersionId: 'v1',
      snapshotSha256: 'a'.repeat(64),
      students: ['s1'],
      startedAt: '2026-11-16T08:30:00+01:00',
      submittedAt: '2026-11-16T09:20:00+01:00',
      durationS: 3000,
      answers: { '1': 'a' },
      events: [],
    });
    expect(Submission.safeParse(sub).success).toBe(true);
    expect(submissionIntact(sub)).toBe(true);
    expect(submissionIntact({ ...sub, answers: { '1': 'b' } })).toBe(false);
    expect(Submission.safeParse({ ...sub, students: ['s1', 's1'] }).success).toBe(false);
  });
});
