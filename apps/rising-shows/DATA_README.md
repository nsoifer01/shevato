# Rising Shows: data refresh

The Rising Shows app is powered by `apps/rising-shows/data.json`, a build
artifact regenerated from IMDb's daily TSV dumps (and optionally enriched
with TMDB posters, plot overviews, original language, and US watch
providers).

`data.json` and its side-file `data/show-modal-extras.json` are **not
tracked in git**. Each refresh produces a ~150 MB pair that was bloating
git history (1.5 GB+ of old blobs) and slowing every push. Instead they
live as gzipped assets on the rolling GitHub release
[`rising-shows-data`](https://github.com/nsoifer01/shevato/releases/tag/rising-shows-data):
the refresh workflow replaces the assets in place, and
`scripts/fetch-data.js` downloads them wherever a working copy needs
them (the Netlify build runs it as the first step of `npm run
build:site`; locally run `npm run fetch:rising-shows-data` after a
fresh clone). The release named here is the public one; since 2026-11-29
the build data lives on a private release instead, see "Where the build data
lives" below.

## Automated daily refresh

The workflow `.github/workflows/refresh-rising-shows.yml` runs daily at
**06:00 UTC** (and on demand via the *Run workflow* button on GitHub):

1. Downloads the three IMDb gzipped TSV dumps.
2. Runs `node apps/rising-shows/scripts/build-data.js` to regenerate
   `data.json`.
3. If the `TMDB_TOKEN` secret is set, runs both TMDB enrichment scripts
   in sequence, `enrich-tmdb.js` (posters / overviews / language) then
   `enrich-providers.js` (US watch providers), and rebuilds so the new
   fields are merged in. The TMDB cache is persisted between runs via
   `actions/cache`, so a refresh fetches newly-discovered series plus the
   rows it retries every run: shows TMDB has no match or no poster for
   (about 2,300) and empty cast lists (about 4,100). A retry that lands on
   the same TMDB show keeps the providers and season fields already cached
   (`mergeResolvedRow`). GitHub evicts a cache unused for 7 days, so a
   refresh paused that long starts cold and needs more than the 6-hour job
   limit: the first run is cut off with its cache saved, and a second run
   finishes (1-2 October 2026). Dispatch it once within a week of a pause
   to avoid that.
4. Runs the test suite.
5. If the data actually changed (its `contentHash` differs from the
   previous release's, or `show-modal-extras.json` differs byte for byte),
   gzips `data.json` + `data/show-modal-extras.json`
   and uploads them to the `rising-shows-data` release with
   `gh release upload --clobber`.
6. Commits the small derived files (`changelog.json`, `exports/`) and
   `data-release.json` - the PIN naming the immutable release copy and the
   SHA-256 of both assets - on a `bot/refresh-rising-shows-*` branch, and
   opens a pull request.
7. Drives that pull request to a merge without anyone clicking anything
   (`scripts/bot-pr-autopilot.mjs`): it releases the maintainer-approval
   hold GitHub puts on a bot pull request's workflow runs, arms GitHub's
   auto-merge, and watches. The four required checks (`lint`, `test`,
   `browser`, `rules`) gate the merge exactly as they do for a human pull
   request; a red one leaves the pull request OPEN and nothing deploys.
   The branch is deleted after the merge by the same script, because
   GitHub's "automatically delete head branches" does not fire for a
   merge attributed to `github-actions[bot]`. That merge is what triggers the
   Netlify deploy, whose build resolves the pin and downloads the exact
   assets this pull request approved.

Step 7 runs BEFORE the download on the next day too: a refresh first
finishes any pull request still open from the last one, and refuses to
start a second while one is stuck. Two of them would both rewrite
`changelog.json` and the exports, so the second could only conflict.
A red check is final only for the `master` it was tested against: if
`master` has moved since, the refresh updates that branch and waits for
the new result, so a fix landing on `master` frees it on the next run.
Do not close a stuck refresh pull request to clear it, because that
day's changelog entry is then lost.

If TMDB is unavailable (token missing or rate-limited), the workflow
still produces a valid `data.json`: the UI falls back to a gradient
poster placeholder.

## Required GitHub secrets

| Secret name   | What it is                                             | Where to get it                                              |
| ------------- | ------------------------------------------------------ | ------------------------------------------------------------ |
| `TMDB_TOKEN`  | TMDB v4 read access token (Bearer)                     | <https://www.themoviedb.org/settings/api> → "API Read Access Token" |

Add it under **Settings → Secrets and variables → Actions → New repository secret**.

The workflow also uses the built-in `GITHUB_TOKEN`, which is provided
automatically. **No PAT and no GitHub App are needed**, for the push, the
pull request, or the merge. The one non-obvious permission is
`actions: write`, declared by the workflow: it is what lets the job
release the approval hold on its own pull request's runs. The only
repository setting this depends on is **Settings > General > Allow
auto-merge**, which is already on; `bot-pr-autopilot.mjs` says so by name
if it is ever turned off.

## Running the refresh manually

From the repo root:

```sh
# 1. Download the three IMDb dumps (~250 MB).
cd apps/rising-shows/data
curl -O https://datasets.imdbws.com/title.basics.tsv.gz
curl -O https://datasets.imdbws.com/title.episode.tsv.gz
curl -O https://datasets.imdbws.com/title.ratings.tsv.gz
cd ../../..

# 2. Build data.json from the dumps.
npm run build:rising-shows

# 3. (Optional) Enrich with TMDB metadata. Both scripts are incremental:
#    they only fetch series missing the data each one provides.
TMDB_TOKEN='eyJh...' npm run enrich:rising-shows             # posters / overviews / language
TMDB_TOKEN='eyJh...' npm run enrich:rising-shows:providers   # US watch providers
npm run build:rising-shows   # re-run to merge the cache into data.json

# 4. Publish if anything changed. The data files are gitignored, so a
#    manual refresh is published the same way the workflow does it:
gzip -9 -c apps/rising-shows/data.json > /tmp/data.json.gz
gzip -9 -c apps/rising-shows/data/show-modal-extras.json > /tmp/show-modal-extras.json.gz
gh release upload rising-shows-data /tmp/data.json.gz /tmp/show-modal-extras.json.gz --clobber
#    ...then trigger a deploy by committing the derived changelog/exports
#    changes (or just let the next daily workflow run pick everything up).
```

Or trigger the workflow from the CLI:

```sh
gh workflow run refresh-rising-shows.yml
gh run watch
```

## Schema

`data.json` shape:

```jsonc
{
  "builtAt": "2026-05-11T18:24:00.000Z",
  "contentHash": "08eeaec95bea8e6d",                      // see below
  "minEpisodes": 3,                                       // build-time threshold
  "minVotes": 5,                                          // build-time threshold
  "count": 64877,                                         // total matching seasons
  "shapeCounts": {
    "rollercoaster": 3551, "big-finale": 2999, "rebound": 2783,
    "mid-peak": 1105, "bad-finale": 1041, "slow-burn": 873,
    "rising": 603, "front-loaded": 540, "consistent": 461, "declining": 211
  },
  "genres": [{"name": "Drama", "count": 6880}, ...],
  "languages": [{"code": "en", "count": 5015}, {"code": "ja", "count": 455}, ...],
  "providers": [{"name": "Netflix", "count": 1566}, {"name": "Hulu", "count": 735}, ...],
  "matches": [
    {
      "seriesId": "tt...",
      "title": "...", "year": 2020, "seasonYear": 2021, "type": "tvSeries",
      "genres": ["Drama", "Crime"],
      "season": 1,
      "episodes": [{"episode": 1, "rating": 7.4, "votes": 1234}, ...],
      "firstRating": 7.4, "lastRating": 9.1, "avgRating": 8.2,
      "minVotes": 1234,
      "shapes": ["rising", "slow-burn"],
      "inProgress": true,                                 // only when true; see below
      "seriesRating": 8.6, "seriesVotes": 124500,
      // present when TMDB enrich-tmdb.js ran:
      "poster": "/abc.jpg", "overview": "...", "tmdbId": 12345,
      "language": "en",
      // present when TMDB enrich-providers.js ran AND the series has US streaming:
      "providers": ["Netflix", "Hulu"]
    }
  ]
}
```

Notes on individual fields:

- `contentHash` is a sha256 (first 16 hex chars) over everything in the file
  EXCEPT `builtAt` and the hash itself, so two builds from identical IMDb input
  produce the same value. It exists because `builtAt` changes on every run,
  which made the refresh workflow's three "unchanged" byte comparisons dead
  code: a ~40 MB release upload and a merged bot PR happened daily even on days
  with zero data change. It is carried into `data-index.json` for free (33 bytes
  in a 34 MB file) so either artifact can be compared.
- `inProgress` marks a season the build can see is still airing: it is the
  series' highest-numbered season, it still had an episode RATED this year, and
  either IMDb lists an episode numbered after the last one we have a rating for,
  or IMDb lists no more episodes than we have ratings for and the season has
  under 60% of the previous season's rated episodes. 517 of 66,661 seasons carry
  it on the 2026-09-08 build (409 of 66,380 on 2026-08-22). Such a
  season never receives the finale-dependent shapes (big-finale, bad-finale,
  u-shaped, saved-best-for-last) and its show is not labelled from it. Absent
  means finished. `split-data.js` carries it into `shows-index.json` on that
  season's `seasonAvgs` entry (again only where true), which is what the
  finder's "Still airing" label reads. See the app's FINDINGS.md for how the
  rule was derived.

- `year` is the show's start year; `seasonYear` is the air year of the earliest-aired episode in this specific season. The UI prefers `seasonYear` everywhere a single season is rendered and falls back to `year` if absent.
- `episodes[]` carries only the fields the grid needs to filter, sort, and draw curves. Episode titles, IMDb deep-link IDs, and runtimes live in `data/show-modal-extras.json` (see below). Per-episode `year` is intentionally dropped from the projection because the UI doesn't read it.
- `seriesRating` / `seriesVotes` are the show-level IMDb score (not the average of episode ratings).
- `language` is a TMDB-supplied ISO 639-1 code (e.g. `en`, `ja`, `ko`). Missing for series TMDB couldn't match.
- `providers` is a deduped, brand-normalized list of US streaming providers (Netflix Standard with Ads → "Netflix", Peacock Premium Plus → "Peacock", etc.). Missing for series with no US streaming availability or before `enrich-providers.js` has run.
- `languages` and `providers` aggregates at the root are popularity-ranked vocabularies built per unique series (not per season) so a long-running show doesn't dominate the count.

The browser app reads `builtAt` to display "Built [date]" and to flag
the data as stale (with a `console.warn` and UI badge) if it's older
than 30 days.

## `data/show-modal-extras.json`

A side-file (published to the same release, not committed) that
originally existed to keep `data.json` under GitHub's hard 100 MiB
per-file cap, and still keeps the initial browser payload smaller.
`build-data.js` writes both files in one pass:
anything the grid needs to filter, sort, and draw curves stays in
`data.json`; enrichment that's only read once a modal (or static show
page) opens moves here, keyed by series ID:

```jsonc
{
  "tt0944947": {
    "cast": [{"id": 22970, "name": "Peter Dinklage", "character": "...", "profile_path": "/....jpg"}, ...],
    "seasons": {
      "1": {
        "ov": "Season 1 plot overview...",
        "eps": {
          "1": {"tt": "tt1480055", "rt": 62, "n": "Winter Is Coming"}   // IMDb id, runtime (min), episode title
        }
      }
    }
  }
}
```

Consumers merge it back onto each match so downstream code is agnostic
to the split. Two consumers, neither of them the browser at boot:

- `scripts/build-show-pages.js` reads it when rendering static show
  pages.
- `scripts/split-data.js` (the `build:site` step after the page
  builders) merges each series' slice of it into that series'
  `data/detail/<seriesId>.json` and stamps `extrasInDetail: true` into
  `data-index.json`. The browser app then gets cast, season overviews
  and per-episode extras from the one small detail file it fetches
  when a modal opens, and never downloads this monolith at all. (An
  older artifact set without the flag makes the app fall back to
  fetching the whole file, on first modal open only - never at boot.)

The file is optional for every consumer - if it's missing, the app and
the static pages still work, just without cast strips, season
overviews, episode titles, runtimes, or IMDb episode deep-links.

`build-data.js` logs both file sizes on every build and fails hard if
either reaches 100 MiB, so the refresh workflow dies at the build step
with an actionable message instead of at `git push`. If that fires,
move more per-match fields into the side-file (or shard it).

## TMDB data: never served past 164 days

Every TMDB field (poster path, overview, language, TVDB ids, cast, per-season
overviews, US providers) comes from `data/tmdb-cache.json`, which the refresh
workflow restores, updates and saves on every run. TMDB's API terms forbid
caching its data "for longer than 6 months" (at least 181 days), so
(`scripts/tmdb-freshness.js`, `EXPIRE_AFTER_DAYS` = 157):

- each matched row carries `fetchedAt`; rows from before the field existed are
  dated 2026-10-01T21:27:44Z, when run 36928708099 rebuilt the cache from empty;
- `enrich-tmdb.js` refetches rows from 120 days old, oldest first, at most
  `TMDB_REFRESH_BUDGET` (default 1,500) a run, together with their seasons and
  (through `enrich-providers.js`) providers;
- at 157 days a row is purged by `enrich-tmdb.js` and left out by
  `build-data.js`, which writes each published show's date as
  `data.json` `tmdbFetchedAt` ({ seriesId: date }) plus `tmdbOldestFetchedAt`;
- EVERY build runs `enforce-tmdb-expiry.js` right after `fetch-data.js`. It
  drops each show's TMDB data once that show reaches 157 days (from `data.json`
  and `show-modal-extras.json`, recounting the language and provider chips), so
  a build never fails over expired data and never publishes it, and every other
  app builds as normal. Data from before the dates existed keeps its TMDB data
  (dated at the rebuild) but loses every season overview, because some came from
  the expired snapshot below; older undated data loses all of it. The step
  writes the served `tmdb-age.json`;
