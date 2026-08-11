/**
 * CPU and network throttling over the Chrome DevTools Protocol.
 *
 * Why this exists: every other PerfLens reading is taken on the machine you
 * happen to be using, which makes the number honest but unreproducible — a
 * colleague on different hardware gets a different score for the same code, and
 * TBT in particular reads far better on a fast laptop than the 200/1200ms scoring
 * anchors (fitted to a throttled mid-tier mobile CPU) assume. Throttling is the
 * only way to make two readings comparable across machines.
 *
 * What it costs, stated plainly because it is not free:
 *  - The `debugger` permission, granted **at install** for everyone, including the
 *    majority who never throttle. It cannot be optional: Chrome forbids `debugger`
 *    in `optional_permissions` and drops it silently if you try, leaving
 *    `chrome.debugger` undefined and throttling permanently broken — see the note
 *    in `manifest.config.ts`. PerfLens still gates the capability behind an
 *    explicit per-run choice and attaches only for a run the user picked a
 *    throttled profile for, but the install prompt cannot be made to say so.
 *  - Chrome shows a "PerfLens is debugging this browser" banner for the duration.
 *  - It cannot attach while DevTools is open on the same tab — Chrome allows one
 *    debugger client per target. The panel surface has to say so rather than fail
 *    mysteriously.
 */

/** A named throttling profile. `none` is the un-throttled default. */
export type ThrottleProfile = 'none' | 'slow-4g-4x' | 'fast-4g-2x';

export interface ThrottleSettings {
  /** Multiplier for CPU slowdown, 1 = no throttling. */
  readonly cpuRate: number;
  /** Round-trip latency in ms. */
  readonly latencyMs: number;
  /** Download throughput in bytes/sec. */
  readonly downloadBps: number;
  /** Upload throughput in bytes/sec. */
  readonly uploadBps: number;
  /** Shown on the run, so a stored reading records the conditions it was taken under. */
  readonly label: string;
}

const KBPS = 1024 / 8;

/**
 * Lighthouse's own presets, so a throttled PerfLens run and a Lighthouse run are
 * taken under the same simulated conditions. "Slow 4G" is Lighthouse's mobile
 * default; the 0.9 factor on throughput is theirs too, a fudge for the difference
 * between the target bandwidth and what packet-level throttling actually delivers.
 */
export const THROTTLE_PROFILES: Readonly<Record<ThrottleProfile, ThrottleSettings | null>> = {
  none: null,
  'slow-4g-4x': {
    cpuRate: 4,
    latencyMs: 150,
    downloadBps: Math.round(1.6 * 1024 * KBPS * 0.9),
    uploadBps: Math.round(750 * KBPS * 0.9),
    label: 'Slow 4G · 4× CPU',
  },
  'fast-4g-2x': {
    cpuRate: 2,
    latencyMs: 40,
    downloadBps: Math.round(9 * 1024 * KBPS * 0.9),
    uploadBps: Math.round(1.5 * 1024 * KBPS * 0.9),
    label: 'Fast 4G · 2× CPU',
  },
};

export type AttachFailure = 'no-permission' | 'devtools-open' | 'unavailable';

export interface AttachResult {
  readonly ok: boolean;
  readonly reason?: AttachFailure;
}

/**
 * Attach the debugger and apply a profile.
 *
 * Returns a typed failure rather than throwing: each case needs different words
 * in the UI, and "DevTools is open on this tab" is a normal thing for a developer
 * to be doing, not an error.
 */
export async function applyThrottling(
  tabId: number,
  profile: ThrottleProfile,
): Promise<AttachResult> {
  const settings = THROTTLE_PROFILES[profile];
  if (!settings) return { ok: true };
  if (!chrome.debugger) return { ok: false, reason: 'no-permission' };

  try {
    await chrome.debugger.attach({ tabId }, '1.3');
  } catch (error) {
    return { ok: false, reason: classifyAttachError(error) };
  }

  try {
    await chrome.debugger.sendCommand({ tabId }, 'Emulation.setCPUThrottlingRate', {
      rate: settings.cpuRate,
    });
    // Network.enable must precede emulateNetworkConditions or the command is a
    // no-op that reports success.
    await chrome.debugger.sendCommand({ tabId }, 'Network.enable');
    await chrome.debugger.sendCommand({ tabId }, 'Network.emulateNetworkConditions', {
      offline: false,
      latency: settings.latencyMs,
      downloadThroughput: settings.downloadBps,
      uploadThroughput: settings.uploadBps,
    });
    return { ok: true };
  } catch {
    // Half-applied throttling would silently produce a reading under unknown
    // conditions, which is worse than no reading. Undo and report failure.
    await detach(tabId);
    return { ok: false, reason: 'unavailable' };
  }
}

/**
 * Remove throttling and detach.
 *
 * Always safe to call, and deliberately quiet: this runs on cleanup paths where
 * the tab may already have gone. Leaving a tab throttled because a detach threw
 * would be a genuinely bad outcome — the user would be left with an artificially
 * slow browser tab and no indication why.
 */
export async function clearThrottling(tabId: number): Promise<void> {
  if (!chrome.debugger) return;
  try {
    await chrome.debugger.sendCommand({ tabId }, 'Emulation.setCPUThrottlingRate', { rate: 1 });
    await chrome.debugger.sendCommand({ tabId }, 'Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
  } catch {
    /* target already gone — detaching below is all that is left to do */
  }
  await detach(tabId);
}

async function detach(tabId: number): Promise<void> {
  try {
    await chrome.debugger.detach({ tabId });
  } catch {
    /* not attached */
  }
}

function classifyAttachError(error: unknown): AttachFailure {
  const message = error instanceof Error ? error.message : String(error);
  // Chrome's wording for the one-client-per-target rule mentions the other client.
  if (/already attached|another debugger|devtools/i.test(message)) return 'devtools-open';
  if (/permission/i.test(message)) return 'no-permission';
  return 'unavailable';
}
