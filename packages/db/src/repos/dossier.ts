import { analyzeItems, objectiveMastery, scoreStats, type ItemStats, type ScoreStats } from '@fairmark/core/analytics';
import { hashCode } from '@fairmark/core/dossier';
import { base32Prefix, generateTeacherKey, keyFingerprint, normalizeCheckpointCode, publicKeyOf, signCheckpoint, verifyChain, type ChainVerdict, type LogEntry } from '@fairmark/core/log';
import { addDays, localIsoDate, type IsoDate } from '@fairmark/core/planning';
import type { Store } from '../store.ts';
import { RepoError } from './banks.ts';
import { getExamVersion } from './exams.ts';
import { classCoverage, listSessions, type ClassCoverage, type LessonSession } from './planning.ts';
import { scoredSubmissions } from './submissions.ts';
import { getIntervention, listInterventions, type InterventionDetail } from './support.ts';

// ── Signing key ────────────────────────────────────────────────────────────────────────────

/** Where the secret key lives: Windows Credential Manager on the desktop, memory in the preview. */
export interface KeyStore {
  get(): Promise<string | null>;
  set(secretHex: string): Promise<void>;
}

/**
 * Returns the teacher's signing key, creating it on first use. Its public key is committed in
 * the log ("key.created"), so a dossier signed later with another key is detected. A database
 * moved to a new PC (empty key store) gets a new key, logged the same way.
 */
export async function ensureSigningKey(db: Store, store: KeyStore): Promise<{ secretKeyHex: string; publicKeyHex: string; fingerprint: string }> {
  let secret = await store.get();
  let publicKeyHex: string;
  if (!secret) {
    const k = generateTeacherKey();
    await store.set(k.secretKeyHex);
    secret = k.secretKeyHex;
    publicKeyHex = k.publicKeyHex;
  } else {
    publicKeyHex = publicKeyOf(secret);
  }
  const fingerprint = keyFingerprint(publicKeyHex);
  if ((await db.getMeta('teacher_public_key')) !== publicKeyHex) {
    const previous = await db.getMeta('teacher_public_key');
    await db.write((tx) => {
      tx.exec('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', ['teacher_public_key', publicKeyHex]);
      tx.log({ kind: 'key.created', entity: null, payload: { publicKey: publicKeyHex, fingerprint, previousFingerprint: previous ? keyFingerprint(previous) : null }, evidence: [] });
    });
  }
  return { secretKeyHex: secret, publicKeyHex, fingerprint };
}

// ── Checkpoints and anchors ────────────────────────────────────────────────────────────────

/**
 * Signs the current head of the log. Daily: once per local day, and only when the log grew.
 * Export: always (the dossier's head is then a signed checkpoint).
 */
export async function writeCheckpoint(db: Store, secretKeyHex: string, reason: 'daily' | 'export', tz?: string): Promise<LogEntry | null> {
  return db.write(async (tx) => {
    const [head] = await db.select<{ seq: number; hash: string; kind: string; ts_utc: string }>('SELECT seq, hash, kind, ts_utc FROM activity_log ORDER BY seq DESC LIMIT 1');
    if (!head) return null;
    if (reason === 'daily') {
      if (head.kind === 'checkpoint') return null;
      const [last] = await db.select<{ ts_utc: string }>("SELECT ts_utc FROM activity_log WHERE kind = 'checkpoint' ORDER BY seq DESC LIMIT 1");
      if (last && localIsoDate(Date.parse(last.ts_utc), tz) === localIsoDate(Date.now(), tz)) return null;
    }
    const seq = Number(head.seq);
    return tx.log({ kind: 'checkpoint', entity: null, payload: { reason, seq, headHash: head.hash, signature: signCheckpoint(secretKeyHex, head.hash, seq) }, evidence: [] });
  });
}

export interface Anchor {
  seq: number;
  at: string;
  /** "checkpoint" (signed by the app) or where the teacher wrote the code. */
  kind: string;
  code: string;
  note: string | null;
  /** Entry the code points at. */
  targetSeq: number;
}

export async function listAnchors(db: Store): Promise<Anchor[]> {
  const rows = await db.select<{ seq: number; ts_utc: string; kind: string; payload: string }>(
    "SELECT seq, ts_utc, kind, payload FROM activity_log WHERE kind IN ('checkpoint', 'anchor.recorded') ORDER BY seq DESC",
  );
  return rows.map((r) => {
    const p = JSON.parse(r.payload) as { seq: number; headHash?: string; code?: string; kind?: string; note?: string | null };
    return {
      seq: Number(r.seq),
      at: r.ts_utc,
      kind: r.kind === 'checkpoint' ? 'checkpoint' : (p.kind ?? 'other'),
      code: r.kind === 'checkpoint' ? hashCode(p.headHash!) : p.code!,
      note: p.note ?? null,
      targetSeq: Number(p.seq),
    };
  });
}

