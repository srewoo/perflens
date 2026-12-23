import type { ResourceEntry } from '../shared/messages';
import type { ResourceTimingWithBlocking } from './dom-types';
import type { MeasurementWindow } from './measurement-window';
import { safeObserve } from './observe';

/**
 * Requests retained. The browser's own buffer stops at 250, which an ordinary
 * dashboard exceeds before it finishes loading; everything after that would be
 * missing from the page weight with nothing to say so.
 */
const MAX_RESOURCES = 1500;

/** Subresource requests belonging to the current window. */
export class ResourceLog {
  private readonly seen: PerformanceResourceTiming[] = [];
  /** Some requests were never seen, so totals are a minimum. */
  truncated = false;

  constructor(private readonly window_: MeasurementWindow) {
    safeObserve('resource', (entries, dropped) => {
      if (dropped > 0) this.truncated = true;
      for (const entry of entries) {
        if (this.seen.length >= MAX_RESOURCES) {
          this.truncated = true;
          return;
        }
        this.seen.push(entry as PerformanceResourceTiming);
      }
    });
  }

  /**
   * Raw entries for this window. A route change only counts what it fetched itself:
   * charging it for the original page load would make every route look as heavy as
   * the first.
   */
  entries(): PerformanceResourceTiming[] {
    // The observer is asynchronous, so just after injection the browser's buffer can
    // still be ahead of ours.
    const buffered = performance.getEntriesByType('resource');
    const all = buffered.length > this.seen.length ? buffered : this.seen;
    const { origin } = this.window_;
    return origin === 0 ? [...all] : all.filter((e) => e.startTime >= origin);
  }

  /** The entry for one URL, latest first. Null when it was never fetched. */
  find(url: string): PerformanceResourceTiming | null {
    const matches = performance.getEntriesByName(url, 'resource') as PerformanceResourceTiming[];
    return matches.at(-1) ?? this.seen.filter((e) => e.name === url).at(-1) ?? null;
  }
}

/**
 * The page's own HTML as a request, so it counts towards weight and shows on the
 * waterfall. A navigation entry's duration runs to the end of the load, so its end here
 * is when the response finished.
 */
export function documentEntry(nav: PerformanceNavigationTiming): ResourceEntry {
  return {
    name: nav.name,
    initiatorType: 'navigation',
    transferSize: nav.transferSize,
    encodedBodySize: nav.encodedBodySize,
    decodedBodySize: nav.decodedBodySize,
    duration: Math.round(nav.responseEnd),
    startTime: 0,
    renderBlocking: false,
    crossOrigin: false,
    redirected: nav.redirectEnd - nav.redirectStart > 0,
    delivery: deliveryOf(nav as unknown as ResourceTimingWithBlocking),
    ttfbMs: nav.responseStart > 0 ? Math.round(nav.responseStart) : null,
  };
}

/** Reduce raw timing entries to what scoring and the waterfall need. */
export function toResourceEntries(
  entries: readonly PerformanceResourceTiming[],
  origin: number,
): ResourceEntry[] {
  return entries.map((e) => {
    const crossOrigin = isCrossOrigin(e.name);
    return {
      name: e.name,
      initiatorType: e.initiatorType,
      transferSize: e.transferSize,
      encodedBodySize: e.encodedBodySize,
      decodedBodySize: e.decodedBodySize,
      duration: Math.round(e.duration),
      startTime: Math.round(e.startTime - origin),
      renderBlocking: (e as ResourceTimingWithBlocking).renderBlockingStatus === 'blocking',
      crossOrigin,
      redirected: e.redirectEnd - e.redirectStart > 0,
      delivery: deliveryOf(e as ResourceTimingWithBlocking),
      ttfbMs: e.responseStart > 0 ? Math.max(0, Math.round(e.responseStart - e.startTime)) : null,
    };
  });
}

/**
 * Network or cache. A cached response transfers nothing but still has a body size;
 * when the browser hides both, the answer is unknown rather than "cached".
 */
export function deliveryOf(
  e: Pick<ResourceTimingWithBlocking, 'transferSize' | 'decodedBodySize' | 'deliveryType'>,
): 'network' | 'cache' | 'unknown' {
  if (e.deliveryType === 'cache') return 'cache';
  if (e.transferSize > 0) return 'network';
  return e.decodedBodySize > 0 ? 'cache' : 'unknown';
}

function isCrossOrigin(url: string): boolean {
  try {
    return new URL(url).origin !== location.origin;
  } catch {
    return false; // opaque/blob URL
  }
}
