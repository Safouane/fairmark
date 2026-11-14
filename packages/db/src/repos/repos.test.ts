import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../migrate.ts';
import { NodeSqliteDriver } from '../node-driver.ts';
import { Store } from '../store.ts';
import { createBank, deleteBank, listBanks, renameBank, restoreBank } from './banks.ts';
import { createNode, deleteNode, flattenObjectives, listCurriculum, moveNode, updateNode } from './curriculum.ts';
import { countQuestions, deleteQuestion, duplicateQuestion, getQuestion, listQuestions, restoreQuestion, saveQuestion } from './questions.ts';
import { importRoster, listClasses, listStudents, schoolYearOf } from './roster.ts';

let driver: NodeSqliteDriver;
let db: Store;

beforeEach(async () => {
  driver = new NodeSqliteDriver();
  await migrate(driver);
  db = new Store(driver);
});
afterEach(() => driver.close());

const mcq = (stem: string) => ({
  stemHtml: `<p>${stem}</p>`,
  points: 2,
  difficulty: 'MEDIUM' as const,
  objectiveIds: [],
  payload: {
    type: 'MCQ_SINGLE' as const,
    options: [
      { id: 'a', html: '4', correct: true },
      { id: 'b', html: '5', correct: false },
    ],
  },
});

describe('banks', () => {
  it('create, rename, count, delete and restore', async () => {
    const id = await createBank(db, { name: '  Analyse   TC ' });
    await saveQuestion(db, { bankId: id, question: mcq('2 + 2 ?') });
    await renameBank(db, id, 'Analyse — TC');
    expect(await listBanks(db)).toMatchObject([{ id, name: 'Analyse — TC', questionCount: 1 }]);
    await deleteBank(db, id);
    expect(await listBanks(db)).toEqual([]);
    expect(await countQuestions(db)).toBe(0);
    await restoreBank(db, id);
    expect(await countQuestions(db)).toBe(1);
    await expect(createBank(db, { name: '   ' })).rejects.toThrow(/name/);
    const kinds = (await db.readLog()).map((e) => e.kind);
    expect(kinds).toEqual(['bank.created', 'question.created', 'bank.renamed', 'bank.deleted', 'bank.restored']);
  });
});

