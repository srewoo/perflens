import { describe, it, expect } from 'vitest';
import { aggregate, cohortFor, percentile, MIN_COHORT, NOISY_SPREAD } from './aggregate';
import type { MetricId, MetricSample, PerfRun } from '../shared/types';
import { SCHEMA_VERSION } from '../shared/types';

function metric(id: MetricId, value: number | null): MetricSample {
  return value === null
    ? { id, value: null, unit: 'ms', band: null, unavailableReason: 'n/a' }
    : { id, value, unit: 'ms', band: 'good' };
}

let seq = 0;
function run(over: Partial<PerfRun> & { lcp?: number | null } = {}): PerfRun {
  const { lcp, ...rest } = over;
  seq += 1;
  return {
    schemaVersion: SCHEMA_VERSION,
    id: `run-${seq}`,
    url: 'https://acme.com/',
    title: 'Acme',
    timestamp: 1_700_000_000_000 + seq * 60_000,
    runType: 'warm',
    navType: 'hard',
    tags: [],
    context: {
      cache: 'warm', network: '4g', deviceCores: 8, deviceMemoryGb: 16,
      build: 'production-like', observedMs: 4200, throttle: 'none',
    },
    environment: { framework: null, build: 'production-like', confidence: 'high', signals: [] },
    metrics: {
      LCP: metric('LCP', lcp === undefined ? 2.0 : lcp),
      FCP: metric('FCP', 1.2),
      CLS: metric('CLS', 0.05),
      INP: metric('INP', 150),
      TTFB: metric('TTFB', 300),
      TBT: metric('TBT', 120),
    },
    navTiming: {
      dns: 10, tcp: 20, tls: 10, request: 30, response: 100,
      domInteractive: 400, domComplete: 800, load: 850,
    },
    score: 80,
    grade: 'good',
    provisional: false,
    categories: [],
    categoryChecks: { 'best-practices': [], seo: [] },
    findings: [],
    rootCause: null,
    resources: null,
    lcpElement: null,
    blocking: null,
    attribution: { lcp: null, inp: null, cls: [] },
    loaded: true,
    ...rest,
  };
}

describe('percentile', () => {
  it('returns the single value for a one-element sample', () => {
    expect(percentile([42], 0.5)).toBe(42);
    expect(percentile([42], 0.75)).toBe(42);
  });

  it('finds the median of odd and even samples', () => {
    expect(percentile([1, 2, 3], 0.5)).toBe(2);
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2.5);
  });

  it('interpolates rather than picking the nearest rank', () => {
    // With 4 samples, nearest-rank p75 would be 4 exactly; interpolation gives
    // 3.25, so adding runs moves the summary smoothly instead of in jumps.
    expect(percentile([1, 2, 3, 4], 0.75)).toBe(3.25);
  });

  it('does not mutate its input', () => {
    const values = [5, 1, 3];
    percentile(values, 0.5);
    expect(values).toEqual([5, 1, 3]);
  });

  it('is unaffected by input order', () => {
    expect(percentile([9, 1, 5, 3], 0.5)).toBe(percentile([1, 3, 5, 9], 0.5));
  });
});

describe('cohortFor', () => {
  it('pools only runs comparable with the newest', () => {
    const newest = run({ runType: 'warm' });
    const alike = run({ runType: 'warm' });
    const cold = run({ runType: 'cold' });
    const provisional = run({ provisional: true });

    const cohort = cohortFor([newest, alike, cold, provisional]);
    expect(cohort.runs).toHaveLength(2);
    expect(cohort.runs.map((r) => r.id)).toEqual([newest.id, alike.id]);
  });

  it('refuses to pool across a scoring-curve change', () => {
    // v2 scores came off a different curve; averaging them with v3 would produce
    // a median of two different quantities.
    const newest = run();
    const legacy = run({ schemaVersion: 2 as unknown as typeof SCHEMA_VERSION });
    expect(cohortFor([newest, legacy]).runs).toHaveLength(1);
  });

  it('describes what makes the cohort alike', () => {
    expect(cohortFor([run({ runType: 'cold' })]).label).toBe('Cold Run · full load');
    expect(cohortFor([run({ provisional: true })]).label).toBe('passive reading · full load · provisional');
  });

  it('handles an empty history', () => {
    expect(cohortFor([]).runs).toEqual([]);
  });
});

describe('aggregate', () => {
  it('returns null below the minimum cohort size', () => {
    const runs = Array.from({ length: MIN_COHORT - 1 }, () => run());
    expect(aggregate(cohortFor(runs))).toBeNull();
  });

  it('summarises the score with a median and an interquartile range', () => {
    const runs = [62, 84, 81, 67, 80].map((score) => run({ score }));
    const agg = aggregate(cohortFor(runs));
    expect(agg?.runCount).toBe(5);
    expect(agg?.medianScore).toBe(80);
    expect(agg?.p25Score).toBe(67);
    expect(agg?.p75Score).toBe(81);
  });

  it('is not dragged by a single outlier the way a mean would be', () => {
    const runs = [80, 81, 79, 80, 5].map((score) => run({ score }));
    const agg = aggregate(cohortFor(runs));
    expect(agg?.medianScore).toBe(80); // mean would be 65
  });

  it('flags a cohort as noisy when the spread is wide', () => {
    const wide = aggregate(cohortFor([62, 84, 81, 67, 80].map((score) => run({ score }))));
    expect(wide?.noisy).toBe(true);
    expect((wide?.p75Score ?? 0) - (wide?.p25Score ?? 0)).toBeGreaterThanOrEqual(NOISY_SPREAD);

    const tight = aggregate(cohortFor([80, 81, 79, 80, 80].map((score) => run({ score }))));
    expect(tight?.noisy).toBe(false);
  });

  it('orders the trend oldest-first so a sparkline reads left to right', () => {
    // cohortFor receives runs newest-first, as history stores them.
    const runs = [run({ score: 90 }), run({ score: 80 }), run({ score: 70 })];
    expect(aggregate(cohortFor(runs))?.scoreTrend).toEqual([70, 80, 90]);
  });

  it('omits a metric no run in the cohort recorded', () => {
    const runs = Array.from({ length: 3 }, () => run({ lcp: null }));
    const agg = aggregate(cohortFor(runs));
    expect(agg?.metrics.some((m) => m.id === 'LCP')).toBe(false);
    expect(agg?.metrics.some((m) => m.id === 'FCP')).toBe(true);
  });

  it('summarises a metric from only the runs that recorded it', () => {
    const runs = [run({ lcp: 2.0 }), run({ lcp: null }), run({ lcp: 4.0 })];
    const lcp = aggregate(cohortFor(runs))?.metrics.find((m) => m.id === 'LCP');
    expect(lcp?.samples).toBe(2);
    expect(lcp?.median).toBe(3);
  });

  it('keeps each metric at its display precision', () => {
    const runs = [run(), run(), run()];
    const agg = aggregate(cohortFor(runs));
    expect(agg?.metrics.find((m) => m.id === 'CLS')?.median).toBe(0.05);
    expect(agg?.metrics.find((m) => m.id === 'LCP')?.median).toBe(2);
    expect(agg?.metrics.find((m) => m.id === 'TTFB')?.median).toBe(300);
  });

  it('reports a null median score when no run carries one', () => {
    const runs = Array.from({ length: 3 }, () => run({ score: null }));
    const agg = aggregate(cohortFor(runs));
    expect(agg?.medianScore).toBeNull();
    expect(agg?.noisy).toBe(false);
    expect(agg?.scoreTrend).toEqual([]);
  });
});
