import { ensureCollector, injectCollector } from '../access/collector';
import { saveRun } from '../history/store';
import {
  compareRuns, summarizeRuns, type ExperimentResult, type RepeatSummary,
} from '../lab/summary';
import { buildRun } from '../scoring/build-run';
import { needsDebugger, type RunConditions } from '../shared/conditions';
import { MAX_REPEAT, RUNS_EACH, type LabJob, type LabRequest } from '../shared/lab';
import type { CollectorSnapshot } from '../shared/messages';
import type { PerfRun } from '../shared/types';
import { forgetTab, readSnapshot, setColdState } from './cold-run';
import { nextLoad } from './tab-load';
import {
  applyConditions, clearThrottling, isAttached, setBlocked, type AttachFailure,
} from './throttle';

/**
 * Several Cold Runs in a row: the same page repeated, or the page with and without
 * something. State is in `storage.session`, so a surface that closed and reopened can
 * still show how far it got and what came out.
 */

const JOB_PREFIX = 'perflens:job:';
const SETTLE_MS = 2500;
const LOAD_TIMEOUT_MS = 90_000;

export async function getJob(tabId: number): Promise<LabJob | null> {
  const key = JOB_PREFIX + tabId;
  return ((await chrome.storage.session.get(key))[key] as LabJob | undefined) ?? null;
}

const setJob = (tabId: number, job: LabJob): Promise<void> =>
  chrome.storage.session.set({ [JOB_PREFIX + tabId]: job });

export function forgetJob(tabId: number): Promise<void> {
  return chrome.storage.session.remove(JOB_PREFIX + tabId);
}

/** Attach if needed and begin. The answer comes before the first reload finishes. */
export async function startLab(
  tabId: number, request: LabRequest,
): Promise<{ ok: boolean; reason?: AttachFailure }> {
  const conditions: RunConditions = request.kind === 'repeat'
    ? { throttle: request.throttle, ...(request.phone ? { phone: true } : {}) }
    : { throttle: 'none', block: request.block };
  const attach = await applyConditions(tabId, conditions);
  if (!attach.ok) return { ok: false, ...(attach.reason ? { reason: attach.reason } : {}) };
  const total = request.kind === 'repeat'
    ? Math.max(2, Math.min(MAX_REPEAT, Math.round(request.runs))) : RUNS_EACH * 2;
  const job: LabJob = { kind: request.kind, phase: 'running', step: 0, total };
  await setJob(tabId, job);
  void run(tabId, request, conditions, job);
  return { ok: true };
}

async function run(
  tabId: number, request: LabRequest, conditions: RunConditions, job: LabJob,
): Promise<void> {
  const progress = (step: number): Promise<void> => setJob(tabId, { ...job, step });
  try {
    const result = request.kind === 'repeat'
      ? { repeat: await repeat(tabId, request, conditions, job.total, progress) }
      : { experiment: await experiment(tabId, request, progress) };
    await setJob(tabId, { ...job, phase: 'done', step: job.total, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The run could not finish.';
    await setJob(tabId, { ...job, phase: 'failed', message });
  } finally {
    if (needsDebugger(conditions)) await clearThrottling(tabId);
    // An experiment ends on a page with something missing, so put the real one back.
    if (request.kind === 'experiment') await chrome.tabs.reload(tabId).catch(() => undefined);
  }
}

type Progress = (step: number) => Promise<void>;

async function repeat(
  tabId: number, request: Extract<LabRequest, { kind: 'repeat' }>,
  conditions: RunConditions, total: number, progress: Progress,
): Promise<RepeatSummary> {
  const options = {
    runType: 'cold' as const, throttle: request.throttle,
    ...(request.phone ? { phone: true } : {}), ...(request.label ? { label: request.label } : {}),
    ...(request.forced ? { forced: true } : {}),
  };
  const runs: PerfRun[] = [];
  let captured = false;
  for (let i = 0; i < total; i += 1) {
    const snapshot = await coldLoad(tabId, needsDebugger(conditions));
    const built = buildRun(snapshot, { id: snapshot.visitId, timestamp: Date.now(), ...options });
    captured = (await saveRun(built)).stored;
    runs.push(built);
    await progress(i + 1);
  }
  const last = runs[runs.length - 1] as PerfRun;
  // The page left on screen is the last of them, and is shown as that Cold Run.
  await setColdState(tabId, {
    phase: 'done', captured, visit: last.id, throttle: request.throttle,
    ...(request.phone ? { phone: true } : {}), ...(request.label ? { label: request.label } : {}),
  });
  return summarizeRuns(runs);
}

async function experiment(
  tabId: number, request: Extract<LabRequest, { kind: 'experiment' }>, progress: Progress,
): Promise<ExperimentResult> {
  const sides: { without: boolean; runs: PerfRun[] }[] = [
    { without: false, runs: [] }, { without: true, runs: [] },
  ];
  // Taking turns, so that a slow moment on the machine or network lands on both sides.
  for (let i = 0; i < RUNS_EACH * 2; i += 1) {
    const side = sides[i % 2] as (typeof sides)[number];
    await setBlocked(tabId, side.without ? request.block : []);
    const snapshot = await coldLoad(tabId, true);
    // Scored even on a development build: the two sides are only compared with each other.
    side.runs.push(buildRun(snapshot, {
      id: snapshot.visitId, timestamp: Date.now(), runType: 'cold', forced: true,
    }));
    await progress(i + 1);
  }
  await forgetTab(tabId);
  const [asItIs, without] = sides as [(typeof sides)[number], (typeof sides)[number]];
  return {
    title: request.title, blocked: request.block, runsEach: RUNS_EACH, estimate: request.estimate,
    rows: compareRuns(asItIs.runs, without.runs),
  };
}

/** One reload without the cache, read once it has settled. Throws when there is nothing to read. */
async function coldLoad(tabId: number, held: boolean): Promise<CollectorSnapshot> {
  // Without standing access nothing starts the collector with the page, so do it here.
  const inject = (id: number, info: chrome.tabs.TabChangeInfo): void => {
    if (id === tabId && info.status === 'loading') void injectCollector(tabId);
  };
  chrome.tabs.onUpdated.addListener(inject);
  try {
    const loaded = nextLoad(tabId, LOAD_TIMEOUT_MS);
    await chrome.tabs.reload(tabId, { bypassCache: true });
    if (!(await loaded)) throw new Error('The page did not finish loading.');
  } finally {
    chrome.tabs.onUpdated.removeListener(inject);
  }
  await ensureCollector(tabId);
  await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
  if (held && !(await isAttached(tabId))) {
    throw new Error('Chrome\'s debugging bar was closed part-way, so the runs are not comparable.');
  }
  const snapshot = await readSnapshot(tabId);
  if (!snapshot?.loaded) throw new Error('The page could not be read after it loaded.');
  return snapshot;
}
