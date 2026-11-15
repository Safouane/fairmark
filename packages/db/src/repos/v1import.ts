import { newId } from '@fairmark/core/ids';
import { canonicalize, sha256Hex } from '@fairmark/core/log';
import { Question } from '@fairmark/core/schema';
import { htmlToText } from '@fairmark/core/text';
import {
  convertQuestion,
  convertResponse,
  examConfig,
  examQuestionOrder,
  parseResultStudent,
  parseSubmission,
  splitName,
  v1Points,
  type ConvertWarning,
  type V1Dump,
  type V1Question,
  type V1Result,
} from '@fairmark/core/v1';
import type { Store } from '../store.ts';
import { RepoError } from './banks.ts';
import { createExam, getExamVersion, publishExam, setExamItems } from './exams.ts';
import { importRoster, listClasses, listStudents } from './roster.ts';

const round2 = (x: number) => Math.round(x * 100) / 100;
/** Class for students named in v1 result files but missing from the v1 roster. */
export const V1_UNLISTED_CLASS = 'ExamForger v1';

export interface V1ImportInput {
  dump: V1Dump;
  /** sha256 of the v1 db.sqlite3 file: the same database is never imported twice. */
  sourceSha256: string;
  /** v1 image path (as stored in the question row) → sha256 of the image already stored in media. */
  media: Map<string, string>;
  schoolYear: string;
}

export interface V1ImportReport {
  banks: number;
  questions: number;
  skipped: { v1Id: number; reason: ConvertWarning; text: string }[];
  warnings: { v1Id: number; warning: ConvertWarning }[];
  missingImages: number;
  classes: number;
  students: number;
  unlistedStudents: string[];
  exams: number;
  versions: number;
  submissions: number;
  answers: number;
  aiGrades: number;
  teacherChanges: number;
  /** Results whose total differs from what v1 stored (v1 let questions change after results). */
  mismatches: { student: string; exam: string; v1: number; fairmark: number }[];
}

const key = (last: string, first: string) => `${last} ${first}`.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Imports a whole ExamForger v1 database: banks, questions (math and [blanks] converted,
 * images attached), the roster, exams (published as frozen versions when they have results)
 * and results with every answer's points exactly as v1 gave them.
 */
