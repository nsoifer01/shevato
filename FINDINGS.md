# Shevato site - engineering findings

Site-level knowledge that belongs to no single app: the marketing pages
(`*.html` at the root, `moadon-alef.html` among them), the injected `partials/`,
shared `assets/` (CSS, JS, the auth modal, the sync banner), `sync-system/`,
`firestore.rules`, `privacy.html`, `netlify.toml` and the repo tooling
(`.gitignore`, `package.json`, the workflows). Per-app knowledge
lives in `apps/<app>/FINDINGS.md`; this file follows the same living-document
rule (rewrite, merge, delete; never an append-only diary).

## One localStorage origin, one budget (2026-12-10)

Every app on shevato.com writes to ONE localStorage quota: 5,242,880
characters (key plus value) in Chromium, measured by filling it. A Trip
Planner batch of 28 updates was refused on 2026-12-09 because the owner's
origin was within 1,106 characters of that limit, and most of it was
re-downloadable copies (Trip Planner FINDINGS, "A full origin"). What holds the
space, measured on read-only copies of the owner's Chrome profile on
2026-12-09 and 2026-12-10:

| What | Size | Kind | Bound |
| --- | --- | --- | --- |
| `fpl-planner:cache:*` | 2.0M (12-09), 0 (12-10) | derivable | was none: one ~0.5M `event/N/live` per gameweek, never read once N passed; now `PERSIST_BUDGET_CHARS` = 1.2M characters, enforced, oldest dropped before a write |
| `wcf-players`, `wcf-squads`, `wcf-rounds`, `sp-wc-cache`, `sp-wc-key` | 0.84M | caches of the World Cup tools removed 2026-07-19 (f535fc88), and the odds-provider API key their pages stored | removed at Trip Planner boot by exact name (`RETIRED_TOOL_KEYS`); the key with the owner's approval |
| `wcf-squad`, `sp-wc-auto`, `sp-wc-sound`, `sp-wc-locks`, `sp-wc-results` | 37K | what those tools kept that is not a cache: a saved squad, two settings, odds frozen at kickoff and the results scored against them | no reader since 2026-07-19, cannot grow; kept by the owner's decision |
| `shopifySelectors` | 0.3K | unknown: never in this repository's history | kept |
| `shevato:sync-conflict:*` | 0.47M (12-09), 0.62M (12-10) | recovery copies of user data | at most 20 and 1.0M characters together, never the newest copy of a value; see below |
| `trip-planner:visa:v1` | 0.37M | derivable | one dataset, refetched monthly; its size is set upstream |
| other Trip Planner caches | ~0.03M | derivable | entry caps: typical weather 300 (~19K), forecasts by age, rates one copy; two dead stores removed at boot |
| `trip-planner:geo:v3`, `trip-planner:venuegeo:v2` | ~0.03M | automatic lookups (derivable) AND the places, hotels and venues the traveller picked (data) | automatic entries capped (geocodes 500, ~65K at ~130 per entry; venues 300, ~32K); picks never trimmed or expired; never given up to make room (Trip Planner FINDINGS, "Picked places are data") |
| `maptapRivalsDailyCities/<date>` | 41K over 182 days | per-day puzzle cities | ~82K a year; past days feed its predictions, so not treated as a cache |
| apps' own data and `shevato:sync-base:*` | ~1.4M | user data | grows with use |

**The policy, and what is actually enforced.** Derivable caches are bounded
so the origin keeps room for data. The FPL Planner's persisted cache is the
one CHARACTER budget in code: 1.2M (its working set is ~0.99M: fixtures, the
current gameweek's live data, the manager's own entries). The Trip Planner's
caches are bounded by ENTRY counts, not characters: at their caps and today's
entry sizes they come to about 0.49M, almost all of it the visa dataset, whose
size nobody here controls. Together that is about 1.7M, roughly a third of the
quota, and every cache write is best effort (a refused write keeps the copy in
memory and never fails a request). On top of that, the one write that must not
fail, the Trip Planner's trip, reclaims derivable caches on a genuine
`QuotaExceededError` (`setItemMakingRoom`): the fallback for an origin filled
anyway.

**Why not IndexedDB.** Its quota is a share of the disk rather than 5 MiB, so
moving the big caches there would also stop them competing with data. It was
not done because the problem was unbounded growth, which a budget fixes with a
few lines in one function, while IndexedDB is asynchronous: the FPL client
reads its cache synchronously inside `fetchPath`, and moving it would change
read order and timing in code the FPL regression rules guard, for room the
budget already leaves free. Revisit it only if a cache that cannot be
bounded small enough appears.

**Conflict copies: what they are, and how they are bounded.** The sync
engine (`preserveConflictCopy` in `sync-system/storage-sync-robust.js`) keeps
the LOSING side of a conflict as a plain device-local key: when a record both
devices changed keeps the cloud's version (`record-conflict`, this device's
value saved), when one whole value replaces another (`local-superseded`,
`remote-superseded`), and when signed-out work meets the account's parked data
(`parked-account-work`). Derived keys never get one. The notice that announces
a conflict offers the copy as a JSON download
(`__shevatoDownloadConflictCopies`); nothing restores it automatically. Every
copy is the WHOLE value, and the cap is 20 copies, oldest dropped. On the
owner's device on 2026-12-10, 9 of the 20 were `trip-planner:v1` (0.53M of
0.62M), and every one of them named a single conflicting record, `trips`:
the trip value's records are its top-level fields, so the record that
conflicted IS the whole trip list. Keeping only the conflicting records would
therefore save nothing for the trip. Exact duplicates were 4 of 20 copies,
24K of 617K, so de-duplicating is not worth a change to the sync engine
either. Six of the trip copies were made within one hour on 2026-12-06 (two
devices editing the same trip), each a full trip.

The retention policy (owner-approved 2026-12-10,
`planConflictRetention` in `sync-system/sync-helpers.mjs`): at most 20 copies
(`CONFLICT_COPY_MAX_COUNT`) and 1,000,000 characters for all copies together
(`CONFLICT_COPY_MAX_CHARS`, key plus value as stored). Over either limit, the
oldest copies go first, but never the newest copy of each key, so the latest
loss of every value stays recoverable. When the protected copies alone exceed
a limit (one copy larger than 1.0M, or more than 20 keys each with one copy)
they are all kept and the engine logs a warning: the budget gives way, the
only copy of a value does not. Worst case: 1.0M, plus at most one copy per
synced key beyond it. With it, enforced caches (1.2M) plus conflict copies
(1.0M) plus the Trip Planner's capped caches (~0.49M) leave about 2.5M of the
5.24M for user data, which today is ~1.6M including the trip. The cost: a run
of conflicts on one big value (the 12-06 hour) keeps roughly six full trips
instead of up to twenty versions.

The policy runs only when a new copy is written, never at start, so the
copies already on a device stay as they are until then (the owner's 20, 0.62M,
fit it anyway).

**The copies on the device are the truth, not the index.** The index
(`shevato:sync-conflicts`) is a list kept beside the copies, and it can be
wrong: an interrupted write or a hand-cleared key leaves it naming a copy that
is gone, and a failed index write or another tab leaves a stored copy out of
it. Every copy carries its own key, reason and time, so the engine rebuilds
the list from storage instead (`conflictCopiesOnDevice`: the
`shevato:sync-conflict:` keys themselves, plus the index's ids and this page's
own copies for a storage that cannot list its keys), reads each copy back,
and decides retention, protection and listing (`listConflictCopies`) from the
copies that parse and name their key. So the newest copy of a value is
protected only if it is really there; a copy whose index write failed is
still listed, downloadable and counted; a copy that cannot be read is never
counted, protected or removed; a removal that fails leaves the copy listed;
and the index is rewritten from the result after every write, best effort.
Copies are ordered by their own `at`, then by id, and ids carry a per-page
counter, so copies written in the same millisecond keep their order.

When the browser refuses the new copy, the engine first removes unprotected
copies oldest-first, retrying after each; if that is not enough, the copy is
kept in memory for the page, still readable and downloadable, and the
conflict's record says `stored: false` with `failure` (`quota`, or the error's
name). Both notices (`assets/js/sync-status.js`, the Gym Tracker's own) then
say so without claiming it was saved: storage is full for a quota refusal,
"this device would not store it (<name>)" otherwise, and "Download the copy".
Such a copy stays on offer across later conflicts until it is downloaded or
the notice is dismissed: each notice holds every unstored copy it has seen,
adds "an earlier version from this page could not be kept either" to the next
conflict's text, and its button hands the engine all of them. A download the
engine could not make keeps the offer. A copy not downloaded is gone when the
page closes (owner-accepted). Guards: the RETENTION and DEVICE TRUTH cases in
`sync-system/tests/storage-sync-conflicts.test.mjs` (four DEVICE TRUTH cases
fail on the engine before), and the unstored-copy cases in
`assets/js/tests/sync-status.test.js` and
`apps/gym-tracker/tests/sync-status.test.mjs` (five fail on the notices
before).

**The owner's remaining keys.** The non-cache World Cup keys (`wcf-squad`,
`sp-wc-auto`, `sp-wc-sound`, `sp-wc-locks`, `sp-wc-results`),
`shopifySelectors` and MapTap Rivals' data stay by the owner's decision.

## What accretes here is untracked, and the tracked tree is already clean (2026-09-17)

A full stale-artifact sweep of the repository found **nothing removable under
git**. 997 tracked files, zero unreferenced images, zero dead fixtures, zero
superseded docs. Every candidate that looked stale by name turned out to be
load-bearing, and the reasons are worth keeping because the next sweep will
find the same candidates:

- `apps/trip-planner/AUDIT-2026-08-22.md` is cited by four live test files
  (`apps/trip-planner/tests/audit-2026-08-22.test.js`, `audit-data.test.js`,
  `audit-assistant.test.js`, `apps/trip-planner/e2e/audit-fixes.mjs`) and by
  `apps/trip-planner/FINDINGS.md`, which says it is kept beside it. A dated
  audit summary is not disposable once tests carry its finding IDs.
- `apps/fpl-planner/GW1-RUNBOOK.md` reads as a finished checklist (every box
  ticked, all four facts answered) but it is the operational record FINDINGS
  points at twice, and the procedure recurs at every season's GW1.
- `images/fpl-planner-logo.png` is unreferenced on purpose: it was the apps-hub
  card mark until 2026-09-07 and the source art it was cropped from is deleted,
  which `apps/fpl-planner/FINDINGS.md` states.
- `apps/fpl-planner/tests/fixtures/gw1-2026/*` is read through a computed path,
  so a reference search reports it as unused.
  `apps/fpl-planner/tests/fixtures/README.md` warns about exactly this. Most of
  the rest of a naive orphan scan is test files, which are reached by glob and
  so are "unreferenced" by construction.
- `scripts/indexnow-submit.mjs` and the `<32-hex>.txt` key beside it are
  deliberately hand-run and wired into no script.

The accretion is entirely in the gitignored working tree, and it is fast.
**78,881 screenshots over 3.0 GB in 52 round directories** going back to
2026-09-02, every round merged and closed; a 70,473-entry `dist/` (`du` calls
that 1.5 GB, but `build-publish-dir.mjs` hard-links rather than copies, so most
of those bytes are the generated Rising Shows and Gym Tracker trees counted
twice); `.coverage/`; and two Firebase emulator `*-debug.log` files. Most of
those rounds' own session reports under `.reports/` already point at screenshot
directories that no longer exist, which is the normal lifecycle working: the
report is the durable record, the pixels are not. The dangerous one was not the
size, it was `dist/`, four days stale, because
`netlify deploy --prod --no-build` publishes whatever bytes it finds there and
the build-minute freeze makes that the standing publish path.

`.gitignore` gained the disposable classes that were not yet named: `.audit/`
(which `AUDIT-2026-08-22.md` already described as ignored), the node:test
reporter output a local reproduction of the CI unit job drops at the root
(`*.junit.xml`, `*file-times.md`), `.eslintcache`, `*.cpuprofile`,
`*.heapsnapshot`, `*.orig` and `*.rej`. The standing rule is in `CLAUDE.md`,
"Close the round on the artifacts too".

## The Chrome 99 crawler is blocked at the edge (2026-10-02)

GA's 5 September - 2 October report claimed 2,103 active users (+163%) at a 3 s
average engagement. 1,191 of them were one scraper, found in the BigQuery
export (`shevato-site.analytics_430646926`):

- `device.web_info.browser_version = '99.0.4844.51'` (a March 2022 build),
  Windows 10, desktop, `geo.country = 'China'` with no city, `zh-cn`, direct
  with no referrer.
- Every one of its 1,884 pseudo IDs (2026-08-08 to 2026-10-01) has exactly
  first_visit + session_start + one page_view, on one day. None ever had a
  second page view. 33 sent a single unload `user_engagement` of 1-8 s.
- It runs JavaScript, so GA counts each fetch as a new user. Almost all hits
  are generated Rising Shows show pages (770 distinct in 8 days), a few Gym
  Tracker exercise pages.
- 5-34 IDs a day since the export began, so it was already about half of
  every earlier fortnight's "users"; on 2026-09-24 it stepped up about tenfold
  (107-216 a day).

Without it, and without the Baidu WebView cohort, external users went 324 ->
199 (8 Aug - 4 Sep vs 5 Sep - 1 Oct) while engaged non-China users went 34 -> 44.

`netlify/edge-functions/block-crawler.mjs` answers 403 (`no-store`,
`noindex`) only when ALL three match: the UA contains `Chrome/99.0.4844.51`,
the UA contains `Windows NT 10.0`, and Netlify's `context.geo.country.code`
is `CN`. Everything else passes through untouched (the handler returns
`undefined`). It runs on pages only: `excludedPath` keeps `/.netlify/*`,
`/assets/*`, `/images/*` and every static extension out, so invocations track
page views, not asset requests. It logs and stores nothing; privacy.html's
hosting paragraph says so. GA4 data filters cannot express a UA rule (they
cover internal IP and developer traffic only), which is why the block lives
at the edge and not in GA.

**Checking it worked:** the daily table after deploy should show near-zero
rows for that `browser_version`. Rows that still arrive mean the crawler's
HTTP User-Agent differs from what GA parsed (GA reads UA client hints too) or
Netlify geolocates it outside CN; confirm with a draft-deploy curl before
widening the match. If it pivots to a new fingerprint, add it with evidence of
the same shape (one view per ID, never a second visit), never by country alone.

## A stale deploy log reads exactly like a missed deploy (2026-09-16)

The Firestore rules were verified in production and are byte-identical to the
committed `firestore.rules` (sha256 `750c9d13`). Getting there corrected a
wrong conclusion worth writing down.

The 2026-09-15 portfolio audit reasoned: rules deploys are manual, the MapTap
README's deploy log stops at 2026-09-08, and `firestore.rules` last changed in
PR #538 on 2026-09-13, therefore production is probably serving the pre-#538
ruleset and is missing the R-3 handle-directory fix. Every one of those
premises was true and the conclusion was still wrong.

Reading the live state settled it. The released ruleset was CREATED at
`2026-09-13T20:55:10Z`, 37 seconds after #538's commit timestamp, which is what
`firebase deploy` run straight after a merge looks like. The drift was in the
documentation, not in production.

Two durable lessons:

- **A deploy log that nobody updates is indistinguishable from a deploy that
  never happened.** That is why the record is now `firestore-rules-deploy.json`
  with a test over it, rather than a paragraph in a README.
- **Read the live state before concluding from the repo.** It took one
  authenticated GET. The reason the audit did not is that the first attempt
  returned 403: local Application Default Credentials need a quota project for
  `firebaserules.googleapis.com`, and the fix is an
  `x-goog-user-project: shevato-site` header on the request, not new
  credentials. Worth keeping, because that 403 looks like "no access" and is
  actually "say which project pays for the call".

  ```sh
  TOKEN=$(gcloud auth print-access-token)
  curl -s -H "Authorization: Bearer $TOKEN" -H "x-goog-user-project: shevato-site" \
    https://firebaserules.googleapis.com/v1/projects/shevato-site/releases
  # then GET the rulesetName it points at; source.files[0].content is the live text
  ```

The Rules API exposes only the CURRENT release, not its history, so there is no
way to prove after the fact which ruleset was live on a given day. Recording a
deploy when it happens is the only way to know, which is the whole point of the
committed record.

## Revalidation on this site returns 200, not 304 (2026-09-16)

Netlify's default for any path with no `[[headers]]` rule is
`public, max-age=0, must-revalidate`. That reads as "cheap: the browser keeps
the bytes and just asks whether they are still good". On this site it is not,
because the asking does not work.

Measured against production, fetching each URL and immediately re-requesting it
with the exact `ETag` the edge had just issued and the same `Accept-Encoding`:

| URL | Conditional GET |
|---|---|
| `apps/rising-shows/shows-index.json` | 200, 3,122,424 B |
| `apps/trip-planner/js/app.js` | 200, 226,869 B |
| `apps/mario-kart/css/sidebar.css` | 200, 7,776 B |
| `apps/rising-shows/js/app.js` | 200, 88,831 B |
| `apps/arena/js/app.js` | 200, 102,286 B |

No `Last-Modified` is sent either, so `If-Modified-Since` is never offered.
`must-revalidate` therefore meant "send it all again", on every navigation, for
every asset that matched no rule. Mario Kart loads 44 of its own JS and CSS
files per page.

METHOD NOTE, because this is easy to get wrong in both directions. Fetch the
ETag and issue the conditional request in ONE sequence with matched
`Accept-Encoding`. The brotli and identity representations carry DIFFERENT
ETags (`"...-ssl-df"` vs `"...-ssl"`), so a mismatched pair reports a false
200; and two separate `curl` runs can land on different edge nodes, which is
how an earlier pass at this measurement got a 304 for two of these files and
concluded the opposite. Both traps produce a confident wrong answer.

Fixed by naming the paths in `netlify.toml`, per app rather than as one
`/apps/*` glob. The glob was rejected on purpose: the two service-worker apps
(gym-tracker, trip-planner) must keep `max-age=0`, because a fresh-enough
subresource is served from Chrome's memory cache WITHOUT firing the worker's
fetch event, and a broad rule plus carve-outs would make the outcome depend on
rule ordering. An app with no rule is uncached, which is safe; an app wrongly
caught by a glob is not. Trip Planner was only ACCIDENTALLY safe before this
(it took the default because nothing named it) and now says so explicitly.

`tests/static/netlify-cache-headers.test.mjs` pins both directions and derives
the service-worker list from `apps/*/sw.js`, so an app that gains a worker and
a positive max-age in the same change fails rather than passes.

WHAT WAS REJECTED, and why it is worth not re-litigating: deploy-time
minification. Measured, minifying would save roughly 26-56% of the
already-brotli bytes on a COLD load (the comment density in this repo is high,
so the estimate is unusually favourable). Against that, the entire test estate
runs against source, not `dist/`: the unit suites `require()` source files, the
CDP browser suite serves the repo root, and
`tests/static/classic-script-scope.test.mjs` reads the committed scripts. A
minifier bug would ship to production invisibly, which is precisely the failure
mode of PR #530. It would also need a 5th npm dependency against four stated
exceptions, and would replace `build-publish-dir.mjs`'s hardlinking (chosen to
cut the Netlify build from 22.8s to 4.4s, for build-minute reasons) with
read-transform-write. The caching fix above is most of the win for none of
that risk. What would change the decision: RUM showing cold-load bytes are the
binding constraint, AND a plan to point the browser suite and the scope guard
at `dist/`.

## Netlify build minutes: where they went, and what changed from 1 October (2026-09-14)

Evidence: the Netlify API for the production project (account capabilities and
usage, `build_settings`, all 475 retained deploys and 542 builds), nine deploy
logs replayed through Netlify's log socket, an strace of a full
`npm run build:site`, a tree-only mirror of every pull-request ref, and current
Netlify documentation. Nothing was built to measure it.

### The allowance

- The production project `shevato` (id `fe5f021f`) belongs to team "Nikita
  Soifer" (`nsoifer`) on the LEGACY Free plan (`type_slug: free-is-free`, no
  payment method): `build_minutes.included: 300`, one concurrent build. The
  duplicate `shevato-site` project builds on the other account's quota, not
  this one.
- The period is the calendar month in Pacific time: it started
  `2026-09-01T00:00:00-07:00` and resets `2026-10-01T00:00:00-07:00` (07:00 UTC).
  `netlify api getAccountBuildStatus --data '{"account_id":"5cc8698d7d8bfb2393910ada"}'`
  gives `minutes.current` (326 on 14 September) and `previous` (319, August).
- Counted, per Netlify's pricing FAQ: from `Fetching cached dependencies` to
  just before `Starting post processing`, for production builds, Deploy
  Previews and branch deploys alike, failed builds included. Post-processing,
  "Site is live" and the cache upload fall outside it. `netlify deploy` from the
  CLI costs nothing. What a build cancelled by an `ignore` command costs is not
  documented.
- `deploy_time` times 0.92 reproduced the counter twice: 327.2 raw minutes when
  the account recorded passing 300 (13 September 22:17 UTC), 352.6 at the
  reading of 326. The budget below uses that factor.
- Over the limit, the docs say new builds stop for every site on the team while
  sites keep serving. The account instead recorded
  `usages_exceeded: build_minutes, limit_type: "unenforced"` and every later
  build ran. Neither source explains the other, so treat a hard stop as
  possible. The more dangerous limits are the others: exceeding bandwidth
  (100 GB) or function invocations (125,000 per site) on legacy Free pauses
  every site on the team. Neither is close.
- Deploys are kept 30 days: the API's history starts on 2026-08-15 and the 67
  older builds read `deleted`. The published deploy and the latest successful
  production deploy are always kept, so rollback reaches back 30 days.
- Credit-based plans are a one-way move off legacy. The new Free plan charges
  15 of its 300 credits per production deploy (20 deploys a month); Personal is
  $9 for 1,000 credits (about 66). This site ships 95-200 production deploys a
  month, so neither fits, and neither is needed (see the budget).

### Where the minutes went

