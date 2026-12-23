// Writes the Chrome Web Store artifact folder: the listing copy (from docs/), plus *fallback*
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
the folder is complete without one. They are skipped entirely once real captures exist,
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
  listing.md        copied from docs/store-listing.md, edit it there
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
};

for (const [relPath, body] of Object.entries(docs)) {
  const abs = join(STORE, relPath);
  if (existsSync(abs)) {
    console.log(`store/${relPath} (kept — already exists)`);
    continue;
  }
  write(relPath, Buffer.from(body, 'utf8'));
}

// The listing is written in docs/, where it is tracked. This copy is only for uploading.
write('listing.md', readFileSync(join(ROOT, 'docs/store-listing.md')));
