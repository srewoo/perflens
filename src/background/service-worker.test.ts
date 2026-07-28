import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Request, Response } from '../shared/messages';

describe('Background Service Worker', () => {
  let messageListener:
    | ((
        msg: Request,
        sender: unknown,
        sendResponse: (res: Response) => void,
      ) => boolean)
    | null = null;

  let sessionStore: Record<string, unknown> = {};

  beforeEach(async () => {
    messageListener = null;
    sessionStore = {};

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
      },
      tabs: {
        reload: vi.fn(() => Promise.resolve()),
        sendMessage: vi.fn(),
        onUpdated: {
          addListener: vi.fn(),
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

  it('handles PERFLENS_COLD_RUN by clearing site data, setting session flag, and reloading tab bypassCache', async () => {
    const responsePromise = new Promise<Response>((resolve) => {
      const handled = messageListener!(
        { type: 'PERFLENS_COLD_RUN', tabId: 42, origin: 'https://example.com' },
        {},
        resolve,
      );
      expect(handled).toBe(true);
    });

    const res = await responsePromise;
    expect(res.type).toBe('PERFLENS_COLD_STARTED');

    expect(chrome.storage.session.set).toHaveBeenCalledWith({
      'perflens:cold:42': { armed: true, captured: false },
    });
    expect(chrome.tabs.reload).toHaveBeenCalledWith(42, { bypassCache: true });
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
    expect(res).toEqual({ type: 'PERFLENS_COLD_FLAG', wasCold: true, captured: true });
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
