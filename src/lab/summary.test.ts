import { describe, expect, it } from 'vitest';
import { buildRun } from '../scoring/build-run';
import type { PerfRun } from '../shared/types';
import { snapshot } from '../test/fixtures';
import { compareRuns, spreadOf, summarizeRuns } from './summary';

const run = (lcp: number, tbt = 120): PerfRun =>
  buildRun(snapshot({ lcp, tbt }), { id: `r${lcp}-${tbt}`, timestamp: 1 });
const row = (rows: ReturnType<typeof compareRuns>, measure: string) =>
  rows.find((r) => r.measure === measure);

describe('spreadOf', () => {
  it('gives the median and the range, leaving out what was not measured', () => {
    expect(spreadOf([3, null, 1, 2])).toEqual({ median: 2, min: 1, max: 3, count: 3 });
    expect(spreadOf([4, 2])?.median).toBe(3);
    expect(spreadOf([null])).toBeNull();
  });
});

describe('summarizeRuns', () => {
  it('summarises each measure across the runs', () => {
    const summary = summarizeRuns([run(2), run(3), run(2.4)]);
    expect(summary.runs).toBe(3);
    expect(summary.spreads.LCP).toEqual({ median: 2.4, min: 2, max: 3, count: 3 });
    expect(summary.spreads.score?.count).toBe(3);
  });
});

describe('compareRuns', () => {
  it('calls a change real only when it is larger than the gap between like runs', () => {
    const rows = compareRuns([run(3.0), run(3.1)], [run(2.0), run(2.1)]);
    expect(row(rows, 'LCP')).toMatchObject({ before: 3.05, after: 2.05, verdict: 'better' });
    expect(row(rows, 'TBT')?.verdict).toBe('same');
    expect(row(rows, 'score')?.verdict).toBe('better');
  });

  it('does not report a gain that the noise could explain', () => {
    // The two loads taken as-is differ by 1.5s, so a 0.4s gain proves nothing.
    const rows = compareRuns([run(2.0), run(3.5)], [run(2.3), run(2.4)]);
    expect(row(rows, 'LCP')?.verdict).toBe('same');
  });

  it('reports worse, and says so when a side has no reading', () => {
    expect(row(compareRuns([run(2, 100)], [run(2, 900)]), 'TBT')?.verdict).toBe('worse');
    const blind = buildRun(snapshot({ lcp: null }), { id: 'x', timestamp: 1 });
    expect(row(compareRuns([run(2)], [blind]), 'LCP')?.verdict).toBe('unknown');
    expect(row(compareRuns([run(2)], [run(2)]), 'INP')).toBeUndefined();
  });
});
