import type { FixStatus } from '../../fixcheck/check';
import { describeDrift, type Drift } from '../../watch/drift';
import { esc } from '../format';

/** Lines above a reading that say something changed since last time. */

export function driftNotice(drift: Drift | null): string {
  return drift
    ? `<div class="notice" role="status"><span><b class="g-poor">${esc(describeDrift(drift))}.</b></span>
        <button class="tag act" data-action="history">See history</button></div>`
    : '';
}

const WORD: Readonly<Record<FixStatus['status'], readonly [string, string]>> = {
  fixed: ['g-good', '✓ fixed'], 'still-there': ['g-poor', '✕ still there'], unknown: ['mut', 'not checked yet'],
};

/** Findings sent to a coding agent, and whether this reading still reports them. */
export function fixStrip(statuses: readonly FixStatus[]): string {
  if (statuses.length === 0) return '';
  const rows = statuses.map(({ fix, status }) => {
    const [cls, word] = WORD[status];
    return `<li><span>${esc(fix.title)}</span><b class="${cls}">${word}</b></li>`;
  }).join('');
  return `<div class="bud" aria-label="Fix check"><span class="bud-t"><b>Fix check</b> for the prompts you copied</span>
    <button class="tag act" data-action="fix-clear">Stop checking</button>
    <ul class="bud-over fixes">${rows}</ul></div>`;
}
