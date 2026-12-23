import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { act, openReading, see, shoot, textOf } from './browser.mjs';
import { startSite } from './site.mjs';

const stored = (s) => s.browser.worker.evaluate(async () =>
  Object.entries(await chrome.storage.local.get(null))
    .filter(([key]) => key.startsWith('perflens:runs:')).flatMap(([, runs]) => runs)
    .map((r) => ({ type: r.runType, label: r.label, phone: r.context.phone === true, inp: r.metrics.INP.value })));
const attached = (s) => s.browser.worker.evaluate(async (url) => {
  const tab = (await chrome.tabs.query({})).find((t) => t.url === url);
  try { await chrome.debugger.sendCommand({ tabId: tab.id }, 'Target.getTargetInfo'); return true; } catch { return false; }
}, s.page.url());
const phoneLike = (s) => s.page.evaluate(() => navigator.userAgent.includes('Mobile') && navigator.maxTouchPoints > 0);

describe('proving a fix in the real page', () => {
  let site, s;
  before(async () => {
    site = await startSite(); s = await openReading(site);
    // localhost is a development build, so there are no findings until a score is forced.
    await act(s.popup, 'force-score');
    await s.popup.locator('.gauge').waitFor();
  });
  after(async () => { await s?.browser.close(); site.close(); });

  it('measures the page with and without a file, then puts the page back', async () => {
    await act(s.popup, 'try-without');
    await s.popup.getByText('Measured without it').waitFor({ timeout: 50_000 });
    await shoot(s.popup, 'experiment');
    const report = await textOf(s.popup);
    assert.match(report, /AS IT IS\s+WITHOUT/i);
    assert.match(report, /LCP\s+[\d.]+s\s+[\d.]+s\s+(better|worse|no real change)/);
    assert.equal(await attached(s), false);
    // The image that was refused during the experiment is back.
    await s.page.waitForFunction(() => document.getElementById('hero')?.naturalWidth > 0);
    assert.deepEqual((await stored(s)).filter((r) => r.type === 'cold'), []);
    await act(s.popup, 'back');
  });

  it('runs a Cold Run three times and reports the median', async () => {
    await act(s.popup, 'cold');
    await s.popup.locator('[name="runs"][value="3"]').check();
    await s.popup.fill('#run-label', 'x3');
    await shoot(s.popup, 'cold-choices');
    await act(s.popup, 'cold-start');
    await s.popup.getByText('3 Cold Runs').waitFor({ timeout: 50_000 });
    await shoot(s.popup, 'repeat');
    assert.match(await textOf(s.popup), /MEDIAN\s+LOWEST\s+HIGHEST/i);
    assert.equal((await stored(s)).filter((r) => r.type === 'cold' && r.label === 'x3').length, 3);
    await act(s.popup, 'back');
  });

  it('keeps the page slowed and phone-like while I try it, and measures my click there', async () => {
    await act(s.popup, 'cold');
    await s.popup.locator('[name="machine"][value="2"]').check();
    await s.popup.locator('[name="phone"]').check();
    await s.popup.locator('[name="keep"]').check();
    await act(s.popup, 'cold-start');
    await s.popup.getByText('Try the page').waitFor({ timeout: 30_000 });
    await shoot(s.popup, 'interact');
    await s.page.bringToFront();
    assert.equal(await phoneLike(s), true);
    assert.equal(await attached(s), true);
    await s.page.locator('#slow').click(); // its handler waits 120 ms by the clock
    await s.page.waitForTimeout(800);
    await s.popup.bringToFront();
    await act(s.popup, 'cold-done');
    await s.popup.locator('.gauge').waitFor(); // back on the reading, so the run has ended
    await see(s.popup, 'CPU 2× slower, phone screen');
    assert.equal(await attached(s), false);
    assert.equal(await phoneLike(s), false);
    const run = (await stored(s)).find((r) => r.phone);
    // The click made while slowed is on the saved run, which a normal Cold Run never has.
    assert.ok(run && run.inp >= 100, `INP under the slowdown was ${run?.inp}`);
  });

  it('checks on a finding after its prompt was copied', async () => {
    await act(s.popup, 'ai-fix');
    await act(s.popup, 'ai-save');
    await act(s.popup, 'back');
    await see(s.popup, 'Fix check');
    await see(s.popup, 'still there');
    await shoot(s.popup, 'fix-check');
    assert.deepEqual(s.errors, []);
  });
});

describe('a journey through a site', () => {
  let site, s;
  before(async () => { site = await startSite(); s = await openReading(site); });
  after(async () => { await s?.browser.close(); site.close(); });

  it('gives each page and route change its own numbers', async () => {
    await act(s.popup, 'journey');
    await act(s.popup, 'journey-start');
    await see(s.popup, 'Recording');
    await s.page.bringToFront();
    await s.page.locator('#go').click();
    await s.page.waitForTimeout(2500);
    await s.popup.bringToFront();
    await act(s.popup, 'journey-stop');
    await see(s.popup, 'Slowest step');
    await shoot(s.popup, 'journey');
    const report = await textOf(s.popup);
    assert.match(report, /1\. \/ load/);
    assert.match(report, /2\. \/product\/1 route/);
    assert.deepEqual(s.errors, []);
  });
});
