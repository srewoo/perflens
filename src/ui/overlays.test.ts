// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import {
  checksView, compareView, historyView, a11yResults, resourcesView, settingsView, fieldConsent,
  coldRunSetup, driftNotice, experimentResult, fixStrip, journeyMarkdown, journeyView,
  readColdChoice, repeatResult,
} from './overlays';
import { buildRun } from '../scoring/build-run';
import { snapshot } from '../test/fixtures';
import type { PerfRun } from '../shared/types';

/**
 * Overlay rendering. These views are where PerfLens explains itself, so the
 * tests assert the *explanations* are present — not just that HTML came back.
 */

const run = (over: Parameters<typeof snapshot>[0] = {}, opts: { runType?: 'cold' | 'warm'; id?: string } = {}): PerfRun =>
  buildRun(snapshot(over), {
    id: opts.id ?? 'r1',
    timestamp: 1_700_000_000_000,
    ...(opts.runType ? { runType: opts.runType } : {}),
  });

describe('checksView', () => {
  it('lists every check and keeps unknown ones out of the pass count', () => {
    const html = checksView('Best Practices checks', run().categoryChecks['best-practices']);
    expect(html).toContain('Served over HTTPS');
    expect(html).toContain("can't be verified here");
    expect(html).toContain('Needs response headers');
  });
});

describe('compareView', () => {
  it('diffs two comparable runs and states why they are comparable', () => {
    const a = run({ lcp: 2.4 }, { runType: 'cold', id: 'a' });
    const b = run({ lcp: 3.6 }, { runType: 'cold', id: 'b' });
    const html = compareView(a, { ...b, timestamp: a.timestamp + 60_000 });
    expect(html).toContain('like-for-like');
    expect(html).toContain('PerfLens Score');
    expect(html).toContain('2.40');
    expect(html).toContain('3.60');
  });

  it('refuses to diff runs with different cache states, and says which', () => {
    const html = compareView(run({}, { runType: 'cold', id: 'a' }), run({}, { runType: 'warm', id: 'b' }));
    expect(html).toContain("aren't comparable");
    expect(html).toContain('Cold Run vs passive reading');
  });

  it('orders the columns oldest → newest whichever way the runs arrive', () => {
    const older = run({ lcp: 2.4 }, { runType: 'cold', id: 'a' });
    const newer: PerfRun = { ...run({ lcp: 3.6 }, { runType: 'cold', id: 'b' }), timestamp: older.timestamp + 5_000 };
    const forwards = compareView(older, newer);
    const backwards = compareView(newer, older);
    expect(forwards).toBe(backwards);
  });
});

describe('historyView', () => {
  it('offers a compare action and reports storage usage', () => {
    const html = historyView([run({}, { id: 'a' })], 12_345);
    expect(html).toContain('compare…');
    expect(html).toContain('of 8 MB used');
  });

  it('blocks staging against an incomparable run, with the reason', () => {
    const cold = run({}, { runType: 'cold', id: 'a' });
    const warm = run({}, { runType: 'warm', id: 'b' });
    const html = historyView([warm, cold], 100, { selected: cold.id });
    expect(html).toContain("can't compare");
    expect(html).toContain('Cold Run vs passive reading');
  });

  it('points at Cold Run when there is nothing stored yet', () => {
    expect(historyView([], 0)).toContain('Cold Run');
  });

  it('explains why nothing was stored instead of suggesting a Cold Run that cannot work', () => {
    const html = historyView([], 0, { rejectReason: 'Runs are not stored while the score is suppressed for a development build.' });
    expect(html).toContain('suppressed for a development build');
    expect(html).not.toContain('Run a Cold Run to capture');
  });

  describe('cohort summary', () => {
    /** Five runs of one page, scoring differently as a real session does. */
    const spread = (scores: readonly number[]): PerfRun[] =>
      scores.map((score, i) => ({
        ...run({}, { id: `r${i}` }),
        score,
        timestamp: 1_700_000_000_000 - i * 600_000,
      }));

    it('leads with the median and the interquartile spread', () => {
      const html = historyView(spread([80, 84, 81, 67, 62]), 100);
      expect(html).toContain('median of 5');
      expect(html).toContain('67–81');
    });

    it('warns when the runs disagree too much to quote one of them', () => {
      const html = historyView(spread([80, 84, 81, 67, 62]), 100);
      expect(html).toContain('These runs disagree by');
      expect(html).toContain('Quote the median');
    });

    it('stays quiet when the runs agree', () => {
      const html = historyView(spread([80, 81, 79, 80, 80]), 100);
      expect(html).toContain('median of 5');
      expect(html).not.toContain('These runs disagree by');
    });

    it('is absent below the minimum cohort size, rather than showing a median of two', () => {
      const html = historyView(spread([80, 62]), 100);
      expect(html).not.toContain('median of');
      expect(html).toContain('compare…'); // the rest of the view still renders
    });

    it('says the pool is single-condition, so nobody reads it as an all-runs average', () => {
      const html = historyView(spread([80, 81, 79]), 100);
      expect(html).toContain('passive reading · full load');
      expect(html).toContain('mixed conditions are never pooled');
    });

    it('draws a trend sparkline with an accessible label', () => {
      const html = historyView(spread([80, 81, 79]), 100);
      expect(html).toContain('Score trend across 3 runs, oldest to newest');
    });
  });
});

