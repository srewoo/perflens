import '../ui/theme.css';
import './panel.css';
import { isRestricted } from '../shared/restricted';
import { mountSurface } from '../ui/surface';
import { initTheme } from '../ui/theme';
import { startHeaderCapture, collectHeaderFacts, headerMap, resetHeaders } from './network';

/**
 * DevTools panel entry: the tabbed depth surface, sharing its collector, data model and
 * actions with the popup.
 */
const app = document.getElementById('app') as HTMLElement;
const tabId = chrome.devtools.inspectedWindow.tabId;

/** Long enough for a registered collector to start on the new page. */
const NAVIGATION_SETTLE_MS = 300;

startHeaderCapture();
void initTheme();

/**
 * Asked of the inspected page, because `chrome.tabs` hides the URL until the user has
 * granted access to the site, which is exactly when the panel has to name it.
 */
function currentUrl(): Promise<string> {
  return new Promise((resolve) => {
    chrome.devtools.inspectedWindow.eval('location.href', (url: unknown) =>
      resolve(typeof url === 'string' ? url : ''));
  });
}

mountSurface({
  root: app,
  showExport: true,
  layout: 'panel',
  resolveTab: async () => {
    const url = await currentUrl();
    return { tabId, url, restricted: isRestricted(url) };
  },
  getHeaders: async () => collectHeaderFacts(),
  getHeaderMap: () => headerMap(),
  onNavigated: (listener) => chrome.devtools.network.onNavigated.addListener((url) => {
    resetHeaders(url);
    setTimeout(listener, NAVIGATION_SETTLE_MS);
  }),
});
