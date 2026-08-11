import type { PerfRun, RunTag } from '../../shared/types';
import { esc } from '../format';

/**
 * The frame around a reading: header, theme and settings controls, the
 * environment chip, and the run-tag strip with its explanations.
 *
 * Split from `render.ts` so the score, the attribution breakdowns and the frame
 * are each readable on their own. Every function here stays pure `PerfRun` → HTML
 * and every interpolated value stays escaped — see `format.ts`.
 */

/** Plain-language explanation for every tag we can attach to a run. */
const TAG_NOTE: Record<RunTag, string> = {
  provisional: 'No interaction recorded yet, so INP is excluded from the score.',
  partial: 'PerfLens loaded after this navigation started — paint metrics are not available.',
  'soft-nav': 'Measured after an in-page route change; never compared to a full page load.',
  'a11y-scanned': 'An accessibility scan ran this session, which perturbs INP.',
  forced: 'Score forced past the development-build warning.',
  loading: 'The page has not finished loading — these numbers are still moving.',
  backgrounded:
    'This tab was hidden while the page painted, so paint timings are not real — reload it in the foreground.',
  bfcache:
    'Restored from the back/forward cache: no page load happened here, so there are no paint metrics to report.',
  throttled:
    'Measured under simulated CPU and network throttling, so this run is reproducible on other machines — and comparable only with other runs on the same profile.',
};

export function header(run: PerfRun, showPopout: boolean, refreshing = false): string {
  const popout = showPopout
    ? `<button class="icobtn" data-action="popout" aria-label="Open in a window" title="Open in a resizable window">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 4h6v6" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 4l-8 8" stroke-linecap="round" stroke-linejoin="round"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>`
    : '';
  return `
  <div class="surf-head">
    <span class="mark" aria-hidden="true">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none"><circle cx="10" cy="10" r="6.2" stroke="var(--accent)" stroke-width="1.9"/><path d="M14.6 14.6 L20 20" stroke="var(--accent)" stroke-width="1.9" stroke-linecap="round"/></svg>
    </span>
    <div class="site">
      <div class="t">${esc(run.title || 'Untitled')}</div>
      <div class="u">${esc(run.url)}</div>
    </div>
    ${popout}
    ${themeButton()}
    <button class="icobtn" data-action="history" aria-label="History" title="History">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 8v4l3 2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="8.5"/></svg>
    </button>
    ${settingsButton()}
    <button class="icobtn${refreshing ? ' spin' : ''}" data-action="refresh" aria-label="Re-read this page" title="Re-read now (PerfLens also re-reads every second while this is open)">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12a8 8 0 0 1 13.7-5.7L20 8" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 4v4h-4" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 12a8 8 0 0 1-13.7 5.7L4 16" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 20v-4h4" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>
  </div>`;
}

export function themeButton(): string {
  return `<button class="icobtn" data-action="theme" aria-label="Theme: system, light or dark" title="Theme (system → light → dark)">
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" stroke="none"/></svg>
  </button>`;
}

/**
 * Settings — a filled cog silhouette.
 *
 * It was previously a ring with straight radiating lines, which is the universal
 * drawing of *brightness*, not settings. Sat next to the half-circle theme toggle
 * that made two appearance-looking controls in a row, and people reported not
 * being able to find Settings at all. Teeth, not rays: a gear is only legible as
 * a gear when the spokes are thick and attached to the ring, which at 14px means
 * filling the shape rather than stroking it.
 */
export function settingsButton(): string {
  return `<button class="icobtn" data-action="settings" aria-label="Settings" title="Settings">
    <svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.03-1.58ZM12 15.6A3.6 3.6 0 1 1 12 8.4a3.6 3.6 0 0 1 0 7.2Z"/></svg>
  </button>`;
}

