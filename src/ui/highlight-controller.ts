import { sendToTab } from '../shared/messages';

/**
 * On-page element highlighting.
 *
 * The surface asks the collector to outline an element — the LCP node, an element
 * that shifted, the targets of an accessibility violation — so a row in the panel
 * can be connected to the thing it describes. Kept apart from the surface
 * controller because it is pure messaging with no surface state, and because the
 * overlay must be torn down on `pagehide` whatever else is happening.
 */
export interface HighlightController {
  /** Outline the given selectors, labelled. A no-op with nothing to show. */
  readonly show: (selectors: readonly string[], label: string) => Promise<void>;
  readonly clear: () => Promise<void>;
}

export function createHighlightController(getTabId: () => number): HighlightController {
  async function show(selectors: readonly string[], label: string): Promise<void> {
    const tabId = getTabId();
    if (selectors.length === 0 || tabId < 0) return;
    // Errors are absorbed by sendToTab: the collector being gone is ordinary, and
    // a failed highlight is never worth interrupting the reading for.
    await sendToTab(tabId, { type: 'PERFLENS_HIGHLIGHT', selectors: [...selectors], label });
  }

  async function clear(): Promise<void> {
    const tabId = getTabId();
    if (tabId < 0) return;
    await sendToTab(tabId, { type: 'PERFLENS_HIGHLIGHT_CLEAR' });
  }

  return { show, clear };
}
