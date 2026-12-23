import type { CollectorSnapshot, HeaderInfo } from '../shared/messages';
import {
  SCHEMA_VERSION,
  type CategoryScore,
  type MetricId,
  type MetricSample,
  type PerfRun,
  type RunTag,
} from '../shared/types';
import { computePerformanceScore, type MetricValues } from './score';
import { bandFor, gradeFor } from '../shared/thresholds';
import { analyzeResources } from './resources';
import { deriveFindings } from './findings';
import { detectEnvironment, shouldSuppressScore } from './environment';
import { bestPracticesCategory, seoCategory, type HeaderFacts } from './categories';
import { cacheStateOf } from './cache-state';
import type { CoverageSummary } from '../coverage/compute';
import { cpuSlowed, type ThrottleProfile } from '../shared/throttle';

export interface BuildRunOptions {
  readonly id: string;
  readonly timestamp: number;
  readonly runType?: 'cold' | 'warm';
  /** User forced a score past a dev-build banner (PRD F7 AC). */
  readonly forced?: boolean;
  /** Aggregate response-header facts from the panel HAR (best-practices). */
  readonly headers?: HeaderFacts;
  /** Per-request header info from the panel HAR (redirect hop counts, F4). */
  readonly headerMap?: Readonly<Record<string, HeaderInfo>>;
  /** Accessibility category from a completed axe scan (PRD F5). */
  readonly accessibility?: CategoryScore;
  readonly label?: string;
  readonly coverage?: CoverageSummary;
  /** CPU/network throttling in force for this reading (PRD F8 throttled runs). */
  readonly throttle?: ThrottleProfile;
  readonly phone?: boolean;
}

/** Reasons a paint metric is unavailable, surfaced verbatim in the UI (R-M4). */
const PARTIAL_REASON = 'extension loaded after navigation started';
const SOFT_WAITING_REASON =
  'no paint reported yet: Chrome only reports one for a route change that a click or key press caused';
const SOFT_UNSUPPORTED_REASON = 'this Chrome version cannot measure paints after a route change';
const BACKGROUND_REASON = 'tab was in the background while the page painted';
const BFCACHE_REASON = 'page was restored from the back/forward cache — nothing was painted';

/**
 * Turn a raw collector snapshot into a fully-scored PerfRun (PRD §8).
 * Pure and deterministic given a snapshot + options, so it is testable and
 * identical across popup and panel (R-U1).
 */
export function buildRun(snapshot: CollectorSnapshot, opts: BuildRunOptions): PerfRun {
  const paintReason = whyNoPaint(snapshot);
  const lcp = paintReason ? null : snapshot.lcp;
  const fcp = paintReason ? null : snapshot.fcp;

  const metrics = buildMetrics(snapshot, { lcp, fcp, paintReason });

  const values: MetricValues = {
    LCP: lcp, INP: snapshot.inp, CLS: snapshot.cls, TBT: snapshot.tbt, FCP: fcp,
  };
  const throttle = opts.throttle ?? 'none';
  const throttled = throttle !== 'none';
  const slowed = cpuSlowed(throttle);
  const perf = computePerformanceScore(values, { cpuSlowed: slowed });
  const resources = analyzeResources(snapshot.resources, {
    head: snapshot.headSignals,
    ...(snapshot.resourcesTruncated ? { truncated: true } : {}),
    ...(opts.headerMap ? { redirectHops: redirectHops(opts.headerMap) } : {}),
  });
  const environment = detectEnvironment({
    url: snapshot.url, env: snapshot.env, resources: snapshot.resources,
  });
  const forced = opts.forced ?? false;
  const suppress = shouldSuppressScore(environment, forced);

  const { findings, rootCause } = deriveFindings({
    lcp, inp: snapshot.inp, cls: snapshot.cls,
    tbt: snapshot.tbt, fcp, resources, loadMs: snapshot.navTiming.load, cpuSlowed: slowed,
  });

  const bp = bestPracticesCategory({
    https: snapshot.https, resources, head: snapshot.headSignals, env: snapshot.env,
    ...(opts.headers ? { headers: opts.headers } : {}),
  });
  const seo = seoCategory(snapshot.headSignals);

  const runType = opts.runType ?? 'warm';
  const tags = tagsFor(snapshot, {
    provisional: perf.provisional, throttled, scanned: !!opts.accessibility,
    forced: forced && environment.build === 'development',
  });

  // A run with nothing measured has no score to report, exactly like a suppressed
  // dev build: both must come out null rather than as a confident 0.
  const scorable = !suppress && perf.measured;
  const score = scorable ? perf.score : null;
  const grade = scorable ? gradeFor(perf.score) : null;

  const performance: CategoryScore = {
    category: 'performance',
    score,
    // Numbers are still moving until `load`, and a score computed without the
    // paint metrics is missing 40% of the weight. Say so rather than implying
    // the same certainty as a complete reading (PRD R-U4).
    confidence: !snapshot.loaded ? 'low' : paintReason ? 'medium' : 'high',
    grade,
  };
  const accessibility: CategoryScore =
    opts.accessibility ?? { category: 'accessibility', score: null, confidence: 'high', grade: null };

  return {
    schemaVersion: SCHEMA_VERSION,
    id: opts.id,
    url: snapshot.url,
    title: snapshot.title,
    timestamp: opts.timestamp,
    runType,
    navType: snapshot.softNav ? 'soft' : 'hard',
    tags,
    context: {
      // A Cold Run bypassed the cache by construction. Anything else is read from the page.
      cache: runType === 'cold' ? 'cold' : cacheStateOf(snapshot),
      network: snapshot.network,
      deviceCores: snapshot.deviceCores,
      deviceMemoryGb: snapshot.deviceMemoryGb,
      build: environment.build,
      observedMs: snapshot.observedMs,
      throttle,
      ...(opts.phone ? { phone: true } : {}),
    },
    environment,
    metrics,
    navTiming: snapshot.navTiming,
    score,
    grade,
    provisional: perf.provisional,
    categories: [performance, accessibility, bp.category, seo.category],
    categoryChecks: { 'best-practices': bp.checks, seo: seo.checks },
    findings: suppress ? [] : findings,
    rootCause: suppress ? null : rootCause,
    resources,
    lcpElement: paintReason ? null : snapshot.lcpElement,
    // Attribution is evidence, not a score input, so it survives the dev-build
    // suppression that blanks findings — knowing which script blocks is useful
    // even when the timings themselves can't be trusted.
    blocking: snapshot.loaf,
    // Blanked with the metric it explains: an LCP breakdown for a paint that was
    // never trustworthily observed would invite the user to optimise a phantom.
    loaded: snapshot.loaded,
    attribution: paintReason
      ? { ...snapshot.attribution, lcp: null }
      : snapshot.attribution,
    errors: snapshot.env.errors ?? [],
    memory: snapshot.memory ?? null,
    ...(opts.coverage ? { coverage: opts.coverage } : {}),
    ...(opts.label ? { label: opts.label } : {}),
  };
}

