import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getRuns, saveRun, removeRun, clearUrl, clearAll, storageUsage, urlCount } from './store';
import type { PerfRun } from '../shared/types';
import { SCHEMA_VERSION } from '../shared/types';

describe('History Store (chrome.storage.local persistence)', () => {
  let mockStorage: Record<string, unknown> = {};

  beforeEach(() => {
    mockStorage = {};

    globalThis.chrome = {
      storage: {
        local: {
          get: vi.fn((keys: string | string[] | null) => {
            if (keys === null) return Promise.resolve({ ...mockStorage });
            if (typeof keys === 'string') {
              return Promise.resolve({ [keys]: mockStorage[keys] });
            }
            if (Array.isArray(keys)) {
              const res: Record<string, unknown> = {};
              for (const k of keys) res[k] = mockStorage[k];
              return Promise.resolve(res);
            }
            return Promise.resolve({});
          }),
          set: vi.fn((items: Record<string, unknown>) => {
            Object.assign(mockStorage, items);
            return Promise.resolve();
          }),
          remove: vi.fn((keys: string | string[]) => {
            const arr = Array.isArray(keys) ? keys : [keys];
            for (const k of arr) delete mockStorage[k];
            return Promise.resolve();
          }),
          getBytesInUse: vi.fn((_keys: string | null) => {
            const str = JSON.stringify(mockStorage);
            return Promise.resolve(str.length);
          }),
        },
      },
    } as unknown as typeof chrome;
  });

  const sampleRun: PerfRun = {
    schemaVersion: SCHEMA_VERSION,
    id: 'run-1',
    url: 'https://example.com/page#section1',
    title: 'Example Page',
    timestamp: 1700000000000,
    runType: 'warm',
    navType: 'hard',
    tags: [],
    context: {
      cache: 'warm',
      network: '4g',
      deviceCores: 8,
      deviceMemoryGb: 16,
      build: 'production-like',
      observedMs: 4200,
      throttle: 'none',
    },
    environment: {
      framework: 'React',
      build: 'production-like',
      confidence: 'high',
      signals: [],
    },
    metrics: {
      LCP: { id: 'LCP', value: 2.1, unit: 's', band: 'good' },
      FCP: { id: 'FCP', value: 1.2, unit: 's', band: 'good' },
      CLS: { id: 'CLS', value: 0.05, unit: 'score', band: 'good' },
      INP: { id: 'INP', value: 150, unit: 'ms', band: 'good' },
      TTFB: { id: 'TTFB', value: 300, unit: 'ms', band: 'good' },
      TBT: { id: 'TBT', value: 120, unit: 'ms', band: 'good' },
    },
    navTiming: {
      dns: 10,
      tcp: 20,
      tls: 10,
      request: 30,
      response: 100,
      domInteractive: 400,
      domComplete: 800,
      load: 850,
    },
    score: 85,
    grade: 'good',
    provisional: false,
    categories: [
      { category: 'performance', score: 85, grade: 'good', confidence: 'high' },
      { category: 'accessibility', score: 90, grade: 'good', confidence: 'high' },
      { category: 'best-practices', score: 80, grade: 'good', confidence: 'high' },
      { category: 'seo', score: 95, grade: 'good', confidence: 'high' },
    ],
    categoryChecks: {
      'best-practices': [],
      seo: [],
    },
    findings: [],
    rootCause: null,
    resources: null,
    lcpElement: null,
    blocking: null,
    attribution: { lcp: null, inp: null, cls: [] },
    loaded: true,
  };

  it('returns an empty array when no history exists for a URL', async () => {
    const runs = await getRuns('https://example.com/page');
    expect(runs).toEqual([]);
  });

  it('strips hash fragments when looking up and saving runs', async () => {
    await saveRun(sampleRun);

    const savedRunsWithHash = await getRuns('https://example.com/page#section2');
    expect(savedRunsWithHash).toHaveLength(1);
    expect(savedRunsWithHash[0]?.id).toBe('run-1');

    const savedRunsWithoutHash = await getRuns('https://example.com/page');
    expect(savedRunsWithoutHash).toHaveLength(1);
  });

  it('keeps one entry for a view however often it is read, and keeps it a Cold Run', async () => {
    const cold: PerfRun = { ...sampleRun, runType: 'cold', score: 80 };
    await saveRun(cold);
    expect((await saveRun({ ...cold, timestamp: cold.timestamp + 1000 })).stored).toBe(false);
    // The score can stay put while a number on the view moves. History must follow.
    const slower = { ...cold.metrics, INP: { ...cold.metrics.INP, value: 304 } };
    await saveRun({ ...cold, timestamp: cold.timestamp + 2000, metrics: slower });
    expect((await getRuns(cold.url)).map((r) => r.metrics.INP.value)).toEqual([304]);

    // A surface opened later no longer knows the view was a Cold Run.
    const passive: PerfRun = { ...cold, runType: 'warm', timestamp: cold.timestamp + 5000 };
    expect((await saveRun(passive)).stored).toBe(false);
    expect((await getRuns(cold.url))[0]?.runType).toBe('cold');
  });

  it('removes one run and leaves the rest', async () => {
    await saveRun(sampleRun);
    await saveRun({ ...sampleRun, id: 'run-2', timestamp: sampleRun.timestamp + 90_000 });
    await removeRun(sampleRun.url, 'run-2');
    expect((await getRuns(sampleRun.url)).map((r) => r.id)).toEqual(['run-1']);
  });

  it('saves multiple runs newest first', async () => {
    await saveRun(sampleRun);

    const secondRun: PerfRun = {
      ...sampleRun,
      id: 'run-2',
      timestamp: 1700000060000,
    };

    const { runs, stored } = await saveRun(secondRun);
    expect(stored).toBe(true);
    expect(runs).toHaveLength(2);
    expect(runs[0]?.id).toBe('run-2');
    expect(runs[1]?.id).toBe('run-1');
  });

  it('reports stored:false when the policy rejects the run', async () => {
    // The Cold Run handshake depends on this: the service worker only claims a
    // capture when the write landed, otherwise nobody stores the cold run.
    const suppressed: PerfRun = { ...sampleRun, id: 'run-x', score: null };

    const { stored, runs } = await saveRun(suppressed);
    expect(stored).toBe(false);
    expect(runs).toEqual([]);
    expect(await getRuns('https://example.com/page')).toEqual([]);
  });

  it('clears history for a specific URL', async () => {
    await saveRun(sampleRun);
    expect(await getRuns('https://example.com/page')).toHaveLength(1);

    await clearUrl('https://example.com/page#section1');
    expect(await getRuns('https://example.com/page')).toEqual([]);
  });

  it('clears all perflens history keys and index', async () => {
    await saveRun(sampleRun);
    expect(Object.keys(mockStorage).length).toBeGreaterThan(0);

    await clearAll();
    expect(mockStorage['perflens:runs:https://example.com/page']).toBeUndefined();
    expect(mockStorage['perflens:index']).toBeUndefined();
  });

  it('reports storage usage and 8MB quota', async () => {
    await saveRun(sampleRun);
    const usage = await storageUsage();
    expect(usage.bytes).toBeGreaterThan(0);
    expect(usage.quotaBytes).toBe(8 * 1024 * 1024);
  });

  /* ---- concurrent writers (R3: several contexts write the same history) ---- */

  describe('concurrent writes', () => {
    /**
     * Make every storage read take a turn of the event loop, which is what real
     * `chrome.storage` does. Without this the read-modify-write is accidentally
     * atomic in the mock and the race can't be reproduced at all.
     */
    function makeStorageSlow(): void {
      const localStorageApi = chrome.storage.local as unknown as {
        get: (keys: string | string[] | null) => Promise<Record<string, unknown>>;
      };
      const original = localStorageApi.get;
      localStorageApi.get = (keys) =>
        new Promise((resolve) => {
          setTimeout(() => void original(keys).then(resolve), 0);
        });
    }

    it('keeps every eligible run when writes overlap', async () => {
      makeStorageSlow();
      // Cold runs are always stored, so the policy can't be what drops one.
      // Spread over time so none is a duplicate of another.
      const runs: PerfRun[] = Array.from({ length: 6 }, (_, i) => ({
        ...sampleRun,
        id: `concurrent-${i}`,
        runType: 'cold' as const,
        context: { ...sampleRun.context, cache: 'cold' as const },
        timestamp: sampleRun.timestamp + i * 120_000,
      }));

      // Fired together, exactly as the 1s live tick and the service worker's
      // auto-capture do. Before serialisation this kept only the last writer's run.
      const results = await Promise.all(runs.map((r) => saveRun(r)));
      expect(results.every((r) => r.stored)).toBe(true);

      const stored = await getRuns(sampleRun.url);
      expect(stored).toHaveLength(6);
      expect(stored.map((r) => r.id).sort()).toEqual(runs.map((r) => r.id).sort());
    });

    it('reports newest-first after interleaved writes', async () => {
      makeStorageSlow();
      const older: PerfRun = {
        ...sampleRun, id: 'older', runType: 'cold',
        context: { ...sampleRun.context, cache: 'cold' },
        timestamp: sampleRun.timestamp,
      };
      const newer: PerfRun = {
        ...sampleRun, id: 'newer', runType: 'cold',
        context: { ...sampleRun.context, cache: 'cold' },
        timestamp: sampleRun.timestamp + 600_000,
      };
      // Written out of order on purpose.
      await Promise.all([saveRun(newer), saveRun(older)]);
      const stored = await getRuns(sampleRun.url);
      expect(stored.map((r) => r.id)).toEqual(['newer', 'older']);
    });

    it('does not wedge the queue when one write fails', async () => {
      const setSpy = chrome.storage.local.set as unknown as ReturnType<typeof vi.fn>;
      setSpy.mockRejectedValueOnce(new Error('quota exceeded'));

      const first: PerfRun = {
        ...sampleRun, id: 'fails', runType: 'cold',
        context: { ...sampleRun.context, cache: 'cold' },
      };
      const second: PerfRun = {
        ...sampleRun, id: 'succeeds', runType: 'cold',
        context: { ...sampleRun.context, cache: 'cold' },
        timestamp: sampleRun.timestamp + 120_000,
      };

      await expect(saveRun(first)).rejects.toThrow('quota exceeded');
      // The queue must still run the next operation.
      await expect(saveRun(second)).resolves.toMatchObject({ stored: true });
      expect((await getRuns(sampleRun.url)).map((r) => r.id)).toEqual(['succeeds']);
    });
  });

  describe('urlCount', () => {
    it('counts URLs from the index without listing every stored run', async () => {
      await saveRun({
        ...sampleRun, id: 'a', runType: 'cold',
        context: { ...sampleRun.context, cache: 'cold' },
      });
      await saveRun({
        ...sampleRun, id: 'b', url: 'https://other.test/page', runType: 'cold',
        context: { ...sampleRun.context, cache: 'cold' },
      });

      expect(await urlCount()).toBe(2);

      const getSpy = chrome.storage.local.get as unknown as ReturnType<typeof vi.fn>;
      getSpy.mockClear();
      await urlCount();
      // A `get(null)` here would deserialise the entire history to count keys.
      expect(getSpy).toHaveBeenCalledTimes(1);
      expect(getSpy.mock.calls[0]?.[0]).toBe('perflens:index');
    });

    it('drops a cleared URL from the count', async () => {
      await saveRun({
        ...sampleRun, id: 'a', runType: 'cold',
        context: { ...sampleRun.context, cache: 'cold' },
      });
      expect(await urlCount()).toBe(1);
      await clearUrl(sampleRun.url);
      expect(await urlCount()).toBe(0);
    });
  });
});
