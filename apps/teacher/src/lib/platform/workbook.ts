import { invoke, isTauri } from '@tauri-apps/api/core';
import type { Sheet } from '@fairmark/core/roster';

/**
 * Lets the teacher pick a spreadsheet (xlsx, xls, ods) and returns its sheets as plain
 * cells. Parsing happens in Rust (calamine), so old .xls exports work too and nothing is
 * uploaded anywhere. Returns null when the dialog is cancelled.
 */
export async function pickWorkbook(): Promise<{ fileName: string; sheets: Sheet[] } | null> {
  if (!isTauri()) throw new Error('Spreadsheet import needs the desktop app.');
  const { open } = await import('@tauri-apps/plugin-dialog');
  const path = await open({ multiple: false, directory: false, filters: [{ name: 'Excel / Massar', extensions: ['xlsx', 'xls', 'xlsm', 'ods'] }] });
  if (!path || Array.isArray(path)) return null;
  const sheets = await invoke<Sheet[]>('read_workbook', { path });
  return { fileName: path.split(/[\\/]/).pop() ?? path, sheets };
}

/** Massar-like sample (header block, then rows from line 11) for trying the import flow. */
export function sampleWorkbook(): { fileName: string; sheets: Sheet[] } {
  const header = (cls: string): Sheet['rows'] => [
    ['المملكة المغربية', null, null, null],
    ['وزارة التربية الوطنية', null, null, null],
    [null, null, null, null],
    ['لائحة التلاميذ', null, null, null],
    [`القسم : ${cls}`, null, null, null],
    [null, null, null, null],
    ['السنة الدراسية : 2026/2027', null, null, null],
    [null, null, null, null],
    [null, null, null, null],
    ['رقم', 'رمز التلميذ', 'النسب', 'الاسم'],
  ];
  const names: [string, string][] = [
    ['El Amrani', 'Yasmine'],
    ['Benali', 'Omar'],
    ['Tazi', 'Salma'],
    ['Alaoui', 'Mehdi'],
    ['Bennani', 'Imane'],
    ['Chraibi', 'Youssef'],
    ['Fassi', 'Nour'],
    ['Idrissi', 'Hamza'],
    ['Kettani', 'Aya'],
    ['Lahlou', 'Adam'],
  ];
  const rows = (offset: number, n: number): Sheet['rows'] =>
    names.slice(0, n).map(([last, first], i) => [i + 1, `J${String(130000000 + offset + i).padStart(9, '0')}`, last, first]);
  return {
    fileName: 'exemple_massar.xlsx',
    sheets: [
      { name: 'TC-3', rows: [...header('TC-3'), ...rows(100, 10)] },
      { name: '1BAC-SE-2', rows: [...header('1BAC-SE-2'), ...rows(200, 7), ['Total', null, null, null]] },
    ],
  };
}
