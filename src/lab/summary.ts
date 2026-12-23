import type { Finding, MetricId, PerfRun } from '../shared/types';

/**
 * What several runs of one page say together. One run is a sample: the same page
 * reloaded twice differs by more than most fixes gain.
 */

export interface Spread {
  readonly median: number;
  readonly min: number;
  readonly max: number;
  readonly count: number;
}

export type Measure = MetricId | 'score';
export const MEASURES: readonly Measure[] = ['score', 'LCP', 'FCP', 'TBT', 'CLS', 'INP', 'TTFB'];

export interface RepeatSummary {
  readonly runs: number;
  readonly spreads: Readonly<Partial<Record<Measure, Spread>>>;
}

export function spreadOf(values: readonly (number | null)[]): Spread | null {
  const sorted = values.filter((v): v is number => v !== null).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1
    ? sorted[mid] as number
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
  return {
    median, min: sorted[0] as number, max: sorted[sorted.length - 1] as number, count: sorted.length,
  };
}

const valueOf = (run: PerfRun, measure: Measure): number | null =>
  measure === 'score' ? run.score : run.metrics[measure].value;

export function summarizeRuns(runs: readonly PerfRun[]): RepeatSummary {
  const spreads: Partial<Record<Measure, Spread>> = {};
  for (const measure of MEASURES) {
    const spread = spreadOf(runs.map((r) => valueOf(r, measure)));
    if (spread) spreads[measure] = spread;
  }
  return { runs: runs.length, spreads };
}

/** Differences smaller than these are not worth reporting, whatever the runs say. */
const SMALLEST: Readonly<Record<Measure, number>> = {
  score: 2, LCP: 0.1, FCP: 0.1, TBT: 30, CLS: 0.01, INP: 16, TTFB: 30,
};

export interface ExperimentRow {
  readonly measure: Measure;
  readonly before: number | null;
  readonly after: number | null;
  /** How far apart the runs taken the same way were. A change inside this is noise. */
  readonly noise: number;
  readonly verdict: 'better' | 'worse' | 'same' | 'unknown';
}

export interface ExperimentResult {
  readonly title: string;
  readonly blocked: readonly string[];
  readonly runsEach: number;
  readonly estimate: Finding['estimatedGain'];
  readonly rows: readonly ExperimentRow[];
}

/** The page as it is against the page without something, measure by measure. */
export function compareRuns(
  before: readonly PerfRun[], after: readonly PerfRun[],
): ExperimentRow[] {
  return MEASURES.filter((m) => m !== 'INP').map((measure): ExperimentRow => {
    const a = spreadOf(before.map((r) => valueOf(r, measure)));
    const b = spreadOf(after.map((r) => valueOf(r, measure)));
    const noise = Math.max(a ? a.max - a.min : 0, b ? b.max - b.min : 0, SMALLEST[measure]);
    if (!a || !b) {
      return { measure, before: a?.median ?? null, after: b?.median ?? null, noise, verdict: 'unknown' };
    }
    const change = b.median - a.median;
    const improved = measure === 'score' ? change > 0 : change < 0;
    return {
      measure, before: a.median, after: b.median, noise,
      verdict: Math.abs(change) <= noise ? 'same' : improved ? 'better' : 'worse',
    };
  });
}
