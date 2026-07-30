import type { Band, Grade, MetricId, ScoredMetricId } from './types';
import type { MetricCurve } from '../scoring/statistics';

/**
 * Scoring configuration (PRD §8). Kept as data so the in-product
 * "How is this calculated?" explainer (PRD F2 AC) renders from the same source.
 */

export interface MetricThreshold {
  /** Weight within the Performance category (must sum to 1 across metrics). */
  readonly weight: number;
  /** Value at or below which the metric is in the Web Vitals "good" band. */
  readonly good: number;
  /** Value at or above which the metric is in the "poor" band. */
  readonly poor: number;
  readonly unit: 'ms' | 's' | 'score';
}

/** Metric weights and good/poor band anchors — PRD §8.1. TTFB is shown, not scored. */
export const METRIC_THRESHOLDS: Readonly<Record<ScoredMetricId, MetricThreshold>> = {
  LCP: { weight: 0.3, good: 2.5, poor: 4.0, unit: 's' },
  INP: { weight: 0.25, good: 200, poor: 500, unit: 'ms' },
  CLS: { weight: 0.2, good: 0.1, poor: 0.25, unit: 'score' },
  TBT: { weight: 0.15, good: 200, poor: 600, unit: 'ms' },
  FCP: { weight: 0.1, good: 1.8, poor: 3.0, unit: 's' },
};

/**
 * Log-normal curve anchors per metric, in the metric's native unit — the
 * population the score refers to. Values are Lighthouse's, derived from HTTP
 * Archive; INP's follow the Core Web Vitals thresholds on the same convention
 * (good → 0.90, poor → 0.50) since Lighthouse has no lab INP to borrow from.
 *
 * These are deliberately *not* the band boundaries above. A "good" LCP of 2.5s
 * scores 90, not 100 — it is the entry price to the good band, not perfection.
 * Conflating the two is what made the old score uncalibrated.
 */
export const METRIC_CURVES: Readonly<Record<ScoredMetricId, MetricCurve>> = {
  LCP: { p10: 2.5, median: 4.0 },
  INP: { p10: 200, median: 500 },
  CLS: { p10: 0.1, median: 0.25 },
  TBT: { p10: 200, median: 1200 },
  FCP: { p10: 1.8, median: 3.0 },
};

/** Weighted metrics, in display order. */
export const METRIC_ORDER: readonly ScoredMetricId[] = ['LCP', 'INP', 'CLS', 'TBT', 'FCP'];

/** All metrics shown in the live list, in display order (adds TTFB). */
export const DISPLAY_ORDER: readonly MetricId[] = ['LCP', 'INP', 'CLS', 'TBT', 'FCP', 'TTFB'];

/**
 * Web Vitals band boundaries (good / needs-improvement / poor).
 * Independent of the scoring curve; used for the coloured band chips.
 * TTFB anchors follow web.dev guidance (good ≤ 800ms, poor ≥ 1800ms).
 */
export const BAND_BOUNDARIES: Readonly<Record<MetricId, { good: number; poor: number }>> = {
  LCP: { good: 2.5, poor: 4.0 },
  INP: { good: 200, poor: 500 },
  CLS: { good: 0.1, poor: 0.25 },
  TBT: { good: 200, poor: 600 },
  FCP: { good: 1.8, poor: 3.0 },
  TTFB: { good: 800, poor: 1800 },
};

export function bandFor(id: MetricId, value: number): Band {
  const b = BAND_BOUNDARIES[id];
  if (value <= b.good) return 'good';
  if (value >= b.poor) return 'poor';
  return 'needs-improvement';
}

/** Grade bands aligned to Lighthouse boundaries (PRD §8.3, decision D-2). */
export function gradeFor(score: number): Grade {
  if (score >= 90) return 'good';
  if (score >= 50) return 'average';
  return 'poor';
}
