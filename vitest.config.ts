import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Release tooling lives in scripts/ as plain .mjs — a broken zip or a
    // mis-split font glyph is only caught here, so it is in the same suite.
    include: ['src/**/*.test.ts', 'scripts/**/*.test.mjs'],
    server: {
      deps: {
        /**
         * The accuracy gate re-imports `web-vitals` per test case to get a clean
         * copy of its module-level state (the visibility watcher's first-hidden
         * time, the interaction-count polyfill's observed id range).
         * `vi.resetModules()` only clears Vitest's own module registry, so a
         * dependency left externalised is loaded once by Node and keeps its state
         * across cases — which silently made the differential compare against a
         * reference still carrying the previous test's interaction count.
         */
        inline: ['web-vitals'],
      },
    },
  },
});
