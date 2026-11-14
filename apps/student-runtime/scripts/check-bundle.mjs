// Verifies the built student page meets the Phase 3 exit criteria (docs/07-roadmap.md):
// ES2017 syntax only, no post-2017 APIs we know old browsers lack, no network access,
// fits the 1.5 MB budget, and carries exactly one package placeholder.
import { readFileSync } from 'node:fs';
import { parse } from 'acorn';

const file = new URL('../dist/index.html', import.meta.url);
const html = readFileSync(file, 'utf8');
const errors = [];

const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].filter(([, attrs]) => !/application\/json/.test(attrs));
if (scripts.length === 0) errors.push('no inline script found');
for (const [, attrs, code] of scripts) {
  try {
    parse(code, { ecmaVersion: 2017, sourceType: /type="module"/.test(attrs) ? 'module' : 'script' });
  } catch (e) {
    const at = e.pos ?? 0;
    errors.push(`syntax newer than ES2017: ${e.message} near «${code.slice(Math.max(0, at - 40), at + 40)}»`);
  }
  for (const [name, re] of [
    ['globalThis', /\bglobalThis\b/],
    ['Object.fromEntries', /\.fromEntries\(/],
    ['Array.prototype.flat/flatMap', /\.flat(Map)?\(/],
    ['String.prototype.replaceAll', /\.replaceAll\(/],
    ['structuredClone', /\bstructuredClone\(/],
    ['Promise.allSettled/any', /Promise\.(allSettled|any)\(/],
    ['BigInt', /\bBigInt\(/],
    ['network: fetch/XMLHttpRequest/WebSocket', /\bfetch\(|XMLHttpRequest|WebSocket\(/],
    ['zod in the runtime', /ZodError|\$ZodType/],
  ]) {
    if (re.test(code)) errors.push(`uses ${name}`);
  }
}

const TAG = '<script type="application/json" id="exam-package">__FAIRMARK_EXAM_PACKAGE__</script>';
if (html.split(TAG).length !== 2) errors.push('the package placeholder tag must appear exactly once');
if (/format\("woff"\)|format\("truetype"\)/.test(html)) errors.push('KaTeX woff/ttf fallbacks were not stripped');
if (!/Content-Security-Policy/.test(html) || !/connect-src 'none'/.test(html)) errors.push('missing offline Content-Security-Policy');

const bytes = Buffer.byteLength(html);
const BUDGET = 1.5 * 1024 * 1024;
if (bytes > BUDGET) errors.push(`bundle is ${(bytes / 1024).toFixed(0)} KB, over the 1.5 MB budget`);

if (errors.length) {
  console.error('✗ student runtime check failed:\n  - ' + errors.join('\n  - '));
  process.exit(1);
}
console.log(`✓ student runtime: ES2017, offline CSP, ${(bytes / 1024).toFixed(0)} KB (budget 1536 KB)`);
