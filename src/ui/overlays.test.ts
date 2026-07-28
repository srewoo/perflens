import { describe, it, expect } from 'vitest';
import { checksView, compareView, historyView, a11yResults, resourcesView } from './overlays';
import { buildRun } from '../scoring/build-run';
import { snapshot } from '../test/fixtures';
import type { PerfRun } from '../shared/types';

/**
 * Overlay rendering. These views are where PerfLens explains itself, so the
 * tests assert the *explanations* are present — not just that HTML came back.
 */

const run = (over: Parameters<typeof snapshot>[0] = {}, opts: { runType?: 'cold' | 'warm'; id?: string } = {}): PerfRun =>
  buildRun(snapshot(over), {
    id: opts.id ?? 'r1',
    timestamp: 1_700_000_000_000,
    ...(opts.runType ? { runType: opts.runType } : {}),
  });

describe('checksView', () => {
  it('lists every check and keeps unknown ones out of the pass count', () => {
    const html = checksView('Best Practices checks', run().categoryChecks['best-practices']);
    expect(html).toContain('Served over HTTPS');
    expect(html).toContain("can't be verified here");
    expect(html).toContain('Open the DevTools panel for header analysis');
  });
});

describe('compareView', () => {
  it('diffs two comparable runs and states why they are comparable', () => {
    const a = run({ lcp: 2.4 }, { runType: 'cold', id: 'a' });
    const b = run({ lcp: 3.6 }, { runType: 'cold', id: 'b' });
    const html = compareView(a, { ...b, timestamp: a.timestamp + 60_000 });
    expect(html).toContain('like-for-like');
    expect(html).toContain('PerfLens Score');
    expect(html).toContain('2.40');
    expect(html).toContain('3.60');
  });

  it('refuses to diff runs with different cache states, and says which', () => {
    const html = compareView(run({}, { runType: 'cold', id: 'a' }), run({}, { runType: 'warm', id: 'b' }));
    expect(html).toContain("aren't comparable");
    expect(html).toContain('different cache state');
  });

  it('orders the columns oldest → newest whichever way the runs arrive', () => {
    const older = run({ lcp: 2.4 }, { runType: 'cold', id: 'a' });
    const newer: PerfRun = { ...run({ lcp: 3.6 }, { runType: 'cold', id: 'b' }), timestamp: older.timestamp + 5_000 };
    const forwards = compareView(older, newer);
    const backwards = compareView(newer, older);
    expect(forwards).toBe(backwards);
  });
});

describe('historyView', () => {
  it('offers a compare action and reports storage usage', () => {
    const html = historyView([run({}, { id: 'a' })], 12_345);
    expect(html).toContain('compare…');
    expect(html).toContain('of 8 MB used');
  });

  it('blocks staging against an incomparable run, with the reason', () => {
    const cold = run({}, { runType: 'cold', id: 'a' });
    const warm = run({}, { runType: 'warm', id: 'b' });
    const html = historyView([warm, cold], 100, cold.id);
    expect(html).toContain("can't compare");
    expect(html).toContain('different cache state');
  });

  it('points at Cold Run when there is nothing stored yet', () => {
    expect(historyView([], 0)).toContain('Cold Run');
  });
});

describe('a11yResults', () => {
  it('offers a highlight action for violations that have targets', () => {
    const html = a11yResults({
      violations: [
        { id: 'image-alt', impact: 'critical', help: 'Images need alt text', helpUrl: '#', nodeCount: 3, targets: ['img.hero'] },
        { id: 'region', impact: 'moderate', help: 'Use landmarks', helpUrl: '#', nodeCount: 1, targets: [] },
      ],
      passNodeCount: 100,
    });
    expect(html).toContain('data-action="a11y-highlight"');
    expect(html).toContain('data-violation="0"');
    // The violation with no targets gets no highlight button.
    expect(html).not.toContain('data-violation="1"');
  });
});

describe('resourcesView', () => {
  it('explains the missing header analysis in the popup, not just omits it', () => {
    const html = resourcesView(run(), false);
    expect(html).toContain('DevTools');
    expect(html).toContain('Cache-Control');
  });

  it('says header analysis is active in the panel', () => {
    expect(resourcesView(run(), true)).toContain('analysis is active');
  });
});
