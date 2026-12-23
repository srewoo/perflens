import type { LabelSummary } from '../../history/by-label';
import { esc } from '../format';
import { shell } from './shell';

/** Handing runs to a teammate, and reading the ones they hand back. */

export function shareView(from: string, runCount: number): string {
  return shell('Share with your team', `
    <p class="ov-note">Saves ${runCount} run(s) for this page, and its budget, to a file. Attach it to a
      ticket or a channel; anyone with PerfLens can open it from History. PerfLens has no server, so
      nothing is uploaded.</p>
    <label class="set-k" for="share-from">Shown as the source of these runs</label>
    <input class="ov-input" id="share-from" maxlength="80" value="${esc(from)}" placeholder="Name, team or machine"/>
    <p class="ov-warn">The file contains the page URL, its title and the URLs it requested. Fragments and
      query values that look like credentials are removed. Check the rest before you send it.</p>
    <div class="ov-actions">
      <button class="btn ghost" data-action="back">Cancel</button>
      <button class="btn primary" data-action="share-save">Save file</button>
    </div>
  `);
}

export function importControl(canPickFiles: boolean, message?: { ok: boolean; text: string }): string {
  const status = message
    ? `<p class="${message.ok ? 'ov-note g-good' : 'ov-warn'}" role="${message.ok ? 'status' : 'alert'}">${esc(message.text)}</p>`
    : '';
  // The popup closes when a file dialog takes focus, and the import dies with it.
  const control = canPickFiles
    ? `<label class="btn ghost" for="team-file">Open a shared file</label>
       <input class="sr" id="team-file" data-import type="file" accept="application/json,.json"/>`
    : `<button class="btn ghost" data-action="popout">Open a shared file in a window</button>`;
  return `${status}<div class="ov-actions" style="justify-content:flex-start">${control}
    <button class="btn ghost" data-action="share">Share these runs</button></div>`;
}

export function labelTrend(rows: readonly LabelSummary[]): string {
  if (rows.length === 0) return '';
  const lines = rows.map((r) => `<tr>
    <td>${esc(r.label)}${r.from.length > 0 ? ` <span class="mut">${esc(r.from.join(', '))}</span>` : ''}</td>
    <td class="num">${r.medianScore ?? '—'}</td>
    <td class="num ${r.delta === null || r.delta === 0 ? 'mut' : r.delta > 0 ? 'g-good' : 'g-poor'}">${
      r.delta === null ? '—' : r.delta === 0 ? '0' : `${r.delta > 0 ? '▲' : '▼'} ${Math.abs(r.delta)}`}</td>
    <td class="num">${r.medianLcp === null ? '—' : `${r.medianLcp.toFixed(2)}s`}</td>
    <td class="num">${r.runs}</td></tr>`).join('');
  return `<h3 class="set-k">By run name</h3><div class="restable-wrap"><table class="restable">
    <thead><tr><th>Name</th><th class="num">Median score</th><th class="num">Change</th><th class="num">LCP</th><th class="num">Runs</th></tr></thead>
    <tbody>${lines}</tbody></table></div>
    <p class="ov-note">Only runs taken under the same conditions as the newest one are included.</p>`;
}
