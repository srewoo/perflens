import { cleanBudget, type Budget } from './budget';

/** Budgets in `storage.local`: one per site, and one for sites without their own. */

const KEY = 'perflens:budgets';

export interface StoredBudgets {
  readonly everywhere: Budget;
  readonly sites: Readonly<Record<string, Budget>>;
}

export async function getBudgets(): Promise<StoredBudgets> {
  const got = await chrome.storage.local.get(KEY);
  const raw = (got[KEY] ?? {}) as { everywhere?: unknown; sites?: Record<string, unknown> };
  return {
    everywhere: cleanBudget(raw.everywhere),
    sites: Object.fromEntries(
      Object.entries(raw.sites ?? {}).map(([origin, budget]) => [origin, cleanBudget(budget)]),
    ),
  };
}

/** The limits that apply to a page. Null when none have been set. */
export function budgetFor(stored: StoredBudgets, origin: string): Budget | null {
  const own = stored.sites[origin];
  const budget = own && Object.keys(own).length > 0 ? own : stored.everywhere;
  return Object.keys(budget).length > 0 ? budget : null;
}

/** Save limits for one site, or for everywhere when `origin` is null. Empty clears. */
export async function saveBudget(origin: string | null, budget: Budget): Promise<void> {
  const stored = await getBudgets();
  const next: StoredBudgets = origin === null
    ? { ...stored, everywhere: budget }
    : { ...stored, sites: { ...stored.sites, [origin]: budget } };
  await chrome.storage.local.set({ [KEY]: next });
}
