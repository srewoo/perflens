import { watchGrants } from '../access/registration';
import type { Request, Response } from '../shared/messages';
import { abandon, forgetTab, getColdState, onTabStatus, startColdRun } from './cold-run';
import { measureCoverage } from './coverage-run';
import { checkOffline } from './offline-check';
import { clearSiteData } from './site-data';
import { clearThrottling } from './throttle';

/**
 * MV3 service worker: event wiring only. It holds no state, because Chrome may stop
 * it at any time.
 */

watchGrants();

// Content scripts share a process with the page and never need what is stored here,
// which includes the user's own CrUX key.
void chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

chrome.tabs.onUpdated.addListener((tabId, info) => void onTabStatus(tabId, info.status));

// Fires for PerfLens's own detach too, by which time the run is already closed.
chrome.debugger?.onDetach.addListener((source) => {
  if (source.tabId !== undefined) void abandon(source.tabId, true);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void clearThrottling(tabId);
  void forgetTab(tabId);
});

chrome.runtime.onMessage.addListener(
  (msg: Request, sender, sendResponse: (r: Response) => void): boolean => {
    // Every request here clears data, reloads a tab or attaches the debugger, and only
    // PerfLens's own pages send them. A content script shares its process with the page.
    if (!isOwnPage(sender)) return false;
    const reply = handle(msg);
    if (!reply) return false;
    void reply.then(sendResponse);
    return true;
  },
);

function isOwnPage(sender: chrome.runtime.MessageSender): boolean {
  return sender.id === chrome.runtime.id && (sender.url ?? '').startsWith(chrome.runtime.getURL(''));
}

function handle(msg: Request): Promise<Response> | null {
  switch (msg.type) {
    case 'PERFLENS_CLEAR':
      return clearSiteData(msg.origin).then((result) => ({ type: 'PERFLENS_CLEARED', result }));
    case 'PERFLENS_COLD_RUN':
      return startColdRun(msg.tabId, msg.throttle ?? 'none', msg.label)
        .then((result) => ({ type: 'PERFLENS_COLD_STARTED', ...result }));
    case 'PERFLENS_COLD_STATE':
      return getColdState(msg.tabId).then((cold) => ({ type: 'PERFLENS_COLD_FLAG', cold }));
    case 'PERFLENS_COVERAGE':
      return measureCoverage(msg.tabId)
        .then((outcome) => ({ type: 'PERFLENS_COVERAGE_RESULT', ...outcome }));
    case 'PERFLENS_OFFLINE':
      return checkOffline(msg.tabId)
        .then((outcome) => ({ type: 'PERFLENS_OFFLINE_RESULT', ...outcome }));
    default:
      return null;
  }
}
