import type { CategoryScore, PerfRun } from '../shared/types';
import { gain } from '../ui/format';
import { describeThrottle } from '../shared/throttle';

/**
 * Pure export serialisers (PRD F10). JSON is schema-versioned so downstream
 * tooling can depend on it; the Markdown brief is designed to paste straight
 * into a Jira comment or MR description. No Lighthouse branding anywhere (R-M3).
 */

export function toJSON(run: PerfRun): string {
  return JSON.stringify(run, null, 2);
}

/** Flat metrics-per-run table for spreadsheet trend analysis. */
export function toCSV(runs: readonly PerfRun[]): string {
  const header = [
    'timestamp', 'url', 'runType', 'navType', 'provisional',
    'score', 'LCP_s', 'INP_ms', 'CLS', 'TBT_ms', 'FCP_s', 'TTFB_ms',
    'accessibility', 'bestPractices', 'seo', 'conditions', 'cache', 'network', 'runName',
  ];
  const rows = runs.map((r) =>
    [
      new Date(r.timestamp).toISOString(),
      r.url,
      r.runType,
      r.navType,
      String(r.provisional),
      numOrBlank(r.score),
      metric(r, 'LCP'), metric(r, 'INP'), metric(r, 'CLS'),
      metric(r, 'TBT'), metric(r, 'FCP'), metric(r, 'TTFB'),
      cat(r, 'accessibility'), cat(r, 'best-practices'), cat(r, 'seo'),
      describeThrottle(r.context.throttle), r.context.cache, r.context.network, r.label ?? '',
    ]
      .map(csvCell)
      .join(','),
  );
  return [header.join(','), ...rows].join('\n');
}

/** Markdown evidence brief — the QA engineer's copy-into-the-ticket artifact. */
export function toMarkdown(run: PerfRun): string {
  const c = run.context;
  const scoreLine =
    run.score === null
      ? `**Score:** — (${run.environment.build === 'development' ? 'dev build, not meaningful' : 'nothing was measured'})`
      : `**PerfLens Score: ${run.score}/100** (${verdict(run)})${run.provisional ? ' · _provisional_' : ''}`;

  const context = `\`Cache: ${c.cache} · Network: ${c.network} · Device: ${
    c.deviceCores ? `${c.deviceCores}-core/${c.deviceMemoryGb ?? '?'}GB` : 'unknown'
  } · Build: ${c.build}\``;

  const categories = run.categories
    .map((x) => `| ${label(x)} | ${x.score === null ? '—' : x.score} | ${x.confidence} |`)
    .join('\n');

  const findings =
    run.findings.length === 0
      ? '_No significant issues found._'
      : run.findings
          .slice(0, 5)
          .map(
            (f) =>
              `- **${f.title}** — ${gain(f)} _(estimate)_, ${f.effort} effort${
                f.affectedResources[0] ? ` · \`${f.affectedResources[0]}\`` : ''
              }`,
          )
          .join('\n');

  return `## PerfLens report — ${run.title || run.url}

${scoreLine}

- **URL:** ${run.url}
- **When:** ${new Date(run.timestamp).toISOString()}
- **Conditions:** ${context}
- **Slowed down:** ${run.context.throttle === 'none' ? 'no' : describeThrottle(run.context.throttle)}${run.label ? `\n- **Run name:** ${run.label}` : ''}

> _Real-session measurement, not a lab audit. Conditions above affect the numbers._

### Category scores
| Category | Score | Confidence |
|---|---|---|
${categories}

### Top findings (ranked by impact ÷ effort)
${findings}

${run.rootCause ? `> ${run.rootCause}` : ''}
`;
}

function verdict(run: PerfRun): string {
  return run.grade === 'good' ? 'healthy' : run.grade === 'average' ? 'needs attention' : 'slow';
}
function label(c: CategoryScore): string {
  return { performance: 'Performance', accessibility: 'Accessibility', 'best-practices': 'Best Practices', seo: 'SEO (basic)' }[c.category];
}
function metric(run: PerfRun, id: keyof PerfRun['metrics']): string {
  return numOrBlank(run.metrics[id].value);
}
function cat(run: PerfRun, category: CategoryScore['category']): string {
  return numOrBlank(run.categories.find((c) => c.category === category)?.score ?? null);
}
function numOrBlank(n: number | null | undefined): string {
  return n === null || n === undefined ? '' : String(n);
}
function csvCell(s: string): string {
  // A page or a teammate can choose this text, and a spreadsheet would run it as a formula.
  const safe = /^[=+@\t\r-]/.test(s) && Number.isNaN(Number(s)) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
