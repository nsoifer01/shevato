# SEO recovery samples (fixed 2026-11-28)

The fixed URL samples the monthly Search Console read re-inspects, with their
baseline (T0) taken on 2026-11-28 with URL Inspection (`siteUrl`
`sc-domain:shevato.com`). The why and the success, escalation and removal rules
are in `FINDINGS.md`, "Legacy sitemap". This file is kept because the read needs
the SAME URLs every time; it goes when the legacy sitemap goes.

How they were drawn:
- G1 and G2: every core page in `sitemap-pages.xml` and every app page.
- G3: `/shows/` plus all 14 hubs.
- G4: 30 evenly spaced from the sorted curated slugs.
- G5 and G5c: 30 evenly spaced from the sorted sitemap entries (renamed ones
  excluded) and from the sorted held-out URLs, the same population split by
  `id % 7` (`render-legacy-sitemap.js`).
- G5r: all four renamed old URLs.
- G6: 30 evenly spaced from the old apex URLs of shows without a page.

The T0 baseline predates PR #694's content and link changes, which ship on
the same deploy as the sitemap: only G5 against G5c isolates the sitemap
(`FINDINGS.md`, "What else shipped in #694, and what it confounds").

**Two dates, recorded separately at every read:**
- the content deploy is #694's merge reaching production
  (`gh pr view 694 --json mergedAt`, then the Netlify production deploy of
  that commit);
- T0 is the day the legacy sitemap was submitted (the Sitemaps API's
  `lastSubmitted`).
They differ, and only T0 starts the sitemap's clock.

**Treatment and control:** both are drawn from the same population, split
by series id, so a show's apex and `www` URLs always fall on the same side
(checked 2026-11-28: no series in both, 15 and 16 `www` URLs). With 30 a side,
a gap in recrawled share under about 25 percentage points cannot be told from
chance (two proportions near 0.5: standard error about 0.13, so about 0.25 at
95%). Only a large gap is evidence; a small one is inconclusive.

**Sitemap warnings vs failures:** "redirect" warnings in the Sitemaps report
are expected for this sitemap (every URL is a 301). Fetch errors, parse
errors, or a listed URL that no longer ends on its show's page are failures.

Re-inspect each URL and record `coverageState` and `lastCrawlTime`. The
number that matters is how many have a `lastCrawlTime` after the submission day.

## T0 summary (2026-11-28)

| Group | n | Indexed | Crawled, not indexed | Other | Unknown to Google | Latest crawl |
| --- | --- | --- | --- | --- | --- | --- |
| G1 core pages | 6 | 1 | 3 | 0 | 2 | 2026-11-09 |
| G2 app pages | 8 | 0 | 7 | 0 | 1 | 2026-09-27 |
| G3 Rising Shows hubs | 15 | 0 | 1 | 0 | 14 | 2026-09-27 |
| G4 curated show pages | 30 | 0 | 15 | 0 | 15 | 2026-09-19 |
| G5 old URLs in the legacy sitemap (treatment) | 30 | 0 | 28 | 0 | 2 | 2026-08-21 |
| G5c old URLs held out of it (control) | 30 | 0 | 26 | 0 | 4 | 2026-08-03 |
| G5r renamed shows' old URLs | 4 | 0 | 3 | 1 | 0 | 2026-09-14 |
| G6 removed (410) old URLs | 30 | 0 | 27 | 2 | 1 | 2026-09-10 |

Other: G5r has one Not found (404), the Kitchen Nightmares old URL Google crawled on 2026-09-14 before its 301 existed; G6 has two "Excluded by noindex".

## G1 core pages

| URL | T0 state | T0 last crawl |
| --- | --- | --- |
| https://shevato.com/home | Submitted and indexed | 2026-11-09 |
| https://shevato.com/apps | Crawled - currently not indexed | 2026-09-27 |
| https://shevato.com/work | Crawled - currently not indexed | 2026-09-27 |
| https://shevato.com/about | Crawled - currently not indexed | 2026-09-27 |
| https://shevato.com/contact | URL is unknown to Google | - |
| https://shevato.com/privacy | URL is unknown to Google | - |