describe('questions', () => {
  it('round-trips every question type through save and get', async () => {
    const bankId = await createBank(db, { name: 'Tous types' });
    const node = await createNode(db, { parentId: null, kind: 'subject', title: 'Maths' });
    const unit = await createNode(db, { parentId: node, kind: 'unit', title: 'Fonctions' });
    const obj = await createNode(db, { parentId: unit, kind: 'objective', title: 'Dériver', code: 'F.2' });
    const samples = [
      mcq('Single'),
      { ...mcq('Multi'), payload: { type: 'MCQ_MULTI', options: [{ id: 'a', html: 'x', correct: true }, { id: 'b', html: 'y', correct: true }, { id: 'c', html: 'z', correct: false }] } },
      { ...mcq('TF'), payload: { type: 'TRUE_FALSE', options: [{ id: 't', html: 'Vrai', correct: true }, { id: 'f', html: 'Faux', correct: false }] } },
      { ...mcq('Match'), payload: { type: 'MATCHING', pairs: [{ id: 'p1', leftHtml: 'Maroc', rightHtml: 'Rabat' }, { id: 'p2', leftHtml: 'France', rightHtml: 'Paris' }] } },
      {
        ...mcq(''),
        stemHtml: '<p>Le <x-blank data-id="b1"></x-blank> dort.</p>',
        payload: { type: 'BLANKS', mode: 'wordbank', distractors: ['chien'], blanks: [{ id: 'b1', accept: ['chat'], caseSensitive: false, ignoreArabicDiacritics: false }] },
      },
      { ...mcq('Short'), payload: { type: 'SHORT_ANSWER' }, modelAnswer: 'La fonction est croissante.', rubric: [{ id: 'c1', description: 'Sens de variation', points: 2 }] },
      { ...mcq('Essay'), payload: { type: 'ESSAY' } },
      { ...mcq('Code'), payload: { type: 'CODE', language: 'python' }, objectiveIds: [obj] },
    ];
    for (const s of samples) {
      const { id, revision, created } = await saveQuestion(db, { bankId, question: s as never });
      expect([revision, created]).toEqual([1, true]);
      const back = await getQuestion(db, id);
      expect(back?.question).toMatchObject({ ...s, id });
    }
    expect(await countQuestions(db)).toBe(samples.length);
    expect(await countQuestions(db, { objectiveId: obj })).toBe(1);
  });

  it('bumps the revision on update and logs content hashes, not content', async () => {
    const bankId = await createBank(db, { name: 'B' });
    const { id } = await saveQuestion(db, { bankId, question: mcq('v1') });
    const second = await saveQuestion(db, { bankId, question: { ...mcq('v2'), id } });
    expect(second).toMatchObject({ id, revision: 2, created: false });
    const log = await db.readLog();
    const last = log.at(-1)!;
    expect(last.kind).toBe('question.updated');
    expect(last.payload).toMatchObject({ revision: 2, type: 'MCQ_SINGLE' });
    expect(String(last.payload.contentSha256)).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(log)).not.toContain('v2');
  });

  it('rejects invalid questions with readable messages and writes nothing', async () => {
    const bankId = await createBank(db, { name: 'B' });
    const bad = { ...mcq('x'), payload: { type: 'MCQ_SINGLE', options: [{ id: 'a', html: 'x', correct: false }, { id: 'b', html: 'y', correct: false }] } };
    await expect(saveQuestion(db, { bankId, question: bad as never })).rejects.toThrow(/Exactly one option/);
    await expect(saveQuestion(db, { bankId, question: { ...mcq(''), stemHtml: '<p> </p>' } })).rejects.toThrow(/empty/);
    await expect(saveQuestion(db, { bankId: 'nope', question: mcq('x') })).rejects.toThrow(/Bank not found/);
    expect(await countQuestions(db)).toBe(0);
  });

  it('searches accent-insensitively by prefix, including math source and Arabic', async () => {
    const bankId = await createBank(db, { name: 'B' });
    await saveQuestion(db, { bankId, question: { ...mcq(''), stemHtml: '<p>Résoudre l’équation <span data-type="inline-math" data-latex="x^2=4"></span></p>' } });
    await saveQuestion(db, { bankId, question: mcq('حدد مجموعة تعريف الدالة') });
    await saveQuestion(db, { bankId, question: mcq('Calculer une intégrale') });
    expect((await listQuestions(db, { search: 'equa resou' })).items).toHaveLength(1);
    expect((await listQuestions(db, { search: 'x^2' })).items).toHaveLength(1);
    expect((await listQuestions(db, { search: 'الدال' })).items).toHaveLength(1);
    expect((await listQuestions(db, { search: '"); DROP TABLE questions; --' })).items).toHaveLength(0);
  });

  it('paginates newest first without gaps or duplicates', async () => {
    const bankId = await createBank(db, { name: 'B' });
    const ids: string[] = [];
    for (let i = 0; i < 23; i++) ids.push((await saveQuestion(db, { bankId, question: mcq(`Q${i}`) })).id);
    const seen: string[] = [];
    let after: string | null = null;
    do {
      const page = await listQuestions(db, {}, { after, limit: 10 });
      seen.push(...page.items.map((q) => q.id));
      after = page.next;
    } while (after);
    expect(seen).toEqual([...ids].reverse());
  });

  it('deletes softly, restores, and duplicates as a new question', async () => {
    const bankId = await createBank(db, { name: 'B' });
    const { id } = await saveQuestion(db, { bankId, question: mcq('Original') });
    await deleteQuestion(db, id);
    expect(await getQuestion(db, id)).toBeNull();
    await restoreQuestion(db, id);
    const copy = await duplicateQuestion(db, id);
    expect(copy).not.toBe(id);
    expect((await getQuestion(db, copy))?.question.stemHtml).toBe('<p>Original</p>');
    expect(await countQuestions(db)).toBe(2);
  });
});

