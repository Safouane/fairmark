import { invoke } from '@tauri-apps/api/core';
import type { BatchResult, Driver, SqlValue, Stmt } from '@fairmark/db';

/** Driver backed by the Rust `db_*` commands (one rusqlite connection behind a mutex). */
export const tauriDriver: Driver = {
  select<T>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    return invoke<T[]>('db_select', { sql, params });
  },
  batch(stmts: Stmt[]): Promise<BatchResult[]> {
    return invoke<BatchResult[]>('db_batch', { stmts });
  },
};

export interface AppInfo {
  dataDir: string;
  dbPath: string;
  version: string;
}

export const appInfo = (): Promise<AppInfo> => invoke<AppInfo>('app_info');

/** Online backup into `<data>/backups`, keeping the newest `keep` files. Returns the backup path. */
export const backupDatabase = (label: string, keep = 14): Promise<string> => invoke<string>('db_backup', { label, keep });