describe('settingsView — field data', () => {
  it('reports the privacy posture accurately when field data is off', () => {
    const html = settingsView('system', 0, 0, { consented: false, apiKey: null });
    expect(html).toContain('<b>Off.</b>');
    expect(html).toContain('makes no network requests at all in this configuration');
  });

  it('stops claiming zero network requests once field data is on', () => {
    // A stale reassurance is worse than none.
    const html = settingsView('system', 0, 0, { consented: true, apiKey: 'k' });
    expect(html).toContain('the only network request it makes');
    expect(html).not.toContain('no network requests at all');
  });

  it('distinguishes consented-but-no-key from off', () => {
    const html = settingsView('system', 0, 0, { consented: true, apiKey: null });
    expect(html).toContain('<b>Off.</b>');
    expect(html).toContain('you have consented but no key is stored');
  });

  it('offers to forget the key, not merely to switch off', () => {
    const html = settingsView('system', 0, 0, { consented: true, apiKey: 'k' });
    expect(html).toContain('Turn off and forget my key');
  });
});

describe('CrUX key setup steps', () => {
  it('appears on the Settings screen when field data is off', () => {
    // Settings is where the user goes looking, so the instructions have to be
    // there and not only one click further in.
    const html = settingsView('system', 0, 0, { consented: false, apiKey: null });
    expect(html).toContain('How to get a CrUX API key');
    expect(html).toContain('Create credentials');
  });

  it('is collapsed in Settings and expanded in the consent dialog', () => {
    // Collapsed in Settings so it does not bury the controls; expanded in the
    // dialog, where obtaining a key is the entire task.
    expect(settingsView('system', 0, 0, { consented: false, apiKey: null }))
      .toContain('<details class="steps-wrap">');
    expect(fieldConsent('https://acme.com')).toContain('<details class="steps-wrap" open>');
  });

  it('is not offered once field data is already on', () => {
    expect(settingsView('system', 0, 0, { consented: true, apiKey: 'k' }))
      .not.toContain('How to get a CrUX API key');
  });

  it('links to the exact console pages, not a search', () => {
    const html = fieldConsent('https://acme.com');
    expect(html).toContain('console.cloud.google.com/apis/library/chromeuxreport.googleapis.com');
    expect(html).toContain('console.cloud.google.com/apis/credentials');
    expect(html).toContain('developer.chrome.com/docs/crux/api');
  });

  it('opens every external link safely', () => {
    // PerfLens flags target="_blank" without noopener as a Best Practices
    // failure; its own UI has to hold to that.
    const html = fieldConsent('https://acme.com');
    const blanks = html.match(/target="_blank"/g) ?? [];
    const safe = html.match(/target="_blank" rel="noopener"/g) ?? [];
    expect(blanks.length).toBeGreaterThan(0);
    expect(safe.length).toBe(blanks.length);
  });

  it('says the key is free and restrictable', () => {
    const html = fieldConsent('https://acme.com');
    expect(html).toContain('free');
    expect(html).toContain('API restrictions');
  });
});

describe('fieldConsent', () => {
  it('names exactly what is sent and what is not', () => {
    const html = fieldConsent('https://internal.corp');
    expect(html).toContain('https://internal.corp');
    expect(html).toContain('scheme and host only');
    expect(html).toContain('Not the path, query or fragment');
  });

  it('warns that an internal hostname is itself disclosive', () => {
    const html = fieldConsent('https://internal.corp');
    expect(html).toContain('may identify');
    expect(html).toContain('unreleased project');
  });

  it('puts declining first and leaves it unstyled as the primary action', () => {
    const html = fieldConsent('https://acme.com');
    expect(html.indexOf("Don't send anything")).toBeLessThan(html.indexOf('Enable field data'));
    expect(html).toContain('class="btn ghost" data-action="back"');
  });

  it('says PerfLens ships no key of its own', () => {
    expect(fieldConsent('https://acme.com')).toContain('ships no key of its own');
  });
});

