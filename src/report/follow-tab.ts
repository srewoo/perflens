import { isRestricted } from '../shared/restricted';

/** Long enough for the page's own late work to be in the first reading. */
const NAVIGATION_SETTLE_MS = 300;

export interface FollowedTab {
  readonly resolve: () => Promise<{ tabId: number; url: string; restricted: boolean } | null>;
  readonly onNavigated: (listener: () => void) => void;
}

/**
 * One tab, watched from another window. Chrome hides a tab's URL once it moves to a
 * site PerfLens has no access to. The address it was opened with is then wrong, so it
 * is dropped: better to say "this site" than to ask for access to the previous one.
 */
export function followTab(tabId: number, openedAt: string): FollowedTab {
  let moved = false;
  return {
    resolve: async () => {
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (!tab) return null;
      const url = tab.url ?? (moved ? '' : openedAt);
      return { tabId, url, restricted: url !== '' && isRestricted(url) };
    },
    onNavigated: (listener) => chrome.tabs.onUpdated.addListener((id, change) => {
      if (id !== tabId) return;
      if (change.status === 'loading') moved = true;
      if (change.status === 'complete') setTimeout(listener, NAVIGATION_SETTLE_MS);
    }),
  };
}
