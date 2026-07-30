// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Collector } from './observers';

describe('Collector Core & Observers', () => {
  let observersCreated: { type?: string | undefined; callback: (list: unknown) => void }[] = [];

  beforeEach(() => {
    observersCreated = [];
    vi.restoreAllMocks();
    Object.defineProperty(document, 'visibilityState', {
      value: 'visible',
      configurable: true,
    });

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
    // Asserted field-by-field rather than as one object: a whole-object equality
    // here fails on every new signal even when nothing is broken, which trains
    // people to update the expectation without reading it.
    expect(snap.headSignals).toMatchObject({
      hasTitle: true,
      hasMetaDescription: true,
      hasLangAttr: true,
      hasViewportMeta: true,
      imageCount: 0,
      imagesMissingAlt: 0,
      belowFoldSamples: [],
      renderedSmallerSamples: [],
    });
  });

  it('collects the SEO and markup signals behind the check set', () => {
    document.head.innerHTML = `
      <meta charset="utf-8">
      <meta name="description" content="A test page description">
      <meta name="viewport" content="width=device-width, user-scalable=no">
      <link rel="canonical" href="https://acme.com/">
      <link rel="icon" href="/favicon.ico">
      <script type="application/ld+json">{}</script>
      <script src="/blocking.js"></script>
    `;
    document.body.innerHTML = `
      <h1>One</h1><h1>Two</h1>
      <a href="https://x.com" target="_blank">unsafe</a>
      <a href="https://y.com" target="_blank" rel="noopener">safe</a>
      <a href="javascript:void 0">bad</a>
    `;

    const snap = new Collector().snapshot();
    const h = snap.headSignals;

    expect(h.hasCharset).toBe(true);
    expect(h.hasCanonical).toBe(true);
    expect(h.hasFavicon).toBe(true);
    expect(h.hasStructuredData).toBe(true);
    expect(h.h1Count).toBe(2);
    expect(h.blocksZoom).toBe(true);
    expect(h.blockingHeadScripts).toBe(1);
    expect(h.unsafeBlankLinks).toBe(1); // the rel="noopener" one does not count
    expect(h.javascriptLinks).toBe(1);
    expect(h.descriptionLength).toBe('A test page description'.length);
    expect(h.domElements).toBeGreaterThan(0);
    expect(h.domDepth).toBeGreaterThan(1);
  });

  it('treats maximum-scale=1 as blocking zoom, like user-scalable=no', () => {
    document.head.innerHTML = '<meta name="viewport" content="width=device-width, maximum-scale=1">';
    expect(new Collector().snapshot().headSignals.blocksZoom).toBe(true);
  });

  it('reads noindex from the robots meta', () => {
    document.head.innerHTML = '<meta name="robots" content="NOINDEX, nofollow">';
    expect(new Collector().snapshot().headSignals.noindex).toBe(true);
  });

  /** What the MAIN-world nav probe posts when the page's router navigates. */
  function navMessage(url: string): void {
    const event = new MessageEvent('message', { data: { source: 'perflens-nav', url } });
    Object.defineProperty(event, 'source', { value: window });
    window.dispatchEvent(event);
  }

  describe('soft navigation', () => {
    // The collector cannot detect route changes itself: it lives in the isolated
    // world, where `history` is a different object than the page's router calls.
    // It patched `history.pushState` there for a while, which passed in jsdom —
    // one realm — and never once fired in a real browser.
    it('starts a new window when the MAIN-world probe reports a new route', () => {
      const collector = new Collector();
      expect(collector.snapshot().softNav).toBe(false);

      navMessage('http://localhost/page2');
      expect(collector.snapshot().softNav).toBe(true);
    });

    it('ignores a same-route report so query-param churn cannot reset the window', () => {
      // Routers call replaceState constantly to sync filters, scroll and
      // analytics params. Treating those as navigations would restart the CLS
      // window every few hundred ms and no reading could ever accumulate.
      const collector = new Collector();
      navMessage('http://localhost/?filter=all&utm=x');
      navMessage('http://localhost/?filter=mine');
      expect(collector.snapshot().softNav).toBe(false);
    });

    it('treats a hash change as a route change, for hash routers', () => {
      const collector = new Collector();
      navMessage('http://localhost/#/settings');
      expect(collector.snapshot().softNav).toBe(true);
    });

    it('still detects back/forward without the MAIN-world probe', () => {
      // popstate is a real DOM event and reaches the isolated world, so it is
      // the fallback if page CSP blocks the MAIN-world script.
      const collector = new Collector();
      history.pushState({}, '', '/elsewhere');
      window.dispatchEvent(new PopStateEvent('popstate'));
      expect(collector.snapshot().softNav).toBe(true);
    });
  });

  describe('back/forward cache', () => {
    it('opens a new window and reports no paint metrics after a restore', () => {
      // A bfcache restore hands back a built page: nothing is fetched, parsed or
      // painted. Carrying the original LCP over would report a load that never
      // happened.
      const collector = new Collector();
      observersCreated
        .find((o) => o.type === 'paint')
        ?.callback({ getEntries: () => [{ name: 'first-contentful-paint', startTime: 250 }] });
      expect(collector.snapshot().fcp).toBe(0.25);

      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));

      const snap = collector.snapshot();
      expect(snap.restoredFromCache).toBe(true);
      expect(snap.fcp).toBeNull();
      expect(snap.lcp).toBeNull();
      // Not a route change — the URL never moved.
      expect(snap.softNav).toBe(false);
    });

    it('ignores an ordinary pageshow', () => {
      const collector = new Collector();
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
      expect(collector.snapshot().restoredFromCache).toBe(false);
    });
  });

  describe('backgrounded tabs', () => {
    /**
     * Hide the tab at timeline position `at`. The time comes from the event's
     * own `timeStamp` — the same basis web-vitals uses, and the one the accuracy
     * gate diffs against. jsdom fills `timeStamp` with an epoch-based number, so
     * it is set explicitly or "hidden" would land far in the future.
     */
    function hide(at: number): void {
      Object.defineProperty(document, 'visibilityState', {
        value: 'hidden',
        configurable: true,
      });
      const event = new Event('visibilitychange');
      Object.defineProperty(event, 'timeStamp', { value: at });
      document.dispatchEvent(event);
    }

    function firePaint(collector: Collector, startTime: number): void {
      void collector;
      observersCreated
        .find((o) => o.type === 'paint')
        ?.callback({ getEntries: () => [{ name: 'first-contentful-paint', startTime }] });
    }

    it('discards a paint that fired after the tab went hidden', () => {
      // A background tab defers rendering while the timeline keeps running, so
      // its first paint lands wherever the user happened to come back. Reporting
      // that as the real FCP scored every background-loaded tab at zero.
      const collector = new Collector();
      hide(500);
      firePaint(collector, 900);

      const snap = collector.snapshot();
      expect(snap.fcp).toBeNull();
      expect(snap.backgrounded).toBe(true);
    });

    it('keeps a paint that fired while the tab was still visible', () => {
      const collector = new Collector();
      hide(500);
      firePaint(collector, 250);

      const snap = collector.snapshot();
      expect(snap.fcp).toBe(0.25);
      expect(snap.backgrounded).toBe(false);
    });

    it('discards every paint when the page loaded hidden', () => {
      Object.defineProperty(document, 'visibilityState', {
        value: 'hidden',
        configurable: true,
      });
      const collector = new Collector();
      firePaint(collector, 120);

      observersCreated
        .find((o) => o.type === 'largest-contentful-paint')
        ?.callback({ getEntries: () => [{ startTime: 400 }] });

      const snap = collector.snapshot();
      expect(snap.fcp).toBeNull();
      expect(snap.lcp).toBeNull();
      expect(snap.backgrounded).toBe(true);
      // Not blamed on late injection — that would be the wrong explanation.
      expect(snap.partial).toBe(false);
    });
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
