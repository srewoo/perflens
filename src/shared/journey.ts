import type { PerfRun } from './types';

/** A flow through a site, recorded one view at a time. */
export interface JourneyStep {
  readonly visitId: string;
  readonly url: string;
  readonly title: string;
  /** A page load, or a route change inside an app. */
  readonly kind: 'load' | 'route';
  readonly score: number | null;
  readonly lcp: number | null;
  readonly inp: number | null;
  readonly cls: number | null;
  readonly tbt: number | null;
}

export interface Journey {
  readonly active: boolean;
  readonly startedAt: number;
  readonly steps: readonly JourneyStep[];
}

export const MAX_STEPS = 30;

/**
 * Add a view, or bring its numbers up to date. INP and CLS keep growing while a view is
 * open, so the last reading of each one is the one that counts.
 */
export function withStep(journey: Journey, run: PerfRun): Journey {
  const step: JourneyStep = {
    visitId: run.id, url: run.url, title: run.title, kind: run.navType === 'soft' ? 'route' : 'load',
    score: run.score, lcp: run.metrics.LCP.value, inp: run.metrics.INP.value,
    cls: run.metrics.CLS.value, tbt: run.metrics.TBT.value,
  };
  const at = journey.steps.findIndex((s) => s.visitId === step.visitId);
  if (at >= 0) return { ...journey, steps: journey.steps.map((s, i) => (i === at ? step : s)) };
  if (journey.steps.length >= MAX_STEPS) return journey;
  return { ...journey, steps: [...journey.steps, step] };
}

/** The step a user would feel most, by its slowest paint. */
export function slowestStep(journey: Journey): JourneyStep | null {
  return journey.steps.reduce<JourneyStep | null>(
    (worst, s) => (s.lcp !== null && (worst?.lcp ?? -1) < s.lcp ? s : worst), null);
}
