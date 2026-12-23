import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { measureCoverage } from './coverage-run';
import { nextLoad } from './tab-load';

type OnUpdated = (id: number, info: { status?: string }) => void;
let listeners: Set<OnUpdated>;
let attachError: Error | null;

beforeEach(() => {
  vi.useFakeTimers();
  listeners = new Set();
  attachError = null;
  (globalThis as { chrome?: unknown }).chrome = {
    debugger: {
      attach: vi.fn(async () => { if (attachError) throw attachError; }),
      detach: vi.fn(async () => undefined),
      sendCommand: vi.fn(async (_t: unknown, method: string) =>
        (method === 'Profiler.takePreciseCoverage' ? { result: [] }
          : method === 'CSS.stopRuleUsageTracking' ? { ruleUsage: [] } : {})),
      onEvent: { addListener: vi.fn(), removeListener: vi.fn() },
    },
    tabs: {
      reload: vi.fn(async () => { for (const l of listeners) l(1, { status: 'complete' }); }),
      onUpdated: {
        addListener: (l: OnUpdated) => listeners.add(l), removeListener: (l: OnUpdated) => listeners.delete(l),
      },
    },
  };
});
afterEach(() => vi.useRealTimers());

describe('measureCoverage', () => {
  it('reloads while recording, then lets go of the tab', async () => {
    const outcome = measureCoverage(1);
    await vi.runAllTimersAsync();
    expect((await outcome).summary).toMatchObject({ totalBytes: 0, unusedBytes: 0 });
    expect(chrome.tabs.reload).toHaveBeenCalledWith(1);
    expect(chrome.debugger.detach).toHaveBeenCalled();
  });

  it('gives the reason when another debugger holds the tab', async () => {
    attachError = new Error('Another debugger is already attached to the tab with id: 1.');
    expect(await measureCoverage(1)).toEqual({ summary: null, reason: 'devtools-open' });
    expect(chrome.tabs.reload).not.toHaveBeenCalled();
  });
});

describe('nextLoad', () => {
  it('waits for this tab, and gives up on a page that never finishes', async () => {
    const loaded = nextLoad(1);
    for (const l of listeners) { l(2, { status: 'complete' }); l(1, { status: 'loading' }); }
    expect(listeners.size).toBe(1);
    for (const l of listeners) l(1, { status: 'complete' });
    expect(await loaded).toBe(true);
    const stuck = nextLoad(1, 1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await stuck).toBe(false);
    expect(listeners.size).toBe(0);
  });
});
