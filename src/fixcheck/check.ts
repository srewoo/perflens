import type { Finding, PerfRun } from '../shared/types';

/** A finding the user took to a coding agent, remembered so the result can be checked. */
export interface TrackedFix {
  readonly findingId: string;
  readonly title: string;
  readonly at: number;
  /** The score when the prompt was copied. */
  readonly scoreThen: number | null;
}

export interface FixStatus {
  readonly fix: TrackedFix;
  /** `unknown` when this reading cannot tell, such as while the page is loading. */
  readonly status: 'fixed' | 'still-there' | 'unknown';
}

export const MAX_FIXES_PER_PAGE = 10;

export function track(fixes: readonly TrackedFix[], finding: Finding, run: PerfRun): TrackedFix[] {
  const fix: TrackedFix = {
    findingId: finding.id, title: finding.title, at: run.timestamp, scoreThen: run.score,
  };
  return [fix, ...fixes.filter((f) => f.findingId !== finding.id)].slice(0, MAX_FIXES_PER_PAGE);
}

/**
 * Whether each tracked finding is still reported. A reading with no findings at all
 * because nothing could be scored proves nothing, so it answers `unknown`.
 */
export function checkFixes(fixes: readonly TrackedFix[], run: PerfRun): FixStatus[] {
  const conclusive = run.loaded && run.score !== null;
  const present = new Set(run.findings.map((f) => f.id));
  return fixes.map((fix): FixStatus => ({
    fix,
    status: !conclusive ? 'unknown' : present.has(fix.findingId) ? 'still-there' : 'fixed',
  }));
}
