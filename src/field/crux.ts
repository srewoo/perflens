import type { MetricId } from '../shared/types';

/**
 * Chrome UX Report (CrUX) field data — the only part of PerfLens that talks to a
 * network at all, and the only reason the extension is not purely local.
 *
 * Why it exists: a PerfLens reading is one session on one machine. CrUX is the
 * 75th percentile of *real Chrome users* on that origin over the last 28 days. It
 * is the difference between "this felt slow to me just now" and "this is slow for
 * the people who use it", and no amount of local measurement can substitute.
 *
 * Why it is off by default: using it sends the origin to Google. That is a real
 * disclosure — an internal hostname identifies an employer, a staging host can
 * identify an unreleased project — so it requires explicit consent and is never
 * enabled implicitly. The default scope is the **origin only**; sending the full
 * URL is strictly more disclosive and is therefore a second, separate opt-in
 * (`scope: 'url'`). Nothing about the local reading, the score, or the page
 * content is ever transmitted under either scope.
 */

const ENDPOINT = 'https://chromeuxreport.googleapis.com/v1/records:queryRecord';
const HISTORY_ENDPOINT =
  'https://chromeuxreport.googleapis.com/v1/records:queryHistoryRecord';

/** Metrics CrUX publishes that PerfLens also measures. */
const CRUX_KEY: Partial<Record<MetricId, string>> = {
  LCP: 'largest_contentful_paint',
  INP: 'interaction_to_next_paint',
  CLS: 'cumulative_layout_shift',
  FCP: 'first_contentful_paint',
  TTFB: 'experimental_time_to_first_byte',
  // TBT has no field equivalent — it is a lab metric and is deliberately absent.
};

/** The share of real users in each Web Vitals band, as fractions of 1. */
export interface FieldDistribution {
  readonly good: number;
  readonly needsImprovement: number;
  readonly poor: number;
}

export interface FieldMetric {
  readonly id: MetricId;
  /** CrUX's 75th percentile, converted into PerfLens's unit for that metric. */
  readonly p75: number;
  readonly distribution: FieldDistribution;
}

/**
 * Which population a lookup describes.
 *
 * `combined` is every form factor together — what PerfLens asks for by default,
 * because it cannot know which form factor its own local reading represents. The
 * split matters because it routinely hides the real story: a site can look healthy
 * combined while phones are a full band worse.
 */
export type FormFactor = 'combined' | 'phone' | 'desktop' | 'tablet';

/** What a lookup was keyed on. URL-level data exists only for busy pages. */
export type FieldScope = 'origin' | 'url';

export interface FieldData {
  /** The origin or URL the data describes. */
  readonly key: string;
  readonly scope: FieldScope;
  readonly formFactor: FormFactor;
  readonly metrics: readonly FieldMetric[];
  /** CrUX's own description of the population, e.g. the 28-day collection window. */
  readonly collectionPeriod: string | null;
}

/** One weekly point in the CrUX History API's ~25-week series. */
export interface FieldHistoryPoint {
  /** End date of the collection period, `YYYY-MM-DD`. */
  readonly date: string;
  readonly p75: number;
}

export interface FieldHistory {
  readonly key: string;
  readonly scope: FieldScope;
  readonly formFactor: FormFactor;
  /** Per-metric weekly series, oldest first. */
  readonly series: Readonly<Partial<Record<MetricId, readonly FieldHistoryPoint[]>>>;
}

export type FieldResult =
  | { readonly status: 'ok'; readonly data: FieldData }
  /** CrUX has no dataset for this origin — normal for internal or quiet sites. */
  | { readonly status: 'no-data' }
  | { readonly status: 'bad-key' }
  | { readonly status: 'rate-limited' }
  | { readonly status: 'offline' }
  | { readonly status: 'error'; readonly detail: string };

export interface LookupOptions {
  /**
   * `origin` sends scheme + host only. `url` sends the full address, which is
   * strictly more disclosive and therefore a separate, explicit choice — and it
   * often has no data, since CrUX only publishes URLs with enough traffic of
   * their own.
   */
  readonly scope?: FieldScope;
  readonly formFactor?: FormFactor;
}

