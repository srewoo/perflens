import { trendByLabel } from '../../history/by-label';
import { clearAll, clearUrl, getRuns, storageUsage, urlCount } from '../../history/store';
import { getBudgets, saveBudget } from '../../budgets/store';
import { createBundle, parseBundle, type TeamBundle } from '../../team/bundle';
import {
  clearAllTeamRuns, clearTeamRuns, getShareName, getTeamRuns, importRuns, setShareName,
} from '../../team/store';
import { clearAllConfirm, compareView, historyView } from '../overlays';
import { shareView } from '../overlays/share';
import type { ActionMap, Surface } from './types';

/** History, comparison, and exchanging runs with other people. */
export function historyActions(s: Surface): ActionMap {
  const { state } = s;

  async function open(message?: { ok: boolean; text: string }): Promise<void> {
    const [runs, team, usage] = await Promise.all([
      getRuns(s.pageUrl()), getTeamRuns(s.pageUrl()), storageUsage(),
    ]);
    state.history = runs;
    state.teamRuns = team;
    s.show('history', historyView(runs, usage.bytes, {
      ...(state.compareFrom ? { selected: state.compareFrom } : {}),
      ...(state.rejectReason ? { rejectReason: state.rejectReason } : {}),
      ...(message ? { message } : {}),
      team,
      trend: trendByLabel([...runs, ...team]),
      canPickFiles: !s.opts.showPopout,
    }));
  }

  function compareWith(id: string): void | Promise<void> {
    const runs = [...state.history, ...state.teamRuns];
    const a = runs.find((r) => r.id === state.compareFrom);
    const b = runs.find((r) => r.id === id);
    if (!a || !b) return open();
    s.show('compare', compareView(a, b));
  }

  function leave(): Promise<void> {
    state.overlay = null;
    return s.load();
  }

  return {
    history: () => open(),
    'compare-pick': (el) => {
      const picked = el.dataset.run ?? null;
      // From the panel's own tab the second pick can arrive without a "compare with".
      state.compareFrom = picked;
      return open();
    },
    'compare-cancel': () => { state.compareFrom = null; return open(); },
    'compare-with': (el) => compareWith(el.dataset.run ?? ''),
    'clear-history': async () => { await clearUrl(s.pageUrl()); await leave(); },
    'clear-all-history': async () => s.show('clear-all', clearAllConfirm(await urlCount())),
    'clear-all-confirm': async () => {
      await Promise.all([clearAll(), clearAllTeamRuns()]);
      await leave();
    },
    share: async () => {
      const runs = await getRuns(s.pageUrl());
      s.show('share', shareView(await getShareName(), Math.max(runs.length, state.run ? 1 : 0)));
    },
    'share-save': async () => {
      const typed = s.opts.root.querySelector<HTMLInputElement>('#share-from')?.value.trim() ?? '';
      await setShareName(typed);
      const stored = await getRuns(s.pageUrl());
      const runs = stored.length > 0 ? stored : state.run ? [state.run] : [];
      s.exports.bundle(createBundle({
        from: typed || 'unnamed', createdAt: Date.now(), runs, ...sharedBudget(s),
      }));
      s.back();
    },
    'team-clear': async () => { await clearTeamRuns(s.pageUrl()); await open(); },
    /** Not a click: `mount.ts` calls it when a file is chosen. */
    'import-file': async (el) => {
      const file = (el as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        const bundle = await parseBundle(await file.text());
        const { added, dropped } = await importRuns(bundle);
        const adopted = await adoptBudgets(s, bundle);
        await open({ ok: true, text: `${added} new run(s) added.${
          dropped > 0 ? ` ${dropped} older one(s) were dropped to stay within storage.` : ''
        }${adopted > 0 ? ` Budget added for ${adopted} site(s) that had none.` : ''
        } Runs for other pages appear when you open those pages.` });
      } catch (error) {
        await open({ ok: false, text: error instanceof Error ? error.message : 'This file could not be read.' });
      }
    },
  };
}

/** A shared budget fills a gap. It never replaces limits you set yourself. */
async function adoptBudgets(s: Surface, bundle: TeamBundle): Promise<number> {
  const own = s.state.budgets.sites;
  const missing = Object.entries(bundle.budgets ?? {})
    .filter(([origin]) => Object.keys(own[origin] ?? {}).length === 0);
  for (const [origin, budget] of missing) await saveBudget(origin, budget);
  if (missing.length > 0) s.state.budgets = await getBudgets();
  return missing.length;
}

function sharedBudget(s: Surface): { budgets?: Record<string, object> } {
  const origin = s.state.snapshot?.origin ?? '';
  const own = s.state.budgets.sites[origin];
  return own && Object.keys(own).length > 0 ? { budgets: { [origin]: own } } : {};
}
