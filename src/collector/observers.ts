import type {
  CollectorSnapshot,
  EnvHints,
  HeadSignals,
  ResourceEntry,
} from '../shared/messages';
import type { LcpElement } from '../shared/types';
import {
  activationOffset, computeCls, computeInp, computeLcp, computeNavTiming, computeTbt,
  computeTtfb, msToS,
  type InteractionEntry, type LayoutShiftEntry, type NavLike,
} from './compute';
import { describeElement, selectorFor } from './element';
import { aggregateLoaf, type LoafFrame } from './attribution';
import {
  computeInpPhases, computeLcpSubparts, rankShiftSources,
  type InteractionTimingLike, type ShiftSource,
} from './attribution-metrics';

/** Long frames retained per window — see `pruneLoaf`. */
const MAX_FRAMES = 200;

/** Whether this browser reports a PerformanceObserver entry type at all. */
function supportsEntryType(type: string): boolean {
  const types = PerformanceObserver.supportedEntryTypes as readonly string[] | undefined;
  return Array.isArray(types) ? types.includes(type) : false;
}

/**
 * The always-on collector core (PRD §11, R-M7): registers PerformanceObservers
 * and buffers the minimum needed to compute Web Vitals. No analysis here —
 * scoring/findings are lazy-loaded in the UI surfaces.
 *
 * Web Vitals algorithms follow the definitions used by Google's web-vitals
 * library closely enough for V1; NFR-7 pins accuracy to ±5% against it.
 */
const EMPTY_ENV: EnvHints = {
  frameworks: [], hmr: false, sourcemaps: false, devGlobals: [],
  jsErrors: 0, deprecations: [], probed: false,
};

export class Collector {
  // Buffer raw entries; all metric math happens in compute.ts (R-M7, NFR-7).
  private lcpTimes: number[] = [];
  private lcpElement: LcpElement | null = null;
  /** URL of the LCP resource, needed to find its resource-timing entry. */
  private lcpUrl: string | null = null;
  /** LCP is final at the first user interaction — matches web-vitals. */
  private lcpFinal = false;
  private fcp: number | null = null; // ms
  private shifts: LayoutShiftEntry[] = [];
  private interactions: InteractionEntry[] = [];
  /**
   * Full timing for each interaction, kept alongside the reduced entries so the
   * winning interaction can be broken into its phases. Keyed by interactionId, and
   * only the longest event per interaction is retained — that is the one whose
   * phases INP actually reports.
   */
  private interactionTiming = new Map<number, InteractionTimingLike & { duration: number }>();
  /** Elements that moved, accumulated across the window for CLS attribution. */
  private shiftSources: ShiftSource[] = [];
  private longTasks: { startTime: number; duration: number }[] = [];
  private loafFrames: LoafFrame[] = [];
  /** False when the browser has no Long Animation Frame API at all. */
  private loafSupported = false;
  private readonly startedLate: boolean;
  private softNav = false;
  /** Timeline origin of the current measurement window (0 = hard navigation). */
  private windowStart = 0;
  /** Route identity of the current window — used to ignore same-route replaceState. */
  private route = routeKey(location.href);
  /**
   * Timeline point at which the page first became hidden in this window, or
   * Infinity while it has stayed visible. Paint entries after it are discarded.
   */
  private firstHiddenTime = document.visibilityState === 'hidden' ? 0 : Infinity;
  /** A paint entry was thrown away because the tab was backgrounded. */
  private paintHiddenByVisibility = false;
  /** The page was restored from the back/forward cache in this window. */
  private restoredFromCache = false;
  private env: EnvHints = EMPTY_ENV;

  constructor() {
    // If the document had already progressed past parsing when we ran, early
    // paint entries *may* be missing; whether they actually are is decided at
    // snapshot time from what `buffered: true` recovered (PRD F1 `partial`).
    this.startedLate = document.readyState !== 'loading';
    this.watchVisibility();
    this.observePaint();
    this.observeLcp();
    this.observeCls();
    this.observeInp();
    this.observeLongTasks();
    this.observeLoaf();
    this.observeSoftNav();
    this.observeBackForwardCache();
    this.listenForEnvHints();
  }

