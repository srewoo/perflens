import { BUDGET_KEYS, SUGGESTED_BUDGET, cleanBudget, type Budget } from '../../budgets/budget';
import { getBudgets, saveBudget } from '../../budgets/store';
import { budgetEditor } from '../budget-view';
import type { ActionMap, Surface } from './types';

/** Setting limits, for one site or for all of them. */
export function budgetActions(s: Surface): ActionMap {
  const { state } = s;
  let scope: 'site' | 'everywhere' = 'site';

  const origin = (): string => state.snapshot?.origin ?? state.origin;

  function open(saved = false): void {
    s.show('budget', budgetEditor({
      origin: origin(),
      site: state.budgets.sites[origin()] ?? {},
      everywhere: state.budgets.everywhere,
      scope,
      saved,
    }));
  }

  function typed(): Budget {
    const values: Record<string, number> = {};
    for (const input of s.opts.root.querySelectorAll<HTMLInputElement>('[data-budget]')) {
      if (input.value.trim() !== '') values[input.dataset.budget ?? ''] = Number(input.value);
    }
    return cleanBudget(values);
  }

  return {
    budget: () => open(),
    'budget-scope': (el) => {
      scope = el.dataset.scope === 'everywhere' ? 'everywhere' : 'site';
      open();
    },
    'budget-suggest': () => {
      for (const key of BUDGET_KEYS) {
        const input = s.opts.root.querySelector<HTMLInputElement>(`#budget-${key}`);
        const value = SUGGESTED_BUDGET[key];
        if (input && value !== undefined) input.value = String(value);
      }
    },
    'budget-save': async () => {
      await saveBudget(scope === 'site' ? origin() : null, typed());
      state.budgets = await getBudgets();
      open(true);
    },
  };
}
