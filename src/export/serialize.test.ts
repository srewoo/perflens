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

  it('names the conditions, so a slowed-down run is never read as an ordinary one', () => {
    const slowed = buildRun(snap, { id: 'r3', timestamp: 1, throttle: '3g-6x', label: 'before fix' });
    const [header, row] = toCSV([slowed]).split('\n');
    expect(header).toContain('conditions,cache,network,runName');
    expect(row).toContain('"3G, CPU 6× slower"');
    expect(row).toContain('before fix');
    expect(toMarkdown(slowed)).toContain('**Slowed down:** 3G, CPU 6× slower');
    expect(toMarkdown(slowed)).toContain('**Run name:** before fix');
    expect(toMarkdown(run)).toContain('**Slowed down:** no');
  });

  it('does not let a run name act as a spreadsheet formula', () => {
    const named = buildRun(snap, { id: 'r4', timestamp: 1, label: '=HYPERLINK("http://x")' });
    expect(toCSV([named])).toContain(`"'=HYPERLINK(""http://x"")"`);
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

  it('says nothing was measured, and does not blame a dev build for it', () => {
    const empty = buildRun(
      { ...snap, lcp: null, fcp: null, cls: null, inp: null, tbt: null },
      { id: 'r5', timestamp: 1 },
    );
    expect(toMarkdown(empty)).toContain('nothing was measured');
  });
});
