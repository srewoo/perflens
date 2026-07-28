import type { CategoryScore, MetricSample, NavTiming, PerfRun, RunTag } from '../shared/types';
import { DISPLAY_ORDER } from '../shared/thresholds';
import { GRADE_COLOR, esc, ms } from './format';
import { rootCauseBlock, findingsBlock } from './findings-view';

/**
 * Pure PerfRun → HTML rendering, shared by popup and panel (R-U1).
 * Every value is escaped; never render a bare score with no context (R-U4).
 */

const METRIC_LABEL: Record<string, string> = {
  LCP: 'LCP', INP: 'INP', CLS: 'CLS', TBT: 'TBT', FCP: 'FCP', TTFB: 'TTFB',
};

/** Plain-language explanation for every tag we can attach to a run. */
const TAG_NOTE: Record<RunTag, string> = {
  provisional: 'No interaction recorded yet, so INP is excluded from the score.',
  partial: 'PerfLens loaded after this navigation started — paint metrics are not available.',
  'soft-nav': 'Measured after an in-page route change; never compared to a full page load.',
  'a11y-scanned': 'An accessibility scan ran this session, which perturbs INP.',
  forced: 'Score forced past the development-build warning.',
  loading: 'The page has not finished loading — these numbers are still moving.',
};

export function renderRun(
  run: PerfRun,
  opts: {
    showExport?: boolean;
    findingLimit?: number;
    scoreDelta?: number;
    showPopout?: boolean;
  } = {},
): string {
  return [
    header(run, opts.showPopout ?? false),
    contextChip(run),
    devtoolsHint(),
    tagStrip(run),
    loadingBanner(run),
    devBuildBanner(run),
    scoreBlock(run, opts.scoreDelta),
    categoryStrip(run.categories),
    rootCauseBlock(run),
    findingsBlock(run, opts.findingLimit ?? 3),
    metricsList(run),
    navTimingBlock(run.navTiming, run.navType === 'soft'),
    actions(run, opts.showExport ?? false),
    `<div class="foot-note">local-only · nothing leaves your machine</div>`,
  ].join('');
}

function header(run: PerfRun, showPopout: boolean): string {
  const popout = showPopout
    ? `<button class="icobtn" data-action="popout" aria-label="Open in a window" title="Open in a resizable window">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 4h6v6" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 4l-8 8" stroke-linecap="round" stroke-linejoin="round"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>`
    : '';
  return `
  <div class="surf-head">
    <span class="mark" aria-hidden="true">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none"><circle cx="10" cy="10" r="6.2" stroke="var(--accent)" stroke-width="1.9"/><path d="M14.6 14.6 L20 20" stroke="var(--accent)" stroke-width="1.9" stroke-linecap="round"/></svg>
    </span>
    <div class="site">
      <div class="t">${esc(run.title || 'Untitled')}</div>
      <div class="u">${esc(run.url)}</div>
    </div>
    ${popout}
    ${themeButton()}
    <button class="icobtn" data-action="history" aria-label="History" title="History">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 8v4l3 2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="8.5"/></svg>
    </button>
    ${settingsButton()}
    <button class="icobtn" data-action="refresh" aria-label="Re-read this page" title="Re-read">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12a8 8 0 0 1 13.7-5.7L20 8" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 4v4h-4" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 12a8 8 0 0 1-13.7 5.7L4 16" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 20v-4h4" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>
  </div>`;
}

export function themeButton(): string {
  return `<button class="icobtn" data-action="theme" aria-label="Theme: system, light or dark" title="Theme (system → light → dark)">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" stroke="none"/></svg>
  </button>`;
}

export function settingsButton(): string {
  return `<button class="icobtn" data-action="settings" aria-label="Settings" title="Settings">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="3.2"/><path d="M12 3v2.2M12 18.8V21M4.6 7.8l1.9 1.1M17.5 15.1l1.9 1.1M4.6 16.2l1.9-1.1M17.5 8.9l1.9-1.1" stroke-linecap="round"/></svg>
  </button>`;
}

