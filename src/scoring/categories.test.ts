import { describe, it, expect } from 'vitest';
import { bestPracticesCategory, seoCategory } from './categories';
import { analyzeResources } from './resources';
import { env, head } from '../test/fixtures';

const cleanHead = head({ imageCount: 3 });

describe('seoCategory', () => {
  it('scores 100 when all four basic checks pass', () => {
    const { category } = seoCategory(cleanHead);
    expect(category.score).toBe(100);
    expect(category.confidence).toBe('low');
  });

  it('scores the pass rate over its checks', () => {
    const all = seoCategory(cleanHead);
    expect(all.category.score).toBe(100);

    // Two failures out of the full set, expressed as a rate rather than a
    // hard-coded number so adding a check does not silently change the meaning.
    const { category, checks } = seoCategory({
      ...cleanHead, hasMetaDescription: false, hasViewportMeta: false,
    });
    const failed = checks.filter((c) => c.status === 'fail').length;
    expect(category.score).toBe(Math.round(((checks.length - failed) / checks.length) * 100));
    expect(category.score).toBeLessThan(100);
  });

  it('flags structured data that is present but broken', () => {
    // A malformed JSON-LD block looks like working structured data until
    // something parses it. Search engines just ignore it silently.
    const { checks } = seoCategory({ ...cleanHead, invalidStructuredData: 2 });
    expect(checks.find((c) => c.id === 'structured-data')?.status).toBe('pass');
    expect(checks.find((c) => c.id === 'structured-data-valid')?.detail).toContain('malformed');
  });

  it('flags a lang attribute that is present but not a language tag', () => {
    const { checks } = seoCategory({ ...cleanHead, invalidLang: true });
    expect(checks.find((c) => c.id === 'lang')?.status).toBe('pass');
    expect(checks.find((c) => c.id === 'lang-valid')?.status).toBe('fail');
  });

  it('checks the signals that actually decide whether a page is indexed', () => {
    const { checks } = seoCategory({ ...cleanHead, noindex: true, hasCanonical: false, h1Count: 0 });
    expect(checks.find((c) => c.id === 'indexable')?.status).toBe('fail');
    expect(checks.find((c) => c.id === 'indexable')?.detail).toContain('noindex');
    expect(checks.find((c) => c.id === 'canonical')?.status).toBe('fail');
    expect(checks.find((c) => c.id === 'single-h1')?.status).toBe('fail');
  });

  it('flags a title or description outside the length search engines use', () => {
    const short = seoCategory({ ...cleanHead, titleLength: 4, descriptionLength: 12 });
    expect(short.checks.find((c) => c.id === 'title-length')?.status).toBe('fail');
    expect(short.checks.find((c) => c.id === 'description-length')?.status).toBe('fail');

    const long = seoCategory({ ...cleanHead, titleLength: 140, descriptionLength: 400 });
    expect(long.checks.find((c) => c.id === 'title-length')?.status).toBe('fail');
    expect(long.checks.find((c) => c.id === 'description-length')?.status).toBe('fail');
  });

  it('stays labelled low-confidence however many checks it grows', () => {
    // Everything here is verifiable from the rendered document, which is a narrow
    // slice of SEO. More checks must not read as more authority.
    expect(seoCategory(cleanHead).category.confidence).toBe('low');
  });
});

