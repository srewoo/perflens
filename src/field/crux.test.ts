import { describe, it, expect, vi } from 'vitest';
import { fetchFieldData, fetchFieldHistory, compareToField } from './crux';

/** A minimal CrUX success payload. */
function record(metrics: Record<string, unknown>): unknown {
  return {
    record: {
      metrics,
      collectionPeriod: {
        firstDate: { year: 2026, month: 6, day: 1 },
        lastDate: { year: 2026, month: 6, day: 28 },
      },
    },
  };
}

function respond(status: number, body?: unknown): typeof fetch {
  return vi.fn(async () =>
    ({
      status,
      ok: status >= 200 && status < 300,
      json: async () => body,
    }) as unknown as Response,
  ) as unknown as typeof fetch;
}

const LCP_ENTRY = {
  percentiles: { p75: 3200 },
  histogram: [{ density: 0.6 }, { density: 0.25 }, { density: 0.15 }],
};

describe('fetchFieldData — request shape', () => {
  it('sends the origin only, and never a full URL', async () => {
    // The privacy promise lives or dies here: no path, query or fragment.
    const impl = respond(200, record({ largest_contentful_paint: LCP_ENTRY }));
    await fetchFieldData('https://acme.com', 'KEY', impl);

    const [, init] = (impl as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]!;
    expect(JSON.parse(init.body as string)).toEqual({ origin: 'https://acme.com' });
  });

  it('sends a full URL only when URL scope is explicitly asked for', async () => {
    // The default must stay origin: URL scope is strictly more disclosive, so it
    // can never be reached by omission.
    const impl = respond(200, record({}));
    await fetchFieldData('https://acme.com/a/b?q=1', 'KEY', impl, { scope: 'url' });
    const [, init] = (impl as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]!;
    expect(JSON.parse(init.body as string)).toEqual({ url: 'https://acme.com/a/b?q=1' });
  });

  it('sends a form factor only when one is chosen', async () => {
    const combined = respond(200, record({}));
    await fetchFieldData('https://acme.com', 'KEY', combined, { formFactor: 'combined' });
    const [, a] = (combined as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]!;
    expect(a.body as string).not.toContain('formFactor');

    const phone = respond(200, record({}));
    await fetchFieldData('https://acme.com', 'KEY', phone, { formFactor: 'phone' });
    const [, b] = (phone as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]!;
    expect(JSON.parse(b.body as string)).toMatchObject({ formFactor: 'PHONE' });
  });

  it('reports the scope and form factor it actually asked for', async () => {
    const result = await fetchFieldData(
      'https://acme.com/page', 'KEY',
      respond(200, record({ largest_contentful_paint: LCP_ENTRY })),
      { scope: 'url', formFactor: 'desktop' },
    );
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(result.data).toMatchObject({
      key: 'https://acme.com/page', scope: 'url', formFactor: 'desktop',
    });
  });

  it('passes the key in the query string, not the body', async () => {
    const impl = respond(200, record({}));
    await fetchFieldData('https://acme.com', 'secret-key', impl);
    const [url, init] = (impl as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]!;
    expect(url).toContain('key=secret-key');
    expect(init.body as string).not.toContain('secret-key');
  });

  it('defaults to the combined population, asking for no form factor', async () => {
    // PerfLens cannot know which form factor its own local reading represents, so
    // the *default* must not imply one. The user can still ask for phone or
    // desktop explicitly — that is a claim they are making, not one PerfLens is.
    const impl = respond(200, record({}));
    await fetchFieldData('https://acme.com', 'KEY', impl);
    const [, init] = (impl as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]!;
    expect(init.body as string).not.toContain('formFactor');
  });
});

describe('fetchFieldData — parsing', () => {
  it('converts CrUX milliseconds into PerfLens units', async () => {
    // CrUX reports LCP in ms; PerfLens holds it in seconds. Comparing 3200
    // against 2.4 would read as a catastrophic regression.
    const result = await fetchFieldData(
      'https://acme.com',
      'KEY',
      respond(200, record({
        largest_contentful_paint: LCP_ENTRY,
        cumulative_layout_shift: { percentiles: { p75: 0.08 }, histogram: [] },
        interaction_to_next_paint: { percentiles: { p75: 240 }, histogram: [] },
      })),
    );

    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    const by = (id: string) => result.data.metrics.find((m) => m.id === id);
    expect(by('LCP')?.p75).toBe(3.2);
    expect(by('CLS')?.p75).toBe(0.08);
    expect(by('INP')?.p75).toBe(240);
  });

  it('reads the histogram as good / needs-improvement / poor densities', async () => {
    const result = await fetchFieldData(
      'https://acme.com', 'KEY',
      respond(200, record({ largest_contentful_paint: LCP_ENTRY })),
    );
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(result.data.metrics[0]?.distribution).toEqual({
      good: 0.6, needsImprovement: 0.25, poor: 0.15,
    });
  });

  it('accepts a string percentile, which CrUX sends for some metrics', async () => {
    const result = await fetchFieldData(
      'https://acme.com', 'KEY',
      respond(200, record({ experimental_time_to_first_byte: { percentiles: { p75: '820' } } })),
    );
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(result.data.metrics[0]).toMatchObject({ id: 'TTFB', p75: 820 });
  });

  it('skips metrics with no p75 rather than reporting zero', async () => {
    const result = await fetchFieldData(
      'https://acme.com', 'KEY',
      respond(200, record({ largest_contentful_paint: { histogram: [] } })),
    );
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(result.data.metrics).toEqual([]);
  });

  it('never reports TBT, which has no field equivalent', async () => {
    const result = await fetchFieldData(
      'https://acme.com', 'KEY',
      respond(200, record({
        largest_contentful_paint: LCP_ENTRY,
        total_blocking_time: { percentiles: { p75: 400 }, histogram: [] },
      })),
    );
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(result.data.metrics.some((m) => m.id === 'TBT')).toBe(false);
  });

  it('reports the collection period so the population is dated', async () => {
    const result = await fetchFieldData(
      'https://acme.com', 'KEY',
      respond(200, record({ largest_contentful_paint: LCP_ENTRY })),
    );
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(result.data.collectionPeriod).toBe('2026-06-01 to 2026-06-28');
  });

  it('survives a response with no record at all', async () => {
    const result = await fetchFieldData('https://acme.com', 'KEY', respond(200, {}));
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(result.data.metrics).toEqual([]);
    expect(result.data.collectionPeriod).toBeNull();
  });
});