export function contextChip(run: PerfRun): string {
  const c = run.context;
  const dev = c.deviceCores ? `${c.deviceCores}-core${c.deviceMemoryGb ? ` · ${c.deviceMemoryGb}GB` : ''}` : 'unknown';
  const buildLabel = run.environment.framework
    ? `${c.build} · ${run.environment.framework}`
    : c.build;
  const chip = (label: string, val: string, unknown = false) =>
    `<span class="cchip${unknown ? ' unknown' : ''}"><span class="led"></span>${label} <b>${esc(val)}</b></span>`;
  return `<div class="ctx" aria-label="Run context">
    ${chip('Cache', c.cache, c.cache === 'unknown')}
    ${chip('Network', c.network, c.network === 'unknown')}
    ${chip('Device', dev, !c.deviceCores)}
    ${chip('Build', buildLabel, c.build === 'unknown')}
  </div>`;
}

/**
 * Points the popup at the panel for the detail the popup cannot show — per-request
 * response headers are only exposed to a DevTools extension, so this is a real
 * capability gap, not a cross-sell (see the same note in `overlays.ts`).
 *
 * Text, not a button: an extension cannot open DevTools programmatically, so the
 * keyboard shortcut is the actionable part. Rendered by the popup layout only —
 * the panel already *is* the destination.
 */
export function devtoolsHint(): string {
  const mac = /mac/i.test(
    (navigator as { userAgentData?: { platform?: string } }).userAgentData?.platform ??
      navigator.platform ??
      '',
  );
  const keys = mac ? '⌥ ⌘ I' : 'F12';
  return `<div class="dthint">
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path d="M9 8 4.5 12 9 16" stroke-linecap="round" stroke-linejoin="round"/><path d="M15 8l4.5 4L15 16" stroke-linecap="round" stroke-linejoin="round"/></svg>
    <span>More detail in <b>DevTools → PerfLens</b>: per-request headers, compression, and the full resource table.</span>
    <kbd>${keys}</kbd>
  </div>`;
}

/**
 * Every tag on the run, with the plain-language reason behind it (PRD F1 AC,
 * §10 required states). A tag that gates comparison must be visible, or the
 * user can't tell why two runs won't compare.
 */
export function tagStrip(run: PerfRun): string {
  if (run.tags.length === 0) return '';
  const chips = run.tags
    .map(
      (t) => `<span class="rtag rtag-${t}" title="${esc(TAG_NOTE[t])}">${esc(t)}</span>`,
    )
    .join('');
  return `<div class="rtags" aria-label="Run tags">${chips}</div>`;
}

function loadingBanner(run: PerfRun): string {
  if (!run.tags.includes('loading')) return '';
  return `<div class="banner load" role="status">
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color:var(--accent)"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2" stroke-linecap="round"/></svg>
    <div><b>Still loading.</b> These values are not final and this reading won't be stored in history.
      Re-read once the page settles for a comparable run.</div>
  </div>`;
}

function devBuildBanner(run: PerfRun): string {
  if (run.score !== null || run.environment.build !== 'development') return '';
  const signals = run.environment.signals.slice(0, 3).join(', ');
  return `<div class="banner dev" role="alert">
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color:var(--warn)"><path d="M12 3 2 20h20L12 3Z" stroke-linejoin="round"/><path d="M12 10v4M12 17h.01" stroke-linecap="round"/></svg>
    <div>
      <b>This looks like a development build.</b> Timings won't reflect production${signals ? ` — ${esc(signals)}` : ''}.
      <div class="banner-actions">
        <button class="btn tiny ghost" data-action="dismiss-dev">Dismiss</button>
        <button class="btn tiny" data-action="force-score">Force a score</button>
      </div>
    </div>
  </div>`;
}

