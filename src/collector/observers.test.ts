// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Collector } from './observers';

describe('Collector Core & Observers', () => {
  let observersCreated: { type?: string | undefined; callback: (list: unknown) => void }[] = [];

  beforeEach(() => {
    observersCreated = [];

    globalThis.PerformanceObserver = class FakeObserver {
      static supportedEntryTypes = ['paint', 'largest-contentful-paint', 'layout-shift', 'event', 'longtask', 'navigation'];
      private cb: (list: unknown) => void;
      constructor(cb: (list: unknown) => void) {
        this.cb = cb;
      }
      observe(init?: { type?: string }) {
        observersCreated.push({ type: init?.type, callback: this.cb });
      }
      disconnect() {}
    } as unknown as typeof PerformanceObserver;

    vi.spyOn(performance, 'getEntriesByType').mockImplementation((type: string) => {
      if (type === 'navigation') {
        return [
          {
            entryType: 'navigation',
            startTime: 0,
            duration: 1200,
            name: 'http://localhost/',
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
            domContentLoadedEventStart: 500,
            domContentLoadedEventEnd: 520,
            domComplete: 900,
            loadEventStart: 950,
            loadEventEnd: 1000,
            transferSize: 15000,
            encodedBodySize: 12000,
            decodedBodySize: 45000,
            redirectCount: 0,
            type: 'navigate',
            toJSON: () => ({}),
          } as unknown as PerformanceNavigationTiming,
        ];
      }
      if (type === 'resource') {
        return [
          {
            entryType: 'resource',
            name: 'http://localhost/style.css',
            initiatorType: 'link',
            startTime: 120,
            duration: 50,
            transferSize: 3000,
            encodedBodySize: 2500,
            decodedBodySize: 8000,
            redirectStart: 0,
            redirectEnd: 0,
            renderBlockingStatus: 'blocking',
            toJSON: () => ({}),
          } as unknown as PerformanceResourceTiming,
        ];
      }
      return [];
    });

    document.head.innerHTML = `
      <meta name="description" content="A test page description">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
    `;
    document.title = 'Test Suite Page';
    document.documentElement.setAttribute('lang', 'en');
  });

  it('initializes collectors, registers observers, and takes a complete snapshot', () => {
    const collector = new Collector();

    const paintObserver = observersCreated.find((o) => o.type === 'paint');
    if (paintObserver) {
      paintObserver.callback({
        getEntries: () => [{ name: 'first-contentful-paint', startTime: 250 }],
      });
    }

    const lcpObserver = observersCreated.find((o) => o.type === 'largest-contentful-paint');
    if (lcpObserver) {
      lcpObserver.callback({
        getEntries: () => [{ startTime: 1200 }],
      });
    }

    const clsObserver = observersCreated.find((o) => o.type === 'layout-shift');
    if (clsObserver) {
      clsObserver.callback({
        getEntries: () => [
          { startTime: 300, value: 0.02, hadRecentInput: false },
          { startTime: 600, value: 0.03, hadRecentInput: false },
        ],
      });
    }

    const inpObserver = observersCreated.find((o) => o.type === 'event');
    if (inpObserver) {
      inpObserver.callback({
        getEntries: () => [{ interactionId: 1, duration: 80, startTime: 200 }],
      });
    }

    const longTaskObserver = observersCreated.find((o) => o.type === 'longtask');
    if (longTaskObserver) {
      longTaskObserver.callback({
        getEntries: () => [{ duration: 120, startTime: 100 }],
      });
    }

    const snap = collector.snapshot();

    expect(snap.title).toBe('Test Suite Page');
    expect(snap.fcp).toBe(0.25);
    expect(snap.lcp).toBe(1.2);
    expect(snap.cls).toBe(0.05);
    expect(snap.inp).toBe(80);
    expect(snap.ttfb).toBe(100);
    expect(snap.tbt).toBe(70);
    expect(snap.interacted).toBe(true);
    expect(snap.loaded).toBe(true);
    expect(snap.resources).toHaveLength(1);
    expect(snap.resources[0]?.renderBlocking).toBe(true);
    expect(snap.headSignals).toEqual({
      hasTitle: true,
      hasMetaDescription: true,
      hasLangAttr: true,
      hasViewportMeta: true,
      imageCount: 0,
      imagesMissingAlt: 0,
      imagesMissingDimensions: 0,
      imagesBelowFoldNotLazy: 0,
      imagesRenderedMuchSmaller: 0,
      imagesWrongAspect: 0,
      belowFoldSamples: [],
      renderedSmallerSamples: [],
    });
  });

  it('detects soft navigations via history API patching', () => {
    const collector = new Collector();
    expect(collector.snapshot().softNav).toBe(false);

    history.pushState({ page: 2 }, 'Page 2', '/page2');
    expect(collector.snapshot().softNav).toBe(true);
  });

  it('updates environment hints when perflens-env message is received', () => {
    const collector = new Collector();

    const event = new MessageEvent('message', {
      data: {
        source: 'perflens-env',
        hints: { frameworks: ['Vue'], hmr: true, sourcemaps: false, devGlobals: [] },
      },
    });
    Object.defineProperty(event, 'source', { value: window });

    window.dispatchEvent(event);

    const snap = collector.snapshot();
    expect(snap.env.frameworks).toEqual(['Vue']);
    expect(snap.env.hmr).toBe(true);
  });
});
