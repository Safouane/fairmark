import { importSubmissions, type ImportReport } from '@fairmark/db';
import { app } from './app-state.svelte.ts';
import { readFolder } from './platform/collect.ts';

const POLL_MS = 3000;

/**
 * Watches a folder for incoming answer files — typically LocalSend's download folder — and
 * imports them as they arrive. Every check is the normal import (seal, version, duplicates),
 * so a file sent twice or a stray file does no harm.
 */
class Inbox {
  folder = $state<string | null>(null);
  watching = $state(false);
  lastScan = $state<Date | null>(null);
  error = $state<string | null>(null);
  /** Outcomes since watching started (cumulative). */
  received = $state(0);
  lastReport = $state<ImportReport | null>(null);
  #known = new Set<string>();
  #timer: ReturnType<typeof setInterval> | undefined;
  #busy = false;

  async load() {
    const db = await app.db;
    this.folder = await db.getMeta('inbox_folder');
    if ((await db.getMeta('inbox_watching')) === '1' && this.folder) this.start();
  }

  async setFolder(dir: string) {
    const db = await app.db;
    await db.setMeta('inbox_folder', dir);
    this.folder = dir;
    this.#known.clear();
  }

  async start() {
    if (!this.folder || this.watching) return;
    this.watching = true;
    this.error = null;
    await (await app.db).setMeta('inbox_watching', '1');
    if (!this.watching) return;
    await this.scan();
    if (!this.watching) return;
    clearInterval(this.#timer);
    this.#timer = setInterval(() => void this.scan(), POLL_MS);
  }

  async stop() {
    this.watching = false;
    clearInterval(this.#timer);
    this.#timer = undefined;
    await (await app.db).setMeta('inbox_watching', '0');
  }

  async scan() {
    if (!this.folder || this.#busy) return;
    this.#busy = true;
    try {
      const { files, keys } = await readFolder(this.folder, [...this.#known]);
      for (const k of keys) this.#known.add(k);
      if (files.length) {
        const report = await importSubmissions(await app.db, files);
        this.received += report.counts.imported;
        this.lastReport = report;
        if (report.counts.imported) await app.changed();
      }
      this.lastScan = new Date();
      this.error = null;
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
    } finally {
      this.#busy = false;
    }
  }
}

export const inbox = new Inbox();
