import type { HeadSignals } from '../shared/messages';

/**
 * Page-audit signals: the cheap DOM, markup and resource-timing checks that feed
 * the Best Practices and SEO categories (PRD F4, and the 38 audit checks).
 *
 * Split out of the collector because it is a different job on a different clock.
 * `observers.ts` owns the PerformanceObserver lifecycle and the Web Vitals
 * buffers — long-lived state, accuracy-gated maths. Everything here is stateless
 * and read fresh on each snapshot: no buffers, no window, nothing to prune. They
 * shared a file only because they are called from the same place.
 *
 * The image geometry checks (below-fold lazy loading, rendered-vs-intrinsic size,
 * aspect ratio) need layout, so they are read at snapshot time rather than at
 * document_start.
 */

/**
 * `target="_blank"` without `rel="noopener"` lets the opened page reach back
 * through `window.opener`. Modern Chrome implies noopener for `_blank`, but the
 * markup is still a real portability and security defect, and the check costs
 * one selector.
 */
function unsafeBlankLinks(): number {
  const links = document.querySelectorAll<HTMLAnchorElement>('a[target="_blank"][href]');
  let unsafe = 0;
  for (const link of links) {
    const rel = (link.getAttribute('rel') ?? '').toLowerCase();
    if (!rel.includes('noopener') && !rel.includes('noreferrer')) unsafe += 1;
  }
  return unsafe;
}

/**
 * Counted from Resource Timing rather than the DOM: it sees every subresource
 * actually fetched, including ones injected by script, which a markup scan
 * would miss entirely.
 */
