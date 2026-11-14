import { describe, expect, it } from 'vitest';
import { canonicalize } from './canonical.ts';
import { GENESIS_PREV_HASH, type LogEntry, nextEntry, verifyChain } from './chain.ts';
import { base32Prefix, checkpointCode, normalizeCheckpointCode } from './checkpoint.ts';
import { generateTeacherKey, keyFingerprint, signCheckpoint, verifyCheckpoint } from './sign.ts';

const TZ = 'Africa/Casablanca';
const T0 = Date.parse('2026-11-14T08:00:00.000Z');

function buildChain(n: number): LogEntry[] {
  const out: LogEntry[] = [];
  for (let i = 0; i < n; i++) {
    out.push(
      nextEntry(
        out.at(-1) ?? null,
        { kind: 'lesson.delivered', entity: `lesson_session:${i}`, payload: { class: 'TC-3', note: `Séance ${i}` }, evidence: [] },
        { nowMs: T0 + i * 60_000, tz: TZ },
      ),
    );
  }
  return out;
}

describe('canonicalize', () => {
  it('sorts keys and is independent of insertion order', () => {
    expect(canonicalize({ b: 1, a: [true, null, 'é'] })).toBe('{"a":[true,null,"é"],"b":1}');
    expect(canonicalize({ a: 1, b: 2 })).toBe(canonicalize({ b: 2, a: 1 }));
  });
  it('drops undefined properties and rejects NaN', () => {
    expect(canonicalize({ a: undefined, b: 0 })).toBe('{"b":0}');
    expect(() => canonicalize({ x: Number.NaN })).toThrow();
  });
});

describe('hash chain', () => {
  it('starts at genesis and links every entry', () => {
    const chain = buildChain(5);
    expect(chain[0]!.prevHash).toBe(GENESIS_PREV_HASH);
    expect(chain[0]!.seq).toBe(1);
    expect(chain[3]!.prevHash).toBe(chain[2]!.hash);
    const v = verifyChain(chain);
    expect(v).toMatchObject({ ok: true, length: 5, headHash: chain[4]!.hash });
  });

  it('detects an edited payload at the exact entry', () => {
    const chain = buildChain(5);
    chain[2] = { ...chain[2]!, payload: { ...chain[2]!.payload, note: 'Séance réécrite' } };
    expect(verifyChain(chain)).toMatchObject({ ok: false, seq: 3, reason: 'hash_mismatch' });
  });

  it('detects a deleted entry', () => {
    const chain = buildChain(5);
    chain.splice(2, 1);
    expect(verifyChain(chain)).toMatchObject({ ok: false, seq: 4, reason: 'seq_gap' });
  });

  it('detects a re-hashed entry because the next link breaks', () => {
    const chain = buildChain(4);
    const forged = nextEntry(chain[0]!, { kind: 'lesson.delivered', entity: null, payload: { forged: true }, evidence: [] }, { nowMs: T0 + 5, tz: TZ });
    chain[1] = forged;
    expect(verifyChain(chain)).toMatchObject({ ok: false, seq: 3, reason: 'prev_mismatch' });
  });

  it('keeps the monotonic counter increasing and flags wall-clock rewinds', () => {
    const a = nextEntry(null, { kind: 'app.installed', entity: null, payload: {}, evidence: [] }, { nowMs: T0, tz: TZ });
    const b = nextEntry(a, { kind: 'lesson.delivered', entity: null, payload: {}, evidence: [] }, { nowMs: T0 - 3_600_000, tz: TZ });
    expect(b.monoMs).toBeGreaterThan(a.monoMs);
    expect(verifyChain([a, b])).toMatchObject({ ok: true, clockRewinds: [2] });
  });

  it('sorts evidence hashes so the order of attachment does not matter', () => {
    const e = nextEntry(null, { kind: 'evidence.attached', entity: null, payload: {}, evidence: ['bb', 'aa'] }, { nowMs: T0, tz: TZ });
    expect(e.evidence).toEqual(['aa', 'bb']);
  });

  it('rejects malformed event kinds', () => {
    expect(() => nextEntry(null, { kind: 'Bad Kind', entity: null, payload: {}, evidence: [] }, { nowMs: T0, tz: TZ })).toThrow();
  });
});

describe('checkpoint codes', () => {
  const head = 'a'.repeat(64);
  it('formats date and 10 Crockford base32 characters', () => {
    expect(checkpointCode('2026-11-14', head)).toMatch(/^2026-11-14 · [0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{2}$/);
    expect(base32Prefix('f'.repeat(64), 4)).toBe('ZZZZ');
    expect(base32Prefix('0'.repeat(64), 4)).toBe('0000');
  });
  it('normalizes hand-copied codes', () => {
    const code = checkpointCode('2026-11-14', head).split(' · ')[1]!;
    expect(normalizeCheckpointCode(code.toLowerCase().replace(/-/g, ' '))).toBe(normalizeCheckpointCode(code));
  });
});

describe('checkpoint signatures', () => {
  it('signs and verifies a head; any change fails', () => {
    const k = generateTeacherKey();
    const head = buildChain(3)[2]!.hash;
    const sig = signCheckpoint(k.secretKeyHex, head, 3);
    expect(verifyCheckpoint(k.publicKeyHex, head, 3, sig)).toBe(true);
    expect(verifyCheckpoint(k.publicKeyHex, head, 4, sig)).toBe(false);
    expect(verifyCheckpoint(generateTeacherKey().publicKeyHex, head, 3, sig)).toBe(false);
    expect(verifyCheckpoint(k.publicKeyHex, head, 3, 'zz')).toBe(false);
    expect(keyFingerprint(k.publicKeyHex)).toMatch(/^[0-9A-F]{4}( [0-9A-F]{4}){3}$/);
  });
});
