import { describe, expect, it } from 'vitest';
import { buildRun } from '../scoring/build-run';
import { snapshot } from '../test/fixtures';
import { MAX_STEPS, slowestStep, withStep, type Journey } from './journey';

const empty: Journey = { active: true, startedAt: 1, steps: [] };
const view = (id: string, lcp: number, over: object = {}) =>
  buildRun(snapshot({ lcp, ...over }), { id, timestamp: 1 });

describe('withStep', () => {
  it('adds a view once and keeps its latest numbers', () => {
    let journey = withStep(empty, view('a', 2, { inp: null }));
    journey = withStep(journey, view('b', 1, { softNav: true, softPaint: 'measured' }));
    journey = withStep(journey, view('a', 2, { inp: 310 }));
    expect(journey.steps.map((s) => [s.visitId, s.kind, s.inp])).toEqual([
      ['a', 'load', 310], ['b', 'route', 150],
    ]);
  });

  it('stops adding views at the cap, and still updates the ones it has', () => {
    let journey = empty;
    for (let i = 0; i < MAX_STEPS + 5; i += 1) journey = withStep(journey, view(`v${i}`, 1));
    expect(journey.steps).toHaveLength(MAX_STEPS);
    expect(withStep(journey, view('v0', 9)).steps[0]?.lcp).toBe(9);
  });
});

describe('slowestStep', () => {
  it('is the step with the slowest paint', () => {
    const journey = withStep(withStep(empty, view('a', 1.2)), view('b', 3.4));
    expect(slowestStep(journey)?.visitId).toBe('b');
    expect(slowestStep(empty)).toBeNull();
  });
});
