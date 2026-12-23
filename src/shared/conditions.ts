import { describeThrottle, type ThrottleProfile } from './throttle';

/** Everything a run can be taken under that the page would not meet by itself. */
export interface RunConditions {
  readonly throttle: ThrottleProfile;
  /** A phone's screen size, touch input and user agent. */
  readonly phone?: boolean;
  /** Addresses refused for this run, to measure the page without them. */
  readonly block?: readonly string[];
}

/** Each of these is done through Chrome's debugger, which shows its bar while attached. */
export function needsDebugger(c: RunConditions): boolean {
  return c.throttle !== 'none' || c.phone === true || (c.block?.length ?? 0) > 0;
}

/** "Slow 4G, CPU 4× slower, phone screen". */
export function describeConditions(c: Pick<RunConditions, 'throttle' | 'phone'>): string {
  if (!c.phone) return describeThrottle(c.throttle);
  return c.throttle === 'none' ? 'phone screen' : `${describeThrottle(c.throttle)}, phone screen`;
}

/** True when two runs were taken the same way. */
export function sameConditions(
  a: Pick<RunConditions, 'throttle' | 'phone'>, b: Pick<RunConditions, 'throttle' | 'phone'>,
): boolean {
  return a.throttle === b.throttle && !!a.phone === !!b.phone;
}

/** The page was measured exactly as the user's own machine met it. */
export function unchanged(c: Pick<RunConditions, 'throttle' | 'phone'>): boolean {
  return c.throttle === 'none' && !c.phone;
}
