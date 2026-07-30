import { describe, it, expect } from 'vitest';
import { erfc, logNormalScore } from './statistics';

describe('erfc', () => {
  it('matches known values of the complementary error function', () => {
    expect(erfc(0)).toBeCloseTo(1, 6);
    expect(erfc(1)).toBeCloseTo(0.157299, 5);
    expect(erfc(-1)).toBeCloseTo(1.842701, 5);
    expect(erfc(2)).toBeCloseTo(0.004678, 5);
  });

  it('is symmetric about x=0 as erfc(-x) = 2 - erfc(x)', () => {
    for (const x of [0.25, 0.5, 1.5, 3]) {
      expect(erfc(-x)).toBeCloseTo(2 - erfc(x), 6);
    }
  });

  it('saturates without overflowing at the tails', () => {
    expect(erfc(40)).toBeGreaterThanOrEqual(0);
    expect(erfc(40)).toBeLessThan(1e-12);
    expect(erfc(-40)).toBeCloseTo(2, 6);
  });
});

describe('logNormalScore', () => {
  const curve = { p10: 2.5, median: 4.0 };

  it('scores the p10 anchor at 0.90 and the median at 0.50', () => {
    expect(logNormalScore(curve, 2.5)).toBeCloseTo(0.9, 3);
    expect(logNormalScore(curve, 4.0)).toBeCloseTo(0.5, 6);
  });

  it('approaches 1 for very fast values and 0 for very slow ones', () => {
    expect(logNormalScore(curve, 0.05)).toBeCloseTo(1, 3);
    expect(logNormalScore(curve, 500)).toBeLessThan(0.001);
  });

  it('never leaves [0, 1]', () => {
    for (const v of [0, -5, 1e-9, 1e9]) {
      const s = logNormalScore(curve, v);
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThanOrEqual(1);
    }
  });

  it('treats a non-positive measurement as ideal rather than undefined', () => {
    // ln(0) is -Infinity; CLS legitimately reports exactly 0.
    expect(logNormalScore({ p10: 0.1, median: 0.25 }, 0)).toBe(1);
  });

  it('is scale-invariant — only the ratio to the anchors matters', () => {
    // The same value/anchor ratios in ms rather than seconds must score alike,
    // which is what lets each metric keep its native unit.
    const seconds = logNormalScore({ p10: 2.5, median: 4.0 }, 3.2);
    const millis = logNormalScore({ p10: 2500, median: 4000 }, 3200);
    expect(millis).toBeCloseTo(seconds, 9);
  });

  it('degenerates safely when both anchors coincide', () => {
    expect(logNormalScore({ p10: 5, median: 5 }, 4)).toBe(1);
    expect(logNormalScore({ p10: 5, median: 5 }, 6)).toBe(0);
  });
});
