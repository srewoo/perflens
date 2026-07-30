import type { CategoryCheck, MetricId, PerfRun } from '../shared/types';
import type { ClearResult } from '../shared/messages';
import { CLEARABLE_CATEGORIES } from '../shared/messages';
import type { A11yResult, AxeImpact } from '../a11y/score';
import { scoreAccessibility } from '../a11y/score';
import { canCompare, regressed, MAX_RUNS_PER_URL } from '../history/policy';
import { aggregate, cohortFor } from '../history/aggregate';
import { fieldEnabled, NO_FIELD_ACCESS, type FieldSettings } from '../field/settings';
import type { ThrottleProfile } from '../background/throttle';
import type { ThemeMode } from './theme';
import { DISPLAY_ORDER } from '../shared/thresholds';
import { esc, bytes, shortUrl } from './format';

/**
 * Full-surface sub-views (overlays) for the popup/panel. Each returns HTML with
 * a `data-action="back"` control; the controller re-renders the run on back.
 */

function shell(title: string, body: string): string {
  return `<div class="ov">
    <div class="ov-head">
      <button class="icobtn" data-action="back" aria-label="Back">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 6l-6 6 6 6" stroke-linecap="round" stroke-linejoin="round"/></svg>
      </button>
      <h2>${esc(title)}</h2>
    </div>
    <div class="ov-body">${body}</div>
  </div>`;
}

/** F8 — confirmation dialog listing exactly what is removed, and the origin. */
export function clearConfirm(origin: string, result?: ClearResult): string {
  if (result) {
    const rows = CLEARABLE_CATEGORIES.map(
      (c) => `<li class="clr-row"><span>${label(c)}</span>${
        result.perCategory[c]
          ? '<span class="g-good">cleared</span>'
          : '<span class="g-poor">not supported</span>'
      }</li>`,
    ).join('');
    return shell('Site data cleared', `
      <p class="ov-note">For <b>${esc(origin)}</b>:</p>
      <ul class="clr-list">${rows}</ul>
      <p class="ov-warn">The HTTP disk cache can't be cleared for a single site. <b>Cold Run</b> bypasses it instead, or clear the browser cache globally in Chrome settings.</p>
    `);
  }
  const rows = CLEARABLE_CATEGORIES.map((c) => `<li>${label(c)}</li>`).join('');
  return shell('Clear site data?', `
    <p class="ov-note">This removes the following for <b>${esc(origin)}</b> only — no other site is touched:</p>
    <ul class="clr-list plain">${rows}</ul>
    <p class="ov-warn">Clearing cookies and storage <b>signs you out of this site</b>. For a cache-cold reading that keeps your session, use Cold Run instead. Chrome cannot clear the HTTP disk cache for a single site — Cold Run bypasses it, or clear the browser cache globally from Chrome settings.</p>
    <div class="ov-actions">
      <button class="btn ghost" data-action="back">Cancel</button>
      <button class="btn primary" data-action="clear-confirm">Clear data</button>
    </div>
  `);
}

/** F10 — export menu. */
export function exportMenu(): string {
  return shell('Export evidence', `
    <p class="ov-note">Everything stays on your machine — these are local files and clipboard copies.</p>
    <div class="ov-list">
      <button class="ov-item" data-action="export-md"><b>Copy Markdown brief</b><span>Paste straight into a Jira comment or MR</span></button>
      <button class="ov-item" data-action="export-json"><b>Download JSON</b><span>Full run, schema-versioned</span></button>
      <button class="ov-item" data-action="export-csv"><b>Download CSV</b><span>Flat metrics table for this URL's history</span></button>
    </div>
  `);
}

/** F12 — editable AI fix-prompt preview. */
export function aiPromptPreview(text: string): string {
  return shell('AI fix prompt', `
    <p class="ov-note">Review and edit before copying. Clipboard only — nothing is sent anywhere.</p>
    <textarea class="ov-textarea" id="ai-text" spellcheck="false">${esc(text)}</textarea>
    <div class="ov-actions">
      <button class="btn ghost" data-action="back">Close</button>
      <button class="btn primary" data-action="ai-copy">Copy to clipboard</button>
    </div>
  `);
}

