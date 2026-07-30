import { GET_SNAPSHOT, type CollectorSnapshot, type HeaderInfo, type Response } from '../shared/messages';
import type { CategoryScore, PerfRun } from '../shared/types';
import { buildRun } from '../scoring/build-run';
import type { HeaderFacts } from '../scoring/categories';
import { renderRun, renderState } from './render';
import { renderPanel, type PanelTab } from './panel-view';
import { getThemeMode, setThemeMode, toggleTheme, type ThemeMode } from './theme';
import { scoreAccessibility, type A11yResult } from '../a11y/score';
import { runA11yScan } from '../a11y/run';
import { buildFixPrompt } from '../ai/prompt';
import { toJSON, toCSV, toMarkdown } from '../export/serialize';
import { getRuns, saveRun, clearUrl, clearAll, storageUsage, urlCount } from '../history/store';
import { canCompare } from '../history/policy';
import { copyText, downloadText, timestampSlug } from './io';
import {
  clearConfirm, exportMenu, aiPromptPreview, a11yResults, historyView, resourcesView,
  checksView, compareView, settingsView, clearAllConfirm, fieldConsent, coldRunSetup,
} from './overlays';
import { THROTTLE_PROFILES, type ThrottleProfile } from '../background/throttle';
import { fieldBlock } from './field-view';
import {
  fetchFieldData, fetchFieldHistory,
  type FieldHistory, type FieldResult, type FieldScope, type FormFactor,
} from '../field/crux';
import {
  disableField, fieldEnabled, getFieldSettings, setFieldApiKey, setFieldConsent,
} from '../field/settings';

/**
 * Shared controller for the popup and DevTools panel (R-U1). Loads a snapshot,
 * scores it, renders, persists history, keeps the reading live, and wires every
 * action + overlay. Popup and panel differ only in how they resolve the tab and
 * whether they can supply response-header facts — everything else is identical.
 */
export interface SurfaceOptions {
  readonly root: HTMLElement;
  readonly showExport: boolean;
  readonly resolveTab: () => Promise<{ tabId: number; url: string; restricted: boolean } | null>;
  readonly getHeaders?: (tabId: number) => Promise<HeaderFacts | undefined>;
  /** Per-request response headers for the panel resource table. */
  readonly getHeaderMap?: () => Record<string, HeaderInfo>;
  /** 'panel' renders the tabbed depth surface; 'popup' the compact verdict. */
  readonly layout?: 'popup' | 'panel';
  /** Show the "open in a window" control (popup only, not when already popped out). */
  readonly showPopout?: boolean;
}

const RESTRICTED_ICON = `<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`;
const ERROR_ICON = `<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01" stroke-linecap="round"/></svg>`;

/** How often the open surface re-reads the collector (PRD F1 — live values). */
const LIVE_INTERVAL_MS = 1000;
/**
 * Floor on how long the refresh icon spins. The re-read itself is faster than
 * the eye, and the surface already re-polls every second, so without a visible
 * floor a manual re-read is indistinguishable from a dead button.
 */
const REFRESH_SPIN_MS = 550;
/** Shown when the consent dialog is submitted with an empty key field. */
const KEY_REQUIRED_NOTE =
  '<p class="ov-warn" role="alert">A CrUX API key is required — nothing was sent and nothing was saved.</p>';

