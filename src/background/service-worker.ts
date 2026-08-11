import {
  CLEARABLE_CATEGORIES,
  GET_SNAPSHOT,
  sendToTab,
  type ClearCategory,
  type ClearResult,
  type CollectorSnapshot,
  type Request,
  type Response,
} from '../shared/messages';
import { buildRun } from '../scoring/build-run';
import { saveRun } from '../history/store';
import {
  applyThrottling, clearThrottling, type AttachFailure, type ThrottleProfile,
} from './throttle';

/**
 * MV3 service worker (PRD §11). Handles the side-effectful actions the popup
 * can't do itself: clearing site data (F8, explicit user action only),
 * orchestrating a Cold Run, and auto-capturing the cold baseline once the
 * reload finishes.
 *
 * A Cold Run is a cache-bypassing hard reload and *nothing else*. It must not
 * touch cookies or storage: the measurement target is usually a logged-in page,
 * and signing the user out to take a reading is a worse outcome than a slightly
 * less pristine baseline. Site data clearing lives behind the separate,
 * confirmed "Clear" action for anyone who does want a true first-visit run.
 *
 * Holds no long-lived state — cold-run state lives in chrome.storage.session so
 * a mid-run SW termination (R3) can't lose it. The worst case for a termination
 * during the settle delay is a skipped auto-capture; the flag survives, so the
 * surface still labels its own reading `cold`.
 */

const COLD_PREFIX = 'perflens:cold:';
/** Time after `load` before the cold baseline is captured, so LCP/TBT settle. */
const SETTLE_MS = 2500;

/**
 * `armed`    — cache-bypassing reload issued; waiting for the load to complete.
 * `captured` — auto-capture has already stored this cold run.
 */
interface ColdState {
  readonly armed: boolean;
  readonly captured: boolean;
  /**
   * Throttling profile applied for this run, so the capture can record the
   * conditions it was taken under and the tab can be un-throttled afterwards.
   */
  readonly throttle?: ThrottleProfile;
}

/** Map our per-origin categories to chrome.browsingData data-type keys. */
const CATEGORY_KEY: Record<ClearCategory, keyof chrome.browsingData.DataTypeSet> = {
  cookies: 'cookies',
  localStorage: 'localStorage',
  indexedDB: 'indexedDB',
  cacheStorage: 'cacheStorage',
  serviceWorkers: 'serviceWorkers',
  fileSystems: 'fileSystems',
};

async function clearSiteData(origin: string): Promise<ClearResult> {
  const perCategory = {} as Record<ClearCategory, boolean>;
  for (const category of CLEARABLE_CATEGORIES) {
    try {
      await chrome.browsingData.remove({ origins: [origin] }, { [CATEGORY_KEY[category]]: true });
      perCategory[category] = true;
    } catch {
      // The HTTP disk cache and some types cannot be cleared per-origin — this
      // is a platform limit surfaced in the UI (F8), not a silent failure.
      perCategory[category] = false;
    }
  }
  return { perCategory, origin };
}

/* ---- cold-run state (chrome.storage.session) ---- */

async function getColdState(tabId: number): Promise<ColdState | null> {
  const key = COLD_PREFIX + tabId;
  const got = await chrome.storage.session.get(key);
  return (got[key] as ColdState | undefined) ?? null;
}

async function setColdState(tabId: number, state: ColdState): Promise<void> {
  await chrome.storage.session.set({ [COLD_PREFIX + tabId]: state });
}

async function clearColdState(tabId: number): Promise<void> {
  await chrome.storage.session.remove(COLD_PREFIX + tabId);
}

/**
 * Arm the tab and hard-reload it. `bypassCache: true` is Chrome's hard reload:
 * the HTTP cache is bypassed for the navigation and its subresources, and the
 * service worker is skipped, so the bytes come from the server. Cookies,
 * localStorage, IndexedDB and Cache Storage are deliberately left alone — the
 * session survives the run.
 */
