import {
  checkpointCode,
  isClockRewind,
  nextEntry,
  verifyChain,
  type ChainVerdict,
  type LogEntry,
  type LogEntryInput,
} from '@fairmark/core/log';
import type { Driver, SqlValue, Stmt } from './driver.ts';

export interface Clock {
  now(): number;
  tz(): string;
}

export const systemClock: Clock = {
  now: () => Date.now(),
  tz: () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
};

/** Serializes async work: one write transaction at a time, so the log head is never raced. */
class Mutex {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.tail.then(fn, fn);
    this.tail = result.catch(() => undefined);
    return result;
  }
}

export interface WriteTx {
  /** Queue a statement; nothing runs until the whole transaction commits. */
  exec(sql: string, params?: SqlValue[]): void;
  /** Append an activity-log event in the same transaction as the domain change. */
  log(input: LogEntryInput): LogEntry;
}

interface LogRow {
  seq: number;
  ts_utc: string;
  tz: string;
  mono_ms: number;
  kind: string;
  entity: string | null;
  payload: string;
  evidence: string;
  prev_hash: string;
  hash: string;
}

const toEntry = (r: LogRow): LogEntry => ({
  seq: Number(r.seq),
  tsUtc: r.ts_utc,
  tz: r.tz,
  monoMs: Number(r.mono_ms),
  kind: r.kind,
  entity: r.entity,
  payload: JSON.parse(r.payload) as Record<string, unknown>,
  evidence: JSON.parse(r.evidence) as string[],
  prevHash: r.prev_hash,
  hash: r.hash,
});

const insertEntry = (e: LogEntry): Stmt => ({
  sql: 'INSERT INTO activity_log (seq, ts_utc, tz, mono_ms, kind, entity, payload, evidence, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  params: [e.seq, e.tsUtc, e.tz, e.monoMs, e.kind, e.entity, JSON.stringify(e.payload), JSON.stringify(e.evidence), e.prevHash, e.hash],
});

/** YYYY-MM-DD of an instant in a given time zone. */
export function localDate(ms: number, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
}

export interface LogStatus {
  length: number;
  head: LogEntry | null;
  /** Today's checkpoint code for the current head, or null for an empty log. */
  code: string | null;
}

/**
 * Transactional store: every write transaction may append activity-log events, and the domain
 * change and its events commit together (transactional outbox, docs/03-traceability.md).
 */
export class Store {
  private head: LogEntry | null | undefined = undefined;
  private readonly lock = new Mutex();

  constructor(
    readonly driver: Driver,
    private readonly clock: Clock = systemClock,
  ) {}

  select<T = Record<string, unknown>>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    return this.driver.select<T>(sql, params);
  }

  write<T>(fn: (tx: WriteTx) => T | Promise<T>): Promise<T> {
    return this.lock.run(async () => {
      let head = this.head === undefined ? await this.readHead() : this.head;
      const stmts: Stmt[] = [];
      const tx: WriteTx = {
        exec: (sql, params = []) => {
          stmts.push({ sql, params });
        },
        log: (input) => {
          const nowMs = this.clock.now();
          const tz = this.clock.tz();
          if (isClockRewind(head, nowMs)) {
            const anomaly = nextEntry(
              head,
              { kind: 'clock.anomaly', entity: null, payload: { previousUtc: head!.tsUtc, currentUtc: new Date(nowMs).toISOString() }, evidence: [] },
              { nowMs, tz },
            );
            stmts.push(insertEntry(anomaly));
            head = anomaly;
          }
          const entry = nextEntry(head, input, { nowMs, tz });
          stmts.push(insertEntry(entry));
          head = entry;
          return entry;
        },
      };
      const result = await fn(tx);
      if (stmts.length > 0) {
        try {
          await this.driver.batch(stmts);
          this.head = head;
        } catch (err) {
          this.head = undefined; // re-read on the next write
          throw err;
        }
      }
      return result;
    });
  }

  /** Writes the genesis event the first time the database is opened. */
  async ensureInitialized(info: Record<string, unknown>): Promise<boolean> {
    return this.write(async (tx) => {
      const [row] = await this.select<{ n: number }>('SELECT COUNT(*) AS n FROM activity_log');
      if (Number(row?.n ?? 0) > 0) return false;
      tx.log({ kind: 'app.initialized', entity: null, payload: info, evidence: [] });
      return true;
    });
  }

  async readLog(fromSeq = 1): Promise<LogEntry[]> {
    const rows = await this.select<LogRow>('SELECT * FROM activity_log WHERE seq >= ? ORDER BY seq', [fromSeq]);
    return rows.map(toEntry);
  }

  async verifyLog(): Promise<ChainVerdict> {
    return verifyChain(await this.readLog());
  }

  async status(): Promise<LogStatus> {
    const [count] = await this.select<{ n: number }>('SELECT COUNT(*) AS n FROM activity_log');
    const head = await this.readHead();
    const code = head ? checkpointCode(localDate(this.clock.now(), this.clock.tz()), head.hash) : null;
    return { length: Number(count?.n ?? 0), head, code };
  }

  async getMeta(key: string): Promise<string | null> {
    const [row] = await this.select<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]);
    return row?.value ?? null;
  }

  async setMeta(key: string, value: string): Promise<void> {
    await this.write((tx) => tx.exec('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, value]));
  }

  private async readHead(): Promise<LogEntry | null> {
    const [row] = await this.select<LogRow>('SELECT * FROM activity_log ORDER BY seq DESC LIMIT 1');
    return row ? toEntry(row) : null;
  }
}
