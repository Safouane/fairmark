import { newId } from '@fairmark/core/ids';
import { canonicalize } from '@fairmark/core/log';
import { Question } from '@fairmark/core/schema';
import { htmlToText } from '@fairmark/core/text';
import type { Store } from './store.ts';

/** Small deterministic PRNG so demo data is the same on every machine. */
function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STEMS_FR = [
  'Résoudre dans ℝ l’équation <span data-type="inline-math" data-latex="x^2 - 3x + 2 = 0"></span>.',
  'Déterminer les variations de la fonction <span data-type="inline-math" data-latex="f(x) = \\frac{2x+1}{x-3}"></span> sur son domaine.',
  'Calculer la dérivée de <span data-type="inline-math" data-latex="g(x) = \\sqrt{x^2+1}"></span>.',
  'Dans un repère orthonormé, déterminer l’équation de la droite passant par A(1 ; 2) et B(3 ; −4).',
  'Quelle est la limite de <span data-type="inline-math" data-latex="\\frac{\\sin x}{x}"></span> quand x tend vers 0 ?',
  'Le théorème de Pythagore s’applique dans un triangle rectangle. Justifier avec un exemple.',
  'Simplifier l’expression <span data-type="inline-math" data-latex="\\frac{a^3 b^2}{a b^5}"></span>.',
  'Expliquer la différence entre une suite arithmétique et une suite géométrique.',
];
const STEMS_AR = [
  'حدد مجموعة تعريف الدالة العددية <span data-type="inline-math" data-latex="f(x)=\\frac{1}{x-2}"></span>.',
  'احسب نهاية المتتالية <span data-type="inline-math" data-latex="u_n = \\frac{n+1}{2n}"></span>.',
  'اشرح مفهوم الاشتقاق مع مثال.',
  'حل المعادلة التالية في مجموعة الأعداد الحقيقية.',
];

/** Inserts `count` realistic questions (all types, fr + ar, with math) across a few banks. Demo and performance tests only. */
export async function seedDemoBank(db: Store, count: number, seed = 42): Promise<{ bankIds: string[] }> {
  const rnd = prng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const now = Date.now();
  const bankNames = ['Analyse — TC', 'Algèbre — 1BAC', 'Géométrie — TC', 'الرياضيات — الجذع المشترك', 'Probabilités — 2BAC'];
  const bankIds = bankNames.map((_, i) => newId(now - 10_000 + i));
  const types = ['MCQ_SINGLE', 'MCQ_SINGLE', 'MCQ_SINGLE', 'MCQ_MULTI', 'TRUE_FALSE', 'MATCHING', 'BLANKS', 'SHORT_ANSWER', 'ESSAY'] as const;

  await db.write((tx) => {
    bankNames.forEach((name, i) => tx.exec('INSERT INTO banks (id, name, created_at) VALUES (?, ?, ?)', [bankIds[i]!, name, new Date(now).toISOString()]));
    for (let i = 0; i < count; i++) {
      const type = pick(types);
      const ar = rnd() < 0.25;
      let stemHtml = `<p>${pick(ar ? STEMS_AR : STEMS_FR)} <em>(${i + 1})</em></p>`;
      let payload: unknown;
      switch (type) {
        case 'MCQ_SINGLE':
        case 'MCQ_MULTI':
          payload = { type, options: ['A', 'B', 'C', 'D'].map((l, k) => ({ id: `o${k}`, html: `Réponse ${l}`, correct: k === 0 || (type === 'MCQ_MULTI' && k === 2) })) };
          break;
        case 'TRUE_FALSE':
          payload = { type, options: [{ id: 'v', html: 'Vrai', correct: true }, { id: 'f', html: 'Faux', correct: false }] };
          break;
        case 'MATCHING':
          payload = { type, pairs: [['France', 'Paris'], ['Maroc', 'Rabat'], ['Japon', 'Tokyo']].map(([l, r], k) => ({ id: `p${k}`, leftHtml: l, rightHtml: r })) };
          break;
        case 'BLANKS':
          stemHtml = `<p>La dérivée de <span data-type="inline-math" data-latex="x^2"></span> est <x-blank data-id="b1"></x-blank> et celle de <span data-type="inline-math" data-latex="\\sin x"></span> est <x-blank data-id="b2"></x-blank>. <em>(${i + 1})</em></p>`;
          payload = { type, blanks: [{ id: 'b1', accept: ['2x'] }, { id: 'b2', accept: ['cos x', 'cosx'] }] };
          break;
        default:
          payload = { type };
      }
      const q = Question.parse({ id: newId(now + i), stemHtml, points: 1 + Math.floor(rnd() * 4), difficulty: pick(['EASY', 'MEDIUM', 'HARD'] as const), payload });
      const t = new Date(now + i).toISOString();
      tx.exec(
        `INSERT INTO questions (id, bank_id, type, stem_html, stem_text, payload, points, difficulty, revision, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [q.id, pick(bankIds), q.payload.type, q.stemHtml, htmlToText(q.stemHtml), canonicalize(q.payload), q.points, q.difficulty, t, t],
      );
    }
    tx.log({ kind: 'demo.seeded', entity: null, payload: { questions: count, banks: bankNames.length, seed }, evidence: [] });
  });
  return { bankIds };
}
