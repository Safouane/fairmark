import { getMediaDataUrl, putMedia, type MediaInfo } from '@fairmark/db';
import { app } from '#lib/app-state.svelte.ts';
import { compressImage } from './compress.ts';

/** sha256 → data URL. Images are immutable, so the cache never goes stale. */
const cache = new Map<string, Promise<string | null>>();

export function resolveMedia(sha256: string): Promise<string | null> {
  let hit = cache.get(sha256);
  if (!hit) {
    hit = app.db.then((db) => getMediaDataUrl(db, sha256));
    cache.set(sha256, hit);
    void hit.then((v) => v === null && cache.delete(sha256)); // retry unknown ids later
  }
  return hit;
}

/** Compresses and stores a picked/pasted/dropped image; returns what the editor needs to insert it. */
export async function addImage(file: Blob): Promise<MediaInfo> {
  const img = await compressImage(file);
  const db = await app.db;
  const { info, created } = await putMedia(db, img);
  if (created) await app.changed();
  return info;
}

/** Shows a picture that is prepared but not stored yet (import preview), under its future sha256. */
export function seedMedia(sha256: string, dataUrl: string): void {
  if (!cache.has(sha256)) cache.set(sha256, Promise.resolve(dataUrl));
}
