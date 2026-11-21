/**
 * Question files (`fairmark-questions/1`): many questions at once, written by an AI from the
 * copied instructions, by hand, or exported by another Fairmark (lossless). This module turns
 * one into checked Fairmark questions plus a list of problems per question, in plain words.
 * No database and no DOM: the same code runs in the app, the preview and the tests.
 */
import { z } from 'zod';
import type { Lang } from '../schema/exam.ts';
import { Question, QuestionType, type QuestionPayload } from '../schema/question.ts';
import { blockMarkup, formulasIn, inlineMarkup } from './markup.ts';
import { readJsonLeniently } from './repair.ts';

export const QUESTION_FILE_FORMAT = 'fairmark-questions/1';

export type IssueCode =
  // errors: the question cannot be imported as it is
  | 'notObject'
  | 'unknownType'
  | 'noText'
  | 'fewOptions'
  | 'manyOptions'
  | 'noCorrect'
  | 'severalCorrect'
  | 'answerNotFound'
  | 'answerIndex'
  | 'tfAnswer'
  | 'fewPairs'
  | 'manyPairs'
  | 'noBlanks'
  | 'blankUnknown'
  | 'blankEmpty'
  | 'points'
  | 'invalid'
  // warnings: imported, but worth a look
  | 'imageMissing'
  | 'objectiveUnknown'
  | 'noCriteria'
  | 'criteriaTotal'
  | 'difficulty'
  | 'formula'
  | 'duplicateBank'
  | 'duplicateFile';

export const ERROR_CODES: ReadonlySet<IssueCode> = new Set<IssueCode>([
  'notObject', 'unknownType', 'noText', 'fewOptions', 'manyOptions', 'noCorrect', 'severalCorrect', 'answerNotFound', 'answerIndex', 'tfAnswer', 'fewPairs', 'manyPairs', 'noBlanks', 'blankUnknown', 'blankEmpty', 'points', 'invalid',
]);

export interface ImportIssue {
  level: 'error' | 'warning';
  code: IssueCode;
  params?: Record<string, string | number>;
}

export interface ParsedQuestionFile {
  language: Lang | null;
  /** Suggested bank name from the file (`bank`). */
  bank: string | null;
  exam: { title: string; durationMin: number | null } | null;
  /** Embedded pictures: file name or sha256 → data: URL. */
  images: Record<string, string>;
  /** The raw question entries, in file order. */
  questions: unknown[];
  /** LaTeX commands whose single backslash was doubled before reading. */
  repaired: string[];
  repairCount: number;
  /** True when the file says it came from a newer, unknown format version. */
  unknownFormat: string | null;
}

export type ParseResult = { ok: true; file: ParsedQuestionFile } | { ok: false; reason: 'json'; message: string; line: number | null } | { ok: false; reason: 'shape' };

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

