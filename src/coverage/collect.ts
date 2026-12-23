import {
  summarizeCoverage, unusedInRanges, type CoverageRange, type CoverageSummary, type FileCoverage,
} from './compute';

/**
 * Code coverage over the DevTools Protocol. The transport is injected, so
 * tests can stand in for `chrome.debugger`.
 */
export interface ProtocolClient {
  readonly send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  readonly on: (method: string, listener: (params: unknown) => void) => void;
}

interface ScriptCoverage {
  readonly url: string;
  readonly functions: readonly { readonly ranges: readonly CoverageRange[] }[];
}
interface StyleSheetHeader {
  readonly styleSheetId: string;
  readonly sourceURL: string;
  readonly length: number;
}
interface RuleUsage {
  readonly styleSheetId: string;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly used: boolean;
}

export interface CoverageSession {
  readonly finish: () => Promise<CoverageSummary>;
}

/** Begin recording. Load the page after this resolves, then call `finish`. */
export async function startCoverage(client: ProtocolClient): Promise<CoverageSession> {
  const sheets = new Map<string, StyleSheetHeader>();
  client.on('CSS.styleSheetAdded', (params) => {
    const { header } = params as { header: StyleSheetHeader };
    sheets.set(header.styleSheetId, header);
  });
  // Chrome never reports the old page's sheets as removed, and would count each one a
  // second time, wholly unused, beside the copy the reload brings.
  client.on('Page.frameNavigated', (params) => {
    if (!(params as { frame: { parentId?: string } }).frame.parentId) sheets.clear();
  });
  const scripts = await startScripts(client);
  await client.send('Page.enable');
  await client.send('DOM.enable');
  await client.send('CSS.enable');
  await client.send('CSS.startRuleUsageTracking');

  return {
    finish: async () => {
      const js = scripts ? await takeScripts(client) : [];
      const css = await client.send('CSS.stopRuleUsageTracking') as {
        ruleUsage: readonly RuleUsage[];
      };
      const summary = summarizeCoverage([...js.map(scriptFile), ...sheetFiles(sheets, css.ruleUsage)]);
      return scripts ? summary : { ...summary, cssOnly: true };
    },
  };
}

/**
 * Chrome 159 took the Profiler domain away from extensions (V8 wires it only for trusted
 * clients). CSS coverage still works, so a refusal here is not a failure.
 */
async function startScripts(client: ProtocolClient): Promise<boolean> {
  try {
    await client.send('Profiler.enable');
  } catch {
    return false;
  }
  await client.send('Profiler.startPreciseCoverage', { callCount: false, detailed: true });
  return true;
}

async function takeScripts(client: ProtocolClient): Promise<readonly ScriptCoverage[]> {
  const { result } = await client.send('Profiler.takePreciseCoverage') as {
    result: readonly ScriptCoverage[];
  };
  await client.send('Profiler.stopPreciseCoverage');
  return result;
}

function scriptFile(script: ScriptCoverage): FileCoverage {
  const ranges = script.functions.flatMap((f) => f.ranges);
  // The outermost range is the whole script, so its end is the script's length.
  const length = ranges.reduce((max, r) => Math.max(max, r.endOffset), 0);
  return {
    url: script.url, kind: 'js', totalBytes: length, unusedBytes: unusedInRanges(ranges, length),
  };
}

function sheetFiles(
  sheets: ReadonlyMap<string, StyleSheetHeader>, usage: readonly RuleUsage[],
): FileCoverage[] {
  return [...sheets.values()].map((sheet) => {
    const ranges = usage
      .filter((u) => u.styleSheetId === sheet.styleSheetId && u.used)
      .map((u) => ({ startOffset: u.startOffset, endOffset: u.endOffset, count: 1 }));
    return {
      url: sheet.sourceURL, kind: 'css', totalBytes: sheet.length,
      unusedBytes: unusedInRanges(ranges, sheet.length),
    };
  });
}
