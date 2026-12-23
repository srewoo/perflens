import type { Finding, PerfRun } from '../shared/types';
import { esc, gain, effortColor, shortUrl } from './format';

/** Root cause + prioritised findings rendering (PRD F6), shared by both surfaces. */

export function rootCauseBlock(run: PerfRun): string {
  if (!run.rootCause) return '';
  return `<div class="rootcause">
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h1v4h1" stroke-linecap="round" stroke-linejoin="round"/></svg>
    <p>${esc(run.rootCause)}</p>
  </div>`;
}

export function findingsBlock(run: PerfRun, limit = 3): string {
  if (run.findings.length === 0) {
    if (run.score === null) return '';
    return `<div class="findhead"><h3>Findings</h3></div>
      <div class="finding"><div class="body"><div class="title" style="color:var(--good)">Nothing worth fixing right now</div>
      <div class="why">Nothing PerfLens measured stands out as slow.</div></div></div>`;
  }
  const shown = run.findings.slice(0, limit);
  const hidden = run.findings.length - shown.length;
  // Gains are honest but mixed-unit (time for transfer work, score points for
  // metric work), so each row also shows the ranking key as a relative meter —
  // that is the number the order is actually based on (PRD F6).
  const topRank = run.findings[0]?.rank ?? 0;
  return [
    `<div class="findhead"><h3>Top findings</h3><span class="cnt">impact ÷ effort</span></div>`,
    ...shown.map((f, i) => findingRow(f, i, topRank)),
    hidden > 0
      ? `<div class="showall" tabindex="0" role="button" data-action="show-all">Show all ${run.findings.length} findings ▾</div>`
      : '',
  ].join('');
}

export function findingRow(f: Finding, index: number, topRank = f.rank): string {
  const resTag =
    f.affectedResources.length > 0
      ? `<span class="tag res" title="${esc(f.affectedResources[0]!)}">${esc(shortUrl(f.affectedResources[0]!))}${
          f.affectedResources.length > 1 ? ` <span class="mut">+${f.affectedResources.length - 1}</span>` : ''
        }</span>`
      : '';
  const gainClass = f.estimatedGain.kind === 'score-points' ? 'gain pts' : 'gain';
  return `<div class="finding" data-finding="${index}">
    <span class="sev ${f.severity}"></span>
    <div class="body">
      <div class="ft"><span class="title">${esc(f.title)}</span><span class="${gainClass}">${gain(f)}</span></div>
      <div class="why">${esc(f.why)}</div>
      ${impactMeter(f, topRank)}
      <div class="meta">
        ${resTag}
        <span class="tag">effort <span class="mut" style="color:${effortColor(f.effort)}">${f.effort}</span></span>
        <span class="tag">${f.severity}</span>
        <button class="tag act" data-action="ai-fix" data-finding="${index}" title="Copy an AI fix prompt">✦ Fix prompt</button>
        ${f.affectedResources.length > 0 ? `<button class="tag act" data-action="try-without" data-finding="${index}" title="Reload the page with and without these files and measure the difference">Try without it</button>` : ''}
      </div>
    </div>
  </div>`;
}

/** Relative priority against the top finding, so mixed units stay comparable. */
function impactMeter(f: Finding, topRank: number): string {
  if (!(topRank > 0)) return '';
  const pct = Math.max(3, Math.min(100, Math.round((f.rank / topRank) * 100)));
  return `<div class="impact" title="Priority relative to the top finding (impact ÷ effort)">
    <span class="ibar" aria-hidden="true"><i style="width:${pct}%"></i></span>
    <span class="ipct">${pct}% of top priority</span>
  </div>`;
}
