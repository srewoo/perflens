import { ensureCollector, injectCollector } from '../access/collector';
import { removeRun, saveRun } from '../history/store';
import { buildRun } from '../scoring/build-run';
import type { ColdState } from '../shared/cold';
import { GET_SNAPSHOT, sendToTab, type CollectorSnapshot } from '../shared/messages';
import { needsDebugger } from '../shared/conditions';
import type { ThrottleProfile } from '../shared/throttle';
import { applyConditions, clearThrottling, isAttached, type AttachFailure } from './throttle';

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
/** The longest a tab stays slowed while the user tries it. */
const INTERACT_MAX_MS = 5 * 60_000;

export interface ColdRequest {
  readonly throttle: ThrottleProfile;
  readonly label?: string;
  readonly phone?: boolean;
  readonly keep?: boolean;
  readonly forced?: boolean;
}

/** Whether this run holds the tab through the debugger. */
const held = (state: ColdState): boolean =>
  needsDebugger({ throttle: state.throttle ?? 'none', ...(state.phone ? { phone: true } : {}) });

export async function getColdState(tabId: number): Promise<ColdState | null> {
  const key = COLD_PREFIX + tabId;
  const got = await chrome.storage.session.get(key);
  return (got[key] as ColdState | undefined) ?? null;
}

export async function setColdState(tabId: number, state: ColdState): Promise<void> {
  await chrome.storage.session.set({ [COLD_PREFIX + tabId]: state });
}

export async function startColdRun(
  tabId: number, request: ColdRequest,
): Promise<{ throttled: boolean; reason?: AttachFailure }> {
  const { throttle, label, phone, keep, forced } = request;
  // Before the reload, so the navigation itself is throttled and not just what follows.
  const attach = await applyConditions(tabId, { throttle, ...(phone ? { phone } : {}) });
  if (!attach.ok) {
    // Never fall back to an unthrottled run: that would file it under a throttled label.
    return { throttled: false, ...(attach.reason ? { reason: attach.reason } : {}) };
  }
  const before = (await readSnapshot(tabId))?.visitId;
  const state: ColdState = {
    phase: 'loading', captured: false, throttle,
    ...(before ? { before } : {}), ...(label ? { label } : {}),
    ...(phone ? { phone } : {}), ...(keep ? { keep } : {}), ...(forced ? { forced } : {}),
  };
  await setColdState(tabId, state);
  await chrome.tabs.reload(tabId, { bypassCache: true });
  setTimeout(() => void abandon(tabId, false, true), GIVE_UP_MS);
  return { throttled: held(state) };
}

export async function readSnapshot(tabId: number): Promise<CollectorSnapshot | null> {
  const res = await sendToTab(tabId, GET_SNAPSHOT);
  return res?.type === 'PERFLENS_SNAPSHOT' ? res.snapshot : null;
}

/**
 * End a run that cannot finish honestly. `interrupted` is for a slowdown that stopped
 * early: the user pressed Cancel on Chrome's debugging bar, or DevTools took the tab.
 */
export async function abandon(tabId: number, interrupted: boolean, onlyIfStuck = false): Promise<void> {
  const state = await getColdState(tabId);
  if (!state || state.phase === 'done') return;
  // The load was measured and saved under the slowdown. Only the extra clicks are lost.
  if (state.phase === 'interacting') return onlyIfStuck ? undefined : endInteraction(tabId, state);
  if (interrupted && !held(state)) return;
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
  if (held(state) && !(await isAttached(tabId))) return abandon(tabId, true);

  const snapshot = await readSnapshot(tabId);
  // An app that moved to another route by itself leaves nothing settled to measure.
  const settled = snapshot?.loaded && snapshot.visitId === loaded?.visitId ? snapshot : null;
  let captured = false;
  if (settled) {
    const saved = await saveRun(buildRun(settled, {
      id: settled.visitId, timestamp: Date.now(), runType: 'cold',
      ...runOptions(state),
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
  const next = { ...state, captured, ...(settled ? { visit: settled.visitId } : {}) };
  if (state.keep && held(state) && settled) {
    await setColdState(tabId, { ...next, phase: 'interacting' });
    setTimeout(() => void finishInteraction(tabId), INTERACT_MAX_MS);
    return;
  }
  await setColdState(tabId, { ...next, phase: 'done' });
  // Give the tab back at full speed, whether or not there was anything to read.
  await releaseThrottle(tabId, state);
}

function runOptions(
  state: ColdState,
): { throttle: ThrottleProfile; label?: string; phone?: boolean; forced?: boolean } {
  return {
    throttle: state.throttle ?? 'none',
    ...(state.label ? { label: state.label } : {}), ...(state.phone ? { phone: true } : {}),
    ...(state.forced ? { forced: true } : {}),
  };
}

/**
 * The user has finished trying the slowed page. What they did is added to the saved run,
 * provided the slowdown lasted and the page is still the one that was loaded.
 */
export async function finishInteraction(tabId: number): Promise<void> {
  const state = await getColdState(tabId);
  if (state?.phase !== 'interacting') return;
  try {
    const snapshot = (await isAttached(tabId)) ? await readSnapshot(tabId) : null;
    if (snapshot && snapshot.visitId === state.visit && state.captured) {
      await saveRun(buildRun(snapshot, {
        id: snapshot.visitId, timestamp: Date.now(), runType: 'cold', ...runOptions(state),
      }));
    }
  } finally {
    await endInteraction(tabId, state);
  }
}

async function endInteraction(tabId: number, state: ColdState): Promise<void> {
  await setColdState(tabId, { ...state, phase: 'done' });
  await releaseThrottle(tabId, state);
}

async function releaseThrottle(tabId: number, state: ColdState): Promise<void> {
  if (held(state)) await clearThrottling(tabId);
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
