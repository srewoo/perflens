import { describe, it, expect } from 'vitest';
import { scoreAccessibility, type A11yResult } from './score';

describe('scoreAccessibility', () => {
  it('scores 100 for a clean page', () => {
    const r: A11yResult = { violations: [], passNodeCount: 200 };
    expect(scoreAccessibility(r).category.score).toBe(100);
  });

  it('weights critical violations more heavily than minor ones', () => {
    const critical: A11yResult = {
      violations: [{ id: 'a', impact: 'critical', help: '', helpUrl: '', nodeCount: 5, targets: [] }],
      passNodeCount: 100,
    };
    const minor: A11yResult = {
      violations: [{ id: 'b', impact: 'minor', help: '', helpUrl: '', nodeCount: 5, targets: [] }],
      passNodeCount: 100,
    };
    expect(scoreAccessibility(critical).category.score!).toBeLessThan(
      scoreAccessibility(minor).category.score!,
    );
  });

  it('groups violations by impact', () => {
    const r: A11yResult = {
      violations: [
        { id: 'a', impact: 'critical', help: '', helpUrl: '', nodeCount: 1, targets: [] },
        { id: 'b', impact: 'moderate', help: '', helpUrl: '', nodeCount: 2, targets: [] },
      ],
      passNodeCount: 50,
    };
    const { grouped } = scoreAccessibility(r);
    expect(grouped.critical).toHaveLength(1);
    expect(grouped.moderate).toHaveLength(1);
    expect(grouped.minor).toHaveLength(0);
  });

  it('assigns a grade aligned to the 90/50 bands', () => {
    const r: A11yResult = { violations: [], passNodeCount: 10 };
    expect(scoreAccessibility(r).category.grade).toBe('good');
  });
});
