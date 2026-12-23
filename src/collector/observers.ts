import type { CollectorSnapshot, EnvHints, MetricAttribution } from '../shared/messages';
import { computeLcpSubparts } from './attribution-metrics';
import {
  activationOffset, computeNavTiming, computeTbt, computeTtfb, msToS, type NavLike,
} from './compute';
import { deviceMemoryGb, heapSample, networkKind } from './device';
import type { ResourceTimingWithBlocking } from './dom-types';
import { sanitizeEnvHints } from './env-hints';
import { InteractionTracker } from './interaction-tracker';
import { MainThreadTracker } from './main-thread-tracker';
import { MeasurementWindow } from './measurement-window';
import { collectHeadSignals } from './page-signals';
import { PaintTracker, type PaintReading } from './paint-tracker';
import { ResourceLog, deliveryOf, toResourceEntries } from './resource-log';
import { ShiftTracker } from './shift-tracker';

/**
 * How long after a route change main-thread blocking counts towards TBT.
 *
 * A page load has a `load` event to end the window; a route change has nothing
 * equivalent. Five seconds covers the fetch-and-render work a route does without
 * charging it for whatever the user does next.
 */
export const SOFT_TBT_WINDOW_MS = 5000;

const EMPTY_ENV: EnvHints = {
  frameworks: [], hmr: false, sourcemaps: false, devGlobals: [],
  jsErrors: 0, deprecations: [], probed: false,
};

/**
 * The collector core (PRD §11, R-M7): registers observers and buffers the minimum
 * needed to compute Web Vitals. No analysis here; scoring and findings load in the
 * surfaces. Definitions follow Google's web-vitals library, and NFR-7 pins accuracy
 * against it (see `accuracy.test.ts`).
 */
export class Collector {
  private readonly startedLate = document.readyState !== 'loading';
  private readonly window_ = new MeasurementWindow();
  private readonly paint = new PaintTracker(this.window_);
  private readonly shifts = new ShiftTracker(this.window_);
  private readonly interactions = new InteractionTracker(this.window_);
  private readonly mainThread = new MainThreadTracker(this.window_);
  private readonly resources = new ResourceLog(this.window_);
  private env: EnvHints = EMPTY_ENV;

  constructor() {
    this.listenForEnvHints();
  }

  snapshot(): CollectorSnapshot {
    this.window_.syncRoute();
    // Ask the page-world probe for fresh hints. They arrive after this reading, so
    // each one carries the previous answer — fine for facts that change slowly.
    this.requestEnvHints();

    const { window_, paint } = this;
    const nav = navigationEntry();
    // A prerendered page began loading before the user asked for it, so paint times
    // are rebased on activation. Irrelevant once a new window has opened.
    const offset = window_.origin === 0 ? activationOffset(nav) : 0;
    const paints = rebase(paint.read(), offset);
    const ttfb = window_.softNav ? null : computeTtfb(nav);
    const inp = this.interactions.read();
    const entries = this.resources.entries();
    const loaded = nav ? nav.loadEventEnd > 0 : false;
    const observedMs = Math.round(performance.now() - window_.origin);

    return {
      url: location.href,
      title: document.title,
      origin: location.origin,
      https: location.protocol === 'https:',
      lcp: msToS(paints.lcp),
      fcp: msToS(paints.fcp),
      cls: !this.shifts.observedAny && paints.fcp === null ? null : this.shifts.value,
      inp: inp.value,
      ttfb,
      tbt: this.blockingTime(nav, loaded, observedMs),
      attribution: this.attribution(paints.lcp, ttfb, inp.value),
      navTiming: computeNavTiming(nav),
      interacted: inp.count > 0,
      partial: this.isPartial(paints),
      ...this.windowFacts(),
      lcpElement: paint.lcpElement,
      deviceCores: navigator.hardwareConcurrency ?? null,
      deviceMemoryGb: deviceMemoryGb(),
      network: networkKind(),
      memory: heapSample(),
      documentFromCache: documentFromCache(nav),
      resources: toResourceEntries(entries, window_.origin),
      longTasks: this.mainThread.longTasks().map((t) => ({
        startTime: Math.round(t.startTime), duration: Math.round(t.duration),
      })),
      loaf: this.mainThread.loaf(),
      env: this.env,
      loaded,
      observedMs,
      headSignals: collectHeadSignals(entries, paint.lcpUrl),
    };
  }

