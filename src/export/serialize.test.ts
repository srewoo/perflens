import { describe, it, expect } from 'vitest';
import { toJSON, toCSV, toMarkdown } from './serialize';
import { buildRun } from '../scoring/build-run';
import { SCHEMA_VERSION } from '../shared/types';
import { head, snapshot } from '../test/fixtures';

const snap = snapshot({
  url: 'https://shop.acme.com/checkout', title: 'Checkout · Acme', origin: 'https://shop.acme.com',
  lcp: 3.9, fcp: 1.6, cls: 0.04, inp: 184, ttfb: 420, tbt: 340,
  headSignals: head({ imageCount: 2 }),
});
const run = buildRun(snap, { id: 'r1', timestamp: 1_700_000_000_000 });

describe('toJSON', () => {
  it('round-trips and carries the schema version', () => {
    const parsed = JSON.parse(toJSON(run));
    expect(parsed.schemaVersion).toBe(SCHEMA_VERSION);
    expect(parsed.url).toBe(snap.url);
  });
});

describe('toCSV', () => {
  it('emits a header plus one row per run with metric columns', () => {
    const csv = toCSV([run]);
    const [header, row] = csv.split('\n');
    expect(header).toContain('LCP_s');
    expect(header).toContain('score');
    expect(row?.split(',')[6]).toBe('3.9'); // LCP_s column
  });

  it('quotes cells containing commas', () => {
    const weird = buildRun({ ...snap, url: 'https://x.com/a,b' }, { id: 'r2', timestamp: 1 });
    expect(toCSV([weird])).toContain('"https://x.com/a,b"');
  });
});

describe('toMarkdown', () => {
  it('produces a pasteable brief with score, context, and categories', () => {
    const md = toMarkdown(run);
    expect(md).toContain('PerfLens Score');
    expect(md).toContain('Cache: unknown');
    expect(md).toContain('| Category | Score | Confidence |');
    expect(md).not.toMatch(/lighthouse/i); // R-M3
  });
});
