import { invoke, isTauri } from '@tauri-apps/api/core';
import { zipSync } from 'fflate';
import { buildDossierFiles, MANIFEST } from '@fairmark/core/dossier';
import type { Lang } from '@fairmark/core/schema';
import { sha256Hex } from '@fairmark/core/log';
import { dossierData, ensureSigningKey, evidenceFiles, recordDossierExport, writeCheckpoint, type DossierScope, type KeyStore, type Store } from '@fairmark/db';
import verifierHtml from '@fairmark/dossier-verifier/dist/index.html?raw';
import { saveBinaryFile } from '#lib/platform/save-file.ts';
import { renderReport } from './report.ts';

let previewKey: string | null = null;

/** Desktop: Windows Credential Manager. Preview: memory only (a fresh key per reload). */
export const keyStore: KeyStore = isTauri()
  ? { get: () => invoke<string | null>('teacher_key_get'), set: (secret) => invoke('teacher_key_set', { secret }) }
  : { get: async () => previewKey, set: async (s) => void (previewKey = s) };

/** At app start: make sure the key exists and sign today's checkpoint (once a day). */
export async function dailyCheckpoint(db: Store): Promise<void> {
  const k = await ensureSigningKey(db, keyStore);
  await writeCheckpoint(db, k.secretKeyHex, 'daily');
}

export interface DossierOptions {
  scope: DossierScope;
  lang: Lang;
  pseudonymize: boolean;
  includeAnswers: boolean;
  teacher: string;
  school: string;
  subject: string;
  appVersion: string;
}

/** The report alone, for the print preview (Print → Save as PDF). */
export async function previewReport(db: Store, o: DossierOptions): Promise<string> {
  const data = await dossierData(db, o.scope);
  return renderReport(data, { ...o, generatedAt: new Date() });
}

const safe = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

/**
 * One click: signs a checkpoint, then writes dossier.zip = report, the whole log, answer files,
 * verify.html and a signed manifest. Returns false if the teacher cancels the save dialog.
 */
export async function exportDossier(db: Store, o: DossierOptions): Promise<{ saved: boolean; files: number; headCode: string }> {
  const { zip, files, name, headCode, headSeq } = await buildDossierZip(db, o);
  const saved = await saveBinaryFile(name, zip, { name: 'Dossier', extensions: ['zip'] });
  if (saved) await recordDossierExport(db, { scope: o.scope, manifestSha256: sha256Hex(files[MANIFEST]!), headSeq, files: Object.keys(files).length, pseudonymized: o.pseudonymize });
  return { saved, files: Object.keys(files).length, headCode };
}

/** Builds the dossier ZIP in memory (signs an export checkpoint first). */
export async function buildDossierZip(db: Store, o: DossierOptions) {
  const key = await ensureSigningKey(db, keyStore);
  await writeCheckpoint(db, key.secretKeyHex, 'export');
  const data = await dossierData(db, o.scope);
  const generatedAt = new Date();
  const reportHtml = renderReport(data, { ...o, generatedAt });
  const log = await db.readLog();
  const evidence = o.includeAnswers ? await evidenceFiles(db, [...new Set(log.flatMap((e) => e.evidence))]) : [];
  const files = buildDossierFiles({
    log,
    reportHtml,
    verifierHtml,
    evidence,
    scope: { from: o.scope.from, to: o.scope.to, classes: data.classes.map((c) => c.name), lang: o.lang, pseudonymized: o.pseudonymize },
    appVersion: o.appVersion,
    secretKeyHex: key.secretKeyHex,
    publicKeyHex: key.publicKeyHex,
    generatedAt: generatedAt.toISOString(),
  });
  const zip = zipSync(files, { level: 6 });
  const name = `dossier_${safe(o.teacher || 'fairmark')}_${safe(data.classes.map((c) => c.name).join('-'))}_${o.scope.from}_${o.scope.to}.zip`;
  const manifest = JSON.parse(new TextDecoder().decode(files[MANIFEST])) as { head: { code: string; seq: number } };
  return { zip, files, name, headCode: manifest.head.code, headSeq: manifest.head.seq };
}
