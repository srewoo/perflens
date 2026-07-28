// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { copyText, downloadText, timestampSlug } from './io';

describe('timestampSlug', () => {
  it('formats a timestamp as a filesystem-safe ISO slug', () => {
    const ts = new Date('2026-07-28T12:34:56.789Z').getTime();
    const slug = timestampSlug(ts);
    expect(slug).toBe('2026-07-28T12-34-56');
    expect(slug).not.toContain(':');
    expect(slug).not.toContain('.');
  });
});

describe('copyText', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('returns true when clipboard.writeText succeeds', async () => {
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, {
      clipboard: {
        writeText: writeTextMock,
      },
    });

    const result = await copyText('test data');
    expect(result).toBe(true);
    expect(writeTextMock).toHaveBeenCalledWith('test data');
  });

  it('returns false when clipboard.writeText fails', async () => {
    const writeTextMock = vi.fn().mockRejectedValue(new Error('Permission denied'));
    Object.assign(navigator, {
      clipboard: {
        writeText: writeTextMock,
      },
    });

    const result = await copyText('test data');
    expect(result).toBe(false);
  });

  it('returns false when clipboard API is undefined', async () => {
    Object.assign(navigator, { clipboard: undefined });
    const result = await copyText('test data');
    expect(result).toBe(false);
  });
});

describe('downloadText', () => {
  let createObjectURLMock: ReturnType<typeof vi.fn>;
  let revokeObjectURLMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    createObjectURLMock = vi.fn().mockReturnValue('blob:http://localhost/fake-uuid');
    revokeObjectURLMock = vi.fn();
    globalThis.URL.createObjectURL = createObjectURLMock;
    globalThis.URL.revokeObjectURL = revokeObjectURLMock;
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('creates a Blob URL, triggers anchor click, removes element, and revokes URL after 1s', () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    downloadText('report.json', 'application/json', '{"hello":"world"}');

    expect(createObjectURLMock).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);

    // Fast-forward timer by 1000ms for URL revocation
    vi.advanceTimersByTime(1000);
    expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:http://localhost/fake-uuid');
  });
});
