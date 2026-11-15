#!/usr/bin/env node
// Gathers a release in release/<version>/ after `pnpm tauri build`:
//   Fairmark_<version>_x64-setup.exe   the installer
//   verify.html                        the dossier verifier, distributed on its own so inspectors
//                                      can use a copy that did not come inside a teacher's dossier
//   guide-fr.md, guide-ar.md, guide-en.md
//   SHA256SUMS.txt                     checksums of everything above (publish them with the release)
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
  [join(nsis, setup), setup],
  [verifier, 'verify.html'],
  ...['fr', 'ar', 'en'].map((l) => [join(root, `docs/guide/${l}.md`), `guide-${l}.md`]),
];
const sums = [];
for (const [from, name] of files) {
  copyFileSync(from, join(out, name));
  sums.push(`${createHash('sha256').update(readFileSync(from)).digest('hex')}  ${name}`);
}
writeFileSync(join(out, 'SHA256SUMS.txt'), sums.join('\n') + '\n');
console.log(`Fairmark ${version} → ${out}\n${sums.join('\n')}`);
