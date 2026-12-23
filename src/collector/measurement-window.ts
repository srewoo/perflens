import { supportsEntryType } from './observe';

/** How recently a click or key press must precede a route change to have caused it. */
const INPUT_CAUSES_ROUTE_MS = 5000;

/**
 * The span of the performance timeline the current reading covers.
 *
 * A hard navigation covers everything from zero. A route change or a back/forward
 * cache restore opens a new window, so the new view's numbers are its own and never
 * inherit the previous one's (R-M2). Trackers keep absolute timestamps and ask this
 * object what belongs to the window.
 *
 * Two starting points, because they answer different questions. `origin` is when the
 * user asked for the view (the click), which paints and blocking time count from.
 * `openedAt` is when the route actually changed; the click that caused it belongs to
 * the view it was made on, so INP and CLS start there.
 */
export class MeasurementWindow {
  /** Identifies this view: a new one for each load, route change or restore. */
  visitId = newVisitId();
  origin = 0;
  openedAt = 0;
  softNav = false;
  /** The page was restored from the back/forward cache in this window. */
  restoredFromCache = false;
  /** A paint entry was thrown away because the tab was backgrounded. */
  paintHidden = false;
  route = initialRoute();
  private query = queryOf(location.href);
  /**
   * When the page first became hidden in this window, or Infinity while it has
   * stayed visible. Paint entries at or after it are discarded.
   */
  private firstHiddenTime: number;
  private lastInputAt = -Infinity;
  private readonly onOpen: (() => void)[] = [];

  constructor() {
    this.firstHiddenTime = document.visibilityState === 'hidden' ? 0 : earliestHidden();
    this.watchVisibility();
    this.watchInput();
    this.watchBackForwardCache();
    this.watchRoutes();
  }

  /** Register a reset to run whenever a new window opens. */
  whenOpened(reset: () => void): void {
    this.onOpen.push(reset);
  }

  /** True for an entry belonging to this window's cumulative metrics. */
  includes(startTime: number): boolean {
    return this.openedAt === 0 ? startTime >= 0 : startTime > this.openedAt;
  }

  /**
   * True when a paint landed at or after the page went hidden.
   *
   * A background tab defers rendering while the timeline keeps running, so a page
   * opened in a background tab and read ten minutes later paints ten minutes in.
   * Reporting that as a 600s LCP is worse than reporting nothing. Strictly-less-than
   * to keep, matching web-vitals' `renderTime < firstHiddenTime`.
   */
  hiddenAt(paintTime: number): boolean {
    if (paintTime < this.firstHiddenTime) return false;
    this.paintHidden = true;
    return true;
  }

  /**
   * Adopt a route change the browser reported itself (a `soft-navigation` entry).
   *
   * Live, the window is already open and only its origin is refined. When PerfLens
   * was injected after the route changed, this buffered entry is the only evidence
   * that the document's own LCP belongs to a different view.
   */
  adoptSoftNavigation(url: string, startTime: number, paintedAt: number): boolean {
    if (routeKey(url) !== routeKey(location.href)) return false;
    if (this.softNav) {
      if (paintedAt < this.openedAt) return false;
      this.origin = startTime;
      return true;
    }
    this.route = routeKey(url);
    this.open({ origin: startTime, openedAt: startTime, softNav: true });
    return true;
  }

  /**
   * Compare against the address bar. Catches a route change made before we were
   * injected in a browser that does not report soft navigations.
   */
  syncRoute(): void {
    this.routeChanged(location.href, 'unknown');
  }

  private open(next: { origin: number; openedAt: number; softNav: boolean }): void {
    this.visitId = newVisitId();
    this.origin = next.origin;
    this.openedAt = next.openedAt;
    this.softNav = next.softNav;
    this.restoredFromCache = !next.softNav;
    this.paintHidden = false;
    this.firstHiddenTime =
      document.visibilityState === 'hidden' ? next.openedAt : Infinity;
    for (const reset of this.onOpen) reset();
  }

