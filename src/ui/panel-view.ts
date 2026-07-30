import type { CollectorSnapshot, HeaderInfo, ResourceEntry } from '../shared/messages';
import type { MetricId, PerfRun } from '../shared/types';
import { DISPLAY_ORDER, bandFor } from '../shared/thresholds';
import { esc, bytes, ms, shortUrl } from './format';
import {
  scoreBlock, categoryStrip, contextChip, actions, tagStrip, navTimingBlock, blockingBlock,
  attributionBlock,
  themeButton, settingsButton,
} from './render';
import { rootCauseBlock, findingsBlock } from './findings-view';
import { categorize } from '../scoring/resources';
import { canCompare, regressed } from '../history/policy';

/**
 * DevTools panel depth surface (PRD F11). A tabbed layout — Overview,
 * Resources (per-request table + response headers), Findings, History, Long
 * tasks — plus a metric rail with sparklines across the top. Shares the data
 * model and render building blocks with the popup (R-U1).
 */
export type PanelTab = 'overview' | 'resources' | 'findings' | 'history' | 'longtasks';

export interface PanelParams {
  readonly run: PerfRun;
  readonly snapshot: CollectorSnapshot;
  readonly headers: Readonly<Record<string, HeaderInfo>>;
  readonly history: readonly PerfRun[];
  readonly activeTab: PanelTab;
  readonly showExport: boolean;
  readonly scoreDelta?: number;
  /** A manual re-read is in flight — spin the refresh icon so it reads as live. */
  readonly refreshing?: boolean;
  /** Pre-rendered CrUX field comparison, or '' when the opt-in is off. */
  readonly field?: string;
}

const TABS: readonly { id: PanelTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'resources', label: 'Resources' },
  { id: 'findings', label: 'Findings' },
  { id: 'history', label: 'History' },
  { id: 'longtasks', label: 'Long tasks' },
];

export function renderPanel(p: PanelParams): string {
  return `<div class="panel-root">
    ${panelHeader(p.run, p.refreshing ?? false)}
    ${contextChip(p.run)}
    ${tagStrip(p.run)}
    ${metricRail(p.run, p.history)}
    ${tabNav(p.activeTab, p.snapshot)}
    <div class="tab-body">${tabBody(p)}</div>
  </div>`;
}

function panelHeader(run: PerfRun, refreshing: boolean): string {
  return `<div class="surf-head">
    <span class="mark" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none"><circle cx="10" cy="10" r="6.2" stroke="var(--accent)" stroke-width="1.9"/><path d="M14.6 14.6 L20 20" stroke="var(--accent)" stroke-width="1.9" stroke-linecap="round"/></svg></span>
    <div class="site"><div class="t">${esc(run.title || 'Untitled')}</div><div class="u">${esc(run.url)}</div></div>
    ${themeButton()}
    ${settingsButton()}
    <button class="icobtn${refreshing ? ' spin' : ''}" data-action="refresh" aria-label="Re-read" title="Re-read now (PerfLens also re-reads every second while this is open)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12a8 8 0 0 1 13.7-5.7L20 8" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 4v4h-4" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 12a8 8 0 0 1-13.7 5.7L4 16" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 20v-4h4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
  </div>`;
}

function tabNav(active: PanelTab, snap: CollectorSnapshot): string {
  const counts: Partial<Record<PanelTab, number>> = {
    resources: snap.resources.length,
    longtasks: snap.longTasks.length,
  };
  return `<div class="devtabs" role="tablist">${TABS.map((t) => {
    const n = counts[t.id];
    return `<button class="devtab${t.id === active ? ' on' : ''}" role="tab" data-action="tab" data-tab="${t.id}">${t.label}${
      n !== undefined ? ` <span class="tabn">${n}</span>` : ''
    }</button>`;
  }).join('')}</div>`;
}

function tabBody(p: PanelParams): string {
  switch (p.activeTab) {
    case 'overview': return overviewTab(p);
    case 'resources': return resourcesTab(p.snapshot, p.headers);
    case 'findings': return findingsBlock(p.run, 999);
    case 'history': return historyTab(p.history);
    case 'longtasks': return longTasksTab(p.snapshot);
  }
}

function overviewTab(p: PanelParams): string {
  return [
    scoreBlock(p.run, p.scoreDelta),
    categoryStrip(p.run.categories),
    rootCauseBlock(p.run),
    findingsBlock(p.run, 3),
    attributionBlock(p.run),
    p.field ?? '',
    blockingBlock(p.run),
    navTimingBlock(p.run.navTiming, p.run.navType === 'soft'),
    actions(p.run, p.showExport),
  ].join('');
}

