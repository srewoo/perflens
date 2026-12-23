// Generates PerfLens brass "lens" icons as real PNGs — no dependencies.
// Draws a brass magnifier ring + handle on transparent, with a faint green tick.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { encodePng } from './lib/png.mjs';

const OUT = new URL('../public/icons/', import.meta.url);
mkdirSync(OUT, { recursive: true });

const BRASS = [227, 165, 74];
const GREEN = [79, 201, 138];

function px(size) {
  const buf = new Uint8Array(size * size * 4); // RGBA
  const cx = size * 0.42, cy = size * 0.42;
  const r = size * 0.3;
  const stroke = Math.max(1.4, size * 0.09);
  const set = (x, y, [rr, gg, bb], a) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = (y * size + x) * 4;
    const na = Math.round(a * 255);
    if (na <= buf[i + 3]) return; // keep the stronger sample
    buf[i] = rr; buf[i + 1] = gg; buf[i + 2] = bb; buf[i + 3] = na;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      const d = Math.hypot(dx, dy);
      // ring (anti-aliased by distance to the ring centreline)
      const ringDist = Math.abs(d - r);
      const ringA = clamp(1 - (ringDist - stroke / 2) / 1.2, 0, 1);
      if (ringA > 0) set(x, y, BRASS, ringA);
      // handle: from lower-right of the ring toward the corner
      const hx = cx + r * 0.7, hy = cy + r * 0.7;
      const ex = size * 0.9, ey = size * 0.9;
      const hd = segDist(x + 0.5, y + 0.5, hx, hy, ex, ey);
      const hA = clamp(1 - (hd - stroke / 2) / 1.2, 0, 1);
      if (hA > 0) set(x, y, BRASS, hA);
      // faint green tick inside the lens
      if (size >= 32) {
        const t1 = segDist(x + 0.5, y + 0.5, cx - r * 0.35, cy, cx - r * 0.05, cy + r * 0.35);
        const t2 = segDist(x + 0.5, y + 0.5, cx - r * 0.05, cy + r * 0.35, cx + r * 0.45, cy - r * 0.35);
        const tA = clamp(1 - (Math.min(t1, t2) - stroke * 0.28) / 1.0, 0, 1);
        if (tA > 0) set(x, y, GREEN, tA * 0.95);
      }
    }
  }
  return buf;
}

function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = clamp(t, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

for (const size of [16, 32, 48, 128]) {
  const file = new URL(`icon-${size}.png`, OUT);
  // Compression differs between Node versions, so redrawing them on every build changes
  // the committed files without changing the picture. Delete one to redraw it.
  if (existsSync(file)) continue;
  const png = encodePng(size, size, px(size));
  writeFileSync(file, png);
  console.log(`icon-${size}.png (${png.length} bytes)`);
}
