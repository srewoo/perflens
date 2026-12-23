import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { launch, see, shoot } from './browser.mjs';
import { startSite } from './site.mjs';

describe('as installed, with no access granted', () => {
  let site, browser;
  before(async () => { [site, browser] = await Promise.all([startSite(), launch()]); });
  after(async () => { await browser.close(); site.close(); });

  it('holds no host access, and warns at install only about what the debugger needs', async () => {
    const { origins, warnings } = await browser.worker.evaluate(async () => ({
      origins: (await chrome.permissions.getAll()).origins,
      warnings: await chrome.management.getPermissionWarningsByManifest(
        JSON.stringify(chrome.runtime.getManifest())),
    }));
    assert.deepEqual(origins, []);
    // Chrome's wording for `debugger`. Adding a permission that says more must be deliberate.
    // Edge spells it "back end".
    assert.deepEqual(warnings.map((w) => w.replace('back end', 'backend')), [
      'Access the page debugger backend', 'Read and change all your data on all websites',
    ]);
  });

  it('runs nothing on pages and asks before reading one', async () => {
    const page = await browser.context.newPage();
    await page.goto(site.url);
    const { popup, errors } = await browser.openPopup(await browser.tabIdOf(page), site.url);
    await see(popup, "can't read this page yet");
    await shoot(popup, 'access');
    assert.deepEqual(errors, []);
  });
});
