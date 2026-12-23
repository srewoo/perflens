import { describe, it, expect } from 'vitest';
import { analyzeResources, categorize } from './resources';
import type { ResourceEntry } from '../shared/messages';
import { head } from '../test/fixtures';

function res(p: Partial<ResourceEntry>): ResourceEntry {
  return {
    name: 'https://acme.com/a.js', initiatorType: 'script',
    transferSize: 1000, encodedBodySize: 900, decodedBodySize: 2000,
    duration: 100, startTime: 10, renderBlocking: false, crossOrigin: false, redirected: false,
    ...p,
  };
}

describe('categorize', () => {
  it('classifies by initiator then extension', () => {
    expect(categorize(res({ initiatorType: 'img' }))).toBe('image');
    expect(categorize(res({ initiatorType: 'link', name: 'https://a.com/x.woff2' }))).toBe('font');
    expect(categorize(res({ initiatorType: 'link', name: 'https://a.com/x.css' }))).toBe('stylesheet');
    expect(categorize(res({ initiatorType: 'fetch', name: 'https://a.com/x.png' }))).toBe('image');
    expect(categorize(res({ initiatorType: 'fetch', name: 'https://a.com/data' }))).toBe('other');
  });
});

describe('analyzeResources', () => {
  it('counts a cached file at its size, so a warm reload is not weightless', () => {
    const cached = res({ transferSize: 0, encodedBodySize: 900, delivery: 'cache' });
    const a = analyzeResources([cached, res({ name: 'https://acme.com/b.js' })]);
    expect(a.pageWeightBytes).toBe(1900);
    expect(a.rollups[0]?.transferBytes).toBe(1900);
  });

  it('rolls up per-type transfer and counts blocking', () => {
    const a = analyzeResources([
      res({ initiatorType: 'img', name: 'https://acme.com/hero.jpg', transferSize: 300 * 1024 }),
      res({ initiatorType: 'script', name: 'https://acme.com/app.js', transferSize: 100 * 1024, renderBlocking: true }),
    ]);
    const img = a.rollups.find((r) => r.category === 'image');
    const scr = a.rollups.find((r) => r.category === 'script');
    expect(img?.transferBytes).toBe(300 * 1024);
    expect(scr?.blockingCount).toBe(1);
    expect(a.pageWeightBytes).toBe(400 * 1024);
    expect(a.pageWeightLowerBound).toBe(false);
  });

  it('treats cross-origin zero-size resources as a blind spot, not 0 bytes', () => {
    const a = analyzeResources([
      res({ name: 'https://cdn.other.com/x.js', crossOrigin: true, transferSize: 0, encodedBodySize: 0, decodedBodySize: 0 }),
      res({ name: 'https://acme.com/app.js', transferSize: 50 * 1024 }),
    ]);
    expect(a.blindSpotCount).toBe(1);
    expect(a.pageWeightLowerBound).toBe(true);
  });

  it('flags oversized images with a low-effort high-severity issue', () => {
    const a = analyzeResources([
      res({ initiatorType: 'img', name: 'https://acme.com/hero.png', transferSize: 2100 * 1024 }),
    ]);
    const issue = a.issues.find((i) => i.kind === 'oversized-image');
    expect(issue).toBeDefined();
    expect(issue?.severity).toBe('high');
    expect(issue?.effort).toBe('low');
    expect(issue?.timeCostMs).toBeGreaterThan(0);
  });

  it('flags render-blocking scripts and legacy image formats', () => {
    const a = analyzeResources([
      res({ initiatorType: 'script', name: 'https://acme.com/block.js', renderBlocking: true }),
      res({ initiatorType: 'img', name: 'https://acme.com/photo.jpg', transferSize: 120 * 1024 }),
    ]);
    expect(a.issues.some((i) => i.kind === 'render-blocking')).toBe(true);
    expect(a.issues.some((i) => i.kind === 'legacy-image-format')).toBe(true);
  });

  it('flags below-the-fold images that are not lazy-loaded (F4)', () => {
    const url = 'https://acme.com/img/gallery-9.jpg';
    const a = analyzeResources(
      [res({ initiatorType: 'img', name: url, transferSize: 120 * 1024 })],
      { head: head({ imagesBelowFoldNotLazy: 1, belowFoldSamples: [url] }) },
    );
    const issue = a.issues.find((i) => i.kind === 'missing-lazy-loading');
    expect(issue?.resources).toEqual([url]);
    expect(issue?.effort).toBe('low');
    expect(issue?.timeCostMs).toBeGreaterThan(0);
  });

  it('flags images downloaded far larger than they are rendered (F4)', () => {
    const url = 'https://acme.com/img/thumb.png';
    const a = analyzeResources(
      [res({ initiatorType: 'img', name: url, transferSize: 400 * 1024 })],
      { head: head({ imagesRenderedMuchSmaller: 1, renderedSmallerSamples: [url] }) },
    );
    expect(a.issues.some((i) => i.kind === 'oversized-render')).toBe(true);
  });

  it('does not invent geometry issues without head signals', () => {
    const a = analyzeResources([res({ initiatorType: 'img', name: 'https://acme.com/a.png' })]);
    expect(a.issues.some((i) => i.kind === 'missing-lazy-loading')).toBe(false);
    expect(a.issues.some((i) => i.kind === 'oversized-render')).toBe(false);
  });

  it('reports a single-hop redirect only when hop counts are unavailable', () => {
    const url = 'https://acme.com/app.js';
    const entry = res({ name: url, redirected: true });
    // Popup: no HAR, so the hop count is unknown — report it, at low severity.
    const blind = analyzeResources([entry]);
    expect(blind.issues.find((i) => i.kind === 'redirect-chain')?.severity).toBe('low');
    // Panel: one hop is normal and stays quiet; two is a chain worth fixing.
    expect(analyzeResources([entry], { redirectHops: { [url]: 1 } })
      .issues.some((i) => i.kind === 'redirect-chain')).toBe(false);
    expect(analyzeResources([entry], { redirectHops: { [url]: 3 } })
      .issues.find((i) => i.kind === 'redirect-chain')?.severity).toBe('medium');
  });

  it('aggregates third-party separately from per-type rows', () => {
    const a = analyzeResources([
      res({ initiatorType: 'script', name: 'https://tags.thirdparty.com/t.js', transferSize: 200 * 1024, crossOrigin: true }),
    ]);
    expect(a.thirdParty.count).toBe(1);
    expect(a.thirdParty.transferBytes).toBe(200 * 1024);
  });
});
