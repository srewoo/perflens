import type { Grade, ScoredMetricId } from '../shared/types';
import { METRIC_CURVES, METRIC_THRESHOLDS, gradeFor } from '../shared/thresholds';
import { logNormalScore } from './statistics';

/**
 * Pure PerfLens scoring (PRD §8). No DOM, no chrome APIs — this is the
 * release-blocking accuracy gate (NFR-7) and is unit-tested in isolation.
 */

/** A metric value keyed by id. `null`/absent means "not recorded". */
export type MetricValues = Partial<Record<ScoredMetricId, number | null>>;

export interface ScoreResult {
  /** 0–100, rounded. */
  readonly score: number;
  readonly grade: Grade;
  /** True when INP was absent and its weight was redistributed (PRD §8.2). */
  readonly provisional: boolean;
  /**
   * False when not one metric was recorded, so `score` carries no information.
   *
   * "Nothing could be measured" and "this page is as slow as the web gets" are
   * different statements that both used to come out as 0/poor, which reads to the
   * user as a verdict on a page PerfLens never actually saw.
   */
  readonly measured: boolean;
  /** Per-metric 0–100 sub-scores actually used, for the explainer view. */
  readonly breakdown: Readonly<Record<string, number>>;
  /** Effective weights after any redistribution. */
  readonly weights: Readonly<Record<string, number>>;
}

/**
 * A metric's 0–100 sub-score: its position in the log-normal distribution of
 * that metric across real sites (PRD §8.1). 90 means "as fast as the fastest
 * 10% of the web", 50 means "median". See `statistics.ts` for why this replaced
 * an anchor-interpolated curve, and `public/how-scoring.html` for the
 * user-facing explanation — the two must never drift apart.
 */
export function metricScore(id: ScoredMetricId, value: number): number {
  return clamp(Math.round(logNormalScore(METRIC_CURVES[id], value) * 100), 0, 100);
}

/**
 * Compute the overall Performance score.
 * INP requires interaction; when absent, its 25% is redistributed
 * proportionally across the remaining metrics and the result is provisional
 * (PRD §8.2). A provisional score must never be stored or compared.
 */
export function computePerformanceScore(values: MetricValues): ScoreResult {
  const present = (Object.keys(METRIC_THRESHOLDS) as ScoredMetricId[]).filter(
    (id) => typeof values[id] === 'number' && Number.isFinite(values[id]),
  );

  const hasInp = present.includes('INP');
  const provisional = !hasInp;

  if (present.length === 0) {
    return {
      score: 0, grade: 'poor', provisional: true, measured: false,
      breakdown: {}, weights: {},
    };
  }

  // Redistribute weight proportionally across the metrics we actually have.
  const totalWeight = present.reduce((sum, id) => sum + METRIC_THRESHOLDS[id].weight, 0);

  const breakdown: Record<string, number> = {};
  const weights: Record<string, number> = {};
  let weighted = 0;

  for (const id of present) {
    const effWeight = METRIC_THRESHOLDS[id].weight / totalWeight;
    const sub = metricScore(id, values[id] as number);
    breakdown[id] = sub;
    weights[id] = round2(effWeight);
    weighted += sub * effWeight;
  }

  const score = clamp(Math.round(weighted), 0, 100);
  return { score, grade: gradeFor(score), provisional, measured: true, breakdown, weights };
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