function mixedContentCount(entries: readonly PerformanceResourceTiming[]): number {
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
function protocolSignals(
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
function thirdPartySignals(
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

/**
 * `@font-face` rules with no `font-display`, which default to `auto` — meaning
 * Chrome blocks text for up to 3 seconds waiting for the font.
 *
 * Only same-origin stylesheets can be read: touching `cssRules` on a
 * cross-origin sheet throws a SecurityError, so those are skipped rather than
 * guessed at.
 */
function fontsWithoutDisplay(): number {
  let missing = 0;
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // cross-origin sheet — genuinely unreadable
    }
    for (const rule of Array.from(rules)) {
      if (rule.constructor.name !== 'CSSFontFaceRule' && !/^@font-face/.test(rule.cssText)) {
        continue;
      }
      if (!/font-display/i.test(rule.cssText)) missing += 1;
    }
  }
  return missing;
}

/**
 * True when the LCP element is an image that was not preloaded. Preloading the
 * LCP image is the standard fix for a large `resourceLoadDelay`, so this check
 * exists to pair with that phase of the attribution breakdown.
 */
function lcpImageNotPreloaded(lcpUrl: string | null): boolean {
  if (!lcpUrl) return false;
  for (const link of document.querySelectorAll<HTMLLinkElement>('link[rel="preload"]')) {
    try {
      if (new URL(link.href, location.href).href === lcpUrl) return false;
    } catch {
      /* unparseable href */
    }
  }
  return true;
}

export function collectHeadSignals(
resourceEntries: readonly PerformanceResourceTiming[],
lcpUrl: string | null,
): HeadSignals {
  const imgs = Array.from(document.images);
  const fold = window.innerHeight || 800;
  const belowFold: string[] = [];
  const renderedSmaller: string[] = [];
  let wrongAspect = 0;

  for (const img of imgs) {
    let box: DOMRect;
    try {
      box = img.getBoundingClientRect();
    } catch {
      continue;
    }
    const lazy = img.loading === 'lazy' || img.getAttribute('loading') === 'lazy';
    if (box.top > fold && !lazy && img.currentSrc) belowFold.push(img.currentSrc);

    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    if (iw > 0 && ih > 0 && box.width > 0 && box.height > 0) {
      const dpr = window.devicePixelRatio || 1;
      if (box.width * dpr < iw * 0.5 && box.height * dpr < ih * 0.5 && img.currentSrc) {
        renderedSmaller.push(img.currentSrc);
      }
      const intrinsic = iw / ih;
      const rendered = box.width / box.height;
      if (Math.abs(rendered - intrinsic) / intrinsic > 0.1) wrongAspect += 1;
    }
  }

  const viewport = document
    .querySelector('meta[name="viewport"]')
    ?.getAttribute('content') ?? '';
  const description = document
    .querySelector('meta[name="description"]')
    ?.getAttribute('content') ?? '';
  const robots = (
    document.querySelector('meta[name="robots"]')?.getAttribute('content') ?? ''
  ).toLowerCase();

  return {
    hasTitle: document.title.trim().length > 0,
    hasMetaDescription: !!document.querySelector('meta[name="description"]'),
    hasLangAttr: !!document.documentElement.getAttribute('lang'),
    hasViewportMeta: !!document.querySelector('meta[name="viewport"]'),

    hasCanonical: !!document.querySelector('link[rel="canonical"]'),
    h1Count: document.querySelectorAll('h1').length,
    noindex: robots.includes('noindex'),
    hasStructuredData:
      !!document.querySelector('script[type="application/ld+json"]') ||
      !!document.querySelector('[itemscope][itemtype]'),
    hasOpenGraph:
      !!document.querySelector('meta[property="og:title"]') &&
      !!document.querySelector('meta[property="og:image"]'),
    hasFavicon: !!document.querySelector(
      'link[rel~="icon"], link[rel="apple-touch-icon"], link[rel="shortcut icon"]',
    ),
    titleLength: document.title.trim().length,
    descriptionLength: description.trim().length,

    // `maximum-scale=1` blocks pinch-zoom just as effectively as
    // `user-scalable=no`, so both count.
    blocksZoom:
      /user-scalable\s*=\s*(no|0)/i.test(viewport) ||
      /maximum-scale\s*=\s*1(\.0+)?\b/i.test(viewport),
    unsafeBlankLinks: unsafeBlankLinks(),
    javascriptLinks: document.querySelectorAll('a[href^="javascript:"]').length,
    domElements: document.querySelectorAll('*').length,
    domDepth: maxDepth(document.documentElement),
    hasCharset: !!document.querySelector('meta[charset]') ||
      !!document.querySelector('meta[http-equiv="Content-Type"]'),
    blockingHeadScripts: document.head
      ? Array.from(document.head.querySelectorAll('script[src]')).filter(
          (s) => !s.hasAttribute('defer') && !s.hasAttribute('async'),
        ).length
      : 0,
    mixedContentCount: mixedContentCount(resourceEntries),
    hasServiceWorker: !!navigator.serviceWorker?.controller,

    ...protocolSignals(resourceEntries),
    ...thirdPartySignals(resourceEntries),
    insecureFormActions: location.protocol === 'https:'
      ? document.querySelectorAll('form[action^="http://"]').length
      : 0,
    duplicateIds: countDuplicateIds(),
    invalidLang: invalidLangTag(document.documentElement.getAttribute('lang')),
    viewportMissingWidth:
      !!document.querySelector('meta[name="viewport"]') &&
      !/width\s*=\s*device-width/i.test(viewport),
    nonUtf8Charset: nonUtf8(document.characterSet),
    invalidStructuredData: countInvalidJsonLd(),
    fontsWithoutDisplay: fontsWithoutDisplay(),
    lcpImageNotPreloaded: lcpImageNotPreloaded(lcpUrl),

    imageCount: imgs.length,
    imagesMissingAlt: imgs.filter((i) => !i.hasAttribute('alt')).length,
    imagesMissingDimensions: imgs.filter(
      (i) => !i.getAttribute('width') || !i.getAttribute('height'),
    ).length,
    imagesBelowFoldNotLazy: belowFold.length,
    belowFoldSamples: belowFold.slice(0, 10),
    imagesRenderedMuchSmaller: renderedSmaller.length,
    renderedSmallerSamples: renderedSmaller.slice(0, 10),
    imagesWrongAspect: wrongAspect,
  };
}

/**
 * Deepest element nesting under `root`. Iterative, not recursive: a pathological
 * DOM is exactly the case this check exists to find, and recursing it would blow
 * the stack in the collector — inside an always-on content script on every page.
 */
function maxDepth(root: Element | null): number {
  if (!root) return 0;
  let depth = 0;
  let level: Element[] = [root];
  while (level.length > 0 && depth < 1000) {
    depth += 1;
    const next: Element[] = [];
    for (const el of level) {
      // Pushed one at a time, not spread: `next.push(...el.children)` passes every
      // child as a separate argument, and a node with tens of thousands of
      // children exceeds the engine's argument limit and throws RangeError — in
      // the function whose whole purpose is to survive a pathological DOM.
      for (const child of el.children) next.push(child);
    }
    level = next;
  }
  return depth;
}

/** Duplicate `id` attributes — they break aria references and `getElementById`. */
function countDuplicateIds(): number {
  const seen = new Set<string>();
  let duplicates = 0;
  for (const el of document.querySelectorAll('[id]')) {
    const id = el.id;
    if (!id) continue;
    if (seen.has(id)) duplicates += 1;
    else seen.add(id);
  }
  return duplicates;
}

/**
 * A `lang` value that is present but not a plausible BCP-47 tag. Deliberately
 * permissive — this catches `lang="english"` and `lang=""`, not exotic-but-valid
 * subtags, because a false failure on a correct tag is worse than a missed one.
 */
function invalidLangTag(lang: string | null): boolean {
  if (lang === null) return false; // absence is the `lang` check's business
  return !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/i.test(lang.trim());
}

/** Anything other than utf-8 invites mojibake and an extra parser restart. */
function nonUtf8(characterSet: string): boolean {
  const set = characterSet.trim().toLowerCase();
  return set !== '' && set !== 'utf-8' && set !== 'utf8';
}

/**
 * JSON-LD blocks that do not parse, or carry no `@type`. Search engines silently
 * ignore both, so a broken block looks like working structured data until it is
 * parsed — which is exactly what this does.
 */
function countInvalidJsonLd(): number {
  let invalid = 0;
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    const text = script.textContent ?? '';
    if (text.trim() === '') {
      invalid += 1;
      continue;
    }
    try {
      const parsed = JSON.parse(text) as unknown;
      const items = Array.isArray(parsed) ? parsed : [parsed];
      const typed = items.some(
        (item) => typeof item === 'object' && item !== null && '@type' in item,
      );
      if (!typed) invalid += 1;
    } catch {
      invalid += 1;
    }
  }
  return invalid;
}
