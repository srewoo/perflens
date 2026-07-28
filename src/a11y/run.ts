import type { A11yResult, A11yViolation, AxeImpact } from './score';

/**
 * Runs the axe-core accessibility scan on demand (PRD F5, R-M6). Never
 * automatic: the caller triggers it from a user gesture, only after `load`.
 * axe (~570KB) is injected lazily so it never touches the passive collector.
 * Any run that executes this is tagged `a11y-scanned` and excluded from INP
 * regression comparison, because the scan itself perturbs the main thread.
 */
export async function runA11yScan(tabId: number): Promise<A11yResult> {
  // 1. Inject the vendored axe UMD build into the page's isolated world.
  await chrome.scripting.executeScript({ target: { tabId }, files: ['axe.min.js'] });

  // 2. Run it and return a slim, serialisable result.
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId },
    func: axeRunner,
  });

  return (injection?.result as A11yResult | undefined) ?? { violations: [], passNodeCount: 0 };
}

/** Executed in the page context; must be self-contained (no closure imports). */
function axeRunner(): Promise<{
  violations: A11yViolation[];
  passNodeCount: number;
}> {
  const empty = { violations: [] as A11yViolation[], passNodeCount: 0 };
  try {
    const w = window as unknown as { axe?: { run: (ctx: Document, opts: unknown) => Promise<AxeRunResult> } };
    const axe = w.axe;
    if (!axe) return Promise.resolve(empty);

    // `preload: false` stops axe from fetching cross-origin stylesheets/media,
    // which fails on many apps ("Couldn't load preload assets: ProgressEvent")
    // and needlessly perturbs the page. `performanceTimer: false` avoids extra
    // marks.
    //
    // `resultTypes` is deliberately NOT set: it caps the node list of every
    // other result type at one node, which would silently collapse
    // `passNodeCount` — the denominator the accessibility score normalises
    // against (a11y/score.ts) — and make every page look far worse than it is.
    return axe
      .run(document, {
        reporter: 'v2',
        preload: false,
        performanceTimer: false,
      })
      .then((r) => {
        const violations: A11yViolation[] = r.violations.map((v) => ({
          id: v.id,
          impact: (v.impact ?? 'minor') as AxeImpact,
          help: v.help,
          helpUrl: v.helpUrl,
          nodeCount: v.nodes.length,
          targets: v.nodes.flatMap((n) => n.target).slice(0, 20),
        }));
        const passNodeCount = r.passes.reduce((sum, p) => sum + p.nodes.length, 0);
        return { violations, passNodeCount };
      })
      .catch(() => empty);
  } catch {
    return Promise.resolve(empty);
  }
}

interface AxeRunResult {
  violations: AxeRule[];
  passes: AxeRule[];
}
interface AxeRule {
  id: string;
  impact: string | null;
  help: string;
  helpUrl: string;
  nodes: { target: string[] }[];
}
