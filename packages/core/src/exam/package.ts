import { canonicalize } from '../log/canonical.ts';
import { sha256Hex } from '../log/hash.ts';
import type { ExamSnapshot, SnapshotItem } from '../schema/exam.ts';
import { PACKAGE_FORMAT } from '../schema/formats.ts';
import type { ExamPackage, PackageItem, RosterEntry } from '../schema/package.ts';

/** sha256 of the canonical snapshot: published with the version, echoed by every submission. */
export const snapshotHash = (s: ExamSnapshot): string => sha256Hex(canonicalize(s));

/** Fixes the student-facing tokens of MATCHING items. Called once, at publish. */
export function assignMatchTokens(items: SnapshotItem[], token: () => string): SnapshotItem[] {
  return items.map((it) => {
    if (it.payload.type !== 'MATCHING') return it;
    const used = new Set<string>();
    const tokens: Record<string, string> = {};
    for (const p of it.payload.pairs) {
      let tk = token();
      while (used.has(tk)) tk = token();
      used.add(tk);
      tokens[p.id] = tk;
    }
    return { ...it, matchTokens: tokens };
  });
}

function toPackageItem(it: SnapshotItem): PackageItem {
  const p = it.payload;
  const base: PackageItem = { pos: it.pos, type: p.type, points: it.points, stemHtml: it.stemHtml };
  switch (p.type) {
    case 'MCQ_SINGLE':
    case 'MCQ_MULTI':
    case 'TRUE_FALSE':
      return { ...base, options: p.options.map((o) => ({ id: o.id, html: o.html })) };
    case 'MATCHING': {
      const tokens = it.matchTokens ?? {};
      // Right sides are listed by token order, which carries no information about the pairing.
      const right = p.pairs.map((x) => ({ id: tokens[x.id] ?? x.id, html: x.rightHtml })).sort((a, b) => (a.id < b.id ? -1 : 1));
      return { ...base, left: p.pairs.map((x) => ({ id: x.id, html: x.leftHtml })), right };
    }
    case 'BLANKS':
      return {
        ...base,
        blanks: p.blanks.map((b) => ({ id: b.id })),
        ...(p.mode === 'wordbank' ? { wordbank: [...new Set([...p.blanks.map((b) => b.accept[0]!), ...p.distractors])].sort((a, b) => a.localeCompare(b)) } : {}),
      };
    case 'CODE':
      return p.language ? { ...base, language: p.language } : base;
    default:
      return base;
  }
}

export interface PackageInput {
  snapshot: ExamSnapshot;
  roster: RosterEntry[];
  className: string | null;
  exportedAt?: string;
}

/**
 * Builds what goes inside a student's exam file. Only IMMEDIATE mode carries a key; in
 * BLIND/HYBRID mode the file contains no correct answers at all. HTML fields are copied as
 * stored; the teacher app pre-renders math and inlines images afterwards.
 */
export function buildPackage({ snapshot, roster, className, exportedAt }: PackageInput): ExamPackage {
  return {
    format: PACKAGE_FORMAT,
    examVersionId: snapshot.examVersionId,
    snapshotSha256: snapshotHash(snapshot),
    title: snapshot.title,
    lang: snapshot.lang,
    durationMin: snapshot.durationMin,
    mode: snapshot.mode,
    settings: snapshot.settings,
    className,
    roster,
    items: snapshot.items.map(toPackageItem),
    key: snapshot.mode === 'IMMEDIATE' ? snapshot.items : null,
    exportedAt: exportedAt ?? new Date().toISOString(),
  };
}

export { untokenizeAnswers } from './tokens.ts';
export { sealSubmission, submissionIntact, type SubmissionBody } from './seal.ts';
