// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installPerfEnv, navEntry, fcpEntry, lcpEntry, type FakeEntry, type PerfEnv } from '../test/perf-env';
import { Collector, SOFT_TBT_WINDOW_MS } from './observers';

/** Entries in the shape Chrome 151 emits for a click that changes the route. */
function softNavigation(over: Partial<FakeEntry> = {}): FakeEntry {
  return {
    entryType: 'soft-navigation', name: 'http://localhost:3000/two',
    startTime: 532, duration: 220, interactionId: 14, paintTime: 750, presentationTime: 752,
    ...over,
  };
}
function interactionPaint(renderTime: number, over: Partial<FakeEntry> = {}): FakeEntry {
  return {
    entryType: 'interaction-contentful-paint', startTime: 532, interactionId: 14,
    largestContentfulPaint: { startTime: renderTime, renderTime, url: 'http://localhost:3000/hero.webp', element: null },
    ...over,
  };
}

let env: PerfEnv;
let clock: number;
let navigation: EventTarget;

function routeTo(path: string): void {
  history.replaceState({}, '', path);
  navigation.dispatchEvent(Object.assign(new Event('currententrychange'), { navigationType: 'push' }));
}
function clickAt(at: number): void {
  window.dispatchEvent(Object.defineProperty(new Event('click'), 'timeStamp', { value: at }));
}

beforeEach(() => {
  history.replaceState({}, '', '/');
  navigation = new EventTarget();
  (window as unknown as { navigation: EventTarget }).navigation = navigation;
  clock = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  env = installPerfEnv(navEntry({ name: `${location.origin}/` }));
});
afterEach(() => {
  env.restore();
  vi.restoreAllMocks();
  delete (window as unknown as { navigation?: EventTarget }).navigation;
  history.replaceState({}, '', '/');
});

const two = (): string => `${location.origin}/two`;

describe('paints after a route change', () => {
  it('measures FCP and LCP from the click that caused it', () => {
    const collector = new Collector();
    env.emit([fcpEntry(400), lcpEntry(900)]);
    clickAt(532);
    clock = 748;
    routeTo('/two');
    env.emit([softNavigation({ name: two() }), interactionPaint(1332)]);

    const snap = collector.snapshot();
    expect(snap).toMatchObject({ softNav: true, softPaint: 'measured', fcp: 0.22, lcp: 0.8 });
    // There is no document request to break the paint down against.
    expect(snap.attribution.lcp).toBeNull();
    expect(snap.ttfb).toBeNull();
  });

  it('follows the largest paint as it grows', () => {
    const collector = new Collector();
    clickAt(532);
    clock = 748;
    routeTo('/two');
    env.emit([softNavigation({ name: two() }), interactionPaint(800)]);
    env.emit([interactionPaint(2532)]);
    expect(collector.snapshot().lcp).toBe(2);
  });

  it('never carries the page load paints into the new route', () => {
    const collector = new Collector();
    env.emit([fcpEntry(400), lcpEntry(900)]);
    routeTo('/two');
    expect(collector.snapshot()).toMatchObject({ fcp: null, lcp: null, softPaint: 'waiting' });
  });

  it('recovers a route change that happened before injection', () => {
    // Opening the popup on an SPA injects late. The document's own LCP is still in
    // the buffer and describes a view the user has since left.
    history.replaceState({}, '', '/two');
    env.emit([fcpEntry(400), lcpEntry(900), softNavigation({ name: two() }), interactionPaint(932)]);
    expect(new Collector().snapshot()).toMatchObject({ softNav: true, fcp: 0.22, lcp: 0.4 });
  });

  it('ignores a buffered route change the user has since left', () => {
    env.emit([lcpEntry(900), softNavigation({ name: two() })]);
    expect(new Collector().snapshot()).toMatchObject({ softNav: false, lcp: 0.9 });
  });

  it('discards a paint that landed after the tab was hidden', () => {
    const collector = new Collector();
    routeTo('/two');
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(
      Object.defineProperty(new Event('visibilitychange'), 'timeStamp', { value: 1100 }),
    );
    env.emit([softNavigation({ name: two(), presentationTime: 1200, paintTime: 1200 })]);
    expect(collector.snapshot()).toMatchObject({ fcp: null, backgrounded: true });
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });
});

describe('blocking time after a route change', () => {
  const task = (startTime: number, duration: number): FakeEntry =>
    ({ entryType: 'longtask', startTime, duration });

  it('counts work from the click onward, even when reported before the route moved', () => {
    const collector = new Collector();
    env.emit([task(100, 400), task(540, 125)]);
    clickAt(532);
    clock = 748;
    routeTo('/two');
    env.emit([task(900, 150)]);

    expect(collector.snapshot().tbt).toBeNull(); // the window has not closed yet
    clock = 532 + SOFT_TBT_WINDOW_MS;
    expect(collector.snapshot().tbt).toBe(75 + 100);
  });

  it('ignores what the user does later on the route', () => {
    const collector = new Collector();
    routeTo('/two');
    env.emit([task(1000 + SOFT_TBT_WINDOW_MS + 10, 900)]);
    clock = 60_000;
    expect(collector.snapshot().tbt).toBe(0);
  });
});

describe('resources after a route change', () => {
  it('charges the route only for what it fetched', () => {
    env.restore();
    const request = (name: string, startTime: number): FakeEntry => ({
      entryType: 'resource', name, startTime, duration: 40, initiatorType: 'fetch',
      transferSize: 1000, encodedBodySize: 900, decodedBodySize: 2000,
      responseStart: startTime + 10, responseEnd: startTime + 40, redirectStart: 0, redirectEnd: 0,
    });
    env = installPerfEnv(navEntry({ name: `${location.origin}/` }), [
      request(`${location.origin}/app.js`, 50), request(`${location.origin}/api/two`, 600),
    ]);
    const collector = new Collector();
    clickAt(532);
    routeTo('/two');
    expect(collector.snapshot().resources).toMatchObject([{ startTime: 68, ttfbMs: 10, delivery: 'network' }]);
  });
});

describe('query strings', () => {
  it('treats a new history entry as a new view, and a rewritten address as the same one', () => {
    const collector = new Collector();
    const first = collector.snapshot().visitId;
    history.replaceState({}, '', '/?sort=price');
    navigation.dispatchEvent(Object.assign(new Event('currententrychange'), { navigationType: 'replace' }));
    expect(collector.snapshot()).toMatchObject({ softNav: false, visitId: first });

    routeTo('/?page=2');
    const second = collector.snapshot();
    expect(second.softNav).toBe(true);
    expect(second.visitId).not.toBe(first);
  });
});
