#!/usr/bin/env node
// Gathers a release in release/<version>/ after `pnpm tauri build`:
//   Fairmark-Setup-Windows-x64.exe     the Windows installer (stable filename for 1-click links)
//   verify.html                        the dossier verifier, distributed on its own so inspectors
//                                      can use a copy that did not come inside a teacher's dossier
//   guide-fr.md, guide-ar.md, guide-en.md
//   SHA256SUMS.txt                     checksums of everything above (published with the release)
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(readFileSync(join(root, 'apps/teacher/src-tauri/tauri.conf.json'), 'utf8')).version;
const nsis = join(root, 'apps/teacher/src-tauri/target/release/bundle/nsis');
const setup = existsSync(nsis) ? readdirSync(nsis).find((f) => f === `Fairmark_${version}_x64-setup.exe`) : undefined;
if (!setup) throw new Error(`Installer for ${version} not found: run "node tools/fetch-llama.mjs" then "pnpm tauri build" first`);
const verifier = join(root, 'apps/dossier-verifier/dist/index.html');
if (!existsSync(verifier)) throw new Error('verify.html not built: run "pnpm --filter @fairmark/dossier-verifier build"');

const out = join(root, 'release', version);
mkdirSync(out, { recursive: true });
const files = [
  [join(nsis, setup), 'Fairmark-Setup-Windows-x64.exe'],
  [verifier, 'verify.html'],
  ...['fr', 'ar', 'en'].map((l) => [join(root, `docs/guide/${l}.md`), `guide-${l}.md`]),
];
const sums = [];
for (const [from, name] of files) {
  copyFileSync(from, join(out, name));
  sums.push(`${createHash('sha256').update(readFileSync(from)).digest('hex')}  ${name}`);
}
const sumsText = sums.join('\n') + '\n';
writeFileSync(join(out, 'SHA256SUMS.txt'), sumsText);
writeFileSync(
  join(out, 'RELEASE_NOTES.md'),
  [
    `## Fairmark v${version}`,
    '',
    '### Téléchargement · التحميل · Download',
    '',
    '- **Windows (64-bit) :** téléchargez **`Fairmark-Setup-Windows-x64.exe`** ci-dessous et double-cliquez dessus pour installer Fairmark (aucun droit administrateur requis, fonctionne hors ligne après installation).',
    '- **Vérificateur de dossier hors ligne :** `verify.html` (pour les inspecteurs).',
    '- **Guides de l’enseignant :** `guide-fr.md` · `guide-ar.md` · `guide-en.md`.',
    '',
    '> **Windows SmartScreen :** l’installateur n’est pas encore signé numériquement. Au premier lancement, cliquez sur **Informations complémentaires → Exécuter quand même** (*More info → Run anyway* / *مزيد من المعلومات ← التشغيل على أي حال*).',
    '',
    '### SHA-256',
    '',
    '```text',
    sumsText.trim(),
    '```',
    '',
  ].join('\n'),
);
console.log(`Fairmark ${version} → ${out}\n${sums.join('\n')}`);
