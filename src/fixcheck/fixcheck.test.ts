import { beforeEach, describe, expect, it } from 'vitest';
import { buildRun } from '../scoring/build-run';
import type { Finding, PerfRun } from '../shared/types';
import { installChromeMock } from '../test/chrome-mock';
import { snapshot } from '../test/fixtures';
import { MAX_FIXES_PER_PAGE, checkFixes, track } from './check';
import { clearFixes, getFixes, trackFix } from './store';

const finding = (id: string): Finding => ({
  id, title: `Fix ${id}`, severity: 'high', estimatedGain: { kind: 'time-ms', value: 100 },
  effort: 'low', why: '', affectedResources: [], rank: 1,
});
const reading = (ids: string[], over: object = {}): PerfRun => ({
  ...buildRun(snapshot(over), { id: 'r', timestamp: 5 }), findings: ids.map(finding),
});

describe('checkFixes', () => {
  it('says fixed once the finding is gone, and still there while it is reported', () => {
    const fixes = track(track([], finding('a'), reading(['a', 'b'])), finding('b'), reading(['a', 'b']));
    expect(checkFixes(fixes, reading(['b'])).map((s) => [s.fix.findingId, s.status]))
      .toEqual([['b', 'still-there'], ['a', 'fixed']]);
  });

  it('does not call anything fixed on a reading that could not be scored', () => {
    const fixes = track([], finding('a'), reading(['a']));
    expect(checkFixes(fixes, reading([], { loaded: false }))[0]?.status).toBe('unknown');
  });

  it('keeps one entry per finding and a bounded list', () => {
    let fixes = track([], finding('a'), reading([]));
    fixes = track(fixes, finding('a'), reading([]));
    expect(fixes).toHaveLength(1);
    for (let i = 0; i < 20; i += 1) fixes = track(fixes, finding(`f${i}`), reading([]));
    expect(fixes).toHaveLength(MAX_FIXES_PER_PAGE);
  });
});

describe('tracked fixes', () => {
  beforeEach(() => { installChromeMock(snapshot()); });

  it('are kept per page, whatever its query string, until cleared', async () => {
    await trackFix(finding('a'), reading(['a'], { url: 'https://acme.com/cart?step=1' }));
    expect((await getFixes('https://acme.com/cart?step=2#x')).map((f) => f.findingId)).toEqual(['a']);
    expect(await getFixes('https://acme.com/other')).toEqual([]);
    await clearFixes('https://acme.com/cart');
    expect(await getFixes('https://acme.com/cart')).toEqual([]);
  });
});
