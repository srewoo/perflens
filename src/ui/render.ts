import type { PerfRun } from '../shared/types';
import { rootCauseBlock, findingsBlock } from './findings-view';
import {
  contextChip, devBuildBanner, header, loadingBanner, reportLink, tagStrip,
} from './render/frame';
import { categoryStrip, metricsList, scoreBlock } from './render/score';
import { attributionBlock, blockingBlock, navTimingBlock } from './render/attribution';
import { actions } from './render/chrome-actions';

/**
 * Pure PerfRun → HTML rendering, shared by popup and panel (R-U1).
 * Every value is escaped; never render a bare score with no context (R-U4).
 *
 * This file composes the whole popup surface. The pieces live under `render/`:
 * `frame` (header, chip, tags), `score` (dial, categories, metrics),
 * `attribution` (nav timing, LCP/INP/CLS causes, blocking) and `chrome-actions`
 * (the action row, empty and error states). They are re-exported below because the
 * panel builds a different layout from the same parts.
 */

export {
  contextChip, devBuildBanner, loadingBanner, reportLink, settingsButton, tagStrip, themeButton,
} from './render/frame';
export { categoryStrip, metricsList, scoreBlock } from './render/score';
export { attributionBlock, blockingBlock, navTimingBlock } from './render/attribution';
export { actions, renderState } from './render/chrome-actions';

export function renderRun(
  run: PerfRun,
  opts: {
    showExport?: boolean;
    findingLimit?: number;
    scoreDelta?: number;
    showPopout?: boolean;
    refreshing?: boolean;
    /**
     * Pre-rendered CrUX field comparison, or '' when the opt-in is off. Passed in
     * rather than derived here so this module stays free of any network concept.
     */
    field?: string;
    /** Pre-rendered budget result. */
    budget?: string;
    /** Pre-rendered hint about how completely the page was observed. */
    notice?: string;
  } = {},
): string {
  return [
    header(run, opts.refreshing ?? false),
    contextChip(run),
    opts.showPopout ? reportLink() : '',
    opts.notice ?? '',
    tagStrip(run),
    loadingBanner(run),
    devBuildBanner(run),
    scoreBlock(run, opts.scoreDelta),
    opts.budget ?? '',
    categoryStrip(run.categories, run.categoryChecks),
    rootCauseBlock(run),
    findingsBlock(run, opts.findingLimit ?? 3),
    metricsList(run),
    attributionBlock(run),
    opts.field ?? '',
    blockingBlock(run),
    navTimingBlock(run.navTiming, run.navType === 'soft'),
    actions(run, opts.showExport ?? false),
    // The footer must track reality: with the CrUX opt-in on, "nothing leaves
    // your machine" is no longer true, and a stale reassurance is worse than none.
    opts.field
      ? `<div class="foot-note">local · CrUX field lookup enabled (origin only)</div>`
      : `<div class="foot-note">local-only · nothing leaves your machine</div>`,
  ].join('');
}

