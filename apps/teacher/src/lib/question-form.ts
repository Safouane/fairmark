import { htmlToInline, inlineToHtml } from '@fairmark/core/text';
import { Question, type QuestionPayload, type QuestionType } from '@fairmark/core/schema';

/** Editable, UI-friendly shape of a question. Converted to/from the core `Question` schema. */
export interface QuestionForm {
  id?: string;
  bankId: string;
  type: QuestionType;
  difficulty: 'EASY' | 'MEDIUM' | 'HARD';
  points: number;
  objectiveIds: string[];
  stemHtml: string;
  options: { id: string; text: string; correct: boolean }[];
  pairs: { id: string; left: string; right: string }[];
  blanks: { id: string; accept: string; caseSensitive: boolean; ignoreArabicDiacritics: boolean }[];
  blankMode: 'typed' | 'wordbank';
  distractors: string;
  modelAnswer: string;
  rubric: { id: string; description: string; points: number }[];
  language: string;
}

let seq = 0;
export const localId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(seq++).toString(36)}`;

export function blankForm(bankId: string, type: QuestionType = 'MCQ_SINGLE', labels = { true: 'Vrai', false: 'Faux' }): QuestionForm {
  const f: QuestionForm = {
    bankId,
    type,
    difficulty: 'MEDIUM',
    points: 1,
    objectiveIds: [],
    stemHtml: '',
    options: [],
    pairs: [],
    blanks: [],
    blankMode: 'typed',
    distractors: '',
    modelAnswer: '',
    rubric: [],
    language: '',
  };
  return applyType(f, type, labels);
}

/** Switches type, keeping whatever still makes sense (options survive MCQ ↔ MCQ multi). */
export function applyType(f: QuestionForm, type: QuestionType, labels = { true: 'Vrai', false: 'Faux' }): QuestionForm {
  const next = { ...f, type };
  if (type === 'MCQ_SINGLE' || type === 'MCQ_MULTI') {
    if (f.type === 'TRUE_FALSE' || next.options.length < 2) {
      next.options = [0, 1, 2, 3].map((i) => ({ id: localId('o'), text: '', correct: i === 0 }));
    } else if (type === 'MCQ_SINGLE') {
      const first = next.options.findIndex((o) => o.correct);
      next.options = next.options.map((o, i) => ({ ...o, correct: i === Math.max(0, first) }));
    }
  }
  if (type === 'TRUE_FALSE') {
    next.options = [
      { id: 'vrai', text: labels.true, correct: true },
      { id: 'faux', text: labels.false, correct: false },
    ];
  }
  if (type === 'MATCHING' && next.pairs.length < 2) {
    next.pairs = [0, 1, 2].map(() => ({ id: localId('p'), left: '', right: '' }));
  }
  if ((type === 'SHORT_ANSWER' || type === 'ESSAY' || type === 'CODE') && next.rubric.length === 0) {
    next.rubric = [{ id: localId('c'), description: '', points: next.points }];
  }
  return next;
}

export function toForm(bankId: string, q: Question): QuestionForm {
  const p = q.payload;
  const f = blankForm(bankId, p.type);
  return {
    ...f,
    id: q.id,
    difficulty: q.difficulty,
    points: q.points,
    objectiveIds: [...q.objectiveIds],
    stemHtml: q.stemHtml,
    options: 'options' in p ? p.options.map((o) => ({ id: o.id, text: htmlToInline(o.html), correct: o.correct })) : f.options,
    pairs: p.type === 'MATCHING' ? p.pairs.map((x) => ({ id: x.id, left: htmlToInline(x.leftHtml), right: htmlToInline(x.rightHtml) })) : f.pairs,
    blanks:
      p.type === 'BLANKS'
        ? p.blanks.map((b) => ({ id: b.id, accept: b.accept.join('\n'), caseSensitive: b.caseSensitive, ignoreArabicDiacritics: b.ignoreArabicDiacritics }))
        : f.blanks,
    blankMode: p.type === 'BLANKS' ? p.mode : 'typed',
    distractors: p.type === 'BLANKS' ? p.distractors.join('\n') : '',
    modelAnswer: q.modelAnswer ?? '',
    rubric: q.rubric ? q.rubric.map((c) => ({ ...c })) : f.rubric,
    language: p.type === 'CODE' ? (p.language ?? '') : '',
  };
}

const lines = (s: string) =>
  s
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

export function toPayload(f: QuestionForm): QuestionPayload {
  switch (f.type) {
    case 'MCQ_SINGLE':
    case 'MCQ_MULTI':
    case 'TRUE_FALSE':
      return { type: f.type, options: f.options.map((o) => ({ id: o.id, html: inlineToHtml(o.text), correct: o.correct })) } as QuestionPayload;
    case 'MATCHING':
      return { type: 'MATCHING', pairs: f.pairs.map((p) => ({ id: p.id, leftHtml: inlineToHtml(p.left), rightHtml: inlineToHtml(p.right) })) };
    case 'BLANKS':
      return {
        type: 'BLANKS',
        mode: f.blankMode,
        distractors: lines(f.distractors),
        blanks: f.blanks.map((b) => ({ id: b.id, accept: lines(b.accept), caseSensitive: b.caseSensitive, ignoreArabicDiacritics: b.ignoreArabicDiacritics })),
      };
    case 'CODE':
      return f.language.trim() ? { type: 'CODE', language: f.language.trim() } : { type: 'CODE' };
    default:
      return { type: f.type } as QuestionPayload;
  }
}

/** Builds the core question and validates it. Errors are human-readable lines. */
export function validate(f: QuestionForm): { ok: true; question: Omit<Question, 'id'> & { id?: string } } | { ok: false; errors: string[] } {
  const open = f.type === 'SHORT_ANSWER' || f.type === 'ESSAY' || f.type === 'CODE';
  const rubric = open ? f.rubric.filter((c) => c.description.trim()) : [];
  const candidate = {
    id: f.id ?? 'pending',
    stemHtml: f.stemHtml,
    points: Number(f.points),
    difficulty: f.difficulty,
    payload: toPayload(f),
    objectiveIds: f.objectiveIds,
    ...(open && f.modelAnswer.trim() ? { modelAnswer: f.modelAnswer.trim() } : {}),
    ...(rubric.length ? { rubric: rubric.map((c) => ({ id: c.id, description: c.description.trim(), points: Number(c.points) })) } : {}),
  };
  const errors: string[] = [];
  if (!f.stemHtml.replace(/<[^>]*>/g, '').trim() && !/data-latex|<img/.test(f.stemHtml)) errors.push('stem');
  if ('options' in candidate.payload && candidate.payload.options.some((o) => !o.html)) errors.push('options.empty');
  if (candidate.payload.type === 'MATCHING' && candidate.payload.pairs.some((p) => !p.leftHtml || !p.rightHtml)) errors.push('pairs.empty');
  if (candidate.payload.type === 'BLANKS' && candidate.payload.blanks.some((b) => b.accept.length === 0)) errors.push('blanks.accept');
  // Readable messages first; raw schema messages only for problems the form does not explain.
  if (errors.length) return { ok: false, errors };
  const parsed = Question.safeParse(candidate);
  if (!parsed.success) for (const i of parsed.error.issues) errors.push(`${i.path.join('.')}: ${i.message}`);
  if (errors.length) return { ok: false, errors: [...new Set(errors)] };
  const { id, ...rest } = parsed.data!;
  return { ok: true, question: f.id ? { ...rest, id } : rest };
}
