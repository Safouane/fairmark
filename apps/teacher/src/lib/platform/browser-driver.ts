import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { CONNECTION_PRAGMAS, type BatchResult, type Driver, type SqlValue, type Stmt } from '@fairmark/db';

const bind = (params: SqlValue[] = []) => params.map((p) => (typeof p === 'boolean' ? (p ? 1 : 0) : p));

/**
 * Development-only driver: the official SQLite WASM build, in memory, so `pnpm dev` in a
 * plain browser runs the real schema, FTS5 search and activity log. Data is lost on reload.
 * Production builds never include this module (see app-state).
 */
export async function createBrowserDriver(): Promise<Driver> {
  const sqlite3 = await sqlite3InitModule();
  const db = new sqlite3.oo1.DB(':memory:', 'c');
  for (const p of CONNECTION_PRAGMAS.filter((p) => !p.includes('journal_mode'))) db.exec(p);

  return {
    async select<T>(sql: string, params?: SqlValue[]): Promise<T[]> {
      return db.exec({ sql, bind: bind(params), rowMode: 'object', returnValue: 'resultRows' }) as T[];
    },
    async batch(stmts: Stmt[]): Promise<BatchResult[]> {
      db.exec('BEGIN IMMEDIATE');
      try {
        const results = stmts.map((s): BatchResult => {
          if (s.params === undefined) {
            db.exec(s.sql);
            return { changes: 0, lastInsertRowid: 0 };
          }
          db.exec({ sql: s.sql, bind: bind(s.params) });
          return { changes: db.changes(), lastInsertRowid: Number(db.selectValue('SELECT last_insert_rowid()')) };
        });
        db.exec('COMMIT');
        return results;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

/** Preview only: opens a database file (bytes) read-only in memory, for the v1 import. */
export async function openDatabaseBytes(bytes: Uint8Array): Promise<{ select: (sql: string) => Promise<Record<string, unknown>[]>; close: () => void }> {
  const sqlite3 = await sqlite3InitModule();
  const db = new sqlite3.oo1.DB(':memory:', 'c');
  const p = sqlite3.wasm.allocFromTypedArray(bytes);
  const rc = sqlite3.capi.sqlite3_deserialize(db.pointer!, 'main', p, bytes.length, bytes.length, sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_READONLY);
  if (rc !== 0) {
    sqlite3.wasm.dealloc(p);
    db.close();
    throw new Error(`Cannot open this file (${rc})`);
  }
  return {
    select: async (sql) => db.exec({ sql, rowMode: 'object', returnValue: 'resultRows' }) as Record<string, unknown>[],
    close: () => db.close(),
  };
}
