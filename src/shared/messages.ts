import type { LcpElement, NavTiming } from './types';

/**
 * Messaging contract between the collector (content script) and the UI
 * surfaces (popup / panel). Kept tiny and serialisable.
 */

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
}

/** A long task (>50ms) with its timing, for the panel's Long-tasks view. */
export interface LongTaskEntry {
  readonly startTime: number;
  readonly duration: number;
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
  /** False when the MAIN-world probe never reported (checks stay `unknown`). */
  readonly probed: boolean;
}

/** Raw, un-scored data the collector holds for the current page. */
export interface CollectorSnapshot {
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
  /** At least one user interaction was recorded (gates INP / provisional). */
  readonly interacted: boolean;
  /** Collector was injected after navigation began (PRD F1 → `partial`). */
  readonly partial: boolean;
  /** Current document was reached via a History API soft navigation. */
  readonly softNav: boolean;
  /** The LCP element, when identifiable (PRD F1 highlight-on-hover). */
  readonly lcpElement: LcpElement | null;
  readonly deviceCores: number | null;
  readonly deviceMemoryGb: number | null;
  readonly network: '4g' | 'wifi' | 'ethernet' | 'unknown';
  readonly resources: readonly ResourceEntry[];
  readonly longTasks: readonly LongTaskEntry[];
  readonly env: EnvHints;
  /** Document reached load event (gates TBT and best-practices checks). */
  readonly loaded: boolean;
  /** Page is served over HTTPS. */
  readonly https: boolean;
  /** Head/meta signals for the SEO + best-practices checks (PRD §8.4). */
  readonly headSignals: HeadSignals;
}

/** Cheap DOM signals collected on snapshot, for SEO + best-practices checks. */
export interface HeadSignals {
  readonly hasTitle: boolean;
  readonly hasMetaDescription: boolean;
  readonly hasLangAttr: boolean;
  readonly hasViewportMeta: boolean;
  readonly imageCount: number;
  readonly imagesMissingAlt: number;
  readonly imagesMissingDimensions: number;
  /** Below the fold and not `loading="lazy"` / `decoding="async"` (PRD F4). */
  readonly imagesBelowFoldNotLazy: number;
  readonly belowFoldSamples: readonly string[];
  /** Rendered box < 50% of intrinsic size in both axes — over-sized download. */
  readonly imagesRenderedMuchSmaller: number;
  readonly renderedSmallerSamples: readonly string[];
  /** Rendered aspect ratio differs from intrinsic by > 10% (visible distortion). */
  readonly imagesWrongAspect: number;
}

export const GET_SNAPSHOT = { type: 'PERFLENS_GET_SNAPSHOT' } as const;

/** Outline nodes in the page (LCP element, a11y violation targets). */
export interface HighlightRequest {
  readonly type: 'PERFLENS_HIGHLIGHT';
  readonly selectors: readonly string[];
  readonly label: string;
}

/** Categories browsingData can clear per-origin (NOT the HTTP disk cache, F8). */
export const CLEARABLE_CATEGORIES = [
  'cookies', 'localStorage', 'indexedDB', 'cacheStorage', 'serviceWorkers', 'fileSystems',
] as const;
export type ClearCategory = (typeof CLEARABLE_CATEGORIES)[number];

export interface ClearResult {
  readonly perCategory: Readonly<Record<ClearCategory, boolean>>;
  readonly origin: string;
}

export type Request =
  | { readonly type: 'PERFLENS_GET_SNAPSHOT' }
  | HighlightRequest
  | { readonly type: 'PERFLENS_HIGHLIGHT_CLEAR' }
  | { readonly type: 'PERFLENS_CLEAR'; readonly origin: string }
  | { readonly type: 'PERFLENS_COLD_RUN'; readonly tabId: number; readonly origin: string }
  /**
   * Read the cold state of a tab *without* consuming it — the flag lives until
   * the tab navigates again, so a long-lived surface (DevTools panel, pop-out
   * window) still labels post-reload readings `cold`.
   */
  | { readonly type: 'PERFLENS_COLD_STATE'; readonly tabId: number };

export type Response =
  | { readonly type: 'PERFLENS_SNAPSHOT'; readonly snapshot: CollectorSnapshot }
  | { readonly type: 'PERFLENS_OK' }
  | { readonly type: 'PERFLENS_CLEARED'; readonly result: ClearResult }
  | { readonly type: 'PERFLENS_COLD_STARTED' }
  | {
      readonly type: 'PERFLENS_COLD_FLAG';
      readonly wasCold: boolean;
      /** The service worker already stored this cold run (auto-capture, F8). */
      readonly captured: boolean;
    };
