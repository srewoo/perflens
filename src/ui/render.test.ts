// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { devtoolsHint, renderRun } from './render';
import { renderPanel } from './panel-view';
import { buildRun } from '../scoring/build-run';
import { snapshot } from '../test/fixtures';

const run = () => buildRun(snapshot({}), { id: 'r', timestamp: 1 });

/** Pins the platform the hint reads its shortcut from. */
function withPlatform(platform: string, uaDataPlatform?: string): void {
  Object.defineProperty(navigator, 'platform', { value: platform, configurable: true });
  Object.defineProperty(navigator, 'userAgentData', {
    value: uaDataPlatform === undefined ? undefined : { platform: uaDataPlatform },
    configurable: true,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('devtoolsHint', () => {
  it('names the panel as the place with more detail', () => {
    withPlatform('MacIntel');
    const html = devtoolsHint();
    expect(html).toContain('DevTools → PerfLens');
    expect(html).toMatch(/per-request headers/i);
  });

  it('states the capability gap rather than just advertising the panel', () => {
    // The popup genuinely cannot read response headers — the hint has to say
    // what the user gains, or it is noise in a 440px-wide surface.
    withPlatform('Win32');
    const html = devtoolsHint();
    expect(html).toMatch(/compression|headers|resource table/i);
  });

  it('shows the macOS shortcut on macOS', () => {
    withPlatform('MacIntel', 'macOS');
    expect(devtoolsHint()).toContain('⌥ ⌘ I');
  });

  it('shows F12 on Windows and Linux', () => {
    withPlatform('Win32', 'Windows');
    expect(devtoolsHint()).toContain('F12');
    expect(devtoolsHint()).not.toContain('⌘');
    withPlatform('Linux x86_64', 'Linux');
    expect(devtoolsHint()).toContain('F12');
  });

  it('prefers userAgentData over the deprecated navigator.platform', () => {
    // navigator.platform is frozen legacy; userAgentData is the supported read.
    withPlatform('Win32', 'macOS');
    expect(devtoolsHint()).toContain('⌘');
  });

  it('falls back to navigator.platform when userAgentData is absent', () => {
    withPlatform('MacIntel', undefined);
    expect(devtoolsHint()).toContain('⌘');
  });

  it('degrades to F12 rather than throwing when neither is available', () => {
    Object.defineProperty(navigator, 'platform', { value: undefined, configurable: true });
    Object.defineProperty(navigator, 'userAgentData', { value: undefined, configurable: true });
    expect(() => devtoolsHint()).not.toThrow();
    expect(devtoolsHint()).toContain('F12');
  });

  it('marks the icon decorative so screen readers read only the sentence', () => {
    withPlatform('MacIntel');
    expect(devtoolsHint()).toContain('aria-hidden="true"');
  });

  it('renders the shortcut in a kbd element', () => {
    withPlatform('MacIntel');
    const el = document.createElement('div');
    el.innerHTML = devtoolsHint();
    expect(el.querySelector('kbd')?.textContent?.trim()).toBe('⌥ ⌘ I');
  });
});

describe('where the hint appears', () => {
  it('is in the popup layout, directly after the context chips', () => {
    withPlatform('MacIntel');
    const html = renderRun(run());
    expect(html).toContain('dthint');
    expect(html.indexOf('dthint')).toBeGreaterThan(html.indexOf('class="ctx"'));
  });

  it('is absent from the panel, which is already the destination', () => {
    withPlatform('MacIntel');
    const html = renderPanel({
      run: run(), snapshot: snapshot({}), headers: {}, history: [],
      activeTab: 'overview', showExport: true,
    });
    expect(html).not.toContain('dthint');
  });
});
