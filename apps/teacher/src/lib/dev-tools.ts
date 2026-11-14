/**
 * Dev-only test hook (loaded by app-state in `pnpm dev` only, never in production builds):
 * exposes repositories and exporters to the browser console for end-to-end checks.
 */
import * as db from '@fairmark/db';
import * as exam from '@fairmark/core/exam';
import * as grading from '@fairmark/core/grading';
import * as roster from '@fairmark/core/roster';
import * as schema from '@fairmark/core/schema';
import * as ai from '@fairmark/core/ai';
import { aiWorker } from './ai-worker.svelte.ts';
import * as coreDossier from '@fairmark/core/dossier';
import { zipSync } from 'fflate';
import { buildDossierZip, previewReport } from './dossier/export.ts';
import verifierHtml from '@fairmark/dossier-verifier/dist/index.html?raw';
import { buildExamFile } from './export/exam-file.ts';
import { sampleWorkbook } from './platform/workbook.ts';

export function install(store: db.Store): void {
  (globalThis as Record<string, unknown>).__fairmarkDev = { store, db, exam, grading, roster, schema, ai, aiWorker, dossier: { ...coreDossier, buildDossierZip, previewReport, verifierHtml, zipSync }, buildExamFile, sampleWorkbook };
}
