/** What a document's response headers say about how it is protected. */

export type HeaderList = readonly { readonly name: string; readonly value: string }[];

export function headerValue(headers: HeaderList, name: string): string | null {
  return headers.find((h) => h.name.toLowerCase() === name)?.value ?? null;
}

export function readSecurityHeaders(headers: HeaderList) {
  const csp = headerValue(headers, 'content-security-policy');
  const has = (name: string): boolean => headerValue(headers, name) !== null;
  return {
    hsts: has('strict-transport-security'),
    noSniff: (headerValue(headers, 'x-content-type-options') ?? '').toLowerCase().includes('nosniff'),
    // Either mechanism is a real defence, and CSP's is the modern one.
    frameProtection: has('x-frame-options') || (csp ?? '').includes('frame-ancestors'),
    referrerPolicy: has('referrer-policy'),
    csp: csp !== null,
    // Permitting unsafe-inline gives up most of what a CSP is for.
    cspUnsafe: /unsafe-inline|unsafe-eval/i.test(csp ?? ''),
    cookiesHardened: cookiesHardened(headers),
    versionLeak: leaksVersion(headers),
    // `no-store` on the document switches off the back/forward cache.
    noStore: (headerValue(headers, 'cache-control') ?? '').toLowerCase().includes('no-store'),
  };
}

/** Every cookie, not any: one unhardened session cookie is the whole exposure. */
function cookiesHardened(headers: HeaderList): boolean {
  return headers
    .filter((h) => h.name.toLowerCase() === 'set-cookie')
    // The DevTools Protocol joins repeated headers with newlines.
    .flatMap((h) => h.value.toLowerCase().split('\n'))
    .every((v) => v.includes('secure') && v.includes('httponly') && v.includes('samesite'));
}

/** Headers that hand an attacker the exact software version to look up. */
function leaksVersion(headers: HeaderList): boolean {
  return headers.some(({ name, value }) => {
    const n = name.toLowerCase();
    if (n === 'x-aspnet-version' || n === 'x-powered-by') return true;
    return n === 'server' && /\d+\.\d+/.test(value);
  });
}
