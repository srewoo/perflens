import { describe, expect, it } from 'vitest';
import { createHeaderLog, type ResponseRecord } from './header-log';

const response = (url: string, over: Partial<ResponseRecord> = {}): ResponseRecord =>
  ({ url, status: 200, mime: 'text/html', headers: [], ...over });
const redirect = (url: string, to: string): ResponseRecord =>
  response(url, { status: 301, headers: [{ name: 'Location', value: to }] });

describe('createHeaderLog', () => {
  it('starts clean on a new page but remembers the redirects that led there', () => {
    const log = createHeaderLog();
    log.record(response('https://old.com/', { headers: [{ name: 'Strict-Transport-Security', value: 'x' }] }));
    log.record(redirect('http://new.com/', 'https://new.com/'));
    log.record(redirect('https://new.com/', '/home'));
    log.reset('https://new.com/home');
    log.record(response('https://new.com/home'));
    expect(Object.keys(log.map())).toEqual(['https://new.com/home']);
    expect(log.map()['https://new.com/home']?.redirectHops).toBe(2);
    // The previous page's HSTS header must not pass this one.
    expect(log.facts()).toMatchObject({ hsts: false });
  });

  it('survives a redirect loop', () => {
    const log = createHeaderLog();
    log.record(redirect('https://a.com/', 'https://b.com/'));
    log.record(redirect('https://b.com/', 'https://a.com/'));
    expect(log.map()['https://a.com/']?.redirectHops).toBe(1);
  });

  it('says nothing before it has seen anything', () => {
    expect(createHeaderLog().facts()).toBeUndefined();
  });
});
