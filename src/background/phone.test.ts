import { describe, expect, it, vi } from 'vitest';
import { emulatePhone, phoneUserAgent } from './phone';

describe('phone emulation', () => {
  it('keeps the real Chrome version in the phone user agent', () => {
    const ua = phoneUserAgent('Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/159.0.8154.108 Safari/537.36');
    expect(ua).toContain('Chrome/159.0.8154.108 Mobile Safari');
    expect(ua).toContain('Android');
    expect(phoneUserAgent('something else')).toContain('Chrome/125.0.0.0');
  });

  it('sets the screen, touch and user agent', async () => {
    const send = vi.fn(async (_method: string, _params?: object) => undefined);
    await emulatePhone(send);
    expect(send.mock.calls.map(([method]) => method)).toEqual([
      'Emulation.setDeviceMetricsOverride', 'Emulation.setTouchEmulationEnabled',
      'Emulation.setUserAgentOverride',
    ]);
    expect(send.mock.calls[0]?.[1]).toMatchObject({ width: 412, mobile: true });
  });
});
