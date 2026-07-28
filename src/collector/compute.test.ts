import { describe, it, expect } from 'vitest';
import {
  computeCls, computeInp, computeLcp, computeNavTiming, computeTbt, computeTtfb, msToS,
  type LayoutShiftEntry, type NavLike,
} from './compute';

/**
 * NFR-7 accuracy gate. Validates the Web Vitals math against known-correct
 * values on synthetic fixtures representing the benchmark corpus categories.
 * Tolerances mirror the PRD: ±5% for time metrics, ±0.01 for CLS.
 * This is a release-blocking test.
 */

const within = (actual: number, expected: number, tolFrac: number): void => {
  const tol = Math.abs(expected * tolFrac);
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol);
};

describe('NFR-7 · CLS session-window algorithm (±0.01)', () => {
  it('sums shifts within one session window', () => {
    const shifts: LayoutShiftEntry[] = [
      { startTime: 100, value: 0.05, hadRecentInput: false },
      { startTime: 400, value: 0.03, hadRecentInput: false },
      { startTime: 800, value: 0.02, hadRecentInput: false },
    ];
    expect(Math.abs(computeCls(shifts) - 0.1)).toBeLessThanOrEqual(0.01);
  });

  it('starts a new window after a >1s gap and reports the max window', () => {
    const shifts: LayoutShiftEntry[] = [
      { startTime: 100, value: 0.08, hadRecentInput: false },
      { startTime: 300, value: 0.04, hadRecentInput: false }, // window A = 0.12
      { startTime: 2000, value: 0.05, hadRecentInput: false }, // gap > 1s → window B
    ];
    expect(Math.abs(computeCls(shifts) - 0.12)).toBeLessThanOrEqual(0.01);
  });

  it('excludes shifts with recent input', () => {
    const shifts: LayoutShiftEntry[] = [
      { startTime: 100, value: 0.5, hadRecentInput: true },
      { startTime: 200, value: 0.03, hadRecentInput: false },
    ];
    expect(Math.abs(computeCls(shifts) - 0.03)).toBeLessThanOrEqual(0.01);
  });

  it('breaks the window after a >5s span even without a gap', () => {
    const shifts: LayoutShiftEntry[] = [];
    for (let t = 0; t <= 6000; t += 500) shifts.push({ startTime: t, value: 0.02, hadRecentInput: false });
    // Window is t=0..4500 (10 shifts) since span must stay < 5000 → 0.20.
    within(computeCls(shifts), 0.2, 0.05);
  });
});

describe('NFR-7 · TBT (observed)', () => {
  it('sums blocking time over the 50ms threshold', () => {
    // tasks of 80, 120, 40ms → (30) + (70) + (0) = 100ms
    expect(computeTbt([80, 120, 40])).toBe(100);
  });
  it('is 0 when no task exceeds 50ms', () => {
    expect(computeTbt([10, 30, 49])).toBe(0);
  });
});

describe('NFR-7 · INP', () => {
  it('reports the worst real interaction latency', () => {
    const { value, count } = computeInp([
      { interactionId: 1, duration: 90 },
      { interactionId: 2, duration: 210 },
      { interactionId: 0, duration: 999 }, // not a real interaction
    ]);
    expect(value).toBe(210);
    expect(count).toBe(2);
  });
  it('is null with no interactions (drives provisional)', () => {
    expect(computeInp([]).value).toBeNull();
  });
});

describe('NFR-7 · LCP + unit conversion (±5%)', () => {
  it('takes the latest LCP candidate', () => {
    expect(computeLcp([1200, 2400, 2450])).toBe(2450);
  });
  it('converts ms to seconds within tolerance', () => {
    within(msToS(2450)!, 2.45, 0.05);
    within(msToS(3900)!, 3.9, 0.05);
  });
});

describe('NFR-7 · Navigation Timing + TTFB (±5%)', () => {
  const nav: NavLike = {
    domainLookupStart: 10, domainLookupEnd: 22,
    connectStart: 22, connectEnd: 52, secureConnectionStart: 32,
    requestStart: 52, responseStart: 172, responseEnd: 252,
    domInteractive: 900, domComplete: 1800, loadEventEnd: 2100, duration: 2100,
  };
  it('derives TTFB from responseStart', () => {
    within(computeTtfb(nav)!, 172, 0.05);
  });
  it('breaks down the connection phases', () => {
    const t = computeNavTiming(nav);
    within(t.dns!, 12, 0.05);
    within(t.tcp!, 30, 0.05);
    within(t.tls!, 20, 0.05);
    within(t.request!, 120, 0.05);
    within(t.response!, 80, 0.05);
    expect(t.load).toBe(2100);
  });
  it('returns all-null when there is no navigation entry', () => {
    expect(computeNavTiming(null).dns).toBeNull();
    expect(computeTtfb(null)).toBeNull();
  });
});
