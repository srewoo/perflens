/**
 * Long Animation Frame (LoAF) attribution — pure aggregation, unit-tested here.
 *
 * The Long Tasks API says only *that* the main thread was blocked for >50ms; it
 * cannot say by what. So a reading could report "TBT 340ms" and leave the user
 * with nowhere to go. LoAF (Chrome 123+) reports the scripts inside each slow
 * frame, with their source URL and what invoked them, which turns that number
 * into an address.
 *
 * What is reported is deliberately the raw summed script duration, not a share
 * of each frame's `blockingDuration`. Splitting a frame's blocking time across
 * its scripts requires a model of which script "caused" the block, and there
 * isn't one — the honest number is the time each script actually ran.
 */

/** One script execution inside a long animation frame, as the browser reports it. */
export interface LoafScript {
  readonly sourceUrl: string;
  readonly durationMs: number;
  /** What triggered it, e.g. `BUTTON#save.onclick` or `Window.setTimeout`. */
  readonly invoker: string;
  /** When it began, on the page's timeline. Absent on older stored data. */
  readonly startTime?: number;
  /** The function it entered through, when the browser knows it. */
  readonly functionName?: string;
}

/** One long animation frame, trimmed to what attribution needs. */
export interface LoafFrame {
  readonly startTime: number;
  /** The part of the frame over 50ms, i.e. what actually blocked. */
  readonly blockingMs: number;
  readonly scripts: readonly LoafScript[];
}

/** The script that was running during a long task. */
export interface TaskCause {
  readonly sourceUrl: string;
  readonly functionName: string;
  readonly invoker: string;
  /** How long that script ran inside the task. */
  readonly durationMs: number;
}

/**
 * Name a long task. The Long Tasks API reports only when a task ran, never what it was,
 * so the name comes from the script that ran for longest inside the task's time span.
 * Null when no script did: the time went to layout, style, painting or the browser itself.
 */
export function causeOf(
  task: { readonly startTime: number; readonly duration: number }, frames: readonly LoafFrame[],
): TaskCause | null {
  const end = task.startTime + task.duration;
  let best: TaskCause | null = null;
  for (const frame of frames) {
    for (const script of frame.scripts) {
      if (script.startTime === undefined) continue;
      const ran = Math.min(end, script.startTime + script.durationMs) - Math.max(task.startTime, script.startTime);
      if (ran <= 0 || (best && ran <= best.durationMs)) continue;
      best = {
        sourceUrl: script.sourceUrl, functionName: script.functionName ?? '',
        invoker: script.invoker, durationMs: Math.round(ran),
      };
    }
  }
  return best;
}

/** Per-source rollup. */
export interface LoafSource {
  /** Script URL. Empty when the browser could not attribute the execution. */
  readonly sourceUrl: string;
  /** Total main-thread time this source spent inside long frames. */
  readonly durationMs: number;
  /** How many long frames it appeared in. */
  readonly frameCount: number;
  /** The invoker of its single longest run, for showing *why* it ran. */
  readonly invoker: string;
}

export interface LoafSummary {
  /** Sources ordered by time spent, worst first, capped at MAX_SOURCES. */
  readonly sources: readonly LoafSource[];
  /**
   * Everything past the cap, summarised rather than dropped — a truncated list
   * reads as "that's all of it". Null when nothing was left over.
   */
  readonly otherSources: { readonly count: number; readonly durationMs: number } | null;
  /** Total blocking time across every long frame in the window. */
  readonly totalBlockingMs: number;
  readonly frameCount: number;
}

/** Sources beyond this are folded away — a list nobody reads is not evidence. */
export const MAX_SOURCES = 8;

/**
 * Roll long frames up per script source over the whole measurement window.
 *
 * Unlike TBT this is not bounded to the load window and not scored: for a
 * single-page app the interesting blocking usually happens *after* load, and the
 * UI states which window the total covers.
 */
export function aggregateLoaf(frames: readonly LoafFrame[]): LoafSummary {
  const bySource = new Map<
    string,
    { durationMs: number; frames: Set<number>; invoker: string; longestRun: number }
  >();
  let totalBlockingMs = 0;

  for (const [index, frame] of frames.entries()) {
    totalBlockingMs += frame.blockingMs;
    for (const script of frame.scripts) {
      const existing = bySource.get(script.sourceUrl);
      if (!existing) {
        bySource.set(script.sourceUrl, {
          durationMs: script.durationMs,
          frames: new Set([index]),
          invoker: script.invoker,
          longestRun: script.durationMs,
        });
        continue;
      }
      existing.durationMs += script.durationMs;
      existing.frames.add(index);
      if (script.durationMs > existing.longestRun) {
        existing.longestRun = script.durationMs;
        existing.invoker = script.invoker;
      }
    }
  }

  const ranked = [...bySource.entries()]
    .map(([sourceUrl, v]) => ({
      sourceUrl,
      durationMs: Math.round(v.durationMs),
      frameCount: v.frames.size,
      invoker: v.invoker,
    }))
    .sort((a, b) => b.durationMs - a.durationMs || a.sourceUrl.localeCompare(b.sourceUrl));

  const tail = ranked.slice(MAX_SOURCES);
  return {
    sources: ranked.slice(0, MAX_SOURCES),
    otherSources:
      tail.length === 0
        ? null
        : {
            count: tail.length,
            durationMs: Math.round(tail.reduce((sum, s) => sum + s.durationMs, 0)),
          },
    totalBlockingMs: Math.round(totalBlockingMs),
    frameCount: frames.length,
  };
}
