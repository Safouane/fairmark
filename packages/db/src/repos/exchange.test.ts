import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { convertItem, examPositions, examRefs, markDuplicateKeys, parseQuestionFile, planCurriculum, questionDedupKey, type ConvertContext, type RowDecision } from '@fairmark/core/exchange';
import { newId } from '@fairmark/core/ids';
import { sha256Hex } from '@fairmark/core/log';
import { migrate } from '../migrate.ts';
import { NodeSqliteDriver } from '../node-driver.ts';
import { Store } from '../store.ts';
import { createBank } from './banks.ts';
import { createNode, flattenObjectives, listCurriculum, listCurriculumNodes } from './curriculum.ts';
import { getExam, getExamVersion, listExams, publishExam } from './exams.ts';
import { exportBankFile, importQuestionFile, objectiveCodeIndex, questionDedupIndex } from './exchange.ts';
import { putMedia } from './media.ts';
import { getQuestion, listQuestions, saveQuestion } from './questions.ts';

let driver: NodeSqliteDriver;
let db: Store;
beforeEach(async () => {
  driver = new NodeSqliteDriver();
  await migrate(driver);
  db = new Store(driver);
});
afterEach(() => driver.close());

// 1×1 PNG
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

const FILE = String.raw`Voici votre fichier :
` + '```json\n' + String.raw`{
  "format": "fairmark-questions/1",
  "language": "fr",
  "bank": "Dérivation",
  "questions": [
    { "type": "single", "text": "Dérivée de $f(x)=\frac{1}{x}$ ?", "options": [{"text": "$-\frac{1}{x^2}$", "correct": true}, {"text": "$\ln x$", "correct": false}], "objectives": ["an.2.2"] },
    { "type": "truefalse", "text": "Voir la figure.", "image": "fig1.png", "answer": true },
    { "type": "truefalse", "text": "Figure absente.", "image": "fig2.png", "answer": false },
    { "type": "single", "text": "Sans bonne réponse", "options": ["a", "b"] },
    { "type": "short", "text": "Expliquez.", "criteria": [{"description": "Explique", "points": 2}] }
  ],
  "exam": { "title": "Contrôle 2", "durationMin": 60 }
}` + '\n```';

async function makeObjective() {
  const subject = await createNode(db, { parentId: null, kind: 'subject', title: 'Maths' });
  const unit = await createNode(db, { parentId: subject, kind: 'unit', title: 'Analyse' });
  const lesson = await createNode(db, { parentId: unit, kind: 'lesson', title: 'Dérivation' });
  return createNode(db, { parentId: lesson, kind: 'objective', title: 'Dériver', code: 'AN.2.2' });
}

async function convertAll(text: string, images: Record<string, string>) {
  const parsed = parseQuestionFile(text);
  if (!parsed.ok) throw new Error('parse');
  const codes = await objectiveCodeIndex(db);
  const ctx: ConvertContext = { lang: 'fr', image: (n) => images[n] ?? null, objective: (c) => codes.get(c.toLowerCase()) ?? null, sanitize: (h) => h };
  return { parsed: parsed.file, items: parsed.file.questions.map((q, i) => convertItem(q, i + 1, ctx)) };
}

