import { describe, expect, it } from 'vitest';
import { nextEntry, type LogEntry, type LogEntryInput } from '../log/chain.ts';
import { sha256Hex } from '../log/hash.ts';
import { generateTeacherKey, keyFingerprint, signCheckpoint } from '../log/sign.ts';
import { hashCode, LOG_FILE, MANIFEST, parseJsonl, REPORT_FILE, signManifest, toJsonl, verifyDossier, type DossierFile } from './dossier.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const key = generateTeacherKey();

function buildLog(): LogEntry[] {
  const log: LogEntry[] = [];
  let t = Date.parse('2026-09-07T08:00:00Z');
  const add = (input: LogEntryInput) => log.push(nextEntry(log.at(-1) ?? null, input, { nowMs: (t += 60_000), tz: 'Africa/Casablanca' }));
  add({ kind: 'app.initialized', entity: null, payload: { app: 'fairmark' }, evidence: [] });
  add({ kind: 'key.created', entity: null, payload: { publicKey: key.publicKeyHex, fingerprint: keyFingerprint(key.publicKeyHex) }, evidence: [] });
  add({ kind: 'lesson.delivered', entity: 'lesson_session:1', payload: { className: 'TC-3', date: '2026-09-08', lessons: [{ title: 'Dérivation', done: false }] }, evidence: [] });
  add({ kind: 'submissions.imported', entity: null, payload: { counts: { imported: 1 } }, evidence: [sha256Hex('{"answers":{"1":"a"}}')] });
  const head = log.at(-1)!;
  add({ kind: 'checkpoint', entity: null, payload: { seq: head.seq, headHash: head.hash, signature: signCheckpoint(key.secretKeyHex, head.hash, head.seq) }, evidence: [] });
  add({ kind: 'anchor.recorded', entity: null, payload: { code: hashCode(head.hash), kind: 'inspection', seq: head.seq }, evidence: [] });
  return log;
}

function buildDossier(log = buildLog(), signer = key): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {
    [LOG_FILE]: enc(toJsonl(log)),
    [REPORT_FILE]: enc('<!doctype html><h1>Dossier</h1>'),
    [`evidence/${sha256Hex('{"answers":{"1":"a"}}')}.json`]: enc('{"answers":{"1":"a"}}'),
  };
  const list: DossierFile[] = Object.entries(files).map(([path, b]) => ({ path, sha256: sha256Hex(b), size: b.length }));
  const head = log.at(-1)!;
  const manifest = signManifest(signer.secretKeyHex, {
    format: 'fairmark.dossier/1',
    generatedAt: '2026-11-14T10:00:00Z',
    app: { name: 'Fairmark', version: '0.1.0' },
    scope: { from: '2026-09-01', to: '2026-11-14', classes: ['TC-3'], lang: 'fr', pseudonymized: false },
    publicKey: signer.publicKeyHex,
    fingerprint: keyFingerprint(signer.publicKeyHex),
    head: { seq: head.seq, hash: head.hash, code: hashCode(head.hash) },
    files: list,
  });
  return { ...files, [MANIFEST]: enc(JSON.stringify(manifest, null, 1)) };
}

/** Changes one byte. */
const flip = (b: Uint8Array, i: number) => void (b[i] = b[i]! ^ 1);

const failed = (files: Record<string, Uint8Array>) => verifyDossier(files).checks.filter((c) => !c.ok);