/* ---- metric rail (sparklines + regression deltas) ---- */
function metricRail(run: PerfRun, history: readonly PerfRun[]): string {
  const chronological = [...history].reverse();
  const cards = DISPLAY_ORDER.slice(0, 5).map((id) => railCard(id, run, chronological));
  return `<div class="rail">${cards.join('')}</div>`;
}

function railCard(id: MetricId, run: PerfRun, chronological: readonly PerfRun[]): string {
  const m = run.metrics[id];
  const series = [...chronological, run]
    .map((r) => r.metrics[id].value)
    .filter((v): v is number => v !== null);
  if (m.value === null) {
    return `<div class="rcard"><div class="rk">${id}</div><div class="rv mut">—</div><div class="rd mut">${esc(m.unavailableReason ?? '')}</div></div>`;
  }
  const band = m.band ?? bandFor(id, m.value);
  const bandClass = band === 'good' ? 'good' : band === 'poor' ? 'poor' : 'warn';
  const prev = chronological.length > 0 ? chronological[chronological.length - 1]!.metrics[id].value : null;
  const delta = prev !== null ? m.value - prev : null;
  const unit = m.unit === 'score' ? '' : m.unit;
  const shown = m.unit === 'score' ? m.value.toFixed(3) : m.unit === 's' ? m.value.toFixed(2) : String(Math.round(m.value));
  return `<div class="rcard">
    <div class="rk">${id} <span class="mband bg-${bandClass} g-${bandClass}">${band === 'needs-improvement' ? 'needs work' : band}</span></div>
    <div class="rv g-${bandClass}">${shown}<small>${unit}</small></div>
    ${sparkline(series, `var(--${bandClass === 'good' ? 'good' : bandClass === 'poor' ? 'poor' : 'warn'})`)}
    ${delta !== null && delta !== 0 ? `<div class="rd ${worse(id, delta) ? 'g-poor' : 'g-good'}">${delta > 0 ? '▲' : '▼'} ${fmtDelta(id, Math.abs(delta))}</div>` : `<div class="rd mut">— stable</div>`}
  </div>`;
}

function worse(id: MetricId, delta: number): boolean {
  // For every metric here, a higher value is worse.
  return delta > 0;
}
function fmtDelta(id: MetricId, v: number): string {
  const unit = id === 'CLS' ? '' : id === 'LCP' || id === 'FCP' ? 's' : 'ms';
  return id === 'CLS' ? v.toFixed(3) : id === 'LCP' || id === 'FCP' ? `${v.toFixed(2)}${unit}` : `${Math.round(v)}${unit}`;
}

function sparkline(values: readonly number[], stroke: string): string {
  if (values.length < 2) return `<svg class="spark" width="100%" height="24" viewBox="0 0 120 24"></svg>`;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * 118 + 1;
      const y = 22 - ((v - min) / span) * 20;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const last = pts.split(' ').pop() ?? '';
  const [lx, ly] = last.split(',');
  return `<svg class="spark" width="100%" height="24" viewBox="0 0 120 24" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="1.5"/><circle cx="${lx}" cy="${ly}" r="2.2" fill="${stroke}"/></svg>`;
}

/* ---- resources tab (per-request table + response headers) ---- */
function resourcesTab(snap: CollectorSnapshot, headers: Readonly<Record<string, HeaderInfo>>): string {
  const sorted = [...snap.resources].sort((a, b) => b.transferSize - a.transferSize).slice(0, 60);
  const rows = sorted.map((r) => resourceRow(r, headers[r.name])).join('');
  const blind = snap.resources.filter((r) => r.crossOrigin && r.transferSize === 0 && r.encodedBodySize === 0).length;
  const total = snap.resources.reduce((s, r) => s + r.transferSize, 0);
  const weight = `${blind > 0 ? '≥ ' : ''}${bytes(total)}`;
  return `<div class="restable-wrap">
    <table class="restable">
      <thead><tr><th>Resource</th><th class="num">Type</th><th class="num">Transfer</th><th class="num">Time</th><th class="num">Encoding</th><th class="num">Cache</th><th class="num">Blocking</th></tr></thead>
      <tbody>
        ${rows}
        ${blind > 0 ? `<tr class="blind"><td>${blind} cross-origin resource(s) — size not visible (no Timing-Allow-Origin)</td><td class="num">—</td><td class="num">no TAO</td><td class="num">—</td><td class="num">—</td><td class="num">—</td><td class="num">blind</td></tr>` : ''}
        <tr class="total"><td>Page weight · ${snap.resources.length} requests</td><td class="num"></td><td class="num">${weight}</td><td class="num"></td><td class="num"></td><td class="num"></td><td class="num"></td></tr>
      </tbody>
    </table>
    <p class="ov-note" style="margin-top:12px">Response headers come from the DevTools network log — requests made before this panel opened may be missing. Reload the page with the panel open for full coverage.</p>
  </div>`;
}