/** Reads the file text (JSON, possibly wrapped in an AI answer) without judging the questions yet. */
export function parseQuestionFile(text: string): ParseResult {
  const read = readJsonLeniently(text);
  if (!read.ok) return { ok: false, reason: 'json', message: read.message, line: read.line };
  const v = read.value;
  const root = Array.isArray(v) ? { questions: v } : v;
  if (!root || typeof root !== 'object' || !Array.isArray((root as { questions?: unknown }).questions)) return { ok: false, reason: 'shape' };
  const r = root as Record<string, unknown>;
  const lang = str(r.language)?.toLowerCase().slice(0, 2);
  const exam = r.exam && typeof r.exam === 'object' ? (r.exam as Record<string, unknown>) : null;
  const images: Record<string, string> = {};
  if (r.images && typeof r.images === 'object') {
    for (const [k, val] of Object.entries(r.images as Record<string, unknown>)) if (typeof val === 'string' && /^data:image\//.test(val)) images[k] = val;
  }
  const format = str(r.format);
  return {
    ok: true,
    file: {
      language: lang === 'fr' || lang === 'ar' || lang === 'en' ? lang : null,
      bank: str(r.bank)?.replace(/\s+/g, ' ').trim().slice(0, 200) ?? null,
      exam: exam && str(exam.title) ? { title: str(exam.title)!.replace(/\s+/g, ' ').trim().slice(0, 200), durationMin: positiveInt(exam.durationMin ?? exam.duration_min ?? exam.duration) } : null,
      images,
      questions: (r.questions as unknown[]).slice(0, 10000),
      repaired: read.repaired,
      repairCount: read.repairCount,
      unknownFormat: format && format !== QUESTION_FILE_FORMAT ? format : null,
    },
  };
}

function positiveInt(v: unknown): number | null {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 600 ? n : null;
}

// ── One question ───────────────────────────────────────────────────────────────────────────

export interface ConvertContext {
  lang: Lang;
  /** Image file name (or sha256 for exported files) → sha256 of the stored/prepared picture, or null. */
  image: (name: string) => string | null;
  /** Objective code from the file → curriculum node id, or null when unknown. */
  objective: (code: string) => string | null;
  /** Cleans HTML that comes from the file itself (exported files): scripts and links removed. */
  sanitize: (html: string) => string;
}

export type ImportQuestion = Omit<Question, 'id'>;

export interface ConvertedItem {
  /** 1-based position in the file, as shown to the teacher. */
  index: number;
  type: QuestionType | null;
  question: ImportQuestion | null;
  issues: ImportIssue[];
  /** Image names (or sha256) the question refers to, and those not found. */
  images: string[];
  missingImages: string[];
  /** LaTeX of every formula, checked by the screen with the real renderer. */
  formulas: string[];
  /** Bank named on the question itself (files holding several banks), or null. */
  bank: string | null;
}

/** Name under which the screen registers a question's inline `svg` drawing once turned into an image. */
export const inlineSvgName = (index: number) => `question-${index}.svg`;

const TYPE_ALIASES: Record<string, QuestionType> = {
  single: 'MCQ_SINGLE', mcq: 'MCQ_SINGLE', qcm: 'MCQ_SINGLE', mcq_single: 'MCQ_SINGLE', choice: 'MCQ_SINGLE', single_choice: 'MCQ_SINGLE', multiple_choice: 'MCQ_SINGLE',
  multi: 'MCQ_MULTI', multiple: 'MCQ_MULTI', mcq_multi: 'MCQ_MULTI', multiple_answers: 'MCQ_MULTI', qcm_multiple: 'MCQ_MULTI', checkbox: 'MCQ_MULTI',
  truefalse: 'TRUE_FALSE', true_false: 'TRUE_FALSE', tf: 'TRUE_FALSE', vrai_faux: 'TRUE_FALSE', boolean: 'TRUE_FALSE',
  matching: 'MATCHING', match: 'MATCHING', association: 'MATCHING', pairs: 'MATCHING',
  blanks: 'BLANKS', blank: 'BLANKS', fill: 'BLANKS', fill_in_the_blanks: 'BLANKS', fill_in_the_blank: 'BLANKS', cloze: 'BLANKS', texte_a_trous: 'BLANKS',
  short: 'SHORT_ANSWER', short_answer: 'SHORT_ANSWER', open: 'SHORT_ANSWER',
  essay: 'ESSAY', long: 'ESSAY', long_answer: 'ESSAY',
  code: 'CODE', programming: 'CODE',
};

export function typeOf(v: unknown): QuestionType | null {
  if (typeof v !== 'string') return null;
  const k = v.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return TYPE_ALIASES[k] ?? (QuestionType.options as readonly string[]).find((t) => t.toLowerCase() === k) as QuestionType ?? null;
}

/** File type names, the reverse of the aliases (used by the export). */
export const SIMPLE_TYPE: Record<QuestionType, string> = {
  MCQ_SINGLE: 'single', MCQ_MULTI: 'multi', TRUE_FALSE: 'truefalse', MATCHING: 'matching', BLANKS: 'blanks', SHORT_ANSWER: 'short', ESSAY: 'essay', CODE: 'code',
};

const TF_LABELS: Record<Lang, { true: string; false: string }> = { fr: { true: 'Vrai', false: 'Faux' }, en: { true: 'True', false: 'False' }, ar: { true: 'صحيح', false: 'خطأ' } };

const DIFFICULTY: Record<string, 'EASY' | 'MEDIUM' | 'HARD'> = {
  easy: 'EASY', facile: 'EASY', 'سهل': 'EASY', '1': 'EASY',
  medium: 'MEDIUM', moyen: 'MEDIUM', moyenne: 'MEDIUM', 'متوسط': 'MEDIUM', '2': 'MEDIUM',
  hard: 'HARD', difficile: 'HARD', 'صعب': 'HARD', '3': 'HARD',
};

const norm = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
const list = <T>(v: T | T[] | undefined | null): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const firstDefined = (o: Record<string, unknown>, ...keys: string[]): unknown => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
};

