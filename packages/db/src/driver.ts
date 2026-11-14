export type SqlValue = string | number | boolean | null;

/**
 * One statement in a batch. Without `params` the SQL is run as a script (several statements,
 * used by migrations); with `params` it is a single prepared statement.
 */
export interface Stmt {
  sql: string;
  params?: SqlValue[];
}

export interface BatchResult {
  changes: number;
  lastInsertRowid: number;
}

export type Row = Record<string, unknown>;

/**
 * Minimal database port. Two implementations:
 * - the Tauri app (Rust `db_select` / `db_batch` commands on one rusqlite connection),
 * - Node's built-in `node:sqlite`, used by the tests.
 * `batch` must run every statement inside one transaction and roll back on any error.
 */
export interface Driver {
  select<T = Row>(sql: string, params?: SqlValue[]): Promise<T[]>;
  batch(stmts: Stmt[]): Promise<BatchResult[]>;
}

/** Connection settings every driver applies when opening the database. */
export const CONNECTION_PRAGMAS = ['PRAGMA journal_mode = WAL', 'PRAGMA foreign_keys = ON', 'PRAGMA synchronous = NORMAL', 'PRAGMA busy_timeout = 5000'];
