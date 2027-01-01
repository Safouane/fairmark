/**
 * Inspector Dossier: the signed manifest and the verifier shared by the teacher app (export)
 * and verify.html (the inspector's side). Pure: callers give file bytes, no IO here.
 */
import { ed25519 } from '@noble/curves/ed25519.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { canonicalize } from '../log/canonical.ts';
import { verifyChain, type LogEntry } from '../log/chain.ts';
import { base32Prefix } from '../log/checkpoint.ts';
import { sha256Hex } from '../log/hash.ts';
import { keyFingerprint, verifyCheckpoint } from '../log/sign.ts';

export const DOSSIER_FORMAT = 'fairmark.dossier/1';
export const MANIFEST = 'manifest.json';
export const LOG_FILE = 'log.jsonl';
export const REPORT_FILE = 'dossier.html';
export const VERIFIER_FILE = 'verify.html';

export interface DossierFile {
  path: string;
  sha256: string;
  size: number;
}

export interface DossierManifest {
  format: typeof DOSSIER_FORMAT;
  generatedAt: string;
  app: { name: 'Fairmark'; version: string };
  scope: { from: string; to: string; classes: string[]; lang: string; pseudonymized: boolean };
  publicKey: string;
  fingerprint: string;
  head: { seq: number; hash: string; code: string };
  files: DossierFile[];
  /** Ed25519 over the canonical manifest without this field. */
  signature: string;
}

const manifestMessage = (m: Omit<DossierManifest, 'signature'>) => utf8ToBytes(`fairmark-dossier/1\n${canonicalize(m)}`);

export function signManifest(secretKeyHex: string, m: Omit<DossierManifest, 'signature'>): DossierManifest {
  return { ...m, signature: bytesToHex(ed25519.sign(manifestMessage(m), hexToBytes(secretKeyHex))) };
}

export function verifyManifestSignature(m: DossierManifest): boolean {
  try {
    const { signature, ...rest } = m;
    return ed25519.verify(hexToBytes(signature), manifestMessage(rest), hexToBytes(m.publicKey));
  } catch {
    return false;
  }
}

export const toJsonl = (entries: readonly LogEntry[]): string => entries.map((e) => canonicalize(e)).join('\n') + '\n';

export function parseJsonl(text: string): LogEntry[] {
  return text
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as LogEntry);
}

/** Short code of a hash, as printed on the report and written on inspection visit reports. */
export const hashCode = (hash: string): string => {
  const p = base32Prefix(hash, 10);
  return `${p.slice(0, 4)}-${p.slice(4, 8)}-${p.slice(8, 10)}`;
};

// ── Verification ───────────────────────────────────────────────────────────────────────────

export type CheckId = 'manifest' | 'files' | 'signature' | 'chain' | 'head' | 'key' | 'checkpoints' | 'evidence';

export interface Check {
  id: CheckId;
  ok: boolean;
  /** Machine-readable reason (translated by the verifier UI) and details. */
  reason?: string;
  detail?: string;
  seq?: number;
  path?: string;
}

export interface DossierVerdict {
  ok: boolean;
  checks: Check[];
  manifest: DossierManifest | null;
  entries: number;
  firstAt: string | null;
  lastAt: string | null;
  checkpoints: { seq: number; at: string; code: string; ok: boolean }[];
  anchors: { seq: number; at: string; code: string; kind: string }[];
  clockAnomalies: number;
  evidence: { checked: number; referencedNotIncluded: number };
}

const fail = (id: CheckId, reason: string, extra: Partial<Check> = {}): Check => ({ id, ok: false, reason, ...extra });

/**
 * Checks a dossier: manifest hashes, signature, the whole hash chain, the head, the signing key
 * committed in the chain, every signed checkpoint, and every evidence file. Any changed byte
 * makes it fail and names the entry or file.
 */
