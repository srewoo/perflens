import { debugNote } from '../shared/debug';

/** Whether this browser reports a PerformanceObserver entry type at all. */
export function supportsEntryType(type: string): boolean {
  const types = PerformanceObserver.supportedEntryTypes as readonly string[] | undefined;
  return Array.isArray(types) ? types.includes(type) : false;
}

/**
 * Observe one entry type, including entries buffered before we attached.
 *
 * An unsupported type degrades silently: the section it feeds is then absent
 * rather than empty, so the user is never told "nothing happened" when the truth
 * is "this browser cannot tell you".
 *
 * `dropped` counts entries the browser threw away because its buffer was full.
 */
export function safeObserve(
  type: string,
  onEntries: (entries: PerformanceEntry[], dropped: number) => void,
  options: { readonly durationThreshold?: number } = {},
): void {
  try {
    const callback = (
      list: PerformanceObserverEntryList, _observer: PerformanceObserver,
      info?: { readonly droppedEntriesCount?: number },
    ): void => onEntries(list.getEntries(), info?.droppedEntriesCount ?? 0);
    const observer = new PerformanceObserver(callback);
    observer.observe({ type, buffered: true, ...options });
  } catch (error) {
    debugNote(`observer unsupported: ${type}`, error);
  }
}
