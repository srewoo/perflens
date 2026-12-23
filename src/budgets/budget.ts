import type { MetricId, PerfRun, ResourceCategory } from '../shared/types';

/**
 * Performance budgets. Pure, so the same limits give the same verdict on the
 * live reading, on stored runs and on a teammate's.
 */

export const BUDGET_KEYS = [
  'score', 'LCP', 'INP', 'CLS', 'TBT', 'FCP', 'TTFB',
  'totalKB', 'scriptKB', 'imageKB', 'thirdPartyKB', 'requests', 'errors',
] as const;
export type BudgetKey = (typeof BUDGET_KEYS)[number];

/** Every limit is a maximum, except `score`, which is a minimum. */
export type Budget = Readonly<Partial<Record<BudgetKey, number>>>;

export const BUDGET_META: Readonly<Record<BudgetKey, {
  readonly label: string; readonly unit: string; readonly step: number;
}>> = {
  score: { label: 'Score', unit: '', step: 1 },
  LCP: { label: 'LCP', unit: 's', step: 0.1 },
  INP: { label: 'INP', unit: 'ms', step: 10 },
  CLS: { label: 'CLS', unit: '', step: 0.01 },
  TBT: { label: 'TBT', unit: 'ms', step: 10 },
  FCP: { label: 'FCP', unit: 's', step: 0.1 },
  TTFB: { label: 'TTFB', unit: 'ms', step: 10 },
  totalKB: { label: 'Page weight', unit: 'KB', step: 10 },
  scriptKB: { label: 'JavaScript', unit: 'KB', step: 10 },
  imageKB: { label: 'Images', unit: 'KB', step: 10 },
  thirdPartyKB: { label: 'Third-party', unit: 'KB', step: 10 },
  requests: { label: 'Requests', unit: '', step: 1 },
  errors: { label: 'JavaScript errors', unit: '', step: 1 },
};

/** A starting point: the "good" Core Web Vitals thresholds. */
export const SUGGESTED_BUDGET: Budget = {
  score: 90, LCP: 2.5, INP: 200, CLS: 0.1, TBT: 200, totalKB: 2000,
};

export interface BudgetCheck {
  readonly key: BudgetKey;
  readonly limit: number;
  readonly actual: number | null;
  /** `unknown` when nothing was measured, which is neither a pass nor a failure. */
  readonly status: 'pass' | 'fail' | 'unknown';
}

export interface BudgetResult {
  readonly checks: readonly BudgetCheck[];
  readonly failed: number;
  readonly unknown: number;
}

interface Reading {
  readonly value: number | null;
  /** The true value may be higher: some sizes were hidden by the browser. */
  readonly atLeast?: boolean;
}

export function evaluateBudget(budget: Budget, run: PerfRun): BudgetResult {
  const checks = BUDGET_KEYS.flatMap((key): BudgetCheck[] => {
    const limit = budget[key];
    if (limit === undefined) return [];
    const { value, atLeast } = read(key, run);
    if (value === null) return [{ key, limit, actual: null, status: 'unknown' }];
    const within = key === 'score' ? value >= limit : value <= limit;
    // Over budget is over budget even when the real figure is higher still. Under it
    // proves nothing when part of the weight could not be seen.
    return [{ key, limit, actual: value, status: !within ? 'fail' : atLeast ? 'unknown' : 'pass' }];
  });
  return {
    checks,
    failed: checks.filter((c) => c.status === 'fail').length,
    unknown: checks.filter((c) => c.status === 'unknown').length,
  };
}

function read(key: BudgetKey, run: PerfRun): Reading {
  switch (key) {
    case 'score': return { value: run.score };
    case 'errors': return errorCount(run);
    case 'requests':
      return {
        value: run.resources?.rollups.reduce((sum, r) => sum + r.count, 0) ?? null,
        atLeast: run.resources?.truncated ?? false,
      };
    case 'totalKB':
      return run.resources
        ? { value: kb(run.resources.pageWeightBytes), atLeast: run.resources.pageWeightLowerBound }
        : { value: null };
    case 'scriptKB': return weightOf(run, 'script');
    case 'imageKB': return weightOf(run, 'image');
    case 'thirdPartyKB':
      return run.resources
        ? {
            value: kb(run.resources.thirdParty.transferBytes),
            atLeast: run.resources.thirdParty.hasBlindSpot || run.resources.truncated === true,
          }
        : { value: null };
    default: return { value: run.metrics[key satisfies MetricId].value };
  }
}

function weightOf(run: PerfRun, category: ResourceCategory): Reading {
  if (!run.resources) return { value: null };
  const rollup = run.resources.rollups.find((r) => r.category === category);
  return { value: kb(rollup?.transferBytes ?? 0), atLeast: (rollup?.hasBlindSpot ?? false) || run.resources.truncated === true };
}

function errorCount(run: PerfRun): Reading {
  if (!run.errors) return { value: null };
  const count = run.errors.filter((e) => e.kind !== 'resource').length;
  const check = run.categoryChecks['best-practices'].find((c) => c.id === 'no-js-errors');
  // Silence from a probe that was not listening from the start is not evidence.
  return { value: count === 0 && check?.status === 'unknown' ? null : count };
}

function kb(bytes: number): number {
  return Math.round(bytes / 1024);
}

/** Keep only usable limits from a form or from storage. */
export function cleanBudget(value: unknown): Budget {
  if (typeof value !== 'object' || value === null) return {};
  const source = value as Record<string, unknown>;
  const out: Partial<Record<BudgetKey, number>> = {};
  for (const key of BUDGET_KEYS) {
    const limit = source[key];
    if (typeof limit === 'number' && Number.isFinite(limit) && limit >= 0) out[key] = limit;
  }
  return out;
}

export function formatLimit(key: BudgetKey, value: number): string {
  const { unit } = BUDGET_META[key];
  if (key === 'CLS') return value.toFixed(3);
  return unit === 's' ? `${value.toFixed(2)}s` : `${Math.round(value)}${unit}`;
}
