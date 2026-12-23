import { debugNote } from '../shared/debug';

/** Host access the user can grant, and what PerfLens does with it. */

export type GrantScope = 'site' | 'all';

export const ALL_SITES: readonly string[] = ['http://*/*', 'https://*/*'];

/** Match pattern covering a page's host. Null for pages Chrome never lets us read. */
export function sitePattern(url: string): string | null {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'http:' || protocol === 'https:' ? `${protocol}//${hostname}/*` : null;
  } catch {
    return null;
  }
}

/** Chrome accepts this only from a user gesture, so call it before awaiting anything. */
export async function requestAccess(url: string, scope: GrantScope): Promise<boolean> {
  const pattern = sitePattern(url);
  if (scope === 'site' && !pattern) return false;
  try {
    return await chrome.permissions.request({
      origins: scope === 'all' ? [...ALL_SITES] : [pattern as string],
    });
  } catch (error) {
    debugNote('host access request rejected', error);
    return false;
  }
}

export async function revokeAccess(url: string, scope: GrantScope): Promise<void> {
  const pattern = sitePattern(url);
  const origins = scope === 'all' ? [...ALL_SITES] : pattern ? [pattern] : [];
  if (origins.length === 0) return;
  try {
    await chrome.permissions.remove({ origins });
  } catch (error) {
    debugNote('host access could not be removed', error);
  }
}

export interface AccessStatus {
  readonly site: boolean;
  readonly all: boolean;
}

export async function accessStatus(url: string): Promise<AccessStatus> {
  const pattern = sitePattern(url);
  try {
    const [site, all] = await Promise.all([
      pattern ? chrome.permissions.contains({ origins: [pattern] }) : Promise.resolve(false),
      chrome.permissions.contains({ origins: [...ALL_SITES] }),
    ]);
    return { site, all };
  } catch (error) {
    debugNote('access status unavailable', error);
    return { site: false, all: false };
  }
}

export async function requestBrowsingData(): Promise<boolean> {
  try {
    return await chrome.permissions.request({ permissions: ['browsingData'] });
  } catch (error) {
    debugNote('browsingData request rejected', error);
    return false;
  }
}
