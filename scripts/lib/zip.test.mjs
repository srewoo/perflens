import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, zip } from './zip.mjs';

const entry = (name, text) => ({ name, data: Buffer.from(text, 'utf8') });

/** Reads the End Of Central Directory record, which every reader locates first. */
function eocd(buf) {
  const at = buf.length - 22;
  expect(buf.readUInt32LE(at)).toBe(0x06054b50);
  return {
    entries: buf.readUInt16LE(at + 10),
    cdSize: buf.readUInt32LE(at + 12),
    cdOffset: buf.readUInt32LE(at + 16),
  };
}

describe('crc32', () => {
  it('matches the published check value for "123456789"', () => {
    // The CRC-32 spec's own check vector — if the table or seed drifts, every
    // archive still looks structurally fine but fails integrity checks.
    expect(crc32(Buffer.from('123456789', 'ascii'))).toBe(0xcbf43926);
  });

  it('is 0 for empty input', () => {
    expect(crc32(Buffer.alloc(0))).toBe(0);
  });

  it('returns an unsigned 32-bit value for high-bit-heavy input', () => {
    const c = crc32(Buffer.from([0xff, 0xff, 0xff, 0xff]));
    expect(c).toBeGreaterThanOrEqual(0);
    expect(c).toBeLessThanOrEqual(0xffffffff);
  });
});

describe('zip structure', () => {
  it('records every entry once in the central directory', () => {
    const buf = zip([entry('a.txt', 'aaa'), entry('b/c.txt', 'ccc')]);
    expect(eocd(buf).entries).toBe(2);
  });

  it('points the central directory at a real signature', () => {
    const buf = zip([entry('a.txt', 'hello')]);
    const { cdOffset, cdSize } = eocd(buf);
    expect(buf.readUInt32LE(cdOffset)).toBe(0x02014b50);
    expect(cdOffset + cdSize).toBe(buf.length - 22);
  });

  it('starts with a local file header', () => {
    expect(zip([entry('a.txt', 'x')]).readUInt32LE(0)).toBe(0x04034b50);
  });

  it('produces a valid empty archive', () => {
    const buf = zip([]);
    expect(buf.length).toBe(22);
    expect(eocd(buf).entries).toBe(0);
  });

  it('flags UTF-8 names so non-ASCII paths are not mojibake', () => {
    const buf = zip([entry('café.txt', 'x')]);
    expect(buf.readUInt16LE(6) & 0x0800).toBe(0x0800);
  });

  it('marks entries as regular 0644 files, not 0000', () => {
    const buf = zip([entry('a.txt', 'x')]);
    const { cdOffset } = eocd(buf);
    // Unix mode lives in the high 16 bits of the external attributes.
    expect(buf.readUInt32LE(cdOffset + 38) >>> 16).toBe(0o100644);
  });
});

describe('zip compression choice', () => {
  it('deflates compressible data', () => {
    const data = Buffer.from('a'.repeat(4096), 'utf8');
    const buf = zip([{ name: 'a.txt', data }]);
    expect(buf.readUInt16LE(8)).toBe(8); // method: deflate
    expect(buf.readUInt32LE(18)).toBeLessThan(data.length);
    expect(buf.readUInt32LE(22)).toBe(data.length); // uncompressed size preserved
  });

  it('stores incompressible data rather than growing it', () => {
    // A short random-ish string deflates larger than it started; claiming
    // deflate there would make the archive bigger for no reason.
    const data = Buffer.from([0x8f, 0x2c, 0xd1, 0x03]);
    const buf = zip([{ name: 'a.bin', data }]);
    expect(buf.readUInt16LE(8)).toBe(0); // method: store
    expect(buf.readUInt32LE(18)).toBe(data.length);
  });

  it('round-trips deflated content back to the original bytes', () => {
    const data = Buffer.from('performance'.repeat(200), 'utf8');
    const buf = zip([{ name: 'a.txt', data }]);
    const nameLen = buf.readUInt16LE(26);
    const body = buf.subarray(30 + nameLen, 30 + nameLen + buf.readUInt32LE(18));
    expect(inflateRawSync(body).equals(data)).toBe(true);
  });

  it('agrees between the local header and the central directory', () => {
    const buf = zip([entry('a.txt', 'hello world hello world')]);
    const { cdOffset } = eocd(buf);
    expect(buf.readUInt32LE(cdOffset + 16)).toBe(buf.readUInt32LE(14)); // crc
    expect(buf.readUInt32LE(cdOffset + 20)).toBe(buf.readUInt32LE(18)); // compressed
    expect(buf.readUInt32LE(cdOffset + 24)).toBe(buf.readUInt32LE(22)); // uncompressed
    expect(buf.readUInt16LE(cdOffset + 10)).toBe(buf.readUInt16LE(8));  // method
  });
});

describe('zip determinism', () => {
  it('is byte-identical across runs of the same input', () => {
    const build = () => zip([entry('a.txt', 'aaa'), entry('b.txt', 'bbb')]);
    expect(build().equals(build())).toBe(true);
  });

  it('pins timestamps so wall-clock time cannot leak into the bytes', () => {
    const buf = zip([entry('a.txt', 'x')]);
    expect(buf.readUInt16LE(10)).toBe(0);      // mod time
    expect(buf.readUInt16LE(12)).toBe(0x0021); // mod date: 1980-01-01
  });

  it('changes when the content changes', () => {
    expect(zip([entry('a.txt', 'aaa')]).equals(zip([entry('a.txt', 'aab')]))).toBe(false);
  });
});

describe('zip interoperability', () => {
  // The real acceptance test: an independent implementation must accept it,
  // because the Web Store's unpacker is not this code.
  const unzip = (args) => execFileSync('unzip', args, { encoding: 'buffer' });

  it('passes `unzip -t` and extracts the original content', () => {
    const dir = mkdtempSync(join(tmpdir(), 'perflens-zip-'));
    const file = join(dir, 'out.zip');
    writeFileSync(file, zip([
      entry('manifest.json', JSON.stringify({ manifest_version: 3 })),
      entry('assets/big.js', 'console.log(1);'.repeat(500)),
      entry('nested/deep/file.txt', 'deep'),
    ]));

    expect(unzip(['-t', file]).toString()).toContain('No errors detected');
    expect(unzip(['-p', file, 'manifest.json']).toString()).toBe('{"manifest_version":3}');
    expect(unzip(['-p', file, 'nested/deep/file.txt']).toString()).toBe('deep');
    expect(unzip(['-p', file, 'assets/big.js']).toString()).toBe('console.log(1);'.repeat(500));
  });
});
