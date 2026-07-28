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
  checksView, compareView, settingsView, clearAllConfirm,
} from './overlays';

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
  /** Run staged for side-by-side comparison (PRD F9). */
  let compareFrom: string | null = null;
  let timer: number | null = null;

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
  async function readColdState(id: number): Promise<{ wasCold: boolean; captured: boolean }> {
    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'PERFLENS_COLD_STATE', tabId: id,
      })) as Response;
      return res?.type === 'PERFLENS_COLD_FLAG'
        ? { wasCold: res.wasCold, captured: res.captured }
        : { wasCold: false, captured: false };
    } catch {
      return { wasCold: false, captured: false };
    }
  }

  async function load(): Promise<void> {
    const tab = await opts.resolveTab();
    if (!tab || tab.restricted) {
      stopLive();
      root.innerHTML = renderState(RESTRICTED_ICON, "This page can't be measured",
        'Chrome blocks extensions on chrome://, the Web Store, and internal pages. Open any http(s) page to start.');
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
      root.innerHTML = renderState(ERROR_ICON, 'No reading yet',
        'The collector could not be reached on this tab. Reload the page, then reopen PerfLens.');
      return;
    }

    const cold = await readColdState(tabId);
    coldThisSession = cold.wasCold;
    coldAlreadyStored = cold.captured;

    await apply(snapshot, { store: true });
    startLive();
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
      forced,
      ...(headers ? { headers } : {}),
      ...(Object.keys(headerMap).length > 0 ? { headerMap } : {}),
      ...(scannedA11y ? { accessibility: scannedA11y } : {}),
    });
    lastRun = run;

    // Delta vs the most recent comparable stored run (PRD F1).
    historyRuns = await getRuns(url);
    const prev = historyRuns.find((r) => r.score !== null && canCompare(r, run).ok);
    currentDelta = prev && run.score !== null ? run.score - (prev.score as number) : null;

    if (!overlay) render(run);
    // Persist as produced, never from SW memory. A cold run already stored by
    // the service worker's auto-capture is not written twice.
    if (o.store && !(coldThisSession && coldAlreadyStored)) {
      historyRuns = await saveRun(run);
    }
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
    if (isPanel && lastSnapshot) {
      root.innerHTML = renderPanel({
        run,
        snapshot: lastSnapshot,
        headers: headerMap,
        history: historyRuns,
        activeTab,
        showExport,
        ...(currentDelta !== null ? { scoreDelta: currentDelta } : {}),
      });
      return;
    }
    root.innerHTML = renderRun(run, {
      showExport,
      showPopout: opts.showPopout ?? false,
      findingLimit: showAll ? 999 : 3,
      ...(currentDelta !== null ? { scoreDelta: currentDelta } : {}),
    });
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
    root.innerHTML = html;
  }

  async function onAction(action: string, el: HTMLElement): Promise<void> {
    switch (action) {
      case 'refresh': return void load();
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
      case 'cold': return void coldRun();
      case 'clear': show('clear', clearConfirm(origin)); return;
      case 'clear-confirm': return void doClear();
      case 'clear-history':
        await clearUrl(url);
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

  async function coldRun(): Promise<void> {
    stopLive();
    show('cold', renderState(
      `<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="1.7"><path d="M12 4v6l4 2" stroke-linecap="round"/><circle cx="12" cy="12" r="9"/></svg>`,
      'Starting Cold Run…',
      'Clearing site data and hard-reloading. PerfLens captures the baseline automatically once the page finishes loading.'));
    try {
      await chrome.runtime.sendMessage({ type: 'PERFLENS_COLD_RUN', tabId, origin });
      // Give the reload time to land, then pick the cold reading up ourselves.
      setTimeout(() => { if (overlay === 'cold') { overlay = null; void load(); } }, 3500);
    } catch {
      back();
    }
  }

  async function doClear(): Promise<void> {
    const res = (await chrome.runtime.sendMessage({ type: 'PERFLENS_CLEAR', origin })) as Response;
    if (res?.type === 'PERFLENS_CLEARED') show('clear', clearConfirm(origin, res.result));
  }

  async function openHistory(): Promise<void> {
    const [runs, usage] = await Promise.all([getRuns(url), storageUsage()]);
    historyRuns = runs;
    show('history', historyView(runs, usage.bytes, compareFrom ?? undefined));
  }

  async function openCompare(otherId: string): Promise<void> {
    const runs = historyRuns.length > 0 ? historyRuns : await getRuns(url);
    const a = runs.find((r) => r.id === compareFrom);
    const b = runs.find((r) => r.id === otherId);
    if (!a || !b) return void openHistory();
    show('compare', compareView(a, b));
  }

  async function openSettings(): Promise<void> {
    const [mode, usage, count] = await Promise.all([getThemeMode(), storageUsage(), urlCount()]);
    show('settings', settingsView(mode, usage.bytes, count));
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
    const runs = await getRuns(url);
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
