/**
 * MAIN-world probe (PRD §11, F7 + §8.4). Runs in the page's own JS context so it
 * can see framework globals, dev-mode hooks, uncaught errors, and deprecation
 * reports that the isolated content script cannot.
 *
 * It only *observes* — event listeners and a ReportingObserver — and posts hints
 * back via window.postMessage. Nothing on the page is patched or mutated, which
 * is why console.* is deliberately not wrapped: uncaught errors and unhandled
 * rejections carry the same signal without touching page state.
 */
import type { EnvHints } from '../shared/messages';

let jsErrors = 0;
const deprecations = new Set<string>();

window.addEventListener('error', () => { jsErrors += 1; }, true);
window.addEventListener('unhandledrejection', () => { jsErrors += 1; }, true);

try {
  const Observer = (window as unknown as { ReportingObserver?: ReportingObserverCtor })
    .ReportingObserver;
  if (Observer) {
    new Observer(
      (reports) => {
        for (const r of reports) {
          const id = r.body?.id ?? r.body?.message ?? r.type;
          if (id) deprecations.add(`${r.type}: ${String(id)}`);
        }
      },
      { types: ['deprecation', 'intervention'], buffered: true },
    ).observe();
  }
} catch {
  /* ReportingObserver unavailable — the deprecated-API check stays `unknown` */
}

function detect(): EnvHints {
  const w = window as unknown as Record<string, unknown>;
  const frameworks: string[] = [];
  const devGlobals: string[] = [];

  if (w['__REACT_DEVTOOLS_GLOBAL_HOOK__'] || w['React']) frameworks.push('React');
  if (w['__NEXT_DATA__'] || w['next']) frameworks.push('Next.js');
  if (w['__NUXT__'] || w['$nuxt']) frameworks.push('Nuxt');
  if (w['__VUE__'] || w['Vue']) frameworks.push('Vue');
  if (w['ng'] || w['getAllAngularRootElements']) frameworks.push('Angular');
  if (w['__svelte'] || document.querySelector('[class*="svelte-"]')) frameworks.push('Svelte');
  if (w['__gatsby']) frameworks.push('Gatsby');

  // Dev-mode hooks — presence suggests an unminified/instrumented build.
  const reactHook = w['__REACT_DEVTOOLS_GLOBAL_HOOK__'] as { renderers?: Map<unknown, unknown> } | undefined;
  if (reactHook?.renderers && reactHook.renderers.size > 0) devGlobals.push('react-renderers');
  if (w['__vite_plugin_react_preamble_installed__']) devGlobals.push('vite-react-preamble');

  // HMR / dev-server client scripts.
  const scripts = Array.from(document.querySelectorAll('script[src]')) as HTMLScriptElement[];
  const hmr = scripts.some((s) =>
    /(@vite\/client|webpack-dev-server|sockjs-node|__webpack_hmr|@react-refresh|hot-update)/.test(
      s.src,
    ),
  );
  const sourcemaps = scripts.some((s) => /\?t=\d{10,}/.test(s.src)); // vite dev cache-bust

  return {
    frameworks: [...new Set(frameworks)],
    hmr,
    sourcemaps,
    devGlobals,
    jsErrors,
    deprecations: [...deprecations].slice(0, 10),
    probed: true,
  };
}

function post(): void {
  try {
    window.postMessage({ source: 'perflens-env', hints: detect() }, window.location.origin);
  } catch {
    /* origin restrictions — ignore */
  }
}

// Frameworks attach during load and errors arrive later, so keep the collector's
// copy fresh: post now, once settled after load, then on a slow heartbeat.
post();
if (document.readyState !== 'complete') {
  window.addEventListener('load', () => setTimeout(post, 300), { once: true });
}
setInterval(post, 2000);

interface ReportingObserverCtor {
  new (
    callback: (reports: readonly ReportEntry[]) => void,
    options: { types: string[]; buffered: boolean },
  ): { observe: () => void };
}
interface ReportEntry {
  readonly type: string;
  readonly body?: { readonly id?: string; readonly message?: string } | null;
}
