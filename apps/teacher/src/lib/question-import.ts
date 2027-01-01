import DOMPurify from 'dompurify';
import katex from 'katex';
import { unzipSync } from 'fflate';
import { convertItem, inlineSvgName, markDuplicateKeys, parseQuestionFile, questionDedupKey, type ConvertedItem, type ImportIssue, type ParsedQuestionFile } from '@fairmark/core/exchange';
import { sha256Hex } from '@fairmark/core/log';
import { base64ToBytes, bytesToBase64, MEDIA_MAX_INPUT_BYTES, sniffImageMime } from '@fairmark/core/media';
import type { Lang } from '@fairmark/core/schema';
import { compressImage } from './media/compress.ts';
import { seedMedia } from './media/resolve.ts';
import { sanitize } from './rich-html.ts';

/** What the teacher gave: the JSON text and any picture files next to it. */
export interface ImportSource {
  name: string;
  text: string;
  sha256: string;
  /** Picture files by lower-case base name ("fig1.png"). */
  files: Map<string, Blob>;
}

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp|svg)$/i;
const baseName = (path: string) => (path.split(/[\\/]/).pop() ?? path).trim().toLowerCase();

export class SourceError extends Error {
  constructor(readonly key: 'import.err.noJson' | 'import.err.zip' | 'import.err.tooLarge') {
    super(key);
  }
}

const MAX_ZIP_ENTRIES = 5_000;
const MAX_ZIP_BYTES = 200 * 1024 * 1024;

/** Files picked or dropped: one .json (or a .zip holding it), plus pictures. */
export async function sourceFromFiles(list: File[]): Promise<ImportSource> {
  const files = new Map<string, Blob>();
  let json: { name: string; bytes: Uint8Array } | null = null;
  for (const f of list) {
    if (f.size > MAX_ZIP_BYTES) throw new SourceError('import.err.tooLarge');
    if (/\.zip$/i.test(f.name)) {
      let entries: Record<string, Uint8Array>;
      try {
        let count = 0;
        let total = 0;
        entries = unzipSync(new Uint8Array(await f.arrayBuffer()), {
          filter(info) {
            count++;
            total += info.originalSize;
            if (count > MAX_ZIP_ENTRIES || total > MAX_ZIP_BYTES) throw new Error('zip limit');
            return true;
          },
        });
      } catch {
        throw new SourceError('import.err.zip');
      }
      for (const [path, bytes] of Object.entries(entries)) {
        if (path.endsWith('/') || /(^|\/)(__MACOSX|\.)/.test(path)) continue;
        if (/\.json$/i.test(path) && !json) json = { name: `${f.name} › ${baseName(path)}`, bytes };
        else if (IMAGE_EXT.test(path)) files.set(baseName(path), new Blob([bytes as BlobPart], { type: /\.svg$/i.test(path) ? 'image/svg+xml' : '' }));
      }
    } else if (/\.json$/i.test(f.name) || f.type === 'application/json' || /\.txt$/i.test(f.name)) {
      if (!json) json = { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) };
    } else if (IMAGE_EXT.test(f.name) || f.type.startsWith('image/')) files.set(baseName(f.name), f);
  }
  if (!json) throw new SourceError('import.err.noJson');
  return { name: json.name, text: new TextDecoder().decode(json.bytes), sha256: sha256Hex(json.bytes), files };
}

/** The AI's answer pasted in the box. */
export function sourceFromText(text: string, name: string): ImportSource {
  return { name, text, sha256: sha256Hex(new TextEncoder().encode(text)), files: new Map() };
}

// ── Pictures ───────────────────────────────────────────────────────────────────────────────

/** A picture ready to store: compressed, hashed, already visible in the preview. */
export interface PreparedImage {
  sha256: string;
  bytes: Uint8Array;
  width: number;
  height: number;
}

/**
 * An SVG drawing (from an AI, or an .svg file) becomes a PNG: the SVG is cleaned first, then
 * drawn on a white canvas. Only the picture is kept, so nothing in it can ever run.
 */