| Period (Pacific) | Production builds | raw min | Deploy Preview builds | raw min |
|---|---|---|---|---|
| 15-31 August | 70 (12 bot) | 65.4 | 119 (12 bot) | 143.1 |
| 1-14 September | 93 (16 bot) | 107.4 | 183 (18 bot) | 246.5 |

- Previews were 69% of September's minutes. A pull request built 1.65
  (August) to 1.99 (September) previews, every previewed pull request then
  built again as its production merge, and the Rising Shows bot's previews took
  140-181 s each (they upload thousands of changed data files), the slowest
  builds of the period.
- Deploy Previews were switched off on 2026-09-14 (`build_settings.skip_prs:
  true`). Production is what remains: 69 s average, 67 s median, 89 s slowest in
  September, with 16, 12 and 14 production deploys on 6, 7 and 8 September.
- No commit was built twice: no two retained deploys share a `commit_ref`. The
  six `Skipped` builds were superseded in the queue and cost nothing.
- Netlify runs no tests. `build:site` only generates; every test runs in
  GitHub Actions, so there is no duplicated safety layer to remove.

### Why Netlify builds

| Event | Trigger | Build |
|---|---|---|
| Push to `master` (a squash merge, or the Rising Shows bot's merge commit) | GitHub App | production, about 1.1 billed min |
| Pull request opened or updated | GitHub App | Deploy Preview, OFF since 2026-09-14 |
| Push to any other branch | none (`allowed_branches: [master]`) | none |
| Rising Shows refresh (daily 06:00 UTC, disabled until 1 October) | its merge to `master` | one production build a day, about 33 min a month |
| Build hook, CLI deploy, workflow calling Netlify | none existed: `listSiteBuildHooks` is empty and every deploy to 14 September is `deploy_source: api`, `manual_deploy: false` | none |
| Merge to `master` from 2026-09-15 to the 1 October reset | none: `build_settings.stop_builds: true`; each merge is built locally and published with `netlify deploy --prod --no-build` | none (a CLI deploy costs no build minutes) |

Functions are bundled inside every build (1 s). There is one edge function
(`block-crawler`, below, since 2026-10-02) and no build plugins.

### Where one build's time goes

Nine logs, 2-14 September:

| Step | Time |
|---|---|
| cache download and extract (391 MB, when the cache is not local) | 0-8 s |
| repo prep and dependency install (npm itself reports 0.6 s, cached) | 5-8 s |
| `fetch-data.js`, the pinned dataset | 3.4-4.3 s |
| `build-show-pages.js`, 34,873 pages | 15-22 s |
| `split-data.js`, 34,873 detail files | 4.4-6.3 s |
| `build-publish-dir.mjs`, 70,789 files | 8-20 s, 18-20 on most |
| functions bundling | 1 s |
| deploy step, including 8-14 s hashing 70,789 files | 13-22 s |

`build-publish-dir.mjs` awaits one `mkdir` and one `link` per file: 140,000
thread-pool round trips. The same walk with synchronous calls, creating each
directory once, ran in 4.4 s instead of 22.8 s locally and produced the
identical file list with identical inodes. It has been synchronous since
2026-09-15.
Nothing else is worth changing: install is cached, generation scales with the
dataset, and hashing is Netlify's.

### The ignore rule: `scripts/netlify-ignore.mjs` (wired in `netlify.toml` 2026-09-15, running from 1 October)

It skips a build only when every file that differs between the commit
production serves and the commit being built is Markdown, under a `tests/`,
`test/`, `tests-rules/` or `e2e/` directory, under the root `.github/`, or
`eslint.config.mjs`, and is neither published nor under `netlify/`. Everything
else builds.

- **The baseline is what production serves, not `CACHED_COMMIT_REF`.** Netlify's
  documented pattern diffs from the last commit the build CACHE saw, and the
  docs do not say whether previews and production share that cache. If they do,
  a squash merge whose tree a preview built would diff as empty and never
  deploy. `scripts/stamp-release.mjs` stamps `COMMIT_REF` into
  `assets/js/analytics.js`, so the script reads that file from the live site and
  diffs from the commit it names. A stale read can only name an older commit,
  and an older baseline builds.
- **`--no-renames`.** With rename detection, a published file moved into
  `tests/` lists only its new, inert-looking name.
- **Fail-safe.** A missing variable, failed request, unstamped helper, unknown
  or non-ancestor commit, or git error exits 1, and Netlify builds.
- **Forcing a build** (an environment-variable change needs one): "Clear cache
  and deploy project". Without a cache `CACHED_COMMIT_REF` equals
  `COMMIT_REF`, which always builds. A build hook bypasses `ignore` entirely.
- **Proofs.** `tests/static/netlify-ignore.test.mjs` classifies real merges,
  drives every fail-safe path, runs real git histories (the rename, a docs
  commit on top of an unshipped CSS change, a live commit on another branch,
  non-ASCII paths), and derives from the real inputs that no inert file is
  published or reached by the build command, the functions bundle or
  `netlify.toml`, and that the script imports only builtins (Netlify runs
  `ignore` on Node 18 without dependencies). The strace of `build:site` read no
  inert file. Replayed over all 163 retained production deploys against the
  blobless mirror, the script would have skipped 20 (21.9 raw minutes), and not
  one blob differed among published files, build inputs or `netlify/` in any of
  them. 14 of the 20 predate the publish directory (7 September), when Markdown
  was still served, so they show today's rule on yesterday's commit shapes.
  Run on Node 18.20.8 against the live site, a docs-only commit returned SKIP
  (exit 0); the live commit and a CSS change returned BUILD (exit 1).
- **Wider rules were measured and refused.** Treating non-build `scripts/` and
  function tests as inert raised September's skip rate from 12% to 16%, and
  everything plausible to 17%, at the price of maintaining a list of which
  scripts the build runs.

### Deploy Previews stay off

- They cost more than production: 69% of September. None of the four preview
  checks is required, and no workflow reads a preview URL.
- A narrower policy, previews only for pull requests that touch Netlify config,
  package manifests, `.nvmrc` or build scripts, still built 42-48 previews per
  half month (about 130 raw minutes a month). Every other pull request push
  would also start a build just to cancel it, and billing starts before an
  `ignore` command can run.
- What was given up: a pre-merge Netlify build (it caught the config schema
  error on #506) and a preview URL. Production safety is unchanged: a failed
  production build publishes nothing, and the previous deploy keeps serving.
  The duplicate `shevato-site` project still builds previews on its own
  account, but nothing may rely on it.
- The preview URL came back on 2026-09-17 without a Netlify build: every PR now
  publishes its head as a CLI draft deploy (zero build minutes), and the owner
  is given that deploy's permalink in chat so they can compare it against
  production (`CLAUDE.md`, "Every PR: a `## DEV vs PROD` section").
- **A CLI draft deploy is `noindex` only without `--alias`.** Measured the same
  day on this project: `netlify deploy --alias pr-563` created a
  `branch-deploy` whose `pr-563--shevato.netlify.app` served NO `x-robots-tag`,
  while the same `dist` uploaded with no alias became a `deploy-preview` whose
  permalink served `x-robots-tag: noindex`. Pages carry `<meta name="robots"
  content="index, follow">` and the draft serves the real `robots.txt`, so an
  aliased draft is a crawlable duplicate of the site, exactly the
  `shevato-site` exposure above. The aliased deploy was deleted
  (`netlify api deleteDeploy`), which 404s its URL.

### Budget

Billed minutes a month, from September's per-build costs.

| Month | Previews on (to 14 Sep) | Previews off (now) | + ignore rule | + publish dir (1 Oct) |
|---|---|---|---|---|
| Normal: August's volume, 95 production builds | 316 | 102 | 94 | 78 (26%) |
| Heavy: 1-14 September's pace, 199 production builds | 699 | 212 | 193 | 161 (54%) |
| Extreme: 1.5 times September's merges, 282 production builds | 989 | 299 | 271 | 226 (75%) |

The normal row reproduces August's actual 319. The ignore column charges each
skipped build 15 s, an upper bound on its undocumented cost. With both
changes, 300 is reached at about 343 human merges a month (11 a day, every
day); today's setup reaches it at 249, and the one before 14 September at 51.

### 15 September to 1 October, and what to check after

`netlify.toml` has named the script as `ignore`, and `build-publish-dir.mjs`
has been synchronous, since 2026-09-15. That day Netlify builds on the
production project were stopped (`build_settings.stop_builds: true`) so that
nothing could spend any more of September's minutes. Until the 1 October reset
every merge to `master` was published by hand: `npm run build:site` in a clean,
detached checkout of `origin/master`, then `netlify deploy --no-build --dir
dist --functions netlify/functions --prod`. With no `COMMIT_REF`,
`scripts/stamp-release.mjs` stamps `git rev-parse HEAD`, so the release id
production serves still names the exact commit it was built from, and that is
the baseline the ignore rule reads. A deploy from a dirty tree would break that
promise; a deploy from an unpushed commit is caught, because the commit is not
in Netlify's clone and the rule builds.

After the reset `stop_builds` went back to `false` and merges build on Netlify
again. Measured 2026-10-11: every `master` commit since 1 October deployed, with
no failed or cancelled build; October had used 25 of the 300 minutes; and no
`[netlify-ignore] SKIP` had fired yet, because every merge so far changed a
published file. What to look for, and what each signal means:

- The first Netlify build compares against the last CLI deploy's commit. If
  only inert files changed since then it is cancelled, which is correct. To
  force it anyway use "Clear cache and deploy project", or
  `netlify api createSiteBuild` with `"clear_cache": true` in the body.
- A relevant commit's log shows `[netlify-ignore] BUILD: ...` and deploys as
  before, and the gap between the last `[stamp-sitemap-index]` line and
  `[publish]` is a few seconds, not 18-20.
- A deploy for a commit that changed only docs, tests, workflows or the lint
  config is cancelled with `[netlify-ignore] SKIP: ...` naming only inert
  files, and production's `analytics.js` still names the previous commit.
  Compare that deploy's `deploy_time` and the account minutes before and after
  it to learn what a cancelled build really costs; the budget above assumes
  15 s.
- The Rising Shows refresh always builds: its merge changes published data
  files.

Rollback: revert the change (the revert touches `netlify.toml`, so it builds).
To force a build at any moment, "Clear cache and deploy project"; it also ships
anything a skip ever held back. "Publish deploy" restores any deploy from the
last 30 days.

### Rejected

- **Promoting a Deploy Preview to production instead of rebuilding.** It is not
  a documented feature, and a preview is built in the `deploy-preview` context
  and stamped with the pull request's commit, not the commit on `master`.
- **Deploying from GitHub Actions with `netlify deploy --prod`** (zero Netlify
  minutes). It means a custom pipeline plus an account-wide token in repository
  secrets, for a site the October setup already keeps at 26-54%.
- **Caching generated pages between builds** with a local build plugin. It saves
  about 12 s a build, against a cache key that must name every generator input
  or production ships stale pages.
- **Batching or delaying production deploys, or refreshing Rising Shows less
  often** (33 minutes a month). Both trade what the site serves for minutes the
  budget no longer needs.
- **`NPM_FLAGS=--omit=dev`.** npm install already takes 0.6 s from cache.
- **A credit-based plan.** Irreversible, and 20 or 66 production deploys a month
  is below what this site ships.

## Sixty days of red runs, classified (2026-11-09)

58 failed or cancelled runs from 2026-09-10 to 11-09, every one read from its
logs (PR #656). What they were:

| Class | Runs | Cause | State |
| --- | --- | --- | --- |
| Superseded by a newer push, or cancelled before any work | 8 | `cancel-in-progress` doing its job | not a defect |
| Real defect on its own pull request | 9 | the gate working (browser, Rising Shows, FPL budgets, privacy date) | not a defect |
| FPL health probe, proxy served a stale copy | 9 | 11-05 (2 runs), 11-06, 11-09: partial 403s from FPL's edge, in the stored reports. 10-17 (2 runs): one 403 (#616). 10-14 (3 runs): cause never recorded | partial refusals excused once, with proof. Seen again 12-04 (#708) in a run whose other reads were all cache hits, so no proof counted; FPL's own 200 to the run's direct request is proof too since (FPL ledger 56) |
| Arena emulator e2e | 8 | the multiplayer e2e, removed 2026-10-17 | gone, none since |
| Refresh blocked by a red required check | 5 | 2 from the 09-13 browser flake, 3 from the real-clock fixture | clock guard below covers the 3 |
| Coverage job | 4 | budgets compared under instrumentation, one line-coverage floor | fixed 2026-09-14; floor passed the next week |
| Weekly mutation limit (3rd also a noisy CPU budget) | 3 | a job that outgrew its runner; budgets measuring neighbours | fixed, FPL ledger 46, 47, 49 |
| MapTap cross-tab write race (the `UTC+12` suite) | 2 | a real app bug: a hidden tab rewrote the log | fixed, unit guard in `app-helpers.test.js` |
| Browser flake on a no-code pull request | 2 | Gym Tracker at 390 px (09-13): a stalled Google CDN request, fixed in #535 and guarded by `third-party-boot-path`. An a11y contrast one-off (09-17): cause not established (trip-planner FINDINGS) | none since 2026-09-17 |
| FPL probe, real upstream or app failure | 2 | FPL 503s (10-23); the club-limit defect (10-24, #628) | the gate working |
| Deliberate drill or draft probe | 2 | a monitor drill, an autopilot probe on a draft | not a defect |
| Refresh: merge conflict, 6-hour cap on a full rebuild | 2 | one of each, neither repeated | not recurring |
| A fixture read against the real clock | 1 | FPL ledger row 45 | fixed; `future-clock` below |
| Gym Tracker unit race | 1 | fixed in 6a00ece1 | none since |

Since then (2026-12-04): the weekly `scheduled` run of 11-30 failed twice over,
both from changes of the days before. `cross-browser` still ran
`fetch-data.js` itself, without `RS_DATA_TOKEN`, so it could not read the
private data release (2026-11-29); every dataset step now goes through
`.github/actions/rising-shows-dataset`, enforced by
`ci-rising-shows-dataset.test.mjs`. And three `future-clock` legs failed the
TMDB refresh tests of 11-28, whose child process pins `Date.now` in a preload
that the job's `NODE_OPTIONS` clock shift replaced; a child that sets its own
clock clears `NODE_OPTIONS`, as `frozen-fixture-clock.test.mjs` already did.

The sweep after it (2026-12-04) ran every future-clock leg locally and read
every network call the workflows make:

- **Two Trip Planner tests would have failed the next weekly run** (+8 days).
  Not an app bug: the harness runs the app in a `node:vm` context, whose own
  `Date` stayed on the real clock while the test computed times on the
  shifted one, a split no real run has. `shift-clock.mjs` now hands every vm
  context the shifted `Date`. And the weekly job only
  ever found clock bugs after they merged (FPL ledger 45, 11-30, this), so
  `ci.yml` `future-clock-shard` runs the estate eight days ahead on every
  pull request, inside the required `test` verdict.
- **One network blip was a red run in all of these places.** The refresh workflow's
  IMDb downloads, `git fetch`/`git push`, release uploads and pull-request
  creation; Playwright's browser download; the rules job's firebase-tools and
  emulator-jar download on a cache miss; `seo-live`; `tmdb-age`; the season
  archive download; the FPL health monitor's GitHub API calls; the GitHub FPL
  probe; and the bot PR autopilot on a dropped connection, a 429 or a body cut
  mid-read (its 5xx retry, #664, came after the 11-12 failure). Each now
  retries a bounded number of times, and a failure that lasts is still red.
  The release upload of the immutable copy gained `--clobber` (its name
  carries the run's id, so a retry can only replace its own upload), and the
  pull request is opened through a check for an open one first, so a retry
  never opens two.
- **A Chrome that never opened its DevTools port** failed browser shard 5 on
  this very pull request (52 s in, "still running" after 30 s, before any
  suite). `tests/browser/run.mjs` now kills such a launch and tries again, at
  most three launches, printing each failed one; a third failure is still
  INFRASTRUCTURE.
- **`tmdb-age` no longer goes red for doing its job.** It used to fail every
  run that triggered the production rebuild, so a working safeguard read as a
  failure. A triggered rebuild is now a warning, and the run is red when the
  hook is missing or fails, or when data was already expired 8 days ago (every
  build drops it, so last week's rebuild never landed). `npm ci` goes through
  `retry.sh` too.
- **Still red by design:** an FPL refusal the health run cannot excuse (FPL
  ledger 56), and a failure that outlasts its retries.

Coverage can mark lines run that never ran (2026-11-10). Two unsharded runs
read `apps/fpl-planner/js/engine/explain.js` at 99.13% and 98.25%: lines 742
to 748 (the `no_slot` answer of `whyNot`) were reported executed twice in one
and not at all in the other. A tracer written into line 742 recorded no
execution on GitHub with coverage on (2 runs, LCOV still reporting those
lines executed twice) or off (2 runs), or locally. So the variation is V8 or
Node attributing a count to lines that did not run, not a test that runs
differently. It reproduces in an unsharded run, so the shards did not cause
it; it moves one file by under a point, and nothing here can change it short
of replacing Node's coverage.

What a future session should keep:

- **A monitor, a budget or a baseline that runs beside other work measures the
  other work.** CPU budgets inflated by up to two times in a share, and a
  mutation baseline starved past its limit when it ran next to the mutants. Run
  the thing that judges alone.
- **A job that grows needs a guard at the point of growth.** The mutation table
  grew for weeks before any run noticed. `mutation-check.test` fails on the pull
  request that adds too much.
- **`future-clock` in `scheduled.yml` runs the estate at +8, +35 and +180 days and
  in both extreme zones**, so a test frozen against the real clock fails there;
  since 2026-12-04 every pull request runs the +8 day leg too
  (`future-clock-shard`). Ten date and zone combinations were run on GitHub on 2026-11-09 (7,528
  tests each, no failures).
- Browser suites have not gone red on a no-code pull request since 2026-09-17.

## Why pull-request CI failed, and what the pipeline is now (2026-09-14)

Evidence: the 400 most recent Actions runs (2026-09-08 to 09-14), every failed
job's log, per-step timings, and local measurement runs. Pull-request CI was
four workflows (tests, lint, browser tests, arena emulator), about 13 minutes
of wall clock, and red for one reason or another on a large share of runs.

**What actually failed, by mechanism** (not by test name):

| Mechanism | Runs | State before this change |
| --- | ---: | --- |
| Arena Globe Drop "Ready advances the round early": a two-RPC transaction whose read/commit stall under CPU starvation ate the reveal window | ~15 | fixed 2026-09-12 (single-write advance, `apps/arena/FINDINGS.md`); no recurrence in ~30 runs since |
| Arena S6 "timeout: Runtime.evaluate": a send timeout inside `waitForExpr` aborted the scenario | 5 | fixed 2026-09-08 (a slow poll is not a verdict, `cdp.mjs`) |
| Arena Scope step exiting on `grep` matching nothing under `bash -e` | 2 | fixed 2026-09-08 |
| Real-clock tests: MapTap "UTC+12 counts today's games" failed whenever the host day and Auckland's matched (00:00-12:00 UTC, every day); gym "quick session counts toward week stats" failed early on Mondays | 3 | fixed on master in #538; the failing runs were a branch that predated it |
| A stalled www.gstatic.com request kept Gym Tracker from booting (six "unrelated" 390 px failures on a data-only bot PR) | 1 | boot path fixed in #535; the suites still loaded the SDK live (fixed here) |
| Auth-modal busy state read 300 ms after a 1,200 ms stub | 2 | fixed 2026-09-09 (wait for the re-enable) |
| Trip Planner "scrolling fetches the venues that came into view" (9 -> 9): the check's scroll jumped past the lazily loaded venues instead of moving through the board | 2 | test fixed in d59eb11 before #530 merged |
| Real regressions caught correctly (#530's `API` collision, check-count pins after an app was removed, the Rising Shows perf contract) | 4 | not failures of CI |

The Arena flake was most of the pain, and the clock and CDN failures were most
of the "completely unrelated to my PR" reports: they depended on the time of
day and on a CDN, not on the change.

**Live defects in CI itself, found and fixed in this round:**

- **The browser suites depended on the internet.** One run sent 3,072
  requests to real third-party hosts (Firebase SDK, Google Fonts, Font Awesome,
  TMDB, the MapTap daily puzzle which changes daily, map tiles, trip APIs).
  Every page now answers them locally: a committed mirror for the CDN assets,
  a fixed puzzle, refusal for the rest (`tests/browser/third-party.mjs`).
- **Every squash merge re-ran the whole estate on master.** The "already
  tested?" guard compared `HEAD^{tree}` with `HEAD^2^{tree}`, which a squash
  commit does not have, and the Arena workflow had no guard at all. A flake in
  that duplicate run turned master red for a tree that had passed.
  `scripts/ci-already-tested.mjs` now compares the pushed tree with the pull
  request head through the API and requires that head's CI run to have passed.
- **The Rising Shows dataset step made CI check less, silently**: a run-id
  cache key that never hit (evicting other caches), a cached directory that
  restored a stale copy over the tracked `season-overviews.json`, and
  `continue-on-error` that turned a failed download into 64 skipped assertions.
  Details in `apps/rising-shows/FINDINGS.md`.
- **Five checks never ran on CI**: the generated Gym Tracker exercise pages and
  the built Rising Shows show page were never built, so those checks always
  skipped. They are built now, and CI mode (`BROWSER_TEST_CI=1`) fails any
  precondition skip, so a commit asserts the same things on every run.
- **The weekly coverage job was red for a measurement artifact.** Node's
  coverage table credits one module instance per file, and
  `sync-account-boundary.test.mjs` loads its engine as `?page=N` instances, so
  sync-system read 69.54% against a floor of 82. Merged from LCOV it is 93.36%;
  no floor changed.
- **Nothing bounded a hang** (the `test` job had no timeout, tests no
  per-test timeout), superseded pull-request runs were never cancelled, and
  failures were hard to read: 60,000 lines of TAP, "timed out waiting for
  headless Chrome" with no cause, and an Arena e2e that printed nothing for
  eleven minutes.

**Measured result** (first run of the new pipeline, PR #542 run 34811820850,
against the old pipeline's 38 green pull-request commits from 2026-09-08 to
09-14):

| | Old pipeline | New pipeline |
| --- | --- | --- |
| PR wall clock (first job queued to last job done) | median 13.1 min (12.3 to 18.1) | 8.55 min (-35%) |
| Longest path | browser tests, ~13 min (4 shards of ~12 min) | a browser shard, 505 s (six shards, 484-505 s each) |
| Arena, when its inputs changed | one job, 10.1-11.6 min | group 1 424 s, group 2 300 s, in parallel |
| Unit + static | ~3.7 min | 237 s (6,788 tests executed, 0 failed) |
| Lint | ~0.4 min | 27 s |
| Runner time per PR | ~64 min | 66.2 min |
| Push to master after a merge | the whole estate again: 27 pushes cost 275 + 177 + 77 + 11 workflow-minutes | skipped when the tree already passed |
| Browser checks executed on CI | 2,237 (5 always skipped) | 2,244, 0 skipped |

Every job of the new run started within 5 s of the run being created, so
nothing waited on anything it does not need. The six browser shards' suite
time was 455-479 s, within 5% of each other; the critical path is those shards,
ahead of Arena group 1. Six shards, not eight, because a public repository on
GitHub Free runs at most 20 jobs at once and a pull request now peaks at ten,
so two concurrent pull requests fit without queuing; eight shards would save
about a minute and queue the second pull request instead.

**Real-clock sweep.** The unit estate was run under eight shifted clocks and
zones (early Monday UTC, late Sunday Los Angeles, Monday in Auckland, New
Year's Eve, both DST changes, a leap day, month end at UTC+14). Apart from the
two already fixed, nothing failed except tests whose code runs in a `node:vm`
realm (its `Date` is not the shifted one, so that is an artifact) and the
privacy review-date guard, which compares against today by design. The sweep's
preload replaced `Date` in the main realm only, so code the Arena tests load
into a `node:vm` context through `apps/arena/tests/helpers/app-vm.js` kept the
real clock. That leaves nothing calendar-dependent unswept: the functions loaded
there (`maybeResetForNewRound`, `progressRoomClock`, `livePlayers`,
`joinPlayer`, `sweepStalePlayers`) only compare `Date.now()` against stored
timestamps to measure elapsed time, and the two places `app.js` formats a
calendar date (`shareResultCard`, `formatRelativeDate`) are not loaded into the
vm at all.

**The first scheduled run (34815661555) was red twice, both times CI's own
doing.**

- *Coverage: "FAIL: 2 test(s) failed under coverage", and no names.* The pull
  request had added `--test-timeout=180000` to `npm test` and the coverage
  runner as a per-test bound. It is per FILE: with process isolation it bounds
  every test in a file together (two 1.2 s tests under a 2 s bound are
  cancelled at 2 s). V8 coverage slows the heavy FPL files unevenly, measured
  one file alone on four cores: `backtest.test.mjs` 21.9 s plain and 173.4 s
  covered, `optimizer-consistency.test.mjs` 51.0 s and 125.1 s. A runner took
  2.1 times as long as those four cores for the covered estate (606 s against
  288 s), so both files ran past 180 s and were killed, all their tests
  passing. The runner now names every failing test with its location and
  error, and the unit job and the coverage runner both print their slowest
  files against the bound (`scripts/test-file-times.mjs`), so the margin is on
  every run instead of discovered by a kill. That table then showed the plain
  bound was no safer: on a runner `optimizer-consistency.test.mjs` took 156.9 s
  of `npm test`'s 180 (87%), one slow runner away from killing a passing file
  on an unrelated pull request. Both bounds are set from those runner numbers
  now: `npm test` 600 s, coverage 1200 s (the slowest covered file took 281.5 s
  on one runner and 491.2 s on another an hour later) with 45 minutes for the
  job. The coverage job also restores the Rising Shows
  dataset; without it the real-catalogue tests skipped there (16 skips to the
  unit job's 7).
- *Coverage, once nothing was killed: two FPL CPU budgets* (a live-sized plan
  at 10062 ms against 10000, a transfer search at 2315 ms against 1500), both
  passed by the same run's plain unit job. Instrumented CPU is not planner CPU,
  so the six budgets compare only on the plain run and report under coverage;
  details in `apps/fpl-planner/FINDINGS.md`.
- *The dataset cache went cold after every data refresh.* The refresh bot's
  pull request merges with GITHUB_TOKEN, and that push starts no workflow, so
  the push-only `dataset-cache` job never ran for a new pin: after #543 merged
  at 11:37 UTC, master's entry for its pin was saved only by the weekly run at
  13:49. `refresh-rising-shows.yml` now saves the new pin's entry on master
  itself, before it opens the pull request. That the bot's merge starts no
  master CI run is intended, not a hole: branch protection is strict and
  requires lint, test, browser and rules on an up-to-date head, so the merged
  tree is the tree its pull request tested, which is the same guarantee the
  plan job relies on when it skips a person's merge (#543's merge tree and its
  tested head are both `7039607c`).

  A dispatched refresh on the same day proved the warm-up end to end (run
  34896187775; IMDb had replaced `title.basics.tsv.gz` after the morning run,
  so the content hash really changed). The new pin's key,
  `rising-shows-dataset-1bcf0dba…`, missed, the split ran, and the entry was
  saved on `refs/heads/master`. Bot PR #546's test job and all six browser
  shards logged `Cache hit for` that key and skipped the save. Its merge
  `5293edc6` carried the tested head's tree (`3dfdffa5`) and started no
  workflow run at all.

  The same run exposed a race in `scripts/bot-pr-autopilot.mjs`, now fixed.
  GitHub merged #546 at 21:46:25, and the autopilot's poll a second later
  still read it as open and `behind`, because master already held the merge.
  Update-branch then answered 422 and the refresh job went red, with its data
  merged and its bot branch left on the remote. A 422 there now continues the
  bounded poll, which sees the merge on its next read.
- *The mandatory local browser gate then caught a real Gym Tracker data race*
  (three `gym-units F` checks), which CI and every earlier run had missed only
  because their test clicked before the app's sync refresh ran. It was not a
  flaky test: an asked measurement-units question could be decided for the
  user by the next scan, storing 34 in as 34 cm. The fix prevents new cases;
  profiles it already damaged were checked and cannot be told apart from
  correct ones, so they are left untouched. Details in
  `apps/gym-tracker/FINDINGS.md`.
- *Arena S5: `timeout: Runtime.evaluate`* from a polling loop that read the
  page with plain `evaluate()`, the send-timeout hole `waitForExpr` had closed
  for itself. `probe()` in `tests/browser/cdp.mjs` closes it for hand-written
  loops; details in `apps/arena/FINDINGS.md`.

### `ubuntu-latest` becomes Ubuntu 26.04 from 19 October 2026 (checked 2026-10-11)

GitHub moves the label to 26.04 over 19 October to 19 November
(actions/runner-images#14748). What the workflows take from the image is
Chrome (resolved by name in the browser and rules jobs), and, for the weekly
cross-browser job, `npx playwright install --with-deps firefox webkit`; Node
comes from `.nvmrc` and Java is pinned (Temurin 21), so neither moves.
Playwright 1.62.1 lists `ubuntu26.04-x64` with its own dependency map and
WebKit build. Measured rather than assumed: `scheduled.yml` was dispatched on
a throwaway branch whose `ci.yml` and `scheduled.yml` said `ubuntu-26.04`
(run 38156326357), and the whole weekly estate passed there - lint, unit,
all six browser shards, both Arena rules/emulator shards, coverage, and
cross-browser 8/8 with no skips. No workflow needed changing; pin
`ubuntu-24.04` only if a later image update breaks something.

## A stalled third-party CDN held every page (2026-09-13)

A request that is refused fails fast. One that is accepted and never answered
(a lossy mobile network, a captive portal, a firewall that silently drops
Google or Cloudflare traffic) holds whatever the browser was told to wait for,
for as long as the connection hangs. Until 2026-09-13 every root and app page
told the browser to wait for a third party before it could run anything:

- `firebase-config.js`, `storage-sync-robust.js` and `app-sync-init.js` were
  plain (deferred) module scripts. Deferred modules run in document order,
  DOMContentLoaded waits on them, and `firebase-config.js` imports the SDK from
  www.gstatic.com.
- Google Fonts (Raleway everywhere, Inter on Gym Tracker, Arena's three
  families) and cdnjs Font Awesome 6 (FPL Planner, Gym Tracker, Rising Shows,
  Kometa) were parser-inserted `<head>` stylesheets, which block rendering and
  every later script.
- Chart.js came from cdnjs as a parser-blocking classic script, in Mario Kart's
  `<head>` and near the end of MapTap Rivals' body.
- `apps/gym-tracker/css/exercise-page.css` `@import`ed Inter.

How it surfaced: CI run 34754204478 on the Rising Shows data PR #534 failed six
Gym Tracker checks at 390 px, every one downstream of `js/app.js` never
evaluating while a gstatic request stalled (`apps/gym-tracker/FINDINGS.md` has
the trace, including the poll-time figure that gave it away). Measured
afterwards in headless Chromium with each host blackholed: gstatic,
fonts.googleapis.com and cdnjs each independently kept DOMContentLoaded from
firing on the pages that used them for as long as the test waited (40 s), and
Mario Kart rendered nothing at all, while the same hosts refused booted in
under 3 s. The browser check below failed on all 16 pages before the change and
passes on all 16 after it.

What changed:

- The three Firebase module tags carry `async`. The late-sync order this allows
  was already supported: `sync-immediate.js` buffers writes until
  `syncSystemReady`, every `window.firebaseAuth` consumer waits for
  `firebaseAuthReady`, and `app-sync-init.js` checks `document.readyState`.
  Arena still waits for the SDK by design: its `js/app.js` imports
  `firebase-config.js`.
- Every third-party stylesheet uses the non-blocking form the site already used
  for its own Font Awesome 4 (`media="print" onload="this.media='all'"` plus a
  `<noscript>` copy). Every font request already asked for `display=swap`, so
  a fallback face first is not new behaviour, and the enforced CSP sets no
  `script-src`, so the inline `onload` runs.
- Chart.js 4.4.1 is served from `assets/js/chart-4.4.1.umd.min.js`,
  byte-identical to the cdnjs file (both pages keep the same `integrity`
  hash). It stays a synchronous script because both apps' chart code expects it
  loaded, and from this origin it adds no dependency the page does not already
  have. To upgrade it, add the new versioned file, point both pages at it with its
  SRI hash, and delete the old one.
- The generated exercise pages link Inter non-blockingly from the generator
  templates instead of the `@import`.

`privacy.html` named "a charting library" among what pages load from cdnjs
and Google Fonts until 14 September 2026. That over-stated what the pages
contact (it broke no promise). It was not corrected the same day only because
the review-date guard then demanded a date strictly LATER than the one PR #533
had just published, which refused an honest same-day follow-up; the correction
shipped on the 14th with the Arena chat and room and MapTap handle corrections.
The guard now asks for the UTC day a change ships instead, so a second policy
change on the same UTC day keeps its date and nothing waits for a date to roll
over (`tests/static/privacy-review-date-rule.mjs`).

Guards: `tests/static/third-party-boot-path.test.mjs` (async Firebase modules;
no third-party script without `async`; no blocking third-party stylesheet in
any page or generator template; no third-party `@import`) and
`tests/browser/suites/site.mjs` "boots with every third-party CDN stalled",
which pauses every gstatic, cdnjs and Google Fonts request on each page and
requires DOMContentLoaded. Since 2026-09-14 no browser suite reaches those CDNs
at all (they are served from a committed mirror, see the CI section above), so
that check produces its stall deliberately with a `'hold'` interception rule. `tests/static/stylesheet-chain.test.mjs` counts the
Raleway link outside its `<noscript>` copy.

## Marketing pages load auth only; Firestore is imported where it is used (2026-09-13, audit S-7)

**What every page paid for.** `firebase-config.js` is on every page, because the
header's Sign In needs `window.firebaseAuth`. It used to import and start the
Firestore SDK (with its IndexedDB multi-tab cache) and the Realtime Database SDK
as well. Measured on production before the change, fresh profile, cache off, GA
blocked, median of three loads: every marketing page (`/`, `/about`, `/work`,
`/contact`, `/apps`, `/privacy`) downloaded 216 KB compressed of Firebase code
(`firebase-app`, `firebase-auth`, `firebase-database`, `firebase-firestore`),
about three quarters of the 291 KB of script those pages load, and none of them
ever sent a Firestore request. On a mobile user agent `getAuth()` also installed
the popup/redirect resolver, which loaded Google's auth iframe on every page
view (3 more requests, about 40 KB).

**The split.**

- `firebase-config.js` is the app plus auth: `initializeAuth(app, { persistence:
  [browserLocalPersistence, indexedDBLocalPersistence, browserSessionPersistence] })`.
  localStorage first, as `setPersistence(browserLocalPersistence)` made it before;
  the other two are only read to find a session saved before that. No
  popup/redirect resolver, because nothing on the site signs in by popup or
  redirect (email and password, and anonymous guests for Arena). If a popup or
  redirect sign-in is ever added, pass `browserPopupRedirectResolver` there.
- `firebase-firestore.js` initialises Firestore on that app and is imported by
  the sync engine (`storage-sync-robust.js`), Arena's `app.js` and the MapTap
  rival network's dynamic import. App pages load it through the engine;
  account deletion on a marketing page gets it through `app-sync-init.js`'s
  dynamic import, only when used.
- The emulator seam spans both files through `firebaseEmulatorsEnabled`.
- The Realtime Database is gone: production always used Firestore
  (`USE_FIRESTORE` was hard-coded `true` and no caller passed `false`), so the
  engine's RTDB session and flush paths, the SDK import, `database.rules.json`
  and the database emulator were dead.

**After.** Measured the same way on the deploy preview of PR #540: every marketing page
downloads 136 KB of script instead of 291 KB (332 KB on the mobile user agent),
59 KB of it Firebase (`firebase-app`, `firebase-auth`) instead of 216 KB, and
parses 465 KB of JavaScript instead of 1,067 KB. The mobile auth iframe is gone
(31 to 32 requests instead of 33 to 34). App pages still load Firestore, 168 KB
of Firebase instead of 216 KB because the Realtime Database SDK went. The auth
adapter is ready at the same moment or earlier (the home page on a phone, 546 ms
median before, 501 ms on the preview) and DOMContentLoaded did not move. A
disposable-account probe on the preview signed up, synced, switched accounts,
deleted accounts and uploaded signed-out work exactly as on production.

Compare LOAD time on production, never on a deploy preview: previews inject
Netlify's collaboration drawer (`<script async src="/.netlify/scripts/cdp">`),
which production never serves, and it adds requests and delays `load` on every
page it lands on.

**Traps.** `firebase-firestore.js` must stay on the publish allow-list
(`scripts/build-publish-dir.mjs`), in Trip Planner's precache, in the Arena
workflow's inputs, and in both `eslint.config.mjs` blocks that name
`firebase-config.js` (the module block alone gave it 0 lint rules; the
correctness-rules block is the one that counts). Pinned by
`sync-system/tests/firebase-config-shape.test.mjs` ("firebase-config imports
only the app and auth SDKs", the `initializeAuth` persistence pin, and the
direct-Firestore-import allowlist).

## The index baseline, measured 2026-09-05

Read from the Search Console URL Inspection API the day the SEO round shipped,
so there is a real before-state to compare against rather than a guess:

| URL | Google's verdict | Last crawled |
| --- | --- | --- |
| `/home` | Submitted and indexed | 2026-08-30 |
| `/` | Page with redirect (correct, it 301s to /home) | 2026-08-16 |
| `/apps/arena/` | Crawled, currently not indexed | 2026-07-14 |
| `/apps/football-h2h/` | Crawled, currently not indexed | 2026-06-04 |
| `/apps/gym-tracker/` | Crawled, currently not indexed | 2026-05-20 |
| `/apps/maptap-rivals/` | Page with redirect | 2026-05-19 |
| `/apps`, `/work`, `/about` | URL is unknown to Google | never |
| `/apps/fpl-planner/`, `/apps/mario-kart/`, `/apps/rising-shows/`, `/apps/trip-planner/` | URL is unknown to Google | never |
| `/apps/rising-shows/shows/shape/rising/` | URL is unknown to Google | never |

**One page of the site was indexed.** Four app pages had never been crawled at
all, and every URL inspected reported `sitemap: []` - covered by no sitemap
Google knew about.

The cause was two things compounding. The header and footer were the site's
only internal link graph and robots.txt hid them (see the first section in this
file), so Google had almost no path from one page to another. And the canonical
`https://shevato.com/` property had **no sitemap submitted at all**: the only
registration was `https://www.shevato.com/sitemap.xml` on the domain property,
pointing at the `www` host that 301s to the apex, last downloaded 2026-08-05 and
reporting 34,494 URLs from before the sitemap was curated. `/home` is indexed
because it is where the apex redirect lands, which is the one path that did not
depend on either.

Two corrections to what this repo previously asserted, both of which were taken
on trust rather than checked:

- `sitemap.xml`'s own comment said submitting that one URL to Search Console
  covers all three sub-sitemaps. True in principle, but nobody had submitted it
  to the canonical property. Fixed 2026-09-05; Google downloaded it one second
  later with zero errors.
- "Re-submitting a sitemap does not speed anything up" is correct for an
  already-registered sitemap and was the wrong thing to say here, because this
  one was not registered.

Check the state, do not assume it. The API commands are in the README's
Deployment section.

## Indexed fell from 3.54K to 1 (Search Console, 2026-10-06 -> 2026-11-22)

Domain-property coverage, owner's read of the 2026-11-22 snapshot:

| Row | 2026-10-06 | 2026-11-22 |
| --- | --- | --- |
| Indexed | 3,540 | 1 (`/home`) |
| Crawled - currently not indexed | 61,325 | 64,901 |
| Excluded by noindex | 1,600 | 1,532 |
| Not found (404) | 169 | 178 |
| Page with redirect | 3,038 | 148 |

Investigated 2026-11-28 (Search Console API, live fetches, git history,
Google's Search Status Dashboard). Each claim is labelled by how strongly it
is known.

**Confirmed (complete data):**
- **The collapse was site-wide and on one day: 2026-05-29.** Search Console
  data starts 2026-05-14. App landing pages earned 2-13 impressions a day
  (positions about 6-16) from 05-14 to 05-28, 0 on 05-29, and about 0 ever
  since: 103 in May, 3 in June, then none.
  - The same day, show pages fell from 3,278 impressions to 270 (position 17
    to 55), and Gym Tracker exercise pages from 168 to 61 (40 to 63).
  - Pages unrelated to Rising Shows fell with it.
- **It fell inside Google's May 2026 core update**, which ran 2026-05-21 to
  about 06-02 (status.search.google.com). Later Google updates:
  - spam updates on 06-24, 08-18 and 09-24 (13 days long);
  - a core update from 11-10 for about 14 days, and another from 11-24.
- **Ten days before, on 2026-05-18/19 (088fc450), the site launched templated
  pages:** 6,778 show pages, 513 exercise pages and 51 exercise taxonomy
  pages. The show pages later grew to about 34.5k.
- **Every non-`/home` URL that ever had an impression was an old URL** (old
  `/apps/rising-seasons/shows/`, exercise pages, old `.html`/`www` forms).
  Nothing but `/home` has had an impression since 2026-09-29.
- **Site-side defects in that period:**
  - `/` served `noindex, follow` from 2026-05-04 to 06-03 (5514317d, fixed in
    8d1a97d1).
  - robots.txt blocked `/partials/`, the site's only internal navigation, from
    2026-05-04 to 09-04.
  - Both were in place for the whole rise and the cliff, so neither explains
    why 05-29 rather than 05-19.
  - The app URLs changed form in mid-May (`tracker.html` -> `index.html` on
    05-15, directory form on 05-18). That was not the trigger: the old `www`
    app URLs kept ranking (positions 5-15) through 05-28 and fell on 05-29
    with everything else.
  - `www` -> apex: `www/home.html` ranked until 06-03 and apex `/home` from
    06-04, so `www` was still serving on 05-29. The switch is a Netlify
    domain setting with no history; its date is inferred from Search
    Console, not recorded.
  - Searched for changes in the 05-25..05-29 deploys: robots.txt, netlify.toml
    and index.html history, `noindex` and robots strings, and the 05-28 site
    release's diff. No robots, canonical or noindex change turned up. Not
    every one of the period's 276 commits was read line by line.
- **The live pages are technically clean.** Googlebot's mobile UA, 2026-11-28,
  on the core pages, every app page, the hubs and a show page:
  - each answers 200, `index, follow`, a self-referencing canonical, no
    `x-robots-tag`, and 364-2,416 words of server HTML;
  - URL Inspection reports a successful fetch, robots allowed, indexing
    allowed and Google's canonical equal to ours;
  - every host and path variant consolidates in at most 2 hops.
  - That shows the pages CAN be indexed. It does not show the site is not the
    cause.
- **Content and links of the 2,000 curated show pages** (built 2026-11-28):
  - median 600 words, of which about 48% sits in 8-word phrases repeated on 10
    or more other show pages;
  - the page-specific half is IMDb ratings and vote counts plus TMDB
    overviews, cast and episode titles: third-party data in a template;
  - median random-pair overlap of phrases is 19%;
  - 1,281 of the 2,000 had exactly one internal inbound link, from a
    paginated A-Z page, and the deepest sat 10 clicks from /home (154 and 5
    after #694, `apps/rising-shows/FINDINGS.md`, "Season analysis").

**Sample-based (not a measurement of the whole):**
- The fixed T0 sample of 153 URLs, 2026-11-28
  (`apps/rising-shows/SEO-RECOVERY-SAMPLES.md`): nothing has been crawled
  since 2026-09-27 except `/home` (11-09).
  - Of its 139 show-related URLs, 10 were crawled between 07-18 and 09-19,
    and none after.
  - The core and app pages were last crawled on the owner's 09-27 request,
    or earlier.
  - `/contact`, `/privacy`, `/apps/gym-tracker/` and 14 of 15 hubs are
    unknown to Google, although all are in the sitemap Google reads daily.
- Real crawl volume needs the owner's Crawl stats report; Netlify keeps no
  access logs on this plan.

**Not established:**
- The Search Status Dashboard shows no Crawling incident ever and no Indexing
  incident in 2026. That makes a Google-side bug less likely, but a site
  can be hit by something the dashboard never lists, so it is not ruled out.

**Correlation:**
- The cliff fell inside a core update, and took unrelated app pages with it.
- The last non-`/home` impression (09-29) fell inside the September spam
  update.
- Indexed fell between snapshots that bracket that spam update and the
  November core update.

**Hypothesis (best fit, unproven):** Google's core systems judged the site
low-value as a whole after the launch of tens of thousands of templated
pages built mostly from third-party data, and the judgement covers pages that
are fine on their own.
- Google's spam policy on scaled content abuse names "Scraping feeds ... to
  generate many pages" and content that "provides little to no value".
- Its core-update guide says recovery "could take several months" and may
  wait for the next core update.
- Brand search survived (`/home` at position 1 throughout) while every
  non-brand query vanished, the usual signature of a relevance or quality
  demotion rather than a technical failure. This fits the hypothesis; it
  does not prove it.
- What would refute it: a Manual action, or a Security issue, in Search
  Console. The owner has to check, because the API exposes neither.
- Other site-level signals that could contribute, unmeasured: the domain
  mixes a software firm, its consumer apps and a Hebrew landing page for a
  separate home-doctor medical service (`/moadon-alef`, orphaned by design);
  and the A-Z pages carry six explicitly titled adult series as link text
  (69 Adult-genre series are in the data, none with a page; the data build
  reads IMDb's `isAdult` but does not filter on it). Google's SafeSearch
  guide concerns sites with "significant amounts" of explicit content, which
  this is not, so nothing was restricted; whether adult series belong in the
  catalogue is an owner decision.

**Conclusions this review withdrew:**
- "The site itself is not responsible." The pages are technically
  indexable, but the content strategy, the shallow internal linking, a month
  of `noindex` on `/` and four months of hidden navigation are all site-side.
- "Google stopped crawling the whole population." That came from samples.
- "The obsolete-URL backlog blocks the legitimate pages." Google's docs say
  404/410 "don't lower your site's crawl capacity", and the crawl-budget guide
  is for sites of 10,000+ fast-changing or 1M+ pages. No evidence supports
  the claim, so the removed-URL sitemap was withdrawn
  (`apps/rising-shows/FINDINGS.md`, "Legacy sitemap").

**Indexable inventory, from the SEO gate on a full build (2026-11-28):** 2,170
indexable pages: 7 core, 8 apps, the Kometa builder (hand-made, 16), and the
shows index, 84 A-Z pages, 14 hubs (13 shapes plus the gap hub), 2,000 show
pages, the exercise index and 54 exercise taxonomy pages (generated, 2,154).
The recovery samples' "15 hubs" group is the 14 hubs plus the shows index.
`scripts/seo-gate.mjs` now prints this table on every build and fails it when
the policy and the pages disagree (README, "SEO gate").

What would test the hypothesis is content: #694 rebuilt the show pages around
original season analysis and fixed the internal links. Whether Google
re-evaluates the site, and when, is outside this repo's control.

## "Page with redirect in a sitemap" named a sitemap nobody was serving

Search Console mailed both properties on 2026-09-06 with a new reason for
pages *in a sitemap*: `Page with redirect`. Every URL the site actually
serves in a sitemap was fetched and none of them redirects - 2,172 of 2,172
returned 200, matching the `submitted: 2172` the API reports for
`https://shevato.com/sitemap.xml`. So the redirecting URL was not in a
sitemap this repo produces.

It was in the stale `https://www.shevato.com/sitemap.xml` registration
(submitted 2026-08-05, 34,494 pre-curation URLs, re-downloaded 2026-09-05
14:19 UTC). URL Inspection settles it without guessing, because
`indexStatusResult.referringUrls` names where Google found a URL:

```
/apps/brain-arena/  ->  Page with redirect
  referringUrls: [ "https://www.shevato.com/sitemap.xml" ]
```

`/apps/brain-arena/` is the pre-rebrand Arena path that `netlify.toml` 301s.
**When a coverage verdict does not match what the live site serves, inspect
the URL and read `referringUrls` before touching anything.** The verdict is a
statement about a fetch Google made, possibly months ago, from a source that
may no longer exist; `sitemap: []` on such a URL means "not in a sitemap I
list for this property", not "no sitemap sent me here".

Sitemap registrations are **per property**, and that stale one was on two of
the three: the `sc-domain:shevato.com` domain property and the
`https://www.shevato.com/` URL-prefix property. Deleting it from the domain
property alone would have left Google re-downloading it through the other, so
list every property before concluding a sitemap is gone. Both were deleted on
2026-09-06 (HTTP 204 each), leaving `https://shevato.com/sitemap.xml` as the
only registration anywhere and the `www` property with none, which is correct:
every URL on that host 301s to the apex.

Two more verdicts worth knowing, from the same sweep: a coverage state can be
stale in the good direction too (`/apps/maptap-rivals/` was `Page with
redirect` in the 2026-09-05 baseline and was `Crawled - currently not indexed`
a day later, with no change to that page), and four sitemap URLs still report
`NOT in sitemap` on the canonical property while the sitemap that lists them
downloads with zero errors, so the association lags the download.

## The apex is a redirect, so JSON-LD must not name it

`netlify.toml` 301s `/` onto `/home`. A JSON-LD `url` or `item` of
`https://shevato.com/` is therefore a redirect hop wearing structured-data
clothes, and it ships on every page carrying the block. The ~35k generated
pages were already correct (`render-show-page.js` and
`render-exercise-page.cjs` both emit `${SITE}/home` for the Home breadcrumb);
ten hand-written pages plus `assets/seo/organization.jsonld` and
`assets/seo/website.jsonld` named the apex until 2026-09-06.

`@id` is the deliberate exception: `https://shevato.com/#organization` and
`#website` are node identifiers for the sitewide graph, never fetched, and
they are what every other page's `isPartOf` / `about` points at. Rewriting
them would break the graph. `tests/static/canonical-urls.test.mjs` checks
`url` and `item` only, by walking the parsed JSON rather than scraping
strings, for exactly that reason.

## robots.txt Disallow deletes content from the index, it does not hide files

Google's rendering service obeys `robots.txt` for SUBRESOURCE fetches. A
`Disallow` on a path a page *loads* therefore removes whatever that path
contributes from the DOM Google indexes; it does not merely keep a file out of
search results. This is the single most damaging thing that has been wrong
with this site's SEO, and it was invisible to every check we had.

Until 2026-09-04 `robots.txt` disallowed four things the pages themselves load:

| Path | Loaded by | Cost |
| --- | --- | --- |
| `/partials/` | `assets/js/main.js` on all 17 pages | the entire header and footer navigation |
| `/sync-system/` | first `<script>` in the head of every app page | sync boot (app still rendered) |
| `/firebase-config.js` | a module on every page | auth boot |
| `/apps/*/scripts/` | Rising Shows loads 4 of them with `<script src>` | the shape matcher, finder, providers and Kometa logic |

Measured by rendering production in headless Chrome with exactly those paths
blocked at the network layer: `document.getElementById('header')` was `null`
on every page, most app pages had **zero** internal outbound links,
and `/privacy` had zero inbound ones.

Two things follow. First, `tests/static/robots-references.test.mjs` now fails
when any path referenced by a page, an ES-module import, or an absolute path
literal in shipped JS is matched by a `Disallow` rule - it is the only check
that asks whether a crawler is *allowed* to fetch a resource, as opposed to
whether the resource exists (`internal-links`) or is named canonically
(`canonical-urls`). Second, the fix is belt AND braces: the `Disallow` lines
are gone, and `scripts/inline-partials.mjs` stamps the header and footer into
the HTML at deploy so the navigation no longer depends on a crawler fetching a
second document or running JavaScript at all.

Note the asymmetry that made this survive so long: the two GENERATED page
families (`shows/`, `exercises/`) render their cross-app footer server-side, so
they had better internal linking than the hand-written app pages they exist to
support.

## The include attribute has two names, and only one of them works locally

`scripts/inline-partials.mjs` rewrites `data-include="footer"` to
`data-include-inlined="footer"` at deploy. Anything that SELECTS the attribute
must match both forms or it works in every local check and silently stops
working in production. `main.css`'s sticky-footer rules
(`body:has(> [data-include="footer"])`) shipped exactly that way for one commit
during the 2026-09-04 round. The one deliberate exception is `main.js`'s
runtime-fetch loop, which must match only the un-stamped form or it would
re-fetch a partial that is already inlined.
Pinned by `tests/static/inline-partials.test.mjs`.

## Runtime JS can overwrite the `<title>` Google indexes

Google indexes the RENDERED title. `apps/mario-kart/js/gameVersionManager.js`
ran `document.title = 'MK8 Deluxe - Race Tracker'` on every load, before any
user interaction, so the page's real `<title>` never reached the index and the
search result named neither the site nor what the page does. In-page state (a
game-version toggle, a selected tab) is not a different page and must not
rewrite the document's title, canonical, description or `h1`. A sweep on
2026-09-04 found this was the only instance; there are no runtime rewrites of
canonical, description or robots meta anywhere in the repo.

## Desktop-only CLS from the scrollbar gutter

A page that paints short and then grows past the viewport when its JS renders
gains a scrollbar mid-load, which narrows the viewport and slides every centred
container ~5 px left. Scored against a viewport-filling element that horizontal
move dominates CLS: Rising Shows measured **1.179** and Trip Planner 0.341 at
1280x900. Mobile was ~0 throughout, because phone scrollbars are overlays and
take no width, which is why this never showed in the mobile field data that
carries the ranking weight.

`html { scrollbar-gutter: stable }` in `main.css` reserves the gutter site-wide
and took Rising Shows to **0.071** (measured A/B on identical bytes, same
session, with the fix reverted at runtime). Containers that fill in after a
data load also need a `min-height` or they push everything below them down:
`.finder-moods` grew 44 px -> 112 px at ~3 s. Trip Planner's remaining shift
could not be reproduced locally and still needs measuring on production.

## App pages need prose, and it is not optional for search

Most app pages rendered almost nothing but interface labels to a
crawler - Football H2H came to 264 words, of which roughly ten were sentences.
A page cannot rank for "head to head football score tracker" when neither that
phrase nor any description of the tool exists on it. Each app page now carries
a 250-400 word `.app-about` block (shared styling in `main.css`, scoped so each
app tints it from its own palette), written from that app's README.

The block goes on the app page itself, NOT on a separate `/apps/foo/about`
page: a keyword page sitting beside the app it describes is a doorway page, and
it splits link equity across two URLs. `apps/fpl-planner/index.html` had the
right shape all along and is the model.

**Once per app, on the landing view - never under every tab.** The blocks first
sat at the end of `<main>`, after every view, so in the tabbed apps the same
~250 words trailed the Gym Tracker calendar, the MapTap matrix and the Arena
leaderboard alike (removed 2026-10-15). The block now lives where a first-time
visitor lands: Gym Tracker inside `#home-view`, Arena inside `#lobby-panel`
(the Play tab's lobby, so not under a game in progress either), and MapTap
Rivals after its settings strip with `setView()` toggling `hidden` so it shows
on the Dashboard only (moving it into the dashboard panel would have pushed
the import/export strip below 600px of prose). Single-view pages (Football
H2H, Rising Shows, Trip Planner, whose tabs swap one panel inside one page)
keep it at the end of `<main>`. Toggling `hidden` on a block needs
`.app-about[hidden] { display: none }` in `main.css`: the HTML5 reset there
gives every `section` `display: block`, which beats the UA's `[hidden]` rule,
so without it the attribute flips and nothing disappears.

Two claims in the first draft over-promised against `privacy.html`, which is
binding: Arena guest play was described as keeping nothing (it signs you in
anonymously to Firebase and merely cannot write to the leaderboard), and Trip
Planner's section implied nothing ever leaves the device (the assistant and the
venue-ratings lookup send trip contents to Google). Check new marketing copy
against `privacy.html` the same way code is checked against it.

## Netlify rewrites hrefs inside served HTML, including XHR-fetched partials

Netlify's Pretty URLs post-processes every HTML response: `href="/home.html"`
in `partials/header.html` is delivered as `href='/home'` (note the quote
change) on shevato.com. That is why the `.html` hrefs in partials and page
bodies do not produce 301 hops in production, and why the filename-based
active-page highlight in `main.js` works there although it compares against
`.html` names.

Do NOT rely on this for JSON or JS string URLs, or for XML: they are not
rewritten. `site.webmanifest` `start_url` is `/home` (was `/home.html`, a
redirect hop on every installed-app launch), pinned by
`tests/static/webmanifest.test.mjs` ("site.webmanifest launches on the
canonical /home and paints a dark splash"). `sitemap-pages.xml` once carried
four moadon-alef hreflang alternates, all `.html` URLs naming the same page;
the 2026-08-22 site audit (91503c5) removed them rather than correcting them,
because one URL serves all three languages and a set of alternates that names
one page four times tells Google nothing. The sitemap declares no alternates
today, so `tests/static/sitemap-alternates.test.mjs` holds vacuously: it only
bites if alternates come back, when none may end in `.html` and every href
must be a `<loc>`.

## Partial injection timing: listen for `shevato:include-loaded`

Anything that must touch the header or footer partial (language switching,
year fill, aria state) runs after `DOMContentLoaded`, which fires before the
partials exist. `main.js` now dispatches
`document.dispatchEvent(new CustomEvent('shevato:include-loaded', { detail: { file } }))`
at the end of every `$element.load()` callback; `language-switcher.js` hooks
that event and re-applies the current language, which is what makes the
moadon-alef footer follow a persisted Hebrew/Russian choice on reload (it
used to stay English under an RTL Hebrew page until the next button click).
Pinned by `tests/browser/suites/site.mjs` "moadon-alef: injected footer is
localised after a persisted-language reload".

## main.js on pages without a header partial

`waitForHeader()` polls every 100 ms for `[data-js=auth-container]`. It is now
bounded: 100 attempts, and it stops immediately when the page has no
`[data-include="header"]` at all (moadon-alef). Before that it was a permanent
10 Hz timer on a landing page built for phones. A header that arrives late is
still covered by `onHeaderLoaded()` from the include callback.

## A lint glob that says `.js` does not cover `.mjs`, and nothing tells you

`eslint.config.mjs` matched browser code with `sync-system/**/*.js`. The three
standalone modules in that directory carry the `.mjs` extension, so they matched
nothing, and a flat-config block that matches nothing contributes nothing: they
resolved to **zero rules**, not even `no-undef`. One of them is
`sync-helpers.mjs`, which holds `decideRemoteChange`, `mergeValues`,
`pickConflictWinner` and `planFlushBatches` - the conflict-resolution core,
loaded on every app page. The same shape hid two more classes: both service
workers (the `**/sw.js` block had globals and no `rules` key, which also
contributes nothing) and `apps/gym-tracker/data/exercises-db.js`, which sits
outside `apps/*/js/**`.

Six shipped files, including the ones with the worst bug history in the repo,
were outside the gate that exists BECAUSE a `ReferenceError` shipped for 12
days. Fixed 2026-09-11; all six were clean once linted, so this was pure
coverage, not a backlog.

**The only honest way to check this is `eslint --print-config <file>` and
counting `rules`.** A passing `npx eslint .` proves nothing here: a file that
matches no block is not an error, it is silently skipped. Run that command
against a representative file from each class after any edit to the `files`
lists, and compare against a file you know is covered (28 rules today). The
same trap applies to any future `.mjs`, `.cjs`, or `data/` addition.

## A write that did not land must be said, and resent (sync failure surfacing)

Two rounds, each fixing a lie the pill told with the whole test estate green.

**2026-09-11: an event with no listener is not a feature.** The engine
already dispatched `syncWriteRejected` and `app-sync-init.js` dispatched
`appSyncFailed`, both with comments saying the banner would render them, and a
grep found zero listeners. Writes stopped reaching Firestore and the pill read
**Synced**. `assets/js/sync-status.js` now listens.

**2026-09-13 (audit S-3): the engine only reported the rarest failure.** Four
ways a write still vanished quietly, all reproduced against the real engine:

- A retryable failure (`unavailable`, a network error) that outlasted the
  three-step retry ladder was dropped from the queue with a console line. The
  key stayed dirty, so no later path resent it either.
- `permission-denied` was treated as transient: three resends of a rules
  refusal, then the same silent drop.
- An edit inside the 500 ms debounce before closing the tab or signing out was
  persisted dirty, restored dirty on the next start, and never re-enqueued.
- `flushWrites` empties the queue before the network call, so the pill read
  Synced while the only copy of an edit was on the wire (audit F9).

### What the engine does now (`storage-sync-robust.js`)

- **Permanent** = `isPermanentWriteError` in `sync-helpers.mjs`:
  `payload-too-large`, `invalid-argument`, `permission-denied`,
  `unauthenticated`, `not-found` (the merging set in the commit creates a
  missing document, so not-found means the path or database is structurally
  missing). Since PR #697 `permission-denied` is also what a copy of the app
  from before that change gets once the revision rule is deployed (see
  "Sync writes are revision-checked").
  One attempt, no ladder, not requeued, keys stay dirty, event with
  `retryable: false`. The next sync start tries the dirty keys once.
- **Retryable** = everything else, including `failed-precondition`, whose
  client-side causes (persistence tab lease, index building) change without
  the batch changing. The ladder runs as before; when it runs out, the batch is
  requeued and the session is **parked**: no timer resends it, event with
  `retryable: true`.
- **Bounded resend triggers** for a parked write: the next local change in
  that namespace (the flush sends the whole queue), window `online`, the tab
  becoming visible, and the next sync start for the same user (including the
  same-user re-entry `initAppSync` makes). Each runs at most one ladder, so a
  backend that stays down costs four attempts per trigger and never loops.
  Hidden is NOT a resend trigger, or a tab flicking in and out would be a loop.
- **Dirty re-enqueue** (`requeueDirtyKeys`) runs at the first
  server-confirmed snapshot, not at start, so each dirty key has already been
  compared with the cloud and a moved cloud is merged rather than overwritten.
  It only re-sends a key whose current value is still exactly the persisted
  dirty write, at that write's revision. A value that drifted afterwards
  (written while no session ran) is uploaded at a NEW revision when a person
  produced it, and gives way to the cloud when only an app's own boot did
  (since 2026-09-13; see "The account boundary"). `enqueueLocalOnlyKeys`
  skips keys already queued, or the write would go twice at two revisions.
- **Never resend an acknowledged write.** Ack clears dirty and is persisted.
  An ack that arrives after `stopSync` (sign-out wait timed out) has no live
  revision map, so `markAckedOnDisk` patches the stored record when rev and
  hash still match.
- **Last-second edits.** `pagehide` and `visibilitychange` to hidden flush any
  write waiting on a debounce or backoff timer immediately. Since PR #697 the
  write is a transaction, which needs the network to finish and never enters
  Firestore's persistent offline queue: a page that closes before it commits
  leaves the key dirty and persisted, and the next session for that account
  sends it after comparing it with the cloud (`requeueDirtyKeys`). That queue
  was the data-loss hole, so this is deliberate. `firebase-config.js` awaits
  `window.__shevatoFlushSync` (`flushAllNow`, parked writes included) before
  `auth.signOut()`, bounded at 1500 ms, because a write attempted after
  sign-out is refused; offline the transaction fails at once with
  `unavailable` and the write stays dirty. The hook is on `window` because firebase-config.js
  cannot import the engine (the engine imports it). Neither flushes a
  namespace whose first server snapshot has not been reconciled yet (audit
  T-3): that write has never met the cloud.
- **`stopSync` does not flush.** It runs from the auth listener after
  sign-out, when the write would be refused. It persists the dirty flags and
  drops the in-memory queue; `requeueDirtyKeys` brings the writes back. It
  also cancels the ladder's backoff timer, and `flushWrites` returns early for
  a stopped session: `writeQueues` is keyed by namespace, so a stale timer
  used to be able to flush the NEXT session's queue under the old uid.
- **Status.** `getGlobalStatus().totalQueueSize` counts queued plus in-flight
  keys (`inFlightWrites` separately); both pills read that field.
  `getSyncStatus(ns)` adds `inFlight` and `parked`.

### Event contract (add fields, never rename or remove)

- `syncWriteRejected` `{ namespace, keys, code, message, retryable }`.
- `syncWriteRecovered` `{ namespace }`, dispatched when every key announced as
  rejected in that namespace has been acknowledged. Tracked key by key
  (`rejectedWrites`), because another key landing is not evidence the rejected
  one did.
- `appSyncFailed` and `syncConflict` unchanged.

### What the widget does (`assets/js/sync-status.js`)

- **A failure outranks the poll.** `render()` runs every 2s and the tail of
  `updateBanner` hides the banner for any state it does not recognise, so the
  failure states are handled before that tail and `classify` returns them
  ahead of every healthy state.
- Write failures are latched per namespace until `syncWriteRecovered` for THAT
  namespace. Pill and banner states: `failed` "Not saved to cloud" (red, any
  refused namespace, sticky even if a later failure there is retryable; a
  missing `retryable` means false), then `unsaved` "Not saved to cloud yet"
  (amber, only retryable failures outstanding), then `failed` "Sync
  unavailable" for a failed init, which alone is retired by evidence (any
  namespace active), never by a timer.
- `offline` still outranks every failure: when the connection is down that is
  the more actionable truth, and the failure is still there when it returns.
- **The banner names apps, never namespace ids.** The copy used to interpolate
  the engine's id, so a visitor read "Some changes in tripPlannerApp have not
  been saved"; FPL Planner and the new unsaved state made that visible on more
  pages (found on the deploy preview, 2026-09-13). `APP_NAMES` maps every id to
  the site's own name (`globalPrefs`, which holds only the theme, reads "your
  site settings"). An unknown id is left out of the sentence but still counted,
  so it cannot soften a refused write into "not saved yet". The test reads the
  namespaces from `sync-system/app-sync-init.js`, so a new app without a name
  fails it.

Pinned by `sync-system/tests/storage-sync-failure-honesty.test.mjs` (real
engine: exhaustion, each trigger, one ladder per trigger, permanent, restart
re-enqueue, no duplicate of an acked or late-acked write, signed-out work
versus an app's own rewrite,
pagehide, hidden, the sign-out flush, in-flight status),
`sync-system/tests/firebase-config-signout-flush.test.mjs` (the real
firebase-config.js adapter: flush before signOut, bounded wait, a throwing
flush) and `assets/js/tests/sync-status.test.js`.

The residual this section used to end with (a failed first upload of
local-only keys was only a console line) is gone: since 2026-09-13 those keys
go through the queue like any other write, with a dirty revision, the ladder
and `syncWriteRejected`.

## Shared sync banner stacking

`#sync-banner` (`assets/css/sync-status.css`, `assets/js/sync-status.js`) sits
BELOW the fixed site header: `z-index: 10000` (the header is 10001) and
`sync-status.js` sets its `top` to the header's bottom edge on every show and
on resize. It used to be `z-index: 10100` pinned at `top: 0`, which made the
logo, Menu toggle and Sign In unclickable on every app page for the whole
offline period. It also has a close button now, and the recovery copy is
"Back online, synced" only when sync is actually active; a signed-out visitor
gets plain "Back online" (it used to tell a "Local only" user they were
synced, with an em dash the repo conventions forbid).
Pinned by four checks in `tests/browser/suites/site.mjs` under
"sync banner:" (header hit-test while offline, no em dash, signed-out copy,
dismissible).

## Lazy images inside flex cards size to ~3 px until they load

An `<img loading=lazy>` with `width:100%; aspect-ratio` inside a
shrink-to-fit flex item (the apps-hub `.highlights > *` cards) sizes to about
3 px until it loads, because the percentage resolves against a container whose
size depends on the image's intrinsic width; `width` / `height` attributes do
not help. On phones every card below the fold jumped 125-190 px as it scrolled
into view. The fix is a definite width on the wrapper: `apps.html` gives
`.highlights .app-preview-link { display:block; width:100% }` and the image
`min-width:100%`. Do the same for any lazy image inside a flex card.
Pinned by `tests/browser/suites/visual.mjs` "visual mobile apps hub: lazy
previews reserve their height before scroll" / "previews span the card width".

## Shared auth modal (assets/js/main.js + firebase-config.js)

- Users never see raw SDK strings. `firebase-config.js` `ERROR_MESSAGES` maps
  every code we have observed (including `auth/network-request-failed`,
  `auth/user-disabled`, `auth/operation-not-allowed`, `auth/too-many-requests`)
  and `formatAuthError` falls back to generic copy instead of `err.message`.
  `main.js` adds a second net: `userMessage()` refuses anything that still
  looks like an SDK string (`^firebase` or `(auth/`).
- Submit buttons are disabled (`aria-busy`) while a request is in flight, and
  the handlers refuse to start a second one, so a double click cannot fire two
  sign-in attempts.
- `hideAuthModal()` clears field errors and returns the modal to the Sign In
  tab; it used to reopen on Sign Up with a stale "valid email" error under an
  empty field. `handleForgotPassword()` clears the banner first, so a failed
  sign-in error no longer sits next to a fresh reset confirmation.
- The active tab is `#4558c8`, not the brand `#667eea`: 6.0:1 on white where
  `#667eea` was 3.66:1 and failed WCAG AA at 14 px. The modal is the one shared
  surface no page-level axe scan sees, so `a11y.mjs` now scans home with it
  open.
- The header Sign In button gets a `:focus-visible` outline. The
  `#header .auth-container .auth__button` reset in `firebase-auth.css` pinned
  `outline:none !important`, which left it the only unlit header control.
Pinned by five "auth modal:" checks in `site.mjs` (driven with
`interceptNetwork` failing identitytoolkit), "kbd home: Sign In button shows a
visible focus indicator" and the auth-modal axe scan in `a11y.mjs`.

## Mobile menu is a panel, not a dialog: the extras live in main.js

`util.js` `panel()` only toggles `is-menu-visible` on `<body>`. Everything a
dialog-like panel needs is in `initializeMenu()`'s `handleMenuVisibility`,
keyed off that class:

- scroll lock (`overflow:hidden` + `position:fixed` + `top:-<scrollY>` on
  body, restored with `window.scrollTo` on close) - the page used to scroll
  from 300 to 900 behind the open panel;
- focus into the panel, and a `keydown.menufocus` Tab/Shift+Tab cycle inside
  it - Tab used to land on the hero buttons behind the panel;
- focus back to the Menu toggle whatever closed the panel.

Gotcha: `#menu` transitions `visibility` over 0.5s and `focus()` on a
still-hidden element is silently ignored, so the first link is focused with a
short retry (12 x 60 ms), not once on the class flip. `main.css` now also
honours `prefers-reduced-motion` for the header, the panel and the `is-preload`
banner fade (only `back-to-top.css` and `firebase-auth.css` did before).
Pinned by three "kbd mobile menu" checks and "mobile menu: no slide transition
under prefers-reduced-motion" in `a11y.mjs`, plus two "mobile:" scroll-lock
checks in `site.mjs`.

A green suite is not the same as a quiet console (fixed 2026-09-05).
`handleMenuVisibility` ended with `wasOpen = isVisible;`, a leftover of the
rename to `menuOpen`; `wasOpen` was declared nowhere and `main.js` is
`'use strict'`, so **every** menu open and every close threw
`ReferenceError: wasOpen is not defined` out of the MutationObserver callback.
Nothing broke visibly - it was the last statement, so the scroll lock and focus
work above it had already run, and the throw died inside the observer - which
is exactly why it survived. It was caught only by GA4: 26 `app_error` events,
4 external mobile users, 3 continents, and 100% of `app_error` for the
2026-08-22..09-04 fortnight.

Two lessons worth keeping:

- **A load-time error check cannot catch an interaction-time error.**
  `site.mjs` already asserted `${p}: no JS errors` for all 8 root pages, so on
  paper the menu page was covered. But that check runs immediately after
  `goto()`, and `goto()` CLEARS `s.errors`; it can only ever see errors thrown
  during load. The menu toggle happens 400 lines later and its exception was
  never re-read. Assert `cleanErrors(s)` AFTER each interaction that runs app
  code, not only after navigation. `site.mjs` now ends its scroll-lock block
  with "mobile: menu open/close throws no JS error".
- **The suites split the coverage exactly wrong.** `a11y.mjs` toggles the menu
  13 times and checks errors 0 times; `apps.mjs` and `pwa-gym.mjs` check errors
  12 times between them and never touch the hamburger. Two halves of the same
  test, in different files, that never met.
- **A dead store in strict mode is not dead code, it is a crash.** Add this to
  the dead-code traps below: an assignment whose value is never read still
  throws if the binding does not exist, so "nothing reads `wasOpen`" was true
  and still not safe to ignore.
- **The class is now caught statically.** `npm run lint` (ESLint, 29
  correctness rules, seconds) fails on any undeclared identifier and would have
  failed the merge that introduced this. It found seven more defects across its
  first runs: the `$a`/`b` leak in `util.js` below, the always-true
  `typeof x != 'jQuery'` guards also in `util.js`, a call to a nonexistent
  `updatePlayerModalContent()` in football-h2h, two dead `typeof` branches in
  mario-kart, unsafe `hasOwnProperty` in two import paths, and a function
  declaration reassigned to monkey-patch itself. Cross-file globals in the
  classic multi-script apps are declared in `eslint.config.mjs`; add to that
  list when you add a real one.


**The telemetry that caught it went blind for a week afterwards.** PR #506
(2026-09-07) replaced `error_message` with `error_code` and put a normaliser in
front that refuses free text, but left both global handlers passing the
message, so every real error arrived as `unclassified` (and a one-word message,
being code-shaped, was forwarded verbatim). This bug would have read `window` /
`unclassified`, which says nothing. Since 2026-09-13 the handlers classify by
shape (`classifyWindowError`, `classifyRejection` in `assets/js/analytics.js`):
a standard error name, a Firebase code from a closed vocabulary, `script_error`,
`non_error_rejection`, else `unclassified`; `error_source` is a same-origin
pathname or `external`. `tests/static/analytics-call-sites.test.mjs` pins the
event and action vocabulary. Lesson: when a field changes from free text to a
code, change its producers in the same PR, because a normaliser that fails
closed hides the breakage behind a valid-looking value.

**`app_error` is not zero any more, and the events left are not ours
(2026-09-20).** The `wasOpen` fix held: its last 4 events are dated 09-05,
both users hours before #476 merged, and none since. What replaced it is a
noise class worth recognising before anyone chases it. Between 09-12 and 09-16,
13 events arrived from 8 users, ALL in China, ALL on generated Rising Shows
show pages, every one with `error_code` `script_error` (or `unclassified` from
the releases before the 09-13 classifier landed) and **no `error_source` at
all**. That combination is the browser's fixed `Script error.` placeholder for
a throw inside a script from another origin: the page's own scripts are
same-origin, and since 09-13 those report a real name and a path, so a
source-less `script_error` is by construction NOT this site's JavaScript. The
only cross-origin script a show page loads is `googletagmanager.com/gtag/js`;
the likelier thrower is what the host injects, since 5 of the 8 are Baidu-app
Android WebViews (m.baidu.com referrals went 19 to 97 users that fortnight,
and China WebView users 42 to 101) and 3 are China-located desktop Chrome
reporting a null OS. Nothing breaks: the one visitor we can follow further
threw twice, then clicked into the finder, which loaded and fired `app_open`
normally. The consequence is for reading the metric, not for the code: split
`app_error` by `error_code` and treat a source-less `script_error` from that
cohort as third-party noise, or the next real bug will be buried under it.
Kept being sent on purpose, because the same class arriving from OUTSIDE that
cohort would be a real signal (a broken CDN, gtag failing).

## A reused build tree publishes the first build's release_id (2026-09-20)

`scripts/stamp-release.mjs` writes the build id INTO the source file
(`assets/js/analytics.js`), replacing a `__SHEVATO_RELEASE__` token. The token
therefore survives exactly one build, and the script's early return, "already
stamped, nothing to do", then froze that first id into every later build of
the same tree.

Netlify never hits this: every build there is a fresh clone. It bites the
local workflow this repo documents, which builds a throwaway worktree TWICE on
purpose, once for the DEV draft deploy and once for the merged commit. On
2026-09-20 production served `release_id = aa8e531086ea`, the pre-squash commit
of a branch that had been deleted seconds earlier, so every `app_error` from
that deploy named a commit that does not exist on master. The published page
bytes were correct; a squash of one commit has the identical tree. Only the
telemetry lied, which matters because `release_id` is the field an error is
triaged by.

`stamp()` is now a pure function that replaces the token OR an existing stamp,
returns null when the id is unchanged, and says "(re-stamped a reused tree)"
when it rewrites one. Pinned by `tests/static/release-stamp.test.mjs`,
including the exact two-build sequence that shipped the wrong id.

Two things to remember beyond the fix: a second build of the same tree is only
as correct as the SOURCE mutations it inherits (`inline-partials.mjs` rewrites
every HTML file in place too), and "idempotent" in a build script has to say
idempotent WITH RESPECT TO WHAT. This one was idempotent per build and wrong
across builds.

## `var a = 1; b = 2` silently creates a global

`assets/js/util.js` `navList()` opened with

```js
var $this = $(this);      // <- semicolon, not comma
    $a = $this.find('a'),
    b = [];
```

so the `var` statement ended at the first line and `$a` and `b` were
assignments to undeclared names. `util.js` has no `'use strict'`, so rather
than throwing they would become `window.$a` and `window.b` on every call.

It never actually fired: `navList` is defined here and called nowhere in the
repo (it is an unused plugin from the original template), so the leak was
latent, not live. Fixed 2026-09-05 by restoring the comma, and now caught by
`no-undef`.

Worth keeping for the contrast with the `wasOpen` bug above: the identical
mistake, an assignment to an undeclared name, throws loudly in a strict file
and silently pollutes `window` in a sloppy one. Sloppy mode hides this class
entirely, which is exactly why a static check earns its place over relying on
runtime error telemetry.

## `typeof x != 'jQuery'` is always true

Also `util.js`, also found by lint (2026-09-05). Both `panel()` and
`$.prioritize()` opened with

```js
if (typeof config.target != 'jQuery')   // typeof gives 'object', never 'jQuery'
    config.target = $(config.target);
```

so the guard never held and the value was re-wrapped on every call. Unlike
`navList` this IS live: `main.js` builds the mobile menu through `panel()` with
`target: $body`, an already-jQuery value, so every menu build re-wrapped it.
Harmless in effect, because `$(jqObject)` yields an equivalent object, but the
check never did what it claimed. Now `!(config.target instanceof $)`.

The general trap: `typeof` only ever returns one of eight strings. Comparing it
to a constructor or class name always succeeds, and the branch you thought was
conditional is unconditional. `valid-typeof` is enabled to catch it.

## Seed storage BEFORE the first navigation, not between two of them

Every seeding helper in this repo grew the same shape, for the same reason:
localStorage can only be written from a page already on the target origin, so
you navigate, write, and navigate again. `seedAndReload` did it, `apps.mjs`'s
`fresh()` does it, `a11y.mjs`'s app-root loop does it, and the maptap audit did
it three times over (reach the origin, clear, boot the seed).

CDP removes the constraint. **`Page.addScriptToEvaluateOnNewDocument` runs
before any page script on the next document**, so the seed is already in
storage the first and only time the app boots. `seedAndReload` now installs the
seed (and, with `clearPrefix`, the wipe) that way, navigates once, and removes
the script immediately - leaving it installed would silently re-seed every
later navigation in the suite and undo anything a test wrote and reloaded to
check.

Measured on `apps/maptap-rivals/e2e/audit-2026-08.mjs`, whose fixture is 347
games so every navigation re-renders all of them: **100.7s -> 81.4s**, 53/53
checks unchanged.

**The bigger reason is correctness, not speed.** The two-navigation shape boots
a REAL instance of the app against unseeded storage, and that instance can
still write. `trip-planner`'s `ensureTrip()` is the documented case: seeing no
trip, it creates an empty default and saves it, landing AFTER the fixture and
replacing it, so a test whose first assertion needs an item fails while one
that only counts rendered cards passes. `apps/trip-planner/e2e/helpers.mjs`
carries a verify-and-reseed retry loop purely to survive that. Seed before the
first document and no unseeded instance ever runs, so there is nothing to
clobber and nothing to retry.

`openApp` (trip-planner), `fresh()` (apps.mjs) and the a11y app-root loop still
use the old shape. Converting them is the same change and worth doing; it was
left alone here only because each one owns a retry or cleanup path that has to
be unwound with it.

## Fixed waits are 60% of the browser estate, and most have a condition available

Measured 2026-09-05 across all 28 suites (`run.mjs` prints the breakdown): the
estate spends **60% of its wall clock on fixed sleeps**, 20% on navigation, 6%
on condition polling. There are 249 explicit `sleep(N)` sites totalling 142.5
seconds, before the `settle:` values and before loop multiplication.

Re-measured 2026-09-14 over 32 suites, now split by WHERE the wait comes from
(`cdp.mjs` tags each fixed wait; `run.mjs` prints "fixed waits by source"): of
2,561 suite-seconds, **1,928 (75%) are fixed waits**: 1,015 s of `goto()`
settle, 486 s of click settle, 377 s of explicit `sleep()`, 47 s after key
presses. Condition polling is 154 s and navigation 278 s. The settle after a
navigation is the largest single lever.

Triaged by what surrounds them:

| class | sites | ms | verdict |
|---|---:|---:|---|
| quiescence / negative assertion | 69 | 48,170 | **required**, but should become an idle-wait |
| already preceded by `waitForExpr` | 26 | 15,650 | redundant |
| after a click | 44 | 24,150 | replaceable with the DOM effect |
| after an in-page call | 46 | 17,050 | replaceable with the rendered result |
| after a scroll / view switch | 13 | 6,620 | replaceable with the view's marker |
| uncertain | 51 | 30,880 | needs reading |

Two rules worth keeping:

- **You cannot wait for something NOT to happen, so a quiescence sleep is
  legitimate** - `places.mjs` proves "this render billed no new Places calls" by
  waiting and then asserting the counter did not move. The improvement there is
  not deletion, it is waiting until the counter has been IDLE for a few hundred
  ms instead of sleeping a flat 3 seconds.
- **A fixed settle before a layout-dependent read is a flake, not a wait.**
  `quality.mjs` read `.view-tabs` `dataset.scroll` after `hashTo(..., 1200)`;
  the app writes that from an observer after layout settles at the new width,
  and on a 4-way parallel run it reported `{scroll:"none", mask:false,
  scrollable:true}` - the strip was already overflowing while the app had not
  yet said so. Serial runs hid it. It now waits for the state the assertion is
  about.

## A fragment-only `goto()` used to cost 21 seconds, silently

`goto()` navigates and then waits for `Page.loadEventFired`, racing it against
a 20-second guard. A SAME-DOCUMENT navigation - `/apps/maptap-rivals/` to
`/apps/maptap-rivals/#history` - loads no document, so that event never fires.
Every such call therefore burned the full guard and then set
`s.lastNavTimedOut = true` on a navigation that had in fact succeeded
instantly. Nothing failed, so nothing said so.

Measured 2026-09-05 on the maptap-rivals app: **21,394 ms** for a fragment-only
`goto()` against **438 ms** for a real page load. `apps/maptap-rivals/e2e/
audit-2026-08.mjs` has around twenty of them, and spent **420 of its 518
seconds** inside `Page.navigate` because of it - 18% of the entire browser
estate's wall clock, and the reason that one suite was 41% of the slowest CI
shard. Two consecutive CI runs agreed to within 0.3 s, so it was never
variance.

The fix is in the harness, not the suites, because Chromium already tells us
which kind of navigation it was: **`Page.navigate` returns a `loaderId` for a
cross-document navigation and omits it for a same-document one.** `goto()` now
waits for the load event only when a `loaderId` came back. The caller's
`settle` still runs afterwards, which is what gives a `hashchange` handler its
chance to re-render, so the wait is the same one as before minus twenty dead
seconds: **21,394 ms -> 6 ms**.

Two things to keep:

- **A test that waits for an event that cannot arrive looks exactly like a slow
  test.** The only reason this was findable is that the runner now reports
  navigation time separately from fixed sleeps and condition polling. Counting
  `sleep()` literals in the source would never have found it - the source says
  `settle: 900`.
- **`--only=` hides it.** Run alone, the suite is "a bit slow"; it is only in
  the estate's own timing table, ranked against 27 others, that a suite at
  9.8 seconds per check next to a median of 1.0 stands out.

## axe: landmark-unique and heading-order are failures now, not info

`a11y.mjs` reports moderate violations as info, which is how two of them lived
site-wide: the header's two `nav` landmarks both said "Main navigation" (the
Menu toggle's is now labelled "Menu") and the moadon-alef footer used `h4`
under `h2`s (now `h2`, like the site footer). With the estate clean, both rule
ids are in `PROMOTED` in `a11y.mjs` and any recurrence fails.

## The apps hub search matches name, description and keywords only

`apps.html` used to search `section.textContent`, so "open" matched only Arena
(its button reads "Open Arena") and "premier" matched nothing although FPL is
Fantasy Premier League. Each card now carries `data-keywords` and the script
searches `data-keywords` + the `h3` + the paragraphs, which is what the
placeholder promises. Filter state is mirrored into the URL (`?q=`,
`?category=`) with `replaceState` and read back on load, so a filtered view is
shareable.

## privacy.html is binding, and its tests pin both directions

The document over-disclosed for months: it described sending Arena chat text to
PurgoMalum for profanity checking while `apps/arena/js/chat.js` was a local
word-boundary word list making zero external requests. Both the Arena bullet
and the PurgoMalum service entry are gone, and the FPL wording now says the
Delete/Disconnect actions also remove the cached copy of your team data while
the bulk public fixture and projection cache remains.

It under-disclosed too, and the old test could not see it. The section was
called a "two-way invariant test" while it only pinned NAMED -> CONTACTED
(every service named under "Other services that receive data" maps to a host
literal in first-party code, and every mapped service is still named). Nothing
checked CONTACTED -> NAMED, so the Trip Planner's bring-your-own-key assistant
posted trips to `api.openai.com` for months while the list never named OpenAI
(2026-09-12 audit T-5). `sync-system/tests/privacy-third-parties.test.mjs` now
checks that direction as well: every host the site actually contacts must be
covered by a named service, a related host of one (`RELATED_HOSTS`, with the
reason), or the analytics section. "Contacted" is derived, not a grep of every
https literal (that set is mostly plain links to IMDb, TVDB and Google Maps):
the connect/script/style/font/frame hosts of the Report-Only CSP (themselves
pinned to the fetch call sites by `tests/static/csp-connect-src.test.mjs`), the
Netlify functions' upstream literals outside comments minus the two that are
not requests, and the two image hosts `img-src https:` cannot name. When a
service is added or removed, update `SERVICE_HOSTS` or `RELATED_HOSTS` in the
same change.

The same round (2026-09-13) closed the other gaps the audit found in the page:
the MapTap rival network's three published documents and who can read each
(P-1), the traveller names, per-item cost sharing and visa-checker countries the
assistant receives, the stored passport expiry date, the CSP report function
(T-5), and an analytics list that said errors were sent "by their message",
that generated pages sent "nothing else" and promised a Football event that
does not exist (A-2). `tests/static/trip-planner-assistant-privacy.test.mjs`
now reads `slimTripForShare` and fails if the assistant receives the traveller
roster, per-item sharing or visa countries without the page naming them.

`tests/static/privacy-review-date.test.mjs` ties the prose to `Last reviewed:`
with a (date, digest) pair kept in the test file. The pair alone could be
defeated by overwriting `CURRENT.digest` in place and leaving the date (audit
C-1, reproduced 2026-09-13: all six original assertions passed). Nothing inside
a file the editor controls can be an anchor, so its last test compares the
prose and the date against git: the uncommitted tree against HEAD, a pull
request's merge commit against its first parent, a branch against its merge
base with master, a push to master against the previous commit. If the words
moved there, the date must be later. With no usable history (a depth-1
checkout, as in the Rising Shows refresh job) it records a diagnostic and the
digest pair is the only guard.

A change not yet on master "ships now", and that now is the REAL time
(`performance.timeOrigin + performance.now()`), not `Date.now()`: CI's
`future-clock-shard` runs the unit estate with `Date` moved eight days ahead,
and from PR #709 it runs on pull requests too, so the first pull request to
change the policy afterwards (the two-step verification one, 2026-12-04) was
told to date itself eight days ahead. A stale date still fails under both
clocks.

## tel: hrefs are E.164 and country-checked

`internal-links.test.mjs` skips `tel:` and `mailto:`, which is how the
moadon-alef footer shipped `tel:+1700701103` (a North American number for an
Israeli 1-700 line, while the page body dialled `+9721700701103`) and the site
footer shipped `tel:+1504-638-3370` (hyphens inside the URI, which some dialers
mis-parse) next to contact.html's clean `tel:+15046383370`. Both fixed;
`tests/static/tel-hrefs.test.mjs` requires every `tel:` href on a root page or
partial to be `tel:+<digits>` with `+972` on moadon-alef surfaces and `+1`
elsewhere.

## main.css has no @import chain

`assets/css/main.css` imports nothing. It used to `@import` the Raleway Google
Fonts stylesheet and `firebase-auth.css`, which put both a full round trip
behind the render-blocking chain, and this section used to record a
`<link rel="preload">` workaround for them. The 2026-08-22 site audit
(91503c5) removed the `@import`s instead and gave every page that links
`main.css` its own `<link>` tags for both, placed before it; no page carries
the preloads any more. `tests/static/stylesheet-chain.test.mjs` fails on a
page missing either link and on any `@import` in `main.css`.

## Site chrome facts worth keeping

- The apps hub OG/Twitter descriptions are pinned to the manifest by
  `sync-system/tests/app-naming-consistency.test.mjs` ("apps.html
  og:description and twitter:description name every manifest app"); they had
  drifted to naming fewer apps than the page listed.
- `assets/js/pagination.js` `getPaginatedItems` now clamps `currentPage` to
  the total page count (pagination.js:63-64), which is what produced empty
  pages and "Showing 201-6 of 6" in football-h2h and mario-kart.
- The shared header does NOT overhang a 390 px viewport. A 2026-08-22 report
  of a 391 px header (and therefore 1 px of document overflow everywhere) did
  not reproduce: every root page and every app root measures
  `documentElement.scrollWidth == clientWidth == innerWidth == 390` and
  `#header` exactly 390 px, with and without `--hide-scrollbars` and in both
  mobile and desktop emulation. `visual.mjs` now pins it per chrome-bearing
  page ("shared header does not overhang the viewport"). Note the shape of
  the false positive: `#header` is `position:fixed; width:100%`, so on a
  browser with CLASSIC (non-overlay) scrollbars it is as wide as the initial
  containing block while `documentElement.clientWidth` is ~15 px narrower;
  comparing the two there reports an overhang that no user ever sees.
- The gym-tracker banner is NOT the shared one: it has its own `.sync-banner`
  rules in `apps/gym-tracker/css/gym-tracker.css` (z-index 1100, `top: 0`,
  hidden at >= 768 px) and its own ES-module `sync-status.js`. It does not
  load `assets/css/sync-status.css`, so the shared banner's move below the
  header did not follow it; at `top: 0` under the site header (z-index 10001)
  it is partly covered on phones. That file belongs to the gym-tracker app.

## The sync-modal integration fires on anonymous sign-in

`sync-system/sync-modal-integration.js` treats ANY uid change after initial
load as a sign-in worth a full-screen "Sync Complete! Refreshing page..."
modal followed by `location.reload()`. Arena's guest bootstrap on Create room
hits it (see `apps/arena/FINDINGS.md`). The 30 s dedupe key
`sessionStorage['lastSyncModalTime']` suppresses it, which is how the arena
e2e masks it. That file is the arena fixer's; this entry stays until they
retire it.

## Two-step verification (TOTP), 2026-12-04

What the code is and how to switch it on in production: root README,
"Two-step verification (TOTP)". This section is what was measured and why
the design is the shape it is.

**Production state, read 2026-12-03 (GET only).** The Auth config's `subtype`
is `FIREBASE_AUTH`, i.e. NOT upgraded to Identity Platform, and `mfa.state` is
`DISABLED`. Email enumeration protection is on, anonymous sign-in is on, and
there is no password policy and no reCAPTCHA config. The live Firestore
ruleset was byte-identical to the repo's (`cbb22281`). Billing is ENABLED
(`cloudbilling.googleapis.com/v1/projects/shevato-site/billingInfo`, read
2026-12-04 without the quota-project header; with it, the call fails because
that API is off on the project), and "linking a Cloud Billing account to your
project will auto-upgrade your project to the Blaze pricing plan", so the
project is on Blaze, not Spark.

**Production state after the rollout, 2026-12-04 (owner-authorized, each
change read back).** `subtype` `IDENTITY_PLATFORM`; TOTP enabled last with
`adjacentIntervals` 1, SMS MFA off; anonymous sign-in on, automatic clean-up
of anonymous accounts off; the rules deployed and byte-identical to the
repo's; the browser key restricted to three APIs; quota overrides and budgets
as in the README's "Production configuration". The billing account already
had an account-wide $25 budget (50, 90, 100%), left as it was.

**Usage, read 2026-12-04 (read-only).** Firestore over the last 35 days (Cloud
Monitoring, daily sums): reads max 719 a day, median 25; writes max 241;
deletes max 78. Spark's daily quotas, which are also Blaze's no-cost tier, are
50,000 reads and 20,000 writes and deletes. Auth (`accounts:query`, counted,
nothing printed): 495 accounts, 39 with an email, 456 anonymous (Arena), none
with a second factor, 6 active in the last 30 days, at most 2 anonymous
accounts created a day. The rules' `exists()` is billed as one read per
request at most ("charged one read per dependent document even if your rules
refer to that document more than once"), only for registered sessions without
a second factor touching `users/{uid}`, so even doubling every read leaves
over 95% of the no-cost tier. On Blaze, going past a no-cost tier is charged,
not refused; there is no quota failure mode to design for here, only a cost
ceiling, which the zero-cost rule says must exist (the budgets in the README).

**What Google documents** (firebase.google.com/docs/auth/web/totp-mfa, /docs/auth,
cloud.google.com/identity-platform/pricing, read 2026-12-03): TOTP needs the
Identity Platform upgrade, the modular web SDK 9.19.1+ (the site pins 10.7.1,
which exports `TotpMultiFactorGenerator`, `TotpSecret`, `getMultiFactorResolver`)
and is enabled only through the Admin SDK or the config REST endpoint, not the
console. "MFA requires email verification." The upgrade "does not require any
migration". After it, "Projects on the no-cost (Spark) plan have a new limit
of 3,000 daily active users" (anonymous users count; /docs/auth/limits), and
on Blaze "a no-cost tier of 50,000 users" a month; this project is on Blaze.
Only SMS is described as billed per message. No page states whether the
upgrade can be undone.

**Documented provider behaviour vs what the emulator does.** Kept apart on
purpose; the README's claims rest on the documented column.

| | Google documents | Auth emulator (firebase-tools 15.27.0) |
| --- | --- | --- |
| Enrollment revokes other sessions | `enroll()`: "existing Firebase sessions (refresh tokens) are revoked" (reference/js/auth.multifactoruser). The manage-sessions page does not list enrollment among revocation events | not revoked |
| Unenrollment | "Sessions are not revoked"; "Recent re-authentication is required" | allowed with a stale password-only token |
| Email on change | sent on enrollment, with an option to undo it (`REVERT_SECOND_FACTOR_ADDITION`, examples phone-only), and on unenrollment | n/a |
| Password change or reset | revokes refresh tokens ("major account change") | not revoked |
| TOTP | supported after the Identity Platform upgrade | not implemented |

Not stated anywhere read: whether the "recent re-authentication" for
unenrollment is checked by the server or only by the SDK.

**Real TOTP in production, measured 2026-12-04** (synthetic `@example.com`
accounts, each deleted; `tests/totp-live/run.mjs --allow-production` and
scratch probes):

- One TOTP factor per account. A second `mfaEnrollment:start`, from a fresh
  second-factor session, answers 400 `SECOND_FACTOR_LIMIT_EXCEEDED : Too many
  TOTP based second factors enrolled for this account.` (SDK:
  `auth/maximum-second-factor-count-exceeded`). PR #710's "Add another
  authenticator" could therefore never work; the panel now asks for the same
  QR code on a second device at setup instead. Google's TOTP pages do not
  state this limit.
- Accepted windows with `adjacentIntervals` 1: the previous and the next
  window's codes are accepted if no code for that window or a later one has
  been used; a code three windows ahead is refused.
- Replay: once a code is accepted (enrollment included), codes for that window
  and every earlier one are refused (`INVALID_CODE`), so the same code twice,
  or a second sign-in in the same 30 seconds, fails. Codes sent within about a
  second of a window boundary were sometimes refused (local clock 1 s ahead of
  Google's); the runner now sends codes five seconds into a fresh window.
- Wrong-code throttle: after 7 `INVALID_CODE` answers in a row on one account,
  the 8th attempt answered 400 `QUOTA_EXCEEDED : Exceeded quota.` (SDK:
  `auth/quota-exceeded`). A correct code on the same pending credential right
  after was accepted (one observation, unexplained); fresh sign-ins with
  correct codes were refused at about 2 and 4 minutes and accepted at about 6.
  Per account or per IP address is not distinguishable from one machine.
  Google's quotas page lists "Finalize MFA sign-in per project and IP address,
  150 requests/hour" only under "SMS MFA limits"; nothing documents this one.
- It is NOT the project quota. The owner's correct codes were refused with
  `auth/quota-exceeded` on 2026-12-04 (10 failed `FinalizeMfaSignIn` between
  20:14 and 20:19 UTC, success at 20:22). Cloud Monitoring showed no
  `serviceruntime.googleapis.com/quota/exceeded` events for Identity Toolkit
  and at most 33 calls a minute against the 300 a minute override, and a
  project-quota rejection is a 429 `RESOURCE_EXHAUSTED`, not this 400. So the
  override stays at 300. What fed the throttle: refused codes (codes reused
  within a window after a recent sign-in, and deliberate wrong ones), and PR
  #710's sign-in, which sent the password again with every code. The site
  showed the throttle as "Sign-in failed. Please try again in a moment."
- A pending credential (the challenge between the password and the code)
  survived three wrong codes, and a correct code 4 minutes after the password;
  at 9 minutes it answered 400 `TOTP_CHALLENGE_TIMEOUT : TOTP challenge
  timeout, provide first factor again.` (SDK: `auth/totp-challenge-timeout`,
  its generic mapping). An unknown or malformed one answers 400
  `INVALID_PENDING_TOKEN` (SDK: `auth/invalid-credential`). The lifetime
  itself is not documented.
- A refresh token issued BEFORE enrollment still mints ID tokens after it
  (measured twice), although `enroll()`'s reference says sessions are revoked.
  The rules refuse those tokens anyway (the `accountSecurity` record). A
  password change did revoke another device's refresh token
  (`TOKEN_EXPIRED`).

**The Auth emulator does not implement TOTP** (firebase-tools 15.27.0):
`mfaEnrollment:start` with `totpEnrollmentInfo` answers `INVALID_ARGUMENT :
((Missing phoneEnrollmentInfo.))`. It does implement SMS MFA, and an SMS sign-in
yields the same token claims (`firebase.sign_in_second_factor`,
`second_factor_identifier`), so `tests/sync-emulator` uses an SMS factor as the
stand-in. The TOTP code check itself runs only in production; the client code
that drives it is covered by stubbed-SDK tests and the screens by screenshots
with a mocked `mfaEnrollment:start` answer.

**A session from before enrollment.** In the emulator its refresh token keeps
minting password-only ID tokens indefinitely; Google documents that production
revokes it at enrollment, but production did not (measured 2026-12-04, above),
and even a revoked session's ID tokens stay valid until they expire (up to an
hour), since Firestore rules do not check revocation. So
"Firebase asks for the code" protects new sign-ins only, and the server has to
refuse password-only tokens of enrolled accounts. Firestore rules cannot see
enrollment, hence the `accountSecurity/{uid}` marker: created by any session
of the account (the panel writes it before enrolling; a password alone can
only lock the account's data, which it could already delete), deleted only by
a second-factor sign-in under five minutes old (so a password cannot clear
it), never updated. The cost is one
`exists()` read per request for accounts WITHOUT a second factor
(`hasSecondFactor() ||` short-circuits it for the others). `accounts:lookup`
does report `mfaInfo` to such a stale token, which is what the MapTap function
keys on. `auth_time` is the sign-in time and survives refreshes while `iat`
moves (emulator), so the five-minute rule measures the real sign-in.

**The two halves of a change can come apart, so the order fails closed.**
Turning two-step verification on or off is two requests, the record and the
factor. The first design wrote the record after enrolling and deleted it
before removing the last factor, so both interrupted states were open
(factor, no record). Measured in the emulator with the real SDK and the real
panel code (`tests/sync-emulator`, "every interrupted change fails closed"):
browser A, a password session from before enrollment, read the data (200) and
deleted it (200) while the record was missing, and the next-visit repair only
narrowed that window. Now the panel writes the record BEFORE `enroll()`
(nothing is enrolled if that write fails) and deletes it AFTER `unenroll()`
of the last factor. Removing the factor a session signed in with ends that
session, so the delete goes through Firestore's REST API with the ID token
captured just before: it still carries the claim and the recent `auth_time`,
and Firestore checks a token's signature and expiry, not revocation (the
manage-sessions page has rules store a revocation time themselves when they
need one). Every interrupted state is now a record with no factor: browser A
is refused on read, write, delete and the profile document (403 each, all
four measured after an interrupted enrollment, after setup, after an
interrupted removal, after both repairs and after recovery), a new password
sign-in works but cannot read or delete the record, the panel says the data
stays locked until an authenticator is added, and adding one reopens it. The
same scenario against the old panel code and rules fails 11 of its first 27
checks. The rules change that allows it: the create rule no longer needs a
second factor (`tests-rules`, the password-session create is shown failing
on the old rules).

Remaining gap, holder-made only: a factor with no record. It needs a session
that passed the second factor in the last five minutes deleting the record
directly, or the holder removing and adding authenticators in two tabs at
the same moment (both measured: browser A reads again until the repair).
`repairAccountSecurity` (app-sync-init.js) recreates the record on the next
app page signed in with a code, if the SERVER lists a factor; the account
count, not the token, decides, because a session from before the last factor
was removed still carries the claim. Its first version remembered "checked"
per account per page even for a password-only session, so a page that signed
in with the code afterwards was never checked; a unit test now fails on that.
Exploiting the gap also needs a password-only session for an enrolled
account, and in production a session from before enrollment keeps working
(the documented revocation did not happen, measured 2026-12-04), which is
why the record, not revocation, is what refuses it. MapTap's function keys on the enrollment, not
the record, so it refuses such a session in this gap, and in the opposite
state (record, no factor) it serves snapshots to the password session, since
no factor exists to ask for. Admin recovery, then re-enrollment, is in the
same scenario: after recovery the password signs in but the data stays
locked, a password-only session cannot delete the record, and a new
authenticator reopens it.

**The client check must not be cached per tab.** The first version marked a
tab "checked" in `sessionStorage`; a tab that checked before the account
enrolled then never noticed afterwards and sat "signed in" with every sync
refused. The e2e scenario caught it before it ran. `firebase-config.js` now
checks on every page load (one `accounts:lookup`, off the critical path, only
for sessions without the claim).

**Emulator limits on sessions, so these are documented, not verified:** the
Security panel's "Changing your password signs out every other device within
an hour" rests on Google's documentation (table above); `tests/totp-live`
reports it. What the emulator did show: after a password reset, a password sign-in still returns
only `mfaPendingCredential` (reset does not bypass MFA), and admin
`accounts:update` with `"mfa": {}` removes every factor (the recovery path).

**Decisions.**
- No recovery codes: Firebase has none, and a home-made scheme would be a
  second way in that bypasses the factor. Recovery is a second device holding
  the same setup, then owner-run factor removal (README).
- The kept challenge (2026-12-04, replacing PR #710's stateless code step):
  `createSecondFactorFlow` keeps the SDK's resolver in memory from the password
  to the code, so a code is one request and the password is sent once. PR #710
  re-ran the password with every code, doubling requests while the throttle
  above was counting. A wrong code keeps the challenge; nothing is retried
  after a refusal; an expired challenge (`totp-challenge-timeout`,
  `invalid-multi-factor-session`, `missing-multi-factor-session`, or
  `invalid-credential` at the code step) is started again once with the same
  never-checked code. The resolver lives in
  `firebase-config.js`'s module scope, dropped on success, on closing the
  dialog and on any edit to the email or password. Account deletion keeps the
  stateless `withSecondFactor` (two presses by design). Only error codes are
  logged, and expected ones (wrong code, wrong password, throttle) not at all:
  a multi-factor error carries the pending credential in `customData`.
- The code field showed before it was asked for (PR #710): `body #auth-modal
  .auth-form__field { all: unset !important; display: block !important }`
  beat `.auth-form__second-factor { display: none }`, and the dialog sent a
  code only once its own "code step" flag was set, so the first code typed
  was dropped and the field cleared. Both are fixed (the hiding rule has
  higher specificity and `!important`; any typed code is sent), and the site
  browser suite checks the field is not rendered before the challenge.
- No trusted devices. Firebase has no "remember this device" for MFA, and
  anything built on top (a device flag, a cookie, a fingerprint) would let a
  password through without the factor on whatever carries it. The low-friction
  part is the session: `browserLocalPersistence` keeps a browser signed in
  across reloads, tabs, app pages and restarts until it signs out; an explicit
  sign-out ends it, so the next sign-in asks for a code.
- The Security panel is a modal dialog like the site's others: body class with
  `overflow: hidden`, `inert` on every other child of `<body>` (restored to
  exactly what it was), Tab and Shift+Tab kept inside, Escape closes, focus
  returns without scrolling, and a failed step's message stays on screen (PR
  #710 redrew the overview after setting it, which wiped it).
- No `otpauth://` link or copy button for the secret: the key is shown once
  in the panel, as text and as the QR code (decoded from a screenshot to
  confirm it is exactly the SDK's `generateQrCodeUrl`). Nothing about the
  secret is stored; it is dropped when the step or the dialog ends.
- Fresh second factor is required for: adding or removing an authenticator,
  changing the password, deleting the account (all reauthenticate with
  password plus code), and removing the marker (rules, five minutes). NOT for
  Gym Tracker's and FPL Planner's per-app "delete cloud data": those remove
  one app's cloud copy and leave the device's copy, and a session able to
  call them can already overwrite the same data with ordinary writes, which
  the brief says must not need re-verification. A freshness rule on deletes
  would cost a reauth UI in two apps for no protection.
- The apps' JSON exports (root README, "JSON import and export") read
  the device's own storage, not the account, so there is nothing for a second
  factor to guard there.
- Open risk, by design of optional MFA: someone who knows the password of an
  account WITHOUT two-step verification (and whose email is verified) can
  enroll their own authenticator. Google documents an email to the account on
  enrollment with an option to undo it; this was read on 2026-12-04 and is not
  verified (the examples are phone-only), and an earlier version of this
  section wrongly said no such email was documented.
- Open risk, not closable in Firestore rules: a session from before
  enrollment, within the hour its ID token lives, could remove the new factor
  if the server does not enforce the documented recent sign-in, and then the
  password alone could enroll a new one. Rules cannot see which factor a token
  used; binding the record to factor ids would make every add, remove and
  recovery a two-write change with new ways to lock people out. The record
  still blocks that session's data access throughout, and Google documents an
  email on both changes.
- Firebase, not this code, controls account deletion, password and email
  changes and enrollment. The client asks for password plus code before each;
  whether a direct REST call with a stale token is refused depends on
  Firebase's recent sign-in check (documented for the SDK as
  `auth/requires-recent-login`; the REST reference does not list it for these
  calls, and the emulator does not enforce it). Every Firestore path that holds
  private data (`users/{uid}/**`, owner-only) and the one function that serves
  it (`maptap-snapshots`) refuse a password-only token of an enrolled account;
  no Netlify function has privileged Firebase access.

**Cost and abuse limits, read 2026-12-04 (read-only).** Identity Toolkit over
30 days (Cloud Monitoring `api/request_count`): 385 calls, peak 6 a minute and
101 a day, of which 5 sign-ups (anonymous included); Token Service 146 calls,
peak 2 a minute. Quotas are Google's defaults with no override: Identity
Toolkit "Queries" 180,000 a minute per project, Token Service 18,000 a minute.
Facts that shape the recommendation:
- A budget is not a cap: "Setting an alerts-only budget doesn't automatically
  cap Google Cloud or Google Maps Platform usage or spending" (Cloud Billing,
  budgets). Spend-cap budgets exist only for the Gemini API, Vertex AI, Cloud
  Run and Cloud Run functions (budgets-spend-caps); not for Identity Platform,
  Firestore or Places.
- After the upgrade, email and anonymous users are billed per MAU above
  50,000 (Firebase pricing table). Anonymous accounts stop counting only with
  "automatic clean-up" (Identity Platform only, optional, deletes anonymous
  accounts older than 30 days, /docs/auth/web/anonymous-auth); Arena guests
  can hold a leaderboard row keyed by their anonymous uid, so turning it on
  ends a guest's identity after 30 days: an owner decision.
- Firebase limits new accounts to 100 per IP per hour (/docs/auth/limits);
  the config's `quota.signUpQuotaConfig` is documented for temporary
  increases. Whether it can go lower is not stated.
- No quota bounds the MAU bill without breaking the site: staying under
  50,000 new accounts a month means about one sign-up a minute, below the
  measured peak of all calls. The "Queries" quota, now 300 a minute (50 times
  the peak), only slows a distributed script, so the exposure after the
  upgrade is real and is bounded by noticing it: the alert, then the
  emergency switch `client.permissions.disabledUserSignup` (Identity Toolkit
  admin v2 schema: no new accounts "through any of our API methods", which
  stops Arena's anonymous guests too). Today `client.permissions` is empty.
- Places Text Search (what `tp-places` calls) was at Google's default 50,000
  a day; only GetPlace had an override (500). The code allows 150 a day
  public and 300 owner, 850 billed a month, so the 450-a-day override set on
  2026-12-04 holds even if the code's counters fail. The Gemini key's project
  has billing linked, so it is billed on the paid tier when used; the code
  caps 400 turns a day, and the $1 monthly spend cap (Gemini is an eligible
  service) pauses it past that; the key was used 4 times in 30 days.

**API keys, 2026-12-04.** `shevato-site` has three keys.
"Browser key (auto created by Firebase)" is the public `apiKey` in
`firebase-config.js` (compared without printing it): no website restriction,
26 APIs allowed until it was restricted to three that day. Over the 30 days
before, every successful call with it was Identity Toolkit (345) or Token
Service (145); the rest were third parties trying the public key against the
Gemini API (197), Geocoding (42), Places, Static Maps, Logging and Pub/Sub,
all already refused (403) by the old list. The site uses it for Identity Toolkit (sign-in, sign-up,
anonymous, reset and verification emails, MFA, and the MapTap function's
`accounts:lookup`) and Token Service (refresh). The Firestore web SDK 10.7.1
never reads `apiKey`, so Firestore traffic does not use the key; Firebase's
own table still lists Cloud Firestore for it, so the minimal list kept is
Identity Toolkit, Token Service and Cloud Firestore; Firebase Installations
is only for Messaging, Crashlytics, In-App Messaging, Performance, Remote
Config and ML, none of which the site loads. Website restrictions: a
`Referer` is set by the caller, so any script can present one; they only stop
other sites' pages from using the key in a browser, and they would break the
MapTap function (a server request sends none), so they are not recommended.
If wanted later, MapTap needs its own server key restricted to Identity
Toolkit, kept in a Blob store like the others (deployed functions here get no
env vars); verifying the JWT locally instead would lose `mfaInfo` and
`disabled`, which its check relies on. The Gemini key is restricted to the
Gemini API and the Places key to the Places API; neither is in the repository
or any client file (no other `AIza` literal in the tree), both are read from
fixed Netlify Blob stores, sent in request headers, never returned by a
function or logged (logs carry Google's error bodies and status codes), and
no function takes a store name from the request.

**Not changed, and why it matters:** there are no backups. Firestore
scheduled backups and point-in-time recovery are available to this project
(billing is enabled) but charge for storage, and the apps run at zero cost,
so neither is on and an account-wide delete is final. The apps' JSON exports
are not a complete backup either: FPL Planner, Rising Shows and the shared
preferences (3 of the 8 synced namespaces) have no export at all; the devices' own copies are the
only other copy, and account deletion clears this device's. The protection
against accidental loss is the deletion gate itself and, since PR #697, the
revision check on sync writes. Collections outside `users/{uid}` (Arena
leaderboard and head-to-head, the MapTap network) are NOT under the marker:
they are social records other players read, not private data.

## firestore.rules facts

Fixed 2026-08-23 in the audit remediation round. The detail, including the
teardown ORDER the rules depend on, lives in `apps/arena/FINDINGS.md`; this is
the site-level summary because the file is shared.

- **The arena password gate was deletable by any signed-in user (P0, fixed).**
  `/triviaRooms/{code}/private/{gateDoc}` allowed delete on `request.auth !=
  null` alone, and the member-create rule admits a joiner when
  `!exists(gate)`. A stranger with the room code deleted the gate and joined
  with no `gateHash`; every later joiner was then admitted with any password.
  Delete is now `roomGone(roomCode) || isRoomHost(roomCode)`, room delete is
  host-only, and the client tears a room down room-doc-first so "the last
  leaver" becomes a state the rules can actually verify. The old rules test
  pinned the vulnerability as intended behaviour; it now replays the exploit
  and expects a denial.
- Arena chat is append-only while a room is live, and is swept with the room
  when it is torn down; a room that is never closed cleanly keeps its chat.
  privacy.html says exactly this now.
- Room-doc writes are no longer "client of truth" for the fields that matter:
  `hostUid`, `status` and the question pointers are host-only, with an
  enumerated allow-list (`affectedKeys().hasOnly`) for the touches non-host
  members legitimately make.

- **Sync documents need a revision step (PR #697, NOT deployed when
  written).** `users/{uid}/apps/{namespace}` accepts a write only when
  `meta.writeRev` is exactly one more than the stored one (a document with no
  `writeRev` counts as 0; a create must say 1). The engine's transaction
  produces that; a blind merge from a copy of the app before PR #697, or a
  write replayed from an offline queue, cannot. The recursive owner rule on
  `users/{userId}/{document=**}` was replaced by per-path rules, because
  Firestore unions allow rules and a recursive owner rule would have matched
  the sync documents too. Chunk parts, the Arena profile on `users/{uid}`, and
  every other collection under a user keep the plain owner rule. Rules tests:
  `apps/arena/tests-rules/rules.test.mjs`, "sync documents". Deploy order and
  the transition window: "Sync writes are revision-checked" below.
- **Two-step verification (2026-12-04, NOT deployed when written).**
  `accountSecurity/{uid}` and `meetsAccountPolicy()` on every rule under
  `users/{uid}`: "Two-step verification (TOTP)" above. Rules tests: "two-step"
  in `apps/arena/tests-rules/rules.test.mjs`, plus the emulator-issued-token
  scenario in `tests/sync-emulator/run.mjs`.

## Sync writes are revision-checked (PR #697, 2026-11-30)

**The defect (reported by the owner in round 3 of PR #697, pre-existing, every
synced app).** `flushToFirestore` wrote with a blind
`setDoc(docRef, { data, meta }, { merge: true })`. An edit made offline went
into the Firebase SDK's own persistent mutation queue and was replayed on
reconnect, before this engine saw anything newer, over whatever another device
had saved meanwhile. The other devices held no unsynced work, so nothing on
any side called it a conflict: no recovery copy, no notice. Reproduced in the
emulators with ordinary edits on build 88 and on this branch before the fix;
7,900 unit tests could not see it because the Firestore stub has no offline
queue. The transaction removed in 5a9ff3f5 (2026-05-05) never compared
revisions: it spread the whole stored document back into the write, and the
re-sent `serverTimestamp()` paths made Firestore answer 400 when two browsers
raced, which is why it was removed.

**The fix, three parts, all needed.**
1. **The commit is a transaction** (`flushToFirestore`). It reads the document
   on the server, runs the listener's own verdict (`verdictFor`) on every key
   it is about to write, and writes nothing for the batch if any key moved
   under this device; those keys go through the normal conflict door
   (`reconcileHeldBack` -> `applyRemoteChange` / `applyChunkedRemoteChange` ->
   `resolveConflict`) and the rest of the batch goes again. Parts and manifest
   are in the same commit. A transaction is never queued offline (the SDK
   refuses it with `unavailable`, which is retryable and parks the write,
   dirty and persisted). It writes with `mergeFields` naming each flushed entry
   (`FieldPath('data', key)`), not `merge: true`: `merge: true` merges NESTED
   maps, so a property removed from a value (a deleted map entry) survived on
   the server and came back; found by the deletion test.
2. **A value the flush took that is no longer this device's value is not sent**
   ("superseded"). The watch stream can deliver the newer cloud value, and the
   conflict can be resolved, after the flush took its values but before the
   transaction reads; the cloud is then "seen" and the check passes. Without
   this the transaction committed the stale value back over a 147-item import
   in the emulator suite. Compared by revision and hash against
   `localRevisions`.
3. **A record both sides changed keeps the cloud's version**
   (`resolveConflict`, `mergeValues(..., { preferRemote: true })`). A
   content-hash tie-break used to pick the record's winner, while the recovery
   copy always saved THIS device's value: when this device won, its version was
   published and the cloud's version, on screen on every other device, was
   kept nowhere. The emulator suite caught that erasing a 19-item import.
   Records only one side changed still merge three-way. Whole values that
   cannot merge (a plain string, a deletion on one side) still pick a winner on
   revision, and their copy is always the losing side's, as before.

**Server rule.** Every commit sets `meta.writeRev` to the read value + 1, and
`firestore.rules` requires exactly that (see "firestore.rules facts"). This is
the only thing that stops a copy of the app from before PR #697 (an open tab,
a cached page, a device that has not reloaded) replaying an offline edit over
newer data. Until that ruleset is deployed, the client fix protects every
direction between up-to-date clients and the direction "old copy writes
online, new device reconnects" (the new device's transaction sees the moved
entry), but NOT "old copy offline, reconnects later": its queued blind write
still lands. Once deployed, an old copy's writes are refused
(`permission-denied`, which that engine treats as permanent: one attempt, the
key stays dirty, nothing is discarded), so an old copy that never reloads
stops syncing until it does.

**An old copy reloading onto this engine (found 2026-11-30, before merge).**
When the old copy also hears the newer cloud value, its own conflict
resolution runs first. Where its record tie-break picks this device's version
it keeps that version live and dirty, records the CLOUD's value as the agreed
base, and saves a recovery copy of its own version only: the cloud's version
is kept nowhere on that device. The refused upload leaves that state on disk.
On the first load of this engine the cloud equals that base, the verdict was
`skip-agreed`, and the stale value was committed legitimately over the newer
one (the sync emulator suite lost a 19-item import this way in about half the
runs; the old engine on its own would publish it at once, so it is the old
tie-break loss carried across the upgrade). Fix: this engine stamps its
revision record (`engine: 2`, `REV_RECORD_ENGINE`), carried through
`stampNamespaceOwner` and parked work; `restoreRevisions` drops the agreed
base of any key left dirty under an unstamped record (and
`restoreParkedLocalData` the base of a dirty unstamped parked entry), so that
key goes through the conflict door with no base: the cloud's version stays
where the two differ and this device's becomes a recovery copy. The cost: a
pre-#697 device's unsynced edit is offered once as a recovery copy instead of
being merged. Where that old engine instead took the cloud's version, its copy
of this device's edit was announced only by a notice the "Back online" flash
replaced, so on the first start from an unstamped record this engine shows the
newest recovery copy kept for that app once (`announceLegacyCopies`), with
**Download the saved copy**.

**How the new client reaches devices.** `/sync-system/*`, `firebase-config.js`
and every page are served `public, max-age=0, must-revalidate` (no rule in
`netlify.toml` matches them), and the engine URL is not versioned, so a load
after the deploy revalidates and runs the new engine. Exceptions: a tab
already open keeps the engine it loaded until it reloads; Trip Planner's worker
is network-first and serves its cached copy only offline; Gym Tracker's worker
is stale-while-revalidate, so its first load after a deploy can run the cached
old engine for one more load (measured once on 2026-11-30 after PR #697 went
live, the first load already had the new worker active and ran the new engine;
slower timing can still serve the old one). Each of those is an "old copy"
above, refused once the rules are deployed and safe when it reloads.

**Rollout (owner's step, `firestore-rules-deploy.json` `awaitingDeploy`).**
Merge and let Netlify publish the client first; confirm the new
`storage-sync-robust.js` is what shevato.com serves (it contains
`REV_RECORD_ENGINE`); then deploy the rules
(`npx -y firebase-tools@15.27.0 deploy --only firestore:rules --project
shevato-site`) and record it (`node scripts/firestore-rules-status.mjs
--record-deployed`). Deploying the rules first would refuse every write from
every current client. Rollback: redeploy the previous ruleset
(`tests/sync-emulator/fixtures/firestore-rules-before-pr697.rules` is a byte
copy of it, digest 750c9d13...); the new client works under either.

**Recovery.** A conflict notice now stays up until it is dismissed (the "Back
online" flash used to replace it, and reconnecting is when conflicts happen)
and offers **Download the saved copy**: the recovery copies for that key as a
`.json` file named `<app>-saved-copy-<local stamp>.json` by the shared helper
(`assets/js/json-file.js`, root README "JSON import and export"; the app is the
page's `apps/<slug>/`, "shevato" elsewhere); a Trip Planner copy is written as
the Trip Planner data itself, which its Import JSON reads. A page that does not
load the helper as a script gets it by dynamic `import()` at the click.

**Tests.** `sync-system/tests/storage-sync-conditional-write.test.mjs` (each
case shown to fail on the previous engine), the rules tests above, and
`npm run test:sync:emulator` (`tests/sync-emulator/run.mjs`, in CI in the
`rules-shard` job): the real site, engine and SDK in headless Chrome against
the Auth and Firestore emulators, with the pre-#697 engine served to a third
device from `tests/sync-emulator/fixtures/`. Scenarios: a stale device
reconnecting after a 147-item import; a long disconnection across two commits
and the 19-item Kyoto import; edits to different keys (no false conflict); an
old copy offline and online under the new rules; and under the deployed
rules, an old copy online while a new device is offline, then the rules
switched on an existing document; and an old copy whose offline edit the
rules refused, reloading after its own origin starts serving the new engine
(its edit is on the server or in a recovery copy, the import is intact, and
the page offers **Download the saved copy**). `SYNC_EMULATOR_ENGINE=before
SYNC_EMULATOR_RULES=before` reproduces production as it was before PR #697 (the
old engine on every device, the deployed ruleset); measured 2026-11-30, it
fails the stale-reconnect scenarios: the 147-item import undone on every device
with no copy and no notice, and in the Kyoto case the returning device's own
offline edit dropped with no copy. `SYNC_EMULATOR_ONLY` takes comma-separated
scenario name fragments. The
download check captures the file's name and bytes in the page: headless
Chrome here raises no download event at all, so the browser writing it to disk
is not what the suite verifies.

**Isolation (fail closed).** Pages open through `cdp.mjs` `newPage()`, which
refuses every non-loopback request it does not mirror, so production Firebase
is unreachable whatever a page decides; before any sign-in the page must report
`window.__shevatoFirebaseEmulators === true` (set by `firebase-config.js` from
its actual decision) and its "EMULATOR MODE" line; any refused request to a
Firebase production host fails the run; the emulator must refuse a blind write
under this run's rules before a page loads. The first scenario checks that a
page not in emulator mode is refused before sign-in. Why this matters: in
round 3 a hand-written probe set the emulator flag through
`cdp.mjs evaluate`, which wraps its expression in parentheses; a statement
list there is a syntax error, the error object came back unchecked, the flag
was never set and the page booted against production. A read-only Auth lookup
(owner credentials, `accounts:query`, newest first) found no account created
on or after 2026-11-29, so no account or data was created.

**Harness traps that look like engine data loss (2026-11-30).** Two of them
did, in CI, before they were understood:
- Seed storage only through a live, signed-in session. Writing under the
  running app races its own save of the empty floor trip it creates at boot;
  writing from a page without the app leaves a value no account owns, and the
  account boundary rules apply to it.
- A closing page's last storage writes (the engine persists its revision
  record on pagehide) can commit AFTER `Storage.clearDataForOrigin`, so the
  next scenario started with the previous account's `shevato:sync-revs:*`, and
  at sign-up the engine parked the local data under `shevato:sync-parked:*` as
  that account's: the account boundary working as designed, nothing destroyed.
  The suite now waits for pages to close before clearing and refuses to start
  a scenario that still holds another scenario's sync state.

## Cross-tab writes: what `sync-system/tab-sync.js` does and does not cover

Four apps lost user data to two open tabs (football-h2h, mario-kart,
trip-planner, gym-tracker): each holds state in memory and writes whole
arrays back, so the later writer dropped the other tab's work. They now share
`sync-system/tab-sync.js`. Read its header for the contract; the boundary
worth knowing here is what the write guard actually protects.

- The guard blocks `localStorage` writes made **synchronously inside** a
  foreign-change handler, and it survives `storage-sync-robust.js` installing
  its own `localStorage.setItem` override in either order (own properties
  shadow the prototype, so the helper wraps both layers and re-checks on every
  dispatch). Pinned by `sync-system/tests/tab-sync.test.mjs`.
- It does NOT extend to work a handler defers. mario-kart and gym-tracker
  debounce their refresh through `setTimeout`, which runs outside the guard by
  design (it avoids a re-render storm). That is safe because those deferred
  paths only re-read storage and re-render; what they write, if anything, is
  derived from the value they just read, never a default. A deferred handler
  that writes a FLOOR or DEFAULT would reintroduce the trip-planner bug, and
  nothing would stop it, so keep that work synchronous or keep it read-only.
- trip-planner and football-h2h handle synchronously, which is why the
  trip-planner P1 fix (an observing tab must not persist its floor trip) holds
  on the guard as well as on `ensureTrip(persist)`.

## `npm run` exiting 216 with no output means a bad root `node_modules`

Commit 0ce12b9 (2026-08-23) tracked a SYMLINK named `node_modules` at the repo
root whose target was its own absolute path. Two things conspired.

`.gitignore` said `/node_modules/`, and **a trailing slash matches a directory
only**, so a symlink of that name is not ignored and `git add -A` stages it.
The rule is now `/node_modules`, slashless, and so are the two
`netlify/*/node_modules` rules. Removing a trailing slash never loses
coverage: the slashless form matches the directory too.

The failure then looked completely different depending on where the checkout
lived, which is why it survived a full day of green CI:

- **Fresh checkout** (CI runners, Netlify deploys): the absolute target does
  not exist there, so the link is merely DANGLING. npm ignores it and every
  script runs. `npm ci` unlinks it and installs normally. Nothing to see.
- **The machine the path names**: the target IS the repo, so the link is a
  LOOP. npm prepends `<cwd>/node_modules/.bin` to `PATH` before spawning a
  script, resolving that raises `ELOOP`, and npm exits `-40` (216 to the
  shell) after printing the script banner and **nothing else**. `npm test`,
  `npm run build:site`, every script: banner, silence, exit 216.

So the signature to recognise is an npm script that prints its two banner
lines and dies with 216 and no diagnostic. `ls -ld node_modules` tells you
immediately; `~/.npm/_logs/*-debug-0.log` carries the real `spawn ELOOP`
stack that the terminal never showed. The underlying command is fine: running
the script body directly (`node --test ...`) succeeds, which is the tell that
the fault is in npm's spawn, not in the code under test.

Pinned by `tests/static/tracked-symlinks.test.mjs`: nothing named
`node_modules` may be tracked, no tracked symlink may be absolute or escape
the repo, and the `.gitignore` rule is checked behaviourally against a real
symlink in a throwaway repo (in this working tree `node_modules` is a
directory, where the broken pattern and the fixed one are indistinguishable).


## Dead-code audits: the two traps that produce false positives here

Run on 2026-08-24 across the whole repo. Both traps cost real time, so start here.

**CSS.** A static "this class appears in no HTML and no JS" sweep flags ~460
first-party selectors, and almost all of them are alive. This codebase composes
class names at runtime constantly: `'drama-callout-' + drama.kind`,
`` `matrix-${vm.tone}` ``, `'tp-t-' + type`, `` `is-${r.move}` ``,
`` `vp-${info.cls}` ``, `'lb-form-' + r`. Leaflet also mints its own
`.leaflet-popup-*` nodes at runtime. **Do not delete a selector on static
evidence.** The one genuine finding was structural rather than per-selector:
`apps/mario-kart/css/utilities.css` declares 217 utility classes of which 187
are unreferenced, and three apps load it (mario-kart, football-h2h,
gym-tracker). That one needs runtime CSS coverage across every view and state
of all three apps before anything is cut, so it was deliberately left alone.

**Generated pages.** `apps/gym-tracker/exercises/` and
`apps/rising-shows/shows/` are gitignored build output, so the copy on your disk
can be older than the generator. A full sweep of all 35,359 pages found 155
leaf pages linking to `/exercises/muscle/{back,cardio,chest}/`, which do not
exist - except that was a stale local build. `collectMuscleTaxonomy()` in
`build-exercise-pages.cjs` already fixes exactly this (it unions category keys
into the muscle map; the 2026-08-22 audit, finding D6, is named in its comment),
and regenerating produced all 37 muscle directories and zero broken links.
**Regenerate before believing anything about generated output.**

Method that worked for both, and for the symbol-level sweep: count every
identifier across the whole corpus in one pass, subtract the declaration, and
treat anything left at zero as a candidate - then verify each by hand. Counting
must keep string literals (shape assertions like
`['startStorageSync', 'setCloudItem', ...]` are real usage) and must include the
declaring file (self-recursive and internally-used helpers otherwise look dead).

## Deletes must be tombstones, not `deleteField()`

`storage-sync-robust.js` shipped a removed key as Firestore's `deleteField()`
sentinel. The reader loop only walks keys that are PRESENT in the document, so
a removed field reached no peer at all: the key survived on the other device,
and that device's next initial merge saw a key it had and the cloud did not,
so `uploadLocalOnlyKeys` uploaded it straight back. Every "delete my data"
control in the estate was affected. FPL's "Disconnect your FPL team" and Gym's
"Delete cloud data" both promised the opposite, and so did privacy.html.

A delete now writes `{ deleted: true, value: null, rev, updatedAt, hash }`,
the shape `applyRemoteChange` already honoured (that branch was dead code
reachable only from a test). Because it is a real entry it carries a revision
and a timestamp, so the ordinary last-writer-wins comparison applies, and
`enqueueLocalOnlyKeys` (the initial merge's local-only step) skips the key
because it IS present remotely.

Three pieces of user-facing copy already DESCRIBED the tombstone behaviour and
were simply wrong until this change: `apps/fpl-planner/js/ui/store.js`,
`js/ui/settings.js` ("Other devices drop it on their next sync"), the FPL
README, and the Gym "Delete cloud data" dialog ("Other devices that sync will
also lose this data on their next sync"). They are accurate now; do not "fix"
them back.

The old test asserted the deleteField sentinel, so it pinned the bug as
intended behaviour. It now asserts the tombstone, and two round-trip tests
were added: the writer's own payload is fed to a second sync state and must
remove the key without writing anything back.

## `initAppSync()` must not stop every sync before restarting

It ran on every delivery of the auth state, and `firebase-config.js` re-fans
its listeners whenever ANY other shevato tab finishes loading a page, so a
user with two tabs open re-entered it constantly. Calling `stopAllSyncs()`
first cleared the debounced write timer and DELETED the pending queue, so an
edit made in the last 500 ms never reached Firestore and the older remote copy
overwrote it in localStorage and on screen. It also defeated the same-user
shortcut in `_startSyncForUser` (that shortcut can only skip a rebuild when
the sync is still there to be kept), so every re-entry re-attached the
listener and re-ran the initial merge, which is the read amplification the
shortcut was written to stop.

`initAppSync` now computes the namespaces the page wants, stops only the ones
it no longer wants, and starts the rest; restarting is idempotent. (Since
2026-09-13 a stop no longer loses a dirty write for good, because the next
start re-enqueues it, but it still waits for the next start, so restarting
must still not stop.)
`stopAppSync` (the sign-out path) still stops everything. Pinned by
`sync-system/tests/app-sync-restart.test.mjs` (call site) and "restarting a
live sync keeps the pending write" in `storage-sync-behavior.test.mjs`
(behaviour).

## The account boundary (2026-09-13, audit S-2, S-4, S-5, T-3)

The merge core (tombstones, Lamport revisions, versioned chunks, the three-way
merge, own-write recognition) was right in all four findings. The edges were
not: whose data a local copy is, what counts as a person's work, what may
happen while an account is being deleted, and when the first upload may go.
All four invariants live in one block of `storage-sync-robust.js` ("The
account boundary") and are pinned by
`sync-system/tests/sync-account-boundary.test.mjs`. That file loads the engine
once per page (a query string on the import), so two tabs, or a page and its
reload, are two engines on one localStorage and one fake Firestore. 20 of its
24 tests fail against the pre-fix engine; the other 4 pin behaviour that had
to survive (anonymous work uploads to an empty account, a moved cloud meets
signed-out edits through the normal conflict path, placeholders are replaced
silently, placeholders still upload where the account has nothing).

### Ownership: one account's local data never uploads into another's (S-2)

- **What was wrong.** Signing out deliberately leaves the synced keys in
  localStorage. `shevato:sync-owner` was written only after an upload and read
  only by the initial merge's local-only upload, so an account whose first
  session had nothing to upload never armed it, and any ordinary write of a
  leftover key went straight into the next account (audit repros R1, R2).
- **The owner is the namespace's revision record.** `shevato:sync-revs:<ns>`
  carries `uid`, stamped at every session start (`prepareNamespaceForUser`),
  before the listener attaches. Everything that writes it is compare-and-set
  on that uid: `persistRevisions` never stamps an old account back,
  `rememberSyncBase` keeps an `__owner` on the base record, and `runFlush` and
  the snapshot callback stop a session whose namespace another tab has handed
  to a different account. The old device-wide marker is only read, as evidence
  for data synced before 2026-09-13, and only together with an agreed base.
- **Another account's local copy is set aside, never adopted.** Its unsynced
  part (dirty, drifted, no revision, or owner unknown) is parked in
  `shevato:sync-parked:<ns>`: one slot per owning account with the raw value,
  revision, synced hash, base and provenance, so switching back and forth
  replaces rather than accumulates. Its clean part is provably in its own cloud
  and is simply removed. Parked work comes back when that account signs in here
  again (into an empty key; into an occupied one it becomes a recovery copy), at
  its old revision, and meets that account's cloud through the normal merge. If
  the parked copy cannot be written (storage full) nothing is removed and the
  namespace does not sync on this device (`appSyncFailed`).
- **A page that holds another account's data reloads before syncing.** Apps
  keep their data in memory and write it back, so parking the stored copy is
  not enough. The engine records, per namespace, which account's data the page
  may hold (`bootLineage`: what it read at load, replaced whenever a session
  runs there). A session for a different account on such a page parks,
  re-stamps, calls `location.reload()`, and starts nothing. Writes the page
  makes before the reload lands are recorded with the page's account and parked
  at the next start instead of being adopted. That covers another tab that was
  already open, too. A sessionStorage marker stops a reload loop if the stamp
  could not be written. App pages already reloaded after a sign-in
  (`sync-modal-integration.js`), except within 30 s of an earlier one and for a
  page loaded with a saved session, which is exactly where the leak lived.
- **A page whose sync modules register late still knows what its apps read.**
  Since #535 (2026-09-13) `firebase-config.js`, `storage-sync-robust.js` and
  `app-sync-init.js` load `async`, so a page's apps can read storage well
  before `registerLocalNamespaces` records `bootLineage`. Another tab moving
  the data for an account in that window left the page holding the old
  account's data under the new account's stamp, and it synced without a
  reload. Every park, restore and account-deletion clear now first changes a
  per-namespace token in `shevato:sync-ownership-epoch`. `sync-immediate.js`,
  the first script on every app page, records the tokens before any app runs
  (`window.__shevatoSyncBoot`), and a namespace whose token moved in between
  registers with an unknown owner, so the page reloads before syncing anyone.
  The token changes before the data moves (and if it cannot be written, the
  data stays put), so a late registration sees either the lineage its apps read
  or a moved token, never moved data under an unchanged one. The same script
  records the gesture state with each buffered boot-window write, and the
  replay hands it to the engine's provenance, so a click that lands before the
  sync modules do does not turn an app's placeholder into work.
- **Local-only keys go through the queue.** The old `uploadLocalOnlyKeys` wrote
  straight to Firestore, past every gate. `enqueueLocalOnlyKeys` queues them,
  so they pass the barrier, the latch, the owner check and the retry ladder.
- **Residual.** A device that synced before 2026-09-05 (no revision record, no
  agreed base) and has not synced since cannot be told apart from a device that
  never synced; its data is adopted by the next account. Every session since
  2026-09-05 wrote a base, and every session now stamps an owner.

### Signed-out work does not disappear on sign-in (S-4)

- **What was wrong.** A local value with no revision was replaced by the cloud
  with no copy and no notice (repro R4). After #533, a same-account value that
  drifted while signed out stayed dirty but was never uploaded, because nothing
  could tell a person's edit from an app saving its own default.
- **Provenance decides.** While no session owns a registered key (app-sync-init
  registers every namespace at load, signed in or not), the engine records in
  `shevato:sync-local-work` whether the page had seen a user gesture
  (`navigator.userActivation.hasBeenActive`) when the value was written. Sticky:
  an app write on top of a value a person shaped is still work. Unknown
  provenance (no API, data from before this existed) counts as work.
- **Recorded after the write, never inside it.** Only the gesture state and
  the page's owner are read at the write; the value is parsed, hashed and
  recorded in one batch on the next task, once per key whatever the number of
  writes. Hashing inline cost 5 ms per write at 365 KB and 87 ms at 3.7 MB,
  on every `setItem` of a signed-out page, which used to do no sync work at
  all. Everything that reads provenance (sign-in, registration, forgetting)
  records the batch first, and so does `pagehide`, so a sign-in in the same
  task or a page closing straight after a write still sees it. A `storage`
  event is another tab's write and is not recorded here: that tab recorded it
  with its own gesture state. The inline version also doubled the storage
  events every open tab had to handle, which widened a MapTap cross-tab race
  enough for the browser suite to catch (apps/maptap-rivals/FINDINGS.md,
  "Never on another tab's storage event").
- **Work** with no revision gets a synthesized dirty revision 0; drifted work is
  dirty at its restored revision. At the first snapshot it meets the cloud
  through the normal conflict path, and it is uploaded where the cloud has
  nothing.
- **Placeholders** (an app's own untouched write) get no revision, or a clean
  revision 0 with the base dropped when they replaced a synced value, so the
  cloud replaces them with no copy and no notice. Where the account has nothing,
  a placeholder is still uploaded, as before.
- **Measured before choosing this**, on a fresh signed-out boot of every app:
  FPL Planner, MapTap Rivals and Rising Shows write no synced key; Mario Kart and
  Football write only `theme: "true"`; Gym Tracker writes six defaults (22 KB of
  achievement definitions among them); Trip Planner writes its floor trip, and
  rewrites it on the second boot. Treating those as work would raise a conflict
  and keep a recovery copy on every first sign-in on a device.
- **No agreed base means the cloud is the established state.** In a conflict
  with no base (a first reconciliation), entries both sides hold differently
  take the cloud's side (`mergeValues(..., { preferRemote })`; an unmergeable
  value goes to the higher revision, a tie to the cloud) and the local value is
  kept as a recovery copy. Entries only one side holds are unaffected, so record
  collections still union. The content-hash tie-break used to hand an arbitrary
  half of the entries to a copy that had never seen the other. A merge that adds
  nothing to the cloud value applies the cloud value as it is instead of
  re-uploading it.

### Account deletion cannot be undone by a competing session (S-5)

- **What was wrong.** `deleteAccount` stopped this tab's sync, but
  `firebase-config.js` re-fans the auth listeners whenever any tab loads,
  `initAppSync` re-attached in this tab or another, and the first snapshot of
  the emptied document re-uploaded every local key into the account being
  deleted.
- **The latch** is `shevato:sync-deletion` in localStorage:
  `{ active: { uid, id, startedAt, heartbeatAt }, deleted: [uid] }`, set by
  `beginAccountDeletion` right after reauthentication, before anything is
  stopped or deleted. Every tab reads it synchronously before starting a
  session, merging a snapshot or flushing, and a `storage` event stops live
  sessions in other tabs at once. It survives a reload of any other tab.
- **Order in `deleteAccount`:** latch, `stopAppSync`,
  `settleBeforeAccountDeletion` (this tab's flushes and Firestore's pending
  writes land before the deletes, never after), the deletes,
  `confirmCloudDataErased` (a namespace document a late write re-created is
  deleted again), local keys plus this account's parked copies, stamps and
  provenance, then `deleteUser`.
- **Release.** Success keeps the uid latched (`deleted`, last 10), because a
  stale tab can hold a still-valid ID token for up to an hour. Any failure
  clears it, so an account that still exists is not left sync-disabled; the page
  that failed stays unsynced until reloaded, as its message says. An abandoned
  deletion (its tab closed part-way) is recognised by
  `clearAbandonedAccountDeletion`, which `initAppSync` runs before refusing to
  start: exactly through the Web Locks API where it exists (the deleting tab
  holds `shevato-account-deletion:<uid>`), otherwise when the 2 s heartbeat is
  30 s stale.

### A namespace uploads nothing before reading its first snapshot (T-3)

- **What was wrong.** On a slow network, an edit made after sync started but
  before the first server snapshot was flushed at 500 ms and overwrote the unread
  cloud value; on Trip Planner the floor trip replaced every real trip.
- **The barrier is per namespace:** `initialMergeStarted`, then
  `initialMergeDone`. `runFlush`, `flushPendingNow` and `flushAllNow` send
  nothing before `initialMergeDone`; writes stay queued and dirty (persisted).
  The first server-confirmed snapshot is applied in full, chunked values
  included (the release waits for their assembly, and a second snapshot
  reading the same manifest waits on the SAME running fetch, `chunkFetches`
  token -> { state, flight }; only the same session may join it, because a
  fetch left running by a stopped session resolves false for that session,
  and a restarted one that joined it released on a value it never applied),
  then `completeInitialMerge`
  requeues dirty keys, queues local-only keys, drops queued writes the merge
  superseded (their hash no longer matches the revision) and flushes at once.
  Other namespaces are never held.
- **A chunked value that cannot be read keeps the barrier shut** (fixed
  2026-10-11; before, a failed part read or a fetch already in flight for an
  earlier cached snapshot let the merge release, the early edit uploaded over
  the unread value and stale-part cleanup deleted the cloud's parts). The
  listener re-attaches for a fresh first snapshot on its own ladder
  (`mergeRetryAttempts`, 1 s / 2 s / 4 s). After three re-reads the two
  failures part ways. Parts that keep being READ but never form the value
  the manifest describes (missing, wrong version, length or digest) are
  corrupt and can never be assembled, so the merge completes without them, as
  it always did: one unreadable key must not cost the user every other key.
  A read that keeps FAILING may hide a perfectly good value, so nothing is
  sent over it: the listener gives up and announces the queued keys. Merging
  over a transient failure was tried first in this round and reproduced the
  original loss about 7 s later (the early edit uploaded at a lower revision
  and the cloud's parts were deleted). Two re-attach timers can be armed at
  once (a listener error and a failed chunk read), so `setupListener` takes an
  attach generation and a call overtaken while waiting for its ID token drops
  out; before that, both attached and one listener outlived `stopSync`.
- **No deadlocks.** An empty cloud releases on its first snapshot. A listener
  that gives up announces the queued keys (`syncWriteRejected`, retryable),
  marks its session `listenerGaveUp` so the next same-user start rebuilds it
  rather than reusing a session with no listener (before 2026-10-11 the reused
  session never sent its queue or heard the cloud again), and
  nothing ever awaits the barrier, so sign-out and pagehide return at once.
  Signing out while waiting sends nothing late; the next session sends the edit
  after its own snapshot. A deletion latch stops the session instead of
  releasing it.
- **An app's own write while the cloud is unread** (no user gesture yet) gives
  way to the cloud's value where the cloud has one, instead of conflicting.

## One malformed remote entry must not abort the whole snapshot

`applyRemoteChange` dereferences `remoteInfo.updatedAt`, so a `null` or
non-object entry threw INSIDE the `onSnapshot` callback: every key after it in
iteration order was skipped and the initial merge never ran for that session.
Only reachable from a hand-edited or older-format document, but the failure is
silent and permanent for the session. Malformed entries are now skipped with a
warning, and each key is applied in its own try/catch.

## Chunked sync was not a snapshot (2026-09-05 F04)

Part documents were keyed by `(key, sequence)` alone, so version N+1 wrote over
version N's parts. Parts land BEFORE the manifest (deliberately - a manifest
pointing at documents that are not there yet would assemble a truncated value),
so a reader holding version N's manifest read version N+1's parts under it and
assembled the head of one version with the tail of another. That parses. Valid
JSON was never proof that the parts belonged together, and nothing checked.

Three changes, all of them in `storage-sync-robust.js`:

- **the part id carries a version token** (`rev` + content hash), so a new
  version writes new documents and the previous snapshot stays readable;
- **the predecessor is collected only after the new manifest is durable**, so
  at no instant is there a published manifest whose parts are absent or belong
  to a different version;
- **the reader verifies before it applies**: part count, the version stamp on
  each part, the assembled LENGTH against `manifest.chars`, and the content
  digest against `manifest.hash`. A mismatch is not applied and not recorded,
  so the next snapshot retries.

Old manifests (no `chunkVersion`) still read, and the first write after the
upgrade collects the unversioned run the old engine left behind - otherwise a
device would carry two copies forever.

## The clock had a vote it should never have had (2026-09-05 F05)

`decideRemoteChange` compared `localRev.updatedAt` - this device's `Date.now()`
- against a Firestore SERVER timestamp. A device an hour fast answered
`skip-older` to an hour of legitimate updates. Revision is now the order, and
`applyRemoteChange` advances it to `max(local, remote)`, which makes it a
Lamport counter: strictly causal, agreed by every device, no clock involved.

## Two devices, one string (2026-09-05 F05)

Every app syncs whole localStorage VALUES, so `gymTrackerSessions` is one
string holding many independent workouts. Device A adding an evening and device
B adding an evening did not edit two records - they edited one string, and
last-writer-wins threw one away.

A key with unflushed local work is now a CONFLICT rather than a comparison, and
a conflict is resolved by a three-way merge against the state the two sides
last agreed on. The base is an id -> content-hash INDEX of the records, not a
copy of them: ~18 bytes a record rather than a second copy of an 800 KB game
log on a 5 MB budget, and it is exactly what the merge needs.

Per id: in both and identical, keep; in both with one side matching the base,
take the side that changed; in both and both changed, deterministic winner and
a recoverable copy of the loser; in one side only and NOT in the base, an
addition, keep; in one side only and IN the base, a deletion, honour it. That
last line is the whole reason the merge is three-way - a two-way union
resurrects every deletion.

Values that are not collections of identified records (settings objects,
preference strings) fall back to a deterministic winner with the loser
preserved under `shevato:sync-conflict:*`, capped at 20 copies. Either way the
page is told, via a `syncConflict` event the shared sync banner renders: a
conflict nobody knows about is the same as a conflict that lost data.

A false conflict is the opposite failure, and it had one source (fixed
2026-10-11): another tab of the same account uploads a value, its data-updated
broadcast marks the key dirty here, and the snapshot carrying that same
content is skipped as a duplicate (`skip-deduped`). The key stayed dirty at its
old revision, so the next ordinary update raised `syncConflict` and wrote a
recovery copy of a value the cloud already held. A deduped snapshot now marks
the key clean at the higher revision when nothing of this tab's is queued or in
flight for the namespace.

## The deploy served the repository (2026-09-05 F15)

Netlify published the tracked tree, so `/FINDINGS.md`, `/TESTING-AUDIT.md` and
`/netlify/functions/lib/tp-assist-quota.mjs` all returned 200. `robots.txt`
said so in its own comments and used `Disallow` to hide them - which is a
crawling hint, not an access control, and left every future internal file one
commit away from being a public artifact by default.

`scripts/build-publish-dir.mjs` now assembles `dist/` from an explicit allow
list (hard links, so 70k files cost directory entries), and `netlify.toml` sets
it as `publish`. Functions still bundle from the repo root, so they deploy and
stop being downloadable. `tests/static/publish-graph.test.mjs` asserts BOTH
directions - the dangerous one being a careless exclusion breaking generated
pages, a service worker asset or the Search Console verification file.

## Old deploys run old function code against the live blobs (2026-09-13, audit Q-2)

Netlify keeps every deploy reachable: production permalinks, and
`deploy-preview-<PR>--shevato.netlify.app` aliases, which are guessable. All
three blob-backed functions open SITE-scoped stores (`getStore` in
`netlify/functions/lib/tp-assist-store.mjs`, `tp-places-store.mjs` and
`fpl-cache.mjs`), so an old deploy reads the live config and writes the live
counters and cache. `csp-report` stores nothing. The Origin guard
(`lib/tp-http.mjs`) turns away a browser on a preview origin with 403, but not
a request with a forged `Origin` (the 2026-09-12 audit verified that on
preview 529); it is defence in depth, never the control.

What an old build can still do, per function (re-checked 2026-09-13):

- `tp-assist`: nothing. Every build before #530 (8ac5b99, 2026-09-12) reads
  `geminiKey`, and the live config carries only `geminiKeyV2` (verified by the
  audit), so those builds answer 503. Every build that can read the key has
  `MONTHLY_BUDGET` and the per-network bucket, and #533 changed no
  `tp-assist` code.
- `tp-places`: money is bounded, availability is not. Builds before
  2026-08-18 (7d47387) read `placesKey` and answer 503; every later build
  shares the `billedMonth` ledger (5940b91, 2026-08-17), and Google's 500/day
  `GetPlaceRequest` cap applies to every path. But builds before #533
  (274f307) refund the per-client and per-network counters when a free Text
  Search finds nothing (the named path until #530, the discovery path until
  #533), and builds before #506 (071c8da, 2026-09-07) have no per-network
  bucket at all, so one source rotating `clientId` can run searches the
  counters never see, or drain the shared public daily pool: a ratings outage
  for the day, not a bill.
- `fpl`: availability and blob growth are both open. Builds from b64e649
  (2026-08-12) to #530 have no quota at all: unlimited upstream fetches from
  our egress, and a permanent `v1:<path>` key in the shared `fpl-planner`
  store for every distinct allowlisted `entry/<id>/...` path. Nothing evicts
  cache keys, in current code either; current builds bound new keys per
  network per hour and day, not globally.

**Decision: no generic `minRelease` gate.** A gate binds only builds that
contain it, and every build with a concrete gap above predates any gate, so it
would close nothing that exists. The field-rename gate works for the `tp-*`
functions because their builds need a secret from the blob; `fpl` reads no
config and needs no secret, so no blob write can switch its old builds off. A
gate would help only a FUTURE fix, and would cost a per-request config read in
`fpl`, an orderable build stamp that the function bundles do not have
(`scripts/stamp-release.mjs` stamps a commit id into `assets/js/analytics.js`
only), and a new owner procedure. Revisit if a future quota fix has to retire
old builds of a function that has no secret to rename.

The existing exposure can be closed only on the platform, by the owner: delete
old deploys and previews, or put non-production deploys behind Netlify's access
protection if the plan offers it (neither is verifiable from the repo). For the
`tp-*` functions the rule stands: a fix that must retire old builds renames the
config field (`resolveGeminiKey` in `tp-assist.mjs`, `resolvePlacesKey` in
`tp-places.mjs`, "Credential isolation" in `apps/trip-planner/FINDINGS.md`).

## Node 22, and the two things that broke on it (2026-09-05 F19)

`.nvmrc` said 20, which was end-of-life. The move is not a version bump alone:

- Node 22's test runner treats a positional DIRECTORY as a file to EXECUTE
  (`Cannot find module .../apps/arena/tests`), so `npm test` and
  `tests/coverage/run.mjs` moved to glob patterns;
- Node 22's coverage report is an INDENTED TREE, not flat paths. Parsed as
  flat, it yields basenames, every area prefix matches nothing, and the report
  claims 0.00% across the board while listing every production file as
  unmeasured. The parser handles both shapes.

`scripts/require-node.mjs` runs as `pretest` so an old runtime says what to do
instead of reporting a missing file.
