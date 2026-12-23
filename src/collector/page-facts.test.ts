// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { isRestricted } from '../shared/restricted';
import { heapSample, networkKind } from './device';
import { routeKey } from './measurement-window';
import { deliveryOf } from './resource-log';

const connection = (value: unknown): void => {
  Object.defineProperty(navigator, 'connection', { configurable: true, value });
};

afterEach(() => connection(undefined));

describe('networkKind', () => {
  it.each([
    [{ effectiveType: '3g', type: 'wifi' }, '3g'],
    [{ effectiveType: '2g' }, '2g'],
    [{ effectiveType: '4g', type: 'wifi' }, 'wifi'],
    [{ effectiveType: '4g' }, '4g'],
    [{ effectiveType: '5g' }, 'unknown'],
    [undefined, 'unknown'],
  ])('reads %o as %s', (value, kind) => {
    connection(value);
    expect(networkKind()).toBe(kind);
  });
});

describe('heapSample', () => {
  it('says nothing where the browser does not report it', () => {
    expect(heapSample()).toBeNull();
  });
});

describe('routeKey', () => {
  it('changes with the path or a router hash, not with a query or an anchor', () => {
    const base = routeKey('https://a.test/x');
    expect(routeKey('https://a.test/x?sort=1#top')).toBe(base);
    expect(routeKey('https://a.test/y')).not.toBe(base);
    expect(routeKey('https://a.test/x#/settings')).not.toBe(base);
  });
});

describe('deliveryOf', () => {
  it('does not call a hidden size a cache hit', () => {
    expect(deliveryOf({ transferSize: 10, decodedBodySize: 20 })).toBe('network');
    expect(deliveryOf({ transferSize: 0, decodedBodySize: 20 })).toBe('cache');
    expect(deliveryOf({ transferSize: 0, decodedBodySize: 0 })).toBe('unknown');
    expect(deliveryOf({ transferSize: 0, decodedBodySize: 0, deliveryType: 'cache' })).toBe('cache');
  });
});

describe('isRestricted', () => {
  it('knows the pages Chrome keeps extensions out of', () => {
    for (const url of [undefined, 'chrome://settings', 'https://chromewebstore.google.com/x', 'about:blank']) {
      expect(isRestricted(url)).toBe(true);
    }
    expect(isRestricted('https://a.test/')).toBe(false);
  });
});