- weekly, `scheduled.yml` job `tmdb-age` (`check-live-tmdb-age.js`) reads
  production's `tmdb-age.json`. If the oldest served data has reached 157 days
  (nothing deployed for a while, or the refresh is failing), it POSTs the
  Netlify build hook in `NETLIFY_TMDB_REBUILD_HOOK` and passes with a warning.
  The rebuild drops the data, so nothing is served past 164 days. The run is
  red when the hook is missing or fails, and when the data was already expired
  8 days ago: every build drops it, so last week's rebuild never landed.

TMDB requests retry a 429 (after `Retry-After`, capped at 30 s), a 5xx or a
dropped connection, four attempts in all; a failed refresh keeps the row with
its old date, so it is retried next run and still expires on time.

`data/season-overviews.json`, a 2026-05-22 snapshot written by the retired
`fetch-season-overviews.js`, passed the 6-month limit on 2026-11-22 and was
removed from the tree and from the build on 2026-11-28 (it stays in git
history). It alone supplied text for 129 seasons (run 46158671873: "Filled 129
per-season overview gaps"); those show the show-level overview instead.

Cost: the first refresh wave (all ~35.7k rows date from 2026-10-01, so they
reach 120 days on 2027-01-29) adds about 9,000 requests and 18 minutes to each
daily run for 24 days (1,500 shows a run, about 6 requests each, at the 8.4
requests/s run 46158671873 logged; TMDB allows about 40/s), finishing about
2027-02-22, 13 days before those rows would expire on 2027-03-07. After that,
refreshes are spread over the days rows were fetched. A rebuild through the hook
costs one production build (about 1 minute) and fires only when data would
otherwise expire in production.

Licensing status (2026-11-29): Rising Shows is a free hobby project and pays for
no data (FINDINGS "Licensing"). Everything above meets TMDB's explicit caching
term; it is not a licence.

## Where the build data lives: the private release (from 2026-11-29)

`data.json.gz` and `show-modal-extras.json.gz` are build-only: no page reads
them, and the site never serves them (`scripts/build-publish-dir.mjs`
`BUILD_ONLY_DATA`). They live on the `rising-shows-data` release of the PRIVATE
repository `nsoifer01/rising-shows-data`, which has no workflows and GitHub
Actions disabled. Read and write access uses one fine-grained token:

| Where | Setting | Value |
|---|---|---|
| GitHub, nsoifer01/shevato, Actions secret | `RS_DATA_TOKEN` | fine-grained token: only `rising-shows-data`, Contents read and write |
| GitHub, nsoifer01/shevato, Actions variable | `RS_DATA_REPO` | `nsoifer01/rising-shows-data` |
| Netlify, project shevato, environment | `RS_DATA_TOKEN` | a fine-grained token: only `rising-shows-data`, Contents read-only |
| Netlify, project shevato, environment | `RS_DATA_REPO` | `nsoifer01/rising-shows-data` |

Without them, everything uses this repository's public release, as before.
`fetch-data.js` reads a pin whose files are only on the public release from
there, still digest-checked, until those assets are deleted. If a token expires
or is revoked, the refresh run fails red and the Netlify build fails; production
keeps serving its last good deploy, and nothing is charged.

Private storage stops redistributing the dataset. It does NOT resolve IMDb's or
TMDB's licensing restrictions on using or displaying the data (FINDINGS
"Licensing").

