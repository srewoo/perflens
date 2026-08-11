import { describe, it, expect } from 'vitest';
import {
  ClsAccumulator, MAX_INTERACTIONS_TO_CONSIDER,
  computeCls, computeInp, computeLcp, computeNavTiming, computeTbt, computeTtfb, msToS,
  type InteractionEntry, type LayoutShiftEntry, type NavLike,
} from './compute';

/**
 * Worked examples and edge cases for the Web Vitals math.
 *
 * **This is not the accuracy gate**, despite once claiming to be. Every
 * expectation here is a value a human wrote down, so the file can only prove the
 * code agrees with its author's reading of the spec — which is exactly how INP
 * shipped as a plain maximum with these tests passing. The real gate is
 * `accuracy.test.ts`, which diffs against the `web-vitals` library itself.
 *
 * What this file is good for: documenting intent, and pinning edge cases the
 * differential can't easily express (null handling, unit conversion, the
 * load-window bound on TBT, which has no web-vitals equivalent at all).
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
  const LOAD_END = 5000;

  it('sums blocking time over the 50ms threshold', () => {
    // tasks of 80, 120, 40ms → (30) + (70) + (0) = 100ms
    expect(computeTbt(
      [{ startTime: 100, duration: 80 }, { startTime: 500, duration: 120 }, { startTime: 900, duration: 40 }],
      LOAD_END,
    )).toBe(100);
  });

  it('is 0 when no task exceeds 50ms', () => {
    expect(computeTbt(
      [{ startTime: 10, duration: 10 }, { startTime: 40, duration: 30 }, { startTime: 90, duration: 49 }],
      LOAD_END,
    )).toBe(0);
  });

  it('ignores long tasks that start after the load window', () => {
    // The reason repeat readings of an unchanged SPA used to disagree: post-load
    // work kept inflating TBT, so the score decayed the longer the tab was open.
    const duringLoad = [{ startTime: 400, duration: 150 }]; // 100ms blocking
    const plusLater = [...duringLoad, { startTime: 9000, duration: 300 }];

    expect(computeTbt(duringLoad, LOAD_END)).toBe(100);
    expect(computeTbt(plusLater, LOAD_END)).toBe(100);
  });

  it('clips a task that straddles the end of the load window', () => {
    // Starts 100ms before load ends and runs 400ms: only 100ms is in-window,
    // which is under the 50ms-excess threshold by 50ms.
    expect(computeTbt([{ startTime: 4900, duration: 400 }], LOAD_END)).toBe(50);
  });
});

describe('NFR-7 · INP', () => {
  it('reports the worst real interaction latency in a short session', () => {
    const { value, count } = computeInp([
      { interactionId: 1, duration: 90 },
      { interactionId: 2, duration: 210 },
      { interactionId: 0, duration: 999 }, // not a real interaction
    ]);
    expect(value).toBe(210);
    expect(count).toBe(2);
  });

  it('groups event entries by interactionId and takes the longest per group', () => {
    // One click emits pointerdown, pointerup and click. The interaction's
    // latency is the longest of them — counting them separately inflated the
    // interaction count and skewed the percentile pick.
    const { value, count } = computeInp([
      { interactionId: 7, duration: 40 },
      { interactionId: 7, duration: 180 },
      { interactionId: 7, duration: 96 },
    ]);
    expect(value).toBe(180);
    expect(count).toBe(1);
  });

  it('discards outliers once a session is long enough (98th percentile)', () => {
    // 60 interactions: one 3s stall plus 59 fast ones. The max would report
    // 3000ms; INP reports the second-worst, because a single accidental stall
    // is not what the session felt like.
    const interactions = [
      { interactionId: 1, duration: 3000 },
      { interactionId: 2, duration: 240 },
      ...Array.from({ length: 58 }, (_, i) => ({ interactionId: i + 3, duration: 50 })),
    ];
    const { value, count } = computeInp(interactions);
    expect(count).toBe(60);
    expect(value).toBe(240);
  });

  it('never indexes past the end of the interaction list', () => {
    const many = Array.from({ length: 1000 }, (_, i) => ({
      interactionId: i + 1,
      duration: 1000 - i,
    }));
    const { value } = computeInp(many);
    // floor(1000/50) = 20, capped at web-vitals' 10-interaction memory → index 9.
    expect(value).toBe(991);
  });

  it('is null with no interactions (drives provisional)', () => {
    expect(computeInp([]).value).toBeNull();
    expect(computeInp([{ interactionId: 0, duration: 500 }]).value).toBeNull();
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
  it('rebases TTFB on activationStart for a prerendered page', () => {
    // A prerendered page fetched at t=172 but was only shown at t=150, so the
    // user waited 22ms, not 172ms. Ignoring this flatters prerendering.
    within(computeTtfb({ ...nav, activationStart: 150 })!, 22, 0.05);
  });
  it('never reports a negative TTFB when activation preceded the response', () => {
    expect(computeTtfb({ ...nav, activationStart: 500 })).toBe(0);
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

/**
 * The collector streams shifts through `ClsAccumulator` instead of retaining
 * them, so these two implementations must agree exactly or CLS silently changes
 * meaning depending on how long a tab has been open.
 *
 * Randomised rather than hand-written, deliberately: the interesting cases are
 * the session-window boundaries (a gap just under vs just over 1s, a span
 * crossing 5s), and enumerating those by hand is how the INP bug survived.
 */
