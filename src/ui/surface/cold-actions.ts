import { throttleFailureMessage } from '../../history/reject-reason';
import { sendToRuntime } from '../../shared/messages';
import type { ColdState } from '../../shared/cold';
import { describeConditions, unchanged } from '../../shared/conditions';
import { profileOf } from '../../shared/throttle';
import { coldRunSetup, interactView, offlineResult, readColdChoice } from '../overlays';
import type { ColdChoice } from '../overlays/cold-run';
import { journeyRecording } from './journey-actions';
import { resumeLab, runLab } from './lab-actions';
import { renderState } from '../render';
import { readColdState } from './reading';
import type { ActionMap, Surface } from './types';

const POLL_MS = 400;
/** After this the page is shown as it stands, still marked as loading. */
const GIVE_UP_MS = 90_000;
type Chosen = Extract<ColdChoice, { offline: false }>;
const CLOCK_ICON = '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="1.7" aria-hidden="true"><path d="M12 4v6l4 2" stroke-linecap="round"/><circle cx="12" cy="12" r="9"/></svg>';

export function coldActions(s: Surface): ActionMap {
  const { state } = s;

  function setup(failure?: string): void {
    s.show('cold-setup', coldRunSetup({
      current: state.lastThrottle,
      label: state.lastLabel,
      phone: state.lastPhone,
      ...(failure ? { failure } : {}),
    }));
  }

  /**
   * A slowed-down run that cannot be set up is reported and nothing is measured. Falling
   * back would file a full-speed number under a slower label.
   */
  async function start(choice: Chosen): Promise<void> {
    const profile = profileOf(choice.network, choice.machine);
    const label = s.opts.root.querySelector<HTMLInputElement>('#run-label')?.value.trim() ?? '';
    const conditions = { throttle: profile, ...(choice.phone ? { phone: true } : {}) };
    state.lastLabel = label;
    state.lastThrottle = profile;
    state.lastPhone = choice.phone;
    if (choice.runs > 1) {
      const failure = await runLab(s, {
        kind: 'repeat', runs: choice.runs, ...conditions, ...(label ? { label } : {}),
        ...(state.forced ? { forced: true } : {}),
      });
      return failure ? setup(failure) : undefined;
    }
    s.stopLive();
    s.show('cold', renderState(CLOCK_ICON, 'Starting Cold Run…', unchanged(conditions)
      ? 'Reloading without the browser cache. You stay signed in, and the reading is saved once the page finishes loading.'
      : `Reloading without the browser cache, as: ${describeConditions(conditions)}. ${choice.keep
        ? 'It stays that way until you press Done.' : 'The page goes back to normal when the reading is done.'}`));

    const res = await sendToRuntime({
      type: 'PERFLENS_COLD_RUN', tabId: state.tabId, ...conditions,
      ...(label ? { label } : {}), ...(choice.keep ? { keep: true } : {}),
      ...(state.forced ? { forced: true } : {}),
    });
    if (!res) return s.back(); // the service worker never answered, so nothing started
    if (res.type === 'PERFLENS_COLD_STARTED' && !unchanged(conditions) && !res.throttled) {
      return setup(throttleFailureMessage(res.reason));
    }
    await showWhenDone();
  }

  function interacting(cold: ColdState): void {
    s.stopLive();
    s.show('cold-interact', interactView(describeConditions({
      throttle: cold.throttle ?? 'none', ...(cold.phone ? { phone: true } : {}),
    })));
  }

  /** A slowed-down page can take a minute, so wait for the reading and not for a clock. */
  async function showWhenDone(): Promise<void> {
    const deadline = Date.now() + GIVE_UP_MS;
    let cold = await readColdState(state.tabId);
    while (cold && cold.phase !== 'done' && cold.phase !== 'interacting' && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      if (state.overlay !== 'cold') return; // the user went back while it ran
      cold = await readColdState(state.tabId);
    }
    if (state.overlay !== 'cold') return;
    if (cold?.phase === 'interacting') return interacting(cold);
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

  const actions: ActionMap = {
    cold: () => setup(),
    'cold-start': () => {
      const choice = readColdChoice(s.opts.root);
      return choice.offline ? offline() : start(choice);
    },
    'cold-done': async () => {
      await sendToRuntime({ type: 'PERFLENS_COLD_DONE', tabId: state.tabId });
      state.overlay = null;
      await s.load();
    },
    // Called after every load: the service worker may still hold this tab.
    resume: async () => {
      if (state.cold?.phase === 'interacting') return interacting(state.cold);
      if (await resumeLab(s)) return;
      if (await journeyRecording(state.tabId)) await actions['journey']?.(s.opts.root);
    },
  };
  return actions;
}
