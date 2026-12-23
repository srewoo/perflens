import { defineManifest } from '@crxjs/vite-plugin';
import pkg from './package.json' with { type: 'json' };

/**
 * Least-privilege MV3 manifest.
 *
 * `activeTab` lets PerfLens read the page you open it on, and only then. Anything wider is
 * optional and asked for when needed:
 *
 *  - host access, per site or for all sites, so measuring starts with the page instead of
 *    when PerfLens is opened;
 *  - `browsingData`, for the "Clear site data" button.
 *
 * Two keys make Chrome show a warning at install, and neither can be optional:
 *
 *  - `debugger`, the only way an extension can slow the processor or network, go offline or
 *    measure unused code. It attaches when the user starts one of those and detaches after;
 *  - `devtools_page`, for the DevTools panel.
 *
 * `e2e/access.test.mjs` asks Chrome for the exact warnings, so a new one cannot slip in.
 */
const WEB: string[] = ['http://*/*', 'https://*/*'];

export default defineManifest({
  manifest_version: 3,
  name: 'PerfLens',
  version: pkg.version,
  description: 'See how fast the page you are on is, what slows it down, and how it does on a slow phone, slow network or no network.',
  minimum_chrome_version: '125',

  action: {
    default_title: 'PerfLens',
    default_popup: 'src/popup/index.html',
  },
  devtools_page: 'src/devtools/devtools.html',
  background: {
    service_worker: 'src/background/service-worker.ts',
    type: 'module',
  },

  permissions: ['activeTab', 'scripting', 'storage', 'debugger'],
  optional_permissions: ['browsingData'],
  optional_host_permissions: WEB,

  icons: {
    16: 'icons/icon-16.png',
    32: 'icons/icon-32.png',
    48: 'icons/icon-48.png',
    128: 'icons/icon-128.png',
  },
});