/** Turns one question entry of a file into a Fairmark question, or explains why it can't. */
export function convertItem(raw: unknown, index: number, ctx: ConvertContext): ConvertedItem {
  const out: ConvertedItem = { index, type: null, question: null, issues: [], images: [], missingImages: [], formulas: [], bank: null };
  const err = (code: IssueCode, params?: ImportIssue['params']) => out.issues.push({ level: 'error', code, ...(params ? { params } : {}) });
  const warn = (code: IssueCode, params?: ImportIssue['params']) => out.issues.push({ level: 'warning', code, ...(params ? { params } : {}) });
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    err('notObject');
    return out;
  }
  const q = raw as Record<string, unknown>;
  out.bank = str(q.bank)?.replace(/\s+/g, ' ').trim().slice(0, 200) ?? null;

  // Objectives, difficulty and points are common to both kinds of entries.
  const objectiveIds: string[] = [];
  for (const code of list(firstDefined(q, 'objectives', 'objective') as string | string[] | undefined)) {
    if (typeof code !== 'string' || !code.trim()) continue;
    const id = ctx.objective(code.trim());
    if (id) objectiveIds.push(id);
    else warn('objectiveUnknown', { code: code.trim() });
  }

  if (q.fairmark && typeof q.fairmark === 'object') return fromExport(q.fairmark as Record<string, unknown>, objectiveIds, out, ctx);

  const type = typeOf(q.type);
  out.type = type;
  if (!type) {
    err('unknownType', { type: typeof q.type === 'string' ? q.type : '' });
    return out;
  }

  const text = (str(firstDefined(q, 'text', 'question', 'stem')) ?? '').trim();
  let difficulty: 'EASY' | 'MEDIUM' | 'HARD' = 'MEDIUM';
  const d = firstDefined(q, 'difficulty', 'level');
  if (d !== undefined) {
    const found = DIFFICULTY[norm(String(d))];
    if (found) difficulty = found;
    else warn('difficulty', { value: String(d) });
  }

  // Blanks are numbered in order of appearance; the stem is built with them.
  const blanks: { id: string; accept: string[] }[] = [];
  const blankMap = q.blanks && typeof q.blanks === 'object' && !Array.isArray(q.blanks) ? (q.blanks as Record<string, unknown>) : null;
  const blankList = Array.isArray(q.blanks) ? (q.blanks as unknown[]) : null;
  const blankIssues = new Set<string>();
  const toBlank = (inner: string): string | null => {
    if (type !== 'BLANKS') return null;
    const key = inner.trim();
    let accept: string[];
    if (blankMap) {
      if (!(key in blankMap)) {
        blankIssues.add(`unknown:${key}`);
        return null;
      }
      accept = list(blankMap[key] as string | string[]).map((a) => String(a).trim()).filter(Boolean);
    } else if (blankList && /^\d+$/.test(key)) {
      accept = list(blankList[Number(key) - 1] as string | string[]).map((a) => String(a).trim()).filter(Boolean);
      if (blankList[Number(key) - 1] === undefined) {
        blankIssues.add(`unknown:${key}`);
        return null;
      }
    } else accept = key.split('|').map((a) => a.trim()).filter(Boolean);
    if (accept.length === 0) {
      blankIssues.add(`empty:${key}`);
      return null;
    }
    const id = `b${blanks.length + 1}`;
    blanks.push({ id, accept });
    return id;
  };

  let stemHtml = text ? blockMarkup(text, { blank: toBlank }) : '';
  out.formulas.push(...formulasIn(text));

  // Pictures go below the text.
  const imageNames = list(firstDefined(q, 'image', 'images') as string | string[] | undefined).filter((n): n is string => typeof n === 'string' && !!n.trim()).map((n) => n.trim());
  if (str(q.svg)) imageNames.push(inlineSvgName(index));
  const alt = (str(firstDefined(q, 'image_alt', 'imageAlt', 'alt')) ?? '').trim();
  for (const name of imageNames) {
    out.images.push(name);
    const sha = ctx.image(name);
    if (sha) stemHtml += `<img data-media="${sha}" alt="${escapeAttr(alt)}">`;
    else {
      out.missingImages.push(name);
      warn('imageMissing', { name });
      stemHtml += `<img data-missing="${escapeAttr(name)}" alt="${escapeAttr(alt)}">`;
    }
  }
  if (!stemHtml) {
    err('noText');
    return out;
  }

  let payload: QuestionPayload | null = null;
  let rubric: { id: string; description: string; points: number }[] | undefined;
  let modelAnswer: string | undefined;

  switch (type) {
    case 'MCQ_SINGLE':
    case 'MCQ_MULTI': {
      const opts = Array.isArray(q.options) ? q.options : Array.isArray(q.choices) ? q.choices : [];
      const options = opts.map((o, i) => {
        const obj = o && typeof o === 'object' ? (o as Record<string, unknown>) : null;
        const label = obj ? (str(obj.html) ? ctx.sanitize(String(obj.html)) : inlineMarkup(String(obj.text ?? obj.label ?? ''))) : inlineMarkup(String(o ?? ''));
        const source = obj ? String(obj.text ?? obj.label ?? obj.html ?? '') : String(o ?? '');
        out.formulas.push(...formulasIn(source));
        return { id: `o${i + 1}`, html: label, source, correct: obj ? obj.correct === true || obj.correct === 'true' : false };
      }).filter((o) => o.html.trim());
      if (options.length < 2) {
        err('fewOptions');
        break;
      }
      if (options.length > 12) {
        err('manyOptions');
        break;
      }
      const answers = list(firstDefined(q, 'answers', 'answer', 'correct') as unknown);
      for (const a of answers) {
        if (typeof a === 'number') {
          err('answerIndex');
          continue;
        }
        const target = norm(String(a));
        const hit = options.find((o) => norm(o.source) === target);
        if (hit) hit.correct = true;
        else err('answerNotFound', { answer: String(a) });
      }
      if (out.issues.some((i) => i.code === 'answerIndex' || i.code === 'answerNotFound')) break;
      const nCorrect = options.filter((o) => o.correct).length;
      if (nCorrect === 0) {
        err('noCorrect');
        break;
      }
      if (type === 'MCQ_SINGLE' && nCorrect > 1) {
        err('severalCorrect');
        break;
      }
      payload = { type, options: options.map(({ id, html, correct }) => ({ id, html, correct })) };
      break;
    }
    case 'TRUE_FALSE': {
      const a = firstDefined(q, 'answer', 'correct');
      const truthy = typeof a === 'boolean' ? a : typeof a === 'string' ? ({ true: true, vrai: true, 'صحيح': true, yes: true, oui: true, false: false, faux: false, 'خطأ': false, no: false, non: false } as Record<string, boolean>)[norm(a)] : undefined;
      if (truthy === undefined) {
        err('tfAnswer');
        break;
      }
      const labels = TF_LABELS[ctx.lang];
      payload = { type, options: [{ id: 'vrai', html: labels.true, correct: truthy }, { id: 'faux', html: labels.false, correct: !truthy }] };
      break;
    }
    case 'MATCHING': {
      const pairs = (Array.isArray(q.pairs) ? q.pairs : []).map((p, i) => {
        const [l, r] = Array.isArray(p) ? p : p && typeof p === 'object' ? [(p as Record<string, unknown>).left, (p as Record<string, unknown>).right] : [undefined, undefined];
        out.formulas.push(...formulasIn(String(l ?? '')), ...formulasIn(String(r ?? '')));
        return { id: `p${i + 1}`, leftHtml: inlineMarkup(String(l ?? '')), rightHtml: inlineMarkup(String(r ?? '')) };
      }).filter((p) => p.leftHtml.trim() && p.rightHtml.trim());
      if (pairs.length < 2) err('fewPairs');
      else if (pairs.length > 12) err('manyPairs');
      else payload = { type, pairs };
      break;
    }
    case 'BLANKS': {
      for (const b of blankIssues) {
        const [kind, key] = [b.slice(0, b.indexOf(':')), b.slice(b.indexOf(':') + 1)];
        if (kind === 'unknown') err('blankUnknown', { key });
        else err('blankEmpty', { key });
      }
      if (blankIssues.size) break;
      if (blanks.length === 0) {
        err('noBlanks');
        break;
      }
      if (blanks.length > 30) {
        err('invalid', { detail: 'more than 30 blanks' });
        break;
      }
      const wordbank = q.wordbank === true || q.mode === 'wordbank';
      payload = {
        type,
        mode: wordbank ? 'wordbank' : 'typed',
        blanks: blanks.map((b) => ({ id: b.id, accept: b.accept, caseSensitive: q.caseSensitive === true || q.case_sensitive === true, ignoreArabicDiacritics: q.ignoreDiacritics === true || q.ignore_diacritics === true })),
        distractors: list(q.distractors as string | string[]).map((x) => String(x).trim()).filter(Boolean).slice(0, 20),
      };
      break;
    }
    case 'SHORT_ANSWER':
    case 'ESSAY':
    case 'CODE': {
      const crit = (Array.isArray(firstDefined(q, 'criteria', 'rubric')) ? (firstDefined(q, 'criteria', 'rubric') as unknown[]) : [])
        .map((c, i) => {
          const o = c && typeof c === 'object' ? (c as Record<string, unknown>) : { description: c };
          const p = Number(o.points ?? 1);
          return { id: `c${i + 1}`, description: String(o.description ?? o.text ?? o.criterion ?? '').trim(), points: Number.isFinite(p) && p > 0 ? p : 1 };
        })
        .filter((c) => c.description);
      if (crit.length) rubric = crit;
      else warn('noCriteria');
      const ma = str(firstDefined(q, 'modelAnswer', 'model_answer', 'answer'));
      if (ma) modelAnswer = ma.trim();
      payload = type === 'CODE' ? { type, ...(str(q.language) ? { language: String(q.language).slice(0, 32) } : {}) } : { type };
      break;
    }
  }
  if (!payload) return out;

  // Points: as written, else the criteria total, else 1.
  const criteriaTotal = rubric ? round2(rubric.reduce((s, c) => s + c.points, 0)) : null;
  let points = criteriaTotal ?? 1;
  if (q.points !== undefined) {
    const p = Number(q.points);
    if (!Number.isFinite(p) || p <= 0 || p > 100) {
      err('points', { value: String(q.points) });
      return out;
    }
    points = p;
    if (criteriaTotal !== null && Math.abs(criteriaTotal - p) > 0.001) warn('criteriaTotal', { total: criteriaTotal, points: p });
  }

  return finish(out, { stemHtml, points, difficulty, payload, ...(modelAnswer ? { modelAnswer } : {}), ...(rubric ? { rubric } : {}), objectiveIds });
}

