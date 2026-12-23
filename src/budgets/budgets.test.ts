import { beforeEach, describe, expect, it } from 'vitest';
import { buildRun } from '../scoring/build-run';
import type { PerfRun } from '../shared/types';
import { installChromeMock } from '../test/chrome-mock';
import { env, snapshot } from '../test/fixtures';
import { cleanBudget, evaluateBudget, type Budget } from './budget';
import { budgetFor, getBudgets, saveBudget } from './store';

const page = (over: Parameters<typeof snapshot>[0] = {}): PerfRun =>
  buildRun(snapshot(over), { id: 'r', timestamp: 1 });

const status = (budget: Budget, run: PerfRun): string | undefined =>
  evaluateBudget(budget, run).checks[0]?.status;

const script = (over: object = {}) => ({
  name: 'https://acme.com/a.js', initiatorType: 'script', transferSize: 300 * 1024,
  encodedBodySize: 1, decodedBodySize: 1, duration: 1, startTime: 1,
  renderBlocking: false, crossOrigin: false, redirected: false, ...over,
});

describe('evaluateBudget', () => {
  it('treats score as a minimum and everything else as a maximum', () => {
    const run = page({ lcp: 2.4 });
    expect(status({ LCP: 2.5 }, run)).toBe('pass');
    expect(status({ LCP: 2.0 }, run)).toBe('fail');
    expect(status({ score: 1 }, run)).toBe('pass');
    expect(status({ score: 100 }, run)).toBe('fail');
  });

  it('reports an unmeasured metric as unknown, never as a pass', () => {
    const result = evaluateBudget({ INP: 200 }, page({ inp: null, interacted: false }));
    expect(result).toMatchObject({ failed: 0, unknown: 1 });
  });

  it('does not pass a weight budget while some sizes are hidden, but still fails one', () => {
    const hidden = script({
      name: 'https://cdn.com/b.js', transferSize: 0, encodedBodySize: 0, crossOrigin: true,
    });
    const run = page({ resources: [script(), hidden] });
    expect(status({ scriptKB: 500 }, run)).toBe('unknown');
    expect(status({ scriptKB: 200 }, run)).toBe('fail');
  });

  it('does not pass a request or weight budget when requests are missing from the list', () => {
    const run = page({ resources: [script()], resourcesTruncated: true });
    expect(status({ requests: 50 }, run)).toBe('unknown');
    expect(status({ totalKB: 5000 }, run)).toBe('unknown');
    expect(status({ requests: 0 }, run)).toBe('fail');
  });

  it('counts script errors but not failed images', () => {
    const errors = [
      { kind: 'error' as const, message: 'x', source: '', line: null, atMs: 1 },
      { kind: 'resource' as const, message: 'img', source: '', line: null, atMs: 1 },
    ];
    expect(status({ errors: 1 }, page({ env: env({ errors, jsErrors: 1 }) }))).toBe('pass');
    expect(status({ errors: 0 }, page({ env: env({ errors, jsErrors: 1 }) }))).toBe('fail');
    expect(status({ errors: 0 }, page({ env: env({ attachedLate: true }) }))).toBe('unknown');
  });
});

describe('budget input', () => {
  it('keeps only usable numbers from a form', () => {
    expect(cleanBudget({ LCP: 2, INP: Number.NaN, CLS: '0.1', nope: 3 })).toEqual({ LCP: 2 });
    expect(cleanBudget(null)).toEqual({});
  });
});

describe('budget storage', () => {
  beforeEach(() => { installChromeMock(snapshot()); });

  it('prefers a site budget and falls back to the general one', async () => {
    expect(budgetFor(await getBudgets(), 'https://acme.com')).toBeNull();
    await saveBudget(null, { LCP: 4 });
    await saveBudget('https://acme.com', { LCP: 2 });
    const stored = await getBudgets();
    expect(budgetFor(stored, 'https://acme.com')).toEqual({ LCP: 2 });
    expect(budgetFor(stored, 'https://other.com')).toEqual({ LCP: 4 });
    await saveBudget('https://acme.com', {});
    expect(budgetFor(await getBudgets(), 'https://acme.com')).toEqual({ LCP: 4 });
  });
});
