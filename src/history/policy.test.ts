import { describe, it, expect } from 'vitest';
import {
  shouldStore, canCompare, capRuns, regressed, evictionPlan, MAX_RUNS_PER_URL,
  MIN_WRITE_INTERVAL_MS,
} from './policy';
import { buildRun } from '../scoring/build-run';
import type { CollectorSnapshot } from '../shared/messages';
import type { PerfRun } from '../shared/types';
import { snapshot } from '../test/fixtures';

const snap: CollectorSnapshot = snapshot();
const mk = (over: Partial<CollectorSnapshot>, runType: 'cold' | 'warm' = 'cold'): PerfRun =>
  buildRun({ ...snap, ...over }, { id: Math.random().toString(), timestamp: Date.now(), runType });

describe('shouldStore', () => {
  it('keeps a Cold Run even when provisional (deliberate baseline)', () => {
    expect(shouldStore(mk({ inp: null, interacted: false }, 'cold'))).toBe(true);
  });
  it('keeps a provisional passive reading, since clicking the page closes the popup', () => {
    expect(shouldStore(mk({ inp: null, interacted: false }, 'warm'))).toBe(true);
  });
  it('keeps a non-provisional warm run', () => {
    expect(shouldStore(mk({}, 'warm'))).toBe(true);
  });
  it('never stores a run captured before load', () => {
    expect(shouldStore(mk({ loaded: false }, 'cold'))).toBe(false);
  });

  it('drops a passive re-read of the same page state (dedupe, R-H1)', () => {
    const first = mk({}, 'warm');
    const again: PerfRun = { ...first, id: 'later', timestamp: first.timestamp + 5_000 };
    expect(shouldStore(again, first)).toBe(false);
  });
  it('stores a re-read once the score has actually moved', () => {
    const first = mk({}, 'warm');
    const moved: PerfRun = {
      ...first, id: 'later', timestamp: first.timestamp + 5_000,
      score: (first.score as number) - 20,
    };
    expect(shouldStore(moved, first)).toBe(true);
  });
  it('stores a re-read again after the dedupe window passes', () => {
    const first = mk({}, 'warm');
    const later: PerfRun = { ...first, id: 'later', timestamp: first.timestamp + MIN_WRITE_INTERVAL_MS + 1 };
    expect(shouldStore(later, first)).toBe(true);
  });
  it('always stores a Cold Run, even right after a warm read', () => {
    const warm = mk({}, 'warm');
    expect(shouldStore(mk({}, 'cold'), warm)).toBe(true);
  });
});

describe('canCompare (R-H2)', () => {
  it('blocks comparison across run types', () => {
    expect(canCompare(mk({}, 'cold'), mk({}, 'warm')).ok).toBe(false);
  });
  it('allows same-condition comparison', () => {
    expect(canCompare(mk({}, 'cold'), mk({}, 'cold')).ok).toBe(true);
  });
  it('allows two provisional cold runs (same basis)', () => {
    const a = mk({ inp: null, interacted: false }, 'cold');
    const b = mk({ inp: null, interacted: false }, 'cold');
    expect(canCompare(a, b).ok).toBe(true);
  });
  it('blocks a provisional run vs a non-provisional run', () => {
    expect(canCompare(mk({ inp: null, interacted: false }, 'cold'), mk({}, 'cold')).ok).toBe(false);
  });
});

describe('canCompare refuses unlike conditions', () => {
  const base = mk({}, 'warm');
  const context = (over: Partial<PerfRun['context']>): PerfRun =>
    ({ ...base, context: { ...base.context, ...over } });

  it('refuses network-loaded against cache-loaded, but not an unknown state', () => {
    expect(canCompare(context({ cache: 'cold' }), context({ cache: 'warm' })).ok).toBe(false);
    expect(canCompare(context({ cache: 'unknown' }), context({ cache: 'warm' })).ok).toBe(true);
  });

  it('refuses different hardware unless both runs slowed the CPU', () => {
    expect(canCompare(base, context({ deviceCores: 4 })).reason).toContain('hardware');
    expect(canCompare(
      context({ throttle: 'slow-4g-4x' }), context({ throttle: 'slow-4g-4x', deviceCores: 4 }),
    ).ok).toBe(true);
    expect(canCompare(
      context({ throttle: '3g-1x' }), context({ throttle: '3g-1x', deviceCores: 4 }),
    ).reason).toContain('hardware');
  });
});

describe('phone screen', () => {
  it('is never compared with a desktop screen', () => {
    const at = (phone: boolean): PerfRun => buildRun(snap, { id: 'p', timestamp: 1, runType: 'cold', phone });
    expect(canCompare(at(true), at(true)).ok).toBe(true);
    expect(canCompare(at(true), at(false)).reason).toContain('phone screen');
  });
});

describe('capRuns', () => {
  it('keeps only the most recent runs', () => {
    const list = Array.from({ length: 25 }, () => mk({}));
    expect(capRuns(list)).toEqual(list.slice(0, MAX_RUNS_PER_URL));
  });

  it('drops passive readings before an older Cold Run', () => {
    const baseline = mk({}, 'cold');
    const list = [...Array.from({ length: 24 }, () => mk({}, 'warm')), baseline];
    expect(capRuns(list)).toHaveLength(MAX_RUNS_PER_URL);
    expect(capRuns(list)).toContain(baseline);
  });

  it('still takes a new reading when everything older was deliberate', () => {
    const fresh = mk({}, 'warm');
    const list = [fresh, ...Array.from({ length: MAX_RUNS_PER_URL }, () => mk({}, 'cold'))];
    expect(capRuns(list)[0]).toBe(fresh);
    expect(capRuns(list)).toHaveLength(MAX_RUNS_PER_URL);
  });
});

describe('regressed (R-H3)', () => {
  it('ignores a change too small to matter, however large as a percentage', () => {
    expect(regressed(mk({ cls: 0.001 }), mk({ cls: 0.002 }))).toBe(false);
    expect(regressed(mk({ cls: 0.02 }), mk({ cls: 0.04 }))).toBe(true);
  });

  it('leaves out INP from a run the accessibility scan disturbed', () => {
    const scanned = { ...mk({ inp: 199 }), tags: ['a11y-scanned' as const] };
    expect(regressed(mk({ inp: 100 }), scanned)).toBe(false);
    expect(regressed(mk({ inp: 100 }), mk({ inp: 199 }))).toBe(true);
  });

  it('flags a >10% score drop', () => {
    const prev = mk({ lcp: 2.4 });
    const curr = mk({ lcp: 3.9, cls: 0.2, tbt: 500 });
    expect(regressed(prev, curr)).toBe(true);
  });
  it('does not flag a stable run', () => {
    expect(regressed(mk({}), mk({}))).toBe(false);
  });
});

describe('evictionPlan (LRU)', () => {
  it('evicts oldest URLs first until under the global cap', () => {
    const nineMb = 9 * 1024 * 1024;
    const plan = evictionPlan([
      { url: 'a', bytes: nineMb / 2, lastTs: 100 },
      { url: 'b', bytes: nineMb / 2, lastTs: 300 },
      { url: 'c', bytes: nineMb / 2, lastTs: 200 },
    ]);
    expect(plan[0]).toBe('a'); // oldest
    expect(plan.length).toBeGreaterThan(0);
  });
  it('evicts nothing when under budget', () => {
    expect(evictionPlan([{ url: 'a', bytes: 1000, lastTs: 1 }])).toEqual([]);
  });
});
