// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderRun } from './render';
import { renderPanel } from './panel-view';
import { buildRun } from '../scoring/build-run';
import { snapshot } from '../test/fixtures';

const run = () => buildRun(snapshot({}), { id: 'r', timestamp: 1 });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the way to the full report', () => {
  it('is offered in the popup, directly after the context chips', () => {
    const html = renderRun(run(), { showPopout: true });
    expect(html).toContain('data-action="popout"');
    expect(html.indexOf('popout')).toBeGreaterThan(html.indexOf('class="ctx"'));
  });

  it('is absent from the report itself', () => {
    expect(renderPanel({
      run: run(), snapshot: snapshot({}), headers: {}, history: [], activeTab: 'overview', showExport: true,
    })).not.toContain('data-action="popout"');
  });
});

describe('header controls', () => {
  /** Parse the rendered header so assertions are about the DOM, not substrings. */
  function header(html: string): HTMLElement {
    const host = document.createElement('div');
    host.innerHTML = html;
    return host.querySelector<HTMLElement>('.surf-head') as HTMLElement;
  }

  it('exposes every header action with an accessible name', () => {
    // Nobody could find Settings, because it was drawn as a brightness icon. An
    // icon-only control is only findable if its label and tooltip are right, so
    // both are pinned here.
    const head = header(renderRun(run(), { showPopout: true }));
    for (const [action, name] of [
      ['theme', 'Theme: system, light or dark'],
      ['history', 'History'],
      ['settings', 'Settings'],
      ['refresh', 'Re-read this page'],
    ] as const) {
      const button = head.querySelector<HTMLElement>(`[data-action="${action}"]`);
      expect(button, `missing header control: ${action}`).not.toBeNull();
      expect(button?.getAttribute('aria-label')).toBe(name);
      expect(button?.getAttribute('title')).toBeTruthy();
    }
  });

  it('draws settings as a filled cog, not a ring with rays', () => {
    // A stroked circle with straight radial lines is the universal drawing of
    // brightness. Next to the half-circle theme toggle it read as a second
    // appearance control, which is exactly how Settings became unfindable.
    const svg = header(renderRun(run()))
      .querySelector('[data-action="settings"] svg') as SVGElement;

    expect(svg.querySelector('circle')).toBeNull();
    expect(svg.querySelector('path')?.getAttribute('fill')).toBe('currentColor');
  });

  it('keeps the theme control visually distinct from settings', () => {
    const head = header(renderRun(run()));
    const theme = head.querySelector('[data-action="theme"] svg')?.innerHTML ?? '';
    const settings = head.querySelector('[data-action="settings"] svg')?.innerHTML ?? '';
    expect(theme).not.toBe(settings);
  });
});
