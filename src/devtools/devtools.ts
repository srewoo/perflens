/**
 * Registers the PerfLens DevTools panel — the depth surface (per-request table
 * with response headers, long tasks, history, full findings), implemented in
 * src/panel and src/ui/panel-view.ts.
 */
chrome.devtools.panels.create('PerfLens', '', 'src/panel/index.html', () => {
  // Panel created.
});
