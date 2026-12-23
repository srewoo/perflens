import type { EnvHints, PageError } from '../shared/messages';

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
/** Error messages and URLs carry the diagnosis, so they get more room. */
const MAX_ERROR_TEXT = 300;
export const MAX_ERRORS = 20;

const ERROR_KINDS: readonly PageError['kind'][] = ['error', 'rejection', 'resource'];

/**
 * Validate and clamp an `EnvHints` payload arriving over `window.postMessage`.
 *
 * Returns null for anything that is not a plausible hints object, so a malformed
 * or hostile message leaves the last good value in place rather than replacing it
 * with nonsense. Strings are truncated and lists are capped: these end up in a
 * stored run and in rendered output, and neither should be sized by the page.
 */
export function sanitizeEnvHints(value: unknown): EnvHints | null {
  if (!isRecord(value)) return null;
  return {
    frameworks: stringList(value['frameworks']),
    hmr: value['hmr'] === true,
    sourcemaps: value['sourcemaps'] === true,
    devGlobals: stringList(value['devGlobals']),
    // Clamped to a sane range: this is rendered as a count, and NaN/Infinity from
    // a hostile payload would render as "NaN JS errors".
    jsErrors: countOf(value['jsErrors'], 100_000),
    errors: errorList(value['errors']),
    attachedLate: value['attachedLate'] === true,
    deprecations: stringList(value['deprecations']),
    probed: value['probed'] === true,
  };
}

function errorList(value: unknown): PageError[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_ERRORS).flatMap((item: unknown) => {
    if (!isRecord(item)) return [];
    const kind = ERROR_KINDS.find((k) => k === item['kind']);
    if (!kind) return [];
    const line = countOf(item['line'], 10_000_000);
    return [{
      kind,
      message: text(item['message']),
      source: text(item['source']),
      line: line > 0 ? line : null,
      atMs: countOf(item['atMs'], Number.MAX_SAFE_INTEGER),
    }];
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.slice(0, MAX_ERROR_TEXT) : '';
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

function countOf(value: unknown, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 0;
  return Math.min(Math.floor(value), max);
}
