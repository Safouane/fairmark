import { sha256Hex } from '@fairmark/core/log';
import { bytesToBase64, MEDIA_MAX_DIMENSION, sniffImageMime, type MediaMime } from '@fairmark/core/media';
import type { Store } from '../store.ts';
import { RepoError } from './banks.ts';

export interface MediaInfo {
  sha256: string;
  mime: MediaMime;
  width: number;
  height: number;
  size: number;
}

/** Hard limit after compression (the app compresses to WebP ≤ 1600 px first, usually 50–300 KB). */
export const MEDIA_MAX_STORED_BYTES = 3 * 1024 * 1024;

/**
 * Stores an image once, keyed by the sha256 of its bytes. Re-adding the same picture is free
 * and writes nothing. The type is taken from the bytes themselves, never from a file name.
 */
export async function putMedia(db: Store, input: { bytes: Uint8Array; width: number; height: number }): Promise<{ info: MediaInfo; created: boolean }> {
  const mime = sniffImageMime(input.bytes);
  if (!mime) throw new RepoError('invalid', 'Unsupported image format (use PNG, JPEG or WebP)', 'err.imageFormat');
  if (input.bytes.length > MEDIA_MAX_STORED_BYTES) throw new RepoError('invalid', 'Image is too large after compression', 'err.imageTooLarge');
  const width = Math.round(input.width);
  const height = Math.round(input.height);
  if (!(width > 0 && height > 0 && width <= MEDIA_MAX_DIMENSION * 2 && height <= MEDIA_MAX_DIMENSION * 2)) {
    throw new RepoError('invalid', 'Invalid image dimensions', 'err.imageFormat');
  }
  const sha256 = sha256Hex(input.bytes);
  const info: MediaInfo = { sha256, mime, width, height, size: input.bytes.length };

  const created = await db.write(async (tx) => {
    const [exists] = await db.select<{ n: number }>('SELECT 1 AS n FROM media WHERE sha256 = ?', [sha256]);
    if (exists) return false;
    tx.exec('INSERT INTO media (sha256, mime, width, height, size, data, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [
      sha256,
      mime,
      width,
      height,
      info.size,
      bytesToBase64(input.bytes),
      new Date().toISOString(),
    ]);
    // The log names the exact bytes (content address) without copying them.
    tx.log({ kind: 'media.added', entity: `media:${sha256}`, payload: { mime, width, height, size: info.size }, evidence: [sha256] });
    return true;
  });
  return { info, created };
}

/** `data:` URL for an image, or null if unknown. Callers cache it (see the app's media resolver). */
export async function getMediaDataUrl(db: Store, sha256: string): Promise<string | null> {
  const [row] = await db.select<{ mime: string; data: string }>('SELECT mime, data FROM media WHERE sha256 = ?', [sha256]);
  return row ? `data:${row.mime};base64,${row.data}` : null;
}

export async function getMediaInfo(db: Store, ids: string[]): Promise<MediaInfo[]> {
  if (ids.length === 0) return [];
  const rows = await db.select<{ sha256: string; mime: MediaMime; width: number; height: number; size: number }>(
    'SELECT sha256, mime, width, height, size FROM media WHERE sha256 IN (SELECT value FROM json_each(?))',
    [JSON.stringify(ids)],
  );
  return rows.map((r) => ({ sha256: r.sha256, mime: r.mime, width: Number(r.width), height: Number(r.height), size: Number(r.size) }));
}
