import { describe, it, expect } from 'vitest';
import {
  computeInpPhases, computeLcpSubparts, dominantLcpPhase, rankShiftSources,
} from './attribution-metrics';

describe('computeLcpSubparts', () => {
  const resource = { requestStart: 500, startTime: 500, responseEnd: 900 };

  it('splits LCP into four phases that sum to LCP', () => {
    // The property that makes the bars honest: if the parts do not add up, their
    // widths misrepresent the proportions.
    const parts = computeLcpSubparts(1400, 300, resource);
    expect(parts).toEqual({
      timeToFirstByte: 300,
      resourceLoadDelay: 200,
      resourceLoadDuration: 400,
      elementRenderDelay: 500,
    });
    const total = Object.values(parts).reduce((a, b) => a + b, 0);
    expect(total).toBe(1400);
  });

  it('attributes everything after TTFB to render delay for a text LCP', () => {
    const parts = computeLcpSubparts(1400, 300, null);
    expect(parts.resourceLoadDelay).toBe(0);
    expect(parts.resourceLoadDuration).toBe(0);
    expect(parts.elementRenderDelay).toBe(1100);
  });

  it('falls back to startTime when requestStart is hidden cross-origin', () => {
    // A cross-origin resource without Timing-Allow-Origin reports requestStart 0.
    // Treating that literally would put the request before the server responded.
    const parts = computeLcpSubparts(1400, 300, {
      requestStart: 0, startTime: 500, responseEnd: 900,
    });
    expect(parts.resourceLoadDelay).toBe(200);
    expect(parts.timeToFirstByte).toBe(300);
  });

  it('never produces a negative phase, however inconsistent the timings', () => {
    // Rounding across clocks, and cross-origin zeroes, can order these wrongly.
    // A negative phase would render as a bar pointing the wrong way.
    const parts = computeLcpSubparts(100, 300, { requestStart: 50, startTime: 50, responseEnd: 20 });
    for (const value of Object.values(parts)) expect(value).toBeGreaterThanOrEqual(0);
  });

  it('still sums to the render time when timings are inconsistent', () => {
    const parts = computeLcpSubparts(2000, 300, { requestStart: 100, startTime: 100, responseEnd: 50 });
    const total = Object.values(parts).reduce((a, b) => a + b, 0);
    expect(total).toBe(2000);
  });

  it('rebases on activationStart for a prerendered page', () => {
    const parts = computeLcpSubparts(600, 100, { requestStart: 700, startTime: 700, responseEnd: 900 }, 500);
    expect(parts.timeToFirstByte).toBe(100);
    expect(parts.resourceLoadDelay).toBe(100); // 700-500 = 200, minus ttfb 100
  });
});

describe('computeInpPhases', () => {
  it('splits an interaction into its three phases', () => {
    expect(computeInpPhases({
      startTime: 1000, duration: 248, processingStart: 1040, processingEnd: 1200,
    })).toEqual({ inputDelay: 40, processingDuration: 160, presentationDelay: 48 });
  });

  it('reports a pure input-delay interaction', () => {
    // Handler was instant; all the latency was the main thread being busy first.
    const phases = computeInpPhases({
      startTime: 0, duration: 300, processingStart: 290, processingEnd: 295,
    });
    expect(phases.inputDelay).toBe(290);
    expect(phases.processingDuration).toBe(5);
  });

  it('clamps rather than reporting a negative phase', () => {
    const phases = computeInpPhases({
      startTime: 100, duration: 10, processingStart: 90, processingEnd: 500,
    });
    for (const value of Object.values(phases)) expect(value).toBeGreaterThanOrEqual(0);
  });
});

describe('rankShiftSources', () => {
  it('sums repeat offenders instead of listing each occurrence', () => {
    // A late banner pushes the page down on every render. Listing each shift
    // separately fills the list with one culprit and hides the others.
    const ranked = rankShiftSources([
      { selector: '#banner', label: '<div> promo', value: 0.04 },
      { selector: '#banner', label: '<div> promo', value: 0.05 },
      { selector: 'img.hero', label: '<img> hero', value: 0.06 },
    ]);
    expect(ranked).toHaveLength(2);
    expect(ranked[0]).toMatchObject({ selector: '#banner', value: 0.09 });
    expect(ranked[1]?.selector).toBe('img.hero');
  });

  it('caps the list', () => {
    const many = Array.from({ length: 10 }, (_, i) => ({
      selector: `#e${i}`, label: `e${i}`, value: (i + 1) / 100,
    }));
    expect(rankShiftSources(many)).toHaveLength(3);
    expect(rankShiftSources(many, 5)).toHaveLength(5);
  });

  it('orders ties deterministically so the list does not shuffle every tick', () => {
    const ranked = rankShiftSources([
      { selector: '#b', label: 'b', value: 0.02 },
      { selector: '#a', label: 'a', value: 0.02 },
    ]);
    expect(ranked.map((s) => s.selector)).toEqual(['#a', '#b']);
  });

  it('returns nothing for a page that never shifted', () => {
    expect(rankShiftSources([])).toEqual([]);
  });
});

describe('dominantLcpPhase', () => {
  it('names the biggest phase and what fixing it means', () => {
    const worst = dominantLcpPhase({
      timeToFirstByte: 1800, resourceLoadDelay: 100,
      resourceLoadDuration: 200, elementRenderDelay: 150,
    });
    expect(worst.phase).toBe('timeToFirstByte');
    expect(worst.ms).toBe(1800);
    // The advice has to be actionable and specific, not "make it faster".
    expect(worst.advice).toContain('server');
  });

  it('distinguishes a late-discovered resource from a slow one', () => {
    expect(dominantLcpPhase({
      timeToFirstByte: 100, resourceLoadDelay: 900,
      resourceLoadDuration: 100, elementRenderDelay: 100,
    }).advice).toContain('Preload');

    expect(dominantLcpPhase({
      timeToFirstByte: 100, resourceLoadDelay: 100,
      resourceLoadDuration: 900, elementRenderDelay: 100,
    }).advice).toContain('Compress');
  });

  it('points at the main thread when the resource arrived but nothing painted', () => {
    expect(dominantLcpPhase({
      timeToFirstByte: 100, resourceLoadDelay: 50,
      resourceLoadDuration: 50, elementRenderDelay: 2000,
    }).advice).toContain('main thread');
  });
});