  private windowFacts(): Pick<
    CollectorSnapshot, 'softNav' | 'softPaint' | 'backgrounded' | 'restoredFromCache'
  > {
    return {
      softNav: this.window_.softNav,
      ...(this.window_.softNav ? { softPaint: this.paint.softState } : {}),
      backgrounded: this.window_.paintHidden,
      restoredFromCache: this.window_.restoredFromCache,
    };
  }

  /**
   * Total blocking time over the window that has a defined end: up to `load` for a
   * page load, or the first seconds after a route change. Null until that end is
   * reached, because a sum over an unfinished window is not yet a measurement.
   */
  private blockingTime(nav: NavLike | null, loaded: boolean, observedMs: number): number | null {
    if (this.window_.restoredFromCache) return null;
    if (this.window_.softNav) {
      return observedMs >= SOFT_TBT_WINDOW_MS
        ? computeTbt(this.mainThread.longTasks(), SOFT_TBT_WINDOW_MS)
        : null;
    }
    return loaded && nav ? computeTbt(this.mainThread.longTasks(), nav.loadEventEnd) : null;
  }

  private attribution(
    lcp: number | null, ttfb: number | null, inp: number | null,
  ): MetricAttribution {
    const worst = this.interactions.worst(inp);
    // Phases of a load exist only where there was one to decompose.
    const url = this.paint.lcpUrl;
    const hardLoad = lcp !== null && ttfb !== null && !this.window_.restoredFromCache;
    return {
      lcp: hardLoad ? computeLcpSubparts(lcp, ttfb, url ? this.resources.find(url) : null, 0) : null,
      inp: worst?.phases ?? null,
      inpTarget: worst?.target ?? null,
      cls: this.shifts.ranked(),
    };
  }

  /**
   * Only partial if we started late *and* the buffered entries did not recover first
   * paint; otherwise nothing was missed. A backgrounded tab also has no FCP, but for
   * an unrelated reason that must not be blamed on late injection.
   */
  private isPartial(paints: PaintReading): boolean {
    return this.startedLate && paints.fcp === null
      && !this.window_.softNav && !this.window_.paintHidden;
  }

  private requestEnvHints(): void {
    window.postMessage({ source: 'perflens-env-request' }, location.origin);
  }

  /**
   * `window.postMessage` is the page's own message bus, and the isolated world cannot
   * tell our probe's message from one the page sent itself. The payload is validated
   * and clamped, or any site could declare itself a development build and so decline
   * to be graded.
   */
  private listenForEnvHints(): void {
    window.addEventListener('message', (e: MessageEvent) => {
      const d = e.data as { source?: string; hints?: unknown } | null;
      if (e.source !== window || d?.source !== 'perflens-env') return;
      const hints = sanitizeEnvHints(d.hints);
      if (hints) this.env = hints;
    });
  }
}

function navigationEntry(): PerformanceNavigationTiming | null {
  return performance.getEntriesByType('navigation')[0] ?? null;
}

function documentFromCache(nav: PerformanceNavigationTiming | null): boolean | null {
  if (!nav) return null;
  const delivery = deliveryOf(nav as unknown as ResourceTimingWithBlocking);
  return delivery === 'unknown' ? null : delivery === 'cache';
}

/** Shift paints left by the prerender activation offset. */
function rebase(paints: PaintReading, offset: number): PaintReading {
  const shift = (v: number | null): number | null => (v === null ? null : Math.max(0, v - offset));
  return { fcp: shift(paints.fcp), lcp: shift(paints.lcp) };
}