/**
 * Why the paint metrics cannot be trusted, or null when they can. Most specific first:
 * a restored page or a route change explains missing paints exactly, and must not be
 * blamed on the extension having loaded late.
 */
function whyNoPaint(s: CollectorSnapshot): string | null {
  if (s.restoredFromCache) return BFCACHE_REASON;
  if (s.softNav) {
    if (s.softPaint === 'measured') return null;
    return s.softPaint === 'waiting' ? SOFT_WAITING_REASON : SOFT_UNSUPPORTED_REASON;
  }
  if (s.backgrounded) return BACKGROUND_REASON;
  return s.partial ? PARTIAL_REASON : null;
}

function tagsFor(
  s: CollectorSnapshot,
  is: { provisional: boolean; throttled: boolean; forced: boolean; scanned: boolean },
): RunTag[] {
  const candidates: readonly [RunTag, boolean][] = [
    ['provisional', is.provisional],
    ['partial', s.partial],
    ['soft-nav', s.softNav],
    ['backgrounded', s.backgrounded],
    ['bfcache', s.restoredFromCache],
    ['throttled', is.throttled],
    ['loading', !s.loaded],
    ['forced', is.forced],
    ['a11y-scanned', is.scanned],
  ];
  return candidates.filter(([, on]) => on).map(([tag]) => tag);
}

/** Hop count per final URL, from the HAR-derived per-request header map. */
function redirectHops(map: Readonly<Record<string, HeaderInfo>>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [url, info] of Object.entries(map)) {
    if (info.redirectHops > 0) out[url] = info.redirectHops;
  }
  return out;
}

function buildMetrics(
  s: CollectorSnapshot,
  paint: { lcp: number | null; fcp: number | null; paintReason: string | null },
): Record<MetricId, MetricSample> {
  return {
    LCP: metric('LCP', paint.lcp, 's', paint.paintReason ?? 'no LCP element observed yet'),
    INP: metric('INP', s.inp, 'ms', 'no interaction yet'),
    CLS: metric('CLS', s.cls, 'score', 'no layout data yet'),
    TBT: metric('TBT', s.tbt, 'ms', s.softNav ? 'available 5s after the route change' : 'available 2s after load'),
    FCP: metric('FCP', paint.fcp, 's', paint.paintReason ?? 'no paint recorded yet'),
    TTFB: metric('TTFB', s.ttfb, 'ms', 'no response timing yet'),
  };
}

function metric(
  id: MetricId,
  value: number | null,
  unit: MetricSample['unit'],
  reason: string,
): MetricSample {
  if (value === null) {
    return { id, value: null, unit, band: null, unavailableReason: reason };
  }
  return { id, value, unit, band: bandFor(id, value) };
}
