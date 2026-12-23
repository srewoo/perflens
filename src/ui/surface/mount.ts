import { createExportActions } from '../export-actions';
import { createFieldController } from '../field-controller';
import { createHighlightController } from '../highlight-controller';
import { accessScreen } from '../overlays/access';
import { NO_FILTER, type WaterfallFilter } from '../panel/waterfall';
import type { PanelTab } from '../panel-view';
import { renderState } from '../render';
import { accessActions } from './access-actions';
import { budgetActions } from './budget-actions';
import { coldActions } from './cold-actions';
import { evidenceActions } from './evidence-actions';
import { historyActions } from './history-actions';
import { journeyActions } from './journey-actions';
import { labActions } from './lab-actions';
import { createPainter } from './painter';
import { createReading, type LoadOutcome } from './reading';
import { settingsActions } from './settings-actions';
import {
  type ActionMap, type Surface, type SurfaceOptions, type SurfaceState,
} from './types';
import { surfaceHtml, tabHost } from './view';

/**
 * Shared controller for the popup, the report window and the DevTools panel. They differ only in how they
 * find their tab and whether they can supply response headers.
 */

/** A re-read is faster than the eye, so the icon spins at least this long. */
const REFRESH_SPIN_MS = 550;
const LOCK_ICON = '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
const ALERT_ICON = '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01" stroke-linecap="round"/></svg>';

export function mountSurface(opts: SurfaceOptions): void {
  const state = initialState();
  const paint = createPainter(opts.root);
  const pageUrl = (): string => state.run?.url ?? state.url;

  const render = (): void => {
    const html = surfaceHtml(opts, state, field);
    if (html !== null && !state.overlay) paint(html);
  };
  const field = createFieldController({
    getOrigin: () => state.origin, getUrl: pageUrl, onChange: render,
  });
  const reading = createReading(opts, state, render);
  let actions: ActionMap = {};

  const load = async (): Promise<void> => {
    const outcome = await reading.load();
    if (outcome !== 'ok') {
      state.overlay = null;
      paint(blockedScreen(outcome, state));
      return;
    }
    // Field data must never delay or block what was measured here.
    void field.lookup();
    // Work the service worker is still doing for this tab takes the screen back.
    void actions['resume']?.(opts.root);
  };

  const surface: Surface = {
    opts, state, field, pageUrl, load, render,
    highlight: createHighlightController(() => state.tabId),
    exports: createExportActions(opts.root),
    stopLive: reading.stopLive,
    show: (overlay, html) => {
      state.overlay = overlay;
      paint(html);
    },
    back: () => {
      state.overlay = null;
      state.compareFrom = null;
      if (!state.run) return void load();
      render();
      reading.startLive();
    },
  };
  actions = {
    ...accessActions(surface), ...budgetActions(surface), ...coldActions(surface),
    ...evidenceActions(surface), ...historyActions(surface), ...settingsActions(surface),
    ...labActions(surface), ...journeyActions(surface), ...navigationActions(surface),
  };
  listen(surface, actions);
  opts.onNavigated?.(() => { if (!state.overlay) void load(); });
  void load();
}

function navigationActions(s: Surface): ActionMap {
  const { state } = s;
  const score = (): Promise<void> => { state.forced = true; return s.load(); };
  return {
    back: s.back,
    'force-score': score,
    'show-all': () => { state.showAll = true; s.render(); },
    tab: (el) => {
      state.tab = (el.dataset.tab as PanelTab) ?? 'overview';
      s.render();
    },
    refresh: async () => {
      if (state.refreshing) return;
      state.refreshing = true;
      s.render();
      try {
        await Promise.all([s.load(), new Promise((done) => setTimeout(done, REFRESH_SPIN_MS))]);
      } finally {
        state.refreshing = false;
        if (state.snapshot) s.render();
      }
    },
  };
}

function listen(s: Surface, actions: ActionMap): void {
  const { root } = s.opts;
  const closest = (e: Event, selector: string): HTMLElement | null =>
    (e.target as HTMLElement).closest<HTMLElement>(selector);

  root.addEventListener('click', (e) => {
    const el = closest(e, '[data-action]');
    if (el?.dataset.action) void actions[el.dataset.action]?.(el);
  });
  root.addEventListener('change', (e) => {
    const el = closest(e, '[data-import]');
    if (el) void actions['import-file']?.(el);
  });
  root.addEventListener('input', (e) => {
    const el = closest(e, '[data-filter]') as HTMLInputElement | HTMLSelectElement | null;
    if (!el) return;
    s.state.filter = { ...s.state.filter, [el.dataset.filter ?? '']: el.value } as WaterfallFilter;
    s.render();
  });
  // Rows that know their element outline it in the page.
  const outline = (e: Event): void => {
    const el = closest(e, '[data-hover-selector]');
    if (el) void s.highlight.show([el.dataset.hoverSelector ?? ''], el.dataset.hoverLabel ?? '');
  };
  const clear = (e: Event): void => {
    if (closest(e, '[data-hover-selector]')) void s.highlight.clear();
  };
  root.addEventListener('mouseover', outline);
  root.addEventListener('focusin', outline);
  root.addEventListener('mouseout', clear);
  root.addEventListener('focusout', clear);
  window.addEventListener('pagehide', () => {
    s.stopLive();
    void s.highlight.clear();
  });
}

function blockedScreen(outcome: Exclude<LoadOutcome, 'ok'>, state: SurfaceState): string {
  switch (outcome) {
    case 'restricted':
      return renderState(LOCK_ICON, "This page can't be measured",
        'Chrome blocks extensions on chrome://, the Web Store, and internal pages. Open any http(s) page to start.');
    case 'no-access': return accessScreen(tabHost(state));
    case 'no-reading':
      return renderState(ALERT_ICON, 'No reading yet',
        'The collector could not be reached on this tab. Reload the page, then reopen PerfLens.');
  }
}

function initialState(): SurfaceState {
  return {
    tabId: -1, origin: '', url: '', run: null, snapshot: null, headers: {}, history: [],
    teamRuns: [], delta: null, rejectReason: null, forced: false, cold: null,
    accessibility: null, a11yResult: null, access: { site: false, all: false },
    budgets: { everywhere: {}, sites: {} }, coverage: null, frames: null, diagnosticsNote: null,
    overlay: null, tab: 'overview', filter: NO_FILTER, showAll: false, refreshing: false,
    lastThrottle: 'none', lastLabel: '', compareFrom: null, fixes: [], promptFinding: null,
    lastPhone: false,
  };
}
