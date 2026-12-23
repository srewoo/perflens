import { describeConditions, sameConditions } from '../shared/conditions';
import { cpuSlowed } from '../shared/throttle';
import type { MetricId, PerfRun } from '../shared/types';

/**
 * Pure history policy (PRD F9). No chrome APIs — the storage layer (store.ts)
 * applies these decisions. Keeping them pure makes the cap/LRU/comparison
 * rules (R-H1, R-H2, R-H3) directly testable.
 */

export const MAX_RUNS_PER_URL = 20; // R-H1
export const PER_RUN_BUDGET = 50 * 1024; // R-H1
export const GLOBAL_BUDGET = 8 * 1024 * 1024; // R-H1
export const REGRESSION_THRESHOLD = 0.1; // R-H3 (>10%)
/** Two passive reads closer together than this are the same observation. */
export const MIN_WRITE_INTERVAL_MS = 60_000;
/** …unless the score actually moved by at least this much. */
export const MEANINGFUL_SCORE_DELTA = 3;

/**
 * Suppressed (dev-build) and still-loading runs are never stored. A Cold Run is always
 * kept. A passive reading is kept too, provisional or not, since clicking the page closes
 * the popup and would otherwise leave History empty. It is kept only when it says
 * something new, and `capRuns` drops passive readings before any baseline (R-H1).
 *
 * `last` is the stored reading of the same view when there is one, which this run then
 * replaces, and otherwise the newest run.
 */
export function shouldStore(run: PerfRun, last?: PerfRun): boolean {
  if (run.score === null) return false;
  if (run.tags.includes('loading')) return false;
  // The surface no longer knows this view was a Cold Run. Keep what was measured then.
  if (last?.id === run.id && last.runType !== run.runType) return false;
  // A view already stored is rewritten only when it has something new to say.
  return !isDuplicateOf(run, last);
}

const METRICS: readonly MetricId[] = ['LCP', 'INP', 'CLS', 'TBT', 'FCP', 'TTFB'];

/** A passive re-read of the same page state, close in time and score. */
function isDuplicateOf(run: PerfRun, last: PerfRun | undefined): boolean {
  if (!last || last.runType !== run.runType || last.navType !== run.navType) return false;
  // The same view is rewritten whenever a number on it moved, whatever the score did.
  if (last.id === run.id) return METRICS.every((id) => last.metrics[id].value === run.metrics[id].value);
  if (run.runType === 'cold') return false;
  const elapsed = run.timestamp - last.timestamp;
  if (elapsed < 0 || elapsed >= MIN_WRITE_INTERVAL_MS) return false;
  if (last.score === null || run.score === null) return false;
  return Math.abs(run.score - last.score) < MEANINGFUL_SCORE_DELTA;
}

/**
 * Comparison is only offered between runs of the same run type + nav type
 * (R-H2). A provisional run can be compared only to another provisional run —
 * their scores share the same INP-redistributed basis; mixing a provisional
 * with a non-provisional run would compare unlike numbers.
 */
export function canCompare(a: PerfRun, b: PerfRun): { ok: boolean; reason?: string } {
  // The scoring curve changed in schema v3 (calibrated to a real population), so
  // a v2 score and a v3 score are different quantities that happen to share a
  // range. Their *metrics* are still valid and still shown — only the comparison
  // is refused, which is better than silently reporting a phantom regression.
  if (a.schemaVersion !== b.schemaVersion) {
    return {
      ok: false,
      reason: `recorded under different scoring versions (v${a.schemaVersion} vs v${b.schemaVersion}) — the score curve changed between them`,
    };
  }
  // Throttled and un-throttled readings measure different machines by design —
  // that is the entire point of throttling — so they are never comparable.
  if (!sameConditions(a.context, b.context)) {
    return {
      ok: false,
      reason: `different conditions (${describeConditions(a.context)} vs ${describeConditions(b.context)})`,
    };
  }
  if (a.runType !== b.runType) {
    return { ok: false, reason: `${describeRunType(a.runType)} vs ${describeRunType(b.runType)}` };
  }
  const caches = [a.context.cache, b.context.cache];
  if (caches.includes('cold') && caches.includes('warm')) {
    return { ok: false, reason: 'one loaded from the network, the other from the HTTP cache' };
  }
  // Slowing the CPU narrows the gap between machines, though it does not close it. A
  // slower network alone leaves the processors as different as they were.
  if (!cpuSlowed(a.context.throttle) && differentDevice(a, b)) {
    return { ok: false, reason: 'measured on different hardware at full CPU speed' };
  }
  if (a.navType !== b.navType) return { ok: false, reason: `different navigation type (${a.navType} vs ${b.navType})` };
  if (a.provisional !== b.provisional) {
    return { ok: false, reason: 'one run has no interaction recorded (provisional), the other does' };
  }
  return { ok: true };
}