export function verifyDossier(files: Record<string, Uint8Array>): DossierVerdict {
  const checks: Check[] = [];
  const verdict: DossierVerdict = { ok: false, checks, manifest: null, entries: 0, firstAt: null, lastAt: null, checkpoints: [], anchors: [], clockAnomalies: 0, evidence: { checked: 0, referencedNotIncluded: 0 } };
  const text = (p: string) => new TextDecoder().decode(files[p]!);

  // 1. manifest
  let m: DossierManifest;
  try {
    if (!Object.hasOwn(files, MANIFEST)) throw new Error('missing');
    m = JSON.parse(text(MANIFEST)) as DossierManifest;
    const validHead = m.head && typeof m.head === 'object' && Number.isInteger(m.head.seq) && typeof m.head.hash === 'string' && typeof m.head.code === 'string';
    const validScope = m.scope && typeof m.scope === 'object' && typeof m.scope.from === 'string' && typeof m.scope.to === 'string' && Array.isArray(m.scope.classes) && m.scope.classes.every((c) => typeof c === 'string');
    const validFiles = Array.isArray(m.files) && m.files.every((f) => f && typeof f === 'object' && typeof f.path === 'string' && typeof f.sha256 === 'string');
    if (m.format !== DOSSIER_FORMAT || !validFiles || !validHead || !validScope || typeof m.fingerprint !== 'string' || typeof m.signature !== 'string' || !/^[0-9a-f]{64}$/.test(m.publicKey)) throw new Error('format');
  } catch (err) {
    checks.push(fail('manifest', (err as Error).message === 'missing' ? 'manifest_missing' : 'manifest_invalid'));
    return verdict;
  }
  verdict.manifest = m;
  checks.push({ id: 'manifest', ok: true });

  // 2. every listed file, byte for byte; nothing unlisted
  const listed = new Set(m.files.map((f) => f.path));
  const badFile = m.files.find((f) => !Object.hasOwn(files, f.path) || sha256Hex(files[f.path]!) !== f.sha256);
  const extra = Object.keys(files).find((p) => p !== MANIFEST && !listed.has(p) && !p.endsWith('/'));
  if (badFile) checks.push(fail('files', Object.hasOwn(files, badFile.path) ? 'file_changed' : 'file_missing', { path: badFile.path }));
  else if (extra) checks.push(fail('files', 'file_unlisted', { path: extra }));
  else checks.push({ id: 'files', ok: true, detail: String(m.files.length) });

  // 3. signature of the manifest (covers every file hash, the scope and the head)
  checks.push(verifyManifestSignature(m) && keyFingerprint(m.publicKey) === m.fingerprint ? { id: 'signature', ok: true } : fail('signature', 'bad_signature'));

  // 4. the chain, from the first entry ever written
  let entries: LogEntry[] = [];
  try {
    entries = Object.hasOwn(files, LOG_FILE) ? parseJsonl(text(LOG_FILE)) : [];
  } catch {
    checks.push(fail('chain', 'log_unreadable'));
    return finish(verdict);
  }
  verdict.entries = entries.length;
  verdict.firstAt = entries[0]?.tsUtc ?? null;
  verdict.lastAt = entries.at(-1)?.tsUtc ?? null;
  const chain = verifyChain(entries);
  if (!entries.length) checks.push(fail('chain', 'log_missing'));
  else if (!chain.ok) checks.push(fail('chain', chain.reason, { seq: chain.seq }));
  else {
    checks.push({ id: 'chain', ok: true, detail: String(entries.length) });
    verdict.clockAnomalies = chain.clockRewinds.length + entries.filter((e) => e.kind === 'clock.anomaly').length;
  }

  // 5. head named in the signed manifest = last entry of the log
  const last = entries.at(-1);
  checks.push(last && last.seq === m.head.seq && last.hash === m.head.hash ? { id: 'head', ok: true } : fail('head', 'head_mismatch'));

  // 6. the signing key was committed in the chain (a key swapped later would not be)
  const keyEntry = entries.find((e) => e.kind === 'key.created' && e.payload.publicKey === m.publicKey);
  checks.push(keyEntry ? { id: 'key', ok: true, seq: keyEntry.seq } : fail('key', 'key_not_in_log'));

  // 7. signed daily checkpoints: each signs the head at that moment
  const bySeq = new Map(entries.map((e) => [e.seq, e]));
  const keys = entries.filter((e) => e.kind === 'key.created').map((e) => String(e.payload.publicKey));
  let badCheckpoint: number | null = null;
  for (const e of entries) {
    if (e.kind === 'anchor.recorded') verdict.anchors.push({ seq: e.seq, at: e.tsUtc, code: String(e.payload.code ?? ''), kind: String(e.payload.kind ?? '') });
    if (e.kind !== 'checkpoint') continue;
    const p = e.payload as { seq?: number; headHash?: string; signature?: string };
    const target = bySeq.get(Number(p.seq));
    const ok = !!target && target.hash === p.headHash && keys.some((k) => verifyCheckpoint(k, String(p.headHash), Number(p.seq), String(p.signature)));
    verdict.checkpoints.push({ seq: e.seq, at: e.tsUtc, code: p.headHash ? hashCode(p.headHash) : '', ok });
    if (!ok && badCheckpoint === null) badCheckpoint = e.seq;
  }
  checks.push(badCheckpoint === null ? { id: 'checkpoints', ok: true, detail: String(verdict.checkpoints.length) } : fail('checkpoints', 'bad_checkpoint', { seq: badCheckpoint }));

  // 8. evidence files: named by their hash, and referenced by the log
  const referenced = new Set(entries.flatMap((e) => e.evidence));
  const evidencePaths = m.files.map((f) => f.path).filter((p) => p.startsWith('evidence/'));
  const orphan = evidencePaths.find((p) => {
    const sha = p.slice('evidence/'.length).split('.')[0]!;
    return !referenced.has(sha) || !Object.hasOwn(files, p) || sha256Hex(files[p]!) !== sha;
  });
  verdict.evidence = { checked: evidencePaths.length, referencedNotIncluded: [...referenced].filter((h) => !evidencePaths.some((p) => p.startsWith(`evidence/${h}`))).length };
  checks.push(orphan ? fail('evidence', 'evidence_mismatch', { path: orphan }) : { id: 'evidence', ok: true, detail: String(evidencePaths.length) });

  return finish(verdict);
}