## G2 app pages

| URL | T0 state | T0 last crawl |
| --- | --- | --- |
| https://shevato.com/apps/arena/ | Crawled - currently not indexed | 2026-07-14 |
| https://shevato.com/apps/football-h2h/ | Crawled - currently not indexed | 2026-06-04 |
| https://shevato.com/apps/fpl-planner/ | Crawled - currently not indexed | 2026-09-27 |
| https://shevato.com/apps/gym-tracker/ | URL is unknown to Google | - |
| https://shevato.com/apps/maptap-rivals/ | Crawled - currently not indexed | 2026-09-06 |
| https://shevato.com/apps/mario-kart/ | Crawled - currently not indexed | 2026-09-27 |
| https://shevato.com/apps/rising-shows/ | Crawled - currently not indexed | 2026-09-27 |
| https://shevato.com/apps/trip-planner/ | Crawled - currently not indexed | 2026-09-27 |

## G3 Rising Shows hubs

| URL | T0 state | T0 last crawl |
| --- | --- | --- |
| https://shevato.com/apps/rising-shows/shows/ | Crawled - currently not indexed | 2026-09-27 |
| https://shevato.com/apps/rising-shows/shows/shape/rising/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/shape/consistent/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/shape/slow-burn/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/shape/big-finale/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/shape/rebound/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/shape/front-loaded/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/shape/declining/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/shape/bad-finale/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/shape/rollercoaster/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/shape/mid-peak/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/shape/u-shaped/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/shape/saved-best-for-last/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/shape/shape-drift/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/shape/outshines-reputation/ | URL is unknown to Google | - |

## G4 curated show pages

| URL | T0 state | T0 last crawl |
| --- | --- | --- |
| https://shevato.com/apps/rising-shows/shows/11-22-63-tt2879552/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/allo-allo-tt0086659/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/babylon-berlin-tt4378376/ | Crawled - currently not indexed | 2026-07-06 |
| https://shevato.com/apps/rising-shows/shows/bleach-tt0434665/ | Crawled - currently not indexed | 2026-07-08 |
| https://shevato.com/apps/rising-shows/shows/carnivale-tt0319969/ | Crawled - currently not indexed | 2026-07-06 |
| https://shevato.com/apps/rising-shows/shows/cowboy-bebop-tt0213338/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/derry-girls-tt7120662/ | Crawled - currently not indexed | 2026-07-09 |
| https://shevato.com/apps/rising-shows/shows/ducktales-tt0092345/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/fi-tt6724368/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/gilligan-s-island-tt0057751/ | Crawled - currently not indexed | 2026-07-10 |
| https://shevato.com/apps/rising-shows/shows/haven-tt1519931/ | Crawled - currently not indexed | 2026-07-07 |
| https://shevato.com/apps/rising-shows/shows/hunters-tt7456722/ | Crawled - currently not indexed | 2026-07-09 |
| https://shevato.com/apps/rising-shows/shows/johnny-bravo-tt0118360/ | Crawled - currently not indexed | 2026-07-06 |
| https://shevato.com/apps/rising-shows/shows/legends-of-tomorrow-tt4532368/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/made-in-abyss-tt7222086/ | Crawled - currently not indexed | 2026-07-06 |
| https://shevato.com/apps/rising-shows/shows/monk-tt0312172/ | Crawled - currently not indexed | 2026-07-18 |
| https://shevato.com/apps/rising-shows/shows/night-sky-tt13361448/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/peacemaker-tt13146488/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/ray-donovan-tt2249007/ | Crawled - currently not indexed | 2026-09-19 |
| https://shevato.com/apps/rising-shows/shows/santa-inc-tt12286260/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/sliders-tt0112167/ | Crawled - currently not indexed | 2026-07-06 |
| https://shevato.com/apps/rising-shows/shows/steven-universe-tt3061046/ | Crawled - currently not indexed | 2026-08-30 |
| https://shevato.com/apps/rising-shows/shows/the-act-tt8682948/ | Crawled - currently not indexed | 2026-07-06 |
| https://shevato.com/apps/rising-shows/shows/the-deuce-tt4998350/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/the-idol-tt14954666/ | Crawled - currently not indexed | 2026-08-21 |
| https://shevato.com/apps/rising-shows/shows/the-nevers-tt8697870/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/the-shining-tt0118460/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/the-young-ones-tt0083505/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/ugly-betty-tt0805669/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-shows/shows/wentworth-tt2433738/ | URL is unknown to Google | - |

