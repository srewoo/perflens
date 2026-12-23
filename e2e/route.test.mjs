import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { openReading, see, shoot, textOf } from './browser.mjs';
import { startSite } from './site.mjs';

describe('a client-side route change', () => {
  let site, s;
  before(async () => { site = await startSite(); s = await openReading(site); });
  after(async () => { await s?.browser.close(); site.close(); });

  it('gets its own LCP when a click caused it', async () => {
    await s.page.bringToFront();
    await s.page.click('#go');
    await see(s.page, 'Blue kettle');
    await s.page.waitForTimeout(600);
    await s.popup.bringToFront();
    await see(s.popup, 'Product 1');
    await shoot(s.popup, 'route');
    const body = await textOf(s.popup);
    assert.match(body, /soft-nav/i);
    assert.match(body, /LCP\s+(good|needs work|poor)/i);
  });
});
