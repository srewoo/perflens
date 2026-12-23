import type { HeaderFacts } from '../scoring/categories';
import type { HeaderInfo } from '../shared/messages';
import { headerValue, readSecurityHeaders, type HeaderList } from './security-headers';

/**
 * Response headers seen while a page loads, read from the DevTools network log. Pure:
 * the panel feeds it.
 */

export interface ResponseRecord {
  readonly url: string;
  readonly status: number | null;
  readonly mime: string | null;
  readonly headers: HeaderList;
}

export interface HeaderLog {
  readonly record: (response: ResponseRecord) => void;
  /** Per-request facts by URL. */
  readonly map: () => Record<string, HeaderInfo>;
  /** Facts for the best-practices checks. Undefined until enough has been seen. */
  readonly facts: () => HeaderFacts | undefined;
  /** Start over for a new page, keeping the redirects that led to it. */
  readonly reset: (url: string) => void;
}

export function createHeaderLog(): HeaderLog {
  const byUrl = new Map<string, HeaderInfo>();
  /** Redirect target to source, so a chain can be walked back to where it began. */
  const redirectedFrom = new Map<string, string>();
  let security: ReturnType<typeof readSecurityHeaders> | null = null;

  function record({ url, status, mime, headers }: ResponseRecord): void {
    const location = headerValue(headers, 'location');
    const isRedirect = status !== null && status >= 300 && status < 400;
    if (isRedirect && location) {
      const target = resolve(location, url);
      if (target) redirectedFrom.set(target, url);
    }
    // Security headers describe the document. One well-configured image must not pass
    // the page, so only the first real HTML response counts.
    if (!security && !isRedirect && mime?.includes('html')) security = readSecurityHeaders(headers);
    byUrl.set(url, {
      compression: headerValue(headers, 'content-encoding'),
      cacheControl: headerValue(headers, 'cache-control'),
      status, mime,
      redirectHops: 0, // resolved in map(), once the whole chain is known
    });
  }

  function chainTo(url: string): string[] {
    const chain: string[] = [];
    let cursor = redirectedFrom.get(url);
    while (cursor && cursor !== url && !chain.includes(cursor)) {
      chain.push(cursor);
      cursor = redirectedFrom.get(cursor);
    }
    return chain;
  }

  return {
    record,
    map: () => Object.fromEntries(
      [...byUrl].map(([url, info]) => [url, { ...info, redirectHops: chainTo(url).length }]),
    ),
    facts: () => {
      const seen = transferFacts(byUrl);
      return seen || security ? { ...(seen ?? NO_TRANSFER), ...(security ?? {}) } : undefined;
    },
    reset: (url) => {
      const chain = [url, ...chainTo(url)];
      const kept = chain.slice(0, -1).map((to, i) => [to, chain[i + 1] as string] as const);
      byUrl.clear();
      redirectedFrom.clear();
      for (const [to, from] of kept) redirectedFrom.set(to, from);
      security = null;
    },
  };
}

const NO_TRANSFER = { compressionPresent: false, cacheHeadersPresent: false };

function transferFacts(byUrl: ReadonlyMap<string, HeaderInfo>): typeof NO_TRANSFER | null {
  const entries = [...byUrl].map(([url, info]) => ({ url, info, type: info.mime ?? '' }));
  const text = entries.filter(({ url, type }) =>
    /javascript|css|html|json|svg|xml|font/.test(type) || /\.(js|css|json|svg)(\?|$)/.test(url));
  const fixed = entries.filter(({ url, type }) =>
    /javascript|css|font|image/.test(type) || /\.(js|css|woff2?|png|jpe?g|webp|avif)(\?|$)/.test(url));
  if (text.length === 0 && fixed.length === 0) return null;
  return {
    compressionPresent: text.some(({ info }) => /gzip|br|deflate|zstd/.test(info.compression ?? '')),
    cacheHeadersPresent: fixed.some(({ info }) => /max-age|immutable/.test(info.cacheControl ?? '')),
  };
}

function resolve(location: string, base: string): string | null {
  try {
    return new URL(location, base).href;
  } catch {
    return null;
  }
}