## Shutting Rising Shows down quickly

If IMDb, TMDB or JustWatch changes its terms, withdraws permission or objects,
do this in order. Steps 1 and 2 take effect within minutes and are reversible;
steps 3 and 4 delete data and need the owner's decision.

1. Stop fetching: `gh workflow disable refresh-rising-shows.yml` (no more IMDb
   downloads or TMDB calls).
2. Stop serving: put these forced rules at the TOP of `netlify.toml`'s
   redirects, merge, and let the one production build (about a minute) deploy.
   They are written for this purpose and have NOT been deployed: check them on a
   DEV draft first.
   ```toml
   [[redirects]]
     from = "/apps/rising-shows/*"
     to = "/404.html"
     status = 410
     force = true
   [[redirects]]
     from = "/apps/rising-seasons/*"
     to = "/404.html"
     status = 410
     force = true
   ```
   That covers the Finder, the data files, every show page and hub, and the
   Kometa builder. The source code stays in the repository.
3. Remove stored copies: delete the private and public release assets, and
   any retained Netlify deploys that still serve the data (FINDINGS
   "Licensing", the exposure inventory).
4. Remove the app from the listing surfaces (the reverse of "Adding a new app"
   in the root README), and update the SEO gate's policy in the same change.

## `changelog.json`

