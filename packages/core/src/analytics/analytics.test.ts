import { describe, expect, it } from 'vitest';
import { ExamSnapshot } from '../schema/exam.ts';
import { analyzeItems, objectiveMastery, scoreStats, submissionScore, type ScoredSubmission } from './analytics.ts';

const snapshot = ExamSnapshot.parse({
  examVersionId: 'v1',
  examId: 'e1',
  n: 1,
  title: 'T',
  lang: 'fr',
  durationMin: 30,
  mode: 'BLIND',
  settings: {},
  ai: {},
  items: [
    {
      pos: 1,
      questionId: 'q1',
      revision: 1,
      points: 2,
      stemHtml: 'x',
      objectiveIds: ['o1'],
      payload: { type: 'MCQ_SINGLE', options: [{ id: 'a', html: 'A', correct: true }, { id: 'b', html: 'B', correct: false }, { id: 'c', html: 'C', correct: false }] },
    },
    { pos: 2, questionId: 'q2', revision: 1, points: 2, stemHtml: 'y', objectiveIds: ['o1', 'o2'], payload: { type: 'SHORT_ANSWER' } },
    { pos: 3, questionId: 'q3', revision: 1, points: 1, stemHtml: 'z', objectiveIds: [], payload: { type: 'TRUE_FALSE', options: [{ id: 'v', html: 'V', correct: true }, { id: 'f', html: 'F', correct: false }] } },
  ],
});

/** 10 students: the stronger ones pick "a" (correct) on item 1; item 3 is answered correctly by the weaker ones only. */
const subs: ScoredSubmission[] = Array.from({ length: 10 }, (_, i) => {
  const strong = i < 5;
  return {
    id: `s${i}`,
    studentIds: [`st${i}`],
    items: [
      { pos: 1, points: strong ? 2 : 0, max: 2, status: 'graded', response: strong ? 'a' : 'b' },
      { pos: 2, points: strong ? 2 : 0.5, max: 2, status: i === 9 ? 'needs_ai' : 'graded', response: 'texte' },
      // six students (the five strong ones and one more) pick the wrong option "f"
      { pos: 3, points: i < 6 ? 0 : 1, max: 1, status: 'graded', response: i < 6 ? 'f' : 'v' },
    ],
  };
});

describe('submissionScore', () => {
  it('scores on /20 and leaves pending AI items out of both points and maximum', () => {
    expect(submissionScore(subs[0]!)).toEqual({ points: 4, max: 5, on20: 16, pending: 0 });
    expect(submissionScore(subs[9]!)).toEqual({ points: 1, max: 3, on20: 6.67, pending: 1 });
  });
});

describe('scoreStats', () => {
  it('computes mean, median, pass rate and the /20 bands', () => {
    const s = scoreStats(subs);
    expect(s.count).toBe(10);
    expect(s.passRate).toBe(0.5);
    expect(s.bins.reduce((a, b) => a + b, 0)).toBe(10);
    expect(s.max).toBe(16);
    expect(scoreStats([])).toMatchObject({ count: 0, mean: 0 });
  });
  it('puts a perfect 20 in the top band', () => {
    const perfect: ScoredSubmission = { id: 'p', studentIds: ['x'], items: [{ pos: 1, points: 2, max: 2, status: 'graded', response: 'a' }] };
    expect(scoreStats([perfect]).bins.at(-1)).toBe(1);
  });
});

describe('analyzeItems', () => {
  const stats = analyzeItems(snapshot, subs);
  it('computes difficulty and discrimination', () => {
    expect(stats[0]).toMatchObject({ pos: 1, difficulty: 0.5, discrimination: 1 });
    expect(stats[2]!.discrimination).toBeLessThan(0);
    expect(stats[2]!.flags).toContain('negative_discrimination');
  });
  it('counts option choices overall and by group, and flags a distractor chosen more than the key', () => {
    const opts = stats[0]!.options!;
    expect(opts.find((o) => o.id === 'a')).toMatchObject({ picked: 5, upper: 3, lower: 0 });
    expect(opts.find((o) => o.id === 'b')).toMatchObject({ picked: 5, upper: 0, lower: 3 });
    expect(stats[2]!.flags).toContain('distractor_beats_key');
  });
  it('excludes pending AI answers from an item', () => {
    expect(stats[1]!.scored).toBe(9);
  });
  it('returns null discrimination for tiny groups', () => {
    expect(analyzeItems(snapshot, subs.slice(0, 3))[0]!.discrimination).toBeNull();
  });
});

describe('objectiveMastery', () => {
  it('aggregates per objective and per student', () => {
    const m = objectiveMastery(snapshot, subs);
    const o1 = m.find((x) => x.objectiveId === 'o1')!;
    expect(o1.items).toEqual([1, 2]);
    expect(o1.perStudent.find((p) => p.studentId === 'st0')!.ratio).toBe(1);
    expect(o1.perStudent.find((p) => p.studentId === 'st9')!.ratio).toBe(0); // item 2 pending → only item 1 counts
    expect(m.find((x) => x.objectiveId === 'o2')!.perStudent).toHaveLength(9);
  });
});
