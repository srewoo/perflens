import { describe, it, expect } from 'vitest';
import { detectEnvironment, shouldSuppressScore } from './environment';
import type { EnvHints } from '../shared/messages';
import { env } from '../test/fixtures';

const noHints: EnvHints = env();

describe('detectEnvironment', () => {
  it('flags localhost + HMR as a high-confidence dev build', () => {
    const env = detectEnvironment({
      url: 'http://localhost:3000/',
      env: { ...noHints, frameworks: ['React'], hmr: true, devGlobals: ['react-renderers'] },
      resources: [],
    });
    expect(env.build).toBe('development');
    expect(env.confidence).toBe('high');
    expect(env.framework).toBe('React');
    expect(shouldSuppressScore(env, false)).toBe(true);
  });

  it('does not suppress when the user forces a score', () => {
    const env = detectEnvironment({ url: 'http://localhost/', env: { ...noHints, hmr: true }, resources: [] });
    expect(shouldSuppressScore(env, true)).toBe(false);
  });

  it('treats a plain https site with a framework as production-like', () => {
    const env = detectEnvironment({
      url: 'https://shop.acme.com/',
      env: { ...noHints, frameworks: ['Next.js'] },
      resources: [{ name: 'https://shop.acme.com/app.js', initiatorType: 'script', transferSize: 50000, encodedBodySize: 50000, decodedBodySize: 150000, duration: 100, startTime: 0, renderBlocking: false, crossOrigin: false, redirected: false }],
    });
    expect(env.build).toBe('production-like');
    expect(shouldSuppressScore(env, false)).toBe(false);
  });

  it('treats a staging hostname as a lower-confidence dev signal', () => {
    const env = detectEnvironment({ url: 'https://qa.acme.com/', env: noHints, resources: [] });
    expect(env.signals.some((s) => /staging hostname/.test(s))).toBe(true);
  });
});
