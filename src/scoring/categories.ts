import type { CategoryCheck, CategoryScore, ResourceAnalysis } from '../shared/types';
import type { EnvHints, HeadSignals } from '../shared/messages';
import { gradeFor } from '../shared/thresholds';

/**
 * Best Practices and SEO (basic) category scoring (PRD §8.4). Each is a set of
 * binary checks; the score is the pass rate over the checks we can actually
 * verify. A check we cannot verify is `unknown` and excluded from the
 * denominator — never silently counted as a pass. Header-dependent checks are
 * `unknown` until something can see response headers (F4 AC). No
 * composite site grade is ever produced (R-S1).
 */

/** Why a check or column is empty. Extensions see response headers only from DevTools. */
export const NEEDS_HEADERS = 'Needs response headers. Open the PerfLens panel in DevTools and reload the page.';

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
  /** Security response headers, all panel-only (F4). Absent = not observed. */
  readonly hsts?: boolean;
  readonly noSniff?: boolean;
  readonly frameProtection?: boolean;
  readonly referrerPolicy?: boolean;
  readonly csp?: boolean;
  /** CSP allows `unsafe-inline`/`unsafe-eval`, which defeats most of its purpose. */
  readonly cspUnsafe?: boolean;
  /** Every Set-Cookie carries Secure, HttpOnly and SameSite. */
  readonly cookiesHardened?: boolean;
  /** A header advertises server or framework version — free recon for an attacker. */
  readonly versionLeak?: boolean;
  /** The document sends `Cache-Control: no-store`, which disables the bfcache. */
  readonly noStore?: boolean;
}

/** Above this many requests, connection overhead dominates on a slow link. */
const REQUEST_BUDGET = 80;
/** Above this many elements a page pays measurable style and layout cost. */
const DOM_ELEMENT_BUDGET = 1500;
/** Deep nesting multiplies the cost of every style recalculation. */
const DOM_DEPTH_BUDGET = 32;
/** Search engines truncate beyond roughly this, and reward being under it. */
const TITLE_MAX = 60;
const TITLE_MIN = 10;
const DESCRIPTION_MAX = 160;
const DESCRIPTION_MIN = 50;

export interface CategoryResult {
  readonly category: CategoryScore;
  readonly checks: readonly CategoryCheck[];
}

/** The fixed Best Practices checks (PRD §8.4). */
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
      // A probe that attached late missed the page's start, so silence proves nothing.
      env && !(env.attachedLate && env.jsErrors === 0) ? env.jsErrors === 0 : undefined,
      env && env.jsErrors > 0 ? `${env.jsErrors} uncaught error(s) or rejection(s)` : undefined),
    probeCheck('no-deprecated-apis', 'No deprecated APIs reported', env,
      env ? env.deprecations.length === 0 : undefined,
      env && env.deprecations.length > 0 ? env.deprecations.slice(0, 3).join(' · ') : undefined),
    headerCheck('compression', 'Text assets are compressed', input.headers?.compressionPresent),
    headerCheck('cache-headers', 'Static assets set Cache-Control', input.headers?.cacheHeadersPresent),

    /* ---- markup and DOM (schema v3) ---- */
    check('charset', 'Declares a character encoding', head.hasCharset,
      head.hasCharset ? undefined : 'No <meta charset> — the parser has to guess, and may restart'),
    check('no-blocking-head-scripts', 'No synchronous scripts in <head>',
      head.blockingHeadScripts === 0,
      head.blockingHeadScripts > 0
        ? `${head.blockingHeadScripts} script(s) without defer or async block parsing`
        : undefined),
    check('dom-size', `Under ${DOM_ELEMENT_BUDGET} DOM elements`,
      head.domElements <= DOM_ELEMENT_BUDGET,
      `${head.domElements} element(s)`),
    check('dom-depth', `DOM nested no deeper than ${DOM_DEPTH_BUDGET}`,
      head.domDepth <= DOM_DEPTH_BUDGET,
      `${head.domDepth} level(s) deep`),

    /* ---- security and correctness (schema v3) ---- */
    check('no-mixed-content', 'No insecure subresources', head.mixedContentCount === 0,
      head.mixedContentCount > 0
        ? `${head.mixedContentCount} resource(s) loaded over plain http`
        : undefined),
    check('safe-blank-links', 'External links set rel="noopener"',
      head.unsafeBlankLinks === 0,
      head.unsafeBlankLinks > 0
        ? `${head.unsafeBlankLinks} target="_blank" link(s) without noopener/noreferrer`
        : undefined),
    check('no-javascript-links', 'No javascript: links', head.javascriptLinks === 0,
      head.javascriptLinks > 0 ? `${head.javascriptLinks} javascript: href(s)` : undefined),
    check('allows-zoom', 'Pinch-zoom is not disabled', !head.blocksZoom,
      head.blocksZoom ? 'The viewport meta blocks zooming, which locks out low-vision users' : undefined),

    /* ---- security response headers: panel-only (F4) ---- */
    headerCheck('hsts', 'Sends Strict-Transport-Security', input.headers?.hsts),
    headerCheck('no-sniff', 'Sends X-Content-Type-Options: nosniff', input.headers?.noSniff),
    headerCheck('frame-protection', 'Protects against framing', input.headers?.frameProtection),
    headerCheck('referrer-policy', 'Sends a Referrer-Policy', input.headers?.referrerPolicy),
    headerCheck('csp', 'Sends a Content-Security-Policy', input.headers?.csp),
    headerCheck('csp-strict', 'CSP does not allow unsafe-inline or unsafe-eval',
      input.headers?.cspUnsafe === undefined ? undefined : !input.headers.cspUnsafe),
    headerCheck('cookie-flags', 'Cookies set Secure, HttpOnly and SameSite',
      input.headers?.cookiesHardened),
    headerCheck('no-version-leak', 'Headers do not advertise server versions',
      input.headers?.versionLeak === undefined ? undefined : !input.headers.versionLeak),
    headerCheck('bfcache-eligible', 'Does not disable the back/forward cache',
      input.headers?.noStore === undefined ? undefined : !input.headers.noStore),

    /* ---- delivery and budgets (schema v3) ---- */
    check('modern-protocol', 'Own resources served over HTTP/2 or HTTP/3',
      head.legacyProtocolCount === 0,
      head.legacyProtocolCount > 0
        ? `${head.legacyProtocolCount} same-origin resource(s) still on HTTP/1.1`
        : undefined),
    check('request-count', `Under ${REQUEST_BUDGET} requests`,
      head.requestCount <= REQUEST_BUDGET, `${head.requestCount} request(s)`),
    check('third-party-hints', 'Third-party origins are preconnected',
      head.unhintedThirdPartyOrigins === 0,
      head.unhintedThirdPartyOrigins > 0
        ? `${head.unhintedThirdPartyOrigins} of ${head.thirdPartyOrigins} third-party origin(s) without preconnect or dns-prefetch`
        : undefined),
    check('font-display', 'Web fonts set font-display',
      head.fontsWithoutDisplay === 0,
      head.fontsWithoutDisplay > 0
        ? `${head.fontsWithoutDisplay} @font-face rule(s) without font-display — text can stay invisible for up to 3s`
        : undefined),
    check('preload-lcp-image', 'The LCP image is preloaded', !head.lcpImageNotPreloaded,
      head.lcpImageNotPreloaded
        ? 'The largest paint is an image the browser had to discover before it could start fetching'
        : undefined),

    /* ---- correctness (schema v3) ---- */
    check('secure-form-actions', 'Forms submit over HTTPS', head.insecureFormActions === 0,
      head.insecureFormActions > 0
        ? `${head.insecureFormActions} form(s) post to a plain http:// URL`
        : undefined),
    check('unique-ids', 'No duplicate element ids', head.duplicateIds === 0,
      head.duplicateIds > 0
        ? `${head.duplicateIds} duplicate id(s) — breaks label/aria references and getElementById`
        : undefined),
    check('utf8', 'Encoding is UTF-8', !head.nonUtf8Charset),
    check('viewport-width', 'Viewport sets width=device-width', !head.viewportMissingWidth,
      head.viewportMissingWidth ? 'Without it the page renders at desktop width on phones' : undefined),
  ];

  return { category: scoreFrom('best-practices', checks, 'medium'), checks };
}

