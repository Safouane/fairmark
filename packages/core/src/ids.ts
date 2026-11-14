const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function randomBytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  globalThis.crypto.getRandomValues(b);
  return b;
}

let lastMs = -1;
let lastRandom: number[] = [];

/**
 * ULID: 26 characters, lexicographically sortable by creation time (48-bit ms timestamp +
 * 80 random bits, monotonic within the same millisecond). Sorting by id = sorting by age,
 * which is what keyset pagination of "newest first" lists relies on.
 */
export function newId(nowMs: number = Date.now()): string {
  let time = '';
  let t = nowMs;
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[t % 32] + time;
    t = Math.floor(t / 32);
  }
  if (nowMs === lastMs) {
    // increment the previous random part so ids stay strictly increasing
    let i = lastRandom.length - 1;
    while (i >= 0 && lastRandom[i] === 31) lastRandom[i--] = 0;
    if (i >= 0) lastRandom[i]!++;
  } else {
    lastMs = nowMs;
    lastRandom = [...randomBytes(16)].map((b) => b % 32);
  }
  return time + lastRandom.map((v) => CROCKFORD[v]).join('');
}
