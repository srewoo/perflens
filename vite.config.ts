import { defineConfig } from 'vite';
import { crx } from '@crxjs/vite-plugin';
import manifest from './manifest.config';

export default defineConfig({
  plugins: [crx({ manifest })],
  build: {
    // The store screenshots run a dev server, which would otherwise replace the real build.
    outDir: process.env.PERFLENS_OUT_DIR ?? 'dist',
    target: 'es2022',
    // NFR-6: packed extension ≤ 2MB. Keep chunks legible for review.
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      input: {
        report: 'src/report/index.html',
        devtools: 'src/devtools/devtools.html',
        panel: 'src/panel/index.html',
      },
    },
  },
  server: {
    port: 5178,
    strictPort: true,
  },
});
