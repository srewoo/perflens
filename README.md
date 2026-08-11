# PerfLens

A **real-session performance observer** for Chrome (Manifest V3) — popup + DevTools panel.
PerfLens tells a QA engineer or developer, in under five seconds and without opening
Lighthouse, whether the page in front of them is healthy and what is hurting it most.

It measures the *actual* session the user is in (their device, network, cache state) and
turns raw Web Vitals into a small number of prioritised, explainable findings.

> PerfLens is **not** Lighthouse and never presents itself as Lighthouse. It is a field
> observer, not a lab audit.

### A note on the `PRD` and `R-*` citations in the code

Comments throughout `src/` cite requirement identifiers — `PRD F8`, `R-M7`, `NFR-7`,
`§8.2`. **The PRD itself is not in this repository**; it is the external spec of
record. The identifiers are still readable without it:

| Prefix | Meaning |
|---|---|
| `F1`–`F12` | The twelve features listed below — `F8` is Cold Run, `F9` is History, and so on |
| `R-M*` | Measurement requirements (what may be measured, and when a reading is invalid) |
| `R-U*` | Surface requirements (one data model, never a bare score without context) |
| `R-H*` | History requirements (per-URL cap, storage budget, comparability) |
| `R-P*` | Privacy requirements |
| `NFR-*` | Non-functional requirements — `NFR-6` is the 2MB package budget, `NFR-7` the accuracy gate |

If you add a citation, make sure the surrounding comment also says *what the rule is*,
so the code stays readable to someone who has never seen the PRD.

## Status — V1 complete

All PRD V1 features (F1–F12) implemented against their acceptance criteria, with **482 tests**
green — pure scoring/history logic, plus jsdom tests for the controller and overlay views (the
cold-run handshake, live refresh, load gating, and history writes are covered there, not just the
pure maths). Verified live end-to-end.

