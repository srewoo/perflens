/**
 * A mid-range Android phone: its screen, touch input and user agent. The processor and
 * network are slowed separately, because a phone on wifi is still a phone.
 */
const SCREEN = { width: 412, height: 915, deviceScaleFactor: 2.625, mobile: true } as const;

type Send = (method: string, params?: object) => Promise<unknown>;

/** Chrome's own version in a phone's user agent, so sites see a browser that exists. */
export function phoneUserAgent(desktop: string): string {
  const version = /Chrome\/([\d.]+)/.exec(desktop)?.[1] ?? '125.0.0.0';
  return `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version} Mobile Safari/537.36`;
}

export async function emulatePhone(send: Send): Promise<void> {
  await send('Emulation.setDeviceMetricsOverride', SCREEN);
  await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await send('Emulation.setUserAgentOverride', {
    userAgent: phoneUserAgent(navigator.userAgent),
    platform: 'Linux armv81',
    userAgentMetadata: {
      platform: 'Android', platformVersion: '10', architecture: '', model: 'K', mobile: true,
    },
  });
}
