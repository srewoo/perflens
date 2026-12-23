import type { CollectorSnapshot } from '../shared/snapshot';
import type { PerfRun } from '../shared/types';
import { categorize } from '../scoring/resources';

/**
 * The reading as a Trace Event file, which Perfetto (ui.perfetto.dev) and
 * chrome://tracing open directly. It holds what PerfLens observed: requests, long
 * tasks, milestones and errors. It is not a CPU profile.
 */

interface TraceEvent {
  readonly name: string;
  readonly cat: string;
  readonly ph: 'X' | 'M' | 'i';
  readonly pid: number;
  readonly tid: number;
  /** Microseconds from navigation start. */
  readonly ts: number;
  readonly dur?: number;
  readonly s?: 'p';
  readonly args?: Readonly<Record<string, unknown>>;
}

const PID = 1;
const MAIN_THREAD = 1;
const NETWORK_FIRST = 100;

export function toTrace(run: PerfRun, snapshot: CollectorSnapshot): string {
  const lanes = assignLanes(snapshot.resources);
  const events: TraceEvent[] = [
    meta('process_name', 0, run.url),
    meta('thread_name', MAIN_THREAD, 'Main thread'),
    ...Array.from({ length: Math.max(0, ...lanes.map((l) => l + 1)) }, (_, i) =>
      meta('thread_name', NETWORK_FIRST + i, `Network ${i + 1}`)),
    ...milestones(run),
    ...snapshot.longTasks.map((t): TraceEvent => ({
      ...base('Long task', 'main', MAIN_THREAD, t.startTime), ph: 'X', dur: us(t.duration),
    })),
    ...snapshot.resources.map((r, i): TraceEvent => ({
      ...base(r.name, categorize(r), NETWORK_FIRST + (lanes[i] ?? 0), r.startTime),
      ph: 'X', dur: us(r.duration),
      args: { bytes: r.transferSize, delivery: r.delivery ?? 'unknown', renderBlocking: r.renderBlocking },
    })),
    ...(run.errors ?? []).map((e): TraceEvent => ({
      ...base(e.message, 'error', MAIN_THREAD, e.atMs), ph: 'i', s: 'p', args: { source: e.source },
    })),
  ];
  return JSON.stringify({
    traceEvents: events,
    displayTimeUnit: 'ms',
    otherData: { tool: 'PerfLens', score: run.score, context: run.context },
  });
}

function milestones(run: PerfRun): TraceEvent[] {
  const ms = (id: 'FCP' | 'LCP'): number | null => {
    const v = run.metrics[id].value;
    return v === null ? null : v * 1000;
  };
  const points: readonly [string, number | null][] = [
    ['TTFB', run.metrics.TTFB.value], ['FCP', ms('FCP')], ['LCP', ms('LCP')],
    ['load', run.navTiming.load],
  ];
  return points.flatMap(([name, at]) => (at === null ? [] : [
    { ...base(name, 'milestone', MAIN_THREAD, at), ph: 'i' as const, s: 'p' as const },
  ]));
}

/** Overlapping requests need separate tracks, or the viewer nests them wrongly. */
export function assignLanes(
  items: readonly { readonly startTime: number; readonly duration: number }[],
): number[] {
  const freeAt: number[] = [];
  const lanes = new Array<number>(items.length).fill(0);
  const order = items.map((item, index) => ({ item, index }))
    .sort((a, b) => a.item.startTime - b.item.startTime);
  for (const { item, index } of order) {
    const open = freeAt.findIndex((end) => end <= item.startTime);
    const lane = open === -1 ? freeAt.length : open;
    freeAt[lane] = item.startTime + item.duration;
    lanes[index] = lane;
  }
  return lanes;
}

function base(name: string, cat: string, tid: number, atMs: number) {
  return { name, cat, pid: PID, tid, ts: us(atMs) };
}

function meta(name: string, tid: number, value: string): TraceEvent {
  return { ...base(name, '__metadata', tid, 0), ph: 'M', args: { name: value } };
}

function us(ms: number): number {
  return Math.round(ms * 1000);
}
