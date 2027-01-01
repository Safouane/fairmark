import { invoke, isTauri } from '@tauri-apps/api/core';
import { base64ToBytes } from '@fairmark/core/media';
import { sha256Hex } from '@fairmark/core/log';
import { readV1Dump, type V1Dump } from '@fairmark/core/v1';
import { importV1, putMedia, schoolYearOf, type Store, type V1ImportReport } from '@fairmark/db';
import { compressImage } from './media/compress.ts';
import { backupDatabase } from './platform/tauri-driver.ts';

export interface V1Source {
  dump: V1Dump;
  sha256: string;
  /** Where the data came from (folder or file name), for the screen. */
  label: string;
  /** A question image, or null when it is missing (the report counts it). */
  image(path: string): Promise<Blob | null>;
}

/** Desktop: the ExamForger folder (db.sqlite3 + media/), read-only through Rust. */
export async function loadV1Folder(dir: string): Promise<V1Source> {
  const data = await invoke<{ dbSha256: string; tables: Record<string, Record<string, unknown>[]> }>('read_v1', { dir });
  const dump = await readV1Dump(async (sql) => {
    const table = /FROM (\w+)/.exec(sql)?.[1] ?? '';
    if (!(table in data.tables)) throw new Error('missing table');
    return data.tables[table]!;
  });
  return {
    dump,
    sha256: data.dbSha256,
    label: dir,
    image: async (path) => {
      const b64 = await invoke<string | null>('read_v1_image', { dir, path });
      return b64 ? new Blob([base64ToBytes(b64) as BlobPart]) : null;
    },
  };
}

/** Browser preview: a db.sqlite3 file chosen by hand (images are not available there). */
export async function loadV1File(file: File): Promise<V1Source> {
  if (!import.meta.env.DEV) throw new Error('File preview import is only available in development mode');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { openDatabaseBytes } = await import('./platform/browser-driver.ts');
  const v1 = await openDatabaseBytes(bytes);
  try {
    return { dump: await readV1Dump(v1.select), sha256: sha256Hex(bytes), label: file.name, image: async () => null };
  } finally {
    v1.close();
  }
}

export interface V1Summary {
  banks: number;
  questions: number;
  exams: number;
  students: number;
  results: number;
  images: number;
}

export const summarize = (d: V1Dump): V1Summary => ({
  banks: d.banks.length,
  questions: d.questions.length,
  exams: d.exams.length,
  students: d.students.length,
  results: d.results.length,
  images: d.questions.filter((q) => q.image).length,
});

/**
 * Backs up the Fairmark database, stores the question images (compressed like any picture
 * added in the editor), then imports everything. `progress` receives a 0–1 fraction.
 */
export async function runV1Import(db: Store, src: V1Source, progress: (x: number, step: 'backup' | 'images' | 'data') => void): Promise<V1ImportReport> {
  if (isTauri()) {
    progress(0, 'backup');
    await backupDatabase('before-v1-import');
  }
  const media = new Map<string, string>();
  const paths = [...new Set(src.dump.questions.map((q) => q.image).filter((p): p is string => !!p))];
  for (const [i, path] of paths.entries()) {
    progress(i / Math.max(1, paths.length), 'images');
    try {
      const blob = await src.image(path);
      if (!blob) continue;
      const img = await compressImage(blob);
      media.set(path, (await putMedia(db, img)).info.sha256);
    } catch {
      /* unreadable picture: counted as missing in the report */
    }
  }
  progress(1, 'data');
  return importV1(db, { dump: src.dump, sourceSha256: src.sha256, media, schoolYear: schoolYearOf(new Date()) });
}
