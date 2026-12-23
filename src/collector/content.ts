import { Collector } from './observers';
import { clearHighlight, highlight } from './highlight';
import { GET_SNAPSHOT, type Request, type Response } from '../shared/messages';

/**
 * Content-script entry. Runs at document_start on sites the user has granted, and is
 * injected on demand everywhere else. Its only job is to keep a Collector alive,
 * answer snapshot requests, and highlight nodes; analysis happens in the surface.
 *
 * Built as one self-contained script (`scripts/build-content.mjs`) so it can be
 * injected with `chrome.scripting` and needs nothing web-accessible.
 */
declare global {
  interface Window { __perflensAlive?: () => boolean }
}

/**
 * Two surfaces opening at once can both inject, and a second collector would answer
 * twice. One left behind by an updated or reloaded extension can no longer answer at
 * all, so it must not block its replacement.
 */
if (!window.__perflensAlive?.()) {
  window.__perflensAlive = () => typeof chrome.runtime?.id === 'string';
  start();
}

function start(): void {
  const collector = new Collector();

  chrome.runtime.onMessage.addListener(
    (msg: Request, _sender, sendResponse: (r: Response) => void): boolean => {
      switch (msg?.type) {
        case GET_SNAPSHOT.type:
          sendResponse({ type: 'PERFLENS_SNAPSHOT', snapshot: collector.snapshot() });
          return false;
        case 'PERFLENS_PING':
          sendResponse({ type: 'PERFLENS_OK' });
          return false;
        case 'PERFLENS_HIGHLIGHT':
          highlight(msg.selectors, msg.label);
          sendResponse({ type: 'PERFLENS_OK' });
          return false;
        case 'PERFLENS_HIGHLIGHT_CLEAR':
          clearHighlight();
          sendResponse({ type: 'PERFLENS_OK' });
          return false;
        default:
          return false; // synchronous response
      }
    },
  );

  // Never leave an overlay behind if the page goes away mid-highlight.
  window.addEventListener('pagehide', clearHighlight);
}
