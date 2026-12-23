import type { Finding, ResourceAnalysis, ResourceIssue, ResourceIssueKind } from '../shared/types';
import { METRIC_THRESHOLDS } from '../shared/thresholds';
import { estimateGainMs } from './estimate';
import { metricScore } from './score';

/**
 * Prioritised findings + root cause (PRD F6). Ranking IS the product:
 * findings are ordered by impact ÷ effort, never severity alone. Estimated
 * gains are always framed as estimates ("~"), never promises.
 */

export interface FindingsInput {
  readonly lcp: number | null; // s
  readonly inp: number | null; // ms
  readonly cls: number | null;
  readonly tbt: number | null; // ms
  readonly fcp: number | null; // s
  readonly resources: ResourceAnalysis;
  /** `load` event, ms. Caps the gain of findings that hold up the whole page. */
  readonly loadMs?: number | null;
  readonly cpuSlowed?: boolean;
}

const EFFORT_WEIGHT = { low: 1, medium: 2, high: 3 } as const;
const MS_PER_IMPACT_POINT = 20;

const ISSUE_META: Record<
  ResourceIssueKind,
  { title: (n: number) => string; why: string; docs: string }
> = {
  'oversized-image': {
    title: (n) => (n > 1 ? `Compress and resize ${n} oversized images` : 'Compress and resize an oversized image'),
    why: 'Large images delay the largest paint and waste bandwidth on every visit.',
    docs: 'https://web.dev/articles/optimize-lcp',
  },
  'oversized-render': {
    title: (n) => (n > 1 ? `Serve ${n} images at their rendered size` : 'Serve this image at its rendered size'),
    why: 'These images are downloaded far larger than they are displayed, so most of the bytes are thrown away.',
    docs: 'https://web.dev/articles/serve-responsive-images',
  },
  'missing-lazy-loading': {
    title: (n) => (n > 1 ? `Lazy-load ${n} below-the-fold images` : 'Lazy-load a below-the-fold image'),
    why: 'Images the user has not scrolled to compete for bandwidth with what they can actually see.',
    docs: 'https://web.dev/articles/browser-level-image-lazy-loading',
  },
  'legacy-image-format': {
    title: (n) => (n > 1 ? `Serve ${n} images as WebP or AVIF` : 'Serve this image as WebP or AVIF'),
    why: 'Modern formats cut image bytes by 30–50% with no visible quality loss.',
    docs: 'https://web.dev/articles/serve-images-webp',
  },
  'render-blocking': {
    title: (n) => (n > 1 ? `Eliminate ${n} render-blocking resources` : 'Eliminate a render-blocking resource'),
    why: 'Resources in the head block first paint until they finish downloading.',
    docs: 'https://web.dev/articles/render-blocking-resources',
  },
  'redirect-chain': {
    title: (n) => (n > 1 ? `Remove ${n} redirects` : 'Remove a redirect'),
    why: 'Each redirect adds a full round-trip before the real resource loads.',
    docs: 'https://web.dev/articles/redirects',
  },
  'large-third-party': {
    title: (n) => (n > 1 ? `Defer ${n} heavy third-party scripts` : 'Defer a heavy third-party script'),
    why: 'Third-party scripts compete for the main thread and are outside your control.',
    docs: 'https://web.dev/articles/optimizing-content-efficiency-loading-third-party-javascript',
  },
  'slow-resource': {
    title: (n) => (n > 1 ? `Speed up ${n} slow requests` : 'Speed up a slow request'),
    why: 'Requests over a second stall the page well after everything else is ready.',
    docs: 'https://web.dev/articles/ttfb',
  },
};

export function deriveFindings(input: FindingsInput): {
  findings: Finding[];
  rootCause: string | null;
} {
  const findings: Finding[] = [...resourceFindings(input), ...metricFindings(input)];
  findings.sort((a, b) => b.rank - a.rank);
  return { findings, rootCause: rootCause(findings) };
}

function resourceFindings(input: FindingsInput): Finding[] {
  const analysis = input.resources;
  const milestones = {
    fcp: input.fcp === null ? null : input.fcp * 1000,
    lcp: input.lcp === null ? null : input.lcp * 1000,
    load: input.loadMs ?? null,
  };
  const groups = new Map<ResourceIssueKind, ResourceIssue[]>();
  for (const issue of analysis.issues) {
    const list = groups.get(issue.kind) ?? [];
    list.push(issue);
    groups.set(issue.kind, list);
  }

  const out: Finding[] = [];
  for (const [kind, list] of groups) {
    const meta = ISSUE_META[kind];
    const resources = unique(list.flatMap((i) => i.resources)).slice(0, 10);
    const timeMs = estimateGainMs(kind, list, milestones);
    const severity = worstSeverity(list.map((i) => i.severity));
    const effort = easiestEffort(list.map((i) => i.effort));
    const impact = timeMs / MS_PER_IMPACT_POINT;
    out.push({
      id: kind,
      title: meta.title(resources.length),
      severity,
      estimatedGain: { kind: 'time-ms', value: timeMs },
      effort,
      why: meta.why,
      affectedResources: resources,
      docsUrl: meta.docs,
      rank: impact / EFFORT_WEIGHT[effort],
    });
  }
  return out;
}

