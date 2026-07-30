// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  installPerfEnv, navEntry, interactions, interaction, lcpEntry, shiftEntry, fcpEntry,
  type FakeEntry, type PerfEnv,
} from '../test/perf-env';
import { Collector } from './observers';

/**
 * **NFR-7 accuracy gate — differential against the real `web-vitals` library.**
 *
 * The previous gate compared PerfLens against hand-written expected values. That
 * can only prove the code agrees with whoever wrote the test, which is why it
 * passed for months while INP was computed as a plain maximum instead of the
 * high percentile of interaction groups.
 *
 * This drives the actual library — the same one CrUX's definitions follow — and
 * PerfLens's collector through one shared fake Performance Timeline, then diffs
 * the two. When it fails, the reference implementation is right by definition.
 *
 * `vi.resetModules()` before each case is not optional: web-vitals keeps
 * module-level state (the visibility watcher's first-hidden time, the interaction
 * count polyfill's id range), so a second import in the same module registry
 * would inherit the previous test's history.
 */

let env: PerfEnv;

/** Latest value each metric reported, via `reportAllChanges`. */
interface Reference {
  lcp: number | null;
  cls: number | null;
  inp: number | null;
  fcp: number | null;
  ttfb: number | null;
}

/**
 * Subscribe the real library to the fake timeline. Must be called *before*
 * entries are emitted for the un-buffered paths, and returns the live values.
 */
async function startReference(): Promise<Reference> {
  vi.resetModules();
  const wv = await import('web-vitals');
  const ref: Reference = { lcp: null, cls: null, inp: null, fcp: null, ttfb: null };
  const opts = { reportAllChanges: true };
  wv.onLCP((m) => { ref.lcp = m.value; }, opts);
  wv.onCLS((m) => { ref.cls = m.value; }, opts);
  wv.onINP((m) => { ref.inp = m.value; }, opts);
  wv.onFCP((m) => { ref.fcp = m.value; }, opts);
  wv.onTTFB((m) => { ref.ttfb = m.value; }, opts);
  return ref;
}

beforeEach(() => {
  document.head.innerHTML = '';
  document.title = 'Accuracy fixture';
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
});

afterEach(() => {
  env?.restore();
});

/** ms → the seconds PerfLens reports, at PerfLens's own precision. */
const asSeconds = (ms: number): number => Math.round((ms / 1000) * 100) / 100;

describe('INP — agreement with web-vitals', () => {
  /**
   * The regression that motivated this file. A plain maximum reports the single
   * worst interaction forever; the real algorithm starts discarding outliers once
   * a session is long enough that one stall is not representative.
   */
  it('agrees on a long session with one outlier', async () => {
    env = installPerfEnv();
    const ref = await startReference();
    const collector = new Collector();

    // 60 interactions: one 3s stall, one 240ms, the rest fast but above the
    // 40ms reporting threshold.
    const durations = [3000, 240, ...Array.from({ length: 58 }, () => 48)];
    env.emit(interactions(durations));
    await env.flush();

    expect(ref.inp).not.toBeNull();
    expect(collector.snapshot().inp).toBe(ref.inp);
  });

  it('agrees on a short session, where the worst interaction is the answer', async () => {
    env = installPerfEnv();
    const ref = await startReference();
    const collector = new Collector();

    env.emit(interactions([90, 210, 64]));
    await env.flush();

    expect(ref.inp).toBe(210);
    expect(collector.snapshot().inp).toBe(ref.inp);
  });

  it('agrees when one interaction spans several event entries', async () => {
    env = installPerfEnv();
    const ref = await startReference();
    const collector = new Collector();

    // pointerdown / pointerup / click for a single interaction: its latency is
    // the longest of them, not their sum.
    env.emit(interaction(0, [48, 180, 96]));
    await env.flush();

    expect(ref.inp).toBe(180);
    expect(collector.snapshot().inp).toBe(ref.inp);
  });

  it('agrees at the 50-interaction percentile boundary', async () => {
    env = installPerfEnv();
    const ref = await startReference();
    const collector = new Collector();

    // Exactly 50 interactions moves the index from 0 to 1 — the second-worst
    // becomes the reported value.
    const durations = [500, 400, ...Array.from({ length: 48 }, () => 45)];
    env.emit(interactions(durations));
    await env.flush();

    expect(collector.snapshot().inp).toBe(ref.inp);
  });

  it('agrees that sub-threshold interactions are not INP candidates', async () => {
    env = installPerfEnv();
    const ref = await startReference();
    const collector = new Collector();

    // Chrome never delivers these to the INP observer at all.
    env.emit(interactions([8, 16, 24]));
    await env.flush();

    expect(ref.inp).toBeNull();
    // PerfLens still records that an interaction happened — that drives the
    // provisional gate — but must not invent an INP the reference would not report.
    expect(collector.snapshot().interacted).toBe(true);
  });

  it('agrees across 200 interactions with a wide spread', async () => {
    env = installPerfEnv();
    const ref = await startReference();
    const collector = new Collector();

    // Deterministic pseudo-spread: no Math.random, so a failure is reproducible.
    const durations = Array.from({ length: 200 }, (_, i) => 40 + ((i * 37) % 460));
    env.emit(interactions(durations));
    await env.flush();

    expect(collector.snapshot().inp).toBe(ref.inp);
  });
});

