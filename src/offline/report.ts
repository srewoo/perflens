/** What a page did when it was reloaded with no network. Pure: protocol events in, facts out. */

export interface OfflineEvent {
  readonly method: string;
  readonly params: object;
}

export interface FailedRequest {
  readonly url: string;
  readonly type: string;
}

export interface OfflineReport {
  /** The page itself came back, whatever happened to the rest. */
  readonly opened: boolean;
  /** A service worker answered for the page. */
  readonly byServiceWorker: boolean;
  readonly requests: number;
  readonly failed: readonly FailedRequest[];
}

const MAX_FAILED = 30;

interface RequestEvent {
  readonly requestId: string;
  readonly type?: string;
  readonly request?: { readonly url: string };
  readonly response?: { readonly fromServiceWorker?: boolean };
  readonly canceled?: boolean;
}

export function summarizeOffline(events: readonly OfflineEvent[]): OfflineReport {
  const seen = new Map<string, FailedRequest>();
  const failed = new Set<string>();
  let page: string | null = null;
  let byServiceWorker = false;

  for (const { method, params } of events) {
    const e = params as RequestEvent;
    if (method === 'Network.requestWillBeSent' && e.request && /^https?:/.test(e.request.url)) {
      seen.set(e.requestId, { url: e.request.url, type: e.type ?? 'Other' });
      // The first document asked for is the page. Later ones are its iframes.
      if (page === null && e.type === 'Document') page = e.requestId;
    } else if (method === 'Network.responseReceived' && e.requestId === page) {
      byServiceWorker = e.response?.fromServiceWorker === true;
    } else if (method === 'Network.loadingFailed' && !e.canceled && seen.has(e.requestId)) {
      failed.add(e.requestId);
    }
  }

  return {
    opened: page !== null && !failed.has(page),
    byServiceWorker,
    requests: seen.size,
    failed: [...failed].slice(0, MAX_FAILED).map((id) => seen.get(id) as FailedRequest),
  };
}
