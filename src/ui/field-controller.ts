import {
  fetchFieldData, fetchFieldHistory,
  type FieldHistory, type FieldResult, type FieldScope, type FormFactor,
} from '../field/crux';
import {
  disableField, fieldEnabled, getFieldSettings, setFieldApiKey, setFieldConsent,
} from '../field/settings';

/**
 * The CrUX field-data controller: consent, credential, lookup and per-session
 * cache.
 *
 * Extracted from the surface controller because it owns state nothing else
 * touches (six variables and a cache key) and because it is the one feature that
 * sends anything off the machine — worth being able to read end to end in one
 * place. The surface supplies the origin/URL and a redraw callback; everything
 * else about field data lives here.
 */

/** Everything the field panel needs to render itself. */
export interface FieldState {
  readonly result: FieldResult | null;
  readonly loading: boolean;
  readonly history: FieldHistory | null;
  readonly scope: FieldScope;
  readonly formFactor: FormFactor;
}

export interface FieldControllerHost {
  /** Scheme + host of the page being measured — the default, narrower scope. */
  readonly getOrigin: () => string;
  /** The full measured URL, sent only under the separate `url` scope opt-in. */
  readonly getUrl: () => string;
  /** Called whenever `state()` would return something new. */
  readonly onChange: () => void;
}

export interface FieldController {
  readonly state: () => FieldState;
  /** Fetch for the current scope/form factor, at most once per combination. */
  readonly lookup: () => Promise<void>;
  readonly switchTo: (next: { scope?: FieldScope; formFactor?: FormFactor }) => void;
  /** Record consent plus the user's key, then look up. */
  readonly acceptConsent: (apiKey: string) => Promise<boolean>;
  /** Revoke consent and discard the key. */
  readonly disable: () => Promise<void>;
}

export function createFieldController(host: FieldControllerHost): FieldController {
  let result: FieldResult | null = null;
  let history: FieldHistory | null = null;
  let loading = false;
  /** Scope|formFactor|key already fetched — see `lookup`. */
  let fetchedKey: string | null = null;
  let scope: FieldScope = 'origin';
  let formFactor: FormFactor = 'combined';

  function state(): FieldState {
    return { result, loading, history, scope, formFactor };
  }

  /** Forget results so the next `lookup` refetches. */
  function invalidate(): void {
    result = null;
    history = null;
    fetchedKey = null;
  }

  /**
   * Fetch field data at most once per key per surface session.
   *
   * The surface re-reads every second; a network request on that cadence would be
   * abusive to a shared public API and would burn the user's quota in minutes. The
   * result is cached against the exact key it was fetched for, so a soft
   * navigation within the same origin reuses it and a real origin change
   * refetches.
   */
  async function lookup(): Promise<void> {
    if (loading) return;
    // URL scope sends the measured URL; origin scope sends only scheme + host.
    const key = scope === 'url' ? host.getUrl() : host.getOrigin();
    if (!key) return;
    const cacheKey = `${scope}|${formFactor}|${key}`;
    if (fetchedKey === cacheKey) return;

    const settings = await getFieldSettings();
    // Narrows `apiKey` to a string — see `fieldEnabled`.
    if (!fieldEnabled(settings)) return;

    loading = true;
    host.onChange();
    try {
      const opts = { scope, formFactor };
      // Both in flight together: the trend is useless without the current p75 to
      // anchor it, and serialising them would double the time the panel spends in
      // its loading state.
      const [current, series] = await Promise.all([
        fetchFieldData(key, settings.apiKey, fetch, opts),
        fetchFieldHistory(key, settings.apiKey, fetch, opts),
      ]);
      result = current;
      history = series.status === 'ok' ? series.data : null;
      fetchedKey = cacheKey;
    } catch {
      result = { status: 'error', detail: 'request failed' };
      history = null;
    } finally {
      loading = false;
      host.onChange();
    }
  }

  /**
   * Switch which population the panel describes.
   *
   * Each combination is fetched at most once per surface session, so flipping
   * between phone and desktop is free after the first look at each.
   */
  function switchTo(next: { scope?: FieldScope; formFactor?: FormFactor }): void {
    if (next.scope) scope = next.scope;
    if (next.formFactor) formFactor = next.formFactor;
    invalidate();
    void lookup();
  }

  /**
   * Store consent and the key together, or neither.
   *
   * Returns false for an empty key without writing anything, so there is no path
   * that records consent without a credential or a credential without consent.
   */
  async function acceptConsent(apiKey: string): Promise<boolean> {
    if (apiKey.trim() === '') return false;
    await setFieldApiKey(apiKey);
    await setFieldConsent(true);
    invalidate();
    void lookup();
    return true;
  }

  async function disable(): Promise<void> {
    await disableField();
    invalidate();
  }

  return { state, lookup, switchTo, acceptConsent, disable };
}
