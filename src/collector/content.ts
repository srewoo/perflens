import { Collector } from './observers';
import { clearHighlight, highlight } from './highlight';
import { GET_SNAPSHOT, type Request, type Response } from '../shared/messages';

/**
 * Content-script entry, injected at document_start on every http(s) page.
 * Its only job is to keep a Collector alive, answer snapshot requests from the
 * popup / panel, and highlight nodes on request. All heavy analysis happens in
 * the requesting surface.
 */
const collector = new Collector();

chrome.runtime.onMessage.addListener(
  (msg: Request, _sender, sendResponse: (r: Response) => void): boolean => {
    switch (msg?.type) {
      case GET_SNAPSHOT.type:
        sendResponse({ type: 'PERFLENS_SNAPSHOT', snapshot: collector.snapshot() });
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
