import {
  CLEARABLE_CATEGORIES,
  GET_SNAPSHOT,
  type ClearCategory,
  type ClearResult,
  type CollectorSnapshot,
  type Request,
  type Response,
} from '../shared/messages';
import { buildRun } from '../scoring/build-run';
import { saveRun } from '../history/store';

/**
 * MV3 service worker (PRD §11). Handles the side-effectful actions the popup
 * can't do itself: clearing site data (F8), orchestrating a Cold Run, and
 * auto-capturing the cold baseline once the reload finishes.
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
 * `armed`    — data cleared and reload issued; waiting for the load to complete.
 * `captured` — auto-capture has already stored this cold run.
 */
interface ColdState {
  readonly armed: boolean;
  readonly captured: boolean;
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

async function startColdRun(tabId: number, origin: string): Promise<void> {
  await clearSiteData(origin);
  await setColdState(tabId, { armed: true, captured: false });
  await chrome.tabs.reload(tabId, { bypassCache: true });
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
  });
  await saveRun(run);
  await setColdState(tabId, { armed: false, captured: true });
}

async function requestSnapshot(tabId: number): Promise<CollectorSnapshot | null> {
  try {
    const res = (await chrome.tabs.sendMessage(tabId, GET_SNAPSHOT)) as Response | undefined;
    return res?.type === 'PERFLENS_SNAPSHOT' ? res.snapshot : null;
  } catch {
    return null; // no collector on this tab (restricted page, or already gone)
  }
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
        await setColdState(tabId, { armed: false, captured: false });
        await autoCaptureCold(tabId);
      }
      return;
    }
    // A navigation the user started — this tab is no longer the cold run.
    if (changeInfo.status === 'loading' && !state.armed) await clearColdState(tabId);
  })();
});

chrome.tabs.onRemoved.addListener((tabId) => {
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
        void startColdRun(msg.tabId, msg.origin).then(() =>
          sendResponse({ type: 'PERFLENS_COLD_STARTED' }),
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
          }),
        );
        return true;
      default:
        return false;
    }
  },
);