/**
 * web-vitals starts CLS only once FCP has reported — a page that never renders
 * has no meaningful CLS. Every case here therefore paints first, which is also
 * what the collector requires before it reports a CLS at all.
 */
describe('CLS — agreement with web-vitals', () => {
  // Shifts are delivered one callback at a time, which is how Chrome reports
  // them (one per frame). See `emitEach` for why batching them would make the
  // reference miss a mid-batch peak.
  it('agrees on the session-window maximum', async () => {
    env = installPerfEnv();
    const ref = await startReference();
    const collector = new Collector();

    env.emit([fcpEntry(100)]);
    await env.flush();
    env.emitEach([
      shiftEntry(300, 0.02),
      shiftEntry(600, 0.03),
      // >1s gap starts a new session, which ends up the larger one.
      shiftEntry(2000, 0.05),
      shiftEntry(2400, 0.06),
    ]);
    await env.flush();

    expect(ref.cls).toBeCloseTo(0.11, 5);
    expect(collector.snapshot().cls).toBeCloseTo(ref.cls as number, 3);
  });

  it('agrees that a >5s span breaks the session even without a 1s gap', async () => {
    env = installPerfEnv();
    const ref = await startReference();
    const collector = new Collector();

    // Shifts every 900ms for 7s: the window must break at the 5s span even though
    // no single gap reaches 1s, leaving the first six shifts as the worst session.
    env.emit([fcpEntry(100)]);
    await env.flush();
    env.emitEach(
      Array.from({ length: 8 }, (_, i) => shiftEntry(1000 + i * 900, 0.02)),
    );
    await env.flush();

    expect(collector.snapshot().cls).toBeCloseTo(ref.cls as number, 3);
  });

  it('agrees that shifts with recent input are excluded', async () => {
    env = installPerfEnv();
    const ref = await startReference();
    const collector = new Collector();

    env.emit([fcpEntry(100)]);
    await env.flush();
    env.emitEach([
      shiftEntry(300, 0.02),
      shiftEntry(400, 0.9, true), // user-initiated — never counted
      shiftEntry(500, 0.03),
    ]);
    await env.flush();

    expect(ref.cls).toBeCloseTo(0.05, 5);
    expect(collector.snapshot().cls).toBeCloseTo(ref.cls as number, 3);
  });

  it('agrees on a single shift', async () => {
    env = installPerfEnv();
    const ref = await startReference();
    const collector = new Collector();

    env.emit([fcpEntry(100)]);
    await env.flush();
    env.emitEach([shiftEntry(1200, 0.187)]);
    await env.flush();

    expect(collector.snapshot().cls).toBeCloseTo(ref.cls as number, 3);
  });
});

describe('LCP — agreement with web-vitals', () => {
  it('agrees on the last candidate', async () => {
    env = installPerfEnv();
    const ref = await startReference();
    const collector = new Collector();

    env.emit([lcpEntry(1200), lcpEntry(2400), lcpEntry(2450)]);
    await env.flush();

    expect(ref.lcp).toBe(2450);
    expect(collector.snapshot().lcp).toBe(asSeconds(ref.lcp as number));
  });

  it('agrees that a prerendered page is rebased on activationStart', async () => {
    env = installPerfEnv(navEntry({ activationStart: 800 }));
    const ref = await startReference();
    const collector = new Collector();

    env.emit([lcpEntry(1200)]);
    await env.flush();

    expect(ref.lcp).toBe(400);
    expect(collector.snapshot().lcp).toBe(asSeconds(ref.lcp as number));
  });

  it('agrees that a candidate after the tab was hidden is discarded', async () => {
    env = installPerfEnv();
    const ref = await startReference();
    const collector = new Collector();

    env.emit([lcpEntry(500)]);
    await env.flush();
    expect(ref.lcp).toBe(500);

    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    // Both implementations read the hidden time from `event.timeStamp`. jsdom
    // fills that with an epoch-based number rather than a value on the
    // performance timeline, which would place "hidden" far in the future and let
    // every later paint through, so it is set explicitly here.
    const hide = new Event('visibilitychange');
    Object.defineProperty(hide, 'timeStamp', { value: 600 });
    document.dispatchEvent(hide);

    env.emit([lcpEntry(9000)]);
    await env.flush();

    // Neither implementation may adopt the post-hide candidate.
    expect(ref.lcp).toBe(500);
    expect(collector.snapshot().lcp).toBe(asSeconds(500));
  });
});

