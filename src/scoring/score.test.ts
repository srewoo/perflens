import { describe, it, expect } from 'vitest';
import { metricScore, computePerformanceScore } from './score';
import { gradeFor, bandFor, METRIC_CURVES } from '../shared/thresholds';

/**
 * The curve is calibrated, so these expectations are external facts, not
 * self-consistency checks: p10 must score 90 and the median must score 50 for
 * every metric, which is what makes a PerfLens sub-score mean the same thing as
 * a Lighthouse one.
 */
describe('metricScore — log-normal calibration', () => {
  it('scores the p10 anchor at 90 for every metric', () => {
    for (const [id, curve] of Object.entries(METRIC_CURVES)) {
      expect(metricScore(id as 'LCP', curve.p10)).toBe(90);
    }
  });

  it('scores the population median at 50 for every metric', () => {
    for (const [id, curve] of Object.entries(METRIC_CURVES)) {
      expect(metricScore(id as 'LCP', curve.median)).toBe(50);
    }
  });

  it('agrees with Lighthouse on the published anchors', () => {
    expect(metricScore('LCP', 2.5)).toBe(90);
    expect(metricScore('LCP', 4.0)).toBe(50);
    expect(metricScore('CLS', 0.1)).toBe(90);
    expect(metricScore('CLS', 0.25)).toBe(50);
    // TBT depends on CPU speed: the desktop curve by default, mobile when the CPU is slowed.
    expect(metricScore('TBT', 150)).toBe(90);
    expect(metricScore('TBT', 350)).toBe(50);
    expect(metricScore('TBT', 200, { cpuSlowed: true })).toBe(90);
    expect(metricScore('TBT', 600, { cpuSlowed: true })).toBe(50);
  });

  it('no longer awards 100 for merely reaching the "good" band', () => {
    // The old curve did, which is precisely why the number was uncalibrated:
    // 2.5s LCP is the entry price to "good", not a perfect result.
    expect(metricScore('LCP', 2.5)).toBeLessThan(100);
    expect(metricScore('LCP', 0.4)).toBe(100); // genuinely excellent still tops out
  });

  it('keeps a far-past-poor value above 0 rather than flooring it', () => {
    // A floor at the poor anchor hid the difference between bad and disastrous.
    expect(metricScore('LCP', 8.0)).toBeGreaterThan(0);
    expect(metricScore('LCP', 8.0)).toBeLessThan(metricScore('LCP', 5.0));
  });

  it('is monotonically non-increasing as the metric worsens', () => {
    let prev = 101;
    for (let v = 0.5; v <= 12.0; v += 0.1) {
      const s = metricScore('LCP', v);
      expect(s).toBeLessThanOrEqual(prev);
      prev = s;
    }
  });

  it('is safe for non-positive values (log domain guard)', () => {
    expect(metricScore('CLS', 0)).toBe(100);
    expect(metricScore('CLS', -1)).toBe(100);
  });
});

describe('computePerformanceScore', () => {
  it('scores 90 — not 100 — when every metric sits exactly at the good band edge', () => {
    const r = computePerformanceScore({ LCP: 2.5, INP: 200, CLS: 0.1, TBT: 150, FCP: 1.8 });
    expect(r.score).toBe(90);
    expect(r.grade).toBe('good');
    expect(r.provisional).toBe(false);
  });

  it('scores an all-median page at 50', () => {
    const r = computePerformanceScore({ LCP: 4.0, INP: 500, CLS: 0.25, TBT: 350, FCP: 3.0 });
    expect(r.score).toBe(50);
    expect(r.grade).toBe('average');
  });

  it('scores responsiveness once, as the worse of INP and TBT', () => {
    const rest = { LCP: 2.5, CLS: 0.1, FCP: 1.8 };
    const slowClick = computePerformanceScore({ ...rest, INP: 500, TBT: 0 });
    expect(slowClick.weights).not.toHaveProperty('TBT');
    expect(slowClick.weights['INP']).toBe(0.3);
    expect(Object.values(slowClick.weights).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 2);
  });

  it('does not let one quick click hide a page that was blocked while loading', () => {
    const rest = { LCP: 2.5, CLS: 0.1, FCP: 1.8, TBT: 5000 };
    const before = computePerformanceScore(rest);
    const after = computePerformanceScore({ ...rest, INP: 16 });
    expect(after.score).toBe(before.score);
    expect(after.provisional).toBe(false);
  });

  it('gives TBT the responsiveness weight while INP is absent', () => {
    const r = computePerformanceScore({ LCP: 2.5, CLS: 0.1, TBT: 200, FCP: 1.8 });
    expect(r.provisional).toBe(true);
    expect(r.weights['TBT']).toBe(0.3);
    const sum = Object.values(r.weights).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1, 2);
    expect(r.weights).not.toHaveProperty('INP');
  });

  it('does not let an absent INP change an all-good score', () => {
    const withInp = computePerformanceScore({ LCP: 2.5, INP: 200, CLS: 0.1, TBT: 150, FCP: 1.8 });
    const withoutInp = computePerformanceScore({ LCP: 2.5, CLS: 0.1, TBT: 150, FCP: 1.8 });
    expect(withoutInp.score).toBe(withInp.score);
  });

  it('ignores null / non-finite metric values', () => {
    const r = computePerformanceScore({ LCP: 2.5, INP: null, CLS: 0.1, TBT: 200, FCP: 1.8 });
    expect(r.provisional).toBe(true);
  });

  it('weights LCP most heavily', () => {
    // Only LCP poor vs only CLS poor: LCP should hurt the score more.
    const lcpBad = computePerformanceScore({ LCP: 4.0, INP: 200, CLS: 0.1, TBT: 200, FCP: 1.8 });
    const clsBad = computePerformanceScore({ LCP: 2.5, INP: 200, CLS: 0.25, TBT: 200, FCP: 1.8 });
    expect(lcpBad.score).toBeLessThan(clsBad.score);
  });
});

describe('gradeFor (Lighthouse-aligned bands, D-2)', () => {
  it('maps 90/50 boundaries', () => {
    expect(gradeFor(90)).toBe('good');
    expect(gradeFor(89)).toBe('average');
    expect(gradeFor(50)).toBe('average');
    expect(gradeFor(49)).toBe('poor');
  });
});

describe('bandFor', () => {
  it('classifies Web Vitals into good/needs-improvement/poor', () => {
    expect(bandFor('LCP', 2.0)).toBe('good');
    expect(bandFor('LCP', 3.0)).toBe('needs-improvement');
    expect(bandFor('LCP', 5.0)).toBe('poor');
  });
});

describe('nothing measured', () => {
  it('reports measured: false rather than a confident zero', () => {
    // "Nothing could be measured" and "as slow as the web gets" both used to come
    // out as 0/poor, which reads as a verdict on a page PerfLens never saw.
    const result = computePerformanceScore({});
    expect(result.measured).toBe(false);
    expect(result.provisional).toBe(true);
    expect(result.breakdown).toEqual({});
  });

  it('reports measured: true as soon as one metric exists', () => {
    const result = computePerformanceScore({ LCP: 2.1 });
    expect(result.measured).toBe(true);
    expect(result.score).toBeGreaterThan(0);
  });

  it('treats a non-finite metric as absent', () => {
    expect(computePerformanceScore({ LCP: Number.NaN }).measured).toBe(false);
    expect(computePerformanceScore({ LCP: Number.POSITIVE_INFINITY }).measured).toBe(false);
  });
});
