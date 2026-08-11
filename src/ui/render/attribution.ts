import type { NavTiming, PerfRun } from '../../shared/types';
import { esc, ms, shortUrl } from '../format';
import { dominantLcpPhase } from '../../collector/attribution-metrics';

/**
 * The "what actually caused this" half of the surface: the Navigation Timing
 * breakdown, LCP/INP/CLS attribution, and per-script main-thread blocking.
 */

export function navTimingBlock(t: NavTiming, softNav: boolean): string {
  const rows: readonly [string, number | null][] = [
    ['DNS', t.dns], ['TCP', t.tcp], ['TLS', t.tls], ['Request', t.request],
    ['Response', t.response], ['DOM interactive', t.domInteractive],
    ['DOM complete', t.domComplete], ['Load', t.load],
  ];
  if (rows.every(([, v]) => v === null)) return '';
  const max = Math.max(...rows.map(([, v]) => v ?? 0), 1);
  const body = rows
    .map(([label, v]) => {
      if (v === null) {
        return `<div class="ntrow"><span class="ntk">${label}</span><span class="ntv mut">—</span></div>`;
      }
      return `<div class="ntrow"><span class="ntk">${label}</span>
        <span class="ntbar" aria-hidden="true"><i style="width:${Math.max(1, (v / max) * 100)}%"></i></span>
        <span class="ntv">${ms(v)}</span></div>`;
    })
    .join('');
  const note = softNav
    ? `<p class="ov-note nt-note">This breakdown belongs to the original page load, not the route change.</p>`
    : '';
  return `<details class="metrics-details nav-timing" data-key="nav-timing"><summary class="mhead">
      <h3>Navigation timing</h3><span class="sub">time to first byte and beyond ▾</span>
    </summary>${note}<div class="ntbody">${body}</div></details>`;
}

/**
 * Metric attribution — the "why" behind LCP, INP and CLS.
 *
 * This is the section that turns a score into a next action. LCP's four phases
 * have four unrelated fixes (slow server, late discovery, fat resource, blocked
 * main thread) and the total cannot distinguish them, so the dominant phase is
 * called out by name with what it means. Absent when there is nothing to explain
 * rather than rendered empty.
 */
export function attributionBlock(run: PerfRun): string {
  const a = run.attribution;
  if (!a) return '';
  const sections = [lcpPhases(a.lcp), inpPhases(a.inp), clsSources(a.cls)]
    .filter(Boolean)
    .join('');
  if (!sections) return '';
  return `<details class="metrics-details attribution" data-key="attribution"><summary class="mhead">
      <h3>Why these numbers</h3><span class="sub">what each metric is made of ▾</span>
    </summary>${sections}</details>`;
}

function lcpPhases(parts: PerfRun['attribution']['lcp']): string {
  if (!parts) return '';
  const total =
    parts.timeToFirstByte + parts.resourceLoadDelay
    + parts.resourceLoadDuration + parts.elementRenderDelay;
  if (total <= 0) return '';
  const worst = dominantLcpPhase(parts);
  const rows: [keyof typeof parts, string][] = [
    ['timeToFirstByte', 'Server response'],
    ['resourceLoadDelay', 'Before the resource was requested'],
    ['resourceLoadDuration', 'Downloading the resource'],
    ['elementRenderDelay', 'Waiting to paint'],
  ];
  const bars = rows
    .map(([key, label]) => {
      const value = parts[key];
      const share = Math.round((value / total) * 100);
      const lead = key === worst.phase;
      return `<div class="attr-row${lead ? ' lead' : ''}">
        <span class="attr-k">${esc(label)}</span>
        <span class="attr-bar"><span style="width:${share}%"></span></span>
        <span class="attr-v">${ms(value)}<small>${share}%</small></span>
      </div>`;
    })
    .join('');
  return `<div class="attr-group">
    <div class="attr-h">LCP breakdown</div>
    ${bars}
    <p class="attr-advice">${esc(worst.advice)}</p>
  </div>`;
}

