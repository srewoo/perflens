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
 */
export function safeObserve(
  type: string,
  onEntries: (entries: PerformanceEntry[]) => void,
): void {
  try {
    const observer = new PerformanceObserver((list) => onEntries(list.getEntries()));
    observer.observe({ type, buffered: true });
  } catch (error) {
    debugNote(`observer unsupported: ${type}`, error);
  }
}
