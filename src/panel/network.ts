import { createHeaderLog } from '../network/header-log';

/**
 * Response-header capture for the DevTools panel. Uses the DevTools network log, so it
 * needs no `webRequest` permission. Requests made before the panel opened are missed.
 */
const log = createHeaderLog();

export function startHeaderCapture(): void {
  chrome.devtools.network.onRequestFinished.addListener((req) => {
    const url = req.request?.url;
    if (!url) return;
    log.record({
      url,
      status: req.response.status ?? null,
      mime: req.response.content?.mimeType ?? null,
      headers: req.response.headers ?? [],
    });
  });
}

/** Forget the previous page, so its headers are not credited to the new one. */
export const resetHeaders = log.reset;
export const headerMap = log.map;
export const collectHeaderFacts = log.facts;
