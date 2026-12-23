# Requirements

Comments in the code cite identifiers such as `PRD F8` or `R-M4`. The original product
document was never in this repository. **This list was reconstructed from those citations and
from what the code does**, so it records the rules as implemented and is not a copy of the
original. When the two disagree, the owner of the original decides.

## Features

| ID | Rule |
| --- | --- |
| F1 | Show LCP, INP, CLS, TBT, FCP and TTFB live, with a navigation breakdown, the LCP element, and the reason when a value is missing |
| F2 | Give a 0–100 performance score, and explain in the product how it is calculated |
| F3 | Score four categories separately, each with a confidence label |
| F4 | Report resource weight, images, render blocking, redirects and third parties, and say what the browser hid |
| F5 | Scan accessibility on request, never by itself |
| F6 | List findings by impact over effort, with one root cause |
| F7 | Detect the framework and development builds, and hold back the score on the latter unless the user asks for it |
| F8 | Cold Run: reload without the cache, keep the user signed in, optionally change machine and network. Clearing site data is a separate, confirmed action |
| F9 | Keep history per page, summarise it and compare runs |
| F10 | Export without a `downloads` permission |
| F11 | A popup for the verdict, a window and a DevTools panel for the detail |
| F12 | Prepare a prompt for a coding agent that the user can edit. PerfLens never sends it. Remember which findings were sent, and say on later readings whether each is gone |
| F13 | Measure a finding instead of estimating it: load the page with and without the files it names, in turn, and report a change only when it exceeds the gap between like loads |
| F14 | Repeat a Cold Run and report the median and range. Optionally keep the slowdown on while the user interacts, and optionally present a phone's screen and user agent |
| F15 | Record a journey: one set of numbers per page and route change, without reloading |
| F16 | Optionally save a reading of each visit to an allowed site and flag a page that is slower than its own usual |

## Measurement

| ID | Rule |
| --- | --- |
| R-M1 | Every score carries the conditions it was taken under |
| R-M2 | A route change is its own measurement and is never compared with a page load |
| R-M3 | No Lighthouse branding |
| R-M4 | A value that could not be measured is shown as missing with the reason, never as zero |
| R-M6 | Runs disturbed by an accessibility scan are tagged |
| R-M7 | The collector buffers as little as possible and does no analysis in the page |

## Interface, scoring and privacy

| ID | Rule |
| --- | --- |
| R-U1 | One data model and one renderer for every surface |
| R-U3 | Light, dark, or follow the system |
| R-U4 | Never a bare number: evidence and uncertainty are one click away |
| R-S1 | No single grade averaged across categories |
| R-P1 | Nothing is sent anywhere without explicit consent |

## History

| ID | Rule |
| --- | --- |
| R-H1 | 20 runs per page, 50 KB per run, 8 MB in total, oldest removed first |
| R-H2 | Compare only runs taken under the same conditions |
| R-H3 | Flag a change of more than 10% as a regression |
| R-H4 | Show storage used and allow deleting all of it |

## Limits

| ID | Rule |
| --- | --- |
| NFR-3 | The popup shows something useful within 300 ms |
| NFR-6 | The package stays under 2 MB. `npm run zip` fails above that |
| NFR-7 | Metrics agree with Google's `web-vitals` library. `src/collector/accuracy.test.ts` checks this |

Section numbers (`§8` scoring, `§10` required states, `§11` architecture) refer to the
original document.
