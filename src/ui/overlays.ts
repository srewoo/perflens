/**
 * Full-surface sub-views (overlays) for the popup/panel.
 *
 * Barrel over `overlays/`: `shell` (the shared frame), `site-data` (clear + cold
 * run), `history-overlays` (history, compare, summary), `detail-overlays`
 * (a11y, checks, resources, export) and `field-overlays` (settings, CrUX consent).
 * Split by subject rather than by size, so each file is one screenful of one topic.
 */

export { clearConfirm, clearAllConfirm, coldRunSetup } from './overlays/site-data';
export {
  exportMenu, aiPromptPreview, a11yResults, checksView, resourcesView,
} from './overlays/detail-overlays';
export { historyView, summaryBlock, compareView } from './overlays/history-overlays';
export { cruxKeySteps, fieldConsent, settingsView } from './overlays/field-overlays';
export { shortUrl } from './format';
