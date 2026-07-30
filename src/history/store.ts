import type { PerfRun } from '../shared/types';
import {
  shouldStore, trimToBudget, pushCapped, evictionPlan, byteLength,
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

/** Persist a run if eligible. */
export async function saveRun(run: PerfRun): Promise<SaveResult> {
  const key = keyFor(run.url);
  const existing = await getRuns(run.url);
  // The newest stored run gates duplicate passive writes (policy.shouldStore).
  if (!shouldStore(run, existing[0])) return { runs: existing, stored: false };

  const list = pushCapped(existing, trimToBudget(run));
  await chrome.storage.local.set({ [key]: list });

  await updateIndex(run.url, byteLength(list), run.timestamp);
  await enforceGlobalBudget();
  return { runs: list, stored: true };
}

export async function clearUrl(url: string): Promise<void> {
  await chrome.storage.local.remove(keyFor(url));
  const index = await getIndex();
  delete index[url.split('#')[0] ?? url];
  await chrome.storage.local.set({ [INDEX_KEY]: index });
}

export async function clearAll(): Promise<void> {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((k) => k.startsWith(RUNS_PREFIX) || k === INDEX_KEY);
  await chrome.storage.local.remove(keys);
}

/** How many URLs currently hold stored runs (settings screen, R-H4). */
export async function urlCount(): Promise<number> {
  const all = await chrome.storage.local.get(null);
  return Object.keys(all).filter((k) => k.startsWith(RUNS_PREFIX)).length;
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
