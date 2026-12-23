import { sitePattern } from '../access/grants';
import { saveRun } from '../history/store';
import { buildRun } from '../scoring/build-run';
import { describeDrift, detectDrift } from '../watch/drift';
import { watchEnabled } from '../watch/settings';
import { getColdState, readSnapshot } from './cold-run';
import { getJourney } from './journey';
import { getJob } from './lab';

/** Time after `load` before a visit is read, so its paints and blocking time are final. */
const SETTLE_MS = 3500;

/**
 * Save a reading of a visit to an allowed site and flag the toolbar icon when the page is
 * slower than it usually is. Only pages the collector already runs on are read.
 */
export async function watchVisit(tabId: number, url: string | undefined): Promise<void> {
  const pattern = url ? sitePattern(url) : null;
  if (!pattern || !(await watchEnabled())) return;
  if (!(await chrome.permissions.contains({ origins: [pattern] }))) return;
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  if (await busy(tabId)) return;
  const snapshot = await readSnapshot(tabId);
  if (!snapshot?.loaded || snapshot.softNav || snapshot.backgrounded) return;
  const run = buildRun(snapshot, { id: snapshot.visitId, timestamp: Date.now() });
  const { runs } = await saveRun(run);
  const drift = detectDrift(run, runs);
  if (!drift) return;
  await chrome.action.setBadgeBackgroundColor({ tabId, color: '#C2410C' });
  await chrome.action.setBadgeText({ tabId, text: '!' });
  await chrome.action.setTitle({ tabId, title: `PerfLens — ${describeDrift(drift)}` });
}

/** A reload PerfLens made itself is not a visit. */
async function busy(tabId: number): Promise<boolean> {
  const [cold, job, journey] = await Promise.all([getColdState(tabId), getJob(tabId), getJourney(tabId)]);
  return (!!cold && cold.phase !== 'done') || job?.phase === 'running' || journey?.active === true;
}
