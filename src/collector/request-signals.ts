/** Page-audit signals read from the requests the page made. */

/**
 * Counted from Resource Timing rather than the DOM: it sees every subresource
 * actually fetched, including ones injected by script, which a markup scan
 * would miss entirely.
 */
export function mixedContentCount(entries: readonly PerformanceResourceTiming[]): number {
  if (location.protocol !== 'https:') return 0;
  let count = 0;
  for (const entry of entries) {
    if (entry.name.startsWith('http://')) count += 1;
  }
  return count;
}

/**
 * HTTP version per resource, from `nextHopProtocol`.
 *
 * Only counted for same-origin resources: the protocol a third party serves on
 * is not the page owner's to fix, and flagging it would produce a permanently
 * failing check nobody can act on. Cross-origin entries also report an empty
 * string without Timing-Allow-Origin, which would otherwise read as "legacy".
 */
export function protocolSignals(
  entries: readonly PerformanceResourceTiming[],
): { legacyProtocolCount: number; requestCount: number } {
  const origin = location.origin;
  let legacy = 0;
  let count = 0;
  for (const entry of entries) {
    count += 1;
    let sameOrigin = true;
    try {
      sameOrigin = new URL(entry.name).origin === origin;
    } catch {
      sameOrigin = true;
    }
    if (!sameOrigin) continue;
    const protocol = entry.nextHopProtocol;
    // Empty means unknown (cached, or not exposed) — not a failure.
    if (protocol && !/^h[23]/.test(protocol)) legacy += 1;
  }
  return { legacyProtocolCount: legacy, requestCount: count };
}

/**
 * Third-party origins, and how many of them the page gave the browser a head
 * start on. A `preconnect` saves a full DNS + TCP + TLS round trip, which on a
 * slow connection is the cheapest win available.
 */
export function thirdPartySignals(
  entries: readonly PerformanceResourceTiming[],
): { thirdPartyOrigins: number; unhintedThirdPartyOrigins: number } {
  const own = location.origin;
  const origins = new Set<string>();
  for (const entry of entries) {
    try {
      const o = new URL(entry.name).origin;
      if (o !== own && /^https?:/.test(o)) origins.add(o);
    } catch {
      /* opaque URL */
    }
  }
  const hinted = new Set<string>();
  for (const link of document.querySelectorAll<HTMLLinkElement>(
    'link[rel="preconnect"], link[rel="dns-prefetch"]',
  )) {
    try {
      hinted.add(new URL(link.href, location.href).origin);
    } catch {
      /* unparseable href */
    }
  }
  let unhinted = 0;
  for (const o of origins) if (!hinted.has(o)) unhinted += 1;
  return { thirdPartyOrigins: origins.size, unhintedThirdPartyOrigins: unhinted };
}
