import { newId } from '@fairmark/core/ids';
import type { RosterStudent } from '@fairmark/core/roster';
import type { Store } from '../store.ts';

export interface ClassSummary {
  id: string;
  name: string;
  schoolYear: string;
  studentCount: number;
}

export interface Student {
  id: string;
  classId: string;
  massarCode: string | null;
  lastName: string;
  firstName: string;
  orderNumber: number | null;
}

/** Moroccan school years start in September: 14 Nov 2026 → "2026-2027". */
export function schoolYearOf(date: Date): string {
  const y = date.getFullYear();
  return date.getMonth() >= 8 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
}

export async function listClasses(db: Store, schoolYear?: string): Promise<ClassSummary[]> {
  const rows = await db.select<{ id: string; name: string; school_year: string; n: number }>(
    `SELECT c.id, c.name, c.school_year, (SELECT COUNT(*) FROM students s WHERE s.class_id = c.id AND s.archived_at IS NULL) AS n
       FROM classes c ${schoolYear ? 'WHERE c.school_year = ?' : ''} ORDER BY c.school_year DESC, c.name COLLATE NOCASE`,
    schoolYear ? [schoolYear] : [],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, schoolYear: r.school_year, studentCount: Number(r.n) }));
}

export async function listStudents(db: Store, classId: string): Promise<Student[]> {
  const rows = await db.select<{ id: string; class_id: string; massar_code: string | null; last_name: string; first_name: string; order_number: number | null }>(
    `SELECT id, class_id, massar_code, last_name, first_name, order_number FROM students
      WHERE class_id = ? AND archived_at IS NULL ORDER BY order_number IS NULL, order_number, last_name, first_name`,
    [classId],
  );
  return rows.map((r) => ({
    id: r.id,
    classId: r.class_id,
    massarCode: r.massar_code,
    lastName: r.last_name,
    firstName: r.first_name,
    orderNumber: r.order_number === null ? null : Number(r.order_number),
  }));
}

export interface RosterImportInput {
  schoolYear: string;
  classes: { name: string; students: RosterStudent[] }[];
  /** e.g. the file name, recorded in the activity log. */
  source?: string;
}

export interface RosterImportResult {
  classesCreated: number;
  studentsAdded: number;
  studentsUpdated: number;
  studentsUnchanged: number;
}

const key = (last: string, first: string) => `${last}\u0000${first}`.normalize('NFC').toLowerCase();

/**
 * Upserts classes and students. A student is matched by Massar code when there is one,
 * otherwise by name within the class, so re-importing an updated export is safe.
 */
export async function importRoster(db: Store, input: RosterImportInput): Promise<RosterImportResult> {
  const result: RosterImportResult = { classesCreated: 0, studentsAdded: 0, studentsUpdated: 0, studentsUnchanged: 0 };
  await db.write(async (tx) => {
    const perClass: Record<string, number> = {};
    // Statements are queued until commit, so classes created earlier in this import are tracked here.
    const createdInThisImport = new Map<string, string>();
    for (const cls of input.classes) {
      const name = cls.name.replace(/\s+/g, ' ').trim();
      if (!name) continue;
      const [row] = await db.select<{ id: string }>('SELECT id FROM classes WHERE name = ? AND school_year = ?', [name, input.schoolYear]);
      let classId = row?.id ?? createdInThisImport.get(name.toLowerCase());
      if (!classId) {
        classId = newId();
        createdInThisImport.set(name.toLowerCase(), classId);
        tx.exec('INSERT INTO classes (id, name, school_year) VALUES (?, ?, ?)', [classId, name, input.schoolYear]);
        result.classesCreated++;
      }
      const existing = classId ? await db.select<{ id: string; massar_code: string | null; last_name: string; first_name: string; order_number: number | null; class_id: string }>(
        'SELECT id, massar_code, last_name, first_name, order_number, class_id FROM students WHERE class_id = ? OR massar_code IN (SELECT value FROM json_each(?))',
        [classId, JSON.stringify(cls.students.map((s) => s.massarCode).filter(Boolean))],
      ) : [];
      const byCode = new Map(existing.filter((e) => e.massar_code).map((e) => [e.massar_code!, e]));
      const byName = new Map(existing.filter((e) => e.class_id === classId).map((e) => [key(e.last_name, e.first_name), e]));

      for (const s of cls.students) {
        const match = (s.massarCode && byCode.get(s.massarCode)) || byName.get(key(s.lastName, s.firstName));
        if (!match) {
          tx.exec('INSERT INTO students (id, class_id, massar_code, last_name, first_name, order_number) VALUES (?, ?, ?, ?, ?, ?)', [
            newId(),
            classId,
            s.massarCode,
            s.lastName,
            s.firstName,
            s.orderNumber,
          ]);
          result.studentsAdded++;
        } else if (
          match.class_id !== classId ||
          match.last_name !== s.lastName ||
          match.first_name !== s.firstName ||
          (match.order_number === null ? null : Number(match.order_number)) !== s.orderNumber ||
          (s.massarCode !== null && match.massar_code !== s.massarCode)
        ) {
          tx.exec('UPDATE students SET class_id = ?, massar_code = COALESCE(?, massar_code), last_name = ?, first_name = ?, order_number = ?, archived_at = NULL WHERE id = ?', [
            classId,
            s.massarCode,
            s.lastName,
            s.firstName,
            s.orderNumber,
            match.id,
          ]);
          result.studentsUpdated++;
        } else result.studentsUnchanged++;
      }
      perClass[name] = cls.students.length;
    }
    tx.log({ kind: 'roster.imported', entity: null, payload: { schoolYear: input.schoolYear, source: input.source ?? null, classes: perClass, ...result }, evidence: [] });
  });
  return result;
}