  /**
   * A back/forward-cache restore hands back a fully-built page with no new paint
   * entries: nothing is fetched, nothing is parsed, nothing is painted from
   * scratch. Carrying the original navigation's LCP over to it would report a
   * page load that did not happen, so the window restarts and paint metrics are
   * reported as unmeasurable with that as the stated reason.
   */
  private observeBackForwardCache(): void {
    window.addEventListener('pageshow', (e) => {
      if (!(e as PageTransitionEvent).persisted) return;
      this.restoredFromCache = true;
      this.startNewWindow();
    });
  }

  /**
   * A background tab defers rendering while the performance timeline keeps
   * running, so a page opened in a background tab and read ten minutes later
   * emits its first paint ten minutes in. Reporting that as a 600s LCP is worse
   * than reporting nothing, so paint entries that land after the page first went
   * hidden are discarded and the reading says why — this is what the web-vitals
   * library does, and without it every background-loaded tab scores zero.
   *
   * The listener stays attached because a soft navigation reopens the window and
   * resets `firstHiddenTime`; the Infinity guard makes repeat events harmless.
   */
  private watchVisibility(): void {
    document.addEventListener(
      'visibilitychange',
      (e) => {
        if (document.visibilityState === 'hidden' && this.firstHiddenTime === Infinity) {
          // `event.timeStamp`, not `performance.now()`: it is a DOMHighResTimeStamp
          // on the same timeline as the paint entries being compared against, and
          // it is what web-vitals uses — the accuracy gate diffs against that, so
          // any other basis would be a divergence with no upside.
          this.firstHiddenTime = e.timeStamp;
        }
      },
      true,
    );
  }

  /**
   * True when a paint entry at `startTime` happened at or after the page went
   * hidden. Strictly-less-than to keep, matching web-vitals' `renderTime <
   * firstHiddenTime` — the boundary case is a paint in the same instant the tab
   * was hidden, which is not a paint the user saw.
   */
  private hiddenBefore(startTime: number): boolean {
    if (startTime < this.firstHiddenTime) return false;
    this.paintHiddenByVisibility = true;
    return true;
  }

  /**
   * SPA route changes, signalled by the MAIN-world nav probe (PRD F1 — no
   * webNavigation). The probe has to live in the page's realm: `history` here in
   * the isolated world is a different object than the router calls, so a patch
   * installed here would never fire. `popstate`/`hashchange` are real DOM events
   * and do reach this world, so they are kept as a fallback for the case where
   * the MAIN-world script is blocked by page CSP — `route` dedupes the overlap.
   *
   * A soft navigation starts a *new* measurement window: interaction, layout
   * and long-task buffers are cleared so the new route's numbers are its own
   * and never inherit the initial navigation's (R-M2).
   */
  private observeSoftNav(): void {
    const mark = (url: string): void => {
      const next = routeKey(url);
      // Routers call replaceState freely to sync query state, scroll position
      // and analytics params. Restarting the window on those would reset CLS
      // every few hundred ms and never let a reading accumulate.
      if (next === this.route) return;
      this.route = next;
      this.softNav = true;
      this.startNewWindow();
    };
    window.addEventListener('message', (e: MessageEvent) => {
      const d = e.data as { source?: string; url?: string } | null;
      if (e.source === window && d?.source === 'perflens-nav' && typeof d.url === 'string') {
        mark(d.url);
      }
    });
    window.addEventListener('popstate', () => mark(location.href));
    window.addEventListener('hashchange', () => mark(location.href));
  }

