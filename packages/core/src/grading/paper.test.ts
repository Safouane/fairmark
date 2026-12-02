import { describe, expect, it } from 'vitest';
import { ExamSnapshot, type SnapshotItem } from '../schema/exam.ts';
import { paperAnswer, paperAnswers, sameMark, storedPaperMark } from './paper.ts';

const opts = (n: number, correct: number) => Array.from({ length: n }, (_, i) => ({ id: `o${i + 1}`, html: `option ${i + 1}`, correct: i === correct }));
const items: SnapshotItem[] = [
  { pos: 1, questionId: 'q1', revision: 1, points: 2, stemHtml: '<p>QCM</p>', payload: { type: 'MCQ_SINGLE', options: opts(4, 1) }, objectiveIds: [] },
  { pos: 2, questionId: 'q2', revision: 1, points: 1, stemHtml: '<p>VF</p>', payload: { type: 'TRUE_FALSE', options: [{ id: 'vrai', html: 'Vrai', correct: false }, { id: 'faux', html: 'Faux', correct: true }] }, objectiveIds: [] },
  { pos: 3, questionId: 'q3', revision: 1, points: 2, stemHtml: '<p>Multi</p>', payload: { type: 'MCQ_MULTI', options: [{ id: 'm1', html: 'a', correct: true }, { id: 'm2', html: 'b', correct: false }, { id: 'm3', html: 'c', correct: true }] }, objectiveIds: [] },
  {
    pos: 4,
    questionId: 'q4',
    revision: 1,
    points: 6, // twice the criteria total: criteria are scaled to the item
    stemHtml: '<p>Ouverte</p>',
    payload: { type: 'SHORT_ANSWER' },
    rubric: [{ id: 'c1', description: 'relation', points: 1 }, { id: 'c2', description: 'calcul', points: 1 }, { id: 'c3', description: 'unité', points: 1 }],
    objectiveIds: [],
  },
  { pos: 5, questionId: 'q5', revision: 1, points: 1.3, stemHtml: '<p>Rédaction</p>', payload: { type: 'ESSAY' }, objectiveIds: [] },
];
const snapshot = ExamSnapshot.parse({ examVersionId: 'v1', examId: 'e1', n: 1, title: 'Papier', lang: 'fr', durationMin: 30, mode: 'HYBRID', settings: {}, ai: {}, items });
const it1 = items[0]!;
const codes = (r: { issues: { code: string }[] }) => r.issues.map((i) => i.code);

describe('paper marks', () => {
  it('points: within 0..max, in quarter points (full marks always allowed)', () => {
    expect(paperAnswer(it1, { points: 1.5 }).answer).toMatchObject({ points: 1.5, status: 'graded', response: { paper: { points: 1.5 } } });
    expect(paperAnswer(it1, { points: 0 }).answer?.points).toBe(0);
    expect(codes(paperAnswer(it1, { points: 2.5 }))).toEqual(['range']);
    expect(codes(paperAnswer(it1, { points: -1 }))).toEqual(['range']);
    expect(codes(paperAnswer(it1, { points: 0.3 }))).toEqual(['step']);
    expect(paperAnswer(items[4]!, { points: 1.3 }).answer?.points).toBe(1.3);
    expect(codes(paperAnswer(it1, { points: '1' }))).toEqual(['shape']);
    expect(codes(paperAnswer(it1, undefined))).toEqual(['missing']);
  });

  it('blank: unanswered, 0 points, no response', () => {
    expect(paperAnswer(it1, { blank: true }).answer).toEqual({ pos: 1, response: null, points: 0, max: 2, status: 'unanswered', mark: { blank: true } });
  });

  it('choice: by letter or option id, graded like an answer file', () => {
    expect(paperAnswer(it1, { choice: 'b' }).answer).toMatchObject({ response: 'o2', points: 2, mark: { choice: 'b' } });
    expect(paperAnswer(it1, { choice: 'A' }).answer).toMatchObject({ response: 'o1', points: 0, mark: { choice: 'a' } });
    expect(paperAnswer(it1, { choice: 'o2' }).answer).toMatchObject({ response: 'o2', mark: { choice: 'b' } });
    expect(paperAnswer(items[1]!, { choice: 'b' }).answer).toMatchObject({ response: 'faux', points: 1 });
    expect(paperAnswer(items[2]!, { choice: 'ca' }).answer).toMatchObject({ response: ['m3', 'm1'], points: 2, mark: { choice: 'ac' } });
    expect(paperAnswer(items[2]!, { choice: 'a' }).answer?.points).toBe(1);
    expect(codes(paperAnswer(it1, { choice: 'e' }))).toEqual(['choiceUnknown']);
    expect(codes(paperAnswer(it1, { choice: 'ab' }))).toEqual(['choiceCount']);
    expect(codes(paperAnswer(items[3]!, { choice: 'a' }))).toEqual(['choiceType']);
  });

  it('criteria: sum of the criteria, scaled to the item points', () => {
    expect(paperAnswer(items[3]!, { criteria: { c1: 1, c3: 0.5 } }).answer).toMatchObject({ points: 3, response: { paper: { criteria: { c1: 1, c2: 0, c3: 0.5 } } } });
    expect(codes(paperAnswer(items[3]!, { criteria: { c9: 1 } }))).toEqual(['criterionUnknown']);
    expect(codes(paperAnswer(items[3]!, { criteria: { c1: 2 } }))).toEqual(['criterionRange']);
    expect(codes(paperAnswer(items[4]!, { criteria: {} }))).toEqual(['criteriaNone']);
  });

  it('a whole copy: every item needs a mark, else nothing is returned', () => {
    const ok = paperAnswers(snapshot, { 1: { choice: 'b' }, 2: { blank: true }, 3: { choice: 'ac' }, 4: { criteria: { c1: 1, c2: 1, c3: 1 } }, 5: { points: 1 } });
    expect(ok.issues).toEqual([]);
    expect(ok.answers.map((a) => a.points)).toEqual([2, 0, 2, 6, 1]);
    const bad = paperAnswers(snapshot, { 1: { choice: 'b' }, 3: { points: 9 } });
    expect(bad.answers).toEqual([]);
    expect(bad.issues.map((i) => [i.pos, i.code])).toEqual([[2, 'missing'], [3, 'range'], [4, 'missing'], [5, 'missing']]);
  });

  it('stored answers give back the same mark', () => {
    const marks = [{ choice: 'b' }, { blank: true }, { choice: 'ac' }, { criteria: { c1: 1, c2: 0, c3: 0.5 } }, { points: 1 }] as const;
    snapshot.items.forEach((item, i) => {
      const a = paperAnswer(item, marks[i]).answer!;
      const back = storedPaperMark(item, { response: JSON.parse(JSON.stringify(a.response)), autoPoints: a.points, status: a.status });
      expect(sameMark(back, a.mark)).toBe(true);
    });
    expect(sameMark({ points: 1 }, { points: 1.5 })).toBe(false);
    expect(sameMark({ choice: 'B' }, { choice: 'b' })).toBe(true);
    expect(sameMark({ blank: true }, { points: 0 })).toBe(false);
  });
});
