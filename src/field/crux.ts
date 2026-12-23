import {
  parseHistory, parseRecord,
  type CruxHistoryResponse, type CruxResponse, type FieldData, type FieldHistory,
  type FieldScope, type FormFactor,
} from './crux-parse';

export type {
  FieldData, FieldDistribution, FieldHistory, FieldHistoryPoint, FieldMetric, FieldScope, FormFactor,
} from './crux-parse';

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
  { scope = 'origin', formFactor = 'combined' }: LookupOptions = {},
): Promise<FieldResult> {
  return query(ENDPOINT, { key, apiKey, fetchImpl, scope, formFactor },
    (json) => parseRecord(key, scope, formFactor, json as CruxResponse));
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
  { scope = 'origin', formFactor = 'combined' }: LookupOptions = {},
): Promise<{ readonly status: 'ok'; readonly data: FieldHistory } | FieldFailure> {
  return query(HISTORY_ENDPOINT, { key, apiKey, fetchImpl, scope, formFactor },
    (json) => parseHistory(key, scope, formFactor, json as CruxHistoryResponse));
}

type FieldFailure = Exclude<FieldResult, { status: 'ok' }>;

interface Query extends Required<LookupOptions> {
  readonly key: string;
  readonly apiKey: string;
  readonly fetchImpl: typeof fetch;
}

async function query<T>(
  endpoint: string, q: Query, parse: (json: unknown) => T,
): Promise<{ readonly status: 'ok'; readonly data: T } | FieldFailure> {
  const wire = FORM_FACTOR[q.formFactor];
  let response: Response;
  try {
    response = await q.fetchImpl(`${endpoint}?key=${encodeURIComponent(q.apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [q.scope]: q.key, ...(wire ? { formFactor: wire } : {}) }),
    });
  } catch {
    return { status: 'offline' };
  }
  const failure = classify(response);
  if (failure) return failure;
  try {
    return { status: 'ok', data: parse(await response.json()) };
  } catch {
    return { status: 'error', detail: 'unreadable response' };
  }
}

/** Map an HTTP status onto a typed failure, or null when the response is usable. */
function classify(response: Response): FieldFailure | null {
  if (response.status === 404) return { status: 'no-data' };
  if (response.status === 400 || response.status === 403) return { status: 'bad-key' };
  if (response.status === 429) return { status: 'rate-limited' };
  if (!response.ok) return { status: 'error', detail: `HTTP ${response.status}` };
  return null;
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