- ✅ **F1** Live Web Vitals (LCP/FCP/CLS/INP/TTFB/TBT-observed) refreshed while the surface is open, Navigation-Timing breakdown, LCP-element highlight on hover, soft-nav windows, `partial` handling, per-run delta
- ✅ **F2** PerfLens Score — weighted log-normal curve calibrated to HTTP Archive (so a sub-score means the same as Lighthouse's), INP redistribution + `provisional`, 90/50 bands, bundled "How is this calculated?" explainer that states the exact formula
- ✅ **F3** Four independent category scores (no composite grade) with confidence labels, each check-based score openable to its per-check evidence
- ✅ **F4** Resource diagnostics — per-type rollup, cross-origin blind-spot row, `≥` page weight, oversized/legacy/below-fold-lazy/rendered-vs-intrinsic images, render-blocking, redirect chains (≥2 hops via the DevTools HAR), slow and heavy third-party requests
- ✅ **F5** Accessibility scan (axe-core, lazy, user-triggered, gated on `load`, `a11y-scanned` tag, highlight-on-page per violation)
- ✅ **F6** Prioritised findings + root cause, ranked by impact ÷ effort, with a relative-priority meter so mixed-unit gains stay comparable
- ✅ **F7** Environment & build detection (MAIN-world probe) with dev-build score suppression
- ✅ **F8** Cold Run (cache-bypassing hard reload — never clears cookies, so you stay signed in) + a separate, confirmed Clear site data action; auto-captures the baseline after the reload, with the HTTP-cache platform-limit notice
- ✅ **F9** History (per-URL, `storage.local`, 50KB/run + 8MB LRU, duplicate-write suppression, comparison gating, side-by-side diff, per-URL and bulk deletion)
- ✅ **F10** Export — JSON / CSV / Markdown evidence brief (Blob download + clipboard)
- ✅ **F11** Popup (440px, pop-out to a resizable window) + DevTools panel with response-header analysis; settings screen with system/light/dark themes
- ✅ **F12** AI fix prompt (structured, editable, clipboard-only)
- ✅ **NFR-7** accuracy gate — the collector is diffed against the real `web-vitals` library over
  identical synthetic entries (`src/collector/accuracy.test.ts`), not against hand-written expected
  values. Verified to fail on the INP bug it was built to catch (release-blocking test)
- ✅ Least-privilege MV3 manifest, nothing web-accessible; warm-graphite + brass theme, light + dark

Every run tag that gates comparison (`provisional`, `partial`, `soft-nav`, `loading`, `forced`,
`a11y-scanned`, `backgrounded`, `bfcache`, `throttled`) is rendered with its reason, and no reading
taken before `load` is ever stored.

## Develop

```bash
npm install
npm test          # 482 tests: scoring, history, collector, jsdom controller + accuracy gate
npm run lint      # eslint, type-aware
npm run typecheck # strict TS, no emit
npm run build     # -> dist/ (loadable unpacked extension)
```

All four run on every push (`.github/workflows/ci.yml`), along with `npm run package`
— so a broken release script is caught before release day rather than on it.

### Load in Chrome

```bash
npm run build
```

Then: `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select `dist/`.

### Render the UI without Chrome

`dev/shots.html` mounts the real `renderRun` / `renderPanel` output against the demo
fixture in `dev/demo-run.ts`, outside the extension and outside Chrome:

```bash
npm run dev   # then open http://localhost:5178/dev/shots.html
```

It is the same harness `npm run store:shots` screenshots, so what you see is what
ships — edit the scenario in `dev/demo-run.ts` to try healthy, slow, provisional,
still-loading, partial, soft-nav or dev-build states. `dev/promo.html` does the same
for the two promo tiles.

For the parts that need real Chrome APIs — the cold-run handshake, live refresh,
storage — the jsdom controller tests in `src/ui/surface.test.ts` are the faster
loop; they cover those paths directly.

### Diagnostics

PerfLens degrades silently by design: it probes arbitrary pages, so unreadable
cross-origin stylesheets, opaque URLs, unsupported entry types and collectors on
navigated-away tabs are all expected. To see those decisions while developing, turn
on diagnostics from any extension context:

```js
chrome.storage.local.set({ 'perflens:debug': true })
```

Tolerated failures then report through `debugNote` (`src/shared/debug.ts`) with the
decision that was made, not just the error. It is off for users and costs one
boolean test when off.

## Package for the Chrome Web Store

```bash
npm run package   # build + store assets + zip
```

That runs three steps, each also usable on its own:

| Command | Output |
| --- | --- |
| `npm run build` | `dist/` — loadable unpacked |
| `npm run store:assets` | `store/` — listing copy, plus no-browser fallback images |
| `npm run zip` | `release/perflens-v<version>.zip` — the upload package |

### Store screenshots and promo tiles

```bash
npm run store:shots   # 5 screenshots + 2 promo tiles, captured from the real UI
```

`dev/shots.html` mounts the actual `renderRun` / `renderPanel` output against the
demo fixture in `dev/demo-run.ts` and Playwright screenshots it at exact store
dimensions — so the images cannot drift from the product, and a UI change shows up
in the next capture. `dev/promo.html` does the same for the two promo tiles, using
real type and an SVG mark instead of a drawn bitmap font.

Edit the scenario in `dev/demo-run.ts` and the framing/copy in `dev/shots.ts`.
Playwright is an optional devDependency (`npx playwright install chromium`);
without it, `store:assets` still draws dependency-free fallbacks. Captured assets
are never overwritten by the fallback generator.

The zip is deterministic (sorted entries, pinned timestamps), so an unchanged build
produces an identical checksum, and the packer fails the run if the package exceeds
the 2MB budget (NFR-6). Both `release/` and `store/` are gitignored — regenerate
them at release time, and keep real screenshots outside the repo.

Before submitting, replace `store/screenshots/placeholder-*.png` with real captures —
`store/README.md` has the full release checklist and `store/listing.md` carries the
listing copy and permission justifications.

## Architecture (MV3)

| Piece | File | Notes |
|---|---|---|
| Collector core | `src/collector/observers.ts` | Buffers Web Vitals; no analysis (PRD R-M7). Every buffer is capped — see below |
| Page audit | `src/collector/page-signals.ts` | Stateless DOM/markup/resource checks, read fresh per snapshot |
| Probe validation | `src/collector/env-hints.ts` | The `window.postMessage` trust boundary — validated, never trusted |
| Content script | `src/collector/content.ts` | `document_start`; answers snapshot requests |
| Messaging | `src/shared/messages.ts` | Serialisable collector ↔ UI contract, plus the two typed `send*` helpers |
| Data model | `src/shared/types.ts` | Single source of truth (R-U1) |
| Scoring | `src/scoring/score.ts` | Pure, tested — the accuracy gate (NFR-7) |
| Run builder | `src/scoring/build-run.ts` | Snapshot → scored `PerfRun` |
| Render | `src/ui/render.ts` + `src/ui/render/` | Pure `PerfRun` → HTML, shared by both surfaces |
| Overlays | `src/ui/overlays.ts` + `src/ui/overlays/` | Full-surface sub-views, split by subject |
| Controller | `src/ui/surface.ts` | Load → score → render → persist, live refresh, all actions |
| Field data | `src/ui/field-controller.ts` | CrUX consent, credential, lookup + per-session cache (the only network path) |
| History IO | `src/history/store.ts` | Serialised writes over `storage.local`; pure policy in `policy.ts` |
| Popup | `src/popup/` | Five-second verdict (F11) |
| Panel | `src/panel/` + `src/ui/panel-view.ts` | Depth surface: per-request table with headers, long tasks, history |
| Service worker | `src/background/service-worker.ts` | Clear site data (explicit action only), Cold Run orchestration + auto-capture |

State lives in `chrome.storage` as it is produced, never in service-worker memory (MV3, R3).

### Two invariants worth knowing before you change the collector or history

**The collector is bounded.** It runs in an always-on content script on every page, and
a page that is never navigated away from keeps emitting entries for as long as the tab
is open, so every buffer has a retention cap. Each cap is chosen so the *reported value
cannot change*: layout shifts stream through `ClsAccumulator` instead of being retained,
interactions keep only the slowest ten (as far as INP's percentile index can reach — the
true count is carried separately so pruning cannot move it), long tasks are retained
oldest-first because TBT only counts the load window, and shift sources are totalled per
element the way `rankShiftSources` would have totalled them anyway. `compute.test.ts`
pins the streaming CLS against the array implementation over randomised sequences; the
cap tests in `observers.test.ts` assert the reported metrics are unchanged at 500
interactions and 5000 shifts.

**History writes are serialised.** `chrome.storage` has no transactions, and there are
always several writers: an open surface stores every second, a manual refresh can land
on top of that, and the service worker's cold-run auto-capture writes on its own
schedule. `store.ts` chains every mutation through one promise, and merges by run id on
write so a concurrent write from another extension context is preserved rather than
overwritten. Overlapping writes previously kept only the last writer's run while
reporting success for all of them.

## Roadmap (V1.1 and beyond)

Per PRD §7, deliberately *not* in V1:

Shipped since: **CPU/network throttling** (Lighthouse's own profiles, gated from comparison against
un-throttled runs; needs the `debugger` permission, which Chrome forbids as optional, so it is
granted at install and attached only for a run you explicitly choose), a **differential accuracy gate** that
diffs the collector against the real `web-vitals` library over identical entries, **38 audit
checks** (up from 16, including document security headers in the panel), **long-task attribution** (per-script, via the Long Animation Frame API),
**calibrated scoring** (log-normal curves fitted to HTTP Archive, so a sub-score means the same thing
as Lighthouse's), **run aggregation** (median + IQR over comparable stored runs), and **opt-in CrUX
field data** — the privacy decision below was taken by making it off by default, origin-only, and
gated on an explicit consent dialog plus the user's own API key.

1. **V1.1** — network waterfall in the panel, performance budgets with pass/fail, console + JS error
   detail view, third-party rollup, filters and saved views
2. **V2** (needs new capability) — unused JS/CSS coverage (`chrome.debugger`), device emulation and
   CPU/network throttling (would fix the TBT calibration gap, at the cost of the `debugger`
   permission), CI/headless runner

