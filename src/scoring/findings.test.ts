import { describe, it, expect } from 'vitest';
import { deriveFindings } from './findings';
import { analyzeResources } from './resources';
import type { ResourceEntry } from '../shared/messages';

function res(p: Partial<ResourceEntry>): ResourceEntry {
  return {
    name: 'https://acme.com/a.js', initiatorType: 'script', transferSize: 1000,
    encodedBodySize: 900, decodedBodySize: 2000, duration: 100, startTime: 10,
    renderBlocking: false, crossOrigin: false, redirected: false, ...p,
  };
}
const noRes = analyzeResources([]);

describe('deriveFindings', () => {
  it('returns nothing but a healthy root cause for a clean page', () => {
    const { findings, rootCause } = deriveFindings({
      lcp: 2.0, inp: 150, cls: 0.02, tbt: 100, fcp: 1.2, resources: noRes,
    });
    expect(findings).toHaveLength(0);
    expect(rootCause).toMatch(/no significant/i);
  });

  it('ranks a low-effort oversized hero image above a medium-effort metric fix', () => {
    const resources = analyzeResources([
      res({ initiatorType: 'img', name: 'https://acme.com/hero.png', transferSize: 2100 * 1024 }),
    ]);
    const { findings } = deriveFindings({ lcp: 4.2, inp: 150, cls: 0.3, tbt: 100, fcp: 1.2, resources });
    expect(findings[0]?.id).toBe('oversized-image');
    // CLS finding should also be present but ranked lower.
    expect(findings.some((f) => f.id === 'metric-CLS')).toBe(true);
    expect(findings[0]!.rank).toBeGreaterThan(findings[findings.length - 1]!.rank);
  });

  it('frames image gains as a time estimate and metric gains as points', () => {
    const resources = analyzeResources([
      res({ initiatorType: 'img', name: 'https://acme.com/hero.png', transferSize: 2100 * 1024 }),
    ]);
    const { findings } = deriveFindings({ lcp: 4.2, inp: 150, cls: 0.02, tbt: 100, fcp: 1.2, resources });
    const img = findings.find((f) => f.id === 'oversized-image');
    expect(img?.estimatedGain.kind).toBe('time-ms');
    expect(img?.estimatedGain.value).toBeGreaterThan(0);
  });

  it('does not duplicate an LCP metric finding when an image issue explains it', () => {
    const resources = analyzeResources([
      res({ initiatorType: 'img', name: 'https://acme.com/hero.png', transferSize: 900 * 1024 }),
    ]);
    const { findings } = deriveFindings({ lcp: 4.5, inp: 150, cls: 0.02, tbt: 100, fcp: 1.2, resources });
    expect(findings.some((f) => f.id === 'metric-LCP')).toBe(false);
  });

  it('root cause names the top lever', () => {
    const resources = analyzeResources([
      res({ initiatorType: 'script', name: 'https://acme.com/block.js', renderBlocking: true, duration: 400 }),
    ]);
    const { rootCause } = deriveFindings({ lcp: 3.0, inp: 150, cls: 0.02, tbt: 100, fcp: 1.2, resources });
    expect(rootCause).toMatch(/render-blocking/i);
  });
});

describe('gain estimates', () => {
  const slow = (duration: number): ReturnType<typeof res> =>
    res({ name: `https://acme.com/${duration}`, initiatorType: 'fetch', duration, startTime: 0 });
  const base = { lcp: 2.0, inp: 150, cls: 0.02, tbt: 100, fcp: 1.2 };

  it('charges a slow request only for the time past one second', () => {
    const resources = analyzeResources([slow(1200), slow(1500)]);
    const { findings } = deriveFindings({ ...base, resources });
    expect(findings.find((f) => f.id === 'slow-resource')?.estimatedGain.value).toBe(500);
  });

  it('offers points for blocking time only while TBT is part of the score', () => {
    const gainOf = (inp: number | null): string | undefined =>
      deriveFindings({ ...base, inp, tbt: 500, resources: noRes })
        .findings.find((f) => f.id === 'metric-TBT')?.estimatedGain.kind;
    expect(gainOf(null)).toBe('score-points');
    expect(gainOf(150)).toBe('time-ms');
  });
});
