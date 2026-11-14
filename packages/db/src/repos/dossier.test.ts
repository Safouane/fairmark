import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildDossierFiles, hashCode, LOG_FILE, verifyDossier } from '@fairmark/core/dossier';
import { sealSubmission } from '@fairmark/core/exam';
import { SUBMISSION_FORMAT } from '@fairmark/core/schema';
import { migrate } from '../migrate.ts';
import { NodeSqliteDriver } from '../node-driver.ts';
import { seedDemoCurriculum, seedDemoPlanning } from '../seed.ts';
import { Store } from '../store.ts';
import { createBank } from './banks.ts';
import { dossierData, ensureSigningKey, evidenceFiles, listAnchors, recordAnchor, writeCheckpoint, type KeyStore } from './dossier.ts';
import { createExam, getExamVersion, publishExam, setExamItems } from './exams.ts';
import { saveQuestion } from './questions.ts';
import { listClasses, listStudents } from './roster.ts';
import { getSubmission, importSubmissions, overrideAnswer } from './submissions.ts';

let driver: NodeSqliteDriver;
let db: Store;
let vault: string | null;
const keys: KeyStore = { get: async () => vault, set: async (s) => void (vault = s) };

beforeEach(async () => {
  driver = new NodeSqliteDriver();
  await migrate(driver);
  db = new Store(driver);
  vault = null;
  await db.ensureInitialized({ app: 'fairmark' });
});
afterEach(() => driver.close());

describe('signing key and checkpoints', () => {
  it('creates the key once, commits its public key to the log, and logs a new key on a new PC', async () => {
    const k1 = await ensureSigningKey(db, keys);
    expect(await ensureSigningKey(db, keys)).toEqual(k1);
    vault = null; // database copied to a PC without the key
    const k2 = await ensureSigningKey(db, keys);
    expect(k2.publicKeyHex).not.toBe(k1.publicKeyHex);
    const created = (await db.readLog()).filter((e) => e.kind === 'key.created');
    expect(created.map((e) => e.payload.fingerprint)).toEqual([k1.fingerprint, k2.fingerprint]);
    expect(created[1]!.payload.previousFingerprint).toBe(k1.fingerprint);
  });

  it('signs one daily checkpoint, and one at every export', async () => {
    const k = await ensureSigningKey(db, keys);
    expect(await writeCheckpoint(db, k.secretKeyHex, 'daily')).not.toBeNull();
    expect(await writeCheckpoint(db, k.secretKeyHex, 'daily')).toBeNull(); // nothing new
    await db.setMeta('x', '1'); // meta writes are not logged…
    await db.write((tx) => tx.log({ kind: 'test.event', entity: null, payload: {}, evidence: [] }));
    expect(await writeCheckpoint(db, k.secretKeyHex, 'daily')).toBeNull(); // …and one per day is enough
    expect(await writeCheckpoint(db, k.secretKeyHex, 'export')).not.toBeNull();
    expect((await listAnchors(db)).map((a) => a.kind)).toEqual(['checkpoint', 'checkpoint']);
  });

  it('records an anchor only for a code of this log', async () => {
    const [genesis] = await db.readLog();
    const seq = await recordAnchor(db, `2026-11-14 · ${hashCode(genesis!.hash).toLowerCase()}`, 'inspection', 'Visite de M. l’inspecteur');
    expect(seq).toBe(1);
    expect((await listAnchors(db))[0]).toMatchObject({ kind: 'inspection', targetSeq: 1, note: 'Visite de M. l’inspecteur' });
    await expect(recordAnchor(db, 'ZZZZ-ZZZZ-ZZ', 'paper')).rejects.toMatchObject({ code: 'not_found' });
    await expect(recordAnchor(db, 'abc', 'paper')).rejects.toMatchObject({ code: 'invalid' });
  });
});

describe('dossier', () => {
  it('gathers the period and builds a dossier that verifies, with answer files as evidence', async () => {
    await seedDemoCurriculum(db);
    await seedDemoPlanning(db, '2026-11-14');
    const cls = (await listClasses(db))[0]!;
    const students = await listStudents(db, cls.id);
    const bank = await createBank(db, { name: 'M' });
    const q = (await saveQuestion(db, { bankId: bank, question: { points: 2, difficulty: 'EASY', objectiveIds: [], stemHtml: '<p>?</p>', payload: { type: 'MCQ_SINGLE', options: [{ id: 'a', html: 'A', correct: true }, { id: 'b', html: 'B', correct: false }] } } })).id;
    const e = await createExam(db, { title: 'Contrôle 1' });
    await setExamItems(db, e, [{ questionId: q }]);
    const v = (await getExamVersion(db, (await publishExam(db, e)).id))!;
    const files = students.slice(0, 3).map((s, i) => ({
      name: `${i}.json`,
      text: JSON.stringify(
        sealSubmission({ format: SUBMISSION_FORMAT, examVersionId: v.snapshot.examVersionId, snapshotSha256: v.sha256, students: [s.id], startedAt: '2026-11-10T08:00:00Z', submittedAt: '2026-11-10T08:30:00Z', durationS: 1800, device: 'PC', answers: { '1': i ? 'a' : 'b' } as never, events: [] }),
      ),
    }));
    await importSubmissions(db, files);
    const sub = (await db.select<{ id: string }>('SELECT id FROM submissions LIMIT 1'))[0]!;
    await overrideAnswer(db, (await getSubmission(db, sub.id))!.answers[0]!.id, 1, 'Raisonnement juste');

    const today = new Date().toISOString().slice(0, 10);
    const data = await dossierData(db, { from: '2026-09-01', to: today, classIds: [cls.id] });
    expect(data.classes.map((c) => c.name)).toEqual(['TC-3 (démo)']);
    expect(data.sessions.filter((s) => s.status === 'delivered').length).toBeGreaterThan(10);
    expect(data.assessments).toEqual([expect.objectContaining({ examTitle: 'Contrôle 1', submissions: 3 })]);
    expect(data.overrides).toEqual([expect.objectContaining({ examTitle: 'Contrôle 1', to: 1, reason: 'Raisonnement juste' })]);
    expect(data.integrity.verdict.ok).toBe(true);

    const k = await ensureSigningKey(db, keys);
    await writeCheckpoint(db, k.secretKeyHex, 'export');
    const log = await db.readLog();
    const evidence = await evidenceFiles(db, [...new Set(log.flatMap((x) => x.evidence))]);
    expect(evidence).toHaveLength(3);
    const bundle = buildDossierFiles({
      log,
      reportHtml: '<!doctype html><p>report</p>',
      verifierHtml: '<!doctype html><p>verify</p>',
      evidence,
      scope: { from: '2026-09-01', to: today, classes: ['TC-3 (démo)'], lang: 'fr', pseudonymized: false },
      appVersion: 'test',
      secretKeyHex: k.secretKeyHex,
      publicKeyHex: k.publicKeyHex,
      generatedAt: new Date().toISOString(),
    });
    const verdict = verifyDossier(bundle);
    expect(verdict.checks.filter((c) => !c.ok)).toEqual([]);
    expect(verdict.evidence.checked).toBe(3);

    const b = bundle[LOG_FILE]!;
    b[100] = b[100]! ^ 1;
    expect(verifyDossier(bundle).ok).toBe(false);
  });
});
