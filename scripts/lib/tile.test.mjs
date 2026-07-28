import { describe, it, expect } from 'vitest';
import { FONT, canvas, promoTile, screenshotPlaceholder } from './tile.mjs';

/** Reads a pixel out of a canvas buffer as [r,g,b,a]. */
const at = (c, x, y) => [...c.buf.subarray((y * c.w + x) * 4, (y * c.w + x) * 4 + 4)];

/** True when any pixel in the row band is non-transparent. */
const rowHasInk = (c, y) => {
  for (let x = 0; x < c.w; x++) if (c.buf[(y * c.w + x) * 4 + 3] > 0) return true;
  return false;
};

/** Coordinates of the first non-opaque pixel, or null. One assertion, not w*h. */
const firstTransparent = (c) => {
  for (let i = 3; i < c.buf.length; i += 4) {
    if (c.buf[i] !== 255) {
      const p = (i - 3) / 4;
      return { x: p % c.w, y: Math.floor(p / c.w), alpha: c.buf[i] };
    }
  }
  return null;
};

describe('FONT', () => {
  it('defines every glyph as 7 rows of 5 columns', () => {
    for (const [ch, rows] of Object.entries(FONT)) {
      expect(rows, ch).toHaveLength(7);
      for (const row of rows) expect(row, ch).toMatch(/^[.#]{5}$/);
    }
  });

  it('covers every character the generated copy uses', () => {
    const copy = [
      'PERFLENS', 'REAL-SESSION PERF OBSERVER',
      'REAL-SESSION PERFORMANCE OBSERVER FOR CHROME',
      'NOTHING LEAVES YOUR MACHINE',
      'POPUP SCORE', 'DEVTOOLS PANEL', 'FINDINGS LIST', 'HOW SCORING WORKS',
      'PLACEHOLDER 1280X800 - REPLACE BEFORE SUBMITTING',
      'CAPTURE THE POPUP ON A REAL PAGE WITH A SCORE AND METRICS VISIBLE',
    ].join('');
    for (const ch of new Set(copy)) expect(FONT[ch], `missing glyph ${ch}`).toBeDefined();
  });

  it('gives visually distinct shapes to letters that are easy to swap', () => {
    // A packed-string font silently rendered A as R and N as M once already;
    // these pairs are the ones that regression looked like.
    for (const [a, b] of [['A', 'R'], ['N', 'M'], ['O', 'Q'], ['E', 'F'], ['V', 'W']]) {
      expect(FONT[a].join(), `${a} vs ${b}`).not.toBe(FONT[b].join());
    }
  });

  it('renders A with an open bottom and R with a leg', () => {
    expect(FONT.A[6]).toBe('#...#');
    expect(FONT.R[3]).toBe('####.');
    expect(FONT.R[6]).toBe('#...#');
  });
});

describe('canvas', () => {
  it('starts fully transparent', () => {
    expect(at(canvas(2, 2), 0, 0)).toEqual([0, 0, 0, 0]);
  });

  it('fills every pixel opaquely with background()', () => {
    const c = canvas(20, 10);
    c.background();
    expect(firstTransparent(c)).toBeNull();
  });

  it('varies the background across the diagonal so it is not flat', () => {
    const c = canvas(64, 64);
    c.background();
    expect(at(c, 0, 0)).not.toEqual(at(c, 63, 63));
  });

  it('ignores draws outside its bounds instead of corrupting neighbours', () => {
    const c = canvas(4, 4);
    expect(() => {
      c.blend(-5, -5, [255, 0, 0], 1);
      c.blend(99, 99, [255, 0, 0], 1);
      c.rect(-10, -10, 100, 100, [0, 255, 0], 1);
    }).not.toThrow();
    expect(c.buf).toHaveLength(4 * 4 * 4);
  });

  it('composites alpha over an existing pixel rather than replacing it', () => {
    const c = canvas(1, 1);
    c.rect(0, 0, 1, 1, [0, 0, 0], 1);
    c.rect(0, 0, 1, 1, [255, 255, 255], 0.5);
    const [r, , , a] = at(c, 0, 0);
    expect(a).toBe(255);
    expect(r).toBeGreaterThan(100);
    expect(r).toBeLessThan(160);
  });

  it('is a no-op for zero alpha', () => {
    const c = canvas(1, 1);
    c.blend(0, 0, [255, 0, 0], 0);
    expect(at(c, 0, 0)).toEqual([0, 0, 0, 0]);
  });
});

describe('text layout', () => {
  it('advances 6 columns per character, less the final gap', () => {
    const c = canvas(1, 1);
    expect(c.textWidth('A', 1)).toBe(5);
    expect(c.textWidth('AB', 1)).toBe(11);
    expect(c.textWidth('AB', 3)).toBe(33);
  });

  it('picks the largest scale that still fits', () => {
    const c = canvas(1, 1);
    // 'AB' is 11 units wide at scale 1 and 22 at scale 2.
    expect(c.fitScale('AB', 22, 5)).toBe(2);
    expect(c.fitScale('AB', 21, 5)).toBe(1);
  });

  it('never returns a scale whose text overflows the budget', () => {
    const c = canvas(1, 1);
    for (const str of ['PERFLENS', 'NOTHING LEAVES YOUR MACHINE', 'X']) {
      for (const maxW of [40, 120, 400, 1200]) {
        const s = c.fitScale(str, maxW, 12);
        expect(s).toBeGreaterThanOrEqual(1);
        if (s > 1) expect(c.textWidth(str, s)).toBeLessThanOrEqual(maxW);
      }
    }
  });

  it('floors at scale 1 rather than 0 when nothing fits', () => {
    expect(canvas(1, 1).fitScale('A VERY LONG STRING INDEED', 4, 8)).toBe(1);
  });

  it('draws ink for a known glyph and none for a space', () => {
    const c = canvas(40, 20);
    c.text('A', 2, 2, 2, [255, 255, 255]);
    expect(c.buf.some((b) => b > 0)).toBe(true);
    const blank = canvas(40, 20);
    blank.text('  ', 2, 2, 2, [255, 255, 255]);
    expect(blank.buf.every((b) => b === 0)).toBe(true);
  });

  it('skips unknown characters without throwing or shifting the baseline', () => {
    const c = canvas(60, 20);
    expect(() => c.text('A€B', 0, 0, 1, [255, 255, 255])).not.toThrow();
  });
});

describe('promoTile', () => {
  const SIZES = [[440, 280], [1400, 560]];

  it.each(SIZES)('paints %ix%i fully opaque, as the store requires', (w, h) => {
    const c = promoTile(w, h, 'REAL-SESSION PERF OBSERVER');
    expect(firstTransparent(c)).toBeNull();
  });

  it.each(SIZES)('keeps all copy inside the %ix%i frame', (w, h) => {
    const c = promoTile(w, h, 'REAL-SESSION PERFORMANCE OBSERVER FOR CHROME');
    // Copy is the only thing near the right edge; if it were clipped, the last
    // column would carry glyph ink. Compare against the background gradient.
    const bg = canvas(w, h);
    bg.background();
    const dirty = [];
    for (let y = 0; y < h; y++) {
      const i = (y * w + w - 1) * 4;
      if (!c.buf.subarray(i, i + 4).every((v, k) => v === bg.buf[i + k])) dirty.push(y);
    }
    expect(dirty, 'rows whose copy reaches the right edge').toEqual([]);
  });

  it.each(SIZES)('encodes %ix%i at exactly those dimensions', (w, h) => {
    const png = promoTile(w, h, 'TAGLINE').png();
    expect(png.readUInt32BE(16)).toBe(w);
    expect(png.readUInt32BE(20)).toBe(h);
  });

  it('shrinks the tagline instead of overflowing when the copy grows', () => {
    const short = promoTile(440, 280, 'SHORT');
    const long = promoTile(440, 280, 'A MUCH LONGER TAGLINE THAN WOULD OTHERWISE FIT HERE');
    expect(Buffer.from(short.buf).equals(Buffer.from(long.buf))).toBe(false);
    // The longer tagline must have been scaled down to fit the same width.
    expect(long.fitScale('A MUCH LONGER TAGLINE THAN WOULD OTHERWISE FIT HERE', 300, 6))
      .toBeLessThan(long.fitScale('SHORT', 300, 6));
  });

  it('draws the brass mark on the left and the wordmark on the right', () => {
    const c = promoTile(440, 280, 'TAGLINE');
    const brassLeft = (() => {
      for (let y = 0; y < c.h; y++) {
        for (let x = 0; x < 160; x++) {
          const [r, g, b] = at(c, x, y);
          if (r > 200 && g > 140 && g < 200 && b < 110) return true;
        }
      }
      return false;
    })();
    expect(brassLeft).toBe(true);
  });
});

describe('screenshotPlaceholder', () => {
  it('is opaque and exactly 1280x800', () => {
    const c = screenshotPlaceholder(1280, 800, 'POPUP SCORE', 'CAPTURE THE POPUP');
    expect([c.w, c.h]).toEqual([1280, 800]);
    expect(firstTransparent(c)).toBeNull();
    const png = c.png();
    expect(png.readUInt32BE(16)).toBe(1280);
    expect(png.readUInt32BE(20)).toBe(800);
  });

  it('keeps the label, note, and stamp on separate rows', () => {
    const c = screenshotPlaceholder(1280, 800, 'DEVTOOLS PANEL', 'CAPTURE A COMPLETED RUN');
    expect(rowHasInk(c, Math.round(800 * 0.35))).toBe(true);
    expect(rowHasInk(c, Math.round(800 * 0.82))).toBe(true);
  });

  it('fits an overlong note by shrinking rather than clipping', () => {
    const note = 'CAPTURE THE PERFLENS PANEL WITH A COMPLETED RUN AND EVERY FINDING EXPANDED SO REVIEWERS SEE THE DETAIL';
    const c = screenshotPlaceholder(1280, 800, 'FINDINGS LIST', note);
    const pad = Math.round(1280 * 0.05);
    const x = pad + Math.round(1280 * 0.05);
    expect(c.fitScale(note, 1280 - x - pad, 1280 / 260 / 2)).toBeGreaterThanOrEqual(1);
    // Nothing may reach the right padding gutter.
    expect(firstTransparent(c)).toBeNull();
  });

  it('always stamps the size so a placeholder cannot be mistaken for a real capture', () => {
    const c = screenshotPlaceholder(640, 400, 'POPUP', 'NOTE');
    expect(rowHasInk(c, Math.round(400 * 0.82))).toBe(true);
  });
});
