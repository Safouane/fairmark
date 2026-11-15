import { describe, expect, it } from 'vitest';
import { Question } from '../schema/question.ts';
import { convertBlanks, convertMath, convertQuestion, convertResponse, examConfig, examQuestionOrder, parseResultStudent, parseSubmission, splitName, unescapeHtml, v1Points, type V1Option, type V1Question } from './convert.ts';

const q = (over: Partial<V1Question>): V1Question => ({ id: 1, bank_id: 1, content: '<p>Q</p>', image: null, question_type: 'MCQ_SINGLE', difficulty: 'MEDIUM', points: 2, model_answer: '', rubric: '', ...over });
const opt = (id: number, text: string, correct = false, match = ''): V1Option => ({ id, question_id: 1, text, match_text: match, is_correct: correct ? 1 : 0 });
const ok = (r: ReturnType<typeof convertQuestion>) => {
  if ('skipped' in r) throw new Error(r.skipped);
  Question.parse({ ...r.question, id: 'q1' }); // must be a valid Fairmark question
  return r;
};

describe('text conversion', () => {
  it('turns every v1 math delimiter into math nodes, only in text', () => {
    const html = convertMath('<p>Soit $f(x)=x^2$ et \\(a&lt;b\\) :</p><p>$$\\int_0^1 x\\,dx$$ puis \\[\\sqrt{2}\\]</p><a title="$x$">$</a>');
    expect(html).toContain('<span data-type="inline-math" data-latex="f(x)=x^2"></span>');
    expect(html).toContain('data-latex="a&lt;b"'); // entity decoded, then escaped once
    expect(html.match(/block-math/g)).toHaveLength(2);
    expect(html).toContain('<a title="$x$">$</a>'); // attributes and a lone $ untouched
  });

  it('converts [blanks] after math, so \\[ … \\] is not a blank', () => {
    const r = convertBlanks(convertMath('<p>Le [chat] dort, \\[x^2\\], sur le [tapis&nbsp;].</p>'));
    expect(r.terms).toEqual(['chat', 'tapis']);
    expect(r.html).toContain('<x-blank data-id="b1"></x-blank> dort');
    expect(unescapeHtml('r&egrave;gles &#233; &#x2264;')).toBe('règles é ≤');
  });
});

describe('questions', () => {
  it('converts choice questions and maps v1 option ids', () => {
    const r = ok(convertQuestion(q({}), [opt(10, '4', true), opt(11, '5'), opt(12, '  ')], null));
    expect(r.question.payload).toMatchObject({ type: 'MCQ_SINGLE', options: [{ id: 'o1', html: '4', correct: true }, { id: 'o2', correct: false }] });
    expect([...r.optionIds]).toEqual([[10, 'o1'], [11, 'o2']]);
    const multi = ok(convertQuestion(q({ question_type: 'MCQ_SINGLE' }), [opt(1, 'a', true), opt(2, 'b', true), opt(3, 'c')], null));
    expect(multi.question.payload.type).toBe('MCQ_MULTI');
    expect(multi.warnings).toEqual(['several_correct_single']);
    expect(convertQuestion(q({}), [opt(1, 'a'), opt(2, 'b')], null)).toEqual({ skipped: 'no_correct_option' });
  });

  it('converts matching, drag-and-drop with a word bank, open questions with rubric and images', () => {
    const m = ok(convertQuestion(q({ question_type: 'MATCHING' }), [opt(1, 'Maroc', false, 'Rabat'), opt(2, 'France', false, 'Paris'), opt(3, 'leurre')], null));
    expect(m.question.payload).toMatchObject({ type: 'MATCHING', pairs: [{ id: 'p1', leftHtml: 'Maroc', rightHtml: 'Rabat' }, { id: 'p2' }] });

    const d = ok(convertQuestion(q({ question_type: 'DRAG_DROP', content: '<p>Le [chat] sur le [tapis].</p>' }), [], null));
    expect(d.question.payload).toMatchObject({ type: 'BLANKS', mode: 'wordbank', blanks: [{ id: 'b1', accept: ['chat'], caseSensitive: true }, { accept: ['tapis'] }] });

    const s = ok(convertQuestion(q({ question_type: 'SHORT_ANSWER', content: 'Expliquer', points: 0, model_answer: '<p>La réponse</p>', rubric: 'Citer &laquo;A&raquo;' }), [], 'a'.repeat(64)));
    expect(s.question).toMatchObject({ stemHtml: `<p>Expliquer</p><p><img data-media="${'a'.repeat(64)}" alt=""></p>`, points: 1, modelAnswer: 'La réponse', rubric: [{ id: 'c1', description: 'Citer «A»', points: 1 }] });
    expect(s.warnings).toEqual(['zero_points']);
    expect(convertQuestion(q({ question_type: 'HOTSPOT' }), [], null)).toEqual({ skipped: 'unknown_type' });
  });
});