export async function rasterizeSvg(svgText: string): Promise<Blob> {
  const clean = DOMPurify.sanitize(svgText, { USE_PROFILES: { svg: true, svgFilters: true } }) as string;
  if (!/<svg\b/i.test(clean)) throw new Error('svg');
  const doc = new DOMParser().parseFromString(clean, 'image/svg+xml');
  const svg = doc.documentElement;
  if (!svg.getAttribute('xmlns')) svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const vbRaw = (svg.getAttribute('viewBox') ?? '').trim();
  const vb = vbRaw ? vbRaw.split(/[\s,]+/).map(Number) : [];
  let w = Number.parseFloat(svg.getAttribute('width') ?? '') || (vb.length === 4 ? vb[2]! : 800);
  let h = Number.parseFloat(svg.getAttribute('height') ?? '') || (vb.length === 4 ? vb[3]! : 600);
  if (!(w > 0 && h > 0)) [w, h] = [800, 600];
  const scale = 1200 / Math.max(w, h);
  const width = Math.max(1, Math.round(w * scale));
  const height = Math.max(1, Math.round(h * scale));
  if (vb.length !== 4) svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('svg'));
      img.src = url;
    });
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('svg'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function prepareBlob(blob: Blob, isSvg: boolean): Promise<PreparedImage> {
  if (blob.size > MEDIA_MAX_INPUT_BYTES) throw new Error('too large');
  const input = isSvg ? await rasterizeSvg(await blob.text()) : blob;
  const { bytes, width, height } = await compressImage(input);
  return withSha(bytes, width, height);
}

function withSha(bytes: Uint8Array, width: number, height: number): PreparedImage {
  const sha256 = sha256Hex(bytes);
  seedMedia(sha256, `data:${sniffImageMime(bytes) ?? 'image/png'};base64,${bytesToBase64(bytes)}`);
  return { sha256, bytes, width, height };
}

/** Embedded pictures (exported files) are already compressed: kept as they are. */
async function prepareEmbedded(dataUrl: string): Promise<PreparedImage> {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) throw new Error('format');
  const bytes = base64ToBytes(dataUrl.slice(comma + 1));
  if (bytes.byteLength > MEDIA_MAX_INPUT_BYTES) throw new Error('too large');
  if (!sniffImageMime(bytes)) throw new Error('format');
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]));
  const out = withSha(bytes, bitmap.width, bitmap.height);
  bitmap.close();
  return out;
}

/**
 * Prepares every picture the questions mention and that can be found: files given by the
 * teacher (by name, any letter case), pictures embedded in the file, and inline SVG drawings.
 * Returns name → prepared picture; names that fail or are absent are simply not in the map.
 */
export async function prepareImages(file: ParsedQuestionFile, source: ImportSource, known: Map<string, PreparedImage>, onProgress?: (done: number, total: number) => void): Promise<{ images: Map<string, PreparedImage>; failed: string[] }> {
  const images = new Map(known);
  const failed: string[] = [];
  const wanted: { name: string; job: () => Promise<PreparedImage> }[] = [];
  const seen = new Set(images.keys());
  file.questions.forEach((raw, i) => {
    if (!raw || typeof raw !== 'object') return;
    const q = raw as Record<string, unknown>;
    const names = [q.image, q.images].flat().filter((n): n is string => typeof n === 'string' && !!n.trim()).map((n) => n.trim());
    for (const name of names) {
      if (seen.has(name)) continue;
      seen.add(name);
      const blob = source.files.get(baseName(name));
      if (blob) wanted.push({ name, job: () => prepareBlob(blob, /\.svg$/i.test(name) || blob.type === 'image/svg+xml') });
      else if (file.images[name]) wanted.push({ name, job: () => prepareEmbedded(file.images[name]!) });
    }
    if (typeof q.svg === 'string' && q.svg.trim()) {
      const name = inlineSvgName(i + 1);
      if (!seen.has(name)) {
        seen.add(name);
        wanted.push({ name, job: () => prepareBlob(new Blob([q.svg as string], { type: 'image/svg+xml' }), true) });
      }
    }
    const fm = q.fairmark as { stemHtml?: unknown } | undefined;
    if (fm && typeof fm.stemHtml === 'string') {
      for (const m of fm.stemHtml.matchAll(/data-media="([0-9a-f]{64})"/gi)) {
        const sha = m[1]!.toLowerCase();
        if (seen.has(sha)) continue;
        seen.add(sha);
        if (file.images[sha]) wanted.push({ name: sha, job: () => prepareEmbedded(file.images[sha]!) });
      }
    }
  });
  let done = 0;
  for (const w of wanted) {
    try {
      images.set(w.name, await w.job());
    } catch {
      failed.push(w.name);
    }
    onProgress?.(++done, wanted.length);
  }
  return { images, failed };
}