/** F5 — accessibility scan results, grouped by impact, each highlightable. */
export function a11yResults(result: A11yResult): string {
  const { grouped, category } = scoreAccessibility(result);
  const order: AxeImpact[] = ['critical', 'serious', 'moderate', 'minor'];
  // Index into the flat violation list so the controller can find the targets.
  const indexOf = new Map(result.violations.map((v, i) => [v, i]));
  const sections = order
    .filter((k) => grouped[k].length > 0)
    .map(
      (k) => `<div class="a11y-group"><div class="a11y-gh g-${sevClass(k)}">${k} · ${grouped[k].length}</div>${
        grouped[k]
          .map((v) => {
            const i = indexOf.get(v) ?? -1;
            const highlight =
              v.targets.length > 0 && i >= 0
                ? `<button class="tag act" data-action="a11y-highlight" data-violation="${i}"
                    title="Outline the affected elements on the page">◎ Highlight</button>`
                : '';
            return `<div class="a11y-v"><div class="a11y-vt">${esc(v.help)}</div>
            <div class="a11y-vm">${v.nodeCount} element(s) · <a href="${esc(v.helpUrl)}" target="_blank" rel="noopener">learn more</a></div>
            ${highlight ? `<div class="a11y-va">${highlight}</div>` : ''}</div>`;
          })
          .join('')
      }</div>`,
    )
    .join('');
  const clean = result.violations.length === 0
    ? `<div class="state"><div class="st g-good">No violations found</div><div class="sd">axe-core found no accessibility issues on this page.</div></div>`
    : sections;
  return shell(`Accessibility · ${category.score}/100`, `
    <p class="ov-note">Run tagged <code>a11y-scanned</code>. INP for this run is excluded from regression comparison — the scan perturbs the main thread.</p>
    ${clean}
  `);
}

/**
 * F9 — per-URL history with trend, comparison gating, and a compare action.
 * `selected` is the run currently staged for comparison.
 */
