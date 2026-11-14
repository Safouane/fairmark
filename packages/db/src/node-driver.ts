import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import { CONNECTION_PRAGMAS, type BatchResult, type Driver, type SqlValue, type Stmt } from './driver.ts';

const bind = (params: SqlValue[] = []): SQLInputValue[] => params.map((p) => (typeof p === 'boolean' ? (p ? 1 : 0) : p));

/** Driver on Node's built-in SQLite. Used by tests and tooling; the app uses the Rust driver. */
export class NodeSqliteDriver implements Driver {
  readonly db: DatabaseSync;

  constructor(path = ':memory:') {
    this.db = new DatabaseSync(path);
    for (const pragma of CONNECTION_PRAGMAS) this.db.exec(pragma);
  }

  /** Statements are reused: large imports repeat the same few INSERTs thousands of times. */
  private readonly cache = new Map<string, StatementSync>();
  private prepared(sql: string): StatementSync {
    let st = this.cache.get(sql);
    if (!st) {
      st = this.db.prepare(sql);
      if (this.cache.size > 200) this.cache.clear();
      this.cache.set(sql, st);
    }
    return st;
  }

  async select<T>(sql: string, params?: SqlValue[]): Promise<T[]> {
    return this.prepared(sql)
      .all(...bind(params))
      .map((row) => ({ ...row }) as T);
  }

  async batch(stmts: Stmt[]): Promise<BatchResult[]> {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const results = stmts.map((s): BatchResult => {
        if (s.params === undefined) {
          this.db.exec(s.sql);
          return { changes: 0, lastInsertRowid: 0 };
        }
        const r = this.prepared(s.sql).run(...bind(s.params));
        return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
      });
      this.db.exec('COMMIT');
      return results;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  /** Online backup, as the Rust driver does with VACUUM INTO. */
  backupTo(path: string): void {
    this.db.prepare('VACUUM INTO ?').run(path);
  }

  close(): void {
    this.db.close();
  }
}
