import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { openReading, see, shoot, watch } from './browser.mjs';
import { startSite } from './site.mjs';

describe('the full report', () => {
  let site, s, report, errors;
  before(async () => {
    site = await startSite();
    s = await openReading(site);
    report = await s.browser.context.newPage();
    errors = watch(report);
    await report.goto(`chrome-extension://${s.browser.id}/src/report/index.html?tabId=${
      await s.browser.tabIdOf(s.page)}&url=${encodeURIComponent(site.url)}`);
    await report.locator('[role="tab"]').first().waitFor();
  });
  after(async () => { await s?.browser.close(); site.close(); });

  const open = (tab) => report.locator(`[data-tab="${tab}"]`).click();

  it('shows every request on the waterfall and filters it', async () => {
    await shoot(report, 'report-overview');
    await open('waterfall');
    await see(report, '/hero.png');
    await shoot(report, 'report-waterfall');
    await report.fill('#wf-text', 'block');
    await see(report, /1 of \d+ requests/);
  });

  it('opens every other tab', async () => {
    for (const tab of ['resources', 'findings', 'longtasks', 'diagnostics', 'history']) {
      await open(tab);
      assert.equal(await report.locator(`[data-tab="${tab}"]`).getAttribute('aria-selected'), 'true');
      await shoot(report, `report-${tab}`);
    }
  });

  it('names the script behind a long task', async () => {
    await open('longtasks');
    await see(report, 'What ran');
    // The test page's head script busy-waits for 130 ms.
    await see(report, 'block.js');
    await shoot(report, 'report-longtasks-named');
  });

  it('follows its tab to the next page', async () => {
    await open('overview');
    await s.page.goto(`${site.url}?second`);
    await see(report, '?second');
    assert.deepEqual(errors, []);
  });
});

describe('the pages PerfLens links to', () => {
  let site, s;
  before(async () => { site = await startSite(); s = await openReading(site); });
  after(async () => { await s?.browser.close(); site.close(); });

  it('exist in the package', async () => {
    for (const [file, heading] of [['privacy.html', 'PerfLens privacy policy'], ['how-scoring.html', 'How PerfLens scores a page']]) {
      const page = await s.browser.context.newPage();
      await page.goto(`chrome-extension://${s.browser.id}/${file}`);
      await see(page, heading);
      await page.setViewportSize({ width: 900, height: 900 });
      await shoot(page, file.replace('.html', ''));
      await page.close();
    }
  });
});
