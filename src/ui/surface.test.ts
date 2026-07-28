// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mountSurface, type SurfaceOptions } from './surface';
import { installChromeMock, settle, type ChromeMock } from '../test/chrome-mock';
import { snapshot } from '../test/fixtures';
import type { PerfRun } from '../shared/types';

/**
 * Controller-level tests. The scoring layer is pure and covered elsewhere; the
 * defects that actually reach users live here — in the cold-run handshake, the
 * live-refresh loop, the load gate, and what gets written to history.
 */

let mock: ChromeMock;
let root: HTMLElement;

function mount(over: Partial<SurfaceOptions> = {}): void {
  mountSurface({
    root,
    showExport: true,
    resolveTab: async () => ({ tabId: 1, url: mock.snapshot.url, restricted: false }),
    ...over,
  });
}

/** How many times axe injection was attempted. */
function scriptingCalls(): number {
  const fn = chrome.scripting.executeScript as unknown as { mock: { calls: unknown[] } };
  return fn.mock.calls.length;
}

function storedRuns(): PerfRun[] {
  const key = Object.keys(mock.local).find((k) => k.startsWith('perflens:runs:'));
  return key ? (mock.local[key] as PerfRun[]) : [];
}

beforeEach(() => {
  document.body.innerHTML = '<main id="app"></main>';
  root = document.getElementById('app') as HTMLElement;
  mock = installChromeMock(snapshot());
});

afterEach(() => {
  vi.useRealTimers();
  window.dispatchEvent(new Event('pagehide')); // stop any live timer
});

describe('mountSurface — first read', () => {
  it('renders the score and stores the run', async () => {
    mount();
    await settle();
    expect(root.textContent).toContain('PerfLens Score');
    expect(storedRuns()).toHaveLength(1);
    expect(storedRuns()[0]?.runType).toBe('warm');
  });

  it('shows a restricted state without reaching for the collector', async () => {
    mount({ resolveTab: async () => ({ tabId: 1, url: 'chrome://settings', restricted: true }) });
    await settle();
    expect(root.textContent).toContain("This page can't be measured");
    expect(mock.tabMessages).toHaveLength(0);
  });

  it('explains itself when the collector is unreachable', async () => {
    mock.collectorGone = true;
    mount();
    await settle();
    expect(root.textContent).toContain('No reading yet');
  });
});

describe('cold runs', () => {
  it('labels the reading cold for as long as the tab stays the cold one', async () => {
    // The flag is read, never consumed: a long-lived surface (panel, pop-out)
    // must keep labelling post-reload readings `cold` across re-reads.
    mock.cold = { wasCold: true, captured: false };
    mount();
    await settle();
    expect(storedRuns()[0]?.runType).toBe('cold');

    // Re-read the same tab — still cold, not silently downgraded to warm.
    root.querySelector<HTMLElement>('[data-action="refresh"]')?.click();
    await settle();
    expect(storedRuns().every((r) => r.runType === 'cold')).toBe(true);
  });

  it('does not double-store a cold run the service worker already captured', async () => {
    mock.cold = { wasCold: true, captured: true };
    mount();
    await settle();
    expect(storedRuns()).toHaveLength(0); // the SW's auto-capture owns this one
    expect(root.textContent).toContain('PerfLens Score');
  });

  it('asks the service worker to start the cold run', async () => {
    mount();
    await settle();
    root.querySelector<HTMLElement>('[data-action="cold"]')?.click();
    await settle();
    expect(mock.runtimeMessages.some((m) => m.type === 'PERFLENS_COLD_RUN')).toBe(true);
    expect(root.textContent).toContain('Starting Cold Run');
  });
});

describe('live refresh', () => {
  it('re-reads the collector while the surface is open', async () => {
    vi.useFakeTimers();
    mount();
    await vi.advanceTimersByTimeAsync(0);
    await settle();
    const before = mock.tabMessages.length;

    mock.snapshot = snapshot({ lcp: 4.8, cls: 0.3 });
    await vi.advanceTimersByTimeAsync(1100);
    await settle();

    expect(mock.tabMessages.length).toBeGreaterThan(before);
    expect(root.textContent).toContain('4.80');
  });

  it('stops polling once the collector goes away', async () => {
    vi.useFakeTimers();
    mount();
    await vi.advanceTimersByTimeAsync(0);
    await settle();

    mock.collectorGone = true;
    await vi.advanceTimersByTimeAsync(1100);
    await settle();
    const after = mock.tabMessages.length;

    await vi.advanceTimersByTimeAsync(5000);
    await settle();
    expect(mock.tabMessages.length).toBe(after);
  });

  it('does not spam history with identical passive re-reads', async () => {
    vi.useFakeTimers();
    mount();
    await vi.advanceTimersByTimeAsync(0);
    await settle();

    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(1100);
      await settle();
    }
    expect(storedRuns()).toHaveLength(1);
  });
});

describe('still-loading pages', () => {
  it('never stores a pre-load reading and says why', async () => {
    mock.snapshot = snapshot({ loaded: false, tbt: null, inp: null, interacted: false });
    mount();
    await settle();
    expect(root.textContent).toContain('Still loading');
    expect(storedRuns()).toHaveLength(0);
  });

  it('disables the accessibility scan until load (F5 AC)', async () => {
    mock.snapshot = snapshot({ loaded: false, tbt: null });
    mount();
    await settle();
    const btn = root.querySelector<HTMLButtonElement>('[data-action="a11y"]');
    expect(btn?.disabled).toBe(true);

    btn?.click();
    await settle();
    expect(scriptingCalls()).toBe(0); // axe was never injected
    expect(root.textContent).not.toContain('Scanning accessibility');
  });
});

describe('element highlighting', () => {
  it('asks the page to outline the LCP element on hover, and clears it after', async () => {
    mock.snapshot = snapshot({ lcpElement: { selector: '#hero img', label: '<img> hero.webp' } });
    mount();
    await settle();

    const row = root.querySelector<HTMLElement>('[data-hover-selector]');
    expect(row).not.toBeNull();
    row?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    await settle();
    const highlight = mock.tabMessages.find((m) => m.msg.type === 'PERFLENS_HIGHLIGHT');
    expect(highlight?.msg.selectors).toEqual(['#hero img']);

    row?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
    await settle();
    expect(mock.tabMessages.some((m) => m.msg.type === 'PERFLENS_HIGHLIGHT_CLEAR')).toBe(true);
  });
});

describe('check evidence', () => {
  it('opens the checks behind a category score', async () => {
    mount();
    await settle();
    root.querySelector<HTMLElement>('[data-action="checks"]')?.click();
    await settle();
    expect(root.textContent).toContain('Best Practices checks');
    expect(root.textContent).toContain('Served over HTTPS');
  });
});