function resourceRow(r: ResourceEntry, h: HeaderInfo | undefined): string {
  const blind = r.crossOrigin && r.transferSize === 0 && r.encodedBodySize === 0;
  const enc = h?.compression ? `<span class="g-good">${esc(h.compression)}</span>` : h ? '<span class="g-poor">none</span>' : '—';
  const cache = h?.cacheControl ? okBadge(/max-age|immutable/.test(h.cacheControl)) : '—';
  return `<tr>
    <td title="${esc(r.name)}"><span class="swatch cat-${categorize(r)}"></span>${esc(shortUrl(r.name))}${r.crossOrigin ? ' <span class="mut">·3p</span>' : ''}</td>
    <td class="num">${categorize(r)}</td>
    <td class="num">${blind ? '<span class="mut">no TAO</span>' : bytes(r.transferSize)}</td>
    <td class="num">${ms(r.duration)}</td>
    <td class="num">${enc}</td>
    <td class="num">${cache}</td>
    <td class="num">${r.renderBlocking ? '<span class="g-poor">blocking</span>' : '—'}</td>
  </tr>`;
}
function okBadge(ok: boolean): string {
  return ok ? '<span class="g-good">set</span>' : '<span class="g-poor">missing</span>';
}

/* ---- long tasks tab ---- */
function longTasksTab(snap: CollectorSnapshot): string {
  if (snap.longTasks.length === 0) {
    return `<div class="state"><div class="st">No long tasks recorded</div><div class="sd">The main thread wasn't blocked for over 50ms during this session.</div></div>`;
  }
  const sorted = [...snap.longTasks].sort((a, b) => b.duration - a.duration);
  const tbt = snap.longTasks.reduce((s, t) => s + Math.max(0, t.duration - 50), 0);
  const rows = sorted
    .map(
      (t) => `<tr><td class="num">${ms(t.startTime)}</td><td class="num">${ms(t.duration)}</td><td class="num g-poor">+${ms(Math.max(0, t.duration - 50))}</td></tr>`,
    )
    .join('');
  return `<div class="restable-wrap">
    <p class="ov-note">${snap.longTasks.length} long task(s) · total blocking time <b>${ms(tbt)}</b> (blocking = time over the 50ms threshold).</p>
    <table class="restable">
      <thead><tr><th class="num">Start</th><th class="num">Duration</th><th class="num">Blocking</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>`;
}

/* ---- history tab (inline; comparison gating) ---- */
function historyTab(runs: readonly PerfRun[]): string {
  if (runs.length === 0) {
    return `<div class="state"><div class="st">No runs stored for this URL yet</div><div class="sd">Run a Cold Run to capture a comparable baseline.</div></div>`;
  }
  const rows = runs
    .map((r, i) => {
      const prev = runs[i + 1];
      const reg = prev ? regressed(prev, r) : false;
      const delta = prev && prev.score !== null && r.score !== null ? r.score - prev.score : null;
      const cmp = prev ? canCompare(prev, r) : { ok: true };
      return `<div class="hist-row">
        <span class="hm">${new Date(r.timestamp).toLocaleString()}</span>
        <span class="tag">${r.runType}</span>${r.provisional ? '<span class="tag">provisional</span>' : ''}
        <span class="hval" style="color:${r.grade === 'good' ? 'var(--good)' : r.grade === 'average' ? 'var(--warn)' : 'var(--poor)'}">${r.score}</span>
        ${delta !== null ? `<span class="hd ${delta >= 0 ? 'g-good' : 'g-poor'}">${delta >= 0 ? '▲' : '▼'}${Math.abs(delta)}</span>` : '<span class="hd mut">—</span>'}
        ${reg ? '<span class="tag g-poor">regression</span>' : ''}
        ${prev && !cmp.ok ? `<span class="tag" title="${esc(cmp.reason ?? '')}">≠ conditions</span>` : ''}
        <button class="tag act" data-action="compare-pick" data-run="${esc(r.id)}">compare…</button>
      </div>`;
    })
    .join('');
  return `<div class="ov-list">${rows}</div>
    <div class="hist-foot"><span>last ${runs.length} run(s)</span><button class="btn tiny ghost" data-action="clear-history">Delete this URL's history</button></div>`;
}