describe('dossier verification', () => {
  it('is green for an untouched dossier', () => {
    const v = verifyDossier(buildDossier());
    expect(v.checks.filter((c) => !c.ok)).toEqual([]);
    expect(v).toMatchObject({ ok: true, entries: 6, checkpoints: [{ seq: 5, ok: true }], anchors: [{ kind: 'inspection' }], evidence: { checked: 1, referencedNotIncluded: 0 } });
    expect(parseJsonl(new TextDecoder().decode(buildDossier()[LOG_FILE]!))).toHaveLength(6);
  });

  it('turns red on any changed byte, naming the file or entry', () => {
    // a lesson edited in the report
    const report = buildDossier();
    flip(report[REPORT_FILE]!, 20);
    expect(failed(report)).toEqual([expect.objectContaining({ id: 'files', reason: 'file_changed', path: REPORT_FILE })]);

    // the log edited and the manifest re-hashed to match: the chain still breaks, and the signature too
    const log = buildLog();
    (log[2]!.payload as { date: string }).date = '2026-09-09';
    const forged = buildDossier(log);
    expect(failed(forged).map((c) => [c.id, c.reason, c.seq])).toEqual([['chain', 'hash_mismatch', 3]]);

    // a byte of the log flipped after export
    const flipped = buildDossier();
    const at = new TextDecoder().decode(flipped[LOG_FILE]).indexOf('Dérivation');
    flipped[LOG_FILE]![at] = 'd'.charCodeAt(0);
    expect(failed(flipped).map((c) => c.id)).toContain('files');

    // an evidence file replaced
    const ev = buildDossier();
    const evPath = Object.keys(ev).find((p) => p.startsWith('evidence/'))!;
    ev[evPath] = enc('{"answers":{"1":"b"}}');
    expect(failed(ev)).toEqual([expect.objectContaining({ id: 'files', path: evPath }), expect.objectContaining({ id: 'evidence', path: evPath })]);
  });

  it('rejects removed or added files, a manifest signed with another key, and an entry deleted', () => {
    const missing = buildDossier();
    delete missing[REPORT_FILE];
    expect(failed(missing)[0]).toMatchObject({ id: 'files', reason: 'file_missing' });

    const added = buildDossier();
    added['notes.txt'] = enc('hello');
    expect(failed(added)[0]).toMatchObject({ id: 'files', reason: 'file_unlisted', path: 'notes.txt' });

    const other = generateTeacherKey();
    expect(failed(buildDossier(buildLog(), other)).map((c) => c.id)).toEqual(['key']); // valid signature, but not the key in the chain

    const tamperedSig = buildDossier();
    const m = JSON.parse(new TextDecoder().decode(tamperedSig[MANIFEST]));
    m.scope.classes = ['TC-3', 'TC-4'];
    tamperedSig[MANIFEST] = enc(JSON.stringify(m));
    expect(failed(tamperedSig).map((c) => c.id)).toEqual(['signature']);

    const log = buildLog();
    log.splice(2, 1); // a lesson removed from the history
    expect(failed(buildDossier(log)).map((c) => [c.id, c.reason])).toEqual([['chain', 'seq_gap']]);
  });

  it('checks every signed checkpoint', () => {
    const log = buildLog();
    const cp = log.find((e) => e.kind === 'checkpoint')!;
    // rebuild the chain from a forged checkpoint signature onward
    const forgedLog: LogEntry[] = [];
    let t = Date.parse('2026-09-07T08:00:00Z');
    for (const e of log) {
      const payload = e === cp ? { ...e.payload, signature: '00'.repeat(64) } : e.payload;
      forgedLog.push(nextEntry(forgedLog.at(-1) ?? null, { kind: e.kind, entity: e.entity, payload, evidence: e.evidence }, { nowMs: (t += 60_000), tz: e.tz }));
    }
    const f = failed(buildDossier(forgedLog));
    expect(f.map((c) => [c.id, c.seq])).toEqual([['checkpoints', cp.seq]]);
  });

  it('reports a missing or unreadable manifest', () => {
    const d = buildDossier();
    delete d[MANIFEST];
    expect(verifyDossier(d)).toMatchObject({ ok: false, checks: [{ id: 'manifest', reason: 'manifest_missing' }] });
    d[MANIFEST] = enc('{');
    expect(verifyDossier(d).checks[0]).toMatchObject({ reason: 'manifest_invalid' });
  });
});
