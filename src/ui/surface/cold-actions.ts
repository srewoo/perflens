import { throttleFailureMessage } from '../../history/reject-reason';
import { sendToRuntime } from '../../shared/messages';
import { describeThrottle, profileOf, type ThrottleProfile } from '../../shared/throttle';
import { coldRunSetup, offlineResult, readColdChoice } from '../overlays';
import { renderState } from '../render';
import type { ActionMap, Surface } from './types';

/**
 * The reload plus the service worker's settle delay, with headroom. A slower page is
 * picked up by the live refresh, which does not store anything until it has loaded.
 */
const COLD_SETTLE_MS = 3500;
const CLOCK_ICON = '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="1.7" aria-hidden="true"><path d="M12 4v6l4 2" stroke-linecap="round"/><circle cx="12" cy="12" r="9"/></svg>';

export function coldActions(s: Surface): ActionMap {
  const { state } = s;

  function setup(failure?: string): void {
    s.show('cold-setup', coldRunSetup({
      current: state.lastThrottle,
      label: state.lastLabel,
      ...(failure ? { failure } : {}),
    }));
  }

  /**
   * A slowed-down run that cannot be set up is reported and nothing is measured. Falling
   * back would file a full-speed number under a slower label.
   */
  async function start(profile: ThrottleProfile): Promise<void> {
    const label = s.opts.root.querySelector<HTMLInputElement>('#run-label')?.value.trim() ?? '';
    state.lastLabel = label;
    state.lastThrottle = profile;
    s.stopLive();
    s.show('cold', renderState(CLOCK_ICON, 'Starting Cold Run…', profile === 'none'
      ? 'Reloading without the browser cache. You stay signed in, and the reading is saved once the page finishes loading.'
      : `Reloading without the browser cache, with ${describeThrottle(profile)}. Full speed comes back when the reading is done.`));

    const res = await sendToRuntime({
      type: 'PERFLENS_COLD_RUN', tabId: state.tabId, throttle: profile, ...(label ? { label } : {}),
    });
    if (!res) return s.back(); // the service worker never answered, so nothing started
    if (res.type === 'PERFLENS_COLD_STARTED' && profile !== 'none' && !res.throttled) {
      return setup(throttleFailureMessage(res.reason));
    }
    setTimeout(() => {
      if (state.overlay !== 'cold') return;
      state.overlay = null;
      void s.load();
    }, COLD_SETTLE_MS);
  }

  async function offline(): Promise<void> {
    s.show('offline', renderState(CLOCK_ICON, 'Checking without a network…',
      'Reloading with no connection to see what still works. The page comes back by itself.'));
    const res = await sendToRuntime({ type: 'PERFLENS_OFFLINE', tabId: state.tabId });
    if (state.overlay !== 'offline') return; // the user went back while it ran
    if (res?.type !== 'PERFLENS_OFFLINE_RESULT' || !res.report) {
      return setup(throttleFailureMessage(
        res?.type === 'PERFLENS_OFFLINE_RESULT' ? res.reason : undefined));
    }
    s.show('offline', offlineResult(res.report));
  }

  return {
    cold: () => setup(),
    'cold-start': () => {
      const choice = readColdChoice(s.opts.root);
      return choice.offline ? offline() : start(profileOf(choice.network, choice.machine));
    },
  };
}
