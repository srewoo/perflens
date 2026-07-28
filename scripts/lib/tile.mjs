// Tile painting for the Chrome Web Store artifacts: a tiny RGBA canvas, a 5x7
// bitmap font, and the two tile compositions. Kept separate from the writer
// script so it can be unit-tested without touching the filesystem.
import { encodePng } from './png.mjs';

const INK = [11, 15, 20];         // near-black background
const INK_2 = [24, 32, 42];       // gradient end
const BRASS = [227, 165, 74];
const GREEN = [79, 201, 138];
const MUTED = [138, 152, 168];

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Mutable RGBA canvas with the few primitives these tiles need. */
function canvas(w, h) {
  const buf = new Uint8Array(w * h * 4);
  const blend = (x, y, [r, g, b], a) => {
    if (a <= 0 || x < 0 || y < 0 || x >= w || y >= h) return;
    const i = (y * w + x) * 4;
    const sa = clamp(a, 0, 1);
    const da = buf[i + 3] / 255;
    const oa = sa + da * (1 - sa);
    if (oa === 0) return;
    buf[i] = Math.round((r * sa + buf[i] * da * (1 - sa)) / oa);
    buf[i + 1] = Math.round((g * sa + buf[i + 1] * da * (1 - sa)) / oa);
    buf[i + 2] = Math.round((b * sa + buf[i + 2] * da * (1 - sa)) / oa);
    buf[i + 3] = Math.round(oa * 255);
  };
  return {
    w, h, buf, blend,
    /** Diagonal background wash so the tiles do not read as flat black. */
    background() {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const t = clamp((x / w) * 0.6 + (y / h) * 0.4, 0, 1);
          blend(x, y, [
            INK[0] + (INK_2[0] - INK[0]) * t,
            INK[1] + (INK_2[1] - INK[1]) * t,
            INK[2] + (INK_2[2] - INK[2]) * t,
          ].map(Math.round), 1);
        }
      }
    },
    rect(x0, y0, rw, rh, colour, a = 1) {
      for (let y = Math.max(0, y0); y < Math.min(h, y0 + rh); y++) {
        for (let x = Math.max(0, x0); x < Math.min(w, x0 + rw); x++) blend(x, y, colour, a);
      }
    },
    /** The PerfLens magnifier mark: brass ring + handle + green tick. */
    lens(cx, cy, r, stroke) {
      const x0 = Math.floor(cx - r * 2.2), x1 = Math.ceil(cx + r * 2.2);
      const y0 = Math.floor(cy - r * 2.2), y1 = Math.ceil(cy + r * 2.2);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
          blend(x, y, BRASS, clamp(1 - (Math.abs(d - r) - stroke / 2) / 1.2, 0, 1));
          const hd = segDist(x + 0.5, y + 0.5, cx + r * 0.7, cy + r * 0.7, cx + r * 1.7, cy + r * 1.7);
          blend(x, y, BRASS, clamp(1 - (hd - stroke / 2) / 1.2, 0, 1));
          const t1 = segDist(x + 0.5, y + 0.5, cx - r * 0.35, cy, cx - r * 0.05, cy + r * 0.35);
          const t2 = segDist(x + 0.5, y + 0.5, cx - r * 0.05, cy + r * 0.35, cx + r * 0.45, cy - r * 0.35);
          blend(x, y, GREEN, clamp(1 - (Math.min(t1, t2) - stroke * 0.3) / 1.0, 0, 1) * 0.95);
        }
      }
    },
    text(str, x, y, scale, colour, a = 1) {
      let cursor = x;
      for (const ch of str.toUpperCase()) {
        const glyph = FONT[ch];
        if (glyph) {
          glyph.forEach((row, gy) => {
            for (let gx = 0; gx < 5; gx++) {
              if (row[gx] === '#') this.rect(cursor + gx * scale, y + gy * scale, scale, scale, colour, a);
            }
          });
        }
        cursor += 6 * scale;
      }
      return cursor - x - scale;
    },
    textWidth(str, scale) { return str.length * 6 * scale - scale; },
    /** Largest scale (>=1) at which `str` still fits in `maxW`. */
    fitScale(str, maxW, maxScale) {
      for (let s = Math.max(1, Math.round(maxScale)); s > 1; s--) {
        if (this.textWidth(str, s) <= maxW) return s;
      }
      return 1;
    },
    png() { return encodePng(w, h, buf); },
  };
}

