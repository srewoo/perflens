import { describe, expect, it } from 'vitest';
import {
  MACHINES, NETWORKS, THROTTLE_PROFILES, conditionsOf, cpuSlowed, describeThrottle, profileOf,
} from './throttle';

describe('throttle profiles', () => {
  it('has one name for every machine and network pair', () => {
    expect(new Set(THROTTLE_PROFILES).size).toBe(MACHINES.length * NETWORKS.length);
    expect(profileOf('full', 1)).toBe('none');
    expect(THROTTLE_PROFILES).toContain('slow-4g-4x');
    expect(THROTTLE_PROFILES).toContain('fast-4g-2x');
  });

  it("uses Chrome DevTools' network numbers, which are Lighthouse's for Slow 4G", () => {
    expect(conditionsOf('slow-4g-1x').network.conditions)
      .toEqual({ latencyMs: 562.5, downloadBps: 180_000, uploadBps: 84_375 });
    expect(conditionsOf('3g-1x').network.conditions)
      .toEqual({ latencyMs: 2000, downloadBps: 50_000, uploadBps: 50_000 });
    expect(conditionsOf('none').network.conditions).toBeNull();
  });

  it('describes only what was slowed', () => {
    expect(describeThrottle('none')).toBe('not slowed down');
    expect(describeThrottle('3g-1x')).toBe('3G');
    expect(describeThrottle('full-6x')).toBe('CPU 6× slower');
    expect(describeThrottle('slow-4g-4x')).toBe('Slow 4G, CPU 4× slower');
  });

  it('knows a slow network from a slow processor', () => {
    expect(cpuSlowed('3g-1x')).toBe(false);
    expect(cpuSlowed('full-2x')).toBe(true);
  });
});
