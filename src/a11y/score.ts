import type { CategoryScore } from '../shared/types';

/**
 * Accessibility scoring from axe-core results (PRD §8.4). Violations are
 * weighted by impact and normalised against the number of checkable nodes, so
 * a page with many passing elements isn't punished as hard as a tiny broken one.
 */

export type AxeImpact = 'critical' | 'serious' | 'moderate' | 'minor';

export interface A11yViolation {
  readonly id: string;
  readonly impact: AxeImpact;
  readonly help: string;
  readonly helpUrl: string;
  readonly nodeCount: number;
  /** CSS selectors for the offending nodes (for highlight-on-page). */
  readonly targets: readonly string[];
}

export interface A11yResult {
  readonly violations: readonly A11yViolation[];
  /** Total nodes that passed a check — the denominator for normalisation. */
  readonly passNodeCount: number;
}

const IMPACT_WEIGHT: Record<AxeImpact, number> = {
  critical: 10, serious: 6, moderate: 3, minor: 1,
};

export function scoreAccessibility(result: A11yResult): {
  category: CategoryScore;
  grouped: Readonly<Record<AxeImpact, A11yViolation[]>>;
} {
  const penalty = result.violations.reduce(
    (sum, v) => sum + IMPACT_WEIGHT[v.impact] * v.nodeCount,
    0,
  );
  // Denominator: penalty + passing nodes. All-pass → 100; heavy violations → low.
  const denom = penalty + Math.max(result.passNodeCount, 1);
  const score = Math.round(100 * (1 - penalty / denom));

  return {
    category: {
      category: 'accessibility',
      score,
      confidence: 'high',
      grade: score >= 90 ? 'good' : score >= 50 ? 'average' : 'poor',
    },
    grouped: groupByImpact(result.violations),
  };
}

function groupByImpact(
  violations: readonly A11yViolation[],
): Record<AxeImpact, A11yViolation[]> {
  const g: Record<AxeImpact, A11yViolation[]> = { critical: [], serious: [], moderate: [], minor: [] };
  for (const v of violations) g[v.impact].push(v);
  return g;
}
