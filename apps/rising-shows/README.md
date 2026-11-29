# Rising Shows

Rank whole TV shows by the **shape** of their IMDb episode ratings, not the average. The **Show Finder** aggregates every rated episode of a series into one row per show (total rated episodes, episode-weighted average episode rating, and the gap between that and the show's own IMDb rating), then lets you filter and sort to surface the shows whose seasons kept climbing, stayed consistently great, slow-burned into their back half, built to a big finale, or rebounded after a mid-run dip - plus the hidden gems whose episodes outscore their reputation. Open any show to see its season-by-season trajectory.

## How it works

1. A Node script (`scripts/build-data.js`) streams three gzipped TSV dumps from IMDb, joins episodes with their ratings, runs each season through eleven shape detectors (plus two series-level shapes applied across a show's seasons in a post-pass), and writes `data.json` with every season that passes the vote/episode floor (tagged with every shape it fits - seasons matching no shape are still included with `shapes: []`). It also counts every episode IMDb LISTS per season, rated or not: a season with unrated episodes ships `listedEpisodes`, and one where fewer than half the episodes listed up to its last rated one carry a rating is marked `sparse` and given no shape (see "Rating coverage" below).
2. Three optional enrichment scripts pull TMDB metadata: `scripts/enrich-tmdb.js` for posters, overviews, and language; `scripts/enrich-providers.js` for US streaming providers (Netflix / Max / Prime / …); `scripts/fetch-season-overviews.js` for per-season plot summaries. The first two cache to `data/tmdb-cache.json` so they survive rebuilds and run daily in the refresh workflow; the third is a one-off that writes a tracked side-file, `data/season-overviews.json`, and is in no workflow. `build-data.js` applies the daily cache FIRST and uses the side-file only to fill gaps (never with its empty/null entries), so a stale snapshot can no longer override fresher text - it used to be the other way round, which pinned 12,149 seasons to July 2026 wording.
3. `index.html` loads `shows-index.json` in the browser (see "Payload split" below) and renders the **Show Finder**: one row per show (total rated episodes, episode-weighted average episode rating, the gap vs the show's IMDb rating, votes, total runtime) with show-shape chips, mood presets, search, grid + list views, tri-state genres, decade/year, language, sort, pagination (24 per page), and an active-filter bar. It draws a season-average sparkline per show - single-season shows draw their episode trajectory in a distinct orange. Watched tracking persists to localStorage, and all filter/view state lives in the URL hash so any view is shareable. No extra data or backend: it derives everything client-side from the fields already in `data.json`.
4. The show-shape chips classify each show by the shape of its per-season averages (the same eleven detectors `match.js` runs per episode, now loaded in the browser too, so there is one source of truth), so a "rising" show is one whose seasons kept getting better; a show needs 2+ seasons to carry a cross-season shape. The two categorical season tags (Saved best for last, Shape drift) also surface as chips: a show carries one whenever any of its seasons does, so those chips work for single-season shows too. Open any show to see a detail modal with its season-by-season trajectory. See the feature table below.

`data.json` and `data/show-modal-extras.json` are not tracked in git (they are ~150 MB per refresh and were bloating history). They live as gzipped assets on the [`rising-shows-data` GitHub release](https://github.com/nsoifer01/shevato/releases/tag/rising-shows-data), refreshed daily by GitHub Actions and downloaded at build time by `scripts/fetch-data.js` (locally: `npm run fetch:rising-shows-data`). Each refresh publishes them under an immutable, release-stamped name as well as the rolling one, and commits `data-release.json` - the pin naming that release plus the SHA-256 of both files - in the same pull request as the derived files, so a build resolves the exact dataset its own commit approved and a rollback of the code rolls back the data with it. That daily pull request merges itself: `scripts/bot-pr-autopilot.mjs` releases the approval hold GitHub puts on a bot pull request's workflow runs and arms GitHub auto-merge, so the same four required checks gate it as gate a human pull request, and a red one leaves it open with nothing deployed. See [`DATA_README.md`](DATA_README.md) for the auto-refresh details and `FINDINGS.md` for why the hold exists.

### Rating coverage (what "episodes" means)

Every episode count, average, curve and shape in this app is over RATED
episodes, and IMDb's `title.ratings.tsv` only carries a title once it has 5
votes. On most shows that is every episode; on a long-running daily show it is
a sliver. General Hospital (2026-10-13 dump): IMDb lists 14,087 episodes,
11,232 of them numbered under "season 1" (IMDb's own structure, not ours; the
other 2,855 have no season or episode number and can join no season), and
rates 213, of which 211 are numbered: Ep 1-9, 17, 4480, 4757 ... 16004.

The pipeline reports that rather than hiding it:

| Field (season record) | When | Read by |
| --- | --- | --- |
| `listedEpisodes` | IMDb lists more episodes for the season than are rated | "211 of 11,232 episodes rated (1.9%)" in the season modal, the show modal's season rows and stats, both share texts, static pages (one formatter, `finder-lib.js` `ratedOfListedLabel`); JSON-LD `numberOfEpisodes`. A fully rated season keeps the plain "13 episodes" |
| `sparse: true` | rated < 50% of the episodes listed up to the last rated one (`match.js` `seasonCoverage`) | no shapes and no confidence at build time, skipped by `tagShapeDrift` / `tagSavedBestForLast`, and a coverage note in the season modal and on the static page |
| `epGaps` (slim season record and show-index row) | a single-season show's rated episode numbers skip | the Finder card and list-row sparkline (`sparkSeriesFromRatings` rebuilds the series with the skips, `drawCurve` `markGaps` breaks the line); positions in `epRatings`, `finder-lib.js` `episodeGapIndexes` |

Wherever rated episode numbers skip, the season modal's episode list and the
static episode table insert a "Ep 10–16 · no IMDb rating" row, and the season
curves (modal, show-modal season rows, static pages) break the line and bridge
the skip with a dashed `.curve-gap` path. Both renderers use one rule, pinned by
`tests/curve-parity.test.js`. The show modal's "Seasons overlay" breaks each
season's line the same way (line and dashed bridge in one `<g data-season>`, so
the legend toggle hides both). The Finder card and list-row sparkline of a
single-season show break the same way (`epGaps`; a multi-season spark plots
season averages and has no gaps to mark). The Finder list column reads "Rated
eps". The sparse-season note carries no numbers: the count label right above it
already does.

### Payload split (what the browser actually downloads)

The browser does **not** fetch `data.json`. It used to, alongside
`show-modal-extras.json`, and both were awaited before the grid could paint a
single card: about **38 MB** of transfer with `cache: 'no-store'` forcing a full
re-download on every visit. On a typical 10 Mbps mobile connection that is
roughly half a minute of blank page, every time.

Measured against the real file, two fields dominate `data.json`: `episodes`
(31.3 MB, 40%) and `overview` (18.2 MB, 24%). Neither is read by the grid, the
filters or the sort - both are modal-only. So `scripts/split-data.js` runs at
build time (wired into `build:site` after the page builders, and after
`fetch-data.js` has downloaded both release assets) and writes:

| File | What it is | Fetched |
|---|---|---|
| `shows-index.json` | **the boot payload.** One record per SHOW, already aggregated by `buildShowAgg`: 34,772 rows, 16.7 MB raw / 3.5 MB brotli at Netlify's q3 on the 2026-09-08 dataset | preloaded from `<head>`; the only thing first paint waits for, and the ONLY dataset fetch at boot |
| `data/detail/<seriesId>.json` | that show's SEASON records (`records`), plus the stripped `episodes`/`overview` and its slice of the modal extras: cast, per-season overviews (`ov`), per-episode ids/runtimes/titles (`eps`). Breaking Bad: ~11 KB | when a modal opens, memoised |
| `data-index.json` | the SEASON-level file: `data.json` minus `episodes`/`overview`, 32.8 MB raw / 5.9 MB brotli. The dataset artifact, and the input the show index is checked against | never by the browser |
| `data/kometa-index.json` | the eight per-season fields the Kometa collection builder reads (`seriesId`, `title`, `season`, `shapes`, `confidence`, `tmdbId`, `tvdbId`, `seasonTvdbId`), 1.8 MB brotli | by `/kometa/` only |
| `data/show-modal-extras.json` | the extras monolith (~67 MB raw). Input to the split and to `build-show-pages.js`; the app itself no longer fetches it on current deploys | legacy fallback only: on first modal open, never at boot, and only when the index lacks the `extrasInDetail` flag (artifacts split before the merge existed) |

**Why the boot payload is show-level** (2026-09-05 audit F08, closed
2026-09-08). The Finder renders shows, not seasons, but it used to download the
season file - 66,380 records for 34,615 shows, so every series fact repeated
once per season - and its first act was to fold it back down with
`buildShowAgg`, on the main thread, before a card could paint. That fold is
identical for every visitor, so it runs once per deploy instead. Season records
still exist; they arrive with the detail file of the show that needs them.
Measured at Netlify's own compression: 5.88 -> 3.43 MB over the wire, 34.4 ->
16.6 MB raw, `JSON.parse` 168 -> 88 ms, and ~250 ms of boot aggregation gone.
`tests/shows-index-parity.test.js` holds the shipped index to the pre-split
fold field-for-field over the whole catalogue.

Because the season table now rides in the detail file, a partition that cannot
be fetched costs more than the episode curves did: `seasonAvgs` therefore
carries `episodeCount`, so such a show still opens with its true season and
episode counts, an explicit notice and a Retry.

`shows-index.json` carries `extrasInDetail: true` whenever the splitter found
the extras file and merged it into the detail files; the app takes that flag
as its contract never to fetch the monolith. Before 2026-08-15 the app
fetched the whole extras file "in the background" right after the grid
rendered, which still pushed ~102 MB raw (~26 MB over the wire) at every
visitor whether or not they ever opened a modal. Measured over a local
no-gzip server: boot transfer went from 103,506,487 bytes to 35,978,695
(index + code, -65%), and a first modal open costs one ~10 KB detail file
instead of the old 4.5 KB file plus the 67 MB monolith riding in the
background.

Critical-path transfer stays ~4.3 MB brotli, and normal HTTP caching applies
so repeat visits cost nothing.

Two things the split has to preserve, both covered by tests in
`tests/finder-lib.test.js`:

- **`buildShowAgg` accepts either shape.** The Node side (`build-show-pages.js`,
  `export-integrations.js`, every unit test) still reads the unsplit
  `data.json` and keeps its per-episode walk. Split records instead carry
  `ratedCount` / `ratingSum`, folded down at build time, plus `epRatings` for
  single-season shows, whose card sparkline is drawn from episodes rather than
  season averages. Verified across the full catalogue: 34,508 rows both ways,
  zero aggregate and zero shape differences.
- **`aboveImdb` is precomputed.** Deciding whether a show's episodes average
  above its IMDb score was the last load-time reader of the episode arrays.
  The answer is identical for every visitor, so it ships as a list of the
  22,995 series that qualify (absent means false).

`data.json` itself is still built, deployed and left untouched, because the
static SEO pages render per-episode tables and curves from it.

## Shapes

| Shape          | Rule                                                                          |
| -------------- | ----------------------------------------------------------------------------- |
| Rising         | Each episode's rating ≥ the previous one, with at least one real increase (a perfectly flat season does not count). |
| Consistent     | All episodes ≥ 8.0 with a spread of ≤ 0.5.                                    |
| Slow burn      | Second-half average ≥ first-half average + 0.6.                               |
| Big finale     | Finale beats every other episode by at least one IMDb step (0.1), so it is the season's clear peak. The margin is measured to 0.01, so the same rule holds when the classifier runs over 2-decimal season averages. |
| Rebound        | A real interior dip (≥ 0.4 below the start/end), recovers above the start.    |
| Front-loaded   | First-half average ≥ second-half average + 0.6 (mirror of slow burn).         |
| Declining      | Each episode's rating ≤ the previous one, with first strictly > last.         |
| Bad finale     | Finale is the season's trough AND ≤ season average − 0.5.                     |
| Rollercoaster  | Many large adjacent direction-flips with a wide range (chaotic seasons).      |
| Mid-peak       | Peak sits in the middle half of the season, well above both edges.            |
| U-shaped       | Opener and finale are both season peaks (each strictly above every interior episode), with at least one interior dip ≥ 0.5 below the opener or finale. |
| Saved best for last | Series-level: a show with 3+ seasons whose final, highest-numbered season is also its highest-rated. |
| Shape drift    | Series-level: a show's final season changes its dominant shape from earlier seasons, or extends a ≥ 0.5 cross-season ratings decline. |

A season can match more than one shape - the card shows all of them.

**Seasons that are still airing.** A season the build can see is unfinished
(it still had an episode rated this year AND either IMDb lists an episode after
the last one we have a rating for, or it is much shorter than the season before
it) carries `inProgress` and
is never labelled Big finale, Bad finale, U-shaped or Saved best for last, and
its show is never labelled from it either: there is no finale yet to be good or
bad. The shapes that describe what has aired so far (rising, consistent, slow
burn, front-loaded, declining, rebound, rollercoaster, mid-peak) still apply.
517 of 66,661 seasons carry the flag on the 2026-09-08 build (409 of 66,380 on
2026-08-22, every one of them a 2026 season). See FINDINGS.md for how the rule
was derived and what it deliberately does not catch.

The shapes that do survive are still decided in part by a partial season, so
since 2026-09-13 every surface says the run is not over, without changing what
the formula picked. The finder card and list row put a **Still airing** chip
beside the dominant-shape badge (whose tooltip then starts "Provisional:
season N is still airing"), the show modal carries the chip in its shape row,
the season row and the season modal subtitle add "still airing", and the static
show page adds a "Status: Still airing" line plus a Still airing marker in that
season's header. `split-data.js` carries the flag into `shows-index.json` on the
season's `seasonAvgs` entry. On the 2026-09-08 build 158 of the 517 airing shows
carry a dominant badge, and 92 of those would read differently without the
partial season (Ted Lasso: Declining on five episodes of season 4, Consistent
without them). The Kometa and MDBList exports are unchanged.

## Browser app features

| Feature                  | What it does                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------- |
| A-Z bucketing            | The A-Z index files a title under the letter it sorts by, folding diacritics for bucketing only (never for display). Latin letters that are their own base character rather than a letter plus a mark (the AE and OE ligatures, slashed O, crossed L, eth, thorn, sharp s) are named explicitly, because NFKD leaves them alone and they otherwise land in "#" beside the digits. Genuinely non-Latin scripts do stay in "#": transliterating them would be a guess about a romanisation the reader may not share. |
| Catalogue vs listed      | The dataset carries 34,692 series and a static page is generated for every one of them; the Finder lists 34,615. The 77-show difference is exactly the set of titles IMDb has no SERIES-level rating for, which is the number the gap metric, the show-rating filter and the hidden-gems rule are all measured against, so those shows cannot be scored or sorted here. They stay reachable through the A-Z index, their own static page (which omits an aggregate rating rather than inventing one) and a `#show=` deep link. |
| Show Finder (main view)  | The app's single view: one result per show, aggregated across all of a show's seasons (total rated episodes, episode-weighted average episode rating, the gap vs the show's IMDb rating, votes, and total runtime). A row of **show-shape chips** and **mood presets** (see below), a search box with autocomplete suggestions (matching show title or IMDb ID, with typo-tolerant "Did you mean?" results, picking one opens that show), grid/list view toggle, tri-state genre chips (require / exclude in red / clear), decade buttons and a year range, a language filter, quick vote-threshold chips, gap-direction segments, and advanced numeric thresholds plus a sort dropdown. List view is a sortable table whose column headers are real buttons (the table itself lives in a horizontal scroll region, so every column stays reachable between 641 px and the ~1,130 px the full table needs, with the show name pinned as a sticky first column); grid view shows show cards with a color-coded gap badge. **Every card and row carries the show's dominant shape** as a badge, plus one streaming chip where we know one: the app ranks shows by the shape of their ratings, and until 2026-08 that label was invisible while browsing. Results are paginated (24 per page) with an active-filter chip bar, a "Clear filters" button, and a "Copy link" button; paging scrolls to the result-count line so the page you landed on stays readable under the fixed header. All filters live in the URL hash, so a shared or refreshed link reopens the same view (the search term is trimmed on the way in and out, so `#q=++breaking++` and a whitespace-only query never become part of a shared link). **Arriving on a filtered link** - a shape hub's "Filter Declining shows in the explorer →" CTA, a shared permalink, a search result - lands on that same count line rather than the top of the page, because everything above it looks identical whatever the filter says. A refresh or a Back is not an arrival: those get back the offset they left, and the offset is now recorded with the view it was taken in so the bottom of one view is never reinstated over another (see FINDINGS.md). Click a card or row to open the show modal. |
| Loading state            | The index is a ~16 MB JSON file (~3.5 MB brotli over the wire), so the first paint is skeleton cards plus a live status in the result-count line ("Loading show index (6 of 16 MB)..."), which is the page's `aria-live="polite"` region. `index.html` preloads it from `<head>`, so the download no longer waits for the page to parse and the deferred scripts to run (see FINDINGS.md, "The index download starts in the head"). The search box stays usable and is marked `aria-busy`: **anything typed while the index downloads is kept**, merged into the finder state when the data lands, and written to the hash (a URL that already carries `q=` wins). A malformed index (not just a 404 or truncated JSON) reaches the same "Couldn't load show data - Retry" panel instead of leaving the skeletons up: `validateDataset` drops records missing an id/title/season and errors when nothing usable is left. |
| Show-shape filter        | Toggle one or more shape chips to filter shows by the **shape of their per-season averages** (not per episode): a "rising" show is one whose season averages keep climbing, "rebound" dips then recovers, "declining" never improves, and so on. Classified by the same eleven detectors `scripts/match.js` runs per episode, loaded in the browser so there's one source of truth, plus two categorical season tags (Saved best for last, Shape drift) that a show carries whenever any of its seasons does. A show needs ≥ 2 seasons to have a cross-season trajectory shape, so single-season shows are excluded while a trajectory-shape filter is active (the two categorical chips still match them). AND across selected shapes. Each chip's count updates as you pick shapes: an inactive chip shows how many current results would remain if you added it, and a shape that would drop results to zero is greyed/disabled rather than hidden so the row stays stable. Selected shapes show as removable chips in the active-filter bar and serialize to the hash (`shape=`). |
| Mood presets             | One-tap "Explore by mood" chips tuned to whole-show stats (Modern prestige, Crowd favorites, Kept climbing, Comeback stories, Marathon-worthy, Outshines its reputation), each with a count of how many shows it yields. Each applies an absolute filter combination - a couple lean on the show-level shapes (Kept climbing = rising over 3+ seasons, Comeback stories = rebound). **Every preset carries a vote floor**, and they are finder-lib's own constants so the presets and the static hubs rank on one set of numbers: the four popularity/size-ranked presets floor at `RATING_SORT_VOTE_FLOOR` (1,000, the number this app already uses everywhere it asserts a rating claim), and the two whose ORDER is decided by a rating or a gap - Modern prestige and Outshines its reputation - floor at `GAP_MIN_VOTES` (15,000, the gap hub's own floor). Without them a preset is a one-tap route to the thinnest data in the catalogue: Kept climbing opened on an 8-vote show, Marathon-worthy on a 37-vote one and Outshines its reputation on a 450-vote show rated IMDb 1.3 whose episodes average 9.89. Kept climbing also requires 3 seasons (a two-season "rising" show is one season beating another, close to a coin flip, and 79% of rising shows are two-season shows). Note the interaction that made Modern prestige worse than no filter at all: `ratingSortFloorActive` switches the 1,000-vote RANKING floor off as soon as any votes filter is set, so a preset that sorts by a rating and floors at exactly 1,000 loses the ranking floor and gains nothing - it opened on Khadpanch, 1,053 votes at an episode average of 9.96 against an IMDb 8.4. `tests/finder-moods.test.js` holds each shipped preset's first page to its own stated floors. Clicking the active preset clears it. The `.mood-collapsible` rail centers and collapses behind an "Explore by mood" toggle pill on mobile - the shape-chip rail above it uses the same `<details>` and collapses behind a "Filter by shape" pill on phones, because thirteen chips wrap to thirteen rows at 360 px and pushed the first result off the screen. |
| Genre filter (tri-state) | Click a chip to **require** that genre; click again to **exclude** it (red strike); third click clears. AND across required genres. Every genre in the catalogue renders as a chip, alphabetically, in the quick-filters panel (the advanced drawer no longer duplicates them). |
| Decade filter            | "80s / 90s / 00s / 10s / 20s" quick chips set the year range in one tap (synced with the advanced-drawer year inputs); "All" clears it. |
| Language filter          | Multi-select chips for the top original languages (TMDB `original_language`).                      |
| Streaming tags           | Where a show streams, limited to the mainstream services (Netflix, Hulu, Amazon Prime Video, HBO Max / Max, Disney+, Peacock, Paramount+, Apple TV+, Crunchyroll) through the shared `scripts/providers-lib.js` vocabulary. That module is the ONLY definition of which services exist and how their TMDB plan and channel variants collapse to a brand: `build-data.js` normalizes with it, `render-show-page.js` renders the static pages from it, and `index.html` loads it before `app.js` so the browser displays from the same list. The app used to carry its own copy. Result tiles carry **one** chip (the first mainstream service) next to the shape badge; the show modal lists every one of them as a link, under a note saying the link runs a search rather than promising the title is playable at that URL. The note agrees with the count - "opens a search on **that** service" for one chip, "**each** service" for several - and one is the common case, not the edge one. There is no provider filter. |
| Hidden gems              | A "💎 Hidden gems" quick-filter chip surfaces highly rated but under-watched shows: episode-weighted average episode rating ≥ 8.5 and under 500 IMDb votes per rated episode. Composes with every other filter, shows as a removable chip in the active-filter bar, and serializes to the hash (`gems=on`). |
| Min seasons filter       | A "Min seasons" numeric input in the advanced "More filters" drawer, mirroring "Min episodes" exactly (live re-filtering, removable active-filter chip, `minSeasons=` hash param, cleared by "Clear filters"). It exists because a trajectory shape like "rising" is satisfied by any two-season show whose second season simply beat its first, which is close to a coin flip; requiring 3+ seasons keeps the shape chips meaning what they claim. |
| Surprise me / Popular pick | Two toolbar buttons for discovery. "🎲 Surprise me" opens a random show from the current filtered results; "🔥 Popular pick" opens a random show from the 50 most-voted of those results. Both flash "No shows match" in the button itself when the filters match nothing (they used to do nothing at all, which reads as a broken button), and neither changes the URL. |
| Search matching          | The search box matches a show's title or its IMDb series ID (`tt…`) only, never episode names. Matching is **diacritic-folded on both sides**, so "Pokemon" finds "Pokémon", "Shogun" finds "Shōgun" and "Elite" finds "Élite" (each of those used to return nothing). Suggestions rank title-prefix hits first, then title substrings, then ID hits, and append typo-tolerant "Did you mean?" results under their own subheader; the matched fragment is highlighted in the real title through an offset map, since folding can change length. The ranking reads a title index built once per catalogue (the strict half on the first keystroke, the typo-tolerant half on the first query of 4+ characters), not a pass over every title per keystroke. |
| Compare shows            | "+ Add to compare" on each show, then a floating button opens an overlay chart of season-trajectories for up to 5 series (persisted in localStorage). When the compared shows differ in length, a **Fit to each run** toggle redraws every show across the full width (axis: Start / 25% / Halfway / 75% / End) so a 2-season show is not squashed into the first few percent by a 37-season one; the default stays absolute season numbers. The overlay's action row carries **Copy compare link** (a `#compare=<ids>` permalink that reopens the same comparison for anyone who follows it; unknown ids in a shared link are skipped rather than throwing). A comparison that arrives in a link is READ-ONLY against storage: the overlay shows it, says so, and names how many shows your own saved comparison still holds, and nothing you do to the shared set (removing a show, adding one, Clear all) is written down. Your own set comes back on the next reload without the link, and "Keep this comparison" is the one action that adopts the shared set as yours, **Share chart image**, **Export to Kometa**, and "Clear all". |
| Export a comparison to Kometa | "Export to Kometa" in the compare overlay downloads a single collection YAML (`rising-shows-compare.yml`) for the 2-5 shows currently compared, built client-side by `scripts/integrations-lib.js` in the same field structure as the pre-built `exports/kometa/<shape>.yml` files. The collection name is generated from the compared titles. Shows with neither a TMDB nor a TVDB id are skipped rather than emitting a null entry. Hidden below 2 compared shows. |
| Season overlay           | In the show modal, all seasons drawn together on one chart with a legend; clicking a legend entry (the swatch or the S-number) hides/restores that season's line. Past 6 seasons the chart opens on a readable shortlist - first, best, worst and latest - with a "Show all N seasons" toggle beside the legend, because 37 lines (The Simpsons) or 77 (Formula 1) is decoration rather than a chart. A caption states what a line is. |
| Best / worst / most-rated badges | Inline markers on the highest- and lowest-rated season of a show, and on the highest-, lowest- and most-rated episode inside a season. Best and worst are skipped when there is nothing to compare (a single season, a single episode) or when everything ties, because a badge that names the same entry best and worst says nothing. Most rated is popularity rather than quality, so it is an independent badge and often lands on the best season or episode as well. Ties keep the earlier season or episode. A season's rating count is the sum of its episodes' votes, folded when the modal opens (the index carries only `minVotes`, the season's floor, not a total), so a show whose detail fetch failed keeps its best/worst badges - those come from index-backed averages - and simply shows no most-rated one. Both levels go through one helper, `pickHighlights`. |
| Clickable shape pills    | The shape pills inside the show modal's season rows and the season detail modal are real buttons (Tab-reachable, Enter/Space activatable), not inert text. Pills whose season-level confidence is under 0.35 (the same floor `export-integrations.js` and the Kometa builder default to) render dimmed and dashed, with a "Low confidence (0.23): ..." tooltip, so a "Big finale" won on a 0.1-point margin does not read like a certainty. Activating one closes the modals and filters the grid to that shape. It also **clears the search box**, because you only ever reach a pill by looking up one specific show and leaving the query in place would AND it with the new shape and hand back that same show. This is a deliberate divergence from the toolbar shape chips, which do preserve the search term: a toolbar chip is a filter you are composing, a pill is a jump-to-similar action. |
| Season overview          | The season detail modal shows that season's own TMDB plot summary (from the daily `enrich-tmdb.js` cache, with the tracked `data/season-overviews.json` snapshot filling gaps; merged into `data.json` at build time), falling back to the show-level overview when the season has none. |
| Cast strip               | The show modal shows a top-billed cast strip, populated from the show's `data/detail/<seriesId>.json` (split-data merges each show's slice of `data/show-modal-extras.json` - cast, per-season overviews, per-episode IMDb IDs / runtimes / titles - into its detail file, so one small fetch on modal open carries everything); the section stays hidden for series with no cast data. |
| Watched tracking         | Per-season watched toggle inside the show modal; persists in localStorage; the show modal shows a per-show watched count. |
| Cross-device sync        | For signed-in users, watched state and the compare set mirror to Firestore through `sync-system/` (namespace `risingSeasonsApp`, legacy `rising-seasons:*` keys kept on purpose so pre-rebrand data carries over). A change made on another device re-loads both sets, re-renders the grid and updates the compare counter, debounced 750 ms. Signed-out users stay fully functional on localStorage alone. |
| Sensitive posters        | Posters for titles carrying the IMDb "Adult" genre render blurred, with a light overlay: a small eye-off badge flags the content in the top-left corner and a prominent centered "Tap to reveal" pill is the action (badge-only on small thumbnails). The blur is deliberately the only obstruction, so the blurred artwork and the always-visible title still give context. Clicking reveals that one poster without opening its modal; the reveal is per-poster and per-session (re-blurs on reload). Applies to every surface: Finder cards and list rows, both the show and season detail modals, related-show rows, and search-suggestion thumbnails. Adult titles are detected by genre on any season; lightweight surfaces (suggestions) fall back to a precomputed adult-series-ID set. Fallback poster tiles (no TMDB image, just the title) are left legible since they show no art. |
| Above-IMDb badge         | Marks seasons whose average episode rating beats the show's overall IMDb score, **only for shows with at least 1,000 IMDb votes** (`ABOVE_IMDB_MIN_VOTES`): below that a handful of fans rating every episode 10.0 produces the badge trivially, which is a claim the data cannot support. The show-level pill in the modal reads the same precomputed `aboveImdb` list the grid does, so the two surfaces cannot disagree. |
| One average, everywhere  | "Avg episode" is the episode-weighted mean over every rated episode (`sum(ratings) / count`), rounded to 2 dp, on the card, in the list row, in the modal, in the share card and on the share image, and the same fold decides the Above-IMDb verdict everywhere (all surfaces read one precomputed list). The static pages print that same fold at 1 dp in three places: the hero's "Episode average" stat (with its signed delta against the IMDb rating directly above it), `og:image:alt` and `twitter:data2`. The hero row asserts the "beats IMDb" mark on exactly the app's terms (`renderEpisodeAverageRow` mirrors `aboveImdbBadge`: the average must beat the series rating AND the show must clear `ABOVE_IMDB_MIN_VOTES`), so a thinly voted show never gets the arrow on either surface; every other delta prints muted, with no claim. Verified over the whole catalogue: 32,325 pages print it and every one agrees with the app. That needed the arithmetic to be order-independent as well as identical, since ratings carry one decimal and a show whose mean lands exactly on a .005 boundary (The Boys, 327.4 across 40 episodes) rounds either way depending on how the sum was accumulated; all three folds go through integer tenths. The modal used to compute an unweighted mean of the per-season averages instead, which differed at 1 dp for 2,784 multi-season shows (Master of None: 7.97 on its card, 7.6 in its modal) and flipped the Above-IMDb verdict for 162 of them. |
| Degraded detail          | The per-show detail fetch can fail (offline, a 404, a half-deployed build). The modal then keeps every index-level number - season count, rated episodes, averages, shapes, providers, links - says in plain language that the episode-by-episode data could not be loaded, and offers a **Retry** that really refetches. It used to render "0 episodes", empty charts and a "NaN votes per episode" line with no explanation. |
| More shows like this     | The show modal lists up to 10 shows that share a genre, a compatible original language (English suggests English; other languages match within broad family groups - Romance, European, Asian, Middle Eastern), and a similar popularity (votes/episode within 10x). Ranked by **shared show-shape first**, with the gap between IMDb rating and average episode rating as the tiebreaker inside each tier, so a show that trends the same way outranks a same-genre show that merely has a closer gap. Each row names the shared shape in its meta line. Shows sharing no shape are not excluded, they fill the remaining slots up to the 10-result cap; a show carrying no shape at all falls back to the older genre/language/popularity/gap ranking. The first 4 show; an "N more" toggle expands the rest; click one to open that show. |
| "Watch on" row           | The show modal's provider chips ARE the links: one per mainstream service, each into that streamer's own search for the title, under a "Watch on" label and a plain-language note that a link opens a search rather than promising the title is playable. This replaced a stack of up to five separate "Watch on X" buttons that duplicated the badge row and pushed the show's own content below two screens on a phone. Hidden when no known provider matches. |
| Permalink + outbound links | The show modal links to that show's static SEO page ("Permalink", `/apps/rising-shows/shows/<slug>-<seriesId>/`), to IMDb, and to TVDB when a TVDB ID is known. The Permalink shows only for the curated top 2,000 shows, the ones with a page (`page: true` on their `shows-index.json` row); every other show URL answers 410, so the button is hidden and Share card shares the app deep link (`#show=<id>`) instead. The season modal links to the season on IMDb and to the season (or the series, as a fallback) on TVDB. |
| Modal action row         | Each modal has **one** action row, in the heading beside the poster, split by verb: line one is what the modal *does* (the primary in indigo - "+ Add to compare" on the show modal, "Mark as watched" on the season modal - then Share card and Share chart image), line two is where it *goes* (Permalink, then the outbound links). Buttons are the site's standard 40 px control, filled one surface step above the panel with a hairline border and a lighter top edge, at least 44 px tall on a phone. **IMDb and TVDB are compact chips, not buttons**: pill-shaped and smaller, each in its source's brand colour (IMDb gold, TVDB green), so they read as references rather than a fifth and sixth equal choice. That is why the primary action is indigo and not gold - `--accent` *is* IMDb's yellow, and one colour cannot mean both "the action here" and "IMDb"; FINDINGS.md has the audit of which hue was still free. A chip shows only the site name, so what it points at ("Season 1 on IMDb", "This series on TVDB") is its accessible name and tooltip, always containing the visible word. Every rule is scoped to `.modal-primary-actions` / `.outbound-tag`, never to the shared `.btn` primitives. Between 2026-08-23 and 2026-09-07 the utilities lived in a separate row after the content instead, which put them ~1,900 px down a scrolling panel on desktop and at the very bottom of a ~2,500 px sheet on a phone; see FINDINGS.md for that and for the design rationale. |
| Copy link                | A "Copy link" button in the active-filter bar copies the current filtered-view URL to the clipboard whenever any filter is active. |
| Share card               | A "Share card" button in both the show modal and the season detail modal copies a shareable text summary (title, shapes, ratings) to the clipboard. |
| Share chart image        | A "Share chart image" button next to "Share card" in the show modal, and in the compare overlay, composites the on-screen SVG curve plus the title, dominant shape and key stats onto an offscreen canvas and hands back a PNG (1200px wide). It **copies the image to the clipboard** so you can paste it straight into a message, the way "Share card" beside it copies text; where an image clipboard write is not available (iOS Safari, no secure context, an unfocused document) it falls back to the native share sheet, and to a plain download only if neither works. The button says which one happened - "Copied!", "Shared!" or "Downloaded!" - the way the existing copy buttons flash "Copied!". Everything is same-origin so the canvas is never tainted. The show-modal button is hidden for single-season shows, the same gate the overlay chart itself uses; the compare variant captures every legend entry in the colors `renderCompareLegend` assigned. |
| What's new               | A "What's new" chip in the footer opens a changelog modal (built from `changelog.json`) summarizing the latest daily data refresh: totals, shape shifts, shows added/dropped, notable rating swings, and data freshness. |
| Keyboard shortcuts       | `/` focuses the search box, `?` toggles a shortcuts popover (also opened by the `?` button in the toolbar), and `Esc` steps back one level: it dismisses the popover, the changelog or the compare overlay, and inside the show/season modals it does exactly what the header's back arrow does, returning to the view you drilled in from and only closing when there is nowhere left to step back to (the x button and a backdrop click still leave outright). With a modal's ratings curve focused, `←` / `→` step through its episodes. |
| Scroll restoration       | Reloading or returning to the grid restores the previous scroll position (saved per tab in sessionStorage) once the grid has rendered; deep links to a modal or a real anchor win over the saved offset. |

## Static show pages (SEO)

`scripts/build-show-pages.js` (run via `npm run build:rising-shows:pages`, and on
every Netlify deploy through `npm run build:site`) renders one static HTML page per
curated series (the top 2,000 by IMDb votes) under `apps/rising-shows/shows/` plus an
A-Z index, 14 hub pages (13 per-shape plus one gap-ranked "Outshines its reputation"
hub), and `sitemap-shows.xml`.
These are gitignored build artifacts, derived from `data.json` (which the build downloads from the `rising-shows-data` release first).

`sitemap-shows.xml` lists exactly the shows that have a page: the top 2,000
series by IMDb vote count (`SHOW_PAGE_LIMIT` in `scripts/show-pages.js`, selected by
`selectShowPageIds`), plus the A-Z index, its 83 paginated per-letter pages
(`/shows/letter/<x>/<n>/`, 500 rows each) and the 14 hubs: 2,098 URLs in total.

**The long tail has no page and answers 410 Gone (since 2026-10).** The 2026-05
full-catalogue launch put ~34k templated pages in front of Google, which crawled
them and then declined to index nearly all of them (GSC "Crawled - currently not
indexed" ~60k by 2026-08, 61k by 2026-10), with the site's search traffic
collapsing overnight on 2026-05-29 under the sitewide quality drag: impressions
fell from 3,350 to 331 a day and average position from 17 to 57, and 28-day
clicks went from 264 to single digits by July. A curated sitemap did not shrink
that backlog, and two months of `noindex, follow` on the tail (2026-08 to 2026-10)
got about 3% of it reprocessed. So the builder now writes only the curated pages,
and an UNFORCED `netlify.toml` rule answers every other
`/apps/rising-shows/shows/*` path with 410 and the body of `show-gone.html`
(unforced means it only fires where no file exists, so built pages, the A-Z index
and the hubs are untouched). That body forwards a person to the same show in the
app (`/apps/rising-shows/#show=<id>`, the id read off the URL's `tt<digits>`
suffix): tail pages were still getting about as many real visitors as curated
ones (GA4, 30 days to 2026-10-05: 71 views from 60 non-China users), mostly with
no referrer. Every show stays on its A-Z letter page; a show without a page links
to its app deep link (`showHref` in `slugify.js`), hub rows do the same and the
hub `ItemList` JSON-LD omits it, and "Shows like this" cards only recommend shows
that have a page. The set moves a little with each daily refresh as vote counts
shift around the 2,000th place: a show that drops out answers 410 from the next
deploy, one that climbs in gets its page back.

**Season analysis (since 2026-11-28).** Each show page opens with "Season by
season" (two or more analysable seasons: a season-average chart, best and
weakest season, the biggest change, first to last season against comparable
shows, consistency, standout episodes by number) or "How the season plays out"
(one season: early against late thirds, the finale, consistency).
`scripts/season-analysis.js` computes it from the episode ratings, with the
guards listed in `FINDINGS.md` ("Season analysis"); `scripts/render-analysis.js`
renders it and the hubs' per-row season line. "Shows like this" takes the same
shape (or, with no dominant shape, shared genres) and the closest in votes, and
A-Z pages link every page of their letter.

**TEMPORARY legacy sitemap (since 2026-11-28).** The same build also writes
`sitemap-legacy.xml` (`scripts/render-legacy-sitemap.js`). It lists the old
`/apps/rising-seasons/shows/` URL of each show that still has a page, on each
host (apex, `www`) where Search Console showed it (`scripts/legacy-show-urls.json`,
the 2,107 such URLs whose show had a page on 2026-11-28),
so Google recrawls them and follows the 301. `lastmod` is 2026-07-04, the
rename; on 2026-11-28 it held 1,810 URLs.
- Shows without a page are never listed, and neither are old URLs Google
  never showed.
- Ids that are a multiple of 7 are held out as a control group (297 URLs).
- A renamed curated show is listed only when `netlify.toml` has a 301 from its
  old slug. The build warns when one is missing.

It is gitignored and published, never named by `sitemap.xml` or robots.txt,
and submitted by hand in Search Console. `FINDINGS.md` ("Legacy sitemap")
has the evidence, the measurement plan and the removal rules, and
`SEO-RECOVERY-SAMPLES.md` has the fixed samples.

**Renamed shows keep their old URL.** When a curated show's title changes, so
does its slug, and the old URL would fall through to the 410. `netlify.toml`
carries an unforced 301 per known old slug, on both prefixes, ahead of the 410
rule. There are three today: Mayfair Witches, Berlin and Kitchen Nightmares.

After the page builders run,
`scripts/stamp-sitemap-index.mjs` (repo root) re-derives the root `sitemap.xml`
index's `<lastmod>` entries from the sub-sitemaps and stamps `sitemap-pages.xml`
from git history. `sitemap-shows.xml` itself carries NO `<lastmod>`: the only
date the builder has is the daily build time, which is not a content date, so
the index entry for it carries none either.

Each page (`scripts/render-show-page.js`) emits:

- `BreadcrumbList` and `TVSeries` JSON-LD, plus one `TVSeason` block per season with
  `aggregateRating` (rating value + vote count), `partOfSeries`, and a `#season-N` URL,
  so search engines can surface per-season rating data.
- A season jump nav (`S1 S2 S3 …`) on shows with 4 or more seasons, linking to each
  `#season-N` anchor.
- Open Graph and Twitter card meta, including `og:image:alt` and `twitter:label`/`data`
  pairs that carry the dominant shape and average episode rating into link previews.
- A dismissible sticky banner CTA pinned to the bottom of the page (title + dominant-shape
  badge + "Explore by shape in the app"), linking into the shape-filtered explorer view
  (`/apps/rising-shows/#shape=<slug>`).

**Shape hubs.** `scripts/render-shape-hub.js` renders one topic landing page per shape at
`apps/rising-shows/shows/shape/<slug>/` (13 of them: `rising`, `consistent`, `slow-burn`,
`big-finale`, `rebound`, `front-loaded`, `declining`, `bad-finale`, `rollercoaster`,
`mid-peak`, `u-shaped`, `saved-best-for-last`, `shape-drift`). A show appears on exactly
one hub, the one matching its **dominant shape**: the shape the show FITS BEST across its
whole run, computed by `computeDominantShape` in `render-show-page.js`, which delegates to
finder-lib's `deriveShowShapes` (the shape set) and `orderShapesByConfidence` (which of them
leads) - the same derivation the browser Finder runs, so a page's badge and the app's shape
chips cannot disagree. Ranked by IMDb vote count and capped at the top 100; the
`CollectionPage` JSON-LD `ItemList` carries the first 25.

Until 2026-08-08 the dominant shape was instead the first shape tag of the show's single
highest-rated season, which describes the EPISODES inside that one season rather than the
show's trajectory. The two answered different questions and disagreed for 83.5% of the
catalogue (6,497 of the 7,780 shows where both produced a label): Game of Thrones read
"slow burn" on its page and "front-loaded, bad-finale, shape-drift" in the app, Stranger
Things read "big finale" against the app's "bad-finale". Because the same function decides
hub membership, `/shows/shape/big-finale/` was listing 1,915 of 5,411 shows that the app's
own big-finale filter would reject. Expect some hubs to be smaller than before (rebound
and rollercoaster especially): they are no longer padded with shows whose best season
merely happened to have that internal shape.

Until 2026-09-11 the dominant shape was then `shapes[0]`, the first tag `detectShapes`
emitted. That order is fixed by how the classifier is written, not by fit, so a show was
filed under whichever of its shapes the code happened to test first: 874 of the 1,535
multi-shape shows (57%) were badged with something other than their strongest-margin shape,
and 72% of trajectory badges scored below the app's own `LOW_CONFIDENCE_BELOW`. Game of
Thrones scores `bad-finale` 1.00 and `front-loaded` 0.18 and was badged Front-loaded, which
also kept it off `/shows/shape/bad-finale/` ("TV Shows With a Bad Final Season") entirely.
The shapes are now ordered by the `shapeConfidence` the season pills have always used, so
every shape can be dominant and each hub holds the shows that genuinely fit it. See
FINDINGS.md, "The dominant shape was emission order, not fit".
Each hub cross-links the others, the A-Z index, and the shape-filtered explorer view
(`/apps/rising-shows/#shape=<slug>`). The per-season shape badges on show pages and the
"See all X shows" link under the recommendations point at these hubs, the A-Z index carries
a "Browse by shape" strip, and all hub URLs are listed in `sitemap-shows.xml`.

Static pages print the same 9 mainstream streaming brands the app does, through
the shared `scripts/providers-lib.js` normalizer: they used to print TMDB's raw
237-string vocabulary, including three spellings of BritBox and a
`"Britbox Apple TV Channel "` with a trailing space. The A-Z index buckets a
title by its first letter with Latin diacritics folded, so "Çilgin Dersane"
files under C rather than "#" (non-Latin scripts stay in "#"; the displayed
title is never folded).

**Gap hub ("Outshines its reputation").** A 14th hub at
`apps/rising-shows/shows/shape/outshines-reputation/`, built by the same
`renderHubPage` shell so it is structurally identical to the shape hubs, but selected and
ranked by **gap** (`avgEpisode - showRating`) rather than by shape membership:
the 100 biggest gaps, floored at 15,000 IMDb votes (`GAP_MIN_VOTES`, defined in
`scripts/finder-lib.js` and re-exported here so the in-app preset that ranks the
same metric uses the same number). The floor exists
because an unfloored gap sort is owned by brigaded titles - the top result was a 451-vote
show averaging 9.9 per episode against a 1.3 series rating - and 15,000 is where the
existing `SITEMAP_LIMIT` curation already cuts off, so nearly every linked page is itself
indexable. A second, symmetric floor (`GAP_MIN_EPISODE_VOTES`, also 15,000) applies to
the show's TOTAL episode votes, because the gap subtracts two ratings and only one of them
was guarded: the old number one, Kaamraj, set a 7.1 episode average on 358 episode votes
against an IMDb 3.6 from 19,239 series votes. With both floors, 36 of the 100 rows change
and the gap range tightens from 3.5-0.8 to 2.7-0.6. Both floors are stated in the page's
own lede. This gives the gap metric, the
app's most distinctive signal, a durable indexable URL; previously it was reachable only
through the in-app Hidden gems chip or the "Outshines its reputation" mood preset. Each
row's stats cell prints the gap itself (`avg episode 8.6 · IMDb 7.9 · +0.7 above IMDb`).

**Sensitive (adult) posters.** Pages for titles carrying the IMDb "Adult" genre blur
the hero poster (and any adult related-show thumbnail) behind a CSS-only click-to-reveal
overlay - a hidden checkbox toggled by the overlay label, since these static pages ship
no app JS. Because a link/search preview image can't be blurred, the `og:image`,
`twitter:image`, and the `TVSeries` JSON-LD `image` are swapped for the neutral site card
(`/images/og-card.png`, 1200x630) for adult titles, so no explicit art leaks into social
or search results.

## One-time setup

To just run the app locally, skip the build entirely and download the
current dataset from the release:

```sh
npm run fetch:rising-shows-data
```

To rebuild the dataset from scratch instead:

1. Download the three dataset files from <https://datasets.imdbws.com/> into `apps/rising-shows/data/`:

   ```sh
   cd apps/rising-shows/data
   curl -O https://datasets.imdbws.com/title.basics.tsv.gz
   curl -O https://datasets.imdbws.com/title.episode.tsv.gz
   curl -O https://datasets.imdbws.com/title.ratings.tsv.gz
   ```

   ~250 MB compressed. The TSVs are git-ignored.

2. From the repo root:

   ```sh
   npm run build:rising-shows
   ```

   ~20 seconds. Writes `apps/rising-shows/data.json` (also git-ignored - it's a build artifact). IMDb republishes the dumps daily, so re-running picks up new ratings.

## Optional: TMDB enrichment

The app uses TMDB for posters, show and per-season plot summaries, original language, and US streaming providers. All of it is optional: `data.json` is valid without any of it.

1. Sign up at <https://www.themoviedb.org/signup>.
2. Generate a v4 read access token at <https://www.themoviedb.org/settings/api>.
3. Run the three enrichment scripts in order, then rebuild so `data.json` picks up the caches:

   ```sh
   # Posters + overviews + original_language (one /find call per series).
   TMDB_TOKEN=eyJh...your_token... npm run enrich:rising-shows

   # US watch providers (one /tv/{id}/watch/providers call per series).
   TMDB_TOKEN=eyJh...your_token... npm run enrich:rising-shows:providers

   # Per-season plot summaries (one /tv/{id}/season/{n} call per season).
   # Reads data.json + tmdb-cache.json, so run it after a first build; it
   # writes data/season-overviews.json rather than touching the shared cache.
   TMDB_TOKEN=eyJh...your_token... node apps/rising-shows/scripts/fetch-season-overviews.js

   # Merge all of it into data.json.
   npm run build:rising-shows
   ```

   All three scripts are incremental: they skip entries that already have the data they fetch, so re-runs only hit TMDB for new or previously-failed series (and seasons). First-run cost is ~15-20 minutes for posters and another ~25-30 for providers (both throttled to ~6 req/s); the season pass walks every season instead of every series, so it is the longest of the three.

The app degrades gracefully without each layer:
- No posters → cards show a gradient placeholder.
- No language → language filter chips just don't render.
- No providers → the tile chip and the show modal's "Watch on" row don't render.
- No season overviews → the season modal falls back to the show-level overview.

## Build tunables

Pass via env vars to `build-data.js`:

| Var            | Default | Meaning                                          |
| -------------- | ------- | ------------------------------------------------ |
| `MIN_EPISODES` | `3`     | Skip seasons with fewer rated episodes           |
| `MIN_VOTES`    | `5`     | Every episode must have at least this many votes |

The default vote floor is deliberately low - IMDb's per-episode vote counts can be tiny for older shows, foreign series, reality TV, and short-run formats, and a high floor at build time wipes them out. The browser UI exposes its own minimum-votes filter and a popularity-sorted view, so building wide and filtering narrow in the UI is the easy path.

### Rating sorts and the vote floor

Building wide has one consequence the UI has to answer for: with a 5-vote
per-episode floor, "Avg episode rating" and "Show rating" descending used to
open on 7-vote titles at 10.00 (121 seasons in the index sit at avg >= 9.9, and
every one of them is under 80 votes).

So the two rating sorts carry their own floor, defined once in
`scripts/finder-lib.js` and used by the Finder and by the Kometa preset export
through `filterAndSortRows`:

| Constant | Value | Rule |
| --- | --- | --- |
| `RATING_SORT_KEYS` | `avgEpisode`, `showRating` | the sorts the floor applies to |
| `RATING_SORT_VOTE_FLOOR` | `1000` | with the votes filter at "Any", shows under this many IMDb votes rank **after** every show at or above it, in both directions |
| `ABOVE_IMDB_MIN_VOTES` | `1000` | the "Above IMDb" badge is not asserted below this |
| `GAP_MIN_VOTES` | `15000` | the gap floor, shared by the static gap hub and the two rating/gap-ranked mood presets |
| `GAP_MIN_EPISODE_VOTES` | `15000` | the symmetric floor on a show's TOTAL episode votes; build-side only, see below |

The floor ranks, it never filters: the result count is unchanged and the
thinly voted shows are still there, further down. Setting any votes filter
hands ranking back to the raw rating (`ratingSortFloorActive` returns false),
and while the floor is doing something the active-filter bar carries a
"Ranking: 1,000+ votes first" note explaining it.

That hand-back is the trap the mood presets fell into, because a preset sets a
votes filter on the visitor's behalf: a preset that sorts by a rating must
floor **above** 1,000, or it switches the ranking floor off and replaces it
with a filter that admits everything the ranking floor was banking. See the
Mood presets row above.

`GAP_MIN_VOTES` and `GAP_MIN_EPISODE_VOTES` live in `finder-lib.js` too, so the
"Outshines its reputation" preset and the static gap hub rank the same metric
behind the same numbers. Only the hub can apply `GAP_MIN_EPISODE_VOTES`: it
reads `data.json`, which still carries per-episode votes, while the browser's
boot payload carries no episode-vote total (`meanSeasonVotes` is the mean of
each season's LOWEST episode vote count, not a sum). See FINDINGS.

## Viewing locally

Serve the directory rather than opening `file://`. Two independent reasons now:
the page loads `shows-index.json` via `fetch`, and `js/app.js` is a `type="module"`
script, which the browser refuses to execute from a `file://` origin. The
module failure is the quieter of the two, since the page still renders its
shell and simply never becomes interactive.

```sh
cd apps/rising-shows
python3 -m http.server 8000
# open http://localhost:8000
```

The browser URL preserves your shape/genre/sort/search selection - paste a link to share a specific view.

## Tests

```sh
npm run test:rising-shows        # this app only
npm test                         # the whole repo, run this before any commit

# The DATA, not the code. Needs a built data.json on disk, so it only means
# something after a build or a `npm run fetch:rising-shows-data`.
node --max-old-space-size=4096 apps/rising-shows/scripts/validate-dataset.js
```

Everything runs under `node --test`: no browser, no server, no fixtures on disk
outside `os.tmpdir()`.

Note what that implies, because it is the reason `validate-dataset.js` exists:
every test builds its own fixture, so the 66,000-record file the site actually
serves is covered by none of them. The refresh workflow is the only place the
real dataset exists (it is gitignored and lives on a GitHub release), so the
validator runs there and gates the release upload. See FINDINGS, "The shipped
dataset is checked now".

| File | What it covers |
| --- | --- |
| `tests/match.test.js` | the eleven shape detectors and `findMatches` (the vote/episode floors, the projection, `seasonYear`), plus the in-progress rule: an unfinished season never gets a finale-dependent shape, a finished short season still does; and rating coverage: `seasonCoverage`, `listedEpisodes`, a sparse season left unshaped and skipped by the drift / saved-best tags |
| `tests/finder-lib.test.js` | `buildShowAgg` (both the full-record and the split-record input shapes), hash parsing, the filter predicates, and the sort comparator; the rating-coverage helpers `episodeGapIndexes`, `sparkSeriesFromRatings` and `ratedOfListedLabel` |
| `tests/build-data.test.js` | the IMDb pipeline end to end: rating aggregation, the vote/episode floors, unrated episodes, `\N` season and episode numbers, `seasonYear` / `avgRuntime`, the genre and language tallies, provider normalisation, the modal side-file split, and rating coverage end to end (a General Hospital-shaped season: every rated episode shipped, the listed count, `sparse`, no shapes, an unnumbered rated episode joining no season) |
| `tests/split-data.test.js` | the payload split: that the emitted `data-index.json` aggregates identically to the unsplit `data.json` through the real `buildShowAgg`, that index + detail rehydrates losslessly, the `aboveImdb` rules, the still-airing flag reaching the show index on the right season only, and the `<head>` preload matching the URL `load()` fetches in the mode it fetches it |
| `tests/shows-index-parity.test.js` | that `shows-index.json` equals the pre-split boot fold field-for-field, over a synthetic catalogue (always) and the real one (when the release data is present): the aggregate, the season averages, the sparkline ratings, and the four answers that used to be scanned out of season records at boot (above-IMDb, provider chip, adult flag, best/worst season). Then the observable answers: the whole Finder pipeline (`filterAndSortRows`) over 78 filter / sort / search states including 40 seeded-random combinations, `computeShowRelated` over a 400-show spread, the suggestion index over the whole catalogue, and that the show index flags exactly the still-airing seasons the season file does |
| `tests/finder-spark.test.js` | the Finder card/row sparkline end to end: boot rows built by the real `buildShowsIndex`, drawn by `app.js`'s own `drawFinderSpark`, plotted points counted. One-season shows draw one point per rated episode (not the fallback dot), multi-season shows one per season, a one-episode show keeps the dot, and a one-season show whose episode numbers skip (`epGaps`) breaks its line with one dashed bridge per skip; over the real catalogue too when present |
| `tests/app-harness.js` | not a suite: loads `js/app.js` into a stubbed vm context and exports its test helpers, shared by `app-features.test.js` and the parity suite |
| `tests/build-changelog.test.js` | `diffDatasets` / `appendEntry`, plus the CLI's missing-baseline guard |
| `tests/integrations-lib.test.js` | Kometa collection + overlay YAML, MDBList id lists, and the compare-export naming |
| `tests/render-show-page.test.js`, `render-shape-hub.test.js`, `render-curve.test.js`, `render-sitemap.test.js`, `slugify.test.js` | the static page builders, their JSON-LD, and slug/permalink stability; the rated-of-listed label, the unrated-run table rows and the sparse-season note |
| `tests/curve-parity.test.js` | that `drawCurve` and `render-curve.js` plot the same line, area and dashed gap bridges for the same season |
| `tests/app-features.test.js` | browser helpers reached through a `node:vm` sandbox (see below): the canonical weighted `avgEpisode`, diacritic folding, the related-show gates and ranking, the NaN guards, the scroll/watched/compare stores, the index schema guard, the episode-count fallback, the shape-confidence read, the still-airing season and its label, the rated-of-listed labels, unrated runs and gap-aware curve paths, and the search suggestions: the Sorensen-Dice picks, strict ranking and ties, no row walk per keystroke, and a reloaded catalogue never searched through the old index |
| `tests/finder-moods.test.js` | the six shipped mood presets, reached through the vm harness rather than transcribed: that every one carries a vote floor, that a rating-sorted preset floors above the ranking floor it switches off, that the gap preset uses the gap hub's own constant, and that each preset's real first page is POPULATED and clears its own floors. Skips with a named reason when the release data is absent |
| `tests/build-show-pages.test.js` | the static-page build end to end (`main({ root, showPageLimit })`) against a fixture catalogue in a temp dir: curated shows get a page and the tail none, the A-Z lists every show, hubs and sitemap are written (the tail never in it), a rebuild drops a page that left the curated set, `--only` writes one byte-identical page and nothing else, and a missing or shapeless `data.json` fails loudly |
| `tests/script-args.test.js` | that `split-data.js`, `export-integrations.js` and `build-show-pages.js` print usage and write nothing for `--help` / an unknown flag, and still run normally with no arguments |
| `tests/classic-script-globals.test.js` | executes the three classic libraries index.html loads (match, finder-lib, providers-lib) in one shared context and checks each namespace reaches `window`. The name-clash check for every published page, this one included, is `tests/static/classic-script-scope.test.mjs` (see FINDINGS) |
| `tests/fetch-data.test.js` | the build-time dataset download: the committed `data-release.json` pin, release-stamped asset names, SHA-256 verification of both files before either reaches disk, and a half-present pair treated as absent |
| `tests/modal-actions.test.js` | the modal action row: where the share / permalink / IMDb / TVDB controls live in the markup, and that the CSS hierarchy rules are scoped to the class that actually wraps them |
| `tests/providers-lib.test.js` | the shared streaming vocabulary: plan and channel variants collapse to a brand, the mainstream set, and that index.html loads it before app.js |
| `tests/validate-dataset.test.js` | the shipped-dataset validator itself: one deliberately wrong dataset per check, plus a healthy control |

`build-data.js` and `split-data.js` hardcode their input and output paths off
`__dirname` and take no overrides, so their tests copy the real script into a
throwaway app tree under `os.tmpdir()` and run it there against tiny TSV / JSON
fixtures. The bytes under test are the production bytes; only the tree around
them is a fixture, and the app's real `data.json` is never read or written.

Browser-level regressions live in `e2e/audit-2026-08.mjs`, run by
`node tests/browser/run.mjs` (`npm run test:browser`) like the trip-planner and
fpl-planner suites: a throttled boot that types during the load, the rating-sort
floor, the pager focus ring, a malformed index, Esc nesting, a 404 detail file,
hash trimming, the phone close button's MEASURED box (it is sticky, so it is a
flex item of the scrolling panel and its height is only a basis), seeded axe
scans (finder, show modal, season modal, Kometa builder at 1280 and 390) and a
built SEO page smoke. Every check needs the
gitignored dataset; without it the suite records skips naming the fetch command.

`app-features.test.js` loads `js/app.js` into a `node:vm` context with stubbed
browser globals (DOM, `localStorage`, `sessionStorage`, `location`, `fetch`) and
drives whatever `window._rsTestExports` exposes at the bottom of `app.js`.
Helpers that are not on that list are not reachable from Node, so anything that
needs coverage has to be exported there first. One gotcha: objects and arrays
built INSIDE the vm carry that realm's prototypes, so `assert.deepEqual` (strict)
fails against a test-realm literal even when the contents match. Compare their
contents (`ids.join(',')`, field by field) instead.

## Plex + Kometa + MDBList integrations

All three build scripts (`split-data.js`, `export-integrations.js`,
`build-show-pages.js`) print usage and exit for `--help`/`-h`, and refuse an
unknown argument with exit code 2, before touching anything. They take no
options; `export-integrations.js` is tuned by `RS_CONFIDENCE_FLOOR` /
`RS_MIN_SERIES` environment variables.

Rising Shows ships static Kometa collection YAMLs, season-poster overlay YAMLs, and flat MDBList ID lists under `exports/` - regenerated by `npm run export:rising-shows` and consumable directly from raw GitHub URLs without cloning. There is also a browser builder UI at `/apps/rising-shows/kometa/` and a `scripts/watch-next.js` CLI that queries a live Plex server.

See [`INTEGRATIONS.md`](INTEGRATIONS.md) for end-to-end setup, troubleshooting, and the customization seams.