export function mountSurface(opts: SurfaceOptions): void {
  const { root, showExport } = opts;
  let tabId = -1;
  let origin = '';
  let url = '';
  let lastRun: PerfRun | null = null;
  let scannedA11y: CategoryScore | null = null;
  let lastA11yResult: A11yResult | null = null;
  let forced = false;
  let coldThisSession = false;
  let coldAlreadyStored = false;
  let showAll = false;
  let currentDelta: number | null = null;
  const isPanel = opts.layout === 'panel';
  let activeTab: PanelTab = 'overview';
  let lastSnapshot: CollectorSnapshot | null = null;
  let headerMap: Record<string, HeaderInfo> = {};
  let historyRuns: PerfRun[] = [];
  /** Non-null while an overlay owns the surface — live refresh pauses then. */
  let overlay: string | null = null;
  /** A user-triggered re-read is in flight (drives the spinning refresh icon). */
  let refreshing = false;
  /** Last CrUX result, and the origin it was fetched for — see `lookupField`. */
  let fieldResult: FieldResult | null = null;
  let fieldFetchedKey: string | null = null;
  let fieldLoading = false;
  let fieldHistory: FieldHistory | null = null;
  /** Which population the field panel is showing. Switching refetches. */
  let fieldScope: FieldScope = 'origin';
  let fieldFormFactor: FormFactor = 'combined';
  /** Throttling profile last used, so the Cold Run dialog remembers the choice. */
  let lastThrottle: ThrottleProfile = 'none';
  /** Throttling actually in force for the reading on screen. */
  let activeThrottle: ThrottleProfile = 'none';
  /**
   * The URL history is actually keyed by: the page's own URL at snapshot time.
   * It can differ from the tab URL we resolved — an SPA rewrites the URL with
   * pushState, a redirect lands elsewhere — and reading history under one key
   * while writing under the other shows an empty History on a page that has
   * stored runs.
   */
  let historyUrl = '';
  /** Why the last run wasn't stored, so an empty History can say so (F9). */
  let lastRejectReason: string | null = null;
  /** Last HTML painted — an unchanged surface is never rewritten. */
  let lastHtml = '';
  /** Open/closed state of keyed <details>, kept across live re-renders. */
  const detailsOpen = new Map<string, boolean>();
  /** Run staged for side-by-side comparison (PRD F9). */
  let compareFrom: string | null = null;
  let timer: number | null = null;

  /**
   * The key every history read must use. Falls back to the tab URL only before
   * the first run exists, so reads and writes can never land on different keys.
   */
  function historyKey(): string {
    return historyUrl || url;
  }

  async function getSnapshot(id: number): Promise<CollectorSnapshot> {
    const res = (await chrome.tabs.sendMessage(id, GET_SNAPSHOT)) as Response | undefined;
    if (!res || res.type !== 'PERFLENS_SNAPSHOT') throw new Error('no-collector');
    return res.snapshot;
  }

  /**
   * Read the tab's cold state. Non-destructive: the flag lives until the tab
   * navigates again, so a long-lived surface (panel, pop-out) keeps labelling
   * post-reload readings `cold` instead of silently downgrading them to warm.
   */
  async function readColdState(
    id: number,
  ): Promise<{ wasCold: boolean; captured: boolean; throttle: ThrottleProfile }> {
    const none = { wasCold: false, captured: false, throttle: 'none' as ThrottleProfile };
    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'PERFLENS_COLD_STATE', tabId: id,
      })) as Response;
      return res?.type === 'PERFLENS_COLD_FLAG'
        ? { wasCold: res.wasCold, captured: res.captured, throttle: res.throttle ?? 'none' }
        : none;
    } catch {
      return none;
    }
  }

  async function load(): Promise<void> {
    const tab = await opts.resolveTab();
    if (!tab || tab.restricted) {
      stopLive();
      paint(renderState(RESTRICTED_ICON, "This page can't be measured",
        'Chrome blocks extensions on chrome://, the Web Store, and internal pages. Open any http(s) page to start.'));
      return;
    }
    tabId = tab.tabId;
    url = tab.url;
    try {
      origin = new URL(url).origin;
    } catch {
      origin = '';
    }

    let snapshot: CollectorSnapshot;
    try {
      snapshot = await getSnapshot(tabId);
    } catch {
      stopLive();
      paint(renderState(ERROR_ICON, 'No reading yet',
        'The collector could not be reached on this tab. Reload the page, then reopen PerfLens.'));
      return;
    }

    const cold = await readColdState(tabId);
    coldThisSession = cold.wasCold;
    coldAlreadyStored = cold.captured;
    // The reading the surface takes must record the same conditions the reload
    // actually ran under, not the profile the dialog happens to remember.
    activeThrottle = cold.wasCold ? cold.throttle : 'none';

    await apply(snapshot, { store: true });
    startLive();
    // After the local reading is on screen: field data is a nice-to-have that
    // must never delay or block what PerfLens measured itself.
    void lookupField();
  }

  /** Score a snapshot, render it, and optionally persist it. */
  async function apply(snapshot: CollectorSnapshot, o: { store: boolean }): Promise<void> {
    lastSnapshot = snapshot;
    headerMap = opts.getHeaderMap ? opts.getHeaderMap() : {};

    const headers = opts.getHeaders ? await opts.getHeaders(tabId) : undefined;
    const run = buildRun(snapshot, {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      runType: coldThisSession ? 'cold' : 'warm',
      throttle: activeThrottle,
      forced,
      ...(headers ? { headers } : {}),
      ...(Object.keys(headerMap).length > 0 ? { headerMap } : {}),
      ...(scannedA11y ? { accessibility: scannedA11y } : {}),
    });
    lastRun = run;
    // Key history by the URL we actually measured, never the tab URL we started
    // from — they diverge on SPA route rewrites and redirects.
    historyUrl = run.url;

    // Delta vs the most recent comparable stored run (PRD F1).
    historyRuns = await getRuns(historyUrl);
    const prev = historyRuns.find((r) => r.score !== null && canCompare(r, run).ok);
    currentDelta = prev && run.score !== null ? run.score - (prev.score as number) : null;

    if (!overlay) render(run);
    // Persist as produced, never from SW memory. A cold run the service worker
    // already stored is not written twice — `coldAlreadyStored` is only set when
    // that write actually landed, so a rejected auto-capture falls through here.
    if (o.store && !(coldThisSession && coldAlreadyStored)) {
      const saved = await saveRun(run);
      historyRuns = saved.runs;
      lastRejectReason = saved.stored ? null : rejectReason(run);
    }
  }

  /**
   * Plain-language reason the history policy turned a run away. Without this an
   * unstorable page (dev build, still loading) shows an empty History that tells
   * the user to take a Cold Run — advice that can never work there.
   */
  function rejectReason(run: PerfRun): string | null {
    if (run.score === null) {
      return run.environment.build === 'development'
        ? 'Runs are not stored while the score is suppressed for a development build. Use “Score anyway” on the dev-build banner, then re-read.'
        : 'This run has no score, so there is nothing comparable to store.';
    }
    if (run.tags.includes('loading')) {
      return 'The page had not finished loading, and PerfLens never stores a reading taken before load.';
    }
    if (run.provisional && run.runType === 'warm') {
      return 'Warm reads are stored once you interact with the page (so INP is real). A Cold Run is stored immediately.';
    }
    return null; // a duplicate passive read — nothing worth explaining
  }

  /* ---- live refresh (PRD F1 — LCP/CLS keep moving while the surface is open) ---- */

  function startLive(): void {
    stopLive();
    timer = setInterval(() => void tick(), LIVE_INTERVAL_MS) as unknown as number;
  }

  function stopLive(): void {
    if (timer !== null) clearInterval(timer);
    timer = null;
  }

  async function tick(): Promise<void> {
    if (overlay || tabId < 0) return; // an overlay owns the surface right now
    try {
      const snapshot = await getSnapshot(tabId);
      // A live re-read is the same observation as the last one; the history
      // policy decides whether it is worth storing (dedupe, R-H1).
      await apply(snapshot, { store: true });
    } catch {
      stopLive(); // tab navigated away or the collector went with it
    }
  }

  function render(run: PerfRun): void {
    // Empty string whenever field data is off or absent, so the opt-in leaves no
    // trace in the UI until the user turns it on.
    const field = fieldBlock({
      run,
      result: fieldResult,
      loading: fieldLoading,
      history: fieldHistory,
      scope: fieldScope,
      formFactor: fieldFormFactor,
    });
    if (isPanel && lastSnapshot) {
      paint(renderPanel({
        run,
        snapshot: lastSnapshot,
        headers: headerMap,
        history: historyRuns,
        activeTab,
        showExport,
        refreshing,
        field,
        ...(currentDelta !== null ? { scoreDelta: currentDelta } : {}),
      }));
      return;
    }
    paint(renderRun(run, {
      showExport,
      field,
      refreshing,
      showPopout: opts.showPopout ?? false,
      findingLimit: showAll ? 999 : 3,
      ...(currentDelta !== null ? { scoreDelta: currentDelta } : {}),
    }));
  }

  /**
   * Replace the surface, keeping the state the user owns.
   *
   * The surface re-renders every second to keep the values live, and a bare
   * `innerHTML =` throws away everything the user did in between: an expanded
   * Navigation timing section collapses within a second of being opened, and the
   * scroll position snaps back to the top so the lower half of the panel can't
   * be reached at all. Identical HTML is not written at all, and what the user
   * opened or scrolled to is restored when it is.
   */
  function paint(html: string): void {
    if (html === lastHtml) return;
    const scroller = document.scrollingElement;
    const scrollTop = scroller?.scrollTop ?? 0;
    for (const el of root.querySelectorAll<HTMLDetailsElement>('details[data-key]')) {
      if (el.dataset.key) detailsOpen.set(el.dataset.key, el.open);
    }

    root.innerHTML = html;
    lastHtml = html;

    for (const el of root.querySelectorAll<HTMLDetailsElement>('details[data-key]')) {
      const remembered = el.dataset.key ? detailsOpen.get(el.dataset.key) : undefined;
      if (remembered !== undefined) el.open = remembered; // else keep the markup default
    }
    if (scroller && scrollTop > 0) scroller.scrollTop = scrollTop;
  }

  /**
   * A user-triggered re-read. Functionally the same as the 1s live tick, so the
   * only thing that makes it legible is the spinner — hold it for a moment even
   * when the read returns instantly.
   */
  async function manualRefresh(): Promise<void> {
    if (refreshing) return;
    refreshing = true;
    if (lastRun && !overlay) render(lastRun); // spin before the await
    try {
      await Promise.all([load(), delay(REFRESH_SPIN_MS)]);
    } finally {
      refreshing = false;
      if (lastRun && !overlay) render(lastRun);
    }
  }

  function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** Leave whatever overlay is open and return to the run. */
  function back(): void {
    overlay = null;
    compareFrom = null;
    if (lastRun) render(lastRun);
    if (timer === null && tabId >= 0) startLive();
  }

  function show(name: string, html: string): void {
    overlay = name;
    // Through paint(), so the tracked HTML stays honest: writing the DOM behind
    // its back would make the next identical render a no-op and leave the
    // overlay on screen.
    paint(html);
  }

  async function onAction(action: string, el: HTMLElement): Promise<void> {
    switch (action) {
      case 'refresh': return void manualRefresh();
      case 'popout': return void popOut();
      case 'theme': {
        await toggleTheme();
        if (overlay === 'settings') return void openSettings();
        return;
      }
      case 'theme-mode': {
        await setThemeMode((el.dataset.mode as ThemeMode) ?? 'system');
        return void openSettings();
      }
      case 'settings': return void openSettings();
      case 'field-enable': show('field-consent', fieldConsent(origin)); return;
      case 'field-consent-accept': return void acceptFieldConsent();
      case 'field-disable': return void disableFieldData();
      case 'field-scope':
        return switchField({ scope: (el.dataset.scope as FieldScope) ?? 'origin' });
      case 'field-form-factor':
        return switchField({
          formFactor: (el.dataset.formFactor as FormFactor) ?? 'combined',
        });
      case 'tab':
        activeTab = (el.dataset.tab as PanelTab) ?? 'overview';
        if (lastRun) render(lastRun);
        return;
      case 'back': return back();
      case 'how': return void openExplainer();
      case 'force-score':
      case 'dismiss-dev':
        forced = true; return void load();
      case 'show-all':
        showAll = true; if (lastRun) render(lastRun); return;
      case 'cold': return coldRun();
      case 'cold-start':
        return void startColdRun((el.dataset.throttle as ThrottleProfile) ?? 'none');
      case 'clear': show('clear', clearConfirm(origin)); return;
      case 'clear-confirm': return void doClear();
      case 'clear-history':
        await clearUrl(historyKey());
        return void load();
      case 'clear-all-history':
        show('clear-all', clearAllConfirm(await urlCount()));
        return;
      case 'clear-all-confirm':
        await clearAll();
        return void load();
      case 'history': return void openHistory();
      case 'checks': return openChecks(el.dataset.category ?? 'best-practices');
      case 'compare-pick':
        compareFrom = el.dataset.run ?? null;
        return void openHistory();
      case 'compare-cancel':
        compareFrom = null;
        return void openHistory();
      case 'compare-with': return void openCompare(el.dataset.run ?? '');
      case 'resources':
        if (lastRun) show('resources', resourcesView(lastRun, !!opts.getHeaderMap));
        return;
      case 'a11y': return void runScan();
      case 'a11y-highlight': return void highlightViolation(Number(el.dataset.violation));
      case 'export': show('export', exportMenu()); return;
      case 'export-md': return void exportMd();
      case 'export-json': return exportJson();
      case 'export-csv': return void exportCsv();
      case 'ai-fix': return openAiPrompt(Number(el.dataset.finding));
      case 'ai-copy': return void copyAi();
      default: return;
    }
  }

  function openExplainer(): void {
    // chrome.tabs.create, not window.open: opening our own page this way needs
    // no web_accessible_resources entry, so the explainer stays invisible to
    // (and un-fingerprintable by) ordinary web pages.
    void chrome.tabs.create({ url: chrome.runtime.getURL('how-scoring.html') });
  }

  /** Open PerfLens for this tab in a resizable standalone window (pop-out). */
  async function popOut(): Promise<void> {
    const target = chrome.runtime.getURL(
      `src/popup/index.html?standalone=1&tabId=${tabId}&url=${encodeURIComponent(url)}`,
    );
    try {
      // Open as a maximized window so it fills the screen; the content column
      // centres itself (CSS). Create then maximize — bounds + state can't be
      // set together.
      const win = await chrome.windows.create({ url: target, type: 'popup', focused: true });
      if (win?.id !== undefined) await chrome.windows.update(win.id, { state: 'maximized' });
      window.close();
    } catch {
      // Fall back to a normal tab if a window can't be created.
      await chrome.tabs.create({ url: target });
    }
  }

  /** Offer the throttling choice; the run itself starts from `cold-start`. */
  function coldRun(failure?: string): void {
    show('cold-setup', coldRunSetup(lastThrottle, failure));
  }

  /**
   * Start a Cold Run on the chosen profile.
   *
   * There is no permission request here: Chrome forbids `debugger` as an optional
   * permission, so it is granted at install or not at all (see manifest.config.ts).
   * The user's consent is the profile they pick — PerfLens never attaches the
   * debugger unless they choose a throttled run, and detaches as soon as it ends.
   *
   * A failure never silently falls back to un-throttled: that would hand back an
   * unthrottled number under a throttled label, which is exactly the mislabelling
   * the comparability system exists to prevent.
   */
  async function startColdRun(profile: ThrottleProfile): Promise<void> {
    stopLive();
    show('cold', renderState(
      `<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="1.7"><path d="M12 4v6l4 2" stroke-linecap="round"/><circle cx="12" cy="12" r="9"/></svg>`,
      'Starting Cold Run…',
      profile === 'none'
        ? 'Hard-reloading with the cache bypassed, so every byte comes from the server. Your cookies and sign-in are left untouched. PerfLens captures the baseline automatically once the page finishes loading.'
        : `Hard-reloading under ${THROTTLE_PROFILES[profile]?.label ?? profile} with the cache bypassed. Chrome will show a "being debugged" banner while the reading is taken, and throttling is removed as soon as it finishes.`));

    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'PERFLENS_COLD_RUN', tabId, throttle: profile,
      })) as Response;
      if (res?.type === 'PERFLENS_COLD_STARTED' && profile !== 'none' && !res.throttled) {
        coldRun(throttleFailureMessage(res.reason));
        return;
      }
      lastThrottle = profile;
      // Give the reload time to land, then pick the cold reading up ourselves.
      setTimeout(() => { if (overlay === 'cold') { overlay = null; void load(); } }, 3500);
    } catch {
      back();
    }
  }

  function throttleFailureMessage(reason?: string): string {
    if (reason === 'devtools-open') {
      return 'Chrome allows one debugger per tab, and DevTools is already attached to this one. Close DevTools (or use the popup on a tab without it open) and try again — nothing was measured.';
    }
    if (reason === 'no-permission') {
      return 'Chrome has not granted the debugger permission to this build, so throttling could not be applied. Reload the extension at chrome://extensions and accept the permission prompt. Nothing was measured.';
    }
    return 'Throttling could not be set up on this tab, so nothing was measured — an un-throttled run would not have been what you asked for.';
  }

  async function doClear(): Promise<void> {
    const res = (await chrome.runtime.sendMessage({ type: 'PERFLENS_CLEAR', origin })) as Response;
    if (res?.type === 'PERFLENS_CLEARED') show('clear', clearConfirm(origin, res.result));
  }

  async function openHistory(): Promise<void> {
    const [runs, usage] = await Promise.all([getRuns(historyKey()), storageUsage()]);
    historyRuns = runs;
    show('history', historyView(runs, usage.bytes, compareFrom ?? undefined, lastRejectReason ?? undefined));
  }

  async function openCompare(otherId: string): Promise<void> {
    const runs = historyRuns.length > 0 ? historyRuns : await getRuns(historyKey());
    const a = runs.find((r) => r.id === compareFrom);
    const b = runs.find((r) => r.id === otherId);
    if (!a || !b) return void openHistory();
    show('compare', compareView(a, b));
  }

  async function openSettings(): Promise<void> {
    const [mode, usage, count, field] = await Promise.all([
      getThemeMode(), storageUsage(), urlCount(), getFieldSettings(),
    ]);
    show('settings', settingsView(mode, usage.bytes, count, field));
  }

  /* ---- CrUX field data (opt-in, off by default) ---- */

  /**
   * Accept the consent dialog. The key is read out of the dialog's own input, so
   * consent and credential are recorded in the same action the user took — there
   * is no path that stores consent without a key or a key without consent.
   */
  async function acceptFieldConsent(): Promise<void> {
    const input = root.querySelector<HTMLInputElement>('#crux-key');
    const key = input?.value ?? '';
    if (key.trim() === '') {
      // Refusing silently would look like the button was broken.
      show('field-consent', fieldConsent(origin) + KEY_REQUIRED_NOTE);
      return;
    }
    await setFieldApiKey(key);
    await setFieldConsent(true);
    fieldResult = null;
    fieldFetchedKey = null;
    back();
    void lookupField();
  }

  async function disableFieldData(): Promise<void> {
    await disableField();
    fieldResult = null;
    fieldHistory = null;
    fieldFetchedKey = null;
    return void openSettings();
  }

  /**
   * Fetch field data at most once per origin per surface session.
   *
   * The surface re-reads every second; a network request on that cadence would be
   * abusive to a shared public API and would burn the user's quota in minutes. The
   * result is cached against the origin it was fetched for, so a soft navigation
   * within the same origin reuses it and a real origin change re-fetches.
   */
  async function lookupField(): Promise<void> {
    if (fieldLoading) return;
    // URL scope sends the measured URL; origin scope sends only scheme + host.
    // Stripping the fragment because it never reaches a server anyway.
    const key = fieldScope === 'url' ? (historyKey() || url) : origin;
    if (!key) return;
    const cacheKey = `${fieldScope}|${fieldFormFactor}|${key}`;
    if (fieldFetchedKey === cacheKey) return;

    const settings = await getFieldSettings();
    if (!fieldEnabled(settings)) return;

    fieldLoading = true;
    if (lastRun && !overlay) render(lastRun);
    try {
      const opts = { scope: fieldScope, formFactor: fieldFormFactor };
      // Both in flight together: the trend is useless without the current p75 to
      // anchor it, and serialising them would double the time the panel spends
      // in its loading state.
      const [current, history] = await Promise.all([
        fetchFieldData(key, settings.apiKey as string, fetch, opts),
        fetchFieldHistory(key, settings.apiKey as string, fetch, opts),
      ]);
      fieldResult = current;
      fieldHistory = history.status === 'ok' ? history.data : null;
      fieldFetchedKey = cacheKey;
    } catch {
      fieldResult = { status: 'error', detail: 'request failed' };
      fieldHistory = null;
    } finally {
      fieldLoading = false;
      if (lastRun && !overlay) render(lastRun);
    }
  }

  /**
   * Switch which population the field panel describes.
   *
   * Each combination is fetched at most once per surface session, so flipping
   * between phone and desktop is free after the first look at each.
   */
  function switchField(next: { scope?: FieldScope; formFactor?: FormFactor }): void {
    if (next.scope) fieldScope = next.scope;
    if (next.formFactor) fieldFormFactor = next.formFactor;
    fieldResult = null;
    fieldHistory = null;
    void lookupField();
  }

  function openChecks(category: string): void {
    if (!lastRun) return;
    const checks = category === 'seo'
      ? lastRun.categoryChecks.seo
      : lastRun.categoryChecks['best-practices'];
    show('checks', checksView(category === 'seo' ? 'SEO (basic) checks' : 'Best Practices checks', checks));
  }

  async function runScan(): Promise<void> {
    // Never before `load` — axe needs a settled DOM, and the scan itself would
    // distort the very metrics still being collected (PRD F5 AC).
    if (lastRun?.tags.includes('loading')) return;
    stopLive();
    show('a11y', renderState(
      `<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="1.7"><circle cx="11" cy="11" r="7"/><path d="M16 16l5 5" stroke-linecap="round"/></svg>`,
      'Scanning accessibility…', 'Running axe-core on this page. This can affect INP, so this run is tagged.'));
    try {
      const result = await runA11yScan(tabId);
      lastA11yResult = result;
      scannedA11y = scoreAccessibility(result).category;
      // Fold the new category into lastRun so the strip updates on back.
      if (lastRun) lastRun = { ...lastRun, categories: withA11y(lastRun.categories, scannedA11y), tags: addTag(lastRun.tags) };
      show('a11y', a11yResults(result));
    } catch {
      back();
    }
  }

  async function highlightViolation(index: number): Promise<void> {
    const violation = lastA11yResult?.violations[index];
    if (!violation) return;
    await sendHighlight([...violation.targets], violation.help);
    await flash(true, `Highlighted ${violation.nodeCount} element(s)`);
  }

  async function sendHighlight(selectors: readonly string[], label: string): Promise<void> {
    if (selectors.length === 0 || tabId < 0) return;
    try {
      await chrome.tabs.sendMessage(tabId, { type: 'PERFLENS_HIGHLIGHT', selectors, label });
    } catch {
      /* collector gone — nothing to highlight */
    }
  }

  async function clearHighlight(): Promise<void> {
    if (tabId < 0) return;
    try {
      await chrome.tabs.sendMessage(tabId, { type: 'PERFLENS_HIGHLIGHT_CLEAR' });
    } catch {
      /* ignore */
    }
  }

  function openAiPrompt(index: number): void {
    if (!lastRun || !lastRun.findings[index]) return;
    show('ai', aiPromptPreview(buildFixPrompt(lastRun, lastRun.findings[index]!)));
  }

  async function copyAi(): Promise<void> {
    const ta = document.getElementById('ai-text') as HTMLTextAreaElement | null;
    if (ta) await flash(await copyText(ta.value));
  }

  async function exportMd(): Promise<void> {
    if (lastRun) await flash(await copyText(toMarkdown(lastRun)));
  }
  function exportJson(): void {
    if (lastRun) downloadText(`perflens-${timestampSlug(lastRun.timestamp)}.json`, 'application/json', toJSON(lastRun));
  }
  async function exportCsv(): Promise<void> {
    const runs = await getRuns(historyKey());
    const rows = runs.length > 0 ? runs : lastRun ? [lastRun] : [];
    downloadText(`perflens-${timestampSlug(Date.now())}.csv`, 'text/csv', toCSV(rows));
  }

  async function flash(ok: boolean, message?: string): Promise<void> {
    const note = document.createElement('div');
    note.className = 'toast';
    note.textContent = message ?? (ok ? 'Copied ✓' : 'Copy failed');
    root.appendChild(note);
    setTimeout(() => note.remove(), 1400);
  }

  root.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest('[data-action]') as HTMLElement | null;
    if (!el) return;
    void onAction(el.dataset.action!, el);
  });

  // Highlight-on-hover for rows that know their element (LCP — PRD F1 AC).
  root.addEventListener('mouseover', (e) => {
    const el = (e.target as HTMLElement).closest('[data-hover-selector]') as HTMLElement | null;
    if (!el) return;
    void sendHighlight([el.dataset.hoverSelector ?? ''], el.dataset.hoverLabel ?? '');
  });
  root.addEventListener('mouseout', (e) => {
    const el = (e.target as HTMLElement).closest('[data-hover-selector]') as HTMLElement | null;
    if (el) void clearHighlight();
  });
  root.addEventListener('focusin', (e) => {
    const el = (e.target as HTMLElement).closest('[data-hover-selector]') as HTMLElement | null;
    if (el) void sendHighlight([el.dataset.hoverSelector ?? ''], el.dataset.hoverLabel ?? '');
  });

  // Don't leave an overlay behind in the page, and don't keep polling a tab
  // nobody is looking at.
  window.addEventListener('pagehide', () => {
    stopLive();
    void clearHighlight();
  });

  void load();
}

function withA11y(cats: readonly CategoryScore[], a11y: CategoryScore): CategoryScore[] {
  return cats.map((c) => (c.category === 'accessibility' ? a11y : c));
}
function addTag(tags: readonly PerfRun['tags'][number][]): PerfRun['tags'][number][] {
  return tags.includes('a11y-scanned') ? [...tags] : [...tags, 'a11y-scanned'];
}
