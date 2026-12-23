/** Turns raw protocol coverage into "how much of each file never ran". Pure. */

export interface CoverageRange {
  readonly startOffset: number;
  readonly endOffset: number;
  readonly count: number;
}

export interface FileCoverage {
  readonly url: string;
  readonly kind: 'js' | 'css';
  readonly totalBytes: number;
  readonly unusedBytes: number;
}

export interface CoverageSummary {
  readonly files: readonly FileCoverage[];
  readonly totalBytes: number;
  readonly unusedBytes: number;
  /** The browser refused script coverage, so only CSS is counted here. */
  readonly cssOnly?: boolean;
}

/** Files kept in a stored summary, largest waste first. */
const MAX_FILES = 25;

/**
 * Characters of a script that never executed.
 *
 * V8 reports nested blocks: a range's count applies except where a range inside it
 * says otherwise. Sorting outer-first and painting each range over the last gives
 * every character the count of its innermost range.
 */
export function unusedInRanges(ranges: readonly CoverageRange[], length: number): number {
  const ordered = [...ranges].sort(
    (a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset,
  );
  const points = [...new Set([0, length, ...ordered.flatMap((r) => [r.startOffset, r.endOffset])])]
    .filter((p) => p >= 0 && p <= length)
    .sort((a, b) => a - b);

  let unused = 0;
  let next = 0;
  const open: CoverageRange[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const at = points[i] as number;
    while (open.length > 0 && (open[open.length - 1] as CoverageRange).endOffset <= at) open.pop();
    while (next < ordered.length && (ordered[next] as CoverageRange).startOffset <= at) {
      const range = ordered[next++] as CoverageRange;
      if (range.endOffset > at) open.push(range);
    }
    // Text outside every range has no evidence of having run.
    if ((open[open.length - 1]?.count ?? 0) === 0) unused += (points[i + 1] as number) - at;
  }
  return unused;
}

export function summarizeCoverage(files: readonly FileCoverage[]): CoverageSummary {
  const merged = new Map<string, FileCoverage>();
  for (const f of files) {
    if (!/^https?:/.test(f.url) || f.totalBytes === 0) continue;
    const key = `${f.kind} ${f.url}`;
    const seen = merged.get(key);
    // Inline scripts share the document's URL, so their sizes add up.
    merged.set(key, seen
      ? { ...f, totalBytes: seen.totalBytes + f.totalBytes, unusedBytes: seen.unusedBytes + f.unusedBytes }
      : f);
  }
  const all = [...merged.values()].sort((a, b) => b.unusedBytes - a.unusedBytes);
  return {
    files: all.slice(0, MAX_FILES),
    totalBytes: all.reduce((s, f) => s + f.totalBytes, 0),
    unusedBytes: all.reduce((s, f) => s + f.unusedBytes, 0),
  };
}
