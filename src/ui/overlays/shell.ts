import type { AxeImpact } from '../../a11y/score';
import { esc } from '../format';

/**
 * The chrome every overlay shares: the titled panel with its back control, plus
 * the few label/severity helpers used across more than one overlay.
 *
 * Each overlay returns HTML containing a `data-action="back"` control; the
 * controller re-renders the run when it is clicked.
 */

export function shell(title: string, body: string): string {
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

export function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function label(c: string): string {
  return ({
    cookies: 'Cookies', localStorage: 'Local &amp; session storage', indexedDB: 'IndexedDB',
    cacheStorage: 'Cache Storage', serviceWorkers: 'Service workers', fileSystems: 'File System data',
  } as Record<string, string>)[c] ?? c;
}
export function sevClass(k: AxeImpact): string {
  return k === 'critical' || k === 'serious' ? 'poor' : k === 'moderate' ? 'warn' : 'good';
}
