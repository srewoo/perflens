import type { Band, Grade, MetricId, ScoredMetricId } from './types';

/**
 * Scoring configuration (PRD §8). Kept as data so the in-product
 * "How is this calculated?" explainer (PRD F2 AC) renders from the same source.
 */

export interface MetricThreshold {
  /** Weight within the Performance category (must sum to 1 across metrics). */
  readonly weight: number;
  /** Value at or below which the metric scores 100. */
  readonly good: number;
  /** Value at or above which the metric scores 0. */
  readonly poor: number;
  readonly unit: 'ms' | 's' | 'score';
}

/** Metric weights and good/poor anchors — PRD §8.1. TTFB is shown, not scored. */
export const METRIC_THRESHOLDS: Readonly<Record<ScoredMetricId, MetricThreshold>> = {
  LCP: { weight: 0.3, good: 2.5, poor: 4.0, unit: 's' },
  INP: { weight: 0.25, good: 200, poor: 500, unit: 'ms' },
  CLS: { weight: 0.2, good: 0.1, poor: 0.25, unit: 'score' },
  TBT: { weight: 0.15, good: 200, poor: 600, unit: 'ms' },
  FCP: { weight: 0.1, good: 1.8, poor: 3.0, unit: 's' },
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
