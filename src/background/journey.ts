import { ensureCollector, injectCollector } from '../access/collector';
import { buildRun } from '../scoring/build-run';
import { withStep, type Journey } from '../shared/journey';
import { readSnapshot } from './cold-run';

/**
 * Journey recording: every view the tab shows between Start and Stop, read once a second
 * so the last reading of each view is kept. Nothing reloads and nothing is slowed.
 */

const PREFIX = 'perflens:journey:';
const POLL_MS = 1000;
/** A recording nobody stopped ends by itself. */
const MAX_MS = 10 * 60_000;

export async function getJourney(tabId: number): Promise<Journey | null> {
  const key = PREFIX + tabId;
  return ((await chrome.storage.session.get(key))[key] as Journey | undefined) ?? null;
}

const save = (tabId: number, journey: Journey): Promise<void> =>
  chrome.storage.session.set({ [PREFIX + tabId]: journey });

export async function startJourney(tabId: number): Promise<Journey> {
  await ensureCollector(tabId);
  const journey: Journey = { active: true, startedAt: Date.now(), steps: [] };
  await save(tabId, journey);
  // The page the user starts on is the first step, however soon they move on.
  await readStep(tabId);
  void record(tabId, journey.startedAt);
  return (await getJourney(tabId)) ?? journey;
}

export async function stopJourney(tabId: number): Promise<Journey | null> {
  await readStep(tabId);
  const journey = await getJourney(tabId);
  if (journey?.active) await save(tabId, { ...journey, active: false });
  return getJourney(tabId);
}

export function forgetJourney(tabId: number): Promise<void> {
  return chrome.storage.session.remove(PREFIX + tabId);
}

async function record(tabId: number, startedAt: number): Promise<void> {
  while (Date.now() - startedAt < MAX_MS) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    if (!(await readStep(tabId, startedAt))) return;
  }
  await stopJourney(tabId);
}

/** False once this recording has ended or been replaced. */
async function readStep(tabId: number, startedAt?: number): Promise<boolean> {
  const journey = await getJourney(tabId);
  if (!journey?.active || (startedAt !== undefined && journey.startedAt !== startedAt)) return false;
  const snapshot = await readSnapshot(tabId);
  if (!snapshot) {
    // A new page without standing access has no collector until it is put there.
    await injectCollector(tabId);
    return true;
  }
  const run = buildRun(snapshot, { id: snapshot.visitId, timestamp: Date.now(), forced: true });
  await save(tabId, withStep(journey, run));
  return true;
}