  /**
   * Open a fresh measurement window. Paint-based metrics are not re-emitted for
   * a route change or a bfcache restore, so they are reported as unmeasurable
   * rather than carried over from the hard navigation, and every cumulative
   * buffer starts empty so the new window's numbers are its own (R-M2).
   */
  private startNewWindow(): void {
    this.windowStart = performance.now();
    this.firstHiddenTime =
      document.visibilityState === 'hidden' ? this.windowStart : Infinity;
    this.paintHiddenByVisibility = false;
    this.lcpTimes = [];
    this.lcpElement = null;
    this.lcpFinal = false;
    this.fcp = null;
    this.shifts = [];
    this.interactions = [];
    this.interactionTiming.clear();
    this.shiftSources = [];
    this.lcpUrl = null;
    this.longTasks = [];
    this.loafFrames = [];
  }

  /** The MAIN-world probe posts framework/build hints here (PRD F7). */
  private listenForEnvHints(): void {
    window.addEventListener('message', (e: MessageEvent) => {
      const d = e.data as { source?: string; hints?: EnvHints } | null;
      if (e.source === window && d?.source === 'perflens-env' && d.hints) {
        this.env = d.hints;
      }
    });
  }

  private safeObserve(type: string, cb: (list: PerformanceObserverEntryList) => void): void {
    try {
      const po = new PerformanceObserver(cb);
      po.observe({ type, buffered: true } as PerformanceObserverInit);
    } catch {
      // Entry type unsupported in this browser — degrade silently (PRD R9).
    }
  }

  private observePaint(): void {
    this.safeObserve('paint', (list) => {
      for (const e of list.getEntries()) {
        if (e.name !== 'first-contentful-paint') continue;
        if (e.startTime < this.windowStart) continue;
        if (this.hiddenBefore(e.startTime)) continue;
        this.fcp = e.startTime - this.windowStart;
      }
    });
  }

  private observeLcp(): void {
    this.safeObserve('largest-contentful-paint', (list) => {
      if (this.lcpFinal) return;
      for (const e of list.getEntries()) {
        if (e.startTime < this.windowStart) continue;
        if (this.hiddenBefore(e.startTime)) continue;
        this.lcpTimes.push(e.startTime - this.windowStart);
        const entry = e as LargestContentfulPaint;
        const el = entry.element ?? null;
        if (el) {
          this.lcpElement = { selector: selectorFor(el), label: describeElement(el) };
        }
        // Empty for a text LCP, which has no resource and therefore no load phases.
        this.lcpUrl = entry.url ? entry.url : null;
      }
    });
    // LCP stops accruing candidates at the first real interaction.
    const finalize = (): void => { this.lcpFinal = true; };
    window.addEventListener('keydown', finalize, { capture: true, once: true });
    window.addEventListener('pointerdown', finalize, { capture: true, once: true });
  }

  private observeCls(): void {
    this.safeObserve('layout-shift', (list) => {
      for (const entry of list.getEntries() as unknown as LayoutShift[]) {
        if (entry.startTime < this.windowStart) continue;
        this.shifts.push({
          startTime: entry.startTime - this.windowStart,
          value: entry.value,
          hadRecentInput: entry.hadRecentInput,
        });
        for (const source of entry.sources ?? []) {
          const node = source.node ?? null;
          if (!node || node.nodeType !== 1) continue;
          const el = node as Element;
          this.shiftSources.push({
            selector: selectorFor(el),
            label: describeElement(el),
            value: entry.value,
          });
        }
      }
    });
  }

  private observeInp(): void {
    this.safeObserve('event', (list) => {
      for (const entry of list.getEntries() as InteractionTiming[]) {
        if (entry.interactionId && entry.startTime >= this.windowStart) {
          this.interactions.push({ interactionId: entry.interactionId, duration: entry.duration });
          const previous = this.interactionTiming.get(entry.interactionId);
          if (!previous || entry.duration > previous.duration) {
            this.interactionTiming.set(entry.interactionId, {
              startTime: entry.startTime - this.windowStart,
              duration: entry.duration,
              processingStart: entry.processingStart - this.windowStart,
              processingEnd: entry.processingEnd - this.windowStart,
            });
          }
        }
      }
    });
  }

