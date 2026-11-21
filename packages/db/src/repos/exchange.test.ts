import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { convertItem, parseQuestionFile, type ConvertContext } from '@fairmark/core/exchange';
import { migrate } from '../migrate.ts';
import { NodeSqliteDriver } from '../node-driver.ts';
import { Store } from '../store.ts';
import { createBank } from './banks.ts';
import { createNode } from './curriculum.ts';
import { getExam, publishExam } from './exams.ts';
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
