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

/** Choose a Cold Run option. */
function pick(name: string, value: string): void {
  (root.querySelector(`[name="${name}"][value="${value}"]`) as HTMLInputElement).checked = true;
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
    // A freshly injected collector is given a moment before it is asked again.
    await vi.waitFor(() => expect(root.textContent).toContain('No reading yet'));
  });
});

describe('cold runs', () => {
  /** The surface polls until the run ends. Left running, it would reload during a later test. */
  async function endColdRun(): Promise<void> {
    mock.cold = { phase: 'done', captured: false, interrupted: true };
    await vi.waitFor(() => expect(root.textContent).toContain('switched off'));
  }

  it('labels the reading cold for as long as the tab stays the cold one', async () => {
    // The flag is read, never consumed: a long-lived surface (panel, pop-out)
    // must keep labelling post-reload readings `cold` across re-reads.
    mock.cold = { phase: 'done', captured: false, visit: 'visit-1' };
    mount();
    await settle();
    expect(storedRuns()[0]?.runType).toBe('cold');

    // Re-read the same tab — still cold, not silently downgraded to warm.
    root.querySelector<HTMLElement>('[data-action="refresh"]')?.click();
    await settle();
    expect(storedRuns().map((r) => r.runType)).toEqual(['cold']); // one view, one entry
  });

  it('leaves saving to the service worker while the page settles', async () => {
    mock.cold = { phase: 'settling', captured: false, throttle: 'slow-4g-4x' };
    mount();
    await settle();
    expect(storedRuns()).toHaveLength(0);
    expect(root.textContent).toContain('throttled');
  });

  it('does not call a route opened after the Cold Run cold', async () => {
    mock.cold = { phase: 'done', captured: true, visit: 'an-earlier-view', throttle: 'slow-4g-4x' };
    mount();
    await settle();
    expect(storedRuns().map((r) => [r.runType, r.context.throttle])).toEqual([['warm', 'none']]);
  });

  it('does not double-store a cold run the service worker already captured', async () => {
    mock.cold = { phase: 'done', captured: true, visit: 'visit-1' };
    mount();
    await settle();
    expect(storedRuns()).toHaveLength(0); // the SW's auto-capture owns this one
    expect(root.textContent).toContain('PerfLens Score');
  });

  it('offers the throttling choice before starting, and does not measure yet', async () => {
    mount();
    await settle();
    root.querySelector<HTMLElement>('[data-action="cold"]')?.click();
    await settle();

    for (const option of ['4× slower', 'Slow 4G', '3G', 'No network']) {
      expect(root.textContent).toContain(option);
    }
    expect(mock.runtimeMessages.some((m) => m.type === 'PERFLENS_COLD_RUN')).toBe(false);
  });

  it('asks the service worker to start an un-throttled cold run', async () => {
    mock.cold = { phase: 'loading', captured: false, before: 'visit-1' };
    mount();
    await settle();
    root.querySelector<HTMLElement>('[data-action="cold"]')?.click();
    await settle();
    root.querySelector<HTMLElement>('[data-action="cold-start"]')?.click();
    await settle();

    const msg = mock.runtimeMessages.find((m) => m.type === 'PERFLENS_COLD_RUN');
    expect(msg).toMatchObject({ throttle: 'none' });
    expect(root.textContent).toContain('Starting Cold Run');
    await endColdRun();
  });

  it('passes the chosen throttling profile through to the service worker', async () => {
    mock.cold = { phase: 'loading', captured: false, before: 'visit-1' };
    // Chrome forbids `debugger` as an optional permission, so there is no
    // permission request to make: the profile the user picks *is* the consent, and
    // nothing attaches unless they pick a throttled one.
    mount();
    await settle();
    root.querySelector<HTMLElement>('[data-action="cold"]')?.click();
    await settle();
    pick('machine', '4');
    pick('network', 'slow-4g');
    root.querySelector<HTMLElement>('[data-action="cold-start"]')?.click();
    await settle();

    expect(mock.runtimeMessages.find((m) => m.type === 'PERFLENS_COLD_RUN'))
      .toMatchObject({ throttle: 'slow-4g-4x' });
    expect(root.textContent).toContain('Starting Cold Run');
    await endColdRun();
  });

  it('waits for a slow page, then shows the reading as slowed down', async () => {
    mount();
    await settle();
    root.querySelector<HTMLElement>('[data-action="cold"]')?.click();
    await settle();
    mock.cold = { phase: 'loading', captured: false, before: 'visit-1', throttle: '3g-6x' };
    vi.useFakeTimers();
    root.querySelector<HTMLElement>('[data-action="cold-start"]')?.click();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(root.textContent).toContain('Starting Cold Run');

    mock.snapshot = { ...mock.snapshot, visitId: 'visit-2' };
    mock.cold = { phase: 'done', captured: true, visit: 'visit-2', throttle: '3g-6x' };
    await vi.advanceTimersByTimeAsync(1000);
    vi.useRealTimers();
    expect(root.textContent).toContain('throttled');
  });

  it('shows a saved Cold Run as it was saved, not with what happened at full speed since', async () => {
    mock.cold = { phase: 'done', captured: false, visit: 'visit-1', throttle: '3g-6x' };
    mount();
    await settle();
    expect(root.textContent).toContain('Measured as');
    mock.snapshot = { ...mock.snapshot, inp: 999 };
    root.querySelector<HTMLElement>('[data-action="refresh"]')?.click();
    await settle();
    expect(storedRuns().map((r) => r.metrics.INP.value)).toEqual([150]);
    expect(root.textContent).not.toContain('999');
  });

  it('says so when the slowdown was cancelled', async () => {
    mount();
    await settle();
    root.querySelector<HTMLElement>('[data-action="cold"]')?.click();
    await settle();
    mock.cold = { phase: 'done', captured: false, interrupted: true };
    root.querySelector<HTMLElement>('[data-action="cold-start"]')?.click();
    await settle();
    expect(root.textContent).toContain('switched off before the page finished');
  });

  it('says so when the page moved on before it could be measured', async () => {
    mount();
    await settle();
    root.querySelector<HTMLElement>('[data-action="cold"]')?.click();
    await settle();
    mock.cold = { phase: 'done', captured: false };
    root.querySelector<HTMLElement>('[data-action="cold-start"]')?.click();
    await settle();
    expect(root.textContent).toContain('went to another address');
  });

  it('warns about the debugger banner before the user commits', async () => {
    mount();
    await settle();
    root.querySelector<HTMLElement>('[data-action="cold"]')?.click();
    await settle();
    expect(root.textContent).toContain('debugging bar');
  });

  it('explains a DevTools conflict instead of silently running unthrottled', async () => {
    mock.throttleGranted = false;
    mount();
    await settle();
    root.querySelector<HTMLElement>('[data-action="cold"]')?.click();
    await settle();
    pick('machine', '4');
    pick('network', 'slow-4g');
    root.querySelector<HTMLElement>('[data-action="cold-start"]')?.click();
    await settle();

    expect(root.textContent).toContain('nothing was measured');
    // The choices survive, so trying again is one click.
    expect(root.querySelector<HTMLInputElement>('[name="network"]:checked')?.value).toBe('slow-4g');
  });
});

