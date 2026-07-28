import type { CategoryCheck, CategoryScore, ResourceAnalysis } from '../shared/types';
import type { EnvHints, HeadSignals } from '../shared/messages';
import { gradeFor } from '../shared/thresholds';

/**
 * Best Practices and SEO (basic) category scoring (PRD §8.4). Each is a set of
 * binary checks; the score is the pass rate over the checks we can actually
 * verify. A check we cannot verify is `unknown` and excluded from the
 * denominator — never silently counted as a pass. Header-dependent checks are
 * `unknown` in the popup and resolved in the DevTools panel (F4 AC). No
 * composite site grade is ever produced (R-S1).
 */

export interface CategoryInput {
  readonly https: boolean;
  readonly resources: ResourceAnalysis;
  readonly head: HeadSignals;
  /** MAIN-world probe output — uncaught JS errors and deprecation reports. */
  readonly env?: EnvHints;
  /** Response-header facts from the panel HAR; absent in the popup. */
  readonly headers?: HeaderFacts;
}

export interface HeaderFacts {
  readonly compressionPresent: boolean;
  readonly cacheHeadersPresent: boolean;
}

export interface CategoryResult {
  readonly category: CategoryScore;
  readonly checks: readonly CategoryCheck[];
}

/** The 12 fixed Best Practices checks (PRD §8.4). */
export function bestPracticesCategory(input: CategoryInput): CategoryResult {
  const blocking = totalBlocking(input.resources);
  const legacyImages = input.resources.issues.some((i) => i.kind === 'legacy-image-format');
  const redirects = input.resources.issues.some((i) => i.kind === 'redirect-chain');
  const weightMb = input.resources.pageWeightBytes / (1024 * 1024);
  const head = input.head;
  const env = input.env;

  const checks: CategoryCheck[] = [
    check('https', 'Served over HTTPS', input.https),
    check('no-render-blocking', 'No render-blocking resources in <head>', blocking === 0,
      blocking > 0 ? `${blocking} blocking resource(s)` : undefined),
    check('modern-images', 'Images use modern formats', !legacyImages,
      legacyImages ? 'Legacy JPEG/PNG where WebP/AVIF would help' : undefined),
    check('sized-images', 'Images have explicit dimensions',
      head.imagesMissingDimensions === 0,
      head.imagesMissingDimensions > 0
        ? `${head.imagesMissingDimensions} image(s) missing width/height`
        : undefined),
    check('aspect-ratio', 'Images keep their intrinsic aspect ratio',
      head.imagesWrongAspect === 0,
      head.imagesWrongAspect > 0
        ? `${head.imagesWrongAspect} image(s) rendered more than 10% off their intrinsic ratio`
        : undefined),
    check('lazy-below-fold', 'Below-the-fold images are lazy-loaded',
      head.imagesBelowFoldNotLazy === 0,
      head.imagesBelowFoldNotLazy > 0
        ? `${head.imagesBelowFoldNotLazy} image(s) below the fold without loading="lazy"`
        : undefined),
    check('no-redirects', 'No redirect chains', !redirects),
    check('reasonable-weight', 'Page weight under 3 MB', weightMb < 3,
      `${weightMb.toFixed(1)} MB${input.resources.pageWeightLowerBound ? '+ (cross-origin hidden)' : ''}`),
    probeCheck('no-js-errors', 'No uncaught JavaScript errors', env,
      env ? env.jsErrors === 0 : undefined,
      env && env.jsErrors > 0 ? `${env.jsErrors} uncaught error(s) or rejection(s)` : undefined),
    probeCheck('no-deprecated-apis', 'No deprecated APIs reported', env,
      env ? env.deprecations.length === 0 : undefined,
      env && env.deprecations.length > 0 ? env.deprecations.slice(0, 3).join(' · ') : undefined),
    headerCheck('compression', 'Text assets are compressed', input.headers?.compressionPresent),
    headerCheck('cache-headers', 'Static assets set Cache-Control', input.headers?.cacheHeadersPresent),
  ];

  return { category: scoreFrom('best-practices', checks, 'medium'), checks };
}

export function seoCategory(head: HeadSignals): CategoryResult {
  const checks: CategoryCheck[] = [
    check('title', 'Has a <title>', head.hasTitle),
    check('meta-description', 'Has a meta description', head.hasMetaDescription),
    check('lang', 'Has a lang attribute', head.hasLangAttr),
    check('viewport', 'Has a viewport meta tag', head.hasViewportMeta),
  ];
  // SEO here is deliberately shallow — labelled "basic", low confidence.
  return { category: scoreFrom('seo', checks, 'low'), checks };
}

function scoreFrom(
  category: CategoryScore['category'],
  checks: readonly CategoryCheck[],
  confidence: CategoryScore['confidence'],
): CategoryScore {
  const known = checks.filter((c) => c.status !== 'unknown');
  if (known.length === 0) {
    return { category, score: null, confidence, grade: null };
  }
  const passed = known.filter((c) => c.status === 'pass').length;
  const score = Math.round((passed / known.length) * 100);
  return { category, score, confidence, grade: gradeFor(score) };
}

function check(id: string, label: string, pass: boolean, detail?: string): CategoryCheck {
  return detail === undefined
    ? { id, label, status: pass ? 'pass' : 'fail' }
    : { id, label, status: pass ? 'pass' : 'fail', detail };
}

function headerCheck(id: string, label: string, pass: boolean | undefined): CategoryCheck {
  if (pass === undefined) {
    return { id, label, status: 'unknown', detail: 'Open the DevTools panel for header analysis' };
  }
  return { id, label, status: pass ? 'pass' : 'fail' };
}

/** A check that depends on the MAIN-world probe having reported at least once. */
function probeCheck(
  id: string,
  label: string,
  env: EnvHints | undefined,
  pass: boolean | undefined,
  detail?: string,
): CategoryCheck {
  if (!env?.probed || pass === undefined) {
    return { id, label, status: 'unknown', detail: 'The page probe has not reported yet' };
  }
  return detail === undefined
    ? { id, label, status: pass ? 'pass' : 'fail' }
    : { id, label, status: pass ? 'pass' : 'fail', detail };
}

function totalBlocking(a: ResourceAnalysis): number {
  return a.rollups.reduce((s, r) => s + r.blockingCount, 0);
}
