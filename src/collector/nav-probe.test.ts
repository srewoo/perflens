// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The nav probe is a side-effect module: importing it patches `history` and
 * attaches listeners. It is imported exactly once, as it would be on a page —
 * re-importing per test would stack duplicate patches and duplicate listeners.
 */
import './nav-probe';

describe('MAIN-world soft-navigation probe', () => {
  let posted: unknown[];

  beforeEach(() => {
    vi.restoreAllMocks();
    posted = [];
    vi.spyOn(window, 'postMessage').mockImplementation((msg: unknown) => {
      posted.push(msg);
    });
  });

  it('reports the new URL when the page calls pushState', () => {
    history.pushState({}, '', '/recordings/42');
    expect(posted).toEqual([
      { source: 'perflens-nav', url: `${location.origin}/recordings/42` },
    ]);
  });

  it('reports replaceState too, and leaves the route decision to the collector', () => {
    // The probe deliberately does not filter: the collector owns what counts as
    // a route change, so that policy lives in one place.
    history.replaceState({}, '', '/recordings?filter=mine');
    expect(posted).toHaveLength(1);
  });

  it('reads the URL *after* the real navigation has been applied', () => {
    // Posting before delegating would report the previous URL and the collector
    // would dedupe the change away as same-route.
    history.pushState({}, '', '/page2');
    expect(posted[0]).toMatchObject({ url: `${location.origin}/page2` });
  });

  it('still performs the navigation it wrapped', () => {
    history.pushState({}, '', '/page3');
    expect(location.pathname).toBe('/page3');
  });

  it('reports back/forward navigation', () => {
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(posted).toHaveLength(1);
  });

  it('does not break the page when postMessage throws', () => {
    vi.mocked(window.postMessage).mockImplementation(() => {
      throw new Error('origin restriction');
    });
    expect(() => history.pushState({}, '', '/page4')).not.toThrow();
    expect(location.pathname).toBe('/page4');
  });
});
