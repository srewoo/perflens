import type { Finding, PerfRun } from '../shared/types';
import { track, type TrackedFix } from './check';

const KEY = 'perflens:fixes';
const MAX_PAGES = 50;

type Stored = Record<string, TrackedFix[]>;

const pageOf = (url: string): string => url.split(/[?#]/)[0] ?? url;

async function all(): Promise<Stored> {
  return ((await chrome.storage.local.get(KEY))[KEY] as Stored | undefined) ?? {};
}

export async function getFixes(url: string): Promise<TrackedFix[]> {
  return (await all())[pageOf(url)] ?? [];
}

/** Remember that this finding was sent off to be fixed. */
export async function trackFix(finding: Finding, run: PerfRun): Promise<void> {
  const stored = await all();
  const page = pageOf(run.url);
  const next: Stored = { ...stored, [page]: track(stored[page] ?? [], finding, run) };
  // Oldest pages go first once there are too many.
  const newest = (fixes: TrackedFix[]): number => Math.max(0, ...fixes.map((f) => f.at));
  const kept = Object.entries(next).sort(([, a], [, b]) => newest(b) - newest(a)).slice(0, MAX_PAGES);
  await chrome.storage.local.set({ [KEY]: Object.fromEntries(kept) });
}

export async function clearFixes(url: string): Promise<void> {
  const stored = await all();
  delete stored[pageOf(url)];
  await chrome.storage.local.set({ [KEY]: stored });
}
