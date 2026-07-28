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
 * Suppressed (dev-build) and still-loading runs are never stored. A deliberate
 * Cold Run is always kept as a baseline — even before an interaction makes it
 * non-provisional — otherwise cold history could never accumulate. Passive warm
 * runs are only kept once non-provisional, and only when they say something new:
 * without this, every popup open writes a near-identical row and the 20-run
 * window fills with duplicates instead of real baselines (R-H1).
 */
export function shouldStore(run: PerfRun, last?: PerfRun): boolean {
  if (run.score === null) return false;
  if (run.tags.includes('loading')) return false;
  if (run.runType === 'cold') return true;
  if (run.provisional) return false;
  return !isDuplicateOf(run, last);
}

/** A passive re-read of the same page state, close in time and score. */
function isDuplicateOf(run: PerfRun, last: PerfRun | undefined): boolean {
  if (!last || last.runType !== run.runType || last.navType !== run.navType) return false;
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
  if (a.runType !== b.runType) return { ok: false, reason: `different cache state (${a.runType} vs ${b.runType})` };
  if (a.navType !== b.navType) return { ok: false, reason: `different navigation type (${a.navType} vs ${b.navType})` };
  if (a.provisional !== b.provisional) {
    return { ok: false, reason: 'one run has no interaction recorded (provisional), the other does' };
  }
  return { ok: true };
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

export function pushCapped(list: readonly PerfRun[], run: PerfRun): PerfRun[] {
  return [run, ...list].slice(0, MAX_RUNS_PER_URL);
}

/** A regression is any drop in score > threshold, or a metric worsening > threshold. */
export function regressed(prev: PerfRun, curr: PerfRun): boolean {
  if (prev.score !== null && curr.score !== null && prev.score > 0) {
    if ((prev.score - curr.score) / prev.score > REGRESSION_THRESHOLD) return true;
  }
  return (['LCP', 'INP', 'CLS', 'TBT', 'FCP'] as MetricId[]).some((id) => {
    const p = prev.metrics[id].value;
    const c = curr.metrics[id].value;
    if (p === null || c === null || p <= 0) return false;
    return (c - p) / p > REGRESSION_THRESHOLD;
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
