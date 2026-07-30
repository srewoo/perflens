import type { PerfRun } from '../shared/types';
import type {
  FieldHistory, FieldResult, FieldScope, FieldVerdict, FormFactor,
} from '../field/crux';
import { compareToField } from '../field/crux';
import { esc } from './format';

/**
 * Field-data comparison (CrUX). Renders the local reading against the 75th
 * percentile of real Chrome users on the same origin.
 *
 * The framing matters more than the numbers: the field p75 is the population's
 * experience and the local value is one session on one machine. So the local
 * value is never presented as "wrong" when it differs — it is labelled as being
 * faster or slower *than real users*, which is the actual finding.
 */

const VERDICT_WORD: Record<FieldVerdict, string> = {
  better: 'faster here',
  similar: 'in line',
  worse: 'slower here',
};

const VERDICT_CLASS: Record<FieldVerdict, string> = {
  better: 'good',
  similar: 'mut',
  worse: 'warn',
};

export interface FieldViewParams {
  readonly run: PerfRun;
  readonly result: FieldResult | null;
  readonly loading: boolean;
  readonly history?: FieldHistory | null;
  readonly scope: FieldScope;
  readonly formFactor: FormFactor;
}

export function fieldBlock(params: FieldViewParams): string {
  const { run, result, loading } = params;
  if (loading) {
    return frame(`<div class="fld-state">Looking up field data…</div>`);
  }
  if (!result) return '';

  const controls = scopeControls(params);

  switch (result.status) {
    case 'no-data':
      return frame(`${controls}<div class="fld-state">
        <b>No field data for this ${scopeLabel(params)}.</b> CrUX only publishes keys with enough
        real Chrome traffic, so internal, staging and low-volume sites are simply absent — this says
        nothing about how fast the site is.${
          params.scope === 'url'
            ? ' URL-level data is much rarer than origin-level; try Origin.'
            : ''
        }</div>`);
    case 'bad-key':
      return frame(`<div class="fld-state">
        <b>CrUX rejected the API key.</b> Check it in Settings, and that the Chrome UX Report API is
        enabled for that key's Google Cloud project.</div>`);
    case 'rate-limited':
      return frame(`<div class="fld-state">
        <b>Rate limited by CrUX.</b> The key's quota is used up for now; the local reading below is
        unaffected.</div>`);
    case 'offline':
      return frame(`<div class="fld-state">
        <b>Couldn't reach CrUX.</b> No connection, or the request was blocked. Everything else in
        PerfLens works offline.</div>`);
    case 'error':
      return frame(`<div class="fld-state"><b>CrUX request failed</b> — ${esc(result.detail)}.</div>`);
    case 'ok':
      return okBlock(run, result, params, controls);
  }
}

/**
 * Scope and form-factor controls.
 *
 * The form-factor split is the single most useful thing here: a site routinely
 * looks acceptable combined while phones sit a whole band worse, and the combined
 * number hides exactly that. URL scope is separated visually and labelled with what
 * it discloses, because switching it sends strictly more to Google.
 */
function scopeControls(p: FieldViewParams): string {
  const factor = (value: FormFactor, label: string): string =>
    `<button class="seg${p.formFactor === value ? ' on' : ''}" data-action="field-form-factor"
      data-form-factor="${value}">${label}</button>`;
  const scope = (value: FieldScope, label: string, title: string): string =>
    `<button class="seg${p.scope === value ? ' on' : ''}" data-action="field-scope"
      data-scope="${value}" title="${esc(title)}">${label}</button>`;
  return `<div class="fld-controls">
    <div class="segs">${factor('combined', 'All')}${factor('phone', 'Phone')}${factor('desktop', 'Desktop')}</div>
    <div class="segs">${
      scope('origin', 'Origin', 'Sends the scheme and host only')
    }${
      scope('url', 'This URL', 'Sends the full URL, including path and query — more than origin scope. Many URLs have no field data of their own.')
    }</div>
  </div>`;
}

/**
 * Weekly p75 trend, oldest to newest.
 *
 * A single p75 answers "is this slow"; the trend answers "is this getting worse",
 * which is the question a team acts on. Auto-scaled to the series because the
 * interesting signal is the *shape* — a 200ms drift across 25 weeks is invisible on
 * a fixed axis.
 */
