import type { ResourceIssue, ResourceIssueKind } from '../shared/types';

/** Estimated gain for a group of issues of one kind. Pure. */

export type Interval = readonly [start: number, end: number];

/** When the page reached each milestone, ms. Null when it was not measured. */
export interface Milestones {
  readonly fcp: number | null;
  readonly lcp: number | null;
  readonly load: number | null;
}

/**
 * What a kind of issue holds up. Fixing it cannot save more than the milestone itself
 * took, whatever the individual resources add up to.
 */
const HOLDS_UP: Readonly<Record<ResourceIssueKind, keyof Milestones>> = {
  'render-blocking': 'fcp',
  'oversized-image': 'lcp',
  'oversized-render': 'lcp',
  'legacy-image-format': 'lcp',
  'missing-lazy-loading': 'lcp',
  'redirect-chain': 'load',
  'large-third-party': 'load',
  'slow-resource': 'load',
};

/** Wall-clock time covered by at least one interval. */
export function unionLength(intervals: readonly Interval[]): number {
  let total = 0;
  let reach = -Infinity;
  for (const [start, end] of [...intervals].sort((a, b) => a[0] - b[0])) {
    if (end <= reach) continue;
    total += end - Math.max(start, reach);
    reach = end;
  }
  return total;
}

/**
 * Waiting overlaps: ten blocking files fetched in parallel cost what the slowest one
 * does, so issues that know when they happened are merged on the timeline. Bandwidth
 * does not: bytes share one connection, so transfer time adds up.
 */
export function estimateGainMs(
  kind: ResourceIssueKind, issues: readonly ResourceIssue[], milestones: Milestones,
): number {
  const spans = issues.flatMap((i) => (i.span ? [i.span] : []));
  const transfer = issues.reduce((sum, i) => sum + (i.span ? 0 : i.timeCostMs), 0);
  const cap = milestones[HOLDS_UP[kind]] ?? milestones.load ?? Infinity;
  return Math.round(Math.min(unionLength(spans) + transfer, cap));
}
