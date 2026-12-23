import type {
  CollectorSnapshot, HeaderInfo, LongTaskEntry, ResourceEntry,
} from '../../shared/messages';
import { categorize } from '../../scoring/resources';
import { NEEDS_HEADERS } from '../../scoring/categories';
import { bytes, esc, ms, shortUrl } from '../format';

/** Per-request table with response headers. */
export function resourcesTab(snap: CollectorSnapshot, headers: Readonly<Record<string, HeaderInfo>>): string {
  const sorted = [...snap.resources].sort((a, b) => b.transferSize - a.transferSize).slice(0, 60);
  const rows = sorted.map((r) => resourceRow(r, headers[r.name])).join('');
  const blind = snap.resources.filter((r) => r.crossOrigin && r.transferSize === 0 && r.encodedBodySize === 0).length;
  const total = snap.resources.reduce((s, r) => s + r.transferSize, 0);
  const weight = `${blind > 0 ? '≥ ' : ''}${bytes(total)}`;
  return `<div class="restable-wrap">
    <table class="restable">
      <thead><tr><th>Resource</th><th class="num">Type</th><th class="num">Transfer</th><th class="num">Time</th><th class="num">Encoding</th><th class="num">Cache</th><th class="num">Blocking</th></tr></thead>
      <tbody>
        ${rows}
        ${blind > 0 ? `<tr class="blind"><td>${blind} cross-origin resource(s) — size not visible (no Timing-Allow-Origin)</td><td class="num">—</td><td class="num">no TAO</td><td class="num">—</td><td class="num">—</td><td class="num">—</td><td class="num">blind</td></tr>` : ''}
        <tr class="total"><td>Page weight · ${snap.resources.length} requests</td><td class="num"></td><td class="num">${weight}</td><td class="num"></td><td class="num"></td><td class="num"></td><td class="num"></td></tr>
      </tbody>
    </table>
    <p class="ov-note" style="margin-top:12px">${Object.keys(headers).length > 0
      ? 'Encoding and cache come from response headers. Requests made before this panel opened are missing; reload with it open to see them all.'
      : NEEDS_HEADERS}</p>
  </div>`;
}

function resourceRow(r: ResourceEntry, h: HeaderInfo | undefined): string {
  const blind = r.crossOrigin && r.transferSize === 0 && r.encodedBodySize === 0;
  const enc = h?.compression ? `<span class="g-good">${esc(h.compression)}</span>` : h ? '<span class="g-poor">none</span>' : '—';
  const cache = h?.cacheControl ? okBadge(/max-age|immutable/.test(h.cacheControl)) : '—';
  return `<tr>
    <td title="${esc(r.name)}"><span class="swatch cat-${categorize(r)}"></span>${esc(shortUrl(r.name))}${r.crossOrigin ? ' <span class="mut">·3p</span>' : ''}</td>
    <td class="num">${categorize(r)}</td>
    <td class="num">${blind ? '<span class="mut">no TAO</span>' : bytes(r.transferSize)}</td>
    <td class="num">${ms(r.duration)}</td>
    <td class="num">${enc}</td>
    <td class="num">${cache}</td>
    <td class="num">${r.renderBlocking ? '<span class="g-poor">blocking</span>' : '—'}</td>
  </tr>`;
}
function okBadge(ok: boolean): string {
  return ok ? '<span class="g-good">set</span>' : '<span class="g-poor">missing</span>';
}

export function longTasksTab(snap: CollectorSnapshot): string {
  if (snap.longTasks.length === 0) {
    return `<div class="state"><div class="st">No long tasks recorded</div><div class="sd">The main thread wasn't blocked for over 50ms during this session.</div></div>`;
  }
  const sorted = [...snap.longTasks].sort((a, b) => b.duration - a.duration);
  const tbt = snap.longTasks.reduce((s, t) => s + Math.max(0, t.duration - 50), 0);
  const rows = sorted
    .map(
      (t) => `<tr><td>${taskName(t.cause)}</td><td class="num">${ms(t.startTime)}</td><td class="num">${ms(t.duration)}</td><td class="num g-poor">+${ms(Math.max(0, t.duration - 50))}</td></tr>`,
    )
    .join('');
  const unnamed = snap.longTasks.some((t) => !t.cause);
  return `<div class="restable-wrap">
    <p class="ov-note">${snap.longTasks.length} long task(s) so far, blocking for <b>${ms(tbt)}</b> in all (the time over 50ms in each). The TBT metric is lower when some came later: it stops 2 seconds after load.</p>
    <table class="restable">
      <thead><tr><th>What ran</th><th class="num">Start</th><th class="num">Duration</th><th class="num">Blocking</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    ${unnamed ? `<p class="ov-note">${snap.loaf === null
      ? 'This browser does not report which script ran during a long task.'
      : 'A task with no script named spent its time on layout, styles, painting or work inside the browser, or began before PerfLens joined the page.'}</p>` : ''}
  </div>`;
}

/** The script that ran for longest in the task: its file, then the function or trigger. */
function taskName(cause: LongTaskEntry['cause']): string {
  if (!cause) return '<span class="mut">No script named</span>';
  const file = cause.sourceUrl ? shortUrl(cause.sourceUrl) : 'inline or injected script';
  // For a file run from top to bottom, Chrome gives the file's own address as the trigger.
  const via = cause.functionName || (cause.invoker === cause.sourceUrl ? 'script start-up' : cause.invoker);
  return `<span title="${esc(cause.sourceUrl)}">${esc(file)}</span>${
    via ? ` <span class="mut" title="${esc(cause.invoker)}">${esc(via.slice(0, 60))}</span>` : ''}`;
}
