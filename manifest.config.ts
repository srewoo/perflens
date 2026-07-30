import { defineManifest } from '@crxjs/vite-plugin';
import pkg from './package.json' with { type: 'json' };

/**
 * Least-privilege MV3 manifest (PRD §12).
 * Only permissions that survive "what feature dies without it?" are declared.
 * `webRequest`, `downloads`, `offscreen`, `webNavigation`, `unlimitedStorage`
 * are deliberately NOT requested — see PRD §12 for the rationale.
 */
export default defineManifest({
  manifest_version: 3,
  name: 'PerfLens',
  version: pkg.version,
  description:
    'Real-session performance observer. Reads page timing locally; sends nothing anywhere unless you switch on the CrUX field-data comparison.',
  minimum_chrome_version: '116',

  action: {
    default_title: 'PerfLens',
    default_popup: 'src/popup/index.html',
  },

  devtools_page: 'src/devtools/devtools.html',

  background: {
    service_worker: 'src/background/service-worker.ts',
    type: 'module',
  },

  // Always-on collector bootstrap at document_start (PRD §11, R-M7). The build
  // emits a tiny loader that dynamically imports the collector chunk, so the
  // observers register a tick later than document_start; every observer uses
  // `buffered: true`, so nothing emitted in that window is lost, and a run is
  // only tagged `partial` when the buffer genuinely came back empty.
  content_scripts: [
    {
      matches: ['http://*/*', 'https://*/*'],
      js: ['src/collector/content.ts'],
      run_at: 'document_start',
      all_frames: false,
    },
    // MAIN-world probe for framework/build detection (PRD F7).
    {
      matches: ['http://*/*', 'https://*/*'],
      js: ['src/collector/env-probe.ts'],
      run_at: 'document_end',
      world: 'MAIN',
      all_frames: false,
    },
    // MAIN-world soft-navigation hook. Must be MAIN (the isolated world has its
    // own `history`, so a patch there is invisible to the page's router) and
    // must be document_start (the hook has to beat the router to it).
    {
      matches: ['http://*/*', 'https://*/*'],
      js: ['src/collector/nav-probe.ts'],
      run_at: 'document_start',
      world: 'MAIN',
      all_frames: false,
    },
  ],

  /**
   * `activeTab` is deliberately absent. It would only duplicate what the broad
   * `host_permissions` below already grant permanently, and it cannot replace
   * them: the DevTools panel reaches the same code paths as the popup, and an
   * activeTab grant needs a user gesture on the action — which a panel click is
   * not. So it would be dead weight that still reads as a requested permission.
   */
  /**
   * `debugger` powers throttled Cold Runs (CPU + network emulation over CDP),
   * which is the only way to make a reading reproducible across machines.
   *
   * It is listed here and not in `optional_permissions` because Chrome forbids
   * that: `debugger` is on the list of permissions that cannot be optional, and
   * declaring it there makes Chrome drop it silently ("Permission 'debugger'
   * cannot be listed as optional. This permission will be omitted.") — leaving
   * `chrome.debugger` undefined and throttling permanently broken.
   *
   * So the cost is real and unavoidable: every install shows the debugger warning,
   * including for the majority who never throttle. PerfLens still gates the
   * capability behind an explicit per-run choice and never attaches unless the
   * user picks a throttled profile, but the install prompt cannot be made to
   * reflect that.
   */
  permissions: ['scripting', 'storage', 'browsingData', 'debugger'],

  // Broad host access is required for a document_start collector on arbitrary
  // pages. Justified with a plain-language privacy statement in the store
  // listing (PRD R-P1): nothing leaves the machine.
  host_permissions: ['http://*/*', 'https://*/*'],

  /**
   * Deliberately empty. `axe.min.js` is injected with chrome.scripting (which
   * reads it from the package, not over the network) and `how-scoring.html` is
   * opened with chrome.tabs.create from an extension page — neither needs to be
   * web-accessible. Exposing them would let any site fetch a known extension
   * URL and fingerprint PerfLens, which a local-only tool has no reason to
   * allow.
   *
   * The build tool still adds entries for the hashed content-script chunks its
   * document_start loader imports — those must stay reachable or the collector
   * can't load at all. They are the only remaining exposure, and their names
   * change with every build.
   */
  web_accessible_resources: [],

  icons: {
    16: 'icons/icon-16.png',
    32: 'icons/icon-32.png',
    48: 'icons/icon-48.png',
    128: 'icons/icon-128.png',
  },
});
