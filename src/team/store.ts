import { byteLength, trimToBudget } from '../history/policy';
import type { PerfRun } from '../shared/types';
import type { TeamBundle } from './bundle';
import { redactUrl } from './redact';

/**
 * Runs received from other people. Kept apart from your own history so that importing
 * a file can never push one of your baselines out of its 20-run window.
 */

const RUNS_KEY = 'perflens:team';
const NAME_KEY = 'perflens:team:name';
/** History has 8MB of the 10MB Chrome allows; this must fit beside it. */
export const TEAM_BUDGET_BYTES = 1.5 * 1024 * 1024;

async function all(): Promise<PerfRun[]> {
  const got = await chrome.storage.local.get(RUNS_KEY);
  return (got[RUNS_KEY] as PerfRun[] | undefined) ?? [];
}

export async function getTeamRuns(url: string): Promise<PerfRun[]> {
  const page = pageOf(url);
  return (await all()).filter((r) => pageOf(r.url) === page);
}

/** Adds the runs that are new and drops the oldest ones when out of room. */
export async function importRuns(bundle: TeamBundle): Promise<{ added: number; dropped: number }> {
  const existing = await all();
  const known = new Set(existing.map((r) => r.id));
  const fresh = bundle.runs.filter((r) => !known.has(r.id)).map((r) => trimToBudget(r));
  const newestFirst = [...existing, ...fresh].sort((a, b) => b.timestamp - a.timestamp);
  const kept: PerfRun[] = [];
  let size = 0;
  for (const run of newestFirst) {
    size += byteLength(run);
    if (size > TEAM_BUDGET_BYTES) break;
    kept.push(run);
  }
  await chrome.storage.local.set({ [RUNS_KEY]: kept });
  return { added: fresh.length, dropped: newestFirst.length - kept.length };
}

export async function clearTeamRuns(url: string): Promise<void> {
  const page = pageOf(url);
  await chrome.storage.local.set({
    [RUNS_KEY]: (await all()).filter((r) => pageOf(r.url) !== page),
  });
}

export async function clearAllTeamRuns(): Promise<void> {
  await chrome.storage.local.remove(RUNS_KEY);
}

export async function getShareName(): Promise<string> {
  const name: unknown = (await chrome.storage.local.get(NAME_KEY))[NAME_KEY];
  return typeof name === 'string' ? name : '';
}

export async function setShareName(name: string): Promise<void> {
  await chrome.storage.local.set({ [NAME_KEY]: name });
}

/** Shared runs arrive with credentials blanked, so blank them here too before matching. */
function pageOf(url: string): string {
  const page = redactUrl(url);
  return page.split('#')[0] ?? page;
}
