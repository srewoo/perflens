import { describeThrottle } from '../shared/throttle';
import type { MetricId, PerfRun } from '../shared/types';

/** Turns a run's attribution into the plain facts someone needs to act on it. */

const DOCS_ORDER: readonly MetricId[] = ['LCP', 'INP', 'CLS', 'TBT', 'FCP', 'TTFB'];

export function metricLine(run: PerfRun, id: MetricId): string | null {
  const { value, unit, band } = run.metrics[id];
  if (value === null) return null;
  const shown = unit === 's' ? `${value.toFixed(2)}s` : unit === 'ms' ? `${Math.round(value)}ms` : value.toFixed(3);
  return `${id} is ${shown} (${band ?? 'unrated'}).`;
}

export function allMetricLines(run: PerfRun): string[] {
  return DOCS_ORDER.flatMap((id) => metricLine(run, id) ?? []);
}

/** Why a metric is what it is: the phase, element or script behind it. */
export function causeLines(run: PerfRun, id: MetricId): string[] {
  switch (id) {
    case 'LCP': case 'FCP': return lcpCause(run);
    case 'INP': return [...inpCause(run), ...scriptCause(run)];
    case 'TBT': return scriptCause(run);
    case 'CLS':
      return run.attribution.cls.slice(0, 3)
        .map((s) => `Element that moved: ${s.selector} (${s.label}), contributing ${s.value.toFixed(3)}.`);
    case 'TTFB': {
      const { dns, tcp, tls, request } = run.navTiming;
      const known = [['DNS', dns], ['TCP', tcp], ['TLS', tls], ['server wait', request]]
        .filter((p): p is [string, number] => typeof p[1] === 'number');
      return known.length > 0
        ? [`Before the first byte: ${known.map(([k, v]) => `${k} ${Math.round(v)}ms`).join(', ')}.`] : [];
    }
  }
}

function lcpCause(run: PerfRun): string[] {
  const out: string[] = [];
  if (run.lcpElement) {
    out.push(`LCP element: ${run.lcpElement.selector} (${run.lcpElement.label}).`);
  }
  const parts = run.attribution.lcp;
  if (parts) {
    out.push(`LCP phases: ${phases([
      ['time to first byte', parts.timeToFirstByte], ['resource load delay', parts.resourceLoadDelay],
      ['resource download', parts.resourceLoadDuration], ['render delay', parts.elementRenderDelay],
    ])}.`);
  }
  return out;
}

function inpCause(run: PerfRun): string[] {
  const out: string[] = [];
  const target = run.attribution.inpTarget;
  if (target) out.push(`Slowest interaction was on ${target.selector} (${target.label}).`);
  const parts = run.attribution.inp;
  if (parts) {
    out.push(`Interaction phases: ${phases([
      ['input delay', parts.inputDelay], ['event handlers', parts.processingDuration],
      ['rendering', parts.presentationDelay],
    ])}.`);
  }
  return out;
}

function scriptCause(run: PerfRun): string[] {
  return (run.blocking?.sources ?? []).slice(0, 3).map((s) =>
    `Main thread held ${Math.round(s.durationMs)}ms by ${s.sourceUrl || 'an inline script'}${
      s.invoker ? ` (${s.invoker})` : ''}.`);
}

/** Largest first, so the phase to work on leads. */
function phases(parts: readonly (readonly [string, number])[]): string {
  return [...parts].sort((a, b) => b[1] - a[1])
    .map(([name, value], i) => `${name} ${Math.round(value)}ms${i === 0 ? ' (largest)' : ''}`).join(', ');
}

export function conditionLines(run: PerfRun): string[] {
  const c = run.context;
  return [
    `Page: ${run.url}`,
    `Taken in: a real browser session${run.label ? `, run named "${run.label}"` : ''}`,
    `Cache: ${c.cache}. Network: ${c.network}. Slowed down: ${c.throttle === 'none' ? 'no' : describeThrottle(c.throttle)}. Device: ${c.deviceCores ?? '?'} cores.`,
    `Score: ${run.score ?? 'not scored'}/100${run.provisional ? ' (provisional, no interaction yet)' : ''}`,
  ];
}
