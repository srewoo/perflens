import '../ui/theme.css';
import '../panel/panel.css';
import { mountSurface } from '../ui/surface';
import { initTheme } from '../ui/theme';
import { followTab } from './follow-tab';

/**
 * The full report in its own window: the same tabs as the DevTools panel, without
 * response headers. It exists because declaring a DevTools page makes Chrome warn
 * "Read and change all your data on all websites" at install, whatever that page does.
 */
const params = new URLSearchParams(location.search);
const tab = followTab(Number(params.get('tabId')), params.get('url') ?? '');

void initTheme();
mountSurface({
  root: document.getElementById('app') as HTMLElement,
  showExport: true,
  layout: 'panel',
  resolveTab: tab.resolve,
  onNavigated: tab.onNavigated,
});
