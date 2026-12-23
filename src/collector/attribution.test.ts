import { describe, it, expect } from 'vitest';
import { aggregateLoaf, causeOf, MAX_SOURCES, type LoafFrame } from './attribution';

function frame(blockingMs: number, scripts: LoafFrame['scripts'], startTime = 0): LoafFrame {
  return { startTime, blockingMs, scripts };
}

describe('aggregateLoaf', () => {
  it('rolls script time up per source across frames', () => {
    const summary = aggregateLoaf([
      frame(120, [
        { sourceUrl: 'https://a.com/vendor.js', durationMs: 90, invoker: 'Window.setTimeout' },
        { sourceUrl: 'https://a.com/app.js', durationMs: 30, invoker: 'BUTTON#save.onclick' },
      ]),
      frame(80, [
        { sourceUrl: 'https://a.com/vendor.js', durationMs: 70, invoker: 'Window.requestIdleCallback' },
      ]),
    ]);

    expect(summary.totalBlockingMs).toBe(200);
    expect(summary.frameCount).toBe(2);
    expect(summary.sources[0]).toEqual({
      sourceUrl: 'https://a.com/vendor.js',
      durationMs: 160,
      frameCount: 2,
      invoker: 'Window.setTimeout', // the invoker of its longest single run
    });
    expect(summary.sources[1]?.sourceUrl).toBe('https://a.com/app.js');
  });

  it('keeps the invoker of the longest run, not the first seen', () => {
    const summary = aggregateLoaf([
      frame(60, [{ sourceUrl: 'a.js', durationMs: 10, invoker: 'first' }]),
      frame(200, [{ sourceUrl: 'a.js', durationMs: 190, invoker: 'the-expensive-one' }]),
    ]);
    expect(summary.sources[0]?.invoker).toBe('the-expensive-one');
  });

  it('counts a source once per frame even when it runs repeatedly in it', () => {
    const summary = aggregateLoaf([
      frame(300, [
        { sourceUrl: 'a.js', durationMs: 100, invoker: 'x' },
        { sourceUrl: 'a.js', durationMs: 100, invoker: 'x' },
        { sourceUrl: 'a.js', durationMs: 100, invoker: 'x' },
      ]),
    ]);
    expect(summary.sources[0]?.durationMs).toBe(300);
    expect(summary.sources[0]?.frameCount).toBe(1);
  });

  it('keeps unattributable executions as their own row rather than dropping them', () => {
    // The browser reports an empty sourceURL for some executions (inline
    // handlers, cross-origin scripts). Dropping them would make the numbers
    // fail to add up and hide real blocking.
    const summary = aggregateLoaf([
      frame(100, [{ sourceUrl: '', durationMs: 95, invoker: 'unknown' }]),
    ]);
    expect(summary.sources).toHaveLength(1);
    expect(summary.sources[0]?.sourceUrl).toBe('');
    expect(summary.sources[0]?.durationMs).toBe(95);
  });

  it('folds the tail into a summarised "other" bucket instead of truncating', () => {
    const scripts = Array.from({ length: MAX_SOURCES + 5 }, (_, i) => ({
      sourceUrl: `s${i}.js`,
      // Descending so the fold boundary is deterministic.
      durationMs: 100 - i,
      invoker: 'x',
    }));
    const summary = aggregateLoaf([frame(500, scripts)]);

    expect(summary.sources).toHaveLength(MAX_SOURCES);
    expect(summary.otherSources).not.toBeNull();
    expect(summary.otherSources?.count).toBe(5);
    // Nothing is lost: head + tail accounts for every script's time.
    const head = summary.sources.reduce((s, x) => s + x.durationMs, 0);
    const all = scripts.reduce((s, x) => s + x.durationMs, 0);
    expect(head + (summary.otherSources?.durationMs ?? 0)).toBe(all);
  });

  it('has no "other" bucket when everything fits', () => {
    const summary = aggregateLoaf([frame(60, [{ sourceUrl: 'a.js', durationMs: 55, invoker: '' }])]);
    expect(summary.otherSources).toBeNull();
  });

  it('reports an empty summary for no frames', () => {
    const summary = aggregateLoaf([]);
    expect(summary).toEqual({
      sources: [],
      otherSources: null,
      totalBlockingMs: 0,
      frameCount: 0,
    });
  });

  it('handles a long frame with no attributable scripts at all', () => {
    // Browser-internal work (style, layout, paint) blocks without any script.
    const summary = aggregateLoaf([frame(180, [])]);
    expect(summary.totalBlockingMs).toBe(180);
    expect(summary.frameCount).toBe(1);
    expect(summary.sources).toEqual([]);
  });

  it('orders ties deterministically so the display does not shuffle every tick', () => {
    const a = aggregateLoaf([
      frame(100, [
        { sourceUrl: 'b.js', durationMs: 50, invoker: '' },
        { sourceUrl: 'a.js', durationMs: 50, invoker: '' },
      ]),
    ]);
    expect(a.sources.map((s) => s.sourceUrl)).toEqual(['a.js', 'b.js']);
  });
});

describe('causeOf', () => {
  const frames = [{
    startTime: 1000, blockingMs: 90,
    scripts: [
      { sourceUrl: 'https://a.test/app.js', durationMs: 20, invoker: 'Window.setTimeout', startTime: 1000 },
      { sourceUrl: 'https://a.test/chart.js', durationMs: 110, invoker: 'BUTTON#go.onclick', startTime: 1025, functionName: 'drawChart' },
    ],
  }];

  it('names the script that ran for longest inside the task', () => {
    expect(causeOf({ startTime: 1020, duration: 120 }, frames)).toEqual({
      sourceUrl: 'https://a.test/chart.js', functionName: 'drawChart',
      invoker: 'BUTTON#go.onclick', durationMs: 110,
    });
  });

  it('counts only the part of a script that falls inside the task', () => {
    expect(causeOf({ startTime: 1100, duration: 60 }, frames)?.durationMs).toBe(35);
  });

  it('names nothing when no script ran during the task', () => {
    expect(causeOf({ startTime: 5000, duration: 80 }, frames)).toBeNull();
    const untimed = [{ startTime: 0, blockingMs: 1, scripts: [{ sourceUrl: 'x', durationMs: 99, invoker: '' }] }];
    expect(causeOf({ startTime: 0, duration: 80 }, untimed)).toBeNull();
  });
});