## G5 old URLs in the legacy sitemap (treatment)

| URL | T0 state | T0 last crawl |
| --- | --- | --- |
| https://shevato.com/apps/rising-seasons/shows/11-22-63-tt2879552/ | Crawled - currently not indexed | 2026-05-23 |
| https://shevato.com/apps/rising-seasons/shows/barry-tt5348176/ | Crawled - currently not indexed | 2026-06-18 |
| https://shevato.com/apps/rising-seasons/shows/chappelle-s-show-tt0353049/ | Crawled - currently not indexed | 2026-05-29 |
| https://shevato.com/apps/rising-seasons/shows/devil-may-cry-tt15716776/ | Crawled - currently not indexed | 2026-07-01 |
| https://shevato.com/apps/rising-seasons/shows/fear-the-walking-dead-tt3743822/ | Crawled - currently not indexed | 2026-06-14 |
| https://shevato.com/apps/rising-seasons/shows/hannah-montana-tt0493093/ | Crawled - currently not indexed | 2026-06-13 |
| https://shevato.com/apps/rising-seasons/shows/izombie-tt3501584/ | Crawled - currently not indexed | 2026-05-22 |
| https://shevato.com/apps/rising-seasons/shows/lockwood-and-co-tt13802576/ | Crawled - currently not indexed | 2026-07-06 |
| https://shevato.com/apps/rising-seasons/shows/mr-bates-vs-the-post-office-tt27867155/ | Crawled - currently not indexed | 2026-07-06 |
| https://shevato.com/apps/rising-seasons/shows/penny-dreadful-tt2628232/ | Crawled - currently not indexed | 2026-06-12 |
| https://shevato.com/apps/rising-seasons/shows/scream-queens-tt4145384/ | Crawled - currently not indexed | 2026-07-07 |
| https://shevato.com/apps/rising-seasons/shows/teenage-mutant-ninja-turtles-tt0131613/ | Crawled - currently not indexed | 2026-07-17 |
| https://shevato.com/apps/rising-seasons/shows/the-league-tt1480684/ | Crawled - currently not indexed | 2026-06-25 |
| https://shevato.com/apps/rising-seasons/shows/the-walking-dead-world-beyond-tt10148174/ | Crawled - currently not indexed | 2026-05-31 |
| https://shevato.com/apps/rising-seasons/shows/warrior-nun-tt9059350/ | Crawled - currently not indexed | 2026-05-25 |
| https://www.shevato.com/apps/rising-seasons/shows/absentia-tt6794990/ | Crawled - currently not indexed | 2026-05-23 |
| https://www.shevato.com/apps/rising-seasons/shows/behzat-c-an-ankara-detective-story-tt1795096/ | Crawled - currently not indexed | 2026-05-23 |
| https://www.shevato.com/apps/rising-seasons/shows/chilling-adventures-of-sabrina-tt7569592/ | Crawled - currently not indexed | 2026-05-19 |
| https://www.shevato.com/apps/rising-seasons/shows/devs-tt8134186/ | Crawled - currently not indexed | 2026-05-19 |
| https://www.shevato.com/apps/rising-seasons/shows/flashforward-tt1441135/ | Crawled - currently not indexed | 2026-05-19 |
| https://www.shevato.com/apps/rising-seasons/shows/happy-tree-friends-tt0770762/ | Crawled - currently not indexed | 2026-05-22 |
| https://www.shevato.com/apps/rising-seasons/shows/jessie-tt1865769/ | Crawled - currently not indexed | 2026-05-19 |
| https://www.shevato.com/apps/rising-seasons/shows/lupin-tt2531336/ | URL is unknown to Google | - |
| https://www.shevato.com/apps/rising-seasons/shows/my-name-is-earl-tt0460091/ | Crawled - currently not indexed | 2026-05-19 |
| https://www.shevato.com/apps/rising-seasons/shows/primeval-tt0808096/ | URL is unknown to Google | - |
| https://www.shevato.com/apps/rising-seasons/shows/shahmaran-tt16913068/ | Crawled - currently not indexed | 2026-08-21 |
| https://www.shevato.com/apps/rising-seasons/shows/tear-along-the-dotted-line-tt15614372/ | Crawled - currently not indexed | 2026-05-27 |
| https://www.shevato.com/apps/rising-seasons/shows/the-haunting-of-bly-manor-tt10970552/ | Crawled - currently not indexed | 2026-05-19 |
| https://www.shevato.com/apps/rising-seasons/shows/the-rookie-tt7587890/ | Crawled - currently not indexed | 2026-08-19 |
| https://www.shevato.com/apps/rising-seasons/shows/twisted-metal-tt14261112/ | Crawled - currently not indexed | 2026-05-19 |

