/** Pages no extension may read, whatever access the user has granted. */
export function isRestricted(url: string | undefined): boolean {
  if (!url) return true;
  return /^(chrome|edge|brave|about|view-source|devtools|chrome-extension|chrome-search):/.test(url)
    || url.startsWith('https://chromewebstore.google.com')
    || url.startsWith('https://chrome.google.com/webstore')
    || url.startsWith('https://microsoftedge.microsoft.com/addons');
}
