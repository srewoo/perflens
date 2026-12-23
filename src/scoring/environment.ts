import type { EnvHints, ResourceEntry } from '../shared/messages';
import type { BuildKind, Confidence, EnvironmentInfo } from '../shared/types';

/**
 * Framework + build-character detection (PRD F7). Always qualified with a
 * confidence and the signals behind it — never an unqualified assertion.
 * High-confidence dev builds suppress the score (§8, F2 AC).
 */

export interface EnvInput {
  readonly url: string;
  readonly env: EnvHints;
  readonly resources: readonly ResourceEntry[];
}

export function detectEnvironment(input: EnvInput): EnvironmentInfo {
  const signals: string[] = [];
  let dev = 0;

  const host = safeHost(input.url);
  if (isThisMachine(host)) {
    dev += 3;
    signals.push(`local host (${host})`);
  } else if (isPrivateNetwork(host)) {
    // Company tools run in production on these addresses, so this alone proves nothing.
    dev += 1;
    signals.push(`private network address (${host})`);
  } else if (/(^|[.-])(dev|staging|stage|qa|uat|test|preview|sandbox)([.-]|$)/i.test(host)) {
    dev += 2;
    signals.push('dev/staging hostname');
  }

  if (input.env.hmr) {
    dev += 3;
    signals.push('HMR / dev-server client');
  }
  if (input.env.devGlobals.length > 0) {
    dev += 1;
    signals.push('framework dev hooks');
  }
  if (input.env.sourcemaps) {
    dev += 1;
    signals.push('dev cache-busting query strings');
  }
  if (hasSourceMaps(input.resources)) {
    dev += 1;
    signals.push('source maps served');
  }

  const framework = input.env.frameworks.length > 0 ? input.env.frameworks.join(' + ') : null;

  let build: BuildKind;
  let confidence: Confidence;
  if (dev >= 3) {
    build = 'development';
    confidence = isThisMachine(host) || input.env.hmr ? 'high' : 'medium';
  } else if (dev >= 1) {
    build = 'unknown';
    confidence = 'low';
  } else if (host && input.url.startsWith('https://')) {
    build = 'production-like';
    confidence = framework ? 'medium' : 'low';
    if (framework) signals.push(`${framework} detected, no dev signals`);
  } else {
    build = 'unknown';
    confidence = 'low';
  }

  return { framework, build, confidence, signals };
}

/** Score is meaningless on a confirmed dev build (F2 AC). */
export function shouldSuppressScore(env: EnvironmentInfo, forced: boolean): boolean {
  return !forced && env.build === 'development' && env.confidence === 'high';
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

function isThisMachine(host: string): boolean {
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '[::1]' ||
    host.endsWith('.localhost')
  );
}

function isPrivateNetwork(host: string): boolean {
  return (
    host.endsWith('.local') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  );
}

function hasSourceMaps(resources: readonly ResourceEntry[]): boolean {
  return resources.some((r) => /\.map(\?|$)/.test(r.name));
}
