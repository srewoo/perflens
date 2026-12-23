import { vi } from 'vitest';
import type { OfflineOutcome } from '../background/offline-check';
import type { CollectorSnapshot } from '../shared/messages';

/**
 * A minimal in-memory `chrome` stand-in for controller tests. Only the surfaces
 * PerfLens actually touches are implemented; anything else is left undefined on
 * purpose so a test that reaches for a new API fails loudly instead of silently
 * passing against a mock that agrees with everything.
 */
export interface ChromeMock {
  readonly local: Record<string, unknown>;
  /** Messages the surface sent to the content script, in order. */
  readonly tabMessages: { tabId: number; msg: { type: string; [k: string]: unknown } }[];
  /** Messages the surface sent to the service worker, in order. */
  readonly runtimeMessages: { type: string; [k: string]: unknown }[];
  /** Snapshot handed back to the next GET_SNAPSHOT. Reassign to simulate change. */
  snapshot: CollectorSnapshot;
  /** Cold state the fake service worker reports. */
  cold: { wasCold: boolean; captured: boolean };
  /** Make the collector unreachable, as if the tab had navigated away. */
  collectorGone: boolean;
  /** Whether a requested throttled Cold Run is allowed to succeed. */
  throttleGranted: boolean;
  /** What the next offline check answers. */
  offline: OfflineOutcome;
  /** Host patterns and permissions the user has granted. */
  readonly grants: Set<string>;
  /** Answer to the next permission prompt. */
  permissionAnswer: boolean;
  /** Chrome refuses to inject, as it does with neither host access nor `activeTab`. */
  injectionRefused: boolean;
}

interface PermissionSet { readonly origins?: string[]; readonly permissions?: string[] }
const flatten = (p: PermissionSet): string[] => [...(p.origins ?? []), ...(p.permissions ?? [])];

export function installChromeMock(snapshot: CollectorSnapshot, url = snapshot.url): ChromeMock {
  const local: Record<string, unknown> = {};
  const state: ChromeMock = {
    local,
    tabMessages: [],
    runtimeMessages: [],
    snapshot,
    cold: { wasCold: false, captured: false },
    collectorGone: false,
    throttleGranted: true,
    offline: { report: null },
    grants: new Set<string>(),
    permissionAnswer: true,
    injectionRefused: false,
  };

  const chromeMock = {
    tabs: {
      query: vi.fn(async () => [{ id: 1, url, title: snapshot.title }]),
      get: vi.fn(async () => ({ url })),
      create: vi.fn(async () => ({ id: 2 })),
      reload: vi.fn(async () => undefined),
      sendMessage: vi.fn(async (tabId: number, msg: { type: string }) => {
        state.tabMessages.push({ tabId, msg });
        if (state.collectorGone) throw new Error('Receiving end does not exist');
        if (msg.type === 'PERFLENS_GET_SNAPSHOT') {
          return { type: 'PERFLENS_SNAPSHOT', snapshot: state.snapshot };
        }
        return { type: 'PERFLENS_OK' };
      }),
    },
    windows: { create: vi.fn(async () => ({ id: 2 })), update: vi.fn(async () => undefined) },
    runtime: {
      getURL: (p: string) => `chrome-extension://test/${p}`,
      onMessage: { addListener: vi.fn() },
      sendMessage: vi.fn(async (msg: { type: string; origin?: string }) => {
        state.runtimeMessages.push(msg);
        switch (msg.type) {
          case 'PERFLENS_COLD_STATE':
            return { type: 'PERFLENS_COLD_FLAG', throttle: 'none', ...state.cold };
          case 'PERFLENS_COLD_RUN':
            return { type: 'PERFLENS_COLD_STARTED', throttled: state.throttleGranted };
          case 'PERFLENS_OFFLINE':
            return { type: 'PERFLENS_OFFLINE_RESULT', ...state.offline };
          case 'PERFLENS_CLEAR':
            return {
              type: 'PERFLENS_CLEARED',
              result: {
                origin: msg.origin,
                perCategory: {
                  cookies: true, localStorage: true, indexedDB: true,
                  cacheStorage: true, serviceWorkers: false, fileSystems: true,
                },
              },
            };
          default:
            return {};
        }
      }),
    },
    storage: {
      local: {
        // Mirrors the real API's three shapes: null for everything, one key, or
        // an array of keys. The array form was missing, so a caller reading
        // several keys at once silently got back a single bogus entry.
        get: vi.fn(async (keys: string | string[] | null) => {
          if (keys === null) return { ...local };
          const out: Record<string, unknown> = {};
          for (const k of Array.isArray(keys) ? keys : [keys]) out[k] = local[k];
          return out;
        }),
        set: vi.fn(async (obj: Record<string, unknown>) => { Object.assign(local, obj); }),
        remove: vi.fn(async (keys: string | string[]) => {
          for (const k of Array.isArray(keys) ? keys : [keys]) delete local[k];
        }),
        getBytesInUse: vi.fn(async () => new TextEncoder().encode(JSON.stringify(local)).length),
      },
    },
    scripting: {
      executeScript: vi.fn(async () => {
        if (state.injectionRefused) throw new Error('Cannot access contents of the page');
        return [{}];
      }),
    },
    permissions: {
      request: vi.fn(async (p: PermissionSet) => {
        if (state.permissionAnswer) for (const g of flatten(p)) state.grants.add(g);
        return state.permissionAnswer;
      }),
      contains: vi.fn(async (p: PermissionSet) => flatten(p).every((g) => state.grants.has(g))),
      remove: vi.fn(async (p: PermissionSet) => {
        for (const g of flatten(p)) state.grants.delete(g);
        return true;
      }),
    },
  };

  (globalThis as unknown as { chrome: unknown }).chrome = chromeMock;
  if (!globalThis.crypto?.randomUUID) {
    let n = 0;
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: { ...globalThis.crypto, randomUUID: () => `test-uuid-${++n}` },
    });
  }
  return state;
}

/**
 * Let queued microtasks (the controller's async load path) settle. Microtasks
 * only — every mocked API resolves without a timer, so this stays safe to call
 * under `vi.useFakeTimers()`.
 */
export async function settle(times = 40): Promise<void> {
  for (let i = 0; i < times; i++) await Promise.resolve();
}
