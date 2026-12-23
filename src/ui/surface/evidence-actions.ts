import { runA11yScan } from '../../a11y/run';
import { scoreAccessibility } from '../../a11y/score';
import { buildFixPrompt, buildRunPrompt } from '../../ai/prompt';
import { clearFixes, getFixes, trackFix } from '../../fixcheck/store';
import { scanFrames } from '../../frames/scan';
import { throttleFailureMessage } from '../../history/reject-reason';
import { sendToRuntime } from '../../shared/messages';
import type { CategoryScore, PerfRun } from '../../shared/types';
import {
  a11yResults, aiPromptPreview, checksView, exportMenu, resourcesView,
} from '../overlays';
import { shell } from '../overlays/shell';
import { renderState } from '../render';
import type { ActionMap, Surface } from './types';
import { diagnosticsHtml } from './view';

const SCAN_ICON = '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="1.7" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M16 16l5 5" stroke-linecap="round"/></svg>';

/** The evidence behind a reading, and the ways to take it elsewhere. */
export function evidenceActions(s: Surface): ActionMap {
  const withRun = (use: (run: PerfRun) => void | Promise<void>) => (): void | Promise<void> => {
    if (s.state.run) return use(s.state.run);
  };
  return {
    ...diagnosticActions(s),
    checks: (el) => {
      const seo = el.dataset.category === 'seo';
      const checks = s.state.run?.categoryChecks[seo ? 'seo' : 'best-practices'];
      if (checks) s.show('checks', checksView(seo ? 'SEO (basic) checks' : 'Best Practices checks', checks));
    },
    resources: withRun((run) => s.show('resources', resourcesView(run, !!s.opts.getHeaderMap))),
    a11y: () => scanAccessibility(s),
    'a11y-highlight': async (el) => {
      const violation = s.state.a11yResult?.violations[Number(el.dataset.violation)];
      if (!violation) return;
      await s.highlight.show([...violation.targets], violation.help);
      s.exports.toast(true, `Highlighted ${violation.nodeCount} element(s)`);
    },
    export: () => s.show('export', exportMenu()),
    'export-md': withRun((run) => s.exports.markdown(run)),
    'export-json': withRun((run) => s.exports.json(run)),
    'export-csv': () => s.exports.csv(s.pageUrl(), s.state.run),
    'export-trace': withRun((run) => {
      if (s.state.snapshot) s.exports.trace(run, s.state.snapshot);
    }),
    'ai-fix': (el) => {
      const finding = s.state.run?.findings[Number(el.dataset.finding)];
      s.state.promptFinding = finding ? Number(el.dataset.finding) : null;
      if (s.state.run && finding) s.show('ai', aiPromptPreview(buildFixPrompt(s.state.run, finding)));
    },
    'ai-run': withRun((run) => {
      s.state.promptFinding = null;
      s.show('ai', aiPromptPreview(buildRunPrompt(run)));
    }),
    'ai-copy': async () => { await s.exports.copyPrompt(); await remember(s); },
    'ai-save': async () => { s.exports.savePrompt(); await remember(s); },
    'fix-clear': async () => {
      await clearFixes(s.pageUrl());
      s.state.fixes = [];
      s.render();
    },
  };
}

/** A prompt that left PerfLens is a fix in progress, so later readings check on it. */
async function remember(s: Surface): Promise<void> {
  const { run, promptFinding } = s.state;
  const finding = promptFinding === null ? undefined : run?.findings[promptFinding];
  if (!run || !finding) return;
  await trackFix(finding, run);
  s.state.fixes = await getFixes(run.url);
}

function diagnosticActions(s: Surface): ActionMap {
  const { state } = s;
  /** The panel shows this as a tab, the popup as an overlay. */
  function open(): void {
    if (s.opts.layout === 'panel') {
      state.tab = 'diagnostics';
      state.overlay = null;
      s.render();
    } else {
      s.show('diagnostics', shell('Diagnostics', diagnosticsHtml(state)));
    }
  }
  /** Someone who moved on while a check ran must not be pulled back to its result. */
  const showing = (): boolean =>
    (s.opts.layout === 'panel' ? !state.overlay && state.tab === 'diagnostics' : state.overlay === 'diagnostics');
  return {
    diagnostics: open,
    frames: async () => {
      try {
        state.frames = await scanFrames(state.tabId);
        state.diagnosticsNote = null;
      } catch {
        state.diagnosticsNote = 'The iframes could not be read. Reload the page and try again.';
      }
      if (showing()) open();
    },
    coverage: async () => {
      s.stopLive();
      s.show('coverage', renderState(SCAN_ICON, 'Measuring unused code…',
        'Reloading the page and recording which code runs. Chrome shows a debugging bar until it finishes.'));
      const res = await sendToRuntime({ type: 'PERFLENS_COVERAGE', tabId: state.tabId });
      const summary = res?.type === 'PERFLENS_COVERAGE_RESULT' ? res.summary : null;
      const reason = res?.type === 'PERFLENS_COVERAGE_RESULT' ? res.reason : undefined;
      state.coverage = summary;
      state.diagnosticsNote = summary ? null : throttleFailureMessage(reason);
      if (state.overlay !== 'coverage') return;
      state.overlay = null;
      await s.load();
      if (!state.overlay) open();
    },
  };
}

async function scanAccessibility(s: Surface): Promise<void> {
  const { state } = s;
  // axe needs a settled DOM, and scanning early would distort metrics still forming.
  if (state.run?.tags.includes('loading')) return;
  s.stopLive();
  s.show('a11y', renderState(SCAN_ICON, 'Scanning accessibility…',
    'Running axe-core on this page. This can affect INP, so this run is tagged.'));
  try {
    const result = await runA11yScan(state.tabId);
    const { category } = scoreAccessibility(result);
    state.a11yResult = result;
    state.accessibility = category;
    if (state.run) state.run = withAccessibility(state.run, category);
    if (state.overlay === 'a11y') s.show('a11y', a11yResults(result));
  } catch {
    if (state.overlay === 'a11y') s.back();
    s.exports.toast(false, 'The scan could not run on this page');
  }
}

function withAccessibility(run: PerfRun, score: CategoryScore): PerfRun {
  return {
    ...run,
    categories: run.categories.map((c) => (c.category === 'accessibility' ? score : c)),
    tags: run.tags.includes('a11y-scanned') ? run.tags : [...run.tags, 'a11y-scanned'],
  };
}
