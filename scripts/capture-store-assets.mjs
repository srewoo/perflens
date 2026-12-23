// Captures the real store assets by rendering the actual UI in a browser.
//
// The screenshots come from `dev/shots.html`, which mounts the real `renderRun` /
// `renderPanel` output against the demo fixture — so an image can never drift
// from the product the way a hand-drawn mock would. The promo tiles come from
// `dev/promo.html`, rendered with real type instead of a bitmap font.
//
// Playwright is an optional devDependency: this is a release-time step, and the
// no-browser fallback (`npm run store:assets`) keeps the folder usable without it.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const STORE = join(ROOT, 'store');
const PORT = 5178;
const BASE = `http://localhost:${PORT}`;

/** Every asset, with the element that defines its exact pixel box. */
const TARGETS = [
  { url: '/dev/shots.html?shot=popup', sel: '#frame', out: 'screenshots/01-popup.png', w: 1280, h: 800 },
  { url: '/dev/shots.html?shot=conditions', sel: '#frame', out: 'screenshots/02-conditions.png', w: 1280, h: 800 },
  { url: '/dev/shots.html?shot=panel', sel: '#frame', out: 'screenshots/03-devtools-panel.png', w: 1280, h: 800 },
  { url: '/dev/shots.html?shot=findings', sel: '#frame', out: 'screenshots/04-findings.png', w: 1280, h: 800 },
  { url: '/dev/shots.html?shot=waterfall', sel: '#frame', out: 'screenshots/05-waterfall.png', w: 1280, h: 800 },
  { url: '/dev/promo.html?tile=small', sel: '#tile', out: 'promo/small-tile-440x280.png', w: 440, h: 280 },
  { url: '/dev/promo.html?tile=marquee', sel: '#tile', out: 'promo/marquee-1400x560.png', w: 1400, h: 560 },
];

let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.error(
    'store:shots needs Playwright (optional devDependency).\n' +
      '  npm i -D playwright && npx playwright install chromium\n' +
      'Without it, `npm run store:assets` still writes the drawn fallbacks.',
  );
  process.exit(1);
}

/** Boots the vite dev server and resolves once it is actually serving. */
async function startServer() {
  const proc = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    // The dev server writes a build of its own, which must not replace the real one. It
    // goes where git and the linter already look away.
    env: { ...process.env, PERFLENS_OUT_DIR: 'node_modules/.cache/perflens-shots' },
  });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE}/dev/shots.html`);
      if (res.ok) return proc;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  proc.kill();
  throw new Error(`vite did not start on port ${PORT} within 30s`);
}

const server = await startServer();
const browser = await chromium.launch();
let failures = 0;

try {
  // deviceScaleFactor 1: the store wants exact CSS pixels, not a 2x image.
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  for (const t of TARGETS) {
    errors.length = 0;
    // Viewport must exceed the asset, or the element is clipped to the window.
    await page.setViewportSize({ width: Math.max(t.w + 40, 800), height: Math.max(t.h + 40, 600) });
    await page.goto(`${BASE}${t.url}`, { waitUntil: 'load' });
    // The harness sets this once it has rendered — no arbitrary sleeps.
    await page.waitForFunction(() => document.documentElement.dataset.shotReady === 'true');
    await page.waitForFunction(() => document.fonts.ready.then(() => true));

    if (errors.length) {
      console.error(`✗ ${t.out} — page error: ${errors[0]}`);
      failures++;
      continue;
    }

    const el = page.locator(t.sel);
    const box = await el.boundingBox();
    if (!box || Math.round(box.width) !== t.w || Math.round(box.height) !== t.h) {
      console.error(
        `✗ ${t.out} — expected ${t.w}x${t.h}, harness rendered ` +
          `${box ? `${Math.round(box.width)}x${Math.round(box.height)}` : 'nothing'}`,
      );
      failures++;
      continue;
    }

    const abs = join(STORE, t.out);
    mkdirSync(join(abs, '..'), { recursive: true });
    await el.screenshot({ path: abs, scale: 'css' });
    console.log(`store/${t.out} — ${t.w}x${t.h}`);
  }
} finally {
  await browser.close();
  server.kill();
}

if (failures) {
  console.error(`store:shots: ${failures} of ${TARGETS.length} assets failed.`);
  process.exit(1);
}
console.log(`store:shots: ${TARGETS.length} assets captured from the real UI.`);
