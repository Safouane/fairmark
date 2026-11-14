import { isTauri } from '@tauri-apps/api/core';
import { localDate, migrate, Store, systemClock, type LogStatus } from '@fairmark/db';
import type { ChainVerdict } from '@fairmark/core/log';
import { appInfo, backupDatabase, tauriDriver, type AppInfo } from './platform/tauri-driver.ts';

type Phase = 'starting' | 'ready' | 'browser' | 'error';

/**
 * App lifecycle: open the database, back it up when needed, migrate, write the genesis event.
 * Outside the Tauri shell (plain `vite dev` in a browser) there is no database; the UI still
 * renders so layout work can happen without the desktop toolchain.
 */
class AppState {
  phase = $state<Phase>('starting');
  error = $state<string | null>(null);
  info = $state<AppInfo | null>(null);
  log = $state<LogStatus | null>(null);
  verdict = $state<ChainVerdict | null>(null);
  store: Store | null = null;

  async start() {
    if (!isTauri()) {
      this.phase = 'browser';
      return;
    }
    try {
      const store = new Store(tauriDriver);
      this.info = await appInfo();
      await migrate(tauriDriver, { backup: (label) => backupDatabase(label) });
      await store.ensureInitialized({ app: 'fairmark', version: this.info.version });
      await this.dailyBackup(store);
      this.store = store;
      await this.refreshLog();
      this.phase = 'ready';
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
      this.phase = 'error';
    }
  }

  async refreshLog() {
    if (!this.store) return;
    this.log = await this.store.status();
  }

  async verify() {
    if (!this.store) return;
    this.verdict = await this.store.verifyLog();
    await this.refreshLog();
  }

  async backupNow(): Promise<string | null> {
    return this.store ? backupDatabase('manual') : null;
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
