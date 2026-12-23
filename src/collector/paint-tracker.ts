import type { SoftPaintState } from '../shared/messages';
import type { LcpElement } from '../shared/types';
import { computeLcp } from './compute';
import type {
  InteractionContentfulPaint, LargestContentfulPaint, SoftNavigation,
} from './dom-types';
import { describeElement, selectorFor } from './element';
import type { MeasurementWindow } from './measurement-window';
import { safeObserve, supportsEntryType } from './observe';

/** Interactions whose paints are remembered while their route change is pending. */
const MAX_PENDING_PAINTS = 10;

/** FCP and LCP in ms from the window's origin; null when not observed. */
export interface PaintReading {
  readonly fcp: number | null;
  readonly lcp: number | null;
}

/**
 * First and largest contentful paint, for page loads and for route changes.
 *
 * The browser reports the two differently. A page load emits `paint` and
 * `largest-contentful-paint`. A route change emits `soft-navigation`, whose paints
 * are attributed to the click that caused it through `interactionId`; the largest
 * one keeps growing in `interaction-contentful-paint` entries.
 */
export class PaintTracker {
  private hardFcp: number | null = null;
  private hardLcp: number[] = [];
  private soft: { startTime: number; fcp: number; interactionId: number } | null = null;
  private readonly pending = new Map<number, LargestContentfulPaint>();
  private element: LcpElement | null = null;
  private url: string | null = null;
  /** LCP is final at the first user interaction, matching web-vitals. */
  private final = false;
  private readonly softSupported = supportsEntryType('soft-navigation');

  constructor(private readonly window_: MeasurementWindow) {
    window_.whenOpened(() => this.reset());
    // Before the load paints: a buffered route change has to open its window first.
    this.observeSoftNavigation();
    this.observeFcp();
    this.observeLcp();
  }

  read(): PaintReading {
    if (this.window_.softNav) return this.readSoft();
    return { fcp: this.hardFcp, lcp: computeLcp(this.hardLcp) };
  }

  get softState(): SoftPaintState {
    if (!this.softSupported) return 'unsupported';
    return this.soft ? 'measured' : 'waiting';
  }

  get lcpElement(): LcpElement | null {
    const paint = this.softPaint();
    return paint ? describePaint(paint) : this.element;
  }

  /** URL of the LCP resource; null for a text LCP, which has no load phases. */
  get lcpUrl(): string | null {
    const paint = this.softPaint();
    return paint ? paint.url || null : this.url;
  }

  private softPaint(): LargestContentfulPaint | null {
    return this.soft ? this.pending.get(this.soft.interactionId) ?? null : null;
  }

  private readSoft(): PaintReading {
    if (!this.soft) return { fcp: null, lcp: null };
    const paint = this.softPaint();
    const lcp = paint ? paintedAt(paint) - this.soft.startTime : null;
    return { fcp: this.soft.fcp, lcp: lcp === null ? null : Math.max(lcp, this.soft.fcp) };
  }

  private reset(): void {
    this.hardFcp = null;
    this.hardLcp = [];
    this.soft = null;
    this.element = null;
    this.url = null;
    this.final = false;
  }

  private observeSoftNavigation(): void {
    safeObserve('soft-navigation', (entries) => {
      for (const entry of entries as SoftNavigation[]) this.addSoftNavigation(entry);
    });
    safeObserve('interaction-contentful-paint', (entries) => {
      for (const entry of entries as InteractionContentfulPaint[]) {
        const paint = entry.largestContentfulPaint;
        if (paint) this.remember(entry.interactionId ?? 0, paint);
      }
    });
  }

  private addSoftNavigation(entry: SoftNavigation): void {
    const painted = paintedAt(entry);
    if (!this.window_.adoptSoftNavigation(entry.name, entry.startTime, painted)) return;
    if (this.window_.hiddenAt(painted)) return;
    const interactionId = entry.interactionId ?? 0;
    this.soft = { startTime: entry.startTime, fcp: painted - entry.startTime, interactionId };
    // The entry already knows its largest paint so far, which may have been emitted
    // before the route changed.
    const first = entry.getLargestInteractionContentfulPaint?.()?.largestContentfulPaint;
    if (first && !this.pending.has(interactionId)) this.remember(interactionId, first);
  }

  private remember(interactionId: number, paint: LargestContentfulPaint): void {
    if (this.window_.softNav && this.window_.hiddenAt(paintedAt(paint))) return;
    this.pending.set(interactionId, paint);
    if (this.pending.size > MAX_PENDING_PAINTS) {
      this.pending.delete(this.pending.keys().next().value as number);
    }
  }

  private observeFcp(): void {
    safeObserve('paint', (entries) => {
      for (const e of entries) {
        if (e.name !== 'first-contentful-paint' || !this.window_.includes(e.startTime)) continue;
        if (this.window_.softNav || this.window_.hiddenAt(e.startTime)) continue;
        this.hardFcp = e.startTime - this.window_.origin;
      }
    });
  }

  private observeLcp(): void {
    safeObserve('largest-contentful-paint', (entries) => {
      if (this.final || this.window_.softNav) return;
      for (const e of entries as LargestContentfulPaint[]) {
        if (!this.window_.includes(e.startTime) || this.window_.hiddenAt(e.startTime)) continue;
        this.hardLcp.push(e.startTime - this.window_.origin);
        this.element = describePaint(e) ?? this.element;
        this.url = e.url ? e.url : null;
      }
    });
    const finalize = (): void => { this.final = true; };
    window.addEventListener('keydown', finalize, { capture: true, once: true });
    window.addEventListener('pointerdown', finalize, { capture: true, once: true });
  }
}

function describePaint(paint: LargestContentfulPaint): LcpElement | null {
  const el = paint.element ?? null;
  return el ? { selector: selectorFor(el), label: describeElement(el) } : null;
}

/**
 * When pixels reached the screen. `presentationTime` is that moment; the others are
 * what older versions expose, in the order web-vitals prefers them.
 */
function paintedAt(e: {
  readonly presentationTime?: number;
  readonly renderTime?: number;
  readonly paintTime?: number;
  readonly startTime: number;
}): number {
  return e.renderTime || e.presentationTime || e.paintTime || e.startTime;
}
