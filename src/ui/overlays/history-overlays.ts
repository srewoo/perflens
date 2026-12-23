import type { MetricId, PerfRun } from '../../shared/types';
import { canCompare, describeRunType, regressed, MAX_RUNS_PER_URL } from '../../history/policy';
import type { LabelSummary } from '../../history/by-label';
import { aggregate, cohortFor } from '../../history/aggregate';
import { DISPLAY_ORDER } from '../../shared/thresholds';
import { describeThrottle } from '../../shared/throttle';
import { esc, bytes } from '../format';
import { importControl, labelTrend } from './share';
import { shell } from './shell';

/** History, the run-to-run comparison, and the aggregate summary (PRD F9). */

export interface HistoryExtras {
  /** Run staged for comparison. */
  readonly selected?: string;
  /** Why the current run wasn't stored, when the policy turned it away. */
  readonly rejectReason?: string;
  /** Runs for this page that came from someone else's file. */
  readonly team?: readonly PerfRun[];
  readonly trend?: readonly LabelSummary[];
  /** False in the popup, which closes when a file dialog opens. */
  readonly canPickFiles?: boolean;
  /** Outcome of the last import. */
  readonly message?: { readonly ok: boolean; readonly text: string };
}

export function historyView(
  runs: readonly PerfRun[], usageBytes: number, extras: HistoryExtras = {},
): string {
  const { selected, rejectReason, team = [], trend = [] } = extras;
  const sharing = importControl(extras.canPickFiles ?? false, extras.message);
  if (runs.length === 0 && team.length === 0) {
    // "Take a Cold Run" is useless advice on a page whose runs can never be
    // stored, so say what is actually blocking the write when we know.
    const detail = rejectReason
      ? `<div class="sd">${esc(rejectReason)}</div>`
      : `<div class="sd">Run a Cold Run to capture a comparable baseline.</div>`;
    return shell('History', `<div class="state"><div class="st">No runs stored for this URL yet</div>
      ${detail}</div>${sharing}`);
  }
  const staged = [...runs, ...team].find((r) => r.id === selected);
  const rows = runs.map((r, i) => historyRow(r, runs[i + 1], staged)).join('');
  const usage = `${bytes(usageBytes)} of 8 MB used`;
  const hint = staged
    ? `<p class="ov-note">Comparing against <b>${esc(new Date(staged.timestamp).toLocaleString())}</b>. Pick a second run to see the diff.</p>`
    : `<p class="ov-note">Last ${Math.min(runs.length, MAX_RUNS_PER_URL)} run(s) for this URL. Pick two comparable runs to diff them side by side.</p>`;
  return shell('History · this URL', `
    ${summaryBlock(runs)}
    ${labelTrend(trend)}
    ${hint}
    <div class="ov-list">${rows}</div>
    ${teamBlock(team, staged)}
    ${sharing}
    <div class="hist-foot"><span>${esc(usage)}</span>
      <button class="btn tiny ghost" data-action="clear-history">Delete this URL's history</button></div>
  `);
}

function teamBlock(team: readonly PerfRun[], staged: PerfRun | undefined): string {
  if (team.length === 0) return '';
  return `<h3 class="set-k">Shared with you</h3>
    <div class="ov-list">${team.map((r) => historyRow(r, undefined, staged)).join('')}</div>
    <button class="btn tiny ghost" data-action="team-clear">Remove shared runs for this page</button>`;
}

/**
 * The median of the comparable runs, with the spread that produced it.
 *
 * This is the honest headline for a page measured repeatedly: a single reading of
 * a real session is noisy, and quoting one is how the same page comes to "score
 * 62" and "score 84" ten minutes apart. Absent below `MIN_COHORT` runs, because
 * a median of two is not more trustworthy than the latest reading — it just looks
 * like it is.
 */
