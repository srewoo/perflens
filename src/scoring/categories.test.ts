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

  it('scores 50 when half the checks fail', () => {
    const { category } = seoCategory({ ...cleanHead, hasMetaDescription: false, hasViewportMeta: false });
    expect(category.score).toBe(50);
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

  it('runs the 12 checks the PRD specifies (§8.4)', () => {
    const { checks } = bestPracticesCategory({
      https: true, resources: analyzeResources([]), head: cleanHead,
    });
    expect(checks).toHaveLength(12);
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
