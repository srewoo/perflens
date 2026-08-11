/**
 * Performance-entry shapes missing from the TypeScript DOM library.
 *
 * Each of these is a real, shipped API that `lib.dom.d.ts` does not yet describe
 * (or describes without the fields that carry the attribution data). They are
 * declared structurally and applied at the observer boundary rather than with
 * `any`, so the collector still type-checks the fields it reads.
 *
 * When a TypeScript release adds one of these for real, delete it here — a
 * duplicate declaration will not error, so nothing forces the cleanup.
 */

export interface LayoutShift extends PerformanceEntry {
  readonly value: number;
  readonly hadRecentInput: boolean;
  /** The nodes that moved — the whole basis of CLS attribution. */
  readonly sources?: readonly { readonly node?: Node | null }[];
}
/** PerformanceEventTiming + interactionId (not in all TS DOM libs yet). */
export interface InteractionTiming extends PerformanceEntry {
  readonly interactionId?: number;
  readonly duration: number;
  readonly processingStart: number;
  readonly processingEnd: number;
}
/** LCP entry carries the element and resource that painted (not in all TS DOM libs). */
export interface LargestContentfulPaint extends PerformanceEntry {
  readonly element?: Element | null;
  /** Resource URL for an image LCP; empty string for a text LCP. */
  readonly url?: string;
}
export interface NavigatorWithConnection extends Navigator {
  connection?: { type?: string; effectiveType?: string };
}
export interface NavigatorWithMemory extends Navigator {
  deviceMemory?: number;
}
export interface ResourceTimingWithBlocking extends PerformanceResourceTiming {
  readonly renderBlockingStatus?: string;
}
/** LoAF entry + script attribution (not in all TS DOM libs yet). */
export interface LongAnimationFrameTiming extends PerformanceEntry {
  readonly blockingDuration?: number;
  readonly scripts?: readonly {
    readonly sourceURL?: string;
    readonly duration?: number;
    readonly invoker?: string;
  }[];
}