export function scoreBlock(run: PerfRun, delta?: number): string {
  if (run.score === null) {
    return `<div class="scorewrap"><div class="scoremeta"><div class="k">PerfLens Score</div>
      <div class="verdict g-warn">Dev build — score not meaningful</div>
      <button class="how" data-action="how" type="button">Why?</button></div></div>`;
  }
  const loading = run.tags.includes('loading');
  const color = loading ? 'var(--tx-mid)' : GRADE_COLOR[run.grade ?? 'poor'];
  const gaugeStyle = `background:radial-gradient(closest-side, var(--bg-1) 76%, transparent 77% 100%),
    conic-gradient(${color} 0 ${run.score}%, var(--line) ${run.score}% 100%)`;
  // A verdict on a page that hasn't finished loading would be a guess. Say what
  // it is — a running total — rather than dressing it up as a result (R-U4).
  const verdict = loading
    ? 'Still settling — not a verdict yet'
    : run.grade === 'good' ? 'Healthy' : run.grade === 'average' ? 'Needs attention' : 'Slow — worth a look';
  const prov = run.provisional
    ? `<span class="prov" title="Interact with the page to include responsiveness (INP).">${run.score} · provisional</span>`
    : '';
  const deltaChip =
    delta !== undefined && delta !== 0 && !run.provisional
      ? `<span class="delta ${delta > 0 ? 'g-good' : 'g-poor'}">${delta > 0 ? '▲' : '▼'} ${Math.abs(delta)} vs last ${run.runType} run</span>`
      : '';
  return `<div class="scorewrap">
    <div class="gauge" style="${gaugeStyle}" role="img" aria-label="PerfLens score ${run.score} of 100${loading ? ', page still loading' : ''}">
      <span class="num" style="color:${color}">${run.score}</span><span class="lab">${loading ? 'so far' : '/ 100'}</span>
    </div>
    <div class="scoremeta">
      <div class="k">PerfLens Score</div>
      <div class="verdict" style="color:${color}">${verdict}</div>
      ${prov}${deltaChip}
      <button class="how" data-action="how" type="button">How is this calculated?</button>
    </div>
  </div>`;
}

/**
 * Four independent category scores, no composite (R-S1). The two check-based
 * categories are buttons: their score is only meaningful with the checks behind
 * it, so the evidence is always one click away (R-U4).
 */
export function categoryStrip(cats: readonly CategoryScore[]): string {
  const names: Record<string, string> = {
    performance: 'Performance', accessibility: 'Accessibility',
    'best-practices': 'Best Practices', seo: 'SEO',
  };
  const cells = cats.map((c) => {
    const val = c.score === null ? '—' : String(c.score);
    const color = c.score === null ? 'var(--tx-lo)' : GRADE_COLOR[c.grade ?? 'poor'];
    const note = confLabel(c);
    const inner = `<div class="cv" style="color:${color}">${val}</div>
      <div class="cn">${names[c.category]}</div><div class="cc">${esc(note)}</div>`;
    const checkable = c.category === 'best-practices' || c.category === 'seo';
    return checkable
      ? `<button class="cat act" data-action="checks" data-category="${c.category}"
          title="See the checks behind this score">${inner}</button>`
      : `<div class="cat">${inner}</div>`;
  });
  return `<div class="cats">${cells.join('')}</div>`;
}

function confLabel(c: CategoryScore): string {
  if (c.category === 'accessibility' && c.score === null) return 'Scan to see';
  if (c.category === 'seo') return 'Basic · 4 checks';
  if (c.category === 'best-practices') return '12 checks ›';
  return c.confidence === 'high' ? 'High conf.' : c.confidence === 'medium' ? 'Med conf.' : 'Low conf.';
}

/**
 * The live Web Vitals list. Open by default — in a Web Vitals tool the values
 * are the point, not a disclosure. Hovering a row with a known element (LCP)
 * highlights it in the page (PRD F1 AC).
 */
export function metricsList(run: PerfRun): string {
  const rows = DISPLAY_ORDER.map((id) => metricRow(run.metrics[id], run)).join('');
  return `<details class="metrics-details" open><summary class="mhead"><h3>Live Web Vitals</h3><span class="sub">updates while open ▾</span></summary>${rows}</details>`;
}

