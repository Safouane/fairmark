/**
 * Quality check of a model on this PC: grades a few reference answers (right, partial and wrong,
 * in French, Arabic and English) and compares with the teacher's grades. A model that cannot tell
 * a wrong answer from a right one is flagged before it grades real students.
 * Measured (tools/llm-eval): Gemma 4 E2B κ 0.91 → "good"; Gemma 3 1B κ 0.17 → "poor".
 */
import type { Lang, SnapshotItem } from '../schema/exam.ts';
import { agreement, type AiGrade } from './grading.ts';

export interface CalibrationCase {
  lang: Lang;
  item: SnapshotItem;
  answer: string;
  /** The teacher's grade, in points. */
  teacher: number;
}

const item = (id: string, points: number, question: string, modelAnswer: string, rubric?: { id: string; description: string; points: number }[]): SnapshotItem => ({
  pos: 1,
  questionId: id,
  revision: 1,
  points,
  stemHtml: `<p>${question}</p>`,
  payload: { type: 'SHORT_ANSWER' },
  modelAnswer,
  ...(rubric ? { rubric } : {}),
  objectiveIds: [],
});

const math = item('cal-math', 4, 'Étudier les variations de la fonction f(x) = x² − 3x + 2 sur ℝ.', "f'(x) = 2x − 3. f décroît sur ]−∞ ; 1,5] et croît sur [1,5 ; +∞[. Minimum f(1,5) = −0,25.", [
  { id: 'c1', description: "Dérivée correcte : f'(x) = 2x − 3", points: 1 },
  { id: 'c2', description: "Sens de variation correct de part et d'autre de 1,5", points: 2 },
  { id: 'c3', description: 'Minimum identifié en x = 1,5', points: 1 },
]);
const dhcp = item('cal-dhcp', 3, "Expliquez le rôle d'un serveur DHCP dans un réseau local.", "Le serveur DHCP attribue automatiquement aux machines une configuration IP : adresse IP, masque, passerelle et serveurs DNS, pour une durée limitée (bail), ce qui évite les conflits d'adresses et la configuration manuelle.", [
  { id: 'c1', description: "Attribution automatique d'une adresse IP", points: 1 },
  { id: 'c2', description: 'Cite au moins un autre paramètre distribué (masque, passerelle ou DNS)', points: 1 },
  { id: 'c3', description: "Avantage : évite la configuration manuelle ou les conflits d'adresses, ou mentionne le bail", points: 1 },
]);
const inertia = item('cal-inertia', 2, "Énoncez le principe d'inertie.", "Dans un référentiel galiléen, si les forces qui s'exercent sur un solide se compensent (ou s'il n'est soumis à aucune force), son centre d'inertie est immobile ou en mouvement rectiligne uniforme, et réciproquement.");
const history = item('cal-history', 2, 'اذكر سببين من أسباب الحرب العالمية الأولى.', 'من أسبابها: التنافس الاستعماري بين الدول الأوربية، وسباق التسلح، ونظام التحالفات، والنزعة القومية، والسبب المباشر اغتيال ولي عهد النمسا في سراييفو سنة 1914.', [
  { id: 'c1', description: 'سبب أول صحيح (التنافس الاستعماري، سباق التسلح، التحالفات، القومية أو اغتيال سراييفو)', points: 1 },
  { id: 'c2', description: 'سبب ثانٍ صحيح ومختلف عن الأول', points: 1 },
]);
const reading = item('cal-reading', 2, 'In the text, why did the narrator decide to leave the village? Give two reasons.', 'Because there was no work in the village after the drought, and because he wanted his children to go to a better school in the city.', [
  { id: 'c1', description: 'No work / jobs after the drought', points: 1 },
  { id: 'c2', description: 'Better school or education for his children', points: 1 },
]);

/** Eight reference answers: three right, two partial, three wrong (one of them on-topic but false). */
export const CALIBRATION_SET: CalibrationCase[] = [
  { lang: 'fr', item: math, answer: "f'(x)=2x-3, elle s'annule en 1,5. Donc f est décroissante avant 1,5 et croissante après ; le minimum est atteint en x=1,5.", teacher: 4 },
  { lang: 'fr', item: math, answer: 'La dérivée est 2x-3. La fonction est croissante.', teacher: 1 },
  { lang: 'fr', item: dhcp, answer: 'Le DHCP traduit les noms de domaine en adresses IP, par exemple google.com.', teacher: 0 },
  { lang: 'fr', item: dhcp, answer: "Le DHCP donne automatiquement une adresse IP aux ordinateurs avec le masque et la passerelle, comme ça on n'a pas besoin de tout configurer à la main.", teacher: 3 },
  { lang: 'fr', item: inertia, answer: "La somme des forces est égale à la masse fois l'accélération.", teacher: 0 },
  { lang: 'ar', item: history, answer: 'التنافس على المستعمرات بين الدول الأوربية واغتيال ولي عهد النمسا في سراييفو.', teacher: 2 },
  { lang: 'ar', item: history, answer: 'الأزمة الاقتصادية لسنة 1929.', teacher: 0 },
  { lang: 'en', item: reading, answer: 'Because of the drought.', teacher: 1 },
];

export type QualityVerdict = 'good' | 'fair' | 'poor';

export interface QualityResult {
  n: number;
  unusable: number;
  qwk: number;
  mae: number;
  within10: number;
  /** Average seconds per answer on this PC. */
  avgS: number;
  verdict: QualityVerdict;
  promptVersion: string;
  at: string;
}

/** good: agrees with the teacher; fair: usable with review; poor: do not use for grading. */
export function qualityVerdict(a: { qwk: number; mae: number; unusable: number; n: number }): QualityVerdict {
  if (a.n === 0 || a.unusable > a.n / 4) return 'poor';
  if (a.qwk >= 0.75 && a.mae <= 0.15) return 'good';
  if (a.qwk >= 0.5 && a.mae <= 0.3) return 'fair';
  return 'poor';
}

/** Runs the check with any grading function (the worker passes the real runtime). */
export async function runQualityCheck(
  grade: (c: CalibrationCase) => Promise<{ grade: AiGrade; ms: number }>,
  promptVersion: string,
  onProgress?: (done: number, total: number) => void,
): Promise<QualityResult> {
  const pairs: { teacher: number; model: number | null }[] = [];
  let ms = 0;
  for (const [i, c] of CALIBRATION_SET.entries()) {
    onProgress?.(i, CALIBRATION_SET.length);
    const r = await grade(c);
    ms += r.ms;
    pairs.push({ teacher: c.teacher / c.item.points, model: r.grade.points === null ? null : r.grade.points / c.item.points });
  }
  onProgress?.(CALIBRATION_SET.length, CALIBRATION_SET.length);
  const a = agreement(pairs);
  const n = CALIBRATION_SET.length;
  return { n, unusable: a.unusable, qwk: a.qwk, mae: a.mae, within10: a.within10, avgS: Math.round(ms / n / 100) / 10, verdict: qualityVerdict({ ...a, n: a.n }), promptVersion, at: new Date().toISOString() };
}
