/** A page that never finishes loading must not hold the debugger forever. */
const LOAD_TIMEOUT_MS = 30_000;

/** Resolves at the tab's next completed load, or false if it takes too long. */
export function nextLoad(tabId: number, timeoutMs = LOAD_TIMEOUT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (loaded: boolean): void => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve(loaded);
    };
    const listener = (id: number, info: chrome.tabs.TabChangeInfo): void => {
      if (id === tabId && info.status === 'complete') done(true);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    chrome.tabs.onUpdated.addListener(listener);
  });
}