describe('manual re-read', () => {
  it('re-reads the collector and shows the values it read', async () => {
    mount();
    await settle();
    const before = mock.tabMessages.length;

    mock.snapshot = snapshot({ lcp: 4.8, cls: 0.3 });
    root.querySelector<HTMLElement>('[data-action="refresh"]')?.click();
    await settle();

    expect(mock.tabMessages.length).toBeGreaterThan(before);
    expect(root.textContent).toContain('4.80');
  });

  it('spins the icon while re-reading, then stops', async () => {
    // The read is faster than the eye and the surface already polls every
    // second, so the spinner is the only thing that tells the user the click
    // landed. Without it the button reads as dead.
    vi.useFakeTimers();
    mount();
    await vi.advanceTimersByTimeAsync(0);
    await settle();
    expect(root.querySelector('[data-action="refresh"].spin')).toBeNull();

    root.querySelector<HTMLElement>('[data-action="refresh"]')?.click();
    await settle();
    expect(root.querySelector('[data-action="refresh"].spin')).not.toBeNull();

    await vi.advanceTimersByTimeAsync(600);
    await settle();
    expect(root.querySelector('[data-action="refresh"].spin')).toBeNull();
  });
});

describe('live re-render keeps the state the user owns', () => {
  it('leaves an expanded section expanded across a live tick', async () => {
    // It used to collapse within a second of being opened: the 1s tick replaced
    // root.innerHTML wholesale, so Navigation timing could not be read at all.
    vi.useFakeTimers();
    mount();
    await vi.advanceTimersByTimeAsync(0);
    await settle();

    const navTiming = root.querySelector<HTMLDetailsElement>('details[data-key="nav-timing"]');
    expect(navTiming).not.toBeNull();
    expect(navTiming!.open).toBe(false);
    navTiming!.open = true;

    mock.snapshot = snapshot({ cls: 0.2 }); // force a changed render
    await vi.advanceTimersByTimeAsync(1100);
    await settle();

    expect(root.querySelector<HTMLDetailsElement>('details[data-key="nav-timing"]')!.open).toBe(true);
  });

  it('does not touch the DOM when nothing changed', async () => {
    vi.useFakeTimers();
    mount();
    await vi.advanceTimersByTimeAsync(0);
    await settle();

    const before = root.firstElementChild;
    await vi.advanceTimersByTimeAsync(1100); // identical snapshot
    await settle();

    // Same nodes, not rebuilt — so scroll position and selection survive.
    expect(root.firstElementChild).toBe(before);
  });

  it('still swaps the surface for an overlay', async () => {
    // Guard on the skip-identical optimisation: overlays must never be stranded.
    mount();
    await settle();
    root.querySelector<HTMLElement>('[data-action="history"]')?.click();
    await settle();
    expect(root.textContent).toContain('History');

    root.querySelector<HTMLElement>('[data-action="back"]')?.click();
    await settle();
    expect(root.textContent).toContain('PerfLens Score');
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

describe('CrUX field data (opt-in)', () => {
  /** Whatever the surface passed to fetch, or null if it never called it. */
  function fetchCalls(): [string, RequestInit][] {
    const f = globalThis.fetch as unknown as { mock?: { calls: [string, RequestInit][] } };
    return f.mock?.calls ?? [];
  }

  beforeEach(() => {
    globalThis.fetch = vi.fn(async () =>
      ({
        status: 200,
        ok: true,
        json: async () => ({
          record: {
            metrics: {
              largest_contentful_paint: {
                percentiles: { p75: 3200 },
                histogram: [{ density: 0.6 }, { density: 0.25 }, { density: 0.15 }],
              },
            },
          },
        }),
      }) as unknown as Response,
    );
  });

  it('makes no network request at all by default', async () => {
    mount();
    await settle();
    expect(fetchCalls()).toHaveLength(0);
    expect(root.textContent).not.toContain('Real-user field data');
  });

  it('does not look anything up on consent alone, without a key', async () => {
    mock.local['perflens:field:consent'] = true;
    mount();
    await settle();
    expect(fetchCalls()).toHaveLength(0);
  });

  it('fetches and shows field data once consent and a key are stored', async () => {
    mock.local['perflens:field:consent'] = true;
    mock.local['perflens:field:key'] = 'KEY';
    mount();
    await settle();

    // Two requests: the current p75 and the 25-week history, in parallel.
    expect(fetchCalls()).toHaveLength(2);
    const urls = fetchCalls().map(([u]) => u);
    expect(urls.some((u) => u.includes('queryRecord'))).toBe(true);
    expect(urls.some((u) => u.includes('queryHistoryRecord'))).toBe(true);
    expect(root.textContent).toContain('Real-user field data');
    expect(root.textContent).toContain('3.20s');
  });

  it('sends the origin only — never the path, query or fragment', async () => {
    // The privacy promise lives or dies here, so the fixture carries a path, a
    // query and a fragment that would all be disclosive.
    mock.snapshot = snapshot({ url: 'https://acme.com/recordings/42?token=s3cret#notes' });
    mock.local['perflens:field:consent'] = true;
    mock.local['perflens:field:key'] = 'KEY';
    mount();
    await settle();

    const [, init] = fetchCalls()[0] ?? [];
    const body = init?.body as string;
    expect(JSON.parse(body)).toEqual({ origin: 'https://acme.com' });
    for (const secret of ['recordings', '42', 's3cret', 'notes', 'token']) {
      expect(body).not.toContain(secret);
    }
  });

  it('does not re-fetch on every live tick', async () => {
    // The surface re-reads every second; a request on that cadence would burn
    // the user's CrUX quota in minutes.
    vi.useFakeTimers();
    mock.local['perflens:field:consent'] = true;
    mock.local['perflens:field:key'] = 'KEY';
    mount();
    await vi.advanceTimersByTimeAsync(0);
    await settle();
    expect(fetchCalls()).toHaveLength(2);

    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(1100);
      await settle();
    }
    expect(fetchCalls()).toHaveLength(2);
  });

  it('refuses to store consent when the key field is left empty', async () => {
    mount();
    await settle();
    root.querySelector<HTMLElement>('[data-action="settings"]')?.click();
    await settle();
    root.querySelector<HTMLElement>('[data-action="field-enable"]')?.click();
    await settle();
    expect(root.textContent).toContain('Send this origin to Google?');

    root.querySelector<HTMLElement>('[data-action="field-consent-accept"]')?.click();
    await settle();

    expect(root.textContent).toContain('A CrUX API key is required');
    expect(mock.local['perflens:field:consent']).toBeUndefined();
    expect(fetchCalls()).toHaveLength(0);
  });

  it('stores consent and key together when the dialog is completed', async () => {
    mount();
    await settle();
    root.querySelector<HTMLElement>('[data-action="settings"]')?.click();
    await settle();
    root.querySelector<HTMLElement>('[data-action="field-enable"]')?.click();
    await settle();

    const input = root.querySelector<HTMLInputElement>('#crux-key');
    expect(input).not.toBeNull();
    input!.value = 'my-key';
    root.querySelector<HTMLElement>('[data-action="field-consent-accept"]')?.click();
    await settle();

    expect(mock.local['perflens:field:consent']).toBe(true);
    expect(mock.local['perflens:field:key']).toBe('my-key');
  });

  it('forgets the key when the user turns field data off', async () => {
    mock.local['perflens:field:consent'] = true;
    mock.local['perflens:field:key'] = 'KEY';
    mount();
    await settle();
    root.querySelector<HTMLElement>('[data-action="settings"]')?.click();
    await settle();
    root.querySelector<HTMLElement>('[data-action="field-disable"]')?.click();
    await settle();

    expect(mock.local['perflens:field:consent']).toBeUndefined();
    expect(mock.local['perflens:field:key']).toBeUndefined();
  });

  it('keeps the local reading when the lookup fails', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    mock.local['perflens:field:consent'] = true;
    mock.local['perflens:field:key'] = 'KEY';
    mount();
    await settle();

    expect(root.textContent).toContain('PerfLens Score');
    expect(root.textContent).toContain("Couldn't reach CrUX");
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
