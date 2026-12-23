import { debugNote } from './debug';
import type { CollectorSnapshot } from './snapshot';
import type { CoverageSummary } from '../coverage/compute';
import type { OfflineOutcome } from '../background/offline-check';
import type { AttachFailure } from '../background/throttle';
import type { ColdState } from './cold';
import type { Journey } from './journey';
import type { LabJob, LabRequest } from './lab';
import type { ThrottleProfile } from './throttle';

export type * from './snapshot';
export type { HeadSignals } from './head-signals';

/**
 * Messaging contract between the collector (content script) and the UI
 * surfaces (popup / panel). Kept tiny and serialisable.
 */

export const GET_SNAPSHOT = { type: 'PERFLENS_GET_SNAPSHOT' } as const;

/** Outline nodes in the page (LCP element, a11y violation targets). */
export interface HighlightRequest {
  readonly type: 'PERFLENS_HIGHLIGHT';
  readonly selectors: readonly string[];
  readonly label: string;
}

/**
 * Categories browsingData can clear per-origin (NOT the HTTP disk cache, F8).
 * Only the explicit, confirmed "Clear site data" action uses these — Cold Run
 * does not.
 */
export const CLEARABLE_CATEGORIES = [
  'cookies', 'localStorage', 'indexedDB', 'cacheStorage', 'serviceWorkers', 'fileSystems',
] as const;
export type ClearCategory = (typeof CLEARABLE_CATEGORIES)[number];

export interface ClearResult {
  readonly perCategory: Readonly<Record<ClearCategory, boolean>>;
  readonly origin: string;
}

export type Request =
  | { readonly type: 'PERFLENS_GET_SNAPSHOT' }
  /** Cheap liveness check: is a collector already running on this tab? */
  | { readonly type: 'PERFLENS_PING' }
  | HighlightRequest
  | { readonly type: 'PERFLENS_HIGHLIGHT_CLEAR' }
  | { readonly type: 'PERFLENS_CLEAR'; readonly origin: string }
  /**
   * Hard-reload the tab with the HTTP cache bypassed. Carries no origin: a Cold
   * Run never clears site data, so the user stays signed in (F8).
   *
   * `throttle` names a CPU/network profile to apply for the run. Omitted or
   * 'none' measures the machine as it is.
   */
  | {
      readonly type: 'PERFLENS_COLD_RUN';
      readonly tabId: number;
      readonly throttle?: ThrottleProfile;
      /** The user's name for this run, so runs can be grouped by it later. */
      readonly label?: string;
      readonly phone?: boolean;
      readonly forced?: boolean;
      /** Stay slowed after the load until `PERFLENS_COLD_DONE`. */
      readonly keep?: boolean;
    }
  /** The user has finished trying the slowed page. */
  | { readonly type: 'PERFLENS_COLD_DONE'; readonly tabId: number }
  /** Several reloads as one job: a repeat, or a with-and-without experiment. */
  | { readonly type: 'PERFLENS_LAB_START'; readonly tabId: number; readonly job: LabRequest }
  | { readonly type: 'PERFLENS_LAB_STATE'; readonly tabId: number }
  | { readonly type: 'PERFLENS_JOURNEY'; readonly tabId: number; readonly op: 'start' | 'stop' | 'state' }
  /** Reload the tab recording which JS and CSS runs. */
  | { readonly type: 'PERFLENS_COVERAGE'; readonly tabId: number }
  /** Reload the tab with no network, report what happened, then restore it. */
  | { readonly type: 'PERFLENS_OFFLINE'; readonly tabId: number }
  /**
   * Read the cold state of a tab *without* consuming it, so every open surface labels
   * its readings the same way.
   */
  | { readonly type: 'PERFLENS_COLD_STATE'; readonly tabId: number };

export type Response =
  | { readonly type: 'PERFLENS_SNAPSHOT'; readonly snapshot: CollectorSnapshot }
  | { readonly type: 'PERFLENS_OK' }
  | { readonly type: 'PERFLENS_CLEARED'; readonly result: ClearResult }
  | {
      readonly type: 'PERFLENS_COLD_STARTED';
      /** False when a throttled run was asked for and could not be set up. */
      readonly throttled: boolean;
      /** Why throttling could not be applied, when it could not. */
      readonly reason?: AttachFailure;
    }
  | {
      readonly type: 'PERFLENS_COLD_FLAG';
      /** Carries the conditions, so a surface's own reading records the same ones. */
      readonly cold: ColdState | null;
    }
  | { readonly type: 'PERFLENS_LAB_STARTED'; readonly ok: boolean; readonly reason?: AttachFailure }
  | { readonly type: 'PERFLENS_LAB'; readonly job: LabJob | null }
  | { readonly type: 'PERFLENS_JOURNEY_STATE'; readonly journey: Journey | null }
  | ({ readonly type: 'PERFLENS_OFFLINE_RESULT' } & OfflineOutcome)
  | {
      readonly type: 'PERFLENS_COVERAGE_RESULT';
      readonly summary: CoverageSummary | null;
      readonly reason?: AttachFailure;
    };

/**
 * Typed send helpers — the single place Chrome's untyped messaging is narrowed.
 *
 * `chrome.tabs.sendMessage` and `chrome.runtime.sendMessage` are both declared as
 * returning `Promise<any>`, so every call site used to carry its own
 * `as Response` assertion. That put an unchecked cast in a dozen places and made
 * the `any` invisible to the linter; worse, an over-eager
 * `no-unnecessary-type-assertion` autofix can delete those casts (asserting *from*
 * `any` looks redundant to it) and silently reintroduce `any` throughout the
 * controller.
 *
 * Narrowing here instead means one audited boundary, and callers that discriminate
 * on `type` with real exhaustiveness. Both resolve to `undefined` rather than
 * throwing when nothing is listening — a restricted page, a tab that navigated,
 * or a service worker that was asleep are all ordinary, and every caller already
 * has to handle "no answer".
 */
export async function sendToTab(
  tabId: number,
  request: Request,
): Promise<Response | undefined> {
  try {
    return (await chrome.tabs.sendMessage(tabId, request)) as Response | undefined;
  } catch (error) {
    // No collector on this tab, or it went away mid-flight.
    debugNote(`tab message unanswered: ${request.type}`, error);
    return undefined;
  }
}

export async function sendToRuntime(request: Request): Promise<Response | undefined> {
  try {
    return (await chrome.runtime.sendMessage(request)) as Response | undefined;
  } catch (error) {
    debugNote(`runtime message unanswered: ${request.type}`, error);
    return undefined;
  }
}
