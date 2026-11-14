import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildTokensCss } from '../src/build-css.ts';

const target = fileURLToPath(new URL('../src/tokens.css', import.meta.url));
writeFileSync(target, buildTokensCss());
console.log(`Wrote ${target}`);
