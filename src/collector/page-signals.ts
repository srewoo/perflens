import type { HeadSignals } from '../shared/messages';
import {
  countDuplicateIds, countInvalidJsonLd, invalidLangTag, maxDepth, nonUtf8, unsafeBlankLinks,
} from './markup-checks';
import { mixedContentCount, protocolSignals, thirdPartySignals } from './request-signals';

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

    ...imageSignals(),
  };
}

function imageSignals() {
  const imgs = Array.from(document.images);
  const fold = window.innerHeight || 800;
  const dpr = window.devicePixelRatio || 1;
  const belowFold: string[] = [];
  const renderedSmaller: string[] = [];
  let wrongAspect = 0;

  for (const img of imgs) {
    const box = img.getBoundingClientRect();
    const { naturalWidth: iw, naturalHeight: ih, currentSrc } = img;
    const lazy = img.getAttribute('loading') === 'lazy';
    if (box.top > fold && !lazy && currentSrc) belowFold.push(currentSrc);
    if (iw <= 0 || ih <= 0 || box.width <= 0 || box.height <= 0) continue;
    if (box.width * dpr < iw * 0.5 && box.height * dpr < ih * 0.5 && currentSrc) {
      renderedSmaller.push(currentSrc);
    }
    const intrinsic = iw / ih;
    if (Math.abs(box.width / box.height - intrinsic) / intrinsic > 0.1) wrongAspect += 1;
  }

  return {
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
