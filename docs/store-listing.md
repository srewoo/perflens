# Chrome Web Store listing

The source for the store's text. `npm run store:assets` copies it to `store/listing.md`.

## Name

PerfLens

## Summary (132 characters max)

See how fast the page you're on really is, what slows it down, and how it does on a slow phone, slow network or no network.

## Category

Developer Tools

## Description

PerfLens measures the page in front of you, in your own signed-in session, and names what to
fix first. No account and nothing to set up.

WHAT YOU GET
- Core Web Vitals and a score, with the element, script or phase behind each number
- Findings in order of what to fix first
- A network waterfall, JavaScript errors, memory, third parties and iframes
- Route changes in single-page apps, measured on their own
- Unused CSS
- Accessibility, best-practice and SEO checks, each with its evidence

PROVE A FIX BEFORE YOU WRITE IT
- Try without it: reload the page with and without a slow file and see the measured difference
- Run a Cold Run 3 or 5 times and get the median, not one noisy reading
- After your coding agent applies a fix, PerfLens tells you whether the finding is gone

TEST OTHER CONDITIONS
Reload the page as a slower machine (2×, 4× or 6×), on a slower network (Fast 4G, Slow 4G
or 3G) or with a phone's screen. Keep it slowed while you click around, so your own
interactions are measured on the slow phone. Choose No network to see whether the page still
opens and what breaks.

FOLLOW A WHOLE FLOW
Record a journey such as sign in, dashboard, report, and get numbers for every step. Ask
PerfLens to watch the sites you allow and flag a page that has become slower than usual.

KEEP IT FAST
- Set a budget per site and see at once when a page goes over it
- Name your runs and compare before and after
- Share runs and budgets with your team as a file
- Copy an evidence brief for a ticket, or a detailed prompt for your coding agent

PRIVATE
PerfLens has no server and no analytics. Your readings stay in your browser. One optional
feature, off by default, compares a site with Google's Chrome UX Report using your own key.
It sends the site's address and never your readings.

ABOUT THE INSTALL WARNING
Slowing a page down or taking it offline needs Chrome's debugger permission, and Chrome
describes that as access to all websites. PerfLens attaches only when you start one of those
checks, and Chrome shows a bar until it is done.

## Permission justifications

| Permission | Justification |
| --- | --- |
| `activeTab` | Reads the page the user opens PerfLens on, and only then. |
| `scripting` | Starts the bundled measuring script, and the bundled axe-core accessibility scan on request. All code ships in the package. |
| `storage` | Keeps readings, budgets and settings on the device. |
| `debugger` | The only API that can slow the CPU or network, emulate a phone screen, refuse chosen files for a with-and-without comparison, emulate being offline or measure unused code. Attached when the user starts one of those checks, detached when it ends. It cannot be an optional permission. |
| `browsingData` (optional) | The "Clear site data" button. Limited to the current origin and confirmed first. |
| `http://*/*`, `https://*/*` (optional) | Requested per site, or for all sites, when the user asks PerfLens to measure from the start of the page load. |

## Single purpose

Measure and explain the performance of the page the user is on.

## Data usage disclosures

- Website content and web history: handled on the device to produce readings. Not collected.
- With the optional field-data feature on, the current site's origin, or its full URL if the
  user picks that, is sent to Google's Chrome UX Report API.
- No remote code. No sale or transfer of data. Privacy policy: `PRIVACY.md`.
