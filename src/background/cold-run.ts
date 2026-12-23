import { ensureCollector, injectCollector } from '../access/collector';
import { saveRun } from '../history/store';
import { buildRun } from '../scoring/build-run';
import { GET_SNAPSHOT, sendToTab } from '../shared/messages';
import type { ThrottleProfile } from '../shared/throttle';
import { applyThrottling, clearThrottling, type AttachFailure } from './throttle';

/**
 * Cold Run: a hard reload that bypasses the HTTP cache, and nothing else. Cookies and
 * storage stay, because the page being measured is usually one you are signed in to.
 *
 * State lives in `storage.session`, so losing the service worker mid-run costs at most
 * the automatic capture. The flag survives and the surface still labels its own
 * reading cold.
 */

const COLD_PREFIX = 'perflens:cold:';
/** Time after `load` before the baseline is captured, so LCP and TBT settle. */
const SETTLE_MS = 2500;

export interface ColdState {
  /** Reload issued, load not finished: what is on screen is still the old page. */
  readonly armed: boolean;
  /** The automatic capture has stored this run. */
  readonly captured: boolean;
  readonly throttle?: ThrottleProfile;
  /** The name the user gave this run. */
  readonly label?: string;
}

export async function getColdState(tabId: number): Promise<ColdState | null> {
  const key = COLD_PREFIX + tabId;
  const got = await chrome.storage.session.get(key);
  return (got[key] as ColdState | undefined) ?? null;
}

async function setColdState(tabId: number, state: ColdState): Promise<void> {
  await chrome.storage.session.set({ [COLD_PREFIX + tabId]: state });
}

export async function startColdRun(
  tabId: number, profile: ThrottleProfile, label?: string,
): Promise<{ throttled: boolean; reason?: AttachFailure }> {
  // Before the reload, so the navigation itself is throttled and not just what follows.
  const attach = await applyThrottling(tabId, profile);
  if (!attach.ok) {
    // Never fall back to an unthrottled run: that would file it under a throttled label.
    return { throttled: false, ...(attach.reason ? { reason: attach.reason } : {}) };
  }
  await setColdState(tabId, {
    armed: true, captured: false, throttle: profile, ...(label ? { label } : {}),
  });
  await chrome.tabs.reload(tabId, { bypassCache: true });
  return { throttled: profile !== 'none' };
}

async function capture(tabId: number): Promise<void> {
  await ensureCollector(tabId);
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  const state = await getColdState(tabId);
  if (!state || state.armed || state.captured) return;

  const res = await sendToTab(tabId, GET_SNAPSHOT);
  const snapshot = res?.type === 'PERFLENS_SNAPSHOT' ? res.snapshot : null;
  if (snapshot?.loaded) {
    const { stored } = await saveRun(buildRun(snapshot, {
      id: crypto.randomUUID(), timestamp: Date.now(), runType: 'cold',
      throttle: state.throttle ?? 'none', ...(state.label ? { label: state.label } : {}),
    }));
    // Claim the capture only if it was written: the surface skips its own write when
    // this is set, so claiming a rejected run would leave History empty.
    await setColdState(tabId, { ...state, captured: stored });
  }
  // Give the tab back at full speed, whether or not there was anything to read.
  await releaseThrottle(tabId, state);
}

async function releaseThrottle(tabId: number, state: ColdState): Promise<void> {
  if (state.throttle && state.throttle !== 'none') await clearThrottling(tabId);
}

export async function onTabStatus(tabId: number, status: string | undefined): Promise<void> {
  if (status !== 'loading' && status !== 'complete') return;
  const state = await getColdState(tabId);
  if (!state) return;
  if (status === 'loading' && state.armed) {
    // Without standing access nothing starts the collector with the page, so do it here.
    await injectCollector(tabId);
  } else if (status === 'complete' && state.armed) {
    await setColdState(tabId, { ...state, armed: false });
    await capture(tabId);
  } else if (status === 'loading') {
    // The user navigated on, so this tab no longer shows the cold run.
    await releaseThrottle(tabId, state);
    await forgetTab(tabId);
  }
}

export async function forgetTab(tabId: number): Promise<void> {
  await chrome.storage.session.remove(COLD_PREFIX + tabId);
}
