/**
 * Full-surface sub-views (overlays) for the popup/panel.
 *
 * Barrel over `overlays/`: `shell` (the shared frame), `cold-run`
 * (setup and the offline check), `site-data` (clearing), `history-overlays` (history, compare, summary), `detail-overlays`
 * (a11y, checks, resources, export) and `field-overlays` (settings, CrUX consent).
 * Split by subject rather than by size, so each file is one screenful of one topic.
 */

export { coldRunSetup, offlineResult, readColdChoice } from './overlays/cold-run';
export { clearConfirm, clearAllConfirm } from './overlays/site-data';
export {
  exportMenu, aiPromptPreview, a11yResults, checksView, resourcesView,
} from './overlays/detail-overlays';
export { historyView, summaryBlock, compareView } from './overlays/history-overlays';
export { cruxKeySteps, fieldConsent, settingsView } from './overlays/field-overlays';
export { experimentResult, interactView, labFailed, labProgress, repeatResult } from './overlays/lab';
export { journeyMarkdown, journeyView } from './overlays/journey';
export { driftNotice, fixStrip } from './overlays/notices';
export { shortUrl } from './format';
