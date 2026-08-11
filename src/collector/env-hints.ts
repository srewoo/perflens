import type { EnvHints } from '../shared/messages';

/**
 * Validation for the MAIN-world probe's payload.
 *
 * Its own file because it is a trust boundary, not a helper: `window.postMessage`
 * is the page's message bus, and the isolated world cannot distinguish our probe's
 * message from one the page sent itself. Everything crossing it is validated here
 * and nowhere else.
 */

/** Longest accepted string in a probe payload, and the most of each list kept. */
const MAX_HINT_LENGTH = 120;
const MAX_HINT_ITEMS = 16;

/**
 * Validate and clamp an `EnvHints` payload arriving over `window.postMessage`.
 *
 * Returns null for anything that is not a plausible hints object, so a malformed
 * or hostile message leaves the last good value in place rather than replacing it
 * with nonsense. Strings are truncated and lists are capped: these end up in a
 * stored run and in rendered output, and neither should be sized by the page.
 */
export function sanitizeEnvHints(value: unknown): EnvHints | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  return {
    frameworks: stringList(v['frameworks']),
    hmr: v['hmr'] === true,
    sourcemaps: v['sourcemaps'] === true,
    devGlobals: stringList(v['devGlobals']),
    // Clamped to a sane range: this is rendered as a count, and NaN/Infinity from
    // a hostile payload would render as "NaN JS errors".
    jsErrors: countOf(v['jsErrors']),
    deprecations: stringList(v['deprecations']),
    probed: v['probed'] === true,
  };
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string' || item === '') continue;
    out.push(item.slice(0, MAX_HINT_LENGTH));
    if (out.length >= MAX_HINT_ITEMS) break;
  }
  return out;
}

function countOf(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.min(Math.floor(value), 100_000);
}
