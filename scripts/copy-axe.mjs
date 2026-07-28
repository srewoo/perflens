// Vendors axe-core's UMD build into public/ so it can be injected on demand
// via chrome.scripting.executeScript (PRD F5). Kept unmodified (MPL-2.0, R7).
import { copyFileSync, mkdirSync } from 'node:fs';

const src = new URL('../node_modules/axe-core/axe.min.js', import.meta.url);
const outDir = new URL('../public/', import.meta.url);
mkdirSync(outDir, { recursive: true });
copyFileSync(src, new URL('axe.min.js', outDir));
console.log('vendored axe.min.js -> public/');
