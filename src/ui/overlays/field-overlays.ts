import { fieldEnabled, NO_FIELD_ACCESS, type FieldSettings } from '../../field/settings';
import type { AccessStatus } from '../../access/grants';
import type { ThemeMode } from '../theme';
import { esc, bytes } from '../format';
import { MAX_RUNS_PER_URL } from '../../history/policy';
import { accessSettings } from './access';
import { shell } from './shell';

/**
 * Settings, and the CrUX consent flow.
 *
 * The consent dialog is the one place PerfLens asks to send anything off the
 * machine, so its copy states the disclosure in plain language and the key is read
 * from this dialog's own input — see `acceptFieldConsent` in the controller.
 */

export function cruxKeySteps(open: boolean): string {
  return `<details class="steps-wrap"${open ? ' open' : ''}>
    <summary>How to get a CrUX API key <span class="steps-time">~2 minutes, free</span></summary>
    <ol class="steps">
      <li>Open the <a href="https://console.cloud.google.com/apis/library/chromeuxreport.googleapis.com" target="_blank" rel="noopener">Chrome UX Report API page</a> in the Google Cloud console and sign in.</li>
      <li>Pick a project from the selector at the top, or create one — any project works.</li>
      <li>Press <b>Enable</b>. If it already says "Manage", it is enabled.</li>
      <li>Go to <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener">APIs &amp; Services → Credentials</a> and choose <b>Create credentials → API key</b>.</li>
      <li>Copy the key it shows you.</li>
      <li><b>Recommended:</b> press <b>Edit API key</b> and under <i>API restrictions</i> limit it to
        the Chrome UX Report API, so a leaked key can do nothing else.</li>
    </ol>
    <p class="steps-note">No billing details required. The quota is generous — PerfLens looks an
      origin up at most once per surface session, not once per reading. Full reference:
      <a href="https://developer.chrome.com/docs/crux/api" target="_blank" rel="noopener">CrUX API docs</a>.</p>
  </details>`;
}

/**
 * Consent gate for the CrUX field lookup (R-P1).
 *
 * Stated in full and up front, because this is the only thing PerfLens ever
 * sends anywhere and an internal hostname can be disclosive on its own. The
 * decline button is the plain one and is listed first: the safe choice should not
 * be the one styled to be clicked.
 */
export function fieldConsent(origin: string): string {
  return shell('Send this origin to Google?', `
    <p class="ov-note">Field data comes from the <b>Chrome UX Report</b>, Google's public dataset of
      real Chrome users. Using it means making a network request — the only one PerfLens ever makes.</p>
    <div class="set-group">
      <div class="set-k">What is sent</div>
      <ul class="clr-list plain">
        <li>The origin <b>${esc(origin)}</b> — scheme and host only</li>
        <li>Your own CrUX API key</li>
      </ul>
      <div class="set-d">Nothing else. Not the path, query or fragment; not your score, metrics,
        page content, cookies or identity.</div>
    </div>
    <div class="ov-warn">An internal or staging hostname can itself be sensitive — it may identify
      your employer or an unreleased project. If that matters here, decline: everything else in
      PerfLens works without this.</div>
    <div class="set-group">
      <div class="set-k">Your API key</div>
      <div class="set-d">PerfLens ships no key of its own — a key bundled into an extension is a
        published secret, and it would let the feature switch itself on. The key is stored only in
        this browser profile.</div>
      ${cruxKeySteps(true)}
      <input class="ov-input" id="crux-key" type="password" autocomplete="off" spellcheck="false"
        placeholder="Paste your CrUX API key" aria-label="CrUX API key" />
    </div>
    <div class="ov-actions">
      <button class="btn ghost" data-action="back">Don't send anything</button>
      <button class="btn primary" data-action="field-consent-accept">Enable field data</button>
    </div>
  `);
}

export function settingsView(
  mode: ThemeMode,
  usageBytes: number,
  urlCount: number,
  field: FieldSettings = NO_FIELD_ACCESS,
  access?: { readonly status: AccessStatus; readonly host: string; readonly watch?: boolean },
): string {
  const option = (m: ThemeMode, label: string) =>
    `<button class="seg${m === mode ? ' on' : ''}" data-action="theme-mode" data-mode="${m}">${label}</button>`;
  return shell('Settings', `
    ${access ? accessSettings(access.status, access.host) : ''}
    ${access ? watchSettings(access.watch === true) : ''}
    <div class="set-group">
      <div class="set-k">Theme</div>
      <div class="segs">${option('system', 'System')}${option('light', 'Light')}${option('dark', 'Dark')}</div>
      <div class="set-d">System follows your OS and DevTools theme.</div>
    </div>
    <div class="set-group">
      <div class="set-k">Stored history</div>
      <div class="set-d">${esc(bytes(usageBytes))} of 8 MB used across ${urlCount} URL(s).
        Runs are kept locally only, ${MAX_RUNS_PER_URL} per URL, oldest URLs evicted first.</div>
      <div class="ov-actions" style="justify-content:flex-start">
        <button class="btn ghost" data-action="clear-history">Delete this URL's history</button>
        <button class="btn ghost" data-action="clear-all-history">Delete all history</button>
      </div>
    </div>
    <div class="set-group">
      <div class="set-k">Real-user field data (CrUX)</div>
      ${
        fieldEnabled(field)
          ? `<div class="set-d"><b class="g-good">On.</b> The origin of the page you are measuring is
              sent to Google's Chrome UX Report, with your API key, to fetch real-user percentiles.
              Nothing else leaves this machine.</div>
            <div class="ov-actions" style="justify-content:flex-start">
              <button class="btn ghost" data-action="field-disable">Turn off and forget my key</button>
            </div>`
          : `<div class="set-d"><b>Off.</b> Compare your reading against the 75th percentile of real
              Chrome users. Requires sending the page's origin to Google and your own CrUX API key —
              ${field.consented ? 'you have consented but no key is stored.' : 'both are asked for explicitly.'}</div>
            ${cruxKeySteps(false)}
            <div class="ov-actions" style="justify-content:flex-start">
              <button class="btn ghost" data-action="field-enable">Set up field data…</button>
            </div>`
      }
    </div>
    <div class="set-group">
      <div class="set-k">Privacy</div>
      <div class="set-d">PerfLens reads page timing locally. ${
        fieldEnabled(field)
          ? 'The CrUX lookup above is the only network request it makes, and it sends the origin and nothing else.'
          : 'It makes no network requests at all in this configuration.'
      } Runs, exports and history stay in this browser profile as local files or clipboard copies.</div>
      <div class="ov-actions" style="justify-content:flex-start">
        <button class="btn ghost" data-action="privacy">Read the privacy policy</button>
        <button class="btn ghost" data-action="clear">Clear this site's data…</button>
      </div>
    </div>
  `);
}

function watchSettings(on: boolean): string {
  return `<div class="set-group">
    <div class="set-k">Tell me when a page gets slower</div>
    <div class="set-d">${on ? '<b class="g-good">On.</b>' : '<b>Off.</b>'} On sites you have allowed, PerfLens
      saves a reading of each visit and marks its icon with <b>!</b> when a page is clearly slower
      than it usually is for you. Readings stay in this browser.</div>
    <div class="ov-actions" style="justify-content:flex-start">
      <button class="btn ghost" data-action="watch-toggle" aria-pressed="${on}">${on ? 'Stop watching' : 'Watch allowed sites'}</button>
    </div></div>`;
}

/** Confirmation for the destructive bulk delete. */
