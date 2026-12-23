import { beforeEach, describe, expect, it, vi } from 'vitest';
import { snapshot } from '../test/fixtures';
import type { LabJob } from '../shared/lab';
import { getJob, startLab } from './lab';

type OnUpdated = (id: number, info: { status?: string }) => void;

let session: Record<string, unknown>;
let local: Record<string, unknown>;
let commands: { method: string; params: Record<string, unknown> }[];
let attached: boolean;
let reloads: { bypassCache?: boolean }[];
let attachError: Error | null;

beforeEach(() => {
  session = {}; local = {}; commands = []; reloads = []; attached = false; attachError = null;
  const listeners = new Set<OnUpdated>();
  const store = (bag: Record<string, unknown>) => ({
    get: vi.fn(async (key: string) => ({ [key]: bag[key] })),
    set: vi.fn(async (items: Record<string, unknown>) => { Object.assign(bag, items); }),
    remove: vi.fn(async (key: string) => { delete bag[key]; }),
  });
  (globalThis as { chrome?: unknown }).chrome = {
    storage: { session: store(session), local: store(local) },
    scripting: { executeScript: vi.fn(async () => []) },
    debugger: {
      attach: vi.fn(async () => { if (attachError) throw attachError; attached = true; }),
      detach: vi.fn(async () => { attached = false; }),
      sendCommand: vi.fn(async (_t: object, method: string, params: Record<string, unknown> = {}) => {
        if (!attached) throw new Error('Debugger is not attached');
        commands.push({ method, params });
      }),
    },
    tabs: {
      // Each reload is a new view, loaded slower when nothing is blocked.
      reload: vi.fn(async (_id: number, options: { bypassCache?: boolean } = {}) => {
        reloads.push(options);
        for (const listener of [...listeners]) listener(1, { status: 'loading' });
        for (const listener of [...listeners]) listener(1, { status: 'complete' });
      }),
      sendMessage: vi.fn(async (_id: number, msg: { type: string }) => {
        if (msg.type !== 'PERFLENS_GET_SNAPSHOT') return { type: 'PERFLENS_OK' };
        const blocked = commands.filter((c) => c.method === 'Network.setBlockedURLs').at(-1);
        const without = ((blocked?.params.urls as string[] | undefined) ?? []).length > 0;
        return { type: 'PERFLENS_SNAPSHOT', snapshot: snapshot({
          visitId: `view-${reloads.length}`, lcp: without ? 1.0 : 3.0,
        }) };
      }),
      onUpdated: {
        addListener: (l: OnUpdated) => { listeners.add(l); },
        removeListener: (l: OnUpdated) => { listeners.delete(l); },
      },
    },
  };
  vi.useFakeTimers();
});

async function finished(): Promise<LabJob> {
  await vi.runAllTimersAsync();
  vi.useRealTimers();
  return (await getJob(1)) as LabJob;
}
const stored = (): { runType: string; label?: string }[] =>
  Object.entries(local).filter(([k]) => k.startsWith('perflens:runs:')).flatMap(([, v]) => v as []);

describe('repeating a Cold Run', () => {
  it('saves every run and reports them together', async () => {
    expect(await startLab(1, { kind: 'repeat', runs: 3, throttle: 'none', label: 'before' })).toEqual({ ok: true });
    const job = await finished();
    expect(job).toMatchObject({ phase: 'done', step: 3, total: 3 });
    expect(job.repeat?.spreads.LCP).toMatchObject({ median: 3, count: 3 });
    expect(stored().map((r) => [r.runType, r.label])).toEqual(Array(3).fill(['cold', 'before']));
    expect(reloads.every((r) => r.bypassCache === true)).toBe(true);
    // The page left on screen is shown as the last of them.
    expect(session['perflens:cold:1']).toMatchObject({ phase: 'done', visit: 'view-3', captured: true });
    expect(chrome.debugger.attach).not.toHaveBeenCalled();
  });

  it('holds the slowdown across the runs and lets go at the end', async () => {
    await startLab(1, { kind: 'repeat', runs: 2, throttle: '3g-6x', phone: true });
    const job = await finished();
    expect(job.phase).toBe('done');
    expect(chrome.debugger.attach).toHaveBeenCalledTimes(1);
    expect(commands.map((c) => c.method)).toContain('Emulation.setDeviceMetricsOverride');
    expect(attached).toBe(false);
  });

  it('does not start when the tab cannot be slowed', async () => {
    attachError = new Error('Another debugger is already attached');
    expect(await startLab(1, { kind: 'repeat', runs: 3, throttle: '3g-6x' }))
      .toEqual({ ok: false, reason: 'devtools-open' });
    expect(reloads).toHaveLength(0);
  });

  it('stops and says why when the slowdown ends part-way', async () => {
    await startLab(1, { kind: 'repeat', runs: 3, throttle: '3g-6x' });
    attached = false;
    const job = await finished();
    expect(job).toMatchObject({ phase: 'failed' });
    expect(job.message).toContain('debugging bar');
    expect(stored()).toHaveLength(0);
  });
});

describe('trying a page without something', () => {
  const request = {
    kind: 'experiment' as const, title: 'Compress the hero image',
    block: ['https://acme.com/hero.png'], estimate: { kind: 'time-ms' as const, value: 500 },
  };

  it('loads each way in turn, compares them, saves nothing and puts the page back', async () => {
    await startLab(1, request);
    const job = await finished();
    const lists = commands.filter((c) => c.method === 'Network.setBlockedURLs').map((c) => c.params.urls);
    // Once when attaching, then as it is and without, taking turns.
    expect(lists.slice(1)).toEqual([[], request.block, [], request.block]);
    expect(job.experiment?.rows.find((r) => r.measure === 'LCP'))
      .toMatchObject({ before: 3, after: 1, verdict: 'better' });
    expect(stored()).toHaveLength(0);
    expect(attached).toBe(false);
    expect(reloads.at(-1)).toEqual({});
  });
});
