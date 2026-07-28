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
};

export function env(over: Partial<EnvHints> = {}): EnvHints {
  return { ...EMPTY_ENV, ...over };
}

export function head(over: Partial<HeadSignals> = {}): HeadSignals {
  return { ...CLEAN_HEAD, ...over };
}

/** A complete, healthy, fully-loaded hard-navigation snapshot. */
export const HEALTHY_SNAPSHOT: CollectorSnapshot = {
  url: 'https://acme.com/', title: 'Acme', origin: 'https://acme.com',
  lcp: 2.4, fcp: 1.4, cls: 0.03, inp: 150, ttfb: 300, tbt: 120,
  navTiming: {
    dns: 12, tcp: 30, tls: 40, request: 120, response: 80,
    domInteractive: 900, domComplete: 1800, load: 2100,
  },
  interacted: true, partial: false, softNav: false, lcpElement: null,
  deviceCores: 8, deviceMemoryGb: 16, network: 'wifi',
  resources: [], longTasks: [], env: EMPTY_ENV,
  loaded: true, https: true, headSignals: CLEAN_HEAD,
};

export function snapshot(over: Partial<CollectorSnapshot> = {}): CollectorSnapshot {
  return { ...HEALTHY_SNAPSHOT, ...over };
}
