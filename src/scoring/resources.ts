import type { HeadSignals, ResourceEntry } from '../shared/messages';
import type {
  ResourceAnalysis,
  ResourceCategory,
  ResourceIssue,
  ResourceRollup,
} from '../shared/types';

/**
 * Extra facts that only some surfaces can supply (PRD F4):
 * - `head` — image geometry read from the live DOM by the collector.
 * - `redirectHops` — hop counts per URL from the DevTools HAR. Resource Timing
 *   can only say "a redirect happened", so hop counts are panel-only and a
 *   single hop is reported at low severity in the popup.
 */
export interface ResourceContext {
  readonly head?: HeadSignals;
  readonly redirectHops?: Readonly<Record<string, number>>;
  /** Requests are missing from the list, so every total is a minimum. */
  readonly truncated?: boolean;
}

/**
 * Pure resource diagnostics (PRD F4). No DOM/chrome — takes the collector's
 * resource list and produces per-type rollups + raw issues for the findings
 * engine. Cross-origin resources without Timing-Allow-Origin are never counted
 * as 0 bytes; they become an explicit blind-spot and force a "≥" page weight.
 */

const KB = 1024;
const OVERSIZED_IMAGE = 200 * KB;
const LEGACY_IMAGE_MIN = 80 * KB;
const LARGE_THIRD_PARTY = 150 * KB;
const SLOW_MS = 1000;
/** One round trip on a typical mobile connection. */
const REDIRECT_MS = 120;

export function analyzeResources(
  resources: readonly ResourceEntry[],
  context: ResourceContext = {},
): ResourceAnalysis {
  const byCat = new Map<ResourceCategory, MutableRollup>();
  const thirdParty = blankRollup('third-party');
  let pageWeight = 0;
  let blindSpots = 0;

  for (const r of resources) {
    const cat = categorize(r);
    const blind = isBlindSpot(r);
    if (blind) blindSpots += 1;

    const roll = byCat.get(cat) ?? blankRollup(cat);
    roll.count += 1;
    const size = weightOf(r);
    roll.transferBytes += size;
    roll.decodedBytes += r.decodedBodySize;
    if (r.renderBlocking) roll.blockingCount += 1;
    if (blind) roll.hasBlindSpot = true;
    byCat.set(cat, roll);

    if (r.crossOrigin) {
      thirdParty.count += 1;
      thirdParty.transferBytes += size;
      thirdParty.decodedBytes += r.decodedBodySize;
      if (r.renderBlocking) thirdParty.blockingCount += 1;
      if (blind) thirdParty.hasBlindSpot = true;
    }

    pageWeight += size;
  }

  const rollups = [...byCat.values()]
    .sort((a, b) => b.transferBytes - a.transferBytes)
    .map(freeze);

  return {
    rollups,
    thirdParty: freeze(thirdParty),
    pageWeightBytes: pageWeight,
    pageWeightLowerBound: blindSpots > 0 || context.truncated === true,
    ...(context.truncated ? { truncated: true } : {}),
    blindSpotCount: blindSpots,
    issues: deriveIssues(resources, context),
  };
}

