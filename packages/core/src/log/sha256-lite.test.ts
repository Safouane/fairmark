import { describe, expect, it } from 'vitest';
import { sha256Hex } from './hash.ts';
import { sha256LiteHex } from './sha256-lite.ts';

describe('sha256-lite', () => {
  it('matches FIPS test vectors', () => {
    expect(sha256LiteHex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256LiteHex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256LiteHex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  });

  it('matches @noble/hashes on random inputs of every padding length, including UTF-8', () => {
    for (let len = 0; len < 300; len++) {
      const bytes = new Uint8Array(len).map((_, i) => (i * 131 + len * 7) % 256);
      expect(sha256LiteHex(bytes)).toBe(sha256Hex(bytes));
    }
    const text = 'Réponse : الدوال العددية — x² ✓ 😀';
    expect(sha256LiteHex(text)).toBe(sha256Hex(text));
  });
});
