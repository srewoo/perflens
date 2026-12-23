import type {
  ExperimentResult, ExperimentRow, Measure, RepeatSummary, Spread,
} from '../../lab/summary';
import { MEASURES } from '../../lab/summary';
import type { LabJob } from '../../shared/lab';
import { esc, shortUrl } from '../format';
import { shell } from './shell';

/** Several reloads as one job: progress, then what they said together. */

const NAMES: Readonly<Record<Measure, string>> = {
  score: 'Score', LCP: 'LCP', FCP: 'FCP', TBT: 'TBT', CLS: 'CLS', INP: 'INP', TTFB: 'TTFB',
};

export function show(measure: Measure, value: number | null): string {
  if (value === null) return '—';
  if (measure === 'score') return String(Math.round(value));
  if (measure === 'CLS') return value.toFixed(3);
  return measure === 'LCP' || measure === 'FCP' ? `${value.toFixed(2)}s` : `${Math.round(value)}ms`;
}

export function labProgress(job: LabJob): string {
  const what = job.kind === 'repeat' ? 'Cold Run' : 'reload';
  const next = Math.min(job.step + 1, job.total);
  return `<div class="state" role="status"><div class="st">${cap(what)} ${next} of ${job.total}…</div>
    <div class="sd">${job.kind === 'repeat'
      ? 'Each one reloads the page without the browser cache. You stay signed in.'
      : 'Loading the page as it is and without the file, taking turns. The page is put back at the end.'}</div>
    <progress class="lab-bar" max="${job.total}" value="${job.step}"></progress></div>`;
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export function labFailed(job: LabJob): string {
  return shell(job.kind === 'repeat' ? 'Cold Runs' : 'Try without it', `
    <p class="ov-warn" role="alert">${esc(job.message ?? 'The run could not finish.')}</p>
    <p class="ov-note">${job.step} of ${job.total} finished. Nothing was compared.</p>`);
}

export function repeatResult(summary: RepeatSummary): string {
  const rows = MEASURES.flatMap((m) => {
    const s = summary.spreads[m];
    return s ? [spreadRow(m, s)] : [];
  }).join('');
  const score = summary.spreads.score;
  const noisy = score && score.max - score.min > 10;
  return shell(`${summary.runs} Cold Runs`, `
    <p class="ov-note">The median is the figure to quote. The lowest and highest show how much one
      run can differ from the next on this page.</p>
    <div class="restable-wrap"><table class="restable">
      <thead><tr><th>Measure</th><th class="num">Median</th><th class="num">Lowest</th><th class="num">Highest</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    ${noisy ? `<p class="ov-warn">The score moved by ${Math.round(score.max - score.min)} points between runs.
      Compare medians, not single runs.</p>` : ''}
    <p class="ov-note">${score ? 'All of them are in History.' : 'No score: this looks like a development build. The timings above are still real.'}</p>
    <div class="ov-actions"><button class="btn ghost" data-action="history">Open History</button>
      <button class="btn primary" data-action="back">Done</button></div>`);
}

function spreadRow(measure: Measure, s: Spread): string {
  return `<tr><td>${NAMES[measure]}</td><td class="num"><b>${show(measure, s.median)}</b></td>
    <td class="num">${show(measure, s.min)}</td><td class="num">${show(measure, s.max)}</td></tr>`;
}

const VERDICT: Readonly<Record<ExperimentRow['verdict'], readonly [string, string]>> = {
  better: ['g-good', 'better'], worse: ['g-poor', 'worse'],
  same: ['mut', 'no real change'], unknown: ['mut', 'not measured'],
};

export function experimentResult(r: ExperimentResult): string {
  const rows = r.rows.map((row) => {
    const [cls, word] = VERDICT[row.verdict];
    return `<tr><td>${NAMES[row.measure]}</td><td class="num">${show(row.measure, row.before)}</td>
      <td class="num"><b>${show(row.measure, row.after)}</b></td><td class="num ${cls}">${word}</td></tr>`;
  }).join('');
  const estimate = r.estimate.kind === 'time-ms'
    ? `up to ~${r.estimate.value >= 1000 ? `${(r.estimate.value / 1000).toFixed(1)}s` : `${r.estimate.value}ms`} faster`
    : `about ${r.estimate.value} score points`;
  return shell('Measured without it', `
    <p class="ov-note"><b>${esc(r.title)}</b></p>
    <p class="ov-note">PerfLens estimated ${esc(estimate)}. This is what ${r.runsEach} loads each way measured:</p>
    <div class="restable-wrap"><table class="restable">
      <thead><tr><th>Measure</th><th class="num">As it is</th><th class="num">Without</th><th class="num">Result</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    <p class="ov-note">"No real change" means the difference was smaller than the gap between two
      loads taken the same way. Removing a file is the most a fix could gain: shrinking or
      deferring it gains less, and the page may not work without it.</p>
    <details class="lab-blocked"><summary>${r.blocked.length} address(es) were refused</summary>
      ${r.blocked.map((u) => `<div class="chk-l" title="${esc(u)}">${esc(shortUrl(u))}</div>`).join('')}</details>
    <p class="ov-note">The page has been reloaded as it normally is. Nothing was saved to History.</p>
    <div class="ov-actions"><button class="btn primary" data-action="back">Done</button></div>`);
}

/** Shown while the tab stays slowed so that clicks can be measured. */
export function interactView(conditions: string): string {
  return shell('Try the page', `
    <p class="cold-verdict" role="status"><b class="g-warn">The page is still measured as: ${esc(conditions)}</b></p>
    <p class="ov-note">Go to the page and use it: open a menu, type in a field, press the buttons that
      matter. Every interaction counts towards INP under these conditions. PerfLens may close while
      you do. Open it again and press Done.</p>
    <p class="ov-note">The load itself is already saved. Full speed comes back when you press Done,
      or after five minutes.</p>
    <div class="ov-actions"><button class="btn primary" data-action="cold-done">Done, save what I did</button></div>`);
}