## G5c old URLs held out of it (control)

| URL | T0 state | T0 last crawl |
| --- | --- | --- |
| https://shevato.com/apps/rising-seasons/shows/alex-rider-tt6964748/ | Crawled - currently not indexed | 2026-06-21 |
| https://shevato.com/apps/rising-seasons/shows/band-of-brothers-tt0185906/ | Crawled - currently not indexed | 2026-06-13 |
| https://shevato.com/apps/rising-seasons/shows/campus-diaries-tt15295490/ | Crawled - currently not indexed | 2026-07-07 |
| https://shevato.com/apps/rising-seasons/shows/deadloch-tt14671678/ | Crawled - currently not indexed | 2026-07-06 |
| https://shevato.com/apps/rising-seasons/shows/episodes-tt1582350/ | Crawled - currently not indexed | 2026-06-14 |
| https://shevato.com/apps/rising-seasons/shows/haven-tt1519931/ | Crawled - currently not indexed | 2026-07-07 |
| https://shevato.com/apps/rising-seasons/shows/inside-job-tt10231312/ | Crawled - currently not indexed | 2026-05-19 |
| https://shevato.com/apps/rising-seasons/shows/longmire-tt1836037/ | Crawled - currently not indexed | 2026-07-04 |
| https://shevato.com/apps/rising-seasons/shows/naruto-tt0409591/ | Crawled - currently not indexed | 2026-07-07 |
| https://shevato.com/apps/rising-seasons/shows/parks-and-recreation-tt1266020/ | Crawled - currently not indexed | 2026-07-10 |
| https://shevato.com/apps/rising-seasons/shows/scott-pilgrim-takes-off-tt16969708/ | Crawled - currently not indexed | 2026-07-14 |
| https://shevato.com/apps/rising-seasons/shows/sunflower-tt13304410/ | Crawled - currently not indexed | 2026-07-06 |
| https://shevato.com/apps/rising-seasons/shows/the-good-doctor-tt6470478/ | Crawled - currently not indexed | 2026-08-03 |
| https://shevato.com/apps/rising-seasons/shows/tulsa-king-tt16358384/ | Crawled - currently not indexed | 2026-06-12 |
| https://www.shevato.com/apps/rising-seasons/shows/3-body-problem-tt13016388/ | URL is unknown to Google | - |
| https://www.shevato.com/apps/rising-seasons/shows/awkward-tt1663676/ | Crawled - currently not indexed | 2026-05-28 |
| https://www.shevato.com/apps/rising-seasons/shows/brickleberry-tt2022713/ | URL is unknown to Google | - |
| https://www.shevato.com/apps/rising-seasons/shows/dark-matter-tt19231492/ | Crawled - currently not indexed | 2026-05-24 |
| https://www.shevato.com/apps/rising-seasons/shows/elsbeth-tt26591110/ | Crawled - currently not indexed | 2026-05-27 |
| https://www.shevato.com/apps/rising-seasons/shows/gotham-tt3749900/ | Crawled - currently not indexed | 2026-05-22 |
| https://www.shevato.com/apps/rising-seasons/shows/i-am-groot-tt13623148/ | Crawled - currently not indexed | 2026-05-19 |
| https://www.shevato.com/apps/rising-seasons/shows/letterkenny-tt4647692/ | Crawled - currently not indexed | 2026-05-28 |
| https://www.shevato.com/apps/rising-seasons/shows/mashle-magic-and-muscles-tt21209804/ | URL is unknown to Google | - |
| https://www.shevato.com/apps/rising-seasons/shows/naruto-tt0409591/ | Crawled - currently not indexed | 2026-05-20 |
| https://www.shevato.com/apps/rising-seasons/shows/ramayan-tt0268093/ | Crawled - currently not indexed | 2026-05-22 |
| https://www.shevato.com/apps/rising-seasons/shows/skins-tt0840196/ | URL is unknown to Google | - |
| https://www.shevato.com/apps/rising-seasons/shows/the-americans-tt2149175/ | Crawled - currently not indexed | 2026-05-25 |
| https://www.shevato.com/apps/rising-seasons/shows/the-good-wife-tt1442462/ | Crawled - currently not indexed | 2026-05-23 |
| https://www.shevato.com/apps/rising-seasons/shows/the-righteous-gemstones-tt8634332/ | Crawled - currently not indexed | 2026-05-19 |
| https://www.shevato.com/apps/rising-seasons/shows/victorious-tt1604099/ | Crawled - currently not indexed | 2026-05-28 |