describe('question files', () => {
  it('imports a file in one go: bank, questions, objectives, images, draft exam, one log entry', async () => {
    const objective = await makeObjective();
    const { info } = await putMedia(db, { bytes: PNG, width: 1, height: 1 });

    const { parsed, items } = await convertAll(FILE, { 'fig1.png': info.sha256 });
    expect(parsed.repaired).toEqual(['\\frac', '\\ln']);
    expect(items.map((i) => (i.question ? 'ok' : i.issues[0]!.code))).toEqual(['ok', 'ok', 'ok', 'noCorrect', 'ok']);
    expect(items[2]!.missingImages).toEqual(['fig2.png']);

    const keep = items.filter((i) => i.question);
    const result = await importQuestionFile(db, {
      bank: { name: parsed.bank! },
      questions: keep.map((i) => i.question!),
      exam: { title: parsed.exam!.title, durationMin: parsed.exam!.durationMin, lang: 'fr', items: keep.map((_, index) => ({ kind: 'new' as const, index })) },
      source: { name: 'derivation.json', sha256: 'f'.repeat(64) },
      skipped: { errors: 1, duplicates: 0, unticked: 0 },
    });
    expect(result.questionIds).toHaveLength(4);

    const first = (await getQuestion(db, result.questionIds[0]!))!;
    expect(first.question.objectiveIds).toEqual([objective]);
    expect(first.question.stemHtml).toContain('data-latex="f(x)=\\frac{1}{x}"');
    expect((await getQuestion(db, result.questionIds[1]!))!.question.stemHtml).toContain(`data-media="${info.sha256}"`);
    expect((await listQuestions(db, { bankId: result.bankId })).items).toHaveLength(4);

    const exam = (await getExam(db, result.examId!))!;
    expect(exam.title).toBe('Contrôle 2');
    expect(exam.config.durationMin).toBe(60);
    expect(exam.items).toHaveLength(4);
    // the question whose picture is missing blocks publishing
    await expect(publishExam(db, exam.id)).rejects.toMatchObject({ key: 'err.examImageMissing' });

    const log = await db.select<{ kind: string; evidence: string }>("SELECT kind, evidence FROM activity_log WHERE kind IN ('questions.imported', 'bank.created', 'exam.created') ORDER BY seq");
    expect(log.map((l) => l.kind)).toEqual(['bank.created', 'exam.created', 'questions.imported']);
    expect(log[2]!.evidence).toContain('f'.repeat(64));
    expect(await db.verifyLog()).toMatchObject({ ok: true });
  });

  it('finds questions already in the bank, whatever their ids', async () => {
    const bankId = await createBank(db, { name: 'B' });
    await saveQuestion(db, { bankId, question: { stemHtml: '<p>Capitale du Maroc ?</p>', points: 1, difficulty: 'MEDIUM', payload: { type: 'MCQ_SINGLE', options: [{ id: 'x', html: 'Rabat', correct: true }, { id: 'y', html: 'Fès', correct: false }] }, objectiveIds: [] } });
    const index = await questionDedupIndex(db);
    const { items } = await convertAll('{"questions":[{"type":"single","text":"Capitale du  Maroc ?","options":[{"text":"Fès","correct":false},{"text":"Rabat","correct":true}]}]}', {});
    const { questionDedupKey } = await import('@fairmark/core/exchange');
    const q = items[0]!.question!;
    expect(index.get(questionDedupKey(q.stemHtml, q.payload))).toMatchObject({ bankId });
  });

  it('an exam can mix new questions and questions already in the bank', async () => {
    const bankId = await createBank(db, { name: 'B' });
    const old = await saveQuestion(db, { bankId, question: { stemHtml: '<p>Ancienne</p>', points: 1, difficulty: 'MEDIUM', payload: { type: 'SHORT_ANSWER' }, objectiveIds: [] } });
    const { items } = await convertAll('{"questions":[{"type":"essay","text":"Nouvelle"}]}', {});
    const r = await importQuestionFile(db, {
      bank: { id: bankId },
      questions: [items[0]!.question!],
      exam: { title: 'Mix', items: [{ kind: 'existing', questionId: old.id }, { kind: 'new', index: 0 }] },
      source: { name: 'x.json', sha256: '0'.repeat(64) },
      skipped: { errors: 0, duplicates: 1, unticked: 0 },
    });
    expect((await getExam(db, r.examId!))!.items.map((i) => i.questionId)).toEqual([old.id, r.questionIds[0]]);
  });

  it('nothing is written when one question is invalid', async () => {
    const before = (await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM activity_log'))[0]!.n;
    await expect(
      importQuestionFile(db, {
        bank: { name: 'Nouvelle' },
        questions: [{ stemHtml: '<p>ok</p>', points: 1, difficulty: 'MEDIUM', payload: { type: 'ESSAY' }, objectiveIds: [] }, { stemHtml: `<img data-media="${'b'.repeat(64)}" alt="">`, points: 1, difficulty: 'MEDIUM', payload: { type: 'ESSAY' }, objectiveIds: [] }],
        source: { name: 'x.json', sha256: '0'.repeat(64) },
        skipped: { errors: 0, duplicates: 0, unticked: 0 },
      }),
    ).rejects.toMatchObject({ key: 'err.imageMissing' });
    expect((await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM banks'))[0]!.n).toBe(0);
    expect((await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM activity_log'))[0]!.n).toBe(before);
  });

  it('exports a bank that imports back identically, pictures and objective codes included', async () => {
    const objective = await makeObjective();
    const { info } = await putMedia(db, { bytes: PNG, width: 1, height: 1 });
    const bankId = await createBank(db, { name: 'Analyse' });
    const original = { stemHtml: `<p>Soit <span data-type="inline-math" data-latex="x^2"></span></p><img data-media="${info.sha256}" alt="g">`, points: 2, difficulty: 'HARD' as const, payload: { type: 'SHORT_ANSWER' as const }, rubric: [{ id: 'c1', description: 'Calcule', points: 2 }], modelAnswer: '2x', objectiveIds: [objective] };
    await saveQuestion(db, { bankId, question: original });

    const { file, count } = await exportBankFile(db, bankId, 'fr');
    expect(count).toBe(1);
    const text = JSON.stringify(file);
    const parsed = parseQuestionFile(text);
    if (!parsed.ok) throw new Error('parse');
    expect(Object.keys(parsed.file.images)).toEqual([info.sha256]);
    const { items } = await convertAll(text, { [info.sha256]: info.sha256 });
    expect(items[0]!.question).toEqual(original);
  });
  it('adds a list of questions to the bank that is open, after the ones already there', async () => {
    const bankId = await createBank(db, { name: 'Analyse' });
    await saveQuestion(db, { bankId, question: { stemHtml: '<p>Déjà là</p>', points: 1, difficulty: 'MEDIUM', payload: { type: 'ESSAY' }, objectiveIds: [] } });
    // the file names another bank: the open bank still wins (bank: { id })
    const { items } = await convertAll('{"bank":"Autre","questions":[{"type":"truefalse","text":"Nouvelle 1","answer":true},{"type":"essay","text":"Nouvelle 2"}]}', {});
    const r = await importQuestionFile(db, { bank: { id: bankId }, questions: items.map((i) => i.question!), source: { name: 'liste.json', sha256: '1'.repeat(64) }, skipped: { errors: 0, duplicates: 0, unticked: 0 } });
    expect(r).toMatchObject({ bankId, createdBanks: [] });
    expect((await listQuestions(db, { bankId })).items).toHaveLength(3);
    expect((await db.select<{ n: number }>('SELECT COUNT(*) AS n FROM banks'))[0]!.n).toBe(1);
  });

  it('exports every bank in one file and an import recreates the same banks', async () => {
    const a = await createBank(db, { name: 'Algèbre' });
    const b = await createBank(db, { name: 'Géométrie' });
    await saveQuestion(db, { bankId: a, question: { stemHtml: '<p>A1</p>', points: 1, difficulty: 'MEDIUM', payload: { type: 'ESSAY' }, objectiveIds: [] } });
    await saveQuestion(db, { bankId: b, question: { stemHtml: '<p>G1</p>', points: 2, difficulty: 'HARD', payload: { type: 'ESSAY' }, objectiveIds: [] } });
    const { file, banks, count, bankName } = await exportBankFile(db, null, 'fr');
    expect({ banks, count, bankName }).toEqual({ banks: 2, count: 2, bankName: null });

    // another teacher who already has "géométrie" (other letter case) but no "Algèbre"
    driver.close();
    driver = new NodeSqliteDriver();
    await migrate(driver);
    db = new Store(driver);
    const theirs = await createBank(db, { name: 'géométrie' });
    const { items } = await convertAll(JSON.stringify(file), {});
    expect(items.map((i) => i.bank)).toEqual(['Algèbre', 'Géométrie']);
    const r = await importQuestionFile(db, { bank: { name: 'Divers' }, bankNames: items.map((i) => i.bank), questions: items.map((i) => i.question!), source: { name: 'banques.json', sha256: '2'.repeat(64) }, skipped: { errors: 0, duplicates: 0, unticked: 0 } });
    expect(r.createdBanks).toEqual(['Algèbre']); // "Divers" is not needed, "géométrie" is reused
    expect((await listQuestions(db, { bankId: theirs })).items.map((q) => q.snippet)).toEqual(['G1']);
    expect(await db.verifyLog()).toMatchObject({ ok: true });
  });
});

// ── Kit files: curriculum, keys, several exams of one series ─────────────────────────────────

const KIT = readFileSync(join(import.meta.dirname, '../../../core/src/exchange/fixtures/kit-pack.json'), 'utf8');
const count = async (table: string) => Number((await db.select<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))[0]!.n);

/** What the import screen does with a file: plan the curriculum, check the questions, resolve the exams. */
async function prepareKit(text: string) {
  const parsed = parseQuestionFile(text);
  if (!parsed.ok) throw new Error('parse');
  const f = parsed.file;
  const plan = planCurriculum(await listCurriculumNodes(db), f.curriculum, () => newId());
  const codes = await objectiveCodeIndex(db);
  for (const c of f.curriculum) if (c.kind === 'objective') codes.set(c.code.toLowerCase(), plan.codeToId.get(c.code.toLowerCase())!);
  const ctx: ConvertContext = { lang: 'fr', image: () => null, objective: (c) => codes.get(c.toLowerCase()) ?? null, sanitize: (h) => h };
  const items = f.questions.map((q, i) => convertItem(q, i + 1, ctx));
  markDuplicateKeys(items);
  const index = await questionDedupIndex(db);
  const first = new Map<string, number>();
  const rows: RowDecision[] = items.map((it, i) => {
    if (!it.question) return { included: false, inBank: null, repeatOf: null };
    const key = questionDedupKey(it.question.stemHtml, it.question.payload);
    const inBank = index.get(key) ?? null;
    const repeatOf = !inBank ? (first.get(key) ?? null) : null;
    if (!inBank && repeatOf === null) first.set(key, i + 1);
    return { included: !inBank && repeatOf === null, inBank, repeatOf };
  });
  const exams = f.exams.map((e) => {
    const { positions, problems } = examPositions(e, items);
    const refs = examRefs(positions, rows);
    return { exam: { title: e.title, durationMin: e.durationMin, lang: 'fr' as const, series: e.series, items: refs.items }, problems, excluded: refs.excluded };
  });
  return { f, plan, items, rows, questions: items.filter((_, i) => rows[i]!.included).map((it) => it.question!), exams };
}

const importKit = (k: Awaited<ReturnType<typeof prepareKit>>) =>
  importQuestionFile(db, {
    bank: { name: k.f.bank! },
    questions: k.questions,
    exams: k.exams.map((e) => e.exam),
    curriculum: { create: k.plan.create, rename: k.plan.rename },
    source: { name: 'kit-pack.json', sha256: sha256Hex(KIT) },
    skipped: { errors: 0, duplicates: k.rows.filter((r) => !r.included).length, unticked: 0 },
  });

describe('kit files', () => {
  it('imports curriculum, questions and two exams of a series in one transaction', async () => {
    const before = await count('activity_log');
    const k = await prepareKit(KIT);
    expect(k.items.flatMap((i) => i.issues)).toEqual([]); // no error, no unknown objective
    expect(k.exams.map((e) => [e.problems, e.excluded])).toEqual([[[], []], [[], []]]);
    const r = await importKit(k);

    expect(r.curriculum).toEqual({ created: 5, renamed: 0 });
    expect(await count('curriculum_nodes')).toBe(5);
    expect(r.questionIds).toHaveLength(6);
    expect(r.examIds).toHaveLength(2);
    const o1 = flattenObjectives(await listCurriculum(db)).find((o) => o.code === '3A-U2-P04.O1')!;
    expect(o1.path).toBe("Physique-Chimie 3APIC › Électricité › La loi d'Ohm");
    expect((await getQuestion(db, r.questionIds[1]!))!.question.objectiveIds).toEqual([o1.id]);

    const [a, b] = await Promise.all(r.examIds.map((id) => getExam(db, id)));
    expect([a!.title, a!.config.series, a!.config.durationMin]).toEqual(["Test 3A – Loi d'Ohm – Sujet A", '3A-MOW-TEST', 30]);
    expect(b!.config.series).toBe('3A-MOW-TEST');
    // points from the file; an override only where they differ from the question's own points
    expect(a!.items.map((i) => [i.points, i.pointsOverride])).toEqual([[1, null], [1, null], [3, 3], [3, null]]);
    expect(b!.items.map((i) => i.questionId)).toEqual([r.questionIds[2], r.questionIds[1], r.questionIds[4], r.questionIds[5]]);
    expect((await listExams(db)).map((e) => e.series)).toEqual(['3A-MOW-TEST', '3A-MOW-TEST']);

    const log = (await db.readLog(before + 1)).map((e) => e.kind);
    expect(log.filter((k) => k === 'curriculum.node_created')).toHaveLength(5);
    expect(log.filter((k) => k === 'exam.created')).toHaveLength(2);
    expect(log.at(-1)).toBe('questions.imported');
    expect((await db.readLog(before + 1)).find((e) => e.kind === 'curriculum.node_created')!.payload).toMatchObject({ code: '3APIC', fromFile: 'kit-pack.json' });
    expect(await db.verifyLog()).toMatchObject({ ok: true });

    // the series stays on the draft: a published snapshot (and its hash) does not carry it
    const v = await publishExam(db, a!.id);
    const stored = (await getExamVersion(db, v.id))!;
    expect('series' in stored.snapshot).toBe(false);
    expect(stored.snapshot.items.map((i) => i.points)).toEqual([1, 1, 3, 3]);
  });

  it('importing the same file again creates nothing new', async () => {
    await importKit(await prepareKit(KIT));
    const counts = await Promise.all(['curriculum_nodes', 'questions', 'exams', 'exam_items', 'banks'].map(count));
    const again = await prepareKit(KIT);
    expect(again.plan.create).toEqual([]);
    expect(again.plan.conflicts).toEqual([]);
    expect(again.questions).toEqual([]);
    expect(again.exams.every((e) => e.exam.items.every((i) => i.kind === 'existing'))).toBe(true);
    const r = await importKit(again);
    expect(r).toMatchObject({ questionIds: [], examIds: [], examId: null, createdBanks: [], curriculum: { created: 0, renamed: 0 } });
    expect(r.skippedExams.map((e) => e.series)).toEqual(['3A-MOW-TEST', '3A-MOW-TEST']);
    expect(await Promise.all(['curriculum_nodes', 'questions', 'exams', 'exam_items', 'banks'].map(count))).toEqual(counts);
    expect(await db.verifyLog()).toMatchObject({ ok: true });
  });

  it('renames curriculum titles only when asked', async () => {
    await importKit(await prepareKit(KIT));
    const renamed = await prepareKit(KIT.replace('"title": "Électricité"', '"title": "Électricité (U2)"'));
    expect(renamed.plan.rename).toMatchObject([{ code: '3A-U2', from: 'Électricité', to: 'Électricité (U2)' }]);
    const r = await importQuestionFile(db, { bank: { name: 'x' }, questions: [], curriculum: renamed.plan, source: { name: 'k.json', sha256: '3'.repeat(64) }, skipped: { errors: 0, duplicates: 0, unticked: 0 } });
    expect(r.curriculum).toEqual({ created: 0, renamed: 1 });
    expect((await listCurriculumNodes(db)).find((n) => n.code === '3A-U2')!.title).toBe('Électricité (U2)');
    expect((await db.readLog()).at(-2)).toMatchObject({ kind: 'curriculum.node_updated', payload: { from: { title: 'Électricité' }, to: { title: 'Électricité (U2)' }, fromFile: 'k.json' } });
  });

  it('a bad reference or a curriculum conflict rolls everything back', async () => {
    const k = await prepareKit(KIT);
    const length = (await db.status()).length;
    const broken = { ...k, exams: [k.exams[0]!, { ...k.exams[1]!, exam: { ...k.exams[1]!.exam, items: [...k.exams[1]!.exam.items, { kind: 'new' as const, index: 99, pointsOverride: null }] } }] };
    await expect(importKit(broken)).rejects.toMatchObject({ key: 'import.err.examReference' });
    expect(await Promise.all(['curriculum_nodes', 'questions', 'exams', 'banks'].map(count))).toEqual([0, 0, 0, 0]);
    expect((await db.status()).length).toBe(length);

    // someone adds "3APIC" by hand after the file was checked: the planned node now clashes
    await createNode(db, { parentId: null, kind: 'subject', title: 'PC', code: '3apic' });
    const length2 = (await db.status()).length;
    await expect(importKit(k)).rejects.toMatchObject({ key: 'import.err.curriculum' });
    expect(await Promise.all(['curriculum_nodes', 'questions', 'exams'].map(count))).toEqual([1, 0, 0]);
    expect((await db.status()).length).toBe(length2);
    expect(await db.verifyLog()).toMatchObject({ ok: true });
  });
});
