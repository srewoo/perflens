import { CLEARABLE_CATEGORIES, type ClearCategory, type ClearResult } from '../shared/messages';

/** Clears one origin's site data. Only the confirmed "Clear site data" action calls it. */
export async function clearSiteData(origin: string): Promise<ClearResult> {
  const perCategory = {} as Record<ClearCategory, boolean>;
  for (const category of CLEARABLE_CATEGORIES) {
    try {
      await chrome.browsingData.remove({ origins: [origin] }, { [category]: true });
      perCategory[category] = true;
    } catch {
      // Some types cannot be cleared for a single origin. The dialog says which.
      perCategory[category] = false;
    }
  }
  return { perCategory, origin };
}
