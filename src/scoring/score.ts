import type { Grade, ScoredMetricId } from '../shared/types';
import { METRIC_THRESHOLDS, gradeFor } from '../shared/thresholds';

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
  /** Per-metric 0–100 sub-scores actually used, for the explainer view. */
  readonly breakdown: Readonly<Record<string, number>>;
  /** Effective weights after any redistribution. */
  readonly weights: Readonly<Record<string, number>>;
}

/**
 * Interpolation between the good (100) and poor (0) anchors, in **log space**
 * (PRD §8.1). Metric distributions are log-normal, so the position within the
 * band is measured on ln(value); the `SHAPE` exponent then eases the curve so
 * scores fall off gently near "good" and steeply near "poor — the same
 * perceptual shape as Lighthouse, even though the absolute values differ.
 *
 * This is the exact formula documented in the bundled explainer
 * (`public/how-scoring.html`); the two must never drift apart.
 */
const SHAPE = 1.5;

export function metricScore(id: ScoredMetricId, value: number): number {
  const t = METRIC_THRESHOLDS[id];
  if (value <= t.good) return 100;
  if (value >= t.poor) return 0;
  // Position within the band on a logarithmic scale (0 at good, 1 at poor).
  const ratio =
    (Math.log(value) - Math.log(t.good)) / (Math.log(t.poor) - Math.log(t.good));
  const shaped = Math.pow(clamp(ratio, 0, 1), SHAPE);
  return clamp(Math.round((1 - shaped) * 100), 0, 100);
}

/**
 * Compute the overall Performance score.
 * INP requires interaction; when absent, its 25% is redistributed
 * proportionally across the remaining metrics and the result is provisional
 * (PRD §8.2). A provisional score must never be stored or compared.
 */
export function computePerformanceScore(values: MetricValues): ScoreResult {
  const present = (Object.keys(METRIC_THRESHOLDS) as ScoredMetricId[]).filter(
    (id) => typeof values[id] === 'number' && Number.isFinite(values[id] as number),
  );

  const hasInp = present.includes('INP');
  const provisional = !hasInp;

  if (present.length === 0) {
    return { score: 0, grade: 'poor', provisional: true, breakdown: {}, weights: {} };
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
  return { score, grade: gradeFor(score), provisional, breakdown, weights };
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
