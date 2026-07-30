import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Request, Response } from '../shared/messages';
import { env, snapshot } from '../test/fixtures';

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

  let sessionStore: Record<string, unknown> = {};
  let localStore: Record<string, unknown> = {};

  beforeEach(async () => {
    messageListener = null;
    updatedListener = null;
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
          get: vi.fn((key: string | null) =>
            Promise.resolve(
              key === null ? { ...localStore } : { [key]: localStore[key as string] },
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
      runtime: {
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
        {},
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
        {},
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
      const handled = messageListener!({ type: 'PERFLENS_COLD_RUN', tabId: 42 }, {}, resolve);
      expect(handled).toBe(true);
    });

    const res = await responsePromise;
    expect(res.type).toBe('PERFLENS_COLD_STARTED');

    expect(chrome.storage.session.set).toHaveBeenCalledWith({
      'perflens:cold:42': { armed: true, captured: false, throttle: 'none' },
    });
    expect(chrome.tabs.reload).toHaveBeenCalledWith(42, { bypassCache: true });
  });

  it('never clears cookies or site data for a Cold Run — the user stays signed in', async () => {
    // Regression guard: a Cold Run is a cache-bypassing reload and nothing more.
    // Clearing site data is only ever the explicit, confirmed Clear action.
    await new Promise<Response>((resolve) => {
      messageListener!({ type: 'PERFLENS_COLD_RUN', tabId: 42 }, {}, resolve);
    });

    expect(chrome.browsingData.remove).not.toHaveBeenCalled();
  });

  it('handles PERFLENS_COLD_STATE and retrieves cold run flag', async () => {
    sessionStore['perflens:cold:42'] = { armed: false, captured: true };

    const responsePromise = new Promise<Response>((resolve) => {
      const handled = messageListener!(
        { type: 'PERFLENS_COLD_STATE', tabId: 42 },
        {},
        resolve,
      );
      expect(handled).toBe(true);
    });

    const res = await responsePromise;
    expect(res).toEqual({
      type: 'PERFLENS_COLD_FLAG', wasCold: true, captured: true, throttle: 'none',
    });
  });

  describe('cold auto-capture', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    /** Drive the tab to a completed load and let the settle delay elapse. */
    async function landColdReload(): Promise<void> {
      sessionStore['perflens:cold:42'] = { armed: true, captured: false };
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
      expect(sessionStore['perflens:cold:42']).toEqual({
        armed: false, captured: true, throttle: 'none',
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
      expect(sessionStore['perflens:cold:42']).toEqual({
        armed: false, captured: false, throttle: 'none',
      });
    });
  });

  it('returns false for unhandled message types', () => {
    const handled = messageListener!(
      { type: 'UNKNOWN_TYPE' } as unknown as Request,
      {},
      () => {},
    );
    expect(handled).toBe(false);
  });
});
