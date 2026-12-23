import type { PerfRun } from '../shared/types';
import { percentile } from './aggregate';

/** Runs grouped by the name they were given: the trend that matters across releases. */

export interface LabelSummary {
  readonly label: string;
  readonly runs: number;
  /** Names of the people whose runs are in here, empty for your own. */
  readonly from: readonly string[];
  readonly medianScore: number | null;
  readonly medianLcp: number | null;
  readonly latest: number;
  /** Change in median score from the previous name. Null when not comparable. */
  readonly delta: number | null;
}

/** What has to match for two readings to belong in one trend line. */
function conditions(run: PerfRun): string {
  return [run.schemaVersion, run.runType, run.navType, run.provisional, run.context.throttle].join('|');
}

/**
 * Oldest name first. Only runs taken under the same conditions as the newest labelled
 * run are counted, so a slowed-down run is never plotted against one at full speed.
 */
export function trendByLabel(runs: readonly PerfRun[]): LabelSummary[] {
  const labelled = runs.filter((r) => r.label && r.score !== null);
  const newest = labelled.reduce<PerfRun | null>(
    (a, b) => (a === null || b.timestamp > a.timestamp ? b : a), null,
  );
  if (!newest) return [];

  const groups = new Map<string, PerfRun[]>();
  for (const run of labelled) {
    if (conditions(run) !== conditions(newest)) continue;
    const label = run.label as string;
    groups.set(label, [...(groups.get(label) ?? []), run]);
  }

  const ordered = [...groups]
    .map(([label, members]) => summarize(label, members))
    .sort((a, b) => a.latest - b.latest);
  return ordered.map((s, i) => {
    const before = ordered[i - 1]?.medianScore ?? null;
    return {
      ...s, delta: before === null || s.medianScore === null ? null : s.medianScore - before,
    };
  });
}

function summarize(label: string, runs: readonly PerfRun[]): LabelSummary {
  return {
    label,
    runs: runs.length,
    from: [...new Set(runs.flatMap((r) => (r.importedFrom ? [r.importedFrom] : [])))],
    medianScore: median(runs.map((r) => r.score), 0),
    medianLcp: median(runs.map((r) => r.metrics.LCP.value), 2),
    latest: Math.max(...runs.map((r) => r.timestamp)),
    delta: null,
  };
}

function median(values: readonly (number | null)[], digits: number): number | null {
  const known = values.filter((v): v is number => v !== null);
  return known.length === 0 ? null : Number(percentile(known, 0.5).toFixed(digits));
}
