import { describe, expect, it } from 'vitest';
import { startCoverage, type ProtocolClient } from './collect';
import { summarizeCoverage, unusedInRanges } from './compute';

describe('unusedInRanges', () => {
  it('gives each character the count of its innermost range', () => {
    // Whole script ran, a function inside it did not, a block inside that did.
    expect(unusedInRanges([
      { startOffset: 0, endOffset: 100, count: 1 },
      { startOffset: 20, endOffset: 60, count: 0 },
      { startOffset: 30, endOffset: 40, count: 1 },
    ], 100)).toBe(30);
  });

  it('counts text outside every range as unused', () => {
    expect(unusedInRanges([{ startOffset: 10, endOffset: 20, count: 1 }], 50)).toBe(40);
    expect(unusedInRanges([], 50)).toBe(50);
  });
});

describe('summarizeCoverage', () => {
  it('adds up files sharing a URL, drops non-web sources and leads with the most waste', () => {
    const summary = summarizeCoverage([
      { url: 'https://a.com/', kind: 'js', totalBytes: 10, unusedBytes: 1 },
      { url: 'https://a.com/', kind: 'js', totalBytes: 30, unusedBytes: 2 },
      { url: 'https://a.com/big.css', kind: 'css', totalBytes: 100, unusedBytes: 90 },
      { url: 'chrome-extension://x/collector.js', kind: 'js', totalBytes: 999, unusedBytes: 999 },
    ]);
    expect(summary.files.map((f) => [f.url, f.unusedBytes])).toEqual([
      ['https://a.com/big.css', 90], ['https://a.com/', 3],
    ]);
    expect(summary).toMatchObject({ totalBytes: 140, unusedBytes: 93 });
  });
});

describe('startCoverage', () => {
  it('starts recording before returning and reads both kinds at the end', async () => {
    const sent: string[] = [];
    const listeners = new Map<string, (params: unknown) => void>();
    const client: ProtocolClient = {
      on: (method, fn) => { listeners.set(method, fn); },
      send: async (method) => {
        sent.push(method);
        if (method === 'Profiler.takePreciseCoverage') {
          return { result: [{
            url: 'https://a.com/app.js',
            functions: [
              { ranges: [{ startOffset: 0, endOffset: 200, count: 1 }] },
              { ranges: [{ startOffset: 50, endOffset: 150, count: 0 }] },
            ],
          }] };
        }
        if (method === 'CSS.stopRuleUsageTracking') {
          return { ruleUsage: [{ styleSheetId: 's1', startOffset: 0, endOffset: 25, used: true }] };
        }
        return {};
      },
    };
    const session = await startCoverage(client);
    const sheetAdded = (header: object): void => listeners.get('CSS.styleSheetAdded')?.({ header });
    // The page on screen has the same stylesheet, which must not be counted as well.
    sheetAdded({ styleSheetId: 'old', sourceURL: 'https://a.com/app.css', length: 100 });
    listeners.get('Page.frameNavigated')?.({ frame: { id: 'main' } });
    expect(sent).toContain('Profiler.startPreciseCoverage');
    expect(sent).toContain('CSS.startRuleUsageTracking');
    sheetAdded({ styleSheetId: 's1', sourceURL: 'https://a.com/app.css', length: 100 });
    listeners.get('Page.frameNavigated')?.({ frame: { id: 'ad', parentId: 'main' } });

    expect((await session.finish()).files).toEqual([
      { url: 'https://a.com/app.js', kind: 'js', totalBytes: 200, unusedBytes: 100 },
      { url: 'https://a.com/app.css', kind: 'css', totalBytes: 100, unusedBytes: 75 },
    ]);
  });

  it('still measures CSS where the browser keeps script coverage from extensions', async () => {
    const session = await startCoverage({
      on: () => undefined,
      send: async (method) => {
        if (method.startsWith('Profiler.')) throw new Error("'Profiler.enable' wasn't found");
        return { ruleUsage: [] };
      },
    });
    expect(await session.finish()).toEqual({ files: [], totalBytes: 0, unusedBytes: 0, cssOnly: true });
  });
});
