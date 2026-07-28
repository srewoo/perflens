import type {
  CollectorSnapshot,
  EnvHints,
  HeadSignals,
  ResourceEntry,
} from '../shared/messages';
import type { LcpElement } from '../shared/types';
import {
  computeCls, computeInp, computeLcp, computeNavTiming, computeTbt, computeTtfb, msToS,
  type InteractionEntry, type LayoutShiftEntry, type NavLike,
} from './compute';
import { describeElement, selectorFor } from './element';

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
  /** LCP is final at the first user interaction — matches web-vitals. */
  private lcpFinal = false;
  private fcp: number | null = null; // ms
  private shifts: LayoutShiftEntry[] = [];
  private interactions: InteractionEntry[] = [];
  private longTasks: { startTime: number; duration: number }[] = [];
  private readonly startedLate: boolean;
  private softNav = false;
  /** Timeline origin of the current measurement window (0 = hard navigation). */
  private windowStart = 0;
  private env: EnvHints = EMPTY_ENV;

  constructor() {
    // If the document had already progressed past parsing when we ran, early
    // paint entries *may* be missing; whether they actually are is decided at
    // snapshot time from what `buffered: true` recovered (PRD F1 `partial`).
    this.startedLate = document.readyState !== 'loading';
    this.observePaint();
    this.observeLcp();
    this.observeCls();
    this.observeInp();
    this.observeLongTasks();
    this.observeSoftNav();
    this.listenForEnvHints();
  }

  /**
   * SPA route changes via History API patching (PRD F1 — no webNavigation).
   * A soft navigation starts a *new* measurement window: interaction, layout
   * and long-task buffers are cleared so the new route's numbers are its own
   * and never inherit the initial navigation's (R-M2).
   */
  private observeSoftNav(): void {
    const mark = (): void => this.startSoftNavWindow();
    try {
      const push = history.pushState.bind(history);
      const replace = history.replaceState.bind(history);
      history.pushState = function (this: History, ...args): void {
        mark();
        push(...(args as Parameters<History['pushState']>));
      };
      history.replaceState = function (this: History, ...args): void {
        mark();
        replace(...(args as Parameters<History['replaceState']>));
      };
      window.addEventListener('popstate', mark);
    } catch {
      /* history not patchable — ignore */
    }
  }

  private startSoftNavWindow(): void {
    this.softNav = true;
    this.windowStart = performance.now();
    // Paint-based metrics are not re-emitted for a route change, so they are
    // reported as unmeasurable rather than carried over from the hard nav.
    this.lcpTimes = [];
    this.lcpElement = null;
    this.lcpFinal = false;
    this.fcp = null;
    this.shifts = [];
    this.interactions = [];
    this.longTasks = [];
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
        if (e.name === 'first-contentful-paint' && e.startTime >= this.windowStart) {
          this.fcp = e.startTime - this.windowStart;
        }
      }
    });
  }

  private observeLcp(): void {
    this.safeObserve('largest-contentful-paint', (list) => {
      if (this.lcpFinal) return;
      for (const e of list.getEntries()) {
        if (e.startTime < this.windowStart) continue;
        this.lcpTimes.push(e.startTime - this.windowStart);
        const el = (e as LargestContentfulPaint).element ?? null;
        if (el) {
          this.lcpElement = { selector: selectorFor(el), label: describeElement(el) };
        }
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
      }
    });
  }

  private observeInp(): void {
    this.safeObserve('event', (list) => {
      for (const entry of list.getEntries() as InteractionTiming[]) {
        if (entry.interactionId && entry.startTime >= this.windowStart) {
          this.interactions.push({ interactionId: entry.interactionId, duration: entry.duration });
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
    const lcp = computeLcp(this.lcpTimes);
    return {
      url: location.href,
      title: document.title,
      origin: location.origin,
      lcp: msToS(lcp),
      fcp: msToS(this.fcp),
      cls: this.shifts.length === 0 && this.fcp === null ? null : computeCls(this.shifts),
      inp: inp.value,
      ttfb: computeTtfb(nav),
      // TBT is only meaningful once the page has finished loading.
      tbt: afterLoad ? computeTbt(this.longTasks.map((l) => l.duration)) : null,
      navTiming: computeNavTiming(nav),
      interacted: inp.count > 0,
      // Only `partial` if we started late *and* the buffered entries did not
      // recover first paint — otherwise nothing was actually missed.
      partial: this.startedLate && this.fcp === null && !this.softNav,
      softNav: this.softNav,
      lcpElement: this.lcpElement,
      deviceCores: navigator.hardwareConcurrency ?? null,
      deviceMemoryGb: (navigator as NavigatorWithMemory).deviceMemory ?? null,
      network: this.network(),
      resources: this.resources(),
      longTasks: this.longTasks.map((l) => ({ startTime: Math.round(l.startTime), duration: Math.round(l.duration) })),
      env: this.env,
      loaded: afterLoad,
      https: location.protocol === 'https:',
      headSignals: this.headSignals(),
    };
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

    return {
      hasTitle: document.title.trim().length > 0,
      hasMetaDescription: !!document.querySelector('meta[name="description"]'),
      hasLangAttr: !!document.documentElement.getAttribute('lang'),
      hasViewportMeta: !!document.querySelector('meta[name="viewport"]'),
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

interface LayoutShift extends PerformanceEntry {
  readonly value: number;
  readonly hadRecentInput: boolean;
}
/** PerformanceEventTiming + interactionId (not in all TS DOM libs yet). */
interface InteractionTiming extends PerformanceEntry {
  readonly interactionId?: number;
  readonly duration: number;
}
/** LCP entry carries the element that painted (not in all TS DOM libs yet). */
interface LargestContentfulPaint extends PerformanceEntry {
  readonly element?: Element | null;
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
