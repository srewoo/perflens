import { describe, expect, it } from 'vitest';
import { buildRun } from '../scoring/build-run';
import type { PerfRun } from '../shared/types';
import { snapshot } from '../test/fixtures';
import { trendByLabel } from './by-label';

let n = 0;
const run = (label: string | undefined, score: number, at: number, over: Partial<PerfRun> = {}): PerfRun => ({
  ...buildRun(snapshot(), { id: `r${++n}`, timestamp: at, runType: 'cold' }),
  score, ...(label ? { label } : {}), ...over,
});

describe('trendByLabel', () => {
  it('orders builds by when they were measured and compares medians', () => {
    const rows = trendByLabel([
      run('v2', 70, 40), run('v2', 74, 41), run('v1', 90, 10), run('v1', 80, 11), run('v1', 85, 12),
    ]);
    expect(rows.map((r) => [r.label, r.medianScore, r.delta, r.runs]))
      .toEqual([['v1', 85, null, 3], ['v2', 72, -13, 2]]);
  });

  it('leaves out runs taken under other conditions than the newest build', () => {
    const rows = trendByLabel([
      run('v2', 70, 20),
      run('v1', 99, 10, { context: { ...run('x', 1, 1).context, throttle: 'slow-4g-4x' } }),
      run(undefined, 50, 30),
    ]);
    expect(rows.map((r) => r.label)).toEqual(['v2']);
    expect(trendByLabel([])).toEqual([]);
  });

  it('names whose runs are included', () => {
    expect(trendByLabel([run('v1', 80, 1, { importedFrom: 'Priya' })])[0]?.from).toEqual(['Priya']);
  });
});
