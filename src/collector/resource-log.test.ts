// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { MeasurementWindow } from './measurement-window';
import { ResourceLog } from './resource-log';

type Callback = (
  list: { getEntries: () => unknown[] }, observer: unknown, info?: { droppedEntriesCount: number },
) => void;
const real = globalThis.PerformanceObserver;
afterEach(() => { globalThis.PerformanceObserver = real; });

/** An observer whose first delivery reports how many entries the browser threw away. */
function observerDropping(dropped: number): void {
  class Fake {
    constructor(private readonly callback: Callback) {}
    observe(): void {
      this.callback({ getEntries: () => [] }, this, { droppedEntriesCount: dropped });
    }
  }
  globalThis.PerformanceObserver = Fake as unknown as typeof PerformanceObserver;
}

describe('ResourceLog', () => {
  it('says so when the browser dropped requests before PerfLens attached', () => {
    observerDropping(40);
    expect(new ResourceLog(new MeasurementWindow()).truncated).toBe(true);
  });

  it('does not doubt a complete list', () => {
    observerDropping(0);
    expect(new ResourceLog(new MeasurementWindow()).truncated).toBe(false);
  });
});
