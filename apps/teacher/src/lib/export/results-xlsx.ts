import type { ItemStats } from '@fairmark/core/analytics';
import type { ExamSnapshot } from '@fairmark/core/schema';
import type { ResultRow } from '@fairmark/db';
import { prefs, t } from '#lib/prefs.svelte.ts';
import { saveBinaryFile } from '#lib/platform/save-file.ts';

const XLSX = { name: 'Excel', extensions: ['xlsx'] };
const safe = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '').replace(/\s+/g, '_').slice(0, 100);
const sheetName = (s: string) =>
  s
    .replace(/[\\/?*[\]:]/g, '-')
    .replace(/^'+|'+$/g, '')
    .trim()
    .slice(0, 31) || 'Classe';

function uniqueSheetName(wb: { getWorksheet(name: string): unknown }, raw: string): string {
  const base = sheetName(raw);
  if (!wb.getWorksheet(base)) return base;
  for (let i = 2; i < 1000; i++) {
    const suffix = ` (${i})`;
    const candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
    if (!wb.getWorksheet(candidate)) return candidate;
  }
  return `${base.slice(0, 24)}-${Date.now().toString().slice(-6)}`;
}

/** Rows of a merged series carry the exam (paper) each student sat. */
type Row = ResultRow & { examTitle?: string };

/** One row per student (pair submissions give each partner the same mark), sorted by class then order number. */
function perStudent(rows: Row[]) {
  return rows
    .flatMap((r) => r.students.map((s) => ({ ...s, r })))
    .sort((a, b) => a.className.localeCompare(b.className) || (a.orderNumber ?? 9999) - (b.orderNumber ?? 9999) || a.lastName.localeCompare(b.lastName));
}

async function newWorkbook() {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Fairmark';
  wb.created = new Date();
  return wb;
}

/**
 * Results workbook: marks per class (one sheet each) and the item analysis. `exam` is the exam,
 * or the series when the rows of several parallel papers are merged (they then name their paper).
 */
export async function exportResultsWorkbook(exam: { title: string }, rows: Row[], items: ItemStats[], snapshot: ExamSnapshot | null): Promise<boolean> {
  const merged = rows.some((r) => r.examTitle);
  const wb = await newWorkbook();
  const rtl = prefs.lang === 'ar';
  const byClass = new Map<string, ReturnType<typeof perStudent>>();
  for (const s of perStudent(rows)) byClass.set(s.className, [...(byClass.get(s.className) ?? []), s]);

  for (const [cls, list] of byClass) {
    const ws = wb.addWorksheet(uniqueSheetName(wb, cls), { views: [{ rightToLeft: rtl, state: 'frozen', ySplit: 1 }] });
    ws.columns = [
      { header: t('students.order'), key: 'order', width: 6 },
      { header: t('students.code'), key: 'code', width: 14 },
      { header: t('students.last'), key: 'last', width: 22 },
      { header: t('students.first'), key: 'first', width: 22 },
      { header: t('results.mark'), key: 'on20', width: 10 },
      { header: t('results.points'), key: 'points', width: 10 },
      { header: t('results.max'), key: 'max', width: 8 },
      { header: t('results.pendingCol'), key: 'pending', width: 12 },
      { header: t('results.duration'), key: 'duration', width: 10 },
      { header: 'v', key: 'v', width: 4 },
      ...(merged ? [{ header: t('results.exam'), key: 'exam', width: 30 }] : []),
    ];
    ws.getRow(1).font = { bold: true };
    for (const s of list)
      ws.addRow({
        order: s.orderNumber,
        code: s.massarCode ?? '',
        last: s.lastName,
        first: s.firstName,
        on20: s.r.on20,
        points: s.r.points,
        max: s.r.max,
        pending: s.r.pending || '',
        duration: s.r.device === 'paper' ? '' : Math.round(s.r.durationS / 60),
        v: s.r.versionN,
        exam: s.r.examTitle ?? '',
      });
    ws.getColumn('on20').numFmt = '0.00';
  }

  if (items.length && snapshot) {
    const ws = wb.addWorksheet(uniqueSheetName(wb, t('results.items')), { views: [{ rightToLeft: rtl }] });
    ws.columns = [
      { header: '#', key: 'pos', width: 5 },
      { header: t('editor.type'), key: 'type', width: 26 },
      { header: t('results.difficulty'), key: 'p', width: 12 },
      { header: t('results.discrimination'), key: 'd', width: 14 },
      { header: t('results.answered'), key: 'a', width: 12 },
      { header: t('results.flags'), key: 'f', width: 40 },
    ];
    ws.getRow(1).font = { bold: true };
    for (const it of items)
      ws.addRow({ pos: it.pos, type: t(`type.${it.type as 'MCQ_SINGLE'}`), p: it.difficulty, d: it.discrimination ?? '', a: it.answeredRate, f: it.flags.map((f) => t(`results.flag.${f}`)).join(' · ') });
    ws.getColumn('p').numFmt = '0%';
    ws.getColumn('a').numFmt = '0%';
  }

  const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
  return saveBinaryFile(`${safe(exam.title)}_${t('results.title')}.xlsx`, bytes, XLSX);
}

/**
 * Marks laid out for Massar: one sheet per class, Massar code, names and the mark /20, in
 * class-list order. Massar's own notes template differs by year and subject, so this is a
 * sheet to copy from, not a file Massar imports directly.
 */
export async function exportMassarSheet(exam: { title: string }, rows: Row[]): Promise<boolean> {
  const wb = await newWorkbook();
  const byClass = new Map<string, ReturnType<typeof perStudent>>();
  for (const s of perStudent(rows)) byClass.set(s.className, [...(byClass.get(s.className) ?? []), s]);
  for (const [cls, list] of byClass) {
    const ws = wb.addWorksheet(uniqueSheetName(wb, cls), { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
    ws.columns = [
      { header: 'رقم', key: 'order', width: 6 },
      { header: 'رمز مسار', key: 'code', width: 14 },
      { header: 'النسب', key: 'last', width: 22 },
      { header: 'الاسم', key: 'first', width: 22 },
      { header: 'النقطة', key: 'note', width: 10 },
    ];
    ws.getRow(1).font = { bold: true };
    for (const s of list) ws.addRow({ order: s.orderNumber, code: s.massarCode ?? '', last: s.lastName, first: s.firstName, note: s.r.pending ? null : s.r.on20 });
    ws.getColumn('note').numFmt = '0.00';
  }
  const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
  return saveBinaryFile(`${safe(exam.title)}_Massar.xlsx`, bytes, XLSX);
}
