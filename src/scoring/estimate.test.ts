import { describe, expect, it } from 'vitest';
import type { ResourceIssue } from '../shared/types';
import { estimateGainMs, unionLength } from './estimate';

const NONE = { fcp: null, lcp: null, load: null };

function issue(over: Partial<ResourceIssue>): ResourceIssue {
  return {
    id: 'i', kind: 'render-blocking', resources: [], bytes: 0, timeCostMs: 0,
    severity: 'high', effort: 'low', ...over,
  };
}

describe('unionLength', () => {
  it('counts overlapping time once', () => {
    expect(unionLength([[0, 100], [50, 150], [60, 70], [200, 250]])).toBe(200);
    expect(unionLength([])).toBe(0);
  });
});

describe('estimateGainMs', () => {
  it('charges parallel requests for the time they span, not the sum', () => {
    // The old estimate reported 4000ms for these.
    const parallel = Array.from({ length: 10 }, () => issue({ timeCostMs: 400, span: [100, 500] }));
    expect(estimateGainMs('render-blocking', parallel, NONE)).toBe(400);
  });

  it('adds up transfer time, because bytes share one connection', () => {
    const images = [issue({ timeCostMs: 300 }), issue({ timeCostMs: 200 })];
    expect(estimateGainMs('oversized-image', images, NONE)).toBe(500);
  });

  it('never promises more than the milestone took', () => {
    const images = [issue({ timeCostMs: 9000 })];
    expect(estimateGainMs('oversized-image', images, { ...NONE, lcp: 2400 })).toBe(2400);
    // Nothing measured for this milestone, so fall back to load.
    expect(estimateGainMs('oversized-image', images, { ...NONE, load: 3000 })).toBe(3000);
  });
});
