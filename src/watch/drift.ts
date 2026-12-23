import { canCompare } from '../history/policy';
import { spreadOf } from '../lab/summary';
import type { PerfRun } from '../shared/types';

/** A page that has become slower than it usually is for this user. */
export interface Drift {
  readonly metric: 'LCP' | 'TBT';
  readonly now: number;
  readonly usual: number;
  /** Earlier visits the usual figure is the median of. */
  readonly visits: number;
}

/** Fewer earlier visits than this cannot say what is usual. */
export const MIN_VISITS = 3;
/** How much worse, as a ratio and as an amount. Both must hold, so noise does not count. */
const LIMITS = { LCP: { ratio: 1.25, amount: 0.3 }, TBT: { ratio: 1.5, amount: 150 } } as const;

/**
 * Compare a visit with the same page's earlier passive visits, taken the same way.
 * Cold Runs are left out: they bypass the cache, so they are slower by design.
 */
export function detectDrift(run: PerfRun, history: readonly PerfRun[]): Drift | null {
  if (run.runType !== 'warm' || run.tags.includes('loading')) return null;
  const earlier = history.filter((r) =>
    r.id !== run.id && r.runType === 'warm' && r.timestamp < run.timestamp && canCompare(r, run).ok);
  if (earlier.length < MIN_VISITS) return null;
  for (const metric of ['LCP', 'TBT'] as const) {
    const now = run.metrics[metric].value;
    const usual = spreadOf(earlier.map((r) => r.metrics[metric].value));
    if (now === null || !usual || usual.count < MIN_VISITS) continue;
    const { ratio, amount } = LIMITS[metric];
    if (now > usual.median * ratio && now - usual.median > amount) {
      return { metric, now, usual: usual.median, visits: usual.count };
    }
  }
  return null;
}

export function describeDrift(d: Drift): string {
  const show = (v: number): string => (d.metric === 'LCP' ? `${v.toFixed(2)}s` : `${Math.round(v)}ms`);
  return `Slower than usual: ${d.metric} ${show(d.now)}, usually ${show(d.usual)} (median of ${d.visits} visits)`;
}
