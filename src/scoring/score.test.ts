import { describe, it, expect } from 'vitest';
import { metricScore, computePerformanceScore } from './score';
import { gradeFor, bandFor, METRIC_THRESHOLDS } from '../shared/thresholds';

describe('metricScore', () => {
  it('scores 100 at or below the good anchor', () => {
    expect(metricScore('LCP', 2.5)).toBe(100);
    expect(metricScore('LCP', 1.0)).toBe(100);
    expect(metricScore('CLS', 0.1)).toBe(100);
    expect(metricScore('INP', 200)).toBe(100);
  });

  it('scores 0 at or above the poor anchor', () => {
    expect(metricScore('LCP', 4.0)).toBe(0);
    expect(metricScore('LCP', 8.0)).toBe(0);
    expect(metricScore('INP', 500)).toBe(0);
  });

  it('is monotonically non-increasing as the metric worsens', () => {
    let prev = 101;
    for (let v = 2.5; v <= 4.0; v += 0.1) {
      const s = metricScore('LCP', v);
      expect(s).toBeLessThanOrEqual(prev);
      prev = s;
    }
  });

  it('places a mid-band value strictly between 0 and 100', () => {
    const s = metricScore('LCP', 3.25); // midpoint of 2.5..4.0
    expect(s).toBeGreaterThan(0);
    expect(s).toBeLessThan(100);
  });

  it('interpolates in log space, as the bundled explainer states', () => {
    // The log-space midpoint of the band is its geometric mean, so that value —
    // not the arithmetic midpoint — must land on the curve's halfway shape.
    const t = METRIC_THRESHOLDS.LCP;
    const geometricMid = Math.sqrt(t.good * t.poor);
    const expected = Math.round((1 - Math.pow(0.5, 1.5)) * 100);
    expect(metricScore('LCP', geometricMid)).toBe(expected);
  });

  it('is safe for non-positive values (log domain guard)', () => {
    expect(metricScore('CLS', 0)).toBe(100);
    expect(metricScore('CLS', -1)).toBe(100);
  });
});

describe('computePerformanceScore', () => {
  it('returns 100 when every metric is at its good anchor', () => {
    const r = computePerformanceScore({ LCP: 2.5, INP: 200, CLS: 0.1, TBT: 200, FCP: 1.8 });
    expect(r.score).toBe(100);
    expect(r.grade).toBe('good');
    expect(r.provisional).toBe(false);
  });

  it('returns 0 when every metric is at its poor anchor', () => {
    const r = computePerformanceScore({ LCP: 4.0, INP: 500, CLS: 0.25, TBT: 600, FCP: 3.0 });
    expect(r.score).toBe(0);
    expect(r.grade).toBe('poor');
  });

  it('marks the run provisional and redistributes weight when INP is absent', () => {
    const r = computePerformanceScore({ LCP: 2.5, CLS: 0.1, TBT: 200, FCP: 1.8 });
    expect(r.provisional).toBe(true);
    // Remaining weights (0.30+0.20+0.15+0.10 = 0.75) must renormalise to 1.
    const sum = Object.values(r.weights).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1, 2);
    expect(r.weights).not.toHaveProperty('INP');
  });

  it('does not let an absent INP change an all-good score', () => {
    const withInp = computePerformanceScore({ LCP: 2.5, INP: 200, CLS: 0.1, TBT: 200, FCP: 1.8 });
    const withoutInp = computePerformanceScore({ LCP: 2.5, CLS: 0.1, TBT: 200, FCP: 1.8 });
    expect(withoutInp.score).toBe(withInp.score);
  });

  it('ignores null / non-finite metric values', () => {
    const r = computePerformanceScore({ LCP: 2.5, INP: null, CLS: 0.1, TBT: 200, FCP: 1.8 });
    expect(r.provisional).toBe(true);
  });

  it('weights LCP most heavily (30%)', () => {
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
