# Rising Shows - engineering findings

A living document: best current understanding, not a diary. See the
repo-root `CLAUDE.md` for the convention.

## A test in another app stopped the refresh, and nothing could restart it (2026-11-07)

The refresh went red on 7 and 8 November with nothing wrong in this app. One
cause, two symptoms, and a second defect that made it permanent:

- **7 November (run 42373355453, 32 minutes).** Everything through the upload
  passed. Bot pull request #650 then failed its required `test` check on an FPL
  Planner test, `real-deadline-gw10`, which read the machine's clock against a
  frozen payload and so broke at GW10's real deadline on 6 November 18:30 UTC
  (`apps/fpl-planner/FINDINGS.md`, ledger row 45). #649's run the afternoon
  before passed the identical test.
- **8 November (run 42482468416, 8 seconds).** The reconcile step found #650
  still open and red and stopped, as designed.
- **The wedge.** A red result was treated as final forever, but nobody pushes
  to these branches, so nothing ever re-tests them. A fix on master could not
  reach #650, and the job would have stopped every day until someone updated or
  closed it by hand. The same thing happened to #534 on 2026-09-13.

`drivePullRequest` now treats a red check as final only for the master it was
tested against. If the compare API says the head is behind, it updates the
branch and judges the new commit, with the existing cap of three updates. With
master unchanged it still stops at once, so this is not a retry of a flaky
check. It asks the compare API because `mergeable_state` reports one condition
at a time, and a pull request that is both red and out of date can read
`blocked`.

Both annotations now name the failing check and link its log. They used to say
only "did not merge (failed)", which sent the reader through three pages to
learn it was an FPL test.

**Do not close a stuck refresh pull request to clear it.** The release baseline
has already moved to that day's data, so the next build diffs against it and
that day's changelog entry is gone for good. Let it merge.

**What a stuck day costs.** Nothing is corrupted: the pin lives in the pull
request, so the site keeps its last good dataset. On 8 November the 7 November
pair on the release still matched #650's pin byte for byte (SHA-256), and the
site simply stayed on 6 November's data.

## The page build had no test, and took the coverage floor with it (2026-10-17)

The weekly coverage run failed on 2026-10-12 with Rising Shows at 86.72% of
lines against its floor of 88 (87.07% on 2026-10-17). The cause was one file:
`scripts/build-show-pages.js` at 47.7%, because its `main()` (which shows get
a page, the 410 tail, the A-Z, the hubs, the sitemap, `--only`) only ever ran
as a subprocess (the browser shards' `--only=tt0903747`, the Netlify build),
where V8 coverage cannot see it, and it grew with #582 and #609. Lowering the
floor would have hidden exactly the code those PRs changed. Now `main` takes
an injectable `root` and `showPageLimit`, and `tests/build-show-pages.test.js`
runs the whole build on a three-show fixture in a temp dir (91.6% of the file;
writing the tail's pages, or skipping the rebuild's wipe, each fails it).

## "211 episodes" was 211 of 11,232: rating coverage (2026-10-13)

Reported: General Hospital (tt0056758) showed "Season 1 · 211 episodes" and a
list jumping Ep 9, 17, 4480, 4757 ... 16004. Nothing in the pipeline was
dropping episodes. Measured against the 2026-10-13 IMDb dumps:

- IMDb lists 14,087 General Hospital episodes: 11,232 numbered under season 1
  (IMDb files the whole run as one season; the numbers run to 16,068 with
  holes), 2,855 with `\N` season and episode.
- `title.ratings.tsv` carries 213 of them. Its minimum is 5 votes across the
  whole 1.7M-row file, so "unrated" means "under 5 votes on IMDb", and our
  `MIN_VOTES=5` floor is a no-op. 211 are numbered and all ship; the 2
  unnumbered ones cannot be placed in a season.
- So 211 was every rated episode, correctly fetched. The defects were
  presentation and inference: the count said "episodes" for rated episodes,
  the list and curve drew Ep 9 → Ep 17 → Ep 4480 as neighbours, and the shape
  detectors read the 211-point sample as a season (it carried rising /
  rollercoaster-style shapes; only the in-progress rule kept the finale ones
  off).

Not a soap-only problem. Of 67,206 seasons with 3+ rated episodes, 14,297 list
episodes nobody has rated. Measured over the episodes listed up to each
season's last rated one, 3,718 seasons (2,918 of them previously shaped, 1,997
shows) are under half rated: soaps (Days of Our Lives 176/15,483, Coronation
Street 162/11,234, EastEnders 1,570/7,430), daily talk shows (The Daily Show,
Conan, The Colbert Report seasons of ~150), and short seasons of ordinary
shows where only a few episodes reached 5 votes (Top Gear S43, 4 of 18).

Decisions, and why:

- **Count up to the last rated episode for `sparse`, not the whole season.**
  Counting the whole season sparse-marks every airing season a few episodes
  in (5,886 seasons by that measure); an unrated or unaired TAIL is
  `tagInProgress`'s job. `listedEpisodes` (the label) is the whole season.
- **Threshold 0.5.** A curve missing more than half its episodes has no shape
  to describe. Below that, shapes describe which episodes 5 people rated.
- **Suppress, don't invent.** No interpolation, no regrouping of a soap into
  air-year "seasons": IMDb's season 1 stays season 1, the rated sample stays
  the rated sample, and the UI says how big the season really is.
- **Gap rows report runs BETWEEN rated episodes only.** The browser knows the
  rated numbers, not the listed ones, so it cannot say whether Ep 1-2 exist
  before a season that starts at Ep 3; the rated-of-listed count covers that.
- **Memory.** The per-season listed-number arrays cost ~220 MB RSS on the full
  dump (3.04 → 3.27 GB); peak heap 2.3 GB, inside the refresh workflow's
  4 GB `--max-old-space-size`. Build time unchanged (~29 s).
- **The Finder card spark, follow-up (PR after #601).** It draws a
  single-season show from `epRatings`, which carries no episode numbers, so it
  joined General Hospital's 211 ratings into one run. The build now ships
  `epGaps` (positions in `epRatings` where the number skips) on the slim season
  record and the show row, only when there is a skip: 3,672 shows, 9,678
  entries, about 75 KB raw on a 14 MB index. `sparkSeriesFromRatings` turns it
  back into positional numbers that skip by 2, so the spark goes through the
  same `drawCurve` `markGaps` path as the season chart instead of a second
  gap renderer. Real episode numbers were not shipped: the spark has no
  tooltips, and only WHERE it breaks matters.
- **Two surfaces the first rounds missed, found by checking production
  (2026-10-14).** (1) `build-show-pages.js` `groupBySeries` copies a FIXED list
  of season fields and dropped `listedEpisodes` and `sparse`, so every static
  page printed "11 episodes" for a Daily Show season IMDb lists 161 for, with
  no note and JSON-LD `numberOfEpisodes` 11; the renderer's own tests passed
  because they hand it seasons directly. A test now goes through
  `groupBySeries`. Any new season field the page reads has to be added there.
  (2) The show modal's "Seasons overlay" built its own paths and joined each
  season straight across its unrated runs; it now goes through `curvePaths`.
- **The share is part of the count, rounded so it cannot lie.** One formatter
  (`ratedOfListedLabel`) for every surface. Floor to a whole percent from 10%
  up (199 of 200 reads 99%, never 100%), one decimal below 10% (General
  Hospital 1.9%), "<0.1%" below that. Complete seasons print no share at all.
- **Still deliberate:** season averages and the show-level shapes of a
  multi-season show fold the rated sample, because every average in the app
  is over rated episodes.

The new fields reach the site with the next data refresh: the dataset on the
release is built by `build-data.js` on master, so until it runs the browser
has no `listedEpisodes` / `sparse` and shows the plain count (the gap rows and
dashed bridges work from episode numbers and appear immediately).

## Season analysis, hub evidence and recommendations (2026-11-28)

**Why.** A show page's main text was other sites' data: TMDB's overview (1,994
of 2,000 pages), TMDB cast, IMDb episode titles, ratings and votes. The
original part was a trajectory label and one sentence. Google's helpful-content
guide names "automatically generating pages from feeds" as "little to no
effort". The fix is what a viewer actually asks, computed from ratings the page
already shows (`scripts/season-analysis.js`, rendered by
`scripts/render-analysis.js`):
- Which season is best and weakest, and where it turns (the biggest change
  between consecutive seasons).
- Does it get better: first to last season, against the 1,335 shows here with
  two or more full seasons.
- Does a season hold up episode to episode (standard deviation, shown as
  "typically within ±x"), and which episodes stand out (S3 E9, never a title).
- One season: does it build or fade (last third against first third), and
  does the finale land.

**Guards, each pinned by `tests/season-analysis.test.js`.**
- Seasons with under 4 rated episodes, or mostly unrated, are left out.
- Airing seasons are drawn but never ranked or judged on a finale.
- Gaps under 0.2 are "about the same", tested on the UNROUNDED value: Arcane's
  0.18 printed as "+0.2" and briefly earned a percentile.
- A standout needs +0.7 AND two standard deviations, so a volatile season
  (American Horror Story) is not a list of standouts.
