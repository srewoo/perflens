import { describe, expect, it } from 'vitest';
import { buildRun } from '../scoring/build-run';
import { snapshot } from '../test/fixtures';
import { assignLanes, toTrace } from './trace';

const resource = (name: string, startTime: number, duration: number) => ({
  name, initiatorType: 'script', transferSize: 10, encodedBodySize: 10, decodedBodySize: 10,
  duration, startTime, renderBlocking: false, crossOrigin: false, redirected: false,
});

describe('trace export', () => {
  it('gives overlapping requests their own track and reuses free ones', () => {
    expect(assignLanes([
      { startTime: 0, duration: 100 }, { startTime: 50, duration: 100 }, { startTime: 120, duration: 5 },
    ])).toEqual([0, 1, 0]);
  });

  it('writes requests, long tasks and milestones in microseconds', () => {
    const snap = snapshot({
      resources: [resource('https://acme.com/a.js', 10, 20)],
      longTasks: [{ startTime: 100, duration: 80 }],
    });
    const trace = JSON.parse(toTrace(buildRun(snap, { id: 'r', timestamp: 1 }), snap)) as {
      traceEvents: { name: string; ph: string; ts: number; dur?: number }[];
    };
    const find = (name: string) => trace.traceEvents.find((e) => e.name === name);
    expect(find('https://acme.com/a.js')).toMatchObject({ ph: 'X', ts: 10_000, dur: 20_000 });
    expect(find('Long task')).toMatchObject({ ts: 100_000, dur: 80_000 });
    expect(find('LCP')).toMatchObject({ ph: 'i', ts: 2_400_000 });
  });
});
