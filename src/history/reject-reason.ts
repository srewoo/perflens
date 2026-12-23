import type { PerfRun } from '../shared/types';

/**
 * Plain-language reason the history policy turned a run away.
 *
 * The mirror of `shouldStore` in policy.ts, in words. Without it an unstorable
 * page (a dev build, a page still loading) shows an empty History whose only
 * advice is "take a Cold Run" — which on those pages can never work, so the user
 * takes one, nothing appears, and the feature looks broken rather than principled.
 *
 * Lives beside the policy rather than in the controller so the two are read
 * together: a new reason to refuse a write needs a new sentence here.
 */
export function rejectReason(run: PerfRun): string | null {
  if (run.score === null) {
    return run.environment.build === 'development'
      ? 'Runs are not stored while the score is suppressed for a development build. Use “Score anyway” on the dev-build banner, then re-read.'
      : 'This run has no score, so there is nothing comparable to store.';
  }
  if (run.tags.includes('loading')) {
    return 'The page had not finished loading, and PerfLens never stores a reading taken before load.';
  }
  if (run.provisional && run.runType === 'warm') {
    return 'A passive reading is stored once you interact with the page, so that INP is real. A Cold Run is stored as soon as it finishes.';
  }
  return null; // a duplicate passive read — nothing worth explaining
}

/**
 * Why a slowed-down Cold Run, an offline check or a coverage pass could not start.
 *
 * Each case needs different words: "DevTools is already attached" is a normal
 * thing for a developer to be doing, not a fault. Every message ends by saying
 * nothing was measured, because PerfLens refuses to fall back to an un-throttled
 * run rather than put an unthrottled number under a throttled label.
 */
export function throttleFailureMessage(reason?: string): string {
  if (reason === 'devtools-open') {
    return 'DevTools or another debugger is already attached to this tab. Close it and try again. Nothing was measured.';
  }
  if (reason === 'no-permission') {
    return 'Chrome has not given PerfLens the debugger permission this needs. Your organisation may block it. Nothing was measured.';
  }
  return 'Chrome would not let PerfLens control this tab, so nothing was measured. Reload the page and try again.';
}
