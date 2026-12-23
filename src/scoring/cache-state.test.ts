import { describe, expect, it } from 'vitest';
import type { ResourceEntry } from '../shared/snapshot';
import { snapshot } from '../test/fixtures';
import { cacheStateOf } from './cache-state';

type Delivery = NonNullable<ResourceEntry['delivery']>;

function page(...deliveries: Delivery[]): ReturnType<typeof snapshot> {
  return snapshot({
    resources: deliveries.map((delivery, i) => ({
      name: `https://acme.com/${i}.js`, initiatorType: 'script', transferSize: 0,
      encodedBodySize: 1, decodedBodySize: 1, duration: 1, startTime: 1,
      renderBlocking: false, crossOrigin: false, redirected: false, delivery,
    })),
  });
}

describe('cacheStateOf', () => {
  it('reads the state from where the bytes came from', () => {
    expect(cacheStateOf(page('network', 'network', 'network'))).toBe('cold');
    expect(cacheStateOf(page('cache', 'cache', 'cache', 'cache'))).toBe('warm');
    expect(cacheStateOf(page('cache', 'network', 'cache', 'network'))).toBe('mixed');
  });

  it('does not guess from resources whose origin is hidden, or from too few', () => {
    expect(cacheStateOf(page('unknown', 'unknown', 'unknown', 'cache'))).toBe('unknown');
    expect(cacheStateOf(page('cache', 'cache'))).toBe('unknown');
  });

  it('stays unknown where there was no page load to judge', () => {
    const cached = page('cache', 'cache', 'cache');
    expect(cacheStateOf({ ...cached, loaded: false })).toBe('unknown');
    expect(cacheStateOf({ ...cached, softNav: true })).toBe('unknown');
    expect(cacheStateOf({ ...cached, restoredFromCache: true })).toBe('unknown');
  });
});
