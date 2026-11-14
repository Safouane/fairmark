import { canonicalize } from './canonical.ts';
import { sha256Hex } from './hash.ts';

/** prev_hash of the very first entry. */
export const GENESIS_PREV_HASH = '0'.repeat(64);

export interface LogEntry {
  seq: number;
  tsUtc: string;
  tz: string;
  /** Strictly increasing counter that never goes backwards, even if the wall clock does. */
  monoMs: number;
  kind: string;
  entity: string | null;
  payload: Record<string, unknown>;
  /** sha256 of evidence files referenced by this entry. */
  evidence: string[];
  prevHash: string;
  hash: string;
}

export type LogEntryInput = Pick<LogEntry, 'kind' | 'entity' | 'payload' | 'evidence'>;

export interface ClockReading {
  nowMs: number;
  tz: string;
}

/** hash = sha256(prev_hash ‖ 0x1F ‖ JCS(entry without hash)), as specified in docs/03-traceability.md. */
export function computeEntryHash(e: Omit<LogEntry, 'hash'>): string {
  const body = canonicalize({
    seq: e.seq,
    tsUtc: e.tsUtc,
    tz: e.tz,
    monoMs: e.monoMs,
    kind: e.kind,
    entity: e.entity,
    payload: e.payload,
    evidence: e.evidence,
    prevHash: e.prevHash,
  });
  return sha256Hex(`${e.prevHash}\u001f${body}`);
}

/** True when the wall clock is earlier than the previous entry: the entry is still written, flagged. */
export function isClockRewind(prev: LogEntry | null, nowMs: number): boolean {
  return prev !== null && nowMs < Date.parse(prev.tsUtc);
}

/** Builds the next entry of the chain. Pure: the caller persists it. */
export function nextEntry(prev: LogEntry | null, input: LogEntryInput, clock: ClockReading): LogEntry {
  if (!input.kind || !/^[a-z][a-z0-9_.-]*$/.test(input.kind)) throw new Error(`Invalid event kind "${input.kind}"`);
  const prevMs = prev ? Date.parse(prev.tsUtc) : clock.nowMs;
  const elapsed = Math.max(1, clock.nowMs - prevMs);
  const withoutHash: Omit<LogEntry, 'hash'> = {
    seq: prev ? prev.seq + 1 : 1,
    tsUtc: new Date(clock.nowMs).toISOString(),
    tz: clock.tz,
    monoMs: prev ? prev.monoMs + elapsed : 0,
    kind: input.kind,
    entity: input.entity,
    payload: JSON.parse(canonicalize(input.payload)) as Record<string, unknown>,
    evidence: [...input.evidence].sort(),
    prevHash: prev ? prev.hash : GENESIS_PREV_HASH,
  };
  return { ...withoutHash, hash: computeEntryHash(withoutHash) };
}

export type ChainVerdict =
  | { ok: true; length: number; headHash: string; clockRewinds: number[] }
  | { ok: false; seq: number; reason: 'seq_gap' | 'prev_mismatch' | 'hash_mismatch' | 'mono_regression'; detail: string };

/**
 * Re-computes the chain. `startPrevHash` lets a dossier verify a slice that starts after an
 * earlier anchor; by default the chain must start at genesis.
 */
export function verifyChain(entries: readonly LogEntry[], startPrevHash: string = GENESIS_PREV_HASH): ChainVerdict {
  let prevHash = startPrevHash;
  let prev: LogEntry | null = null;
  const clockRewinds: number[] = [];
  for (const e of entries) {
    if (prev && e.seq !== prev.seq + 1) return { ok: false, seq: e.seq, reason: 'seq_gap', detail: `expected ${prev.seq + 1}` };
    if (e.prevHash !== prevHash) return { ok: false, seq: e.seq, reason: 'prev_mismatch', detail: 'link to previous entry is broken' };
    const { hash, ...rest } = e;
    if (computeEntryHash(rest) !== hash) return { ok: false, seq: e.seq, reason: 'hash_mismatch', detail: 'entry content was changed' };
    if (prev && e.monoMs <= prev.monoMs) return { ok: false, seq: e.seq, reason: 'mono_regression', detail: 'monotonic counter went backwards' };
    if (prev && Date.parse(e.tsUtc) < Date.parse(prev.tsUtc)) clockRewinds.push(e.seq);
    prevHash = hash;
    prev = e;
  }
  return { ok: true, length: entries.length, headHash: prevHash, clockRewinds };
}