function differentDevice(a: PerfRun, b: PerfRun): boolean {
  const differs = (x: number | null, y: number | null): boolean => x !== null && y !== null && x !== y;
  return differs(a.context.deviceCores, b.context.deviceCores)
    || differs(a.context.deviceMemoryGb, b.context.deviceMemoryGb);
}

/** What the user did, rather than a claim about the cache that `context.cache` makes. */
export function describeRunType(type: PerfRun['runType']): string {
  return type === 'cold' ? 'Cold Run' : 'passive reading';
}

/** Trim a run to fit the per-run budget (metrics + findings + top-30 resources). */
export function trimToBudget(run: PerfRun): PerfRun {
  let trimmed: PerfRun = run;
  if (run.findings.length > 8) {
    trimmed = { ...trimmed, findings: trimmed.findings.slice(0, 8) };
  }
  if (trimmed.resources && trimmed.resources.issues.length > 30) {
    trimmed = { ...trimmed, resources: { ...trimmed.resources, issues: trimmed.resources.issues.slice(0, 30) } };
  }
  if (byteLength(trimmed) > PER_RUN_BUDGET) {
    // Last resort: drop the resource analysis; metrics + findings are the core.
    trimmed = { ...trimmed, resources: null };
  }
  return trimmed;
}

/**
 * Drop runs over the cap, newest first in and out. Browsing must not push out a baseline
 * somebody took on purpose, so unnamed passive readings go before anything else.
 */
export function capRuns(newestFirst: readonly PerfRun[]): PerfRun[] {
  const kept = [...newestFirst];
  while (kept.length > MAX_RUNS_PER_URL) {
    const passive = kept.map((r) => r.runType === 'warm' && !r.label).lastIndexOf(true);
    // Never the run just added, or a full list of baselines would refuse new readings.
    kept.splice(passive > 0 ? passive : kept.length - 1, 1);
  }
  return kept;
}

/** Changes smaller than these are noise, however large they are as a percentage. */
const SMALLEST_CHANGE: Readonly<Partial<Record<MetricId, number>>> = {
  LCP: 0.1, FCP: 0.1, INP: 16, CLS: 0.01, TBT: 30,
};

/** A regression is any drop in score > threshold, or a metric worsening > threshold. */
export function regressed(prev: PerfRun, curr: PerfRun): boolean {
  // Scores from different schema versions sit on different curves; a diff across
  // that boundary would report a regression that never happened.
  if (prev.schemaVersion !== curr.schemaVersion) return false;
  if (prev.score !== null && curr.score !== null && prev.score > 0) {
    if ((prev.score - curr.score) / prev.score > REGRESSION_THRESHOLD) return true;
  }
  return (['LCP', 'INP', 'CLS', 'TBT', 'FCP'] as MetricId[]).some((id) => {
    const p = prev.metrics[id].value;
    const c = curr.metrics[id].value;
    if (p === null || c === null || c - p < (SMALLEST_CHANGE[id] ?? 0)) return false;
    // An interaction changed by a scan says nothing about the page.
    if (id === 'INP' && [prev, curr].some((r) => r.tags.includes('a11y-scanned'))) return false;
    return c - p > p * REGRESSION_THRESHOLD;
  });
}

/** Pick URL keys to evict (oldest last-touched first) until under the global cap. */
export function evictionPlan(
  usage: readonly { url: string; bytes: number; lastTs: number }[],
): string[] {
  const total = usage.reduce((s, u) => s + u.bytes, 0);
  if (total <= GLOBAL_BUDGET) return [];
  const byOldest = [...usage].sort((a, b) => a.lastTs - b.lastTs);
  const evict: string[] = [];
  let running = total;
  for (const u of byOldest) {
    if (running <= GLOBAL_BUDGET) break;
    evict.push(u.url);
    running -= u.bytes;
  }
  return evict;
}

export function byteLength(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}
