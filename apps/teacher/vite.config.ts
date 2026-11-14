import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

// Tauri serves the static build from disk; there is no server, so the app is a pure SPA.
export default defineConfig({
  plugins: [
    sveltekit({
      adapter: adapter({ fallback: 'index.html' }),
    }),
  ],
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
    // Tauri watches src-tauri itself.
    watch: { ignored: ['**/src-tauri/**'] },
  },
  build: {
    // WebView2 on Windows 10/11 is evergreen Chromium.
    target: 'chrome110',
  },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
});
