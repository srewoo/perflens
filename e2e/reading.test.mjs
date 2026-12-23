import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { act, openReading, see, shoot, textOf } from './browser.mjs';
import { startSite } from './site.mjs';

describe('a reading', () => {
  let site, s;
  before(async () => { site = await startSite(); s = await openReading(site); });
  after(async () => { await s?.browser.close(); site.close(); });

  it('names the LCP element and does not claim to have joined late', async () => {
    await shoot(s.popup, 'popup');
    const body = await textOf(s.popup);
    assert.match(body, /hero/i);
    assert.doesNotMatch(body, /joined this page after it loaded/);
  });

  it('counts a quick click as an interaction', async () => {
    await see(s.popup, 'no interaction yet');
    await s.page.bringToFront();
    await s.page.locator('h1').click(); // nothing listens, so this takes a few milliseconds
    await s.popup.bringToFront();
    await s.popup.getByText('no interaction yet').first().waitFor({ state: 'detached' });
  });

  it('shows the uncaught error and measures the cross-origin iframe', async () => {
    await act(s.popup, 'diagnostics');
    await shoot(s.popup, 'diagnostics');
    await see(s.popup, 'checkout is not defined');
    await act(s.popup, 'frames');
    await see(s.popup, '127.0.0.1');
    await shoot(s.popup, 'diagnostics');
  });

  it('is held to a budget', async () => {
    await act(s.popup, 'back');
    await act(s.popup, 'budget');
    await s.popup.fill('#budget-requests', '1');
    await act(s.popup, 'budget-save');
    await see(s.popup, 'Budget saved');
    await shoot(s.popup, 'budget');
    await act(s.popup, 'back');
    await see(s.popup, 'Over budget on 1 of 1');
  });

  it('logs no errors of its own', () => assert.deepEqual(s.errors, []));
});
