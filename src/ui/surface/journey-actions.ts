import type { Journey } from '../../shared/journey';
import { sendToRuntime } from '../../shared/messages';
import { copyText } from '../io';
import { journeyMarkdown, journeyView } from '../overlays';
import type { ActionMap, Surface } from './types';

const POLL_MS = 1000;

export function journeyActions(s: Surface): ActionMap {
  const { state } = s;
  let last: Journey | null = null;

  async function ask(op: 'start' | 'stop' | 'state'): Promise<Journey | null> {
    const res = await sendToRuntime({ type: 'PERFLENS_JOURNEY', tabId: state.tabId, op });
    last = res?.type === 'PERFLENS_JOURNEY_STATE' ? res.journey : null;
    return last;
  }

  function show(journey: Journey | null): void {
    s.stopLive();
    s.show('journey', journeyView(journey, state.access.site || state.access.all));
  }

  /** Keeps the step list current while the recording screen is open. */
  async function follow(): Promise<void> {
    while (state.overlay === 'journey' && last?.active) {
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      if (state.overlay !== 'journey') return;
      show(await ask('state'));
    }
  }

  const open = async (op: 'start' | 'stop' | 'state'): Promise<void> => {
    show(await ask(op));
    void follow();
  };

  return {
    journey: () => open('state'),
    'journey-start': () => open('start'),
    'journey-stop': () => open('stop'),
    'journey-copy': async () => {
      if (last) s.exports.toast(await copyText(journeyMarkdown(last)));
    },
  };
}

/** A recording in progress for this tab, picked up by a surface that has just opened. */
export async function journeyRecording(tabId: number): Promise<boolean> {
  const res = await sendToRuntime({ type: 'PERFLENS_JOURNEY', tabId, op: 'state' });
  return res?.type === 'PERFLENS_JOURNEY_STATE' && res.journey?.active === true;
}