export function summaryBlock(runs: readonly PerfRun[]): string {
  const agg = aggregate(cohortFor(runs));
  if (!agg) return '';
  const spread =
    agg.p25Score !== null && agg.p75Score !== null && agg.p75Score !== agg.p25Score
      ? `<span class="agg-spread">${agg.p25Score}–${agg.p75Score}</span>`
      : '';
  const metricRows = agg.metrics
    .map(
      (m) => `<div class="agg-m">
        <span class="agg-mid">${esc(m.id)}</span>
        <span class="agg-mv">${esc(fmtMetric(m.id, m.median))}</span>
        <span class="agg-mr">${
          m.p25 === m.p75 ? '' : `${esc(fmtMetric(m.id, m.p25))} – ${esc(fmtMetric(m.id, m.p75))}`
        }</span>
      </div>`,
    )
    .join('');
  const noise = agg.noisy
    ? `<p class="ov-warn">These runs disagree by ${
        (agg.p75Score ?? 0) - (agg.p25Score ?? 0)
      } points. Quote the median, not any single run — and check the <code>Window</code> chip, since CLS and INP keep accumulating for as long as a page stays open.</p>`
    : '';
  return `<div class="agg">
    <div class="agg-head">
      <div class="agg-score">
        <span class="agg-n">${agg.medianScore ?? '—'}</span>
        <span class="agg-l">median of ${agg.runCount}${spread ? ' · IQR ' : ''}${spread}</span>
      </div>
      ${sparkline(agg.scoreTrend)}
    </div>
    <div class="agg-sub">${esc(agg.label)} runs only — mixed conditions are never pooled.</div>
    <div class="agg-body">${metricRows}</div>
    ${noise}
  </div>`;
}

/**
 * Score trend, oldest to newest. Drawn in a fixed 0–100 viewBox so the line's
 * height means the score itself; auto-scaling to the data would make a 79–81
 * wobble look like a cliff.
 */
function sparkline(scores: readonly number[]): string {
  if (scores.length < 2) return '';
  const w = 96;
  const h = 28;
  const step = w / (scores.length - 1);
  const points = scores
    .map((s, i) => `${(i * step).toFixed(1)},${(h - (s / 100) * h).toFixed(1)}`)
    .join(' ');
  const last = scores[scores.length - 1] as number;
  const colour = last >= 90 ? 'var(--good)' : last >= 50 ? 'var(--warn)' : 'var(--poor)';
  return `<svg class="agg-spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"
      role="img" aria-label="Score trend across ${scores.length} runs, oldest to newest">
    <polyline points="${points}" fill="none" stroke="${colour}" stroke-width="1.5"
      stroke-linejoin="round" stroke-linecap="round"/>
  </svg>`;
}

function historyRow(r: PerfRun, prev: PerfRun | undefined, staged: PerfRun | undefined): string {
  const cmp = prev ? canCompare(prev, r) : { ok: false };
  const reg = prev && cmp.ok ? regressed(prev, r) : false;
  // Only show a delta the two runs can actually support. Differing conditions or
  // scoring versions make the subtraction meaningless, not merely approximate.
  const delta =
    prev && cmp.ok && prev.score !== null && r.score !== null ? r.score - prev.score : null;
  const versus = staged && staged.id !== r.id ? canCompare(staged, r) : undefined;
  const compareBtn = staged
    ? staged.id === r.id
      ? `<button class="tag act" data-action="compare-cancel">staged ✕</button>`
      : versus?.ok
        ? `<button class="tag act" data-action="compare-with" data-run="${esc(r.id)}">compare ›</button>`
        : `<span class="tag" title="${esc(versus?.reason ?? '')}">≠ can't compare</span>`
    : `<button class="tag act" data-action="compare-pick" data-run="${esc(r.id)}">compare…</button>`;
  return `<div class="hist-row">
    <span class="hm">${new Date(r.timestamp).toLocaleString()}</span>
    ${r.importedFrom ? `<span class="tag">${esc(r.importedFrom)}</span>` : ''}
    <span class="tag">${describeRunType(r.runType)}</span>${
      r.context.throttle === 'none' ? '' : `<span class="tag">${esc(describeThrottle(r.context.throttle))}</span>`}${
      r.label ? `<span class="tag">${esc(r.label)}</span>` : ''}${r.provisional ? '<span class="tag">provisional</span>' : ''}
    <span class="hval" style="color:${r.grade === 'good' ? 'var(--good)' : r.grade === 'average' ? 'var(--warn)' : 'var(--poor)'}">${r.score}</span>
    ${delta !== null ? `<span class="hd ${delta >= 0 ? 'g-good' : 'g-poor'}">${delta >= 0 ? '▲' : '▼'}${Math.abs(delta)}</span>` : '<span class="hd" style="color:var(--tx-lo)">—</span>'}
    ${reg ? '<span class="tag g-poor">regression</span>' : ''}
    ${prev && !cmp.ok ? `<span class="tag" title="${esc(cmp.reason ?? '')}">≠ conditions</span>` : ''}
    ${compareBtn}
  </div>`;
}