function metricFindings(input: FindingsInput): Finding[] {
  const out: Finding[] = [];
  const hasImageIssue = input.resources.issues.some(
    (i) =>
      i.kind === 'oversized-image' ||
      i.kind === 'legacy-image-format' ||
      i.kind === 'oversized-render',
  );

  if (input.cls !== null && input.cls > METRIC_THRESHOLDS.CLS.good) {
    out.push(metricFinding('CLS', input.cls, 'medium', 'Reserve space to stop layout shifts',
      'Elements moving after they render (unsized images, injected banners) frustrate users and hurt CLS.',
      'https://web.dev/articles/optimize-cls'));
  }
  if (input.inp !== null && input.inp > METRIC_THRESHOLDS.INP.good) {
    out.push(metricFinding('INP', input.inp, 'medium', 'Reduce main-thread work blocking interactions',
      'Long tasks keep the page from responding to taps and clicks quickly.',
      'https://web.dev/articles/optimize-inp'));
  }
  if (input.tbt !== null && input.tbt > METRIC_THRESHOLDS.TBT.good) {
    out.push(tbtFinding(input.tbt, input));
  }
  if (input.lcp !== null && input.lcp > METRIC_THRESHOLDS.LCP.good && !hasImageIssue) {
    out.push(metricFinding('LCP', input.lcp, 'high', 'Speed up the largest paint',
      'The main content is taking too long to appear — often server response time or a late-loaded hero.',
      'https://web.dev/articles/optimize-lcp'));
  }
  return out;
}

/**
 * With an INP on the page TBT is not scored, so promising points for fixing it would
 * be wrong. The blocking time itself is still worth recovering.
 */
function tbtFinding(tbt: number, input: FindingsInput): Finding {
  const finding = metricFinding('TBT', tbt, 'medium', 'Break up long JavaScript tasks',
    'Blocking tasks over 50ms delay interactivity during load.',
    'https://web.dev/articles/tbt', input.cpuSlowed);
  if (input.inp === null) return finding;
  const excess = Math.round(tbt - METRIC_THRESHOLDS.TBT.good);
  return {
    ...finding,
    estimatedGain: { kind: 'time-ms', value: excess },
    rank: excess / MS_PER_IMPACT_POINT / EFFORT_WEIGHT[finding.effort],
  };
}

function metricFinding(
  id: 'LCP' | 'INP' | 'CLS' | 'TBT',
  value: number,
  effort: Finding['effort'],
  title: string,
  why: string,
  docs: string,
  cpuSlowed = false,
): Finding {
  const t = METRIC_THRESHOLDS[id];
  const points = (100 - metricScore(id, value, { cpuSlowed })) * t.weight;
  const impact = points * 3;
  return {
    id: `metric-${id}`,
    title,
    severity: value >= t.poor ? 'high' : 'medium',
    estimatedGain: { kind: 'score-points', value: Math.max(1, Math.round(points)) },
    effort,
    why,
    affectedResources: [],
    docsUrl: docs,
    rank: impact / EFFORT_WEIGHT[effort],
  };
}

function rootCause(findings: readonly Finding[]): string | null {
  if (findings.length === 0) return 'No significant performance issues detected. This page is within budget.';
  const top = findings[0]!;
  const gain =
    top.estimatedGain.kind === 'time-ms'
      ? `up to ~${formatMs(top.estimatedGain.value)} faster`
      : `~${top.estimatedGain.value} points`;
  const rest = findings.length > 1 ? ' A few smaller items follow.' : ' Everything else is within budget.';
  return `The biggest lever is to ${lowerFirst(top.title)} (${gain}, estimate).${rest}`;
}

function formatMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}
function lowerFirst(s: string): string {
  return s.charAt(0).toLowerCase() + s.slice(1);
}
function unique<T>(xs: readonly T[]): T[] {
  return [...new Set(xs)];
}
function worstSeverity(xs: readonly Finding['severity'][]): Finding['severity'] {
  const order: Finding['severity'][] = ['critical', 'high', 'medium', 'low'];
  return order.find((s) => xs.includes(s)) ?? 'low';
}
function easiestEffort(xs: readonly Finding['effort'][]): Finding['effort'] {
  const order: Finding['effort'][] = ['low', 'medium', 'high'];
  return order.find((e) => xs.includes(e)) ?? 'medium';
}
