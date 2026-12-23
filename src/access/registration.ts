import { debugNote } from '../shared/debug';
import { COLLECTOR_FILE, PROBE_FILE } from './collector';

/**
 * Keeps the start-of-page collector registered on exactly the sites the user has
 * granted. Runs in the service worker, because Chrome can close the popup that made
 * the request before the answer arrives.
 */

const IDS = ['perflens-collector', 'perflens-probe'];

let queue: Promise<void> = Promise.resolve();

/** Two permission events can land together, so registrations are applied in turn. */
export function syncRegistration(): Promise<void> {
  queue = queue.then(apply, apply);
  return queue;
}

async function apply(): Promise<void> {
  try {
    const { origins = [] } = await chrome.permissions.getAll();
    const matches = origins.filter((o) => /^(\*|https?):/.test(o));
    const existing = await chrome.scripting.getRegisteredContentScripts({ ids: IDS });
    if (existing.length > 0) {
      await chrome.scripting.unregisterContentScripts({ ids: existing.map((s) => s.id) });
    }
    if (matches.length === 0) return;
    await chrome.scripting.registerContentScripts([
      { id: IDS[0] as string, js: [COLLECTOR_FILE], matches, runAt: 'document_start' },
      { id: IDS[1] as string, js: [PROBE_FILE], matches, runAt: 'document_start', world: 'MAIN' },
    ]);
  } catch (error) {
    debugNote('collector registration failed', error);
  }
}

export function watchGrants(): void {
  const sync = (): void => void syncRegistration();
  chrome.permissions.onAdded.addListener(sync);
  chrome.permissions.onRemoved.addListener(sync);
  chrome.runtime.onInstalled.addListener(sync);
  chrome.runtime.onStartup.addListener(sync);
}
