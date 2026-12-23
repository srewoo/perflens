import type { CollectorSnapshot, HeaderInfo } from '../shared/messages';
import type { PerfRun } from '../shared/types';
import { esc } from './format';
import { historyTab } from './panel/history-tab';
import { metricRail } from './panel/rail';
import { longTasksTab, resourcesTab } from './panel/tables';
import { NO_FILTER, waterfallTab, type WaterfallFilter } from './panel/waterfall';
import {
  scoreBlock, categoryStrip, contextChip, actions, tagStrip, navTimingBlock, blockingBlock,
  attributionBlock, devBuildBanner, loadingBanner,
  themeButton, settingsButton,
} from './render';
import { rootCauseBlock, findingsBlock } from './findings-view';

/**
 * The depth surface (PRD F11), in the report window and the DevTools panel: tabs under a metric rail. Shares the data
 * model and render building blocks with the popup (R-U1).
 */
export type PanelTab =
  | 'overview' | 'waterfall' | 'resources' | 'findings' | 'longtasks' | 'diagnostics' | 'history';

export interface PanelParams {
  readonly run: PerfRun;
  readonly snapshot: CollectorSnapshot;
  readonly headers: Readonly<Record<string, HeaderInfo>>;
  readonly history: readonly PerfRun[];
  readonly activeTab: PanelTab;
  readonly showExport: boolean;
  readonly scoreDelta?: number;
  /** A manual re-read is in flight — spin the refresh icon so it reads as live. */
  readonly refreshing?: boolean;
  /** Pre-rendered CrUX field comparison, or '' when the opt-in is off. */
  readonly field?: string;
  /** Pre-rendered budget result. */
  readonly budget?: string;
  /** Pre-rendered hint about how completely the page was observed. */
  readonly notice?: string;
  readonly filter?: WaterfallFilter;
  /** Pre-rendered Diagnostics tab. */
  readonly diagnostics?: string;
}

const TABS: readonly { id: PanelTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'waterfall', label: 'Waterfall' },
  { id: 'resources', label: 'Resources' },
  { id: 'findings', label: 'Findings' },
  { id: 'longtasks', label: 'Long tasks' },
  { id: 'diagnostics', label: 'Diagnostics' },
  { id: 'history', label: 'History' },
];

export function renderPanel(p: PanelParams): string {
  return `<div class="panel-root">
    ${panelHeader(p.run, p.refreshing ?? false)}
    ${contextChip(p.run)}
    ${p.notice ?? ''}
    ${tagStrip(p.run)}
    ${loadingBanner(p.run)}
    ${devBuildBanner(p.run)}
    ${metricRail(p.run, p.history)}
    ${tabNav(p)}
    <div class="tab-body">${tabBody(p)}</div>
  </div>`;
}

function panelHeader(run: PerfRun, refreshing: boolean): string {
  return `<div class="surf-head">
    <span class="mark" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none"><circle cx="10" cy="10" r="6.2" stroke="var(--accent)" stroke-width="1.9"/><path d="M14.6 14.6 L20 20" stroke="var(--accent)" stroke-width="1.9" stroke-linecap="round"/></svg></span>
    <div class="site"><div class="t">${esc(run.title || 'Untitled')}</div><div class="u">${esc(run.url)}</div></div>
    ${themeButton()}
    ${settingsButton()}
    <button class="icobtn${refreshing ? ' spin' : ''}" data-action="refresh" aria-label="Re-read" title="Re-read now (PerfLens also re-reads every second while this is open)"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 12a8 8 0 0 1 13.7-5.7L20 8" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 4v4h-4" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 12a8 8 0 0 1-13.7 5.7L4 16" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 20v-4h4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
  </div>`;
}

function tabNav({ activeTab: active, snapshot: snap, run }: PanelParams): string {
  const counts: Partial<Record<PanelTab, number>> = {
    resources: snap.resources.length,
    longtasks: snap.longTasks.length,
    ...(run.errors && run.errors.length > 0 ? { diagnostics: run.errors.length } : {}),
  };
  return `<div class="devtabs" role="tablist">${TABS.map((t) => {
    const n = counts[t.id];
    return `<button class="devtab${t.id === active ? ' on' : ''}" role="tab" aria-selected="${t.id === active}" data-action="tab" data-tab="${t.id}">${t.label}${
      n !== undefined ? ` <span class="tabn">${n}</span>` : ''
    }</button>`;
  }).join('')}</div>`;
}

function tabBody(p: PanelParams): string {
  switch (p.activeTab) {
    case 'overview': return overviewTab(p);
    case 'waterfall': return waterfallTab(p.run, p.snapshot, p.filter ?? NO_FILTER);
    case 'diagnostics': return p.diagnostics ?? '';
    case 'resources': return resourcesTab(p.snapshot, p.headers);
    case 'findings': return findingsBlock(p.run, 999);
    case 'history': return historyTab(p.history);
    case 'longtasks': return longTasksTab(p.snapshot);
  }
}

function overviewTab(p: PanelParams): string {
  return [
    scoreBlock(p.run, p.scoreDelta),
    p.budget ?? '',
    categoryStrip(p.run.categories, p.run.categoryChecks),
    rootCauseBlock(p.run),
    findingsBlock(p.run, 3),
    attributionBlock(p.run),
    p.field ?? '',
    blockingBlock(p.run),
    navTimingBlock(p.run.navTiming, p.run.navType === 'soft'),
    actions(p.run, p.showExport),
  ].join('');
}
