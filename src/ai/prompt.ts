import type { Finding, PerfRun } from '../shared/types';
import { gain } from '../ui/format';

/**
 * AI fix-prompt builder (PRD F12). Produces a structured, editable prompt the
 * user can paste into their own coding agent. Clipboard only — no API, no key,
 * nothing leaves the machine (R-A1). The exact text is previewable (R-A2).
 */
export function buildFixPrompt(run: PerfRun, finding: Finding): string {
  const isLocal = run.environment.build === 'development';
  const evidence = measuredEvidence(run, finding);
  const files = finding.affectedResources.map((r) => (isLocal ? toLocalPath(r) : r));

  const lines: string[] = [
    `You are optimising web performance. Fix the following issue and keep behaviour identical.`,
    ``,
    `ISSUE: ${finding.title}`,
    `SEVERITY: ${finding.severity} · EFFORT: ${finding.effort} · ESTIMATED GAIN: ${gain(finding)} (estimate, not a guarantee)`,
    `WHY IT MATTERS: ${finding.why}`,
    ``,
    `MEASURED EVIDENCE (real user session, not a lab audit):`,
    ...evidence.map((e) => `  - ${e}`),
  ];

  if (files.length > 0) {
    lines.push(``, isLocal ? `LIKELY FILES:` : `AFFECTED RESOURCES:`, ...files.map((f) => `  - ${f}`));
  }
  if (run.environment.framework) {
    lines.push(``, `STACK: ${run.environment.framework}`);
  }

  lines.push(
    ``,
    `CONSTRAINTS:`,
    `  - Do not change visual output or user-facing behaviour.`,
    `  - Prefer the smallest change that addresses the measured evidence above.`,
    `  - If a fix needs build/config changes, say exactly which file and setting.`,
    finding.docsUrl ? `\nREFERENCE: ${finding.docsUrl}` : ``,
  );
  return lines.filter((l) => l !== undefined).join('\n').trimEnd();
}

function measuredEvidence(run: PerfRun, finding: Finding): string[] {
  const out: string[] = [];
  const m = run.metrics;
  if (finding.id.includes('LCP') || finding.id === 'oversized-image' || finding.id === 'legacy-image-format') {
    if (m.LCP.value !== null) out.push(`LCP is ${m.LCP.value}s (${m.LCP.band}).`);
  }
  if (finding.id.includes('CLS') && m.CLS.value !== null) out.push(`CLS is ${m.CLS.value} (${m.CLS.band}).`);
  if ((finding.id.includes('INP')) && m.INP.value !== null) out.push(`INP is ${m.INP.value}ms (${m.INP.band}).`);
  if ((finding.id.includes('TBT') || finding.id === 'render-blocking') && m.TBT.value !== null) {
    out.push(`Total Blocking Time is ${m.TBT.value}ms (${m.TBT.band}).`);
  }
  if (finding.estimatedGain.kind === 'time-ms') {
    out.push(`Addressing this is estimated to save ~${finding.estimatedGain.value}ms.`);
  }
  if (out.length === 0) out.push(`PerfLens score is ${run.score ?? 'n/a'}/100 for this session.`);
  return out;
}

/** Map a same-origin resource URL to a plausible source path for local dev. */
function toLocalPath(url: string): string {
  try {
    const u = new URL(url);
    return `.${u.pathname}`;
  } catch {
    return url;
  }
}
