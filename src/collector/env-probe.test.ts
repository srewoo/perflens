// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('MAIN-world Environment & Build Probe', () => {
  beforeEach(() => {
    delete (window as unknown as Record<string, unknown>).__REACT_DEVTOOLS_GLOBAL_HOOK__;
    delete (window as unknown as Record<string, unknown>).React;
    delete (window as unknown as Record<string, unknown>).__NEXT_DATA__;
    delete (window as unknown as Record<string, unknown>).__VUE__;
    delete (window as unknown as Record<string, unknown>).Vue;
    delete (window as unknown as Record<string, unknown>).ng;
    delete (window as unknown as Record<string, unknown>).__vite_plugin_react_preamble_installed__;
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  });

  it('posts detected frameworks and HMR signals via window.postMessage', async () => {
    (window as unknown as Record<string, unknown>).__NEXT_DATA__ = {};
    (window as unknown as Record<string, unknown>).React = {};

    const script = document.createElement('script');
    script.src = 'http://localhost:5173/@vite/client?t=1722168000000';
    document.head.appendChild(script);

    const messagePromise = new Promise<{ source: string; hints: unknown }>((resolve) => {
      const handler = (e: MessageEvent) => {
        if (e.data?.source === 'perflens-env') {
          window.removeEventListener('message', handler);
          resolve(e.data);
        }
      };
      window.addEventListener('message', handler);
    });

    vi.resetModules();
    await import('./env-probe');

    const msg = await messagePromise;
    expect(msg.source).toBe('perflens-env');
    expect(msg.hints).toEqual({
      probed: true,
      attachedLate: true, // jsdom's document is already parsed
      errors: [],
      frameworks: ['React', 'Next.js'],
      hmr: true,
      sourcemaps: true,
      devGlobals: [],
      jsErrors: 0,
      deprecations: [],
    });
  });

  it('does not call production React a dev build because React DevTools is installed', async () => {
    const hints = async (bundleType: number): Promise<{ devGlobals: string[] }> => {
      (window as unknown as Record<string, unknown>).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
        renderers: new Map([[1, { bundleType }]]),
      };
      const posted = new Promise<{ devGlobals: string[] }>((resolve) => {
        const handler = (e: MessageEvent): void => {
          if (e.data?.source !== 'perflens-env') return;
          window.removeEventListener('message', handler);
          resolve(e.data.hints);
        };
        window.addEventListener('message', handler);
      });
      delete (window as unknown as Record<symbol, unknown>)[Symbol.for('perflens.probe')];
      vi.resetModules();
      await import('./env-probe');
      return posted;
    };
    expect((await hints(0)).devGlobals).toEqual([]);
    expect((await hints(1)).devGlobals).toEqual(['react-renderers']);
  });
});
