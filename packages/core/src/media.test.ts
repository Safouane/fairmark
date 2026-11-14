import { describe, expect, it } from 'vitest';
import { base64ToBytes, bytesToBase64, mediaIdsInHtml, sniffImageMime } from './media.ts';
import { htmlToText } from './text.ts';

/** 1×1 transparent PNG. */
export const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('media helpers', () => {
  it('finds referenced images once, in order', () => {
    const a = 'a'.repeat(64);
    const b = 'b'.repeat(64);
    const html = `<p>Figure : <img data-media="${a}" alt="Triangle ABC"> puis <img alt="x" data-media="${b}"> et <img data-media="${a}"></p><img src="http://evil">`;
    expect(mediaIdsInHtml(html)).toEqual([a, b]);
    expect(htmlToText(html)).toBe('Figure : Triangle ABC puis x et');
  });

  it('round-trips base64, including large buffers', () => {
    const big = new Uint8Array(300_000).map((_, i) => (i * 31) % 256);
    expect(base64ToBytes(bytesToBase64(big))).toEqual(big);
    expect(bytesToBase64(base64ToBytes(PNG_1PX))).toBe(PNG_1PX);
  });

  it('identifies formats from bytes, not names', () => {
    expect(sniffImageMime(base64ToBytes(PNG_1PX))).toBe('image/png');
    expect(sniffImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffImageMime(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
    expect(sniffImageMime(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg">'))).toBeNull();
    expect(sniffImageMime(new TextEncoder().encode('GIF89a'))).toBeNull();
  });
});
