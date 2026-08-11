import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { HeaderFacts } from '../scoring/categories';

describe('DevTools Network Header Capture', () => {
  let requestListener: ((req: chrome.devtools.network.Request) => void) | null = null;
  let startHeaderCapture: () => void;
  let collectHeaderFacts: () => HeaderFacts | undefined;

  beforeEach(async () => {
    requestListener = null;
    vi.resetModules();

    const addListenerMock = vi.fn((fn: (req: chrome.devtools.network.Request) => void) => {
      requestListener = fn;
    });

    globalThis.chrome = {
      devtools: {
        network: {
          onRequestFinished: {
            addListener: addListenerMock,
          },
        },
      },
    } as unknown as typeof chrome;

    const mod = await import('./network');
    startHeaderCapture = mod.startHeaderCapture;
    collectHeaderFacts = mod.collectHeaderFacts;
  });

  it('returns undefined before any network requests are captured', () => {
    startHeaderCapture();
    expect(collectHeaderFacts()).toBeUndefined();
  });

  it('captures text assets and evaluates content compression', () => {
    startHeaderCapture();
    expect(requestListener).not.toBeNull();

    requestListener!({
      request: { url: 'http://localhost/app.js' },
      response: {
        status: 200,
        content: { mimeType: 'application/javascript' },
        headers: [
          { name: 'content-encoding', value: 'gzip' },
          { name: 'content-type', value: 'application/javascript' },
        ],
      },
    } as unknown as chrome.devtools.network.Request);

    const facts = collectHeaderFacts();
    expect(facts).toBeDefined();
    expect(facts?.compressionPresent).toBe(true);
    expect(facts?.cacheHeadersPresent).toBe(false);
  });

  it('captures static assets and evaluates cache control headers', () => {
    startHeaderCapture();
    expect(requestListener).not.toBeNull();

    requestListener!({
      request: { url: 'http://localhost/hero.png' },
      response: {
        status: 200,
        content: { mimeType: 'image/png' },
        headers: [{ name: 'cache-control', value: 'max-age=3600, immutable' }],
      },
    } as unknown as chrome.devtools.network.Request);

    const facts = collectHeaderFacts();
    expect(facts).toBeDefined();
    expect(facts?.compressionPresent).toBe(false);
    expect(facts?.cacheHeadersPresent).toBe(true);
  });

  it('accumulates both compression and cache header observations', () => {
    startHeaderCapture();

    requestListener!({
      request: { url: 'http://localhost/styles.css' },
      response: {
        status: 200,
        content: { mimeType: 'text/css' },
        headers: [{ name: 'content-encoding', value: 'br' }],
      },
    } as unknown as chrome.devtools.network.Request);

    requestListener!({
      request: { url: 'http://localhost/font.woff2' },
      response: {
        status: 200,
        content: { mimeType: 'font/woff2' },
        headers: [{ name: 'cache-control', value: 'public, max-age=31536000' }],
      },
    } as unknown as chrome.devtools.network.Request);

    const facts = collectHeaderFacts();
    expect(facts).toEqual({
      compressionPresent: true,
      cacheHeadersPresent: true,
    });
  });
});
