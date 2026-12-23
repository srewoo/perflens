import { describe, expect, it } from 'vitest';
import { summarizeOffline, type OfflineEvent } from './report';

const sent = (requestId: string, url: string, type: string): OfflineEvent =>
  ({ method: 'Network.requestWillBeSent', params: { requestId, type, request: { url } } });
const failed = (requestId: string, canceled = false): OfflineEvent =>
  ({ method: 'Network.loadingFailed', params: { requestId, canceled } });
const answered = (requestId: string, fromServiceWorker: boolean): OfflineEvent =>
  ({ method: 'Network.responseReceived', params: { requestId, response: { fromServiceWorker } } });

describe('summarizeOffline', () => {
  it('says the page did not open when its document failed', () => {
    expect(summarizeOffline([sent('1', 'https://a.test/', 'Document'), failed('1')])).toEqual({
      opened: false, byServiceWorker: false, requests: 1,
      failed: [{ url: 'https://a.test/', type: 'Document' }],
    });
  });

  it('reports what broke on a page a service worker opened', () => {
    const report = summarizeOffline([
      sent('1', 'https://a.test/', 'Document'), answered('1', true),
      sent('2', 'https://a.test/api', 'Fetch'), failed('2'),
      sent('3', 'https://a.test/frame', 'Document'), failed('3'),
    ]);
    expect(report).toMatchObject({ opened: true, byServiceWorker: true, requests: 3 });
    expect(report.failed.map((f) => f.type)).toEqual(['Fetch', 'Document']);
  });

  it('ignores cancelled requests and data URLs', () => {
    expect(summarizeOffline([
      sent('1', 'https://a.test/', 'Document'), sent('2', 'data:image/png,x', 'Image'), failed('2'),
      sent('3', 'https://a.test/old', 'Fetch'), failed('3', true),
    ])).toMatchObject({ opened: true, requests: 2, failed: [] });
  });

  it('claims nothing when no page was asked for', () => {
    expect(summarizeOffline([]).opened).toBe(false);
  });
});
