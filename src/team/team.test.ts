import { beforeEach, describe, expect, it } from 'vitest';
import { buildRun } from '../scoring/build-run';
import type { PerfRun } from '../shared/types';
import { installChromeMock } from '../test/chrome-mock';
import { snapshot } from '../test/fixtures';
import { createBundle, parseBundle } from './bundle';
import { redactText, redactUrl } from './redact';
import { TEAM_BUDGET_BYTES, clearTeamRuns, getTeamRuns, importRuns } from './store';

const run = (id: string, url = 'https://acme.com/', timestamp = 1000): PerfRun =>
  buildRun(snapshot({ url }), { id, timestamp });
const bundle = (runs: PerfRun[]) => createBundle({ from: 'Priya', createdAt: 5, runs });
const roundTrip = (runs: PerfRun[]) => parseBundle(JSON.stringify(bundle(runs)));

describe('redactUrl', () => {
  it('removes credentials and fragments but keeps the page identifiable', () => {
    expect(redactUrl('https://u:p@acme.com/a?page=2&access_token=abc#x'))
      .toBe('https://acme.com/a?page=2&access_token=redacted');
    expect(redactUrl('https://acme.com/a?page=2')).toBe('https://acme.com/a?page=2');
    expect(redactUrl('script')).toBe('script');
  });
});

describe('redactText', () => {
  it('cleans a URL inside a longer message, and leaves other text alone', () => {
    expect(redactText('GET https://api.acme.com/me?token=abc failed (401)'))
      .toBe('GET https://api.acme.com/me?token=redacted failed (401)');
    expect(redactText('checkout is not defined')).toBe('checkout is not defined');
  });
});

describe('bundles', () => {
  it('survives a round trip and records who the runs came from', async () => {
    const { from, runs } = await roundTrip([run('a')]);
    expect(from).toBe('Priya');
    expect(runs[0]).toEqual({ ...run('a'), importedFrom: 'Priya' });
  });

  it('keeps the original author when a run is shared a second time', async () => {
    const [received] = (await roundTrip([run('a')])).runs;
    const again = await parseBundle(JSON.stringify(
      createBundle({ from: 'Sam', createdAt: 6, runs: [received as PerfRun] }),
    ));
    expect(again.runs[0]?.importedFrom).toBe('Priya');
  });

  it('never writes a credential into the file', () => {
    const text = JSON.stringify(bundle([run('a', 'https://acme.com/?session_id=s3cret')]));
    expect(text).not.toContain('s3cret');
  });

  it('rejects files that are not bundles, naming the field at fault', async () => {
    await expect(parseBundle('nope')).rejects.toThrow('not valid JSON');
    await expect(parseBundle('{"format":"other"}')).rejects.toThrow(/format/);
    // The renderer puts these words into class names, so free text must not get in.
    const hostile = { ...run('a'), grade: '"><img src=x onerror=alert(1)>' };
    await expect(parseBundle(JSON.stringify({ ...bundle([]), runs: [hostile] })))
      .rejects.toThrow(/runs\[0\]\.grade/);
    const script = { ...run('a'), url: 'javascript:alert(1)' };
    await expect(parseBundle(JSON.stringify({ ...bundle([]), runs: [script] }))).rejects.toThrow(/url/);
  });
});

describe('received runs', () => {
  beforeEach(() => { installChromeMock(snapshot()); });

  it('are found by page, ignore repeats, and can be removed', async () => {
    const shared = await roundTrip([run('a'), run('b', 'https://acme.com/other')]);
    expect(await importRuns(shared)).toEqual({ added: 2, dropped: 0 });
    expect(await importRuns(shared)).toEqual({ added: 0, dropped: 0 });
    expect((await getTeamRuns('https://acme.com/#top')).map((r) => r.id)).toEqual(['a']);
    await clearTeamRuns('https://acme.com/');
    expect(await getTeamRuns('https://acme.com/')).toEqual([]);
    expect(await getTeamRuns('https://acme.com/other')).toHaveLength(1);
  });

  it('are found from the page they describe, even though its credentials were blanked', async () => {
    const live = 'https://acme.com/report?id=7&token=s3cret';
    await importRuns(await roundTrip([run('a', live)]));
    expect(await getTeamRuns(live)).toHaveLength(1);
    expect(await getTeamRuns('https://acme.com/report?id=8&token=s3cret')).toHaveLength(0);
  });

  it('drop the oldest first when they would not fit in storage', async () => {
    const size = JSON.stringify(run('x')).length;
    const many = Array.from({ length: Math.ceil(TEAM_BUDGET_BYTES / size) + 20 },
      (_, i) => run(`r${i}`, 'https://acme.com/', i + 1));
    const { dropped } = await importRuns({ ...bundle([]), runs: many });
    expect(dropped).toBeGreaterThan(0);
    const kept = await getTeamRuns('https://acme.com/');
    expect(kept[0]?.id).toBe(`r${many.length - 1}`);
    expect(kept.some((r) => r.id === 'r0')).toBe(false);
  });
});
