/**
 * ExamForger v1 → Fairmark. Pure functions over the rows of a v1 `db.sqlite3` (Django app
 * `exam_manager`), so the same code runs on the desktop (rows read by Rust), in the preview
 * (SQLite WASM) and in tests (node:sqlite).
 *
 * Grades are carried over exactly: each answer keeps the points v1 gave it (v1's own rules are
 * ported below), AI grades stay AI grades and teacher changes stay teacher changes.
 */
import type { ExamConfig } from '../schema/exam.ts';
import type { Question, QuestionPayload } from '../schema/question.ts';

// ── v1 rows ────────────────────────────────────────────────────────────────────────────────

export interface V1Bank {
  id: number;
  name: string;
  description?: string | null;
}
export interface V1Question {
  id: number;
  bank_id: number;
  content: string;
  image?: string | null;
  question_type: string;
  difficulty?: string | null;
  points: number;
  model_answer?: string | null;
  rubric?: string | null;
}
export interface V1Option {
  id: number;
  question_id: number;
  text: string;
  match_text?: string | null;
  is_correct: number | boolean;
}
export interface V1Exam {
  id: number;
  title: string;
  description?: string | null;
  is_randomized?: number | boolean;
  question_order?: string | null;
  view_mode?: string | null;
  mode?: string | null;
  duration_minutes?: number | null;
  shuffle_questions?: number | boolean;
  allow_pair_programming?: number | boolean;
  ai_allow_partial?: number | boolean;
  ai_feedback_mode?: string | null;
  ai_similarity_threshold?: number | null;
  ai_human_review_threshold?: number | null;
  is_published?: number | boolean;
  created_at?: string | null;
}
export interface V1ExamQuestion {
  id: number;
  exam_id: number;
  question_id: number;
}
export interface V1Student {
  id: number;
  full_name: string;
  student_id: string;
  class_name: string;
  order_number?: number | null;
}
export interface V1Result {
  id: number;
  exam_id: number;
  student_name: string;
  score: number;
  total_score: number;
  submission_data: string;
  submitted_at?: string | null;
  duration_seconds?: number | null;
}

/** Everything read from a v1 database. Missing tables (very old v1 versions) are empty lists. */
export interface V1Dump {
  banks: V1Bank[];
  questions: V1Question[];
  options: V1Option[];
  exams: V1Exam[];
  examQuestions: V1ExamQuestion[];
  students: V1Student[];
  results: V1Result[];
}

/** The fixed, read-only queries the desktop and preview run on the v1 file. */
export const V1_TABLES: Record<keyof V1Dump, string> = {
  banks: 'exam_manager_questionbank',
  questions: 'exam_manager_question',
  options: 'exam_manager_questionoption',
  exams: 'exam_manager_exam',
  examQuestions: 'exam_manager_exam_questions',
  students: 'exam_manager_student',
  results: 'exam_manager_studentresult',
};

const truthy = (v: unknown) => v === true || v === 1 || v === '1';

// ── HTML helpers ───────────────────────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

const NAMED_ENTITIES: Record<string, string> = {
  ...ENTITIES,
  eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', acirc: 'â', ccedil: 'ç', ocirc: 'ô', ucirc: 'û', ugrave: 'ù', icirc: 'î', iuml: 'ï', euml: 'ë',
  laquo: '«', raquo: '»', rsquo: '’', lsquo: '‘', hellip: '…', ndash: '–', mdash: '—', deg: '°', times: '×', divide: '÷', le: '≤', ge: '≥', ne: '≠',
};

/** Like Python's html.unescape for the entities v1's editor produced. */
export function unescapeHtml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    const key = e.toLowerCase();
    return Object.hasOwn(NAMED_ENTITIES, key) ? NAMED_ENTITIES[key]! : m;
  });
}

