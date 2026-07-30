import { describe, it, expect, vi, beforeEach } from 'vitest';
import { applyThrottling, clearThrottling, THROTTLE_PROFILES } from './throttle';

interface Sent {
  readonly command: string;
  readonly params?: Record<string, unknown>;
}

let sent: Sent[];
let attachError: Error | null;

function installDebugger(present = true): void {
  sent = [];
  attachError = null;
  (globalThis as { chrome?: unknown }).chrome = present
    ? {
        debugger: {
          attach: vi.fn(async () => {
            if (attachError) throw attachError;
          }),
          detach: vi.fn(async () => undefined),
          sendCommand: vi.fn(async (_t: unknown, command: string, params?: Record<string, unknown>) => {
            sent.push(params === undefined ? { command } : { command, params });
          }),
        },
      }
    : {};
}

const commands = (): string[] => sent.map((s) => s.command);
const paramsFor = (command: string): Record<string, unknown> | undefined =>
  sent.find((s) => s.command === command)?.params;

beforeEach(() => installDebugger());

describe('THROTTLE_PROFILES', () => {
  it('has no settings for the un-throttled profile', () => {
    expect(THROTTLE_PROFILES.none).toBeNull();
  });

  it("uses Lighthouse's Slow 4G numbers so the two tools simulate the same device", () => {
    const p = THROTTLE_PROFILES['slow-4g-4x'];
    expect(p?.cpuRate).toBe(4);
    expect(p?.latencyMs).toBe(150);
    // 1.6 Mbps × 0.9, in bytes/sec.
    expect(p?.downloadBps).toBe(Math.round((1.6 * 1024 * 1024) / 8 * 0.9));
  });

  it('slows the CPU less on the lighter profile', () => {
    expect(THROTTLE_PROFILES['fast-4g-2x']?.cpuRate).toBeLessThan(
      THROTTLE_PROFILES['slow-4g-4x']?.cpuRate as number,
    );
  });
});

describe('applyThrottling', () => {
  it('does nothing at all for the un-throttled profile', async () => {
    // No attach, so no debugger banner and no permission needed on the common path.
    expect(await applyThrottling(1, 'none')).toEqual({ ok: true });
    expect(commands()).toEqual([]);
    expect(chrome.debugger.attach).not.toHaveBeenCalled();
  });

  it('sets CPU and network conditions', async () => {
    expect(await applyThrottling(1, 'slow-4g-4x')).toEqual({ ok: true });
    expect(commands()).toContain('Emulation.setCPUThrottlingRate');
    expect(commands()).toContain('Network.emulateNetworkConditions');
    expect(paramsFor('Emulation.setCPUThrottlingRate')).toEqual({ rate: 4 });
    expect(paramsFor('Network.emulateNetworkConditions')).toMatchObject({
      offline: false,
      latency: 150,
    });
  });

  it('enables the Network domain before emulating it', async () => {
    // emulateNetworkConditions silently succeeds and does nothing if Network is
    // not enabled first — which would produce an "throttled" run that was not.
    await applyThrottling(1, 'slow-4g-4x');
    const order = commands();
    expect(order.indexOf('Network.enable')).toBeLessThan(
      order.indexOf('Network.emulateNetworkConditions'),
    );
  });

  it('reports a missing debugger permission rather than throwing', async () => {
    installDebugger(false);
    expect(await applyThrottling(1, 'slow-4g-4x')).toEqual({
      ok: false, reason: 'no-permission',
    });
  });

  it('recognises DevTools already holding the tab', async () => {
    // Chrome allows one debugger client per target, and having DevTools open is a
    // normal thing for a developer to be doing — not an error to report as one.
    attachError = new Error('Another debugger is already attached to the tab with id: 1.');
    expect(await applyThrottling(1, 'slow-4g-4x')).toEqual({
      ok: false, reason: 'devtools-open',
    });
  });

  it('falls back to a generic failure for an unrecognised attach error', async () => {
    attachError = new Error('Cannot access contents of the page');
    expect(await applyThrottling(1, 'slow-4g-4x')).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('undoes a half-applied profile rather than measuring under unknown conditions', async () => {
    (chrome.debugger.sendCommand as unknown as { mockImplementation: (f: unknown) => void })
      .mockImplementation(async (_t: unknown, command: string) => {
        if (command === 'Network.emulateNetworkConditions') throw new Error('nope');
        sent.push({ command });
      });

    const result = await applyThrottling(1, 'slow-4g-4x');
    expect(result).toEqual({ ok: false, reason: 'unavailable' });
    // CPU throttling was applied before the failure; it must not be left behind.
    expect(chrome.debugger.detach).toHaveBeenCalled();
  });
});

describe('clearThrottling', () => {
  it('resets CPU and network, then detaches', async () => {
    await applyThrottling(1, 'slow-4g-4x');
    sent = [];
    await clearThrottling(1);

    expect(paramsFor('Emulation.setCPUThrottlingRate')).toEqual({ rate: 1 });
    expect(paramsFor('Network.emulateNetworkConditions')).toMatchObject({
      latency: 0, downloadThroughput: -1, uploadThroughput: -1,
    });
    expect(chrome.debugger.detach).toHaveBeenCalled();
  });

  it('still detaches when resetting the conditions fails', async () => {
    // The tab may already have gone. Leaving a live tab throttled because a reset
    // threw would look to the user like the site had simply become slow.
    (chrome.debugger.sendCommand as unknown as { mockImplementation: (f: unknown) => void })
      .mockImplementation(async () => {
        throw new Error('No target with given id found');
      });

    await expect(clearThrottling(1)).resolves.toBeUndefined();
    expect(chrome.debugger.detach).toHaveBeenCalled();
  });

  it('is a no-op without the debugger permission', async () => {
    installDebugger(false);
    await expect(clearThrottling(1)).resolves.toBeUndefined();
  });

  it('survives a detach that throws because nothing was attached', async () => {
    (chrome.debugger.detach as unknown as { mockImplementation: (f: unknown) => void })
      .mockImplementation(async () => {
        throw new Error('Debugger is not attached to the tab');
      });
    await expect(clearThrottling(1)).resolves.toBeUndefined();
  });
});
