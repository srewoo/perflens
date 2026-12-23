import type { LoafSummary } from '../collector/attribution';
import type { MemorySample, MetricAttribution, PageError } from './snapshot';
import type { CoverageSummary } from '../coverage/compute';
import type { ThrottleProfile } from './throttle';

/**
 * PerfLens shared data model.
 *
 * This is the single source of truth shared by the collector, popup, and
 * DevTools panel (PRD R-U1). It is deliberately serialisable: every run is
 * persisted to chrome.storage as it is produced (PRD §11, MV3 SW termination).
 */

/**
 * Bump when the persisted shape changes; exported runs carry this (PRD F10).
 * v2 adds `categoryChecks` (the per-check evidence behind Best Practices/SEO)
 * and the `loading` run tag.
 * v3 adds `blocking` (LoAF per-script attribution), the `backgrounded` /
 * `bfcache` / `throttled` run tags and `context.throttle`, and recalibrates the
 * score curve — v2 scores were computed on a different curve and must never be
 * compared numerically with v3 scores.
 * v4 gives responsiveness one slot in the score (INP, or TBT until there is one),
 * corrects the TBT curve, reads cache state from resource timing instead of assuming
 * it, and adds `errors`, `memory`, `coverage` and `label`. Scores from v3
 * sit on a different curve and are not compared with v4.
 */
export const SCHEMA_VERSION = 4 as const;

export type MetricId = 'LCP' | 'INP' | 'CLS' | 'FCP' | 'TTFB' | 'TBT';

/** Metrics that contribute to the Performance score (TTFB is shown, not scored). */
export type ScoredMetricId = Exclude<MetricId, 'TTFB'>;

/** Web Vitals quality band, aligned to the standard good/needs-improvement/poor. */
export type Band = 'good' | 'needs-improvement' | 'poor';

/** Grade colour band for the overall score (PRD §8.3, D-2 — 90/50 boundaries). */
export type Grade = 'good' | 'average' | 'poor';

export type RunType = 'cold' | 'warm';
export type NavType = 'hard' | 'soft';
export type BuildKind = 'development' | 'production-like' | 'unknown';
export type Confidence = 'high' | 'medium' | 'low';

/**
 * Tags that gate comparison and scoring (PRD R-M2, R-M6, §8.2).
 * `provisional` — no interaction recorded, INP excluded, never stored/compared.
 * `partial`     — collector injected after navigation began.
 * `soft-nav`    — SPA route change; never compared to hard navigations.
 * `a11y-scanned`— axe-core ran this session; INP excluded from regression.
 * `forced`      — user forced a score past a dev-build banner.
 * `loading`     — the document had not reached `load`; values are still moving
 *                 and the run is never stored (PRD §10 required states).
 */
export type RunTag =
  | 'provisional' | 'partial' | 'soft-nav' | 'a11y-scanned' | 'forced' | 'loading'
  | 'backgrounded' | 'bfcache' | 'throttled';

/** A single measured metric. `value` is null when unavailable (PRD R-M4). */
export interface MetricSample {
  readonly id: MetricId;
  readonly value: number | null;
  readonly unit: 'ms' | 's' | 'score';
  readonly band: Band | null;
  /** Why the value is null, surfaced verbatim in the UI (never hidden). */
  readonly unavailableReason?: string;
}

/** Navigation Timing L2 breakdown, all in ms relative to navigation start. */
export interface NavTiming {
  readonly dns: number | null;
  readonly tcp: number | null;
  readonly tls: number | null;
  readonly request: number | null;
  readonly response: number | null;
  readonly domInteractive: number | null;
  readonly domComplete: number | null;
  readonly load: number | null;
}

/** Connection as Chrome reports it. The `g` kinds are its speed estimate. */
export type NetworkKind =
  | 'slow-2g' | '2g' | '3g' | '4g' | 'wifi' | 'ethernet' | 'unknown';

/**
 * HTTP cache state, read from where the page's bytes actually came from.
 * `mixed` is a real state: a deploy typically leaves half the assets cached.
 */
export type CacheState = 'cold' | 'warm' | 'mixed' | 'unknown';

/** Run-context chip data — attached to every score, everywhere (PRD R-M1). */
export interface RunContext {
  readonly cache: CacheState;
  readonly network: NetworkKind;
  readonly deviceCores: number | null;
  readonly deviceMemoryGb: number | null;
  readonly build: BuildKind;
  /** Length of the measurement window this reading covers, in ms. */
  readonly observedMs: number;
  /**
   * CPU/network throttling in force for this reading. 'none' means the machine
   * was measured as it is, which is honest but not reproducible on other
   * hardware — hence the comparability gate on this field.
   */
  readonly throttle: ThrottleProfile;
  /** Taken with a phone's screen, touch input and user agent. */
  readonly phone?: boolean;
}

export interface EnvironmentInfo {
  readonly framework: string | null;
  readonly build: BuildKind;
  readonly confidence: Confidence;
  /** Human-readable signals that drove the verdict (PRD F7). */
  readonly signals: readonly string[];
}

export interface CategoryScore {
  readonly category: 'performance' | 'accessibility' | 'best-practices' | 'seo';
  readonly score: number | null;
  readonly confidence: Confidence;
  readonly grade: Grade | null;
}

/** One binary check backing a category score (Best Practices / SEO). */
export interface CategoryCheck {
  readonly id: string;
  readonly label: string;
  readonly status: 'pass' | 'fail' | 'unknown';
  readonly detail?: string;
}