const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s: string) => escapeText(s).replace(/"/g, '&quot;');

/** Applies `fn` to the text between tags only (never inside a tag or an attribute). */
function mapText(html: string, fn: (text: string) => string): string {
  return html
    .split(/(<[^>]*>)/)
    .map((part) => (part.startsWith('<') ? part : fn(part)))
    .join('');
}

const mathNode = (latex: string, display: boolean) =>
  display ? `<div data-type="block-math" data-latex="${escapeAttr(unescapeHtml(latex).trim())}"></div>` : `<span data-type="inline-math" data-latex="${escapeAttr(unescapeHtml(latex).trim())}"></span>`;

/**
 * v1 wrote formulas inline with KaTeX auto-render delimiters: $$…$$ and \[…\] (display),
 * $…$ and \(…\) (inline). Fairmark stores them as math nodes, which also ends the collision of
 * \[ with v1's [blank] syntax.
 */
export function convertMath(html: string): string {
  return mapText(html, (t) =>
    t
      .replace(/\$\$([\s\S]+?)\$\$/g, (_, l: string) => mathNode(l, true))
      .replace(/\\\[([\s\S]+?)\\\]/g, (_, l: string) => mathNode(l, true))
      .replace(/\\\(([\s\S]+?)\\\)/g, (_, l: string) => mathNode(l, false))
      .replace(/\$([^$\n]+?)\$/g, (_, l: string) => mathNode(l, false)),
  );
}

/** v1 [term] blanks → <x-blank> elements (after math, so \[ … \] is already gone). */
export function convertBlanks(html: string): { html: string; terms: string[] } {
  const terms: string[] = [];
  const out = mapText(html, (t) =>
    t.replace(/\[([^\]]*)\]/g, (m, term: string) => {
      const value = unescapeHtml(term).trim();
      if (!value) return m;
      terms.push(value);
      return `<x-blank data-id="b${terms.length}"></x-blank>`;
    }),
  );
  return { html: out, terms };
}

/** A whole stem: v1 sometimes stored plain text; Fairmark expects paragraphs. */
function stem(html: string): string {
  const h = (html ?? '').trim();
  if (!h) return '';
  return /^<(p|div|h[1-6]|ul|ol|table|blockquote|pre)\b/i.test(h) ? h : `<p>${h}</p>`;
}

const optionHtml = (text: string) => convertMath(/<[a-z][^>]*>/i.test(text) ? text : escapeText(unescapeHtml(text)));

// ── Questions ──────────────────────────────────────────────────────────────────────────────

export type ConvertWarning =
  | 'no_correct_option'
  | 'several_correct_single'
  | 'true_false_not_two'
  | 'too_few_pairs'
  | 'no_blanks'
  | 'too_few_options'
  | 'zero_points'
  | 'unknown_type'
  | 'empty_stem';

export interface ConvertedQuestion {
  question: Omit<Question, 'id'> & { id?: string };
  /** v1 option id → Fairmark option / pair id. */
  optionIds: Map<number, string>;
  warnings: ConvertWarning[];
}

/**
 * One v1 question → a Fairmark question, or null with a reason when it cannot be represented
 * (for example a single-answer MCQ with no correct option): the importer reports it.
 */
