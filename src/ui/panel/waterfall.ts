import { categorize } from '../../scoring/resources';
import type { CollectorSnapshot, ResourceEntry } from '../../shared/messages';
import type { PerfRun, ResourceCategory } from '../../shared/types';
import { bytes, esc, ms, shortUrl } from '../format';

/** The network waterfall: when each request started, waited and finished. */

export interface WaterfallFilter {
  readonly text: string;
  readonly type: ResourceCategory | 'all';
  readonly party: 'all' | 'first' | 'third';
}

export const NO_FILTER: WaterfallFilter = { text: '', type: 'all', party: 'all' };
const MAX_ROWS = 150;
const LABEL_WIDTH_PERCENT = 7;
const TYPES: readonly ResourceCategory[] =
  ['document', 'script', 'stylesheet', 'image', 'font', 'media', 'other'];

export function matches(r: ResourceEntry, f: WaterfallFilter): boolean {
  return (f.type === 'all' || categorize(r) === f.type)
    && (f.party === 'all' || r.crossOrigin === (f.party === 'third'))
    && r.name.toLowerCase().includes(f.text.trim().toLowerCase());
}

export function waterfallTab(run: PerfRun, snap: CollectorSnapshot, filter: WaterfallFilter): string {
  if (snap.resources.length === 0) {
    return `<div class="state"><div class="st">No requests recorded</div>
      <div class="sd">This page has not requested anything since the reading began.</div></div>`;
  }
  const shown = snap.resources.filter((r) => matches(r, filter))
    .sort((a, b) => a.startTime - b.startTime);
  const rows = shown.slice(0, MAX_ROWS);
  const marks = milestones(run);
  const start = run.navType === 'soft' ? Math.min(...snap.resources.map((r) => r.startTime)) : 0;
  const end = Math.max(
    ...snap.resources.map((r) => r.startTime + r.duration), ...marks.map((m) => m.at), start + 1,
  );
  const at = (t: number): string => (((t - start) / (end - start)) * 100).toFixed(2);
  return `${controls(filter)}
    <p class="ov-note wf-sum">${shown.length} of ${snap.resources.length} requests over ${ms(end - start)}${
      shown.length > MAX_ROWS ? `. Showing the first ${MAX_ROWS}; filter to see the rest` : ''}.
      <span class="wf-key"><i class="wf-wait"></i>waiting</span> <span class="wf-key"><i class="wf-recv"></i>receiving</span>
      <span class="wf-key"><i class="wf-block"></i>blocks rendering</span></p>
    ${rows.length === 0 ? '<p class="ov-note">No request matches these filters.</p>' : `<div class="wf" role="table" aria-label="Network waterfall">
      <div class="wf-row wf-axis" aria-hidden="true"><span></span><span></span><span class="wf-track">${
        labels(marks, at).map((l) => `<em style="left:${l.left}%">${l.text}</em>`).join('')}</span></div>
      ${rows.map((r) => row(r, at, marks)).join('')}
    </div>`}`;
}

function row(r: ResourceEntry, at: (t: number) => string, marks: readonly Mark[]): string {
  const left = Number(at(r.startTime));
  const right = Number(at(r.startTime + r.duration));
  const wait = r.ttfbMs == null || r.duration === 0 ? 0 : Math.min(100, (r.ttfbMs / r.duration) * 100);
  const size = r.delivery === 'cache' ? 'cache'
    : r.delivery === 'unknown' ? 'hidden' : bytes(r.transferSize);
  const title = `${r.name}\nstarted ${ms(r.startTime)}, took ${ms(r.duration)}${
    r.ttfbMs == null ? '' : `, first byte after ${ms(r.ttfbMs)}`}`;
  return `<div class="wf-row" role="row" title="${esc(title)}">
    <span class="wf-name" role="cell"><span class="swatch cat-${categorize(r)}"></span>${esc(shortUrl(r.name))}</span>
    <span class="wf-size" role="cell">${size}</span>
    <span class="wf-track" role="cell" aria-label="${esc(`started ${ms(r.startTime)}, took ${ms(r.duration)}`)}">
      ${marks.map((m) => `<b style="left:${at(m.at)}%"></b>`).join('')}
      <i class="wf-bar${r.renderBlocking ? ' blocking' : ''}" style="left:${left}%;width:${Math.max(0.4, right - left).toFixed(2)}%;--wait:${wait.toFixed(0)}%"></i>
      <span class="wf-ms" style="${right > 80 ? `right:${(100 - left).toFixed(2)}%` : `left:${right}%`}">${ms(r.duration)}</span>
    </span></div>`;
}

/** Milestones closer together than a label is wide share one label. */
export function labels(
  marks: readonly Mark[], at: (t: number) => string,
): { readonly left: number; readonly text: string }[] {
  const out: { left: number; text: string }[] = [];
  for (const mark of [...marks].sort((a, b) => a.at - b.at)) {
    const left = Number(at(mark.at));
    const last = out[out.length - 1];
    if (last && left - last.left < LABEL_WIDTH_PERCENT) last.text += ` · ${mark.name}`;
    else out.push({ left, text: mark.name });
  }
  return out;
}

interface Mark { readonly name: string; readonly at: number }

function milestones(run: PerfRun): Mark[] {
  const seconds = (id: 'FCP' | 'LCP'): number | null =>
    run.navType === 'soft' || run.metrics[id].value === null ? null : run.metrics[id].value * 1000;
  const load = run.navType === 'soft' ? null : run.navTiming.load;
  return [['FCP', seconds('FCP')], ['LCP', seconds('LCP')], ['load', load]]
    .flatMap(([name, at]) => (typeof at === 'number' && at > 0 ? [{ name: name as string, at }] : []));
}

function controls(f: WaterfallFilter): string {
  const option = (value: string, text: string, on: boolean): string =>
    `<option value="${value}"${on ? ' selected' : ''}>${text}</option>`;
  return `<div class="wf-controls">
    <input class="ov-input" id="wf-text" data-filter="text" type="search" placeholder="Filter by URL"
      aria-label="Filter requests by URL" value="${esc(f.text)}"/>
    <select class="ov-input" id="wf-type" data-filter="type" aria-label="Request type">
      ${option('all', 'All types', f.type === 'all')}${TYPES.map((t) => option(t, t, f.type === t)).join('')}</select>
    <select class="ov-input" id="wf-party" data-filter="party" aria-label="Request origin">
      ${option('all', 'First and third party', f.party === 'all')}${option('first', 'First party', f.party === 'first')}${
        option('third', 'Third party', f.party === 'third')}</select>
  </div>`;
}
