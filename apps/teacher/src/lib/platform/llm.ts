import { invoke, isTauri } from '@tauri-apps/api/core';

/**
 * Transport to local AI runtimes. On the desktop every call goes through the Rust `llm_*`
 * commands (loopback only, no CSP change); in the browser preview it uses fetch, so the UI can be
 * developed against a llama-server or Ollama started by hand (`VITE_LLAMA_URL`).
 */

export interface HttpReply {
  status: number;
  body: string;
}

export async function http(method: 'GET' | 'POST', url: string, body?: unknown, timeoutS = 30): Promise<HttpReply> {
  const text = body === undefined ? undefined : JSON.stringify(body);
  if (isTauri()) return invoke<HttpReply>('llm_http', { method, url, body: text ?? null, timeoutS });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutS * 1000);
  try {
    const res = await fetch(url, { method, body: text, headers: text ? { 'content-type': 'application/json' } : undefined, signal: ctrl.signal });
    return { status: res.status, body: await res.text() };
  } finally {
    clearTimeout(timer);
  }
}

export interface SystemInfo {
  totalMemory: number;
  availableMemory: number;
  physicalCores: number;
  logicalCores: number;
}

export async function systemInfo(): Promise<SystemInfo | null> {
  if (isTauri()) return invoke<SystemInfo>('system_info');
  return null;
}

export interface ServerStatus {
  running: boolean;
  port: number | null;
  modelPath: string | null;
  exitCode: number | null;
  log: string[];
}

/** Dev preview only: a llama-server started by hand (e.g. http://127.0.0.1:18080). */
export const devServerUrl = (): string | null => (import.meta.env.DEV ? ((import.meta.env.VITE_LLAMA_URL as string | undefined) ?? null) : null);

export const canRunGguf = (): boolean => isTauri() || devServerUrl() !== null;

/** Starts (or reuses) the bundled llama-server for a model file; returns its base URL. */
export async function startServer(o: { modelPath: string; ctx: number; threads: number; serverPath: string | null }): Promise<string> {
  if (!isTauri()) {
    const url = devServerUrl();
    if (!url) throw Object.assign(new Error('AI runtime unavailable in the browser preview'), { key: 'ai.err.preview' });
    return url;
  }
  const port = await invoke<number>('llm_start', { modelPath: o.modelPath, ctx: o.ctx, threads: o.threads, serverPath: o.serverPath });
  return `http://127.0.0.1:${port}`;
}

export async function stopServer(): Promise<void> {
  if (isTauri()) await invoke('llm_stop');
}

export async function serverStatus(): Promise<ServerStatus | null> {
  return isTauri() ? invoke<ServerStatus>('llm_status') : null;
}

export interface ModelFile {
  path: string;
  name: string;
  size: number;
  sha256: string;
}

/** Lets the teacher choose a .gguf file (desktop). */
export async function pickModelFile(): Promise<string | null> {
  if (!isTauri()) return null;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const f = await open({ multiple: false, filters: [{ name: 'GGUF model', extensions: ['gguf'] }] });
  return typeof f === 'string' ? f : null;
}

/** Hashes the file and, with `copy`, copies it into the app's models folder (USB sticks get removed). */
export const importModelFile = (path: string, copy: boolean): Promise<ModelFile> => invoke<ModelFile>('import_model', { path, copy });

export const OLLAMA_URL = 'http://127.0.0.1:11434';

export interface OllamaModel {
  name: string;
  size: number;
}

/** Models installed in Ollama, or null when Ollama is not running. */
export async function ollamaModels(base = OLLAMA_URL): Promise<OllamaModel[] | null> {
  try {
    const r = await http('GET', `${base}/api/tags`, undefined, 3);
    if (r.status !== 200) return null;
    const j = JSON.parse(r.body) as { models?: { name: string; size: number }[] };
    return (j.models ?? []).map((m) => ({ name: m.name, size: m.size }));
  } catch {
    return null;
  }
}