export function contextChip(run: PerfRun): string {
  const c = run.context;
  const dev = c.deviceCores ? `${c.deviceCores}-core${c.deviceMemoryGb ? ` · ${c.deviceMemoryGb}GB` : ''}` : 'unknown';
  const buildLabel = run.environment.framework
    ? `${c.build} · ${run.environment.framework}`
    : c.build;
  const chip = (label: string, val: string, unknown = false) =>
    `<span class="cchip${unknown ? ' unknown' : ''}"><span class="led"></span>${label} <b>${esc(val)}</b></span>`;
  // CLS and INP are cumulative over the session, so the window length is part of
  // the reading, not decoration: it is what explains two honest readings of the
  // same page disagreeing.
  // Coarse on purpose: this only needs to explain why two readings differ, and a
  // value that ticked every second would rebuild the surface every second (see
  // paint() in surface.ts) — losing scroll and selection on a settled page.
  const seconds = c.observedMs / 1000;
  const window = seconds < 10
    ? `${Math.max(1, Math.round(seconds))}s`
    : seconds < 60
      ? `~${Math.round(seconds / 5) * 5}s`
      : `~${Math.round(seconds / 30) * 0.5}min`;
  return `<div class="ctx" aria-label="Run context">
    ${chip('Cache', c.cache, c.cache === 'unknown')}
    ${chip('Network', c.network, c.network === 'unknown')}
    ${chip('Device', dev, !c.deviceCores)}
    ${chip('Build', buildLabel, c.build === 'unknown')}
    <span class="cchip" title="How long this page has been observed. CLS and INP accumulate for as long as the page is open, so a longer window can legitimately score lower.">
      <span class="led"></span>Window <b>${esc(window)}</b></span>
  </div>`;
}

/**
 * Points the popup at the panel for the detail the popup cannot show — per-request
 * response headers are only exposed to a DevTools extension, so this is a real
 * capability gap, not a cross-sell (see the same note in `overlays.ts`).
 *
 * Text, not a button: an extension cannot open DevTools programmatically, so the
 * keyboard shortcut is the actionable part. Rendered by the popup layout only —
 * the panel already *is* the destination.
 */
export function devtoolsHint(): string {
  const mac = /mac/i.test(
    (navigator as { userAgentData?: { platform?: string } }).userAgentData?.platform ??
      navigator.platform ??
      '',
  );
  const keys = mac ? '⌥ ⌘ I' : 'F12';
  return `<div class="dthint">
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" aria-hidden="true"><path d="M9 8 4.5 12 9 16" stroke-linecap="round" stroke-linejoin="round"/><path d="M15 8l4.5 4L15 16" stroke-linecap="round" stroke-linejoin="round"/></svg>
    <span>More detail in <b>DevTools → PerfLens</b>: per-request headers, compression, and the full resource table.</span>
    <kbd>${keys}</kbd>
  </div>`;
}

/**
 * Every tag on the run, with the plain-language reason behind it (PRD F1 AC,
 * §10 required states). A tag that gates comparison must be visible, or the
 * user can't tell why two runs won't compare.
 */
export function tagStrip(run: PerfRun): string {
  if (run.tags.length === 0) return '';
  const chips = run.tags
    .map(
      (t) => `<span class="rtag rtag-${t}" title="${esc(TAG_NOTE[t])}">${esc(t)}</span>`,
    )
    .join('');
  return `<div class="rtags" aria-label="Run tags">${chips}</div>`;
}

export function loadingBanner(run: PerfRun): string {
  if (!run.tags.includes('loading')) return '';
  return `<div class="banner load" role="status">
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color:var(--accent)"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2" stroke-linecap="round"/></svg>
    <div><b>Still loading.</b> These values are not final and this reading won't be stored in history.
      Re-read once the page settles for a comparable run.</div>
  </div>`;
}

export function devBuildBanner(run: PerfRun): string {
  if (run.score !== null || run.environment.build !== 'development') return '';
  const signals = run.environment.signals.slice(0, 3).join(', ');
  return `<div class="banner dev" role="alert">
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="color:var(--warn)"><path d="M12 3 2 20h20L12 3Z" stroke-linejoin="round"/><path d="M12 10v4M12 17h.01" stroke-linecap="round"/></svg>
    <div>
      <b>This looks like a development build.</b> Timings won't reflect production${signals ? ` — ${esc(signals)}` : ''}.
      <div class="banner-actions">
        <button class="btn tiny ghost" data-action="dismiss-dev">Dismiss</button>
        <button class="btn tiny" data-action="force-score">Force a score</button>
      </div>
    </div>
  </div>`;
}
