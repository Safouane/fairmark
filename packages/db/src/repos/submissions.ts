import { newId } from '@fairmark/core/ids';
import { submissionIntact } from '@fairmark/core/exam';
import { gradeSubmission } from '@fairmark/core/grading';
import { sha256Hex } from '@fairmark/core/log';
import { Submission, type ExamSnapshot } from '@fairmark/core/schema';
import type { ScoredSubmission } from '@fairmark/core/analytics';
import type { Store } from '../store.ts';
import { RepoError } from './banks.ts';
import { aiDetails, type AiDetail } from './ai.ts';
import { getExamVersion } from './exams.ts';

export type ImportOutcome = 'imported' | 'duplicate' | 'invalid' | 'tampered' | 'unknown_version' | 'version_mismatch' | 'unknown_student' | 'conflict';

export const IMPORT_OUTCOMES: ImportOutcome[] = ['imported', 'duplicate', 'conflict', 'invalid', 'tampered', 'unknown_version', 'version_mismatch', 'unknown_student'];

export interface ImportFile {
  name: string;
  text: string;
}

export interface ImportReportEntry {
  file: string;
  outcome: ImportOutcome;
  detail?: string;
  submissionId?: string;
  examVersionId?: string;
  studentIds?: string[];
}

export interface ImportReport {
  entries: ImportReportEntry[];
  counts: Record<ImportOutcome, number>;
  /** Exam versions that received new submissions. */
  versions: string[];
}

const MAX_FILE_BYTES = 2 * 1024 * 1024;

/**
 * Imports student answer files (from a USB stick, a folder, or the LocalSend inbox) in one
 * transaction: every file is checked (format, seal, exam version, students, duplicates),
 * closed questions are graded against the frozen version, and one activity-log event lists
 * the imported file hashes. Files that fail a check are reported, never half-imported.
 */