- A median under 100 votes per episode adds a caveat.
- Seasons that print the same average are tied and named together ("Best
  seasons: S1 and S3"). Before this fix, 241 of 1,089 pages named one best
  season while the runner-up printed the same number.
- No finale claim when the season's last LISTED episode is unrated; it was
  wrong on 2 pages, which named the last RATED episode as the finale.
- The thresholds: 0.2 for "about the same" (best/worst, the percentile) and
  0.3 for a "change" (the turning point, builds/fades). IMDb rates to one
  decimal. Measured on 2026-11-28 over 5,344 consecutive-season gaps of
  curated shows: median 0.16, 58% under 0.2 and 26% at 0.3 or more. So 0.2
  separates a real difference from the typical wobble, and 0.3 marks the
  biggest quarter.
- Coverage on 2026-11-28: 1,342 pages get the multi-season analysis, 625 the
  single-season one, and 33 have no season that qualifies.

**Not a separate product.** No new metric unless it answers one of those
questions. Rejected: a trend slope and R², which disagree with the shape label
on the same page and answer nothing a viewer asks; a ranking of seasons by
votes, which measures popularity, not quality.

**Competitive check (2026-11-28, pages read, not assumed).**
- RatingGraph has per-episode charts, per-season averages and a trendline.
  Its "trend" is vote volume, not quality.
- TMDB shows an unexplained per-season percentage.
- Neither had season ranking, a turning point, consistency, outlier episodes,
  trajectory comparison or trajectory rankings.
- IMDb (403), Graph TV (certificate error), TV Charts (client-rendered) and
  Trakt (redirect failure) could not be read. So these features are
  unverified elsewhere, not proven unique.
- "TV shows that get better every season" is answered in search by editorial
  listicles (BuzzFeed, WhatCulture, ComicBook), which is what the hubs answer
  with data.

**Hubs** keep their vote ranking and now show each row's evidence: a season
line and "S1 x → Sn y". Hub rows always did show the average episode rating
and votes; an audit claim that they showed "title and year only" was wrong.

**Recommendations and links.**
- "Shows like this" used to take the four most-voted shows of the shape, so
  one page got 372 inbound links and 1,281 got one (an A-Z page).
- It now picks the same shape (or, with no dominant shape, any show), then
  the same original language, the closest genre SET (Jaccard overlap), the
  same kind of title (series or mini-series), and the closest in votes. A show
  sharing no genre is never offered.
- The first version of this round matched on one shared genre and popularity,
  and the review of the rendered pages caught it: Friends got a Hindi web
  series and a farming reality show. With the full rule, Friends gets Love,
  Victor, Doc Martin, Blackadder II and Letterkenny, and Breaking Bad gets The
  Wire, Ozark, Sons of Anarchy and The Fall.
- A-Z pages link every page of their letter instead of only Previous and Next.
- Built from 2026-11-28 data: pages with one inbound link 1,281 -> 154, median
  inbound 1 -> 4, most-linked page 372 -> 77, deepest show page from /home
  10 -> 5 clicks.

**Licensing: the owner's decision (2026-11-29).** Rising Shows stays: a free
personal hobby project, with no payment for data, no licensing inquiries
without approval, and nothing retired. Comply with every explicit term that
costs nothing, stop bulk redistribution, and keep the features. An earlier
same-day plan to retire the app was REJECTED; that plan treated "permission
not established in writing" as "not permitted", which is my reading, not the
terms. The current plan, with the evidence, is
`.reports/rising-shows-licensing-keep-plan-2026-11-29.md`.

- **Explicit IMDb conditions (help article G5JTRESSHJBBHTGX):** "personal and non-commercial use"; "must not be altered/republished/resold/repurposed to create any kind of online/offline database of movie information (except for individual personal use)"; data only from the datasets, with no scraping; permission withdrawable "at any time"; and "You must acknowledge the source of the data by including the following statement: Information courtesy of IMDb (https://www.imdb.com). Used with permission." That sentence is REQUIRED, so it is shown verbatim on all three surfaces and pinned by `tests/attribution.test.js`. It was wrongly removed for part of 2026-11-29. The Conditions of Use bar the IMDb logo without written permission; none is used.
- **Ambiguous, never treated as a violation:**
  - whether public display on a free hobby site is "personal" use (IMDb defines none of its terms, and is deprecating its "Ratings Plugin" that let non-commercial sites show ratings);
  - whether the Finder's data counts as an "online database";
  - whether the LLC domain makes the app "commercial" (TMDB's FAQ test, "primary purpose is to create revenue", points to non-commercial).
- **US law (sources in the plan):**
  - Established: facts are uncopyrightable and compilation copyright is thin (*Feist*); there is no US database right; the CFAA does not reach public sites (*hiQ*); hot news is narrow (*NBA*, *Barclays*); crediting "IMDb" by name is nominative use.
  - Unsettled: whether weighted ratings are protectable "estimates" (*CCC*, *CDN*); whether the browsewrap terms bind (actual knowledge now); contract preemption (*ProCD* against *ML Genius* and *X v. Bright Data*); and Washington law and arbitration.
- **Comparable tools (no permission implied):** SeriesHeat states "Data comes from IMDb Datasets"; mokronos/imdb-heatmap and amterp/imdb-ratings download the datasets daily; RatingGraph and TV Charts run ads. None claims an IMDb licence. The only documented IMDb cease-and-desist found was against a scraping library (`ariejan/imdb`).
- **No free IMDb arrangement exists for public sites.** Paid products start at $50,000 a year.
- **"Used with permission" (investigated 2026-11-29):**
  - Explicit condition: anyone using the datasets under IMDb's conditions "must acknowledge the source of the data by including the following statement: Information courtesy of IMDb (https://www.imdb.com). Used with permission."
  - Unresolved: whether our use meets those conditions ("personal", no "online/offline database"). If it does, the "permission" the sentence refers to is IMDb's published, conditional, revocable permission, and the sentence is accurate. If it does not, the use lacks permission whatever the footer says.
  - Legal conclusion: none possible here; it needs IMDb or a lawyer. The prescribed sentence is shown verbatim because the conditions we rely on require it. Nothing else is claimed: no "licensed", "partner" or "authorized".
- **Hobby-project line** on all three surfaces: "Rising Shows is a free personal hobby project, with no advertising, subscriptions or direct revenue." It states what the code shows (tests pin the absence of ad, payment and affiliate code) and nothing about ownership, liability or authorization. The existing "© Shevato LLC" and author meta are unchanged.
- **Private build-data storage, implemented 2026-11-29** (DATA_README "Where the build data lives"):
  - The private repository's release has Actions disabled.
  - GitHub's docs say: "There is no limit on the total size of a release, nor bandwidth usage"; standard runners are free "In public repositories"; on Free without a payment method usage "is blocked"; user-level budgets "always enforce a hard stop". No metered product is used.
  - The account's own billing page could not be read with this token's scopes, so the owner checks it.
  - DEV was built from the private release and every feature verified.
  - Cutover (the owner's tokens) and the removal of the public copies: `.reports/rising-shows-post-merge-cleanup-2026-11-29.md`.
- **Safeguards:**
  - `tests/static/data-source-safeguards.test.mjs`: no request to any IMDb host but `datasets.imdbws.com`, and exactly three dataset files. Shown failing on an injected scraper line.
  - `publish-graph.test.mjs`: build-only data and the site copy of `exports/` are never published.
  - TMDB retention: per-build strip plus the weekly rebuild hook.
  - No paid service: `CLAUDE.md` "Third-party data and services".
  - A quick shutdown procedure: DATA_README "Shutting Rising Shows down quickly".

Measured or verified on 2026-11-29:
- **TVmaze** (CC BY-SA, keyless) is REJECTED. Its episode ratings carry no vote count. On the same 40-show sample, 41-86% of episodes are rated, and the season-average correlation with IMDb by vote quartile is 0.57 / 0.65 / 0.34 / -0.14.
- **Simkl** has no per-episode ratings (api.simkl.org ratings docs).
- **Trakt's** API Use Policy (updated 2026-10-20) allows free commercial use and the public display of "ratings, vote counts". It forbids "bulk harvesting, or mirroring Trakt data to build a reusable copy of its ... ratings", which a catalogue-wide classifier needs. Vote volume is unmeasured: that needs a free Trakt app on the owner's account.
- **Historical exposure:** 49 early refresh PRs (#85 to #257; checked one by one 2026-11-29, out of the 62 refresh PRs before 2026-07-21) still serve their committed `data.json` through GitHub's PR refs, although master's history no longer holds it. For example, raw.githubusercontent.com at f405f457, `apps/rising-seasons/data.json`, returns 30 MB. Removing those copies takes a GitHub Support request. The full inventory, H1-H11, is in the plan.
- **Withheld from deploys:** `data.json`, `data-index.json`, `show-modal-extras.json`, the TMDB cache, `data-release.json` and the IMDb TSVs (`build-publish-dir.mjs` `BUILD_ONLY_DATA`). Production serves 194.9 MB of them today; DEV serves 0. A browser run on DEV recorded what the pages read: the Finder fetches `shows-index.json`, one `data/detail/<id>.json` per opened show and `changelog.json`; the Kometa builder fetches `data/kometa-index.json`; generated pages fetch no JSON.
- **The private-storage experiment** (a private data repository read with a token) worked: the real GitHub redirect stripped the token and the digests verified. It was REVERTED (commit f0e09fbf has it) after the owner ruled out private storage as a workaround. It does not make anything permitted, but it would stop the public GitHub release from republishing the dataset daily, so it is proposed again, for the owner to decide. The repository `nsoifer01/rising-shows-data` still exists, holding one dataset pair.

**Licensing: full provenance audit (2026-11-28).**

Where the data comes from, and where it is published:

| Source | What | Where it goes |
| --- | --- | --- |
| IMDb non-commercial datasets (`datasets.imdbws.com`, `refresh-rising-shows.yml`) | titles (series AND episode titles), years, genres, `isAdult`, episode runtimes, episode/season numbers, every rating and vote count | `data.json` on the PUBLIC repo's `rising-shows-data` release (anyone can download it); `data-index.json` (35.8 MB), `shows-index.json` (17.2 MB), `data/kometa-index.json` (10.5 MB), `data/detail/*.json` served on the site; the 2,000 show pages, hubs and A-Z pages; the derived season analysis |
| TMDB API (`enrich-tmdb.js`, `enrich-providers.js`) | overviews, poster paths, cast, season overviews, original language, TMDB and TVDB ids (episode titles are IMDb's, from `title.basics`) | the same release and site JSON; show pages and the app; images hotlinked from `image.tmdb.org`, never stored |
| TMDB season overviews (retired `fetch-season-overviews.js`) | per-season overview text | `data/season-overviews.json`, a 2026-05-22 snapshot (045dfebf), served until PR #694 removed it from the tree and the build on 2026-11-28; still in git history and in every earlier release asset and Netlify deploy |
| JustWatch via TMDB watch providers | US streaming providers | show pages and the app |

What the terms say, verbatim (official pages read 2026-11-28), and what follows:
- **IMDb** (help article "Can I use IMDb data in my software?", data.imdb.com, imdb.com/conditions).
  - The data is for "personal and non-commercial use" and "must not be altered/republished/resold/repurposed to create any kind of online/offline database of movie information" (except "individual personal" use).
  - The Conditions of Use bar exploiting content "for any commercial purpose without express written consent", and say the compilation is "the exclusive property of IMDb".
  - FACT from the text: Rising Shows publishes an online database of 35,641 series' ratings, as site JSON, a public download and 2,000 pages. That is what the clause names, whatever the site's commercial status.
  - The derived numbers (season averages, analysis) are altered or repurposed IMDb data, which the same clause names.
  - No written IMDb permission beyond the published non-commercial conditions is recorded anywhere. The footer's "Information courtesy of IMDb (https://www.imdb.com). Used with permission." is the statement those conditions require, so it stays verbatim. The Kometa builder, which had no credit at all, gained the TMDB logo and notice and the IMDb statement.
  - Commercial licensing is sold through AWS Data Exchange on 12-month contracts, each "Final price subject to specific licensed use case":
    - IMDb Ratings for Movies/TV/OTT (bulk), $50,000. Its listing mentions TV titles and vote counts but not episodes, and its standard licence requires IMDb branding linked to title pages.
    - Essential Metadata (bulk), $150,000.
    - The API, $400,000.
    - Entertainment Data & Insights (API, pilot beta), custom pricing: "Title Episodes" in its base plan, ratings as an add-on.
  - Whether any of them covers episode ratings, public display or redistribution is not stated anywhere public. The EULAs are only visible to subscribers.
  - Contacts: https://help.imdb.com/contact/developer/ and imdb-licensing-support@imdb.com. No small-developer or non-revenue programme was found.
  - Permission status, checked 2026-11-28 in the repo, git history and the owner's Gmail: none found. The footer line was added on 2026-06-05 (ebbb525c), with a comment calling it "required by ... IMDb's non-commercial dataset license". It is that licence's prescribed acknowledgement, copied as a condition of use, not a record of a grant. Its "Used with permission" therefore rests only on the revocable non-commercial permission, which this use falls outside.
- **TMDB** (API terms of 2023-10-20, developer FAQ).
  - Free use is non-commercial only. Commercial use includes use "for driving traffic or generating revenue for a website", and the FAQ calls a project commercial "if the primary purpose is to create revenue for the benefit of the owner".
  - Content may not be cached "for longer than 6 months". The terms also bar making "derivatives of the TMDB APIs or TMDB Content".
  - FIXED in PR #694: `enrich-tmdb.js` never re-fetched a complete cache entry, so entries aged without limit, and the 2026-05-22 `season-overviews.json` passed 6 months on 2026-11-22 while still served. Rows now refresh from 120 days. Every build drops each show at 157 days, and a weekly check rebuilds production when served data reaches 157 days, so nothing is served past 164 (DATA_README "TMDB data"). A first version that REFUSED a deploy of expired data was replaced on 2026-11-29: a refused deploy leaves the previous one serving the same data, and blocks unrelated apps. The cache itself was rebuilt from empty on 2026-10-01 (run 36928708099), so nothing in it was past the limit.
  - NOT fixed, needs the owner: the same expired text remains in git history, in every earlier immutable `data-<id>.json.gz`/`show-modal-extras-<id>.json.gz` on the public `rising-shows-data` release, and in earlier Netlify deploy permalinks. Removing any of them is destructive and was not done.
  - Whether a free app on Shevato LLC's company site, now built to attract search traffic, is "commercial" is a legal judgement.
  - Commercial terms: sales@themoviedb.org (the FAQ asks for your country) or https://www.themoviedb.org/api-for-business. No price is published, and the agreement "may be subject to ... payment of fees". TMDB "reserves the right to, in its sole discretion, determine whether Your use is commercial."
  - Permission status: the owner's Gmail holds a TMDB staff reply (2023-07-09) to an "API Key Request" forum thread that now returns 404, and a 2024-07-10 private message notification. Neither could be read, so the owner should check both while signed in, along with the key's application description. No written commercial agreement was found.
- **JustWatch:** TMDB requires "you must attribute the source of the data as JustWatch". It is attributed in the footer. Its own API is sold by enquiry only.
- **Attribution as shipped:** the TMDB logo and notice (updated to the terms' current wording on 2026-11-28), JustWatch, and the IMDb line above.

**What the browser needs vs what is public (measured on production 2026-11-28).**

| File | Size | Read by | Needed in public? |
| --- | --- | --- | --- |
| `shows-index.json` | 17.2 MB | the Finder at boot (one row per show, season averages) | yes, as built |
| `data/detail/<id>.json` | ~12 KB each | a show modal (per-episode ratings, votes, cast, overviews) | yes |
| `data/kometa-index.json` | 10.5 MB | the Kometa builder | yes |
| `changelog.json` | 0.2 MB | the Finder | yes |
| `data.json` | 84.0 MB | nothing in a browser; `build-show-pages.js` and `split-data.js` at build time | no |
| `data-index.json` | 35.9 MB | nothing in a browser since the shows-index boot (`perf.mjs` asserts it is never fetched) | no |
| `data/show-modal-extras.json` | 70.4 MB | only a build without `extrasInDetail`, which production never is | no |
| `data/season-overviews.json` | 4.6 MB | removed 2026-11-28 | no |
| release `rising-shows-data` | 30 assets, 623 MB, 14 dated pairs since 2026-11-15 | `fetch-data.js` at build time | only to the build |

About 190 MB of the served JSON is never read by a page. Withholding it (a DENY
line in `build-publish-dir.mjs`) and moving the release to storage only the
build can read would end bulk download of the full dataset; it does not change
the licence question for what pages and the Finder still display (per-episode
ratings, votes and season averages for every show). Not done: it needs the
owner's approval.

**TMDB episode ratings as a replacement for IMDb's (measured 2026-11-28).** 40
shows, 10 from each vote quartile of the 2,000 most-voted, every season (173
seasons, 2,780 episodes), TMDB `/tv/{id}/season/{n}` against IMDb's dump:

| Quartile | IMDb median votes / episode | TMDB median votes / episode | TMDB episodes with 10+ votes | season-average correlation with IMDb |
| --- | --- | --- | --- | --- |
| 1 (most voted) | 2,035 | 16 | 82% | 0.67 |
| 2 | 658 | 3 | 14% | 0.58 |
| 3 | 382 | 3 | 17% | -0.11 |
| 4 | 367 | 2 | 3% | 0.27 |

About 113 times fewer votes (median of the per-season ratios). Below the top
500, TMDB's averages rest on two or three votes and do not track IMDb's, so a
trend shape built on them would be noise. REJECTED as a replacement.

**Needs a lawyer, not the code:** whether the site is "commercial" under either licence; whether the IMDb clause can be satisfied without a licence at all; and what the git history and public release mean once permission is in doubt.

**Alternatives checked (official pages, 2026-11-28).**
- TMDB's own episode ratings: measured above, about 113 times fewer votes. REJECTED.
- TVmaze: CC BY-SA, commercial use allowed. Its episode `rating.average` has no vote count (live API), so reliability cannot be judged.
- Trakt: per-episode rating and vote count in the API; 1,000 GETs per 5 minutes. Site terms are "personal, non-commercial"; API commercial terms not found. Vote volume not measured.
- Simkl: free below $150 a month of revenue; per-episode ratings with votes not verified.
- TheTVDB: commercial licences by enquiry; ratings not documented.
- OMDb: CC BY-NC.
- Wikidata: CC0, no episode ratings.
- No checked source offers IMDb-scale per-episode votes under terms known to allow this product. Only an IMDb licence preserves the app as it is.

## Legacy sitemap: the old URLs of live shows, and renamed shows' 301s (2026-11-28, TEMPORARY)

The site-wide picture (why Indexed fell to 1, and what is fact vs hypothesis)
is in the root `FINDINGS.md`, "Indexed fell from 3.54K to 1". This section
covers what Rising Shows does about its own URLs.

**What was found (Search Console API).**
- Every show URL with an impression is an OLD one:
  `/apps/rising-seasons/shows/<slug>/`, 6,939 on the apex and 6,944 on
  `www`, 10,809 distinct slugs. Data runs 2026-05-14..2026-11-27, and no
  `/apps/rising-shows/shows/` URL has ever had one. All 13,883 are kept,
  gzipped (`scripts/legacy-show-urls.json.gz`, 176 KB): Search Console drops
  data after 16 months, and a show that joins the curated set later, or a
  renamed one, must still be found. A round of this PR kept only the 2,107
  curated that day, which would have lost both (owner review, 2026-11-28).
- No sampled show URL has been crawled since 2026-09-19, so none since the
  410 shipped on 2026-10-06. In the fixed 139-URL show sample
  (`SEO-RECOVERY-SAMPLES.md`), 10 were crawled between 07-18 and 09-19 and the
  rest earlier. That is a sample, not a crawl-volume measurement.
- Half the curated sample (15 of 30) and 14 of 15 hubs are unknown to Google.
- Google crawled the Kitchen Nightmares old URL on 09-14 and recorded "Not
  found (404)": the rename defect did cost a real URL.

**What PR #694 ships (revised after an adversarial review the same day).**
- `sitemap-legacy.xml` lists the old URL of each live show, on each host
  Google showed it on: 1,810 URLs on 2026-11-28 data, each a 301 to its page.
  - `lastmod` is 2026-07-04, the rebrand's 301 (f7a434cf). The four renamed
    old URLs carry none, because the day their response changed is unknown.
  - Basis: Google's site-move guide has the old-URL sitemap submitted during a
    URL change and calls its redirect warnings normal.
- **Removed (410) URLs are not listed.** The first version listed 101,229 of
  them. Google's crawling guide says "If a removed URL is still listed in a
  sitemap, remove it from the sitemap". It also says 404 and 410 "don't lower
  your site's crawl capacity", and that known 404s "don't meaningfully
  consume crawl budget". So there was no documented upside, and about 60% of
  the current-path ones were URLs Google had never seen.
- **Old URLs Google never showed are not listed.** Of 20 sampled curated old
  URLs without impressions, 2 apex and 7 `www` were unknown to Google. Listing
  every curated show on both hosts would have invented about 400 URLs.
- **Control group.** Old URLs whose IMDb id number is a multiple of 7 are held
  out (297 URLs), so a recrawl can be told apart from Google returning on its
  own.
  - It is balanced: 14% of shows, median 37k votes vs 35k for the rest, mean
    id 7.27M vs 7.48M.
  - The id's last digit was rejected as the rule, because IMDb ids end in an
    even digit about 3x as often and ids ending in 0 skew newer.
  - Renamed shows are never held out.
- **Renamed shows get a 301.** Three curated shows were renamed after Google
  saw them, so their old slugs answered 410: `anne-rice-s-mayfair-witches`,
  `berlin` and `kitchen-nightmares`.
  - `netlify.toml` now sends each old slug, on both prefixes, to the current
    page in one hop. The rules are unforced, so a page at that path would win.
  - The audit covered all 10,809 historical slugs plus the 14 datasets still
    on the release (2026-11-15..28). The datasets had 11 renames and none of
    them curated; curated churn is about 0.5 shows a day.
  - Older datasets were never kept (not in git or Actions), so no other
    history exists to audit.
  - The build warns, without failing, when a renamed curated show has no rule.
    Its old URL is then left out of the sitemap.
- **Generated every build** (about 3 ms; 253 KB, 27 KB gzipped, measured
  2026-11-28), because the curated set churns about 0.5 shows a day. A static
  file would drift into listing 410s.
- **The edge function is unchanged.** The first version excluded
  `/apps/rising-seasons/*` to save invocations on 70k fetches. At about 2k it
  saved nothing worth a change, so it was reverted.

**Verified on prod before merging.** Each of the 2,103 non-renamed old URLs
(sitemap and control) answers a 301 that ends with a 200 on its own page:
1 hop on the apex, 2 on `www`. The four renamed URLs are checked on the DEV
deploy, because prod still answers 410 for them.
`tests/static/legacy-sitemaps-routing.test.mjs` routes a fixture build
through `netlify.toml`'s own rules, using Netlify's documented first-match
and shadowing semantics.

**What else shipped in #694, and what it confounds.** The experiment is
not isolated: the same PR also changed the pages it measures. Everything
below reached production on the same deploy (record its date as T0's
neighbour in the read):
- Show pages gained "Season by season" analysis and recommendations on every
  page; hubs gained season evidence; A-Z pages link every page of their
  letter; `/partials/*` got `X-Robots-Tag: noindex`; the SEO gate and the
  hand-sitemap fix (two duplicated hub URLs) shipped.
- The page-level groups (G1 to G4) and every time-based before/after reading
  therefore measure the JOINT effect of the sitemap, the content and link
  changes, and Google's own updates (the December 2026 core update began
  2026-11-24). None of their movement can be credited to the sitemap alone.
- The ONE sitemap-specific measure is G5 against G5c: both are old URLs that
  301 to curated pages, split at random by `id % 7`, and only G5 is
  submitted. Site-wide changes reach both arms, but not necessarily equally:
  with 30 URLs a side, chance differences in their target pages (their new
  links, their analysis) can matter; a site-wide rise in crawl demand lifts
  both arms and shrinks the visible difference. Read a G5/G5c gap as evidence
  only if it is large; a small one is inconclusive, not a failure.
- G6 (removed URLs, not submitted) is untouched by the content changes and
  reads general crawl demand.

**How to read it.** The read is per group, never on the coverage totals. The
fixed samples and their 2026-11-28 baseline are in `SEO-RECOVERY-SAMPLES.md`
(this folder). The calendar brief re-inspects them.

| Group | n | What success looks like |
| --- | --- | --- |
| G1 core pages | 6 | indexed |
| G2 app pages | 8 | indexed |
| G3 Rising Shows hubs | 15 | crawled, then indexed |
| G4 curated show pages | 30 | unknown -> crawled -> indexed |
| G5 old URLs in the sitemap | 30 | recrawled after submission ("Page with redirect") |
| G5c held-out old URLs (control) | 30 | the baseline G5 must beat |
| G5r renamed old URLs | 4 | recrawled, redirect to the page |
| G6 removed (410) old URLs | 30 | context only: recrawl here means general crawl demand rose |

Plus clicks and impressions by group (searchAnalytics, dimension page) and
three owner reads: Crawl stats (total requests a day), Manual actions, and
Security issues.

**Staged plan, from the submission day (T0).**
- **T0 + 2 weeks:** the Sitemaps report shows it read, 0 errors, about 1,810
  discovered. Redirect warnings are expected.
- **T0 + 6 weeks:** G5 recrawled share greater than G5c. If G5 is not ahead,
  the sitemap is not moving Google: crawl demand is the block.
- **T0 + 12 weeks:**
  - G4 has crawled pages, and at least one G4 or G3 page is indexed.
  - At least one impression on an `/apps/rising-shows/` URL.
  - G1/G2 back to impressions, which they earned daily before 2026-05-29.
- **Escalate to the owner, as a content decision, not more URL hygiene:** at
  T0 + 12 weeks with G4, G1 and G2 still unindexed, or at once if Manual
  actions shows anything. The levers are fewer and stronger show pages,
  deeper internal links, or noindexing the templated pages so the rest of the
  site is judged on its own.
- **Roll back** (remove the sitemap in Search Console, then revert) if the
  Sitemaps report shows errors, or if any listed URL stops ending on its page.
- **Remove it** when 90% of G5 has been recrawled after T0, at T0 + 12 weeks
  with no difference between G5 and G5c, or at T0 + 6 months, whichever comes
  first.
  - In Search Console: Sitemaps, `sitemap-legacy.xml`, Remove sitemap.
  - In a PR: delete `render-legacy-sitemap.js`, `legacy-show-urls.json.gz`, the
    build block, their tests, the `.gitignore` line and
    `SEO-RECOVERY-SAMPLES.md`.
  - Keep the renamed-show 301s: they are permanent, and Google's site-move
    guide says to keep redirects "at least 1 year".

## The long tail answers 410 Gone, not noindex (2026-10-06)

Only the curated top 2,000 shows (by IMDb votes) get a static page now; every
other `/apps/rising-shows/shows/*` path answers **410 Gone** from an UNFORCED
`netlify.toml` rule with `show-gone.html` as the body. README "Static show pages"
has the mechanics; this is why, and what bites.

- **Why 410 and not more waiting.** `noindex, follow` on the tail shipped
  2026-08-05 (PR #335) and was verified 8/8 correct on prod twice, but Google
  barely recrawled the tail: by the 2026-09-20 coverage snapshot it had
  reprocessed ~1,085 of ~32,500 pages (3%), "Crawled - currently not indexed"
  had grown 60,899 -> 61,325, and all 8 core pages (/apps, /work, /about, the
  app pages) were crawled on a manual request on 2026-09-27 and declined. A
  sampled tail page was last crawled 2026-07-06, before the noindex existed.
  At that pace the tail would take over a year. The owner chose 410 on
  2026-10-06 knowing it is effectively irreversible for those URLs.
- **The rule must stay unforced.** Netlify applies an unforced rule only where
  no file exists, which is what makes one splat safe: built pages, `/shows/`,
  the letter pages and the hubs are files and are served normally. Forcing it
  would 410 the whole directory. `tests/static/netlify-redirects.test.mjs`
  pins `force = false` for exactly this rule.
- **People still land on tail URLs.** GA4, 2026-09-06..10-05, excluding the
  Chrome 99 scraper and the owner: 71 views from 60 users on tail pages vs 77
  from 69 on curated ones, mostly with no referrer. So the 410 body is not a
  dead end: it reads the `tt<digits>` id off the path and `location.replace`s
  to `/apps/rising-shows/#show=<id>`, which opens the same show's modal.
  Crawlers never render a 410 body, so this costs nothing in search.
- **One selector, two builders.** `selectShowPageIds` (show-pages.js, dependency-free so split-data does not load the page renderer)
  decides the set from data.json's flat matches, and BOTH build-show-pages.js
  (which pages to write) and split-data.js (`page: true` on the shows-index
  row, which gates the modal's Permalink and the share URL) call it. Two
  derivations would drift at the 2,000th place; the vote sort now breaks
  ties by title AND id so input order cannot matter.
- **Every link goes through `showHref`** (slugify.js): page if `hasPage`, app
  deep link otherwise, and IMDb for the ~77 shows the Finder drops (no series
  rating or no rated episode), whose deep link would open nothing. Hub
  `ItemList` JSON-LD omits pageless shows, and "Shows like this" only picks
  shows with a page.
- **The set moves daily.** Vote counts shift around the cut, so a show can lose
  its page (410 from the next deploy) or gain one. Expected churn, not a bug.
- **It had not registered 7 weeks later (2026-11-27).** "Not found (404)" read
  178 (169 before) and no sampled 410 had been fetched. Listing the 410s in a
  sitemap was tried and withdrawn the same day: see "Legacy sitemap" above.

## One-season cards drew a dot for 25 days: a renamed field nobody read (2026-10-03)

From PR #509 (merged 2026-09-08 UTC, `1ad7d000`) to 2026-10-03, every
one-season show's Finder spark (grid card and list row) was a single centered
orange dot instead of its episode curve: 24,148 shows, Chernobyl and The
Queen's Gambit among them. Multi-season shows were unaffected.

**Cause.** The F08 split moved the show fold to build time. `buildShowsIndex`
ships the single-season series as a flat `epRatings` array instead of
`buildShowAgg`'s `episodeSeries` objects (a deliberate 9.3 MB raw saving), and
the app switched to `showAgg = dataset.shows`. Both `drawFinderSpark` call
sites still passed `s.episodeSeries`, which no boot record has, so the
single-season branch fell through to its one-rated-episode fallback dot. The
data was always right; the consumer read the old name. Before #509 the browser
ran `buildShowAgg` itself, which rebuilds `episodeSeries` from `epRatings`.

**Fix.** `finderSparkSeries(row)` in `app.js` rebuilds the series from
`epRatings` with the same mapping `buildShowAgg` uses (positional episode
numbers, votes 0, never drawn), and both call sites use it. No duplicated
points: a show with one rated episode still gets the dot.

**Why it shipped green.** Each half was tested against itself.
`shows-index-parity.test.js` pinned that the build writes `epRatings` equal to
the old `episodeSeries` ratings, i.e. it asserted the rename.
`finder-lib.test.js` pinned that `buildShowAgg` yields `episodeSeries`, a
function the browser no longer calls. `drawFinderSpark` had no test of any
kind, and no browser check looked at a spark. `tests/finder-spark.test.js` now
builds boot rows with the real `buildShowsIndex`, draws them with the real
`drawFinderSpark` and counts plotted points (plus every one-season show in the
real catalogue when present); `tests/browser/suites/apps.mjs` counts the line
points on the rendered Chernobyl, Queen's Gambit and Breaking Bad cards. Both
were run against the pre-fix `app.js` and fail there.

**Lesson.** A parity test across a representation change has to reach the
consumer. Holding the new file equal to the old fold proves the bytes; only
drawing from them proves the field names line up.

## The generated pages never said what a shape is (2026-09-16)

Measured over 60 days to 2026-09-15, GA4 with the owner excluded:

| Where | Views | Users |
|---|---:|---:|
| generated show pages | 743 | 717 |
| the finder itself | 24 | 9 |

So essentially all inbound traffic lands on a generated page, and almost none
of it continues into the app. (Read that reach with care: those sessions fire
zero `scroll` events and only 60 `user_engagement` events across 35 countries,
which is a crawler signature more than an audience. The funnel shape is still
the point.)

The pages were not the problem people assumed. Pre-filtered deep links into
the finder ALREADY existed and already worked: `#shape=<slug>` is parsed by
`parseFinderQuery` in `finder-lib.js`, which the browser and the page builder
both require, and the hero CTA plus the sticky banner have pointed at it for
months. What was missing was the sentence that makes anyone want to follow it.
A visitor met the shape as a coloured badge, and the only definition on the
page was a `title` tooltip on the season chips, which is hover-only and so
does nothing at all on a phone. The one prose explainer lived in
`index.html`'s `.app-about`, below the entire results grid and pager.

`SHAPE_DESCS` was already defined in `render-show-page.js` and read only by
`render-shape-hub.js`. It now prints in the hero, above the CTAs it explains,
as `renderTrajectoryLine()`: the shape named and defined in plain English,
one sentence on why trend shape is a different question from average score,
and the pre-filtered link. Shows with no dominant shape (about a quarter of
the catalogue) get the concept without an invented shape link.

Pinned by three tests in `tests/render-show-page.test.js`, including one that
asserts every entry in `SHAPE_LABELS` has a `SHAPE_DESCS` definition, because
a label without one renders "X trajectory:" and then jumps to the generic
sentence, which reads as a missing word rather than as a bug.

**The link must be allowed to wrap.** It shipped as `.trajectory-link {
white-space: nowrap; }`, and an unbreakable run sets the minimum width of the
hero's `1fr` grid column. At 390 the paragraph has about 327 px for text: "See
every Big finale show in the explorer →" pushed Breaking Bad's page to 394 px
on Chromium 152 while fitting on CI's browser, and "See every Saved best for
last show in the explorer →" (the longest label) measured 469 px at 390 and
725 px in a 720 px desktop window in any font. The rule is gone; at 1280 the
link still sits on one line. The browser audit's SEO smoke now swaps the
longest label into the link and asserts no overflow at 390, so the check no
longer depends on which font the runner happens to have (it failed with the
old rule and passed without it, 2026-09-16).


## The boot payload was uncacheable, and revalidating it did nothing (2026-09-16)

`shows-index.json` is 16,766,995 bytes of JSON, 3.12 MB once Netlify
brotli-encodes it, and the finder fetches it on every load. It matched no
`[[headers]]` rule in `netlify.toml`, so it took the platform default,
`public, max-age=0, must-revalidate`.

The interesting part is that `must-revalidate` was not doing the job the name
suggests. Measured against production on 2026-09-16:

| Request | Result |
|---|---|
| `GET --compressed` | 200, 3,122,424 bytes, `etag: "...-ssl-df"` |
| `GET --compressed` with `If-None-Match` set to that exact etag | **200**, full body again, `cache-status: fwd=miss ... stored` |
| `GET` with no `Accept-Encoding` | 200, 16,766,995 bytes, a DIFFERENT etag (`"...-ssl"`) |

So the conditional request never produced a 304, and no `Last-Modified` is
sent either, which means `If-Modified-Since` is never even offered. Every
single load of the finder re-downloaded 3.12 MB. Note the encoding-varying
etag in the third row: a check that compares an identity-encoded etag against
a brotli-encoded response will report a false 304 and conclude the cache is
fine, which is the trap to avoid when re-measuring this.

Fixed by giving the path, and `data/*` (the per-show detail files the modal
opens, 34,692 of them), the same policy `/assets` already uses:
`public, max-age=3600, stale-while-revalidate=86400`.

Deliberately NOT `immutable`, and deliberately not a content-hashed filename.
Both would be correct for an asset whose URL changes with its content, and
both were considered. The boot payload's name is agreed on by four places
(`app.js`'s literal boot fetch, `split-data.js`'s `SHOWS_OUT`, the README
payload table, and `tests/static/docs-contracts.test.mjs`, which pins them
together), and `immutable` on a path whose name never changes is only safe
while every single request carries a version the build never fails to stamp.
The measured cost here was the repeat load, and an hour of freshness with a
day of stale-while-revalidate recovers that without putting a year-long cache
entry behind a stamp that could silently stop happening. A day is the right
outer bound because `refresh-rising-shows.yml` rebuilds the dataset daily, so
anything longer would only serve data the pipeline has already replaced.

`tests/static/netlify-cache-headers.test.mjs` pins both directions: the boot
payload and the detail files must have a positive `max-age` no greater than a
day, and Gym Tracker's assets must stay at `max-age=0`, because its service
worker is its performance layer and a positive `max-age` there lets Chrome
answer from memory without firing the worker's fetch event. The boot path is
derived from `app.js`'s own fetch literal rather than hardcoded, so renaming
the payload without renaming the rule fails the test instead of production.

## `scripts/*.js` are classic scripts and share ONE global scope

`index.html` loads `match.js`, `finder-lib.js` and `providers-lib.js` as plain
`<script defer>` tags. `integrations-lib.js` is the odd one out: it carries
`type="module"`, so it gets its own scope and cannot collide with the rest.

For the three classic ones, every top-level `const` lands in the same global
lexical scope. A second declaration of the same name is a SyntaxError that kills
the ENTIRE file it appears in, its export footer never runs, and the next thing
to read its global dies with `X is not defined`.

This bit on 2026-09-11. The confidence-ordering work added `const API` to
`match.js`, which loads first, alongside the `const API` `finder-lib.js` already
had. CI reported it as:

    SyntaxError: Identifier 'API' has already been declared
    ReferenceError: RisingShowsFinder is not defined

`app.js` reads `RisingShowsFinder` 20 times, so the Show Finder did not work at
all. Renamed to `MATCH_API`. Note that `finder-lib.js` and `integrations-lib.js`
BOTH declare `API` and `CATEGORICAL_SHAPES` and do not collide, purely because
the second one is a module; do not read that as permission to reuse a name.

Two things make this class hard to catch:

- `npm test` cannot see it. Each file `require()`s cleanly on its own, which is
  the only way the unit estate loads them, so every unit test stayed green while
  the app was dead in a browser.
- The failure is silent in the file that "wins". Nothing logs, nothing throws in
  the surviving file, and the symptom appears somewhere else entirely.

**The guard is site-wide now (2026-09-13, audit N-3).** The first guard,
`tests/classic-script-globals.test.js`, read the `scripts/*.js` tags of
index.html only. The Kometa builder, which loads `integrations-lib.js` as a
CLASSIC script (`const API` and `const CATEGORICAL_SHAPES` included) beside
`js/kometa.js`, every site script, and every other app's page (Mario Kart's 44
classic scripts, Football H2H's 23 plus an inline block) sat outside it.

`tests/static/classic-script-scope.test.mjs` took over the collision check. It
takes every published page from `scripts/build-publish-dir.mjs` (no hand-kept
app list), collects each page's same-origin and inline classic scripts in
execution order (parser-inserted first, then `defer`; modules, JSON-LD and
anything in a comment, `<template>` or `<noscript>` skipped), and instantiates
them into one `node:vm` context per page WITHOUT running them. Each script is
compiled with `throw PROBE;` as its first statement, after a leading
`'use strict'`: the redeclaration check belongs to instantiation, which happens
before any statement runs, so V8 raises the same "Identifier 'X' has already
been declared" a browser does and no DOM stub is involved. A clash names the
page, both files and the name. Appending a `const CATEGORICAL_SHAPES` to
`js/kometa.js` produced exactly that on the Kometa page. 17 pages, no clashes
today, about 0.2 s.

Measured on node 20 before relying on the probe: const/const, let/let,
class/const, var-then-let, let-then-var, function-then-const and
const-then-function all throw; var/var, function/function and a `const` inside
an IIFE do not; a non-configurable host global (`top`) defined inside the
context counts as taken, as on a real window.

`classic-script-globals.test.js` kept one job, the one the site-wide guard
cannot do: it EXECUTES match.js, finder-lib.js and providers-lib.js in one
context and asserts each namespace reaches `window`, which catches a library
that parses and declares cleanly but never assigns its export. A first draft of
that test treated all four scripts as classic and reported a confident false
positive about `integrations-lib.js`; the lesson still stands: simulate the
loader the page actually uses. On index.html it is a module; on the Kometa page
it is not.


## The phone close button was 36x2 px for as long as it was sticky (2026-09-11)

`.modal-close` is a 36 px circle. At 760 px and below it was not: it measured
**36x2 px** at 360, 390, 414, 600 and 760, and a correct 36x36 at 761 and up.

The mobile block (`css/styles.css`, in the `@media (max-width: 760px)` rule)
swaps the desktop `position: absolute` for `position: sticky; align-self:
flex-end` so the button rides at the top-right of the sheet instead of
scrolling away with the header. Sticky is **in flow**, so that swap also turns
the button into a flex item of `.modal-panel`, which is `display: flex;
flex-direction: column; overflow-y: auto`. For a flex item, a specified
`height` is a flex *basis*, not a floor, and the default `flex-shrink: 1`
applies: a show modal is roughly 2,300 px of content in an ~828 px box, so the
button absorbed its share of the overflow and collapsed to two pixels.

The cure is one line, `flex-shrink: 0`, and the file already contained the
identical diagnosis a few hundred lines above it: `.modal-curve` carries
`flex-shrink: 0` with a comment explaining that the SVG "collapses when the
modal's other content pushes the panel past its max-height". The close button
simply never got the same treatment when it went sticky.

**Why the existing e2e check could not see it.** `e2e/audit-2026-08.mjs` has
had a U3 check on this button since the sticky rule landed. It asserted the
button was on screen after scrolling and that `document.elementFromPoint` at
the button's own centre returned the button. Both are true of a 36x2 px strip:
the centre of a 2 px box is still inside it. A hit test answers "is anything
covering this?", never "is this the size it claims to be". The check now also
measures the box (`U3b`), which is the assertion that actually fails when this
regresses.

Two general lessons, both already bitten into elsewhere in this repo:

- When a rule changes an element's `position`, check what else that changes.
  `absolute` and `fixed` take an element OUT of flow; `static`, `relative` and
  `sticky` leave it in. Turning an out-of-flow element sticky hands it to the
  parent's layout algorithm, and inside a flex or grid container that is a
  different set of rules than the one the element's own properties were written
  for.
- A hit test and a geometry check are not substitutes for each other. Measure
  the box when the claim is about size.

## The mood presets had no vote floors (2026-09-11)

"Explore by mood" is one tap that replaces every filter, so whatever a preset
returns IS the answer for a visitor who never opens the advanced drawer. Until
2026-09-11 four of the six presets carried no vote floor at all, and the fifth
carried one that made things worse. Measured against the shipped catalogue
(34,615 shows), page 1 of each preset opened on:

| Preset | Led with | Thinnest row on page 1 |
|---|---|---|
| Modern prestige | Khadpanch, 1,053 votes, episode avg 9.96 vs IMDb 8.4 | 1,053 |
| Kept climbing | Star Wars: The Clone Wars, but "Les aventures de Lola" at #4 | **8** |
| Marathon-worthy | The Bill, but a 37-vote ROBLOX channel at #6 | **37** |
| Comeback stories | Have I Got News for You | 302 |
| Outshines its reputation | Baby Geniuses Television Series, IMDb 1.3 on 450 votes, episode avg 9.89 | 14 |

Every preset now carries a floor, and they are `finder-lib.js`'s own constants
rather than new numbers:

- `RATING_SORT_VOTE_FLOOR` (1,000) for the four presets ranked by popularity or
  size. It is the number this app already uses everywhere it asserts a rating
  claim (the rating-sort ranking floor, `ABOVE_IMDB_MIN_VOTES`), and its stated
  rationale - below it a handful of fans rating every episode 10.0 wins any
  ranking - is exactly the failure above.
- `GAP_MIN_VOTES` (15,000) for the two whose ORDER is decided by a rating or a
  gap: Modern prestige (sort `avgEpisode`) and Outshines its reputation (sort
  `gap`).

After: Modern prestige 559 -> 63 shows and opens on Sapne Vs Everyone, Takopi's
Original Sin, Arcane, Dexter: Resurrection; Kept climbing 442 -> 286 with a
1,011-vote thinnest row; Marathon-worthy 1,495 -> 1,184 at 1,741; Comeback
stories 179 -> 117 at 1,316; Outshines its reputation 7,969 -> 351, led by
Walker (16,977 votes, episode avg 8.31 against an IMDb 6.2).

### The trap: raising `minVotes` can switch a floor OFF

`ratingSortFloorActive(f)` is `RATING_SORT_KEYS.includes(f.sort) &&
!(f.minVotes > 0)`. The 1,000-vote rating-sort floor is a RANKING aid that
deliberately stands down the moment the visitor sets a votes filter, on the
reasoning that they have taken over.

A preset sets one on the visitor's behalf. Modern prestige set `minVotes: 1000`
- exactly the ranking floor - and so switched the ranking floor off and
replaced it with a filter that admits every row the ranking floor had been
banking below the fold. It was strictly worse than setting no votes filter at
all, which is how a 1,053-vote show reached number one of a preset whose own
copy says "actually watched". Any preset that sorts by a rating must floor
**strictly above** `RATING_SORT_VOTE_FLOOR`; `tests/finder-moods.test.js` pins
that as an invariant rather than as a value.

### One definition of the gap floors

`GAP_MIN_VOTES` / `GAP_MIN_EPISODE_VOTES` used to live in
`scripts/render-shape-hub.js`, which is a Node build script the browser never
loads. That is why the static gap hub had been floored since 2026-08 while the
in-app preset ranking the identical metric had not: the fix was not reachable
from the app. Both constants moved to `scripts/finder-lib.js`, the module the
browser and the build both read, and the hub now imports them from there.

**`GAP_MIN_EPISODE_VOTES` still applies only on the build side, and this is a
real residual gap.** It floors a show's TOTAL episode votes, because `gap`
subtracts two ratings and guarding only the series side guards half the number.
The hub can compute it, because it reads `data.json`, which carries per-episode
votes. The browser cannot: `shows-index.json` carries `votes` (series votes),
`episodes` (a count) and `meanSeasonVotes`, and that last one is the mean of
each season's LOWEST episode vote count, not a sum - a floor on it would be a
different constant wearing the same name. Measured on the new preset's page 1,
**8 of 24 rows are still under 15,000 episode votes**, the worst being
Kursadzije (22,684 series votes but 1,071 episode votes across 26 episodes),
which is the Kaamraj signature the hub's second floor exists to remove.

Unblocking it needs one field: `scripts/split-data.js` folding a per-show
episode-vote total into `shows-index.json` (it already walks the full records,
so it is one accumulator), the app applying `GAP_MIN_EPISODE_VOTES` when the
field is present, and `tests/shows-index-parity.test.js` extended to cover it.
It was left out of the 2026-09-11 round deliberately: the shipped index is a
gitignored release artifact, so the field only exists after a full rebuild, and
shipping a filter that cannot be verified against the real catalogue in the
same round is how a preset gets a floor nobody has ever seen working.

### What the tests pin

`tests/finder-moods.test.js` asserts the SHIPPED presets - `FINDER_MOODS` and
the pure `moodFinderFilters` reached through the vm harness, never a
transcribed copy - through the SHIPPED pipeline (`filterAndSortRows`). It has
the two halves `shows-index-parity.test.js` uses: a synthetic catalogue that
runs in the dependency-free CI, and a real-catalogue half that SKIPS with a
named reason when the release data is absent. Every real-catalogue assertion
checks the page is POPULATED before it checks the floors, because a floor
assertion over an empty list is vacuously true and is precisely the bug being
guarded against.

`applyFinderMood` was reduced to `resetFinderState()` plus
`Object.assign(finderState, moodFinderFilters(mood))` so there is one
definition of what a preset means. `moodFinderFilters` deliberately omits
`view`: grid/list is the visitor's, not the preset's.

## The modal action row, moved down and then back up (2026-09-07)

The show and season modals now carry **one** action row, in the heading beside
the poster: the primary action (compare / mark as watched) then the ghost
utilities (share card, share chart image, permalink, IMDb, TVDB).

They were there originally. On 2026-08-23 (commit 231a8f1, PR #435) they moved
to a `modal-actions-bottom` row after the content, on the reasoning recorded in
the markup at the time: the utilities "used to sit in two rows above the
overview, which put seven buttons between the title and the first thing a
reader wants". That was part of a measured above-the-fold pass, and the
diagnosis was right about the old layout - **two full-width rows** with a
divider, between the title and the overview.

What it got wrong was the remedy. Measured on the show modal (Breaking Bad,
the panel is the scroll container):

| | desktop 1280x900 | mobile 390x844 |
|---|---|---|
| panel scroll height | 1,992 px | 2,484 px |
| visible at a time | 869 px | 828 px |
| utility row top | 1,929 px | 2,220 px |

So the fix for "these are in the way" was to put them past the cast, the
seasons overlay, the full season list and "More shows like this". A permalink
you reach by scrolling 1,900 px is not a permalink, and the owner asked for
them back on 2026-09-07.

The row works in the heading because it is now **one wrapped row of compact
buttons**, not two full-width rows with a divider. After: every button is in
the viewport on both sizes (desktop 216/264 px, mobile 321/372/424 px), and the
panel got SHORTER (1,948 / 2,294 px) because the separate row and its divider
are gone. The cost is the overview starting lower - 275 -> 322 px on desktop,
374 -> 480 px on mobile - and it is still on the first screen at both sizes.

Two things had to come with the move, or the row reads as six identical
buttons:

- **The accent rules were dead.** `.modal-actions .watch-btn/.compare-btn` gave
  the primary action its accent surface, but the 2026-08-23 change left the
  primary button in `.modal-primary-actions` and deleted the `.modal-actions`
  wrapper around it. The selectors never matched again, and the compare button
  had been rendering as a plain `.btn` (measured `rgb(18,21,29)`, not
  `--accent-soft`) for two weeks. They are re-scoped to
  `.modal-primary-actions`, so `+ Add to compare` leads the row again.
- **Mobile stacking had to go.** The old `.modal-actions` mobile rule made each
  button a full-width 44 px bar. Six of those is 264 px of an 844 px screen,
  which is the problem this move set out to solve. The buttons now wrap two per
  line with `min-height: 44px`, so the tap target survives without the bars.

`.modal-actions`, `.modal-actions-top`, `.modal-actions-bottom` and
`.modal-imdb` are all gone from the CSS; `modal-actions-top` had already been
dead since 2026-08-23.

### The group is a LOCAL variant, and why (same round)

Every rule for this group is scoped to `.modal-primary-actions` / `.outbound-tag`.
The shared `.btn` and `.btn-ghost` primitives dress the toolbar, the pager, the
close button and the provider chips, and the modal action area is the one place
on the site where a primary action, three secondary ones and two outbound
references sit shoulder to shoulder and have to read as three ranks. Restyling
the primitives to fix this one group would have moved every button on the site.

What the local variant changes, all from existing tokens:

- **Secondary buttons are filled, not outlined.** `.btn-ghost` is transparent
  with a `--border-strong` outline, which on the modal panel is literally a
  rectangle drawn on the card. Filling with `--surface-2` and dropping to a
  hairline `--border` inverts it: they become objects sitting on the card.
- **The resting-state depth is a lighter TOP border**, not a shadow. `.btn`
  pins `box-shadow: none !important`, so any shadow would need a second
  `!important`; a 7% white top edge gets the same "lit from above" read for
  free, and is what keeps a flat fill from looking like a disabled input.
- **The primary is dialled back, and no longer gold.** It was a 700-weight
  label inside a 32%-opacity gold border, which beside the calmer secondaries
  read as a warning strip. It is now 600 weight in indigo. See the palette note
  below for why indigo; measured 7.8:1 against its own composited background.
  (Measure any translucent fill by COMPOSITING the button's background over the
  panel first. Comparing the label to the raw `rgba(...)` reports a meaningless
  1.5:1, and the same mistake reported 1.13:1 for the gold version.)
- **One focus language.** Buttons and chips both take
  `box-shadow: 0 0 0 3px var(--accent-soft), 0 0 0 1px var(--accent)` rather
  than a ring on one and a glow on the other.
- **No external-link glyph on the chips.** Nothing else in the app marks
  outbound links that way, so inventing the pattern here would be the one
  flashy note in a restrained group. Where the link goes lives in the
  accessible name and the tooltip.

### Every hue in this app already means something (2026-09-07)

The chips carry their source's brand colour: IMDb gold, TVDB green. That forced
the primary action OFF gold, because `--accent` is literally IMDb's yellow (the
palette says so in a comment) and one colour cannot mean both "the action to
take here" and "IMDb".

Picking its replacement is not a taste question in this app, because the
palette is nearly fully assigned. Auditing every colour in `styles.css` first:

| hue | already means |
|---|---|
| `--accent` #f5c518 gold | IMDb (and, until now, the primary action) |
| `--good` #34d39e green | added / watched state, and now the TVDB chip |
| `rgba(56,189,248)` cyan | provider chips: where to watch |
| `#c084fc` purple | a SPECIAL EPISODE, in the season modal - the very modal that carries this row |
| `--warn` #fb923c orange | staleness |
| `--danger` #f87171 red | destructive / negative gap |

Indigo was the only unassigned hue, so it is now "the action", declared as
`--act-*` custom properties on `.modal-primary-actions` rather than as global
tokens: it means "primary action in this group", not something site-wide.

Two things fall out of that audit and are worth keeping:

- **The chips drive their own states through `--tag-*` custom properties.** The
  base `.outbound-tag` rules are written once and read the variant's colour, so
  hover, press and the focus ring all follow the chip's own hue. That is what
  avoids a gold focus ring landing on a green chip while keeping ONE focus
  language. An unrecognised source falls back to neutral.
- **TVDB uses its own `#6cd491`, not `--good` `#34d39e`.** `--good` is the
  colour the compare button turns when a show is already added, and the watch
  button turns when a season is marked watched; painting a stateless link in
  the state colour would say "this is done". The residual cost is that an
  added-state compare button and the TVDB chip are both green in the same row.
  That was accepted knowingly on 2026-09-07, not overlooked.

### Three tiers, not one row of equals (same round)

Six same-sized buttons on one row say all six are equally worth doing. The row
is now read top to bottom as primary, actions, references:

- **The primary action holds its own line.** Not by stretching it:
  `flex-basis: 100%` on the button makes it a full-width bar. The line break is
  a separate zero-height full-width flex item (`.action-row-break`), which ends
  the line without touching the button's own width.
- **IMDb and TVDB are pills, not buttons** (`.outbound-tag`): same geometry as
  the provider chips so the modal keeps one vocabulary for "small labelled
  thing you can click", each in its source's brand colour (see the palette note
  below). Measured 8.83:1 and 7.92:1 composited, 30 px tall on desktop and
  36 px on a phone.
- **The lines split by verb.** Line one is what the modal DOES (compare, share
  card, share chart image); line two is where it GOES (permalink, then the two
  outbound chips). The four buttons do not fit one line in this column - they
  need 591 px of a 532 px heading column at 1280 - and the only ways to force
  it are shrinking the group ~11% below the site's control scale, or moving the
  row out of the heading to span the panel. Splitting by verb costs neither,
  and the owner picked it over both on 2026-09-07.

A pill shows only the site name, so **the accessible name carries what the href
actually points at** - "Season 1 on IMDb", "This series on TVDB" - set by
`setOutboundLabel`, which writes both `aria-label` and `title`. Every name
contains the pill's visible word, which is what WCAG's label-in-name asks for:
a speech user saying "IMDb" has to be able to hit it. The season modal used to
put that distinction in the visible text ("View season on TVDB →"), which is
why the JS writes it rather than the markup.

## Share chart image copies, it does not download (2026-09-07)

`deliverChartImage` tried the native share sheet first and fell back to a file
download. On a desktop that means a PNG in the downloads folder, or a Windows
share sheet asking which app to hand it to, when what people want is to paste
the chart into a message. Its neighbour "Share card" has always copied. So the
order is now clipboard, then share sheet, then download.

`copyImageToClipboard` resolves to `null` rather than throwing for every reason
the write can fail, because all of them are ordinary and all of them have a
working fallback: no secure context, no user gesture, an unfocused document
(`NotAllowedError`), no `ClipboardItem` constructor, or Safari refusing an item
built from an already-resolved blob. Only a build failure reaches the user as
"Image failed".

The confirmation is a lookup (`CHART_IMAGE_FLASH`), not a two-way branch. The
old label was `how === 'shared' ? 'Shared!' : 'Downloaded!'`, which would have
told a clipboard copy it had been downloaded.

**A trap worth remembering, found writing the tests for this.** The test helper
was `try { return fn(...) } finally { restore() }` with an async `fn`. That
returns the promise immediately, so `finally` restored every stub BEFORE the
awaited body ran, and the delivery chain hit Node's real `URL.createObjectURL`
with a stub blob. `await fn(...)` inside the try is the fix. A stub-restoring
helper around async code has to await, or it un-stubs mid-test.

## A saved scroll offset belongs to ONE view (2026-09-07)

## A saved scroll offset belongs to ONE view (2026-09-07)

`ScrollMemory` exists because the grid renders only after the index is fetched,
so at the moment the browser would natively restore scroll the document is
still skeletons and short: native `auto` restoration clamps a bottom-of-page
offset to that short height and strands a refresh in the middle. We take it
over with `history.scrollRestoration = 'manual'` and a sessionStorage offset.

What that missed is that an offset is only meaningful in the view it was taken
in, and sessionStorage outlives a navigation to another page. The route that
exposed it is entirely inside the app's own SEO surface:

1. read the "What a rating shape is" section at the very bottom of the app
   (~5,300 px down, so that is the saved offset);
2. follow one of its shape links to `shows/shape/declining/`;
3. come back through that hub's "Filter Declining shows in the explorer →"
   CTA, which links to `/apps/rising-shows/#shape=declining`.

The filter applied correctly and the visitor landed at 5,337 px with the count
line 4,606 px above the viewport and **zero** cards on screen. Measured, not
inferred - the whole flow reproduces headlessly by clicking the two real links
in one tab. `#shape=declining` is finder state rather than an element id, so
the existing "a real anchor wins" guard never fired.

Two things fix it, and both are needed:

- **The offset carries the view it was taken in** (`rising-seasons:scrollView`,
  written and cleared with the offset). `viewKeyFromHash` sorts the hash's
  params so `#sort=gap&gapDir=up` and `#gapDir=up&sort=gap` are one view, and
  a bare hash is `''`. Restoration is declined when the recorded view is not
  the current one. An offset with NO recorded view (a tab that stored one
  before this key existed) restores as it always did.
- **A fresh navigation into a non-default view lands on the count line.**
  The view key alone is not enough: a visitor already on `#shape=declining`
  who reads the same explainer and takes the same CTA comes back to the *same*
  view key and would be restored to the bottom again. Navigation Timing
  separates the cases - `navigate` is a link click or a typed URL, `reload`
  and `back_forward` are returns to a position the visitor already had, which
  stays ScrollMemory's to hand back.

Priority order lives in `settleInitialScroll`: a real element anchor, then a
fresh navigation into a filtered view, then the saved offset. "Filtered" is
`serializeFinderQuery(finderState).toString() !== ''` - the same serializer the
hash is written with, which omits every default, so there is no second
definition of what counts as a non-default view. The landing target is the
count line at `-70 px`, the same one paging has always used, which is what puts
the header clear and the first row of cards on screen.

Regressions to keep in mind when touching this: a refresh at the bottom of a
filtered view must still come back to the bottom, Back out of a show page must
return to where the visitor was, and a fresh visit to the unfiltered app in a
tab that holds a filtered-view offset must sit at the top. All three are
covered in `tests/app-features.test.js` alongside the two CTA flows.

## Shape hub copy is search-facing, and separate from the internal labels

The 14 hub pages under `shows/shape/` are the highest search-intent pages on
the domain, and until 2026-09-04 they took their title, heading and description
straight from the internal shape label: "Best Bad finale TV shows", "Best
Mid-peak TV shows". Nobody searches that. `HUB_SEO` in
`scripts/render-shape-hub.js` now holds the phrasing people actually use
("TV Shows With a Bad Final Season", "TV shows that ended badly"), with the
target query recorded alongside each entry as `intent` so a later edit can tell
whether the wording still aims at it. Membership, ranking and data are
untouched - only how the page describes itself.

Two entries are deliberately worded apart rather than merged: `big-finale`
(the run builds to a peak final season) and `saved-best-for-last` (the final
season is the highest-rated on a show with no overall trajectory) are close
enough that one phrasing would have had two of our own pages competing for it.

A shape added to `SHAPE_SLUGS` without a `HUB_SEO` entry falls back to the old
"Best <label> TV shows" template, and `render-shape-hub.test.js` fails on
exactly that fallback - so the failure means "this shape has no copy", not
"the page is broken".

The hubs were also reachable from one page only (the A-Z index, three clicks
deep). The app landing page now lists all 14 in its `.app-about` block, which
is where their internal links come from; `tests/static/internal-links.test.mjs`
allowlists them by slug, since the pages are generated at deploy and gitignored.

## Data loading architecture (2026-08-15 lazy-extras redesign)

**The app fetches exactly one dataset file at boot.** Nothing else. (That
file was `data-index.json` when this was written; since the 2026-09-08 F08
split it is `shows-index.json` - see "The browser stopped downloading the
season catalogue" below. Everything about the extras redesign here still
holds.) The old flow ALSO fetched `data/show-modal-extras.json`
(67.5 MB raw, ~21.5 MB wire) "in the background" right after the grid
rendered, which meant ~102 MB raw pushed at every visitor whether or not
they ever opened a modal (TESTING-AUDIT.md defect 30). Measured over a
local no-gzip server (CDP Network events, cache disabled):

| | boot bytes | first modal open |
|---|---|---|
| before | 103,506,487 (extras 64.4 MB + index 32.75 MB + ~1.6 MB code) | 4,495 (detail file) |
| after | 35,978,695 (index + code only) | 10,023 (detail file incl. extras) |

How: `scripts/split-data.js` now reads `data/show-modal-extras.json`
(when present beside `data.json`, which it always is in `build:site`
because `fetch-data.js` runs first) and merges each series' slice -
`cast`, per-season `ov`, per-episode `eps` map - into that series'
`data/detail/<seriesId>.json`. It stamps `extrasInDetail: true` into the
index; `js/app.js` treats that flag as a contract never to fetch the
monolith (`loadExtrasOnce()` early-returns on it). `ensureDetail()`
applies `detail.cast` / `sRec.ov` / `sRec.eps` alongside the episodes,
so a modal renders complete on first open from one ~10 KB fetch.

**Legacy fallback, kept deliberately:** against artifacts split before
the merge existed (index without the flag) or an unsplit `data.json`
served as the index, `loadExtrasOnce()` fetches the whole monolith - on
first modal open only, never at boot. The re-render-in-place logic
(reopen the visible modal via `fromHistory: true` once extras land)
belongs to that path.

**Pipeline contract, unchanged:** artifact NAMES and the release
(`rising-shows-data`: `data.json.gz` + `show-modal-extras.json.gz`) are
untouched. `data.json` and `show-modal-extras.json` are still built and
uploaded exactly as before; `build-show-pages.js` still reads both.
`data-index.json` + `data/detail/*` remain deploy-time build artifacts
(never on the release, never in git). If the extras file is absent when
split-data runs, output is byte-identical to the pre-merge format (no
flag, plain detail files) - pinned by tests.

**Perf budget now counts the dataset.** `tests/browser/suites/perf.mjs`
used to exclude rising-shows dataset URLs from the byte budget as a
workaround; boot data is now intentional and bounded, so the budget is
code + index and an eager-extras regression (+67 MB) trips it. Clean clone
(no dataset) measures ~1.6 MB and passes. The budget was 52 MB against the
35.98 MB season index; after the F08 split it is 26 MB against ~18.25 MB, so
a revert to the season index (+17 MB) also trips it - leaving the old ceiling
would have let the whole saving be handed back unnoticed.

**Index slimming was considered and rejected** (2026-08-15; SUPERSEDED
2026-09-08 - the answer was not to slim the season file but to stop sending
it, see the F08 entry below): no field of `data-index.json` dominates
(largest is `poster` at 8%), and nearly all 27 per-match fields feed the
grid/filters/sort. Stripping the few
marginal ones (`confidence`, `driftNote`, `firstRating`/`lastRating`)
would save under 4 MB raw (much less compressed) against real breakage
risk in buildShowAgg's dual-shape contract. The 34 MB raw index is
~4.3 MB brotli in production.

## Shapes and unfinished seasons (2026-08-22)

Every detector treated the last RATED episode as the finale, and
`tagSavedBestForLast` treated the highest-numbered season as the final
one, so a show three episodes into a new season was being told it had a
"big finale" or "saved the best for last". 98 big-finale and 61
bad-finale tags sat on partial 2025-26 seasons; 360 multi-season shows
had a whole-run shape that hinged on one.

A season is now flagged `inProgress` when it is the series' highest
numbered season, it still had an episode RATED this year, and either (a)
`title.episode.tsv` lists an episode numbered after our last rated one
(374 seasons), or (b) IMDb lists no more episodes than we have ratings
for and it has under 60% of the PREVIOUS season's rated episodes (35
more). 409 seasons in total, every one of them a 2026 season. An in-progress season
never receives big-finale, bad-finale or u-shaped, its series is skipped
by both series-level tags, and `deriveShowShapes` takes an optional
4th options arg so the whole-show trajectory is not labelled off it
either (the 3-arg call still means "finished").

The recency test is anchored on the season's LATEST rated episode, not on
`seasonYear`, which is its earliest. Anchoring on the earliest was this
rule's one real defect, found in the pre-merge closeout: a 2025 season
that finished in 2025 satisfies `seasonYear >= buildYear - 1` for the
whole of 2026, so any such season with an unrated tail (most of them,
since nobody rates the finale of an obscure show) was called "still
airing" all year. That was 223 demonstrably finished seasons of the 747
then flagged, 102 of which lost a label they had earned. Switching to the
latest rated year drops all 223 and keeps 51 of the 51 flagged seasons
whose own episodes clear 50 votes. The residual cost is one well-rated
season (Cooper & Fry S1, 4 rated of 8 listed, last rated episode 2025)
that is probably still airing and is no longer flagged: a season whose
newer episodes have no ratings yet is invisible to this rule. Rule (b)
gained its listed-count guard in the same pass, because a rated count on
its own reads a sparsely-rated long season as a short one (MasterChef
Australia S18: 17 rated of 60 listed).

Signals that were tried and rejected:

- **The listed-episode tail alone.** 5,960 seasons have one, going back
  to 1932; without the recency guard it means "IMDb knows about an
  episode we have no rating for", not "still airing".
- **Comparing to the median season length.** It flags shows that simply
  ended shorter (Criminal Minds S19, King of the Hill S15). Comparing to
  the PREVIOUS season flags neither and still catches Jujutsu Kaisen S3.
- **Finale votes far below the season median.** It flags 85 more seasons
  but misfires on complete seasons whose finale is merely newer (My Hero
  Academia S8, One Punch Man S3), which would strip labels from seasons
  that really did end.

Residual false negatives, by design and measured: a season IMDb lists
only up to the episode that has aired, when that is already >= 60% as
long as the previous season, stays unflagged; and so does a season whose
2026 episodes have not been rated yet (its latest rated year is still
2025). The second is the price of the precision fix above and costs one
well-rated season on this build.

Two related detector fixes shipped with it. `isBigFinale` rounded its
margin to 1 dp, which is right for 1-dp episode ratings but made the
effective threshold 0.05 when `deriveShowShapes` feeds it 2-dp season
averages (79 of 652 show-level big-finale shows led by under 0.1); it
now rounds at 4 dp. `isRising` accepted a perfectly flat curve while
`isDeclining` never did; it now needs one real increase, which is what
the chip's "kept climbing" copy claims (299 flat seasons, 58 shows).

Catalogue effect, measured by running master's classifier and this one
over the identical episode data (so the two differ only by these rules):

| shape | seasons before | after | show-level before | after |
|---|---|---|---|---|
| big-finale | 12,167 | 12,097 | 652 | 551 |
| bad-finale | 4,690 | 4,652 | 423 | 411 |
| u-shaped | 3,104 | 3,071 | 387 | 374 |
| rising | 2,905 | 2,606 | 3,238 | 3,180 |
| shape-drift | 1,654 | 1,599 | 1,654 | 1,599 |
| saved-best-for-last | 1,555 | 1,514 | 1,554 | 1,513 |
| consistent, declining, front-loaded, mid-peak, rebound, rollercoaster, slow-burn | unchanged | unchanged | unchanged | unchanged |

161 shows change dominant shape and 229 change their shape set at all.
The show-level big-finale drop is mostly not the in-progress rule: 79 of
the 101 are the 2 dp margin fix below.

### A badge decided by a partial season now says "Still airing" (2026-09-13, audit N-2)

The rule above withholds the finale shapes, but the shapes that survive are
still computed over the partial season's average, and until this round no
surface said so. The flag also stopped at the show fold: `shows-index.json`
carried no trace of it, so the card could not have said it if it tried.

Measured on the 2026-09-08 `data.json` with the real `computeDominantShape`,
once with every season and once without the in-progress one: 517 shows have an
in-progress newest season, 158 of them carry a dominant badge, and **92 of those
158 would read differently without the partial season** (a different shape or
none). 59 of the 517 partial seasons have 3 or fewer rated episodes. Examples:
Ted Lasso (463,611 votes) Declining on five episodes of season 4, Consistent
without them; Family Guy Front-loaded vs Bad finale without season 24;
Star Trek: Strange New Worlds Front-loaded on seven episodes at 6.16, no badge
without them; Frieren Consistent vs none. The audit's figure was 141 of 161;
it did not reproduce with this method, and 92 of 158 is the number measured.

**The formula is unchanged, deliberately.** What has aired is real data, and a
rule that dropped the partial season would hide a collapse that is already
visible (Strange New Worlds). The fix is presentation:

- `split-data.js` stamps `inProgress: true` on the airing season's
  `seasonAvgs` entry in `shows-index.json` (only where true; the 517 flags cost
  9,306 bytes raw on a 16,747,212-byte file, and no measurable brotli). `airingSeasonOf(row)` reads the LAST entry
  only, because build-data can only flag the newest season.
- Finder card and list row: a hueless **Still airing** chip beside the badge
  (`makeAiringTag`), and the badge tooltip starts "Provisional: season N is
  still airing." It composes with the low-confidence note. No chip on a tile
  without a badge: nothing is presented as settled there.
- Show modal: the chip in the shape row; the season row and the season modal
  subtitle add "still airing"; the degraded (detail-failed) season rows keep
  the flag.
- Static page: a "Status: Still airing" line in the hero stats and a Still
  airing marker in that season's header. Hub membership, the CTA, JSON-LD and
  the OG text are unchanged.
- Not the exports: the Kometa and MDBList files list seasons by their own
  season-level shapes and confidence, where the finale shapes are already
  withheld, and a "provisional" notion has no field in either format.

The chip is neutral on purpose (see "Every hue in this app already means
something"): `--muted` on a solid `--border-strong` edge, 8.07:1 on
`--surface` and 7.54:1 on `--surface-2`, and solid so it cannot be mistaken for
the dashed low-confidence treatment.

Pinned by `split-data.test.js` (flag on the right season only, absent
elsewhere), `render-show-page.test.js` and `app-features.test.js` (Ted Lasso's
real averages: the shape stays Declining, every surface labels it), and a
data-gated `shows-index-parity.test.js` check that the show index flags exactly
the seasons the season file does, and only ever the newest.

## One definition of "avg episode" (2026-08-22)

The show modal computed an unweighted mean of the per-season averages
while `buildShowAgg` (cards, list rows, static pages, related-show meta)
used the episode-weighted mean, so a 3-episode season counted as much as
a 24-episode one. The two disagreed at 1 dp for 2,784 of 10,592
multi-season shows and flipped the Above-IMDb verdict for 162 (Master of
None read 7.97 on its card and 7.6 in its modal, 8.0 on its page).

`weightedAvgEpisode` / `seasonRatedFold` in `js/app.js` are now the only
implementation on the browser side, feeding the modal stats, the share
card, the share image and `computeShowRelated`. They fold
`ratedCount`/`ratingSum` when present (build-time truth that survives a
failed detail fetch) and per-episode ratings otherwise, skipping unrated
episodes. The modal's Above-IMDb pill reads the precomputed `aboveImdb`
list rather than recomparing, so rounding can never split the two
surfaces. Precision is 2 dp everywhere.

## Related shows: gates before ranking (2026-08-22)

One shared genre string used to be enough to qualify, and a shared shape
outranked everything else. That is how Survivor recommended Thomas &
Friends, King the Land (a Korean romance) recommended four anime, and
Would I Lie to You? recommended CoComelon Lane and a 101-vote web
series: they shared "saved best for last" and one genre word.

Three gates now run before ranking: animation matches animation (the
`Animation` genre), unscripted matches unscripted (`Reality-TV`,
`Game-Show`, `Talk-Show`, `News`), and series votes must be within 20x
either way. Ranking is genre overlap (capped at 3) first, then shared
shapes, then the gap distance, then popularity; the row still names the
shared shape.

Measured over a 608-show sample spanning the popularity range: no show
lost coverage (0 dropped below 4 results, the "N more" threshold), 583
of 608 changed their top four. Breaking Bad now leads with Mr. Robot,
The Wire, Ozark and Fargo; Would I Lie to You? with Mock the Week and
Have I Got News for You; Survivor with Australian Survivor and Naked and
Afraid XL. The evaluation harness lives in the session scratchpad and is
reproducible by loading `js/app.js` in the same vm sandbox the tests use
and running `computeShowRelated` over the real `data-index.json`.

## Accessibility patterns worth keeping (2026-08-22)

- **A `<th role="button">` is not a sortable header.** The role replaced
  the column-header semantics that `aria-sort` hangs off (9 critical axe
  violations). The pattern that works: `<th scope="col" aria-sort=...>`
  containing a real `<button>`.
- **Sorting rebuilds the table, so restore focus.** Activating a header
  destroyed the element the user was standing on and dropped focus to
  `<body>`; `handleFinderHeaderActivate` now re-focuses the same
  column's button after the render.
- **A control inside a control.** The show modal's season rows were
  `<li role="button">` containing the season's shape-pill buttons (30
  serious violations). The season number is now the real button, the
  `<li>` keeps a plain click handler for the convenience of clicking the
  row, and the pills are siblings.
- **`--muted-2` was below AA.** #6f7785 measures 3.77:1 on `--surface-2`
  and 3.26:1 on `--surface-3`; it is now #8b93a3 (5.52 / 4.76).
- axe (WCAG 2 A + AA) is clean across finder, list view, advanced
  drawer, show modal, season modal, compare overlay, changelog and the
  shortcuts popover at 1280 and 390.

## Layout gotchas (2026-08-22)

- **`overflow: hidden` on a table cancels `position: sticky` inside it.**
  The list view's horizontal scroller needed the rounding moved from the
  table to the wrapper before the sticky show-name column would stick.
- **The list table needs ~1,120 px** and the page pins
  `overflow-x: hidden`, so between 641 px (where the stacked mobile
  layout ends) and ~1,130 px the extra columns were not merely off
  screen, they were unreachable. It now lives in a focusable
  `.finder-table-scroll` region.
- **Above-the-fold budget.** The first show card started 920 px down at
  1280x900 and 1,099 px down at 390x844. After trimming the hero, making
  the 13-chip shape strip a single swipeable rail under 900 px, tightening
  the mood rail and moving the Kometa CTA below the grid: 720 px and
  644 px. Re-measure with the probe in the session scratchpad if this
  area is touched again.

## Two legitimate series counts (2026-08-23)

34,692 and 34,615 both describe the same build and neither is stale. 34,692 is
the number of distinct series in `data.json` / `data-index.json` (and, until
2026-10, of static pages generated; now only the top 2,000 get one). 34,615 is what the Finder lists, because
`buildShowAgg` (finder-lib.js) drops a series with no numeric `seriesRating`.
Verified on the 2026-08-22 build: exactly 77 series, and the cause is the same
for all 77 (no season record carries a `seriesRating`; none of them is missing
votes or episodes instead). They are not lost anywhere else: 20 of 20 sampled
had their static page on disk and correctly omitted the `aggregateRating`
from the TVSeries JSON-LD rather than emitting a null. Since 2026-10 none of
them has a page (they never make the curated cut); their A-Z row links to the
title on IMDb, because an app deep link would open nothing.

Keeping them out of the grid is deliberate: the gap (`avgEpisode - showRating`)
is the Finder's headline metric and the show-rating filter, the gap-direction
segments and the hidden-gems rule all read `showRating`. A row with a blank in
that column cannot be sorted or filtered on the thing the app exists for.

## Shared compare links are read-only against storage (2026-08-23)

`applyPendingCompareIds` deliberately did not call `Compare.save()`, on the
reasoning that a link someone else sent should not overwrite the visitor's own
comparison. That held only until their FIRST edit: `add` / `remove` / `clear`
each call `save()`, which wrote whatever was in memory, i.e. the imported set.
Removing one show from a friend's link (the most natural first move) silently
replaced a set the visitor may have spent real time building, with no warning
and no undo. Confirmed in the browser before the fix.

Now `Compare.imported` is set when a link arrives AND the visitor already has a
different stored set. While it is on, `save()` is a no-op, so every edit is
in-memory only, the overlay carries a note saying so and naming how many shows
their own comparison still holds, and "Keep this comparison"
(`Compare.keepImported()`) is the single explicit action that adopts it. A
visitor with no stored set is not put in that mode, so a first-time follower of
a link keeps their edits as usual. Pinned by three tests in
`tests/app-features.test.js`.

## Escape steps back, it does not dump the stack (2026-08-23)

Only one modal is on screen at a time: drilling from a show into a season
CLOSES the show modal and opens the season one, with `modalViewHistory`
remembering the step. Escape used to read as "close the topmost thing", which
dropped a reader who had drilled in two levels all the way back to the grid,
while the back arrow sitting in the same corner offered to return to the show.
Escape now performs exactly the back arrow's step and only closes when the
history is empty, so a deep link to a season still closes straight out. The x
button and a backdrop click still leave outright, which is what makes the two
affordances distinct rather than redundant.

`goBackModalView` passes the original opener through as `opts.restoreFocus`.
Without it, stepping back re-opens a modal at a moment when `document.
activeElement` is `<body>` (the previous modal is mid-close), so the eventual
close dropped keyboard focus on the body instead of the card the reader started
from. That bug predates the Escape change for the back arrow; the Escape change
just made it the common path.

## One provider vocabulary, and the global that nearly broke it (2026-08-23)

`scripts/providers-lib.js` is the single definition of the streaming vocabulary:
`normalizeProvider` (plan and channel variants to a brand), the mainstream
`MAINSTREAM_PROVIDERS` set, `normalizeProviders` (the display list: normalized,
filtered, de-duplicated, in order) and `isMainstreamProvider`. Consumers are
`build-data.js`, `render-show-page.js` and `js/app.js`, which reaches it through
`window.RisingShowsProviders` because `index.html` loads it before `app.js`.
Until this round the app held its own copy of the list and the renderer its own
copy of the filter, so the surface this round set out to make consistent had
three editable definitions. Verified over all 34,692 series: the app's display
list and the string on the static page agree for every one, 11,188 rows each.

**The app has no local fallback on purpose.** A fallback list would be the
second definition again. If the script fails to load, provider chips and the
modal's Watch on row do not render and nothing else changes.

**These are classic scripts sharing one global scope.** `providers-lib.js` first
shipped with a top-level `const API`, which `finder-lib.js` also declares, so
the file died at parse time with "Identifier 'API' has already been declared"
and `window.RisingShowsProviders` never existed: every provider chip vanished
silently, and only the browser suite's "no JS errors" check caught it. The file
is now wrapped in an IIFE so it leaks nothing. `integrations-lib.js` avoids the
same trap by being `type="module"`. Any new classic script here must do one or
the other.

## Keyboard focus in a scroll-snap rail (2026-08-23)

The mobile shape strip is `overflow-x: auto` with `scroll-snap-type: x` and
`scroll-snap-align: start` on each chip. A snap container REJECTS a scroll
position between two snap points, which is why both the browser's own focus
scrolling and `scrollIntoView({inline: 'nearest'})` left the widest chip
("Saved best for last", 225 px in a 353 px strip) cropped by 30 px: measured
directly, `scrollLeft += 41` read back unchanged. Scrolling so the focused
chip's own start edge meets the scrollport IS its snap point, so it sticks, and
it is what a chip rail should do anyway.

Two details that cost time: the adjustment has to run a frame later, because the
browser performs its own focus scroll AFTER the focusin handler and simply
overwrites an earlier one; and the target is the scrollport, which for a scroll
container is the padding box, so the strip's padding must not be added to it.
`chipScrollDelta` is a pure function for that arithmetic and is unit tested;
the browser suite tabs the whole strip at 390 px and asserts nothing is cropped.

## Rounding a one-decimal average (2026-08-23)

IMDb ratings carry one decimal, so a show's episode sum is exactly a multiple of
0.1 and its mean can land exactly on a .005 boundary. A double cannot represent
8.185, so which way `Math.round(x * 100) / 100` goes depends on the last bit,
which depends on the order the sum was accumulated in. The app folds per-season
`ratingSum` values from the index; the static page folds raw episode ratings
from data.json. Same total, different order, different answer: 545 shows read
0.01 apart between page and app, 7 of them differing in the tenth that the page
actually prints (The Boys: 8.18 against 8.19).

All three folds (finder-lib's `buildShowAgg`, app.js's `weightedAvgEpisode`,
render-show-page's `computeOverallAvgRating`) now go through integer tenths -
`Math.round(sum * 10)` is exact for this data - so the result cannot depend on
accumulation order. Verified: 0 shows differ at 2 dp, and all 32,325 pages that
print the number agree with the app.

## Highlight badges: one rule, two levels (2026-08-23)

The show modal marks a show's best and worst season; the season modal now marks
a season's best, worst and most-rated episode, and both levels also mark the
most-rated season. All of it runs through one helper, `pickHighlights(items)`
in `js/app.js`, because the questions are identical and two copies would drift
the way the provider list did.

What the helper refuses to answer matters more than what it computes:

- **Fewer than two rated items: no best, no worst.** A single-season show and a
  single-episode season have no contest. This was already the rule for the
  season badges and now covers episodes too.
- **All ratings equal: no best and no worst.** Otherwise the same entry gets
  badged both. Real case: Another Self season 2, where all eight episodes sit
  at 9.6 - it correctly shows only a most-rated badge.
- **Votes missing, all equal, or zero: no most-rated badge.**
- **Ties keep the earlier entry.** Both callers pass ascending season/episode
  order, so the first of two equal peaks wins deterministically instead of
  depending on which one a sort left last.

Most rated is popularity, not quality, so it is an independent badge rather
than part of the best-or-worst either-or: Breaking Bad season 5 is both, and
Ozymandias (506k ratings) is the most-rated episode of a season whose best is
Felina. It is coloured `--warn` for that reason - not the yellow of best, the
red of worst, or the green of watched.

**There is no per-season vote total in the payload.** `minVotes` on an index
record is the LOWEST episode vote count in that season, a build-time floor used
for filtering, not a sum. The most-rated season is therefore folded from the
per-episode data the modal has already loaded (`seasonVoteTotal`), which means
it is the one badge that a failed detail fetch removes. Best and worst survive,
because they come from the index-backed averages in `buildBestSeasonMap`. This
is deliberate: no pipeline change, and the degraded modal stays honest.

**Every `.modal-episodes li` is its own grid, not a row of a shared one.** A
flag column appended at the END of a flagged row therefore pushed that row's
rating and vote count left while unflagged rows kept theirs at the edge, and
the numbers went visibly ragged down the list. Two things fix it together: the
flag column sits BEFORE the ratings, and the cell is emitted on every row of a
flagged season (empty cells collapse to zero width). The `has-flags` class on
the `<ul>` is what turns the fourth column on, so a season with nothing to flag
keeps the old three-column layout with no dead gutter - and it has to be
toggled off again, since the list element is reused across seasons. Verified at
1280 and 390: rating right edges identical on flagged and unflagged rows
(955.1 px and 345.5 px respectively).

On phones the flag labels wrap to two lines inside a 3.3rem cap rather than
squeezing the title further; the ratings stack beside them is already three
lines tall, so the rows do not grow.

## Gotchas

- **A missing numeric guard NaN-poisons whole-series folds.** Defect 15:
  `split-data.js` summed `e.rating` for the `aboveImdb` fold without a
  `typeof === 'number'` guard, so ONE unrated episode made the sum NaN
  and silently dropped the series from the badge list (`NaN > x` is
  false). Fixed 2026-08-15 with the same rated-only guard every sibling
  fold (`ratedCount`/`ratingSum`, `buildShowAgg`) already used;
  regression-pinned in `tests/split-data.test.js`. Any new fold over
  episode ratings must skip unrated episodes.
- **`data-index.json` and `data/detail/` only exist after split-data
  runs.** `npm run fetch:rising-shows-data` downloads `data.json` +
  extras but does NOT produce the index; run
  `npm run build:rising-shows:split` (or `build:site`) before serving
  the app locally, or the finder shows its data-missing message.
- **The extras monolith's season keys align with `matches` seasons**
  because `build-data.js` writes both in one pass; split-data merges by
  `String(m.season)` lookup and silently skips extras for series/seasons
  not in `data.json` (e.g. shows that fell below the vote floor).
- **A `\d` inside a browser-suite template literal is just `d`.** The checks
  in `tests/browser/suites/*.mjs` build their expressions as template
  literals, so a regex written `/[^\d]/` reaches the page as `/[^d]/` and
  quietly matches the wrong thing - `parseInt` then returns NaN and the check
  fails for a reason that has nothing to do with the app. Source must carry
  `\\d` (as the existing `([\\d,]+)\\s+shows?` check does). Cost one
  debug cycle on the badge checks, 2026-08-23.
- **The vm test harness (`tests/app-features.test.js`) reaches only what
  `window._rsTestExports` lists** at the bottom of `js/app.js`. Watched
  and Compare were unreachable until exported there (2026-08-15); their
  localStorage contract (`rising-seasons:watched` / `:compare`, legacy
  namespace kept on purpose for pre-rebrand sync data) is now pinned.

## What the 2026-08-22 audit found, and how it is pinned now

Every defect below is fixed; each bullet names the regression that would catch
it coming back. Browser checks live in `e2e/audit-2026-08.mjs` (run by
`tests/browser/run.mjs`), unit checks in `tests/`.

- **The finder used to overwrite user input when the index landed.** `load()`
  runs `applyStateFromURL()` after the ~34 MB fetch, so anything typed into
  `#finderSearch` during a 10-17 s throttled boot was wiped. It now reads the
  live input value first and merges it into `finderState` when the hash carries
  no `q=`, then writes the hash. The box also reports itself: the count line is
  the `aria-live` region and shows "Loading show index (N of M MB)...", and the
  input carries `aria-busy` until the data is in. Content-Length is the
  compressed size on a real deploy, so the "of M MB" half only appears when the
  body arrived uncompressed. Pinned by the throttled-load checks (3 MB/s with
  `Network.emulateNetworkConditions`, typing mid-load).
- **Rating sorts have a documented vote floor.** The dataset floor is 5 votes
  per episode, so `sort=avgEpisode` / `sort=showRating` opened on 7-vote titles
  at 10.0. `RATING_SORT_VOTE_FLOOR = 1000` in `scripts/finder-lib.js` now banks
  sub-floor rows below every row at or above it (both directions), only while
  the votes filter is at "Any"; the result count is untouched and the
  active-filter bar carries a "Ranking: 1,000+ votes first" note. The
  "Above IMDb" badge has the same 1,000-vote floor (`ABOVE_IMDB_MIN_VOTES`), so
  a 125-vote show whose fans rate every episode 10.0 no longer earns it; the
  modal pill reads PR #435's precomputed `aboveImdb` list and then applies that
  floor, so the pill and the grid badge cannot disagree.
  `filterAndSortRows` uses the same comparator, so a rating-sorted Kometa preset
  matches the Finder. Pinned by `tests/finder-lib.test.js` (floor active/inactive,
  both directions, export path) and a browser check on the first page.
- **Edge dataset shapes reach the error panel.** `validateDataset` runs inside
  `load()`'s try/catch: a non-array `matches` errors, records missing
  id/title/season are dropped with a console count, and an empty result errors.
  `[]` and null titles used to throw past the catch and leave eight skeletons up
  forever. Pinned by `tests/app-features.test.js` and two intercepted-index
  browser checks.
- **Detail-file failure is visible.** A modal whose `data/detail/<id>.json`
  failed says so and offers a Retry that really refetches (`ensureDetail`
  evicts failed fetches, so it is a real request). Both rounds of 2026-08 work
  built this: the audit's dynamic line and PR #435's static `#modalDetailError`
  / `#showModalDetailError` boxes. The merge keeps ONE of them, the static
  boxes, and `showDetailError` / `clearDetailError` add and remove a
  `modal-detail-error` marker class so the audit's D7 browser check (which asks
  whether a notice is up, and whether Retry cleared it) still addresses it.
  Season counts come from the index either way: `seasonRatedFold(m).count`
  falling back to `seasonEpisodeCount(m)`, so no row reads "0 eps" and no
  subtitle reads "0 episodes". Pinned by a browser check that 404s
  `data/detail/*` with the cache disabled.
- **Esc steps back one modal level.** From a season opened out of a show modal,
  Esc now calls `goBackModalView()` when `modalViewHistory` is non-empty and
  only closes at the last level; the shortcut legend says so.
- **The pager focus ring paints.** `.pager .page-btn:focus-visible` needed its
  own `!important` to beat the base rule's `box-shadow: none !important` (which
  exists to beat main.css). Pinned by a browser check that Tabs onto a page
  button and reads the computed shadow.
- **Season rows are a clean list.** `#showModalSeasons` children are plain
  `<li>`s again; the keyboard entry point is a real `<button class="ss-num">`
  (styled back to a plain label: main.css paints every button an inset 1px #555
  ring and a 3.25rem line-height, so `.ss-num` counter-pins colour, height,
  line-height and box-shadow). Clicking anywhere in the row still opens the
  season. That cleared axe `list` and `nested-interactive`; seeded axe scans of
  the finder, both modals and the Kometa builder at 1280 and 390 are part of the
  e2e suite and must stay at zero serious/critical.
- **Search terms are trimmed on both sides of the hash.** `parseFinderQuery`
  trims, and `writeFinderStateToURL` now delegates to `serializeFinderQuery` in
  finder-lib, so app, export pipeline and tests share one serialisation.
- **Contrast:** `.footer-meta` was 4.41:1; it uses `--footer-meta-ink`
  (#858d9c, 5.96:1). On the Kometa page `--muted-2` was under 4.5:1 for
  `.kometa-help`, `.kometa-shape-count` and YAML comments, `<small>`/`<strong>`
  inherited main.css greys, and in-text links were colour-only; all scoped fixes
  under `body.rising-shows-app`.
- **Scripts are `--help` safe now.** `split-data.js`, `export-integrations.js`
  and `build-show-pages.js` print usage and exit 0 for `--help`/`-h`, and exit 2
  on an unknown argument, before any file work. They used to run their full job
  on any argument: `--help` rewrote data-index.json plus 34k detail files, the
  tracked `exports/` tree, and the 34k generated pages respectively. Pinned by
  `tests/script-args.test.js`, which spawns each script in a throwaway app tree
  that HAS a data.json and asserts the tree is byte-identical afterwards.

## More gotchas (2026-08-22)

- **Detail fetches are served from HTTP cache, so failure injection must
  disable the cache.** `interceptNetwork` on `data/detail/*` did not fire for
  a show opened earlier in the same profile; use a fresh profile or
  `Network.setCacheDisabled`.
- **Script focus is not `:focus-visible` in headless Chromium.** Calling
  `el.focus()` after a navigation leaves `matches(':focus-visible')` false, so a
  focus-ring check must move focus with real Tab / Shift+Tab keys first.
- **`cdp.evaluate` returns the string when the expression is already
  `JSON.stringify(...)`.** The e2e file wraps it and re-parses; calling
  `.then(JSON.parse)` on the raw helper throws on "[object Object]".
- **A collapsed `<details>` still reports a laid-out height** for its content in
  this Chromium (content-visibility), so "is the rail collapsed" must use
  `checkVisibility()`, not `getBoundingClientRect().height === 0`.
- **The sitewide back-to-top FAB becomes the modal's scroll-to-top in modal
  mode** (`assets/js/back-to-top.js` moves it into the panel; app.js keeps it
  out of `inert`). The modal close button is now `position: sticky` on phones,
  so it is no longer the only way back to it.

## What's new: signal vs noise (2026-08-22)

A daily refresh is mostly long tail. The 2026-08-22 entry added 21
seasons, 19 of them with under 1,000 ratings (four under 50), and all
ten of its "notable rating swings" were titles with 16 to 363 votes
moving on a handful of new ratings; two adult titles appeared in the
added/removed lists. The changelog data is unchanged (the pipeline still
records everything); the modal now ranks each list by series votes,
shows what clears 1,000 votes (falling back to the three best-known when
nothing does), never shows adult titles, and closes each list with
"and N more with few ratings".

## Provider vocabulary (2026-08-22)

TMDB hands back 237 distinct US provider strings, including three
spellings of BritBox and a `"Britbox Apple TV Channel "` with a trailing
space. `scripts/providers-lib.js` is now the single normalizer, shared by
`build-data.js` (as before) and by the static page renderer (which used
to print the raw vocabulary). Both surfaces show the same 9 mainstream
brands; 5,675 pages lost a "Streaming (US)" row that had listed only
aggregators and FAST tiers.

## The daily refresh was gated on the WHOLE repo's tests

`refresh-rising-shows.yml` ran `npm test` before uploading the release asset,
so a failing test in ANY other app stopped the data refresh. That
is what happened on 2026-08-23 and again on 08-28 through 08-31: an fpl-planner
test failed, the job stopped before the upload, and the live site served
2026-08-27 data until 09-01 with nothing on the page saying so (the staleness
badge only fires at 30 days). The changelog shows it plainly: entries jump from
08-27 to 09-01, then catch four days up at once.

The step now runs `npm run test:rising-shows && npm run test:static`. What it
actually needs to protect is the artifacts this job commits (the changelog, the
Kometa and MDBList exports, the split index) plus the site-wide static
invariants the generated pages feed. The rest of the estate is gated on every
PR and every push to master, which is where it belongs.

## A cache-hit guard has to test the file the CONSUMER needs (2026-09-12)

The browser CI job (then `browser-tests.yml`, since 2026-09-14 the
`browser-shard` jobs of `ci.yml`) downloads the gitignored dataset, splits it,
and caches the result. 64 assertions across three suites are gated on it being
present; without it they SKIP, and a skipped assertion is a green shard that
checked nothing.

Two halves drifted apart and stayed broken for a week:

- the cache `path:` list held `data.json`, `data-index.json` and `data/`, but
  NOT `shows-index.json`, the file the finder actually boots from (it landed in
  PR #509 and nobody added it to the list);
- the "do I already have it?" guard tested `data-index.json`, which the cache
  DID restore.

So every run after the first cache save restored a dataset the app could not
boot, declared a hit, skipped the rebuild, and silently skipped all 64
assertions. Run 34672062079 shows it plainly: `dataset restored from cache`
immediately followed by 21 `no show data` skips. The a11y contrast regression
above shipped straight past four green browser shards because of it, and the
first local run against real data caught it in eleven minutes.

**Three more ways the same step made CI check less, fixed 2026-09-14** (CI
audit; the shell is still pinned by `tests/static/ci-rising-shows-dataset.test.mjs`):

- **The cache restored OVER a tracked file.** The `path:` list cached the whole
  `apps/rising-shows/data` directory, which also holds the committed
  `season-overviews.json`. A restore replaced the pull request's copy with
  whatever the cache had saved, so a change to that file was tested against a
  stale version. The list now names the split outputs file by file, and the
  test fails if any cached path covers a tracked file (`git ls-files`).
- **The key was the run id.** It could never hit exactly, so every run saved
  another ~100 MB entry and evicted other caches under GitHub's 10 GB limit.
  The key is now `data-release.json` (the committed pin) plus the two scripts,
  which changes only when the refresh bot publishes new data. Measured on PR
  #542: a hit restores in 2-4 s per shard, a miss costs 8-13 s (download,
  split, save). A cache saved inside a pull request is visible to that pull
  request only, and pushes to master no longer run the shards, so ci.yml's
  push-only `dataset-cache` job keeps the entry warm on master. That job
  cannot see a data refresh, though: the bot merges with GITHUB_TOKEN, and that
  push starts no workflow, so after #543 (2026-09-14) the new pin went
  uncached on master for two hours, until the weekly scheduled run saved it.
  `refresh-rising-shows.yml` now warms the new pin through the same action, on
  master, after the upload writes `data-release.json` and before it opens the
  pull request.
- **The real-catalogue unit tests never ran on CI.** `shows-index-parity`
  (seven tests) and `finder-moods` (three) skip without the dataset, and the
  unit job never had it, so they ran only on machines with the data. The
  unit job now restores it through the same composite action
  (`.github/actions/rising-shows-dataset`), and its summary names every
  skipped test, which is how this surfaced: "all 6789 passed (17 skipped)" on
  CI against 6 skipped locally.
- **Preparation was `continue-on-error`.** A failed download turned the 64
  assertions into skips and the shard stayed green. It is a normal step now,
  and the shards run in CI mode (`BROWSER_TEST_CI=1`), where any precondition
  skip is a failure. The built SEO show page the audit suite visits is built
  per shard with `build-show-pages.js --only=tt0903747`, which writes that one
  page, byte-identical to the full build's, instead of skipping.

Fixed on both halves: `shows-index.json` is cached by name, and the guard tests
what the suites test (`shows-index.json` + `data-index.json` + `data/detail`),
with a middle branch that splits a cache holding only the raw download rather
than re-fetching 111 MB. `tests/static/ci-rising-shows-dataset.test.mjs` extracts
the real shell out of the workflow and drives it against canned trees with a
stubbed npm, and derives the required cache entries from `split-data.js`'s own
`paths()` helper, so a new split output that nobody caches fails there. Five of
its seven assertions fail against the pre-fix workflow.

The transferable rule: a cache-hit guard must test the artifact the CONSUMER
needs, and the cache must carry everything the producer writes. Checking a file
that is merely cheap to stat turns a partial restore into a silent skip.

## The shipped dataset is checked now, in the only place it can be

Two facts had to meet before this was worth writing down. First, every test
under `tests/` builds its own small fixture and asserts against that, which is
correct for testing build logic and means the 66,000-record file the site
actually serves was validated by nothing. Second, nothing downstream covered
it either: the bot PR's `tests` and `browser tests` runs skip every
data-dependent check, because the dataset is gitignored and a runner never has
it. (Those runs execute now, since 2026-09-08 - see "The daily refresh could
not merge itself" below - which changes nothing about this: what they cover is
the rest of the estate against the changelog and the exports the bot commits,
never the dataset.)

So the refresh job is the only place the real data exists, and
`scripts/validate-dataset.js` now runs there, gating the RELEASE UPLOAD rather
than the whole job: a dataset that fails must not replace the asset, and the
previous one staying live is the safe outcome.

What it checks, and why each one is about the DATA rather than the code:

- **The catalogue did not collapse.** A floor of 20,000 records against a real
  66,380, so ordinary churn never trips it and a truncated build or an empty
  parse always does. This is the failure that matters most, because a
  half-empty data.json still renders.
- **Every record can be rendered:** an id, a title, an episode list, and
  ratings inside 1-10 and finite, including inside the episode list the season
  page draws.
- **No duplicate `(seriesId, season)`.**
- **A shape agrees with its own ratings.** A season tagged `rising` that ends
  lower than it started, or `declining` that ends higher, is refused. This is
  the check worth having: a classifier regression ships silently otherwise,
  since the finder still renders, the counts still add up, and "rising" simply
  stops meaning rising. Only the two directional shapes are checkable this way
  without re-deriving the classifier, which would be a mirror of the thing
  under test.
- **The header's `count` and `shapeCounts` match the records.**

Verified by breaking real data on purpose: a 500-record slice is refused as
truncated, and ONE flipped record among 30,000 genuine ones is caught by the
shape check. `tests/validate-dataset.test.js` covers the validator itself, on
the principle that a checker nobody checks is worse than no checker because it
reads like coverage.

## The daily refresh could not merge itself, and the reason on file was wrong (2026-09-08)

The refresh opened PR #515 at 10:37 and it sat there. GitHub showed "4
workflows awaiting approval" and the four required checks - `lint`, `test`,
`browser`, `rules` - never reported.

**Two separate faults, and the older entry here named neither correctly.**

**1. The merge stopped being possible on 2026-09-07.** `master` gained classic
branch protection requiring those four contexts, strictly. The workflow's
"open a PR and merge it in the same breath" path predates that: it called
`gh pr merge` about three seconds after `gh pr create`, and GitHub refuses to
merge a pull request whose required checks have not reported. #486 (09-06)
merged seven seconds after it opened; #501 (09-07) took eight hours and a human;
#515 did not merge at all. Whatever token was used, that path could not work
again.

**2. The runs were HELD, not suppressed.** The entry that used to sit here said
GitHub "does not start workflow runs from `GITHUB_TOKEN` events", so a bot PR
could never have CI and a PAT was the only way out. That is the documented rule
for most `GITHUB_TOKEN`-created events and it is not what this repository does.
Measured on #515:

```
34216452343 tests           event=pull_request  status=completed  conclusion=action_required
34216452437 lint            event=pull_request  status=completed  conclusion=action_required
34216452444 arena emulator  event=pull_request  status=completed  conclusion=action_required
34216452547 browser tests   event=pull_request  status=completed  conclusion=action_required
```

The runs exist, against the bot branch, with `head_sha` equal to the pull
request head. `action_required` is the maintainer-approval hold, which is
exactly what the "awaiting approval" banner reports, and it is releasable:

```
POST /repos/nsoifer01/shevato/actions/runs/34216452343/approve
```

released `tests`, which ran as attempt 2 and concluded **success**. So the hold
was the whole problem and an API call was the whole fix.

Where the hold comes from: the repository's Actions setting
`fork-pr-contributor-approval.approval_policy` is `first_time_contributors`.
`github-actions[bot]` never accrues contributor status here, because these
commits are authored as `shevato-bot <actions@users.noreply.github.com>`, an
identity linked to no GitHub account. So every bot pull request is held as a
first-time contributor's, every day, forever. Loosening that setting would
loosen it for real outside contributors on a public repository, which is not a
trade worth making for this.

**No PAT. No GitHub App. No new secret.** `GITHUB_TOKEN` with `actions: write`
can call `/approve`, verified by running it from a workflow rather than
reasoning about it: a probe job with that one permission released all three
remaining held runs on #515 (`browser tests`, `lint`, `arena emulator`) and
they ran. The `secrets.BOT_PAT || secrets.GITHUB_TOKEN` scaffolding that was
waiting for a token that never needed to exist is gone.

**What replaced the old merge step.** `scripts/bot-pr-autopilot.mjs`, run by
the refresh job and dispatchable by hand through
`.github/workflows/bot-pr-autopilot.yml`. It releases the hold on the runs for
the pull request's own head commit, arms GitHub's **auto-merge**, and watches.
Branch protection decides the merge; nothing here bypasses a check, and a red
check leaves the pull request open. It re-releases on every tick because the
hold is re-applied to every new head commit, which a strict base branch
produces whenever the branch has to be updated.

**It deletes the merged branch too, because GitHub does not.** "Automatically
delete head branches" is ON for this repository, and it fires for a human:
#517's branch was gone the moment auto-merge merged it. It did NOT fire for
#518, whose auto-merge was armed by `github-actions[bot]` - that branch was
still on the remote minutes after the merge. Both measured on 2026-09-08.
Relying on the setting would have stranded one timestamped
`bot/refresh-rising-shows-*` branch every day, which is precisely the
accumulation the timestamped names make expensive.

**It retries a GitHub 5xx three times (after 5 s, 15 s, 30 s) before giving
up.** On 2026-11-12 one `GET /pulls/663 -> 503` killed the watch eight minutes
in. Auto-merge was already armed, so GitHub merged #663 a minute later anyway,
but the run went red and the delete above never ran, leaving the branch on the
remote. 4xx answers are never retried. Only the autopilot's own CLI turns the
retries on; `createApi` defaults to none, so `ci-already-tested.mjs` is
unchanged. A retried write that GitHub actually applied before answering 5xx
can come back as a 4xx on the retry, which throws just as the 5xx did before.

**One open refresh pull request at a time, enforced.** Two of them cannot both
merge: both rewrite `changelog.json` and the exports, so the second is
guaranteed a conflict, and the loser's changelog entry is lost because the next
build appends to `master`'s changelog while diffing against a release baseline
that has already moved. So the refresh reconciles before it builds: it drives
any open bot pull request to a conclusion first, and if one cannot merge it
fails there, in the first minute, before an IMDb download or a release upload.

**The near-miss worth keeping.** This cannot be filtered away from inside the
workflows: `on.pull_request.branches-ignore` matches the pull request's BASE
branch, which is `master` here, not its head. Excluding `bot/**` there looks
right, reads right in review, and does nothing.

**A third fault sat behind these two, and #515 found it first.** Once the hold
was released, `rules` went red: #514's Scope step ran `grep` under Actions'
`bash -e`, and a `grep` that matches nothing exits 1, which is exactly the skip
decision. Every change with no emulator inputs got a red required check. The
refresh's pull request was the first one to take that path, because the two
that merged in the window between #514 and it both happened to touch an input.
Fixed in #516; recorded in `apps/arena/FINDINGS.md`. Worth remembering here
because it is the shape this automation will keep hitting: the bot's pull
request is the repo's most reliable prober of the paths humans rarely walk.

## The release pin was generated and then never committed (2026-09-08)

The 2026-09-05 F13 work built the whole immutable-release mechanism: each
refresh uploads `data-<releaseId>.json.gz` alongside the rolling name, writes
`apps/rising-shows/data-release.json` naming that release with the SHA-256 of
both files, and `fetch-data.js` resolves the pin from the build's own commit and
refuses a file whose digest does not match.

`apps/rising-shows/data-release.json` was not in the refresh commit's `git add`
list. It is not tracked, it has never been on `master`, and `git diff` cannot
even see it because it is untracked, so the guard in front of the commit could
not notice either. Every build therefore took `fetch-data.js`'s documented
compatibility fallback to the ROLLING asset names, and the property the whole
exercise was for - a deploy resolves the dataset its own commit approved - was
false the entire time. The sentence "nothing deploys until this PR merges" was
back to being true of the derived files and false of the data.

It is in the `git add` list now, and `tests/static/bot-pr-autopilot.test.mjs`
fails if it leaves again. The hole closes for good the first time one of these
pull requests merges: until `master` carries a pin, a build has nothing to
resolve and still falls back.



- **The apps-hub preview needs the gitignored data present to build.**
  `images/app-previews/rising-shows.webp` comes from
  `tests/app-previews/build-previews.mjs`, which clips the first row of
  `.finder-card` results - posters, shape tags and the rating-trend
  sparklines. Unlike the other seven it seeds nothing, because the shows come
  from `data-index.json` and `data/`, which are gitignored and fetched
  separately. In a fresh worktree they are absent, the results grid renders
  empty and the capture fails with the anchor missing; copy them in from a
  checkout that has them before rebuilding this one.
## The boot fold was doing the same work twice (2026-09-05 F08)

`load()` ran `normalizeSearch` over every one of ~66,380 SEASON records to
derive `titleSearch` - a measured 110 ms of a ~420 ms main-thread boot task on
a desktop, so roughly half a second of a mid-range phone's startup. The only
consumer of the result is `buildSeriesIndex`, which keys by SERIES: nearly half
of that work was folding the same title again for another season of the same
show. It now happens once per series, where the answer is used. Measured: 110 ms
to 63 ms, with no change to the payload and none to search behaviour.

The folding functions moved from `js/app.js` into `scripts/finder-lib.js` while
doing it. Not copied - a second implementation would be a second search
behaviour waiting to diverge, and this file is the one place the runtime finder
and the build are meant to agree.

**Stamping the folded title into the index at build time was measured and
rejected.** It saved 107 ms of CPU and cost 0.27 MB of production-quality
brotli (3.17 -> 3.44 MB) on a file every visitor downloads, which on a phone
connection is a wash at best. The numbers are here so the next person does not
have to re-derive them before deciding.

## The browser stopped downloading the season catalogue (2026-09-08, F08 closed)

The rest of F08 - the part the entry above called a multi-day refactor - is
done. The browser no longer fetches a season-level file at all.

**The shape of it.** `scripts/split-data.js` now writes `shows-index.json`: one
record per show, already through `buildShowAgg`. The season records did not
disappear, they moved into `data/detail/<seriesId>.json`, which the modal
already fetched, so a show's seasons arrive with the modal that wants them.
`data-index.json` is unchanged and still published; nothing in the browser
fetches it.

**Measured, same methodology as the audit** (Netlify compresses with brotli
q3 - calibrated by reproducing the live 5,912,963-byte response exactly, and
q11 flatters the numbers by 40%):

| | season index (before) | show index (after) |
|---|---|---|
| encoded transfer | 5.88 MB | 3.43 MB |
| raw | 34.44 MB | 16.62 MB |
| JSON.parse (node) | 168 ms | 88 ms |
| boot `buildShowAgg` | ~250 ms | gone (build-time) |
| records | 66,380 seasons | 34,615 shows |

And in a real browser, with only `js/app.js` swapped between the two runs so
nothing else can account for the difference (headless Chrome, 390x844, cache
disabled, served over a local server compressing at the same brotli q3):

| | before | after |
|---|---:|---:|
| boot download, desktop | 5.88 MB / 198 ms | 3.45 MB / 136 ms |
| longest main-thread task, desktop | 488 ms | 317 ms |
| time to first card, desktop | 952 ms | 933 ms |
| boot download, Fast-3G + 4x CPU | 29,849 ms | 17,671 ms |
| **time to first card, Fast-3G + 4x CPU** | **36,503 ms** | **23,992 ms** |
| longest main-thread task, Fast-3G + 4x CPU | 2,005 ms | 1,665 ms |

The desktop time-to-first-card is unchanged, and that is the honest result: on
localhost the download is instant either way, so all that is left is CPU, and
saving ~250 ms of fold inside a ~950 ms boot is inside the run-to-run noise.
The number that matters is the throttled one - **12.5 seconds sooner to the
first useful result on a mid-range phone** - because that is the visitor the
audit was about. A modal open still costs exactly one ~12 KB partition.

Two traps in measuring this, both of which produced confident wrong numbers
first:
- the repo's python static server sends everything UNCOMPRESSED, so a throttled
  run measures 34 MB against 16 MB rather than 5.9 against 3.4, and the
  before/after gap comes out nearly twice as large as it really is;
- a static server that caches file bodies by path serves the FIRST `app.js` it
  read for the whole session, so the "before" run silently re-measures the
  "after" code. Both runs reported the same file and nearly identical timings,
  which is what gave it away.

**The ten readers, and where each one went.** Whole-catalogue scans became
show-index reads: `buildSeriesIndex`, `buildBestSeasonMap` (badges precomputed),
`buildAboveImdbMap` (a flag), `indexShowAgg`'s provider chip (a field),
`applyPendingCompareIds`, `validateDataset`, `computeShowRelated`. Per-show
lookups became `seasonsFor(id)` after `ensureDetail`: the show modal, Compare,
the two share cards, the season permalink, the changelog jump. `dataset.matches`
no longer exists in `js/app.js`, and a test asserts that, because a single
surviving whole-catalogue scan over a now-partial list is a silent wrong answer
rather than an error.

**What was measured and rejected.**
- Short keys (`t`/`y`/`p` for `title`/`year`/`poster`): 0.06 MB of brotli and
  1 ms of parse, for an unreadable build artifact.
- `seasonAvgs` as `[season, year, avg]` triples: 0.07 MB encoded, and the
  sparkline reads the object fields directly.
- Moving `poster` out of the boot payload: 0.83 MB encoded, but posters render
  with the card, so this trades transfer for cards that fill in afterwards.
  Not taken without a reason to change what first paint looks like.
- `tmdbId`/`tvdbId` were DROPPED from the show record (0.43 MB encoded): every
  reader of them turned out to take `seasons[0]`, a season record.

**The trap that cost the most time.** `meanSeasonVotes` was rounded to an
integer at first. `computeShowRelated` bands candidates at `anchor / 10` and
`anchor * 10`, so half a vote of rounding moves the band edge and changes which
shows are recommended - it re-banded 19% of the catalogue and the parity test
caught it on real data. The exact quotient ships; a double round-trips through
JSON exactly.

**Failure behaviour changed, deliberately.** The season table is in the
partition now, so a detail fetch that 404s no longer costs only the episode
curves. `seasonAvgs` therefore carries `episodeCount` (~0.15 MB encoded) so a
show whose partition is unreachable still opens with true season numbers, an
explicit notice and a Retry - the 2026-08-22 D7 guarantee, kept. A detail file
written BEFORE this split (a stale CDN or service-worker entry, a rollback) has
no `records` key and is treated as a miss for the same reason.

**What it costs, stated rather than skipped.** The season records now exist
twice on the CDN: in `data-index.json`, which nothing in the browser fetches,
and in the detail files, which is where they are actually read. The detail
directory grew 192 -> 216 MB (+17%), so the mean detail file is 9.2 KB instead
of 7.7 KB and a modal open costs about 1.5 KB more. That is the trade: ~1.5 KB
on the opens a visitor chooses, against 2.8 MB removed from every boot whether
they open anything or not.

`data-index.json` is kept for two reasons, neither of them "a consumer we did
not want to migrate": it is the season-level dataset artifact, and it is the
input the full-catalogue parity test checks the show index against. It is not a
documented public download and nothing links it. Un-publishing it would save 34
MB of CDN storage and zero user-facing bytes, which is an owner decision about
a URL that has been live for a while rather than part of this change.

**The Kometa builder got its own slice.** That page reads eight per-season
fields and used to read them out of `data-index.json`, which was defensible
only while the Finder fetched the same file and warmed the cache. It now reads
`data/kometa-index.json`: 1.83 MB encoded instead of 5.88 MB.

**One latent difference, measured to be a no-op today.** The old
`buildSeriesIndex` back-filled the suggestion list's `poster`, `year` and
`seriesVotes` from LATER seasons when the first season lacked them
(`if (!entry.poster && m.poster) ...`, and `max` for votes). `buildShowAgg`
takes all three from the first season it sees and always did, so the GRID never
had that back-fill - the two surfaces disagreed in that edge case, and the
suggestion list now agrees with the card. On the current catalogue the
difference is empty: the full-catalogue suggestion-index parity test compares
every show's poster, year and votes against the back-filling implementation and
they match for all 34,615. It is written down because the next dataset could
contain a show where they do not, and then the answer is to give buildShowAgg
the back-fill (which moves the card too), not to re-introduce a second rule.

**Parity is asserted over the whole catalogue**, in
`tests/shows-index-parity.test.js`: every one of the 34,615 shipped show
records is compared field-for-field against what the pre-split boot fold
produces from the same season file, plus the suggestion index over the whole
catalogue and `computeShowRelated` over a 400-show spread (identical results,
identical order). A 0.01 change to one show's `gap` fails it. The pre-split
`computeShowRelated` is transcribed into that file as the reference, and it
reads `RELATED_VOTES_BAND` from `app.js` rather than carrying a copy - the copy
had already drifted to 40 against the app's 20 and made the "reference"
disagree with the app it was meant to reference.

## The index download starts in the head (2026-09-13, audit N-1)

`load()` asked for `shows-index.json` only once `js/app.js` ran, and app.js is a
deferred module: it runs after the document has parsed and after every deferred
script ahead of it. #535 made the three Firebase module tags `async`, which
removed the third-party wait the audit described, but the fetch still started
4.4 s after navigation on a throttled phone profile. `index.html` now opens its
`<head>` resources with
`<link rel="preload" href="shows-index.json" as="fetch" crossorigin>`.

Measured in headless Chromium against a local server compressing at brotli q3
(the index is 3,463,282 bytes on the wire), cache disabled, every third-party
host refused so the fast-fail path is what remains. Two batches of three runs
per variant; the ranges are the two batch medians:

| | no preload | preload | preload, `fetchpriority="low"` |
|---|---:|---:|---:|
| desktop: index fetch starts | 83-87 ms | 7-9 ms | 36 ms |
| desktop: first card | 401-406 ms | 402-452 ms | 1,186 ms |
| Fast-3G + 4x CPU, 390 px: index fetch starts | 4,402-4,563 ms | 603-625 ms | 598 ms |
| index fetch ends | 24,239-25,114 ms | 22,947-22,973 ms | 23,069 ms |
| first contentful paint | 2,144 ms | 2,092 ms | 2,092 ms |
| skeleton cards appear | 4,563 ms | 5,551 ms | 5,551 ms |
| DOMContentLoaded | 4,668-4,809 ms | 5,677-5,711 ms | 5,709 ms |
| **first card** | **25,683-27,111 ms** | **24,430-25,480 ms** | 24,672 ms |

Pooled over the six throttled runs each, the first card moves from 25,756 ms to
24,547 ms: **about 1.2 s sooner.** The download starts ~3.8 s earlier but ends
only ~1.3-2.1 s earlier, because for those seconds it shares the throttled link
with the page's own scripts and stylesheets. That is also the cost: the scripts
arrive later, so DOMContentLoaded and the skeleton cards move about 1.0 s later,
while first contentful paint (the hero markup) does not move. On a desktop
nothing measurable changes. There is exactly one request for the file (CDP
initiator `parser`, no "preloaded but not used" warning).

Kept, because what the finder is for is the first result, not the skeleton. The
trade is written down so it can be reversed on purpose: on a slow link the
skeleton shows about a second later and the first card about a second sooner.

`fetchpriority="low"` was measured and **rejected**: the desktop first card went
from ~400 ms to 1,186 ms (the low-priority fetch is held back even on an idle
local link) for no throttled gain.

Traps, all hit or checked:
- `crossorigin` is required. `fetch()` defaults to credentials "same-origin"; a
  preload without the attribute is a credentialed request under a different
  key, and the file downloads twice. `tests/split-data.test.js` pins the href to
  the literal `load()` fetches, `as="fetch"`, `crossorigin`, and no
  `fetchpriority`.
- The file is a gitignored build artifact, so `tests/static/internal-links.test.mjs`
  needs it in its runtime-generated allowlist, as it lists the generated hubs.
- `tests/providers-lib.test.js` finds script order with `indexOf('js/app.js')`,
  so a `<head>` comment naming that path broke it. The comment says "the app
  script".

## Search suggestions read an index, not the catalogue (2026-09-13, audit N-1)

`computeFinderSuggestions` ran on every `input` event and, for any query of 4+
characters, built a bigram `Set` for each of ~34,700 folded titles and sorted
every strict hit by votes. In a real browser (headless Chromium, real index,
the synchronous work of one `input` event measured between a window capture
and a window bubble listener, so suggestion RENDERING is included):

| per keystroke | committed | indexed |
|---|---:|---:|
| desktop, median of 25 | 33.8 ms | 6.9 ms |
| 4x CPU, median of 25 | 143.7 ms | 31.8 ms |
| computation alone, node, "breaking" | ~30 ms | ~2-3 ms |

Both runs were back to back on an idle box: a concurrent test run elsewhere
inflated one indexed 4x run to 59 ms, which is the reason to pair them.

The work now happens once per catalogue, in two halves, each paid on the first
keystroke that needs it: the strict half (folded titles, lowercased ids, one
stable votes sort; ~12 ms, 122 ms at 4x on the first letter) and the fuzzy
postings (bigram -> rows; ~15 ms on the first 4-character query, 91 ms at 4x).
A strict query walks the pre-sorted order and stops filling a bucket at 10; a
fuzzy query walks only its own bigrams' postings and computes the same
Sorensen-Dice score. Over 628 queries (every prefix of the 60 most-voted
titles, two typo forms each, ids, accents, stray spaces) on the 34,772-show
index, the committed and indexed functions returned identical lists in
identical order.

Measured and rejected:
- **One `Set` per title for the postings** (the first draft): 38 ms of a
  65 ms one-shot build. Bigrams as numbers (`charCodeAt(k) * 65536 +
  charCodeAt(k + 1)`, deduped by "is this row already last in the list") build
  in 15 ms with an identical distinct count for every title. Two-character
  string keys without the Set: 27 ms.
- **A debounce.** At a few milliseconds there is nothing left to defer, and a
  debounce reopens a window in which Enter or ArrowDown acts on suggestions
  computed for an older query. The grid keeps its own 200 ms debounce.

`searchBigrams` and `searchDice` had no other caller and were removed with the
scan. Pinned in `app-features.test.js`: the fuzzy picks equal a textbook Dice
over character-pair sets (including a title that repeats a bigram), strict
ranking and ties, a keystroke that reads no row's `titleFold` once the index
exists (1,585 reads on the committed code for 4 keystrokes over 134 rows), and
a reloaded catalogue never searched through the previous index.

## The dominant shape was emission order, not fit (2026-09-11)

`detectShapes` pushes its tags in a fixed order (rising, consistent, slow-burn,
big-finale, rebound, front-loaded, declining, bad-finale, rollercoaster,
mid-peak, u-shaped). That order is an artefact of how the function is written.
Everything that needed "the show's shape" read `shapes[0]`: the card badge
(`dominantShapeOf`), the static page's headline shape and its CTA, and which
hub a show is filed under (`computeDominantShape`).

So a show was labelled with whichever of its shapes the classifier happened to
test first. Measured over the 2026-09-08 catalogue (34,846 series):

- 874 of 1,535 multi-trajectory shows (57%) were badged with something other
  than their strongest-margin shape.
- 72.2% of trajectory badges scored below `LOW_CONFIDENCE_BELOW` (0.35), and
  none of them said so: `makeShapeTag` dims a low-confidence SEASON pill,
  `makeShowShapeBadge` took no confidence at all.
- Game of Thrones (season averages 8.98, 8.80, 8.93, 9.25, 8.70, 8.98, 9.00,
  6.40) scores `bad-finale` 1.00 and `front-loaded` 0.18, was emitted
  front-loaded first, and was therefore ABSENT from
  `/shows/shape/bad-finale/` - "TV Shows With a Bad Final Season", one of the
  highest search-intent pages on the domain - while listed on front-loaded.
  The Boys, True Detective, House of Cards and The Flash the same way.

The classifier was never wrong; only the presentation order was. `shapeConfidence`
had scored every matched shape since the season pills shipped and nothing above
those pills read it.

### The ordering is DERIVED, not stored, and that is deliberate

`finder-lib.js` gained `showShapeConfidence` (score a show from its per-season
averages) and `orderShapesByConfidence` (sort by that score, categorical tags
last, ties keeping emission order via a stable sort). Neither is called from
inside `deriveShowShapes`, for three reasons:

1. The emitted array is the classifier's answer. `passesShapeAnd` and the
   index header's `shapeCounts` read it as a SET, and reordering it would change
   nothing for them while invalidating the shipped artifact.
2. `shows-index.json` is built by `split-data.js` once per deploy, and
   `tests/shows-index-parity.test.js` holds the shipped index to exactly what
   `buildShowAgg` produces from `data-index.json`. Sorting inside
   `deriveShowShapes` would break that test the moment the ordering changed,
   and it could only be cleared by a full data rebuild.
3. Deriving it at read time means the BROWSER reorders an index built before
   this change and lands on the same shape the freshly built static page does.
   Verified: against the 2026-08-22 `shows-index.json`, `dominantShapeOf`
   returns bad-finale for Game of Thrones whose stored `shapes[0]` is still
   `front-loaded`.

The row the browser reads carries no `inProgress` flag, so the app scores every
show as finished. That is safe by construction: `inProgress` only suppresses the
three finale-dependent shapes at CLASSIFICATION time, so a show whose newest
season was airing never had one emitted and the extra score has nothing in
`shapes` to attach to. Pinned in `tests/finder-lib.test.js` rather than trusted.

### match.js needed a namespace

`js/app.js` is `type="module"` specifically so its ~500 top-level names cannot
collide with the classic scripts', and it already declares its own
`shapeConfidence` (a two-argument lookup into a season's stored scores). Reading
match.js's bare global would have meant app.js shadowing the classifier it was
calling - silently, because the shadow returns `null` rather than throwing.
match.js now also attaches `window.RisingShowsMatch`, the same way finder-lib
attaches `window.RisingShowsFinder`, and `tests/app-harness.js` injects it so the
vm sandbox stops exercising the degraded "no classifier" path.

### Effect on the hubs

Per-shape dominant pools, before -> after (the page itself is capped at
`HUB_LIMIT` = 100):

| hub | pool before | pool after | rows before | rows after |
|---|---|---|---|---|
| rising | 3,180 | 2,662 | 100 | 100 |
| consistent | 685 | 1,170 | 100 | 100 |
| slow-burn | 238 | 145 | 100 | 100 |
| big-finale | 331 | 322 | 100 | 100 |
| rebound | 68 | 143 | 68 | 100 |
| front-loaded | 354 | 198 | 100 | 100 |
| declining | 2,436 | 2,498 | 100 | 100 |
| bad-finale | 223 | 312 | 100 | 100 |
| rollercoaster | 50 | 75 | 50 | 75 |
| mid-peak | 47 | 62 | 47 | 62 |
| u-shaped | 303 | 328 | 100 | 100 |
| saved-best-for-last | 232 | 232 | 100 | 100 |
| shape-drift | 635 | 635 | 100 | 100 |

No hub empties, none overflows (the builder slices at 100), and the two
categorical hubs are untouched because categorical tags carry no confidence and
stay last. Three hubs that used to be short (rebound 68, rollercoaster 50,
mid-peak 47) grew: the old README claimed `rebound` "can never be dominant"
because it trails `slow-burn` and `big-finale` in emission order, which was true
and is exactly the bug. That sentence is now gone.

**No redirects are needed.** A show's own page URL is
`/apps/rising-shows/shows/<title-slug>-<seriesId>/` (`showPath`), keyed by slug
and IMDb id and independent of shape; the hub URLs are the fixed `SHAPE_SLUGS`
list. Verified against the rebuilt tree: Game of Thrones' canonical is byte
identical before and after, only its `#shape=` CTA and its "See all ... shows"
link moved from front-loaded to bad-finale. Only hub MEMBERSHIP moved, and a hub
is a ranked list, not an addressable identity.

### Low confidence is now visible on a badge

`makeShowShapeBadge(shape, confidence)` adds `is-low-confidence` and the same
"Low confidence (0.34): the ... pattern is only just there" title `makeShapeTag`
uses for season pills. The confidence is computed in the browser from the row's
own `seasonAvgs`, NOT shipped in the index - putting it in the index would have
needed a `split-data.js` rebuild. After the reorder 64.9% of trajectory badges
are still under the floor (down from 72.2%), and all of them now say so instead
of asserting the pattern flatly.

### `opacity` is not a way to dim text

Reusing the existing `.shape-tag.is-low-confidence` rule looked free, and it was
not. That rule said `opacity: 0.6`, which the season pills had survived because
they are grey-on-grey with headroom (5.78:1 after the fade). The new CARD badge
is not: `.shape-tag-show` paints IMDb yellow on a 12% yellow wash, and fading
the element as a GROUP composites the text down along with the fill. It measured
**4.12:1 over `--surface` and 3.94:1 over `--surface-2`**, under the 4.5:1 AA
floor, and axe reported eight serious `color-contrast` violations across the
finder at 1280 and at 390.

The rule now dims by choosing quieter tokens instead: `--surface-3` fill,
`--muted` ink (6.50:1), a dashed `--border-strong` edge and `font-weight: 500`
against the badge's own 650. It reads as a visibly weaker claim beside an accent
badge, and it is legible. The clickable variant needs its colour re-pinned with
`!important` (main.css owns bare `<button>` colour) AND a hover rule at higher
specificity than that pin, or a low-confidence pill is the one pill that never
lights up under the cursor.

The general rule: to quiet an element that carries text, change its colours.
`opacity` is for whole decorative layers.

`e2e/audit-2026-08.mjs` U2 used to assert `opacity < 1`, which pinned the bug
itself. It now asserts the properties: dashed border, a colour different from a
full-confidence pill, `opacity === '1'`, and a measured contrast at or above
4.5:1 (composited up the ancestor chain, because the chip's own background can
be a wash). Both halves were proven live by re-introducing each defect.

### Named examples

| show | before | after | confidence |
|---|---|---|---|
| Game of Thrones | Front-loaded | Bad finale | 1.00 |
| The Boys | Front-loaded | Bad finale | 0.34 (dimmed) |
| Arcane | Rising | Consistent | 0.81 |
| Westworld | Front-loaded | Declining | 0.48 |
| 13 Reasons Why | Front-loaded | Declining | 1.00 |
| Mindhunter | Rising | Consistent | 0.52 |

Arcane and Mindhunter are the ones worth reading twice. Both are two-season
shows that climb by 0.19 and 0.12 points, which scores `rising` at 0.09 and 0.06
against `consistent` at 0.81 and 0.52. "Consistent" is the honest reading of two
near-identical seasons; the old badge was a 0.1-point technicality asserted flatly.

### Fixtures that encoded the bug

`tests/render-shape-hub.test.js` used `[7.5, 7.6, 7.5, 9.2]` as its "slow-burn"
trajectory. A 1.7-point jump in the final season scores `big-finale` 0.85 against
`slow-burn` 0.23, so that fixture was only slow-burn-dominant because slow-burn is
emitted first. It is now `[7.0, 6.8, 8.4, 8.5]` (slow-burn 0.73, big-finale 0.10),
which lifts in the second half without a finale spike - what slow-burn means.

## The one number the pages had and never printed (2026-09-20)

GA4 for 2026-09-05..09-18, with the owner's three devices excluded, says the
generated show pages ARE this app: 367 of the app's 376 page_views landed on
`/shows/<slug>/`, from 353 users. The finder itself got 9 views from 6 users.
Worth reading twice before any work is planned here:

- **The finder's search has never been used by an external visitor**, in any
  fortnight on record. Every `search` event GA4 holds is the owner's. Filters:
  3 events, one visitor, on 2026-08-31.
- From the show pages, **outbound clicks beat clicks into the finder 3:1**
  (9 to TMDB/IMDb against 3 into the app), even though the page already links
  into the finder in six places (header launch button, breadcrumb, `#show=`
  deep link, the browse line, the shape CTA, and the sticky CTA).
- Median engagement on a show page is 4 seconds. Most arrivals come from
  ChatGPT (20 users, up from 7) having asked about ONE show, and from
  m.baidu.com (97 users, up from 19) which is near-zero-engagement bounce.

So the visitor on these pages wants a fact about one show, not a discovery
tool, and a seventh finder CTA would have been the wrong change. What the page
was missing is the only fact it knows that IMDb's own page does not: the
episode-weighted average, and how it compares to the show's reputation. The
page had already computed it (`computeOverallAvgRating`, for `og:image:alt`
and `twitter:data2`) and then never printed it in the body.

`renderEpisodeAverageRow` now prints it in the hero stats next to the IMDb
rating. Two rules it must keep:

1. **It asserts the "beats IMDb" mark on exactly the app's terms.** The arrow
   and the green require the average to beat the series rating AND the show to
   clear `ABOVE_IMDB_MIN_VOTES` (1,000), which is what `aboveImdbBadge` in
   `js/app.js` requires. A lower average prints muted with no arrow, because
   the app has no below-IMDb badge and the page must not invent a verdict the
   app would refuse. Colour claims are checked by computed style: the green is
   10.14:1 on the page background, the muted grey 7.66:1.
2. **The delta is differenced AFTER rounding both sides to the tenth each is
   printed at.** Taking it from the raw values lets 8.04 and 7.96 print as
   "8.0" and "8.0" beside a "+0.1", contradicting the two numbers one line
   above. Pinned by a test.

Also verified while measuring this, because it is the one conversion path with
real traffic: the show page's deep links into the app work, on desktop and at
390px. `#show=<id>` opens that show's modal by name, `#shape=<slug>` lands on
the filtered explorer (24 rows for `bad-finale`), and neither throws. The
earlier "no modal" reading was a probe bug: the show modal is `#showModal`,
and a selector loop that stops at the first hidden `.modal` finds
`#changelogModal` and reports the app broken.

## The TMDB step redid the same work every day (2026-10-11)

The daily refresh took 35-52 minutes, about 28 of them in `enrich-tmdb.js`,
with the same counts every run: about 2,340 retries of not-found or posterless
shows, cast back-fill for about 4,130 entries, season details for about 860
seasons and providers for about 590 entries. The retries are intended (a title
search often finds a better match later), but each retried row was REPLACED by
the fresh lookup, which dropped the `providers`, `seasonTvdbIds` and
`seasonOverviews` later passes had added, so those were fetched again the next
day. `mergeResolvedRow` now keeps them when the lookup lands on the same TMDB
show, and a failed lookup no longer overwrites a row that holds a match.
Nothing was ever wrong in the published data; the cost was time and TMDB load.

A pause longer than 7 days loses the TMDB cache (GitHub evicts caches unused
that long) and makes the next refresh a cold pass that does not fit the 6-hour
job limit: after the pause from 14 September (last run 21:46 UTC) to
1 October, run 36928708099 was cut off, saved its cache on cancel, and the
next run finished in 3h22m. The site
kept serving the last good data throughout.

## No JSON file backup (2026-11-30)

Rising Shows deliberately has no JSON export/import (root README, "JSON import
and export"). Its only user data is two small sets, watched seasons and the
compare list; sign-in sync carries both across devices, and the compare list
also travels as a `#compare=` link. It has no settings surface a backup would
belong in, and adding one for two lists was judged not worth the new UI. The
Kometa YAML and MDBList exports are catalogue exports, not user data, and are
unchanged. Reconsider if a signed-out user's watched list needs a backup.
