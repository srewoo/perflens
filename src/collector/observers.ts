import type {
  CollectorSnapshot,
  EnvHints,
  ResourceEntry,
} from '../shared/messages';
import type { LcpElement } from '../shared/types';
import {
  ClsAccumulator, MAX_INTERACTIONS_TO_CONSIDER,
  activationOffset, computeInp, computeLcp, computeNavTiming, computeTbt,
  computeTtfb, msToS,
  type NavLike,
} from './compute';
import { debugNote } from '../shared/debug';
import type {
  InteractionTiming, LargestContentfulPaint, LayoutShift, LongAnimationFrameTiming,
  NavigatorWithConnection, NavigatorWithMemory, ResourceTimingWithBlocking,
} from './dom-types';
import { describeElement, selectorFor } from './element';
import { collectHeadSignals } from './page-signals';
import { sanitizeEnvHints } from './env-hints';
import { aggregateLoaf, type LoafFrame } from './attribution';
import {
  computeInpPhases, computeLcpSubparts, rankShiftSources,
  type InteractionTimingLike, type ShiftSource,
} from './attribution-metrics';

/**
 * Retention caps for the collector's buffers.
 *
 * Every one of these exists for the same reason: this runs in an always-on
 * content script on every page, and a page that is never navigated away from —
 * a dashboard, a board, an editor — keeps emitting entries for as long as the
 * tab is open. An unbounded buffer here is how an observer becomes the
 * performance problem it was built to find.
 *
 * Each cap is chosen so the *reported* value cannot change: shifts are folded
 * into a streaming accumulator, interactions are capped at the furthest index
 * the INP percentile can reach, long tasks are retained oldest-first because TBT
 * only counts the load window, and shift sources are aggregated per element the
 * same way `rankShiftSources` would have aggregated them anyway.
 */