  private routeChanged(url: string, kind: string): void {
    const next = routeKey(url);
    const query = queryOf(url);
    const newQuery = query !== this.query;
    this.query = query;
    // Routers call replaceState freely to sync query state, scroll position and
    // analytics params; restarting on those would reset CLS every few hundred ms. A new
    // history entry is different: `?page=2` or `/watch?v=` is a view the user can go
    // back to.
    const newEntry = kind === 'push' || kind === 'traverse';
    if (next === this.route && !(newEntry && newQuery)) return;
    this.route = next;
    // An address rewritten while the document is still loading is part of that load,
    // not a second navigation.
    if (kind === 'replace' && document.readyState !== 'complete') return;
    const now = performance.now();
    const caused = now - this.lastInputAt <= INPUT_CAUSES_ROUTE_MS;
    this.open({ origin: caused ? this.lastInputAt : now, openedAt: now, softNav: true });
  }

  /**
   * Route changes, from the Navigation API.
   *
   * `currententrychange` fires in every world on a real DOM event target, so it sees
   * the page's own pushState without patching anything the page can observe.
   * `popstate`/`hashchange` remain for browsers without it; `route` dedupes them.
   */
  private watchRoutes(): void {
    const navigation = (window as { navigation?: EventTarget }).navigation;
    navigation?.addEventListener('currententrychange', (e) => {
      const kind = (e as Event & { navigationType?: string | null }).navigationType;
      this.routeChanged(location.href, kind ?? 'unknown');
    });
    window.addEventListener('popstate', () => this.routeChanged(location.href, 'traverse'));
    window.addEventListener('hashchange', () => this.routeChanged(location.href, 'unknown'));
  }

  private watchVisibility(): void {
    document.addEventListener('visibilitychange', (e) => {
      if (document.visibilityState === 'hidden' && this.firstHiddenTime === Infinity) {
        // `event.timeStamp` is on the same timeline as the paint entries compared
        // against, and it is the basis web-vitals uses.
        this.firstHiddenTime = e.timeStamp;
      }
    }, true);
  }

  private watchInput(): void {
    const note = (e: Event): void => { this.lastInputAt = e.timeStamp; };
    for (const type of ['click', 'keydown']) {
      window.addEventListener(type, note, { capture: true, passive: true });
    }
  }

  /**
   * A back/forward-cache restore hands back a fully-built page with no new paint
   * entries. Carrying the original LCP over would report a load that did not happen.
   */
  private watchBackForwardCache(): void {
    window.addEventListener('pageshow', (e) => {
      if (!e.persisted) return;
      const now = performance.now();
      this.route = routeKey(location.href);
      this.open({ origin: now, openedAt: now, softNav: false });
    });
  }
}

/**
 * The route the document was loaded for.
 *
 * Injected late into a browser that does not report soft navigations, the only
 * evidence of an earlier route change is the address differing from the one that was
 * loaded. Where they are reported, the buffered entry says so exactly, and a differing
 * address on its own just means the page tidied its URL while loading.
 */
function initialRoute(): string {
  const loaded = performance.getEntriesByType('navigation')[0]?.name;
  return routeKey(loaded && !supportsEntryType('soft-navigation') ? loaded : location.href);
}

/**
 * When the document was first hidden before we attached, from the browser's own
 * record. Without it, a page loaded in a background tab and then measured on demand
 * would report its deferred paint as a real one.
 */
function earliestHidden(): number {
  const states = performance.getEntriesByType('visibility-state');
  const hidden = states.find((s) => s.name === 'hidden');
  return hidden ? hidden.startTime : Infinity;
}

/**
 * Route identity: path plus a router-style hash, without the query string.
 *
 * Path routers change the path and hash routers change `#/…` or `#!…`; both are real
 * route changes. Query params are where routers put filter state and analytics tags,
 * and a plain `#section` is an in-page scroll. Neither is a navigation on its own; see
 * `routeChanged` for when a query string is.
 */
export function routeKey(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${/^#[/!]/.test(u.hash) ? u.hash : ''}`;
  } catch {
    return url;
  }
}

function queryOf(url: string): string {
  try {
    return new URL(url).search;
  } catch {
    return '';
  }
}

/** `crypto.randomUUID` is missing on plain-http pages, so this does not use it. */
function newVisitId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
