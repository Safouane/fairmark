#!/usr/bin/env node
// Fetches the pinned llama.cpp CPU build for Windows, checks its SHA-256, and copies only what
// llama-server needs into apps/teacher/src-tauri/resources/llama (bundled by the installer).
//
//   node tools/fetch-llama.mjs              download from the official GitHub release
//   node tools/fetch-llama.mjs --zip <file> use an already downloaded archive (offline machines)
//
// Updating: change BUILD and SHA256 together, then run the AI smoke test (docs/07-roadmap.md).
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BUILD = 'b12048';
const ASSET = `llama-${BUILD}-bin-win-cpu-x64.zip`;
const SHA256 = 'e05b3d640ddc44a4cc8f032c262aceedaec1252a398bee8f4246b1bffaf161be';
const URL = `https://github.com/ggml-org/llama.cpp/releases/download/${BUILD}/${ASSET}`;

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dest = join(root, 'apps/teacher/src-tauri/resources/llama');
/** llama-server, its own libraries, the ggml CPU backends (picked at runtime per CPU), OpenMP, licences. */
const keep = (name) =>
  name === 'llama-server.exe' ||
  /^(llama-server-impl|llama|llama-common|mtmd|libomp)\.dll$/i.test(name) ||
  (/^ggml.*\.dll$/i.test(name) && !/rpc/i.test(name)) ||
  /^LICENSE/i.test(name);

const zipArg = process.argv.indexOf('--zip');
let zipPath;
const work = mkdtempSync(join(tmpdir(), 'fairmark-llama-'));
try {
  if (zipArg > 0) {
    zipPath = process.argv[zipArg + 1];
  } else {
    console.log(`Downloading ${URL}`);
    const res = await fetch(URL);
    if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
    zipPath = join(work, ASSET);
    writeFileSync(zipPath, Buffer.from(await res.arrayBuffer()));
  }
  const sha = createHash('sha256').update(readFileSync(zipPath)).digest('hex');
  if (sha !== SHA256) throw new Error(`Checksum mismatch for ${ASSET}\n  expected ${SHA256}\n  got      ${sha}`);

  const out = join(work, 'x');
  mkdirSync(out);
  // Windows 10+ ships bsdtar, which reads zip files (GNU tar from Git Bash does not: call it by path).
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'tar.exe') : 'bsdtar';
  execFileSync(tar, ['-xf', zipPath, '-C', out]);
  for (const f of existsSync(dest) ? readdirSync(dest) : []) if (f !== 'README.md') rmSync(join(dest, f), { recursive: true });
  mkdirSync(dest, { recursive: true });
  const files = readdirSync(out).filter(keep);
  if (!files.includes('llama-server.exe')) throw new Error('llama-server.exe not found in the archive');
  for (const f of files) copyFileSync(join(out, f), join(dest, f));
  writeFileSync(join(dest, 'VERSION'), `${BUILD} ${SHA256}\n`);
  console.log(`llama.cpp ${BUILD}: ${files.length} files → ${dest}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
