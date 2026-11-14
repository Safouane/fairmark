/** One worksheet as plain cells (what the Rust `read_workbook` command returns). */
export interface Sheet {
  name: string;
  rows: (string | number | boolean | null)[][];
}

export interface RosterMapping {
  /** First data row, 1-based (Massar exports start at row 11). */
  startRow: number;
  colOrder: string;
  colCode: string | null;
  colLast: string;
  colFirst: string;
}

/** Defaults matching Massar class-list exports (and v1's importer). */
export const MASSAR_MAPPING: RosterMapping = { startRow: 11, colOrder: 'A', colCode: 'B', colLast: 'C', colFirst: 'D' };

export interface RosterStudent {
  orderNumber: number | null;
  massarCode: string | null;
  lastName: string;
  firstName: string;
}

export interface RosterClass {
  sheet: string;
  /** Proposed class name (the sheet name); the teacher can edit it before importing. */
  name: string;
  students: RosterStudent[];
}

export interface RosterParse {
  classes: RosterClass[];
  warnings: string[];
}

/** "A" → 0, "AA" → 26. */
export function columnIndex(col: string): number {
  const s = col.trim().toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(s)) throw new Error(`Invalid column "${col}"`);
  let n = 0;
  for (const c of s) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

/** Massar student codes: one letter followed by 9 digits, e.g. J130012345. */
export const MASSAR_CODE = /^[A-Z]\d{9}$/;

const cellText = (v: unknown): string => (v === null || v === undefined ? '' : String(v)).replace(/\s+/g, ' ').trim();

/**
 * Reads class lists from spreadsheet sheets. Every sheet is one class (Massar exports one
 * sheet per class). Rows without both names are skipped silently: headers, footers, blank lines.
 */
export function parseRoster(sheets: Sheet[], mapping: RosterMapping = MASSAR_MAPPING): RosterParse {
  const iOrder = columnIndex(mapping.colOrder);
  const iCode = mapping.colCode ? columnIndex(mapping.colCode) : null;
  const iLast = columnIndex(mapping.colLast);
  const iFirst = columnIndex(mapping.colFirst);
  const warnings: string[] = [];
  const classes: RosterClass[] = [];
  const seenCodes = new Map<string, string>();

  for (const sheet of sheets) {
    const students: RosterStudent[] = [];
    sheet.rows.slice(Math.max(0, mapping.startRow - 1)).forEach((row, i) => {
      const rowNumber = mapping.startRow + i;
      const lastName = cellText(row[iLast]);
      const firstName = cellText(row[iFirst]);
      if (!lastName || !firstName || lastName.toLowerCase() === 'nan' || firstName.toLowerCase() === 'nan') return;

      const orderRaw = cellText(row[iOrder]);
      const order = orderRaw === '' ? null : Number.parseInt(orderRaw, 10);
      let code: string | null = iCode === null ? null : cellText(row[iCode]).toUpperCase() || null;
      if (code && !MASSAR_CODE.test(code)) {
        warnings.push(`${sheet.name}, row ${rowNumber}: "${code}" is not a Massar code; imported without code.`);
        code = null;
      }
      if (code) {
        const where = `${sheet.name}, row ${rowNumber}`;
        const prev = seenCodes.get(code);
        if (prev) {
          warnings.push(`${where}: code ${code} already used at ${prev}; imported without code.`);
          code = null;
        } else seenCodes.set(code, where);
      }
      students.push({ orderNumber: Number.isFinite(order) ? order : null, massarCode: code, lastName, firstName });
    });
    if (students.length > 0) classes.push({ sheet: sheet.name, name: sheet.name.trim(), students });
    else warnings.push(`Sheet "${sheet.name}": no students found from row ${mapping.startRow}.`);
  }
  return { classes, warnings };
}
