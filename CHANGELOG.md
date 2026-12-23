# Changelog

## 3.0.0

### Added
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
- **Scores are not comparable with 2.x.** Responsiveness now counts once, as INP or as TBT
  until there is an interaction, and the TBT curve was corrected. Older runs stay in History
  but are not compared with new ones.
- Slow 4G and Fast 4G use Chrome DevTools' request delays. They were too short before.
- Time savings no longer add up files that load at the same time.
- Cache state is read from the page's requests instead of assumed.
- "Clear site data" moved to Settings.
- Needs Chrome 125 or later.

### Fixed
- Slow connections are no longer all reported as 4G.
- The scoring page no longer says a score means the same as Lighthouse's.