describe('curriculum', () => {
  it('builds a tree, enforces hierarchy, reorders and protects used nodes', async () => {
    const s = await createNode(db, { parentId: null, kind: 'subject', title: 'Mathématiques' });
    const u1 = await createNode(db, { parentId: s, kind: 'unit', title: 'Analyse' });
    const u2 = await createNode(db, { parentId: s, kind: 'unit', title: 'Algèbre' });
    const l = await createNode(db, { parentId: u1, kind: 'lesson', title: 'Dérivation' });
    const o = await createNode(db, { parentId: l, kind: 'objective', title: 'Calculer une dérivée', code: 'AN.3.1' });
    await expect(createNode(db, { parentId: null, kind: 'lesson', title: 'x' })).rejects.toThrow(/cannot be placed/);
    await moveNode(db, u2, 'up');
    await updateNode(db, o, { title: 'Calculer la dérivée d’une fonction', code: 'AN.3.1' });
    const tree = await listCurriculum(db);
    expect(tree[0]!.children.map((c) => c.title)).toEqual(['Algèbre', 'Analyse']);
    expect(flattenObjectives(tree)).toEqual([{ id: o, code: 'AN.3.1', title: 'Calculer la dérivée d’une fonction', path: 'Mathématiques › Analyse › Dérivation' }]);

    const bankId = await createBank(db, { name: 'B' });
    await saveQuestion(db, { bankId, question: { ...mcq('Q'), objectiveIds: [o] } });
    await expect(deleteNode(db, o)).rejects.toThrow(/used/);
    await expect(deleteNode(db, l)).rejects.toThrow(/children/);
    await deleteNode(db, u2);
    expect((await listCurriculum(db))[0]!.children).toHaveLength(1);
  });
});

describe('roster', () => {
  it('computes the Moroccan school year', () => {
    expect(schoolYearOf(new Date('2026-11-14'))).toBe('2026-2027');
    expect(schoolYearOf(new Date('2027-03-01'))).toBe('2026-2027');
  });

  it('imports, then re-imports idempotently and applies changes', async () => {
    const first = await importRoster(db, {
      schoolYear: '2026-2027',
      source: 'export_massar.xlsx',
      classes: [
        { name: 'TC-3', students: [{ orderNumber: 1, massarCode: 'J130012345', lastName: 'El Amrani', firstName: 'Yasmine' }, { orderNumber: 2, massarCode: null, lastName: 'Benali', firstName: 'Omar' }] },
        { name: 'TC-3', students: [{ orderNumber: 3, massarCode: null, lastName: 'Tazi', firstName: 'Salma' }] },
      ],
    });
    expect(first).toEqual({ classesCreated: 1, studentsAdded: 3, studentsUpdated: 0, studentsUnchanged: 0 });

    const again = await importRoster(db, {
      schoolYear: '2026-2027',
      classes: [
        { name: 'TC-3', students: [{ orderNumber: 1, massarCode: 'J130012345', lastName: 'El Amrani', firstName: 'Yasmine' }, { orderNumber: 5, massarCode: null, lastName: 'BENALI', firstName: 'omar' }] },
      ],
    });
    expect(again).toEqual({ classesCreated: 0, studentsAdded: 0, studentsUpdated: 1, studentsUnchanged: 1 });

    const [cls] = await listClasses(db, '2026-2027');
    expect(cls).toMatchObject({ name: 'TC-3', studentCount: 3 });
    const students = await listStudents(db, cls!.id);
    expect(students.map((s) => [s.orderNumber, s.lastName])).toEqual([[1, 'El Amrani'], [3, 'Tazi'], [5, 'BENALI']]);
    expect((await db.readLog()).filter((e) => e.kind === 'roster.imported')).toHaveLength(2);
  });

  it('moves a student to a new class when the Massar code matches', async () => {
    const s = { orderNumber: 1, massarCode: 'J130012345', lastName: 'A', firstName: 'B' };
    await importRoster(db, { schoolYear: '2026-2027', classes: [{ name: 'TC-1', students: [s] }] });
    await importRoster(db, { schoolYear: '2026-2027', classes: [{ name: 'TC-2', students: [s] }] });
    const classes = await listClasses(db);
    expect(classes.map((c) => [c.name, c.studentCount])).toEqual([['TC-1', 0], ['TC-2', 1]]);
  });
});