  private observeLongTasks(): void {
    this.safeObserve('longtask', (list) => {
      for (const entry of list.getEntries()) {
        if (entry.startTime < this.windowStart) continue;
        this.longTasks.push({
          startTime: entry.startTime - this.windowStart,
          duration: entry.duration,
        });
      }
    });
  }

  /**
   * Long Animation Frames (Chrome 123+) carry per-script attribution, which is
   * what turns a blocking number into something actionable. Unsupported browsers
   * fall through `safeObserve` and the section is simply absent — never faked.
   *
   * Frames are pruned to the worst `MAX_FRAMES` by blocking time: a long-lived
   * SPA tab produces them indefinitely, and an unbounded buffer in an always-on
   * content script is how an observer becomes the performance problem.
   */
  private observeLoaf(): void {
    this.loafSupported = supportsEntryType('long-animation-frame');
    if (!this.loafSupported) return;
    this.safeObserve('long-animation-frame', (list) => {
      for (const entry of list.getEntries() as LongAnimationFrameTiming[]) {
        if (entry.startTime < this.windowStart) continue;
        this.loafFrames.push({
          startTime: entry.startTime - this.windowStart,
          blockingMs: entry.blockingDuration ?? Math.max(0, entry.duration - 50),
          scripts: (entry.scripts ?? []).map((s) => ({
            sourceUrl: s.sourceURL ?? '',
            durationMs: s.duration ?? 0,
            invoker: s.invoker ?? '',
          })),
        });
      }
      this.pruneLoaf();
    });
  }

  private pruneLoaf(): void {
    if (this.loafFrames.length <= MAX_FRAMES * 2) return;
    this.loafFrames.sort((a, b) => b.blockingMs - a.blockingMs);
    this.loafFrames.length = MAX_FRAMES;
    this.loafFrames.sort((a, b) => a.startTime - b.startTime);
  }

  private nav(): NavLike | null {
    const n = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    return n ?? null;
  }

  private network(): CollectorSnapshot['network'] {
    const c = (navigator as NavigatorWithConnection).connection;
    if (!c) return 'unknown';
    if (c.type === 'wifi') return 'wifi';
    if (c.type === 'ethernet') return 'ethernet';
    if (c.effectiveType === '4g' || c.effectiveType === '3g' || c.effectiveType === '2g') {
      return '4g';
    }
    return 'unknown';
  }

