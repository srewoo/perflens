import { needsDebugger, type RunConditions } from '../shared/conditions';
import { conditionsOf, type ThrottleProfile } from '../shared/throttle';
import { emulatePhone } from './phone';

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
 * Attach the debugger and apply the conditions.
 *
 * Returns a typed failure rather than throwing: each case needs different words
 * in the UI, and "DevTools is open on this tab" is a normal thing for a developer
 * to be doing, not an error.
 */
export async function applyConditions(tabId: number, c: RunConditions): Promise<AttachResult> {
  if (!needsDebugger(c)) return { ok: true };
  if (!chrome.debugger) return { ok: false, reason: 'no-permission' };
  try {
    await chrome.debugger.attach({ tabId }, '1.3');
  } catch (error) {
    return { ok: false, reason: classifyAttachError(error) };
  }
  try {
    await setConditions(tabId, c);
    return { ok: true };
  } catch {
    // Half-applied conditions would give a reading nobody can describe, which is worse
    // than no reading. Undo and report failure.
    await detach(tabId);
    return { ok: false, reason: 'unavailable' };
  }
}

export function applyThrottling(tabId: number, profile: ThrottleProfile): Promise<AttachResult> {
  return applyConditions(tabId, { throttle: profile });
}

async function setConditions(tabId: number, c: RunConditions): Promise<void> {
  const send = (method: string, params: object = {}): Promise<unknown> =>
    chrome.debugger.sendCommand({ tabId }, method, params);
  const { machine, network } = conditionsOf(c.throttle);
  if (machine.rate > 1) await send('Emulation.setCPUThrottlingRate', { rate: machine.rate });
  // Without Network.enable the commands below report success and do nothing.
  if (network.conditions || c.block) await send('Network.enable');
  if (network.conditions) {
    await send('Network.emulateNetworkConditions', {
      offline: false,
      latency: network.conditions.latencyMs,
      downloadThroughput: network.conditions.downloadBps,
      uploadThroughput: network.conditions.uploadBps,
    });
  }
  if (c.block) await setBlocked(tabId, c.block);
  if (c.phone) await emulatePhone(send);
}

/** Refuse these addresses from now on. An empty list lets everything through again. */
export async function setBlocked(tabId: number, urls: readonly string[]): Promise<void> {
  try {
    await chrome.debugger.sendCommand({ tabId }, 'Network.setBlockedURLs', { urls: [...urls] });
  } catch {
    // Newer Chrome takes patterns with a verdict each, and drops the plain list.
    await chrome.debugger.sendCommand({ tabId }, 'Network.setBlockedURLs', {
      urlPatterns: urls.map((urlPattern) => ({ urlPattern, block: true })),
    });
  }
}

/**
 * Remove throttling and detach, which also ends blocking and phone emulation.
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