export async function importV1(db: Store, input: V1ImportInput): Promise<V1ImportReport> {
  const { dump } = input;
  const marker = `v1_import:${input.sourceSha256}`;
  const state = await db.getMeta(marker);
  if (state === 'done') throw new RepoError('duplicate', 'This v1 database was already imported', 'err.v1AlreadyImported');
  if (state === 'started') throw new RepoError('invalid', 'A previous import of this database stopped halfway', 'err.v1Interrupted');
  await db.setMeta(marker, 'started');

  const report: V1ImportReport = { banks: 0, questions: 0, skipped: [], warnings: [], missingImages: 0, classes: 0, students: 0, unlistedStudents: [], exams: 0, versions: 0, submissions: 0, answers: 0, aiGrades: 0, teacherChanges: 0, mismatches: [] };

  // 1. banks and questions, in one transaction
  const bankIds = new Map<number, string>();
  const questionIds = new Map<number, string>(); // v1 id → Fairmark id
  const optionMaps = new Map<number, Map<number, string>>();
  const v1ById = new Map(dump.questions.map((q) => [q.id, q]));
  await db.write((tx) => {
    const now = new Date().toISOString();
    for (const b of dump.banks) {
      const id = newId();
      bankIds.set(b.id, id);
      tx.exec('INSERT INTO banks (id, name, created_at) VALUES (?, ?, ?)', [id, (b.name || 'Banque v1').replace(/\s+/g, ' ').trim().slice(0, 200), now]);
      report.banks++;
    }
    for (const q of dump.questions) {
      const bankId = bankIds.get(q.bank_id);
      if (!bankId) continue;
      let imageSha: string | null = null;
      if (q.image) {
        imageSha = input.media.get(q.image) ?? null;
        if (!imageSha) report.missingImages++;
      }
      const c = convertQuestion(q, dump.options, imageSha);
      if ('skipped' in c) {
        report.skipped.push({ v1Id: q.id, reason: c.skipped, text: htmlToText(q.content).slice(0, 120) });
        continue;
      }
      const parsed = Question.safeParse({ ...c.question, id: newId() });
      if (!parsed.success) {
        report.skipped.push({ v1Id: q.id, reason: 'unknown_type', text: htmlToText(q.content).slice(0, 120) });
        continue;
      }
      const fq = parsed.data;
      for (const w of c.warnings) report.warnings.push({ v1Id: q.id, warning: w });
      tx.exec(
        `INSERT INTO questions (id, bank_id, type, stem_html, stem_text, payload, points, difficulty, model_answer, rubric, revision, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [fq.id, bankId, fq.payload.type, fq.stemHtml, htmlToText(fq.stemHtml), canonicalize(fq.payload), fq.points, fq.difficulty, fq.modelAnswer ?? null, fq.rubric ? canonicalize(fq.rubric) : null, now, now],
      );
      questionIds.set(q.id, fq.id);
      optionMaps.set(q.id, c.optionIds);
      report.questions++;
    }
  });

  // 2. roster (classes as named in v1), then students named only in result files
  const byClass = new Map<string, { orderNumber: number | null; massarCode: null; lastName: string; firstName: string }[]>();
  for (const s of dump.students) {
    const list = byClass.get(s.class_name) ?? [];
    list.push({ orderNumber: s.order_number ? Number(s.order_number) : null, massarCode: null, ...splitName(s.full_name) });
    byClass.set(s.class_name, list);
  }
  if (byClass.size) {
    const r = await importRoster(db, { schoolYear: input.schoolYear, source: 'ExamForger v1', classes: [...byClass].map(([name, students]) => ({ name, students })) });
    report.classes = r.classesCreated;
    report.students = r.studentsAdded + r.studentsUpdated + r.studentsUnchanged;
  }
  const v1Students = new Map(dump.students.map((s) => [s.student_id, s]));
  const v1ByName = new Map<string, (typeof dump.students)[number][]>();
  for (const s of dump.students) v1ByName.set(key(s.full_name, ''), [...(v1ByName.get(key(s.full_name, '')) ?? []), s]);
  const unlisted = new Set<string>();
  for (const r of dump.results) {
    const p = parseResultStudent(r.student_name);
    const known = (p.studentId && v1Students.get(p.studentId)) || (v1ByName.get(key(p.fullName, ''))?.length === 1 ? v1ByName.get(key(p.fullName, ''))![0] : undefined);
    if (!known) unlisted.add(p.fullName);
  }
  if (unlisted.size) {
    await importRoster(db, { schoolYear: input.schoolYear, source: 'ExamForger v1 (results only)', classes: [{ name: V1_UNLISTED_CLASS, students: [...unlisted].map((n, i) => ({ orderNumber: i + 1, massarCode: null, ...splitName(n) })) }] });
    report.unlistedStudents = [...unlisted];
  }
  // Fairmark id for each v1 result name
  const fairmarkId = new Map<string, string>(); // `${class}|${last first}` → id
  for (const c of await listClasses(db, input.schoolYear)) for (const s of await listStudents(db, c.id)) fairmarkId.set(`${c.name}|${key(s.lastName, s.firstName)}`, s.id);
  const studentFor = (resultName: string): string | null => {
    const p = parseResultStudent(resultName);
    const v = (p.studentId && v1Students.get(p.studentId)) || (v1ByName.get(key(p.fullName, ''))?.length === 1 ? v1ByName.get(key(p.fullName, ''))![0] : undefined);
    const n = splitName(v ? v.full_name : p.fullName);
    return fairmarkId.get(`${v ? v.class_name : V1_UNLISTED_CLASS}|${key(n.lastName, n.firstName)}`) ?? null;
  };

  // 3. exams: drafts, published as a version when they have results or were published in v1
  const versionOf = new Map<number, string>();
  for (const e of dump.exams) {
    const order = examQuestionOrder(e, dump.examQuestions).filter((id) => questionIds.has(id));
    const id = await createExam(db, { title: (e.title || 'Examen v1').slice(0, 200), config: examConfig(e) });
    report.exams++;
    if (!order.length) continue;
    await setExamItems(db, id, order.map((qid) => ({ questionId: questionIds.get(qid)! })));
    const hasResults = dump.results.some((r) => r.exam_id === e.id);
    if (hasResults || e.is_published === 1 || e.is_published === true) {
      const v = await publishExam(db, id);
      versionOf.set(e.id, v.id);
      report.versions++;
    }
  }

  // 4. results: one submission per file (a pair's two results share one file), every answer's v1 points kept
  const groups = new Map<string, V1Result[]>();
  for (const r of dump.results) {
    if (!versionOf.has(r.exam_id)) continue;
    const k = `${r.exam_id}|${r.submission_data}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const examTitle = new Map(dump.exams.map((e) => [e.id, e.title]));
  await db.write(async (tx) => {
    const existing = new Set((await db.select<{ file_sha256: string }>('SELECT file_sha256 FROM submissions')).map((r) => r.file_sha256));
    for (const rs of groups.values()) {
      const first = rs[0]!;
      const sub = parseSubmission(first);
      const version = await getExamVersion(db, versionOf.get(first.exam_id)!);
      if (!sub || !version) continue;
      const sha = sha256Hex(first.submission_data);
      if (existing.has(sha)) continue;
      existing.add(sha);
      const students = [...new Set(rs.map((r) => studentFor(r.student_name)).filter((x): x is string => !!x))];
      if (!students.length) continue;
      const id = newId();
      tx.exec('INSERT INTO submissions (id, exam_version_id, file_sha256, raw, duration_s, device, received_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
        id,
        version.snapshot.examVersionId,
        sha,
        first.submission_data,
        sub.durationS,
        'ExamForger v1',
        toIso(first.submitted_at),
      ]);
      for (const st of students) tx.exec('INSERT INTO submission_students (submission_id, student_id) VALUES (?, ?)', [id, st]);
      for (let i = 0; i < sub.events; i++) tx.exec('INSERT INTO telemetry_events (submission_id, t, kind) VALUES (?, ?, ?)', [id, i, 'blur']);

      let total = 0;
      for (const item of version.snapshot.items) {
        const v1q = [...questionIds].find(([, fid]) => fid === item.questionId)?.[0];
        const q = v1q === undefined ? undefined : (v1ById.get(v1q) as V1Question);
        if (!q) continue;
        const raw = sub.answers[String(q.id)];
        const response = convertResponse(q, dump.options, raw, optionMaps.get(q.id) ?? new Map(), item.matchTokens);
        const auto = v1Points(q, dump.options, raw);
        const ai = sub.aiGrades[String(q.id)];
        let status: string;
        let autoPts: number | null = null;
        let aiPts: number | null = null;
        let override: number | null = null;
        let reason: string | null = null;
        if (auto !== null) {
          autoPts = round2(raw === undefined ? 0 : auto);
          status = raw === undefined ? 'unanswered' : 'graded';
        } else if (raw === undefined || raw === '') status = 'unanswered';
        else status = ai ? 'graded' : 'needs_ai';
        if (ai) {
          if (ai.manual) {
            override = round2(Math.max(0, Math.min(item.points, ai.points)));
            reason = 'Note ajustée dans ExamForger v1';
            status = 'reviewed';
            report.teacherChanges++;
          } else if (auto === null) {
            aiPts = round2(ai.points);
            report.aiGrades++;
          }
        }
        total += override ?? aiPts ?? autoPts ?? 0;
        tx.exec('INSERT INTO answers (id, submission_id, item_position, response, max_points, auto_points, ai_points, override_points, override_reason, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
          newId(),
          id,
          item.pos,
          response === undefined ? null : JSON.stringify(response),
          item.points,
          autoPts,
          aiPts,
          override,
          reason,
          status,
        ]);
        report.answers++;
      }
      report.submissions++;
      if (Math.abs(round2(total) - round2(sub.storedScore)) > 0.01)
        report.mismatches.push({ student: rs.map((r) => parseResultStudent(r.student_name).fullName).join(' & '), exam: examTitle.get(first.exam_id) ?? '', v1: round2(sub.storedScore), fairmark: round2(total) });
    }
    tx.exec('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [marker, 'done']);
    tx.log({
      kind: 'v1.imported',
      entity: null,
      payload: {
        banks: report.banks,
        questions: report.questions,
        skipped: report.skipped.length,
        students: report.students,
        unlistedStudents: report.unlistedStudents.length,
        exams: report.exams,
        versions: report.versions,
        submissions: report.submissions,
        aiGrades: report.aiGrades,
        teacherChanges: report.teacherChanges,
        mismatches: report.mismatches.length,
      },
      evidence: [input.sourceSha256],
    });
  });
  return report;
}

function toIso(s: string | null | undefined): string {
  const t = s ? Date.parse(s.includes('T') || s.endsWith('Z') ? s : `${s.replace(' ', 'T')}Z`) : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : new Date().toISOString();
}