  /** Snapshot the current buffered state for a UI surface. */
  snapshot(): CollectorSnapshot {
    const nav = this.nav();
    const afterLoad = nav ? nav.loadEventEnd > 0 : false;
    const inp = computeInp(this.interactions);
    // A prerendered page began loading before the user asked for it, so paint
    // times are rebased on activation. Irrelevant once a new window has opened.
    const offset = this.windowStart === 0 ? activationOffset(nav) : 0;
    const lcp = rebase(computeLcp(this.lcpTimes), offset);
    const ttfb = computeTtfb(nav);
    return {
      attribution: {
        // Only meaningful for a real hard navigation that actually painted: after
        // a route change or a bfcache restore there is no load to decompose.
        lcp:
          lcp !== null && ttfb !== null && !this.softNav && !this.restoredFromCache
            ? computeLcpSubparts(lcp, ttfb, this.lcpResource(), 0)
            : null,
        inp: this.worstInteractionPhases(),
        cls: rankShiftSources(this.shiftSources),
      },
      url: location.href,
      title: document.title,
      origin: location.origin,
      lcp: msToS(lcp),
      fcp: msToS(rebase(this.fcp, offset)),
      cls: this.shifts.length === 0 && this.fcp === null ? null : computeCls(this.shifts),
      inp: inp.value,
      ttfb,
      // TBT is only meaningful once the page has finished loading, and only over
      // the load window — see computeTbt. A soft-nav window has no load event of
      // its own, so TBT is unmeasurable there rather than silently zero.
      tbt:
        afterLoad && !this.softNav && nav
          ? computeTbt(this.longTasks, nav.loadEventEnd)
          : null,
      navTiming: computeNavTiming(nav),
      interacted: inp.count > 0,
      // Only `partial` if we started late *and* the buffered entries did not
      // recover first paint — otherwise nothing was actually missed. A
      // backgrounded tab also has no FCP, but for an unrelated reason, so it
      // must not be blamed on late injection.
      partial:
        this.startedLate &&
        this.fcp === null &&
        !this.softNav &&
        !this.paintHiddenByVisibility,
      softNav: this.softNav,
      backgrounded: this.paintHiddenByVisibility,
      restoredFromCache: this.restoredFromCache,
      lcpElement: this.lcpElement,
      deviceCores: navigator.hardwareConcurrency ?? null,
      deviceMemoryGb: (navigator as NavigatorWithMemory).deviceMemory ?? null,
      network: this.network(),
      resources: this.resources(),
      longTasks: this.longTasks.map((l) => ({ startTime: Math.round(l.startTime), duration: Math.round(l.duration) })),
      // Null, not an empty summary, when the browser cannot attribute at all —
      // "no blocking scripts" and "this browser can't tell you" differ.
      loaf: this.loafSupported ? aggregateLoaf(this.loafFrames) : null,
      env: this.env,
      loaded: afterLoad,
      observedMs: Math.round(performance.now() - this.windowStart),
      https: location.protocol === 'https:',
      headSignals: this.headSignals(),
    };
  }

  /**
   * Resource-timing entry for the LCP image, if there is one.
   *
   * `getEntriesByName` rather than a scan: the LCP entry gives the exact URL, and
   * a scan would have to guess. Returns null for a text LCP, which has no resource
   * and therefore no load phases to report.
   */
  private lcpResource(): { requestStart?: number; startTime: number; responseEnd: number } | null {
    if (!this.lcpUrl) return null;
    const entries = performance.getEntriesByName(this.lcpUrl) as PerformanceResourceTiming[];
    const entry = entries[entries.length - 1];
    if (!entry) return null;
    return {
      requestStart: entry.requestStart,
      startTime: entry.startTime,
      responseEnd: entry.responseEnd,
    };
  }

  /**
   * Phases of the interaction INP actually reported, not merely the slowest one
   * observed — those differ once a session is long enough for the percentile to
   * discard outliers, and breaking down an interaction the score ignored would
   * send the user after the wrong handler.
   */
  private worstInteractionPhases(): ReturnType<typeof computeInpPhases> | null {
    const inp = computeInp(this.interactions);
    if (inp.value === null) return null;
    for (const timing of this.interactionTiming.values()) {
      if (Math.round(timing.duration) === inp.value) return computeInpPhases(timing);
    }
    return null;
  }

  private resources(): ResourceEntry[] {
    const origin = location.origin;
    return (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).map((e) => {
      let crossOrigin = false;
      try {
        crossOrigin = new URL(e.name).origin !== origin;
      } catch {
        /* opaque/blob URL — treat as same-origin */
      }
      return {
        name: e.name,
        initiatorType: e.initiatorType,
        transferSize: e.transferSize,
        encodedBodySize: e.encodedBodySize,
        decodedBodySize: e.decodedBodySize,
        duration: Math.round(e.duration),
        startTime: Math.round(e.startTime),
        renderBlocking:
          (e as ResourceTimingWithBlocking).renderBlockingStatus === 'blocking',
        crossOrigin,
        redirected: e.redirectEnd - e.redirectStart > 0,
      };
    });
  }