export function convertQuestion(q: V1Question, options: V1Option[], imageSha: string | null): ConvertedQuestion | { skipped: ConvertWarning } {
  const warnings: ConvertWarning[] = [];
  const opts = options.filter((o) => o.question_id === q.id).sort((a, b) => a.id - b.id);
  const optionIds = new Map<number, string>();
  let html = convertMath(stem(q.content));
  let payload: QuestionPayload;
  let type = q.question_type;

  if (type === 'MCQ_SINGLE' || type === 'MCQ_MULTI' || type === 'TRUE_FALSE') {
    const usable = opts.filter((o) => unescapeHtml(o.text ?? '').trim());
    const correct = usable.filter((o) => truthy(o.is_correct)).length;
    if (usable.length < 2) return { skipped: 'too_few_options' };
    if (correct === 0) return { skipped: 'no_correct_option' };
    if (type === 'TRUE_FALSE' && usable.length !== 2) {
      warnings.push('true_false_not_two');
      type = 'MCQ_SINGLE';
    }
    if (type !== 'MCQ_MULTI' && correct > 1) {
      warnings.push('several_correct_single');
      type = 'MCQ_MULTI';
    }
    const list = usable.slice(0, 12).map((o, i) => {
      const id = `o${i + 1}`;
      optionIds.set(o.id, id);
      return { id, html: optionHtml(o.text), correct: truthy(o.is_correct) };
    });
    payload = { type: type as 'MCQ_SINGLE' | 'MCQ_MULTI' | 'TRUE_FALSE', options: list } as QuestionPayload;
  } else if (type === 'MATCHING') {
    const pairs = opts
      .filter((o) => unescapeHtml(o.text ?? '').trim() && unescapeHtml(o.match_text ?? '').trim())
      .slice(0, 12)
      .map((o, i) => {
        const id = `p${i + 1}`;
        optionIds.set(o.id, id);
        return { id, leftHtml: optionHtml(o.text), rightHtml: optionHtml(o.match_text!) };
      });
    if (pairs.length < 2) return { skipped: 'too_few_pairs' };
    payload = { type: 'MATCHING', pairs };
  } else if (type === 'DRAG_DROP') {
    const b = convertBlanks(html);
    if (!b.terms.length) return { skipped: 'no_blanks' };
    html = b.html;
    // v1 compared the dragged word exactly: case-sensitive, from a bank of the terms themselves
    payload = { type: 'BLANKS', mode: 'wordbank', blanks: b.terms.slice(0, 30).map((t, i) => ({ id: `b${i + 1}`, accept: [t], caseSensitive: true, ignoreArabicDiacritics: false })), distractors: [] };
  } else if (type === 'SHORT_ANSWER' || type === 'ESSAY') {
    payload = { type };
  } else if (type === 'CODE') {
    payload = { type: 'CODE' };
  } else {
    return { skipped: 'unknown_type' };
  }

  if (imageSha) html += `<p><img data-media="${imageSha}" alt=""></p>`;
  if (!html.replace(/<[^>]+>/g, '').trim() && !imageSha && payload.type !== 'BLANKS') warnings.push('empty_stem');
  let points = Number(q.points);
  if (!(points > 0)) {
    warnings.push('zero_points');
    points = 1;
  }
  const rubricText = unescapeHtml((q.rubric ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  const modelAnswer = unescapeHtml((q.model_answer ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  const open = payload.type === 'SHORT_ANSWER' || payload.type === 'ESSAY' || payload.type === 'CODE';
  return {
    question: {
      stemHtml: html || '<p>…</p>',
      points: Math.min(100, points),
      difficulty: (['EASY', 'MEDIUM', 'HARD'].includes(q.difficulty ?? '') ? q.difficulty : 'MEDIUM') as 'EASY' | 'MEDIUM' | 'HARD',
      payload,
      ...(open && modelAnswer ? { modelAnswer } : {}),
      // v1 had free-text grading instructions: kept as one criterion worth all the points
      ...(open && rubricText ? { rubric: [{ id: 'c1', description: rubricText.slice(0, 1000), points: Math.min(100, points) }] } : {}),
      objectiveIds: [],
    },
    optionIds,
    warnings,
  };
}

// ── v1 scoring, ported (views.calculate_deterministic_score), per question ─────────────────

/** Points v1 gives an answer to a closed question; null for open questions (AI or teacher). */
export function v1Points(q: V1Question, options: V1Option[], answer: unknown): number | null {
  const opts = options.filter((o) => o.question_id === q.id);
  const points = Number(q.points);
  switch (q.question_type) {
    case 'SHORT_ANSWER':
    case 'ESSAY':
    case 'CODE':
      return null;
    case 'MCQ_SINGLE':
    case 'TRUE_FALSE': {
      const id = Number.parseInt(String(answer), 10);
      return opts.some((o) => o.id === id && truthy(o.is_correct)) ? points : 0;
    }
    case 'MCQ_MULTI': {
      if (!Array.isArray(answer)) return 0;
      const chosen = new Set(answer.map((x) => Number.parseInt(String(x), 10)));
      if ([...chosen].some((x) => Number.isNaN(x))) return 0;
      const correct = new Set(opts.filter((o) => truthy(o.is_correct)).map((o) => o.id));
      if (!correct.size || chosen.size > correct.size) return 0;
      return ([...chosen].filter((x) => correct.has(x)).length / correct.size) * points;
    }
    case 'MATCHING': {
      const valid = new Map(opts.filter((o) => o.match_text).map((o) => [String(o.id), String(o.match_text).trim()]));
      if (!valid.size || !answer || typeof answer !== 'object' || Array.isArray(answer)) return 0;
      let hits = 0;
      for (const [left, right] of Object.entries(answer as Record<string, unknown>)) if (valid.get(left) === String(right).trim()) hits++;
      return (hits / valid.size) * points;
    }
    case 'DRAG_DROP': {
      const correct = [...q.content.matchAll(/\[(.*?)\]/g)].map((m) => m[1]!);
      if (!correct.length || !answer || typeof answer !== 'object' || Array.isArray(answer)) return 0;
      const a = answer as Record<string, unknown>;
      const hits = correct.filter((c, i) => {
        const v = a[String(i)];
        return v !== undefined && v !== null && v !== '' && String(v).trim() === unescapeHtml(c).trim();
      }).length;
      return (hits / correct.length) * points;
    }
    default:
      return 0;
  }
}

/**
 * A v1 answer in Fairmark's response format (option ids, pair tokens, blank ids). Returns
 * undefined for "no answer". Matching answers are given by the right-hand text in v1.
 */
export function convertResponse(q: V1Question, options: V1Option[], answer: unknown, optionIds: Map<number, string>, matchTokens?: Record<string, string>): unknown {
  if (answer === undefined || answer === null || answer === '') return undefined;
  const opt = (x: unknown) => optionIds.get(Number.parseInt(String(x), 10));
  switch (q.question_type) {
    case 'MCQ_SINGLE':
    case 'TRUE_FALSE': {
      if (Array.isArray(answer)) return answer.map(opt).filter(Boolean); // converted to MCQ_MULTI
      return opt(answer) ?? String(answer);
    }
    case 'MCQ_MULTI':
      return Array.isArray(answer) ? answer.map(opt).filter((x): x is string => !!x) : answer;
    case 'MATCHING': {
      if (typeof answer !== 'object' || Array.isArray(answer)) return answer;
      const opts = options.filter((o) => o.question_id === q.id);
      const out: Record<string, string> = {};
      for (const [left, right] of Object.entries(answer as Record<string, unknown>)) {
        const leftPair = opt(left);
        const target = opts.find((o) => String(o.match_text ?? '').trim() === String(right).trim() && optionIds.has(o.id));
        if (!leftPair || !target) continue;
        const pairId = optionIds.get(target.id)!;
        out[leftPair] = matchTokens?.[pairId] ?? pairId;
      }
      return Object.keys(out).length ? out : undefined;
    }
    case 'DRAG_DROP': {
      if (typeof answer !== 'object' || Array.isArray(answer)) return answer;
      const out: Record<string, string> = {};
      for (const [i, v] of Object.entries(answer as Record<string, unknown>)) if (v !== null && v !== '') out[`b${Number(i) + 1}`] = String(v);
      return Object.keys(out).length ? out : undefined;
    }
    default:
      return typeof answer === 'string' ? answer : JSON.stringify(answer);
  }
}

// ── Students and exams ─────────────────────────────────────────────────────────────────────

/** v1 kept "LAST FIRST" in one field: the last word is taken as the first name. */
export function splitName(full: string): { lastName: string; firstName: string } {
  const parts = full.replace(/\s+/g, ' ').trim().split(' ');
  if (parts.length < 2) return { lastName: parts[0] ?? '', firstName: '—' };
  return { lastName: parts.slice(0, -1).join(' '), firstName: parts.at(-1)! };
}

/** Result files name students "Full Name (student_id)"; older files only "Full Name". */
export function parseResultStudent(name: string): { fullName: string; studentId: string | null } {
  const m = /^(.*)\s+\(([^()]+)\)\s*$/.exec(name.trim());
  return m ? { fullName: m[1]!.trim(), studentId: m[2]!.trim() } : { fullName: name.trim(), studentId: null };
}

/** v1 exam settings → Fairmark exam configuration. */
export function examConfig(e: V1Exam): Partial<ExamConfig> {
  const threshold = Number(e.ai_similarity_threshold ?? 80);
  const review = Number(e.ai_human_review_threshold ?? 0);
  return {
    mode: (['IMMEDIATE', 'BLIND', 'HYBRID'].includes(e.mode ?? '') ? e.mode : 'BLIND') as ExamConfig['mode'],
    durationMin: Math.max(1, Math.min(600, Math.round(Number(e.duration_minutes ?? 60)) || 60)),
    lang: 'fr',
    settings: {
      shuffleItems: truthy(e.is_randomized) || truthy(e.shuffle_questions),
      shuffleOptions: true,
      pairMode: truthy(e.allow_pair_programming),
      view: e.view_mode === 'SCROLL' ? 'scroll' : 'paged',
    },
    ai: {
      allowPartial: e.ai_allow_partial === undefined ? true : truthy(e.ai_allow_partial),
      fullCreditThreshold: Math.max(0.5, Math.min(1, threshold / 100)),
      reviewBelowConfidence: review > 0 ? Math.min(1, review / 100) : 0.6,
      feedback: (['NONE', 'CONCISE', 'DETAILED'].includes(e.ai_feedback_mode ?? '') ? e.ai_feedback_mode : 'CONCISE') as ExamConfig['ai']['feedback'],
      modelId: null,
    },
  };
}

/** Question order of a v1 exam: the saved order first, then the remaining questions. */
export function examQuestionOrder(e: V1Exam, links: V1ExamQuestion[]): number[] {
  const inExam = links.filter((l) => l.exam_id === e.id).sort((a, b) => a.id - b.id).map((l) => l.question_id);
  const saved = (e.question_order ?? '')
    .split(',')
    .map((x) => Number.parseInt(x.trim(), 10))
    .filter((x) => inExam.includes(x));
  return [...new Set([...saved, ...inExam])];
}

export interface V1Submission {
  answers: Record<string, unknown>;
  aiGrades: Record<string, { points: number; manual: boolean; feedback: string }>;
  durationS: number;
  events: number;
  /** v1's own total for this file. */
  storedScore: number;
}

export function parseSubmission(r: V1Result): V1Submission | null {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(r.submission_data) as Record<string, unknown>;
  } catch {
    return null;
  }
  const answers = (data.answers && typeof data.answers === 'object' ? data.answers : {}) as Record<string, unknown>;
  const aiGrades: V1Submission['aiGrades'] = {};
  for (const [qid, g] of Object.entries((data.ai_grades ?? {}) as Record<string, Record<string, unknown>>)) {
    const pts = Number(g?.points_awarded);
    if (Number.isFinite(pts)) aiGrades[qid] = { points: pts, manual: truthy(g.manual_override), feedback: String(g.raw_response ?? '').slice(0, 2000) };
  }
  const meta = (data.meta ?? {}) as { duration?: number };
  const events = Array.isArray(data.suspicious_events) ? data.suspicious_events.length : 0;
  return { answers, aiGrades, durationS: Math.max(0, Math.round(Number(meta.duration ?? r.duration_seconds ?? 0)) || 0), events, storedScore: Number(r.score) };
}

/**
 * Reads a v1 database through any read-only query function (Rust on the desktop, SQLite WASM in
 * the preview, node:sqlite in tests). Tables an older v1 never created come back empty.
 */
export async function readV1Dump(select: (sql: string) => Promise<Record<string, unknown>[]>): Promise<V1Dump> {
  const out = {} as Record<keyof V1Dump, unknown[]>;
  for (const [k, table] of Object.entries(V1_TABLES) as [keyof V1Dump, string][]) {
    try {
      out[k] = await select(`SELECT * FROM ${table}`);
    } catch {
      out[k] = [];
    }
  }
  const dump = out as unknown as V1Dump;
  if (!dump.questions.length && !dump.students.length && !dump.exams.length) throw new Error('not_v1');
  return dump;
}
