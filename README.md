# PerfLens

A Chrome extension that measures the page you are on, in your own session, and says what to
fix first.

- **Popup:** score, Core Web Vitals and the top findings.
- **Full report**, in its own window or in DevTools: waterfall, resources, findings, errors,
  memory, unused code, iframes and history.
- **Cold Run:** reload without the cache, as a slower machine, on a slower network or with no
  network at all.
- **Budgets, named runs and shared files**, so a team can hold a page to the same limits.

PerfLens is not Lighthouse. Lighthouse loads a page in a controlled lab. PerfLens reads the
session in front of you, including pages behind a sign-in. The numbers can differ, and
[how scoring works](public/how-scoring.html) explains why.

## Install from source

```bash
npm install
npm run build
```

Open `chrome://extensions`, switch on **Developer mode**, choose **Load unpacked** and pick
`dist/`. Needs Node 22.2 or later to build.

At install Chrome warns that PerfLens can "Access the page debugger backend" and "Read and
change all your data on all websites". Both come from the `debugger` permission, which is the
only way to slow a page down or take it offline, and which Chrome does not allow as optional.
PerfLens attaches only while you run one of those checks. Without your permission it reads
nothing else: see the [privacy policy](PRIVACY.md).

## Browser support

| Browser | |
| --- | --- |
| Chrome 125+ | Supported |
| Edge | Supported. The end-to-end tests also run there |
| Firefox, Safari | No. They do not report layout shifts and long tasks, which the score needs |

## Limits worth knowing

- One reading is a sample. Take several, and use the median in History.
- "4× slower" is relative to your computer, so two people's results are close, not equal.
- LCP and FCP for a route change need a recent Chrome, and a click or key press that caused it.
- Unused JavaScript is measured only before Chrome 159. Later versions keep that from extensions, so
  PerfLens reports unused CSS and points to the DevTools Coverage tab.
- Response headers are visible only in the DevTools panel. Elsewhere those checks say unknown.
- Sharing is by file. PerfLens has no server.

## Develop

| Command | |
| --- | --- |
| `npm test` | Unit and interface tests, including the accuracy check against `web-vitals` |
| `npm run e2e` | Builds the extension and drives it in real Chromium. `PERFLENS_CHANNEL=msedge` uses Edge |
| `npm run lint`, `npm run typecheck` | Static checks |
| `npm run dev` | Then open `http://localhost:5178/dev/shots.html` for the interface with demo data |
| `npm run package` | Build, store files and `release/perflens-v<version>.zip` |
| `npm run store:shots` | Store screenshots from the real interface |

The end-to-end tests need `npx playwright install chromium` once. They add site access to a
temporary copy of the manifest, because automation cannot click Chrome's permission prompt.

To see which failures PerfLens tolerated while reading a page, run
`chrome.storage.local.set({ 'perflens:debug': true })` from one of its own pages.

## How it fits together

| Folder | |
| --- | --- |
| `src/collector` | Runs in the page. Buffers timings, does no analysis |
| `src/access` | Site permissions, and starting the collector |
| `src/background` | Service worker: Cold Run, offline check, coverage, clearing site data |
| `src/scoring` | Snapshot to scored run. Pure |
| `src/budgets`, `src/history`, `src/team` | Limits, stored runs, shared files |
| `src/network`, `src/coverage`, `src/frames`, `src/offline` | Headers, unused code, iframes, offline results |
| `src/field` | Chrome UX Report lookup, the only request PerfLens makes |
| `src/ui` | Rendering and actions, shared by the popup, report window and DevTools panel |

Two rules to keep:

- **The collector is bounded.** A page can stay open all day, so every buffer has a cap,
  chosen so that the reported value cannot change.
- **History writes go through one queue** in `src/history/store.ts`. `chrome.storage` has no
  transactions, and overlapping writes would lose runs.

Identifiers in comments, such as `R-H2`, are listed in [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md).
Releases are in the [changelog](CHANGELOG.md), store text in [docs/store-listing.md](docs/store-listing.md).
