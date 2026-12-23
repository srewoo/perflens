import type { AccessStatus } from '../../access/grants';
import { esc } from '../format';

/** Asking for, explaining and withdrawing access to pages. */

/** Shown when the browser gives PerfLens no access to the tab. */
export function accessScreen(host: string, refused = false): string {
  return `<div class="state">
    <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2" stroke-linecap="round"/></svg>
    <div class="st">PerfLens can't read this page yet</div>
    <div class="sd">It only reads pages you choose. Allow it here, or go to the page and click the PerfLens icon in the toolbar
      for a one-time reading.</div>
    <div class="ov-actions acc-actions">
      ${host ? `<button class="btn primary" data-action="grant-site">Allow on ${esc(host)}</button>` : ''}
      <button class="btn ghost" data-action="grant-all">Allow on all sites</button>
      <button class="btn ghost" data-action="refresh">Try again</button>
    </div>
    ${refused ? '<p class="ov-warn" role="alert">Access was not granted, so nothing was read.</p>' : ''}
  </div>`;
}

/** The reading works, but a collector that starts with the page sees more. */
export function lateNotice(access: AccessStatus, host: string, late: boolean): string {
  if (access.site || access.all) {
    return late
      ? `<div class="notice"><span>PerfLens joined this page after it loaded. Reload to measure it from the start.</span>
          <button class="tag act" data-action="reload">Reload page</button></div>`
      : '';
  }
  return `<div class="notice"><span>One-time reading, taken after the page loaded. Early errors and
      in-page route changes may be missing.</span>
    <button class="tag act" data-action="grant-site">Always measure ${esc(host)}</button></div>`;
}

export function accessSettings(access: AccessStatus, host: string): string {
  const state = access.all
    ? 'PerfLens measures every site from the moment a page starts loading.'
    : access.site
      ? `PerfLens measures <b>${esc(host)}</b> from the moment a page starts loading. Other sites are read only when you click the icon.`
      : 'PerfLens reads a page only when you click its icon. Nothing runs on pages otherwise.';
  const button = (action: string, text: string): string =>
    `<button class="btn ghost" data-action="${action}">${text}</button>`;
  return `<div class="set-group">
    <div class="set-k">Site access</div>
    <div class="set-d">${state}</div>
    <div class="ov-actions" style="justify-content:flex-start">
      ${access.all ? button('revoke-all', 'Stop measuring all sites')
        : `${access.site ? button('revoke-site', `Stop measuring ${esc(host)}`)
          : button('grant-site', `Always measure ${esc(host)}`)}${button('grant-all', 'Always measure all sites')}`}
    </div>
  </div>`;
}
