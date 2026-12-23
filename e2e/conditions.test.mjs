import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { act, openReading, see, shoot } from './browser.mjs';
import { startSite } from './site.mjs';

const choose = (popup, name, value) => popup.locator(`[name="${name}"][value="${value}"]`).check();

/** Whether PerfLens still holds the tab. Commands fail once it has detached. */
const attached = (s) => s.browser.worker.evaluate(async (url) => {
  const tab = (await chrome.tabs.query({})).find((t) => t.url === url);
  try { await chrome.debugger.sendCommand({ tabId: tab.id }, 'Runtime.enable'); return true; } catch { return false; }
}, s.page.url());

describe('changing the conditions a page is measured under', () => {
  let site, s;
  before(async () => { site = await startSite(); s = await openReading(site); });
  after(async () => { await s?.browser.close(); site.close(); });

  it('measures code that never ran', async () => {
    await act(s.popup, 'diagnostics');
    await act(s.popup, 'coverage');
    await s.popup.getByText('did not run').waitFor({ timeout: 20_000 });
    // The stylesheet is 45 bytes. The copy from before the reload must not be added to it.
    const report = await s.popup.locator('#app').innerText();
    assert.match(report, /main\.css/);
    if (/CSS only/.test(report)) assert.match(report, /of 45\s?B/);
    await shoot(s.popup, 'coverage');
    await act(s.popup, 'back');
    assert.equal(await attached(s), false);
  });

  it('really slows the machine and the network, then gives the tab back', async () => {
    const timing = () => s.page.evaluate(() => {
      const [nav] = performance.getEntriesByType('navigation');
      const block = performance.getEntriesByName(new URL('/main.css', location.href).href)[0];
      return { ttfb: nav.responseStart - nav.requestStart, css: block.duration };
    });
    const before = await timing();
    await act(s.popup, 'cold');
    await choose(s.popup, 'machine', '2');
    await choose(s.popup, 'network', 'slow-4g');
    await shoot(s.popup, 'cold-slowed');
    await act(s.popup, 'cold-start');
    await s.page.bringToFront();
    await s.popup.getByText('throttled').first().waitFor({ timeout: 25_000 });
    const during = await timing();
    assert.ok(during.css > before.css + 400, `stylesheet took ${during.css} ms, ${before.css} ms before`);
    await s.page.waitForTimeout(3500); // the settle delay, after which throttling must be gone
    assert.equal(await attached(s), false);
    assert.deepEqual(s.errors, []);
  });

  it('saves nothing when the slowdown is cancelled part-way', async () => {
    const stored = () => s.browser.worker.evaluate(async () =>
      Object.entries(await chrome.storage.local.get(null))
        .filter(([key]) => key.startsWith('perflens:runs:')).flatMap(([, runs]) => runs).length);
    const before = await stored();
    await act(s.popup, 'cold');
    await choose(s.popup, 'machine', '6');
    await choose(s.popup, 'network', '3g');
    await act(s.popup, 'cold-start');
    await s.page.bringToFront();
    await s.page.waitForTimeout(700); // mid-load: 3G delays every request by 2 seconds
    // Stands in for Cancel on Chrome's debugging bar, which automation cannot press.
    await s.browser.worker.evaluate(async (url) => {
      const tab = (await chrome.tabs.query({})).find((t) => t.url === url);
      await chrome.debugger.detach({ tabId: tab.id });
    }, s.page.url());
    await s.popup.getByText('switched off before the page finished').waitFor({ timeout: 20_000 });
    await s.page.waitForTimeout(4000);
    assert.equal(await stored(), before);
    await act(s.popup, 'back');
  });

  it('says a page without a service worker does not open offline, and restores it', async () => {
    await act(s.popup, 'cold');
    await choose(s.popup, 'network', 'offline');
    await shoot(s.popup, 'cold-offline');
    await act(s.popup, 'cold-start');
    await s.popup.getByText('does not open offline').waitFor({ timeout: 20_000 });
    await shoot(s.popup, 'offline-fails');
    await s.page.locator('h1', { hasText: 'Shop' }).waitFor({ timeout: 6000 });
    assert.equal(await attached(s), false);
  });
});

describe('a page with a service worker', () => {
  let site, s;
  before(async () => { site = await startSite(); s = await openReading(site, { path: '/app/' }); });
  after(async () => { await s?.browser.close(); site.close(); });

  it('opens offline, and the request its worker passes on is listed as failed', async () => {
    await s.page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    await act(s.popup, 'cold');
    await choose(s.popup, 'network', 'offline');
    await act(s.popup, 'cold-start');
    await see(s.popup, 'Checking without a network');
    await s.popup.getByText('opens offline').waitFor({ timeout: 20_000 });
    await see(s.popup, 'live.json');
    await see(s.popup, 'service worker answered');
    await shoot(s.popup, 'offline-works');
    assert.equal(await s.page.evaluate(async () => (await fetch('/app/live.json')).ok), true);
  });
});
