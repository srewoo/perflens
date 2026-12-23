import {
  aggregateLoaf, causeOf, type LoafFrame, type LoafSummary, type TaskCause,
} from './attribution';
import type { LongTaskEntry } from './compute';
import type { LongAnimationFrameTiming } from './dom-types';
import type { MeasurementWindow } from './measurement-window';
import { safeObserve, supportsEntryType } from './observe';

/** Long frames retained per window — see `pruneFrames`. */
const MAX_FRAMES = 200;
/** Long tasks retained per window — see `observeLongTasks`. */
const MAX_LONG_TASKS = 300;

/**
 * What kept the main thread busy: long tasks (for TBT) and long animation frames
 * (for which script was responsible).
 *
 * Both keep absolute timestamps and filter on read. A route change is announced
 * part-way through the task that caused it, so work already recorded can still
 * belong to the new window.
 */
export class MainThreadTracker {
  private tasks: LongTaskEntry[] = [];
  private frames: LoafFrame[] = [];
  private readonly loafSupported = supportsEntryType('long-animation-frame');

  constructor(private readonly window_: MeasurementWindow) {
    window_.whenOpened(() => {
      this.tasks = this.tasks.filter((t) => t.startTime >= window_.origin);
      this.frames = this.frames.filter((f) => f.startTime >= window_.origin);
    });
    this.observeLongTasks();
    if (this.loafSupported) this.observeFrames();
  }

  /** Long tasks in this window, timed from its origin, each with the script behind it. */
  longTasks(): (LongTaskEntry & { readonly cause: TaskCause | null })[] {
    // Named before the times are rebased, while tasks and scripts share a timeline.
    const named = this.tasks.map((t) => ({
      ...t, cause: this.loafSupported ? causeOf(t, this.frames) : null,
    }));
    return rebased(named, this.window_.origin);
  }

  /**
   * Null, not an empty summary, when the browser cannot attribute at all: "no
   * blocking scripts" and "this browser can't tell you" differ.
   */
  loaf(): LoafSummary | null {
    return this.loafSupported
      ? aggregateLoaf(rebased(this.frames, this.window_.origin))
      : null;
  }

  /**
   * Retain the *earliest* long tasks, unlike every other buffer. TBT counts only
   * tasks near the start of the window, so the oldest entries are the ones the score
   * depends on and dropping the newest keeps TBT exact.
   */
  private observeLongTasks(): void {
    safeObserve('longtask', (entries) => {
      for (const { startTime, duration } of entries) {
        if (startTime >= this.window_.origin) this.tasks.push({ startTime, duration });
      }
      if (this.tasks.length > MAX_LONG_TASKS) this.tasks.length = MAX_LONG_TASKS;
    });
  }

  private observeFrames(): void {
    safeObserve('long-animation-frame', (entries) => {
      for (const entry of entries as LongAnimationFrameTiming[]) {
        if (entry.startTime < this.window_.origin) continue;
        this.frames.push({
          startTime: entry.startTime,
          blockingMs: entry.blockingDuration ?? Math.max(0, entry.duration - 50),
          scripts: (entry.scripts ?? []).map((s) => ({
            sourceUrl: s.sourceURL ?? '',
            durationMs: s.duration ?? 0,
            invoker: s.invoker ?? '',
            ...(s.startTime === undefined ? {} : { startTime: s.startTime }),
            ...(s.sourceFunctionName ? { functionName: s.sourceFunctionName } : {}),
          })),
        });
      }
      this.pruneFrames();
    });
  }

  /** Keep the worst frames by blocking time once the buffer doubles its cap. */
  private pruneFrames(): void {
    if (this.frames.length <= MAX_FRAMES * 2) return;
    this.frames.sort((a, b) => b.blockingMs - a.blockingMs);
    this.frames.length = MAX_FRAMES;
    this.frames.sort((a, b) => a.startTime - b.startTime);
  }
}

function rebased<T extends { readonly startTime: number }>(items: readonly T[], origin: number): T[] {
  return items
    .filter((i) => i.startTime >= origin)
    .map((i) => ({ ...i, startTime: i.startTime - origin }));
}
