import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getRuns, saveRun, clearUrl, clearAll, storageUsage } from './store';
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
});
