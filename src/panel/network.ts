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

/**
 * Security headers from the **main document** response only.
 *
 * These are document-scoped by definition: an HSTS or X-Frame-Options header on a
 * cached image says nothing about whether the page is protected, and folding
 * subresources in would let one well-configured CDN asset mark the whole page as
 * passing. Only the first non-redirect HTML response counts — that is the
 * navigation.
 */
interface SecurityHeaders {
  readonly hsts: boolean;
  readonly noSniff: boolean;
  readonly frameProtection: boolean;
  readonly referrerPolicy: boolean;
  readonly csp: boolean;
  readonly cspUnsafe: boolean;
  readonly cookiesHardened: boolean;
  readonly versionLeak: boolean;
  readonly noStore: boolean;
}
let documentSecurity: SecurityHeaders | null = null;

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

    const mime = req.response.content?.mimeType ?? null;
    const isRedirect = status !== null && status >= 300 && status < 400;
    if (!documentSecurity && !isRedirect && mime !== null && mime.includes('html')) {
      const csp = headerValue(headers, 'content-security-policy');
      const cache = (headerValue(headers, 'cache-control') ?? '').toLowerCase();
      documentSecurity = {
        hsts: headerValue(headers, 'strict-transport-security') !== null,
        noSniff: (headerValue(headers, 'x-content-type-options') ?? '')
          .toLowerCase()
          .includes('nosniff'),
        // Either mechanism is a real defence, and CSP's is the modern one.
        frameProtection:
          headerValue(headers, 'x-frame-options') !== null ||
          (csp ?? '').includes('frame-ancestors'),
        referrerPolicy: headerValue(headers, 'referrer-policy') !== null,
        csp: csp !== null,
        // A CSP that permits unsafe-inline gives up most of what it was added for,
        // which is worth distinguishing from having no CSP at all.
        cspUnsafe: /unsafe-inline|unsafe-eval/i.test(csp ?? ''),
        cookiesHardened: cookiesHardened(headers),
        versionLeak: leaksVersion(headers),
        // `no-store` on the document disables the back/forward cache outright,
        // which turns every back navigation into a full reload.
        noStore: cache.includes('no-store'),
      };
    }

    byUrl.set(url, {
      compression: headerValue(headers, 'content-encoding'),
      cacheControl: headerValue(headers, 'cache-control'),
      status,
      mime,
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
  if (!anyText && !anyStatic && !documentSecurity) return undefined;
  return {
    compressionPresent: compression,
    cacheHeadersPresent: cache,
    // Spread only when the document response was actually seen. Omitting the keys
    // leaves those checks `unknown` rather than reporting a page with no headers
    // as a page that failed five security checks.
    ...(documentSecurity ?? {}),
  };
}

/**
 * Every `Set-Cookie` on the document response carries Secure, HttpOnly and
 * SameSite.
 *
 * All of them, not any: one unhardened session cookie is the whole exposure, so
 * an "any" reading would pass a page that is not protected. A response that sets
 * no cookies passes — there is nothing to harden.
 */
function cookiesHardened(headers: HeaderList): boolean {
  const cookies = headers.filter((h) => h.name.toLowerCase() === 'set-cookie');
  return cookies.every((c) => {
    const v = c.value.toLowerCase();
    return v.includes('secure') && v.includes('httponly') && v.includes('samesite');
  });
}

/** Headers that hand an attacker the exact software version to look up. */
function leaksVersion(headers: HeaderList): boolean {
  for (const h of headers) {
    const name = h.name.toLowerCase();
    if (name !== 'server' && name !== 'x-powered-by' && name !== 'x-aspnet-version') continue;
    // A bare product name is fine; a version number is the recon.
    if (/\d+\.\d+/.test(h.value)) return true;
    if (name === 'x-aspnet-version' || name === 'x-powered-by') return true;
  }
  return false;
}

type HeaderList = chrome.devtools.network.HAREntry['response']['headers'];

function headerValue(headers: HeaderList, name: string): string | null {
  const h = headers.find((x) => x.name.toLowerCase() === name);
  return h ? h.value : null;
}
