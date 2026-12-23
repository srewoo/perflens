import { accessStatus } from '../../access/grants';
import { ensureCollector } from '../../access/collector';
import { getBudgets } from '../../budgets/store';
import { getFixes } from '../../fixcheck/store';
import { canCompare } from '../../history/policy';
import { rejectReason } from '../../history/reject-reason';
import { getRuns, saveRun } from '../../history/store';
import { buildRun } from '../../scoring/build-run';
import {
  GET_SNAPSHOT, sendToRuntime, sendToTab, type CollectorSnapshot,
} from '../../shared/messages';
import type { PerfRun } from '../../shared/types';
import { isColdReading, type ColdState } from '../../shared/cold';
import type { SurfaceOptions, SurfaceState } from './types';

/** How often the open surface re-reads the collector. */
const LIVE_INTERVAL_MS = 1000;

export type LoadOutcome = 'ok' | 'restricted' | 'no-access' | 'no-reading';

export interface Reading {
  /** Find the tab, read it, score it and start the live refresh. */
  readonly load: () => Promise<LoadOutcome>;
  readonly startLive: () => void;
  readonly stopLive: () => void;
}

/** Keeps `state` in step with the page. Rendering is the caller's, through `onRun`. */
export function createReading(
  opts: SurfaceOptions, state: SurfaceState, onRun: () => void,
): Reading {
  let timer: ReturnType<typeof setInterval> | null = null;
  /**
   * The pass in flight. A pass awaits storage several times while it updates the
   * state, so two overlapping ones could leave fields describing different runs.
   */
  let applying: Promise<void> | null = null;
  let newest = 0;

  /** Queues rather than skips, because whoever called wants a fresh reading. */
  function apply(snapshot: CollectorSnapshot): Promise<void> {
    const previous = applying;
    const token = ++newest;
    const pass = (async () => {
      if (previous) await previous.catch(() => undefined);
      try {
        await applyPass(opts, state, snapshot, onRun);
      } finally {
        if (newest === token) applying = null;
      }
    })();
    applying = pass;
    return pass;
  }

  function stopLive(): void {
    if (timer !== null) clearInterval(timer);
    timer = null;
  }

  function startLive(): void {
    stopLive();
    timer = setInterval(() => void tick(), LIVE_INTERVAL_MS);
  }

  async function tick(): Promise<void> {
    // Skips a beat while a pass runs. Queueing would build a backlog on a slow machine.
    if (state.overlay || state.tabId < 0 || applying) return;
    // Until the service worker has its reading, what this one belongs to is still open.
    if (state.cold && state.cold.phase !== 'done') state.cold = await readColdState(state.tabId);
    const snapshot = await readSnapshot(state.tabId);
    if (snapshot) await apply(snapshot);
    else stopLive(); // the tab navigated away and took the collector with it
  }

  async function load(): Promise<LoadOutcome> {
    const tab = await opts.resolveTab();
    if (!tab || tab.restricted) {
      stopLive();
      return 'restricted';
    }
    state.tabId = tab.tabId;
    state.url = tab.url;
    state.origin = originOf(tab.url);

    let snapshot = await readSnapshot(tab.tabId);
    if (!snapshot) {
      if (!(await ensureCollector(tab.tabId))) {
        stopLive();
        return 'no-access';
      }
      snapshot = await readSnapshot(tab.tabId);
    }
    if (!snapshot) {
      stopLive();
      return 'no-reading';
    }
    [state.cold, state.access, state.budgets, state.fixes] = await Promise.all([
      readColdState(tab.tabId), accessStatus(tab.url || snapshot.url), getBudgets(),
      getFixes(snapshot.url),
    ]);
    await apply(snapshot);
    startLive();
    return 'ok';
  }

  return { load, startLive, stopLive };
}

async function applyPass(
  opts: SurfaceOptions, state: SurfaceState, snapshot: CollectorSnapshot, onRun: () => void,
): Promise<void> {
  if (state.snapshot && state.snapshot.url !== snapshot.url) forgetPage(state);
  state.snapshot = snapshot;
  state.headers = opts.getHeaderMap?.() ?? {};
  const headers = await opts.getHeaders?.(state.tabId);
  const cold = isColdReading(state.cold, snapshot) ? state.cold : null;
  const run = buildRun(snapshot, {
    // One view is one entry in History, however many times it is read.
    id: snapshot.visitId,
    timestamp: Date.now(),
    runType: cold ? 'cold' : 'warm',
    // The conditions the reload ran under, not what the dialog remembers.
    throttle: cold?.throttle ?? 'none',
    ...(cold?.phone ? { phone: true } : {}),
    forced: state.forced,
    ...(cold?.label ? { label: cold.label } : {}),
    ...(state.coverage ? { coverage: state.coverage } : {}),
    ...(headers ? { headers } : {}),
    ...(Object.keys(state.headers).length > 0 ? { headerMap: state.headers } : {}),
    ...(state.accessibility ? { accessibility: state.accessibility } : {}),
  });
  state.history = await getRuns(run.url);
  // A saved Cold Run is shown as it was saved. The slowdown has ended, and anything
  // measured since, such as a click, happened at full speed.
  const kept = cold ? state.history.find((r) => r.id === run.id && r.runType === 'cold') : undefined;
  state.run = kept ? { ...kept, categories: run.categories.map((c) =>
    c.category === 'accessibility' ? c : kept.categories.find((k) => k.category === c.category) ?? c) } : run;
  state.delta = deltaFrom(state.history, state.run);
  onRun();

  // The service worker saves a Cold Run. This covers the ones it could not score.
  if (kept || (cold && (cold.phase !== 'done' || cold.captured))) return;
  const saved = await saveRun(run);
  state.history = saved.runs;
  state.rejectReason = saved.stored ? null : rejectReason(run);
}

/** Evidence gathered on demand describes one page, so it goes when the page does. */
function forgetPage(state: SurfaceState): void {
  state.accessibility = null;
  state.a11yResult = null;
  state.coverage = null;
  state.frames = null;
  state.diagnosticsNote = null;
}

function deltaFrom(history: readonly PerfRun[], run: PerfRun): number | null {
  const previous = history.find((r) => r.id !== run.id && r.score !== null && canCompare(r, run).ok);
  return previous?.score == null || run.score === null ? null : run.score - previous.score;
}

async function readSnapshot(tabId: number): Promise<CollectorSnapshot | null> {
  const res = await sendToTab(tabId, GET_SNAPSHOT);
  return res?.type === 'PERFLENS_SNAPSHOT' ? res.snapshot : null;
}

export async function readColdState(tabId: number): Promise<ColdState | null> {
  const res = await sendToRuntime({ type: 'PERFLENS_COLD_STATE', tabId });
  return res?.type === 'PERFLENS_COLD_FLAG' ? res.cold : null;
}

function originOf(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}
