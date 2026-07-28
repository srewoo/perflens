import { describe, it, expect } from 'vitest';
import { inflateSync } from 'node:zlib';
import { encodePng } from './png.mjs';

const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** Walks the chunk stream the way a decoder does, verifying each CRC. */
function chunks(buf) {
  expect(buf.subarray(0, 8).equals(SIG)).toBe(true);
  const out = [];
  let at = 8;
  while (at < buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.subarray(at + 4, at + 8).toString('ascii');
    const data = buf.subarray(at + 8, at + 8 + len);
    const stated = buf.readUInt32BE(at + 8 + len);
    out.push({ type, data, stated, body: buf.subarray(at + 4, at + 8 + len) });
    at += 12 + len;
  }
  expect(at).toBe(buf.length);
  return out;
}

function crc32(b) {
  let c = ~0;
  for (let i = 0; i < b.length; i++) {
    c ^= b[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

const solid = (w, h, [r, g, b, a]) => {
  const px = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) px.set([r, g, b, a], i * 4);
  return px;
};

describe('encodePng structure', () => {
  it('emits exactly IHDR, IDAT, IEND in order', () => {
    expect(chunks(encodePng(4, 3, solid(4, 3, [1, 2, 3, 255]))).map((c) => c.type))
      .toEqual(['IHDR', 'IDAT', 'IEND']);
  });

  it('writes a correct CRC for every chunk', () => {
    for (const c of chunks(encodePng(8, 8, solid(8, 8, [9, 9, 9, 200])))) {
      expect(c.stated).toBe(crc32(c.body));
    }
  });

  it('declares the requested dimensions as 8-bit RGBA', () => {
    const [ihdr] = chunks(encodePng(1400, 560, solid(1400, 560, [0, 0, 0, 255])));
    expect(ihdr.data.readUInt32BE(0)).toBe(1400);
    expect(ihdr.data.readUInt32BE(4)).toBe(560);
    expect(ihdr.data[8]).toBe(8);  // bit depth
    expect(ihdr.data[9]).toBe(6);  // colour type: RGBA
  });

  it('handles non-square sizes without transposing rows', () => {
    // The store tiles are all wider than tall — a w/h swap here would silently
    // produce a skewed image rather than an error.
    const w = 6, h = 2;
    const px = new Uint8Array(w * h * 4);
    for (let x = 0; x < w; x++) px.set([255, 0, 0, 255], x * 4);        // row 0 red
    for (let x = 0; x < w; x++) px.set([0, 255, 0, 255], (w + x) * 4);  // row 1 green
    const [, idat] = chunks(encodePng(w, h, px));
    const raw = inflateSync(idat.data);
    expect(raw.length).toBe(h * (w * 4 + 1));
    expect([raw[1], raw[2], raw[3]]).toEqual([255, 0, 0]);
    expect([raw[w * 4 + 2], raw[w * 4 + 3], raw[w * 4 + 4]]).toEqual([0, 255, 0]);
  });
});

describe('encodePng pixel fidelity', () => {
  it('round-trips every pixel byte unchanged', () => {
    const w = 5, h = 4;
    const px = new Uint8Array(w * h * 4);
    for (let i = 0; i < px.length; i++) px[i] = (i * 7) % 256;
    const [, idat] = chunks(encodePng(w, h, px));
    const raw = inflateSync(idat.data);
    for (let y = 0; y < h; y++) {
      expect(raw[y * (w * 4 + 1)]).toBe(0); // filter: none
      const row = raw.subarray(y * (w * 4 + 1) + 1, y * (w * 4 + 1) + 1 + w * 4);
      expect([...row]).toEqual([...px.subarray(y * w * 4, (y + 1) * w * 4)]);
    }
  });

  it('encodes a view into a larger buffer, not the whole backing store', () => {
    // canvas() hands over a Uint8Array; if a subarray ever reaches the encoder,
    // reading via .buffer alone would silently emit the wrong pixels.
    const backing = new Uint8Array(4 * 4 * 4 + 64).fill(7);
    const view = backing.subarray(32, 32 + 4 * 4 * 4).fill(200);
    const [, idat] = chunks(encodePng(4, 4, view));
    const raw = inflateSync(idat.data);
    expect(raw.subarray(1, 17).every((b) => b === 200)).toBe(true);
  });

  it('preserves the alpha channel rather than flattening it', () => {
    const [, idat] = chunks(encodePng(2, 1, solid(2, 1, [10, 20, 30, 128])));
    expect(inflateSync(idat.data)[4]).toBe(128);
  });
});

describe('encodePng validation', () => {
  it('rejects a buffer that does not match the dimensions', () => {
    expect(() => encodePng(4, 4, new Uint8Array(10))).toThrow(/expected 64 bytes/);
  });

  it('is deterministic for identical input', () => {
    const px = solid(16, 16, [1, 2, 3, 4]);
    expect(encodePng(16, 16, px).equals(encodePng(16, 16, px))).toBe(true);
  });
});