export async function importSubmissions(db: Store, files: ImportFile[]): Promise<ImportReport> {
  const counts = Object.fromEntries(IMPORT_OUTCOMES.map((o) => [o, 0])) as Record<ImportOutcome, number>;
  const entries: ImportReportEntry[] = [];
  const report = (e: ImportReportEntry) => {
    entries.push(e);
    counts[e.outcome]++;
  };

  // 1. Parse and check each file on its own (no database access).
  const candidates: { file: string; sha: string; sub: Submission; text: string }[] = [];
  for (const f of files) {
    if (f.text.length > MAX_FILE_BYTES) {
      report({ file: f.name, outcome: 'invalid', detail: 'file too large' });
      continue;
    }
    let json: unknown;
    try {
      json = JSON.parse(f.text);
    } catch {
      report({ file: f.name, outcome: 'invalid', detail: 'not JSON' });
      continue;
    }
    const parsed = Submission.safeParse(json);
    if (!parsed.success) {
      report({ file: f.name, outcome: 'invalid', detail: parsed.error.issues[0]?.message ?? 'invalid' });
      continue;
    }
    // The seal covers exactly what the student page produced (parsed before zod defaults).
    if (!submissionIntact(json as Submission)) {
      report({ file: f.name, outcome: 'tampered', detail: 'content does not match its seal', examVersionId: parsed.data.examVersionId });
      continue;
    }
    candidates.push({ file: f.name, sha: sha256Hex(f.text), sub: parsed.data, text: f.text });
  }
  // Earliest submission first, so "first file wins" on conflicts is deterministic.
  candidates.sort((a, b) => a.sub.submittedAt.localeCompare(b.sub.submittedAt) || a.file.localeCompare(b.file));

  // 2. Load the frozen versions involved (hash-checked).
  const versions = new Map<string, { snapshot: ExamSnapshot; sha256: string } | null>();
  for (const c of candidates) if (!versions.has(c.sub.examVersionId)) versions.set(c.sub.examVersionId, await getExamVersion(db, c.sub.examVersionId));

  const imported: string[] = [];
  const touched = new Set<string>();
  await db.write(async (tx) => {
    const hashes = candidates.map((c) => c.sha);
    const seenHashes = new Set(
      (await db.select<{ file_sha256: string }>('SELECT file_sha256 FROM submissions WHERE file_sha256 IN (SELECT value FROM json_each(?))', [JSON.stringify(hashes)])).map((r) => r.file_sha256),
    );
    const allStudents = [...new Set(candidates.flatMap((c) => c.sub.students))];
    const knownStudents = new Set((await db.select<{ id: string }>('SELECT id FROM students WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(allStudents)])).map((r) => r.id));
    const taken = new Map<string, string>(); // `${version}:${student}` → submission id
    for (const r of await db.select<{ v: string; st: string; id: string }>(
      `SELECT s.exam_version_id AS v, ss.student_id AS st, s.id FROM submissions s JOIN submission_students ss ON ss.submission_id = s.id
        WHERE s.exam_version_id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify([...versions.keys()])],
    ))
      taken.set(`${r.v}:${r.st}`, r.id);

    const now = new Date().toISOString();
    for (const c of candidates) {
      const base = { file: c.file, examVersionId: c.sub.examVersionId, studentIds: c.sub.students };
      if (seenHashes.has(c.sha)) {
        report({ ...base, outcome: 'duplicate' });
        continue;
      }
      const version = versions.get(c.sub.examVersionId);
      if (!version) {
        report({ ...base, outcome: 'unknown_version', detail: 'exam version not on this computer' });
        continue;
      }
      if (version.sha256 !== c.sub.snapshotSha256) {
        report({ ...base, outcome: 'version_mismatch', detail: 'answers were given to a different copy of this version' });
        continue;
      }
      const unknown = c.sub.students.filter((s) => !knownStudents.has(s));
      if (unknown.length) {
        report({ ...base, outcome: 'unknown_student', detail: unknown.join(', ') });
        continue;
      }
      const clash = c.sub.students.find((s) => taken.has(`${c.sub.examVersionId}:${s}`));
      if (clash) {
        report({ ...base, outcome: 'conflict', detail: `already submitted (${taken.get(`${c.sub.examVersionId}:${clash}`)})`, submissionId: taken.get(`${c.sub.examVersionId}:${clash}`) });
        continue;
      }

      const id = newId();
      const graded = gradeSubmission(version.snapshot, c.sub.answers);
      tx.exec('INSERT INTO submissions (id, exam_version_id, file_sha256, raw, duration_s, device, received_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
        id,
        c.sub.examVersionId,
        c.sha,
        c.text,
        c.sub.durationS,
        c.sub.device ?? null,
        now,
      ]);
      for (const st of c.sub.students) {
        tx.exec('INSERT INTO submission_students (submission_id, student_id) VALUES (?, ?)', [id, st]);
        taken.set(`${c.sub.examVersionId}:${st}`, id);
      }
      for (const r of graded.items) {
        const response = c.sub.answers[String(r.pos)];
        tx.exec('INSERT INTO answers (id, submission_id, item_position, response, max_points, auto_points, status) VALUES (?, ?, ?, ?, ?, ?, ?)', [
          newId(),
          id,
          r.pos,
          response === undefined ? null : JSON.stringify(response),
          r.max,
          r.status === 'needs_ai' ? null : r.points,
          r.status,
        ]);
      }
      for (const e of c.sub.events) tx.exec('INSERT INTO telemetry_events (submission_id, t, kind) VALUES (?, ?, ?)', [id, e.t, e.kind]);
      seenHashes.add(c.sha);
      imported.push(c.sha);
      touched.add(c.sub.examVersionId);
      report({ ...base, outcome: 'imported', submissionId: id });
    }

    if (entries.length) {
      tx.log({
        kind: 'submissions.imported',
        entity: touched.size === 1 ? `exam_version:${[...touched][0]}` : null,
        payload: { counts, versions: [...touched], files: entries.map((e) => ({ file: e.file, outcome: e.outcome })) },
        evidence: imported,
      });
    }
  });
  return { entries, counts, versions: [...touched] };
}

export interface ResultStudent {
  id: string;
  lastName: string;
  firstName: string;
  className: string;
  orderNumber: number | null;
  massarCode: string | null;
}

export interface ResultRow {
  submissionId: string;
  examVersionId: string;
  versionN: number;
  students: ResultStudent[];
  points: number;
  max: number;
  on20: number;
  pending: number;
  overridden: number;
  durationS: number;
  receivedAt: string;
  device: string | null;
  /** Times the exam page lost focus or was hidden (advisory only). */
  focusLost: number;
}

const r2 = (x: number) => Math.round((x + Number.EPSILON) * 100) / 100;

/** All submissions of an exam (every version), best first. */
export async function listResults(db: Store, examId: string): Promise<ResultRow[]> {
  const rows = await db.select<{
    id: string;
    exam_version_id: string;
    n: number;
    duration_s: number;
    received_at: string;
    device: string | null;
    pts: number | null;
    mx: number | null;
    pending: number;
    overridden: number;
    focus: number;
  }>(
    `SELECT s.id, s.exam_version_id, v.n, s.duration_s, s.received_at, s.device,
            SUM(CASE WHEN a.status IN ('needs_ai', 'needs_review') THEN 0 ELSE a.final_points END) AS pts,
            SUM(CASE WHEN a.status IN ('needs_ai', 'needs_review') THEN 0 ELSE a.max_points END) AS mx,
            SUM(a.status IN ('needs_ai', 'needs_review')) AS pending,
            SUM(a.override_points IS NOT NULL) AS overridden,
            (SELECT COUNT(*) FROM telemetry_events t WHERE t.submission_id = s.id AND t.kind IN ('blur', 'hidden')) AS focus
       FROM submissions s JOIN exam_versions v ON v.id = s.exam_version_id JOIN answers a ON a.submission_id = s.id
      WHERE v.exam_id = ? GROUP BY s.id`,
    [examId],
  );
  const studentRows = await db.select<{ submission_id: string; id: string; last_name: string; first_name: string; class_name: string; order_number: number | null; massar_code: string | null }>(
    `SELECT ss.submission_id, st.id, st.last_name, st.first_name, c.name AS class_name, st.order_number, st.massar_code
       FROM submission_students ss JOIN students st ON st.id = ss.student_id JOIN classes c ON c.id = st.class_id
       JOIN submissions s ON s.id = ss.submission_id JOIN exam_versions v ON v.id = s.exam_version_id WHERE v.exam_id = ?`,
    [examId],
  );
  const bySub = new Map<string, ResultStudent[]>();
  for (const r of studentRows)
    bySub.set(r.submission_id, [
      ...(bySub.get(r.submission_id) ?? []),
      { id: r.id, lastName: r.last_name, firstName: r.first_name, className: r.class_name, orderNumber: r.order_number === null ? null : Number(r.order_number), massarCode: r.massar_code },
    ]);
  return rows
    .map((r) => {
      const max = Number(r.mx ?? 0);
      const points = r2(Number(r.pts ?? 0));
      return {
        submissionId: r.id,
        examVersionId: r.exam_version_id,
        versionN: Number(r.n),
        students: bySub.get(r.id) ?? [],
        points,
        max: r2(max),
        on20: max > 0 ? r2((points / max) * 20) : 0,
        pending: Number(r.pending),
        overridden: Number(r.overridden),
        durationS: Number(r.duration_s),
        receivedAt: r.received_at,
        device: r.device,
        focusLost: Number(r.focus),
      };
    })
    .sort((a, b) => b.on20 - a.on20);
}

/** Graded answers of one version, shaped for the analytics module. */
export async function scoredSubmissions(db: Store, versionId: string): Promise<ScoredSubmission[]> {
  const rows = await db.select<{ submission_id: string; item_position: number; final_points: number; max_points: number; status: string; response: string | null }>(
    `SELECT a.submission_id, a.item_position, a.final_points, a.max_points, a.status, a.response
       FROM answers a JOIN submissions s ON s.id = a.submission_id WHERE s.exam_version_id = ? ORDER BY a.submission_id, a.item_position`,
    [versionId],
  );
  const students = await db.select<{ submission_id: string; student_id: string }>(
    'SELECT ss.submission_id, ss.student_id FROM submission_students ss JOIN submissions s ON s.id = ss.submission_id WHERE s.exam_version_id = ?',
    [versionId],
  );
  const map = new Map<string, ScoredSubmission>();
  for (const r of rows) {
    let s = map.get(r.submission_id);
    if (!s) map.set(r.submission_id, (s = { id: r.submission_id, studentIds: [], items: [] }));
    s.items.push({ pos: Number(r.item_position), points: Number(r.final_points), max: Number(r.max_points), status: r.status, response: r.response === null ? undefined : JSON.parse(r.response) });
  }
  for (const st of students) map.get(st.submission_id)?.studentIds.push(st.student_id);
  return [...map.values()];
}

export interface AnswerDetail {
  id: string;
  pos: number;
  response: unknown;
  maxPoints: number;
  autoPoints: number | null;
  aiPoints: number | null;
  overridePoints: number | null;
  overrideReason: string | null;
  finalPoints: number;
  status: string;
  /** The AI grade in use (criteria, evidence, feedback, model), if any. */
  ai: AiDetail | null;
}

export interface SubmissionDetail {
  id: string;
  examVersionId: string;
  snapshot: ExamSnapshot;
  students: ResultStudent[];
  durationS: number;
  receivedAt: string;
  device: string | null;
  fileSha256: string;
  answers: AnswerDetail[];
  events: { t: number; kind: string }[];
}

export async function getSubmission(db: Store, id: string): Promise<SubmissionDetail | null> {
  const [s] = await db.select<{ id: string; exam_version_id: string; duration_s: number; received_at: string; device: string | null; file_sha256: string }>(
    'SELECT id, exam_version_id, duration_s, received_at, device, file_sha256 FROM submissions WHERE id = ?',
    [id],
  );
  if (!s) return null;
  const version = await getExamVersion(db, s.exam_version_id);
  if (!version) return null;
  const answers = await db.select<{
    id: string;
    item_position: number;
    response: string | null;
    max_points: number;
    auto_points: number | null;
    ai_points: number | null;
    override_points: number | null;
    override_reason: string | null;
    final_points: number;
    status: string;
  }>('SELECT * FROM answers WHERE submission_id = ? ORDER BY item_position', [id]);
  const students = await db.select<{ id: string; last_name: string; first_name: string; class_name: string; order_number: number | null; massar_code: string | null }>(
    `SELECT st.id, st.last_name, st.first_name, c.name AS class_name, st.order_number, st.massar_code
       FROM submission_students ss JOIN students st ON st.id = ss.student_id JOIN classes c ON c.id = st.class_id WHERE ss.submission_id = ?`,
    [id],
  );
  const events = await db.select<{ t: number; kind: string }>('SELECT t, kind FROM telemetry_events WHERE submission_id = ? ORDER BY t', [id]);
  const ai = await aiDetails(db, id);
  const num = (x: number | null) => (x === null ? null : Number(x));
  return {
    id: s.id,
    examVersionId: s.exam_version_id,
    snapshot: version.snapshot,
    students: students.map((r) => ({ id: r.id, lastName: r.last_name, firstName: r.first_name, className: r.class_name, orderNumber: num(r.order_number), massarCode: r.massar_code })),
    durationS: Number(s.duration_s),
    receivedAt: s.received_at,
    device: s.device,
    fileSha256: s.file_sha256,
    answers: answers.map((a) => ({
      id: a.id,
      pos: Number(a.item_position),
      response: a.response === null ? undefined : JSON.parse(a.response),
      maxPoints: Number(a.max_points),
      autoPoints: num(a.auto_points),
      aiPoints: num(a.ai_points),
      overridePoints: num(a.override_points),
      overrideReason: a.override_reason,
      finalPoints: Number(a.final_points),
      status: a.status,
      ai: ai.get(a.id) ?? null,
    })),
    events: events.map((e) => ({ t: Number(e.t), kind: e.kind })),
  };
}

/**
 * Teacher override of one answer's points. A reason is mandatory (the database enforces it
 * too) and both values land in the activity log, so every grade change is explainable later.
 * `points: null` removes the override and returns to the automatic grade.
 */
export async function overrideAnswer(db: Store, answerId: string, points: number | null, reason: string): Promise<void> {
  const why = reason.replace(/\s+/g, ' ').trim();
  await db.write(async (tx) => {
    const [a] = await db.select<{ submission_id: string; item_position: number; max_points: number; final_points: number; auto_points: number | null; ai_points: number | null; status: string }>(
      'SELECT submission_id, item_position, max_points, final_points, auto_points, ai_points, status FROM answers WHERE id = ?',
      [answerId],
    );
    if (!a) throw new RepoError('not_found', 'Answer not found', 'err.notFound');
    const base = { answerId, submissionId: a.submission_id, pos: Number(a.item_position), from: Number(a.final_points) };
    if (points === null) {
      const status = a.auto_points === null && a.ai_points === null ? 'needs_ai' : 'graded';
      tx.exec('UPDATE answers SET override_points = NULL, override_reason = NULL, status = ? WHERE id = ?', [status, answerId]);
      tx.log({ kind: 'grade.override_cleared', entity: `answer:${answerId}`, payload: { ...base, reason: why || null }, evidence: [] });
      return;
    }
    if (!why) throw new RepoError('invalid', 'A reason is required', 'err.reasonRequired');
    if (!(points >= 0 && points <= Number(a.max_points))) throw new RepoError('invalid', 'Points out of range', 'err.pointsRange');
    tx.exec("UPDATE answers SET override_points = ?, override_reason = ?, status = 'reviewed' WHERE id = ?", [points, why, answerId]);
    tx.log({ kind: 'grade.overridden', entity: `answer:${answerId}`, payload: { ...base, to: points, reason: why }, evidence: [] });
  });
}

/** Removes a submission (e.g. to accept a corrected file in its place). Logged with the reason. */
export async function deleteSubmission(db: Store, id: string, reason: string): Promise<void> {
  const why = reason.replace(/\s+/g, ' ').trim();
  if (!why) throw new RepoError('invalid', 'A reason is required', 'err.reasonRequired');
  await db.write(async (tx) => {
    const [s] = await db.select<{ file_sha256: string; exam_version_id: string }>('SELECT file_sha256, exam_version_id FROM submissions WHERE id = ?', [id]);
    if (!s) throw new RepoError('not_found', 'Submission not found', 'err.notFound');
    const students = (await db.select<{ student_id: string }>('SELECT student_id FROM submission_students WHERE submission_id = ?', [id])).map((r) => r.student_id);
    tx.exec('DELETE FROM submissions WHERE id = ?', [id]);
    tx.log({ kind: 'submission.deleted', entity: `submission:${id}`, payload: { examVersionId: s.exam_version_id, fileSha256: s.file_sha256, students, reason: why }, evidence: [s.file_sha256] });
  });
}

export interface ChecklistRow {
  studentId: string;
  orderNumber: number | null;
  lastName: string;
  firstName: string;
  submissionId: string | null;
}

/** Who has handed in for this exam (any version), class by class: the live collection checklist. */
export async function collectionChecklist(db: Store, examId: string, classId: string): Promise<ChecklistRow[]> {
  const rows = await db.select<{ id: string; order_number: number | null; last_name: string; first_name: string; sub: string | null }>(
    `SELECT st.id, st.order_number, st.last_name, st.first_name,
            (SELECT ss.submission_id FROM submission_students ss JOIN submissions s ON s.id = ss.submission_id JOIN exam_versions v ON v.id = s.exam_version_id
              WHERE ss.student_id = st.id AND v.exam_id = ? LIMIT 1) AS sub
       FROM students st WHERE st.class_id = ? AND st.archived_at IS NULL
      ORDER BY st.order_number IS NULL, st.order_number, st.last_name`,
    [examId, classId],
  );
  return rows.map((r) => ({ studentId: r.id, orderNumber: r.order_number === null ? null : Number(r.order_number), lastName: r.last_name, firstName: r.first_name, submissionId: r.sub }));
}
