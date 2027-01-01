import { MEDIA_MAX_DIMENSION, MEDIA_MAX_INPUT_BYTES } from '@fairmark/core/media';

export interface CompressedImage {
  bytes: Uint8Array;
  width: number;
  height: number;
}

export class ImageInputError extends Error {
  constructor(readonly key: 'err.imageFormat' | 'err.imageTooLarge') {
    super(key);
  }
}

const WEBP_QUALITY = 0.82;

async function encode(canvas: OffscreenCanvas | HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type, quality });
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * Prepares a picture for the question bank: decodes it (PNG, JPEG, WebP, GIF, BMP — whatever
 * the WebView can read), scales the longest side to ≤ 1600 px, and always re-encodes (keeping
 * the smaller of WebP and PNG) so EXIF metadata (GPS position, camera) is strictly stripped.
 */
export async function compressImage(file: Blob): Promise<CompressedImage> {
  if (file.size > MEDIA_MAX_INPUT_BYTES) throw new ImageInputError('err.imageTooLarge');
  if (file.type === 'image/svg+xml') throw new ImageInputError('err.imageFormat'); // scripts possible: never stored

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ImageInputError('err.imageFormat');
  }
  const scale = Math.min(1, MEDIA_MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));

  const canvas: OffscreenCanvas | HTMLCanvasElement =
    typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new ImageInputError('err.imageFormat');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  // Photos compress best as lossy WebP; diagrams, scans and screenshots (flat colours, sharp
  // edges) as lossless PNG. Encode both and keep the smaller.
  const candidates = (await Promise.all([encode(canvas, 'image/webp', WEBP_QUALITY), encode(canvas, 'image/png')])).filter(
    (b): b is Blob => b !== null && (b.type === 'image/webp' || b.type === 'image/png'),
  );
  if (candidates.length === 0) throw new ImageInputError('err.imageFormat');
  const best = candidates.reduce((a, b) => (b.size < a.size ? b : a));
  const bytes = new Uint8Array(await best.arrayBuffer());
  return { bytes, width, height };
}
