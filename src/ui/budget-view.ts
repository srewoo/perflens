import {
  BUDGET_KEYS, BUDGET_META, SUGGESTED_BUDGET, formatLimit,
  type Budget, type BudgetCheck, type BudgetKey, type BudgetResult,
} from '../budgets/budget';
import { esc } from './format';
import { shell } from './overlays/shell';

/** Budget results on the surface, and the form that sets them. */

export function budgetStrip(result: BudgetResult | null): string {
  if (!result) {
    return `<div class="bud"><span class="bud-t">No budget set for this site</span>
      <button class="tag act" data-action="budget">Set a budget</button></div>`;
  }
  const { failed, unknown, checks } = result;
  const verdict = failed > 0
    ? `<b class="g-poor">✕ Over budget on ${failed} of ${checks.length}</b>`
    : unknown > 0
      ? `<b class="g-warn">? ${checks.length - unknown} of ${checks.length} within budget, ${unknown} not measured</b>`
      : `<b class="g-good">✓ Within budget on all ${checks.length}</b>`;
  const over = checks.filter((c) => c.status === 'fail').map(overLine).join('');
  return `<div class="bud" aria-label="Budget result"><span class="bud-t">${verdict}</span>
    <button class="tag act" data-action="budget">Edit budget</button>${
      over ? `<ul class="bud-over">${over}</ul>` : ''}</div>`;
}

function overLine(c: BudgetCheck): string {
  const actual = c.actual === null ? '—' : formatLimit(c.key, c.actual);
  const word = c.key === 'score' ? 'minimum' : 'limit';
  return `<li><span>${esc(BUDGET_META[c.key].label)}</span> <b>${esc(actual)}</b>
    <span class="mut">${word} ${esc(formatLimit(c.key, c.limit))}</span></li>`;
}

export interface BudgetEditorParams {
  readonly origin: string;
  readonly site: Budget;
  readonly everywhere: Budget;
  readonly scope: 'site' | 'everywhere';
  readonly saved?: boolean;
}

export function budgetEditor(p: BudgetEditorParams): string {
  const current = p.scope === 'site' ? p.site : p.everywhere;
  const scope = (id: 'site' | 'everywhere', text: string): string =>
    `<button class="seg${p.scope === id ? ' on' : ''}" aria-pressed="${p.scope === id}" data-action="budget-scope" data-scope="${id}">${esc(text)}</button>`;
  return shell('Performance budget', `
    <p class="ov-note">PerfLens compares each reading with these limits. Share them with
      your team from History, so everyone checks a page against the same numbers.</p>
    <div class="segs">${scope('site', hostOf(p.origin))}${scope('everywhere', 'All other sites')}</div>
    <div class="bud-form">${BUDGET_KEYS.map((key) => field(key, current[key])).join('')}</div>
    <p class="ov-note">Leave a field empty to skip it. Score is a minimum, the rest are maximums.</p>
    ${p.saved ? '<p class="ov-note g-good" role="status">Budget saved.</p>' : ''}
    <div class="ov-actions">
      <button class="btn ghost" data-action="budget-suggest">Use recommended limits</button>
      <button class="btn primary" data-action="budget-save">Save budget</button>
    </div>
  `);
}

function field(key: BudgetKey, value: number | undefined): string {
  const meta = BUDGET_META[key];
  const hint = SUGGESTED_BUDGET[key];
  return `<label class="bud-f" for="budget-${key}"><span>${esc(meta.label)}</span>
    <input class="ov-input" id="budget-${key}" data-budget="${key}" type="number" min="0" step="${meta.step}"
      inputmode="decimal" value="${value ?? ''}" placeholder="${hint ?? ''}"/><span class="mut">${meta.unit}</span></label>`;
}

function hostOf(origin: string): string {
  return origin.replace(/^https?:\/\//, '') || 'This site';
}
