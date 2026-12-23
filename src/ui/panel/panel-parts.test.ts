import { describe, expect, it } from 'vitest';
import { buildRun } from '../../scoring/build-run';
import type { ResourceEntry } from '../../shared/messages';
import { env, snapshot } from '../../test/fixtures';
import { byThirdParty, diagnosticsBody, type DiagnosticsParams } from './diagnostics';
import { historyTab } from './history-tab';
import { metricRail } from './rail';
import { longTasksTab } from './tables';
import { NO_FILTER, labels, waterfallTab } from './waterfall';

const res = (name: string, over: Partial<ResourceEntry> = {}): ResourceEntry => ({
  name, initiatorType: 'script', transferSize: 1024, encodedBodySize: 1, decodedBodySize: 1,
  duration: 100, startTime: 10, renderBlocking: false, crossOrigin: false, redirected: false, ...over,
});
const resources = [
  res('https://acme.com/app.js'),
  res('https://cdn.io/lib.js', { crossOrigin: true, startTime: 5 }),
  res('https://cdn.io/x.js', { crossOrigin: true, transferSize: 0, delivery: 'unknown' }),
];

describe('waterfallTab', () => {
  const snap = snapshot({ resources });
  const run = buildRun(snap, { id: 'r', timestamp: 1 });

  it('orders by start time, marks milestones and reports what was filtered', () => {
    const html = waterfallTab(run, snap, NO_FILTER);
    expect(html.indexOf('cdn.io/lib.js')).toBeLessThan(html.indexOf('acme.com/app.js'));
    for (const mark of ['FCP', 'LCP', 'load']) expect(html).toContain(`>${mark}</em>`);
    const third = waterfallTab(run, snap, { ...NO_FILTER, party: 'third', text: 'LIB' });
    expect(third).toContain('1 of 3 requests');
    expect(third).not.toContain('app.js');
    expect(waterfallTab(run, snap, { ...NO_FILTER, text: 'zzz' })).toContain('No request matches');
  });

  it('escapes page-controlled URLs and caps very long lists out loud', () => {
    const many = snapshot({ resources: [
      res('https://a.com/"><img onerror=x>'), ...Array.from({ length: 200 }, (_, i) => res(`https://a.com/${i}`)),
    ] });
    const html = waterfallTab(run, many, NO_FILTER);
    expect(html).not.toContain('<img onerror');
    expect(html).toContain('Showing the first 150');
  });
});

describe('diagnosticsBody', () => {
  const body = (over: Partial<DiagnosticsParams> = {}): string => diagnosticsBody({
    run: buildRun(snapshot({ env: env({ attachedLate: true }) }), { id: 'r', timestamp: 1 }),
    resources, frames: null, coverage: null, ...over,
  });

  it('does not claim a page is error-free when it joined late', () => {
    expect(body()).toContain('was not watching from the start');
  });

  it('shows each error with where and when it happened', () => {
    const run = buildRun(snapshot({ env: env({ jsErrors: 1, errors: [
      { kind: 'error', message: 'x is <b>undefined</b>', source: 'https://acme.com/app.js', line: 12, atMs: 400 },
    ] }) }), { id: 'r', timestamp: 1 });
    const html = body({ run });
    expect(html).toContain('app.js:12');
    expect(html).toContain('x is &lt;b&gt;undefined');
  });

  it('says how many frames it could not read', () => {
    expect(body({ frames: { frames: [], unreadable: 2 } })).toContain('2 frame(s) could not be read');
    expect(body({ frames: { frames: [], unreadable: 0 } })).toContain('no web iframes');
  });

  it('groups third parties by host and flags hidden sizes', () => {
    expect(byThirdParty(resources)).toEqual([{ host: 'cdn.io', requests: 2, bytes: 1024, hidden: 1 }]);
    expect(body()).toContain('≥ 1 KB');
  });
});

describe('milestone labels', () => {
  it('joins the ones that would overlap', () => {
    const at = (t: number): string => String(t);
    expect(labels([{ name: 'load', at: 90 }, { name: 'FCP', at: 40 }, { name: 'LCP', at: 93 }], at))
      .toEqual([{ left: 40, text: 'FCP' }, { left: 90, text: 'load · LCP' }]);
  });
});

describe('metricRail and historyTab', () => {
  const at = (id: string, lcp: number, throttle: 'none' | '3g-6x' = 'none') => buildRun(
    snapshot({ lcp }),
    { id, timestamp: 1, runType: 'cold', ...(throttle === 'none' ? {} : { throttle }) },
  );

  it('do not set a slowed-down run against a normal one', () => {
    const slowed = at('a', 6.3, '3g-6x');
    const now = at('b', 2);
    expect(metricRail(now, [slowed])).not.toMatch(/[▲▼]/);
    expect(metricRail(now, [at('c', 2.5)])).toContain('▼ 0.50s');
    const tab = historyTab([slowed, now]);
    expect(tab).toContain('3G, CPU 6× slower');
    expect(tab).not.toContain('regression');
  });
});

describe('longTasksTab', () => {
  it('names what ran during each task, and says so when Chrome named nothing', () => {
    const html = longTasksTab(snapshot({ longTasks: [
      { startTime: 100, duration: 150, cause: {
        sourceUrl: 'https://acme.com/js/chart.js', functionName: 'drawChart', invoker: 'BUTTON.onclick', durationMs: 140,
      } },
      { startTime: 400, duration: 60, cause: null },
    ] }));
    expect(html).toContain('What ran');
    expect(html).toContain('chart.js');
    expect(html).toContain('drawChart');
    expect(html).toContain('No script named');
    expect(html).toContain('layout, styles, painting');
  });
});
