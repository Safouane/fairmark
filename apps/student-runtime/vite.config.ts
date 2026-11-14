import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/**
 * KaTeX's CSS lists woff2, woff and ttf for each of its 20 fonts. Every browser that runs
 * ES2017 reads woff2, so only those are kept (and inlined): ~300 KB instead of ~1.1 MB.
 */
const katexWoff2Only = (): Plugin => ({
  name: 'katex-woff2-only',
  enforce: 'pre',
  transform(code, id) {
    if (!/katex(\.min)?\.css/.test(id)) return null;
    return code.replace(/,url\(fonts\/[^)]+\.woff\) format\("woff"\),url\(fonts\/[^)]+\.ttf\) format\("truetype"\)/g, '');
  },
});

export default defineConfig({
  base: './',
  plugins: [katexWoff2Only(), viteSingleFile({ removeViteModuleLoader: true })],
  build: {
    // Old classroom PCs: ES2017 syntax only (checked again by scripts/check-bundle.mjs).
    target: 'es2017',
    cssTarget: 'chrome61',
    assetsInlineLimit: 100_000_000,
    modulePreload: false,
    reportCompressedSize: false,
  },
});