describe('FCP — agreement with web-vitals', () => {
  it('agrees on first contentful paint', async () => {
    env = installPerfEnv();
    const ref = await startReference();
    const collector = new Collector();

    env.emit([fcpEntry(250)]);
    await env.flush();

    expect(ref.fcp).toBe(250);
    expect(collector.snapshot().fcp).toBe(asSeconds(ref.fcp as number));
  });

  it('agrees that a prerendered page is rebased on activationStart', async () => {
    env = installPerfEnv(navEntry({ activationStart: 200 }));
    const ref = await startReference();
    const collector = new Collector();

    env.emit([fcpEntry(250)]);
    await env.flush();

    expect(ref.fcp).toBe(50);
    expect(collector.snapshot().fcp).toBe(asSeconds(ref.fcp as number));
  });
});

describe('TTFB — agreement with web-vitals', () => {
  it('agrees on time to first byte', async () => {
    env = installPerfEnv(navEntry({ responseStart: 172 }));
    const ref = await startReference();
    const collector = new Collector();
    await env.flush();

    expect(ref.ttfb).toBe(172);
    expect(collector.snapshot().ttfb).toBe(ref.ttfb);
  });

  it('agrees that a prerendered page is rebased on activationStart', async () => {
    env = installPerfEnv(navEntry({ responseStart: 172, activationStart: 150 }));
    const ref = await startReference();
    const collector = new Collector();
    await env.flush();

    expect(ref.ttfb).toBe(22);
    expect(collector.snapshot().ttfb).toBe(ref.ttfb);
  });

  it('agrees that activation after the response clamps at zero', async () => {
    env = installPerfEnv(navEntry({ responseStart: 172, activationStart: 500 }));
    const ref = await startReference();
    const collector = new Collector();
    await env.flush();

    expect(ref.ttfb).toBe(0);
    expect(collector.snapshot().ttfb).toBe(ref.ttfb);
  });
});

/**
 * Attribution is where PerfLens stops reporting numbers and starts making claims
 * about *why*, so it is the part most worth checking against the reference. These
 * diff against `web-vitals/attribution`, which is the same code CrUX's own
 * definitions follow.
 */
