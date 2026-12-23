import type { LcpElement, NavTiming, NetworkKind } from './types';
import type { LoafSummary, TaskCause } from '../collector/attribution';
import type {
  InpPhases, LcpSubparts, ShiftSource,
} from '../collector/attribution-metrics';
import type { HeadSignals } from './head-signals';

/** What the collector measures, before any scoring. Plain data, serialisable. */

/** One resource, distilled from PerformanceResourceTiming (PRD F4). */
export interface ResourceEntry {
  readonly name: string;
  readonly initiatorType: string;
  /** 0 for cross-origin without Timing-Allow-Origin — treated as a blind spot. */
  readonly transferSize: number;
  readonly encodedBodySize: number;
  readonly decodedBodySize: number;
  readonly duration: number; // ms
  readonly startTime: number; // ms
  /** Chrome renderBlockingStatus === 'blocking'. */
  readonly renderBlocking: boolean;
  /** Different origin than the page. */
  readonly crossOrigin: boolean;
  /** redirectEnd - redirectStart > 0. */
  readonly redirected: boolean;
  /**
   * Where the bytes came from. `unknown` for a cross-origin resource without
   * Timing-Allow-Origin, whose sizes the browser zeroes — a zero there is not
   * evidence of a cache hit.
   */
  readonly delivery?: 'network' | 'cache' | 'unknown';
  /** Time to this resource's first byte, ms from its start. Null when hidden. */
  readonly ttfbMs?: number | null;
}

/** A long task (>50ms) with its timing, for the panel's Long-tasks view. */
export interface LongTaskEntry {
  readonly startTime: number;
  readonly duration: number;
  /** The script that ran during it. Null when Chrome named none. */
  readonly cause?: TaskCause | null;
}

/** Per-request response-header facts, from the DevTools network HAR (F4). */
export interface HeaderInfo {
  readonly compression: string | null; // content-encoding
  readonly cacheControl: string | null;
  readonly status: number | null;
  readonly mime: string | null;
  /**
   * Redirect hops that preceded this URL, counted from the HAR chain. Resource
   * Timing can only say "a redirect happened", so hop counts are panel-only
   * (PRD F4 — redirect chains ≥ 2 hops).
   */
  readonly redirectHops: number;
}

/** Framework / build hints from the MAIN-world probe (PRD F7). */
export interface EnvHints {
  readonly frameworks: readonly string[];
  readonly hmr: boolean;
  readonly sourcemaps: boolean;
  readonly devGlobals: readonly string[];
  /** Uncaught errors + unhandled rejections seen since the probe attached. */
  readonly jsErrors: number;
  /** Deprecation / intervention reports from ReportingObserver, de-duplicated. */
  readonly deprecations: readonly string[];
  /** The errors behind `jsErrors`, oldest first and capped. */
  readonly errors?: readonly PageError[];
  /**
   * The probe attached after the document finished parsing, so earlier errors
   * went unseen. A count of zero is then not evidence of an error-free page.
   */
  readonly attachedLate?: boolean;
  /** False when the MAIN-world probe never reported (checks stay `unknown`). */
  readonly probed: boolean;
}

/** One uncaught error, unhandled rejection or failed subresource. */
export interface PageError {
  readonly kind: 'error' | 'rejection' | 'resource';
  readonly message: string;
  /** Script or resource URL, empty when the browser withholds it. */
  readonly source: string;
  readonly line: number | null;
  /** Timeline position, ms from navigation start. */
  readonly atMs: number;
}

/** JS heap at the time of the reading. Chrome quantises these values. */
export interface MemorySample {
  readonly usedBytes: number;
  readonly totalBytes: number;
  readonly limitBytes: number;
}

/**
 * Whether paints could be measured for a route change.
 *
 * `waiting` covers two cases the browser does not distinguish: the paint has not
 * landed yet, or the route changed without a click or key press, for which Chrome
 * reports no paint at all.
 */
export type SoftPaintState = 'measured' | 'waiting' | 'unsupported';

/** Raw, un-scored data the collector holds for the current page. */
export interface CollectorSnapshot {
  /** The view being measured. Changes on every load, route change and restore. */
  readonly visitId: string;
  readonly url: string;
  readonly title: string;
  readonly origin: string;
  /** Metric raw values in their native units; null when not yet observed. */
  readonly lcp: number | null; // seconds
  readonly fcp: number | null; // seconds
  readonly cls: number | null; // unitless
  readonly inp: number | null; // ms
  readonly ttfb: number | null; // ms
  readonly tbt: number | null; // ms (observed)
  readonly navTiming: NavTiming;
  /**
   * Causal breakdown of each metric — which phase of LCP dominated, which phase of
   * the interaction, and which elements moved. Each part is null when the metric
   * itself is unmeasurable, never zero-filled.
   */
  readonly attribution: MetricAttribution;
  /** At least one user interaction was recorded (gates INP / provisional). */
  readonly interacted: boolean;
  /** Collector was injected after navigation began (PRD F1 → `partial`). */
  readonly partial: boolean;
  /** Current document was reached via a History API soft navigation. */
  readonly softNav: boolean;
  /** Set only when `softNav` is true. */
  readonly softPaint?: SoftPaintState;
  /**
   * A paint entry was discarded because the tab was hidden when it fired. A
   * background tab defers rendering while the timeline keeps running, so its
   * paint timings are meaningless rather than merely slow.
   */
  readonly backgrounded: boolean;
  /**
   * The page was restored from the back/forward cache, which produces no new
   * paint entries — there is no page load here to measure.
   */
  readonly restoredFromCache: boolean;
  /** The LCP element, when identifiable (PRD F1 highlight-on-hover). */
  readonly lcpElement: LcpElement | null;
  readonly deviceCores: number | null;
  readonly deviceMemoryGb: number | null;
  readonly network: NetworkKind;
  /** Null where the browser has no heap API. */
  readonly memory?: MemorySample | null;
  /** The document itself came from the HTTP cache. Null when not exposed. */
  readonly documentFromCache?: boolean | null;
  readonly resources: readonly ResourceEntry[];
  /** Chrome's buffer filled before PerfLens attached, so some requests are missing. */
  readonly resourcesTruncated?: boolean;
  readonly longTasks: readonly LongTaskEntry[];
  /**
   * Per-script main-thread attribution from Long Animation Frames. Null when the
   * browser has no LoAF support — distinct from "nothing was blocking".
   */
  readonly loaf: LoafSummary | null;
  readonly env: EnvHints;
  /** Document reached load event (gates TBT and best-practices checks). */
  readonly loaded: boolean;
  /**
   * How long the current measurement window has been open, in ms. CLS and INP
   * are cumulative over a real session, so two readings of an unchanged page
   * legitimately differ — this is what makes that difference explainable
   * instead of looking like noise.
   */
  readonly observedMs: number;
  /** Page is served over HTTPS. */
  readonly https: boolean;
  /** Head/meta signals for the SEO + best-practices checks (PRD §8.4). */
  readonly headSignals: HeadSignals;
}

/** Causal breakdown of the metrics — see `attribution-metrics.ts`. */
export interface MetricAttribution {
  readonly lcp: LcpSubparts | null;
  readonly inp: InpPhases | null;
  /** The element the INP interaction landed on. Absent on older stored runs. */
  readonly inpTarget?: LcpElement | null;
  readonly cls: readonly ShiftSource[];
}
