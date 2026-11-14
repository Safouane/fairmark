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
  const url = URL.createObjectURL(new Blob([contents], { type: 'text/html;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return true;
}