async function startColdRun(
  tabId: number,
  profile: ThrottleProfile = 'none',
): Promise<{ throttled: boolean; reason?: AttachFailure }> {
  // Throttling is applied *before* the reload so the navigation itself is
  // throttled. Applying it after would leave TTFB and the initial paints measured
  // at full speed and only subresources slowed — a reading that is neither
  // throttled nor honest about it.
  const attach = await applyThrottling(tabId, profile);
  if (!attach.ok) {
    // Refuse rather than silently fall back to an un-throttled run: the user asked
    // for reproducible conditions, and quietly not providing them would put an
    // unthrottled number under a throttled label.
    return { throttled: false, ...(attach.reason ? { reason: attach.reason } : {}) };
  }
  const throttled = profile !== 'none';
  await setColdState(tabId, { armed: true, captured: false, throttle: profile });
  await chrome.tabs.reload(tabId, { bypassCache: true });
  return { throttled };
}

/**
 * Cold Run auto-capture (PRD F8): once the reloaded page finishes loading, wait
 * for the metrics to settle, read the collector, and store the baseline — so a
 * comparable cold run exists even if the user never reopens the surface.
 */
async function autoCaptureCold(tabId: number): Promise<void> {
  await delay(SETTLE_MS);
  const state = await getColdState(tabId);
  if (!state || state.armed || state.captured) return;

  const snapshot = await requestSnapshot(tabId);
  if (!snapshot || !snapshot.loaded) return;

  const run = buildRun(snapshot, {
    id: crypto.randomUUID(),
    timestamp: Date.now(),
    runType: 'cold',
    throttle: state.throttle ?? 'none',
  });
  // Only claim the capture if the write actually landed. The surface skips its
  // own write whenever `captured` is set, so claiming a rejected run (suppressed
  // dev-build score, still-loading page) means *nobody* stores the cold run and
  // History stays empty however many Cold Runs the user takes.
  const { stored } = await saveRun(run);
  await setColdState(tabId, { armed: false, captured: stored, throttle: state.throttle ?? 'none' });
  // The reading is taken; give the tab back to the user at full speed. Leaving it
  // throttled would look like the site had simply become slow.
  if (state.throttle && state.throttle !== 'none') await clearThrottling(tabId);
}

async function requestSnapshot(tabId: number): Promise<CollectorSnapshot | null> {
  // sendToTab resolves undefined rather than throwing when there is no collector
  // on the tab (a restricted page, or one that has already navigated away).
  const res = await sendToTab(tabId, GET_SNAPSHOT);
  return res?.type === 'PERFLENS_SNAPSHOT' ? res.snapshot : null;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* ---- tab lifecycle ---- */

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  void (async () => {
    const state = await getColdState(tabId);
    if (!state) return;

    if (changeInfo.status === 'complete') {
      if (state.armed) {
        // This load is the cold one: disarm, then capture once it settles.
        await setColdState(tabId, {
          armed: false, captured: false, throttle: state.throttle ?? 'none',
        });
        await autoCaptureCold(tabId);
      }
      return;
    }
    // A navigation the user started — this tab is no longer the cold run.
    if (changeInfo.status === 'loading' && !state.armed) {
      if (state.throttle && state.throttle !== 'none') await clearThrottling(tabId);
      await clearColdState(tabId);
    }
  })();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  // Detaching a debugger from a closed tab is a no-op, but a tab closed
  // mid-throttle must not leave a dangling attachment.
  void clearThrottling(tabId);
  void clearColdState(tabId);
});

chrome.runtime.onMessage.addListener(
  (msg: Request, _sender, sendResponse: (r: Response) => void): boolean => {
    switch (msg.type) {
      case 'PERFLENS_CLEAR':
        void clearSiteData(msg.origin).then((result) =>
          sendResponse({ type: 'PERFLENS_CLEARED', result }),
        );
        return true; // async
      case 'PERFLENS_COLD_RUN':
        void startColdRun(msg.tabId, msg.throttle ?? 'none').then((result) =>
          sendResponse({
            type: 'PERFLENS_COLD_STARTED',
            throttled: result.throttled,
            ...(result.reason ? { reason: result.reason } : {}),
          }),
        );
        return true;
      case 'PERFLENS_COLD_STATE':
        void getColdState(msg.tabId).then((state) =>
          sendResponse({
            type: 'PERFLENS_COLD_FLAG',
            // `armed` means the cold reload hasn't landed yet, so whatever is on
            // screen right now is still the old, warm page.
            wasCold: !!state && !state.armed,
            captured: !!state?.captured,
            throttle: state?.throttle ?? 'none',
          }),
        );
        return true;
      default:
        return false;
    }
  },
);