describe('a11yResults', () => {
  it('offers a highlight action for violations that have targets', () => {
    const html = a11yResults({
      violations: [
        { id: 'image-alt', impact: 'critical', help: 'Images need alt text', helpUrl: '#', nodeCount: 3, targets: ['img.hero'] },
        { id: 'region', impact: 'moderate', help: 'Use landmarks', helpUrl: '#', nodeCount: 1, targets: [] },
      ],
      passNodeCount: 100,
    });
    expect(html).toContain('data-action="a11y-highlight"');
    expect(html).toContain('data-violation="0"');
    // The violation with no targets gets no highlight button.
    expect(html).not.toContain('data-violation="1"');
  });
});

describe('resourcesView', () => {
  it('explains the missing header analysis in the popup, not just omits it', () => {
    const html = resourcesView(run(), false);
    expect(html).toContain('DevTools');
  });

  it('says header analysis is active in the panel', () => {
    expect(resourcesView(run(), true)).toContain('analysis is active');
  });
});

describe('the new Cold Run choices and results', () => {
  const root = (): HTMLElement => {
    const el = document.createElement('div');
    el.innerHTML = coldRunSetup({ current: 'none' });
    return el;
  };

  it('default to one ordinary run', () => {
    expect(readColdChoice(root())).toEqual({
      offline: false, machine: 1, network: 'full', runs: 1, phone: false, keep: false,
    });
  });

  it('read back the number of runs, the phone screen and trying the page', () => {
    const el = root();
    el.querySelector<HTMLInputElement>('[name="runs"][value="5"]')!.checked = true;
    el.querySelector<HTMLInputElement>('[name="phone"]')!.checked = true;
    el.querySelector<HTMLInputElement>('[name="keep"]')!.checked = true;
    expect(readColdChoice(el)).toMatchObject({ runs: 5, phone: true, keep: true });
  });

  it('show a repeat as a median with its range, and warn when the runs disagree', () => {
    const html = repeatResult({ runs: 5, spreads: {
      score: { median: 70, min: 55, max: 80, count: 5 }, LCP: { median: 2.5, min: 2.1, max: 3.4, count: 5 },
    } });
    expect(html).toContain('5 Cold Runs');
    expect(html).toContain('2.50s');
    expect(html).toContain('moved by 25 points');
  });

  it('show an experiment beside the estimate, escaping what the page supplied', () => {
    const html = experimentResult({
      title: 'Drop <b>x</b>', blocked: ['https://a.test/x.js'], runsEach: 2,
      estimate: { kind: 'time-ms', value: 1500 },
      rows: [{ measure: 'LCP', before: 3, after: 1, noise: 0.1, verdict: 'better' }],
    });
    expect(html).toContain('up to ~1.5s faster');
    expect(html).toContain('better');
    expect(html).not.toContain('<b>x</b>');
  });

  it('list journey steps and say which was slowest', () => {
    const step = { visitId: 'a', title: '', kind: 'load' as const, score: 80, inp: null, cls: 0, tbt: 10 };
    const journey = { active: false, startedAt: 1, steps: [
      { ...step, url: 'https://a.test/login', lcp: 1 },
      { ...step, visitId: 'b', url: 'https://a.test/report', lcp: 4, kind: 'route' as const },
    ] };
    expect(journeyView(journey, true)).toContain('Slowest step: <b>/report</b>');
    expect(journeyMarkdown(journey)).toContain('| /report (route) | 4.00s |');
    expect(journeyView(null, false)).toContain('Allow the site');
  });

  it('show drift and fix checks only when there is something to say', () => {
    expect(driftNotice(null) + fixStrip([])).toBe('');
    expect(driftNotice({ metric: 'LCP', now: 3.2, usual: 2.1, visits: 4 })).toContain('Slower than usual');
    const fix = { findingId: 'a', title: 'Compress images', at: 1, scoreThen: 60 };
    expect(fixStrip([{ fix, status: 'fixed' }])).toContain('✓ fixed');
  });
});
