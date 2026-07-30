/**
 * MAIN-world soft-navigation probe (PRD F1, R-M2).
 *
 * The collector runs in the content script's **isolated world**, which shares the
 * DOM with the page but not its JS realm. `history` is a different object there,
 * so patching `history.pushState` from the collector was invisible to the page's
 * own router: SPA route changes were never detected. CLS then kept accruing
 * across routes, TBT and paint metrics stayed attributed to the initial
 * navigation, and every reading was filed under whichever URL happened to be
 * showing when the popup opened.
 *
 * This script runs in the page's own realm, so the patch it installs is the one
 * the router actually calls. It forwards nothing but the resulting URL — the
 * collector decides whether that URL is a new route.
 *
 * Runs at document_start so the hook is in place before any router loads. The
 * real method is always called first, so a route change is never swallowed if
 * postMessage throws, and `location.href` is already the new URL when we read it.
 */
const send = (): void => {
  try {
    window.postMessage({ source: 'perflens-nav', url: location.href }, location.origin);
  } catch {
    /* origin restrictions — ignore */
  }
};

try {
  const push = history.pushState.bind(history);
  const replace = history.replaceState.bind(history);
  history.pushState = function (...args: Parameters<History['pushState']>): void {
    push(...args);
    send();
  };
  history.replaceState = function (...args: Parameters<History['replaceState']>): void {
    replace(...args);
    send();
  };
} catch {
  /* history not patchable — popstate/hashchange below still cover back/forward */
}

window.addEventListener('popstate', send);
window.addEventListener('hashchange', send);