/** CrUX's wire spelling for a form factor. `combined` means "omit the field". */
const FORM_FACTOR: Record<FormFactor, string | null> = {
  combined: null,
  phone: 'PHONE',
  desktop: 'DESKTOP',
  tablet: 'TABLET',
};

/**
 * Look up field data for an origin or a URL.
 *
 * Defaults to origin scope and the combined form factor: the caller must opt in
 * to sending a full URL, and PerfLens cannot know which form factor its own local
 * reading represents, so asking for a specific one would imply a precision it does
 * not have. Every failure mode is a distinct status because they need different
 * words in the UI — "your key is wrong" and "this site is too quiet to have field
 * data" are not the same news.
 */
export async function fetchFieldData(
  key: string,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  opts: LookupOptions = {},
): Promise<FieldResult> {
  const scope = opts.scope ?? 'origin';
  const formFactor = opts.formFactor ?? 'combined';
  const wire = FORM_FACTOR[formFactor];

  let response: Response;
  try {
    response = await fetchImpl(`${ENDPOINT}?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        [scope]: key,
        ...(wire ? { formFactor: wire } : {}),
      }),
    });
  } catch {
    return { status: 'offline' };
  }

  const failure = classify(response);
  if (failure) return failure;

  try {
    const json = (await response.json()) as CruxResponse;
    return { status: 'ok', data: parseRecord(key, scope, formFactor, json) };
  } catch {
    return { status: 'error', detail: 'unreadable response' };
  }
}

/**
 * Fetch the ~25-week weekly history for a key.
 *
 * A single p75 says whether a site is slow; the history says whether it is getting
 * worse, which is the question a team actually acts on. Same credential and same
 * disclosure as `fetchFieldData` — no additional consent is needed, because
 * nothing more is sent.
 */
export async function fetchFieldHistory(
  key: string,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  opts: LookupOptions = {},
): Promise<
  | { readonly status: 'ok'; readonly data: FieldHistory }
  | Exclude<FieldResult, { status: 'ok' }>
> {
  const scope = opts.scope ?? 'origin';
  const formFactor = opts.formFactor ?? 'combined';
  const wire = FORM_FACTOR[formFactor];

  let response: Response;
  try {
    response = await fetchImpl(`${HISTORY_ENDPOINT}?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        [scope]: key,
        ...(wire ? { formFactor: wire } : {}),
      }),
    });
  } catch {
    return { status: 'offline' };
  }

  const failure = classify(response);
  if (failure) return failure;

  try {
    const json = (await response.json()) as CruxHistoryResponse;
    return { status: 'ok', data: parseHistory(key, scope, formFactor, json) };
  } catch {
    return { status: 'error', detail: 'unreadable response' };
  }
}

/** Map an HTTP status onto a typed failure, or null when the response is usable. */
function classify(response: Response): Exclude<FieldResult, { status: 'ok' }> | null {
  if (response.status === 404) return { status: 'no-data' };
  if (response.status === 400 || response.status === 403) return { status: 'bad-key' };
  if (response.status === 429) return { status: 'rate-limited' };
  if (!response.ok) return { status: 'error', detail: `HTTP ${response.status}` };
  return null;
}

function parseRecord(
  key: string,
  scope: FieldScope,
  formFactor: FormFactor,
  json: CruxResponse,
): FieldData {
  const metrics: FieldMetric[] = [];
  const record = json.record?.metrics ?? {};

  for (const [id, key] of Object.entries(CRUX_KEY) as [MetricId, string][]) {
    const entry = record[key];
    const raw = entry?.percentiles?.p75;
    if (raw === undefined) continue;
    const p75 = Number(raw);
    if (!Number.isFinite(p75)) continue;
    metrics.push({
      id,
      p75: toLocalUnit(id, p75),
      distribution: distributionOf(entry?.histogram ?? []),
    });
  }

  return {
    key,
    scope,
    formFactor,
    metrics,
    collectionPeriod: describePeriod(json.record?.collectionPeriod),
  };
}

