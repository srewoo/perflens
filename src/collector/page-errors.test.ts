// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { MAX_ERRORS, sanitizeEnvHints } from './env-hints';
import { PageErrors } from './page-errors';

function rejection(reason: unknown): Event {
  return Object.assign(new Event('unhandledrejection'), { reason });
}

describe('page errors', () => {
  it('records an uncaught error with where it came from', () => {
    const errors = new PageErrors(window);
    window.dispatchEvent(new ErrorEvent('error', {
      message: 'x is not a function', filename: 'https://acme.com/app.js', lineno: 42,
    }));
    expect(errors.entries()).toMatchObject([
      { kind: 'error', message: 'x is not a function', source: 'https://acme.com/app.js', line: 42 },
    ]);
    expect(errors.count).toBe(1);
  });

  it('describes whatever a promise was rejected with', () => {
    const errors = new PageErrors(window);
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    for (const reason of [new TypeError('nope'), 'plain', { code: 7 }, undefined, circular]) {
      window.dispatchEvent(rejection(reason));
    }
    expect(errors.entries().map((e) => e.message)).toEqual([
      'TypeError: nope', 'plain', '{"code":7}', 'undefined', 'unhandled rejection',
    ]);
  });

  it('records a failed subresource without counting it as a script error', () => {
    const errors = new PageErrors(window);
    const img = document.body.appendChild(document.createElement('img'));
    img.src = 'https://acme.com/missing.png';
    img.dispatchEvent(new Event('error'));
    expect(errors.entries()).toMatchObject([{ kind: 'resource', source: 'https://acme.com/missing.png' }]);
    expect(errors.count).toBe(0);
  });

  it('keeps counting past the cap on retained detail', () => {
    const errors = new PageErrors(window);
    for (let i = 0; i < MAX_ERRORS + 5; i++) window.dispatchEvent(rejection(`e${i}`));
    expect(errors.entries()).toHaveLength(MAX_ERRORS);
    expect(errors.count).toBe(MAX_ERRORS + 5);
  });
});

describe('errors crossing the page boundary', () => {
  it('drops malformed entries and truncates long text', () => {
    const hints = sanitizeEnvHints({
      errors: [
        null, 'text', { kind: 'nonsense', message: 'x' },
        { kind: 'error', message: 'm'.repeat(5000), source: 9, line: -4, atMs: NaN },
      ],
    });
    expect(hints?.errors).toEqual([
      { kind: 'error', message: 'm'.repeat(300), source: '', line: null, atMs: 0 },
    ]);
  });

  it('caps the list so the page cannot size a stored run', () => {
    const errors = Array.from({ length: 500 }, () => ({ kind: 'error', message: 'x' }));
    expect(sanitizeEnvHints({ errors })?.errors).toHaveLength(MAX_ERRORS);
  });
});
