import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Release tooling lives in scripts/ as plain .mjs — a broken zip or a
    // mis-split font glyph is only caught here, so it is in the same suite.
    include: ['src/**/*.test.ts', 'scripts/**/*.test.mjs'],
  },
});
