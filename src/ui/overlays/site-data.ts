import type { ClearResult } from '../../shared/messages';
import { CLEARABLE_CATEGORIES } from '../../shared/messages';
import { esc } from '../format';
import { label, shell } from './shell';

/** Clearing site data and stored history (PRD F8, R-H4). */

/** F8 — confirmation dialog listing exactly what is removed, and the origin. */
export function clearConfirm(origin: string, result?: ClearResult, failure?: string): string {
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
    ${failure ? `<p class="ov-warn" role="alert">${esc(failure)}</p>` : '<p class="ov-note">Chrome will ask you to confirm permission to clear browsing data the first time.</p>'}
    <div class="ov-actions">
      <button class="btn ghost" data-action="back">Cancel</button>
      <button class="btn primary" data-action="clear-confirm">Clear data</button>
    </div>
  `);
}

export function clearAllConfirm(urlCount: number): string {
  return shell('Delete all history?', `
    <p class="ov-note">This permanently removes every stored PerfLens run for <b>all ${urlCount} URL(s)</b> on this browser profile. Exports you already saved are untouched.</p>
    <div class="ov-actions">
      <button class="btn ghost" data-action="settings">Cancel</button>
      <button class="btn primary" data-action="clear-all-confirm">Delete everything</button>
    </div>
  `);
}
