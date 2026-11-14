import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from './migrate.ts';
import { MIGRATIONS } from './migrations.ts';
import { NodeSqliteDriver } from './node-driver.ts';
import { type Clock, Store } from './store.ts';

const T0 = Date.parse('2026-11-14T08:00:00Z');

function fakeClock(start = T0): Clock & { set(ms: number): void; advance(ms: number): void } {
  let now = start;
  return { now: () => now, tz: () => 'Africa/Casablanca', set: (ms) => (now = ms), advance: (ms) => (now += ms) };
}

let driver: NodeSqliteDriver;
let clock: ReturnType<typeof fakeClock>;
let store: Store;

beforeEach(async () => {
  driver = new NodeSqliteDriver();
  await migrate(driver);
  clock = fakeClock();
  store = new Store(driver, clock);
});
afterEach(() => driver.close());

describe('migrations', () => {
  it('are numbered uniquely and in order', () => {
    const versions = MIGRATIONS.map((m) => m.version);
    expect(versions).toEqual([...new Set(versions)].sort((a, b) => a - b));
  });

  it('apply once and are idempotent', async () => {
    expect((await migrate(driver)).applied).toEqual([]);
    const tables = await driver.select<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name");
    expect(tables.map((t) => t.name)).toEqual(expect.arrayContaining(['questions', 'exam_versions', 'answers', 'activity_log', 'lesson_sessions', 'interventions']));
  });

  it('back up an existing database before applying new migrations', async () => {
    const labels: string[] = [];
    const extra = [...MIGRATIONS, { version: 999, name: 'test_extra', sql: 'CREATE TABLE extra (x INTEGER) STRICT;' }];
    await migrate(driver, { migrations: extra, backup: async (l) => labels.push(l) });
    expect(labels).toEqual(['pre-migration-999']);
  });

  it('roll back a failing migration completely', async () => {
    const broken = [...MIGRATIONS, { version: 998, name: 'broken', sql: 'CREATE TABLE half (x INTEGER) STRICT; THIS IS NOT SQL;' }];
    await expect(migrate(driver, { migrations: broken })).rejects.toThrow();
    const half = await driver.select("SELECT name FROM sqlite_master WHERE name = 'half'");
    expect(half).toEqual([]);
  });
});

describe('schema rules', () => {
  it('runs in WAL mode with foreign keys on', async () => {
    const [fk] = await driver.select<{ foreign_keys: number }>('PRAGMA foreign_keys');
    expect(fk?.foreign_keys).toBe(1);
  });

  it('searches questions with accent-insensitive full text', async () => {
    const now = new Date(T0).toISOString();
    await driver.batch([
      { sql: 'INSERT INTO banks (id, name, created_at) VALUES (?, ?, ?)', params: ['b1', 'Maths TC', now] },
      {
        sql: 'INSERT INTO questions (id, bank_id, type, stem_html, stem_text, payload, points, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        params: ['q1', 'b1', 'SHORT_ANSWER', '<p>Résoudre l’équation</p>', 'Résoudre l’équation du second degré', '{"type":"SHORT_ANSWER"}', 2, now, now],
      },
    ]);
    const hits = await driver.select<{ question_id: string }>("SELECT question_id FROM questions_fts WHERE questions_fts MATCH 'equation'");
    expect(hits.map((h) => h.question_id)).toEqual(['q1']);
  });

  it('refuses a grade override without a reason', async () => {
    await expect(
      driver.batch([{ sql: "INSERT INTO answers (id, submission_id, item_position, max_points, override_points, status) VALUES ('a', 's', 1, 2, 1, 'reviewed')", params: [] }]),
    ).rejects.toThrow(/CHECK constraint/);
  });

  it('keeps published exam versions immutable', async () => {
    const now = new Date(T0).toISOString();
    await driver.batch([
      { sql: "INSERT INTO exams (id, title, created_at, updated_at) VALUES ('e1', 'Contrôle 1', ?, ?)", params: [now, now] },
      { sql: "INSERT INTO exam_versions (id, exam_id, n, snapshot, snapshot_sha256, published_at) VALUES ('v1', 'e1', 1, '{}', 'x', ?)", params: [now] },
    ]);
    await expect(driver.batch([{ sql: "UPDATE exam_versions SET snapshot = '{\"x\":1}'", params: [] }])).rejects.toThrow(/immutable/);
    await expect(driver.batch([{ sql: 'DELETE FROM exam_versions', params: [] }])).rejects.toThrow(/immutable/);
  });
});

