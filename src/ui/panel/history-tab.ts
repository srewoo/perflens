import { canCompare, describeRunType, regressed } from '../../history/policy';
import { describeThrottle } from '../../shared/throttle';
import type { PerfRun } from '../../shared/types';
import { esc } from '../format';

/** Stored runs, with a delta only where two runs can support one. */
export function historyTab(runs: readonly PerfRun[]): string {
  if (runs.length === 0) {
    return `<div class="state"><div class="st">No runs stored for this URL yet</div><div class="sd">Run a Cold Run to capture a comparable baseline.</div>
      <button class="btn ghost" data-action="history">Open a shared file</button></div>`;
  }
  const rows = runs
    .map((r, i) => {
      const prev = runs[i + 1];
      const cmp = prev ? canCompare(prev, r) : { ok: true };
      const reg = prev && cmp.ok ? regressed(prev, r) : false;
      const delta = prev && cmp.ok && prev.score !== null && r.score !== null ? r.score - prev.score : null;
      return `<div class="hist-row">
        <span class="hm">${new Date(r.timestamp).toLocaleString()}</span>
        <span class="tag">${describeRunType(r.runType)}</span>${r.context.throttle === 'none' ? '' : `<span class="tag">${esc(describeThrottle(r.context.throttle))}</span>`}${r.label ? `<span class="tag">${esc(r.label)}</span>` : ''}${r.provisional ? '<span class="tag">provisional</span>' : ''}
        <span class="hval" style="color:${r.grade === 'good' ? 'var(--good)' : r.grade === 'average' ? 'var(--warn)' : 'var(--poor)'}">${r.score}</span>
        ${delta !== null ? `<span class="hd ${delta >= 0 ? 'g-good' : 'g-poor'}">${delta >= 0 ? '▲' : '▼'}${Math.abs(delta)}</span>` : '<span class="hd mut">—</span>'}
        ${reg ? '<span class="tag g-poor">regression</span>' : ''}
        ${prev && !cmp.ok ? `<span class="tag" title="${esc(cmp.reason ?? '')}">≠ conditions</span>` : ''}
        <button class="tag act" data-action="compare-pick" data-run="${esc(r.id)}">compare…</button>
      </div>`;
    })
    .join('');
  return `<div class="ov-list">${rows}</div>
    <div class="hist-foot"><span>last ${runs.length} run(s)</span><button class="btn tiny ghost" data-action="history">Trends and sharing</button>
      <button class="btn tiny ghost" data-action="clear-history">Delete this URL's history</button></div>`;
}
