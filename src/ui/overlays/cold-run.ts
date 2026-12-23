import type { OfflineReport } from '../../offline/report';
import {
  MACHINES, NETWORKS, conditionsOf, type CpuRate, type NetworkId, type ThrottleProfile,
} from '../../shared/throttle';
import { esc, shortUrl } from '../format';
import { shell } from './shell';

/**
 * Cold Run setup (PRD F8): a machine speed and a network speed, chosen separately. "As it
 * is" stays first and default, because it answers "is this fast for me" and needs no
 * debugger. Everything else answers "is this fast for someone else".
 */

export interface ColdRunOptions {
  readonly current: ThrottleProfile;
  readonly failure?: string;
  /** Last run name used, offered again. */
  readonly label?: string;
  readonly phone?: boolean;
}

const PLAY = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M7 5v14l11-7Z" stroke-linejoin="round"/></svg>`;

export function coldRunSetup(p: ColdRunOptions): string {
  const { machine, network } = conditionsOf(p.current);
  const networks = [
    ...NETWORKS.map((n) => choice('network', n.id, n.name, n.detail, n.id === network.id)),
    choice('network', 'offline', 'No network', 'Does the page still open?', false),
  ];
  return shell('Cold Run', `<div class="cold-form">
    ${p.failure ? `<p class="ov-warn cold-fail" role="alert">${esc(p.failure)}</p>` : ''}
    <p class="ov-note for-online">Reloads the page without the browser cache, like a first visit. You stay signed in.</p>
    <fieldset class="choices for-online"><legend>Machine</legend>
      ${MACHINES.map((m) => choice('machine', String(m.rate), m.name, m.detail, m.rate === machine.rate)).join('')}
    </fieldset>
    <fieldset class="choices"><legend>Network</legend>${networks.join('')}</fieldset>
    <fieldset class="choices for-online"><legend>How many runs</legend>
      ${choice('runs', '1', 'Once', 'One reading', true)}
      ${choice('runs', '3', '3 times', 'Median of three', false)}
      ${choice('runs', '5', '5 times', 'Median and spread', false)}
    </fieldset>
    <div class="for-online cold-checks">
      ${check('phone', 'Phone screen', 'A phone\'s screen size, touch and user agent, so the site serves its mobile page', p.phone === true)}
      <span class="for-slowed for-single">${check('keep', 'Let me try the page while it is slowed',
        'Stays slowed after loading until you press Done, so your clicks are measured too', false)}</span>
    </div>
    <div class="for-online">
      <label class="set-k" for="run-label">Name this run (optional)</label>
      <input class="ov-input" id="run-label" maxlength="80" value="${esc(p.label ?? '')}" placeholder="Before image fix"/>
      <p class="ov-note">History groups runs by name, so you can compare before and after.</p>
    </div>
    <p class="ov-note for-offline">Reloads once with no connection, lists what failed, then reloads
      normally. Nothing is scored or saved.</p>
    <p class="ov-note for-slowed">Chrome shows a <b>debugging bar</b> at the top of the window while
      PerfLens changes the machine, network or screen. It goes away when the run ends.</p>
    <div class="ov-actions">
      <button class="btn primary" data-action="cold-start">${PLAY}
        <span class="for-online">Start Cold Run</span><span class="for-offline">Check without network</span></button>
    </div></div>`);
}

function choice(group: string, value: string, name: string, detail: string, on: boolean): string {
  return `<label class="choice"><input type="radio" name="${group}" value="${value}"${on ? ' checked' : ''}/>
    <span><b>${esc(name)}</b><small>${esc(detail)}</small></span></label>`;
}

function check(name: string, label: string, detail: string, on: boolean): string {
  return `<label class="choice"><input type="checkbox" name="${name}"${on ? ' checked' : ''}/>
    <span><b>${esc(label)}</b><small>${esc(detail)}</small></span></label>`;
}

export type ColdChoice =
  | { readonly offline: true }
  | {
      readonly offline: false; readonly machine: CpuRate; readonly network: NetworkId;
      readonly runs: number; readonly phone: boolean; readonly keep: boolean;
    };

/** Read the form back. Anything unrecognised falls to "as it is". */
export function readColdChoice(root: HTMLElement): ColdChoice {
  const picked = (group: string): string | undefined =>
    root.querySelector<HTMLInputElement>(`input[name="${group}"]:checked`)?.value;
  const ticked = (name: string): boolean =>
    root.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.checked === true;
  const network = picked('network');
  if (network === 'offline') return { offline: true };
  return {
    offline: false,
    machine: MACHINES.find((m) => String(m.rate) === picked('machine'))?.rate ?? 1,
    network: NETWORKS.find((n) => n.id === network)?.id ?? 'full',
    runs: [3, 5].find((n) => String(n) === picked('runs')) ?? 1,
    phone: ticked('phone'),
    keep: ticked('keep'),
  };
}

export function offlineResult(report: OfflineReport): string {
  const others = report.failed.filter((f, i) => report.opened || i > 0);
  const verdict = report.opened
    ? `<b class="${others.length > 0 ? 'g-warn' : 'g-good'}">${others.length > 0
      ? `! The page opens offline, but ${others.length} request(s) failed` : '✓ The page opens offline'}</b>`
    : '<b class="g-poor">✕ The page does not open offline</b>';
  const why = report.opened
    ? report.byServiceWorker ? 'Its service worker answered for the page.' : 'The browser had a stored copy of the page.'
    : 'Visitors who lose their connection see the browser\'s own error page. A service worker that stores the page would fix this.';
  return shell('Without a network', `
    <p class="cold-verdict" role="status">${verdict}</p>
    <p class="ov-note">${why}</p>
    ${others.length > 0 ? `<h3 class="set-k">What failed</h3><div class="chk-list">${others.map((f) =>
      `<div class="chk"><span class="chk-b"><span class="chk-l" title="${esc(f.url)}">${esc(shortUrl(f.url))}</span></span>
        <span class="chk-s">${esc(f.type.toLowerCase())}</span></div>`).join('')}</div>` : ''}
    <p class="ov-note cold-after">The page has been reloaded with its normal connection.</p>
    <div class="ov-actions"><button class="btn ghost" data-action="cold">Back to Cold Run</button></div>`);
}