  /**
   * Cheap DOM signals, read fresh on every snapshot. The image geometry checks
   * (below-fold lazy loading, rendered-vs-intrinsic size, aspect ratio) need
   * layout, so they are read here rather than at document_start.
   */
  /**
   * `target="_blank"` without `rel="noopener"` lets the opened page reach back
   * through `window.opener`. Modern Chrome implies noopener for `_blank`, but the
   * markup is still a real portability and security defect, and the check costs
   * one selector.
   */
  private unsafeBlankLinks(): number {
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
  private mixedContentCount(): number {
    if (location.protocol !== 'https:') return 0;
    let count = 0;
    for (const entry of performance.getEntriesByType('resource')) {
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
  private protocolSignals(): { legacyProtocolCount: number; requestCount: number } {
    const origin = location.origin;
    let legacy = 0;
    let count = 0;
    for (const entry of performance.getEntriesByType('resource') as PerformanceResourceTiming[]) {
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
  private thirdPartySignals(): { thirdPartyOrigins: number; unhintedThirdPartyOrigins: number } {
    const own = location.origin;
    const origins = new Set<string>();
    for (const entry of performance.getEntriesByType('resource')) {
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
  private fontsWithoutDisplay(): number {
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
  private lcpImageNotPreloaded(): boolean {
    if (!this.lcpUrl) return false;
    for (const link of document.querySelectorAll<HTMLLinkElement>('link[rel="preload"]')) {
      try {
        if (new URL(link.href, location.href).href === this.lcpUrl) return false;
      } catch {
        /* unparseable href */
      }
    }
    return true;
  }

  private headSignals(): HeadSignals {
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
      unsafeBlankLinks: this.unsafeBlankLinks(),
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
      mixedContentCount: this.mixedContentCount(),
      hasServiceWorker: !!navigator.serviceWorker?.controller,

      ...this.protocolSignals(),
      ...this.thirdPartySignals(),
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
      fontsWithoutDisplay: this.fontsWithoutDisplay(),
      lcpImageNotPreloaded: this.lcpImageNotPreloaded(),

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
    for (const el of level) next.push(...el.children);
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

/** Shift a timeline value left by the prerender activation offset. */
function rebase(value: number | null, offset: number): number | null {
  return value === null ? null : Math.max(0, value - offset);
}

/**
 * Route identity for soft-nav detection: path plus hash, deliberately without
 * the query string. Path routers change the path, hash routers change the hash,
 * and both are real route changes; query params are where routers put filter
 * state and analytics tags, which are not.
 */
function routeKey(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.hash}`;
  } catch {
    return url;
  }
}

interface LayoutShift extends PerformanceEntry {
  readonly value: number;
  readonly hadRecentInput: boolean;
  /** The nodes that moved — the whole basis of CLS attribution. */
  readonly sources?: readonly { readonly node?: Node | null }[];
}
/** PerformanceEventTiming + interactionId (not in all TS DOM libs yet). */
interface InteractionTiming extends PerformanceEntry {
  readonly interactionId?: number;
  readonly duration: number;
  readonly processingStart: number;
  readonly processingEnd: number;
}
/** LCP entry carries the element and resource that painted (not in all TS DOM libs). */
interface LargestContentfulPaint extends PerformanceEntry {
  readonly element?: Element | null;
  /** Resource URL for an image LCP; empty string for a text LCP. */
  readonly url?: string;
}
interface NavigatorWithConnection extends Navigator {
  connection?: { type?: string; effectiveType?: string };
}
interface NavigatorWithMemory extends Navigator {
  deviceMemory?: number;
}
interface ResourceTimingWithBlocking extends PerformanceResourceTiming {
  readonly renderBlockingStatus?: string;
}
/** LoAF entry + script attribution (not in all TS DOM libs yet). */
interface LongAnimationFrameTiming extends PerformanceEntry {
  readonly blockingDuration?: number;
  readonly scripts?: readonly {
    readonly sourceURL?: string;
    readonly duration?: number;
    readonly invoker?: string;
  }[];
}
