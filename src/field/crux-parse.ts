import type { MetricId } from '../shared/types';

/** CrUX's wire format, and its conversion into PerfLens's units. */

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

export function parseRecord(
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
export function parseHistory(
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
export interface CruxResponse {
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
export interface CruxHistoryResponse {
  readonly record?: {
    readonly metrics?: Record<string, CruxHistoryMetric | undefined>;
    readonly collectionPeriods?: readonly CruxPeriod[];
  };
}