// 5x7 bitmap font — one row per line, exactly 7 rows of 5 columns per glyph.
// Written out longhand rather than packed: a mis-split packed string silently
// renders the wrong letter, which is exactly the bug this shape prevents.
const FONT = Object.fromEntries(Object.entries({
  A: '.###.|#...#|#...#|#####|#...#|#...#|#...#',
  B: '####.|#...#|#...#|####.|#...#|#...#|####.',
  C: '.###.|#...#|#....|#....|#....|#...#|.###.',
  D: '####.|#...#|#...#|#...#|#...#|#...#|####.',
  E: '#####|#....|#....|####.|#....|#....|#####',
  F: '#####|#....|#....|####.|#....|#....|#....',
  G: '.###.|#...#|#....|#.###|#...#|#...#|.###.',
  H: '#...#|#...#|#...#|#####|#...#|#...#|#...#',
  I: '.###.|..#..|..#..|..#..|..#..|..#..|.###.',
  J: '..###|...#.|...#.|...#.|...#.|#..#.|.##..',
  K: '#...#|#..#.|#.#..|##...|#.#..|#..#.|#...#',
  L: '#....|#....|#....|#....|#....|#....|#####',
  M: '#...#|##.##|#.#.#|#...#|#...#|#...#|#...#',
  N: '#...#|##..#|#.#.#|#..##|#...#|#...#|#...#',
  O: '.###.|#...#|#...#|#...#|#...#|#...#|.###.',
  P: '####.|#...#|#...#|####.|#....|#....|#....',
  Q: '.###.|#...#|#...#|#...#|#.#.#|#..#.|.##.#',
  R: '####.|#...#|#...#|####.|#.#..|#..#.|#...#',
  S: '.####|#....|#....|.###.|....#|....#|####.',
  T: '#####|..#..|..#..|..#..|..#..|..#..|..#..',
  U: '#...#|#...#|#...#|#...#|#...#|#...#|.###.',
  V: '#...#|#...#|#...#|#...#|#...#|.#.#.|..#..',
  W: '#...#|#...#|#...#|#.#.#|#.#.#|##.##|#...#',
  X: '#...#|#...#|.#.#.|..#..|.#.#.|#...#|#...#',
  Y: '#...#|#...#|.#.#.|..#..|..#..|..#..|..#..',
  Z: '#####|....#|...#.|..#..|.#...|#....|#####',
  0: '.###.|#...#|#..##|#.#.#|##..#|#...#|.###.',
  1: '..#..|.##..|..#..|..#..|..#..|..#..|.###.',
  2: '.###.|#...#|....#|...#.|..#..|.#...|#####',
  3: '####.|....#|....#|.###.|....#|....#|####.',
  4: '...#.|..##.|.#.#.|#..#.|#####|...#.|...#.',
  5: '#####|#....|#....|####.|....#|#...#|.###.',
  6: '.###.|#...#|#....|####.|#...#|#...#|.###.',
  7: '#####|....#|...#.|..#..|.#...|.#...|.#...',
  8: '.###.|#...#|#...#|.###.|#...#|#...#|.###.',
  9: '.###.|#...#|#...#|.####|....#|#...#|.###.',
  '.': '.....|.....|.....|.....|.....|.##..|.##..',
  ',': '.....|.....|.....|.....|.##..|.##..|..#..',
  '-': '.....|.....|.....|#####|.....|.....|.....',
  ':': '.....|.##..|.##..|.....|.##..|.##..|.....',
  '/': '....#|...#.|...#.|..#..|.#...|.#...|#....',
  "'": '..#..|..#..|.....|.....|.....|.....|.....',
  ' ': '.....|.....|.....|.....|.....|.....|.....',
}).map(([k, v]) => {
  const rows = v.split('|');
  if (rows.length !== 7 || rows.some((r) => r.length !== 5)) {
    throw new Error(`FONT["${k}"] must be 7 rows of 5 columns`);
  }
  return [k, rows];
}));

/** A promo tile: brand mark, wordmark, tagline, hairline rule. */
function promoTile(w, h, tagline) {
  const c = canvas(w, h);
  c.background();
  const unit = h / 280; // 440x280 is the reference geometry
  const r = 34 * unit;
  const cx = 74 * unit;
  const cy = h / 2 - 14 * unit;
  c.lens(cx, cy, r, Math.max(2, 6.5 * unit));

  // Everything is laid out right of the mark and scaled down until it fits, so
  // no copy is ever clipped — the store rejects tiles with cut-off text.
  const textX = Math.round(cx + r * 2.1);
  const avail = w - textX - Math.round(24 * unit);
  const PRIVACY = 'NOTHING LEAVES YOUR MACHINE';

  const nameScale = c.fitScale('PERFLENS', avail, 6 * unit);
  const tagScale = c.fitScale(tagline, avail, 2.4 * unit);
  const privacyScale = c.fitScale(PRIVACY, avail, tagScale);

  const nameY = Math.round(cy - 3.5 * nameScale);
  c.text('PERFLENS', textX, nameY, nameScale, [239, 244, 250]);

  const tagY = Math.round(nameY + 9 * nameScale);
  c.text(tagline, textX, tagY, tagScale, MUTED);

  const ruleY = tagY + 11 * tagScale;
  c.rect(textX, ruleY, Math.round(c.textWidth(tagline, tagScale)), Math.max(1, Math.round(unit)), BRASS, 0.5);
  c.text(PRIVACY, textX, ruleY + Math.round(7 * unit), privacyScale, GREEN, 0.85);
  return c;
}

/** A screenshot placeholder shaped like the surface it stands in for. */
function screenshotPlaceholder(w, h, label, note) {
  const c = canvas(w, h);
  c.background();
  const pad = Math.round(w * 0.05);
  // chrome-ish window frame so reviewers can see the intended framing
  c.rect(pad, pad, w - pad * 2, h - pad * 2, [16, 22, 30], 1);
  c.rect(pad, pad, w - pad * 2, Math.round(h * 0.055), [30, 39, 51], 1);
  for (let i = 0; i < 3; i++) {
    const d = Math.round(h * 0.016);
    c.rect(pad + Math.round(h * 0.02) + i * d * 2, pad + Math.round(h * 0.019), d, d, MUTED, 0.5);
  }
  const x = pad + Math.round(w * 0.05);
  const avail = w - x - pad;
  const stamp = `PLACEHOLDER ${w}X${h} - REPLACE BEFORE SUBMITTING`;
  const scale = c.fitScale(label, avail, w / 260);
  const small = c.fitScale(note, avail, Math.max(1, scale / 2));
  const stampScale = c.fitScale(stamp, avail, small);
  const labelY = Math.round(h * 0.35);
  c.text(label, x, labelY, scale, [239, 244, 250]);
  c.text(note, x, labelY + 11 * scale, small, MUTED);
  c.text(stamp, x, Math.round(h * 0.82), stampScale, BRASS, 0.8);
  return c;
}

export { INK, BRASS, GREEN, MUTED, clamp, segDist, canvas, FONT, promoTile, screenshotPlaceholder };