/** One picture chosen by hand for a name the file mentions. */
export async function prepareChosen(file: File): Promise<PreparedImage> {
  return prepareBlob(file, /\.svg$/i.test(file.name) || file.type === 'image/svg+xml');
}

// ── Checking ───────────────────────────────────────────────────────────────────────────────

export interface ImportRow {
  item: ConvertedItem;
  /** Ticked by default: valid and not a duplicate. */
  include: boolean;
  /** Same question already in a bank (it is used in the exam instead of a copy). */
  inBank: { id: string; bankId: string } | null;
  /** Same question earlier in this file (1-based position). */
  repeatOf: number | null;
}

export interface CheckContext {
  lang: Lang;
  images: Map<string, PreparedImage>;
  objectives: Map<string, string>;
  dedup: Map<string, { id: string; bankId: string }>;
  bankNames: Map<string, string>;
}

/** Formula errors found by the real renderer, as warnings on the question. */
function formulaIssues(item: ConvertedItem): ImportIssue[] {
  const out: ImportIssue[] = [];
  for (const latex of new Set(item.formulas)) {
    try {
      katex.renderToString(latex, { throwOnError: true, strict: 'ignore' });
    } catch (e) {
      const message = e instanceof Error ? e.message.replace(/^KaTeX parse error:\s*/, '') : String(e);
      out.push({ level: 'warning', code: 'formula', params: { latex, message: message.slice(0, 160) } });
    }
  }
  return out;
}

/** Converts every question and decides what is ticked: valid, not a duplicate. */
export function checkAll(file: ParsedQuestionFile, ctx: CheckContext): ImportRow[] {
  const keys = new Map<string, number>();
  const items = file.questions.map((raw, i) =>
    convertItem(raw, i + 1, {
      lang: file.language ?? ctx.lang,
      image: (name) => ctx.images.get(name)?.sha256 ?? ctx.images.get(name.toLowerCase())?.sha256 ?? null,
      objective: (code) => ctx.objectives.get(code.trim().toLowerCase()) ?? null,
      sanitize,
    }),
  );
  // Exams refer to questions by key: a key used twice names the first question only.
  markDuplicateKeys(items);
  return items.map((item, i) => {
    item.issues.push(...formulaIssues(item));
    let inBank: ImportRow['inBank'] = null;
    let repeatOf: number | null = null;
    if (item.question) {
      const key = questionDedupKey(item.question.stemHtml, item.question.payload);
      inBank = ctx.dedup.get(key) ?? null;
      if (inBank) item.issues.push({ level: 'warning', code: 'duplicateBank', params: { bank: ctx.bankNames.get(inBank.bankId) ?? '' } });
      else if (keys.has(key)) {
        repeatOf = keys.get(key)!;
        item.issues.push({ level: 'warning', code: 'duplicateFile', params: { n: repeatOf } });
      } else keys.set(key, i + 1);
    }
    const include = !!item.question && !inBank && repeatOf === null;
    return { item, include, inBank, repeatOf };
  });
}
