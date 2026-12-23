import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { act, openReading, see, shoot } from './browser.mjs';
import { startSite } from './site.mjs';

describe('a Cold Run', () => {
  let site, s;
  before(async () => { site = await startSite(); s = await openReading(site); });
  after(async () => { await s?.browser.close(); site.close(); });

  it('is stored under the build it was named after', async () => {
    await act(s.popup, 'cold');
    await s.popup.fill('#run-label', 'v-test');
    await shoot(s.popup, 'cold');
    await act(s.popup, 'cold-start');
    await s.page.bringToFront();
    await s.page.waitForTimeout(4000);
    await s.popup.bringToFront();
    // localhost is a development build, so there is no score to store until one is forced.
    await act(s.popup, 'force-score');
    await s.popup.locator('.gauge').waitFor();
    await act(s.popup, 'history');
    await see(s.popup, 'v-test');
    await see(s.popup, 'Cold Run');
    await shoot(s.popup, 'history');
    // Every surface re-reads once a second, and none of those readings is another run.
    await act(s.popup, 'back');
    await s.popup.waitForTimeout(2500);
    const stored = await s.browser.worker.evaluate(async () =>
      Object.entries(await chrome.storage.local.get(null))
        .filter(([key]) => key.startsWith('perflens:runs:'))
        .flatMap(([, runs]) => runs.map((r) => [r.runType, r.label])));
    assert.deepEqual(stored, [['cold', 'v-test']]);
    await act(s.popup, 'history');
    assert.deepEqual(s.errors, []);
  });

  it('can be handed to someone else as a file', async () => {
    await act(s.popup, 'share');
    await s.popup.fill('#share-from', 'Priya');
    const saving = s.popup.waitForEvent('download');
    await act(s.popup, 'share-save');
    const file = await (await saving).path();
    await act(s.popup, 'history');
    await s.popup.setInputFiles('#team-file', { name: 'runs.json', mimeType: 'application/json', buffer: readFileSync(file) });
    await see(s.popup, '1 new run(s) added');
    await see(s.popup, 'Priya');
    await shoot(s.popup, 'team');
    assert.deepEqual(s.errors, []);
  });
});
