# Shevato - Interactive Web Platform

## Overview

Shevato is a static, multi-page web platform built with vanilla HTML5, CSS3, and JavaScript. The marketing site (home, work, apps, about, contact) coexists with a small set of free browser apps. The repo has no asset build step (CSS is plain, JS is loaded with `<script defer>`). `npm run build:site` generates the data-driven Rising Shows and Gym Tracker pages, stamps `partials/header.html` and `partials/footer.html` into every page, and stamps the sitemaps at deploy. The partials are still stitched in client-side when the build has not run, which is what makes a plain static server over the repo work in local dev; production serves them inline, so the site's navigation never depends on a crawler fetching a second document.

## Directory Structure

```
shevato/
├── assets/
│   ├── apps-manifest.json            # THE canonical app list (slug, name, blurb); every other surface is pinned to it
│   ├── css/                          # Stylesheets (main.css, brand-colors.css, firebase-auth.css, site.css, moadon-alef-theme.css, etc.)
│   ├── fonts/                        # FontAwesome web fonts
│   ├── js/                           # Site-wide JavaScript modules
│   │   ├── main.js                   # Auth UI + partials loader + mobile menu (jQuery)
│   │   ├── jquery.min.js             # jQuery (vendored)
│   │   ├── analytics.js              # GA4 config + the shared tracking API (window.shevatoAnalytics)
│   │   ├── analytics-404.js          # Reports the failed path on 404.html
│   │   ├── apex-redirect.js          # index.html apex shell -> /home
│   │   ├── back-to-top.js, sync-status.js  # Shared chrome widgets (back-to-top button, sync banner)
│   │   ├── escape-html.js            # Shared HTML escaper (football-h2h, mario-kart)
│   │   ├── json-file.js              # Shared JSON export/import helper (see "JSON import and export")
│   │   ├── language-switcher.js      # Tri-lingual switcher for the separately-branded landing
│   │   ├── passive-events-fix.js     # Passive listeners polyfill
│   │   ├── breakpoints.min.js, browser.min.js, util.js  # Responsive helpers
│   │   └── pagination.js, global-icons.js  # Shared table pagination manager, shared emoji icon sets
│   ├── js/tests/                     # Unit tests for the analytics, chart-a11y, json-file and sync-status helpers (npm run test:analytics)
│   ├── og/                           # Social-card template, manifest and builder (see assets/og/README.md)
│   └── seo/                          # Reference JSON-LD fragments + metadata checklist
│
├── apps/                             # Browser apps (each is self-contained)
│   ├── arena/                        # Real-time multiplayer hub (Firestore)
│   ├── football-h2h/                 # Head-to-head football league manager
│   ├── fpl-planner/                  # Fantasy Premier League transfer, captain and chip planner
│   ├── gym-tracker/                  # Gym workout tracker (PWA, manifest + service worker)
│   ├── maptap-rivals/                # Daily MapTap.gg head-to-head tracker
│   ├── mario-kart/                   # Mario Kart race tracker (8 Deluxe + World)
│   ├── rising-shows/                 # TV shows ranked by rating-trend shape + Plex/Kometa integration
│   └── trip-planner/                 # Day-by-day trip itinerary builder with route map
│
├── partials/                         # Header/footer fragments loaded by main.js
│   ├── header.html
│   ├── footer.html
│   └── footer-moadon-alef.html       # Tri-lingual footer for the separately-branded landing
│
├── images/                           # Logos, bg.webp background, OG cards (images/og/), and app artwork
├── netlify/functions/                # Netlify functions (*.mjs), their lib/ helpers, tests/ and own package.json
├── netlify/edge-functions/           # block-crawler.mjs: 403s one scraper's exact fingerprint (root FINDINGS.md)
├── scripts/                          # Site-level build and CI helpers (partial inlining, release stamping, sitemap lastmod stamping, the publish directory, IndexNow submit, the Node version check, the bot PR autopilot)
├── sync-system/                      # localStorage <-> Firestore sync used by the apps (+ cross-cutting invariant tests)
├── tests/                            # Site-level test estate: static/, browser/, coverage/, cross-browser/, plus app-previews/ (the apps-hub preview image builder)
├── .github/workflows/                # CI: tests, lint, browser tests, cross-browser smoke, arena emulator, rising-shows refresh, bot PR autopilot, FPL deadline archive, FPL health backstop
│
├── index.html                        # Apex shell, redirects to /home (noindex)
├── home.html                         # Main landing page
├── work.html                         # Selected work + services overview
├── apps.html                         # Apps hub
├── about.html                        # About the firm
├── contact.html                      # Contact details
├── moadon-alef.html                  # Separately-branded multilingual landing (Hebrew/Russian/English)
├── 404.html                          # Friendly not-found page (noindex, follow)
├── privacy.html                      # Binding per-app privacy promises (check before adding storage/tracking)
├── sitemap.xml, sitemap-pages.xml    # Sitemap index + the hand-listed pages (lastmod stamped at deploy, never hand-edited)
├── <32-hex>.txt                      # IndexNow key file (the key IS the filename; public by design)
├── robots.txt                        # Crawler policy
├── site.webmanifest                  # PWA manifest for the marketing site
├── netlify.toml                      # Netlify build, headers, and CSP config (enforced baseline + report-only policy)
├── firebase-config.js                # Firebase v10 modular SDK bootstrap
├── firestore.rules
├── CLAUDE.md                         # Repo-wide rules for Claude Code sessions (read first)
├── TESTING-AUDIT.md                  # Testing-system audit: rationale, coverage matrices, counts as of its date
└── package.json                      # Test + build scripts (build:site runs on every deploy)
```

## Per-app documentation

This root README stays a general overview. Detailed knowledge lives WITH each
app: `apps/<app>/README.md` is that app's current description (architecture,
data flow, how to run and test it) and `apps/<app>/FINDINGS.md` is its
accumulated engineering knowledge (discoveries, root causes, regression risks,
open questions), maintained as a living document. `CLAUDE.md` requires every
session working on an app to read both first and keep both current as part of
finishing the work. Every app carries both today. Site-level knowledge
(marketing pages, partials, shared assets, `sync-system/`, Netlify config,
`firestore.rules`, `privacy.html` drift) lives in the root `FINDINGS.md`.
FPL modelling and planner experiments are recorded
in `apps/fpl-planner/experiments/registry.md` with explicit verdicts.

## Apps

| App | Path | Category | Notes |
|-----|------|----------|-------|
| Arena | `apps/arena/` | Real-time multiplayer | Private rooms for friends (Globe Drop, Trivia, more). Requires Firestore |
| Football H2H League | `apps/football-h2h/` | Sports stats | Match log, penalty shootouts, player comparison table |
| FPL Planner | `apps/fpl-planner/` | Sports stats | Fantasy Premier League planner: imports a squad by FPL Team ID, projects players, and recommends transfers, hits, XI, bench order, captain and chips across a rolling horizon. Reads the public FPL API through a Netlify function proxy. Not affiliated with the Premier League |
| Gym Tracker | `apps/gym-tracker/` | Health | Installable PWA, offline support, programs + measurements |
| MapTap Rivals | `apps/maptap-rivals/` | Game tracker | Daily MapTap.gg H2H against named friends; rivalry seasons + calendar heatmap |
| Mario Kart Tracker | `apps/mario-kart/` | Game stats | Race log, charts, achievements. Supports MK8 Deluxe + Mario Kart World |
| Rising Shows | `apps/rising-shows/` | TV / multimedia | Whole TV shows ranked by the shape of their rating trend across thousands of shows; Plex + Kometa integration under `apps/rising-shows/kometa/` |
| Trip Planner | `apps/trip-planner/` | Travel | Day-by-day itineraries: flights, stays, costs, night coverage, collision and gap warnings, route map, A-to-B travel options. Optional Firestore sync via site sign-in |

