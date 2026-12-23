import { vi } from 'vitest';

/**
 * A fake Performance Timeline that both PerfLens and the real `web-vitals`
 * library can be driven through, so the two can be fed byte-identical entries and
 * their outputs diffed (see `accuracy.test.ts`).
 *
 * This exists because the old "accuracy gate" compared PerfLens against
 * hand-written expected values — which only ever proves the code matches the
 * test author's understanding of the spec. It cannot catch a misunderstanding,
 * and it did not: INP was computed as a plain maximum for months.
 *
 * Fidelity notes, because a harness that lies makes the differential worthless:
 *  - `durationThreshold` is honoured. Chrome filters `event` entries below it
 *    before they reach the observer, at 104ms unless told otherwise, and web-vitals depends on that: it runs one
 *    observer at threshold 40 for INP candidates and another at 0 to count
 *    interactions. A harness that delivered everything to both would silently
 *    change the algorithm under test.
 *  - `buffered: true` replays entries emitted before the observer registered.
 *  - `requestIdleCallback` is installed and runs synchronously, because
 *    web-vitals defers entry processing through it.
 */

export interface FakeEntry {
  readonly entryType: string;
  readonly name?: string;
  readonly startTime: number;
  readonly duration?: number;
  readonly [key: string]: unknown;
}

interface Registered {
  readonly types: Set<string>;
  readonly cb: (list: { getEntries: () => FakeEntry[] }) => void;
  readonly durationThreshold: number;
  disconnected: boolean;
}

export interface PerfEnv {
  /** Deliver entries to every observer watching this type, as one callback. */
  emit(entries: readonly FakeEntry[]): void;
  /**
   * Deliver entries one observer-callback at a time, as Chrome does for
   * per-frame entry types.
   *
   * Not interchangeable with `emit`: web-vitals' CLS handler samples the session
   * value *once after* processing a whole batch, so cramming a 7-second sequence
   * of layout shifts into a single callback makes it miss a peak that occurred
   * mid-batch. That is not a bug in either implementation — it is the harness
   * describing a delivery pattern the browser never produces.
   */
  emitEach(entries: readonly FakeEntry[]): void;
  /** Let queued microtasks and idle callbacks run. */
  flush(): Promise<void>;
  /** Everything emitted so far, for `buffered: true` replay. */
  readonly emitted: FakeEntry[];
  restore(): void;
}

export const SUPPORTED_TYPES = [
  'paint', 'largest-contentful-paint', 'layout-shift', 'event', 'first-input',
  'longtask', 'long-animation-frame', 'navigation', 'resource',
  'soft-navigation', 'interaction-contentful-paint', 'visibility-state',
];

/** A complete-looking navigation entry; override any field per test. */
export function navEntry(over: Partial<FakeEntry> = {}): FakeEntry {
  return {
    entryType: 'navigation',
    name: 'https://acme.com/',
    startTime: 0,
    duration: 2100,
    activationStart: 0,
    fetchStart: 10,
    domainLookupStart: 15,
    domainLookupEnd: 25,
    connectStart: 25,
    connectEnd: 50,
    secureConnectionStart: 30,
    requestStart: 50,
    responseStart: 100,
    responseEnd: 150,
    domInteractive: 400,
    domComplete: 900,
    loadEventStart: 950,
    loadEventEnd: 1000,
    type: 'navigate',
    toJSON: () => ({}),
    ...over,
  };
}

/**
 * Install the fake timeline. Call `restore()` afterwards.
 *
 * `nav` is returned from `getEntriesByType('navigation')`; `resources` from
 * `getEntriesByType('resource')`.
 */
