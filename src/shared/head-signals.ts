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
