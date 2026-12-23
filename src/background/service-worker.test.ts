import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Request, Response } from '../shared/messages';
import { env, snapshot } from '../test/fixtures';

const PAGE = { id: 'perflens', url: 'chrome-extension://perflens/src/popup/index.html' };

describe('Background Service Worker', () => {
  let messageListener:
    | ((
        msg: Request,
        sender: unknown,
        sendResponse: (res: Response) => void,
      ) => boolean)
    | null = null;
  let updatedListener:
    | ((tabId: number, changeInfo: { status?: string }) => void)
    | null = null;

  let detached: ((source: { tabId?: number }) => void) | null = null;
  /** Tabs PerfLens's own debugger session still holds. */
  const attachedTabs = new Set<number>();
  let sessionStore: Record<string, unknown> = {};
  let localStore: Record<string, unknown> = {};

  beforeEach(async () => {
    messageListener = null;
    updatedListener = null;
    attachedTabs.clear();
    sessionStore = {};
    localStore = {};

    globalThis.chrome = {
      browsingData: {
        remove: vi.fn(() => Promise.resolve()),
      },
      storage: {
        session: {
          get: vi.fn((key: string) => Promise.resolve({ [key]: sessionStore[key] })),
          set: vi.fn((items: Record<string, unknown>) => {
            Object.assign(sessionStore, items);
            return Promise.resolve();
          }),
          remove: vi.fn((key: string) => {
            delete sessionStore[key];
            return Promise.resolve();
          }),
        },
        local: {
          setAccessLevel: vi.fn(() => Promise.resolve()),
          get: vi.fn((key: string | null) =>
            Promise.resolve(
              key === null ? { ...localStore } : { [key]: localStore[key] },
            ),
          ),
          set: vi.fn((items: Record<string, unknown>) => {
            Object.assign(localStore, items);
            return Promise.resolve();
          }),
          remove: vi.fn(() => Promise.resolve()),
          getBytesInUse: vi.fn(() => Promise.resolve(0)),
        },
      },
      tabs: {
        reload: vi.fn(() => Promise.resolve()),
        sendMessage: vi.fn(),
        onUpdated: {
          addListener: vi.fn((fn) => {
            updatedListener = fn;
          }),
        },
        onRemoved: {
          addListener: vi.fn(),
        },
      },
      permissions: {
        onAdded: { addListener: vi.fn() },
        onRemoved: { addListener: vi.fn() },
      },
      debugger: {
        onDetach: { addListener: vi.fn((fn: (source: { tabId?: number }) => void) => { detached = fn; }) },
        sendCommand: vi.fn((target: { tabId?: number }) => (attachedTabs.has(target.tabId ?? -1)
          ? Promise.resolve() : Promise.reject(new Error('Debugger is not attached')))),
        detach: vi.fn(() => Promise.resolve()),
      },
      scripting: { executeScript: vi.fn(() => Promise.resolve([])) },
      runtime: {
        id: 'perflens',
        getURL: (path: string) => `chrome-extension://perflens/${path}`,
        onInstalled: { addListener: vi.fn() },
        onStartup: { addListener: vi.fn() },
        onMessage: {
          addListener: vi.fn((fn) => {
            messageListener = fn;
          }),
        },
      },
    } as unknown as typeof chrome;

    vi.resetModules();
    await import('./service-worker');
  });

  it('registers an onMessage listener on startup', () => {
    expect(chrome.runtime.onMessage.addListener).toHaveBeenCalledTimes(1);
    expect(messageListener).not.toBeNull();
  });

  it('handles PERFLENS_CLEAR request and removes site data per category', async () => {
    const responsePromise = new Promise<Response>((resolve) => {
      const handled = messageListener!(
        { type: 'PERFLENS_CLEAR', origin: 'https://example.com' },
        PAGE,
        resolve,
      );
      expect(handled).toBe(true);
    });

    const res = await responsePromise;
    expect(res.type).toBe('PERFLENS_CLEARED');
    if (res.type === 'PERFLENS_CLEARED') {
      expect(res.result.origin).toBe('https://example.com');
      expect(res.result.perCategory.cookies).toBe(true);
      expect(res.result.perCategory.localStorage).toBe(true);
    }
    expect(chrome.browsingData.remove).toHaveBeenCalledTimes(6);
  });

  it('handles PERFLENS_CLEAR partial failures gracefully', async () => {
    vi.mocked(chrome.browsingData.remove).mockRejectedValueOnce(new Error('Quota error'));

    const responsePromise = new Promise<Response>((resolve) => {
      messageListener!(
        { type: 'PERFLENS_CLEAR', origin: 'https://example.com' },
        PAGE,
        resolve,
      );
    });

    const res = await responsePromise;
    if (res.type === 'PERFLENS_CLEARED') {
      expect(res.result.perCategory.cookies).toBe(false);
      expect(res.result.perCategory.localStorage).toBe(true);
    }
  });

  it('handles PERFLENS_COLD_RUN by setting the session flag and reloading with bypassCache', async () => {
    const responsePromise = new Promise<Response>((resolve) => {
      const handled = messageListener!({ type: 'PERFLENS_COLD_RUN', tabId: 42 }, PAGE, resolve);
      expect(handled).toBe(true);
    });

    const res = await responsePromise;
    expect(res.type).toBe('PERFLENS_COLD_STARTED');

    expect(chrome.storage.session.set).toHaveBeenCalledWith({
      'perflens:cold:42': { phase: 'loading', captured: false, throttle: 'none' },
    });
    expect(chrome.tabs.reload).toHaveBeenCalledWith(42, { bypassCache: true });
  });

  it('never clears cookies or site data for a Cold Run — the user stays signed in', async () => {
    // Regression guard: a Cold Run is a cache-bypassing reload and nothing more.
    // Clearing site data is only ever the explicit, confirmed Clear action.
    await new Promise<Response>((resolve) => {
      messageListener!({ type: 'PERFLENS_COLD_RUN', tabId: 42 }, PAGE, resolve);
    });

    expect(chrome.browsingData.remove).not.toHaveBeenCalled();
  });

  it('handles PERFLENS_COLD_STATE and retrieves cold run flag', async () => {
    const cold = { phase: 'done', captured: true, visit: 'visit-1' };
    sessionStore['perflens:cold:42'] = cold;

    const responsePromise = new Promise<Response>((resolve) => {
      const handled = messageListener!(
        { type: 'PERFLENS_COLD_STATE', tabId: 42 },
        PAGE,
        resolve,
      );
      expect(handled).toBe(true);
    });

    const res = await responsePromise;
    expect(res).toEqual({ type: 'PERFLENS_COLD_FLAG', cold });
  });

  describe('cold auto-capture', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    /** Drive the tab to a completed load and let the settle delay elapse. */
    async function landColdReload(): Promise<void> {
      sessionStore['perflens:cold:42'] = { phase: 'loading', captured: false };
      updatedListener!(42, { status: 'complete' });
      await vi.advanceTimersByTimeAsync(3000);
    }

    it('stores the cold baseline and claims the capture', async () => {
      vi.useFakeTimers();
      vi.mocked(chrome.tabs.sendMessage).mockResolvedValue({
        type: 'PERFLENS_SNAPSHOT',
        snapshot: snapshot(),
      });

      await landColdReload();

      const runKeys = Object.keys(localStore).filter((k) => k.startsWith('perflens:runs:'));
      expect(runKeys).toHaveLength(1);
      expect(sessionStore['perflens:cold:42']).toMatchObject({
        phase: 'done', captured: true, visit: 'visit-1',
      });
    });

    it('does not claim a capture the history policy rejected', async () => {
      // Regression: claiming `captured` after a rejected write makes the surface
      // skip its own write too, so History stays empty however many Cold Runs
      // the user takes — with nothing on screen to say why.
      vi.useFakeTimers();
      vi.mocked(chrome.tabs.sendMessage).mockResolvedValue({
        type: 'PERFLENS_SNAPSHOT',
        // Dev build: score is suppressed, so the run has nothing comparable and
        // the history policy turns it away.
        snapshot: snapshot({
          url: 'http://localhost:3000/app',
          env: env({ hmr: true }),
        }),
      });

      await landColdReload();

      expect(Object.keys(localStore).filter((k) => k.startsWith('perflens:runs:'))).toHaveLength(0);
      expect(sessionStore['perflens:cold:42']).toMatchObject({
        phase: 'done', captured: false, visit: 'visit-1',
      });
    });
  });

  it('does not measure an app that moved to another route while it settled', async () => {
    vi.useFakeTimers();
    vi.mocked(chrome.tabs.sendMessage)
      .mockResolvedValueOnce({ type: 'PERFLENS_OK' })
      .mockResolvedValueOnce({ type: 'PERFLENS_SNAPSHOT', snapshot: snapshot() })
      .mockResolvedValue({ type: 'PERFLENS_SNAPSHOT', snapshot: snapshot({ visitId: 'visit-2' }) });
    sessionStore['perflens:cold:42'] = { phase: 'loading', captured: false };
    updatedListener!(42, { status: 'complete' });
    await vi.advanceTimersByTimeAsync(3000);
    vi.useRealTimers();
    expect(Object.keys(localStore)).toHaveLength(0);
    expect(sessionStore['perflens:cold:42']).toEqual({ phase: 'done', captured: false });
  });

  it('keeps the cold run when an app only rewrites its address', async () => {
    // Chrome reports the tab as loading for `history.pushState` too.
    const settling = { phase: 'settling', captured: false, throttle: 'none' };
    sessionStore['perflens:cold:42'] = settling;
    updatedListener!(42, { status: 'loading' });
    updatedListener!(42, { status: 'complete' });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(sessionStore['perflens:cold:42']).toEqual(settling);
  });

  it('keeps nothing when the slowdown is cancelled part-way', async () => {
    // The user pressed Cancel on Chrome's debugging bar, so the rest ran at full speed.
    sessionStore['perflens:cold:42'] = { phase: 'loading', captured: false, throttle: '3g-6x' };
    detached!({ tabId: 42 });
    await vi.waitFor(() => expect(sessionStore['perflens:cold:42']).toMatchObject({
      phase: 'done', captured: false, interrupted: true,
    }));
    updatedListener!(42, { status: 'complete' });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(Object.keys(localStore)).toHaveLength(0);
  });

  it('checks the slowdown is still on before it saves, and saves only then', async () => {
    vi.useFakeTimers();
    vi.mocked(chrome.tabs.sendMessage).mockResolvedValue({ type: 'PERFLENS_SNAPSHOT', snapshot: snapshot() });
    const land = async (tabId: number): Promise<void> => {
      sessionStore[`perflens:cold:${tabId}`] = { phase: 'loading', captured: false, throttle: '3g-6x' };
      updatedListener!(tabId, { status: 'complete' });
      await vi.advanceTimersByTimeAsync(3000);
    };
    await land(42);
    expect(sessionStore['perflens:cold:42']).toMatchObject({ phase: 'done', interrupted: true });
    expect(Object.keys(localStore)).toHaveLength(0);

    attachedTabs.add(43);
    await land(43);
    vi.useRealTimers();
    expect(sessionStore['perflens:cold:43']).toMatchObject({ phase: 'done', captured: true });
  });

  it('stays slowed for the user to try the page, then adds what they did and lets go', async () => {
    vi.useFakeTimers();
    attachedTabs.add(42);
    const reply = vi.mocked(chrome.tabs.sendMessage);
    reply.mockResolvedValue({ type: 'PERFLENS_SNAPSHOT', snapshot: snapshot({ inp: null, interacted: false }) });
    sessionStore['perflens:cold:42'] = { phase: 'loading', captured: false, throttle: '3g-6x', keep: true };
    updatedListener!(42, { status: 'complete' });
    await vi.advanceTimersByTimeAsync(3000);
    expect(sessionStore['perflens:cold:42']).toMatchObject({ phase: 'interacting', captured: true });
    expect(chrome.debugger.detach).not.toHaveBeenCalled();

    reply.mockResolvedValue({ type: 'PERFLENS_SNAPSHOT', snapshot: snapshot({ inp: 420 }) });
    await new Promise<Response>((resolve) => {
      messageListener!({ type: 'PERFLENS_COLD_DONE', tabId: 42 }, PAGE, resolve);
      void vi.advanceTimersByTimeAsync(10);
    });
    vi.useRealTimers();
    const [saved] = Object.entries(localStore).filter(([k]) => k.startsWith('perflens:runs:'))
      .flatMap(([, v]) => v as { metrics: { INP: { value: number } }; context: { throttle: string } }[]);
    expect(saved?.metrics.INP.value).toBe(420);
    expect(saved?.context.throttle).toBe('3g-6x');
    expect(sessionStore['perflens:cold:42']).toMatchObject({ phase: 'done' });
    expect(chrome.debugger.detach).toHaveBeenCalled();
  });

  it('ignores a detach when nothing was slowed, and its own when the run is over', async () => {
    const plain = { phase: 'loading', captured: false, throttle: 'none' };
    const over = { phase: 'done', captured: true, visit: 'visit-1', throttle: '3g-6x' };
    sessionStore['perflens:cold:42'] = plain;
    sessionStore['perflens:cold:43'] = over;
    detached!({ tabId: 42 });
    detached!({ tabId: 43 });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(sessionStore['perflens:cold:42']).toEqual(plain);
    expect(sessionStore['perflens:cold:43']).toEqual(over);
  });

  it('gives the tab its speed back when the reading fails', async () => {
    vi.mocked(chrome.tabs.sendMessage).mockRejectedValue(new Error('gone'));
    vi.mocked(chrome.scripting.executeScript).mockRejectedValue(new Error('gone'));
    sessionStore['perflens:cold:42'] = { phase: 'loading', captured: false, throttle: '3g-6x' };
    updatedListener!(42, { status: 'complete' });
    await vi.waitFor(() => expect(sessionStore['perflens:cold:42']).toMatchObject({ phase: 'done', captured: false }), { timeout: 4000 });
    expect(chrome.debugger.detach).toHaveBeenCalled();
  });

  it('keeps stored settings away from content scripts', () => {
    expect(chrome.storage.local.setAccessLevel).toHaveBeenCalledWith({ accessLevel: 'TRUSTED_CONTEXTS' });
  });

  it('ignores privileged requests from a content script', () => {
    // A content script shares its process with the page, so it is not trusted to clear
    // data or reload tabs.
    const handled = messageListener!(
      { type: 'PERFLENS_CLEAR', origin: 'https://example.com' },
      { id: 'perflens', url: 'https://example.com/' },
      () => {},
    );
    expect(handled).toBe(false);
    expect(chrome.browsingData.remove).not.toHaveBeenCalled();
  });

  it('starts the collector with the page during a cold reload', async () => {
    sessionStore['perflens:cold:42'] = { phase: 'loading', captured: false };
    updatedListener!(42, { status: 'loading' });
    await vi.waitFor(() => expect(chrome.scripting.executeScript).toHaveBeenCalledTimes(2));
    // The flag survives: this load is the cold run, not a navigation away from it.
    expect(sessionStore['perflens:cold:42']).toBeDefined();
  });

  it('explains that coverage needs the debugger when the build does not have it', async () => {
    const res = await new Promise<Response>((resolve) => {
      messageListener!({ type: 'PERFLENS_COVERAGE', tabId: 42 }, PAGE, resolve);
    });
    expect(res).toMatchObject({
      type: 'PERFLENS_COVERAGE_RESULT', summary: null,
    });
  });

  it('returns false for unhandled message types', () => {
    const handled = messageListener!(
      { type: 'UNKNOWN_TYPE' } as unknown as Request,
      PAGE,
      () => {},
    );
    expect(handled).toBe(false);
  });
});
