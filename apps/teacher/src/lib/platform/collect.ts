import { invoke, isTauri } from '@tauri-apps/api/core';
import type { ImportFile } from '@fairmark/db';

interface FoundFile {
  path: string;
  name: string;
  size: number;
  modifiedMs: number;
  key: string;
  text: string | null;
}

export const canPickFolders = (): boolean => isTauri();

/** Lets the teacher choose a folder (USB stick, LocalSend inbox). Desktop only. */
export async function pickFolder(): Promise<string | null> {
  if (!isTauri()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const dir = await open({ directory: true, multiple: false });
  return typeof dir === 'string' ? dir : null;
}

/** Reads the answer files in a folder and its subfolders, skipping `known` file keys. */
export async function readFolder(dir: string, known: string[] = []): Promise<{ files: ImportFile[]; keys: string[] }> {
  const found = await invoke<FoundFile[]>('read_submission_files', { dir, known });
  const readable = found.filter((f) => f.text !== null);
  return { files: readable.map((f) => ({ name: f.name, text: f.text! })), keys: readable.map((f) => f.key) };
}

/** Browser preview fallback: files chosen with a file input. */
export async function readPickedFiles(list: FileList | File[]): Promise<ImportFile[]> {
  const files = [...list].filter((f) => f.name.toLowerCase().endsWith('.json') && f.size <= 2 * 1024 * 1024);
  return Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() })));
}