/**
 * A single prioritised finding (PRD F6). Ordered by impact ÷ effort, never
 * severity alone. `estimatedGain` is always an estimate, never a promise.
 */
export interface Finding {
  readonly id: string;
  readonly title: string;
  readonly severity: 'critical' | 'high' | 'medium' | 'low';
  readonly estimatedGain: { readonly kind: 'time-ms' | 'score-points'; readonly value: number };
  readonly effort: 'low' | 'medium' | 'high';
  readonly why: string;
  readonly affectedResources: readonly string[];
  readonly docsUrl?: string;
  /** impact ÷ effort — the ranking key (PRD F6). */
  readonly rank: number;
}

export type ResourceCategory =
  | 'image' | 'script' | 'stylesheet' | 'font' | 'media' | 'document' | 'other';

export interface ResourceRollup {
  readonly category: ResourceCategory | 'third-party';
  readonly count: number;
  readonly transferBytes: number;
  readonly decodedBytes: number;
  readonly blockingCount: number;
  /** True when any resource in this rollup is a cross-origin blind spot. */
  readonly hasBlindSpot: boolean;
}

export type ResourceIssueKind =
  | 'oversized-image'
  | 'oversized-render'
  | 'legacy-image-format'
  | 'missing-lazy-loading'
  | 'render-blocking'
  | 'redirect-chain'
  | 'large-third-party'
  | 'slow-resource';

/** A raw resource signal — findings (F6) rank these into user-facing findings. */
export interface ResourceIssue {
  readonly id: string;
  readonly kind: ResourceIssueKind;
  readonly resources: readonly string[];
  readonly bytes: number;
  /** Estimated time cost in ms: waiting that was observed, or bytes over a typical link. */
  readonly timeCostMs: number;
  /** When the waiting happened, ms from navigation start. Absent for byte costs. */
  readonly span?: readonly [start: number, end: number];
  readonly severity: Finding['severity'];
  readonly effort: Finding['effort'];
}

export interface ResourceAnalysis {
  readonly rollups: readonly ResourceRollup[];
  readonly thirdParty: ResourceRollup;
  readonly pageWeightBytes: number;
  /** True when cross-origin blind spots mean the real weight is higher (≥). */
  readonly pageWeightLowerBound: boolean;
  readonly blindSpotCount: number;
  /** Requests are missing because the browser's buffer was full. */
  readonly truncated?: boolean;
  readonly issues: readonly ResourceIssue[];
}

/**
 * The per-check evidence behind the check-based categories. Persisted so the UI
 * can always answer "why is Best Practices 50?" (PRD §8.4, R-U4).
 */
export interface CategoryChecks {
  readonly 'best-practices': readonly CategoryCheck[];
  readonly seo: readonly CategoryCheck[];
}

/** The LCP element, for highlight-on-hover (PRD F1). */
export interface LcpElement {
  /** A best-effort CSS selector, used to re-find the node in the page. */
  readonly selector: string;
  /** Short human label (tag + text or filename) for the UI. */
  readonly label: string;
}

/** The complete result of one measurement session. */
export interface PerfRun {
  /**
   * Schema version this run was recorded under.
   *
   * Deliberately `number`, not `typeof SCHEMA_VERSION`. A run deserialised from
   * `storage.local` may well carry an older version — that is exactly the case
   * `canCompare` refuses to compare across, since the scoring curve changed in v3.
   * Typing it as the current literal narrowed both sides of that check to `never`
   * and made the guard unreachable as far as the type system was concerned, while
   * the runtime condition it exists for remained perfectly reachable.
   */
  readonly schemaVersion: number;
  readonly id: string;
  readonly url: string;
  readonly title: string;
  readonly timestamp: number;
  readonly runType: RunType;
  readonly navType: NavType;
  readonly tags: readonly RunTag[];
  readonly context: RunContext;
  readonly environment: EnvironmentInfo;
  readonly metrics: Readonly<Record<MetricId, MetricSample>>;
  readonly navTiming: NavTiming;
  /** Overall performance score, or null when suppressed (dev build). */
  readonly score: number | null;
  readonly grade: Grade | null;
  /** True when the score is provisional (no INP yet) — never stored (PRD §8.2). */
  readonly provisional: boolean;
  readonly categories: readonly CategoryScore[];
  /** Evidence behind the check-based categories (schema v2+). */
  readonly categoryChecks: CategoryChecks;
  readonly findings: readonly Finding[];
  readonly rootCause: string | null;
  readonly resources: ResourceAnalysis | null;
  /** The LCP element when the collector could identify it (PRD F1). */
  readonly lcpElement: LcpElement | null;
  /**
   * Per-script main-thread attribution from Long Animation Frames (schema v3+).
   * Null when the browser has no LoAF support, which is not the same as nothing
   * having blocked the main thread.
   */
  readonly blocking: LoafSummary | null;
  /**
   * Causal breakdown of each metric (schema v3): which phase of LCP dominated,
   * which phase of the interaction, and which elements moved.
   */
  readonly attribution: MetricAttribution;
  /** Document reached load event (gates the A11y scan button until load). */
  readonly loaded: boolean;
  /* Everything below is absent on runs stored before schema v4. */
  /** Uncaught errors, rejections and failed requests, oldest first and capped. */
  readonly errors?: readonly PageError[];
  readonly memory?: MemorySample | null;
  /** Unused JS and CSS, when a coverage pass was run. */
  readonly coverage?: CoverageSummary;
  /** The name whoever took this run gave it. */
  readonly label?: string;
  /** Set when the run came from someone else's bundle: their label for themselves. */
  readonly importedFrom?: string;
}
