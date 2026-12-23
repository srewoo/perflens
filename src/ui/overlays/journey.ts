import { slowestStep, type Journey, type JourneyStep } from '../../shared/journey';
import { esc } from '../format';
import { show } from './lab';
import { shell } from './shell';

/** Recording a flow through a site, and reading it back step by step. */

export function journeyView(journey: Journey | null, alwaysMeasured: boolean): string {
  if (!journey) return shell('Journey', intro(alwaysMeasured));
  const steps = stepsTable(journey);
  if (journey.active) {
    return shell('Journey', `
      <p class="cold-verdict" role="status"><b class="g-warn">● Recording, ${journey.steps.length} step(s) so far</b></p>
      <p class="ov-note">Use the site as a visitor would. Each page you open and each route change
        becomes a step. PerfLens may close while you do. Open it again and press Stop.</p>
      ${steps}
      <div class="ov-actions"><button class="btn primary" data-action="journey-stop">Stop recording</button></div>`);
  }
  const worst = slowestStep(journey);
  return shell('Journey', `
    ${worst ? `<p class="ov-note">Slowest step: <b>${esc(pathOf(worst.url))}</b>, with an LCP of ${show('LCP', worst.lcp)}.</p>` : ''}
    ${steps}
    <p class="ov-note">Nothing was reloaded or slowed down, so these are the timings you had.
      A step measured after a route change has no TTFB, and may have no LCP on older Chrome.</p>
    <div class="ov-actions"><button class="btn ghost" data-action="journey-copy">Copy as Markdown</button>
      <button class="btn primary" data-action="journey-start">Record again</button></div>`);
}

function intro(alwaysMeasured: boolean): string {
  return `<p class="ov-note">Records a flow such as sign in, open the dashboard, open a report, and
      gives each step its own numbers. Nothing is reloaded, so you stay where you are.</p>
    ${alwaysMeasured ? '' : `<p class="ov-warn">Without access to this site, PerfLens joins each new
      page after it loads and may miss its start. Allow the site in Settings to measure every
      step from the beginning.</p>`}
    <div class="ov-actions"><button class="btn primary" data-action="journey-start">Start recording</button></div>`;
}

function stepsTable(journey: Journey): string {
  if (journey.steps.length === 0) return '';
  const rows = journey.steps.map((s, i) => `<tr>
    <td title="${esc(s.url)}">${i + 1}. ${esc(pathOf(s.url))} <span class="mut">${s.kind}</span></td>
    <td class="num">${show('LCP', s.lcp)}</td><td class="num">${show('INP', s.inp)}</td>
    <td class="num">${show('CLS', s.cls)}</td><td class="num">${show('TBT', s.tbt)}</td></tr>`).join('');
  return `<div class="restable-wrap"><table class="restable">
    <thead><tr><th>Step</th><th class="num">LCP</th><th class="num">INP</th><th class="num">CLS</th><th class="num">TBT</th></tr></thead>
    <tbody>${rows}</tbody></table></div>`;
}

function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}${u.hash}`.slice(0, 60) || '/';
  } catch {
    return url.slice(0, 60);
  }
}

export function journeyMarkdown(journey: Journey): string {
  const cell = (s: JourneyStep): string =>
    `| ${pathOf(s.url)} (${s.kind}) | ${show('LCP', s.lcp)} | ${show('INP', s.inp)} | ${show('CLS', s.cls)} | ${show('TBT', s.tbt)} |`;
  return ['## PerfLens journey', '', `Recorded ${new Date(journey.startedAt).toISOString()}, in a real session.`, '',
    '| Step | LCP | INP | CLS | TBT |', '|---|---|---|---|---|', ...journey.steps.map(cell), ''].join('\n');
}
