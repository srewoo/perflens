import { describe, it, expect } from 'vitest';
import { fieldBlock } from './field-view';
import { buildRun } from '../scoring/build-run';
import { snapshot } from '../test/fixtures';
import type { FieldMetric, FieldResult } from '../field/crux';

const run = (over: Parameters<typeof snapshot>[0] = {}) =>
  buildRun(snapshot(over), { id: 'r1', timestamp: 1_700_000_000_000 });

const ok = (metrics: readonly FieldMetric[]): FieldResult => ({
  status: 'ok',
  data: {
    key: 'https://acme.com', scope: 'origin', formFactor: 'combined',
    metrics, collectionPeriod: '2026-06-01 to 2026-06-28',
  },
});

/** Default view params; every test overrides only what it is about. */
const view = (over: Partial<Parameters<typeof fieldBlock>[0]> = {}) =>
  fieldBlock({
    run: run(), result: null, loading: false,
    scope: 'origin', formFactor: 'combined',
    ...over,
  });

const LCP = {
  id: 'LCP' as const,
  p75: 3.2,
  distribution: { good: 0.6, needsImprovement: 0.25, poor: 0.15 },
};

describe('fieldBlock', () => {
  it('renders nothing at all when field data is off', () => {
    // The opt-in must leave no trace in the UI until the user turns it on.
    expect(view({ run: run(), result: null, loading: false })).toBe('');
  });

  it('shows a loading state while the lookup is in flight', () => {
    expect(view({ run: run(), result: null, loading: true })).toContain('Looking up field data');
  });

  it('puts the local reading next to the field p75', () => {
    const html = view({ run: run({ lcp: 2.4 }), result: ok([LCP]), loading: false });
    expect(html).toContain('2.40s'); // local
    expect(html).toContain('3.20s'); // field p75
    expect(html).toContain('75th percentile of real Chrome users');
  });

  it('frames a faster local reading as faster *than real users*, not as correct', () => {
    const html = view({ run: run({ lcp: 2.0 }), result: ok([LCP]), loading: false });
    expect(html).toContain('faster here');
  });

  it('flags a local reading slower than the field', () => {
    const html = view({ run: run({ lcp: 5.0 }), result: ok([LCP]), loading: false });
    expect(html).toContain('slower here');
  });

  it('says "not measured" rather than comparing against a missing local value', () => {
    const html = view({ run: run({ inp: null, interacted: false }), result: ok([
      { id: 'INP' as const, p75: 240, distribution: { good: 0.7, needsImprovement: 0.2, poor: 0.1 } },
    ]), loading: false });
    expect(html).toContain('not measured');
  });

  it('labels the real-user distribution for screen readers', () => {
    const html = view({ run: run(), result: ok([LCP]), loading: false });
    expect(html).toContain('60% good, 25% needs improvement, 15% poor');
  });

  it('dates the population', () => {
    expect(view({ run: run(), result: ok([LCP]), loading: false })).toContain('2026-06-01 to 2026-06-28');
  });

  it('explains that no data is not the same as bad news', () => {
    const html = view({ run: run(), result: { status: 'no-data' }, loading: false });
    expect(html).toContain('No field data for this origin');
    expect(html).toContain('internal, staging and low-volume sites are simply absent');
    expect(html).toContain('how fast the site is');
  });

  it('tells the user what to fix when the key is rejected', () => {
    const html = view({ run: run(), result: { status: 'bad-key' }, loading: false });
    expect(html).toContain('rejected the API key');
    expect(html).toContain('Settings');
  });

  it('reassures that a lookup failure does not affect the local reading', () => {
    expect(view({ run: run(), result: { status: 'rate-limited' }, loading: false })).toContain('local reading below is');
    expect(view({ run: run(), result: { status: 'offline' }, loading: false })).toContain('works offline');
  });

  it('surfaces an unexpected error with its detail', () => {
    expect(view({ run: run(), result: { status: 'error', detail: 'HTTP 500' }, loading: false })).toContain('HTTP 500');
  });

  it('handles a successful lookup that returned no usable metrics', () => {
    expect(view({ run: run(), result: ok([]), loading: false })).toContain('no metrics PerfLens measures');
  });

  it('states why TBT is absent, rather than leaving a silent gap', () => {
    const html = view({ run: run(), result: ok([LCP]), loading: false });
    expect(html).toContain('TBT is absent');
    expect(html).toContain('lab-only metric');
  });
});

describe('fieldBlock — population controls and trend', () => {
  const points = Array.from({ length: 25 }, (_, i) => ({
    date: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`,
    p75: 3.0 + i * 0.02,
  }));

  it('offers the phone/desktop split, which the combined number hides', () => {
    const html = view({ result: ok([LCP]) });
    expect(html).toContain('data-form-factor="phone"');
    expect(html).toContain('data-form-factor="desktop"');
    expect(html).toContain('data-form-factor="combined"');
  });

  it('marks the active population so the numbers are never ambiguous', () => {
    const html = view({ result: ok([LCP]), formFactor: 'phone' });
    expect(html).toContain('data-form-factor="phone">Phone');
    expect(html).toMatch(/class="seg on"[^>]*data-form-factor="phone"/);
  });

  it('warns on the URL-scope control that it sends more', () => {
    const html = view({ result: ok([LCP]) });
    expect(html).toContain('data-scope="url"');
    expect(html).toContain('Sends the full URL');
  });

  it('says which population the numbers describe', () => {
    const combined = view({ result: ok([LCP]) });
    expect(combined).toContain('all devices');
    expect(combined).toContain('the whole origin');
  });

  it('draws the weekly trend with a direction verdict', () => {
    const html = view({
      result: ok([LCP]),
      history: {
        key: 'https://acme.com', scope: 'origin', formFactor: 'combined',
        series: { LCP: points },
      },
    });
    expect(html).toContain('25-week trend');
    expect(html).toContain('field p75 across 25 weeks');
    // 3.00 → 3.48 is a >5% regression, so it must not read as steady.
    expect(html).toContain('+16%');
  });

  it('calls a flat series steady rather than inventing a direction', () => {
    const flat = points.map((pt) => ({ ...pt, p75: 3.0 }));
    const html = view({
      result: ok([LCP]),
      history: {
        key: 'https://acme.com', scope: 'origin', formFactor: 'combined',
        series: { LCP: flat },
      },
    });
    expect(html).toContain('steady');
  });

  it('omits the trend when there are too few weeks to show one', () => {
    const html = view({
      result: ok([LCP]),
      history: {
        key: 'https://acme.com', scope: 'origin', formFactor: 'combined',
        series: { LCP: points.slice(0, 2) },
      },
    });
    expect(html).not.toContain('25-week trend');
  });

  it('suggests Origin when a URL-scope lookup found nothing', () => {
    // URL-level data is far rarer, so a dead end there is usually the scope.
    const html = view({ result: { status: 'no-data' }, scope: 'url' });
    expect(html).toContain('No field data for this URL');
    expect(html).toContain('try Origin');
  });
});
