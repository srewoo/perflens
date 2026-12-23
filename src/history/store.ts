import type { PerfRun } from '../shared/types';
import {
  shouldStore, trimToBudget, evictionPlan, byteLength, capRuns,
} from './policy';

/**
 * chrome.storage.local history persistence (PRD F9). Writes go straight to
 * storage as runs are produced — never held in service-worker memory (R3).
 * Pure decisions live in policy.ts; this file is just the IO.
 */

const RUNS_PREFIX = 'perflens:runs:';
const INDEX_KEY = 'perflens:index';

interface IndexEntry {
  readonly bytes: number;
  readonly lastTs: number;
}
type Index = Record<string, IndexEntry>;

function keyFor(url: string): string {
  // Key per-URL, ignoring the fragment so #hash noise doesn't fragment history.
  const clean = url.split('#')[0] ?? url;
  return RUNS_PREFIX + clean;
}

/**
 * Serialises every mutation of the history.
 *
 * `chrome.storage` has no transactions, so each write here is a read-modify-write
 * that another writer can interleave with. And there are always several writers:
 * an open surface re-reads and stores every second, a manual refresh can land on
 * top of that, and the service worker's cold-run auto-capture writes on its own
 * schedule. Two overlapping `saveRun` calls used to read the same list, each push
 * their own run onto it, and both write — so the slower one silently erased the
 * faster one's run while still reporting `stored: true`.
 *
 * Chaining through one promise makes the read and the write a single critical
 * section *within this JS context*, which covers every writer above except the
 * service worker, which runs in its own context. That last window is closed by
 * merging on write rather than overwriting — see `mergeRuns`.
 */
let queue: Promise<unknown> = Promise.resolve();

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  // `then(op, op)` so one failed write can't wedge the queue for everything after.
  const result = queue.then(operation, operation);
  queue = result.catch(() => undefined);
  return result;
}

export async function getRuns(url: string): Promise<PerfRun[]> {
  const key = keyFor(url);
  const got = await chrome.storage.local.get(key);
  return (got[key] as PerfRun[] | undefined) ?? [];
}

export interface SaveResult {
  /** The per-URL list after the attempt (newest first). */
  readonly runs: PerfRun[];
  /**
   * False when the history policy rejected the run — a suppressed (dev-build)
   * score, a still-loading page, or a duplicate passive read. Callers must not
   * assume a write happened: the Cold Run handshake hands ownership of the write
   * to whoever actually performed it.
   */
  readonly stored: boolean;
}

/**
 * Combine a new run with whatever is in storage now, keyed by run id.
 *
 * Merging rather than overwriting means a run written by another extension
 * context between this call's read and its write survives: the worst outcome is
 * that both runs are kept, which is correct, instead of one being dropped. Sorted
 * newest-first because callers and the History view both assume that order, and a
 * concurrent write may have inserted an older run.
 */
function mergeRuns(stored: readonly PerfRun[], run: PerfRun): PerfRun[] {
  const byId = new Map<string, PerfRun>();
  for (const existing of stored) byId.set(existing.id, existing);
  byId.set(run.id, run);
  return capRuns([...byId.values()].sort((a, b) => b.timestamp - a.timestamp));
}

/** Persist a run if eligible. */
export function saveRun(run: PerfRun): Promise<SaveResult> {
  return serialize(async () => {
    const key = keyFor(run.url);
    const existing = await getRuns(run.url);
    // The stored reading of the same view, which this one would replace.
    const last = existing.find((r) => r.id === run.id) ?? existing[0];
    if (!shouldStore(run, last)) return { runs: existing, stored: false };

    const list = mergeRuns(existing, trimToBudget(run));
    await chrome.storage.local.set({ [key]: list });

    await updateIndex(run.url, byteLength(list), run.timestamp);
    await enforceGlobalBudget();
    return { runs: list, stored: true };
  });
}

export function removeRun(url: string, id: string): Promise<void> {
  return serialize(async () => {
    const kept = (await getRuns(url)).filter((r) => r.id !== id);
    await chrome.storage.local.set({ [keyFor(url)]: kept });
  });
}

export function clearUrl(url: string): Promise<void> {
  return serialize(async () => {
    await chrome.storage.local.remove(keyFor(url));
    const index = await getIndex();
    delete index[url.split('#')[0] ?? url];
    await chrome.storage.local.set({ [INDEX_KEY]: index });
  });
}

export function clearAll(): Promise<void> {
  return serialize(async () => {
    // Swept by prefix rather than from the index: this is the action a user takes
    // when they want everything gone, so it must also collect any run key the
    // index has lost track of.
    const all = await chrome.storage.local.get(null);
    const keys = Object.keys(all).filter((k) => k.startsWith(RUNS_PREFIX) || k === INDEX_KEY);
    await chrome.storage.local.remove(keys);
  });
}

/**
 * How many URLs currently hold stored runs (settings screen, R-H4).
 *
 * Read from the index, not by listing storage: `get(null)` deserialises every
 * stored run — up to the full 8MB budget — to answer a question the index
 * already holds. Every write path here keeps the index in step.
 */
export async function urlCount(): Promise<number> {
  return Object.keys(await getIndex()).length;
}

export async function storageUsage(): Promise<{ bytes: number; quotaBytes: number }> {
  const bytes = await chrome.storage.local.getBytesInUse(null);
  // Default chrome.storage.local quota is ~10MB; PerfLens self-limits to 8MB.
  return { bytes, quotaBytes: 8 * 1024 * 1024 };
}

async function getIndex(): Promise<Index> {
  const got = await chrome.storage.local.get(INDEX_KEY);
  return (got[INDEX_KEY] as Index | undefined) ?? {};
}

async function updateIndex(url: string, bytes: number, lastTs: number): Promise<void> {
  const index = await getIndex();
  index[url.split('#')[0] ?? url] = { bytes, lastTs };
  await chrome.storage.local.set({ [INDEX_KEY]: index });
}

async function enforceGlobalBudget(): Promise<void> {
  const index = await getIndex();
  const usage = Object.entries(index).map(([url, e]) => ({ url, bytes: e.bytes, lastTs: e.lastTs }));
  const evict = evictionPlan(usage);
  if (evict.length === 0) return;
  await chrome.storage.local.remove(evict.map((u) => RUNS_PREFIX + u));
  for (const u of evict) delete index[u];
  await chrome.storage.local.set({ [INDEX_KEY]: index });
}
