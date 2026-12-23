import type { PerfRun } from '../../shared/types';
import { esc } from '../format';

/** The action row under a reading, and the empty/error states. */

export function actions(run: PerfRun, showExport: boolean): string {
  const a11y = run.tags.includes('a11y-scanned');
  const loading = run.tags.includes('loading');
  const a11yTitle = loading || !run.loaded
    ? 'Available once the page has finished loading'
    : 'Run an accessibility scan (may affect INP)';
  return `<div class="actions">
    <button class="btn primary" data-action="cold" title="Hard-reloads with the cache bypassed and captures a comparable baseline. Does not clear cookies — you stay signed in.">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 4v6l4 2" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.5 9a8 8 0 1 1-.3 4.5" stroke-linecap="round"/><path d="M4 4v4h4" stroke-linecap="round" stroke-linejoin="round"/></svg>
      Cold Run
    </button>
    <button class="btn ghost" data-action="a11y" ${a11y || loading || !run.loaded ? 'disabled' : ''} title="${a11yTitle}">${a11y ? 'Scanned' : 'A11y scan'}</button>
    ${run.resources && run.resources.rollups.length > 0 ? `<button class="btn ghost" data-action="resources" title="Resource breakdown">Resources</button>` : ''}
    <button class="btn ghost" data-action="diagnostics" title="Errors, memory, unused code, iframes and third parties">Diagnostics</button>
    <button class="btn ghost" data-action="journey" title="Record a flow through the site, with numbers for each step">Journey</button>
    ${showExport ? `<button class="btn ghost" data-action="export" title="Export evidence">Export</button>` : ''}
  </div>`;
}

export function renderState(icon: string, title: string, detail: string): string {
  return `<div class="state">${icon}<div class="st">${esc(title)}</div><div class="sd">${esc(detail)}</div></div>`;
}
