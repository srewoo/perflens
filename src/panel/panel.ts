import '../ui/theme.css';
import './panel.css';
import { mountSurface } from '../ui/surface';
import { initTheme } from '../ui/theme';
import { startHeaderCapture, collectHeaderFacts, headerMap } from './network';

/**
 * DevTools panel entry (PRD F11). Renders the tabbed depth surface — Overview,
 * Resources (per-request table + response headers), Findings, History, Long
 * tasks — sharing the collector, data model, and actions with the popup (R-U1).
 */
const app = document.getElementById('app') as HTMLElement;
const tabId = chrome.devtools.inspectedWindow.tabId;

startHeaderCapture();
void initTheme();

async function currentUrl(): Promise<string> {
  try {
    const tab = await chrome.tabs.get(tabId);
    return tab.url ?? '';
  } catch {
    return '';
  }
}

mountSurface({
  root: app,
  showExport: true,
  layout: 'panel',
  resolveTab: async () => {
    const url = await currentUrl();
    const restricted = !url || url.startsWith('chrome://') || url.startsWith('about:');
    return { tabId, url, restricted };
  },
  getHeaders: async () => collectHeaderFacts(),
  getHeaderMap: () => headerMap(),
});
