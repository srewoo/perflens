// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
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
    vi.spyOn(performance, 'now').mockReturnValue(5000);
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
    // The page's own HTML comes first, so it counts towards weight.
    expect(snap.resources.map((r) => r.initiatorType)).toEqual(['navigation', 'link']);
    expect(snap.resources[1]?.renderBlocking).toBe(true);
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

  describe('route changes', () => {
    /**
     * jsdom has no Navigation API, so this stands in for the one event target the
     * collector listens on. The page's own pushState fires it in every world.
     */
    function installNavigation(): (url: string, navigationType?: string) => void {
      const target = new EventTarget();
      (window as unknown as { navigation: EventTarget }).navigation = target;
      return (url, navigationType = 'push') => {
        history.replaceState({}, '', url);
        target.dispatchEvent(Object.assign(new Event('currententrychange'), { navigationType }));
      };
    }
    let navigate: ReturnType<typeof installNavigation>;

    beforeEach(() => {
      history.replaceState({}, '', '/');
      navigate = installNavigation();
      Object.defineProperty(document, 'readyState', { value: 'complete', configurable: true });
    });
    afterEach(() => {
      delete (window as unknown as { navigation?: EventTarget }).navigation;
      delete (document as unknown as { readyState?: string }).readyState;
      history.replaceState({}, '', '/');
    });

    it('starts a new window on a new route, without patching history', () => {
      const pushState = history.pushState;
      const collector = new Collector();
      expect(history.pushState).toBe(pushState);
      expect(collector.snapshot().softNav).toBe(false);

      navigate('/page2');
      expect(collector.snapshot().softNav).toBe(true);
    });

    it('ignores query-param churn so it cannot reset the window', () => {
      const collector = new Collector();
      navigate('/?filter=all&utm=x', 'replace');
      navigate('/?filter=mine', 'replace');
      expect(collector.snapshot().softNav).toBe(false);
    });

    it('treats an address rewritten during load as part of that load', () => {
      Object.defineProperty(document, 'readyState', { value: 'loading', configurable: true });
      const collector = new Collector();
      navigate('/home', 'replace');
      expect(collector.snapshot().softNav).toBe(false);
    });

    it('counts a router hash as a route, but not an in-page anchor', () => {
      const collector = new Collector();
      navigate('/#pricing');
      expect(collector.snapshot().softNav).toBe(false);
      navigate('/#/settings');
      expect(collector.snapshot().softNav).toBe(true);
    });

    it('detects back/forward without the Navigation API', () => {
      delete (window as unknown as { navigation?: EventTarget }).navigation;
      const collector = new Collector();
      history.pushState({}, '', '/elsewhere');
      window.dispatchEvent(new PopStateEvent('popstate'));
      expect(collector.snapshot().softNav).toBe(true);
    });

    it('notices a route change made before it was injected', () => {
      // The document was loaded for "/", so its LCP does not describe this view.
      history.replaceState({}, '', '/already-moved');
      expect(new Collector().snapshot().softNav).toBe(true);
    });

    it('says a route change cannot be painted where the browser has no support', () => {
      const collector = new Collector();
      navigate('/page2');
      expect(collector.snapshot()).toMatchObject({ softPaint: 'unsupported', lcp: null, ttfb: null });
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

  /* ---- retention caps (an always-on content script must stay bounded) ---- */

  describe('buffer retention', () => {
    /** Feed n distinct interactions through the `event` observer. */
    function emitInteractions(count: number, duration: (i: number) => number): void {
      const inp = observersCreated.find((o) => o.type === 'event');
      if (!inp) throw new Error('no event observer registered');
      for (let i = 0; i < count; i += 1) {
        inp.callback({
          getEntries: () => [
            {
              interactionId: (i + 1) * 7,
              duration: duration(i),
              startTime: 200 + i,
              processingStart: 200 + i,
              processingEnd: 200 + i + duration(i),
            },
          ],
        });
      }
    }

    it('reports the same INP after 500 interactions as the unpruned percentile', () => {
      const collector = new Collector();
      // Descending durations, so the 10th-slowest (index 9) is 991.
      emitInteractions(500, (i) => 1000 - i);
      const snap = collector.snapshot();
      // Identical to computeInp over all 500 — pruning the fast tail changed nothing.
      expect(snap.inp).toBe(991);
      expect(snap.interacted).toBe(true);
    });

    it('keeps CLS correct across far more shifts than it could retain', () => {
      const collector = new Collector();
      const cls = observersCreated.find((o) => o.type === 'layout-shift');
      if (!cls) throw new Error('no layout-shift observer registered');
      // 5000 shifts, 200ms apart, so every one lands in a 5s session window.
      // Windows of 25 shifts × 0.001 = 0.025.
      for (let i = 0; i < 5000; i += 1) {
        cls.callback({
          getEntries: () => [{ startTime: 200 * (i + 1), value: 0.001, hadRecentInput: false }],
        });
      }
      expect(collector.snapshot().cls).toBe(0.025);
    });

    it('bounds CLS attribution while still ranking the worst offenders first', () => {
      const collector = new Collector();
      const cls = observersCreated.find((o) => o.type === 'layout-shift');
      if (!cls) throw new Error('no layout-shift observer registered');

      // One heavy shifter plus 900 trivial ones, each a distinct element.
      const heavy = document.createElement('div');
      heavy.id = 'jumpy';
      document.body.appendChild(heavy);
      cls.callback({
        getEntries: () => [
          { startTime: 100, value: 0.4, hadRecentInput: false, sources: [{ node: heavy }] },
        ],
      });
      for (let i = 0; i < 900; i += 1) {
        const el = document.createElement('span');
        el.id = `tiny-${i}`;
        document.body.appendChild(el);
        cls.callback({
          getEntries: () => [
            { startTime: 200 + i, value: 0.0001, hadRecentInput: false, sources: [{ node: el }] },
          ],
        });
      }

      const sources = collector.snapshot().attribution.cls;
      // The worst element survives pruning — that is the whole point of the section.
      expect(sources?.[0]?.selector).toContain('jumpy');
      // And the ranked list stays the small, displayable set it always was.
      expect((sources ?? []).length).toBeLessThanOrEqual(3);
    });

    it('totals repeat movement of one element instead of listing it repeatedly', () => {
      const collector = new Collector();
      const cls = observersCreated.find((o) => o.type === 'layout-shift');
      if (!cls) throw new Error('no layout-shift observer registered');
      const el = document.createElement('div');
      el.id = 'repeat';
      document.body.appendChild(el);
      for (let i = 0; i < 5; i += 1) {
        cls.callback({
          getEntries: () => [
            { startTime: 100 + i, value: 0.01, hadRecentInput: false, sources: [{ node: el }] },
          ],
        });
      }
      const sources = collector.snapshot().attribution.cls ?? [];
      expect(sources).toHaveLength(1);
      expect(sources[0]?.value).toBeCloseTo(0.05, 4);
    });

    it('keeps TBT exact when long tasks outnumber the retention cap', () => {
      const collector = new Collector();
      const longtask = observersCreated.find((o) => o.type === 'longtask');
      if (!longtask) throw new Error('no longtask observer registered');
      vi.spyOn(performance, 'now').mockReturnValue(30_000);
      // Two in-window tasks (60ms blocking total), then 5000 post-load ones that
      // TBT must ignore anyway — and which must not evict the two that count.
      longtask.callback({ getEntries: () => [{ startTime: 100, duration: 80 }] });
      longtask.callback({ getEntries: () => [{ startTime: 300, duration: 80 }] });
      for (let i = 0; i < 5000; i += 1) {
        longtask.callback({ getEntries: () => [{ startTime: 20_000 + i, duration: 200 }] });
      }
      // loadEventEnd is 1000 in the mock nav entry: 30 + 30 = 60ms.
      expect(collector.snapshot().tbt).toBe(60);
    });

    it('counts blocking just after load, and says nothing until that has passed', () => {
      const collector = new Collector();
      observersCreated.find((o) => o.type === 'longtask')
        ?.callback({ getEntries: () => [{ startTime: 1500, duration: 250 }] });
      const now = vi.spyOn(performance, 'now').mockReturnValue(2900);
      expect(collector.snapshot().tbt).toBeNull();
      now.mockReturnValue(3100);
      expect(collector.snapshot().tbt).toBe(200);
    });

    it('does not walk the page again on every reading', () => {
      const collector = new Collector();
      const now = vi.spyOn(performance, 'now').mockReturnValue(5000);
      collector.snapshot();
      const walk = vi.spyOn(document, 'querySelectorAll');
      now.mockReturnValue(6000);
      collector.snapshot();
      expect(walk).not.toHaveBeenCalled();
      now.mockReturnValue(16_000);
      collector.snapshot();
      expect(walk).toHaveBeenCalled();
    });
  });

  /* ---- the postMessage trust boundary ---- */

  describe('env hint validation', () => {
    /**
     * Dispatch a page-originated message. `source` has to be defined rather than
     * assigned — it is getter-only on MessageEvent — and it must be `window`,
     * because that same-window check is the collector's first line of defence.
     */
    function post(data: unknown): void {
      const event = new MessageEvent('message', { data });
      Object.defineProperty(event, 'source', { value: window, configurable: true });
      window.dispatchEvent(event);
    }

    it('accepts a well-formed payload from the probe', () => {
      const collector = new Collector();
      post({
        source: 'perflens-env',
        hints: {
          frameworks: ['React'], hmr: true, sourcemaps: false,
          devGlobals: ['react-renderers'], jsErrors: 2, deprecations: [], probed: true,
        },
      });
      const env = collector.snapshot().env;
      expect(env.frameworks).toEqual(['React']);
      expect(env.hmr).toBe(true);
      expect(env.jsErrors).toBe(2);
      expect(env.probed).toBe(true);
    });

    it('ignores a payload that is not an object, keeping the last good value', () => {
      const collector = new Collector();
      post({
        source: 'perflens-env',
        hints: { frameworks: ['Vue'], hmr: false, sourcemaps: false, devGlobals: [], jsErrors: 0, deprecations: [], probed: true },
      });
      post({ source: 'perflens-env', hints: 'not-an-object' });
      post({ source: 'perflens-env', hints: null });
      expect(collector.snapshot().env.frameworks).toEqual(['Vue']);
    });

    it('coerces hostile field types rather than storing them', () => {
      const collector = new Collector();
      post({
        source: 'perflens-env',
        hints: {
          frameworks: 'React',           // not an array
          hmr: 'yes',                    // truthy string, not true
          devGlobals: [{}, 42, null],    // non-strings
          jsErrors: Number.NaN,
          deprecations: undefined,
          probed: 1,
        },
      });
      const env = collector.snapshot().env;
      expect(env.frameworks).toEqual([]);
      expect(env.hmr).toBe(false);
      expect(env.devGlobals).toEqual([]);
      expect(env.jsErrors).toBe(0);
      expect(env.deprecations).toEqual([]);
      expect(env.probed).toBe(false);
    });

    it('caps list length and string length so the page cannot size the record', () => {
      const collector = new Collector();
      post({
        source: 'perflens-env',
        hints: {
          frameworks: Array.from({ length: 500 }, (_, i) => `fw-${i}`),
          deprecations: ['x'.repeat(5000)],
          probed: true,
        },
      });
      const env = collector.snapshot().env;
      expect(env.frameworks.length).toBeLessThanOrEqual(16);
      expect(env.deprecations[0]?.length).toBeLessThanOrEqual(120);
    });

    it('ignores messages that do not carry the probe source tag', () => {
      const collector = new Collector();
      post({ source: 'something-else', hints: { frameworks: ['Injected'], probed: true } });
      expect(collector.snapshot().env.frameworks).toEqual([]);
      expect(collector.snapshot().env.probed).toBe(false);
    });
  });
});
