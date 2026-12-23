import type { CoverageSummary } from '../../coverage/compute';
import type { FrameScan } from '../../frames/scan';
import type { PageError, ResourceEntry } from '../../shared/messages';
import type { PerfRun } from '../../shared/types';
import { bytes, esc, ms, shortUrl } from '../format';

/** Errors, memory, unused code, iframes and third parties: evidence beyond the score. */

export interface DiagnosticsParams {
  readonly run: PerfRun;
  readonly resources: readonly ResourceEntry[];
  readonly frames: FrameScan | null;
  readonly coverage: CoverageSummary | null;
  /** What went wrong with the last on-demand check, if anything. */
  readonly note?: string;
}

export function diagnosticsBody(p: DiagnosticsParams): string {
  return `${p.note ? `<p class="ov-warn" role="alert">${esc(p.note)}</p>` : ''}
    ${section('JavaScript errors', errors(p.run))}
    ${section('Memory', memory(p.run))}
    ${section('Unused JavaScript and CSS', coverage(p))}
    ${section('Iframes', frames(p.frames))}
    ${section('Third parties', thirdParties(p.resources))}`;
}

function section(title: string, body: string): string {
  return `<section class="diag"><h3>${title}</h3>${body}</section>`;
}

const KIND: Readonly<Record<PageError['kind'], string>> = {
  error: 'error', rejection: 'unhandled rejection', resource: 'failed to load',
};

function errors(run: PerfRun): string {
  const list = run.errors ?? [];
  if (list.length === 0) {
    const check = run.categoryChecks['best-practices'].find((c) => c.id === 'no-js-errors');
    return `<p class="ov-note">${check?.status === 'unknown'
      ? 'None seen, but PerfLens was not watching from the start of this page.'
      : 'None since this page started.'}</p>`;
  }
  return `<div class="chk-list">${list.map((e) => `<div class="chk">
    <span class="chk-b"><span class="chk-l">${esc(e.message)}</span>
      <span class="chk-d mono">${e.source ? `${esc(e.source)}${e.line === null ? '' : `:${e.line}`}` : 'source hidden by the browser'}</span></span>
    <span class="chk-s">${KIND[e.kind]} · ${ms(e.atMs)}</span></div>`).join('')}</div>`;
}

function memory(run: PerfRun): string {
  if (!run.memory) return '<p class="ov-note">This browser does not report heap size.</p>';
  const { usedBytes, totalBytes, limitBytes } = run.memory;
  return `<p class="ov-note"><b>${bytes(usedBytes)}</b> of JavaScript heap in use, ${bytes(totalBytes)}
    allocated, ${bytes(limitBytes)} available. Chrome rounds these figures, so use them to spot growth
    between readings and not as exact sizes.</p>`;
}

function coverage(p: DiagnosticsParams): string {
  const run = `<button class="btn ghost" data-action="coverage">${p.coverage ? 'Measure again' : 'Reload and measure'}</button>`;
  if (!p.coverage) {
    return `<p class="ov-note">Reloads this page and records which bytes run before it settles.
      Chrome shows a debugging bar at the top of the window until it is done.</p>${run}`;
  }
  const { files, totalBytes, unusedBytes, cssOnly } = p.coverage;
  const percent = totalBytes === 0 ? 0 : Math.round((unusedBytes / totalBytes) * 100);
  const limit = cssOnly ? `<p class="ov-note">This is CSS only. Chrome 159 and later do not let extensions measure
    JavaScript use. For that, open DevTools and choose More tools, then Coverage.</p>` : '';
  return `${limit}<p class="ov-note"><b>${bytes(unusedBytes)}</b> of ${bytes(totalBytes)} (${percent}%) did not run
      while the page loaded. Some of it may be needed for later interactions.</p>
    ${table(['File', 'Size', 'Unused'], files.map((f) =>
      [name(f.url), bytes(f.totalBytes), bytes(f.unusedBytes)]))}${run}`;
}

function frames(scan: FrameScan | null): string {
  const button = `<button class="btn ghost" data-action="frames">${scan ? 'Measure again' : 'Measure iframes'}</button>`;
  if (!scan) {
    return `<p class="ov-note">The score covers the main page. This reads the frames embedded in it.</p>${button}`;
  }
  const blocked = scan.unreadable > 0
    ? `<p class="ov-note">${scan.unreadable} frame(s) could not be read. PerfLens needs access to their
        sites: allow all sites in Settings to include them.</p>` : '';
  if (scan.frames.length === 0) {
    return `${blocked || '<p class="ov-note">This page has no web iframes.</p>'}${button}`;
  }
  const time = (v: number | null): string => (v === null ? '—' : ms(v));
  return `${table(['Frame', 'FCP', 'LCP', 'CLS', 'Blocking', 'Transfer'], scan.frames.map((f) =>
    [name(f.url), time(f.fcpMs), time(f.lcpMs), f.cls.toFixed(3), ms(f.blockingMs), bytes(f.transferBytes)]))}
    <p class="ov-note">Times count from when each frame started loading, not the page.</p>${blocked}${button}`;
}

export interface PartyRow {
  readonly host: string;
  readonly requests: number;
  readonly bytes: number;
  readonly hidden: number;
}

/** Requests and weight per third-party host, heaviest first. */
export function byThirdParty(resources: readonly ResourceEntry[]): PartyRow[] {
  const hosts = new Map<string, PartyRow>();
  for (const r of resources) {
    if (!r.crossOrigin) continue;
    const host = hostname(r.name);
    const seen = hosts.get(host) ?? { host, requests: 0, bytes: 0, hidden: 0 };
    hosts.set(host, {
      host,
      requests: seen.requests + 1,
      bytes: seen.bytes + r.transferSize,
      hidden: seen.hidden + (r.delivery === 'unknown' ? 1 : 0),
    });
  }
  return [...hosts.values()].sort((a, b) => b.bytes - a.bytes || b.requests - a.requests);
}

function thirdParties(resources: readonly ResourceEntry[]): string {
  const rows = byThirdParty(resources);
  if (rows.length === 0) return '<p class="ov-note">Every request went to this site\'s own origin.</p>';
  return table(['Host', 'Requests', 'Transfer'], rows.slice(0, 30).map((r) => [
    esc(r.host), String(r.requests),
    r.hidden === r.requests ? '<span class="mut">size hidden</span>' : `${r.hidden > 0 ? '≥ ' : ''}${bytes(r.bytes)}`,
  ]));
}

function hostname(url: string): string {
  try {
    return new URL(url).hostname || url;
  } catch {
    return url;
  }
}

function name(url: string): string {
  return `<span title="${esc(url)}">${esc(shortUrl(url))}</span>`;
}

/** Cells are HTML, already escaped by the caller. */
function table(head: readonly string[], rows: readonly (readonly string[])[]): string {
  const cell = (tag: string, text: string, i: number): string =>
    `<${tag}${i > 0 ? ' class="num"' : ''}>${text}</${tag}>`;
  return `<div class="restable-wrap"><table class="restable"><thead><tr>${
    head.map((h, i) => cell('th', h, i)).join('')}</tr></thead><tbody>${
    rows.map((r) => `<tr>${r.map((c, i) => cell('td', c, i)).join('')}</tr>`).join('')}</tbody></table></div>`;
}
