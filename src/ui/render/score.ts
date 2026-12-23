import type { CategoryChecks, CategoryScore, MetricSample, PerfRun } from '../../shared/types';
import { DISPLAY_ORDER } from '../../shared/thresholds';
import { GRADE_COLOR, esc } from '../format';

/** The score dial, the four category scores, and the per-metric list. */

const METRIC_LABEL: Record<string, string> = {
  LCP: 'LCP', INP: 'INP', CLS: 'CLS', TBT: 'TBT', FCP: 'FCP', TTFB: 'TTFB',
};

export function scoreBlock(run: PerfRun, delta?: number): string {
  if (run.score === null) {
    return `<div class="scorewrap"><div class="scoremeta"><div class="k">PerfLens Score</div>
      <div class="verdict g-warn">${run.environment.build === 'development'
        ? 'Dev build — score not meaningful' : 'Nothing measured yet'}</div>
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
      ? `<span class="delta ${delta > 0 ? 'g-good' : 'g-poor'}">${delta > 0 ? '▲' : '▼'} ${Math.abs(delta)} vs last ${run.runType === 'cold' ? 'Cold Run' : 'reading'}</span>`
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
export function categoryStrip(cats: readonly CategoryScore[], checks: CategoryChecks): string {
  const names: Record<string, string> = {
    performance: 'Performance', accessibility: 'Accessibility',
    'best-practices': 'Best Practices', seo: 'SEO',
  };
  const cells = cats.map((c) => {
    const val = c.score === null ? '—' : String(c.score);
    const color = c.score === null ? 'var(--tx-lo)' : GRADE_COLOR[c.grade ?? 'poor'];
    const note = confLabel(c, checks);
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

function confLabel(c: CategoryScore, checks: CategoryChecks): string {
  if (c.category === 'accessibility' && c.score === null) return 'Scan to see';
  if (c.category === 'seo' || c.category === 'best-practices') {
    const known = checks[c.category].filter((check) => check.status !== 'unknown').length;
    return `${known} checks ›`;
  }
  if (c.score === null) return 'Not scored';
  return c.confidence === 'high' ? 'High conf.' : c.confidence === 'medium' ? 'Med conf.' : 'Low conf.';
}

/**
 * The live Web Vitals list. Open by default — in a Web Vitals tool the values
 * are the point, not a disclosure. Hovering a row with a known element (LCP)
 * highlights it in the page (PRD F1 AC).
 */
export function metricsList(run: PerfRun): string {
  const rows = DISPLAY_ORDER.map((id) => metricRow(run.metrics[id], run)).join('');
  // data-key: the surface re-renders every second, so it needs a stable handle to
  // put this back the way the user left it.
  return `<details class="metrics-details" data-key="metrics" open><summary class="mhead"><h3>Live Web Vitals</h3><span class="sub">updates while open ▾</span></summary>${rows}</details>`;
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