### Adding a new app (required surfaces checklist)

Every place an existing app is referenced must reference the new one in the
SAME round. Wire the app into ALL of these:

**Apps are always listed A-Z**, on every surface below, with no featured app
hoisted to the front. Insert alphabetically rather than appending. Five tests
in `sync-system/tests/app-naming-consistency.test.mjs` enforce this; if one
fails, fix the ordering rather than the test.

1. `apps/<slug>/` - index.html (shared header/footer includes, full SEO head:
   canonical, OG + Twitter cards, SoftwareApplication JSON-LD, emoji favicon),
   scoped `css/` (pin colors against main.css's `!important` button rules),
   `js/`, `tests/`, README.md. SCOPING RULE: the app's style scope class goes
   on a ROOT WRAPPER `<div>`, never on `<body>`; shared chrome (header,
   footer, the firebase-auth sign-out modal, #sync-banner) is appended to
   `<body>` and must never inherit app typography. Never restyle shared
   selectors from app CSS (layout-positioning of bare `#header`/`#footer` is
   the only exception). Enforced by
   `sync-system/tests/shared-ui-consistency.test.mjs`.
2. `assets/apps-manifest.json` FIRST - the canonical app list (slug, name,
   footer blurb). The generated Rising Shows / Gym Tracker page footers render
   from it and `app-naming-consistency.test.mjs` pins every other surface
   against it, so nothing else passes until this entry exists.
3. `apps.html` - visible card with `data-category` (add a filter-bar button if
   the category is new), CollectionPage JSON-LD `hasPart` entry AND its
   `description`, `<title>`, meta description, meta keywords,
   `og:image:alt`, `twitter:image:alt`, and a linked preview image
   (`a.app-preview-link`, enforced by tests). Intro copy is deliberately
   count-free ("Free web apps we have built...") so it never goes stale. The
   two `image:alt` tags and the JSON-LD description are the classic misses.
4. `home.html` - the side-projects prose list only. The per-app "Open an
   app" grid was removed 2026-08-12 (the hero's "Try the free apps" button
   is the one route to /apps), and all count wording is deliberately
   count-free so it never goes stale.
5. `work.html` - personal-projects work-item.
6. `partials/header.html` - desktop dropdown AND mobile nav list.
7. The generated Rising Shows / Gym Tracker page footers need NO edit: both
   render-footer scripts read `assets/apps-manifest.json` (step 2), and a test
   fails if they ever diverge from it.
8. `sitemap-pages.xml` `<url>` entry (plus `sitemap.xml` index only if the app
   ships its own sub-sitemap).
9. `netlify.toml` - redirects only if a path moved.
10. `assets/og/cards.json` entry + `node assets/og/build-og-cards.mjs <slug>`
   (commit the generated `images/og/<slug>.png`).
11. `images/app-previews/<slug>.webp` (720x405, 16:9) - rendered from SAMPLE
    data only, never a real user's content. Do NOT capture this by hand. Add
    the app to `tests/app-previews/build-previews.mjs` (and a dataset to
    `tests/app-previews/seeds.mjs` if it needs seeded storage, copying the
    shapes from the app's own unit-test fixtures) and run
    `node --experimental-websocket tests/app-previews/build-previews.mjs
    <slug>`. The script drives the app, clicks through to the screen worth
    showing, and anchors the crop to a NAMED ELEMENT, so the framing matches
    the rest of the hub and a layout change fails the capture loudly instead
    of letting it drift. It refuses to write a clip narrower than 720px,
    because that would upscale. Seven of the eight previews are built this
    way; Arena is the exception, because its interesting state is a room with
    people in it rather than a dataset.
12. Root `README.md` - repo tree line + Apps table row above.
13. `package.json` - aggregate `test` script list + `test:<slug>`.
14. `sync-system/app-sync-init.js` - namespace + URL routing (only if the app
    syncs).
15. `privacy.html` - it makes narrow, checkable per-app promises, so it needs an
    entry in the sync list, whatever the app keeps locally, any new third party
    it contacts, any new analytics event, and a bumped `Last reviewed:` date.
16. `tests/coverage/floors.json` + `tests/coverage/run.mjs` - a coverage area
    and a line floor for the app's unit estate.
17. Browser suites - per-app blocks in `tests/browser/suites/{apps,a11y,
    visual,perf}.mjs` (plus a perf budget), bumping `EXPECTED_CHECKS` in
    `tests/browser/run.mjs` for every harness-owned suite that gained checks.
18. `tests/cross-browser/smoke.test.mjs` - the page list the Firefox/WebKit
    smoke boots.
19. `firestore.rules` - only if the app stores per-user documents (mirror an
    existing app's rules block; run `npm run test:arena:rules` style checks
    where applicable).
20. `TESTING-AUDIT.md` - a row in the "Coverage by application" table.
21. Local (gitignored) surfaces: `.claude/agents/<slug>-pm.md`, the app
    enumerations inside the developer/PM agent briefs, and the app list at the
    top of `.features/PROMPTS.md`.

Enforcement: grep an established slug (e.g. `maptap-rivals`) across the repo;
every file it appears in must also mention the new app, or be a consciously
skipped context. Then run `/doc-coverage` from clean master after shipping.

## Key Features

- Responsive design with breakpoint-driven layout.
- Consistent themed background (`images/bg.webp`, 1024 px wide, about 54 KB, referenced only from `main.css`) across the marketing pages.
- Dynamic header/footer injection via the partials system. The mobile menu traps focus and locks body scroll while open; every page, app shells included, has a skip link to a `<main id="main-content">` landmark.
- Every page links `main.css`, the Raleway stylesheet and `assets/css/firebase-auth.css` directly (no `@import` chain; pinned by `tests/static/stylesheet-chain.test.mjs`).
- Optional Firebase email/password auth for cross-device sync (apps work fine signed-out via localStorage).
- Optional two-step verification (TOTP, Firebase Authentication with Identity Platform): a Security panel reached from the sign-out dialog, a code step in sign-in and in account deletion, and server-side enforcement in `firestore.rules` and the MapTap snapshot function. Setup, deploy order, recovery and rollback: "Two-step verification" under Deployment.
- Account deletion built into the shared auth UI: reauthenticate, then delete every synced app namespace (sourced from `APP_SYNC_CONFIG`, so new apps are covered automatically), the account profile document, the MapTap network identity, local data, and finally the credential. Partial failures are reported honestly; shared Arena rows the rules do not let an owner delete are named in `privacy.html`.
- Multi-language support (English, Russian, Hebrew) on the separately-branded landing via per-element `lang` attributes and a small switcher.
- Reference SEO assets under `assets/seo/` (canonical Organization/WebSite JSON-LD plus a per-page metadata checklist).
- Rising Shows integrations: Plex + Kometa YAML builder under `apps/rising-shows/kometa/`, plus a `watch-next` CLI for personalized recommendations. See `apps/rising-shows/INTEGRATIONS.md`.

## JSON import and export

Five apps back their data up to a JSON file and read it back: Football H2H,
Gym Tracker, MapTap Rivals, Mario Kart and Trip Planner. They share one helper,
`assets/js/json-file.js` (a classic script with no import/export statements,
so it loads as a `<script>`, as a side-effect `import`, and under
`node --test`); each app keeps its own payload, validation and merge rules.

**Filename.** `<app>[-<data>]-YYYY-MM-DD_HH-mm-ss.json`, from
`exportFilename(app, data)`: the app's URL slug, a slug of what the file holds
when the app name alone does not say it (a trip's name, `full-backup`,
`rollback`), and the viewer's LOCAL date and time at the moment of export,
24-hour and zero-padded. The data part is lowercased, accents are folded
(`Café` -> `cafe`), anything outside `a-z0-9` becomes one hyphen, and it is cut
to 60 characters at a word boundary; a name with nothing left (`東京`) uses the
caller's fallback (`trip`). A second export of the same name in the same
second gets `-2`, `-3`. Examples:

| App | Operation | Filename |
| --- | --- | --- |
| Football H2H | Export JSON | `football-h2h-2026-11-30_17-54-06.json` |
| Gym Tracker | Export JSON | `gym-tracker-2026-11-30_17-54-06.json` |
| Gym Tracker | rollback before a Replace import | `gym-tracker-rollback-2026-11-30_17-54-06.json` |
| Gym Tracker | storage-full rescue backup | `gym-tracker-rescue-backup-2026-11-30_17-54-06.json` |
| MapTap Rivals | Export JSON | `maptap-rivals-2026-11-30_17-54-06.json` |
| Mario Kart | Export JSON (Mario Kart 8 Deluxe / Mario Kart World) | `mario-kart-mk8-deluxe-2026-11-30_17-54-06.json`, `mario-kart-world-2026-11-30_17-54-06.json` |
| Trip Planner | Export trip (JSON) | `trip-planner-iceland-norway-2028-2026-11-30_17-54-06.json` |
| Trip Planner | Export all trips (JSON), and the two "Download a backup of all data" buttons | `trip-planner-full-backup-2026-11-30_17-54-06.json` |
| every app | sync conflict "Download the saved copy" | `<app>-saved-copy-2026-11-30_17-54-06.json` (`shevato-...` outside `apps/`) |

Only JSON files follow this convention. The CSV, ICS, GPX and Kometa YAML
exports keep their own names (`<trip>.csv`, `<trip>.ics`, `<trip>-route.gpx`,
`gym-tracker-sets-YYYY-MM-DD.csv`, `rising-shows-*.yml`); Trip Planner's and
Gym Tracker's go through the same `downloadText` anchor.

**Rollback.** A failed import writes back only the keys it changed, to their
exact stored text (or removes them if they were absent): every write goes
through the sync layer, so an untouched key gets none.

**Verification.** `tests/browser/suites/json-transfer.mjs` (CDP, every PR) and
`tests/cross-browser/json-files.test.mjs` (Playwright, Chromium, Firefox and
WebKit in the weekly cross-browser job) drive each app's real controls; the
second reads the files the engine actually saved and imports them through its
file chooser, including the sync engine's on-demand helper load.

**Payload.** Every export carries `app: '<slug>'` beside the fields it has
always had. An import never depends on it or on the filename: files written
before the field existed are recognised by their shape (`appOf`).

**Download.** `downloadJson` / `downloadText`: a Blob URL on an anchor that is
attached to the document for the click (Firefox ignores a detached one) and
released a second later (revoking it synchronously can cancel the download).
Exporting reads state and writes nothing.

**Reading a file.** `readJsonFile(file)` never rejects. A cancelled picker
resolves to `cancelled` and the app says nothing; an empty file, one over
25 MB, an unreadable one, malformed JSON, and JSON that is not an object are
refused with a sentence ending "Nothing was changed.". `wrongAppMessage(data,
app)` then refuses a file another app wrote ("That file is a MapTap Rivals
export, not a Trip Planner one.") before the app's own validator runs.

**What each import does**, and what an import may never do (overwrite,
delete or duplicate without saying so, or half-apply on a failed write):

| App | Import | Duplicates | A refused write |
| --- | --- | --- | --- |
| Football H2H | Replaces games, player names and (when the file has them) icons, after a confirmation naming the counts and changes | n/a (replace) | games, names and icons are all put back |
| Gym Tracker | You choose Merge (keeps everything, adds by record id) or Replace (per store the file carries, rollback file downloaded first). A rescue backup's unfinished workout is offered for Resume when this device has none | Merge matches by id | every store is put back |
| MapTap Rivals | Replaces rivals and games; saved predictions are only added | n/a (replace) | every key is put back |
| Mario Kart | Replaces the current game's race log, and the player names, symbols and pictures the file carries, after a confirmation naming them; the auto-backup is refreshed first so Restore can undo it. A file naming the other game (`gameVersion`) is refused until you switch games | n/a (replace) | the log is left as it was |
| Trip Planner | Adds the file's trips as new trips; never replaces one. "Import as my trip" on a share link follows the same rule | a trip identical to one already here is skipped and counted, one stored copy per skipped trip (two identical trips in a file both land on a device that has neither) | every imported trip is taken back out |

**Labels.** Every control names the format, in the app's own pattern: `Export
JSON` / `Import JSON` beside Gym Tracker's `Export CSV` and in the Football H2H,
Mario Kart and MapTap Rivals panels; `Export trip (JSON)`, `Export all trips
(JSON)` and `Import JSON` in Trip Planner's menu beside its `(CSV)`, `(.ics)`
and `(GPX)` rows. Each JSON button's tooltip says what it exports, or that
the import replaces, merges or adds. How a message is shown stays each app's
own: a modal (Football H2H), a toast (Gym Tracker, Mario Kart, Trip Planner)
or the browser's own dialog (MapTap Rivals, as for its other confirmations);
the refusal sentences are the shared ones.

**Deliberately not in a file.** MapTap Rivals leaves out your own MapTap
profile link (re-verifying on a new device is one click and keeps the profile
snapshot honest, `apps/maptap-rivals/FINDINGS.md`). Trip Planner leaves out
attached documents (device-only by design, `privacy.html`). Football H2H has
nothing to export until a game exists, and its import refuses a file with no
games, so names alone never travel.

**Apps without a JSON backup, and why.** Arena keeps its data in the signed-in
account's Firestore profile; its one user-authored item, a custom trivia pack,
is pasted as JSON and shown back as JSON in the same box, so it already copies
out and back in. FPL Planner's only input is a team ID and three settings; the
rest is fetched from FPL, except the plan history, the planner's own past
recommendations, which sign-in sync carries and which a signed-out device
keeps only locally (accepted: it is a record of output, not user input). Rising Shows
stores two small sets (watched seasons and the compare list) that sign-in
sync carries across devices, and the compare list also travels as a
`#compare=` link. Each of these is a judgement recorded in the app's
FINDINGS.md, open to revision if any of them gains data worth backing up.

## Local Development

This is a static site. Any local HTTP server works:

```bash
python3 -m http.server 8082
# or
npx http-server -p 8082 .
# or
npx serve -l 8082 .
```

Then open `http://127.0.0.1:8082/`. Port 8080 is reserved on the maintainer's
machine (see `CLAUDE.md`); serve on 8081 or higher.

For CSS edits, edit the stylesheets in `assets/css/` directly. There is no
asset build step: the files served to browsers are the files in the repo
(only the generated Rising Shows / Gym Tracker pages and the sitemap lastmod
values come from `npm run build:site` at deploy).

`assets/css/main.css` used to be compiled from a SASS source tree, which was
removed on 2026-08-08. It had stopped being the source of truth long before
that: main.css was hand-edited for months while the SASS lagged behind, so
recompiling would have deleted 342 selectors of live styling, including the
`#footer h2` accessibility rules and the `.content--two-col` footer layout.
Keeping a build input that silently destroys shipped CSS is worse than having
no build step at all, so the sources were deleted rather than reconciled.

### Private data

This repository is public. Real trip exports, bookings and itineraries never
go in it: test fixtures are synthetic. `.gitignore` ignores Trip Planner
exports (`trip-planner-*.json`) and any `.private/` folder, and
`tests/static/private-data-guard.test.mjs` fails if one is tracked or if an
acceptance fixture loses its "synthetic" marker.

`scripts/hooks/private-data-guard.sh` is an optional pre-commit hook that
refuses a commit whose staged additions or message match a denylist kept outside the
repository (`~/.config/shevato/private-denylist.txt`, or the path in
`SHEVATO_PRIVATE_DENYLIST`; one fixed string per line, case-insensitive). It
does nothing when the denylist is absent. Hooks are shared by every worktree
of a clone (`git rev-parse --git-path hooks` names the directory), so install
it from the main checkout:

```bash
ln -s "$PWD/scripts/hooks/private-data-guard.sh" "$(git rev-parse --git-path hooks)/pre-commit"
ln -s "$PWD/scripts/hooks/private-data-guard.sh" "$(git rev-parse --git-path hooks)/commit-msg"
```

The same script runs in CI (`ci.yml`, a step of the required `lint` job) on
every pull request: `--range <base>...<head>` checks the lines the pull
request adds, its commit messages and its title and body against the
repository secret `PRIVATE_DENYLIST` (the same one-string-per-line format,
set with `gh secret set PRIVATE_DENYLIST < ~/.config/shevato/private-denylist.txt`).
It prints paths and counts only, never a matched value, because CI logs are
public and GitHub masks a secret only as a whole. While the secret is not set
the step reports that it was skipped. A range git cannot read (a base that was
not fetched, or ids a history rewrite replaced) fails the step instead of
passing unchecked. It runs when a pull request is opened or
updated, so a title or body edited afterwards is checked at the next push.
`apps/trip-planner/data/airports.json` is not checked: a public dataset that
names every city and airport.

## Testing

The full audit of this testing system (architecture rationale, coverage
matrices, known product defects, limitations) lives in `TESTING-AUDIT.md`.
This section is the working contract for anyone changing the repo.

### Philosophy

Tests protect BEHAVIOR, not implementation details. Every test should be able
to fail when the user-visible rule it guards breaks, and should not fail when
an internal detail is refactored without changing that rule. Keep each test at
the lowest layer that can catch its bug: never move a pure-logic assertion
into a browser test just because the browser harness exists, and never claim a
DOM behavior is covered because a copy of its logic passes in Node.

### Layers

| Layer | Runner | Where | What belongs here |
|---|---|---|---|
| Static checks | `node --test` | `tests/static/` | Internal-link integrity, duplicate ids, manifest + JSON-LD validity, first-party JS syntax, module-import resolution, CSP connect-src inventory, canonical URL forms, netlify redirect inventory, sitemap resolution, analytics presence, stylesheet chain, image dimensions |
| Unit / integration | `node --test` | `apps/<app>/tests/`, `sync-system/tests/`, `netlify/functions/tests/`, `assets/js/tests/` | Calculations, parsers, business rules, storage/persistence logic, DOM-free view logic, function handlers with injected seams |
| Browser E2E | custom CDP harness | `tests/browser/`, `apps/<app>/e2e/` (every app; Arena's needs the Firebase emulators and runs separately) | Real user workflows in headless Chromium, with console-error and first-party-network-failure gating |
| Accessibility | CDP + vendored axe-core | `tests/browser/suites/a11y.mjs` | axe WCAG 2.0/2.1 A+AA scans of every page/app plus keyboard/focus behavior checks (mobile-menu focus trap, skip link + main landmark on every shell) |
| Visual | CDP (deterministic geometry) | `tests/browser/suites/visual.mjs` | Overflow, layout relations, dark-theme integrity, `main.css` collision pins at 3 viewports. Pixel baselines were deliberately rejected: font rendering differs per machine and would flake |
| Performance | CDP (budgets) | `tests/browser/suites/perf.mjs` | First-party byte / request / DOM-size budgets per page, set from measured baselines with headroom |
| PWA / offline | CDP | `tests/browser/suites/pwa-gym.mjs`, `apps/trip-planner/e2e/pwa.mjs` | Service-worker registration, cache contents, offline reload |
| Cross-browser | Playwright (dev-dep) + `node --test` | `tests/cross-browser/` | Firefox + WebKit smoke of every page/app. Chromium depth stays in the CDP harness |
| Firebase rules | Firestore emulator (npx firebase-tools, Java 21) | `apps/arena/tests-rules/` | Security-rules suite (deny-all negative control) against the local emulator; never production Firebase. The two-client multiplayer e2e was removed on 2026-10-17 |
| Coverage | wrapper over `node --test` | `tests/coverage/` | Runs the unit estate under V8 coverage (weekly CI: three shards, whose raw coverage Node itself merges before the floors are judged), reports per area, enforces line floors |

### Commands

```bash
npm test                   # fast gate: all unit/integration + static checks, no browser
                           #   (about three minutes; CI on every push to master and every PR)
npm run test:browser       # full browser estate: site, apps, a11y, visual, perf, PWA, app E2E (CI on PRs + master)
                           #   (46 minutes locally, serial, measured 2026-09-05; CI splits it
                           #   across a six-job matrix, `-- --shard=<i>/<n>`, and the shards are
                           #   packed by MEASURED cost). Never touches the internet: third-party
                           #   requests are served from tests/browser/vendor/third-party/
npm run test:browser:parallel  # the same estate, 6 shards at once on this machine (8.0
                           #   minutes, measured twice 2026-10-17; 12.0 at 4). Each shard gets its own port pair, static server, Chrome
                           #   and profile, so it is the same isolation CI gets. `-- --shards=<n>`
                           #   to change the width; it refuses to start if a port is busy.
npm run test:all           # "is this change safe to merge": lint, then npm test, then test:browser
npm run test:coverage      # coverage report to .coverage/summary.md + per-area floors
npm run test:cross-browser # Firefox/WebKit smoke (needs: npm install && npx playwright install firefox webkit;
                           #   WebKit additionally needs system libs, so it runs fully only on CI)
npm run test:arena:rules   # Firestore security-rules suite vs the local emulator
npm run test:sync:emulator # real pages, sync engine and SDK in headless Chrome vs the Auth +
                           #   Firestore emulators: stale devices, old app copies, conflicts
                           #   (about six minutes; never reaches production, see root FINDINGS
                           #   "Sync writes are revision-checked")
                           #   (both need Java 21 + a one-time firebase-tools download;
                           #   CI runs both in ci.yml's `rules` job on PRs and master pushes
                           #   that can affect Arena or the sync layer, plus weekly)
npm run test:<app>         # one app's unit suite (gym, football, fpl-planner, rising-shows, mario-kart,
                           #   arena, maptap, trip-planner); test:static, test:sync, test:analytics,
                           #   test:tp-assist-quota likewise
npm run test:trip-planner:e2e | test:fpl-planner:e2e | test:maptap-rivals:e2e   # one app's browser E2E subset
                           #   (append :headed to the trip-planner one to watch it)
```

For day-to-day development: `npm test` (about three minutes). Before OPENING A
PR, not after it goes red: `npm run test:all` (or `npm test` plus
`npm run test:browser:parallel`, about twelve minutes). `npm test` cannot see
browser-only breakage, because most source files are never imported by the unit
estate and load cleanly under `node --test` even when they are dead in a
browser. The cross-browser smoke runs weekly on CI and on demand.

### Known-defect quarantine

When a correct test exposes a real product bug, the test is NOT weakened,
skipped silently, or deleted. Two mechanisms exist, with different
guarantees; be precise about which you are relying on:

- **`node --test` suites**: the test asserts the CORRECT behavior and is
  marked `{ todo: 'KNOWN DEFECT: ...' }`. It executes on every `npm test`
  and is reported in the TODO count without blocking CI. Be aware of the
  limit: when the bug is fixed the test starts passing, which TAP shows as a
  passing TODO, but Node does not fail the run for it, so nothing FORCES the
  cleanup. The PR that fixes the product bug is responsible for removing the
  todo marker in the same change.
- **Browser harness suites**: quarantined checks are expected-failure
  checks, not skips in the ordinary sense. They EXECUTE the defective
  behavior on every run; while the defect reproduces they report as a skip
  whose detail starts with `KNOWN DEFECT:`, and if the defect stops
  reproducing they FAIL loudly with an "unexpectedly passes - remove the
  quarantine" message. So a product fix that forgets to retire its browser
  quarantine turns the suite red on purpose. The a11y suite additionally
  pins the quarantine baseline per page and per axe rule id (`QUARANTINED`
  in `a11y.mjs`): a new violation class on any page fails outright and can
  never slide silently into the quarantine.

As of 2026-08-16 every defect the audit catalogued is fixed and its
quarantine retired into a normal regression test; the mechanism below is
the standing convention for FUTURE finds.

Every quarantined defect is catalogued in `TESTING-AUDIT.md`, which also
distinguishes defects pinned by executable tests from findings that are
documented only (security/architecture items that need an emulator, and
product decisions where asserting one outcome would presume the answer).
Fixing the product bug is a separate change from the test that documents it.

### Expectations for future changes

- **New feature**: tests accompany it at the lowest sensible layer.
- **Bug fix**: add a regression test that reproduces the bug first.
- **Business-rule / calculation change**: update unit tests covering normal
  cases and boundaries in the same change.
- **UI interaction change**: update or extend the browser coverage.
- **Major layout/visual change**: re-derive the affected `visual.mjs`
  geometry assertions and `perf.mjs` budgets deliberately, never blindly.
- **New page or app**: wire it into the static checks, browser suites
  (site/apps/a11y/visual/perf as applicable), the cross-browser smoke lists,
  and `package.json`; give its critical workflows real tests. See "Adding a
  new app" above.
- **External API change**: update the deterministic fixtures AND the failure
  scenarios (timeouts, malformed bodies, empty responses).

### What you must NOT do

- Remove or skip a failing test to make CI green; use the known-defect
  quarantine and document it.
- Lower a coverage floor (`tests/coverage/floors.json`) without a written
  justification in `TESTING-AUDIT.md`.
- Add hard-coded sleeps to fix a race: use `waitForExpr` on a real condition
  (the two remaining sleep classes in the E2E suites are commented negative
  claims).
- Copy production logic into a test ("mirror" tests): extract the real source
  (see `apps/gym-tracker/tests/helpers/source-extract.mjs`) or test through
  the real module. A mirror in this repo was found already drifted from the
  code it claimed to protect.
- Depend on live third-party APIs in the deterministic suites; every external
  host is blocked or intercepted in the browser harness on purpose.
- Depend on test-execution order or leave state behind (pages are closed in
  `finally`, storage is reset per block, service workers are unregistered).
- Change an expected value just to accommodate a regression.
- Write to production Firebase from any test (the Arena browser checks
  intercept and fail all Firebase hosts; keep it that way).

### Artifacts

- Coverage: `.coverage/summary.md` (gitignored), written by `test:coverage`.
- Browser failure screenshots: `.screenshots/e2e-trip-planner/` (gitignored);
  green runs write nothing.
- The browser runner prints per-suite pass/skip counts and pins expected
  check counts for every harness-owned suite (see EXPECTED_CHECKS in
  run.mjs), so a crashed block cannot silently shrink the denominator.
- CI (`.github/workflows/`):
  - `ci` is the whole pull-request gate, one workflow: `lint`, the
    `test-shard` pair with its `test` verdict (every `node:test` file, split in
    two by measured cost by `scripts/test-shard.mjs`, with the Rising Shows dataset present, so the
    real-catalogue tests run; `dot` output plus a summary on every run that
    states the totals and names every skipped test), `test-budgets` (the FPL
    Planner's CPU budget files, alone on a runner so they measure the planner
    and not their neighbours, part of the same `test` verdict),
    `future-clock-shard` (the same estate on a clock eight days ahead, through
    `apps/fpl-planner/tests/helpers/shift-clock.mjs`, also part of the `test`
    verdict, so a clock-dependent test fails on its own pull request), the
    `browser-shard` matrix (eight shards) with its `browser` verdict, and the
    `rules-shard` pair with its `rules` verdict (the Arena rules suite and the
    multi-client e2e against the emulators, split across two machines and
    scoped to changes that can move them). They all start together. The required status checks
    are those job names. On a push to master a `plan` job first asks
    `scripts/ci-already-tested.mjs` whether that exact tree already passed on
    its pull request, and skips the suites if so; every uncertain answer runs
    them. A newer commit on a pull request cancels the older run. On a push,
    `dataset-cache` keeps the Rising Shows dataset cache warm on master, where
    every pull request's shards can restore it.
  - `scheduled` (weekly + manual): the full `ci` pipeline against master
    unscoped (so the Arena rules suite runs there whatever changed), the coverage
    floors, the Firefox/WebKit smoke, the FPL Planner mutation check, and the
    FPL tests that need the real season archive (`fpl-archive`: fetched there
    weekly, never on the pull-request path, and the job fails if any of them
    still skips).
  - A workflow command that reaches a service we do not control (curl, git
    fetch/push, release uploads, browser and emulator downloads) runs through
    `scripts/retry.sh` (four attempts, 10/20/30 s apart), and the Node scripts
    those jobs run retry a dropped connection, timeout or 5xx the same bounded
    way, so one network blip is not a red run; a failure that lasts still is
    (`tests/static/ci-network-retry.test.mjs`).
  - Every job runs on a pinned image (`ubuntu-24.04`), never `ubuntu-latest`,
    so an image migration is its own pull request
    (`tests/static/ci-workflow.test.mjs`).
  - `Refresh Rising Shows data` (daily; publishes the dataset release and
    opens the derived-files pull request) and `bot pr autopilot` (drives those
    pull requests through their required checks to auto-merge).
- Browser failure screenshots from CI are kept as a job artifact on the failing
  shard.

## Analytics

Every page loads GA4 through one file, `assets/js/analytics.js`, which configures
the property and installs `window.shevatoAnalytics`. **Call that API, never
`gtag()` directly.** It centralises the privacy rules, the dedupe, and the
guarantee that a tracking failure cannot throw into app code.

Apps reach it through a small local `track(method, ...args)` shim that resolves
`window.shevatoAnalytics` at call time (the helper is deferred, so app code can
run first) and swallows everything. Gym Tracker, being ES modules, imports the
same shim from `apps/gym-tracker/js/utils/analytics.js`.

Events, all carrying `app_name` and `app_section` automatically:

| Event | Fired when | Key parameters |
|---|---|---|
| `page_view` | once per document load | `page_path` (no query, no hash, no `.html`) |
| `app_open` | an app's own entry page loads | (none) |
| `app_view` | in-app section/tab change | `view_name` |
| `search` | a search runs | `search_scope`, `query_length`, `results_count`, `has_results` |
| `search_result_select` | a result is picked | `content_type`, `content_id`, `result_position` |
| `filter_change` | a filter/sort control changes | `filter_name`, `filter_value` |
| `content_view` | a detail record opens | `content_type`, `content_id` |
| `load_more` | pagination advances | `page_number`, `items_shown` |
| `app_action` | a meaningful action completes | `action_name` + per-action counts |
| `outbound_click` | a link to another origin | `link_domain` |
| `site_nav_click` | an internal link or mailto/tel | `nav_location`, `link_destination`, `link_kind` (`internal`/`mailto`/`tel`) |
| `app_error` | uncaught error or unhandled rejection (capped at 5/page) | `error_scope` (`window`/`promise`), `error_code` (a standard error name such as `referenceerror`, a Firebase-style code such as `auth_network-request-failed`, `script_error`, `non_error_rejection` or `unclassified`; never the message), `error_source` (window only: a same-origin script path, or `external`) |
| `page_not_found` | 404.html renders | `not_found_path`, `referrer_domain` |

A `script_error` with NO `error_source` is a throw inside a cross-origin
script, which the browser refuses to describe; it is never this site's own
code. In practice that is a third party injecting script into the page (see
"`app_error` is not zero any more" in `FINDINGS.md`), so split this event by
`error_code` before reading it as an alarm.

Two rules when adding tracking:

1. **Never send anything the user typed.** Report a query's length and result
   count, not its text; report a catalogue id (a show slug), not a title someone
   entered. `scrub()` drops parameters whose names look like free text or
   identity and values that look like emails or generated ids, but it is a
   backstop, do not rely on it.
2. **One event per gesture.** `trackView`/`trackFilter` drop repeats; call
   `primeFilter` at boot to register default filter state so the first control a
   user touches reports once instead of the whole panel reporting its defaults.

In-app navigation deliberately reports `app_view`, never a synthetic
`page_view`, so client routing can never invent URLs in Pages and Screens.

## Deployment

The site is deployed to Netlify from an explicit publish directory: `build:site`'s last step (`scripts/build-publish-dir.mjs`) hard-links the allow-listed public graph into `dist/`, which is what `netlify.toml` sets as `publish`. Internal files - the markdown docs, the test estate, the Netlify function sources - are not in it and return 404 rather than being merely un-crawled; `tests/static/publish-graph.test.mjs` asserts both directions. `netlify.toml` also defines security headers (HSTS, X-Frame-Options, Permissions-Policy, an enforced CSP baseline plus the report-only full policy), NO-CACHE headers for the gym-tracker assets (`max-age=0, must-revalidate` on js, css and data). Those are deliberately not positive lifetimes: Chrome serves a fresh-enough subresource straight from its memory cache WITHOUT firing the service worker's fetch event, so a max-age window hides the request from the worker and the page keeps running an old module against new HTML for the whole window (2026-08-22 audit D5). This paragraph described positive lifetimes until 2026-09-07 - the shape that bug was fixed by removing, a `Content-Type` rule for `*.webmanifest`, and the redirect inventory (canonical extensionless URLs, renamed apps, directory-index duplicates including the generated `shows/` and `exercises/` hub indexes). Any other static host works identically, just keep the directory layout intact.

Build minutes: the production Netlify project is on the legacy Free plan, 300 build minutes a calendar month (Pacific), and Deploy Previews are OFF on it (`skip_prs`, since 2026-09-14), so only pushes to `master` build. `netlify.toml` names `scripts/netlify-ignore.mjs` as its `ignore` command: a build is skipped only when every file changed since the commit production serves is Markdown, a test, the root `.github/` or `eslint.config.mjs`, and it builds on any doubt (`tests/static/netlify-ignore.test.mjs`). A cancelled deploy with `[netlify-ignore] SKIP` in its log is intentional, and "Clear cache and deploy project" forces a build. The measurements and the budget are in the root `FINDINGS.md`, "Netlify build minutes".

Partials at deploy: `scripts/inline-partials.mjs` (inside `build:site`) replaces each `<div data-include="header">` placeholder with the real markup from `partials/`, renaming the attribute to `data-include-inlined` so `main.js` activates it without re-fetching. Netlify builds in a throwaway clone, so this rewrites tracked HTML there and nowhere else - but running `npm run build:site` in YOUR clone will stamp your working copy too. It is idempotent, so nothing doubles; just `git checkout` the stamped pages rather than committing them. Anything that SELECTS the attribute in CSS or JS must match both names (see `tests/static/inline-partials.test.mjs`).

Sitemaps: `sitemap.xml` is an index of three sub-sitemaps; hand-listed pages live in `sitemap-pages.xml`, whose `lastmod` values `scripts/stamp-sitemap-index.mjs` refreshes from git history at deploy (skipped in shallow clones). The generated show and exercise sitemaps carry no `lastmod` (the only date available is the build time, which is not a content date), so their index entries carry none either. Never hand-edit a `lastmod`.

Search engines: there are THREE Search Console properties, all owned by the same account: `https://shevato.com/` (URL-prefix), `https://www.shevato.com/` (URL-prefix) and `sc-domain:shevato.com` (domain). The canonical one is `https://shevato.com/`, verified twice over by the `google-site-verification` meta on `/` and `/home` and by `google10670283c9d04acd.html`, which `netlify.toml` deliberately exempts from the `.html` -> extensionless redirect because Search Console fetches that exact path.

`https://shevato.com/sitemap.xml` is submitted to the canonical property and to the domain property (2026-09-05). Submitting the index covers all three sub-sitemaps. Check the state with the API rather than assuming it:

```
TOKEN=$(gcloud auth application-default print-access-token)
curl -H "Authorization: Bearer $TOKEN" -H 'x-goog-user-project: shevato-site' \
  'https://searchconsole.googleapis.com/webmasters/v3/sites/https%3A%2F%2Fshevato.com%2F/sitemaps'
```

That needs `gcloud auth application-default login --scopes=https://www.googleapis.com/auth/webmasters,https://www.googleapis.com/auth/cloud-platform` once, and the Search Console API enabled on the `shevato-site` project.

A stale entry for `https://www.shevato.com/sitemap.xml` (submitted 2026-08-05, reporting 34,494 URLs from before the sitemap curation) was registered on BOTH the domain property and the `https://www.shevato.com/` one until 2026-09-06. It was described here as harmless. It was not: Google re-downloaded it on 2026-09-05 and it still listed pre-rebrand URLs such as `/apps/brain-arena/`, which `netlify.toml` 301s, and URL Inspection named that sitemap as the only referring URL for it. The "Page with redirect" mails of 2026-09-06 followed. Deleted from both properties that day:

```
curl -X DELETE -H "Authorization: Bearer $TOKEN" -H 'x-goog-user-project: shevato-site' \
  'https://searchconsole.googleapis.com/webmasters/v3/sites/sc-domain%3Ashevato.com/sitemaps/https%3A%2F%2Fwww.shevato.com%2Fsitemap.xml'
```

`https://shevato.com/sitemap.xml` on the canonical and domain properties is now the only registration, and `https://www.shevato.com/` deliberately has none: every URL on that host 301s to the apex, which the canonical property already covers. Registrations are per property, so list all three before concluding a sitemap is gone.

Rising Shows serves only its curated top 2,000 show pages; since 2026-10 every other `/apps/rising-shows/shows/*` URL answers `410 Gone` from an unforced rule in `netlify.toml`, after two months of `noindex` on that tail left Search Console's "Crawled - currently not indexed" still growing (61k). The reasoning and the traps are in `apps/rising-shows/FINDINGS.md`.

TEMPORARY, since 2026-11-28: `https://shevato.com/apps/rising-shows/sitemap-legacy.xml` lists the old `/apps/rising-seasons/shows/` URLs Google held whose show still has a page (each a 301), so Google recrawls them during the URL change. It is generated each build, never named by `sitemap.xml` or robots.txt, and submitted by hand to the domain property only. Removed (410) URLs are deliberately NOT listed: Google says to take removed URLs out of sitemaps. `apps/rising-shows/FINDINGS.md` ("Legacy sitemap") says how to read it and when to remove it, and the root `FINDINGS.md` has the index collapse that prompted it.

SEO gate: `scripts/seo-gate.mjs` is the last step of `npm run build:site`, so it runs on every Netlify build against `dist/`, and a failure fails the build (the previous deploy stays live). It holds the site's indexing policy: every HTML page the site serves falls in one category (core, app, Rising Shows show/hub/A-Z/index/Kometa, exercise index/taxonomy/page, utility, fragment), and the category fixes whether it may be indexed and how many pages it may have. Counts come from the generators' own constants (`SHOW_PAGE_LIMIT`, `HUB_SLUGS`, the A-Z page size, the exercise taxonomy), not SEO targets. It also checks meta robots, `X-Robots-Tag` from `netlify.toml`, canonicals, routing and redirect targets (by the `netlify.toml` rules, `scripts/seo-rules.mjs`), sitemap = indexable pages, `lastmod`, robots.txt, reachability from `/home`, the publish allow list, the separate legacy migration sitemap, and build-date "Last updated" text. **To approve a legitimate change** to what is indexable (a new page type, a new count), edit `policy()` in `scripts/seo-gate.mjs` in the same PR and say so in its body; `tests/static/seo-gate.test.mjs` shows each rule failing on a seeded defect. `npm run seo:live` runs the same intent against production (status codes, redirects, headers as Netlify actually serves them), weekly in `scheduled.yml`. Rendered and mobile checks live in the browser site suite; content quality is not something a gate can judge.

Requesting indexing for a specific URL is UI-only. The Search Console API has no method for it (`urlInspection.index.inspect` is read-only), and the separate Indexing API is documented as `JobPosting` / `BroadcastEvent` only, so it does nothing for these pages. Use URL Inspection in the UI after a structural change.

The one rule that has actually bitten: **never `Disallow` a path the pages themselves load.** Google's renderer obeys robots.txt for subresources, so a `Disallow` on something a page fetches deletes that content from the DOM Google indexes rather than merely hiding a file. `/partials/`, `/sync-system/`, `/firebase-config.js` and four dual-exposed Rising Shows scripts were all blocked that way until 2026-09-04, which cost every page its header and footer navigation in the index. `tests/static/robots-references.test.mjs` now fails on any recurrence.

Firebase: the Auth "authorized domains" list in the Firebase console must keep the canonical apex `shevato.com` alongside the Netlify and `www` hosts (added 2026-08-22); a missing entry fails OAuth and email-link flows silently on the canonical URL.

### Two-step verification (TOTP)

Code: `assets/js/account-security-core.mjs` (pure helpers, tested under node), `assets/js/account-security.mjs` (the Security panel, loaded only when opened), `assets/js/vendor/qrcode-generator.mjs` (MIT QR encoder for the setup code), the sign-in and delete-account code steps in `assets/js/main.js`, `firebase-config.js` (`signIn` second-factor step, and signing out a session from before enrollment), `sync-system/app-sync-init.js` (`deleteAccount`), `firestore.rules` ("Two-step verification") and `netlify/functions/lib/maptap-snapshots.mjs` (`secondFactorSatisfied`). The account-holder view is described in `privacy.html`; the measurements behind the design are in the root `FINDINGS.md`, "Two-step verification".

How it is enforced: enrolling makes Firebase Authentication demand the code on every new sign-in, password reset included. Google documents that enrolling also revokes the account's other refresh tokens, but in production a session from before enrollment kept working (measured 2026-12-04, root `FINDINGS.md`), so the record below is what refuses it. The Security panel creates `accountSecurity/{uid}` BEFORE it enrolls the authenticator and deletes it AFTER it removes the last one; while it exists, every read and write under `users/{uid}` needs an ID token whose `firebase.sign_in_second_factor` claim is set, which is what refuses a device that stayed signed in from before enrollment. The MapTap snapshot function refuses such a token for any account Firebase lists with a factor (it keys on the enrollment, not the record).

**One authenticator setup per account, on as many devices as you like.** Identity Platform holds one TOTP factor per account: a second `mfaEnrollment:start` answers `SECOND_FACTOR_LIMIT_EXCEEDED` (measured in production). So the panel never offers "Add another authenticator"; the setup screen asks for the QR code to be scanned on a second device too (another phone, a tablet or a password manager). That backup holds the SAME TOTP credential, not a separately registered factor: both show the same codes, and removing the authenticator removes it for every device. To add a device later, the panel points to the authenticator app's own transfer, export or sync feature (Google Authenticator's "Transfer accounts", or a syncing app); only when the app cannot transfer it does the person remove the authenticator and set it up again. Shevato never stores the setup secret, so it cannot show it again.

**Sign-in and sessions.** The sign-in keeps Firebase's challenge in memory from the password to the code (`createSecondFactorFlow` in `account-security-core.mjs`, held by `firebase-config.js`), so each code is one request, a wrong code can be retried against the same challenge, and a challenge Firebase calls expired is started again once with the same, never-checked code. Nothing is retried after a code is refused. After about seven wrong codes in a row Firebase answers `QUOTA_EXCEEDED` for several minutes (its own throttle, not the project quota), shown as "Too many authentication attempts. Please wait a few minutes before trying again." Auth persistence is `browserLocalPersistence`: a browser that signed in with a code stays signed in across reloads, app pages, tabs and browser restarts, until it signs out, its password changes, or its factor is removed. Firebase has no "remember this device" feature, so after an explicit sign-out, in a private window or on another browser, the next sign-in asks for a code again; that is deliberate, and nothing on the device can skip it.

**Production configuration, applied 2026-12-04 in this order, each step read back after it ran.** Repeat it in the same order for any new project. The measurements and reasons are in the root `FINDINGS.md`, "Two-step verification", "Cost and abuse limits" and "API keys".

0. Cost and abuse limits, before the upgrade. A $1 monthly budget on the billing account scoped to `shevato-site` (alerts at 1%, 50% and 100% of actual spend and 100% of forecast; a notification, not a cap: Google states an alerts-only budget does not stop usage or spending). A $1 monthly spend cap on the Gemini API (a real cap: Google pauses that service for the rest of the month, not instantly). Quota overrides: Identity Toolkit "Queries" 300 a minute per project (default 180,000) and Places `SearchTextRequest` 450 a day (default 50,000). The auto-created browser key restricted to the Identity Toolkit, Token Service and Cloud Firestore APIs (30 days of its traffic showed only the first two ever succeeding); no website restriction, and the key was not rotated. The Budget API (`billingbudgets.googleapis.com`) was enabled on the project to create the budgets; it costs nothing.
1. Upgrade to Firebase Authentication with Identity Platform: the console's Authentication, Settings button, or `POST https://identitytoolkit.googleapis.com/v2/projects/shevato-site/identityPlatform:initializeAuth` (owner credentials, `x-goog-user-project` header), which is what was used. Google documents it as needing no migration and does not document a way back, so treat it as permanent. The project is on Blaze (billing enabled): the no-cost tier is 50,000 monthly active users, and usage past it is charged, not refused. Firebase's pricing table lists email and anonymous users among the billed MAUs; anonymous users stop counting only with "automatic clean-up" of anonymous accounts older than 30 days, which stays OFF (owner, 2026-12-04) because it would end a guest's Arena identity after 30 days. TOTP itself is not listed as billed; Identity Platform bills SMS per message, and this site sends none.
2. Deploy the rules: `npx -y firebase-tools@15.27.0 deploy --only firestore:rules --project shevato-site`, then `node scripts/firestore-rules-status.mjs --record-deployed`. Backward compatible: no account has `accountSecurity/{uid}` yet, so every rule behaves as before, and until this step the Security panel cannot enroll anyone (its first step, the record, is refused).
3. Merge. The client that handles codes is then what the site serves (Trip Planner's service worker is network-first, so an online load gets it; a cached copy is replaced on the next online visit).
4. Enable TOTP, last. There is no console switch; it is one call to the project configuration endpoint, with the owner's own credentials:
   ```
   TOKEN=$(gcloud auth print-access-token)
   curl -X PATCH -H "Authorization: Bearer $TOKEN" -H 'x-goog-user-project: shevato-site' -H 'Content-Type: application/json' \
     'https://identitytoolkit.googleapis.com/admin/v2/projects/shevato-site/config?updateMask=mfa' \
     -d '{"mfa":{"providerConfigs":[{"state":"ENABLED","totpProviderConfig":{"adjacentIntervals":1}}]}}'
   ```
   `adjacentIntervals` is how many 30-second windows either side of now are accepted (0 to 10, Google's default 5); 1 is the RFC 6238 recommendation. Read it back with a GET on the same URL. This leaves SMS MFA (`mfa.state`) disabled. Enabling it LAST is the point of the order: by the time any account can get a factor, the rules enforce it and the served client can answer the code.
5. Each person turns it on for their own account in the Security panel; the owner's walkthrough is in `.features/site-human.md`.

**Checking real TOTP (`tests/totp-live/run.mjs`).** The Auth emulator has no TOTP, so this is the only test that sends real codes to Firebase. It creates one synthetic `totp-live-<time>@example.com` account and deletes it, with its Firestore documents, at the end. It refuses `shevato-site` and the production API key unless `--allow-production` is given, which the owner approves per run; the key is then read from `firebase-config.js`:
```
node tests/totp-live/run.mjs --project shevato-site --allow-production --firestore
```
For the 2026-12-04 rollout and its follow-up the owner chose controlled production checks: several temporary `@example.com` accounts, each deleted afterwards, and this runner with `--allow-production`. A separate project is optional. One-time setup, in a project created for this and nothing else, which costs nothing as long as no billing account is ever linked to it (a Spark project cannot be charged):
1. https://console.firebase.google.com, "Create a project", any name (for example `shevato-totp-check`), Google Analytics off. Do not link a billing account, and decline any upgrade prompt.
2. Project settings, General, "Your apps", the Web icon: register an app (no Hosting) and copy its `apiKey`.
3. Authentication, "Get started", Sign-in method: enable Email/Password.
4. Authentication, Settings: upgrade to Firebase Authentication with Identity Platform (on Spark: no charge, 3,000 daily users).
5. Firestore Database, "Create database", production mode, any location.
6. Google Cloud console for that project, APIs and Services, Credentials, "Browser key (auto created by Firebase)": API restrictions, "Restrict key", keep only Identity Toolkit API, Token Service API and Cloud Firestore API, save. This is the restriction production uses (step 0).
7. From the repository: `npx -y firebase-tools@15.27.0 deploy --only firestore:rules --project <test-project>`.
8. Enable TOTP with the PATCH above, `shevato-site` replaced by `<test-project>` in both the URL and the `x-goog-user-project` header.
9. Run it, signed in to `gcloud` as an owner of the test project (its admin calls use `gcloud auth print-access-token`):
```
node tests/totp-live/run.mjs --project <test-project> --api-key <its web API key> --firestore
```
Delete the project afterwards (Project settings, General, "Delete project") or keep it for later checks; either costs nothing.
It checks: enrollment with a wrong and a right code, the enrollment token's claim, password sign-in asking for a code, a wrong code and one outside the accepted window, the previous window's code (a window nothing has used, so it tests the window and not replay), the current code, replay of that code (refused), Firebase refusing a second TOTP factor, a second device with the same setup signing in, password change, removing the factor, admin recovery, and the rules with real TOTP tokens. Codes are sent a few seconds into a fresh 30-second window, and it sends at most two wrong codes, well under Firebase's throttle; a `QUOTA_EXCEEDED` answer is reported as that provider limit. It also reports, without asserting, whether other devices' refresh tokens survive enrollment and a password change. The UI itself (QR scan with a real app, desktop and phone) is checked in production with the owner's own account (step 5), since the site's pages always talk to `shevato-site`.

**Interrupted changes fail closed.** Turning two-step verification on or off is two requests (the record and the factor), so the panel orders them so that the state between them is locked, never open: the record first when enrolling (if it cannot be written, nothing is enrolled), the record last when removing the last authenticator. Removing the factor a session signed in with ends that session, so the record is deleted through Firestore's REST API with the ID token captured just before; it still carries the claim and the recent sign-in the delete rule needs. An interrupted change leaves a record and no factor: the data stays locked, a password sign-in works, the panel says the data is locked until an authenticator is added, and adding one opens it again (self-service, no owner step). The opposite state, a factor and no record, can only be made by the account holder (deleting the record directly with a recent second-factor sign-in, or removing and adding authenticators in two tabs at the same moment); the next app page signed in with a code puts the record back (`repairAccountSecurity` in `sync-system/app-sync-init.js`), and the panel offers "Protect my synced data" when it sees it.

**Recovery when someone loses every authenticator.** There are no recovery codes (Firebase has none, and an invented scheme would be a bypass). The supported path is a second device holding the same setup, which the setup screen asks for. Failing that, after confirming the request comes from the account holder, the owner removes the factors with the admin API, and the person sets up a new authenticator after signing in with their password. Verified against the Auth emulator; the field is Identity Toolkit's `mfa` on `accounts:update`:
```
curl -X POST -H "Authorization: Bearer $TOKEN" -H 'x-goog-user-project: shevato-site' -H 'Content-Type: application/json' \
  'https://identitytoolkit.googleapis.com/v1/projects/shevato-site/accounts:update' -d '{"localId":"<uid>","mfa":{}}'
```
Their `accountSecurity/{uid}` record stays, so their synced data stays locked until they set up a new authenticator, and nothing is lost. Delete the record with the Firebase console only if they choose to stay without two-step verification.

**Rollback, without stripping anyone's two-step verification or reopening their data.**
- The client: fix forward where possible. If a revert of the client has to ship, keep the rules and keep TOTP enabled. Enrolled accounts then cannot sign in on the reverted client (it cannot answer the code; its sign-in shows a generic error) but their data stays protected, and their devices keep their local copies. Re-ship the client to restore them; remove a factor (recovery above) only for a person who asks.
- The rules: never deploy a ruleset without the "Two-step verification" section while any `accountSecurity` record exists; that reopens those accounts to password-only sessions. Roll back to a version that still contains the section.
- TOTP: disabling it (the PATCH above with `"state":"DISABLED"`) stops new enrollments. What it does to existing factors is not documented, so it is not a rollback.

`netlify.toml` is the ONLY place the site's CSP is defined (no `_headers` file, no `<meta http-equiv>`, no per-app copy). Because it ships as Report-Only, an origin missing from `connect-src` does not break anything, it just logs a console violation, so `tests/static/csp-connect-src.test.mjs` parses that header and fails when first-party client JS fetches an origin the policy does not allow (and when the policy lists one nothing uses). Adding a `fetch()` to a new origin means adding it to `connect-src` and to that test's inventory in the same change.

## Browser Support

Latest two versions of Chrome, Edge, Firefox, and Safari (desktop and mobile).

## Technologies

- HTML5 and CSS3, hand-written with no asset build step.
- Vanilla JavaScript with jQuery for the partials/auth UI.
- FontAwesome (4.x and 6.x).
- Chart.js (Mario Kart tracker, MapTap Rivals).
- Firebase Auth + Firestore (optional sync; Arena requires Firestore for room state). `firebase-config.js` is auth only and loads on every page; `firebase-firestore.js` brings Firestore in for the sync engine, Arena and the MapTap rival network. There is no Realtime Database.
- Netlify Functions: `tp-assist` and `tp-places` (Trip Planner AI assistant and venue ratings) and `fpl` (the cached, allowlisted read proxy in front of the public Fantasy Premier League API, which sends no CORS headers and is otherwise unreachable from a browser), `csp-report` (the endpoint `netlify.toml` names for CSP violation reports; it logs them and stores nothing), the three scheduled FPL Planner functions `fpl-health` (the six-hourly health probe), `fpl-archive-capture` (the hourly deadline archive) and `fpl-cache-prune` (the daily per-manager cache prune), and their read-only endpoints `fpl-health-status` and `fpl-archive-export`, and MapTap Rivals' scheduled `maptap-snapshot-capture` (pre-game prediction snapshots, three runs each morning UTC, for accounts enabled in `MAPTAP_SNAPSHOT_UIDS`) with its signed-in endpoint `maptap-snapshots`.
- Netlify Edge Function: `block-crawler` runs on page requests only and answers 403 to one automated scraper (Chrome 99.0.4844.51 on Windows 10 from China, which inflated GA4's user count about tenfold from 2026-09-24); every other request passes through unchanged.

## Contact

- Email: nikita@shevato.com
- Phone: +1 (504) 638-3370
- LinkedIn: [nikita-soifer](https://www.linkedin.com/in/nikita-soifer/)

## License

Proprietary. All rights reserved.