function deriveIssues(
  resources: readonly ResourceEntry[],
  context: ResourceContext,
): ResourceIssue[] {
  const issues: ResourceIssue[] = [];
  let n = 0;
  const id = (): string => `issue-${n++}`;
  const bytesFor = new Map(resources.map((r) => [r.name, r.transferSize]));
  const hops = context.redirectHops;

  for (const r of resources) {
    const cat = categorize(r);

    if (cat === 'image' && r.transferSize > OVERSIZED_IMAGE) {
      issues.push({
        id: id(), kind: 'oversized-image', resources: [r.name], bytes: r.transferSize,
        // Compressing or resizing rarely removes more than half of an image.
        timeCostMs: transferMs(r.transferSize * 0.5), severity: 'high', effort: 'low',
      });
    } else if (cat === 'image' && r.transferSize > LEGACY_IMAGE_MIN && isLegacyFormat(r.name)) {
      issues.push({
        id: id(), kind: 'legacy-image-format', resources: [r.name], bytes: r.transferSize,
        timeCostMs: transferMs(r.transferSize * 0.5), severity: 'medium', effort: 'low',
      });
    }

    if (r.renderBlocking && (cat === 'script' || cat === 'stylesheet')) {
      issues.push({
        id: id(), kind: 'render-blocking', resources: [r.name], bytes: r.transferSize,
        timeCostMs: r.duration, span: [r.startTime, r.startTime + r.duration],
        severity: 'high', effort: 'medium',
      });
    }

    if (r.redirected) {
      // With HAR hop counts, only chains of ≥2 hops are reported (PRD F4); a
      // single hop is normal. Without them (popup) a redirect is reported once,
      // at low severity, since the hop count isn't visible.
      const hopCount = hops?.[r.name];
      const chain = hopCount === undefined ? 1 : hopCount;
      if (hopCount === undefined || hopCount >= 2) {
        issues.push({
          id: id(), kind: 'redirect-chain', resources: [r.name], bytes: 0,
          timeCostMs: REDIRECT_MS * chain, span: [r.startTime, r.startTime + REDIRECT_MS * chain],
          severity: chain >= 2 ? 'medium' : 'low',
          effort: 'low',
        });
      }
    }

    if (r.crossOrigin && cat === 'script' && r.transferSize > LARGE_THIRD_PARTY) {
      issues.push({
        id: id(), kind: 'large-third-party', resources: [r.name], bytes: r.transferSize,
        timeCostMs: transferMs(r.transferSize), severity: 'medium', effort: 'medium',
      });
    }

    if (r.duration > SLOW_MS) {
      issues.push({
        id: id(), kind: 'slow-resource', resources: [r.name], bytes: r.transferSize,
        // Only the time past the budget is the finding; every request takes some time.
        timeCostMs: r.duration - SLOW_MS, span: [r.startTime + SLOW_MS, r.startTime + r.duration],
        severity: 'medium', effort: 'medium',
      });
    }
  }

  // DOM-geometry detections (PRD F4). These need layout, so they come from the
  // collector's head signals rather than Resource Timing.
  const head = context.head;
  if (head && head.imagesBelowFoldNotLazy > 0) {
    const names = [...head.belowFoldSamples];
    const bytes = names.reduce((s, name) => s + (bytesFor.get(name) ?? 0), 0);
    issues.push({
      id: id(),
      kind: 'missing-lazy-loading',
      resources: names,
      bytes,
      // Below-fold bytes are pure waste on first paint; credit half the transfer.
      timeCostMs: transferMs(bytes * 0.5),
      severity: head.imagesBelowFoldNotLazy >= 5 ? 'medium' : 'low',
      effort: 'low',
    });
  }
  if (head && head.imagesRenderedMuchSmaller > 0) {
    const names = [...head.renderedSmallerSamples];
    const bytes = names.reduce((s, name) => s + (bytesFor.get(name) ?? 0), 0);
    if (bytes > 0) {
      issues.push({
        id: id(),
        kind: 'oversized-render',
        resources: names,
        bytes,
        // Serving at the rendered size saves roughly three quarters of the bytes.
        timeCostMs: transferMs(bytes * 0.75),
        severity: 'medium',
        effort: 'low',
      });
    }
  }

  return issues;
}

/**
 * What the file costs to download. A cached file transfers nothing this time, but a
 * visitor without it pays its full size, so a warm reload must not read as weightless.
 */
function weightOf(r: ResourceEntry): number {
  return r.transferSize > 0 ? r.transferSize : r.encodedBodySize;
}

export function categorize(r: ResourceEntry): ResourceCategory {
  const t = r.initiatorType;
  if (t === 'img' || t === 'image' || t === 'imageset') return 'image';
  if (t === 'script') return 'script';
  if (t === 'css' || t === 'link') return extIsFont(r.name) ? 'font' : 'stylesheet';
  if (t === 'video' || t === 'audio' || t === 'track') return 'media';
  if (t === 'navigation') return 'document';
  // Fall back to extension sniffing for fetch/other initiators.
  if (extIsImage(r.name)) return 'image';
  if (extIsFont(r.name)) return 'font';
  if (/\.(css)(\?|$)/i.test(r.name)) return 'stylesheet';
  if (/\.(js|mjs)(\?|$)/i.test(r.name)) return 'script';
  if (/\.(mp4|webm|ogg|mp3|wav|m4a)(\?|$)/i.test(r.name)) return 'media';
  return 'other';
}

/** Cross-origin, no Timing-Allow-Origin: all sizes are zeroed by the browser. */
function isBlindSpot(r: ResourceEntry): boolean {
  return r.crossOrigin && r.transferSize === 0 && r.encodedBodySize === 0;
}

function isLegacyFormat(name: string): boolean {
  return /\.(jpe?g|png|gif|bmp)(\?|$)/i.test(name);
}
function extIsImage(name: string): boolean {
  return /\.(jpe?g|png|gif|bmp|webp|avif|svg)(\?|$)/i.test(name);
}
function extIsFont(name: string): boolean {
  return /\.(woff2?|ttf|otf|eot)(\?|$)/i.test(name);
}

/**
 * Transfer time on a mid-tier connection (~1.5 MB/s). Modelled rather than observed:
 * wasted bytes barely register on an office network and dominate on a phone.
 */
function transferMs(bytes: number): number {
  return Math.round((bytes / (1.5 * 1024 * 1024)) * 1000);
}

interface MutableRollup {
  category: ResourceRollup['category'];
  count: number;
  transferBytes: number;
  decodedBytes: number;
  blockingCount: number;
  hasBlindSpot: boolean;
}
function blankRollup(category: ResourceRollup['category']): MutableRollup {
  return { category, count: 0, transferBytes: 0, decodedBytes: 0, blockingCount: 0, hasBlindSpot: false };
}
function freeze(m: MutableRollup): ResourceRollup {
  return { ...m };
}
