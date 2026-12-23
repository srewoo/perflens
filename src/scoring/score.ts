import type { Grade, ScoredMetricId } from '../shared/types';
import { METRIC_CURVES, METRIC_THRESHOLDS, THROTTLED_TBT_CURVE, gradeFor } from '../shared/thresholds';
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
  /** True when there was no interaction, so only TBT speaks for responsiveness. */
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

export interface ScoreOptions {
  /** The processor was slowed, so TBT is read against the mobile curve. */
  readonly cpuSlowed?: boolean;
}

/**
 * A metric's 0–100 sub-score: its position on a log-normal curve where 90 is the
 * "good" threshold and 50 the "poor" one. `public/how-scoring.html` explains this to
 * users and must be kept in step.
 */
export function metricScore(id: ScoredMetricId, value: number, opts: ScoreOptions = {}): number {
  const curve = id === 'TBT' && opts.cpuSlowed ? THROTTLED_TBT_CURVE : METRIC_CURVES[id];
  return clamp(Math.round(logNormalScore(curve, value) * 100), 0, 100);
}

/**
 * Overall Performance score.
 *
 * Responsiveness has one slot, because scoring INP and TBT both would count the same busy
 * main thread twice. The worse of the two fills it, so one quick click cannot hide a page
 * that was blocked while it loaded. Without an INP the score is provisional. Other missing
 * metrics hand their weight to the rest.
 */
export function computePerformanceScore(
  values: MetricValues, opts: ScoreOptions = {},
): ScoreResult {
  const measured = (Object.keys(METRIC_THRESHOLDS) as ScoredMetricId[]).filter(
    (id) => typeof values[id] === 'number' && Number.isFinite(values[id]),
  );
  const provisional = !measured.includes('INP');
  const better = betterResponsiveness(values, opts);
  const present = measured.filter((id) => id !== better);
  if (present.length === 0) {
    return {
      score: 0, grade: 'poor', provisional: true, measured: false, breakdown: {}, weights: {},
    };
  }

  const totalWeight = present.reduce((sum, id) => sum + METRIC_THRESHOLDS[id].weight, 0);
  const breakdown: Record<string, number> = {};
  const weights: Record<string, number> = {};
  let weighted = 0;
  for (const id of present) {
    const weight = METRIC_THRESHOLDS[id].weight / totalWeight;
    const sub = metricScore(id, values[id] as number, opts);
    breakdown[id] = sub;
    weights[id] = round2(weight);
    weighted += sub * weight;
  }

  const score = clamp(Math.round(weighted), 0, 100);
  return { score, grade: gradeFor(score), provisional, measured: true, breakdown, weights };
}

/** Whichever of INP and TBT scored higher, when there are both. INP is kept on a tie. */
function betterResponsiveness(values: MetricValues, opts: ScoreOptions): ScoredMetricId | null {
  const { INP: inp, TBT: tbt } = values;
  if (typeof inp !== 'number' || typeof tbt !== 'number') return null;
  return metricScore('TBT', tbt, opts) < metricScore('INP', inp, opts) ? 'INP' : 'TBT';
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
