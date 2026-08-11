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
    return 'Warm reads are stored once you interact with the page (so INP is real). A Cold Run is stored immediately.';
  }
  return null; // a duplicate passive read — nothing worth explaining
}

/**
 * Why a throttled Cold Run could not be set up.
 *
 * Each case needs different words: "DevTools is already attached" is a normal
 * thing for a developer to be doing, not a fault. Every message ends by saying
 * nothing was measured, because PerfLens refuses to fall back to an un-throttled
 * run rather than put an unthrottled number under a throttled label.
 */
export function throttleFailureMessage(reason?: string): string {
  if (reason === 'devtools-open') {
    return 'Chrome allows one debugger per tab, and DevTools is already attached to this one. Close DevTools (or use the popup on a tab without it open) and try again — nothing was measured.';
  }
  if (reason === 'no-permission') {
    return 'Chrome has not granted the debugger permission to this build, so throttling could not be applied. Reload the extension at chrome://extensions and accept the permission prompt. Nothing was measured.';
  }
  return 'Throttling could not be set up on this tab, so nothing was measured — an un-throttled run would not have been what you asked for.';
}