describe('v1 scoring and answers', () => {
  const opts = [opt(1, 'a', true), opt(2, 'b', true), opt(3, 'c'), opt(4, 'x', false, 'X'), opt(5, 'y', false, 'Y')];
  it('reproduces v1 points exactly', () => {
    expect(v1Points(q({}), opts, '1')).toBe(2);
    expect(v1Points(q({}), opts, 3)).toBe(0);
    expect(v1Points(q({ question_type: 'MCQ_MULTI' }), opts, ['1'])).toBe(1); // half the correct ones
    expect(v1Points(q({ question_type: 'MCQ_MULTI' }), opts, ['1', '2', '3'])).toBe(0); // over-selection
    expect(v1Points(q({ question_type: 'MATCHING' }), opts, { '4': 'X ', '5': 'X' })).toBe(1);
    expect(v1Points(q({ question_type: 'DRAG_DROP', content: 'Le [chat] et la [r&egrave;gle]', points: 4 }), [], { '0': 'chat', '1': 'règle' })).toBe(4);
    expect(v1Points(q({ question_type: 'DRAG_DROP', content: 'Le [chat] et [x]', points: 4 }), [], { '0': 'Chat' })).toBe(0);
    expect(v1Points(q({ question_type: 'ESSAY' }), [], 'texte')).toBeNull();
  });

  it('converts answers to Fairmark ids and tokens', () => {
    const ids = new Map([[1, 'o1'], [2, 'o2'], [3, 'o3'], [4, 'p1'], [5, 'p2']]);
    expect(convertResponse(q({}), opts, '2', ids)).toBe('o2');
    expect(convertResponse(q({ question_type: 'MCQ_MULTI' }), opts, ['1', 3], ids)).toEqual(['o1', 'o3']);
    expect(convertResponse(q({ question_type: 'MATCHING' }), opts, { '4': 'Y', '5': 'Y' }, ids, { p1: 'T1', p2: 'T2' })).toEqual({ p1: 'T2', p2: 'T2' });
    expect(convertResponse(q({ question_type: 'DRAG_DROP' }), [], { '0': 'chat', '1': '' }, ids)).toEqual({ b1: 'chat' });
    expect(convertResponse(q({ question_type: 'SHORT_ANSWER' }), [], 'Ma réponse', ids)).toBe('Ma réponse');
    expect(convertResponse(q({}), opts, undefined, ids)).toBeUndefined();
  });

  it('reads names, result files and exam settings', () => {
    expect(splitName('EL AMRANI  Yasmine')).toEqual({ lastName: 'EL AMRANI', firstName: 'Yasmine' });
    expect(parseResultStudent('Benali Omar (TC-3_Benali_Omar)')).toEqual({ fullName: 'Benali Omar', studentId: 'TC-3_Benali_Omar' });
    expect(parseResultStudent('Tazi Salma')).toEqual({ fullName: 'Tazi Salma', studentId: null });
    const sub = parseSubmission({ id: 1, exam_id: 1, student_name: 'x', score: 3, total_score: 4, submission_data: JSON.stringify({ answers: { '1': '2' }, ai_grades: { '7': { points_awarded: 1.5, manual_override: true } }, meta: { duration: 600 }, suspicious_events: [{}, {}] }) });
    expect(sub).toMatchObject({ answers: { '1': '2' }, aiGrades: { '7': { points: 1.5, manual: true } }, durationS: 600, events: 2, storedScore: 3 });
    expect(parseSubmission({ id: 1, exam_id: 1, student_name: 'x', score: 0, total_score: 0, submission_data: '{' })).toBeNull();
    expect(examConfig({ id: 1, title: 'T', mode: 'HYBRID', duration_minutes: 0, view_mode: 'SCROLL', is_randomized: 1, ai_similarity_threshold: 70, ai_human_review_threshold: 0 })).toMatchObject({
      mode: 'HYBRID',
      durationMin: 60,
      settings: { shuffleItems: true, view: 'scroll' },
      ai: { fullCreditThreshold: 0.7, reviewBelowConfidence: 0.6 },
    });
    expect(examQuestionOrder({ id: 1, title: 'T', question_order: '9, 7,99' }, [{ id: 1, exam_id: 1, question_id: 7 }, { id: 2, exam_id: 1, question_id: 8 }, { id: 3, exam_id: 1, question_id: 9 }])).toEqual([9, 7, 8]);
  });
});
