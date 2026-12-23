import '../src/ui/theme.css';
import '../src/panel/panel.css';
import { renderRun } from '../src/ui/render';
import { renderPanel, type PanelTab } from '../src/ui/panel-view';
import { buildRun } from '../src/scoring/build-run';
import { evaluateBudget, SUGGESTED_BUDGET } from '../src/budgets/budget';
import { budgetStrip } from '../src/ui/budget-view';
import { coldRunSetup } from '../src/ui/overlays';
import { NO_FILTER } from '../src/ui/panel/waterfall';
import { DEMO_SNAPSHOT, DEMO_HEADERS } from './demo-run';

/**
 * Renders one store asset per page load, driven by `?shot=`. The screenshots come
 * from the real `renderRun`/`renderPanel` output — a hand-drawn mock would drift
 * from the product the moment the UI changed, and the store rejects images that
 * do not show the actual extension.
 *
 * Captured by `npm run store:capture`. Every frame is a fixed pixel size so the
 * capture needs no cropping.
 */

const SHOT = new URLSearchParams(location.search).get('shot') ?? 'popup';

const run = buildRun(DEMO_SNAPSHOT, {
  id: 'demo',
  timestamp: Date.parse('2026-07-28T10:24:00Z'),
  headerMap: DEMO_HEADERS,
});

const panel = (activeTab: PanelTab): string =>
  renderPanel({
    run,
    snapshot: DEMO_SNAPSHOT,
    headers: DEMO_HEADERS,
    history: [],
    activeTab,
    showExport: true,
    filter: NO_FILTER,
    budget: budgetStrip(evaluateBudget(SUGGESTED_BUDGET, run)),
  });

interface Shot {
  readonly w: number;
  readonly h: number;
  /** Frame body. `caption` is the marketing text beside the surface. */
  readonly html: string;
}

const chrome = (addr: string, inner: string, cls: string): string => `
  <div class="chrome">
    <div class="bar"><i></i><i></i><i></i><div class="addr">${addr}</div></div>
    <div class="surface ${cls} fade">${inner}</div>
  </div>`;

const caption = (title: string, body: string): string => `
  <div class="caption">
    <h1>${title}</h1>
    <p>${body}</p>
  </div>`;

const popupHtml = renderRun(run, { showExport: true });

const SHOTS: Readonly<Record<string, Shot>> = {
  popup: {
    w: 1280, h: 800,
    html: `<div class="stage">
      ${caption(
        'The score for the page you are actually on',
        'No account and nothing to set up. PerfLens reads your own session, grades it against Core Web Vitals and names what to fix first.',
      )}
      ${chrome('northwind.example/pricing', popupHtml, 'popup')}
    </div>`,
  },
  conditions: {
    w: 1280, h: 800,
    html: `<div class="stage">
      ${caption(
        'Try it as a slow phone, on a slow network, or with none',
        'A Cold Run reloads the page like a first visit. Pick a machine speed and a network separately, or check whether the page still opens offline.',
      )}
      ${chrome('northwind.example/pricing', coldRunSetup({ current: 'slow-4g-4x', label: 'Before image fix' }), 'popup')}
    </div>`,
  },
  panel: {
    w: 1280, h: 800,
    html: `<div class="stage centred">
      ${chrome('DevTools → PerfLens — Overview', panel('overview'), 'panel')}
    </div>`,
  },
  findings: {
    w: 1280, h: 800,
    html: `<div class="stage centred">
      ${chrome('DevTools → PerfLens — Findings', panel('findings'), 'panel')}
    </div>`,
  },
  waterfall: {
    w: 1280, h: 800,
    html: `<div class="stage centred">
      ${chrome('DevTools → PerfLens — Waterfall', panel('waterfall'), 'panel')}
    </div>`,
  },
};

const shot = SHOTS[SHOT];
if (!shot) throw new Error(`unknown shot "${SHOT}" — one of: ${Object.keys(SHOTS).join(', ')}`);

const frame = document.getElementById('frame')!;
frame.style.width = `${shot.w}px`;
frame.style.height = `${shot.h}px`;
frame.innerHTML = shot.html;

// The capture script waits on this flag rather than a fixed sleep.
document.documentElement.dataset.shotReady = 'true';
