import type { CollectorSnapshot, EnvHints, HeadSignals } from '../shared/messages';

/**
 * Shared test fixtures for the collector contract. One place to update when the
 * snapshot shape grows, so a new field can't quietly default to something
 * meaningless in six different test files.
 */

export const EMPTY_ENV: EnvHints = {
  frameworks: [], hmr: false, sourcemaps: false, devGlobals: [],
  jsErrors: 0, deprecations: [], probed: true,
};

export const CLEAN_HEAD: HeadSignals = {
  hasTitle: true, hasMetaDescription: true, hasLangAttr: true, hasViewportMeta: true,
  imageCount: 0, imagesMissingAlt: 0, imagesMissingDimensions: 0,
  imagesBelowFoldNotLazy: 0, belowFoldSamples: [],
  imagesRenderedMuchSmaller: 0, renderedSmallerSamples: [],
  imagesWrongAspect: 0,
  // A page that passes every check verifiable without response headers.
  hasCanonical: true, h1Count: 1, noindex: false, hasStructuredData: true,
  hasOpenGraph: true, hasFavicon: true, titleLength: 32, descriptionLength: 120,
  blocksZoom: false, unsafeBlankLinks: 0, javascriptLinks: 0,
  domElements: 400, domDepth: 12, hasCharset: true, blockingHeadScripts: 0,
  mixedContentCount: 0, hasServiceWorker: false,
  legacyProtocolCount: 0, requestCount: 24, thirdPartyOrigins: 2,
  unhintedThirdPartyOrigins: 0, insecureFormActions: 0, duplicateIds: 0,
  invalidLang: false, viewportMissingWidth: false, nonUtf8Charset: false,
  invalidStructuredData: 0, fontsWithoutDisplay: 0, lcpImageNotPreloaded: false,
};

export function env(over: Partial<EnvHints> = {}): EnvHints {
  return { ...EMPTY_ENV, ...over };
}

export function head(over: Partial<HeadSignals> = {}): HeadSignals {
  return { ...CLEAN_HEAD, ...over };
}

/** A complete, healthy, fully-loaded hard-navigation snapshot. */
export const HEALTHY_SNAPSHOT: CollectorSnapshot = {
  visitId: 'visit-1',
  url: 'https://acme.com/', title: 'Acme', origin: 'https://acme.com',
  lcp: 2.4, fcp: 1.4, cls: 0.03, inp: 150, ttfb: 300, tbt: 120,
  navTiming: {
    dns: 12, tcp: 30, tls: 40, request: 120, response: 80,
    domInteractive: 900, domComplete: 1800, load: 2100,
  },
  // A healthy page whose LCP was dominated by render delay, with a fast handler
  // and one element that moved slightly.
  attribution: {
    lcp: {
      timeToFirstByte: 300, resourceLoadDelay: 120,
      resourceLoadDuration: 400, elementRenderDelay: 1580,
    },
    inp: { inputDelay: 20, processingDuration: 90, presentationDelay: 40 },
    cls: [{ selector: '#banner', label: '<div> promo', value: 0.03 }],
  },
  interacted: true, partial: false, softNav: false, backgrounded: false,
  restoredFromCache: false, lcpElement: null,
  deviceCores: 8, deviceMemoryGb: 16, network: 'wifi',
  resources: [], longTasks: [], env: EMPTY_ENV,
  // A healthy page has LoAF support and nothing worth attributing.
  loaf: { sources: [], otherSources: null, totalBlockingMs: 0, frameCount: 0 },
  loaded: true, observedMs: 4200, https: true, headSignals: CLEAN_HEAD,
};

export function snapshot(over: Partial<CollectorSnapshot> = {}): CollectorSnapshot {
  return { ...HEALTHY_SNAPSHOT, ...over };
}
