import { invoke, isTauri } from '@tauri-apps/api/core';

/**
 * Saves a generated file. Desktop: native "Save as" dialog, written by Rust. Preview (browser):
 * a normal download. Returns false when the teacher cancels.
 */
export async function saveTextFile(fileName: string, contents: string, filter: { name: string; extensions: string[] }): Promise<boolean> {
  if (isTauri()) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const path = await save({ defaultPath: fileName, filters: [filter] });
    if (!path) return false;
    await invoke('write_text_file', { path, contents });
    return true;
  }
  download(fileName, new Blob([contents], { type: 'text/html;charset=utf-8' }));
  return true;
}

/** Same as saveTextFile for binary files (xlsx). The bytes cross to Rust as base64. */
export async function saveBinaryFile(fileName: string, bytes: Uint8Array, filter: { name: string; extensions: string[] }): Promise<boolean> {
  if (isTauri()) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    const path = await save({ defaultPath: fileName, filters: [filter] });
    if (!path) return false;
    const { bytesToBase64 } = await import('@fairmark/core/media');
    await invoke('write_binary_file', { path, base64: bytesToBase64(bytes) });
    return true;
  }
  download(fileName, new Blob([bytes as BlobPart]));
  return true;
}

function download(fileName: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