export function historyView(
  runs: readonly PerfRun[],
  usageBytes: number,
  selected?: string,
  /** Why the current run wasn't stored, when the policy turned it away. */
  rejectReason?: string,
): string {
  if (runs.length === 0) {
    // "Take a Cold Run" is useless advice on a page whose runs can never be
    // stored, so say what is actually blocking the write when we know.
    const detail = rejectReason
      ? `<div class="sd">${esc(rejectReason)}</div>`
      : `<div class="sd">Run a Cold Run to capture a comparable baseline.</div>`;
    return shell('History', `<div class="state"><div class="st">No runs stored for this URL yet</div>
      ${detail}</div>`);
  }
  const staged = runs.find((r) => r.id === selected);
  const rows = runs.map((r, i) => historyRow(r, runs[i + 1], staged)).join('');
  const usage = `${bytes(usageBytes)} of 8 MB used`;
  const hint = staged
    ? `<p class="ov-note">Comparing against <b>${esc(new Date(staged.timestamp).toLocaleString())}</b>. Pick a second run to see the diff.</p>`
    : `<p class="ov-note">Last ${Math.min(runs.length, MAX_RUNS_PER_URL)} run(s) for this URL. Pick two comparable runs to diff them side by side.</p>`;
  return shell('History · this URL', `
    ${summaryBlock(runs)}
    ${hint}
    <div class="ov-list">${rows}</div>
    <div class="hist-foot"><span>${esc(usage)}</span>
      <button class="btn tiny ghost" data-action="clear-history">Delete this URL's history</button></div>
  `);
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
  const reg = prev ? regressed(prev, r) : false;
  const cmp = prev ? canCompare(prev, r) : { ok: false };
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
    <span class="tag">${r.runType}</span>${r.provisional ? '<span class="tag">provisional</span>' : ''}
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
    <p class="ov-note">Both runs are <b>${older.runType}</b> ${older.navType} navigations${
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
  const delta = known ? (after as number) - (before as number) : null;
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
export function checksView(title: string, checks: readonly CategoryCheck[]): string {
  if (checks.length === 0) {
    return shell(title, `<div class="state"><div class="st">No checks recorded</div></div>`);
  }
  const known = checks.filter((c) => c.status !== 'unknown');
  const passed = known.filter((c) => c.status === 'pass').length;
  const rows = checks
    .map(
      (c) => `<div class="chk chk-${c.status}">
        <span class="chk-i" aria-hidden="true">${c.status === 'pass' ? '✓' : c.status === 'fail' ? '✕' : '?'}</span>
        <span class="chk-b"><span class="chk-l">${esc(c.label)}</span>${
          c.detail ? `<span class="chk-d">${esc(c.detail)}</span>` : ''
        }</span>
        <span class="chk-s">${c.status}</span>
      </div>`,
    )
    .join('');
  const unknown = checks.length - known.length;
  return shell(title, `
    <p class="ov-note">${passed} of ${known.length} verifiable checks pass${
      unknown > 0 ? ` · ${unknown} check(s) can't be verified here and are excluded from the score` : ''
    }.</p>
    <div class="chk-list">${rows}</div>
  `);
}

/**
 * How to obtain a CrUX API key.
 *
 * Shared by the consent dialog and the Settings screen deliberately: the two are
 * one click apart, and a second hand-written copy of a six-step procedure is a
 * copy that goes stale. Rendered expanded in the consent dialog, where it is the
 * whole point of the screen, and collapsed in Settings, where it would otherwise
 * bury the controls around it.
 */
export function cruxKeySteps(open: boolean): string {
  return `<details class="steps-wrap"${open ? ' open' : ''}>
    <summary>How to get a CrUX API key <span class="steps-time">~2 minutes, free</span></summary>
    <ol class="steps">
      <li>Open the <a href="https://console.cloud.google.com/apis/library/chromeuxreport.googleapis.com" target="_blank" rel="noopener">Chrome UX Report API page</a> in the Google Cloud console and sign in.</li>
      <li>Pick a project from the selector at the top, or create one — any project works.</li>
      <li>Press <b>Enable</b>. If it already says "Manage", it is enabled.</li>
      <li>Go to <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">APIs &amp; Services → Credentials</a> and choose <b>Create credentials → API key</b>.</li>
      <li>Copy the key it shows you.</li>
      <li><b>Recommended:</b> press <b>Edit API key</b> and under <i>API restrictions</i> limit it to
        the Chrome UX Report API, so a leaked key can do nothing else.</li>
    </ol>
    <p class="steps-note">No billing details required. The quota is generous — PerfLens looks an
      origin up at most once per surface session, not once per reading. Full reference:
      <a href="https://developer.chrome.com/docs/crux/api" target="_blank" rel="noopener">CrUX API docs</a>.</p>
  </details>`;
}

/**
 * Consent gate for the CrUX field lookup (R-P1).
 *
 * Stated in full and up front, because this is the only thing PerfLens ever
 * sends anywhere and an internal hostname can be disclosive on its own. The
 * decline button is the plain one and is listed first: the safe choice should not
 * be the one styled to be clicked.
 */
export function fieldConsent(origin: string): string {
  return shell('Send this origin to Google?', `
    <p class="ov-note">Field data comes from the <b>Chrome UX Report</b>, Google's public dataset of
      real Chrome users. Using it means making a network request — the only one PerfLens ever makes.</p>
    <div class="set-group">
      <div class="set-k">What is sent</div>
      <ul class="clr-list plain">
        <li>The origin <b>${esc(origin)}</b> — scheme and host only</li>
        <li>Your own CrUX API key</li>
      </ul>
      <div class="set-d">Nothing else. Not the path, query or fragment; not your score, metrics,
        page content, cookies or identity.</div>
    </div>
    <div class="ov-warn">An internal or staging hostname can itself be sensitive — it may identify
      your employer or an unreleased project. If that matters here, decline: everything else in
      PerfLens works without this.</div>
    <div class="set-group">
      <div class="set-k">Your API key</div>
      <div class="set-d">PerfLens ships no key of its own — a key bundled into an extension is a
        published secret, and it would let the feature switch itself on. The key is stored only in
        this browser profile.</div>
      ${cruxKeySteps(true)}
      <input class="ov-input" id="crux-key" type="password" autocomplete="off" spellcheck="false"
        placeholder="Paste your CrUX API key" aria-label="CrUX API key" />
    </div>
    <div class="ov-actions">
      <button class="btn ghost" data-action="back">Don't send anything</button>
      <button class="btn primary" data-action="field-consent-accept">Enable field data</button>
    </div>
  `);
}

/**
 * Cold Run setup: which throttling profile, if any (PRD F8).
 *
 * Presented as a choice rather than a hidden default because the trade-off is
 * real in both directions. Un-throttled measures the machine the user actually
 * has, which is the honest answer to "is this fast for me?" but is not comparable
 * with anyone else's reading. Throttled is reproducible and matches the
 * population the scoring curve was fitted to — at the cost of the `debugger`
 * permission and a Chrome banner.
 */
export function coldRunSetup(current: ThrottleProfile, failure?: string): string {
  const option = (profile: ThrottleProfile, title: string, detail: string): string =>
    `<button class="ov-item${profile === current ? ' on' : ''}" data-action="cold-start" data-throttle="${profile}">
      <b>${esc(title)}</b><span>${esc(detail)}</span></button>`;
  return shell('Cold Run', `
    <p class="ov-note">Every option hard-reloads with the HTTP cache bypassed and keeps you signed
      in. They differ only in the machine PerfLens pretends to be.</p>
    ${failure ? `<p class="ov-warn" role="alert">${esc(failure)}</p>` : ''}
    <div class="ov-list">
      ${option('none', 'This machine, as it is',
        'Fastest and needs no extra permission. Honest for you; not comparable with a reading from different hardware.')}
      ${option('slow-4g-4x', 'Slow 4G · 4× CPU slowdown',
        "Lighthouse's mobile default. Reproducible across machines, and the conditions the scoring curve was fitted to.")}
      ${option('fast-4g-2x', 'Fast 4G · 2× CPU slowdown',
        'A mid-range device on a good connection. Also reproducible, less punishing.')}
    </div>
    <p class="ov-note">A throttled run is only ever compared with another run on the same profile —
      mixing them would report a regression that is really just a different machine.</p>
    <p class="ov-note">Throttling attaches Chrome's debugger to this tab, so Chrome shows a
      <b>"PerfLens is debugging this browser"</b> banner while the reading is taken, and it cannot run
      while DevTools is open on the same tab. Both end when the run does.</p>
  `);
}

/** Settings — theme mode, storage usage, and bulk history deletion (R-H4). */
export function settingsView(
  mode: ThemeMode,
  usageBytes: number,
  urlCount: number,
  field: FieldSettings = NO_FIELD_ACCESS,
): string {
  const option = (m: ThemeMode, label: string) =>
    `<button class="seg${m === mode ? ' on' : ''}" data-action="theme-mode" data-mode="${m}">${label}</button>`;
  return shell('Settings', `
    <div class="set-group">
      <div class="set-k">Theme</div>
      <div class="segs">${option('system', 'System')}${option('light', 'Light')}${option('dark', 'Dark')}</div>
      <div class="set-d">System follows your OS and DevTools theme.</div>
    </div>
    <div class="set-group">
      <div class="set-k">Stored history</div>
      <div class="set-d">${esc(bytes(usageBytes))} of 8 MB used across ${urlCount} URL(s).
        Runs are kept locally only, ${MAX_RUNS_PER_URL} per URL, oldest URLs evicted first.</div>
      <div class="ov-actions" style="justify-content:flex-start">
        <button class="btn ghost" data-action="clear-history">Delete this URL's history</button>
        <button class="btn ghost" data-action="clear-all-history">Delete all history</button>
      </div>
    </div>
    <div class="set-group">
      <div class="set-k">Real-user field data (CrUX)</div>
      ${
        fieldEnabled(field)
          ? `<div class="set-d"><b class="g-good">On.</b> The origin of the page you are measuring is
              sent to Google's Chrome UX Report, with your API key, to fetch real-user percentiles.
              Nothing else leaves this machine.</div>
            <div class="ov-actions" style="justify-content:flex-start">
              <button class="btn ghost" data-action="field-disable">Turn off and forget my key</button>
            </div>`
          : `<div class="set-d"><b>Off.</b> Compare your reading against the 75th percentile of real
              Chrome users. Requires sending the page's origin to Google and your own CrUX API key —
              ${field.consented ? 'you have consented but no key is stored.' : 'both are asked for explicitly.'}</div>
            ${cruxKeySteps(false)}
            <div class="ov-actions" style="justify-content:flex-start">
              <button class="btn ghost" data-action="field-enable">Set up field data…</button>
            </div>`
      }
    </div>
    <div class="set-group">
      <div class="set-k">Privacy</div>
      <div class="set-d">PerfLens reads page timing locally. ${
        fieldEnabled(field)
          ? 'The CrUX lookup above is the only network request it makes, and it sends the origin and nothing else.'
          : 'It makes no network requests at all in this configuration.'
      } Runs, exports and history stay in this browser profile as local files or clipboard copies.</div>
    </div>
  `);
}

/** Confirmation for the destructive bulk delete. */
export function clearAllConfirm(urlCount: number): string {
  return shell('Delete all history?', `
    <p class="ov-note">This permanently removes every stored PerfLens run for <b>all ${urlCount} URL(s)</b> on this browser profile. Exports you already saved are untouched.</p>
    <div class="ov-actions">
      <button class="btn ghost" data-action="settings">Cancel</button>
      <button class="btn primary" data-action="clear-all-confirm">Delete everything</button>
    </div>
  `);
}

/** F4/F11 — resource diagnostics table with the cross-origin blind-spot row. */
export function resourcesView(run: PerfRun, hasHeaders: boolean): string {
  const a = run.resources;
  if (!a) return shell('Resources', `<div class="state"><div class="st">No resource data</div></div>`);
  const rows = a.rollups
    .map(
      (r) => `<tr><td><span class="swatch cat-${r.category}"></span>${cap(r.category)}</td>
        <td class="num">${r.count}</td><td class="num">${bytes(r.transferBytes)}</td>
        <td class="num">${r.decodedBytes > 0 ? bytes(r.decodedBytes) : '—'}</td>
        <td class="num">${r.blockingCount > 0 ? `<span class="g-poor">${r.blockingCount} blocking</span>` : '—'}</td></tr>`,
    )
    .join('');
  const thirdParty = a.thirdParty.count > 0
    ? `<tr><td><span class="swatch cat-third"></span>Third-party</td><td class="num">${a.thirdParty.count}</td>
       <td class="num">${bytes(a.thirdParty.transferBytes)}</td><td class="num">—</td>
       <td class="num">${a.thirdParty.blockingCount > 0 ? `<span class="g-warn">${a.thirdParty.blockingCount}</span>` : '—'}</td></tr>`
    : '';
  const blind = a.blindSpotCount > 0
    ? `<tr class="blind"><td>${a.blindSpotCount} resource(s) — size not visible (cross-origin)</td>
       <td class="num">${a.blindSpotCount}</td><td class="num">no TAO</td><td class="num">—</td><td class="num">blind spot</td></tr>`
    : '';
  const weight = `${a.pageWeightLowerBound ? '≥ ' : ''}${bytes(a.pageWeightBytes)}`;
  // Header-based detections need the DevTools network log; say so explicitly
  // rather than leaving the gap unexplained (PRD F4 AC).
  const headerNote = hasHeaders
    ? `<p class="ov-note" style="margin-top:12px">Compression, cache and redirect-hop analysis is active for requests seen since this panel opened.</p>`
    : `<p class="ov-warn">Response headers aren't available here: Chrome only exposes them to the DevTools panel. Open <b>DevTools → PerfLens</b> for compression, <code>Cache-Control</code>, and redirect-chain analysis per request.</p>`;
  return shell('Resource diagnostics', `
    <p class="ov-note">Per-type transfer for this session. Cross-origin resources without <code>Timing-Allow-Origin</code> can't be sized and are shown as a blind spot — never counted as 0 bytes.</p>
    <div class="restable-wrap"><table class="restable">
      <thead><tr><th>Type</th><th class="num">Count</th><th class="num">Transfer</th><th class="num">Decoded</th><th class="num">Blocking</th></tr></thead>
      <tbody>${rows}${thirdParty}${blind}
        <tr class="total"><td>Page weight</td><td class="num"></td><td class="num">${weight}</td><td class="num"></td><td class="num"></td></tr>
      </tbody>
    </table></div>
    ${headerNote}
  `);
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function label(c: string): string {
  return ({
    cookies: 'Cookies', localStorage: 'Local &amp; session storage', indexedDB: 'IndexedDB',
    cacheStorage: 'Cache Storage', serviceWorkers: 'Service workers', fileSystems: 'File System data',
  } as Record<string, string>)[c] ?? c;
}
function sevClass(k: AxeImpact): string {
  return k === 'critical' || k === 'serious' ? 'poor' : k === 'moderate' ? 'warn' : 'good';
}
export { shortUrl };
