import type { Driver } from './driver.ts';
import { MIGRATIONS, type Migration } from './migrations.ts';

export interface MigrateOptions {
  /** Called once before applying migrations to a database that already has data. */
  backup?: (label: string) => Promise<unknown>;
  migrations?: Migration[];
  now?: () => Date;
}

export interface MigrateResult {
  applied: number[];
  current: number;
}

export async function migrate(driver: Driver, opts: MigrateOptions = {}): Promise<MigrateResult> {
  const migrations = [...(opts.migrations ?? MIGRATIONS)].sort((a, b) => a.version - b.version);
  await driver.batch([
    { sql: 'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL) STRICT;' },
  ]);
  const done = new Set((await driver.select<{ version: number }>('SELECT version FROM schema_migrations')).map((r) => Number(r.version)));
  const pending = migrations.filter((m) => !done.has(m.version));
  const current = Math.max(0, ...migrations.map((m) => m.version));
  if (pending.length === 0) return { applied: [], current };

  if (done.size > 0 && opts.backup) await opts.backup(`pre-migration-${pending[0]!.version}`);

  const now = opts.now ?? (() => new Date());
  for (const m of pending) {
    // Schema change and its bookkeeping row commit together, or not at all.
    await driver.batch([{ sql: m.sql }, { sql: 'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)', params: [m.version, m.name, now().toISOString()] }]);
  }
  return { applied: pending.map((m) => m.version), current };
}
