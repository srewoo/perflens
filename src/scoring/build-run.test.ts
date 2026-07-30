import { describe, it, expect } from 'vitest';
import { buildRun } from './build-run';
import type { CollectorSnapshot } from '../shared/messages';
import { SCHEMA_VERSION } from '../shared/types';
import { head, snapshot } from '../test/fixtures';

const base: CollectorSnapshot = snapshot({
  url: 'https://shop.acme.com/checkout',
  title: 'Checkout · Acme',
  origin: 'https://shop.acme.com',
  lcp: 3.9, fcp: 1.6, cls: 0.04, inp: 184, ttfb: 420, tbt: 340,
  headSignals: head({ imageCount: 4 }),
});

const opts = { id: 'test-id', timestamp: 1_700_000_000_000 };

describe('buildRun', () => {
  it('produces a fully-scored run from a complete snapshot', () => {
    const run = buildRun(base, opts);
    expect(run.schemaVersion).toBe(SCHEMA_VERSION);
    expect(run.score).toBeGreaterThan(0);
    expect(run.score).toBeLessThanOrEqual(100);
    expect(run.provisional).toBe(false);
    expect(run.metrics.LCP.band).toBe('needs-improvement');
    expect(run.metrics.INP.band).toBe('good');
    expect(run.metrics.TTFB.value).toBe(420);
  });

  it('marks provisional and tags it when no interaction was recorded', () => {
    const run = buildRun({ ...base, inp: null, interacted: false }, opts);
    expect(run.provisional).toBe(true);
    expect(run.tags).toContain('provisional');
    expect(run.metrics.INP.value).toBeNull();
    expect(run.metrics.INP.unavailableReason).toBe('no interaction yet');
  });

  it('tags partial and soft-nav runs, and sets nav type', () => {
    const run = buildRun({ ...base, partial: true, softNav: true }, opts);
    expect(run.tags).toContain('partial');
    expect(run.tags).toContain('soft-nav');
    expect(run.navType).toBe('soft');
  });

  it('blanks the paint metrics on a partial run, with the reason (F1 AC)', () => {
    const run = buildRun({ ...base, partial: true }, opts);
    expect(run.metrics.LCP.value).toBeNull();
    expect(run.metrics.FCP.value).toBeNull();
    expect(run.metrics.LCP.unavailableReason).toBe('extension loaded after navigation started');
    // …and they must not silently feed the score either.
    expect(run.score).not.toBe(buildRun(base, opts).score);
    // A score missing 40% of its weight is not a high-confidence score.
    expect(run.categories.find((c) => c.category === 'performance')?.confidence).toBe('medium');
  });

  it('blanks the paint metrics after a soft navigation', () => {
    const run = buildRun({ ...base, softNav: true }, opts);
    expect(run.metrics.LCP.value).toBeNull();
    expect(run.metrics.FCP.unavailableReason).toBe('not measurable after a route change');
    expect(run.lcpElement).toBeNull();
  });

  it('tags a still-loading run and drops its confidence', () => {
    const run = buildRun({ ...base, loaded: false, tbt: null }, opts);
    expect(run.tags).toContain('loading');
    const perf = run.categories.find((c) => c.category === 'performance');
    expect(perf?.confidence).toBe('low');
  });

  it('leaves non-performance categories unscored until their passes land', () => {
    const run = buildRun(base, opts);
    const a11y = run.categories.find((c) => c.category === 'accessibility');
    expect(a11y?.score).toBeNull();
    const perf = run.categories.find((c) => c.category === 'performance');
    expect(perf?.score).toBe(run.score);
  });

  it('keeps the evidence behind the check-based categories', () => {
    const run = buildRun(base, opts);
    expect(run.categoryChecks['best-practices'].length).toBeGreaterThanOrEqual(38);
    expect(run.categoryChecks.seo.length).toBeGreaterThanOrEqual(15);
    expect(run.categoryChecks['best-practices'].some((c) => c.id === 'https')).toBe(true);
  });

  it('carries device + network context, and labels the cache state honestly', () => {
    const run = buildRun(base, opts);
    expect(run.context.deviceCores).toBe(8);
    expect(run.context.network).toBe('wifi');
    // A completed hard navigation that wasn't a Cold Run is a warm read.
    expect(run.context.cache).toBe('warm');
    expect(buildRun(base, { ...opts, runType: 'cold' }).context.cache).toBe('cold');
    // Mid-load, the cache state genuinely isn't known.
    expect(buildRun({ ...base, loaded: false }, opts).context.cache).toBe('unknown');
  });

  it('uses HAR hop counts to report only redirect chains of 2+ hops (F4)', () => {
    const withRedirect = snapshot({
      resources: [{
        name: 'https://shop.acme.com/app.js', initiatorType: 'script',
        transferSize: 1000, encodedBodySize: 900, decodedBodySize: 2000,
        duration: 40, startTime: 5, renderBlocking: false, crossOrigin: false,
        redirected: true,
      }],
    });
    const oneHop = buildRun(withRedirect, {
      ...opts,
      headerMap: {
        'https://shop.acme.com/app.js': {
          compression: null, cacheControl: null, status: 200, mime: 'text/javascript',
          redirectHops: 1,
        },
      },
    });
    expect(oneHop.resources?.issues.some((i) => i.kind === 'redirect-chain')).toBe(false);

    const twoHops = buildRun(withRedirect, {
      ...opts,
      headerMap: {
        'https://shop.acme.com/app.js': {
          compression: null, cacheControl: null, status: 200, mime: 'text/javascript',
          redirectHops: 2,
        },
      },
    });
    expect(twoHops.resources?.issues.some((i) => i.kind === 'redirect-chain')).toBe(true);
  });
});