/**
 * SEO checks. Still labelled "basic" and still low-confidence: everything here is
 * verifiable from the rendered document, which is a real but narrow slice of SEO —
 * it says nothing about content quality, links, crawl budget or index status.
 */
export function seoCategory(head: HeadSignals): CategoryResult {
  const checks: CategoryCheck[] = [
    check('title', 'Has a <title>', head.hasTitle),
    check('title-length', `Title is ${TITLE_MIN}–${TITLE_MAX} characters`,
      head.titleLength >= TITLE_MIN && head.titleLength <= TITLE_MAX,
      `${head.titleLength} character(s)`),
    check('meta-description', 'Has a meta description', head.hasMetaDescription),
    check('description-length', `Description is ${DESCRIPTION_MIN}–${DESCRIPTION_MAX} characters`,
      head.descriptionLength >= DESCRIPTION_MIN && head.descriptionLength <= DESCRIPTION_MAX,
      head.hasMetaDescription ? `${head.descriptionLength} character(s)` : 'no description'),
    check('lang', 'Has a lang attribute', head.hasLangAttr),
    check('lang-valid', 'The lang attribute is a valid language tag', !head.invalidLang,
      head.invalidLang ? 'Not a BCP-47 tag, so it is ignored' : undefined),
    check('viewport', 'Has a viewport meta tag', head.hasViewportMeta),
    check('canonical', 'Declares a canonical URL', head.hasCanonical,
      head.hasCanonical ? undefined : 'No <link rel="canonical"> — duplicate URLs may compete'),
    check('single-h1', 'Has exactly one <h1>', head.h1Count === 1, `${head.h1Count} found`),
    // `noindex` is a valid deliberate choice, so it is stated as a fact about the
    // page rather than scolded — but it is the single most consequential SEO
    // signal on the page and must be visible.
    check('indexable', 'Not excluded from search results', !head.noindex,
      head.noindex ? 'This page sends robots: noindex — intentional on staging, fatal in production' : undefined),
    check('structured-data', 'Has structured data', head.hasStructuredData,
      head.hasStructuredData ? undefined : 'No JSON-LD or microdata found'),
    // A block that does not parse looks like working structured data until
    // something tries to read it. Search engines just ignore it silently.
    check('structured-data-valid', 'Structured data parses and is typed',
      head.invalidStructuredData === 0,
      head.invalidStructuredData > 0
        ? `${head.invalidStructuredData} JSON-LD block(s) are malformed or have no @type`
        : undefined),
    check('open-graph', 'Has Open Graph title and image', head.hasOpenGraph,
      head.hasOpenGraph ? undefined : 'Shared links will not preview well'),
    check('favicon', 'Has a favicon', head.hasFavicon),
    check('image-alt', 'Images have alt text', head.imagesMissingAlt === 0,
      head.imagesMissingAlt > 0
        ? `${head.imagesMissingAlt} image(s) without an alt attribute`
        : undefined),
  ];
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
    return { id, label, status: 'unknown', detail: NEEDS_HEADERS };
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