## G5r renamed shows' old URLs

| URL | T0 state | T0 last crawl |
| --- | --- | --- |
| https://shevato.com/apps/rising-seasons/shows/anne-rice-s-mayfair-witches-tt15428778/ | Crawled - currently not indexed | 2026-07-07 |
| https://shevato.com/apps/rising-seasons/shows/berlin-tt16288804/ | Crawled - currently not indexed | 2026-05-24 |
| https://shevato.com/apps/rising-seasons/shows/kitchen-nightmares-tt0983514/ | Not found (404) | 2026-09-14 |
| https://www.shevato.com/apps/rising-seasons/shows/berlin-tt16288804/ | Crawled - currently not indexed | 2026-05-24 |

## G6 removed (410) old URLs

| URL | T0 state | T0 last crawl |
| --- | --- | --- |
| https://shevato.com/apps/rising-seasons/shows/007-road-to-a-million-tt19049680/ | Crawled - currently not indexed | 2026-06-16 |
| https://shevato.com/apps/rising-seasons/shows/american-gladiators-tt15487874/ | Crawled - currently not indexed | 2026-06-16 |
| https://shevato.com/apps/rising-seasons/shows/bear-grylls-is-running-wild-tt41059410/ | Crawled - currently not indexed | 2026-07-06 |
| https://shevato.com/apps/rising-seasons/shows/bradley-walsh-and-son-breaking-dad-tt9516768/ | Crawled - currently not indexed | 2026-05-24 |
| https://shevato.com/apps/rising-seasons/shows/cliff-dexter-tt0168313/ | Crawled - currently not indexed | 2026-06-16 |
| https://shevato.com/apps/rising-seasons/shows/de-bedste-ar-tt33294281/ | Crawled - currently not indexed | 2026-07-06 |
| https://shevato.com/apps/rising-seasons/shows/dragons-race-to-the-edge-tt4816058/ | Crawled - currently not indexed | 2026-06-05 |
| https://shevato.com/apps/rising-seasons/shows/fan-questions-tt14953392/ | Crawled - currently not indexed | 2026-07-01 |
| https://shevato.com/apps/rising-seasons/shows/genius-of-the-modern-world-tt5840122/ | Crawled - currently not indexed | 2026-07-06 |
| https://shevato.com/apps/rising-seasons/shows/happy-tree-friends-tt3437626/ | Crawled - currently not indexed | 2026-06-14 |
| https://shevato.com/apps/rising-seasons/shows/how-the-wild-west-was-won-with-ray-mears-tt3727036/ | Crawled - currently not indexed | 2026-07-01 |
| https://shevato.com/apps/rising-seasons/shows/ishq-express-tt21099610/ | Crawled - currently not indexed | 2026-07-01 |
| https://shevato.com/apps/rising-seasons/shows/kids-behind-bars-life-or-parole-tt10132958/ | Crawled - currently not indexed | 2026-05-29 |
| https://shevato.com/apps/rising-seasons/shows/life-by-ella-tt20230770/ | Crawled - currently not indexed | 2026-06-11 |
| https://shevato.com/apps/rising-seasons/shows/major-league-wrestling-fusion-tt8287416/ | Crawled - currently not indexed | 2026-06-11 |
| https://shevato.com/apps/rising-seasons/shows/missing-tt6367940/ | Crawled - currently not indexed | 2026-06-05 |
| https://shevato.com/apps/rising-seasons/shows/mystic-tt11440422/ | Crawled - currently not indexed | 2026-07-09 |
| https://shevato.com/apps/rising-seasons/shows/one-room-tt7797662/ | Crawled - currently not indexed | 2026-07-06 |
| https://shevato.com/apps/rising-seasons/shows/plebs-tt2731624/ | Crawled - currently not indexed | 2026-05-25 |
| https://shevato.com/apps/rising-seasons/shows/returning-the-favor-tt7311010/ | Crawled - currently not indexed | 2026-06-14 |
| https://shevato.com/apps/rising-seasons/shows/secret-world-of-sound-with-david-attenborough-tt31186319/ | Crawled - currently not indexed | 2026-06-16 |
| https://shevato.com/apps/rising-seasons/shows/somebody-feed-phil-tt7752034/ | Crawled - currently not indexed | 2026-05-24 |
| https://shevato.com/apps/rising-seasons/shows/survivorman-tt0770659/ | Crawled - currently not indexed | 2026-06-04 |
| https://shevato.com/apps/rising-seasons/shows/the-bionic-woman-tt0073965/ | Excluded by noindex tag | 2026-09-10 |
| https://shevato.com/apps/rising-seasons/shows/the-grand-ish-tour-tt42206913/ | Crawled - currently not indexed | 2026-07-01 |
| https://shevato.com/apps/rising-seasons/shows/the-missing-stone-tt13669622/ | Crawled - currently not indexed | 2026-06-04 |
| https://shevato.com/apps/rising-seasons/shows/the-spa-tt2692508/ | URL is unknown to Google | - |
| https://shevato.com/apps/rising-seasons/shows/timon-and-pumbaa-tt0112197/ | Excluded by noindex tag | 2026-08-30 |
| https://shevato.com/apps/rising-seasons/shows/underbelly-tt1119176/ | Crawled - currently not indexed | 2026-06-03 |
| https://shevato.com/apps/rising-seasons/shows/where-your-eyes-linger-tt12418132/ | Crawled - currently not indexed | 2026-07-03 |
