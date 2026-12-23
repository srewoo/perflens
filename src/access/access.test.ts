import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureCollector } from './collector';
import { accessStatus, requestAccess, sitePattern } from './grants';
import { syncRegistration } from './registration';

let granted: string[];
let registered: { id: string; matches: string[]; world?: string }[];
let answering: boolean;
const injected: string[] = [];

beforeEach(() => {
  granted = [];
  registered = [];
  answering = false;
  injected.length = 0;
  (globalThis as { chrome?: unknown }).chrome = {
    permissions: {
      request: vi.fn(async ({ origins }: { origins: string[] }) => { granted.push(...origins); return true; }),
      contains: vi.fn(async ({ origins }: { origins: string[] }) => origins.every((o) => granted.includes(o))),
      getAll: vi.fn(async () => ({ origins: granted, permissions: [] })),
    },
    scripting: {
      executeScript: vi.fn(async ({ files }: { files: string[] }) => { injected.push(...files); return []; }),
      getRegisteredContentScripts: vi.fn(async () => registered),
      unregisterContentScripts: vi.fn(async () => { registered = []; }),
      registerContentScripts: vi.fn(async (s: typeof registered) => { registered = s; }),
    },
    tabs: {
      sendMessage: vi.fn(async () => {
        if (!answering) throw new Error('no receiver');
        return { type: 'PERFLENS_OK' };
      }),
    },
  };
});
afterEach(() => vi.useRealTimers());

describe('sitePattern', () => {
  it('covers the host and refuses pages that are not web pages', () => {
    expect(sitePattern('https://shop.acme.com/cart?x=1')).toBe('https://shop.acme.com/*');
    // Match patterns without a port cover every port, which is what localhost needs.
    expect(sitePattern('http://localhost:3000/')).toBe('http://localhost/*');
    expect(sitePattern('chrome://settings')).toBeNull();
    expect(sitePattern('nonsense')).toBeNull();
  });
});

describe('requestAccess', () => {
  it('asks for one site or for all, and nothing for an unreadable page', async () => {
    await requestAccess('https://acme.com/a', 'site');
    expect(await accessStatus('https://acme.com/b')).toEqual({ site: true, all: false });
    expect(await requestAccess('chrome://settings', 'site')).toBe(false);
    await requestAccess('https://acme.com/a', 'all');
    expect((await accessStatus('https://acme.com/b')).all).toBe(true);
  });
});

describe('ensureCollector', () => {
  it('leaves a running collector alone', async () => {
    answering = true;
    expect(await ensureCollector(1)).toBe(true);
    expect(injected).toEqual([]);
  });

  it('injects both scripts when nothing answers, then lets buffered entries arrive', async () => {
    vi.useFakeTimers();
    let done = false;
    const pending = ensureCollector(1).then((ok) => { done = true; return ok; });
    await vi.advanceTimersByTimeAsync(10);
    expect(injected).toEqual(['collector.js', 'env-probe.js']);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    expect(await pending).toBe(true);
  });

  it('reports no access instead of throwing', async () => {
    vi.mocked(chrome.scripting.executeScript).mockRejectedValue(new Error('Cannot access contents'));
    expect(await ensureCollector(1)).toBe(false);
  });
});

describe('syncRegistration', () => {
  it('registers on exactly the granted sites, and nowhere once access is gone', async () => {
    granted = ['https://acme.com/*'];
    await syncRegistration();
    expect(registered.map((r) => r.matches)).toEqual([['https://acme.com/*'], ['https://acme.com/*']]);
    expect(registered.map((r) => r.world)).toEqual([undefined, 'MAIN']);
    granted = [];
    await syncRegistration();
    expect(registered).toEqual([]);
  });
});