export const ANCHOR_KINDS = ['inspection', 'paper', 'administration', 'other'] as const;
export type AnchorKind = (typeof ANCHOR_KINDS)[number];

/**
 * Records that a code was seen outside this PC (written on an inspection report, in the paper
 * cahier, given to the administration). The code must match an entry of the chain.
 */
export async function recordAnchor(db: Store, code: string, kind: AnchorKind, note = ''): Promise<number> {
  const wanted = normalizeCheckpointCode(code).slice(-10);
  if (!/^[0-9A-Z]{10}$/.test(wanted)) throw new RepoError('invalid', 'Invalid code', 'err.anchorCode');
  const rows = await db.select<{ seq: number; hash: string }>('SELECT seq, hash FROM activity_log ORDER BY seq DESC');
  const match = rows.find((r) => base32Prefix(r.hash, 10) === wanted);
  if (!match) throw new RepoError('not_found', 'This code does not match this log', 'err.anchorUnknown');
  const seq = Number(match.seq);
  await db.write((tx) => tx.log({ kind: 'anchor.recorded', entity: null, payload: { code: hashCode(match.hash), seq, kind, note: note.replace(/\s+/g, ' ').trim().slice(0, 300) || null }, evidence: [] }));
  return seq;
}

// ── Dossier contents ───────────────────────────────────────────────────────────────────────

export interface DossierScope {
  from: IsoDate;
  to: IsoDate;
  classIds: string[];
}

export interface DossierAssessment {
  examTitle: string;
  versionN: number;
  versionId: string;
  submissions: number;
  stats: ScoreStats;
  flagged: ItemStats[];
  objectives: { objectiveId: string; code: string | null; title: string; mean: number }[];
}

export interface DossierOverride {
  at: string;
  examTitle: string | null;
  pos: number;
  studentIds: string[];
  from: number | null;
  to: number | null;
  reason: string | null;
  cleared: boolean;
}

export interface DossierData {
  scope: DossierScope;
  classes: { id: string; name: string }[];
  coverage: ClassCoverage[];
  sessions: LessonSession[];
  assessments: DossierAssessment[];
  interventions: InterventionDetail[];
  overrides: DossierOverride[];
  aiRuns: { at: string; model: string; promptVersion: string; done: number; review: number }[];
  students: Record<string, { name: string; className: string }>;
  integrity: { length: number; headSeq: number; headHash: string; verdict: ChainVerdict; fingerprint: string | null; anchors: Anchor[]; clockAnomalies: number };
}

const inPeriod = (ts: string, s: DossierScope) => ts.slice(0, 10) >= s.from && ts.slice(0, 10) <= addDays(s.to, 1);

