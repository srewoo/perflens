// Writes the Chrome Web Store artifact folder: the listing copy, plus *fallback*
// promo tiles and screenshot placeholders drawn with no dependencies.
//
// `npm run store:shots` produces the real assets by capturing the actual UI in a
// browser, and those always win — this script never overwrites a file that is
// already there. It exists so the folder is complete on a machine with no
// browser (CI, a fresh clone), not to compete with the captures.
import { writeFileSync, mkdirSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { promoTile, screenshotPlaceholder } from './lib/tile.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const STORE = join(ROOT, 'store');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

const write = (relPath, buf) => {
  const abs = join(STORE, relPath);
  mkdirSync(join(abs, '..'), { recursive: true });
  writeFileSync(abs, buf);
  console.log(`store/${relPath} (${(buf.length / 1024).toFixed(1)} KB)`);
};

/**
 * Never clobber an existing asset. A captured tile or screenshot is the real
 * deliverable; silently replacing it with a drawn fallback during `npm run
 * package` would ship the wrong images.
 */
const writeIfAbsent = (relPath, makeBuf) => {
  if (existsSync(join(STORE, relPath))) {
    console.log(`store/${relPath} (kept — already exists)`);
    return;
  }
  write(relPath, makeBuf());
};

/** True once real screenshots exist, so placeholders are no longer wanted. */
function hasRealScreenshots() {
  try {
    return readdirSync(join(STORE, 'screenshots')).some(
      (f) => f.endsWith('.png') && !f.startsWith('placeholder-'),
    );
  } catch {
    return false;
  }
}

// --- promo tiles (exact Chrome Web Store dimensions) ---
writeIfAbsent('promo/small-tile-440x280.png', () =>
  promoTile(440, 280, 'REAL-SESSION PERF OBSERVER').png());
writeIfAbsent('promo/marquee-1400x560.png', () =>
  promoTile(1400, 560, 'REAL-SESSION PERFORMANCE OBSERVER FOR CHROME').png());

// --- screenshot placeholders (only until real captures exist) ---
const SHOTS = [
  ['placeholder-01-popup-1280x800.png', 'POPUP SCORE', 'CAPTURE THE POPUP ON A REAL PAGE WITH A SCORE AND METRICS VISIBLE'],
  ['placeholder-02-devtools-panel-1280x800.png', 'DEVTOOLS PANEL', 'CAPTURE THE PERFLENS PANEL WITH A COMPLETED RUN'],
  ['placeholder-03-findings-1280x800.png', 'FINDINGS LIST', 'CAPTURE THE FINDINGS VIEW WITH AT LEAST THREE FINDINGS'],
  ['placeholder-04-how-scoring-1280x800.png', 'HOW SCORING WORKS', 'CAPTURE THE SCORING EXPLAINER PAGE'],
];
if (hasRealScreenshots()) {
  console.log('store/screenshots/ — real captures present, skipping placeholders');
} else {
  for (const [name, label, note] of SHOTS) {
    writeIfAbsent(`screenshots/${name}`, () => screenshotPlaceholder(1280, 800, label, note).png());
  }
}

// --- docs: only written once, so hand-edited copy survives regeneration ---
const docs = {
  'screenshots/README.md': `# Screenshots

Chrome Web Store accepts **1280x800** or **640x400** PNG/JPEG. 1280x800 is what
this project uses. At least one screenshot is required; up to five are shown.

\`\`\`bash
npm run store:shots   # captures all five from the real UI
\`\`\`

That renders \`dev/shots.html\` in a real browser and screenshots it. The page
mounts the actual \`renderRun\` / \`renderPanel\` output against the demo fixture in
\`dev/demo-run.ts\`, so the images cannot drift from the product — change the UI and
the next capture shows the change.

The scenario is deliberately imperfect (score 63, a 1.2 MB hero image, an
uncompressed vendor bundle) because a flawless 100 demonstrates nothing.

## Editing what is shown

- **Scenario** — \`dev/demo-run.ts\`: metrics, resources, long tasks, head signals.
- **Framing and marketing copy** — \`dev/shots.ts\`: the \`SHOTS\` map, one entry per
  image, each a fixed pixel size so no cropping is needed afterwards.

Every surface is taller than 800px, so each is clipped to a fixed height with a
soft bottom fade — a hard cut mid-element reads as a broken capture.

## Fallback

\`placeholder-*.png\` files are drawn by \`npm run store:assets\` with no browser, so
the folder is complete in CI. They are skipped entirely once real captures exist,
and **must not be uploaded** — the store rejects images that do not show the
product.
`,
  'promo/README.md': `# Promo tiles

| Asset | Size | Required |
| --- | --- | --- |
| \`small-tile-440x280.png\` | 440x280 | Yes — shown in search results and category pages |
| \`marquee-1400x560.png\` | 1400x560 | Only if applying for homepage featuring |

\`\`\`bash
npm run store:shots   # captures both tiles
\`\`\`

Rendered from \`dev/promo.html\` in a real browser, so the wordmark uses real type
rather than a bitmap font, and the lens mark is SVG that stays sharp at 1400px.
Colours are the app's own warm-graphite + brass tokens, so the tiles and the
product read as one brand.

Store rules honoured by construction: fully opaque background, generous margins,
and \`text-wrap: balance\` so the tagline never breaks awkwardly at either size.

Edit the copy in \`dev/promo.ts\` and the geometry in \`dev/promo.html\`
(\`#tile.small\` / \`#tile.marquee\` hold the per-size type scale).

\`npm run store:assets\` can draw dependency-free fallback tiles, but only when
these files are absent — a capture is never overwritten.
`,
  'README.md': `# Chrome Web Store artifacts

Everything needed for a submission.

\`\`\`
store/
  listing.md        listing copy + permission justifications (hand-edited)
  promo/            promo tiles at exact store dimensions
  screenshots/      1280x800 captures of the real UI
\`\`\`

The upload package itself is **not** here — it is built into
\`release/perflens-v<version>.zip\`.

Two generators feed this folder, and the captured assets always win:

| Command | Needs a browser | Produces |
| --- | --- | --- |
| \`npm run store:shots\` | yes (Playwright) | the real tiles and screenshots |
| \`npm run store:assets\` | no | listing docs, plus fallbacks for anything missing |

## Release checklist

1. Bump \`version\` in \`package.json\` (the manifest reads it).
2. \`npm run package\` — typechecks, builds, fills any gaps in this folder, and
   writes \`release/perflens-v<version>.zip\` (fails if it exceeds the 2MB budget).
3. \`npm run store:shots\` — capture the real assets. Confirm no
   \`placeholder-*.png\` remains in \`screenshots/\`.
4. Upload the zip at the [developer dashboard](https://chrome.google.com/webstore/devconsole),
   then paste the copy and justifications from \`listing.md\`.
5. Tag the release once it is published.
`,
  'listing.md': `# Store listing — PerfLens v${pkg.version}

Paste these into the Chrome Web Store developer dashboard. Keep this file as the
source of truth so the wording does not drift between releases.

## Name

PerfLens

## Summary (132 chars max)

Real-session performance observer. Reads page timing locally and explains the score. No uploads unless you opt in.

## Category

Developer Tools

## Description

PerfLens watches the pages you actually browse and tells you how they perform —
no synthetic run, no lab throttling, no account.

- Reads real user timing from the live session: Core Web Vitals, long tasks,
  layout shifts, and resource weight.
- A DevTools panel for the detail and a popup for the score at a glance.
- Explains every finding in plain language, and shows exactly how the score was
  computed.
- Detects the framework and build setup of the page so the advice fits the stack.
- Attributes main-thread blocking to the individual scripts responsible.
- 38 pass/fail checks across Best Practices and SEO, each with its evidence.
- Optional CPU and network throttling, so a reading is reproducible on any machine.
- Summarises repeated runs as a median with its spread, so one noisy reading is
  never mistaken for the truth.

**Privacy:** every measurement stays on your machine. PerfLens has no server, no
analytics, and no telemetry, and by default it makes no network requests at all.

The single exception is opt-in and off by default: the **real-user field data**
comparison looks a page up in Google's public Chrome UX Report. Switching it on
requires your own CrUX API key and an explicit confirmation that states exactly
what is sent — the page's **origin only** (scheme and host), never the path,
query, fragment, your score, your metrics, or anything about the page content.
Turning it off again also discards the stored key.

## Permission justifications

| Permission | Why it is needed |
| --- | --- |
| \`scripting\` | Injects the bundled axe-core accessibility scan into the page when you ask for one. The file ships in the package; nothing is fetched. |
| \`storage\` | Saves your settings and recent runs locally (\`storage.local\`) and per-tab cold-run state (\`storage.session\`). |
| \`debugger\` | Used **only** when you explicitly choose a *throttled* Cold Run, to set CPU and network emulation over the DevTools Protocol so the reading is reproducible on other hardware. PerfLens attaches for the duration of that one reading — Chrome shows its own "being debugged" banner throughout — and detaches immediately after. It is never attached for an ordinary reading, and never used to read page content, inject code, or intercept requests. Chrome does not permit \`debugger\` to be an optional permission, so it must be granted at install even though most readings never use it. |
| \`browsingData\` | Used **only** by the explicit "Clear site data" button you press, and only for the one origin you are measuring — cookies, localStorage, IndexedDB, Cache Storage, service workers, filesystems. Scoped with \`origins\`, never a global wipe. Cold Run does **not** use it: a Cold Run is a cache-bypassing hard reload, so your cookies and sign-in survive it. |
| \`host_permissions\` (\`http://*/*\`, \`https://*/*\`) | The collector must start at \`document_start\` on whichever page you measure; metrics like LCP cannot be recovered if it starts later. The DevTools panel also reads the inspected tab and injects the scan without a user gesture, which \`activeTab\` cannot cover. No host is contacted unless you switch on the CrUX field-data comparison, which then reaches \`chromeuxreport.googleapis.com\` and nothing else. |

\`activeTab\` and \`tabs\` are deliberately **not** requested: the broad host access
above already covers every call site, and restricted pages are detected from a
missing tab URL rather than by asking for permission to read it.

## Single purpose

Measure and explain the performance of pages the user visits, locally.

## Data usage disclosures

- Does **not** collect or transmit any user data.
- Does **not** use remote code — all scripts ship in the package.
- Does **not** sell or transfer data to third parties.
`,
};

for (const [relPath, body] of Object.entries(docs)) {
  const abs = join(STORE, relPath);
  if (existsSync(abs)) {
    console.log(`store/${relPath} (kept — already exists)`);
    continue;
  }
  write(relPath, Buffer.from(body, 'utf8'));
}
