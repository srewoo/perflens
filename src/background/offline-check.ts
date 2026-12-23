import { summarizeOffline, type OfflineEvent, type OfflineReport } from '../offline/report';
import { classifyAttachError, type AttachFailure } from './throttle';
import { nextLoad } from './tab-load';

/** Time after `load` for a page that opened offline to try its own requests. */
const SETTLE_MS = 1500;

const NO_NETWORK = {
  offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
} as const;

export interface OfflineOutcome {
  readonly report: OfflineReport | null;
  readonly reason?: AttachFailure;
}

/** Chrome 125's child-session form of a debuggee, which `@types/chrome` predates. */
type Session = chrome.debugger.Debuggee & { readonly sessionId?: string };

/**
 * Reload a tab with no network and report what still works.
 *
 * An ordinary reload, because one that bypasses the cache also bypasses the service
 * worker, and a service worker is what makes a page work offline. It is a separate target
 * with its own network, so every child of the page is cut off as it attaches, including a
 * worker that only starts because of the reload.
 */
export async function checkOffline(tabId: number): Promise<OfflineOutcome> {
  if (!chrome.debugger) return { report: null, reason: 'no-permission' };
  const target: Session = { tabId };
  try {
    await chrome.debugger.attach(target, '1.3');
  } catch (error) {
    return { report: null, reason: classifyAttachError(error) };
  }

  const events: OfflineEvent[] = [];
  const onEvent = (source: Session, method: string, params?: object): void => {
    if (source.tabId !== tabId) return;
    if (method === 'Target.attachedToTarget') {
      const { sessionId } = params as { sessionId: string };
      // A target that closed before it could be cut off has nothing left to load.
      void goOffline({ tabId, sessionId }).catch(() => undefined);
    } else if (!source.sessionId) {
      events.push({ method, params: params ?? {} });
    }
  };
  chrome.debugger.onEvent.addListener(onEvent);

  try {
    await goOffline(target);
    const loaded = nextLoad(tabId);
    await chrome.tabs.reload(tabId);
    await loaded;
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
    return { report: summarizeOffline(events) };
  } catch {
    return { report: null, reason: 'unavailable' };
  } finally {
    chrome.debugger.onEvent.removeListener(onEvent);
    await restore(target, tabId);
  }
}

async function goOffline(session: Session): Promise<void> {
  const send = (method: string, params: object = {}): Promise<object> =>
    chrome.debugger.sendCommand(session, method, params) as Promise<object>;
  try {
    await send('Network.enable');
    await send('Network.emulateNetworkConditions', NO_NETWORK);
    await send('Target.setAutoAttach', {
      autoAttach: true, waitForDebuggerOnStart: true, flatten: true,
    });
  } finally {
    // Children wait for this, so none of them gets a request out before it is offline.
    // One that refused a command must not stay paused either.
    if (session.sessionId) await send('Runtime.runIfWaitingForDebugger');
  }
}

/** Detaching ends the emulation. The reload replaces whatever the offline page showed. */
async function restore(target: Session, tabId: number): Promise<void> {
  try {
    await chrome.debugger.detach(target);
    await chrome.tabs.reload(tabId);
  } catch {
    /* the tab closed and took the session with it */
  }
}
