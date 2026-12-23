// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installChromeMock, settle, type ChromeMock } from '../../test/chrome-mock';
import { snapshot } from '../../test/fixtures';
import { createBundle } from '../../team/bundle';
import { buildRun } from '../../scoring/build-run';
import { mountSurface, type SurfaceOptions } from '../surface';

let mock: ChromeMock;
let root: HTMLElement;

function mount(over: Partial<SurfaceOptions> = {}): void {
  mountSurface({
    root, showExport: true,
    resolveTab: async () => ({ tabId: 1, url: mock.snapshot.url, restricted: false }), ...over,
  });
}
async function click(action: string): Promise<void> {
  root.querySelector<HTMLElement>(`[data-action="${action}"]`)?.click();
  await settle(80);
}
const input = (id: string): HTMLInputElement => root.querySelector<HTMLInputElement>(`#${id}`)!;

beforeEach(() => {
  vi.stubGlobal('CSS', { escape: (s: string) => s.replace(/[^\w-]/g, '\\$&') });
  document.body.innerHTML = '<main id="app"></main>';
  root = document.getElementById('app') as HTMLElement;
  mock = installChromeMock(snapshot());
});
afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  vi.unstubAllGlobals();
});

describe('site access', () => {
  it('asks for access when it has none, and reads the page once it is given', async () => {
    mock.collectorGone = true;
    mock.injectionRefused = true;
    mount();
    await settle(80);
    expect(root.textContent).toContain("can't read this page yet");

    mock.collectorGone = false;
    await click('grant-site');
    expect([...mock.grants]).toEqual(['https://acme.com/*']);
    expect(root.textContent).toContain('PerfLens Score');
  });

  it('says so when the user declines, and reads nothing', async () => {
    mock.collectorGone = true;
    mock.injectionRefused = true;
    mock.permissionAnswer = false;
    mount();
    await settle(80);
    await click('grant-all');
    expect(root.textContent).toContain('Access was not granted');
  });

  it('can be withdrawn from Settings', async () => {
    mock.grants.add('https://acme.com/*');
    mount();
    await settle(80);
    await click('settings');
    await click('revoke-site');
    expect(mock.grants.size).toBe(0);
    expect(root.textContent).toContain('One-time reading');
  });

  it('clears nothing when Chrome refuses the browsing-data permission', async () => {
    mock.permissionAnswer = false;
    mount();
    await settle(80);
    await click('settings');
    await click('clear');
    await click('clear-confirm');
    expect(mock.runtimeMessages.some((m) => m.type === 'PERFLENS_CLEAR')).toBe(false);
    expect(root.textContent).toContain('nothing was removed');
  });
});

describe('budgets', () => {
  it('saves limits for this site and holds the reading to them', async () => {
    mount();
    await settle(80);
    expect(root.textContent).toContain('No budget set');
    await click('budget');
    input('budget-LCP').value = '2';
    await click('budget-save');
    expect(root.textContent).toContain('Budget saved');
    await click('back');
    expect(root.textContent).toContain('Over budget on 1 of 1');
    expect(root.textContent).toContain('2.40s');
  });
});

describe('leaving while a check runs', () => {
  it('does not pull the user back to its result', async () => {
    let finish: (v: unknown) => void = () => undefined;
    mount();
    await settle(80);
    vi.mocked(chrome.scripting.executeScript).mockImplementation(
      (() => new Promise((resolve) => { finish = resolve; })) as never);
    await click('diagnostics');
    await click('frames');
    await click('back');
    finish([]);
    await settle();
    expect(root.textContent).toContain('PerfLens Score');
    expect(root.textContent).not.toContain('Unused JavaScript');
  });
});