function metricRow(m: MetricSample, run: PerfRun): string {
  const label = METRIC_LABEL[m.id] ?? m.id;
  if (m.value === null) {
    return `<div class="mrow"><span class="mid">${label}</span>
      <span class="mreason">— ${esc(m.unavailableReason ?? 'unavailable')}</span></div>`;
  }
  const bandClass = m.band === 'good' ? 'good' : m.band === 'poor' ? 'poor' : 'warn';
  const bandLabel = m.band === 'good' ? 'good' : m.band === 'poor' ? 'poor' : 'needs work';
  const shown = formatValue(m);
  const el = m.id === 'LCP' ? run.lcpElement : null;
  const hover = el
    ? ` class="mrow hoverable" data-hover-selector="${esc(el.selector)}" data-hover-label="${esc(el.label)}" tabindex="0" title="Hover to highlight this element on the page"`
    : ' class="mrow"';
  return `<div${hover}>
    <span class="mid">${label}</span>
    <span class="mband bg-${bandClass} g-${bandClass}">${bandLabel}</span>
    ${el ? `<span class="mel">${esc(el.label)}</span>` : ''}
    <span class="mval g-${bandClass}">${shown.n}<small>${shown.u}</small></span>
  </div>`;
}

function formatValue(m: MetricSample): { n: string; u: string } {
  const v = m.value as number;
  if (m.unit === 's') return { n: v.toFixed(2), u: 's' };
  if (m.unit === 'ms') return { n: String(Math.round(v)), u: 'ms' };
  return { n: v.toFixed(3), u: '' };
}

/** Navigation Timing breakdown (PRD F1) — where the time before paint went. */
export function navTimingBlock(t: NavTiming, softNav: boolean): string {
  const rows: readonly [string, number | null][] = [
    ['DNS', t.dns], ['TCP', t.tcp], ['TLS', t.tls], ['Request', t.request],
    ['Response', t.response], ['DOM interactive', t.domInteractive],
    ['DOM complete', t.domComplete], ['Load', t.load],
  ];
  if (rows.every(([, v]) => v === null)) return '';
  const max = Math.max(...rows.map(([, v]) => v ?? 0), 1);
  const body = rows
    .map(([label, v]) => {
      if (v === null) {
        return `<div class="ntrow"><span class="ntk">${label}</span><span class="ntv mut">—</span></div>`;
      }
      return `<div class="ntrow"><span class="ntk">${label}</span>
        <span class="ntbar" aria-hidden="true"><i style="width:${Math.max(1, (v / max) * 100)}%"></i></span>
        <span class="ntv">${ms(v)}</span></div>`;
    })
    .join('');
  const note = softNav
    ? `<p class="ov-note nt-note">This breakdown belongs to the original page load, not the route change.</p>`
    : '';
  return `<details class="metrics-details nav-timing"><summary class="mhead">
      <h3>Navigation timing</h3><span class="sub">time to first byte and beyond ▾</span>
    </summary>${note}<div class="ntbody">${body}</div></details>`;
}

export function actions(run: PerfRun, showExport: boolean): string {
  const a11y = run.tags.includes('a11y-scanned');
  const loading = run.tags.includes('loading');
  const a11yTitle = loading
    ? 'Available once the page has finished loading'
    : 'Run an accessibility scan (may affect INP)';
  return `<div class="actions">
    <button class="btn primary" data-action="cold" title="Clears site data, hard-reloads, and captures a comparable baseline.">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 4v6l4 2" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.5 9a8 8 0 1 1-.3 4.5" stroke-linecap="round"/><path d="M4 4v4h4" stroke-linecap="round" stroke-linejoin="round"/></svg>
      Cold Run
    </button>
    <button class="btn ghost" data-action="a11y" ${a11y || loading ? 'disabled' : ''} title="${a11yTitle}">${a11y ? 'Scanned' : 'A11y scan'}</button>
    ${run.resources && run.resources.rollups.length > 0 ? `<button class="btn ghost" data-action="resources" title="Resource breakdown">Resources</button>` : ''}
    <button class="btn ghost" data-action="clear" title="Clear this site's data">Clear</button>
    ${showExport ? `<button class="btn ghost" data-action="export" title="Export evidence">Export</button>` : ''}
  </div>`;
}

export function renderState(icon: string, title: string, detail: string): string {
  return `<div class="state">${icon}<div class="st">${esc(title)}</div><div class="sd">${esc(detail)}</div></div>`;
}
