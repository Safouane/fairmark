/**
 * Question images are content-addressed: the stem HTML only says
 * `<img data-media="<sha256>" alt="…">`, the bytes live once in the `media` table.
 * Same picture in 40 questions = stored once; the activity log commits to its exact bytes.
 */
export const MEDIA_MIME = ['image/webp', 'image/png', 'image/jpeg'] as const;
export type MediaMime = (typeof MEDIA_MIME)[number];

/** Largest side after compression, in pixels: sharp on a projector, small on a USB stick. */
export const MEDIA_MAX_DIMENSION = 1600;
/** Refuse absurd inputs before decoding them. */
export const MEDIA_MAX_INPUT_BYTES = 20 * 1024 * 1024;

const MEDIA_ATTR = /<img\b[^>]*\bdata-media="([0-9a-f]{64})"[^>]*>/gi;

/** sha256 ids of every image referenced by a piece of question HTML, in order, without duplicates. */
export function mediaIdsInHtml(html: string): string[] {
  return [...new Set([...html.matchAll(MEDIA_ATTR)].map((m) => m[1]!.toLowerCase()))];
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const CHUNK = 0x8000; // avoid call-stack limits on large images
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Recognizes the formats we store from their first bytes, regardless of the file name. */
export function sniffImageMime(bytes: Uint8Array): MediaMime | null {
  const b = bytes;
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  return null;
}
