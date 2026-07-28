import type { NavTiming } from '../shared/types';

/**
 * Pure Web Vitals computation from buffered PerformanceObserver entries.
 * Split out from the observer so it is unit-testable against known values —
 * this is the NFR-7 accuracy gate (±5% for LCP/FCP/TTFB, ±0.01 for CLS vs the
 * web-vitals library's algorithms, which these replicate).
 */

export interface LayoutShiftEntry {
  readonly startTime: number;
  readonly value: number;
  readonly hadRecentInput: boolean;
}
export interface InteractionEntry {
  readonly interactionId: number;
  readonly duration: number;
}
export interface NavLike {
  readonly domainLookupStart: number;
  readonly domainLookupEnd: number;
  readonly connectStart: number;
  readonly connectEnd: number;
  readonly secureConnectionStart: number;
  readonly requestStart: number;
  readonly responseStart: number;
  readonly responseEnd: number;
  readonly domInteractive: number;
  readonly domComplete: number;
  readonly loadEventEnd: number;
  readonly duration: number;
}

/** LCP = start time of the latest largest-contentful-paint candidate (ms). */
export function computeLcp(startTimes: readonly number[]): number | null {
  return startTimes.length === 0 ? null : (startTimes[startTimes.length - 1] as number);
}

/**
 * CLS via the session-window algorithm (web-vitals): sum shifts into windows
 * that break on a >1s gap or >5s span, and report the largest window sum.
 * Shifts with recent input are excluded.
 */
export function computeCls(shifts: readonly LayoutShiftEntry[]): number {
  let sessionValue = 0;
  let sessionStart = 0;
  let sessionPrev = 0;
  let max = 0;
  let started = false;

  for (const s of shifts) {
    if (s.hadRecentInput) continue;
    const gap = s.startTime - sessionPrev;
    const span = s.startTime - sessionStart;
    if (started && gap < 1000 && span < 5000) {
      sessionValue += s.value;
    } else {
      sessionValue = s.value;
      sessionStart = s.startTime;
      started = true;
    }
    sessionPrev = s.startTime;
    if (sessionValue > max) max = sessionValue;
  }
  return round3(max);
}

/** TBT (observed): total blocking time = sum over long tasks of (duration − 50). */
export function computeTbt(longTaskDurations: readonly number[]): number {
  return Math.round(longTaskDurations.reduce((sum, d) => sum + Math.max(0, d - 50), 0));
}

/**
 * INP approximation: the worst interaction latency. For the small interaction
 * counts typical of a session this matches web-vitals' high-percentile pick.
 */
export function computeInp(interactions: readonly InteractionEntry[]): {
  value: number | null;
  count: number;
} {
  const real = interactions.filter((i) => i.interactionId > 0);
  if (real.length === 0) return { value: null, count: 0 };
  return { value: Math.round(Math.max(...real.map((i) => i.duration))), count: real.length };
}

export function computeTtfb(nav: NavLike | null): number | null {
  return nav ? round0(nav.responseStart) : null;
}

export function computeNavTiming(nav: NavLike | null): NavTiming {
  if (!nav) {
    return { dns: null, tcp: null, tls: null, request: null, response: null, domInteractive: null, domComplete: null, load: null };
  }
  const tls = nav.secureConnectionStart > 0 ? nav.connectEnd - nav.secureConnectionStart : null;
  return {
    dns: nn(nav.domainLookupEnd - nav.domainLookupStart),
    tcp: nn(nav.connectEnd - nav.connectStart),
    tls: tls === null ? null : nn(tls),
    request: nn(nav.responseStart - nav.requestStart),
    response: nn(nav.responseEnd - nav.responseStart),
    domInteractive: nn(nav.domInteractive),
    domComplete: nn(nav.domComplete),
    load: nn(nav.loadEventEnd || nav.duration),
  };
}

export function msToS(ms: number | null): number | null {
  return ms === null ? null : Math.round((ms / 1000) * 100) / 100;
}

function nn(n: number): number | null {
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}
function round0(n: number): number {
  return Math.round(n);
}
function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