/**
 * F9/F11 — side-by-side diff of two runs. Only reachable for runs that pass the
 * comparability gate (R-H2), so the numbers on screen are like-for-like.
 */
export function compareView(a: PerfRun, b: PerfRun): string {
  const older = a.timestamp <= b.timestamp ? a : b;
  const newer = a.timestamp <= b.timestamp ? b : a;
  const gate = canCompare(older, newer);
  if (!gate.ok) {
    return shell('Compare runs', `<div class="state"><div class="st">These runs aren't comparable</div>
      <div class="sd">${esc(gate.reason ?? '')}</div></div>`);
  }

  const scoreRow = diffRow(
    'PerfLens Score', older.score, newer.score, (v) => String(v), true,
  );
  const metricRows = DISPLAY_ORDER.map((id) =>
    diffRow(id, older.metrics[id].value, newer.metrics[id].value, (v) => fmtMetric(id, v), false),
  ).join('');

  return shell('Compare runs', `
    <p class="ov-note">Both are <b>${describeRunType(older.runType)}</b> readings of a ${older.navType === 'soft' ? 'route change' : 'full page load'}${
      older.provisional ? ' (provisional)' : ''
    }, so the numbers are like-for-like.</p>
    <div class="cmp-head">
      <span class="cmp-when">${esc(new Date(older.timestamp).toLocaleString())}</span>
      <span class="cmp-arrow">→</span>
      <span class="cmp-when">${esc(new Date(newer.timestamp).toLocaleString())}</span>
    </div>
    <div class="cmp-table">
      ${scoreRow}
      ${metricRows}
    </div>
    ${regressed(older, newer) ? `<p class="ov-warn">Regression: something got more than 10% worse between these two runs.</p>` : ''}
  `);
}

function diffRow(
  label: string,
  before: number | null,
  after: number | null,
  fmt: (v: number) => string,
  higherIsBetter: boolean,
): string {
  const known = before !== null && after !== null;
  const delta = known ? (after) - (before) : null;
  const better = delta === null || delta === 0 ? null : higherIsBetter ? delta > 0 : delta < 0;
  const cls = better === null ? 'mut' : better ? 'g-good' : 'g-poor';
  const arrow = delta === null || delta === 0 ? '—' : delta > 0 ? '▲' : '▼';
  return `<div class="cmp-row">
    <span class="cmp-k">${esc(label)}</span>
    <span class="cmp-v">${before === null ? '—' : esc(fmt(before))}</span>
    <span class="cmp-v">${after === null ? '—' : esc(fmt(after))}</span>
    <span class="cmp-d ${cls}">${arrow} ${delta === null ? '' : esc(fmt(Math.abs(delta)))}</span>
  </div>`;
}

function fmtMetric(id: MetricId, v: number): string {
  if (id === 'CLS') return v.toFixed(3);
  if (id === 'LCP' || id === 'FCP') return `${v.toFixed(2)}s`;
  return `${Math.round(v)}ms`;
}

/**
 * The evidence behind a check-based category score (PRD §8.4, R-U4). Unknown
 * checks are listed as unknown — they are excluded from the score, never
 * silently counted as passes.
 */
