import { throttleFailureMessage } from '../../history/reject-reason';
import { sendToRuntime } from '../../shared/messages';
import { describeThrottle, profileOf, type ThrottleProfile } from '../../shared/throttle';
import { coldRunSetup, offlineResult, readColdChoice } from '../overlays';
import { renderState } from '../render';
import { readColdState } from './reading';
import type { ActionMap, Surface } from './types';

const POLL_MS = 400;
/** After this the page is shown as it stands, still marked as loading. */
const GIVE_UP_MS = 90_000;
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
    await showWhenDone();
  }

  /** A slowed-down page can take a minute, so wait for the reading and not for a clock. */
  async function showWhenDone(): Promise<void> {
    const deadline = Date.now() + GIVE_UP_MS;
    let cold = await readColdState(state.tabId);
    while (cold && cold.phase !== 'done' && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      if (state.overlay !== 'cold') return; // the user went back while it ran
      cold = await readColdState(state.tabId);
    }
    if (state.overlay !== 'cold') return;
    if (cold?.interrupted) {
      return setup('The slowdown was switched off before the page finished, so nothing was saved. Leave Chrome\'s debugging bar alone until the reading appears.');
    }
    if (cold?.phase === 'done' && !cold.visit) {
      return setup('The page went to another address before it could be measured. Start the Cold Run from the page it ends up on.');
    }
    state.overlay = null;
    await s.load();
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
