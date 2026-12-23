import { ensureCollector, injectCollector } from '../access/collector';
import { removeRun, saveRun } from '../history/store';
import { buildRun } from '../scoring/build-run';
import type { ColdState } from '../shared/cold';
import { GET_SNAPSHOT, sendToTab, type CollectorSnapshot } from '../shared/messages';
import type { ThrottleProfile } from '../shared/throttle';
import { applyThrottling, clearThrottling, isAttached, type AttachFailure } from './throttle';

/**
 * Cold Run: a hard reload that bypasses the HTTP cache, and nothing else. Cookies and
 * storage stay, because the page being measured is usually one you are signed in to.
 *
 * State lives in `storage.session`, so losing the service worker mid-run costs at most
 * the automatic capture. The state survives and the surface still labels its own
 * reading cold.
 */

const COLD_PREFIX = 'perflens:cold:';
/** Time after `load` before the baseline is captured, so LCP and TBT settle. */
const SETTLE_MS = 2500;
/** A page that has not loaded by now is given its speed back. */
const GIVE_UP_MS = 120_000;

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
  const before = (await readSnapshot(tabId))?.visitId;
  await setColdState(tabId, {
    phase: 'loading', captured: false, throttle: profile,
    ...(before ? { before } : {}), ...(label ? { label } : {}),
  });
  await chrome.tabs.reload(tabId, { bypassCache: true });
  setTimeout(() => void abandon(tabId, false), GIVE_UP_MS);
  return { throttled: profile !== 'none' };
}

async function readSnapshot(tabId: number): Promise<CollectorSnapshot | null> {
  const res = await sendToTab(tabId, GET_SNAPSHOT);
  return res?.type === 'PERFLENS_SNAPSHOT' ? res.snapshot : null;
}

/**
 * End a run that cannot finish honestly. `interrupted` is for a slowdown that stopped
 * early: the user pressed Cancel on Chrome's debugging bar, or DevTools took the tab.
 */
export async function abandon(tabId: number, interrupted: boolean): Promise<void> {
  const state = await getColdState(tabId);
  if (!state || state.phase === 'done') return;
  if (interrupted && (state.throttle ?? 'none') === 'none') return;
  await setColdState(tabId, { ...state, phase: 'done', captured: false, interrupted });
  await releaseThrottle(tabId, state);
}

async function capture(tabId: number, state: ColdState): Promise<void> {
  try {
    await measure(tabId, state);
  } catch {
    // Whatever went wrong, the tab must not stay slowed down or the run stay open.
    await abandon(tabId, false);
  }
}

async function measure(tabId: number, state: ColdState): Promise<void> {
  await ensureCollector(tabId);
  const loaded = await readSnapshot(tabId);
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  // A newer Cold Run, or a closed tab, has taken over.
  if ((await getColdState(tabId))?.phase !== 'settling') return;

  // Chrome reports a detach only when the user or DevTools caused it, so ask as well.
  if ((state.throttle ?? 'none') !== 'none' && !(await isAttached(tabId))) return abandon(tabId, true);

  const snapshot = await readSnapshot(tabId);
  // An app that moved to another route by itself leaves nothing settled to measure.
  const settled = snapshot?.loaded && snapshot.visitId === loaded?.visitId ? snapshot : null;
  let captured = false;
  if (settled) {
    const saved = await saveRun(buildRun(settled, {
      id: settled.visitId, timestamp: Date.now(), runType: 'cold',
      throttle: state.throttle ?? 'none', ...(state.label ? { label: state.label } : {}),
    }));
    // Claimed only if it was written: the surface skips its own write when this is set,
    // so claiming a rejected run would leave History empty.
    captured = saved.stored;
  }
  // Cancelled while it was being read: the reading may be part slow and part fast.
  if ((await getColdState(tabId))?.phase !== 'settling') {
    if (captured && settled) await removeRun(settled.url, settled.visitId);
    return;
  }
  await setColdState(tabId, {
    ...state, phase: 'done', captured, ...(settled ? { visit: settled.visitId } : {}),
  });
  // Give the tab back at full speed, whether or not there was anything to read.
  await releaseThrottle(tabId, state);
}

async function releaseThrottle(tabId: number, state: ColdState): Promise<void> {
  if (state.throttle && state.throttle !== 'none') await clearThrottling(tabId);
}

export async function onTabStatus(tabId: number, status: string | undefined): Promise<void> {
  if (status !== 'loading' && status !== 'complete') return;
  const state = await getColdState(tabId);
  if (state?.phase !== 'loading') return;
  if (status === 'loading') {
    // Without standing access nothing starts the collector with the page, so do it here.
    await injectCollector(tabId);
  } else {
    const settling: ColdState = { ...state, phase: 'settling' };
    await setColdState(tabId, settling);
    await capture(tabId, settling);
  }
}

export async function forgetTab(tabId: number): Promise<void> {
  await chrome.storage.session.remove(COLD_PREFIX + tabId);
}
