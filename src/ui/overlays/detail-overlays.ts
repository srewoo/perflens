import type { CategoryCheck, PerfRun } from '../../shared/types';
import type { A11yResult, AxeImpact } from '../../a11y/score';
import { scoreAccessibility } from '../../a11y/score';
import { NEEDS_HEADERS } from '../../scoring/categories';
import { bytes, esc, safeHttpUrl } from '../format';
import { cap, sevClass, shell } from './shell';

/**
 * The evidence overlays: accessibility violations, per-check category detail, the
 * resource table, and the export / AI-prompt views.
 */

export function exportMenu(): string {
  return shell('Export evidence', `
    <p class="ov-note">Everything stays on your machine — these are local files and clipboard copies.</p>
    <div class="ov-list">
      <button class="ov-item" data-action="export-md"><b>Copy Markdown brief</b><span>Paste straight into a Jira comment or MR</span></button>
      <button class="ov-item" data-action="export-json"><b>Download JSON</b><span>Full run, schema-versioned</span></button>
      <button class="ov-item" data-action="export-csv"><b>Download CSV</b><span>Flat metrics table for this URL's history</span></button>
      <button class="ov-item" data-action="export-trace"><b>Download trace</b><span>Requests, long tasks and milestones. Opens in ui.perfetto.dev</span></button>
      <button class="ov-item" data-action="share"><b>Share with your team</b><span>A file of runs and the budget for this page</span></button>
      <button class="ov-item" data-action="ai-run"><b>Prompt for a coding agent</b><span>Every finding with its measured evidence and how to verify the fix</span></button>
    </div>
  `);
}

/** F12 — editable AI fix-prompt preview. */
export function aiPromptPreview(text: string): string {
  return shell('AI fix prompt', `
    <p class="ov-note">Review and edit before copying. PerfLens copies or saves it locally — nothing is sent anywhere.</p>
    <textarea class="ov-textarea" id="ai-text" spellcheck="false">${esc(text)}</textarea>
    <div class="ov-actions">
      <button class="btn ghost" data-action="back">Close</button>
      <button class="btn ghost" data-action="ai-save">Save as file</button>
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
            <div class="a11y-vm">${v.nodeCount} element(s) · <a href="${esc(safeHttpUrl(v.helpUrl))}" target="_blank" rel="noopener">learn more</a></div>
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
    <p class="ov-note">Run tagged <code>a11y-scanned</code>. The scan keeps the page busy, so INP from this run is left out when History looks for regressions.</p>
    ${clean}
  `);
}

/**
 * F9 — per-URL history with trend, comparison gating, and a compare action.
 * `selected` is the run currently staged for comparison.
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
    : `<p class="ov-note">${NEEDS_HEADERS}</p>`;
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
