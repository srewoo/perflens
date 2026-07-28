import type { HeaderFacts } from '../scoring/categories';
import type { HeaderInfo } from '../shared/messages';

/**
 * Response-header capture for the DevTools panel (PRD F4, §11). Uses
 * chrome.devtools.network.onRequestFinished — full HAR incl. response headers,
 * with NO webRequest permission and no <all_urls> cost. Keeps a per-URL map
 * (for the resource table and redirect-hop counts) and derives the aggregate
 * best-practices facts. Requests seen before the panel opened are missed.
 */
const byUrl = new Map<string, HeaderInfo>();
/** Redirect target → source, so a chain can be walked back to its origin. */
const redirectedFrom = new Map<string, string>();

export function startHeaderCapture(): void {
  chrome.devtools.network.onRequestFinished.addListener((req) => {
    const headers = req.response.headers ?? [];
    const url = req.request?.url;
    if (!url) return;

    const status = req.response.status ?? null;
    const location = headerValue(headers, 'location');
    if (status !== null && status >= 300 && status < 400 && location) {
      try {
        redirectedFrom.set(new URL(location, url).href, url);
      } catch {
        /* unparseable Location — ignore this hop */
      }
    }

    byUrl.set(url, {
      compression: headerValue(headers, 'content-encoding'),
      cacheControl: headerValue(headers, 'cache-control'),
      status,
      mime: req.response.content?.mimeType ?? null,
      redirectHops: 0, // resolved in headerMap(), once the whole chain is known
    });
  });
}

/** Per-request header facts keyed by URL, as a plain serialisable object. */
export function headerMap(): Record<string, HeaderInfo> {
  const out: Record<string, HeaderInfo> = {};
  for (const [url, info] of byUrl) {
    out[url] = { ...info, redirectHops: hopsTo(url) };
  }
  return out;
}

/** Walk the redirect chain backwards, guarding against loops. */
function hopsTo(url: string): number {
  let hops = 0;
  let cursor = url;
  const seen = new Set<string>([url]);
  for (;;) {
    const from = redirectedFrom.get(cursor);
    if (!from || seen.has(from)) return hops;
    seen.add(from);
    cursor = from;
    hops += 1;
  }
}

/** Aggregate facts for the best-practices checks; undefined until we see enough. */
export function collectHeaderFacts(): HeaderFacts | undefined {
  let anyText = false;
  let anyStatic = false;
  let compression = false;
  let cache = false;
  for (const [url, info] of byUrl) {
    const type = info.mime ?? '';
    const isText = /javascript|css|html|json|svg|xml|font/.test(type) || /\.(js|css|json|svg)(\?|$)/.test(url);
    const isStatic = /javascript|css|font|image/.test(type) || /\.(js|css|woff2?|png|jpe?g|webp|avif)(\?|$)/.test(url);
    if (isText) {
      anyText = true;
      if (info.compression && /gzip|br|deflate|zstd/.test(info.compression)) compression = true;
    }
    if (isStatic) {
      anyStatic = true;
      if (info.cacheControl && /max-age|immutable/.test(info.cacheControl)) cache = true;
    }
  }
  if (!anyText && !anyStatic) return undefined;
  return { compressionPresent: compression, cacheHeadersPresent: cache };
}

function headerValue(
  headers: chrome.devtools.network.HAREntry['response']['headers'],
  name: string,
): string | null {
  const h = headers.find((x) => x.name.toLowerCase() === name);
  return h ? h.value : null;
}
