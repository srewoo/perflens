import type { CollectorSnapshot } from './snapshot';
import type { ThrottleProfile } from './throttle';

/** A tab's latest Cold Run, as the service worker records it. */
export interface ColdState {
  /**
   * `loading` until the page finishes, `settling` until the reading is taken, then
   * `done`. The service worker owns the reading until then.
   */
  readonly phase: 'loading' | 'settling' | 'done';
  /** The view on screen before the reload, which must not be mistaken for the new one. */
  readonly before?: string;
  /** The view that was measured. Unset when nothing was. */
  readonly visit?: string;
  /** The slowdown was switched off part-way, so there is nothing honest to keep. */
  readonly interrupted?: boolean;
  /** The reading is in History. */
  readonly captured: boolean;
  readonly throttle?: ThrottleProfile;
  /** The name the user gave this run. */
  readonly label?: string;
}

/**
 * Whether a reading belongs to the Cold Run.
 *
 * Decided by the view and not by the tab's loading status, because Chrome also reports a
 * tab as loading when an app only rewrites its address. A route opened afterwards is a
 * different view, and ran at full speed.
 */
export function isColdReading(
  cold: ColdState | null, snapshot: Pick<CollectorSnapshot, 'visitId'>,
): cold is ColdState {
  if (!cold) return false;
  return cold.phase === 'done' ? cold.visit === snapshot.visitId : cold.before !== snapshot.visitId;
}
