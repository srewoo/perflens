// Packs dist/ into a Chrome Web Store upload zip — no dependencies, no `zip` CLI.
//
// Deterministic by construction: entries are sorted and every mtime is pinned to
// the DOS epoch, so the same dist/ always produces a byte-identical zip. That
// makes "did the build actually change?" answerable with a checksum.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, statSync, rmSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { zip } from './lib/zip.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const DIST = join(ROOT, 'dist');
const RELEASE = join(ROOT, 'release');

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const MAX_BYTES = 2 * 1024 * 1024; // NFR-6: packed extension <= 2MB

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    if (statSync(abs).isDirectory()) out.push(...walk(abs));
    else out.push(abs);
  }
  return out;
}

let files;
try {
  files = walk(DIST);
} catch {
  console.error('pack-zip: dist/ not found — run `npm run build` first.');
  process.exit(1);
}

if (!files.some((f) => relative(DIST, f) === 'manifest.json')) {
  console.error('pack-zip: dist/manifest.json is missing — the build did not finish.');
  process.exit(1);
}

// The dev server writes its own build here, which loads code from localhost.
const isDevBuild = files.some((f) => /\.(html|js|json)$/.test(f) && /https?:\/\/localhost:\d+/.test(readFileSync(f, 'utf8')));
if (isDevBuild) {
  console.error('pack-zip: dist/ holds a development build — run `npm run build` first.');
  process.exit(1);
}

const entries = files
  // Zip paths are always forward-slashed, regardless of the host platform.
  .map((abs) => ({ name: relative(DIST, abs).split(sep).join('/'), data: readFileSync(abs) }))
  .filter((e) => !/(^|\/)\.DS_Store$/.test(e.name))
  .sort((a, b) => (a.name < b.name ? -1 : 1));

mkdirSync(RELEASE, { recursive: true });
const out = join(RELEASE, `perflens-v${pkg.version}.zip`);
rmSync(out, { force: true });
const buf = zip(entries);
writeFileSync(out, buf);

const kb = (buf.length / 1024).toFixed(1);
console.log(`${relative(ROOT, out)} — ${entries.length} files, ${kb} KB`);

if (buf.length > MAX_BYTES) {
  console.error(`pack-zip: ${kb} KB exceeds the 2MB budget (NFR-6).`);
  process.exit(1);
}
