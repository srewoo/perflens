import { z } from 'zod';
import { BUDGET_KEYS } from '../budgets/budget';
import { THROTTLE_PROFILES } from '../shared/throttle';

// Extension pages forbid `new Function`, which zod would otherwise use to compile.
z.config({ jitless: true });

/**
 * Shape of a run arriving in someone else's file.
 *
 * Enumerated fields matter most: the renderer puts some of them into class names, so
 * they must be one of our words and not text of the sender's choosing. Unknown fields
 * are dropped, so a bundle from a newer version still loads.
 */

const text = z.string().max(4000);
const num = z.number();
const count = z.number().nonnegative();
const maybe = num.nullable();

const grade = z.enum(['good', 'average', 'poor']);
const confidence = z.enum(['high', 'medium', 'low']);
const build = z.enum(['development', 'production-like', 'unknown']);
const severity = z.enum(['critical', 'high', 'medium', 'low']);
const effort = z.enum(['low', 'medium', 'high']);
const element = z.object({ selector: text, label: text });

const metric = z.object({
  id: z.enum(['LCP', 'INP', 'CLS', 'FCP', 'TTFB', 'TBT']),
  value: maybe,
  unit: z.enum(['ms', 's', 'score']),
  band: z.enum(['good', 'needs-improvement', 'poor']).nullable(),
  unavailableReason: text.exactOptional(),
});

const check = z.object({
  id: text, label: text, status: z.enum(['pass', 'fail', 'unknown']), detail: text.exactOptional(),
});

const category = z.enum([
  'image', 'script', 'stylesheet', 'font', 'media', 'document', 'other', 'third-party',
]);
const rollup = z.object({
  category, count, transferBytes: count, decodedBytes: count,
  blockingCount: count, hasBlindSpot: z.boolean(),
});
const issue = z.object({
  id: text,
  kind: z.enum([
    'oversized-image', 'oversized-render', 'legacy-image-format', 'missing-lazy-loading',
    'render-blocking', 'redirect-chain', 'large-third-party', 'slow-resource',
  ]),
  resources: z.array(text).max(200), bytes: count, timeCostMs: count,
  span: z.tuple([num, num]).exactOptional(), severity, effort,
});

const finding = z.object({
  id: text, title: text, severity,
  estimatedGain: z.object({ kind: z.enum(['time-ms', 'score-points']), value: num }),
  effort, why: text, affectedResources: z.array(text).max(50),
  docsUrl: text.exactOptional(), rank: num,
});

const attribution = z.object({
  lcp: z.object({
    timeToFirstByte: num, resourceLoadDelay: num, resourceLoadDuration: num, elementRenderDelay: num,
  }).nullable(),
  inp: z.object({
    inputDelay: num, processingDuration: num, presentationDelay: num,
  }).nullable(),
  inpTarget: element.nullable().exactOptional(),
  cls: z.array(element.extend({ value: num })).max(50),
});

const blocking = z.object({
  sources: z.array(z.object({
    sourceUrl: text, durationMs: num, frameCount: num, invoker: text,
  })).max(50),
  otherSources: z.object({ count: num, durationMs: num }).nullable(),
  totalBlockingMs: num, frameCount: num,
});

const coverage = z.object({
  files: z.array(z.object({
    url: text, kind: z.enum(['js', 'css']), totalBytes: count, unusedBytes: count,
  })).max(50),
  totalBytes: count, unusedBytes: count, cssOnly: z.boolean().exactOptional(),
});

const context = z.object({
  cache: z.enum(['cold', 'warm', 'mixed', 'unknown']),
  network: z.enum(['slow-2g', '2g', '3g', '4g', 'wifi', 'ethernet', 'unknown']),
  deviceCores: maybe, deviceMemoryGb: maybe, build, observedMs: count,
  throttle: z.enum(THROTTLE_PROFILES), phone: z.boolean().exactOptional(),
});

export const runSchema = z.object({
  schemaVersion: z.number().int().positive(),
  id: z.string().min(1).max(100),
  url: z.url({ protocol: /^https?$/ }).max(4000),
  title: text,
  timestamp: z.number().int().positive(),
  runType: z.enum(['cold', 'warm']),
  navType: z.enum(['hard', 'soft']),
  tags: z.array(z.enum([
    'provisional', 'partial', 'soft-nav', 'a11y-scanned', 'forced', 'loading',
    'backgrounded', 'bfcache', 'throttled',
  ])).max(9),
  context,
  environment: z.object({
    framework: text.nullable(), build, confidence, signals: z.array(text).max(50),
  }),
  metrics: z.object({
    LCP: metric, INP: metric, CLS: metric, FCP: metric, TTFB: metric, TBT: metric,
  }),
  navTiming: z.object({
    dns: maybe, tcp: maybe, tls: maybe, request: maybe, response: maybe,
    domInteractive: maybe, domComplete: maybe, load: maybe,
  }),
  score: z.number().min(0).max(100).nullable(),
  grade: grade.nullable(),
  provisional: z.boolean(),
  categories: z.array(z.object({
    category: z.enum(['performance', 'accessibility', 'best-practices', 'seo']),
    score: maybe, confidence, grade: grade.nullable(),
  })).max(4),
  categoryChecks: z.object({
    'best-practices': z.array(check).max(100), seo: z.array(check).max(100),
  }),
  findings: z.array(finding).max(50),
  rootCause: text.nullable(),
  resources: z.object({
    rollups: z.array(rollup).max(20), thirdParty: rollup, pageWeightBytes: count,
    pageWeightLowerBound: z.boolean(), blindSpotCount: count,
    truncated: z.boolean().exactOptional(), issues: z.array(issue).max(200),
  }).nullable(),
  lcpElement: element.nullable(),
  blocking: blocking.nullable(),
  attribution,
  loaded: z.boolean(),
  errors: z.array(z.object({
    kind: z.enum(['error', 'rejection', 'resource']), message: text, source: text,
    line: maybe, atMs: num,
  })).max(100).exactOptional(),
  memory: z.object({ usedBytes: count, totalBytes: count, limitBytes: count })
    .nullable().exactOptional(),
  coverage: coverage.exactOptional(),
  label: z.string().max(80).exactOptional(),
  importedFrom: z.string().max(80).exactOptional(),
});

const limits = z.partialRecord(z.enum(BUDGET_KEYS), z.number().nonnegative());

export const bundleSchema = z.object({
  format: z.literal('perflens-bundle'),
  version: z.literal(1),
  from: z.string().trim().min(1).max(80),
  createdAt: z.number().int().positive(),
  runs: z.array(runSchema).max(2000),
  budgets: z.record(z.string().max(300), limits).exactOptional(),
});

/** The first problem, with the path to it. */
export function describeIssue(error: z.ZodError): string {
  const first = error.issues[0];
  return first ? `${z.core.toDotPath(first.path)}: ${first.message}` : 'unknown reason';
}
