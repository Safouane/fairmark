import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gradeSubmission } from '@fairmark/core/grading';
import { sha256Hex } from '@fairmark/core/log';
import { readV1Dump, type V1Dump } from '@fairmark/core/v1';
import { migrate } from '../migrate.ts';
import { NodeSqliteDriver } from '../node-driver.ts';
import { Store } from '../store.ts';
import { getExam, getExamVersion, listExams } from './exams.ts';
import { putMedia } from './media.ts';
import { listQuestions } from './questions.ts';
import { listClasses, listStudents } from './roster.ts';
import { getSubmission, listResults } from './submissions.ts';
import { importV1, V1_UNLISTED_CLASS } from './v1import.ts';

/** A real v1 database, built with v1's own code by tools/v1-fixture/make_v1_fixture.py. */
const FIXTURE = join(import.meta.dirname, '../../test-fixtures/v1');
const expected = JSON.parse(readFileSync(join(FIXTURE, 'expected.json'), 'utf8')) as { results: Record<string, number>; questions: number; students: number };

let driver: NodeSqliteDriver;
let db: Store;
let dump: V1Dump;
let fileSha: string;

async function images(): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  for (const q of dump.questions) {
    if (!q.image) continue;
    const bytes = new Uint8Array(readFileSync(join(FIXTURE, 'media', q.image)));
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    const { info } = await putMedia(db, { bytes, width: view.getUint32(16), height: view.getUint32(20) }); // PNG header
    map.set(q.image, info.sha256);
  }
  return map;
}

beforeEach(async () => {
  driver = new NodeSqliteDriver();
  await migrate(driver);
  db = new Store(driver);
  const file = join(FIXTURE, 'db.sqlite3');
  fileSha = sha256Hex(new Uint8Array(readFileSync(file)));
  const v1 = new DatabaseSync(file, { readOnly: true });
  dump = await readV1Dump(async (sql) => v1.prepare(sql).all() as Record<string, unknown>[]);
  v1.close();
});
afterEach(() => driver.close());

describe('import from ExamForger v1', () => {
  it('reads a real v1 database', () => {
    expect(dump.questions).toHaveLength(expected.questions);
    expect(dump.students).toHaveLength(expected.students);
    expect(dump.results).toHaveLength(Object.keys(expected.results).length);
  });

  it('round-trips a real v1 database with every grade unchanged', async () => {
    const report = await importV1(db, { dump, sourceSha256: fileSha, media: await images(), schoolYear: '2026-2027' });
    expect(report).toMatchObject({ banks: 2, questions: 7, missingImages: 0, exams: 2, versions: 1, submissions: 4, aiGrades: 2, teacherChanges: 1, mismatches: [] });
    expect(report.skipped).toEqual([expect.objectContaining({ reason: 'no_correct_option', text: 'Question sans bonne réponse' })]);
    expect(report.unlistedStudents).toEqual(['Inconnu Total']);

    // questions: math, blanks and the image converted
    const qs = (await listQuestions(db, {}, { limit: 50 })).items;
    expect(qs.map((q) => q.type).sort()).toEqual(['BLANKS', 'ESSAY', 'MATCHING', 'MCQ_MULTI', 'MCQ_SINGLE', 'SHORT_ANSWER', 'TRUE_FALSE']);
    const exam = (await listExams(db)).find((e) => e.title.startsWith('Contrôle 1'))!;
    const detail = (await getExam(db, exam.id))!;
    expect(detail.config).toMatchObject({ mode: 'HYBRID', durationMin: 55, settings: { pairMode: true, view: 'scroll' } });
    const snap = (await getExamVersion(db, detail.versions[0]!.id))!.snapshot;
    expect(snap.items.map((i) => i.payload.type)).toEqual(['MCQ_MULTI', 'MCQ_SINGLE', 'TRUE_FALSE', 'MATCHING', 'BLANKS', 'SHORT_ANSWER', 'ESSAY']); // v1 order kept
    const short = snap.items.find((i) => i.payload.type === 'SHORT_ANSWER')!;
    expect(short.stemHtml).toContain('data-type="block-math" data-latex="f(x)=x^2-3x+2"');
    expect(short.stemHtml).toMatch(/<img data-media="[0-9a-f]{64}"/);
    expect(snap.items.find((i) => i.payload.type === 'BLANKS')!.stemHtml).toContain('<x-blank data-id="b3"></x-blank>');

    // grades: every result has exactly v1's score
    const rows = await listResults(db, exam.id);
    const byName = Object.fromEntries(rows.flatMap((r) => r.students.map((s) => [`${s.lastName} ${s.firstName}`, r])));
    for (const [v1Name, score] of Object.entries(expected.results)) {
      const name = v1Name.replace(/\s*\(.*\)$/, '');
      const sub = (await getSubmission(db, byName[name]!.submissionId))!;
      expect(sub.answers.reduce((s, a) => s + a.finalPoints, 0), name).toBeCloseTo(score, 2);
    }
    // the pair is one submission for two students; the teacher's v1 change stays a reasoned change
    expect(byName['Benali Omar']!.submissionId).toBe(byName['Tazi Salma']!.submissionId);
    const alaoui = (await getSubmission(db, byName['Alaoui Nadia']!.submissionId))!;
    expect(alaoui.answers.find((a) => a.overridePoints !== null)).toMatchObject({ overridePoints: 4, overrideReason: 'Note ajustée dans ExamForger v1', status: 'reviewed' });
    expect(alaoui.answers.find((a) => a.aiPoints !== null)).toMatchObject({ aiPoints: 2, status: 'graded' });

    // Fairmark's own engine agrees on the closed questions of a clean answer sheet
    const fresh = gradeSubmission(snap, Object.fromEntries(alaoui.answers.filter((a) => a.response !== undefined).map((a) => [String(a.pos), a.response])) as never);
    for (const it of fresh.items.filter((i) => i.status === 'graded')) expect(it.points).toBe(alaoui.answers.find((a) => a.pos === it.pos)!.autoPoints);

    // roster and the unlisted student
    const classes = (await listClasses(db)).map((c) => c.name).sort();
    expect(classes).toEqual([V1_UNLISTED_CLASS, 'TC-3', 'TC-4']);
    const tc3 = await listStudents(db, (await listClasses(db)).find((c) => c.name === 'TC-3')!.id);
    expect(tc3.map((s) => [s.orderNumber, s.lastName, s.firstName])).toContainEqual([4, 'EL AMRANI', 'Yasmine']);

    // once only, and logged with the source file's hash
    await expect(importV1(db, { dump, sourceSha256: fileSha, media: new Map(), schoolYear: '2026-2027' })).rejects.toMatchObject({ code: 'duplicate' });
    const ev = (await db.readLog()).find((e) => e.kind === 'v1.imported')!;
    expect(ev.evidence).toEqual([fileSha]);
    expect((await db.verifyLog()).ok).toBe(true);
  });

  it('reports a missing image instead of failing', async () => {
    const report = await importV1(db, { dump, sourceSha256: 'x'.repeat(64), media: new Map(), schoolYear: '2026-2027' });
    expect(report.missingImages).toBe(1);
    expect(report.mismatches).toEqual([]);
  });
});
