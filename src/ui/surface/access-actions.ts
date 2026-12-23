import { requestAccess, requestBrowsingData, revokeAccess, type GrantScope } from '../../access/grants';
import { sendToRuntime } from '../../shared/messages';
import { clearConfirm } from '../overlays';
import { accessScreen } from '../overlays/access';
import type { ActionMap, Surface } from './types';
import { tabHost } from './view';

/** Actions that ask the browser for something: site access and clearing site data. */
export function accessActions(s: Surface): ActionMap {
  const url = (): string => s.state.url || s.pageUrl();

  async function grant(scope: GrantScope): Promise<void> {
    // Nothing may be awaited before this: Chrome accepts it only from the click itself.
    const granted = await requestAccess(url(), scope);
    if (granted) return leaveAnd(s.load);
    if (s.state.run) s.exports.toast(false, 'Access was not granted');
    else s.show('access', accessScreen(tabHost(s.state), true));
  }

  async function revoke(scope: GrantScope): Promise<void> {
    await revokeAccess(url(), scope);
    await leaveAnd(s.load);
    s.exports.toast(true, 'PerfLens will only read this page when you ask');
  }

  async function leaveAnd(next: () => Promise<void>): Promise<void> {
    s.state.overlay = null;
    await next();
  }

  async function clearSiteData(): Promise<void> {
    if (!(await requestBrowsingData())) {
      s.show('clear', clearConfirm(s.state.origin, undefined,
        'Chrome did not grant permission to clear browsing data, so nothing was removed.'));
      return;
    }
    const res = await sendToRuntime({ type: 'PERFLENS_CLEAR', origin: s.state.origin });
    if (res?.type === 'PERFLENS_CLEARED') s.show('clear', clearConfirm(s.state.origin, res.result));
  }

  return {
    'grant-site': () => grant('site'),
    'grant-all': () => grant('all'),
    'revoke-site': () => revoke('site'),
    'revoke-all': () => revoke('all'),
    reload: async () => {
      await chrome.tabs.reload(s.state.tabId);
      setTimeout(() => void s.load(), 1500);
    },
    clear: () => s.show('clear', clearConfirm(s.state.origin)),
    'clear-confirm': clearSiteData,
  };
}
