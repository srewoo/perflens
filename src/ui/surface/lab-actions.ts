import { throttleFailureMessage } from '../../history/reject-reason';
import type { LabJob, LabRequest } from '../../shared/lab';
import { sendToRuntime } from '../../shared/messages';
import {
  experimentResult, labFailed, labProgress, repeatResult,
} from '../overlays';
import { shell } from '../overlays/shell';
import type { ActionMap, Surface } from './types';

const POLL_MS = 500;

/** Starts a job of several reloads and follows it. Returns why it could not start. */
export async function runLab(s: Surface, job: LabRequest): Promise<string | null> {
  s.stopLive();
  s.show('lab', labProgress({ kind: job.kind, phase: 'running', step: 0, total: 0 }));
  const res = await sendToRuntime({ type: 'PERFLENS_LAB_START', tabId: s.state.tabId, job });
  if (res?.type !== 'PERFLENS_LAB_STARTED' || !res.ok) {
    return throttleFailureMessage(res?.type === 'PERFLENS_LAB_STARTED' ? res.reason : undefined);
  }
  await follow(s);
  return null;
}

async function readJob(tabId: number): Promise<LabJob | null> {
  const res = await sendToRuntime({ type: 'PERFLENS_LAB_STATE', tabId });
  return res?.type === 'PERFLENS_LAB' ? res.job : null;
}

/** Shows progress until the job ends, unless the user leaves the screen first. */
async function follow(s: Surface): Promise<void> {
  for (;;) {
    const job = await readJob(s.state.tabId);
    if (s.state.overlay !== 'lab') return;
    if (!job) return s.back();
    if (job.phase !== 'running') return finish(s, job);
    s.show('lab', labProgress(job));
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

async function finish(s: Surface, job: LabJob): Promise<void> {
  // The page behind the result changed, so the reading under it is read again.
  s.state.overlay = null;
  await s.load();
  s.stopLive();
  const html = job.phase === 'failed' ? labFailed(job)
    : job.repeat ? repeatResult(job.repeat)
      : job.experiment ? experimentResult(job.experiment) : null;
  if (html) s.show('lab-result', html);
}

export function labActions(s: Surface): ActionMap {
  return {
    'try-without': async (el) => {
      const finding = s.state.run?.findings[Number(el.dataset.finding)];
      if (!finding || finding.affectedResources.length === 0) return;
      const failure = await runLab(s, {
        kind: 'experiment', title: finding.title,
        block: finding.affectedResources, estimate: finding.estimatedGain,
      });
      if (failure) s.show('lab-result', shell('Try without it', `<p class="ov-warn" role="alert">${failure}</p>`));
    },
  };
}

/** A job still running for this tab, picked up by a surface that has just opened. */
export async function resumeLab(s: Surface): Promise<boolean> {
  const job = await readJob(s.state.tabId);
  if (job?.phase !== 'running') return false;
  s.stopLive();
  s.show('lab', labProgress(job));
  void follow(s);
  return true;
}
