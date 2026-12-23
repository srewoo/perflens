# PerfLens privacy policy

Last updated: 23 December 2026. Applies to PerfLens 3.0 and later.

**PerfLens has no server, no account, no analytics and no telemetry.** What it measures stays
in your browser unless you save or send it yourself.

## What it reads, and when

- **Only pages you choose.** Clicking the icon gives a one-time reading of that page. You can
  also allow a single site, or all sites, so measuring starts with the page. Settings shows
  what you allowed and lets you withdraw it.
- **What a reading contains:** the page's address and title, timings, the addresses, sizes and
  timings of the files it loaded, short descriptions of the elements behind a metric, and the
  text of its JavaScript errors. PerfLens does not record what you type, form contents,
  cookies or passwords.

## What it stores, on this device only

| Stored | Until |
| --- | --- |
| Up to 20 readings per page address, 8 MB in total | You delete them, or newer ones replace them |
| Budgets, theme and other settings | You change them or remove PerfLens |
| Runs you opened from a teammate's file, and the name you share under | You delete them |
| Your Chrome UX Report API key, only if you enter one | You switch field data off |
| Which findings you copied a fix prompt for, for up to 50 pages | You press "Stop checking", or newer ones replace them |

These are kept in Chrome's extension storage, which is not encrypted. Anyone who can use
your computer account can read them. Removing PerfLens deletes all of it.

If you switch on **Tell me when a page gets slower** in Settings, PerfLens also saves a
reading of every visit to the sites you have allowed, so it can tell when one is slower than
usual. It is off until you switch it on, and the readings are part of the 20 per page above.

A Cold Run with **Phone screen** tells the site it is a phone for that one reload, by
changing the screen size and the browser's user agent. Nothing else about you is changed or
sent.

## What leaves your device

By default, nothing. There are two exceptions, and you start both:

1. **Field data (off by default).** If you switch it on and enter your own API key, PerfLens
   asks Google's Chrome UX Report about the site you are on. It sends the site's origin, such
   as `https://example.com`, the device type you picked and your key. If you separately choose
   "This URL", it sends the full page address. It never sends your readings.
   [Google's privacy policy](https://policies.google.com/privacy) covers what Google receives.
2. **Files and text you export.** They go only where you put them. Before saving or
   copying any of them, PerfLens removes URL fragments, and query values whose names look
   like credentials. It cannot recognise every secret, so check before you send.

## Permissions

| Permission | Used for |
| --- | --- |
| `activeTab`, `scripting` | Reading the page you open PerfLens on |
| `storage` | The table above |
| `debugger` | Slowing the machine or network, the offline check and the unused-code check. PerfLens attaches when you start one of these and detaches when it ends. Chrome shows a bar throughout. |
| Site access (optional) | Measuring a site from the moment a page starts loading |
| `browsingData` (optional) | The "Clear site data" button, for the current site only |

Chrome describes `debugger` at install as "Read and change all your data on all websites",
because the permission would allow it. PerfLens uses it only for the checks above.

## Your data is not sold or shared

PerfLens does not sell data, use it for advertising or credit decisions, or let anyone read
it. Its use of data follows the
[Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq),
including the Limited Use requirements.

## Changes and questions

Changes are listed in the changelog and dated here. For questions, use the support link on
the Chrome Web Store page.
