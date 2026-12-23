// Loads a built extension into real Chromium.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const root = new URL('..', import.meta.url).pathname;

/**
 * `granted` adds host access to a temporary copy of the manifest. Chrome's permission
 * prompt is browser UI that automation cannot click, so this stands in for a user who
 * pressed Allow. Everything else is the shipped build, byte for byte.
 */
export async function launch({ dist = process.env.PERFLENS_DIST ?? 'dist', granted = false, ownWindowSize = false } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'perflens-e2e-'));
  const extension = join(work, 'extension');
  cpSync(join(root, dist), extension, { recursive: true });
  if (granted) {
    const file = join(extension, 'manifest.json');
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...manifest, host_permissions: ['http://*/*', 'https://*/*'] }));
  }
  const context = await chromium.launchPersistentContext(join(work, 'profile'), {
    channel: process.env.PERFLENS_CHANNEL ?? 'chromium',
    // Playwright sizes pages by overriding the screen, which would fight an override of ours.
    viewport: ownWindowSize ? null : { width: 1100, height: 800 },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const id = worker.url().split('/')[2];
  // The collector is registered as the extension starts. A page opened before that is a
  // page that was already open at install, which is a different test.
  if (granted) await untilRegistered(worker);

  return {
    context, worker, id,
    /** By address, or the active tab when Chrome hides addresses for lack of access. */
    tabIdOf: (page) => worker.evaluate(async (url) => {
      const tabs = await chrome.tabs.query({});
      return (tabs.find((t) => t.url === url) ?? tabs.find((t) => t.active))?.id;
    }, page.url()),
    /** The popup, opened as its own page and pointed at a tab. */
    openPopup: async (tabId, url) => {
      const popup = await context.newPage();
      const errors = watch(popup);
      await popup.goto(`chrome-extension://${id}/src/popup/index.html?standalone=1&tabId=${tabId}&url=${encodeURIComponent(url)}`);
      return { popup, errors };
    },
    close: async () => {
      await context.close();
      rmSync(work, { recursive: true, force: true });
    },
  };
}

/** Collects anything a PerfLens page logs as an error. */
export function watch(page) {
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  return errors;
}

async function untilRegistered(worker) {
  // Several browsers start at once when the test files run together, so allow ten seconds.
  for (let tries = 0; tries < 200; tries += 1) {
    if (await worker.evaluate(async () => (await chrome.scripting.getRegisteredContentScripts()).length) === 2) return;
    await new Promise((done) => setTimeout(done, 50));
  }
  throw new Error('the collector was never registered');
}

const shots = process.env.PERFLENS_SHOTS;
export async function shoot(page, name) {
  if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
}
export const textOf = (page) => page.locator('#app').innerText();
export const see = (page, content) => page.getByText(content).first().waitFor({ timeout: 6000 });
export const act = (page, action) => page.locator(`[data-action="${action}"]`).first().click();

/** A granted browser with a loaded page and the popup reading it. */
export async function openReading(site, options = {}) {
  const browser = await launch({ granted: true, ...options });
  const page = await browser.context.newPage();
  const url = new URL(options.path ?? '/', site.url).href;
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForTimeout(800); // the probe reports 300 ms after load
  const { popup, errors } = await browser.openPopup(await browser.tabIdOf(page), url);
  await see(popup, 'PerfLens Score');
  return { browser, page, popup, errors };
}
