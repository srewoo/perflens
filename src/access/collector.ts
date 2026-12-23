import { debugNote } from '../shared/debug';
import { sendToTab } from '../shared/messages';

export const COLLECTOR_FILE = 'collector.js';
export const PROBE_FILE = 'env-probe.js';

/**
 * Buffered performance entries reach a new observer in a later task, so a reading
 * taken straight after injection would find the page empty.
 */
const BUFFER_FLUSH_MS = 120;

/**
 * Put the collector into a tab. The browser refuses this when PerfLens has neither
 * host access nor an `activeTab` grant, which is an ordinary answer and not an error.
 */
export async function injectCollector(tabId: number): Promise<boolean> {
  try {
    await chrome.scripting.executeScript({
      target: { tabId }, files: [COLLECTOR_FILE], injectImmediately: true,
    });
    await chrome.scripting.executeScript({
      target: { tabId }, files: [PROBE_FILE], world: 'MAIN', injectImmediately: true,
    });
    return true;
  } catch (error) {
    debugNote('collector not injected', error);
    return false;
  }
}

/** Make sure a collector is answering on this tab. False means there is no access. */
export async function ensureCollector(tabId: number): Promise<boolean> {
  if ((await sendToTab(tabId, { type: 'PERFLENS_PING' }))?.type === 'PERFLENS_OK') return true;
  if (!(await injectCollector(tabId))) return false;
  await new Promise((resolve) => setTimeout(resolve, BUFFER_FLUSH_MS));
  return true;
}
