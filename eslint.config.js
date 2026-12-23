import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

/**
 * Lint rules for PerfLens.
 *
 * Deliberately narrow. The codebase is already strict-typed and heavily
 * commented, so a broad style preset would only produce noise that trains people
 * to run `--fix` without reading. What is here are the rules that catch classes
 * of bug this project can actually ship:
 *
 *  - Floating promises. Nearly everything in an extension is async, and a dropped
 *    `await` on a storage write is invisible until history goes missing.
 *  - `any` and unsafe assertions, which would quietly undo the type discipline
 *    that makes the collector's data model trustworthy.
 *  - Unused code, so deleted features leave no residue.
 *  - `innerHTML` on anything but the one audited render path (see below).
 */
export default tseslint.config(
  { ignores: ['dist/**', 'release/**', 'store/**', 'node_modules/**', 'public/*.js'] },

  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,

  {
    files: ['src/**/*.ts', 'dev/**/*.ts', '*.ts'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
      globals: { ...globals.browser, chrome: 'readonly' },
    },
    rules: {
      // Async is the default here; a dropped promise is the default bug.
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/await-thenable': 'error',

      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/no-unsafe-call': 'error',
      '@typescript-eslint/no-unsafe-return': 'error',
      '@typescript-eslint/no-unsafe-argument': 'error',

      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],

      /**
       * Off: an `async` function with no `await` is how you satisfy a
       * Promise-returning contract. `SurfaceOptions.resolveTab` returns a promise
       * because the panel's implementation genuinely awaits; the popup's resolves
       * synchronously. Rewriting the latter to `Promise.resolve(...)` to satisfy a
       * linter would make the two implementations of one interface look unrelated.
       */
      '@typescript-eslint/require-await': 'off',

      /**
       * Off, and not negotiable: its autofix is actively harmful here. Chrome's
       * `sendMessage` and `closest` return `any` / `Element | null`, so the
       * assertions narrowing them look "unnecessary" to this rule — and `--fix`
       * deletes them, turning typed values back into `any` and dropping
       * `HTMLElement` down to `Element` (which has no `dataset`). The unsafe-*
       * rules below are the ones that actually keep `any` out; they catch the same
       * class of problem without rewriting correct code into broken code.
       */
      '@typescript-eslint/no-unnecessary-type-assertion': 'off',

      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-var': 'error',
      'prefer-const': 'error',
      'no-console': 'error',
      'no-restricted-globals': ['error', { name: 'event', message: 'Use the handler parameter.' }],
    },
  },

  /**
   * The render layer builds HTML strings and the controller assigns them. That is
   * the design (one pure `PerfRun` → HTML function, shared by both surfaces), and
   * it is safe only because every untrusted value goes through `esc()` in
   * format.ts. Restricting `innerHTML` everywhere else keeps that audit surface
   * from spreading: a second place that writes markup is a second place to check.
   */
  {
    files: ['src/**/*.ts'],
    ignores: [
      'src/ui/**',
      'src/panel/**',
      'src/collector/highlight.ts',
      'src/**/*.test.ts',
    ],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'root',
          property: 'innerHTML',
          message: 'Render HTML through src/ui/render.ts, which escapes via esc().',
        },
      ],
    },
  },

  /**
   * Tests reach into mocked chrome APIs and partial DOM entries constantly, and
   * the casts that requires are the point of the fixture — not a type hole in
   * shipped code.
   */
  {
    files: ['src/**/*.test.ts', 'src/test/**/*.ts', 'dev/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/no-floating-promises': 'off',
      'no-console': 'off',
      /**
       * Off: referencing a mocked method as a value — `chrome.storage.local.get`
       * to assert on the spy — is the normal shape of a fixture assertion, not an
       * accidentally-unbound `this`.
       */
      '@typescript-eslint/unbound-method': 'off',
    },
  },

  // One screenful of one topic per file. Tests are lists, so they are exempt.
  {
    files: ['src/**/*.ts'],
    ignores: ['src/**/*.test.ts', 'src/test/**'],
    rules: { 'max-lines': ['error', { max: 300 }] },
  },

  // Release tooling is plain ESM JavaScript run by node, not part of the bundle.
  {
    files: ['scripts/**/*.mjs', 'e2e/**/*.mjs', 'eslint.config.js'],
    extends: [tseslint.configs.disableTypeChecked],
    // Browser globals too: the store-asset capture script passes callbacks to
    // Playwright's `page.evaluate`, whose body runs in the page, not in node.
    languageOptions: { globals: { ...globals.node, ...globals.browser, chrome: 'readonly' } },
    rules: { 'no-console': 'off' },
  },
);
