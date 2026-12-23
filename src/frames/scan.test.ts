import { describe, expect, it } from 'vitest';
import { summarizeFrames, type FrameReading } from './scan';

const frame = (over: Partial<FrameReading>): FrameReading => ({
  url: 'https://pay.example/', top: false, fcpMs: 1, lcpMs: 1, cls: 0, blockingMs: 0,
  requests: 0, transferBytes: 0, children: 0, ...over,
});

describe('summarizeFrames', () => {
  it('lists embedded frames slowest first, without the page or blank frames', () => {
    const { frames, unreadable } = summarizeFrames([
      frame({ top: true, url: 'https://acme.com/', children: 2 }),
      frame({ url: 'about:blank' }), frame({ lcpMs: 200 }), frame({ lcpMs: 900 }),
    ]);
    expect(frames.map((f) => f.lcpMs)).toEqual([900, 200]);
    expect(unreadable).toBe(0);
  });

  it('counts frames the browser would not let it read', () => {
    expect(summarizeFrames([frame({ top: true, children: 3 }), frame({})]).unreadable).toBe(2);
  });
});
