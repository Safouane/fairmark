import { isTauri } from '@tauri-apps/api/core';
import { localDate, migrate, seedDemoBank, seedDemoCurriculum, seedDemoPlanning, Store, systemClock, type Driver, type LogStatus } from '@fairmark/db';
import type { ChainVerdict } from '@fairmark/core/log';
import { localIsoDate } from '@fairmark/core/planning';
import { appInfo, backupDatabase, tauriDriver, type AppInfo } from './platform/tauri-driver.ts';

type Phase = 'starting' | 'ready' | 'unavailable' | 'error';

/**
 * App lifecycle: open the database, back it up when needed, migrate, write the genesis event.
 * - desktop: the Tauri shell, real SQLite file in %APPDATA%.
 * - preview (`pnpm dev` in a browser): SQLite WASM in memory with demo data, so the whole UI can
 *   be developed and tested without the desktop toolchain. Never part of production builds.
 */
class AppState {
  phase = $state<Phase>('starting');
  mode = $state<'desktop' | 'preview'>('desktop');
  error = $state<string | null>(null);
  info = $state<AppInfo | null>(null);
  log = $state<LogStatus | null>(null);
  verdict = $state<ChainVerdict | null>(null);
  /** Bumped after every write so pages can re-query. */
  revision = $state(0);
  #store: Store | null = null;
  #ready: Promise<Store>;
  #resolveReady!: (s: Store) => void;

  constructor() {
    this.#ready = new Promise((r) => (this.#resolveReady = r));
  }

  /** Resolves once the database is open and migrated. */
  get db(): Promise<Store> {
    return this.#ready;
  }

  get store(): Store | null {
    return this.#store;
  }

  async start() {
    try {
      let driver: Driver;
      if (isTauri()) {
        driver = tauriDriver;
        this.info = await appInfo();
        await migrate(driver, { backup: (label) => backupDatabase(label) });
      } else if (import.meta.env.DEV) {
        const { createBrowserDriver } = await import('./platform/browser-driver.ts');
        driver = await createBrowserDriver();
        this.mode = 'preview';
        await migrate(driver);
      } else {
        this.phase = 'unavailable';
        return;
      }
      const store = new Store(driver);
      const fresh = await store.ensureInitialized({ app: 'fairmark', version: this.info?.version ?? 'dev', mode: this.mode });
      if (this.mode === 'desktop') await this.dailyBackup(store);
      else if (fresh) {
        const objectives = await seedDemoCurriculum(store);
        await seedDemoBank(store, 5000, 42, objectives);
        await seedDemoPlanning(store, localIsoDate(Date.now()));
      }
      this.#store = store;
      this.#resolveReady(store);
      // Dev-only handle for measuring queries from the browser console.
      if (import.meta.env.DEV) {
        (globalThis as { __fairmarkStore?: Store }).__fairmarkStore = store;
        void import('./dev-tools.ts').then((m) => m.install(store));
      }
      await this.refreshLog();
      this.phase = 'ready';
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
      this.phase = 'error';
    }
  }

  /** Call after any write: refreshes the log card and notifies listening pages. */
  async changed() {
    this.revision++;
    this.verdict = null;
    await this.refreshLog();
  }

  async refreshLog() {
    if (!this.#store) return;
    this.log = await this.#store.status();
  }

  async verify() {
    if (!this.#store) return;
    this.verdict = await this.#store.verifyLog();
    await this.refreshLog();
  }

  async backupNow(): Promise<string | null> {
    return this.mode === 'desktop' && this.#store ? backupDatabase('manual') : null;
  }

  /** One automatic backup per calendar day, at first launch of the day. */
  private async dailyBackup(store: Store) {
    const today = localDate(systemClock.now(), systemClock.tz());
    if ((await store.getMeta('last_backup_date')) === today) return;
    await backupDatabase('daily');
    await store.setMeta('last_backup_date', today);
  }
}

export const app = new AppState();
