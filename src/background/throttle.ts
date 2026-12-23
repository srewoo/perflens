import { conditionsOf, type ThrottleProfile } from '../shared/throttle';

/**
 * CPU and network throttling over the Chrome DevTools Protocol.
 *
 * It needs the `debugger` permission, which Chrome does not allow as optional. Chrome
 * shows a "PerfLens started debugging this browser" bar while attached, and an extension
 * cannot attach to a tab that DevTools is already attached to in some versions, so that
 * failure has its own reason. Nothing attaches unless the user picks a slower machine or
 * network, an offline check, or a coverage pass.
 */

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
  if (profile === 'none') return { ok: true };
  const { machine, network } = conditionsOf(profile);
  if (!chrome.debugger) return { ok: false, reason: 'no-permission' };

  try {
    await chrome.debugger.attach({ tabId }, '1.3');
  } catch (error) {
    return { ok: false, reason: classifyAttachError(error) };
  }

  try {
    if (machine.rate > 1) {
      await chrome.debugger.sendCommand({ tabId }, 'Emulation.setCPUThrottlingRate', { rate: machine.rate });
    }
    if (network.conditions) {
      // Without Network.enable the next command reports success and does nothing.
      await chrome.debugger.sendCommand({ tabId }, 'Network.enable');
      await chrome.debugger.sendCommand({ tabId }, 'Network.emulateNetworkConditions', {
        offline: false,
        latency: network.conditions.latencyMs,
        downloadThroughput: network.conditions.downloadBps,
        uploadThroughput: network.conditions.uploadBps,
      });
    }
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

/**
 * Whether PerfLens still holds the tab, which is what keeps the slowdown on. Chrome's
 * list of debugged tabs cannot say: it also counts DevTools and anything else attached.
 * A command of our own fails once our session has gone.
 */
export async function isAttached(tabId: number): Promise<boolean> {
  if (!chrome.debugger) return false;
  try {
    await chrome.debugger.sendCommand({ tabId }, 'Target.getTargetInfo');
    return true;
  } catch {
    return false;
  }
}

async function detach(tabId: number): Promise<void> {
  try {
    await chrome.debugger.detach({ tabId });
  } catch {
    /* not attached */
  }
}

export function classifyAttachError(error: unknown): AttachFailure {
  const message = error instanceof Error ? error.message : String(error);
  // Chrome's wording for the one-client-per-target rule mentions the other client.
  if (/already attached|another debugger|devtools/i.test(message)) return 'devtools-open';
  if (/permission/i.test(message)) return 'no-permission';
  return 'unavailable';
}