export function installPerfEnv(
  nav: FakeEntry | null = navEntry(),
  resources: readonly FakeEntry[] = [],
): PerfEnv {
  const observers: Registered[] = [];
  const emitted: FakeEntry[] = [];

  const deliver = (reg: Registered, entries: readonly FakeEntry[]): void => {
    const matching = entries.filter(
      (e) =>
        reg.types.has(e.entryType) &&
        // Chrome drops `event` entries shorter than the requested threshold
        // before the observer ever sees them.
        (e.entryType !== 'event' || (e.duration ?? 0) >= reg.durationThreshold),
    );
    if (matching.length === 0) return;
    reg.cb({ getEntries: () => [...matching] });
  };

  class FakeObserver {
    static supportedEntryTypes = SUPPORTED_TYPES;
    private readonly reg: Registered;

    constructor(cb: (list: { getEntries: () => FakeEntry[] }) => void) {
      this.reg = { types: new Set(), cb, durationThreshold: 104, disconnected: false };
      observers.push(this.reg);
    }

    observe(init: { type?: string; buffered?: boolean; durationThreshold?: number }): void {
      if (init.type) this.reg.types.add(init.type);
      if (typeof init.durationThreshold === 'number') {
        (this.reg as { durationThreshold: number }).durationThreshold = init.durationThreshold;
      }
      if (init.buffered && emitted.length > 0) deliver(this.reg, emitted);
    }

    takeRecords(): FakeEntry[] {
      return [];
    }

    disconnect(): void {
      this.reg.disconnected = true;
    }
  }

  const realObserver = globalThis.PerformanceObserver;
  const realRic = (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback;
  const realCic = (globalThis as { cancelIdleCallback?: unknown }).cancelIdleCallback;
  const realEventTiming = (globalThis as { PerformanceEventTiming?: unknown }).PerformanceEventTiming;

  globalThis.PerformanceObserver = FakeObserver as unknown as typeof PerformanceObserver;

  // web-vitals defers entry processing through requestIdleCallback; running it
  // synchronously makes the differential deterministic instead of timing-dependent.
  (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback = (
    cb: (deadline: { didTimeout: boolean; timeRemaining: () => number }) => void,
  ): number => {
    cb({ didTimeout: false, timeRemaining: () => 50 });
    return 1;
  };
  (globalThis as { cancelIdleCallback?: unknown }).cancelIdleCallback = (): void => {};

  // onINP refuses to run unless the browser advertises interactionId support, and
  // it feature-detects with `'interactionId' in PerformanceEventTiming.prototype`.
  // A class *field* is an own property of instances, not of the prototype, so it
  // has to be assigned to the prototype explicitly or onINP silently returns and
  // every INP comparison below becomes vacuous.
  class FakeEventTiming {}
  (FakeEventTiming.prototype as { interactionId?: number }).interactionId = 0;
  (globalThis as { PerformanceEventTiming?: unknown }).PerformanceEventTiming = FakeEventTiming;

  // onCLS defers registration through a double requestAnimationFrame. jsdom's own
  // rAF is genuinely asynchronous, which let entries be emitted before the
  // observer existed — the reference then saw only the tail of a layout-shift
  // sequence. Overridden unconditionally so ordering is deterministic.
  const realRaf = globalThis.requestAnimationFrame;
  (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = (
    cb: FrameRequestCallback,
  ): number => {
    cb(0);
    return 1;
  };

  const getByType = vi.fn((type: string): FakeEntry[] => {
    if (type === 'navigation') return nav ? [nav] : [];
    if (type === 'resource') return [...resources];
    return emitted.filter((e) => e.entryType === type);
  });
  const spy = vi
    .spyOn(performance, 'getEntriesByType')
    .mockImplementation(getByType as unknown as typeof performance.getEntriesByType);

  // The collector looks the LCP resource up by name rather than copying the page's
  // whole resource list — a real API, and one this harness has to answer or LCP
  // attribution silently reports no resource phases at all.
  const byNameSpy = vi.spyOn(performance, 'getEntriesByName').mockImplementation(
    ((name: string, type?: string) => {
      const pool = [...(nav ? [nav] : []), ...resources, ...emitted];
      return pool.filter((e) => e.name === name && (type === undefined || e.entryType === type));
    }) as unknown as typeof performance.getEntriesByName,
  );

  return {
    emitted,
    emit(entries) {
      emitted.push(...entries);
      for (const reg of observers) {
        if (!reg.disconnected) deliver(reg, entries);
      }
    },
    emitEach(entries) {
      for (const entry of entries) this.emit([entry]);
    },
    async flush() {
      // Microtasks (web-vitals' queueMicrotask hop) then a macrotask, in case
      // anything fell back to setTimeout.
      for (let i = 0; i < 20; i++) await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      for (let i = 0; i < 20; i++) await Promise.resolve();
    },
    restore() {
      spy.mockRestore();
      byNameSpy.mockRestore();
      (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = realRaf;
      globalThis.PerformanceObserver = realObserver;
      (globalThis as { requestIdleCallback?: unknown }).requestIdleCallback = realRic;
      (globalThis as { cancelIdleCallback?: unknown }).cancelIdleCallback = realCic;
      (globalThis as { PerformanceEventTiming?: unknown }).PerformanceEventTiming = realEventTiming;
    },
  };
}

/**
 * Event-timing entries for one interaction, as Chrome emits them: several event
 * entries sharing an `interactionId`, the longest of which is the interaction's
 * latency.
 *
 * `interactionId`s are generated with Chrome's stride of 7. This matters: the
 * web-vitals interaction *count* is estimated from the observed id range as
 * `(max - min) / 7 + 1`, so ids numbered 1, 2, 3 would make the reference
 * implementation disagree for a reason that has nothing to do with either
 * implementation being wrong.
 */
export function interaction(index: number, durations: readonly number[], startTime = 100): FakeEntry[] {
  const interactionId = 7 * (index + 1);
  return durations.map((duration, i) => ({
    entryType: 'event',
    name: i === 0 ? 'pointerdown' : i === 1 ? 'pointerup' : 'click',
    startTime: startTime + i,
    duration,
    interactionId,
    processingStart: startTime + i + 1,
    processingEnd: startTime + i + 2,
    cancelable: true,
  }));
}

/** `count` interactions, each a single event entry of the given duration. */
export function interactions(durations: readonly number[], startTime = 100): FakeEntry[] {
  return durations.flatMap((d, i) => interaction(i, [d], startTime + i * 10));
}

export function lcpEntry(startTime: number): FakeEntry {
  return {
    entryType: 'largest-contentful-paint',
    name: '',
    startTime,
    duration: 0,
    renderTime: startTime,
    size: 1000,
    element: null,
  };
}

export function shiftEntry(startTime: number, value: number, hadRecentInput = false): FakeEntry {
  return { entryType: 'layout-shift', name: '', startTime, duration: 0, value, hadRecentInput };
}

export function fcpEntry(startTime: number): FakeEntry {
  return { entryType: 'paint', name: 'first-contentful-paint', startTime, duration: 0 };
}