describe('ClsAccumulator agrees with computeCls', () => {
  /** Deterministic PRNG — a seeded sequence stays reproducible on failure. */
  function rng(seed: number): () => number {
    let state = seed;
    return () => {
      state = (state * 1103515245 + 12345) & 0x7fffffff;
      return state / 0x7fffffff;
    };
  }

  function sequence(random: () => number, length: number): LayoutShiftEntry[] {
    const shifts: LayoutShiftEntry[] = [];
    let t = 0;
    for (let i = 0; i < length; i += 1) {
      // Gaps straddle the 1s window break so both branches are exercised.
      t += Math.round(random() * 1600);
      shifts.push({
        startTime: t,
        value: Math.round(random() * 1000) / 10000,
        hadRecentInput: random() < 0.15,
      });
    }
    return shifts;
  }

  it('matches over many randomised sequences', () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const shifts = sequence(rng(seed), 40);
      const streamed = new ClsAccumulator();
      for (const s of shifts) streamed.add(s);
      expect(streamed.value, `seed ${seed}`).toBe(computeCls(shifts));
    }
  });

  it('counts every shift fed in, including ones excluded for recent input', () => {
    const acc = new ClsAccumulator();
    acc.add({ startTime: 10, value: 0.1, hadRecentInput: false });
    acc.add({ startTime: 20, value: 0.9, hadRecentInput: true });
    expect(acc.count).toBe(2);
    expect(acc.value).toBe(0.1);
  });

  it('reset returns it to a fresh window', () => {
    const acc = new ClsAccumulator();
    acc.add({ startTime: 10, value: 0.4, hadRecentInput: false });
    acc.reset();
    expect(acc.value).toBe(0);
    expect(acc.count).toBe(0);
  });
});

describe('computeInp with a pruned interaction set', () => {
  const interactions = (durations: readonly number[]): InteractionEntry[] =>
    durations.map((duration, i) => ({ interactionId: (i + 1) * 7, duration }));

  it('picks the same value from the slowest N as from the full set', () => {
    // 500 interactions puts the percentile index at min(9, 10) = 9, its ceiling.
    const durations = Array.from({ length: 500 }, (_, i) => 1000 - i);
    const full = computeInp(interactions(durations));

    const slowestOnly = interactions(durations)
      .sort((a, b) => b.duration - a.duration)
      .slice(0, MAX_INTERACTIONS_TO_CONSIDER);
    const pruned = computeInp(slowestOnly, durations.length);

    expect(pruned.value).toBe(full.value);
    expect(pruned.count).toBe(full.count);
  });

  it('without the total, a pruned set collapses to reporting its maximum', () => {
    // The regression this parameter exists to prevent, pinned so it stays visible.
    const durations = Array.from({ length: 500 }, (_, i) => 1000 - i);
    const slowestOnly = interactions(durations)
      .sort((a, b) => b.duration - a.duration)
      .slice(0, MAX_INTERACTIONS_TO_CONSIDER);

    expect(computeInp(slowestOnly).value).toBe(1000);
    expect(computeInp(slowestOnly, 500).value).toBe(991);
  });

  it('never indexes past the entries it was given', () => {
    const result = computeInp(interactions([300, 200]), 10_000);
    expect(result.value).toBe(200);
  });

  it('ignores a total lower than the retained count', () => {
    const durations = Array.from({ length: 60 }, (_, i) => 100 - i);
    expect(computeInp(interactions(durations), 1).value).toBe(
      computeInp(interactions(durations)).value,
    );
  });
});
