import type { MemorySample } from '../shared/messages';
import type { NetworkKind } from '../shared/types';
import type {
  NavigatorWithConnection, NavigatorWithMemory, PerformanceWithMemory,
} from './dom-types';

const EFFECTIVE: readonly NetworkKind[] = ['slow-2g', '2g', '3g', '4g'];

/**
 * The connection, as precisely as Chrome will say.
 *
 * `type` names the physical link and is only exposed on some platforms;
 * `effectiveType` is Chrome's speed estimate and is reported verbatim. A slow
 * estimate wins over the link: 3G speeds over wifi are the fact that explains the
 * reading.
 */
export function networkKind(): NetworkKind {
  const c = (navigator as NavigatorWithConnection).connection;
  if (!c) return 'unknown';
  const effective = EFFECTIVE.find((k) => k === c.effectiveType);
  if (effective && effective !== '4g') return effective;
  if (c.type === 'wifi' || c.type === 'ethernet') return c.type;
  return effective ?? 'unknown';
}

export function deviceMemoryGb(): number | null {
  return (navigator as NavigatorWithMemory).deviceMemory ?? null;
}

export function heapSample(): MemorySample | null {
  const m = (performance as PerformanceWithMemory).memory;
  if (!m || !Number.isFinite(m.usedJSHeapSize)) return null;
  return {
    usedBytes: m.usedJSHeapSize,
    totalBytes: m.totalJSHeapSize,
    limitBytes: m.jsHeapSizeLimit,
  };
}
