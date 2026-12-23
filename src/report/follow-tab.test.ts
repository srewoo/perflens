import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { followTab } from './follow-tab';

type Change = { status?: string };
let changed: (id: number, change: Change) => void;
let tab: { url?: string } | null;

beforeEach(() => {
  vi.useFakeTimers();
  tab = {};
  (globalThis as unknown as { chrome: unknown }).chrome = { tabs: {
    get: async () => { if (!tab) throw new Error('No tab'); return tab; },
    onUpdated: { addListener: (fn: typeof changed) => { changed = fn; } },
  } };
});
afterEach(() => vi.useRealTimers());

describe('followTab', () => {
  it('uses the address it was opened with until Chrome gives a newer one', async () => {
    const followed = followTab(7, 'https://a.com/x');
    expect(await followed.resolve()).toEqual({ tabId: 7, url: 'https://a.com/x', restricted: false });
    tab = { url: 'https://a.com/y' };
    expect((await followed.resolve())?.url).toBe('https://a.com/y');
  });

  it('forgets that address once the tab has moved somewhere it cannot see', async () => {
    const followed = followTab(7, 'https://a.com/x');
    const listener = vi.fn();
    followed.onNavigated(listener);
    changed(8, { status: 'loading' });
    expect((await followed.resolve())?.url).toBe('https://a.com/x');
    changed(7, { status: 'loading' });
    changed(7, { status: 'complete' });
    vi.runAllTimers();
    expect(listener).toHaveBeenCalledOnce();
    // Unknown is not the same as forbidden: access can still be asked for.
    expect(await followed.resolve()).toEqual({ tabId: 7, url: '', restricted: false });
  });

  it('says so when the tab is a browser page or has been closed', async () => {
    const followed = followTab(7, 'https://a.com/x');
    tab = { url: 'chrome://settings' };
    expect((await followed.resolve())?.restricted).toBe(true);
    tab = null;
    expect(await followed.resolve()).toBeNull();
  });
});
