import type { Finding, Grade } from '../shared/types';

/** Shared formatting + escaping helpers for the render layer. */

export const GRADE_COLOR: Record<Grade, string> = {
  good: 'var(--good)',
  average: 'var(--warn)',
  poor: 'var(--poor)',
};

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string),
  );
}

/**
 * A URL safe to put in an `href`, or '' if it is not.
 *
 * `esc()` stops a value from breaking out of the attribute, but it does nothing
 * about the *scheme*: an escaped `javascript:` URL is still a working
 * `javascript:` URL. Only http(s) is allowed through. The current callers pass
 * axe-core's own documentation links, which are neither attacker-controlled nor
 * likely to change — but a link built from page-derived data is exactly the kind
 * of thing that gets added later, and this is the audit surface it would land on.
 */
export function safeHttpUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : '';
  } catch {
    return ''; // not a URL at all
  }
}

export function bytes(n: number): string {
  if (n <= 0) return '0';
  const kb = n / 1024;
  if (kb < 1) return `${n} B`;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function ms(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}s` : `${Math.round(n)}ms`;
}

/** Short host for a resource URL, with a trailing filename. */
export function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    const file = u.pathname.split('/').filter(Boolean).pop() ?? u.hostname;
    return `${u.hostname}/…/${file}`.length > 42 ? `…/${file}` : `${u.hostname}/${file}`;
  } catch {
    return url.length > 42 ? `${url.slice(0, 40)}…` : url;
  }
}

export function gain(finding: Finding): string {
  return finding.estimatedGain.kind === 'time-ms'
    ? `up to ~${ms(finding.estimatedGain.value)}`
    : `~${finding.estimatedGain.value} pts`;
}

export const SEVERITY_ORDER: Finding['severity'][] = ['critical', 'high', 'medium', 'low'];

export function effortColor(effort: Finding['effort']): string {
  return effort === 'low' ? 'var(--good)' : effort === 'medium' ? 'var(--warn)' : 'var(--poor)';
}