describe('fetchFieldData — failure modes', () => {
  it('distinguishes "no data for this origin" from an error', async () => {
    // Internal and low-traffic origins simply are not in CrUX. Reporting that as
    // a failure would read as "the tool is broken" on every internal site.
    expect((await fetchFieldData('https://internal', 'KEY', respond(404))).status).toBe('no-data');
  });

  it('reports a rejected key distinctly', async () => {
    expect((await fetchFieldData('https://a.com', 'bad', respond(403))).status).toBe('bad-key');
    expect((await fetchFieldData('https://a.com', 'bad', respond(400))).status).toBe('bad-key');
  });

  it('reports quota exhaustion distinctly', async () => {
    expect((await fetchFieldData('https://a.com', 'KEY', respond(429))).status).toBe('rate-limited');
  });

  it('reports a network failure as offline rather than throwing', async () => {
    const impl = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    expect((await fetchFieldData('https://a.com', 'KEY', impl)).status).toBe('offline');
  });

  it('reports an unparseable body as an error rather than throwing', async () => {
    const impl = vi.fn(async () =>
      ({ status: 200, ok: true, json: async () => { throw new Error('bad json'); } }) as unknown as Response,
    ) as unknown as typeof fetch;
    const result = await fetchFieldData('https://a.com', 'KEY', impl);
    expect(result).toEqual({ status: 'error', detail: 'unreadable response' });
  });

  it('surfaces an unexpected status with its code', async () => {
    expect(await fetchFieldData('https://a.com', 'KEY', respond(500))).toEqual({
      status: 'error', detail: 'HTTP 500',
    });
  });
});

describe('compareToField', () => {
  it('calls a clearly faster local reading better', () => {
    expect(compareToField(2.0, 3.2)).toBe('better');
  });

  it('calls a clearly slower local reading worse', () => {
    expect(compareToField(4.5, 3.2)).toBe('worse');
  });

  it('treats anything within 20% as in line', () => {
    // A single local sample and a 28-day population p75 will never match
    // exactly; a precise difference between them would be false precision.
    expect(compareToField(3.2, 3.2)).toBe('similar');
    expect(compareToField(2.7, 3.2)).toBe('similar');
    expect(compareToField(3.7, 3.2)).toBe('similar');
  });

  it('does not divide by a zero field value', () => {
    expect(compareToField(1.2, 0)).toBe('similar');
  });
});

describe('fetchFieldHistory', () => {
  /** A history payload: parallel arrays of periods and p75s. */
  function history(p75s: readonly (number | string | null)[]): unknown {
    return {
      record: {
        collectionPeriods: p75s.map((_, i) => ({
          firstDate: { year: 2026, month: 1, day: 1 },
          lastDate: { year: 2026, month: 1, day: i + 1 },
        })),
        metrics: {
          largest_contentful_paint: { percentilesTimeseries: { p75s } },
        },
      },
    };
  }

  it('hits the history endpoint, not the point-in-time one', async () => {
    const impl = respond(200, history([2500]));
    await fetchFieldHistory('https://acme.com', 'KEY', impl);
    const [url] = (impl as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]!;
    expect(url).toContain('queryHistoryRecord');
  });

  it('zips the weekly series against its collection periods', async () => {
    const result = await fetchFieldHistory(
      'https://acme.com', 'KEY', respond(200, history([2500, 2700, 3100])),
    );
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(result.data.series.LCP).toEqual([
      { date: '2026-01-01', p75: 2.5 },
      { date: '2026-01-02', p75: 2.7 },
      { date: '2026-01-03', p75: 3.1 },
    ]);
  });

  it('drops a week with no value rather than shifting the rest', async () => {
    // The arrays are positional. Compacting them would pair every later reading
    // with the wrong date, which is worse than a shorter series.
    const result = await fetchFieldHistory(
      'https://acme.com', 'KEY', respond(200, history([2500, null, 3100])),
    );
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(result.data.series.LCP).toEqual([
      { date: '2026-01-01', p75: 2.5 },
      { date: '2026-01-03', p75: 3.1 },
    ]);
  });

  it('converts units the same way the point-in-time lookup does', async () => {
    const result = await fetchFieldHistory(
      'https://acme.com', 'KEY', respond(200, history(['2500'])),
    );
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(result.data.series.LCP?.[0]?.p75).toBe(2.5);
  });

  it('shares every failure mode with the point-in-time lookup', async () => {
    expect((await fetchFieldHistory('https://a', 'K', respond(404))).status).toBe('no-data');
    expect((await fetchFieldHistory('https://a', 'K', respond(403))).status).toBe('bad-key');
    expect((await fetchFieldHistory('https://a', 'K', respond(429))).status).toBe('rate-limited');
  });

  it('returns an empty series rather than failing when history is absent', async () => {
    const result = await fetchFieldHistory('https://a', 'K', respond(200, {}));
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(result.data.series).toEqual({});
  });
});