/** Long frames retained per window — see `pruneLoaf`. */
const MAX_FRAMES = 200;
/** Distinct elements retained for CLS attribution; the UI ranks and shows three. */
const MAX_SHIFT_SOURCES = 200;
/** Long tasks retained per window — see `pruneLongTasks`. */
const MAX_LONG_TASKS = 300;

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
  /**
   * CLS as a running total rather than a buffer of shifts. The session-window
   * rules only ever consult the previous shift and the open window's start, so
   * the history behind that was pure cost — see `ClsAccumulator`.
   */
  private readonly cls = new ClsAccumulator();
  /**
   * Full timing for the interactions that can still affect INP, keyed by
   * interactionId. Only the longest event per interaction is retained — that is
   * the one whose phases INP reports — and only the slowest
   * `MAX_INTERACTIONS_TO_CONSIDER` interactions are kept, which is as far as the
   * percentile index can ever reach.
   */
  private interactionTiming = new Map<number, InteractionTimingLike & { duration: number }>();
  /**
   * Distinct interactions observed in this window, including any since pruned.
   * INP's percentile index is derived from the total, so the count has to outlive
   * the entries themselves.
   */
  private interactionCount = 0;
  /**
   * Highest interactionId seen. Chrome allocates these in increasing order per
   * document, so this counts each interaction exactly once in O(1) without a set
   * of every id ever seen — and, unlike checking the retained map, it cannot
   * double-count an interaction that has already been pruned.
   */
  private highestInteractionId = 0;
  /**
   * Elements that moved, totalled per element for CLS attribution.
   *
   * A map rather than an append-only list: `rankShiftSources` sums by selector
   * anyway, so aggregating on the way in is the same answer, bounded by the
   * number of distinct elements instead of the number of shifts.
   */
  private shiftSources = new Map<string, ShiftSource>();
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
      if (!(e).persisted) return;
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
    this.cls.reset();
    this.interactionTiming.clear();
    this.interactionCount = 0;
    this.highestInteractionId = 0;
    this.shiftSources.clear();
    this.lcpUrl = null;
    this.longTasks = [];
    this.loafFrames = [];
  }

  /**
   * The MAIN-world probe posts framework/build hints here (PRD F7).
   *
   * `window.postMessage` is not a private channel: it is the page's own message
   * bus, and the isolated world cannot tell our probe's message from one the page
   * sent itself. So the payload is validated and clamped rather than trusted.
   * Without that, any site could declare itself a development build — which
   * suppresses the score outright — and so decline to be graded, or inject
   * arbitrary strings and unbounded arrays into a record PerfLens then stores.
   */
  private listenForEnvHints(): void {
    window.addEventListener('message', (e: MessageEvent) => {
      const d = e.data as { source?: string; hints?: unknown } | null;
      if (e.source !== window || d?.source !== 'perflens-env') return;
      const hints = sanitizeEnvHints(d.hints);
      if (hints) this.env = hints;
    });
  }

  private safeObserve(type: string, cb: (list: PerformanceObserverEntryList) => void): void {
    try {
      const po = new PerformanceObserver(cb);
      po.observe({ type, buffered: true });
    } catch (error) {
      // Entry type unsupported in this browser — degrade silently (PRD R9). The
      // section it feeds is then absent rather than empty, so the user is never
      // told "nothing happened" when the truth is "this browser cannot tell you".
      debugNote(`observer unsupported: ${type}`, error);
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
        this.cls.add({
          startTime: entry.startTime - this.windowStart,
          value: entry.value,
          hadRecentInput: entry.hadRecentInput,
        });
        for (const source of entry.sources ?? []) {
          const node = source.node ?? null;
          if (!node || node.nodeType !== 1) continue;
          this.recordShiftSource(node as Element, entry.value);
        }
      }
    });
  }

  /** Add an element's movement to its running total (see `shiftSources`). */
  private recordShiftSource(el: Element, value: number): void {
    const selector = selectorFor(el);
    const existing = this.shiftSources.get(selector);
    if (existing) {
      this.shiftSources.set(selector, { ...existing, value: existing.value + value });
      return;
    }
    // Only a genuinely new element can grow the map, so the cap is checked here.
    if (this.shiftSources.size >= MAX_SHIFT_SOURCES) this.pruneShiftSources();
    this.shiftSources.set(selector, {
      selector,
      label: describeElement(el),
      value,
    });
  }

  /**
   * Drop the elements that moved least, keeping half the cap.
   *
   * Halving rather than trimming to exactly the cap keeps this from running on
   * every subsequent insert once a page with many shifting elements reaches the
   * limit. Only the top few are ever displayed, so the discarded tail could not
   * have surfaced.
   */
  private pruneShiftSources(): void {
    const strongest = [...this.shiftSources.values()]
      .sort((a, b) => b.value - a.value)
      .slice(0, Math.floor(MAX_SHIFT_SOURCES / 2));
    this.shiftSources.clear();
    for (const source of strongest) this.shiftSources.set(source.selector, source);
  }

  private observeInp(): void {
    this.safeObserve('event', (list) => {
      for (const entry of list.getEntries() as InteractionTiming[]) {
        if (!entry.interactionId || entry.startTime < this.windowStart) continue;
        if (entry.interactionId > this.highestInteractionId) {
          this.highestInteractionId = entry.interactionId;
          this.interactionCount += 1;
        }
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
      this.pruneInteractions();
    });
  }

  /**
   * Keep only the slowest interactions INP can still select. `interactionCount`
   * carries the true total forward, so discarding the fast tail cannot move the
   * percentile index.
   */
  private pruneInteractions(): void {
    if (this.interactionTiming.size <= MAX_INTERACTIONS_TO_CONSIDER) return;
    const slowest = [...this.interactionTiming.entries()]
      .sort(([, a], [, b]) => b.duration - a.duration)
      .slice(0, MAX_INTERACTIONS_TO_CONSIDER);
    this.interactionTiming.clear();
    for (const [id, timing] of slowest) this.interactionTiming.set(id, timing);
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
      this.pruneLongTasks();
    });
  }

  /**
   * Retain the *earliest* long tasks, unlike every other buffer here.
   *
   * TBT counts only tasks that start before `loadEventEnd`, so the oldest entries
   * are the ones the score depends on and a task arriving hours into an open tab
   * cannot affect it at all. Dropping the newest therefore keeps TBT exact; it
   * only shortens the long-task list the panel displays, which is a load-window
   * view in the first place.
   */
  private pruneLongTasks(): void {
    if (this.longTasks.length <= MAX_LONG_TASKS) return;
    this.longTasks.length = MAX_LONG_TASKS;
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
    const n = performance.getEntriesByType('navigation')[0];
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

  /**
   * INP over the interactions still retained, told the true total so pruning the
   * fast tail cannot move the percentile index.
   */
  private inp(): { value: number | null; count: number } {
    const entries = [...this.interactionTiming.entries()].map(([interactionId, timing]) => ({
      interactionId,
      duration: timing.duration,
    }));
    return computeInp(entries, this.interactionCount);
  }

  /** Snapshot the current buffered state for a UI surface. */
  snapshot(): CollectorSnapshot {
    const nav = this.nav();
    const afterLoad = nav ? nav.loadEventEnd > 0 : false;
    const inp = this.inp();
    // Read once and share: four separate scans of the resource timeline was four
    // full copies of it per snapshot, on a surface that re-reads every second.
    const resourceEntries = performance.getEntriesByType(
      'resource',
    );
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
        inp: this.worstInteractionPhases(inp.value),
        cls: rankShiftSources([...this.shiftSources.values()]),
      },
      url: location.href,
      title: document.title,
      origin: location.origin,
      lcp: msToS(lcp),
      fcp: msToS(rebase(this.fcp, offset)),
      cls: this.cls.count === 0 && this.fcp === null ? null : this.cls.value,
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
      resources: this.resources(resourceEntries),
      longTasks: this.longTasks.map((l) => ({ startTime: Math.round(l.startTime), duration: Math.round(l.duration) })),
      // Null, not an empty summary, when the browser cannot attribute at all —
      // "no blocking scripts" and "this browser can't tell you" differ.
      loaf: this.loafSupported ? aggregateLoaf(this.loafFrames) : null,
      env: this.env,
      loaded: afterLoad,
      observedMs: Math.round(performance.now() - this.windowStart),
      https: location.protocol === 'https:',
      headSignals: collectHeadSignals(resourceEntries, this.lcpUrl),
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
  private worstInteractionPhases(
    inpValue: number | null,
  ): ReturnType<typeof computeInpPhases> | null {
    if (inpValue === null) return null;
    // Selected by rounded duration rather than object identity because INP is
    // reported rounded. Ties are indistinguishable by definition — two
    // interactions that round to the same millisecond are equally valid answers —
    // but the longest is picked so the choice is at least deterministic, rather
    // than depending on Map insertion order.
    let best: (InteractionTimingLike & { duration: number }) | null = null;
    for (const timing of this.interactionTiming.values()) {
      if (Math.round(timing.duration) !== inpValue) continue;
      if (!best || timing.duration > best.duration) best = timing;
    }
    return best ? computeInpPhases(best) : null;
  }

  private resources(entries: readonly PerformanceResourceTiming[]): ResourceEntry[] {
    const origin = location.origin;
    return entries.map((e) => {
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
