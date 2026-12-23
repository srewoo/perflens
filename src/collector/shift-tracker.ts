import { rankShiftSources, type ShiftSource } from './attribution-metrics';
import { ClsAccumulator } from './compute';
import type { LayoutShift } from './dom-types';
import { describeElement, selectorFor } from './element';
import type { MeasurementWindow } from './measurement-window';
import { safeObserve } from './observe';

/** Distinct elements retained for CLS attribution; the UI ranks and shows three. */
const MAX_SHIFT_SOURCES = 200;

/**
 * Cumulative layout shift as a running total, plus which elements moved.
 *
 * Neither buffer grows with the number of shifts: the session-window rules only
 * consult the previous shift, and movement is totalled per element exactly as
 * `rankShiftSources` would total it anyway.
 */
export class ShiftTracker {
  private readonly cls = new ClsAccumulator();
  private readonly sources = new Map<string, ShiftSource>();

  constructor(private readonly window_: MeasurementWindow) {
    window_.whenOpened(() => {
      this.cls.reset();
      this.sources.clear();
    });
    safeObserve('layout-shift', (entries) => {
      for (const entry of entries as LayoutShift[]) this.add(entry);
    });
  }

  get value(): number {
    return this.cls.value;
  }

  get observedAny(): boolean {
    return this.cls.count > 0;
  }

  ranked(): readonly ShiftSource[] {
    return rankShiftSources([...this.sources.values()]);
  }

  private add(entry: LayoutShift): void {
    if (!this.window_.includes(entry.startTime)) return;
    this.cls.add({
      startTime: entry.startTime - this.window_.openedAt,
      value: entry.value,
      hadRecentInput: entry.hadRecentInput,
    });
    for (const { node } of entry.sources ?? []) {
      if (node?.nodeType === 1) this.record(node as Element, entry.value);
    }
  }

  private record(el: Element, value: number): void {
    const selector = selectorFor(el);
    const existing = this.sources.get(selector);
    if (existing) {
      this.sources.set(selector, { ...existing, value: existing.value + value });
      return;
    }
    if (this.sources.size >= MAX_SHIFT_SOURCES) this.prune();
    this.sources.set(selector, { selector, label: describeElement(el), value });
  }

  /**
   * Drop the elements that moved least, keeping half the cap so this does not run
   * on every subsequent insert once a page reaches the limit.
   */
  private prune(): void {
    const strongest = [...this.sources.values()]
      .sort((a, b) => b.value - a.value)
      .slice(0, Math.floor(MAX_SHIFT_SOURCES / 2));
    this.sources.clear();
    for (const source of strongest) this.sources.set(source.selector, source);
  }
}
