/**
 * Measures the iframes on a page, on demand.
 *
 * The collector covers the main frame, because that is what Web Vitals are defined on.
 * An embedded checkout or video player has its own load, though, and this answers
 * whether it is the slow part. Cross-origin frames need host access; the ones the
 * browser refuses are counted, not hidden.
 */

export interface FrameReading {
  readonly url: string;
  readonly top: boolean;
  readonly fcpMs: number | null;
  readonly lcpMs: number | null;
  readonly cls: number;
  /** Main-thread time over 50ms per task inside this frame. */
  readonly blockingMs: number;
  readonly requests: number;
  readonly transferBytes: number;
  /** Web iframes directly inside this frame. */
  readonly children: number;
}

export interface FrameScan {
  readonly frames: readonly FrameReading[];
  /** Frames in the page that could not be read. */
  readonly unreadable: number;
}

export async function scanFrames(tabId: number): Promise<FrameScan> {
  const injected = await chrome.scripting.executeScript({
    target: { tabId, allFrames: true },
    func: readFrame,
  });
  return summarizeFrames(injected.flatMap((r) => (r.result ? [r.result] : [])));
}

export function summarizeFrames(readings: readonly FrameReading[]): FrameScan {
  const inner = readings.filter((f) => !f.top && /^https?:/.test(f.url));
  const expected = readings.reduce((sum, f) => sum + f.children, 0);
  return {
    frames: [...inner].sort((a, b) => (b.lcpMs ?? 0) - (a.lcpMs ?? 0)),
    unreadable: Math.max(0, expected - inner.length),
  };
}

/** Runs inside each frame, so it must not refer to anything outside itself. */
export async function readFrame(): Promise<FrameReading> {
  const buffered = (type: string): Promise<PerformanceEntry[]> =>
    new Promise((resolve) => {
      const seen: PerformanceEntry[] = [];
      try {
        const observer = new PerformanceObserver((list) => seen.push(...list.getEntries()));
        observer.observe({ type, buffered: true });
        setTimeout(() => {
          observer.disconnect();
          resolve(seen);
        }, 100);
      } catch {
        resolve(seen); // this Chrome has no such entry type
      }
    });

  const [paint, lcp, shifts, tasks] = await Promise.all(
    ['paint', 'largest-contentful-paint', 'layout-shift', 'longtask'].map(buffered),
  );
  const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
  const children = [...document.querySelectorAll('iframe')]
    .filter((f) => /^https?:/.test(f.src)).length;
  return {
    url: location.href,
    top: window === window.top,
    fcpMs: paint?.find((e) => e.name === 'first-contentful-paint')?.startTime ?? null,
    lcpMs: lcp?.at(-1)?.startTime ?? null,
    cls: (shifts as unknown as { value: number; hadRecentInput: boolean }[])
      .reduce((sum, s) => sum + (s.hadRecentInput ? 0 : s.value), 0),
    blockingMs: (tasks ?? []).reduce((sum, t) => sum + Math.max(0, t.duration - 50), 0),
    requests: resources.length,
    transferBytes: resources.reduce((sum, r) => sum + r.transferSize, 0),
    children,
  };
}
