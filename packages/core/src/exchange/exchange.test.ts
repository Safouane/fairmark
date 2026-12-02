import { describe, expect, it } from 'vitest';
import { Question } from '../schema/question.ts';
import { convertItem, examPositions, examRefs, markDuplicateKeys, parseQuestionFile, type ConvertContext } from './convert.ts';
import { parseCurriculum, planCurriculum } from './curriculum.ts';
import kitPack from './fixtures/kit-pack.json';
import { questionDedupKey } from './dedup.ts';
import { buildQuestionFile } from './export.ts';
import { blockMarkup, formulasIn, inlineMarkup } from './markup.ts';
import { aiInstructions } from './prompt.ts';
import { extractJson, readJsonLeniently, repairLatexEscapes } from './repair.ts';

const SHA = 'a'.repeat(64);
const ctx = (over: Partial<ConvertContext> = {}): ConvertContext => ({
  lang: 'fr',
  image: (n) => (n === 'fig1.png' || n === SHA ? SHA : null),
  objective: (c) => (c === 'AN.2.2' ? 'node-an22' : null),
  sanitize: (h) => h.replace(/<script[\s\S]*?<\/script>/gi, ''),
  ...over,
});
const codes = (r: ReturnType<typeof convertItem>) => r.issues.map((i) => i.code);

describe('reading AI answers', () => {
  it('takes the JSON out of fences and prose', () => {
    expect(extractJson('Voici le fichier :\n```json\n{"questions": []}\n```\nBonne chance !')).toBe('{"questions": []}');
    expect(extractJson('Sure! {"questions": [1]} hope it helps')).toBe('{"questions": [1]}');
  });

  it('doubles single LaTeX backslashes, keeps real JSON escapes', () => {
    const raw = String.raw`{"a": "$\frac{1}{2}$ et $\sqrt{x}$, $\times$, $\neq$, $\theta$", "b": "ligne 1\nligne 2\t!", "c": "é \"ok\" \\frac", "d": "$\left( x \right)$ \, \{"}`;
    const r = repairLatexEscapes(raw);
    const v = JSON.parse(r.text);
    expect(v.a).toBe('$\\frac{1}{2}$ et $\\sqrt{x}$, $\\times$, $\\neq$, $\\theta$');
    expect(v.b).toBe('ligne 1\nligne 2\t!');
    expect(v.c).toBe('é "ok" \\frac');
    expect(v.d).toBe('$\\left( x \\right)$ \\, \\{');
    expect(r.repaired).toEqual(expect.arrayContaining(['\\frac', '\\sqrt', '\\times', '\\neq', '\\theta', '\\left', '\\right']));
  });

  it('gives the line of a syntax error', () => {
    const r = readJsonLeniently('{\n"questions": [\n{"type": "single",}\n]}');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.line).toBe(3);
  });

  it('accepts a bare list of questions and reads the header', () => {
    const r = parseQuestionFile('[{"type":"truefalse","text":"x","answer":true}]');
    expect(r.ok && r.file.questions).toHaveLength(1);
    const h = parseQuestionFile('{"format":"fairmark-questions/1","language":"AR","bank":" Analyse  2BAC ","exam":{"title":"Contrôle","durationMin":"60"},"questions":[]}');
    expect(h.ok && h.file).toMatchObject({ language: 'ar', bank: 'Analyse 2BAC', exam: { title: 'Contrôle', durationMin: 60 }, unknownFormat: null });
    expect(parseQuestionFile('{"items": []}')).toEqual({ ok: false, reason: 'shape' });
  });
});

