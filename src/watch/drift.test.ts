import { describe, expect, it } from 'vitest';
import { buildRun } from '../scoring/build-run';
import type { PerfRun } from '../shared/types';
import { snapshot } from '../test/fixtures';
import { describeDrift, detectDrift } from './drift';

let n = 0;
const visit = (lcp: number, over: Parameters<typeof buildRun>[1] | object = {}): PerfRun =>
  buildRun(snapshot({ lcp }), { id: `v${n += 1}`, timestamp: n, ...over });
const usual = (): PerfRun[] => [visit(2.0), visit(2.1), visit(2.2)];

describe('detectDrift', () => {
  it('flags a visit clearly slower than the page usually is', () => {
    const history = usual();
    const drift = detectDrift(visit(3.2), history);
    expect(drift).toEqual({ metric: 'LCP', now: 3.2, usual: 2.1, visits: 3 });
    expect(describeDrift(drift!)).toBe('Slower than usual: LCP 3.20s, usually 2.10s (median of 3 visits)');
  });

  it('stays quiet for a small difference, and until there are enough visits', () => {
    expect(detectDrift(visit(2.3), usual())).toBeNull();
    expect(detectDrift(visit(9), [visit(2), visit(2)])).toBeNull();
  });

  it('never measures a visit against Cold Runs or slowed-down runs', () => {
    const cold = [1, 2, 3].map(() => visit(1.0, { runType: 'cold' }));
    const slowed = [1, 2, 3].map(() => visit(1.0, { throttle: '3g-6x' }));
    expect(detectDrift(visit(3), [...cold, ...slowed])).toBeNull();
    expect(detectDrift(visit(9, { runType: 'cold' }), usual())).toBeNull();
  });
});