A second build artifact, `apps/rising-shows/changelog.json`, holds a
rolling 30-day summary of what changed in each refresh. It powers the
"What's new" chip in the footer.

Generated by `apps/rising-shows/scripts/build-changelog.js`, which
runs in the daily refresh workflow right after `build-data.js` and
diffs the previous `data.json` (downloaded from the
`rising-shows-data` release) against the newly-built one, via
`--prev`. Locally you can re-run it the same way:

```sh
node apps/rising-shows/scripts/build-changelog.js
```

Without `--prev` there is no baseline (data.json is not in git, so the
HEAD fallback finds nothing), and the script then refuses to append to
a non-empty changelog: a baseline-less diff would record the entire
catalogue (~65k seasons, ~5 MB) as "added", and repeated daily that
grew changelog.json past GitHub's 100 MB push limit. An initial
full-catalogue entry is only written when the changelog is empty.

Or against explicit before/after files (useful for seeding history
from past commits):

```sh
node apps/rising-shows/scripts/build-changelog.js \
  --prev /tmp/prev-data.json --new apps/rising-shows/data.json
```

Shape:

```jsonc
{
  "updates": [
    {
      "builtAt": "2026-05-14T08:24:59.670Z",
      "totals": { "seasons": 16545, "delta": 9 },
      "shapeCounts": { "rising": 596, "big-finale": 4040, /* … */ },
      "shapeDeltas": { "big-finale": 1034, "saved-best-for-last": 434 },
      "added":   [{ "seriesId": "tt...", "title": "Family Guy", "season": 24, "seasonYear": 2026 }],
      "removed": [{ "seriesId": "tt...", "title": "NCIS",       "season": 23, "seasonYear": 2025 }],
      "ratingSwings": [{ "seriesId": "...", "title": "...", "season": 2, "from": 8.10, "to": 8.55, "delta": 0.45 }],
      "modifiedCounts": { "seriesVotes": 11552, "avgRating": 576, "shapes": 2182 }
    }
    // … newest first, capped at 30 entries
  ]
}
```

