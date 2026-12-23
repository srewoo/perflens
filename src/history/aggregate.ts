import type { MetricId, PerfRun } from '../shared/types';
import { canCompare, describeRunType } from './policy';

/**
 * Aggregation over stored runs (PRD F9).
 *
 * A single reading of a real session is noisy — CLS accumulates, INP depends on
 * what the user happened to click, and the machine is doing other things. Reading
 * one number and treating it as "the score" is the mistake this module exists to
 * prevent: the same page can read 62 and 84 minutes apart with nothing having
 * changed. Lighthouse recommends a median of five runs for the same reason.
 *
 * Everything here is a median or an interquartile range, never a mean: one 8s
 * outlier from a cold cache or a busy CPU should not move the summary, and with
 * as few as five samples a mean is entirely at its mercy.
 */

/** A set of runs the comparability gate says can legitimately be pooled. */
export interface RunCohort {
  /** Runs in the cohort, newest first. */
  readonly runs: readonly PerfRun[];
  /** Plain-language description of what makes them alike, e.g. "cold · hard". */
  readonly label: string;
}

export interface MetricSummary {
  readonly id: MetricId;
  readonly median: number;
  /** 25th and 75th percentile — how much this metric moves between runs. */
  readonly p25: number;
  readonly p75: number;
  readonly samples: number;
}

export interface Aggregate {
  readonly label: string;
  readonly runCount: number;
  /** Median score across the cohort, or null when no run carries a score. */
  readonly medianScore: number | null;
  readonly p25Score: number | null;
  readonly p75Score: number | null;
  readonly metrics: readonly MetricSummary[];
  /** Scores oldest-first, for a sparkline. Runs without a score are omitted. */
  readonly scoreTrend: readonly number[];
  /**
   * True when the cohort's scores are spread widely enough that a single reading
   * should not be quoted on its own.
   */
  readonly noisy: boolean;
}

/** Below this many runs, a median is not yet worth more than the latest reading. */
export const MIN_COHORT = 3;
/** Score IQR at or above which the cohort is called noisy. */
export const NOISY_SPREAD = 10;

const METRIC_IDS: readonly MetricId[] = ['LCP', 'INP', 'CLS', 'TBT', 'FCP', 'TTFB'];

/**
 * Pool the largest set of runs that are mutually comparable with the newest run.
 *
 * Pooling everything stored for a URL would average a cold run against a warm
 * one and a provisional score against a final one — exactly the mixing the
 * comparability gate exists to prevent. So the cohort is anchored on the newest
 * run and only admits runs `canCompare` accepts against it.
 */
export function cohortFor(runs: readonly PerfRun[]): RunCohort {
  const anchor = runs[0];
  if (!anchor) return { runs: [], label: 'no runs' };
  const members = runs.filter((r) => r.id === anchor.id || canCompare(anchor, r).ok);
  return { runs: members, label: describe(anchor) };
}

function describe(run: PerfRun): string {
  const parts = [describeRunType(run.runType), run.navType === 'soft' ? 'route change' : 'full load'];
  if (run.provisional) parts.push('provisional');
  return parts.join(' · ');
}

/** Summarise a cohort. Returns null when there is too little to summarise. */
export function aggregate(cohort: RunCohort): Aggregate | null {
  if (cohort.runs.length < MIN_COHORT) return null;

  const scores = cohort.runs
    .map((r) => r.score)
    .filter((s): s is number => s !== null);

  // Oldest-first so a sparkline reads left-to-right in time.
  const scoreTrend = [...cohort.runs]
    .reverse()
    .map((r) => r.score)
    .filter((s): s is number => s !== null);

  const metrics = METRIC_IDS.map((id) => summarise(id, cohort.runs)).filter(
    (m): m is MetricSummary => m !== null,
  );

  const p25Score = scores.length > 0 ? percentile(scores, 0.25) : null;
  const p75Score = scores.length > 0 ? percentile(scores, 0.75) : null;

  return {
    label: cohort.label,
    runCount: cohort.runs.length,
    medianScore: scores.length > 0 ? Math.round(percentile(scores, 0.5)) : null,
    p25Score: p25Score === null ? null : Math.round(p25Score),
    p75Score: p75Score === null ? null : Math.round(p75Score),
    metrics,
    scoreTrend,
    noisy:
      p25Score !== null && p75Score !== null && p75Score - p25Score >= NOISY_SPREAD,
  };
}

function summarise(id: MetricId, runs: readonly PerfRun[]): MetricSummary | null {
  const values = runs
    .map((r) => r.metrics[id]?.value)
    .filter((v): v is number => typeof v === 'number');
  if (values.length === 0) return null;
  return {
    id,
    median: round(id, percentile(values, 0.5)),
    p25: round(id, percentile(values, 0.25)),
    p75: round(id, percentile(values, 0.75)),
    samples: values.length,
  };
}

/**
 * Linear-interpolated percentile over an unsorted sample.
 *
 * Interpolating rather than picking the nearest rank matters at these sample
 * sizes: with four runs, a nearest-rank p75 is just "the second worst", which
 * jumps discontinuously as runs are added.
 */
export function percentile(values: readonly number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0] as number;
  const pos = (sorted.length - 1) * q;
  const lower = Math.floor(pos);
  const upper = Math.ceil(pos);
  const low = sorted[lower] as number;
  if (lower === upper) return low;
  return low + ((sorted[upper] as number) - low) * (pos - lower);
}

/** Keep each metric at its own display precision so the UI needn't re-round. */
function round(id: MetricId, value: number): number {
  if (id === 'CLS') return Math.round(value * 1000) / 1000;
  if (id === 'LCP' || id === 'FCP') return Math.round(value * 100) / 100;
  return Math.round(value);
}
