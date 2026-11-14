import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/** One self-contained verify.html, shipped inside every dossier. Inspectors' browsers are recent. */
export default defineConfig({
  base: './',
  plugins: [viteSingleFile({ removeViteModuleLoader: true })],
  build: { target: 'es2020', assetsInlineLimit: 100_000_000, modulePreload: false, reportCompressedSize: false },
});