Notes:

- Entries are de-duplicated by `builtAt`. Re-running the script on the
  same `data.json` overwrites the existing entry rather than creating
  a duplicate.
- `ratingSwings` is capped at the top 10 swings with `|Δ| ≥ 0.2`.
- `added` / `removed` are listed in full (typically <50 per refresh).

## Tunables

`build-data.js` accepts these env vars:

| Var            | Default | Effect                                    |
| -------------- | ------- | ----------------------------------------- |
| `MIN_EPISODES` | `3`     | Skip seasons with fewer rated episodes    |
| `MIN_VOTES`    | `5`     | Every episode must have ≥ this many votes |

The vote floor is deliberately low so older shows, foreign series, reality
TV, and short-run formats are not filtered out at build time. The browser
UI exposes its own minimum-votes filter and popularity sort, so build wide
and let users narrow in the UI.

## Repo size considerations

`data.json` is ~77 MB and `data/show-modal-extras.json` ~68 MB after
both enrichment passes (posters + providers). Until 2026-07 both were
committed on every refresh, which grew git history past 1.5 GB (each
version compresses to ~30 MB in the pack and does not delta against
its predecessor) and made pushes painfully slow. They now live on the
rolling `rising-shows-data` GitHub release instead (assets replaced in
place by the workflow, downloaded at build time by
`scripts/fetch-data.js`), so a refresh adds nothing to git history.

The two-file split predates the move (data.json crossed GitHub's hard
100 MiB per-file cap on 2026-07-05) and is kept because it also splits
the build inputs: the extras are modal-only data. The browser downloads
neither file; at deploy time `split-data.js` derives `shows-index.json` (the
only dataset the finder fetches at boot) and the per-show
`data/detail/<seriesId>.json` files from them (see the app README, "Payload
split"). Release
assets have a 2 GiB per-file limit, so the cap is no longer a concern,
but `build-data.js` still logs both file sizes on every build.

Old history still carries the pre-migration blobs; shrinking that
requires a one-off `git filter-repo` rewrite and force-push, which is
deliberately left as a separate, coordinated operation.
