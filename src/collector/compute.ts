import type { NavTiming } from '../shared/types';

/**
 * Pure Web Vitals computation from buffered PerformanceObserver entries.
 *
 * Split out from the observer so it can be driven directly. The tests in this
 * directory come in two kinds and only one of them is a real gate:
 *  - `compute.test.ts` pins behaviour against worked examples. Useful for edge
 *    cases and documentation, but it can only ever prove the code agrees with
 *    whoever wrote the test.
 *  - `accuracy.test.ts` is the **NFR-7 accuracy gate**: it runs the real
 *    `web-vitals` library and this implementation over identical entries and
 *    diffs them. That is the one that can catch a misunderstanding of the spec,
 *    and the one to trust when quoting accuracy.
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
  /**
   * When the page was prerendered, the moment the user actually activated it.
   * 0 (or absent) for a normal navigation.
   */
  readonly activationStart?: number;
}

/**
 * Timeline offset to subtract from paint metrics on a prerendered page.
 *
 * A prerendered page starts loading before the user asks for it, so its paint
 * entries sit far to the left of the moment they saw anything. Left uncorrected
 * this reports an LCP of near-zero and flatters prerendering, which is what
 * web-vitals corrects for by rebasing on `activationStart`.
 */
export function activationOffset(nav: NavLike | null): number {
  const start = nav?.activationStart;
  return typeof start === 'number' && start > 0 ? start : 0;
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

/**
 * The session-window CLS algorithm as a streaming accumulator.
 *
 * Identical maths to `computeCls`, fed one entry at a time. It exists because the
 * array form requires the collector to retain every layout shift for the lifetime
 * of the page, and an always-on content script on a long-lived SPA will accumulate
 * them indefinitely. The window rules only ever look at the previous shift's
 * timestamp and the current window's start, so nothing older than the open window
 * is needed — retaining it bought nothing but memory.
 *
 * `clsAgreesWithComputeCls` in compute.test.ts pins the two implementations
 * together over randomised sequences, so this cannot silently drift.
 */
export class ClsAccumulator {
  private sessionValue = 0;
  private sessionStart = 0;
  private sessionPrev = 0;
  private max = 0;
  private started = false;
  private seen = 0;

  add(shift: LayoutShiftEntry): void {
    this.seen += 1;
    if (shift.hadRecentInput) return;
    const gap = shift.startTime - this.sessionPrev;
    const span = shift.startTime - this.sessionStart;
    if (this.started && gap < 1000 && span < 5000) {
      this.sessionValue += shift.value;
    } else {
      this.sessionValue = shift.value;
      this.sessionStart = shift.startTime;
      this.started = true;
    }
    this.sessionPrev = shift.startTime;
    if (this.sessionValue > this.max) this.max = this.sessionValue;
  }

  /** Largest session-window sum observed, rounded as `computeCls` rounds. */
  get value(): number {
    return round3(this.max);
  }

  /** How many shifts have been fed in, including ones excluded for recent input. */
  get count(): number {
    return this.seen;
  }

  reset(): void {
    this.sessionValue = 0;
    this.sessionStart = 0;
    this.sessionPrev = 0;
    this.max = 0;
    this.started = false;
    this.seen = 0;
  }
}

export interface LongTaskEntry {
  readonly startTime: number;
  readonly duration: number;
}

/**
 * TBT (observed): sum over long tasks of (blocking portion − 50ms), counting
 * **only the load window** — tasks that start before `windowEnd`, clipped at it.
 *
 * The window matters more than the formula. TBT describes how blocked the main
 * thread was *while the page was loading*; an SPA keeps producing long tasks for
 * as long as it is open, so summing every task ever observed makes TBT grow
 * without bound and the score decay the longer the tab sits there. Two readings
 * of an unchanged page would then legitimately disagree, and the later one would
 * always look worse.
 */
export function computeTbt(longTasks: readonly LongTaskEntry[], windowEnd: number): number {
  let total = 0;
  for (const task of longTasks) {
    if (task.startTime >= windowEnd) continue;
    const blocking = Math.min(task.duration, windowEnd - task.startTime);
    total += Math.max(0, blocking - 50);
  }
  return Math.round(total);
}

/**
 * INP, following web-vitals' algorithm rather than approximating it.
 *
 * Two steps that both matter:
 *
 * 1. **Group by `interactionId`.** One interaction emits several event entries
 *    (pointerdown, pointerup, click); the interaction's latency is the longest of
 *    them, not the sum and not each one separately.
 * 2. **Take the high percentile, not the max.** INP is the ~98th percentile:
 *    index `min(9, floor(count / 50))` into the interactions sorted slowest-first.
 *    So it is the worst interaction for a short session, but from 50 interactions
 *    on it starts discarding outliers — one accidental 2s stall in a long session
 *    is not what the user experiences.
 *
 * Taking the plain maximum (as this did) only ever over-reports, and the longer
 * the session the worse the over-report gets. `accuracy.test.ts` diffs this
 * against the real library and fails on exactly that regression.
 *
 * One deliberate difference from web-vitals: it observes `event` entries with a
 * 40ms `durationThreshold`, so a session of only very fast interactions reports
 * no INP at all. PerfLens reports the longest one instead. Any value that low
 * scores 100 on the INP curve either way, so nothing about the score changes —
 * but reporting `null` would mark the run `provisional`, which would tell the
 * user "you haven't interacted yet" when they demonstrably have.
 */
export function computeInp(
  interactions: readonly InteractionEntry[],
  /**
   * Distinct interactions actually observed, when that is more than the number
   * passed in. The percentile index depends on the *total* count, so a caller
   * that retains only the slowest interactions (which is all the index can ever
   * reach — see below) must still report how many there were, or a long session
   * silently collapses back to reporting its maximum.
   */
  totalInteractionCount?: number,
): {
  value: number | null;
  count: number;
} {
  const worstPerInteraction = new Map<number, number>();
  for (const i of interactions) {
    if (i.interactionId <= 0) continue;
    const current = worstPerInteraction.get(i.interactionId);
    if (current === undefined || i.duration > current) {
      worstPerInteraction.set(i.interactionId, i.duration);
    }
  }

  const retained = worstPerInteraction.size;
  if (retained === 0) return { value: null, count: 0 };
  // Never below what we were handed: a caller that under-reports its own total
  // must not be able to push the index past the entries that exist.
  const count = Math.max(retained, totalInteractionCount ?? retained);

  const slowestFirst = [...worstPerInteraction.values()].sort((a, b) => b - a);
  const index = Math.min(slowestFirst.length - 1, Math.min(9, Math.floor(count / 50)));
  return { value: Math.round(slowestFirst[index] as number), count };
}

/**
 * Interactions worth retaining to compute INP exactly.
 *
 * The percentile index is `min(9, floor(count / 50))`, so it can never reach past
 * the tenth-slowest interaction however long the session runs. Keeping more than
 * that changes no result — web-vitals caps at the same number for the same
 * reason.
 */
export const MAX_INTERACTIONS_TO_CONSIDER = 10;

export function computeTtfb(nav: NavLike | null): number | null {
  return nav ? round0(Math.max(0, nav.responseStart - activationOffset(nav))) : null;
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
