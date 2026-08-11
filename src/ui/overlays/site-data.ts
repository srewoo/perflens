import type { ClearResult } from '../../shared/messages';
import type { ThrottleProfile } from '../../background/throttle';
import { CLEARABLE_CATEGORIES } from '../../shared/messages';
import { esc } from '../format';
import { label, shell } from './shell';

/** Site-data clearing and the Cold Run setup dialog (PRD F8). */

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