describe('Cold Run', () => {
  const radio = (name: string, value: string): void => {
    (root.querySelector(`[name="${name}"][value="${value}"]`) as HTMLInputElement).checked = true;
  };

  it('sends the name, the machine and the network', async () => {
    mount();
    await settle(80);
    await click('cold');
    input('run-label').value = ' v2 ';
    radio('network', '3g');
    await click('cold-start');
    expect(mock.runtimeMessages.find((m) => m.type === 'PERFLENS_COLD_RUN'))
      .toMatchObject({ label: 'v2', throttle: '3g-1x' });
  });

  it('reports what a page does without a network, and measures nothing', async () => {
    mock.offline = { report: {
      opened: true, byServiceWorker: true, requests: 4, failed: [{ url: 'https://acme.com/api/cart', type: 'Fetch' }],
    } };
    mount();
    await settle(80);
    await click('cold');
    radio('network', 'offline');
    await click('cold-start');
    expect(root.textContent).toContain('opens offline, but 1 request(s) failed');
    expect(root.textContent).toContain('cart');
    expect(mock.runtimeMessages.some((m) => m.type === 'PERFLENS_COLD_RUN')).toBe(false);
  });

  it('says why an offline check could not run', async () => {
    mock.offline = { report: null, reason: 'devtools-open' };
    mount();
    await settle(80);
    await click('cold');
    radio('network', 'offline');
    await click('cold-start');
    expect(root.textContent).toContain('another debugger is already attached');
  });
});

describe('shared runs', () => {
  function choose(text: string): void {
    const file = input('team-file');
    Object.defineProperty(file, 'files', { value: [{ text: async () => text }] });
    file.dispatchEvent(new Event('change', { bubbles: true }));
  }

  it('imports a teammate\'s runs and budget, then lists them as theirs', async () => {
    mount();
    await settle(80);
    await click('history');
    choose(JSON.stringify(createBundle({
      from: 'Priya', createdAt: 5, budgets: { 'https://acme.com': { LCP: 1 } },
      runs: [buildRun(snapshot(), { id: 'theirs', timestamp: 9, label: 'v7' })],
    })));
    await vi.waitFor(() => expect(root.textContent).toContain('1 new run(s) added'), 5000);
    expect(root.textContent).toContain('Budget added for 1 site');
    expect(root.textContent).toContain('Priya');
    expect(root.textContent).toContain('By run name');
  });

  it('explains a file it cannot read', async () => {
    mount();
    await settle(80);
    await click('history');
    choose('{}');
    await vi.waitFor(() => expect(root.textContent).toContain('not a PerfLens bundle'), 5000);
  });

  it('sends popup users to a window, because a file dialog closes the popup', async () => {
    mount({ showPopout: true });
    await settle(80);
    await click('history');
    expect(root.querySelector('#team-file')).toBeNull();
    expect(root.textContent).toContain('Open a shared file in a window');
  });
});

describe('panel', () => {
  it('keeps the caret in the filter box while results change underneath', async () => {
    mock.snapshot = snapshot({ resources: ['app', 'lib'].map((n) => ({
      name: `https://acme.com/${n}.js`, initiatorType: 'script', transferSize: 1, encodedBodySize: 1,
      decodedBodySize: 1, duration: 1, startTime: 1, renderBlocking: false, crossOrigin: false, redirected: false,
    })) });
    mount({ layout: 'panel' });
    await settle(80);
    root.querySelector<HTMLElement>('[data-tab="waterfall"]')?.click();
    const box = input('wf-text');
    box.focus();
    box.value = 'li';
    box.setSelectionRange(2, 2);
    box.dispatchEvent(new Event('input', { bubbles: true }));
    expect(root.textContent).toContain('1 of 2 requests');
    expect(document.activeElement?.id).toBe('wf-text');
    expect(input('wf-text').value).toBe('li');
    expect(input('wf-text').selectionStart).toBe(2);
  });

  it('reads the new page when the tab navigates', async () => {
    let navigated = (): void => undefined;
    mount({ layout: 'panel', onNavigated: (fn) => { navigated = fn; } });
    await settle(80);
    mock.snapshot = snapshot({ title: 'Second page' });
    navigated();
    await settle(80);
    expect(root.textContent).toContain('Second page');
  });
});