function inpPhases(phases: PerfRun['attribution']['inp']): string {
  if (!phases) return '';
  const total = phases.inputDelay + phases.processingDuration + phases.presentationDelay;
  if (total <= 0) return '';
  const rows: [number, string, string][] = [
    [phases.inputDelay, 'Input delay', 'The main thread was already busy when you interacted'],
    [phases.processingDuration, 'Event processing', 'Your own event handlers'],
    [phases.presentationDelay, 'Presentation delay', 'Rendering the frame after the handlers finished'],
  ];
  const worst = [...rows].sort((a, b) => b[0] - a[0])[0];
  const bars = rows
    .map(([value, label, why]) => {
      const share = Math.round((value / total) * 100);
      return `<div class="attr-row${worst && label === worst[1] ? ' lead' : ''}" title="${esc(why)}">
        <span class="attr-k">${esc(label)}</span>
        <span class="attr-bar"><span style="width:${share}%"></span></span>
        <span class="attr-v">${ms(value)}<small>${share}%</small></span>
      </div>`;
    })
    .join('');
  return `<div class="attr-group">
    <div class="attr-h">INP breakdown</div>
    ${bars}
    ${worst ? `<p class="attr-advice">${esc(worst[2])} dominated this interaction.</p>` : ''}
  </div>`;
}

function clsSources(sources: PerfRun['attribution']['cls']): string {
  if (!sources || sources.length === 0) return '';
  const rows = sources
    .map(
      (s) => `<div class="attr-row hoverable" data-hover-selector="${esc(s.selector)}"
        data-hover-label="${esc(s.label)}" tabindex="0"
        title="Hover to highlight this element on the page">
        <span class="attr-k">${esc(s.label)}</span>
        <span class="attr-v">${s.value.toFixed(3)}</span>
      </div>`,
    )
    .join('');
  return `<div class="attr-group">
    <div class="attr-h">What moved</div>
    ${rows}
    <p class="attr-advice">Elements that shifted, worst first. Give them reserved space —
      explicit dimensions, or a container that does not resize when content arrives.</p>
  </div>`;
}

/**
 * Per-script main-thread attribution from Long Animation Frames.
 *
 * This is the answer to "TBT says 340ms — 340ms of what?". The Long Tasks API
 * cannot say; LoAF can. Absent entirely on browsers without LoAF rather than
 * shown empty, because "nothing blocked" and "this browser can't tell you" are
 * different statements.
 */
export function blockingBlock(run: PerfRun): string {
  const b = run.blocking;
  if (!b || b.frameCount === 0) return '';
  const rows = b.sources
    .map((s) => {
      const label = s.sourceUrl === '' ? 'unattributed' : shortUrl(s.sourceUrl);
      const title = s.sourceUrl === ''
        ? 'The browser could not attribute this execution to a script'
        : s.sourceUrl;
      const why = s.invoker ? `<span class="blk-why">${esc(s.invoker)}</span>` : '';
      return `<div class="blk-row">
        <span class="blk-src" title="${esc(title)}">${esc(label)}</span>
        ${why}
        <span class="blk-frames">${s.frameCount} frame${s.frameCount === 1 ? '' : 's'}</span>
        <span class="blk-ms">${Math.round(s.durationMs)}<small>ms</small></span>
      </div>`;
    })
    .join('');
  const other = b.otherSources
    ? `<div class="blk-row blk-other"><span class="blk-src">${b.otherSources.count} other script(s)</span>
       <span class="blk-frames"></span><span class="blk-ms">${b.otherSources.durationMs}<small>ms</small></span></div>`
    : '';
  return `<details class="metrics-details blocking" data-key="blocking"><summary class="mhead">
      <h3>Main-thread blocking by script</h3>
      <span class="sub">${b.totalBlockingMs}ms over ${b.frameCount} long frame${b.frameCount === 1 ? '' : 's'} ▾</span>
    </summary>
    <p class="ov-note nt-note">Time each script spent running inside frames that blocked for more
      than 50ms, over the whole ${esc(windowLabel(run))} measurement window — not just page load.
      Times are what each script actually ran for, never a guess at which one "caused" a slow frame.</p>
    <div class="blk-body">${rows}${other}</div></details>`;
}

function windowLabel(run: PerfRun): string {
  const seconds = run.context.observedMs / 1000;
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))}s`;
  return `${Math.round(seconds / 60)}min`;
}