/** Lossless entries written by Fairmark's own export: the stored question, re-checked and cleaned. */
function fromExport(f: Record<string, unknown>, objectiveIds: string[], out: ConvertedItem, ctx: ConvertContext): ConvertedItem {
  const clean = (h: unknown) => (typeof h === 'string' ? ctx.sanitize(h) : h);
  const payload = f.payload && typeof f.payload === 'object' ? structuredClone(f.payload as Record<string, unknown>) : null;
  if (payload) {
    if (Array.isArray(payload.options)) payload.options = payload.options.map((o: Record<string, unknown>) => ({ ...o, html: clean(o.html) }));
    if (Array.isArray(payload.pairs)) payload.pairs = payload.pairs.map((p: Record<string, unknown>) => ({ ...p, leftHtml: clean(p.leftHtml), rightHtml: clean(p.rightHtml) }));
  }
  let stemHtml = typeof f.stemHtml === 'string' ? ctx.sanitize(f.stemHtml) : '';
  stemHtml = stemHtml.replace(/<img\b[^>]*\bdata-media="([0-9a-f]{64})"[^>]*>/gi, (tag, sha: string) => {
    out.images.push(sha);
    const found = ctx.image(sha.toLowerCase());
    if (found) return tag.replace(sha, found); // same picture, possibly stored under its own hash
    out.missingImages.push(sha);
    out.issues.push({ level: 'warning', code: 'imageMissing', params: { name: `${sha.slice(0, 8)}…` } });
    const alt = /\balt="([^"]*)"/.exec(tag)?.[1] ?? '';
    return `<img data-missing="${sha.slice(0, 12)}" alt="${alt}">`;
  });
  for (const m of stemHtml.matchAll(/data-latex="([^"]*)"/g)) out.formulas.push(decode(m[1]!));
  out.type = typeOf(payload?.type);
  return finish(out, {
    stemHtml,
    points: f.points as number,
    difficulty: (f.difficulty as 'EASY' | 'MEDIUM' | 'HARD') ?? 'MEDIUM',
    payload: payload as QuestionPayload,
    ...(typeof f.modelAnswer === 'string' && f.modelAnswer ? { modelAnswer: f.modelAnswer } : {}),
    ...(Array.isArray(f.rubric) && f.rubric.length ? { rubric: f.rubric as ImportQuestion['rubric'] } : {}),
    objectiveIds,
  });
}

/** Final check with the same schema the editor uses. */
function finish(out: ConvertedItem, q: ImportQuestion): ConvertedItem {
  if (out.issues.some((i) => i.level === 'error')) return out;
  const parsed = Question.safeParse({ ...q, id: 'import' });
  if (!parsed.success) {
    out.issues.push({ level: 'error', code: 'invalid', params: { detail: parsed.error.issues.map((i) => `${i.path.join('.') || 'question'}: ${i.message}`).join('; ') } });
    return out;
  }
  const { id: _id, ...question } = parsed.data;
  out.question = question;
  out.type = question.payload.type;
  return out;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Shape check used by tests and the export (the converter itself is deliberately lenient). */
export const QuestionFileHeader = z.object({ format: z.literal(QUESTION_FILE_FORMAT), questions: z.array(z.unknown()) });