describe('attribution — agreement with web-vitals/attribution', () => {
  /** Subscribe the attribution build and expose its latest breakdowns. */
  async function startAttributionReference(): Promise<{
    lcp: Record<string, number> | null;
    inp: Record<string, number> | null;
  }> {
    vi.resetModules();
    const wv = await import('web-vitals/attribution');
    const ref: { lcp: Record<string, number> | null; inp: Record<string, number> | null } = {
      lcp: null, inp: null,
    };
    wv.onLCP((m) => { ref.lcp = m.attribution as unknown as Record<string, number>; },
      { reportAllChanges: true });
    wv.onINP((m) => { ref.inp = m.attribution as unknown as Record<string, number>; },
      { reportAllChanges: true });
    return ref;
  }

  it('splits LCP into the same four phases', async () => {
    // An image LCP: server took 300ms, the image was requested at 500ms and
    // finished at 900ms, and the element painted at 1400ms.
    const resource: FakeEntry = {
      entryType: 'resource',
      name: 'https://acme.com/hero.webp',
      startTime: 500,
      requestStart: 500,
      responseEnd: 900,
      duration: 400,
      initiatorType: 'img',
      transferSize: 40000,
      encodedBodySize: 40000,
      decodedBodySize: 40000,
      redirectStart: 0,
      redirectEnd: 0,
      toJSON: () => ({}),
    };
    env = installPerfEnv(navEntry({ responseStart: 300 }), [resource]);
    const ref = await startAttributionReference();
    const collector = new Collector();

    env.emit([{ ...lcpEntry(1400), url: 'https://acme.com/hero.webp' }]);
    await env.flush();

    const mine = collector.snapshot().attribution.lcp;
    expect(mine).not.toBeNull();
    expect(ref.lcp).not.toBeNull();
    expect(mine?.timeToFirstByte).toBe(Math.round(ref.lcp?.timeToFirstByte as number));
    expect(mine?.resourceLoadDelay).toBe(Math.round(ref.lcp?.resourceLoadDelay as number));
    expect(mine?.resourceLoadDuration).toBe(Math.round(ref.lcp?.resourceLoadDuration as number));
    expect(mine?.elementRenderDelay).toBe(Math.round(ref.lcp?.elementRenderDelay as number));
  });

  it('agrees on a text LCP, which has no resource phases', async () => {
    env = installPerfEnv(navEntry({ responseStart: 300 }));
    const ref = await startAttributionReference();
    const collector = new Collector();

    env.emit([lcpEntry(1400)]); // no url — text LCP
    await env.flush();

    const mine = collector.snapshot().attribution.lcp;
    expect(mine?.resourceLoadDelay).toBe(Math.round(ref.lcp?.resourceLoadDelay as number));
    expect(mine?.resourceLoadDuration).toBe(0);
    // With nothing to download, the whole gap after TTFB is render delay.
    expect(mine?.elementRenderDelay).toBe(1100);
  });

  it('keeps the four LCP phases summing to LCP', async () => {
    // The property that makes the breakdown readable at all: if the parts do not
    // add up, the bars lie about their proportions.
    env = installPerfEnv(navEntry({ responseStart: 300 }));
    await startAttributionReference();
    const collector = new Collector();
    env.emit([lcpEntry(2450)]);
    await env.flush();

    const p = collector.snapshot().attribution.lcp;
    const total = (p?.timeToFirstByte ?? 0) + (p?.resourceLoadDelay ?? 0)
      + (p?.resourceLoadDuration ?? 0) + (p?.elementRenderDelay ?? 0);
    expect(total).toBe(2450);
  });

  it('splits an interaction into the same three phases', async () => {
    env = installPerfEnv();
    const ref = await startAttributionReference();
    const collector = new Collector();

    env.emit([{
      entryType: 'event',
      name: 'click',
      startTime: 1000,
      duration: 248,
      processingStart: 1040,
      processingEnd: 1200,
      interactionId: 7,
      cancelable: true,
    }]);
    await env.flush();

    const mine = collector.snapshot().attribution.inp;
    expect(mine).toEqual({
      inputDelay: 40,          // 1040 - 1000
      processingDuration: 160, // 1200 - 1040
      presentationDelay: 48,   // 1000 + 248 - 1200
    });
    expect(mine?.inputDelay).toBe(Math.round(ref.inp?.inputDelay as number));
    expect(mine?.processingDuration).toBe(Math.round(ref.inp?.processingDuration as number));
    expect(mine?.presentationDelay).toBe(Math.round(ref.inp?.presentationDelay as number));
  });

  it('breaks down the interaction INP reported, not merely the slowest seen', async () => {
    // Past 50 interactions the percentile discards outliers. Decomposing the
    // discarded one would send the user after a handler the score ignored.
    env = installPerfEnv();
    await startAttributionReference();
    const collector = new Collector();

    const entries: FakeEntry[] = [];
    // The 3000ms outlier is dropped by the percentile; the 240ms one is reported.
    entries.push(...phasedInteraction(0, 3000, 2000));
    entries.push(...phasedInteraction(1, 240, 100));
    for (let i = 2; i < 60; i++) entries.push(...phasedInteraction(i, 48, 10));
    env.emit(entries);
    await env.flush();

    const snap = collector.snapshot();
    expect(snap.inp).toBe(240);
    // Processing time belongs to the 240ms interaction, not the 3000ms one.
    expect(snap.attribution.inp?.processingDuration).toBe(100);
  });
});

/** One interaction with an explicit processing window, for phase assertions. */
function phasedInteraction(index: number, duration: number, processing: number): FakeEntry[] {
  const startTime = 1000 + index * 10;
  return [{
    entryType: 'event',
    name: 'click',
    startTime,
    duration,
    processingStart: startTime + 10,
    processingEnd: startTime + 10 + processing,
    interactionId: 7 * (index + 1),
    cancelable: true,
  }];
}

describe('the harness itself', () => {
  // A harness that quietly delivers everything to everyone would make every
  // assertion above vacuous, so its two load-bearing behaviours are pinned.
  it('honours durationThreshold, as Chrome does', () => {
    env = installPerfEnv();
    const seen: FakeEntry[] = [];
    const po = new PerformanceObserver((list) => {
      seen.push(...(list.getEntries() as unknown as FakeEntry[]));
    });
    po.observe({ type: 'event', durationThreshold: 40 } as PerformanceObserverInit);

    env.emit(interactions([8, 100]));
    expect(seen).toHaveLength(1);
    expect(seen[0]?.duration).toBe(100);
  });

  it('replays earlier entries for a buffered observer', () => {
    env = installPerfEnv();
    env.emit([lcpEntry(500)]);

    const seen: FakeEntry[] = [];
    const po = new PerformanceObserver((list) => {
      seen.push(...(list.getEntries() as unknown as FakeEntry[]));
    });
    po.observe({ type: 'largest-contentful-paint', buffered: true });

    expect(seen).toHaveLength(1);
  });
});
