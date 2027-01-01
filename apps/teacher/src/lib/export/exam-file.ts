import katex from 'katex';
import runtimeHtml from '@fairmark/student-runtime/dist/index.html?raw';
import { buildPackage } from '@fairmark/core/exam';
import { sha256Hex } from '@fairmark/core/log';
import type { ExamPackage, PackageItem, RosterEntry, SnapshotItem } from '@fairmark/core/schema';
import { getExamVersion, getMediaDataUrl, listClasses, listStudents, recordExport, type Store } from '@fairmark/db';
import { sanitize } from '#lib/rich-html.ts';

const TAG = '<script type="application/json" id="exam-package">__FAIRMARK_EXAM_PACKAGE__</script>';

/**
 * Turns stored question HTML into what students see: sanitized, formulas rendered once by
 * KaTeX here (the exam page ships no KaTeX code, only its CSS and fonts), images inlined.
 */
async function finalizeHtml(html: string, db: Store, media: Map<string, string | null>): Promise<string> {
  const tpl = document.createElement('template');
  tpl.innerHTML = sanitize(html);
  const root = tpl.content;
  root.querySelectorAll<HTMLElement>('[data-type="inline-math"], [data-type="block-math"]').forEach((el) => {
    const latex = el.getAttribute('data-latex') ?? '';
    const displayMode = el.getAttribute('data-type') === 'block-math';
    const wrap = document.createElement('span');
    wrap.innerHTML = katex.renderToString(latex, { throwOnError: false, displayMode, output: 'htmlAndMathml' });
    el.replaceWith(...wrap.childNodes);
  });
  const imgs = [...root.querySelectorAll<HTMLImageElement>('img[data-media]')];
  for (const img of imgs) {
    const id = img.dataset.media ?? '';
    if (!/^[0-9a-f]{64}$/.test(id)) continue;
    if (!media.has(id)) media.set(id, await getMediaDataUrl(db, id));
    const alt = img.getAttribute('alt') ?? '';
    const src = media.get(id);
    if (src) {
      const clean = document.createElement('img');
      clean.src = src;
      clean.alt = alt;
      img.replaceWith(clean);
    } else {
      const span = document.createElement('span');
      span.className = 'missing-image';
      span.textContent = `[${alt}]`;
      img.replaceWith(span);
    }
  }
  return tpl.innerHTML;
}

/** The key (IMMEDIATE mode) only needs ids and answers: drop its HTML to keep the file small. */
function slimKey(items: SnapshotItem[]): SnapshotItem[] {
  return items.map((it) => {
    const p = it.payload;
    const payload =
      'options' in p
        ? { ...p, options: p.options.map((o) => ({ ...o, html: '-' })) }
        : p.type === 'MATCHING'
          ? { ...p, pairs: p.pairs.map((x) => ({ ...x, leftHtml: '-', rightHtml: '-' })) }
          : p;
    return { ...it, stemHtml: '', payload, modelAnswer: undefined, rubric: undefined } as SnapshotItem;
  });
}

async function finalizePackage(pkg: ExamPackage, db: Store): Promise<ExamPackage> {
  const media = new Map<string, string | null>();
  const f = (h: string) => finalizeHtml(h, db, media);
  const items: PackageItem[] = [];
  for (const it of pkg.items) {
    items.push({
      ...it,
      stemHtml: await f(it.stemHtml),
      ...(it.options ? { options: await Promise.all(it.options.map(async (o) => ({ id: o.id, html: await f(o.html) }))) } : {}),
      ...(it.left ? { left: await Promise.all(it.left.map(async (o) => ({ id: o.id, html: await f(o.html) }))) } : {}),
      ...(it.right ? { right: await Promise.all(it.right.map(async (o) => ({ id: o.id, html: await f(o.html) }))) } : {}),
    });
  }
  return { ...pkg, items, key: pkg.key ? slimKey(pkg.key) : null };
}

const safeName = (s: string) =>
  s
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 120);

export interface ExamFile {
  html: string;
  fileName: string;
  sha256: string;
  students: number;
  className: string | null;
}

/** Builds one self-contained exam page for a class (or with an empty roster when classId is null). */
export async function buildExamFile(db: Store, versionId: string, classId: string | null): Promise<ExamFile> {
  const version = await getExamVersion(db, versionId);
  if (!version) throw new Error('Exam version not found');
  let roster: RosterEntry[] = [];
  let className: string | null = null;
  if (classId) {
    const cls = (await listClasses(db)).find((c) => c.id === classId);
    className = cls?.name ?? null;
    roster = (await listStudents(db, classId)).map((s) => ({ id: s.id, label: `${s.lastName} ${s.firstName}`, className: className ?? '', order: s.orderNumber }));
  }
  const pkg = await finalizePackage(buildPackage({ snapshot: version.snapshot, roster, className }), db);
  // JSON inside <script>: escape "<" so no string can close the tag; U+2028/9 for old parsers.
  const LS = new RegExp(String.fromCharCode(0x2028), 'g');
  const PS = new RegExp(String.fromCharCode(0x2029), 'g');
  const json = JSON.stringify(pkg).replace(/</g, '\\u003c').replace(LS, '\\u2028').replace(PS, '\\u2029');
  const parts = runtimeHtml.split(TAG);
  if (parts.length !== 2) throw new Error('Student runtime template is invalid');
  const html = parts[0] + `<script type="application/json" id="exam-package">${json}</script>` + parts[1];
  const fileName = `${safeName(version.snapshot.title)}_${safeName(className ?? 'sans-liste')}_v${version.snapshot.n}.html`;
  return { html, fileName, sha256: sha256Hex(html), students: roster.length, className };
}

export async function exportExam(db: Store, versionId: string, classId: string | null, save: (file: ExamFile) => Promise<boolean>): Promise<ExamFile | null> {
  const file = await buildExamFile(db, versionId, classId);
  if (!(await save(file))) return null;
  await recordExport(db, { versionId, className: file.className, fileSha256: file.sha256, students: file.students, fileName: file.fileName });
  return file;
}
