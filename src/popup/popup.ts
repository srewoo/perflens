import '../ui/theme.css';
import { mountSurface } from '../ui/surface';
import { initTheme } from '../ui/theme';

/**
 * Popup entry — the five-second verdict (PRD F11). Resolves the active tab and
 * hands everything else to the shared surface controller. No framework, so the
 * popup renders meaningful content in ≤300ms (NFR-3).
 *
 * Also runs standalone: the "open in a window" control loads this same page as
 * a resizable pop-out (?standalone=1&tabId=…), measuring the tab it was opened
 * from rather than the extension page itself.
 */
const app = document.getElementById('app') as HTMLElement;

const params = new URLSearchParams(location.search);
const standalone = params.get('standalone') === '1';
const paramTabId = params.get('tabId');
const paramUrl = params.get('url');
if (standalone) {
  document.body.classList.add('standalone');
  document.documentElement.classList.add('standalone');
}

function isRestricted(url: string | undefined): boolean {
  if (!url) return true;
  return (
    url.startsWith('chrome://') || url.startsWith('edge://') || url.startsWith('about:') ||
    url.startsWith('chrome-extension://') || url.startsWith('view-source:') ||
    url.startsWith('https://chromewebstore.google.com') ||
    url.startsWith('https://chrome.google.com/webstore')
  );
}

void initTheme();

mountSurface({
  root: app,
  showExport: true,
  showPopout: !standalone,
  resolveTab: async () => {
    if (standalone && paramTabId) {
      return {
        tabId: Number(paramTabId),
        url: paramUrl ?? '',
        restricted: isRestricted(paramUrl ?? undefined),
      };
    }
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || tab.id === undefined) return null;
    return { tabId: tab.id, url: tab.url ?? '', restricted: isRestricted(tab.url) };
  },
});