/** Everything the report shows, for a period and a set of classes. */
export async function dossierData(db: Store, scope: DossierScope): Promise<DossierData> {
  if (!scope.classIds.length) throw new RepoError('invalid', 'Choose at least one class', 'err.classRequired');
  const ph = scope.classIds.map(() => '?').join(',');
  const classes = await db.select<{ id: string; name: string }>(`SELECT id, name FROM classes WHERE id IN (${ph}) ORDER BY name`, scope.classIds);
  const studentRows = await db.select<{ id: string; last_name: string; first_name: string; class_id: string; class_name: string }>(
    `SELECT s.id, s.last_name, s.first_name, s.class_id, c.name AS class_name FROM students s JOIN classes c ON c.id = s.class_id WHERE s.class_id IN (${ph}) ORDER BY c.name, s.order_number, s.last_name`,
    scope.classIds,
  );
  const students = Object.fromEntries(studentRows.map((s) => [s.id, { name: `${s.last_name} ${s.first_name}`, className: s.class_name }]));
  const inClasses = (ids: string[]) => ids.some((id) => id in students);

  const coverage = (await Promise.all(scope.classIds.map((c) => classCoverage(db, c, scope.to)))).filter((c): c is ClassCoverage => c !== null);
  const sessions = (await Promise.all(scope.classIds.map((c) => listSessions(db, { from: scope.from, to: scope.to, classId: c })))).flat().sort((a, b) => (a.date === b.date ? a.className.localeCompare(b.className) : a.date < b.date ? -1 : 1));

  // assessments: versions with answers received in the period from these classes
  const versions = await db.select<{ exam_version_id: string }>(
    `SELECT DISTINCT s.exam_version_id FROM submissions s JOIN submission_students ss ON ss.submission_id = s.id JOIN students st ON st.id = ss.student_id
      WHERE st.class_id IN (${ph}) AND substr(s.received_at, 1, 10) BETWEEN ? AND ?`,
    [...scope.classIds, scope.from, scope.to],
  );
  const objectiveNames = new Map((await db.select<{ id: string; code: string | null; title: string }>("SELECT id, code, title FROM curriculum_nodes WHERE kind = 'objective'")).map((o) => [o.id, o]));
  const assessments: DossierAssessment[] = [];
  for (const { exam_version_id: vid } of versions) {
    const v = await getExamVersion(db, vid);
    if (!v) continue;
    const subs = (await scoredSubmissions(db, vid)).filter((s) => inClasses(s.studentIds));
    if (!subs.length) continue;
    assessments.push({
      examTitle: v.snapshot.title,
      versionN: v.snapshot.n,
      versionId: vid,
      submissions: subs.length,
      stats: scoreStats(subs),
      flagged: analyzeItems(v.snapshot, subs).filter((i) => i.flags.length),
      objectives: objectiveMastery(v.snapshot, subs).map((m) => ({ objectiveId: m.objectiveId, code: objectiveNames.get(m.objectiveId)?.code ?? null, title: objectiveNames.get(m.objectiveId)?.title ?? m.objectiveId, mean: m.mean })),
    });
  }

  const interventions: InterventionDetail[] = [];
  for (const g of await listInterventions(db)) {
    if (!g.classId || !scope.classIds.includes(g.classId)) continue;
    if (g.createdAt.slice(0, 10) > scope.to || (g.closedAt && g.closedAt.slice(0, 10) < scope.from)) continue;
    const d = await getIntervention(db, g.id);
    if (d) interventions.push(d);
  }

  // grade changes and AI runs, straight from the log
  const log = await db.readLog();
  const overrides: DossierOverride[] = [];
  const answerIds = log.filter((e) => (e.kind === 'grade.overridden' || e.kind === 'grade.override_cleared') && inPeriod(e.tsUtc, scope)).map((e) => String(e.payload.answerId));
  const answerInfo = new Map<string, { title: string; students: string[] }>();
  if (answerIds.length) {
    const rows = await db.select<{ id: string; title: string; student_id: string }>(
      `SELECT a.id, e.title, ss.student_id FROM answers a JOIN submissions s ON s.id = a.submission_id JOIN exam_versions v ON v.id = s.exam_version_id
         JOIN exams e ON e.id = v.exam_id JOIN submission_students ss ON ss.submission_id = s.id WHERE a.id IN (${answerIds.map(() => '?').join(',')})`,
      answerIds,
    );
    for (const r of rows) {
      const cur = answerInfo.get(r.id) ?? { title: r.title, students: [] };
      cur.students.push(r.student_id);
      answerInfo.set(r.id, cur);
    }
  }
  for (const e of log) {
    if ((e.kind !== 'grade.overridden' && e.kind !== 'grade.override_cleared') || !inPeriod(e.tsUtc, scope)) continue;
    const p = e.payload as { answerId: string; pos: number; from: number; to?: number; reason?: string | null };
    const info = answerInfo.get(p.answerId);
    if (info && !inClasses(info.students)) continue;
    overrides.push({ at: e.tsUtc, examTitle: info?.title ?? null, pos: Number(p.pos), studentIds: info?.students ?? [], from: p.from ?? null, to: p.to ?? null, reason: p.reason ?? null, cleared: e.kind === 'grade.override_cleared' });
  }
  const aiRuns = log
    .filter((e) => e.kind === 'ai.run_finished' && inPeriod(e.tsUtc, scope))
    .map((e) => ({ at: e.tsUtc, model: String(e.payload.model), promptVersion: String(e.payload.promptVersion), done: Number(e.payload.done), review: Number(e.payload.review) }));

  const verdict = verifyChain(log);
  const pub = await db.getMeta('teacher_public_key');
  const head = log.at(-1);
  return {
    scope,
    classes,
    coverage,
    sessions,
    assessments,
    interventions,
    overrides,
    aiRuns,
    students,
    integrity: {
      length: log.length,
      headSeq: head?.seq ?? 0,
      headHash: head?.hash ?? '',
      verdict,
      fingerprint: pub ? keyFingerprint(pub) : null,
      anchors: await listAnchors(db),
      clockAnomalies: log.filter((e) => e.kind === 'clock.anomaly').length,
    },
  };
}

/** Student answer files referenced by the log (evidence), by sha256. */
export async function evidenceFiles(db: Store, hashes: string[]): Promise<{ sha256: string; text: string }[]> {
  if (!hashes.length) return [];
  const out: { sha256: string; text: string }[] = [];
  for (let i = 0; i < hashes.length; i += 400) {
    const chunk = hashes.slice(i, i + 400);
    out.push(...(await db.select<{ sha256: string; text: string }>(`SELECT file_sha256 AS sha256, raw AS text FROM submissions WHERE file_sha256 IN (${chunk.map(() => '?').join(',')})`, chunk)));
  }
  return out;
}

/** Logged after the ZIP is written; it appears in the next dossier's chain. */
export async function recordDossierExport(db: Store, info: { scope: DossierScope; manifestSha256: string; headSeq: number; files: number; pseudonymized: boolean }): Promise<void> {
  await db.write((tx) => tx.log({ kind: 'dossier.exported', entity: null, payload: { ...info }, evidence: [info.manifestSha256] }));
}