function trendLine(points: readonly { date: string; p75: number }[], id: string): string {
  if (points.length < 3) return '';
  const w = 132;
  const h = 30;
  const values = points.map((pt) => pt.p75);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const step = w / (points.length - 1);
  const line = points
    .map((pt, i) => `${(i * step).toFixed(1)},${(h - ((pt.p75 - min) / span) * (h - 4) - 2).toFixed(1)}`)
    .join(' ');
  const first = values[0] as number;
  const last = values[values.length - 1] as number;
  // 5% either way is noise at this resolution, not a trend.
  const change = first === 0 ? 0 : (last - first) / first;
  const verdict = change > 0.05 ? 'worse' : change < -0.05 ? 'better' : 'flat';
  const colour = verdict === 'better' ? 'var(--good)' : verdict === 'worse' ? 'var(--poor)' : 'var(--tx-lo)';
  return `<div class="fld-trend">
    <span class="fld-trend-k">${esc(id)}</span>
    <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img"
      aria-label="${esc(id)} field p75 across ${points.length} weeks, ${points[0]?.date} to ${points[points.length - 1]?.date}: ${verdict}">
      <polyline points="${line}" fill="none" stroke="${colour}" stroke-width="1.5"
        stroke-linejoin="round" stroke-linecap="round"/>
    </svg>
    <span class="fld-trend-v g-${verdict === 'better' ? 'good' : verdict === 'worse' ? 'poor' : 'mut'}">${
      verdict === 'flat' ? 'steady' : `${change > 0 ? '+' : ''}${Math.round(change * 100)}%`
    }</span>
  </div>`;
}

function okBlock(
  run: PerfRun,
  result: Extract<FieldResult, { status: 'ok' }>,
  params: FieldViewParams,
  controls: string,
): string {
  const { data } = result;
  if (data.metrics.length === 0) {
    return frame(`<div class="fld-state">CrUX returned no metrics PerfLens measures for this
      origin.</div>`);
  }

  const rows = data.metrics
    .map((m) => {
      const local = run.metrics[m.id]?.value ?? null;
      const verdict = local === null ? null : compareToField(local, m.p75);
      const cls = verdict ? VERDICT_CLASS[verdict] : 'mut';
      return `<div class="fld-row">
        <span class="fld-id">${esc(m.id)}</span>
        <span class="fld-local">${local === null ? '—' : esc(fmt(m.id, local))}</span>
        <span class="fld-arrow" aria-hidden="true">vs</span>
        <span class="fld-p75">${esc(fmt(m.id, m.p75))}</span>
        ${bars(m.distribution)}
        <span class="fld-verdict g-${cls}">${verdict ? esc(VERDICT_WORD[verdict]) : 'not measured'}</span>
      </div>`;
    })
    .join('');

  const period = data.collectionPeriod
    ? `<span class="fld-period">${esc(data.collectionPeriod)}</span>`
    : '';
  const trends = params.history
    ? Object.entries(params.history.series)
        .map(([id, points]) => trendLine(points ?? [], id))
        .filter(Boolean)
        .join('')
    : '';
  const trendBlock = trends
    ? `<div class="fld-trends"><div class="attr-h">25-week trend (field p75)</div>${trends}</div>`
    : '';
  const scopeNote = data.scope === 'url'
    ? 'this exact URL'
    : `the whole origin ${esc(data.key)}`;
  const factorNote = data.formFactor === 'combined'
    ? 'all devices'
    : `${data.formFactor} users only`;

  return frame(`
    ${controls}
    <p class="ov-note nt-note">Your reading against the <b>75th percentile of real Chrome users</b>
      for ${scopeNote}, ${factorNote}${period ? ' · ' : ''}${period}. The bar shows how those users
      are split across good / needs-improvement / poor. TBT is absent because it has no field
      equivalent — it is a lab-only metric.</p>
    ${trendBlock}
    <div class="fld-body">
      <div class="fld-row fld-head"><span class="fld-id"></span><span class="fld-local">you</span>
        <span class="fld-arrow"></span><span class="fld-p75">field p75</span>
        <span class="fld-dist">real-user split</span><span class="fld-verdict"></span></div>
      ${rows}
    </div>`);
}

/** Stacked good / needs-improvement / poor proportions for one metric. */
function bars(d: { good: number; needsImprovement: number; poor: number }): string {
  const pct = (n: number): string => `${(n * 100).toFixed(0)}%`;
  const label = `${pct(d.good)} good, ${pct(d.needsImprovement)} needs improvement, ${pct(d.poor)} poor`;
  return `<span class="fld-dist" title="${esc(label)}" aria-label="${esc(label)}">
    <span class="fld-bar bg-good" style="flex:${d.good.toFixed(4)}"></span>
    <span class="fld-bar bg-warn" style="flex:${d.needsImprovement.toFixed(4)}"></span>
    <span class="fld-bar bg-poor" style="flex:${d.poor.toFixed(4)}"></span>
  </span>`;
}

function frame(body: string): string {
  return `<details class="metrics-details field" data-key="field" open><summary class="mhead">
      <h3>Real-user field data</h3><span class="sub">CrUX · last 28 days ▾</span>
    </summary>${body}</details>`;
}

function fmt(id: string, v: number): string {
  if (id === 'CLS') return v.toFixed(3);
  if (id === 'LCP' || id === 'FCP') return `${v.toFixed(2)}s`;
  return `${Math.round(v)}ms`;
}

/** "origin" or "URL", for the no-data message. */
function scopeLabel(p: FieldViewParams): string {
  return p.scope === 'url' ? 'URL' : 'origin';
}
