import type { LcpElement, NavTiming } from './types';
import type { LoafSummary } from '../collector/attribution';
import type {
  InpPhases, LcpSubparts, ShiftSource,
} from '../collector/attribution-metrics';
import type { AttachFailure, ThrottleProfile } from '../background/throttle';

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
  readonly network: '4g' | 'wifi' | 'ethernet' | 'unknown';
  readonly resources: readonly ResourceEntry[];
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
  readonly cls: readonly ShiftSource[];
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

  /* ---- SEO signals (schema v3) ---- */
  /** `<link rel="canonical">` present. */
  readonly hasCanonical: boolean;
  /** Exactly one `<h1>` — zero or several both confuse document outline. */
  readonly h1Count: number;
  /** `<meta name="robots">` contains `noindex`. */
  readonly noindex: boolean;
  /** JSON-LD or microdata structured data present. */
  readonly hasStructuredData: boolean;
  /** `og:title` and `og:image` both present. */
  readonly hasOpenGraph: boolean;
  /** A favicon or apple-touch-icon link. */
  readonly hasFavicon: boolean;
  /** Length of `<title>` in characters, for the too-short/too-long check. */
  readonly titleLength: number;
  /** Length of the meta description in characters. */
  readonly descriptionLength: number;

  /* ---- Best-practices signals (schema v3) ---- */
  /** The viewport meta blocks pinch-zoom (`user-scalable=no` or `maximum-scale=1`). */
  readonly blocksZoom: boolean;
  /** `<a target="_blank">` without `rel="noopener"`/`noreferrer`. */
  readonly unsafeBlankLinks: number;
  /** `javascript:` hrefs, which break CSP and bypass normal navigation. */
  readonly javascriptLinks: number;
  /** Total element count — a proxy for DOM size. */
  readonly domElements: number;
  /** Deepest element nesting level. */
  readonly domDepth: number;
  /** `<meta charset>` declared. */
  readonly hasCharset: boolean;
  /** Synchronous `<script>` in `<head>` with neither `defer` nor `async`. */
  readonly blockingHeadScripts: number;
  /** http:// subresources on an https:// page — mixed content. */
  readonly mixedContentCount: number;
  /** A service worker is controlling this page. */
  readonly hasServiceWorker: boolean;

  /* ---- additional checks (schema v3) ---- */
  /** Same-origin subresources not served over HTTP/2 or HTTP/3. */
  readonly legacyProtocolCount: number;
  /** Total subresource requests, for the request-count budget. */
  readonly requestCount: number;
  /** Distinct third-party origins contacted. */
  readonly thirdPartyOrigins: number;
  /** Third-party origins with neither preconnect nor dns-prefetch. */
  readonly unhintedThirdPartyOrigins: number;
  /** `<form action="http://...">` on an https page — credentials in the clear. */
  readonly insecureFormActions: number;
  /** Duplicate `id` attributes, which break label/aria references and JS lookups. */
  readonly duplicateIds: number;
  /** `<html lang>` is present but not a plausible BCP-47 tag. */
  readonly invalidLang: boolean;
  /** The viewport meta omits `width=device-width`. */
  readonly viewportMissingWidth: boolean;
  /** The declared charset is something other than utf-8. */
  readonly nonUtf8Charset: boolean;
  /** A JSON-LD block that does not parse, or has no `@type`. */
  readonly invalidStructuredData: number;
  /** Same-origin `@font-face` rules without `font-display`. */
  readonly fontsWithoutDisplay: number;
  /** The LCP element is an image that was not preloaded. */
  readonly lcpImageNotPreloaded: boolean;
}

export const GET_SNAPSHOT = { type: 'PERFLENS_GET_SNAPSHOT' } as const;

/** Outline nodes in the page (LCP element, a11y violation targets). */
export interface HighlightRequest {
  readonly type: 'PERFLENS_HIGHLIGHT';
  readonly selectors: readonly string[];
  readonly label: string;
}

/**
 * Categories browsingData can clear per-origin (NOT the HTTP disk cache, F8).
 * Only the explicit, confirmed "Clear site data" action uses these — Cold Run
 * does not.
 */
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
  /**
   * Hard-reload the tab with the HTTP cache bypassed. Carries no origin: a Cold
   * Run never clears site data, so the user stays signed in (F8).
   *
   * `throttle` names a CPU/network profile to apply for the run. Omitted or
   * 'none' measures the machine as it is.
   */
  | {
      readonly type: 'PERFLENS_COLD_RUN';
      readonly tabId: number;
      readonly throttle?: ThrottleProfile;
    }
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
  | {
      readonly type: 'PERFLENS_COLD_STARTED';
      /** False when a throttled run was asked for and could not be set up. */
      readonly throttled: boolean;
      /** Why throttling could not be applied, when it could not. */
      readonly reason?: AttachFailure;
    }
  | {
      readonly type: 'PERFLENS_COLD_FLAG';
      readonly wasCold: boolean;
      /** The service worker already stored this cold run (auto-capture, F8). */
      readonly captured: boolean;
      /**
       * Throttling profile the cold reload ran under. The surface needs it so a
       * reading it takes itself records the same conditions the service worker's
       * auto-capture would have — otherwise two readings of one reload would
       * disagree about whether they were throttled, and the comparability gate
       * would refuse to compare a run with itself.
       */
      readonly throttle: ThrottleProfile;
    };

import { debugNote } from './debug';

/**
 * Typed send helpers — the single place Chrome's untyped messaging is narrowed.
 *
 * `chrome.tabs.sendMessage` and `chrome.runtime.sendMessage` are both declared as
 * returning `Promise<any>`, so every call site used to carry its own
 * `as Response` assertion. That put an unchecked cast in a dozen places and made
 * the `any` invisible to the linter; worse, an over-eager
 * `no-unnecessary-type-assertion` autofix can delete those casts (asserting *from*
 * `any` looks redundant to it) and silently reintroduce `any` throughout the
 * controller.
 *
 * Narrowing here instead means one audited boundary, and callers that discriminate
 * on `type` with real exhaustiveness. Both resolve to `undefined` rather than
 * throwing when nothing is listening — a restricted page, a tab that navigated,
 * or a service worker that was asleep are all ordinary, and every caller already
 * has to handle "no answer".
 */
export async function sendToTab(
  tabId: number,
  request: Request,
): Promise<Response | undefined> {
  try {
    return (await chrome.tabs.sendMessage(tabId, request)) as Response | undefined;
  } catch (error) {
    // No collector on this tab, or it went away mid-flight.
    debugNote(`tab message unanswered: ${request.type}`, error);
    return undefined;
  }
}

export async function sendToRuntime(request: Request): Promise<Response | undefined> {
  try {
    return (await chrome.runtime.sendMessage(request)) as Response | undefined;
  } catch (error) {
    debugNote(`runtime message unanswered: ${request.type}`, error);
    return undefined;
  }
}