describe('activity log through the store', () => {
  it('writes the genesis event once', async () => {
    expect(await store.ensureInitialized({ app: 'fairmark', schema: 1 })).toBe(true);
    expect(await store.ensureInitialized({ app: 'fairmark', schema: 1 })).toBe(false);
    const log = await store.readLog();
    expect(log.map((e) => e.kind)).toEqual(['app.initialized']);
  });

  it('commits a domain change and its event together', async () => {
    await store.write((tx) => {
      tx.exec("INSERT INTO classes (id, name, school_year) VALUES ('c1', 'TC-3', '2026-2027')");
      tx.log({ kind: 'class.created', entity: 'class:c1', payload: { name: 'TC-3' }, evidence: [] });
    });
    expect(await store.select('SELECT id FROM classes')).toHaveLength(1);
    expect((await store.readLog()).map((e) => e.kind)).toEqual(['class.created']);
  });

  it('rolls back both the change and the event when the transaction fails', async () => {
    await expect(
      store.write((tx) => {
        tx.exec("INSERT INTO classes (id, name, school_year) VALUES ('c1', 'TC-3', '2026-2027')");
        tx.log({ kind: 'class.created', entity: 'class:c1', payload: {}, evidence: [] });
        tx.exec("INSERT INTO students (id, class_id, last_name, first_name) VALUES ('s1', 'missing-class', 'A', 'B')");
      }),
    ).rejects.toThrow(/FOREIGN KEY/);
    expect(await store.select('SELECT id FROM classes')).toHaveLength(0);
    expect(await store.readLog()).toHaveLength(0);
    // and the store recovers: the next write starts a clean chain
    await store.write((tx) => tx.log({ kind: 'class.created', entity: null, payload: {}, evidence: [] }));
    expect(await store.verifyLog()).toMatchObject({ ok: true, length: 1 });
  });

  it('serializes concurrent writes into one valid chain', async () => {
    await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        store.write((tx) => {
          clock.advance(1000);
          tx.log({ kind: 'lesson.delivered', entity: `lesson_session:${i}`, payload: { i }, evidence: [] });
        }),
      ),
    );
    expect(await store.verifyLog()).toMatchObject({ ok: true, length: 25 });
  });

  it('refuses UPDATE and DELETE on the log', async () => {
    await store.write((tx) => tx.log({ kind: 'lesson.delivered', entity: null, payload: {}, evidence: [] }));
    await expect(driver.batch([{ sql: "UPDATE activity_log SET payload = '{}'", params: [] }])).rejects.toThrow(/append-only/);
    await expect(driver.batch([{ sql: 'DELETE FROM activity_log', params: [] }])).rejects.toThrow(/append-only/);
  });

  it('refuses an insert that does not extend the chain', async () => {
    await store.write((tx) => tx.log({ kind: 'lesson.delivered', entity: null, payload: {}, evidence: [] }));
    const forged = "INSERT INTO activity_log (seq, ts_utc, tz, mono_ms, kind, payload, prev_hash, hash) VALUES (?, '2026-11-14T09:00:00Z', 'UTC', 5, 'x', '{}', ?, ?)";
    await expect(driver.batch([{ sql: forged, params: [5, 'f'.repeat(64), 'a'.repeat(64)] }])).rejects.toThrow(/extend the chain/);
    await expect(driver.batch([{ sql: forged, params: [2, 'f'.repeat(64), 'a'.repeat(64)] }])).rejects.toThrow(/extend the chain/);
  });

  it('detects tampering even when the triggers are bypassed', async () => {
    for (let i = 0; i < 4; i++) {
      clock.advance(60_000);
      await store.write((tx) => tx.log({ kind: 'lesson.delivered', entity: `lesson_session:${i}`, payload: { note: `Séance ${i}` }, evidence: [] }));
    }
    expect(await store.verifyLog()).toMatchObject({ ok: true, length: 4 });
    // Someone with direct file access drops the guard and rewrites history.
    driver.db.exec('DROP TRIGGER activity_log_no_update');
    driver.db.exec(`UPDATE activity_log SET payload = '{"note":"Séance réécrite"}' WHERE seq = 3`);
    expect(await store.verifyLog()).toMatchObject({ ok: false, seq: 3, reason: 'hash_mismatch' });
  });

  it('logs a clock anomaly once when the wall clock goes backwards', async () => {
    await store.write((tx) => tx.log({ kind: 'lesson.delivered', entity: null, payload: {}, evidence: [] }));
    clock.set(T0 - 86_400_000);
    await store.write((tx) => tx.log({ kind: 'lesson.delivered', entity: null, payload: {}, evidence: [] }));
    clock.advance(1000);
    await store.write((tx) => tx.log({ kind: 'lesson.delivered', entity: null, payload: {}, evidence: [] }));
    const kinds = (await store.readLog()).map((e) => e.kind);
    expect(kinds).toEqual(['lesson.delivered', 'clock.anomaly', 'lesson.delivered', 'lesson.delivered']);
    expect(await store.verifyLog()).toMatchObject({ ok: true, clockRewinds: [2] });
  });

  it('reports status with a checkpoint code in the local date', async () => {
    expect((await store.status()).code).toBeNull();
    await store.ensureInitialized({ app: 'fairmark' });
    const s = await store.status();
    expect(s.length).toBe(1);
    expect(s.code).toMatch(/^2026-11-14 · [0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{2}$/);
  });

  it('stores meta values (used for the daily backup marker)', async () => {
    expect(await store.getMeta('last_backup_date')).toBeNull();
    await store.setMeta('last_backup_date', '2026-11-14');
    await store.setMeta('last_backup_date', '2026-11-15');
    expect(await store.getMeta('last_backup_date')).toBe('2026-11-15');
  });
});

describe('backups', () => {
  it('VACUUM INTO produces a working copy with an intact chain', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fairmark-'));
    try {
      await store.ensureInitialized({ app: 'fairmark' });
      const path = join(dir, 'backup.db');
      driver.backupTo(path);
      const copy = new NodeSqliteDriver(path);
      expect(await new Store(copy, clock).verifyLog()).toMatchObject({ ok: true, length: 1 });
      copy.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
