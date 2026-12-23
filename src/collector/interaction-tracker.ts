import type { InpPhases } from './attribution-metrics';
import { computeInpPhases, type InteractionTimingLike } from './attribution-metrics';
import { MAX_INTERACTIONS_TO_CONSIDER, computeInp } from './compute';
import type { InteractionTiming } from './dom-types';
import { describeElement, selectorFor } from './element';
import type { MeasurementWindow } from './measurement-window';
import { safeObserve } from './observe';
import type { LcpElement } from '../shared/types';

/** The lowest threshold Chrome accepts. Left out, it hides everything under 104 ms. */
const DURATION_THRESHOLD_MS = 16;
/** Reported for an interaction too quick to have an entry: one frame's rounding. */
const TOO_QUICK_MS = 8;

type Timing = InteractionTimingLike & {
  readonly duration: number;
  readonly target: LcpElement | null;
};

/**
 * Interactions, bounded to the ones INP can still select.
 *
 * Only the longest event per interaction is retained, because that is the one whose
 * phases INP reports, and only the slowest `MAX_INTERACTIONS_TO_CONSIDER` are kept,
 * which is as far as the percentile index can ever reach.
 */
export class InteractionTracker {
  private readonly timing = new Map<number, Timing>();
  /**
   * Distinct interactions observed, including any since pruned. INP's percentile
   * index is derived from the total, so the count has to outlive the entries.
   */
  private count = 0;
  /**
   * Highest interactionId seen. Chrome allocates these in increasing order per
   * document, so this counts each interaction once in O(1), and cannot double-count
   * one that has already been pruned.
   */
  private highestId = 0;

  /** Chrome's own interaction total when this window opened. */
  private countAtOpen = 0;

  constructor(private readonly window_: MeasurementWindow) {
    window_.whenOpened(() => this.reset());
    const record = (entries: PerformanceEntry[]): void => {
      for (const entry of entries as InteractionTiming[]) this.add(entry);
      this.prune();
    };
    safeObserve('event', record, { durationThreshold: DURATION_THRESHOLD_MS });
    // Kept by the browser whatever its duration, so a late start still sees one.
    safeObserve('first-input', record);
  }

  read(): { value: number | null; count: number } {
    const entries = [...this.timing].map(([interactionId, t]) => ({
      interactionId, duration: t.duration,
    }));
    const count = Math.max(this.count, browserCount() - this.countAtOpen);
    if (entries.length === 0 && count > 0) return { value: TOO_QUICK_MS, count };
    return computeInp(entries, count);
  }

  /**
   * The interaction INP actually reported, not merely the slowest observed: those
   * differ once a session is long enough for the percentile to discard outliers.
   *
   * Matched by rounded duration because INP is reported rounded; ties resolve to the
   * longest so the choice does not depend on insertion order.
   */
  worst(inp: number | null): { phases: InpPhases; target: LcpElement | null } | null {
    if (inp === null) return null;
    let best: Timing | null = null;
    for (const t of this.timing.values()) {
      if (Math.round(t.duration) !== inp) continue;
      if (!best || t.duration > best.duration) best = t;
    }
    return best ? { phases: computeInpPhases(best), target: best.target } : null;
  }

  private add(entry: InteractionTiming): void {
    const id = entry.interactionId;
    if (!id || !this.window_.includes(entry.startTime)) return;
    if (id > this.highestId) {
      this.highestId = id;
      this.count += 1;
    }
    const previous = this.timing.get(id);
    if (previous && entry.duration <= previous.duration) return;
    const el = entry.target?.nodeType === 1 ? (entry.target as Element) : null;
    this.timing.set(id, {
      startTime: entry.startTime,
      duration: entry.duration,
      processingStart: entry.processingStart,
      processingEnd: entry.processingEnd,
      target: el
        ? { selector: selectorFor(el), label: describeElement(el) }
        : previous?.target ?? null,
    });
  }

  private prune(): void {
    if (this.timing.size <= MAX_INTERACTIONS_TO_CONSIDER) return;
    const slowest = [...this.timing]
      .sort(([, a], [, b]) => b.duration - a.duration)
      .slice(0, MAX_INTERACTIONS_TO_CONSIDER);
    this.timing.clear();
    for (const [id, t] of slowest) this.timing.set(id, t);
  }

  private reset(): void {
    this.timing.clear();
    this.count = 0;
    this.highestId = 0;
    this.countAtOpen = browserCount();
  }
}

/** Every interaction since the document opened, including ones with no entry. */
function browserCount(): number {
  return (performance as Performance & { interactionCount?: number }).interactionCount ?? 0;
}