describe('bestPracticesCategory', () => {
  it('marks header checks unknown in the popup (no HAR)', () => {
    const { checks } = bestPracticesCategory({
      https: true, resources: analyzeResources([]), head: cleanHead,
    });
    const compression = checks.find((c) => c.id === 'compression');
    expect(compression?.status).toBe('unknown');
  });

  it('resolves header checks when panel header facts are supplied', () => {
    const { checks, category } = bestPracticesCategory({
      https: true, resources: analyzeResources([]), head: cleanHead,
      headers: { compressionPresent: true, cacheHeadersPresent: false },
    });
    expect(checks.find((c) => c.id === 'compression')?.status).toBe('pass');
    expect(checks.find((c) => c.id === 'cache-headers')?.status).toBe('fail');
    expect(category.score).not.toBeNull();
  });

  it('fails the HTTPS check on an http page', () => {
    const { checks } = bestPracticesCategory({
      https: false, resources: analyzeResources([]), head: cleanHead,
    });
    expect(checks.find((c) => c.id === 'https')?.status).toBe('fail');
  });

  it('runs a broad fixed check set, with unique ids', () => {
    const { checks } = bestPracticesCategory({
      https: true, resources: analyzeResources([]), head: cleanHead,
    });
    expect(checks.length).toBeGreaterThanOrEqual(38);
    // A duplicated id would silently double-weight one check and break the
    // per-check evidence lookup in the UI.
    expect(new Set(checks.map((c) => c.id)).size).toBe(checks.length);
  });

  it('flags markup and DOM problems that cost real time', () => {
    const { checks } = bestPracticesCategory({
      https: true, resources: analyzeResources([]),
      head: { ...cleanHead, hasCharset: false, blockingHeadScripts: 3, domElements: 9000, domDepth: 60 },
    });
    expect(checks.find((c) => c.id === 'charset')?.status).toBe('fail');
    expect(checks.find((c) => c.id === 'no-blocking-head-scripts')?.detail).toContain('3 script(s)');
    expect(checks.find((c) => c.id === 'dom-size')?.status).toBe('fail');
    expect(checks.find((c) => c.id === 'dom-depth')?.status).toBe('fail');
  });

  it('flags mixed content, unsafe target=_blank links and blocked zoom', () => {
    const { checks } = bestPracticesCategory({
      https: true, resources: analyzeResources([]),
      head: {
        ...cleanHead, mixedContentCount: 2, unsafeBlankLinks: 5,
        javascriptLinks: 1, blocksZoom: true,
      },
    });
    expect(checks.find((c) => c.id === 'no-mixed-content')?.detail).toContain('plain http');
    expect(checks.find((c) => c.id === 'safe-blank-links')?.detail).toContain('5 target="_blank"');
    expect(checks.find((c) => c.id === 'no-javascript-links')?.status).toBe('fail');
    expect(checks.find((c) => c.id === 'allows-zoom')?.status).toBe('fail');
  });

  it('flags delivery and budget problems', () => {
    const { checks } = bestPracticesCategory({
      https: true, resources: analyzeResources([]),
      head: {
        ...cleanHead, legacyProtocolCount: 4, requestCount: 200,
        thirdPartyOrigins: 6, unhintedThirdPartyOrigins: 5,
        fontsWithoutDisplay: 2, lcpImageNotPreloaded: true,
      },
    });
    expect(checks.find((c) => c.id === 'modern-protocol')?.detail).toContain('HTTP/1.1');
    expect(checks.find((c) => c.id === 'request-count')?.status).toBe('fail');
    expect(checks.find((c) => c.id === 'third-party-hints')?.detail).toContain('5 of 6');
    expect(checks.find((c) => c.id === 'font-display')?.detail).toContain('invisible');
    expect(checks.find((c) => c.id === 'preload-lcp-image')?.status).toBe('fail');
  });

  it('flags correctness problems that break references and rendering', () => {
    const { checks } = bestPracticesCategory({
      https: true, resources: analyzeResources([]),
      head: {
        ...cleanHead, insecureFormActions: 1, duplicateIds: 3,
        nonUtf8Charset: true, viewportMissingWidth: true,
      },
    });
    expect(checks.find((c) => c.id === 'secure-form-actions')?.detail).toContain('plain http');
    expect(checks.find((c) => c.id === 'unique-ids')?.detail).toContain('3 duplicate');
    expect(checks.find((c) => c.id === 'utf8')?.status).toBe('fail');
    expect(checks.find((c) => c.id === 'viewport-width')?.detail).toContain('desktop width');
  });

  it('distinguishes a permissive CSP from having no CSP at all', () => {
    // A CSP with unsafe-inline gives up most of what it was added for, and
    // reporting only "has a CSP: pass" would hide that entirely.
    const { checks } = bestPracticesCategory({
      https: true, resources: analyzeResources([]), head: cleanHead,
      headers: {
        compressionPresent: true, cacheHeadersPresent: true,
        csp: true, cspUnsafe: true,
      },
    });
    expect(checks.find((c) => c.id === 'csp')?.status).toBe('pass');
    expect(checks.find((c) => c.id === 'csp-strict')?.status).toBe('fail');
  });

  it('flags unhardened cookies, version leaks and a bfcache-blocking header', () => {
    const { checks } = bestPracticesCategory({
      https: true, resources: analyzeResources([]), head: cleanHead,
      headers: {
        compressionPresent: true, cacheHeadersPresent: true,
        cookiesHardened: false, versionLeak: true, noStore: true,
      },
    });
    expect(checks.find((c) => c.id === 'cookie-flags')?.status).toBe('fail');
    expect(checks.find((c) => c.id === 'no-version-leak')?.status).toBe('fail');
    expect(checks.find((c) => c.id === 'bfcache-eligible')?.status).toBe('fail');
  });

  it('leaves the security headers unknown without a HAR, never failed', () => {
    // A popup cannot see response headers. Reporting five failures there would
    // tell the user their site is insecure on no evidence at all.
    const { checks } = bestPracticesCategory({
      https: true, resources: analyzeResources([]), head: cleanHead,
    });
    for (const id of [
      'hsts', 'no-sniff', 'frame-protection', 'referrer-policy', 'csp',
      'csp-strict', 'cookie-flags', 'no-version-leak', 'bfcache-eligible',
    ]) {
      expect(checks.find((c) => c.id === id)?.status).toBe('unknown');
    }
  });

  it('scores the security headers once the panel has seen the document', () => {
    const { checks } = bestPracticesCategory({
      https: true, resources: analyzeResources([]), head: cleanHead,
      headers: {
        compressionPresent: true, cacheHeadersPresent: true,
        hsts: true, noSniff: true, frameProtection: false, referrerPolicy: false, csp: true,
      },
    });
    expect(checks.find((c) => c.id === 'hsts')?.status).toBe('pass');
    expect(checks.find((c) => c.id === 'frame-protection')?.status).toBe('fail');
    expect(checks.find((c) => c.id === 'referrer-policy')?.status).toBe('fail');
  });

  it('reports uncaught JS errors and deprecations from the page probe', () => {
    const { checks } = bestPracticesCategory({
      https: true, resources: analyzeResources([]), head: cleanHead,
      env: env({ jsErrors: 2, deprecations: ['deprecation: SyncXHR'] }),
    });
    expect(checks.find((c) => c.id === 'no-js-errors')?.status).toBe('fail');
    expect(checks.find((c) => c.id === 'no-js-errors')?.detail).toContain('2 uncaught');
    expect(checks.find((c) => c.id === 'no-deprecated-apis')?.status).toBe('fail');
  });

  it('leaves probe-dependent checks unknown until the probe reports', () => {
    const { checks } = bestPracticesCategory({
      https: true, resources: analyzeResources([]), head: cleanHead,
      env: env({ probed: false }),
    });
    expect(checks.find((c) => c.id === 'no-js-errors')?.status).toBe('unknown');
  });

  it('fails the image-geometry checks from the collector head signals', () => {
    const { checks } = bestPracticesCategory({
      https: true, resources: analyzeResources([]),
      head: head({ imagesWrongAspect: 2, imagesBelowFoldNotLazy: 4 }),
    });
    expect(checks.find((c) => c.id === 'aspect-ratio')?.status).toBe('fail');
    expect(checks.find((c) => c.id === 'lazy-below-fold')?.detail).toContain('4 image(s)');
  });

  it('excludes unknown checks from the score instead of counting them as passes', () => {
    const withoutHeaders = bestPracticesCategory({
      https: true, resources: analyzeResources([]), head: cleanHead, env: env(),
    });
    const withFailingHeaders = bestPracticesCategory({
      https: true, resources: analyzeResources([]), head: cleanHead, env: env(),
      headers: { compressionPresent: false, cacheHeadersPresent: false },
    });
    expect(withoutHeaders.category.score).toBe(100);
    expect(withFailingHeaders.category.score).toBeLessThan(100);
  });
});
