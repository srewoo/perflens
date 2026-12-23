import { evaluateBudget } from '../../budgets/budget';
import { budgetFor } from '../../budgets/store';
import { budgetStrip } from '../budget-view';
import { fieldBlock } from '../field-view';
import { checkFixes } from '../../fixcheck/check';
import { detectDrift } from '../../watch/drift';
import { lateNotice } from '../overlays/access';
import { driftNotice, fixStrip } from '../overlays/notices';
import { diagnosticsBody } from '../panel/diagnostics';
import { renderPanel } from '../panel-view';
import { renderRun } from '../render';
import type { FieldController } from '../field-controller';
import type { SurfaceOptions, SurfaceState } from './types';

/** The current reading as HTML. Null until there is one. */
export function surfaceHtml(
  opts: SurfaceOptions, state: SurfaceState, field: FieldController,
): string | null {
  const { run, snapshot } = state;
  if (!run || !snapshot) return null;
  const budget = budgetFor(state.budgets, snapshot.origin);
  const shared = {
    showExport: opts.showExport,
    refreshing: state.refreshing,
    // Empty while field data is off, so the opt-in leaves no trace until it is on.
    field: fieldBlock({ run, ...field.state() }),
    budget: budgetStrip(budget && evaluateBudget(budget, run)),
    notice: lateNotice(state.access, hostOf(state), snapshot.partial || snapshot.env.attachedLate === true)
      + driftNotice(detectDrift(run, state.history)) + fixStrip(checkFixes(state.fixes, run)),
    ...(state.delta !== null ? { scoreDelta: state.delta } : {}),
  };
  if (opts.layout !== 'panel') {
    return renderRun(run, {
      ...shared, showPopout: opts.showPopout ?? false, findingLimit: state.showAll ? 999 : 3,
    });
  }
  return renderPanel({
    ...shared, run, snapshot, headers: state.headers, history: state.history,
    activeTab: state.tab, filter: state.filter, diagnostics: diagnosticsHtml(state),
  });
}

export function diagnosticsHtml(state: SurfaceState): string {
  if (!state.run) return '';
  return diagnosticsBody({
    run: state.run,
    resources: state.snapshot?.resources ?? [],
    frames: state.frames,
    coverage: state.coverage,
    ...(state.diagnosticsNote ? { note: state.diagnosticsNote } : {}),
  });
}

/** The tab's own host. Empty when Chrome will not say where the tab is. */
export function tabHost(state: SurfaceState): string {
  return state.origin.replace(/^https?:\/\//, '');
}

export function hostOf(state: SurfaceState): string {
  return (state.snapshot?.origin ?? state.origin).replace(/^https?:\/\//, '');
}