describe('markup', () => {
  it('converts formulas, emphasis, code, lists and display math', () => {
    const html = blockMarkup('Soit $f(x)=x^2$ et **la dérivée** `f\'`.\n- un\n- deux\n$$\\int_0^1 x\\,dx$$\nPrix : 5 \\$');
    expect(html).toContain('<p>Soit <span data-type="inline-math" data-latex="f(x)=x^2"></span> et <strong>la dérivée</strong> <code>f\'</code>.</p>');
    expect(html).toContain('<ul><li><p>un</p></li><li><p>deux</p></li></ul>');
    expect(html).toContain('<div data-type="block-math" data-latex="\\int_0^1 x\\,dx"></div>');
    expect(html).toContain('<p>Prix : 5 $</p>');
  });

  it('escapes HTML instead of keeping it', () => {
    expect(inlineMarkup('<script>alert(1)</script> a<b')).toBe('&lt;script&gt;alert(1)&lt;/script&gt; a&lt;b');
  });

  it('keeps code blocks verbatim', () => {
    expect(blockMarkup('Que fait ce code ?\n```python\nfor i in range(3):\n    print(i * 2)\n```')).toContain('<pre><code>for i in range(3):\n    print(i * 2)</code></pre>');
  });

  it('lists every formula for checking', () => {
    expect(formulasIn('$a$ puis $$b$$ et \\(c\\) \\[d\\] 5 \\$')).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('questions', () => {
  it('single choice with objects, objective, difficulty and image', () => {
    const r = convertItem({ type: 'single', text: 'Dérivée de $x^2$ ?', options: [{ text: '$2x$', correct: true }, { text: '$x$', correct: false }], difficulty: 'facile', objectives: ['AN.2.2', 'ZZ.9'], image: 'fig1.png' }, 1, ctx());
    expect(r.question).not.toBeNull();
    expect(r.question!.difficulty).toBe('EASY');
    expect(r.question!.objectiveIds).toEqual(['node-an22']);
    expect(r.question!.stemHtml).toContain(`<img data-media="${SHA}" alt="">`);
    expect(codes(r)).toEqual(['objectiveUnknown']);
    expect(r.formulas).toEqual(['x^2', '2x', 'x']);
    Question.parse({ ...r.question, id: 'x' });
  });

  it('single choice by answer text, never by index', () => {
    expect(convertItem({ type: 'qcm', text: 'Capitale ?', options: ['Rabat', 'Fès'], answer: 'rabat' }, 1, ctx()).question?.payload).toMatchObject({ options: [{ correct: true }, { correct: false }] });
    expect(codes(convertItem({ type: 'single', text: 'Capitale ?', options: ['Rabat', 'Fès'], answer: 0 }, 1, ctx()))).toEqual(['answerIndex']);
    expect(codes(convertItem({ type: 'single', text: 'Capitale ?', options: ['Rabat', 'Fès'], answer: 'Tanger' }, 1, ctx()))).toEqual(['answerNotFound']);
    expect(codes(convertItem({ type: 'single', text: 'Capitale ?', options: [{ text: 'a', correct: true }, { text: 'b', correct: true }] }, 1, ctx()))).toEqual(['severalCorrect']);
    expect(codes(convertItem({ type: 'multi', text: 'Premiers ?', options: ['2', '4'] }, 1, ctx()))).toEqual(['noCorrect']);
    expect(codes(convertItem({ type: 'single', text: 'Q', options: ['a'] }, 1, ctx()))).toEqual(['fewOptions']);
  });

  it('true/false labels follow the language', () => {
    const r = convertItem({ type: 'truefalse', text: 'La Terre est plate.', answer: 'faux' }, 1, ctx({ lang: 'ar' }));
    expect(r.question!.payload).toEqual({ type: 'TRUE_FALSE', options: [{ id: 'vrai', html: 'صحيح', correct: false }, { id: 'faux', html: 'خطأ', correct: true }] });
    expect(codes(convertItem({ type: 'truefalse', text: 'x', answer: 'maybe' }, 1, ctx()))).toEqual(['tfAnswer']);
  });

  it('matching pairs as arrays or objects', () => {
    const r = convertItem({ type: 'matching', text: 'Associez', pairs: [['$\\sin x$', '$\\cos x$'], { left: 'a', right: 'b' }] }, 1, ctx());
    expect(r.question!.payload).toMatchObject({ type: 'MATCHING', pairs: [{ id: 'p1' }, { id: 'p2', leftHtml: 'a', rightHtml: 'b' }] });
    expect(codes(convertItem({ type: 'matching', text: 'x', pairs: [['a', 'b']] }, 1, ctx()))).toEqual(['fewPairs']);
  });

  it('blanks inline, by map and by list', () => {
    const inline = convertItem({ type: 'blanks', text: 'Capitale : {{Rabat}}, ville : {{Casablanca|Casa}}.', wordbank: true, distractors: ['Fès'] }, 1, ctx());
    expect(inline.question!.stemHtml).toBe('<p>Capitale : <x-blank data-id="b1"></x-blank>, ville : <x-blank data-id="b2"></x-blank>.</p>');
    expect(inline.question!.payload).toMatchObject({ mode: 'wordbank', blanks: [{ id: 'b1', accept: ['Rabat'] }, { id: 'b2', accept: ['Casablanca', 'Casa'] }], distractors: ['Fès'] });
    const map = convertItem({ type: 'blanks', text: 'La capitale est {{1}} et {{2}}.', blanks: { '1': ['Rabat'], '2': 'Casa' } }, 1, ctx());
    expect(map.question!.payload).toMatchObject({ blanks: [{ accept: ['Rabat'] }, { accept: ['Casa'] }] });
    const byList = convertItem({ type: 'blanks', text: '{{1}} puis {{2}}', blanks: ['a', ['b', 'c']] }, 1, ctx());
    expect(byList.question!.payload).toMatchObject({ blanks: [{ accept: ['a'] }, { accept: ['b', 'c'] }] });
    expect(codes(convertItem({ type: 'blanks', text: '{{3}}', blanks: { '1': 'a' } }, 1, ctx()))).toEqual(['blankUnknown']);
    expect(codes(convertItem({ type: 'blanks', text: 'pas de trou' }, 1, ctx()))).toEqual(['noBlanks']);
  });

  it('braces stay text outside blanks questions, so LaTeX sets are safe', () => {
    const r = convertItem({ type: 'short', text: 'Soit $E=\\{1,2\\}$ et {{x}}', criteria: [{ description: 'ok', points: 2 }] }, 1, ctx());
    expect(r.question!.stemHtml).toContain('{{x}}');
  });

  it('open questions: criteria, points from the criteria, model answer', () => {
    const r = convertItem({ type: 'short', text: 'Montrez…', criteria: [{ description: 'Calcule f\'', points: 1 }, { description: 'Conclut', points: 2 }], modelAnswer: 'f\'(x)=2x' }, 1, ctx());
    expect(r.question).toMatchObject({ points: 3, modelAnswer: "f'(x)=2x", rubric: [{ id: 'c1', points: 1 }, { id: 'c2', points: 2 }] });
    expect(codes(convertItem({ type: 'essay', text: 'Rédigez' }, 1, ctx()))).toEqual(['noCriteria']);
    expect(codes(convertItem({ type: 'short', text: 'x', points: 4, criteria: [{ description: 'a', points: 1 }] }, 1, ctx()))).toEqual(['criteriaTotal']);
    expect(convertItem({ type: 'code', text: 'Écrire', language: 'python', criteria: ['marche'] }, 1, ctx()).question!.payload).toEqual({ type: 'CODE', language: 'python' });
  });

  it('missing images are kept as placeholders and reported', () => {
    const r = convertItem({ type: 'truefalse', text: 'Voir la figure.', image: 'fig9.png', answer: true }, 4, ctx());
    expect(r.question!.stemHtml).toContain('<img data-missing="fig9.png" alt="">');
    expect(r.missingImages).toEqual(['fig9.png']);
    expect(codes(r)).toEqual(['imageMissing']);
    const svg = convertItem({ type: 'truefalse', text: 'x', svg: '<svg/>', answer: true }, 4, ctx({ image: (n) => (n === 'question-4.svg' ? SHA : null) }));
    expect(svg.question!.stemHtml).toContain(SHA);
  });

  it('rejects bad entries with a reason', () => {
    expect(codes(convertItem('hello', 1, ctx()))).toEqual(['notObject']);
    expect(codes(convertItem({ type: 'dragdrop', text: 'x' }, 1, ctx()))).toEqual(['unknownType']);
    expect(codes(convertItem({ type: 'truefalse', answer: true }, 1, ctx()))).toEqual(['noText']);
    expect(codes(convertItem({ type: 'truefalse', text: 'x', answer: true, points: 0 }, 1, ctx()))).toEqual(['points']);
    expect(codes(convertItem({ type: 'truefalse', text: 'x', answer: true, difficulty: 'extreme' }, 1, ctx()))).toEqual(['difficulty']);
  });
});

describe('export and re-import', () => {
  it('round-trips a stored question without loss, and cleans its HTML', () => {
    const q = Question.parse({
      id: 'q1',
      stemHtml: `<p>Soit <span data-type="inline-math" data-latex="x^2"></span></p><img data-media="${SHA}" alt="graphe">`,
      points: 2,
      difficulty: 'HARD',
      payload: { type: 'MCQ_SINGLE', options: [{ id: 'k1', html: 'oui', correct: true }, { id: 'k2', html: 'non', correct: false }] },
      objectiveIds: ['node-an22'],
    });
    const file = buildQuestionFile({ bank: 'B', language: 'fr', entries: [{ question: q, objectiveCodes: ['AN.2.2'] }], images: { [SHA]: 'data:image/png;base64,AAAA' } });
    const parsed = parseQuestionFile(JSON.stringify(file));
    if (!parsed.ok) throw new Error('parse');
    expect(parsed.file.images[SHA]).toBe('data:image/png;base64,AAAA');
    const r = convertItem(parsed.file.questions[0], 1, ctx());
    const { id: _id, ...rest } = q;
    expect(r.question).toEqual(rest);
    expect(r.formulas).toEqual(['x^2']);

    const evil = structuredClone(file) as { questions: { fairmark: { stemHtml: string } }[] };
    evil.questions[0]!.fairmark.stemHtml = '<p>x</p><script>alert(1)</script>';
    expect(convertItem(evil.questions[0], 1, ctx()).question!.stemHtml).toBe('<p>x</p>');
  });

  it('dedup key ignores ids, option order and formatting', () => {
    const a = convertItem({ type: 'single', text: 'Capitale du Maroc ?', options: [{ text: 'Rabat', correct: true }, { text: 'Fès', correct: false }] }, 1, ctx()).question!;
    const b = convertItem({ type: 'single', text: '**Capitale**  du Maroc ?', options: [{ text: 'Fès', correct: false }, { text: 'Rabat', correct: true }] }, 2, ctx()).question!;
    const c = convertItem({ type: 'single', text: 'Capitale du Maroc ?', options: [{ text: 'Rabat', correct: false }, { text: 'Fès', correct: true }] }, 3, ctx()).question!;
    expect(questionDedupKey(a.stemHtml, a.payload)).toBe(questionDedupKey(b.stemHtml, b.payload));
    expect(questionDedupKey(a.stemHtml, a.payload)).not.toBe(questionDedupKey(c.stemHtml, c.payload));
  });
});

describe('AI instructions', () => {
  it('contain a valid example in every language, with the objectives', () => {
    for (const lang of ['fr', 'en', 'ar'] as const) {
      const text = aiInstructions(lang, [{ code: 'AN.2.2', title: 'Dérivée' }]);
      expect(text).toContain('- AN.2.2: Dérivée');
      const example = /```json\n([\s\S]*?)\n```/.exec(text)![1]!;
      const parsed = parseQuestionFile(example);
      if (!parsed.ok) throw new Error(`example does not parse (${lang})`);
      const items = parsed.file.questions.map((q, i) => convertItem(q, i + 1, ctx()));
      expect(items.every((i) => i.question)).toBe(true);
      expect(parsed.file.repairCount).toBe(0); // the example itself doubles its backslashes
    }
  });
});

describe('keys, several exams and curriculum (kit files)', () => {
  it('reads exams by key with points and series; the legacy exam takes every question', () => {
    const r = parseQuestionFile(
      JSON.stringify({
        questions: [],
        exam: { title: 'Ancien', durationMin: 40 },
        exams: [
          { title: ' Sujet  A ', durationMin: 30, series: '3A-MOW-TEST', items: [{ key: 'Q1', points: 2 }, 'Q2', { key: 'Q3' }] },
          { title: 'Sujet B', items: [{ key: 'Q1', points: -1 }, { points: 2 }] },
          { title: 'Vide', items: [] },
          { durationMin: 20, items: [] },
        ],
      }),
    );
    if (!r.ok) throw new Error('parse');
    expect(r.file.exam).toEqual({ title: 'Ancien', durationMin: 40 });
    expect(r.file.ignoredExams).toBe(1);
    expect(r.file.exams).toEqual([
      { title: 'Ancien', durationMin: 40, series: null, items: null, problems: [] },
      { title: 'Sujet A', durationMin: 30, series: '3A-MOW-TEST', items: [{ key: 'Q1', points: 2 }, { key: 'Q2', points: null }, { key: 'Q3', points: null }], problems: [] },
      { title: 'Sujet B', durationMin: null, series: null, items: [], problems: [{ code: 'pointsInvalid', key: 'Q1', value: '-1' }, { code: 'itemInvalid', n: 2 }] },
      { title: 'Vide', durationMin: null, series: null, items: [], problems: [{ code: 'noItems' }] },
    ]);
    // a file without the new fields reads as before
    const old = parseQuestionFile('{"questions":[],"exam":{"title":"Contrôle"}}');
    expect(old.ok && old.file).toMatchObject({ exam: { title: 'Contrôle', durationMin: null }, exams: [{ title: 'Contrôle', items: null }], curriculum: [], curriculumIssues: [] });
  });

  it('keys: kept on each question, a repeated key refuses the later question', () => {
    const items = [
      convertItem({ key: 'K1', type: 'truefalse', text: 'a', answer: true }, 1, ctx()),
      convertItem({ key: 'k1', type: 'truefalse', text: 'b', answer: true }, 2, ctx()),
      convertItem({ key: 7, type: 'truefalse', text: 'c', answer: false }, 3, ctx()),
    ];
    markDuplicateKeys(items);
    expect(items.map((i) => i.key)).toEqual(['K1', 'k1', '7']);
    expect(items[1]!.question).toBeNull();
    expect(items[1]!.issues).toEqual([{ level: 'error', code: 'keyDuplicate', params: { key: 'k1', n: 1 } }]);
  });

  it('exam positions follow the keys; unknown or repeated keys are problems', () => {
    const items = ['A', 'B', 'C'].map((key, i) => convertItem({ key, type: 'truefalse', text: key, answer: true }, i + 1, ctx()));
    const exam = { title: 'T', durationMin: null, series: null, problems: [], items: [{ key: 'c', points: 2 }, { key: 'A', points: null }, { key: 'Z', points: null }, { key: 'A', points: 1 }] };
    expect(examPositions(exam, items)).toEqual({
      positions: [{ index: 2, points: 2 }, { index: 0, points: null }],
      problems: [{ code: 'keyUnknown', key: 'Z' }, { code: 'keyRepeated', key: 'A' }],
    });
    expect(examPositions({ ...exam, items: null }, items).positions.map((p) => p.index)).toEqual([0, 1, 2]);
  });

  it('exam references: imported questions by rank, bank duplicates by id, excluded ones listed', () => {
    const rows = [
      { included: true, inBank: null, repeatOf: null },
      { included: false, inBank: { id: 'old' }, repeatOf: null },
      { included: false, inBank: null, repeatOf: null }, // unticked or in error
      { included: true, inBank: null, repeatOf: null },
      { included: false, inBank: null, repeatOf: 4 }, // same as question 4
    ];
    const r = examRefs([0, 1, 2, 3, 4].map((index) => ({ index, points: index === 3 ? 2 : null })), rows);
    expect(r.items).toEqual([
      { kind: 'new', index: 0, pointsOverride: null },
      { kind: 'existing', questionId: 'old', pointsOverride: null },
      { kind: 'new', index: 1, pointsOverride: 2 },
      { kind: 'new', index: 1, pointsOverride: null },
    ]);
    expect(r.excluded).toEqual([3]);
  });

  it('the kit fixture reads without any error, its objectives resolved through its own curriculum', () => {
    const parsed = parseQuestionFile(JSON.stringify(kitPack));
    if (!parsed.ok) throw new Error('parse');
    const f = parsed.file;
    expect(f.curriculumIssues).toEqual([]);
    expect(f.curriculum.map((c) => c.kind)).toEqual(['subject', 'unit', 'lesson', 'objective', 'objective']);
    let n = 0;
    const plan = planCurriculum([], f.curriculum, () => `node${++n}`);
    expect(plan.conflicts).toEqual([]);
    const objectives = new Map(f.curriculum.filter((c) => c.kind === 'objective').map((c) => [c.code.toLowerCase(), plan.codeToId.get(c.code.toLowerCase())!]));
    const items = f.questions.map((q, i) => convertItem(q, i + 1, ctx({ objective: (c) => objectives.get(c.toLowerCase()) ?? null })));
    markDuplicateKeys(items);
    expect(items.flatMap((i) => i.issues)).toEqual([]);
    expect(items.map((i) => i.type)).toEqual(['MCQ_SINGLE', 'TRUE_FALSE', 'MCQ_SINGLE', 'MATCHING', 'BLANKS', 'SHORT_ANSWER']);
    expect(items[1]!.question!.objectiveIds).toEqual(['node4']); // "3a-u2-p04.o1", any letter case
    expect(f.exams.map((e) => [e.title, e.series, e.items?.length])).toEqual([
      ["Test 3A – Loi d'Ohm – Sujet A", '3A-MOW-TEST', 4],
      ["Test 3A – Loi d'Ohm – Sujet B", '3A-MOW-TEST', 4],
    ]);
    for (const e of f.exams) expect(examPositions(e, items).problems).toEqual([]);
    expect(parseCurriculum(kitPack.curriculum).entries).toHaveLength(5);
  });
});