function finish(v: DossierVerdict): DossierVerdict {
  v.ok = v.checks.length > 0 && v.checks.every((c) => c.ok);
  return v;
}

export interface DossierInput {
  log: readonly LogEntry[];
  reportHtml: string;
  verifierHtml: string;
  /** Student answer files referenced by the log: sha256 → exact text. */
  evidence: { sha256: string; text: string }[];
  scope: DossierManifest['scope'];
  appVersion: string;
  secretKeyHex: string;
  publicKeyHex: string;
  generatedAt: string;
}

/** Every file of the dossier, with its signed manifest. The caller zips them. */
export function buildDossierFiles(d: DossierInput): Record<string, Uint8Array> {
  const enc = new TextEncoder();
  const head = d.log.at(-1);
  if (!head) throw new Error('empty log');
  const files: Record<string, Uint8Array> = {
    [REPORT_FILE]: enc.encode(d.reportHtml),
    [LOG_FILE]: enc.encode(toJsonl(d.log)),
    [VERIFIER_FILE]: enc.encode(d.verifierHtml),
  };
  const referenced = new Set(d.log.flatMap((e) => e.evidence));
  for (const ev of d.evidence) {
    const bytes = enc.encode(ev.text);
    if (referenced.has(ev.sha256) && sha256Hex(bytes) === ev.sha256) files[`evidence/${ev.sha256}.json`] = bytes;
  }
  const list = Object.entries(files)
    .map(([path, b]) => ({ path, sha256: sha256Hex(b), size: b.length }))
    .sort((a, b) => a.path.localeCompare(b.path));
  const manifest = signManifest(d.secretKeyHex, {
    format: DOSSIER_FORMAT,
    generatedAt: d.generatedAt,
    app: { name: 'Fairmark', version: d.appVersion },
    scope: d.scope,
    publicKey: d.publicKeyHex,
    fingerprint: keyFingerprint(d.publicKeyHex),
    head: { seq: head.seq, hash: head.hash, code: hashCode(head.hash) },
    files: list,
  });
  return { ...files, [MANIFEST]: enc.encode(JSON.stringify(manifest, null, 1)) };
}