/**
 * Parse the weekly series.
 *
 * CrUX returns parallel arrays — `collectionPeriods[i]` describes
 * `percentiles.p75s[i]` — so the two are zipped by index and any point missing
 * either half is dropped rather than paired with the wrong week.
 */
function parseHistory(
  key: string,
  scope: FieldScope,
  formFactor: FormFactor,
  json: CruxHistoryResponse,
): FieldHistory {
  const periods = json.record?.collectionPeriods ?? [];
  const metrics = json.record?.metrics ?? {};
  const series: Partial<Record<MetricId, FieldHistoryPoint[]>> = {};

  for (const [id, cruxKey] of Object.entries(CRUX_KEY) as [MetricId, string][]) {
    const p75s = metrics[cruxKey]?.percentilesTimeseries?.p75s;
    if (!p75s) continue;
    const points: FieldHistoryPoint[] = [];
    for (const [i, raw] of p75s.entries()) {
      const period = periods[i];
      const date = period?.lastDate;
      if (raw === null || raw === undefined || !date) continue;
      const value = Number(raw);
      if (!Number.isFinite(value)) continue;
      points.push({ date: fmtDate(date), p75: toLocalUnit(id, value) });
    }
    if (points.length > 0) series[id] = points;
  }
  return { key, scope, formFactor, series };
}

/**
 * CrUX reports all timings in milliseconds; PerfLens holds LCP and FCP in
 * seconds. Comparing 2500 against 2.4 would read as a catastrophic regression.
 */
function toLocalUnit(id: MetricId, value: number): number {
  if (id === 'LCP' || id === 'FCP') return Math.round((value / 1000) * 100) / 100;
  if (id === 'CLS') return Math.round(value * 1000) / 1000;
  return Math.round(value);
}

/** CrUX's histogram is three bins, in good / needs-improvement / poor order. */
function distributionOf(bins: readonly CruxBin[]): FieldDistribution {
  const density = (i: number): number => {
    const d = bins[i]?.density;
    return typeof d === 'number' && Number.isFinite(d) ? d : 0;
  };
  return { good: density(0), needsImprovement: density(1), poor: density(2) };
}

function describePeriod(period: CruxPeriod | undefined): string | null {
  if (!period?.firstDate || !period.lastDate) return null;
  return `${fmtDate(period.firstDate)} to ${fmtDate(period.lastDate)}`;
}

function fmtDate(d: CruxDate): string {
  return `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
}

/**
 * How a local reading compares with the field p75.
 *
 * Deliberately coarse — `similar` covers anything within 20%. A local single
 * sample and a 28-day population p75 will never match exactly, and a precise
 * percentage difference between them would be false precision.
 */
export type FieldVerdict = 'better' | 'similar' | 'worse';

export function compareToField(local: number, fieldP75: number): FieldVerdict {
  if (fieldP75 <= 0) return 'similar';
  const ratio = local / fieldP75;
  if (ratio < 0.8) return 'better';
  if (ratio > 1.2) return 'worse';
  return 'similar';
}

/* ---- CrUX wire format (only the parts that are read) ---- */

interface CruxDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}
interface CruxPeriod {
  readonly firstDate?: CruxDate;
  readonly lastDate?: CruxDate;
}
interface CruxBin {
  readonly density?: number;
}
interface CruxMetric {
  readonly percentiles?: { readonly p75?: number | string };
  readonly histogram?: readonly CruxBin[];
}
interface CruxResponse {
  readonly record?: {
    readonly metrics?: Record<string, CruxMetric | undefined>;
    readonly collectionPeriod?: CruxPeriod;
  };
}
interface CruxHistoryMetric {
  readonly percentilesTimeseries?: {
    readonly p75s?: readonly (number | string | null)[];
  };
}
interface CruxHistoryResponse {
  readonly record?: {
    readonly metrics?: Record<string, CruxHistoryMetric | undefined>;
    readonly collectionPeriods?: readonly CruxPeriod[];
  };
}
