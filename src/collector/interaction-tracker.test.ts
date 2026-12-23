// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installPerfEnv, interactions, type PerfEnv } from '../test/perf-env';
import { InteractionTracker } from './interaction-tracker';
import { MeasurementWindow } from './measurement-window';

let env: PerfEnv;
const setCount = (n: number): void => {
  Object.defineProperty(performance, 'interactionCount', { configurable: true, value: n });
};
beforeEach(() => { env = installPerfEnv(); });
afterEach(() => {
  env.restore();
  delete (performance as { interactionCount?: number }).interactionCount;
});

describe('InteractionTracker', () => {
  it('sees an interaction faster than the 104 ms Chrome hides by default', () => {
    const tracker = new InteractionTracker(new MeasurementWindow());
    env.emit(interactions([48]));
    expect(tracker.read()).toEqual({ value: 48, count: 1 });
  });

  it('reports an interaction too quick to have an entry, rather than none', () => {
    const tracker = new InteractionTracker(new MeasurementWindow());
    expect(tracker.read()).toEqual({ value: null, count: 0 });
    setCount(2);
    expect(tracker.read()).toEqual({ value: 8, count: 2 });
  });

  it('counts only the interactions of a new view', () => {
    setCount(3);
    const view = new MeasurementWindow();
    const tracker = new InteractionTracker(view);
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    expect(tracker.read()).toEqual({ value: null, count: 0 });
  });
});
