/**
 * Metric attribution — breaking each Web Vital into the parts that caused it.
 *
 * A number on its own ends the investigation at "LCP is 4.1s, now what?".
 * Attribution answers the next question without a trace:
 *
 *  - **LCP** splits into time-to-first-byte, the delay before the LCP resource was
 *    even requested, how long it took to download, and the render delay after it
 *    arrived. Those four have completely different fixes — a slow server, a late
 *    discovery, a fat image, and a blocked main thread — and the raw total cannot
 *    distinguish them.
 *  - **INP** splits into input delay (the main thread was already busy), processing
 *    (your handler is slow), and presentation delay (the next frame was expensive).
 *  - **CLS** names the elements that actually moved.
 *
 * These follow the `web-vitals/attribution` definitions exactly so the accuracy
 * gate can diff them against the library rather than trusting this file.
 */

/** The four phases of LCP, in ms, summing to LCP itself. */
export interface LcpSubparts {
  /** Server response time — nothing can paint before this. */
  readonly timeToFirstByte: number;
  /** Between the response arriving and the LCP resource being requested. */
  readonly resourceLoadDelay: number;
  /** How long the LCP resource itself took to download. */
  readonly resourceLoadDuration: number;
  /** Between the resource arriving and the element actually painting. */
  readonly elementRenderDelay: number;
}

/** The three phases of an interaction, in ms, summing to INP. */
export interface InpPhases {
  /** The main thread was busy before the handler could start. */
  readonly inputDelay: number;
  /** The event handlers themselves. */
  readonly processingDuration: number;
  /** Between the handlers finishing and the next frame being presented. */
  readonly presentationDelay: number;
}

/** One element that moved, from a layout-shift entry's `sources`. */
export interface ShiftSource {
  readonly selector: string;
  readonly label: string;
  /** Fraction of the viewport this shift moved, for ranking. */
  readonly value: number;
}

/** Minimal shape of the resource-timing entry for the LCP resource. */
export interface LcpResourceLike {
  readonly requestStart?: number;
  readonly startTime: number;
  readonly responseEnd: number;
}

/**
 * Split LCP into its four phases.
 *
 * Every boundary is clamped forward with `Math.max` rather than trusted: the
 * timings come from different clocks' worth of rounding and from cross-origin
 * resources that report zeroes, and a negative phase would render as a nonsense
 * bar. Clamping keeps the four parts summing to LCP, which is the one property
 * that makes the breakdown readable.
 */
export function computeLcpSubparts(
  lcpTime: number,
  ttfb: number,
  resource: LcpResourceLike | null,
  activationStart = 0,
): LcpSubparts {
  const start = Math.max(0, ttfb);
  // A cross-origin resource without Timing-Allow-Origin reports 0 for
  // requestStart; falling back to startTime is what web-vitals does, and both
  // collapse to `start` when neither is visible.
  const requestStart = resource
    ? Math.max(start, (resource.requestStart || resource.startTime) - activationStart)
    : start;
  const responseEnd = resource
    ? Math.max(requestStart, resource.responseEnd - activationStart)
    : requestStart;
  const renderTime = Math.max(responseEnd, lcpTime);

  return {
    timeToFirstByte: Math.round(start),
    resourceLoadDelay: Math.round(requestStart - start),
    resourceLoadDuration: Math.round(responseEnd - requestStart),
    elementRenderDelay: Math.round(renderTime - responseEnd),
  };
}

/** Minimal shape of the event-timing entry a single interaction reports. */
export interface InteractionTimingLike {
  readonly startTime: number;
  readonly duration: number;
  readonly processingStart: number;
  readonly processingEnd: number;
}

/**
 * Split an interaction into input delay, processing, and presentation delay.
 *
 * Which phase dominates decides what to fix, and they are usually mistaken for
 * each other: a slow INP is blamed on the click handler when most of it is input
 * delay from unrelated work already running.
 */
export function computeInpPhases(entry: InteractionTimingLike): InpPhases {
  const inputDelay = Math.max(0, entry.processingStart - entry.startTime);
  const processing = Math.max(0, entry.processingEnd - entry.processingStart);
  const presentation = Math.max(
    0,
    entry.startTime + entry.duration - entry.processingEnd,
  );
  return {
    inputDelay: Math.round(inputDelay),
    processingDuration: Math.round(processing),
    presentationDelay: Math.round(presentation),
  };
}

/**
 * Rank shift sources worst-first and keep the top few.
 *
 * The same element usually shifts repeatedly — a late-loading banner pushes the
 * page down on every render — so contributions are summed per element rather
 * than listed per occurrence, which would fill the list with one culprit and hide
 * the others.
 */
export function rankShiftSources(
  sources: readonly ShiftSource[],
  limit = 3,
): readonly ShiftSource[] {
  const bySelector = new Map<string, ShiftSource>();
  for (const source of sources) {
    const existing = bySelector.get(source.selector);
    bySelector.set(
      source.selector,
      existing
        ? { ...existing, value: existing.value + source.value }
        : source,
    );
  }
  return [...bySelector.values()]
    .map((s) => ({ ...s, value: Math.round(s.value * 10000) / 10000 }))
    .sort((a, b) => b.value - a.value || a.selector.localeCompare(b.selector))
    .slice(0, limit);
}

/** Which LCP phase to fix first, and what fixing it means. */
export function dominantLcpPhase(parts: LcpSubparts): {
  readonly phase: keyof LcpSubparts;
  readonly ms: number;
  readonly advice: string;
} {
  const entries: [keyof LcpSubparts, number][] = [
    ['timeToFirstByte', parts.timeToFirstByte],
    ['resourceLoadDelay', parts.resourceLoadDelay],
    ['resourceLoadDuration', parts.resourceLoadDuration],
    ['elementRenderDelay', parts.elementRenderDelay],
  ];
  entries.sort((a, b) => b[1] - a[1]);
  const [phase, ms] = entries[0] as [keyof LcpSubparts, number];
  return { phase, ms, advice: LCP_ADVICE[phase] };
}

const LCP_ADVICE: Record<keyof LcpSubparts, string> = {
  timeToFirstByte:
    'The server is slow to respond. Nothing on the page can paint sooner than this, so front-end work will not help until it improves.',
  resourceLoadDelay:
    'The LCP resource is discovered late — it is probably referenced from CSS or injected by script. Preload it, or put it in the initial HTML.',
  resourceLoadDuration:
    'The LCP resource itself is slow to download. Compress it, serve a modern format, or size it for the viewport.',
  elementRenderDelay:
    'The resource arrived but the element could not paint — usually the main thread is blocked, or the element waits on a font or hydration.',
};
