import { newId } from '@fairmark/core/ids';
import { canonicalize } from '@fairmark/core/log';
import { Question } from '@fairmark/core/schema';
import { htmlToText } from '@fairmark/core/text';
import { distribute } from '@fairmark/core/planning';
import { addSlot, ensureSessions, getCalendar, getProgression, listSessions, logSession, setClassSubject, setProgression } from './repos/planning.ts';
import { importRoster, listClasses } from './repos/roster.ts';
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

/** A small Moroccan-style maths curriculum (subject → units → lessons → objectives). Demo only. */
export async function seedDemoCurriculum(db: Store): Promise<string[]> {
  const tree: [string, [string, [string, string][]][]][] = [
    [
      'Analyse',
      [
        ['Généralités sur les fonctions', [['AN.1.1', 'Déterminer le domaine de définition'], ['AN.1.2', 'Étudier la parité d’une fonction']]],
        ['Dérivation', [['AN.2.1', 'Calculer la dérivée d’une fonction usuelle'], ['AN.2.2', 'Étudier les variations à l’aide de la dérivée']]],
        ['Limites', [['AN.3.1', 'Calculer une limite en un point'], ['AN.3.2', 'Lever une forme indéterminée']]],
      ],
    ],
    [
      'Algèbre',
      [
        ['Équations du second degré', [['AL.1.1', 'Résoudre une équation du second degré'], ['AL.1.2', 'Factoriser un trinôme']]],
        ['Suites numériques', [['AL.2.1', 'Reconnaître une suite arithmétique'], ['AL.2.2', 'Calculer la somme de termes consécutifs']]],
      ],
    ],
    ['Géométrie', [['Produit scalaire', [['GE.1.1', 'Calculer un produit scalaire'], ['GE.1.2', 'Démontrer une orthogonalité']]]]],
  ];
  const objectiveIds: string[] = [];
  let t = Date.now() - 100_000;
  await db.write((tx) => {
    const subject = newId(t++);
    tx.exec("INSERT INTO curriculum_nodes (id, parent_id, kind, code, title, position) VALUES (?, NULL, 'subject', NULL, 'Mathématiques — Tronc commun', 0)", [subject]);
    tree.forEach(([unitTitle, lessons], ui) => {
      const unit = newId(t++);
      tx.exec("INSERT INTO curriculum_nodes (id, parent_id, kind, code, title, position) VALUES (?, ?, 'unit', NULL, ?, ?)", [unit, subject, unitTitle, ui]);
      lessons.forEach(([lessonTitle, objectives], li) => {
        const lesson = newId(t++);
        tx.exec("INSERT INTO curriculum_nodes (id, parent_id, kind, code, title, position) VALUES (?, ?, 'lesson', NULL, ?, ?)", [lesson, unit, lessonTitle, li]);
        objectives.forEach(([code, title], oi) => {
          const id = newId(t++);
          objectiveIds.push(id);
          tx.exec("INSERT INTO curriculum_nodes (id, parent_id, kind, code, title, position) VALUES (?, ?, 'objective', ?, ?, ?)", [id, lesson, code, title, oi]);
        });
      });
    });
    tx.log({ kind: 'demo.seeded', entity: null, payload: { curriculumObjectives: objectiveIds.length }, evidence: [] });
  });
  return objectiveIds;
}

/** Inserts `count` realistic questions (all types, fr + ar, with math) across a few banks. Demo and performance tests only. */
export async function seedDemoBank(db: Store, count: number, seed = 42, objectiveIds: string[] = []): Promise<{ bankIds: string[] }> {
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
      if (objectiveIds.length > 0 && rnd() < 0.6) tx.exec('INSERT INTO question_objectives (question_id, node_id) VALUES (?, ?)', [q.id, pick(objectiveIds)]);
    }
    tx.log({ kind: 'demo.seeded', entity: null, payload: { questions: count, banks: bankNames.length, seed }, evidence: [] });
  });
  return { bankIds };
}

/**
 * Preview only: a class with a timetable, a progression and the sessions of the term so far
 * (a few left to fill in, one postponed), so Today and the lesson log show real-looking data.
 */
export async function seedDemoPlanning(db: Store, today: string): Promise<void> {
  const names = ['Alaoui Nadia', 'Benali Omar', 'Tazi Salma', 'Idrissi Hamza', 'Fassi Nour', 'Chraibi Youssef', 'Bennani Imane', 'El Amrani Yasmine', 'Ouazzani Rania', 'Squalli Adam'];
  const cal = await getCalendar(db, today);
  const year = `${cal.start.slice(0, 4)}-${Number(cal.start.slice(0, 4)) + 1}`;
  await importRoster(db, {
    schoolYear: year,
    source: 'demo',
    classes: [{ name: 'TC-3 (démo)', students: names.map((n, i) => ({ orderNumber: i + 1, massarCode: null, lastName: n.split(' ').slice(0, -1).join(' '), firstName: n.split(' ').at(-1)! })) }],
  });
  const cls = (await listClasses(db)).find((c) => c.name === 'TC-3 (démo)')!;
  const [subject] = await db.select<{ id: string }>("SELECT id FROM curriculum_nodes WHERE kind = 'subject' ORDER BY position LIMIT 1");
  if (!subject) return;
  await setClassSubject(db, cls.id, subject.id);
  const lessons = (await getProgression(db, cls.id)).lessons;
  const weeks = distribute(lessons.length, { yearStart: cal.start, breaks: cal.breaks, from: 1, weeks: 2 });
  await setProgression(db, cls.id, lessons.map((l, i) => ({ nodeId: l.nodeId, week: weeks[i]! })), 'demo');
  for (const s of [
    { weekday: 1, start: '08:30', end: '10:30' },
    { weekday: 3, start: '10:30', end: '12:30' },
    { weekday: 4, start: '14:30', end: '16:30' },
  ])
    await addSlot(db, { classId: cls.id, ...s });
  await db.write((tx) => tx.exec('UPDATE timetable_slots SET created_at = ? WHERE class_id = ?', [`${cal.start}T07:00:00.000Z`, cls.id]));
  await ensureSessions(db, cal.start, today, today);
  const past = (await listSessions(db, { from: cal.start, to: today, classId: cls.id })).filter((s) => s.date < today);
  // a lesson takes about 7 sessions here, a little slower than planned; the last two are left to fill in
  let lesson = 0;
  let used = 0;
  for (const [i, s] of past.slice(0, -2).entries()) {
    if (i === 7) {
      await logSession(db, s.id, { status: 'postponed', reason: 'Sortie pédagogique' });
      continue;
    }
    const l = lessons[Math.min(lesson, lessons.length - 1)]!;
    const done = ++used === 7;
    await logSession(db, s.id, { status: 'delivered', nodes: [{ nodeId: l.nodeId, done }], note: done ? 'Évaluation formative en fin de séance' : '' });
    if (done) (lesson++, (used = 0));
  }
}
