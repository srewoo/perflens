import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkOffline } from './offline-check';

type OnEvent = (source: object, method: string, params?: object) => void;
type OnUpdated = (id: number, info: { status?: string }) => void;

const sent: { sessionId: string | undefined; method: string; params: object }[] = [];
let onEvent: OnEvent | null;
let onUpdated: OnUpdated | null;
let attachError: Error | null;
/** What the page does while it reloads offline. */
let duringReload: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  sent.length = 0;
  onEvent = onUpdated = attachError = null;
  duringReload = () => undefined;
  let reloads = 0;
  (globalThis as { chrome?: unknown }).chrome = {
    debugger: {
      attach: vi.fn(async () => { if (attachError) throw attachError; }),
      detach: vi.fn(async () => undefined),
      sendCommand: vi.fn(async (t: { sessionId?: string }, method: string, params: object) => {
        sent.push({ sessionId: t.sessionId, method, params });
      }),
      onEvent: { addListener: (l: OnEvent) => { onEvent = l; }, removeListener: () => { onEvent = null; } },
    },
    tabs: {
      reload: vi.fn(async () => {
        if (++reloads > 1) return;
        duringReload();
        onUpdated?.(1, { status: 'complete' });
      }),
      onUpdated: { addListener: (l: OnUpdated) => { onUpdated = l; }, removeListener: () => { onUpdated = null; } },
    },
  };
});

async function run(): ReturnType<typeof checkOffline> {
  const outcome = checkOffline(1);
  await vi.runAllTimersAsync();
  return outcome;
}

describe('checkOffline', () => {
  it('cuts the network before an ordinary reload, then detaches and reloads', async () => {
    duringReload = () => {
      expect(sent.map((s) => s.method)).toEqual(
        ['Network.enable', 'Network.emulateNetworkConditions', 'Target.setAutoAttach']);
      onEvent?.({ tabId: 1 }, 'Network.requestWillBeSent',
        { requestId: '1', type: 'Document', request: { url: 'https://a.test/' } });
      onEvent?.({ tabId: 1 }, 'Network.loadingFailed', { requestId: '1' });
    };
    expect((await run()).report).toMatchObject({ opened: false, requests: 1 });
    // Bypassing the cache would bypass the service worker as well.
    expect(chrome.tabs.reload).toHaveBeenNthCalledWith(1, 1);
    expect(chrome.tabs.reload).toHaveBeenCalledTimes(2);
    expect(chrome.debugger.detach).toHaveBeenCalled();
    expect(onEvent).toBeNull();
  });

  it('cuts off a service worker before letting it start', async () => {
    duringReload = () => onEvent?.({ tabId: 1 }, 'Target.attachedToTarget', { sessionId: 'sw' });
    await run();
    const worker = sent.filter((s) => s.sessionId === 'sw');
    expect(worker.map((s) => s.method)).toEqual(['Network.enable', 'Network.emulateNetworkConditions',
      'Target.setAutoAttach', 'Runtime.runIfWaitingForDebugger']);
    expect(worker[1]?.params).toMatchObject({ offline: true });
  });

  it('ignores other tabs and child sessions', async () => {
    duringReload = () => {
      const params = { requestId: '9', type: 'Document', request: { url: 'https://b.test/' } };
      onEvent?.({ tabId: 2 }, 'Network.requestWillBeSent', params);
      onEvent?.({ tabId: 1, sessionId: 'x' }, 'Network.requestWillBeSent', params);
    };
    expect((await run()).report?.requests).toBe(0);
  });

  it('gives the reason when it cannot attach, and leaves the tab alone', async () => {
    attachError = new Error('Another debugger is already attached to the tab with id: 1.');
    expect(await run()).toEqual({ report: null, reason: 'devtools-open' });
    expect(chrome.tabs.reload).not.toHaveBeenCalled();
  });
});
