# Changelog

## 3.0.0

### Added
- **Try without it.** Any finding that names files can reload the page with and without them,
  twice each way, and show the measured difference beside the estimate.
- **Try the page while it is slowed.** A slowed-down Cold Run can stay slowed until you press
  Done, so your own clicks are measured under the same conditions.
- **Several runs at once.** A Cold Run can be repeated 3 or 5 times and reported as a median
  with its range.
- **Phone screen.** A Cold Run can use a phone's screen size, touch input and user agent.
- **Journey.** Record a flow through a site and get numbers for each page and route change.
- **Slower than usual.** An optional watch on allowed sites saves a reading of each visit and
  marks the toolbar icon when a page is clearly slower than it usually is.
- **Fix check.** After you copy a fix prompt, later readings say whether that finding is gone.
- The Long tasks tab names the script that ran during each task, with its function or trigger.
- Cold Run offers a machine speed (as it is, 2×, 4×, 6× slower) and a network (as it is, Fast
  4G, Slow 4G, 3G), chosen separately.
- "No network" reloads a page offline, says whether it opens and lists what failed.
- LCP, FCP and blocking time for route changes in single-page apps, on Chrome versions that
  report them.
- Performance budgets per site, with a pass or fail on every reading.
- Network waterfall, JavaScript error details, memory, unused CSS, iframes and third-party totals.
  Unused JavaScript too, before Chrome 159, which stopped letting extensions measure it.
- Names for runs, a trend by name, and files for sharing runs and budgets with a team.
- Trace export for Perfetto, and coding-agent prompts that name the cause and the conditions.
- A full report window that works without DevTools.
- Privacy policy, requirements and this changelog.

### Changed
- **PerfLens runs only on pages you choose.** It used to run on every page. Allow a site in
  Settings to measure it from the start of each load.
- **Scores are not comparable with 2.x.** Responsiveness now counts once, as the worse of
  INP and TBT. TBT covers the 2 seconds after load as well, and its curve was corrected. Older runs stay in History
  but are not compared with new ones.
- Slow 4G and Fast 4G use Chrome DevTools' request delays. They were too short before.
- Time savings no longer add up files that load at the same time.
- Cache state is read from the page's requests instead of assumed.
- "Clear site data" moved to Settings.
- Needs Chrome 125 or later.

### Fixed
- Slow connections are no longer all reported as 4G.
- Interactions under 104 ms count. A quick page used to look as if nobody had used it.
- History keeps one entry per page view, and drops unnamed passive readings before named runs
  and Cold Runs.
- Production apps on private network addresses get a score.
- Moving to a new query string, such as `?page=2`, counts as a route change.
- Every export blanks query values that look like credentials, and names the conditions.
- A slowed-down Cold Run that is cancelled part-way is not saved, and a saved one is shown as
  it was saved. Trends and regression tags never set runs taken under different conditions
  against each other.
- Page weight counts cached files and the page's own HTML, so a warm reload no longer reads
  as weightless and passes every weight budget.
- Passive readings are saved without needing an interaction first.
- The scoring page no longer says a score means the same as Lighthouse's.
