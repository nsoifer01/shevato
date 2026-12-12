# FINDINGS - FPL Planner

Accumulated engineering knowledge for this app: discoveries, root causes,
quirks, constraints, decisions and regression risks that a future session would
otherwise rediscover the hard way. This is a LIVING document, not a diary:
rewrite sections when the truth changes, merge duplicates, delete what stops
being true. `README.md` (beside this file) says what the app is and how it
works; this file says what we learned building it.

Experiment history with verdicts lives in `experiments/` (`registry.md` is the
index; its Methodology section is REQUIRED reading before any planner or model
experiment). This file summarizes and points at it rather than duplicating the
tables.

---

## Regression prevention: the defect ledger (since 2026-10-16)

Two "comprehensive" pre-GW7 audits found 8 and then 23 defects, every one past
thousands of green tests, none by CI or monitoring. The cause was never effort.
It was method: **tests reproduced the engine's own calculations, and each fix
was pinned to the single state that exposed it**, so the neighbouring states
(two weeks of lag, not one; the hero beside the card; two free transfers, not
one; the week after a Free Hit) stayed untested and broke next. The rules that
follow from it are in the repository `CLAUDE.md` ("FPL Planner: regression
prevention"); this ledger is how they are measured.

**Every defect found from now on gets a row**, whoever finds it, with "found
by" set honestly. The trend to watch is the share found by `CI` or `monitor`;
a row found by `owner` or `audit` means a guard was missing, and its last
column names the guard added so the whole category is covered, not the case.

| # | Defect | Found by | Category | Guard now |
| --- | --- | --- | --- | --- |
| 1 | History 1 week behind picks over-counted free transfers, re-offered a played chip | audit (#611) | R1 coherence | historyCaughtUp; manager-state-properties |
| 2 | Projected weeks planned on a shrinking horizon (buy then sell) | audit (#611) | R2 search | planner horizon test; optimizer-reference |
| 3 | Better 3-move plan cut by the 16-wide shortlist | audit (#611) | R2 search | registry 47/48; optimizer-reference |
| 4 | Triple Captain "looks better" on a tie | audit (#611) | R3 claim vs number | betterLaterGw; surface-consistency |
| 5 | Bench Boost alternative printed +0.52 while ranking 0.43 below | audit (#611) | R3 claim vs number | deltaWithChipValue; surface-consistency |
| 6 | "0 chips ... none of them", "1 chips", eight identical "Your squad" rows | audit (#611) | R4 boundary copy | surface-consistency copy lint |
| 7 | Late joiner's selling prices overstated | audit (#611) | R1 coherence | rule 3 floor (limit documented) |
| 8 | A consistency case skipped on every run | audit (#611) | R5 dead test | empty class fails; mutation-check |
| 9 | History 2+ weeks behind still over-counted (fix #1 incomplete) | audit (#613) | R1 coherence | historyGaps; manager-state-properties |
| 10 | Transfer list behind history mispriced recent buys | audit (#613) | R1 coherence | transfersBehind; manager-state-properties |
| 11 | A previous team's data status lowered the next team's confidence | audit (#613) | R1 coherence | forgetEntryStatus; gw7-audit-followup-ui |
| 12 | Hits never searched with 2+ free transfers | audit (#613) | R2 search | hitDepth (registry 48); optimizer-reference; mutation-check |
| 13 | Fast proxy and objective disagree; better plans missed | audit (#613) | R2 search | polish (registry 48); search-corrections |
| 14 | "Why not" routes deeper than the planner searches | lead, fixing #12 | R2 search | profile maxHits; optimizer-reference differential |
| 15 | Hero confidence line contradicted the alternatives card | audit (#613) | R3 claim vs number | shownDelta; surface-consistency |
| 16 | Triple Captain later weeks valued on two scales | audit (#613) | R3 claim vs number | registry 49 |
| 17 | "Counting what the chip is worth later" on Wildcard/Free Hit | audit (#613) | R3 claim vs number | surface-consistency |
| 18 | Projected chain checked free transfers only, not squad or bank | audit (#613) | R3 oracle gap | plan-audit chain checks |
| 19 | Expiring chip shown as "Hold" in its last week | audit (#613) | R4 boundary | expiringChips; surface-consistency |
| 20 | "2 player", "over 1 gameweeks", "1 transfers" | audit (#613) | R4 boundary copy | surface-consistency copy lint |
| 21 | Health run red on correct data after a Free Hit | audit (#613) | R6 ops path | freshLimitSeconds; probe-freshness |
| 22 | Team id could reach the public health report | audit (#613) | R6 ops path | scrubUpstreamText; mutation-check |
| 23 | Concurrent refusals lost from the count | audit (#613) | R6 ops path | CAS record; fpl.test |
| 24 | Retry-After as a date ignored | audit (#613) | R6 ops path | retryAfterSeconds; mutation-check |
| 25 | Every caller went upstream as a backoff ended | audit (#613) | R6 ops path | recovery lease; fpl.test |
| 26 | `--entry none` failed on GitHub | audit (#613) | R6 ops path | probe-freshness |
| 27 | A throw before the probe stored no result; history write cost the alert | audit (#613) | R6 ops path | fpl-health.test |
| 28 | GW7 brute force filtered on a field that does not exist | audit (#613) | R5 dead test | fixed; mutation-check |
| 29 | Demo dataset internally inconsistent | lead, via #10 | R5 fixture realism | demo held to real-data checks |
| 30 | e2e GW1 states impossible for any manager | CI (#613) | R5 fixture realism | GW1 states rebuilt |
| 31 | Late-joiner floor documented as never above the price paid | audit (#613) | R5 unverified claim | claim corrected |
| 32 | A transfer list ending before a Wildcard week priced Wildcard buys at their start price, silently (5.9 for 5.5) | CI: manager-state-properties (new, 2026-10-17) | R1 coherence | squad.js unexplainedPlayers (every held player is in the starting squad or a listed buy; 0 false flags on 21 real managers and 1,000 generated seasons); mutation-check |
| 33 | With 2 free transfers a free pair 0.18 and 0.40 better than the plan was never recommended. Two causes, not one: a sale made only to fund the other move was never an outgoing candidate (variant-21), and the shortlist ranked on a proxy that adds the bench's auto-sub value the planner's objective leaves out, so plans it preferred sat 25th to 54th and were cut (stress-5). A sweep of 396 seeded squads found 7 such misses on master | CI: optimizer-reference (new); closed 2026-11-02 | R2 search | `fundingPairs` and `shortlistOnObjective` (registry 50; the shortlist half by owner override of its replay guard, 2023-24 at -15.4 a window); both `todo`s and three neighbours (1 and 2 FT, one more of each cause) are reference cases; a property that within one move count the search orders plans exactly as `scoreCandidate` does; transfers.test restated on chips.js `squadTrajectory`; 0 of 396 after; 4 mutants |
| 34 | The "held on a tie" test never tested a tie (`>=` survived) | mutation-check (new) | R5 dead test | tie assertion in chips.test |
| 35 | The search's own club-limit check was unguarded; illegal plans could crowd the shortlist and a legal +15 upgrade be dropped for a roll | mutation-check (new) | R5 dead test | crowded-shortlist case in transfers.test |
| 36 | One 403 backed the whole proxy off for 120 s (503s for every uncached path, the app's own retry defeated); the probe read once where the app retries; a red result then stood six hours (#616) | monitor (#616, 2026-10-17) | R6 ops path | corroborated backoff, `x-fpl-upstream`, probe re-read, hourly recheck while red; fpl.test, fpl-health.test; 5 mutants |
| 37 | Both health probes judged FPL's routine update after a deadline as a failure: GitHub started the probe 5 s after GW8's deadline and every manager read 503'd (red, exit 2), and the Netlify 18:41 run would have opened an incident 11 min after GW10's 18:30 deadline | monitor (GitHub probe run 39995547754, 2026-10-23) | R6 ops path | `UPDATE_WINDOW_MS` / `updateWindowAt`: the CLI waits the window out, the Netlify run defers to the next hour, deferral counts as the scheduler running; probe-sample, fpl-health, probe-freshness; 6 mutants |
| 61 | Historical decisions could see entrants at a later-observed price and use the final recorded club for a player who had yet to move | audit | R2 replay evidence | Deadline roster and opening asset use observed rows. Generated entrant, club-change, double and calendar tests in replay-known-fixtures. |
| 60 | The current transfer search can prefer a move to holding the squad for the entire horizon even when the same move one deadline later yields more points and keeps the same follow-up moves feasible | audit | R2 search | Experimental matched timing comparison and generated path-scoring cases. Both timing ranking variants rejected in the experiment registry. |
| 59 | The client cache kept every finished gameweek's `event/N/live` (~0.5M each) and trimmed itself only after the shared shevato.com origin refused a write, so it grew to 2.0M on the owner's device and a Trip Planner save of 28 changes was refused (2026-12-09) | owner (Trip Planner report, diagnosed in session) | R6 ops path (a resource with no bound shared with other apps) | `PERSIST_BUDGET_CHARS` (1.2M): oldest own entries go before a write, an over-budget copy stays in memory. api-storage-budget.test (a 38-gameweek season on a quota-limited storage, the budget's edge, eviction order, an always-refusing storage) and the Trip Planner's cross-app-storage.test, shown to fail on the old code; mutants `cache-budget-off`, `cache-oversize-persisted` |
| 58 | The health run reported one FPL refusal episode twice (issue #718, 2026-12-08): a 60-minute run of 403s ended at 07:41:06.967, drawn by the 07:41 run's own fixtures read a second after that run started (07:41:05.919). The 07:41 run reported it, and the 08:41 run, whose checks all passed, failed on it again because "since the last run" meant since that run's START, keeping a recovered probe red and the issue open another hour | monitor (issue #718, read in session) | R6 ops path (the cutoff missed a neighbouring state: a refusal during the previous run) | the run stores the last refusal it judged (`refusalSeen`) and the next run judges from the later of that and the previous run's start (`judgedUpTo`); a refusal after it is still an incident, and a result stored before the field falls back to the start. fpl-health.test "a refusal the previous run already judged", shown to fail on the old code; mutant `health-refusal-judged-from-run-start` |
| 57 | Three FPL CI paths failed a run on ONE network blip from a service we do not control: the GitHub probe (`evidence-probe.mjs`) failed exit 2 on a single dropped connection, timeout or 5xx outside FPL's update window, among 60-75 reads; the health monitor's GitHub API calls (`health-monitor.mjs`, every six hours) had no retry at all, so one GitHub blip was exit 2 on a healthy site; and the weekly season-archive download (`fetch-history.mjs`) had none either | CI audit (owner-requested, 2026-12-04) | R6 ops path (a transient outage read as a result) | the probe asks a network, timeout or 5xx failure again twice (5 and 15 s; a refusal never), the monitor's API wrapper `retryingApi` retries throws, 429 and 5xx with the body read inside the attempt, and season downloads go through `archive.mjs` `fetchWithRetry`. A failure that lasts is still red. probe-sample, health-monitor and fetch-history-download tests, each shown to fail on the old code; mutant `probe-transient-5xx-not-retried` |
| 56 | The health run failed again on a partial FPL refusal (#708, 2026-12-04 00:41 UTC): one Fastly node (cache-iad-kiad7000199-IAD) answered 403 to three proxy reads in under three seconds, bootstrap-static and the owner's GW13 picks were served as 24-minute-old copies marked stale, and FPL answered the run's own direct request 200 in 64 ms. Row 48's excuse needs proof FPL answered that run, and its only proof was a fresh cache MISS; every other read of this run was a fresh cache HIT, so nothing counted and the run failed. The direct request already answered the question, but it was asked only after the checks were judged | monitor (issue #708) | R6 ops path (the excuse's proof missed a neighbouring state: every other read a cache hit) | the direct request is asked before the checks are judged, and its 2xx is proof too (`refusedWhileFplAnswered` `fplAnswered`); FPL refusing it as well still fails at once, and the excuse stays once-only. probe-refusal-waiver.test, fpl-health.test "the 2026-12-04 shape", shown to fail on the old code; mutants `probe-refusal-waiver-ignores-direct-answer`, `health-direct-answer-always-proof` |
| 55 | "Why not Haaland?" for the owner's GW13 squad (3 FT, 0.1m bank) answered "cannot be fitted into any legal squad" while selling Gonzalo, B.Fernandes and Rice for Haaland, Hughes and Schlager is legal, costs no hit and leaves 0.0m: routes of three moves and more grew only from LEGAL two-move routes, none existed, so none was searched. Its money sentence ("needs another 0.2m, even after selling the two players who raise the most") was the smallest shortfall among pairs that could not cover his price, before any refill was paid for | audit (2026-11-30, read-only end-to-end audit) | R2 search; R3 claim vs number | funding routes (`fundingPairs`, partials refilled at the cheapest legal price, completed by `replacementPool`) when no two-move route exists; "cannot fit" only when `affordabilityBound` proves it, otherwise verdict `unknown` ("not ruled out"); a funding-built route is labelled "Best route found" and the headline compares the plan with that route, not with every route; the club sentence states only what the bound proves. counterfactual-funding (8 tests, an exhaustive oracle written from the rules; 6 fail on the old code), gw13-2026 real fixture; 4 mutants `whynot-*`. Sweeps on identical inputs: GW13, 2,765 questions at 1 to 5 FT: only the 5 Haaland answers changed (4 false "cannot fit" to legal routes of 3 to 5 moves); GW7, 340 questions: 0 changed; plans identical |
| 54 | The Netlify health run timed itself on the wall clock (`Date.now`) and the plan inside it on the monotonic clock (`performance.now`), so a time-sync step during the run stored a run about 0.5 s shorter than its own plan (`fpl-health.test.mjs` "the plan is inside the run": 2 of 40 and 3 of 60 local runs, and once under coverage on 2026-11-28; logging both clocks over the same span showed `Date.now` 518-561 ms behind in 4 of 50). A step back could also hide a run past the 30-second limit; the two "FPL answered in N ms" diagnostics had the same flaw | test failure under coverage, investigated (PR #694, 2026-11-28) | R6 ops path | the run and both diagnostics time on `performance.now`, rounded like the plan; fpl-health.test "a wall-clock step during the run does not change the run time it stores" (fails on the old code every time); 0 of 100 repeats of the original test fail; mutant `health-run-wall-clock` |
| 53 | The release copy (`fpl-archive.yml`) failed on one 403 from FPL's bootstrap (run 45087799507, 2026-11-23 00:16 UTC): the script read FPL BEFORE the release or the staged snapshots, because the season label came from the bootstrap, so the refusal ended the run with nothing copied. Nothing was due and nothing was waiting (every staged entry was already on the release), so no data was lost; the next run passed. #665's tests rebuilt the production sequence by hand without the bootstrap read, so they could not see it. Reading the code found two more of the same kind: "the game is being updated" also ended the run before the copy, and on BOTH schedulers one capture FPL refused threw away another capture taken in the same run (a pre capture beside a refused `event/N/live`); and the log of a refusal kept only "HTTP 403", so the 403's origin cannot be named | CI (run 45087799507; GitHub emailed the owner); the other three by Claude reading the code while fixing it | R6 ops path; R5 test that skipped the failing step | `scripts/lib/archive-run.mjs` runs the whole sequence: an FPL that cannot be read costs only the gate's capture, the season comes from the export's list, the run exits 75 (warning) after a complete copy and 1 for a failed copy, a due capture that failed, or a requested one; captures independent on both sides; refusals log the edge headers and body start; the season is derived inside the bootstrap's error handling (review of #687). archive-release R1 to R14 drive `runArchive` with a fake FPL, plus the script as a process; fpl-archive-stage "a capture FPL refuses"; 9 mutants `archive-copy-waits-on-fpl` and siblings. Open follow-up: no check detects the copy workflow stopping or lagging, or an overdue live capture (section below). Old code reproduced against the real release and staging, FPL forced to 403: exit 1 before any read; new code: 96 staged entries compared, release up to date, exit 75 |
| 52 | The GitHub probe's sample drew standings pages up to `floor(total_players / 50)`, but the overall league lists only RANKED managers, so its last pages answer 200, empty, `has_next: false`. On 2026-11-22 the deep page was 225810 with the standings ending at 225,236 (`total_players` 11.32M, ranked about 11.26M): its 3 managers were never candidates, 11 of 12 were read, and the run went red as UPSTREAM saying "0 empty, 0 unreadable". At that day's counts 114 of the next 20,000 slots draw such a page | monitor (GitHub probe run 44998635224, 2026-11-22), traced in session | R6 ops path | pages span the latest `ranked_count` (`rankedTotal`), which still overshot the measured end by about 4 pages, so a page past the end is drawn again in its own band below it (`PAGE_REDRAWS` 3, counted in the printed bound); an empty page that says more follow stays UPSTREAM. probe-sample; mutants `probe-sample-pages-by-total-players`, `probe-sample-no-page-redraw`, `probe-sample-empty-page-always-past-end` |
| 51 | The release copy (`fpl-archive.yml`) failed on one dropped connection: it downloaded all 42 staged snapshots every hour into an empty runner directory, none of it retried, and an FPL body cut off mid-read was not retried either. Reading the code behind it found three more: a run that died after uploading snapshots but before the manifest wedged every later run (gh refuses a no-clobber upload of an existing name), gh's `--clobber` deletes the manifest before uploading the new one so a failed upload left no index that the next run would have rebuilt from the staged copy alone, and any `gh release view` failure read as "no release yet" | CI (run 43330644438 failed and GitHub emailed the owner, 2026-11-12); the other three by Claude reading the code while fixing it | R6 ops path | `scripts/lib/archive-release.mjs`: pull only what the release lacks, `fetchWithRetry` (timeout, body inside the attempt, 408/429/5xx, Retry-After, jitter), gh retried, the index kept in `manifest.json` plus two copies replaced copy first, a copy ahead of `manifest.json` taken as the base, unindexed snapshots indexed from their own records, the index re-read before and read back after every replace; archive-release (32 tests, a kill at every write); 13 mutants `archive-*`; 3 of the same kills (write 1 none/land, write 2 none) run against real gh on a temporary release before GitHub rate-limited the account, the other 9 not yet run |
| 50 | A health-run test asserted that a real planning run finished inside 24 s of wall clock, so a busy machine failed it (seen under local `npm test`, 2026-11-09). Three more unit tests compared real elapsed time with a fixed window | owner-requested CI audit (2026-11-09) | R5 test that cannot be trusted | the health run's clock is injected and the test states the duration (24.0 s passes, 24.001 s fails); the other three are bounded by when the code really ran |
| 49 | The mutation baseline ran beside the mutants, and on a 4-core runner that starved it past the 10-minute limit: 2 of 3 GitHub runs of one shard read as a red baseline on healthy code | GitHub run of the sharded job (2026-11-09) | R5 test that cannot be trusted | the baseline runs first and alone, and a red baseline names its failing tests and whether it timed out |
| 48 | The health run failed when FPL's edge refused two or three of its parallel reads (11-05, 11-06, 11-09: 403s from one Fastly node, the rest of the run fetched fresh, FPL answering directly in about 30 ms, the next hourly probe passing). The re-read could not recover it, because two refusals are honoured for 120 s | monitor (issues #644, #648, #655) | R6 ops path | `refusedWhileFplAnswered` excuses it once and only with proof FPL answered that run (a miss that is not an edge replay); the hourly recheck follows, and a second excused run in a row fails. Mutants `probe-refusal-waiver-*`, `health-recheck-ignores-waiver`, `health-waiver-every-run` |
| 47 | The weekly `mutation` job could no longer finish inside its 20-minute limit on 2 workers: cancelled on 2026-10-26, 11-02 and 11-09 (44, 45 and 55 mutants reported), and a cancelled run prints no result table, so `monitor-deferral-not-alive` never reported | CI (weekly `scheduled`, 2026-11-09) | R5 test that cannot be trusted | four shards on separate runners at the same 20-minute limit (worst of nine runs on three shards: 15 m 15 s), each mutant stopped at its first failing test and named; `mutation-check.test` fails `npm test` when the table outgrows the limit |
| 46 | CPU budgets were compared beside the rest of a test share, so they measured the neighbours: one process read the same search at 2260, 2016 and 1491 ms against a 2000 ms budget. In 24 samples on GitHub it cost 678 to 1195 ms alone and 912 to 1564 ms in a share | CI (weekly `scheduled`, 2026-11-09) | R5 test that cannot be trusted | the six budgets run alone on their own runner (`test-budgets`), judged by the cheapest of repeated runs, at tighter ceilings there (`budgetMs`, about 1.3 times the worst measured) |
| 45 | `real-deadline-gw10` compared a payload frozen on 2026-11-05 with the machine's clock (`gameweekLifecycle` defaults `now` to `Date.now()`), so it passed until GW10's real deadline (2026-11-06 18:30 UTC) and failed from then on, red on every pull request. The next one to run was the Rising Shows refresh's #650, whose required `test` check held the data refresh for days | CI (refresh pull request #650, 2026-11-07) | R5 test that cannot be trusted | the line pins the payload's own time; the turnover is asserted at FPL's published deadlines; `frozen-fixture-clock` runs every `real-deadline-*` suite on four other dates and refuses a lifecycle call with no `now` in any FPL test. The whole estate (7,508 tests) was run once on 2026-11-22, 2027-03-15, 2027-06-15 and 2027-08-25: this was the only test that moved |
| 44 | `projection_inverted` fired when the best defender beat both the best midfielder and the best forward. GW10 2026/27 is such a week for real (Gabriel 5.98, Arsenal at home to Hull; Mbeumo 5.45, Haaland 4.97; FPL's own ep_next also tops its midfielders with a defender), so readiness fell to `display` and the app withheld lineup, transfers and chips from every manager for about five days, the whole GW10 planning window: every GitHub probe log from 2026-10-31 13:09 UTC (just after the GW9 deadline, when the app began planning GW10) to the fix on 2026-11-05 reads `blocked projection_inverted`, and the 06:23 run before it reads `chips`. The probe passed throughout (eleven GitHub runs, and every Netlify run until #644's unrelated stale proxy): its readiness check only asked whether the ladder licensed too much | session (a "we good?" check, 2026-11-05) reading the probe report it had passed | R6 ops path (the readiness gate misread a real state) | the rule counts defenders above the best attacker (3 or more; measured: a real deadline has at most 1, collapsed rates 4 to 21); new probe check "the pool's shape does not withhold the plan"; `real-deadline-gw10` on the GW10 payload, neighbours 0 to 5 in season-lifecycle, both directions in probe.test; 4 mutants |
| 43 | Registry 50's search reached every plan `search-corrections` pins without the polish, so `planner-polish-off` survived: the polish was unguarded although it still improves deep plans (5 of 117 squads at 3 to 5 FT, up to 1.40) | mutation-check (2026-11-02, the round that caused it) | R5 dead test | variant-31 at 4 FT and variant-21 at 5 FT in optimizer-reference's exhaustive one-swap neighbourhood; the mutant now runs that file too |
| 42 | The probe's sample paced its FPL requests on `Date.now()`: a wall clock stepping forward made it send two requests 21 ms apart, and one stepping back (the owner's WSL machine, about -964 ms every 32 s) made its polite gaps read as short to the test, which failed intermittently ("280 ms", 2026-10-25 04:34:18 UTC, the moment a logged clock step) | intermittent `npm test` failure, investigated (2026-10-25) | R6 ops path | pacing on `performance.now()`; probe-sample logs requests on the monotonic clock and runs the polite case under clocks stepping forward and back; mutant `probe-pacing-on-wall-clock` |
| 41 | After a deadline passed with the page open, the "Recalculate for Gameweek N+1" button planned gameweek N again (`reactToDeadline` left no pending squad, so `recalculate` reused the old squad state, whose gameweek the planner plans) | Claude, building the gameweek-transition e2e for #630 (2026-10-25) | R4 boundary | the moved branch builds the new gameweek's squad state as `connectAndPlan` does; e2e/plan-history G (fails on the old code: still "Gameweek 13") |
| 40 | A plan for the next gameweek, computed in the same session after a deadline, was compared with the previous gameweek's in-memory plan ("Plan updated", previously the GW N plan); the scope key named team and season only, and `diffPlanVersions` does not check the gameweek | owner review of #630 (2026-10-25) | R4 boundary | `comparableVersion` takes the in-memory record only for the same gameweek (`plan.gw`); plan-history-scope test 10, e2e/plan-history G; mutant `history-memory-any-gameweek` |
| 39 | Plan history was one map for whoever was planned last: a second team opened in the same browser got "Plan updated" against the first team's plan, the first team's plans in its History tab, a possible "your squad changed", and demo mode listed real plans | owner-requested production verification of #628 (2026-10-25) | R1 coherence | history scoped by team ID and season (`planHistoryScope`, `comparableVersion`, v2 shape, legacy never attributed, 3 scopes kept); plan-history-scope (10 tests), e2e/plan-history (35 checks; 7 of its first 18 fail on master); 4 mutants |
| 38 | A squad over three from a club because a player moved club (four Arsenal: Konsa joined) could not be planned at all ("refusing to return an invalid plan"), and the transfer search checked only the incoming player's club, so it could offer a move that kept four | monitor (GitHub probe sample, run 40136156321, 2026-10-24) | R1 coherence | `clubLimitBreaches` (validate.js): the limit binds on a changed squad, the held squad is exempt; one rule for validation, search, polish, why-not, counterfactual; gw8-2026 real fixture; inherited-club-limit (7 tests, all fail on master); 6 mutants |

**Open question (not yet a defect):** the first rotating real-manager sample
(2026-10-17, 12 managers) recommended a Wildcard at GW7 to all 7 who still
held the first-half one, including a manager ranked 661st. A squad the planner
rebuilds always scores best under its own projections (the optimizer's curse),
so the Wildcard's gain over any human squad is overstated, and the replay
cannot measure it: it only replays squads the planner built. Needs an
instrument that starts from real managers' squads before the bar is judged.

Categories, and the one guard that covers each WHOLE category:

- **R1, endpoints that disagree** (stale, lagging, partial or contradictory
  manager data): property tests that PERTURB real-shaped payloads and require
  the engine to return the truth or withhold, never a different number
  (`tests/manager-state-properties.test.mjs`).
- **R2, a search that does not optimise what it reports**: an exact reference
  on enumerable problems, differential checks between paths that answer the
  same question, metamorphic properties (`tests/optimizer-reference.test.mjs`).
- **R3, a number or claim on screen that is not the computed one**: render
  REAL plans across a matrix of managers, risk profiles, horizons and chip
  states and assert the surfaces agree (`tests/surface-consistency.test.mjs`).
- **R4, lifecycle and boundary states**: the same matrix, enumerated at the
  boundaries (0, 1, the cap; a window's last week; the week after a chip), plus
  a copy lint over all rendered text.
- **R5, tests and fixtures that cannot fail**: `npm run test:mutation:fpl`
  (weekly, and before any engine change ships), and every fixture held to the
  real-data invariants (`historyGaps`, `transfersBehind`, the chain checks).
- **R6, operational failure paths**: fault-injected tests of each dependency
  failing realistically, and the readiness gate's upstream versus application
  classification (`evidence-probe.mjs --sample`).

## "Cannot fit" from a search that stopped at two moves (found 30 November 2026)

**What happened.** The owner asked "why not Haaland?" for his GW13 squad
(three free transfers, 0.1m in the bank, Haaland 15.7m) and was told Haaland
"cannot be fitted into any legal squad". An exhaustive enumeration of every set
of up to three sales, refilled at the exact cheapest legal cost, finds no
route of two moves (the best leaves 2.2m short) and several of three; the
engine itself, asked afterwards, offers Gonzalo, B.Fernandes and Rice out for
Haaland, Hughes and Schlager: no hit, 0.0m left, 202.9 xP against the plan's
206.0.

**Why.** `enumerateRoutes` builds one-move routes, then pairs, then grows
routes of three moves and more from the best LEGAL routes of the depth below.
A player only a third sale can pay for has no legal pair, so the frontier was
empty and the deeper depths never ran; with no route, the answer reported a
limit of the search as a rule of the game, which the README's contract
forbids. The money sentence beside it took the smallest shortfall among pairs
that could not cover his price, so it ignored the replacement the second sale
needs: the two players who raise the most DO cover Haaland, and fail only
because nothing is left for a midfielder.

**Fix.** When no two-move route exists, the search also carries partial
routes: a sale in his position plus sales refilled with the cheapest player
the club limit allows, ranked by the money still missing; each depth sells one
more, and a partial the new sale pays for is completed by `replacementPool`
like every route (then upgraded by the existing depth step). Nothing of it
runs when a pair exists, so those answers are byte-identical. With no route,
"cannot fit" needs a proof: `affordabilityBound` is the most money any route
of the searched depth could leave (the sales that free the most, each refilled
by the cheapest player of its position, ignoring club limits and duplicate
refills, so no real route leaves more), and a club-aware version when his club
is full. Below zero, the answer is "cannot fit" and quotes that bound as "at
least" the shortfall; otherwise the verdict is `unknown`, "No route containing
him was found within N transfers, and one is not ruled out". A funding-built
route is the best FOUND, so its row reads "Best route found containing him", a
line says it is not shown to be the best there is, and a headline comparing it
names it ("the recommended plan projects higher than the best route found with
him"); none of it claims that no shorter route exists, because one may (the
funding search can itself find a legal pair, and one-move routes may exist).
When his club is full, the club sentence states what is proven, that a route
must also sell a club mate and no such route inside N transfers can pay for
him, not that no move frees a place (one always can).

**Cost.** Measured on identical inputs, base and fix interleaved in one process
(min of 5): the 119 most expensive other targets at 5 FT cost the same (-1.2%,
noise), because the funding path runs only for a target no pair reaches;
Haaland went from 1.9 ms (a wrong answer) to 45 ms. Across Haaland priced
15.7m to 32.0m at 1 to 5 FT the slowest answer was 39 ms CPU, against a median
of about 160 ms for an ordinary question. No memory retained (heap after GC
unchanged; max RSS within run-to-run noise).

**Known and left.** The bound can fail to prove an impossibility (two refills
from one cheap player, a refill over the club limit): the answer is then
`unknown`, never "cannot fit" and never a route. On the GW13 squad priced
15.7m to 32.0m that happened twice in 275 questions, both genuinely
infeasible. The funding route is a heuristic like the rest of the beam: in
every sweep it found a route whenever one existed, but that is measured, not
proven.

## A squad over the club limit by a transfer it never made (24 October 2026)

**What happened.** The first `full` probe on master after #627 sampled a
rank-8.0M manager whose squad holds Raya, Konsa, Zubimendi and Eze: four
Arsenal players. Konsa (id 31, an original Aston Villa id) moved to Arsenal
after the manager picked Konsa, and the manager has made no transfer all season.
FPL accepts that squad. The planner threw "refusing to return an invalid plan
(club_limit ...)" and the manager got no plan; the app runs the same engine, so
on the site they would have seen the same failure. The probe, exactly as
intended, called it APPLICATION (exit 1).

**Why.** `validatePlan` judged the squad as if it had just been picked, so even
"roll" (no transfer) failed, and `transfers.js` checked only the incoming
players' clubs, so "sell a Liverpool player, buy a Spurs one" passed the search
while still holding four Arsenal. **FPL's rule is about a change**: a squad that
is picked or changed may hold at most three from a club; one held untouched is
legal to keep whatever a player's later club makes it. The fix states that once
(`clubLimitBreaches(squad, players, limit, heldIds)`: a squad identical to the
held one is never a breach, any other is judged in full) and every site asks
it: `validatePlan`, the transfer search, the planner's polish, the single-swap
"why not" and the counterfactual's routes and baseline. A Wildcard and a Free
Hit build a new squad and were already held to the limit by the builder; the
week after a Free Hit plans the reverted squad as held.

**How many managers can hit it.** Not one squad: a class. The GW1 capture of
2026-08-21 against today's bootstrap shows ten players who changed Premier
League club after the GW1 deadline (Martinez, Baleba, Enzo, N.Jackson, Delap,
Muñoz, Ndiaye, Grealish, Marmoush, Savinho; Konsa is outside that trimmed
capture), and nobody between the GW4 capture and GW8. Any manager who held
three from a destination club plus the mover, and has not transferred since,
holds four. It surfaces in January again, and whenever FPL reassigns a club.

**Tests (fixed by category, neighbours included).** `inherited-club-limit.test.mjs`
counts clubs from FPL's own `element.team`, never the engine's `teamId`, and
restates the rule inside the test: the real four-Arsenal squad plans and every
transferring week is within the limit; with one free transfer the roll keeps
the held squad and every one-move plan sells an Arsenal player; `validatePlan`
on held, kept-four, sold-Eze, bought-a-fifth and built-from-nothing; exactly
three (buying a fourth is a breach); two clubs over (fixing one is not enough);
Wildcard and Free Hit squads; the week after a Free Hit; and "why not" offers
no move that keeps four and says why. All seven fail on master's engine.
Each site has its own mutant. **A test enshrined the defect**: `planner.test`'s
"an invalid plan throws" used a held squad with six from one club as its
example of an invalid plan. That squad is now planned (it rolls: two transfers
cannot reach three), and the throw is held by a squad FPL can never produce, a
goalkeeper listed as a defender. Plans for the five real GW7 managers, whose
squads are within the limit, are byte-identical before and after.

**The page says so (2026-10-25).** An informational banner with the plan
(`inheritedClubNotice` in `ui/plan-model.js`, `inheritedClubLimitBanner` in
`ui/dashboard.js`, notice kind `club-limit`) names each club over the limit,
its count and players, says FPL lets the squad stand and that the next transfer
must restore the limit, and says what this plan does about it: no transfer, the
sales the rule requires, or a Wildcard or Free Hit that rebuilds within it. Each
required sale carries "Partly required by the club limit" in its own transfer
pair. It is deliberately NOT a squad warning: those render under "Data quality",
which would call a legal squad bad data. A sale note first sat after its pair's
gain row, which put it directly above the NEXT sale, where it read as that
sale's; the browser suite now checks it sits between its own pair's cards and
gain row, and that check failed on the first placement.

## Plan history was one team's, whoever was planned last (found 25 October 2026)

**What happened.** Verifying #628 in production, the four-Arsenal manager was
opened after the owner's team in the same browser, and the page showed "Plan
updated: Previously Make 1 transfer: Calvert-Lewin out, Evanilson in", which
was the OWNER's plan, on a team that never held Calvert-Lewin.

**Why.** `fplPlannerPlanHistory` held one map of gameweek -> versions and no
team or season, and every reader took it whole: the "Plan updated / unchanged"
comparison (`computePlan`, from `state.lastVersion` or storage), the "Plan
rebuilt: your squad changed" fingerprint check (`connectAndPlan`), and both
History tab views. The in-app team switch reset the bundle but not
`lastVersion`, and the History tab in demo mode read the real store. Same
category as ledger row 11 (a previous team's state reaching the next team).

**Fix.** One scope, `<teamId>|<season>` (`planHistoryScope`), for every read
and write; readers get that scope's per-gameweek map, so the views and the
differ did not change shape. The in-memory version is `{ key, record }` and is
used only for the same scope (`comparableVersion`); demo mode keys its own
session and touches no stored history. Limits: the old 5 versions x 8
gameweeks per scope, and the 3 most recently written scopes (143 KB measured at
every cap with real input snapshots, under the sync layer's 700 KB refusal).

**Legacy and other devices.** Old records name no team, and the defect itself
mixed teams in them, so ownership cannot be established: they are never read
as anyone's, and the first scoped write replaces them. An old-code device that
writes after this one adds its legacy map beside the scoped one; the new code
ignores it and drops it on its next write, and the old code ignores the scoped
part (non-numeric keys). Sync is still last-write-wins on the whole key, so two
devices planning DIFFERENT teams at the same moment can still drop one
device's newest version, as before this change; no team's plan is ever shown
as another's.

**The gameweek is part of the boundary too (owner review, rows 40 and 41).**
The scope key names a team and season, and the in-memory version survived a
deadline: with the page open across it, the next gameweek's first plan was
compared with the previous gameweek's ("Plan updated", previously the GW13
plan, reproduced in the browser). `comparableVersion` now takes the in-memory
record only when its own `plan.gw` is the gameweek being planned; a
recalculation inside a gameweek is still compared, and the old gameweek's
versions stay in its own History block. Building that browser case found that
the "Recalculate for Gameweek N+1" button planned gameweek N again, because
`reactToDeadline`'s moved branch left no pending squad; it now builds the new
gameweek's squad state exactly as `connectAndPlan` does. The same e2e confirms
in the real app that legacy history is never listed and is replaced on the first
write, that four teams leave three scopes, and that a payload which does not
name its season stores and compares nothing.

**Tests.** `plan-history-scope.test.mjs` runs app.js's sequence (compare,
remember, persist) through the real store: A then B, B recalculated, back to A,
reload, same gameweek across teams, two seasons, legacy, corrupted and
half-synced values, demo mode and a fresh install, the caps and the synced size.
`e2e/plan-history.mjs` drives app.js, switching teams with "Use a different
Team ID", crossing a deadline with the page open, and checking legacy history,
the team cap and an unknown season (35 checks). On master's code its team
checks fail 7 of 18, showing exactly the production card, and the unit tests
fail on master's semantics.

## Request pacing on a clock that steps (25 October 2026)

**What failed.** `probe-sample.test`'s politeness check failed once in a full
`npm test` run: the first two requests 280 ms apart, against a promised second.
It passed alone three times and on every CI run.

**What the evidence established.** The owner's WSL machine steps its wall
clock back about 964 ms every ~32 s (measured against `performance.now()` over
100 s: -962, -966, -964 ms; `systemd-resolved` logs "Clock change detected"
every ~31.5 s), and the journal shows a step at 23:34:18 local, 04:34:18 UTC,
the failing run's first request. The probe paced and the test measured on
`Date.now()`, so a step back during the probe's one-second sleep shortened the
LOGGED gap (about 1000 - 964 + the bootstrap read) while the real gap stayed
over a second. Reproduced deterministically with a wall clock stepping on every
reading: stepping back 0.3 s, the wall-clock log reads 721 ms where the
monotonic gap is 1,621 ms; stepping FORWARD 1 s, the probe really sent the
first two requests 21 ms apart while the wall-clock log read 3,022 ms, so the
test could never have caught the genuine failure.

**Fix.** The gap is taken on `performance.now()` (from `-Infinity`, so the first
request is not delayed); the update window and every deadline stay on the wall
clock, which is what they are measured against. The test logs each request on
the monotonic clock and runs the polite case under clocks stepping forward and
back; on the old pacing it fails ("request 2 came 17 ms after the one before").
Not changed, for want of evidence: the Netlify run's duration check and the
monitor's 90-second wait also time on `Date.now()`, where a step could move
them by about a second; Netlify's run times have stayed between 10 and 19 s.

## The GW8 deadline (23 October 2026): a probe that landed in FPL's update

**What happened, from the run log and FPL.** GitHub started the `full` probe
(run 39995547754) at 17:29:57 UTC; its first request left at 17:30:05. GW8's
deadline was 17:30:00 (`bootstrap-static` events). Bootstrap and fixtures were
served, and every payload invariant and the built-squad plan passed; then the
owner's entry and all 14 sampled managers (12 asked, 2 spares) came back HTTP
503, so not one manager check ran, and the run exited 2 (UPSTREAM only, 16
checks). The next scheduled run, 21:43, was green, as is every run since; the
Netlify probe (18:41 slot) never saw it.

**Not an outage, and not the planner.** FPL 503s manager reads for about half
an hour after every deadline while it moves the gameweek on (GW1-RUNBOOK.md,
Fact 4: 17:30 to 17:57 at GW1). The run read FPL directly (`--direct`), so the
proxy and the app were not in the path; what visitors saw in those minutes is
the known deadline behaviour (stale copies labelled stale, the new picks 503,
the page retrying every 75 s, "The data layer around a deadline" below), which
no log this plan can read back would confirm for that night. **What the 503
bodies said is not known**: the probe never kept a failed body. The CLI now
reads it and names FPL's "The game is being updated." when it is there.

**Our defect: both probes treated a scheduled FPL state as a failure.**
GitHub fires this schedule hours late at random, so any run can land on a
deadline. Netlify fires on time, at :41, which makes its collisions
predictable: the 18:41 run is 11 minutes after an 18:30 deadline (GW10, 6
November). If FPL already calls GW10 current by then, the owner's GW10 picks
are not cached yet, so the run would read them as a 503 (as #616's 12:41 run
read GW7's), open an incident with an @mention, fail a workflow run, and close
it all an hour later. Now the hour after the most recent deadline is
FPL's (`UPDATE_WINDOW_MS`, the proxy's `POST_DEADLINE_WINDOW_MS`):
- the CLI asks a 5xx or FPL's notice again every minute until FPL answers,
  then checks everything, and prints what it waited (`update`). It is NOT a
  pass by default: a read still failing when the hour ends is UPSTREAM, saying
  so, and refusals, 404s, timeouts and network errors are never waited. The
  workflow's timeout went from 15 to 75 minutes for the wait; the repository
  is public, so the minutes are free.
- the Netlify run, which cannot wait inside 30 seconds, leaves its slot
  unclaimed and writes `deferred`; the next hourly invocation is outside the
  window and probes. A deferral counts as the scheduler running in
  `statusOf` and the monitor (otherwise a deferred slot reads stale for the
  seconds between 7 h after the last run and the next run storing), and never
  changes a red result.

**Against 17 October (#616, next section).** Different mechanism, same
family. There, FPL refused one read at random and our proxy turned it into two
minutes of 503s; the fault was ours and the fix was in the proxy. Here, FPL
was doing what it does after every deadline and the fault was the probes'
schedule-blindness. What they share: a probe that read FPL once, at a moment
when a failure was expected and transient, and judged it as an incident. The
category is R6 (ops path), and the neighbouring states tested are the window's
first seconds, its last minute, its close, before the deadline, a refusal
inside it, the notice before any deadline is known, and a red result deferred.

**Still open.** Whether FPL's update ever outlasts the hour: if a run reports
"outlasted its routine update", that is new information about FPL, not noise.

## Issue #616 (17 October 2026): one refused read, a site-wide backoff, six hours red

**What happened, from the run log and the status record.** The 12:41 UTC
Netlify probe read bootstrap, fixtures and the owner's entry, history and
transfers in parallel, then his GW7 picks. FPL's edge (`cache-iad`) refused
ONE manager read with a 403 and no Retry-After; FPL answered the run's own
direct request a moment later 200 in 44 ms. The proxy recorded the refusal and
backed off for 120 s, so the rest of that run was answered by our own
backoff: transfers from the copy the 06:41 run had fetched (stale, 21,600 s),
and the picks, never cached, with a 503. The run failed two checks, opened
#616 with an @mention, and the GitHub dispatch (#42) and the 12:53 backstop,
which GitHub started at 15:58 (#43), both failed on that one snapshot. By
18:27 both paths were fresh by hand; the 18:41 run passed and closed #616.

**Three of our defects, none of them FPL's.**
- The proxy backed the whole site off on a single 403. The two isolated 403s
  on record (2026-10-16 21:41, 2026-10-17 12:41) each refused one request
  while the requests around it were answered, which is per-request refusal
  from some of Netlify's egress addresses, not a block; the backoff turned
  each into two minutes of 503s on every uncached path, and the app's own
  single retry of a 503 (`js/data/api.js`) met the backoff too. Now a 429, or
  any refusal with a positive Retry-After, backs off at once, and a 403 backs
  off only when a second one follows within `REFUSAL_CORROBORATION_SECONDS`
  (300). The two-hour block of 2026-10-16 (28 of 28 refused) still backs off,
  one request later.
- The probe read each payload once, where the app retries. Its own refusal
  check called the episode a blip ("0 min") while two other checks failed on
  that same blip. Now every degraded proxy answer names its cause in
  `x-fpl-upstream`, and the probe re-reads one an FPL-side cause degraded,
  once, a second later (`rereadingFetch`), reporting the first as `transient`.
  It never re-reads an answer degraded for our own reasons, so a proxy bug or
  our quota still fails the run.
- A red result stood until the next six-hour slot. Now the function is
  invoked hourly and probes between slots only while red (`slotFor`). A
  recheck that fails exactly as the run before it starts no GitHub run (each
  failed run is an email to the owner); a changed failure or a recovery does.

**Incident #604 (2026-10-14) was very probably the same mechanism**: a
six-hour-old bootstrap served stale while fixtures were fetched fresh in the
same run. It cannot be proven, because refusals were not recorded before
2026-10-16.

**Known and left.** A single refused read still costs that one visitor a
stale banner or a slower load, which is FPL's choice and is not routed around
(no rotating egress, no disguised UA). If isolated 403s become frequent, the
history's `transient` count is where it shows.

## The follow-up audit of #611 (2026-10-16, evening, before GW7)

An independent audit of PR #611 the same evening, by four disjoint auditors
each with its own repro scripts and an independent oracle (its own
free-transfer calculator from the rules, a brute-force and greedy search over
the planner's own objective, a render of every card), found more defects that
#611's own tests could not see. **The common cause: each new check was
pinned to the one state that produced the defect it fixed.** The history-lag fix
was tested at a lag of one week; the alternatives fix on the alternatives card
but not on the hero beside it; the transfer search on the 61 managers' real
squads, where nobody held two free transfers and a hit worth taking; the
health run on a manager with no Free Hit; the late-joiner floor on 12 joiners
whose evidence could not have failed. The lesson for the next audit: for every
fix, ask what the NEIGHBOURING states are (two weeks, not one; the other
surface showing the same number; the other free-transfer counts; the week
after a chip) and test those, not the reported one.

What was found and fixed, by area:

- **Manager state** (`squad.js`, `readiness.js`). A history TWO or more weeks
  behind the picks still replayed the missing weeks as "no transfers": on the
  five real GW7 managers the owner's 1 free transfer read 2 and the Bench Boost
  he played in GW5 was offered back; another read 2 as 4. Reachable whenever
  one refresh fails, because api.js serves a stored copy of any age while the
  new week's picks arrive fresh under their own key. Now `historyGaps` treats
  any hole as a missing history (no transfer, no chip, a banner naming the
  weeks). The same class on the transfer list (`transfersBehind`): fewer rows
  for a normal week than FPL's own `event_transfers` means the list lags, and
  recent buys would be priced at their start price; now withheld. Both checks
  are exact on real data: 411 histories without a gap, and 0 count mismatches
  over 200 normal weeks of 40 managers sampled at random plus the five GW7 ones
  (Wildcard and Free Hit weeks report 0 and are skipped). The committed demo
  dataset failed the second check (its history counted transfers in GW2, 11
  and 12 that its list did not carry) and was repaired with a coherent chain
  that leaves every held player's price, and the demo's 2 free transfers,
  unchanged; a test now holds the demo to the same checks as a real team.
- **The hero contradicted the alternatives card** (`confidence.js`). #611 made
  the card print the gap the planner ranked on; the confidence line still
  picked the runner-up by projected points, so the real GW7 Bench Boost
  manager read "the next best plan projects 0.5 more points ... once the
  transfer it spends is counted" above a card of -0.3/-0.4/-0.6 and an
  alternative that spends no transfer (60 contradictions in 135 plans across
  managers, risk profiles and horizons; 0 now). Both surfaces read
  `shownDelta`, and a lead is explained only by a cause the planner actually
  applied (hit bar, roll value, or the risk setting's variance term,
  `belowRiskPreference`), never a guessed one.
- **Copy**: a chip in its last week (the owner's first-half Free Hit at GW19)
  read "Hold", which means losing it; now "Not played, expires after GW19" and
  a sentence saying so. "2 player unlikely to play", "over 1 gameweeks" (GW38),
  "1 transfers" in History. "Counting what the chip is worth later" printed for
  Wildcard and Free Hit alternatives, which carry no keep value in the
  objective (and the matching `chip_outscored` sentence). A previous team's
  data-status rows (a mistyped id's 404) and a failed Live scores read, which
  the plan does not use, lowered the next plan's confidence.
- **Monitoring and proxy** (`probe.mjs`, `fpl-cache.mjs`, `fpl-health-run.mjs`,
  `evidence-probe.mjs`). The health run would go red on correct data in every
  week after the monitored manager played a Free Hit: it reads the previous
  gameweek's picks, which the proxy rightly keeps for a day, against an hour's
  freshness bar (now judged per path, `freshLimitSeconds`). An edge error page
  echoing the refused URL would have put a team id in the public health report
  and the store (`scrubUpstreamText`). The refusal count lost concurrent
  updates (now compare-and-set), Retry-After in HTTP-date form was ignored,
  and every caller of one path went upstream together the second a backoff
  ended (now one, under the lease, for an hour after a refusal). `--entry
  none` failed on GitHub while it meant "off" on Netlify. A throw reading the
  previous reading stored no result, and a failed history write cost the alert.
- **A test that tested nothing**: `real-deadline-gw7` filtered on
  `rules.maxPerClub`, which does not exist, so its "best of every legal single
  transfer" counted 543 illegal or unbuyable moves; it now uses `clubLimit` and
  asserts the exact 2,346. Every GW7 manager's free transfers are now pinned
  from a hand derivation (2, 3, 1, 1, 1), not only the owner's. And the browser suite's GW1 states served
  the demo's whole season of history and transfers beside GW1 picks, a shape
  no manager can be in, which held only while the demo's history and list
  disagreed; they now carry nothing after GW1 (`e2e/helpers.mjs`).

- **The transfer search** (`transfers.js`, `planner.js`; registry 48). On 40
  squads derived from the real GW7 managers an independent search found a plan
  the planner ranks higher on 13. Three (+2.7 to +8.2) were one-hit triples
  with two free transfers that were never generated: the depth ignored the
  profile's `maxHits`, so a hit only existed with ONE free transfer. Ten (0.1
  to 1.3) were ranked out on the search's fast proxy, which disagrees with the
  objective; #611's wider shortlist moved that line but half were out of reach
  of any width. Now the depth counts the allowed hits, and the two leading
  plans are polished on the objective itself. Nine 0.1 to 1.3 misses remained,
  each differing from the better plan in two or more moves; a whole-move swap
  closed none of them at twice the CPU. **Most of that residual was one
  mismatch, found 2026-11-02 (registry 50, ledger 33):** the search ranked its
  shortlist on `squadHorizonValue`, which adds the bench's auto-sub value, and
  the planner's objective does not pay it. With that term removed the search's
  exact score equals `scoreCandidate`'s objective to the last digit within one
  move count; with it they disagreed by 0.5 to 0.8 points (one sd) on plans
  0.04 to 0.40 apart. Together with funding pairs this took the exact 0 to 2
  move reference from 7 misses in 396 seeded squads to none. On the replay
  the shortlist change failed its pre-registered guard (2023-24 at -15.4 a
  window, limit -15; overall -2.4, t -0.45) and ships by owner override: it
  only lets the planner see what its own objective prefers. Deeper plans
  (three to five moves) are still a heuristic over 10^10 and are checked only
  by the one-swap neighbourhood; the five real GW7 managers and the owner match
  an exhaustive search for 0 to 3 transfers.
- **The search and the planner rank on one number; do not put the bench back
  into the search alone.** `optimizeLineup` still uses auto-sub value to choose
  WHICH eleven starts; what the planner does not do is add it to a squad's
  value, and a search that does ranks squads the planner will then refuse
  (transfers.test: a coin-flip keeper ranked first at 228.9 on the proxy is
  220.7 on the objective, 4.5 below holding). If bench points should count,
  and registry 50's 2023-24 loss hints they might, they go into
  `squadObjective` so both move together: a pre-registered model experiment,
  not a search setting. A real armband in the fast stage closes nothing more on
  118 squads at 2.2x the plan's CPU.
- **The Triple Captain compared weeks on two scales** (`chips.js`; registry
  49): projections inside the horizon, an extrapolation past it, so the same
  week was worth 5.45 or 6.30 and the week named best moved with the Horizon
  setting. Every later week is now extrapolated (+2.4 a window on the chips-on
  replay). Its rate is still read over the horizon, so the NAMED week can still
  differ between horizons when later weeks are near-ties (the owner: GW10 at
  5, GW14 at 3, 4, 6 and 8); a fixed three-week rate removes that and lost one
  window by 10.3, so it was rejected under its pre-registered rule. The
  play-or-hold decision is the same at horizons 3 to 8 for each of the three
  GW7 managers still holding the chip (hold, every time).
- **#611's CPU figure was low.** "About 10% more plan CPU" for the future
  horizon measured +19% to +43% per manager (owner 0.97 s to 1.16 s); the
  polish adds about 6% more. Still well inside the browser's ten-second budget
  and the GitHub probe; the Netlify run plans only the built squad.

### FPL refused the proxy again, briefly (21:41 UTC)

One 403 at 21:41:27 from Fastly POP `cache-iad` on an entry read (`x-cache:
MISS`, `retry-after: 0`, empty body). The proxy backed off for 120 s and the
page showed the "not answering" banner with every source marked stale; three
uncached reads in the SAME page load were answered 200 (the record was not
yet visible to their instances), and everything was fresh again at 21:45.
Refusals are therefore per request, not a block on the site: consistent with
some of the AWS egress addresses Netlify's instances use being refused and
others not, which is outside anything this code can change and must not be
routed around. The health run treats an episode under 30 minutes as a blip.
That backoff on a single 403 was itself the defect behind #616 (2026-10-17).

---

## Why every pre-gameweek audit found something (2026-10-16, before GW7)

**The answer: nothing automated ever looked at a real manager.** Of the 21
user-facing defects between GW1 and GW7 of 2026/27, the owner or a manual
pre-gameweek audit found 19, the health probe one and CI none. Production
monitoring judged FPL's payload and a plan for a squad the probe BUILT
(`buildSquadState({ entry: null, ... })`); CI ran one trimmed real history
and otherwise synthetic squads. So every defect on the manager-state path
(free transfers, the Free Hit revert, the value check, chip weeks) and every
"the words contradict the plan" defect could only be found by someone opening
the app on a real team, which is what the pre-gameweek audits were. Each fix
then pinned the one state it came from, so the class came back elsewhere.

**What now runs without anyone asking:**

- **Every six hours on Netlify** (`fpl-health`): the owner's entry
  (`FPL_HEALTH_ENTRY`, default 3855835; `none` turns it off) is read through
  the production proxy exactly as the app reads it, and three checks run on
  it: the free-transfer replay reproduces every hit FPL charged
  (`chargedHitDisagreements`, the independent witness that caught the
  2026-10-09 chip-week +1), the chips offered equal the raw catalogue less the
  chips played, and the squad, bank and value read agree with FPL. Its PLAN is
  not built there: a manager holding a Wildcard and a Free Hit costs 4.5 s of
  plan CPU locally against 1.4 s for the built squad, about 30 s on Netlify's
  seven-times-slower CPU, over the 30-second limit (measured; the run already
  takes 10 to 19 s).
- **Every six hours on GitHub** (`fpl-health.yml`, now also on the schedule):
  `evidence-probe.mjs --direct --entry` plans that manager with the app's
  default settings and holds the plan to its own numbers
  (`scripts/lib/plan-audit.mjs` `planConsistencyFailures`: no runner-up ranked
  above it unless the hit bar overruled it, none projecting visibly more with
  no flag, the expected points equal their parts, money, free transfers in
  normal and chip weeks, the headline, the projected chain). A failure fails
  the run, which emails the owner. Late by however late GitHub is, which is
  acceptable for a check that matters days before a deadline.
- **In CI**: `tests/real-deadline-gw7.test.mjs` plans five real managers on the
  real GW7 deadline payload (`tests/fixtures/gw7-2026`, `derive-gw7-fixtures.mjs`)
  and runs every plan-audit check on each; `tests/transfer-state-real.test.mjs`
  holds the replay to all 2,454 charged hits of 411 real managers, and shows
  the witness rejects the pre-2024 chip rule (49 disagreements) and a cap of two
  (41). Run on the engine as it was before this round, the GW7 file fails five
  of twelve tests, one of them the generic consistency check on its own.

**When adding a capture**: a new deadline fixture with real managers is the
cheapest protection this app has. Derive it the way `derive-gw7-fixtures.mjs`
does (identities removed, picks/history/transfers kept exactly), choose
managers for the paths that are live that week (a chip just played, banked
transfers, a doubtful player), and add them to the loop in the test.

### What the audit verified, and on how much

- **411 managers** (top 200, 210 random from rank 50k to 9M, the owner), every
  witness FPL publishes: 0 free-transfer disagreements over 2,055 gameweeks
  (325 under a Wildcard or Free Hit), 0 value-check mismatches on 402 squads,
  0 GW1 start-price mismatches on 399, 0 chip-ledger errors, 0 squad-chain
  breaks, every GW6 Free Hit reverted to its GW5 squad and bank. FPL added no
  free transfer across the three-week GW5-GW6 break.
- **61 managers' plans**, recomputed independently: the transfer argmax over
  every legal single (and pairs, and three-move neighbourhoods), the XI by
  brute force over formations, captain and vice from captain.js's own formulas
  (and 4,000 random elevens: the captain explanation fired exactly when owed),
  the bench order by full auto-sub enumeration, determinism. For the owner, Hall
  to Gabriel is the best of 2,346 legal single transfers and Gonzalo is the top
  projection in the eleven.

### What it found, and fixed

1. **A history one gameweek behind the picks over-counted free transfers.**
   History and picks are cached under separate keys at the proxy, the edge and
   the browser, so just after FPL moves the gameweek on the picks can be the
   new week's while the history ends a week earlier. The missing week passed
   the banked count through (`transfer-state.js` `recorded: false`), which is
   only right when it made no transfers: 2 banked and 2 spent read 2 for the
   next week where FPL gives 1, silently, and a chip played that week was
   offered again. The picks payload carries FPL's own row for its gameweek
   (`entry_history`) and its chip (`active_chip`), so `historyCaughtUp` in
   squad.js fills the gap with FPL's numbers before anything replays. The
   comment and test that claimed a missing week "never inflates the count"
   were wrong for any week with transfers, and now say so.
2. **The projected weeks were planned on a shrinking horizon.** Week gw+k was
   planned over the 5-k weeks left in this week's projections, so the last card
   was a one-week decision: the owner's GW11 sold Tarkowski, bought in GW10,
   for a one-week +0.9, when GW11-15 favour keeping him by 0.7. Each projected
   week now gets projections of its own reaching its full horizon; this week's
   decision never reads them (pinned bit-identical) and the replay, which turns
   future transfers off, is untouched. About 10% more plan CPU.
3. **A better three-move plan was cut before the planner ranked it** (+0.31 on
   its own objective, a real manager with 3 free transfers). The exact re-score
   shortlist is 24 rather than 16 (registry 47).
4. **A Triple Captain held on a tie was told a worse week "looks better"**:
   "Tripling Haaland adds 7.2 ..., the best week left is worth 6.1" followed by
   "Triple Captain looks better around gameweek 16", on 8 of 61 managers, and
   the chip row read "Best around GW16". `betterLaterGw` in chips.js is now the
   one answer to "is a later week genuinely better" for the sentence, the row
   and the chip note; a Wildcard or Free Hit's best week (no value, a
   structural claim) stands as before.
5. **Bench Boost alternatives printed the wrong gap.** A same-chip alternative
   read "+0.52 pts" while ranking 0.43 below the plan, under "none of them
   scored higher", because `deltaWithChipValue` was only set when the chips
   differed, and a Bench Boost or Triple Captain is credited its NET value per
   squad. Same-chip timing alternatives now show the ranking gap, and are
   titled with their own moves ("Play your Bench Boost: Wissa to Gonzalo, ...")
   instead of three identical "Play your Bench Boost".
6. **Copy.** "You have 0 chips playable this gameweek, and none of them clears
   its bar" above "You have 0 chips available" for a manager with no chips, and
   "You have 1 chips ... none of them"; the data status listed "Your squad"
   once per gameweek the History tab read, up to eight identical rows, and now
   names the gameweek.
7. **A late joiner's selling prices could be OVERSTATED.** A squad created
   after GW1 had its original picks priced at the season-start price. That
   was recorded as "safe, it only understates", which is false: selling price
   rises with the purchase price, so a player who FELL before the manager
   joined and has risen since is sold for more than FPL pays, and a transfer
   FPL refuses can be recommended. Measured on the 12 GW2 joiners among the
   411: their picks' prices at the joining gameweek's first fixture plus the
   bank equal FPL's own squad value for that week, 12 of 12, while the start
   prices sit 0.0 to 0.5m below it; one pick (8.0 at the start, 7.9 at GW2)
   had fallen before joining. The exact price paid is the price on the day the
   squad was built, which nothing public states, so `reconstructPurchasePrices`
   rule 3 takes the lower of the start price and the player's lowest listed
   price up to the joining gameweek (`joinPriceFloors`, from element-summary).
   Below what was paid wherever a fixture recorded the price (see "Known and
   left" for the one case it can sit above); possibly well below it. app.js reads those
   summaries only for a late joiner's original picks, as quiet reads (no data
   status row, nothing stored on the device; a failure keeps the start price).
   The health probe's entry is the owner's, a GW1 squad, so it does not read
   them.
8. **A check skipped on every run.** The optimizer-consistency case "forcing in
   a club already at the limit" skipped because the sample's built squad never
   holds three from one club. It runs on the real GW7 payload (two clubs at
   three), and an empty class now fails instead of skipping.

### FPL refused the proxy (2026-10-16, 16:50 to before 18:41 UTC)

From about 16:50 UTC FPL answered every production proxy fetch with a 403 in
200 to 280 ms (28 of 28 in the function log), so shevato.com served its last
copies marked stale. By 18:41 the health run read everything fresh, and the
proxy was fetching fresh at 19:42. What was measured:

- **Not our User-Agent.** The same UA got a 200 from a residential address
  throughout, the proxy itself was fetching fine at 16:39, and at 19:43 an
  isolated draft function (no store access, token-gated, deleted afterwards)
  got a 200 from Netlify with our UA, a browser UA and no UA alike. Changing
  the UA would have fixed nothing.
- **Not our quota or our volume.** Our own quota refusal logs "fpl quota
  exceeded", and the proxy makes roughly one upstream call per path per TTL.
- **FPL's edge is Fastly** (`via: ... varnish`, `x-served-by: cache-...`), and
  the functions run in AWS us-east-1 (egress 44.212.97.248 at 19:43), an
  address shared with every other Lambda customer there. A fast 403 from the
  edge to that range, while a home address passes, fits a block by address
  reputation or by a shared address's request rate, which other tenants can
  trigger. It cannot be proven now: the log kept only "upstream 403".

What changed, so the next one is both gentler and explained (fpl-cache.mjs):
a 403 or 429 is recorded as `meta:upstream-refusal` with the status, the edge
headers and the start of the body, and for 120 s (or Retry-After, up to
900 s) no caller goes upstream at all: the cached copy is served marked stale,
or a 503 when there is none. (Since #616, 2026-10-17, a lone 403 without
Retry-After no longer backs off; see that section.) Before, every visitor past the 60-second stale
window asked again, which answers a rate block with more requests. The health
run reads that record and fails when a refusal episode (refusals no more than
an hour apart) lasted 30 minutes or more since the previous run judged it
(the later of that run's start and the last refusal it read, `refusalSeen`,
since 2026-12-08: a refusal the previous run's own fetches drew was otherwise
reported twice), naming what FPL said; shorter ones are printed in its report. Its direct question to FPL
now also records the edge and the body of a non-200. If refusals persist, the
remaining options are FPL's to grant, not ours to route around: no rotating
egress, no disguised UA.

### Known and left, with the reason

- **A late joiner's purchase price is a floor, not the price paid** (item 7
  above): the lower of the start price and the lowest listed price up to the
  joining week. It can understate what a sale raises (a transfer that is
  affordable may be missed). It can overstate it in one case nothing public
  records (follow-up audit, 2026-10-16): element-summary lists one price per
  fixture, so a player who dipped and recovered between fixtures before the
  manager joined, or fell after his last fixture before a blank joining week,
  was bought at a price no row shows, up to 0.1m a player below the floor. Not
  seen in real data. The "12 of 12" squad-value match in item 7 shows only that
  FPL's value is listed prices plus the bank, so it is not evidence either way.
- **The header's overall rank and History's "after Gameweek N" differ, and
  that is correct.** The header is `entry.summary_overall_rank`, which FPL
  keeps recalculating with no football played (the owner's moved 6,172,276 to
  6,172,268 on 2026-10-16 while his GW6 row stayed 6,172,364; the event rank
  likewise, 10,860,893 against 10,861,332). History's tile is labelled "after
  Gameweek N" and is that frozen row. FPL's own pages show the same two
  numbers in the same two places, so neither is changed.
- **FPL may flip the gameweek more than an hour after a deadline.** The page
  stops its 75-second re-reads and the TTL collapse ends at deadline + 1 h; GW1
  flipped between 15 and 73 minutes after. An open tab then waits for "Check
  for changes" or the base TTLs (up to about 20 minutes); the plan is marked as
  past its deadline meanwhile, so nothing wrong is actionable.
- **The health run's margin**: 10.3 to 19.0 s over the 25 runs to
  2026-10-16, no trend; the 12:41 UTC run is the slowest every day (Netlify's
  busy hour) and the built-squad plan is most of it. A run past 24 s now fails
  ("the run finishes well inside Netlify's 30-second limit") while it can
  still store its result; one killed at 30 s is reported by the next run's
  "previous scheduled run recorded its result" and by the status endpoint
  within two minutes.
- **A slow run's plan is the same work on less CPU, so far** (2026-11-22). The
  06:41 UTC run failed the 24 s check at 26.0 s: the plan took 22.7 s where the
  07:41 run took 13.0 s, on the same deploy, with identical output, no re-read,
  and the rest of the run 3.3 s in both. 2026-11-05 06:41 was the same shape
  (19.3 s against 11.6 s). The plan is deterministic and does no I/O, and five
  local runs on one payload cost 2.5 s each, so the difference was most likely
  the CPU the invocation got, but wall time alone cannot say whether it waited
  (a shared or throttled CPU) or ran slower. Since then every result and history row
  stores `plan: { wallMs, cpuMs }`: wall well above CPU is waiting, both up
  together is slower hardware or more work. Neither names Netlify's cause.
- **`plan.squadValueAfterTenths` is at LISTED prices** (`planner.js`
  `planFromScored`) while transfers.js and the sandbox use selling prices. No
  surface shows it; the replay carries it forward. Left alone rather than move
  replay numbers for a field nobody reads.

---

## The 2026-10-09 backend audit, and what its fixes taught (found and FIXED 2026-10-09)

A full backend audit (`.reports/fpl-planner-session-report-2026-10-09-1638.md`,
gitignored) found seven verified correctness defects. They share one cause worth
remembering: **every one lived on a code path the historical replay cannot
reach.** The archive has no injury or suspension flags, no news, no in-season
set-piece orders and no join dates, and the replay never recommended a Free Hit
in a way anything compared against the truth, so four seasons of green replays
said nothing about any of them. When adding engine behaviour, ask first whether
the replay can see it; if not, it needs a unit test against a real payload
(`tests/fixtures/xp-calibration-2026`) or a synthesized replay input
(`syntheticSuspensions`), because the instrument will report it as a flat zero.

### The Free Hit was scored as a five-week squad

`scoreCandidate` scored `candidate.squad` over the whole horizon whatever the
chip. The chip's own evaluator (one week) and the future plan
(`projectedSquadState`, which reverts) were right; only the plan's ranking
number was wrong, so the Alternatives card said a transfer plan trailed a Free
Hit by 54 points when it trailed by 0.2. `candidateTrajectory` now scores the
rented week, then the kept squad from the next gameweek at the discount shifted
by one step. `tests/free-hit-scoring.test.mjs` pins it to the rent-then-revert
arithmetic.

### Ruled-out players read as five-week absences

`UNAVAILABLE_STATUSES` returned zero before the horizon recovery ran, so `i`
and `s` never recovered while the same 0% doubt encoded as `d` did. FPL's news
carries the return date and nothing read it. **"Suspended until D" means
eligible FROM D**, established on the 2026-10-09 payload: Disasi (red 12 Sep,
until 25 Oct) misses exactly three league matches, a straight red's ban, and
Fatawu (second yellow 19 Sep, until 17 Oct) exactly one; Foden and Awoniyi's
dates cover two league matches, the remaining match of a three-match ban being
a cup tie (domestic bans count cup ties). The news has no year: the year is the
one closest after `news_added`. **A date that has already passed while the flag
is still up means the return slipped**, and it is read as no date: the demo
sample's Garner ("Expected back 22 Aug", still `i` in November) otherwise came
back at 0.77 and the plan kept him. The 0.75 return-week availability for an
expected injury return is a judgement, not a measurement (no flag history
existed to measure it); the deadline archive will make it measurable.

### Loan clauses, January signings, doubles, set pieces

- `scout_risks` carries `loan_ineligible` with a gameweek (8 players on
  2026-10-09, e.g. Mudryk GW8). Certain, cheap, previously ignored.
- `team_join_date` is in bootstrap and in `players_raw.csv`. A join date AFTER
  the deadline being planned must be ignored: the replay's payload carries the
  archive's end-of-season value. A player whose season minutes exceed 90 x his
  matches since joining played for another Premier League club first and keeps
  the whole season as his denominator.
- A double gameweek's `1 - (1 - pAppear)^2` treated a shared doubt as two
  independent ones (0.47 single, 0.69 double for a 50% flag). Fit players keep
  the independent read; availability multiplies outside.
- Set-piece multipliers double counted: xG includes penalties (0.76 each) and
  xA includes corners. Goals/xG of first-choice penalty takers 1.01 / 0.97 /
  0.93 (2023-24 to 2025-26) against 1.02 / 1.00 / 0.97 for everyone else; FPL
  assists/xA of first-choice corner takers 1.34 / 1.25 / 1.32 against 1.44 /
  1.40 / 1.37. 2022-23 is unusable for this (no xG before GW16). The captain's
  duty tilt is a separate question, measured by `configs/captain-ev.mjs`.

### Consistency between surfaces

- The roll sentence quoted `rollBonus x every banked transfer` (1.2 with two,
  1.8 with three) while the decision turned on the one transfer a roll keeps
  (0.6). `rollMarginValue` is now the one definition and counterfactual.js uses
  `bankedValueOf`, so a tabled `rollBonus` stays consistent everywhere.
- "Why this plan?" printed the first roll reason twice (once in the summary
  bullets, once in its own group).
- A runner-up that projects more and loses on the roll value or the hit bar is
  flagged on the card (`belowRollValue`, `belowHitMargin`) and confidence no
  longer clamps its lead to a "tie". The threshold is +0.05, the line where the
  card's one-decimal figure stops reading +0.0.
- The risk profile now reaches lineup.js and captain.js through
  `lineupOptions.risk`; balanced is both modules' default, so the default plan
  did not move.
- The price-change tie-break only acts inside `searchTransfers`' shortlist:
  `buildPlan` re-sorts on the objective, so it can change which candidates are
  scored but never reorder the final ranking. Safe; the README sentence that
  implied more is corrected.

### The pre-merge review (2026-10-10)

- **The 14th tight-budget case** was a candidate-generation gap, not noise: the
  best pair bought two players ranked 9th to 24th by value, outside the top-8
  pair pool and above the cheap enablers, best only because the budget rules
  out everyone above them once the other slot is filled. Neither widening the
  price-value frontier nor a pool of 16 found it; budget-aware completion
  (`pairBestResponse`) does, for about 40 ms. The probe's "exhaustive" truth
  exact-scores only proxy-ranked pairs, so it was re-checked with the planner's
  own fast lineup objective over all ~490k pairs for the three hardest cases.
- **The roll sentence was still wrong for two-move alternatives** once the
  search found them: with two banked transfers a two-move plan gaining +0.71
  loses correctly (it spends two transfers worth 1.2), but the card said "a
  free transfer worth 0.6". Each alternative now carries its own
  `rollMarginPoints` and `transfersSpentVsPlan`.
- **The trained calibrator was one index reorder from production**: v1 still
  lists `startCalibratorJSON`. The tag check closes that for good.
- **`gh release create --latest=false` fails on gh 2.4.0** (this workstation);
  caught by a real self-test release before the workflow relied on it.

### The release copy waited on FPL (2026-11-23)

Run 45087799507 (2026-11-23 00:16 UTC, scheduled, commit b81fb757) failed in
the `Capture and upload` step about 150 ms after it started:
`bootstrap: HTTP 403`, thrown from `fetchEndpoint` at the first line of
`main()`. 403 is final in `fetchWithRetry` (by design: retrying a refusal
answers a block with more requests), and the script had not yet read the
release or the staged manifest, so nothing was copied.

**What is established.** FPL's bootstrap answered that runner's single request
with a 403. Nothing was due at 00:16 (GW11's deadline was 2026-11-21 11:00, its
post capture staged at 12:07 and copied; GW12's pre window opened 2026-11-26
16:30) and nothing was waiting: checked 2026-11-23, every one of the 96 staged
entries is on the release, which holds 115 (the other 19 are the GitHub job's
own captures from before staging, and two its gate took in scheduled runs
39025664884 and 39864054681), every listed
asset is present at its listed size, no asset is unindexed and no pointer
dangles. The 07:43 run passed. It was one failure in 100 runs from 2026-10-27
on; the other (43330644438) was #665's.

**What is not.** Who refused, and why. The log kept the status alone, no
headers and no body, so it cannot tell FPL's Fastly edge from anything in
front of it, or a block on the runner's Azure address from a one-off. Every
403 measured before (proxy and probe, 2026-10-16 to 11-09, sections above) came
from FPL's Fastly edge to shared cloud addresses, one request at a time, with
the next one answered; that is consistent with this one and proves nothing
about it. A refused read now logs `server`, `via`, `x-served-by`, `x-cache`,
`retry-after` and the start of the body, so the next one can be attributed.

**Why the earlier fixes did not cover it.** #588 read the bootstrap first
because the gate needs it. #590 moved the capture to Netlify and added the
staged pull AFTER that read, since the season label came from the bootstrap:
the copy, which needs no FPL at all, inherited FPL as a precondition. #617
changed how the proxy and the probe treat a single 403 and did not touch the
archive. #665 made a failed staged pull non-fatal ("Netlify down, FPL up") and
never the reverse; its tests run `readRelease`, `pullStaged`, `loadManifest`
and `syncRelease` in a hand-built `round` that omits the bootstrap read, so the
coupling was invisible to every test.

**What changed.** `scripts/lib/archive-run.mjs` holds the run the script used
to hold inline, with every effect injected, and the tests now call it. A
bootstrap that cannot be read costs only the gate's own capture: the season
comes from the export's season list, the release and the staged copy proceed,
and the run exits 75 (the warning the workflow already had for "the game is
being updated", which also used to end the run before the copy). That is
deliberate, not a muted failure: the copy completed, the next run retries, and
the one loss that matters, a deadline Netlify did not capture, is
`archiveCoverageFailures` in the Netlify health run, which alerts whatever
GitHub could read. It stays exit 1 when the copy fails, when a capture the gate
found due fails (the gate runs after the copy, so a due capture is one Netlify
did not stage), when a person asked for the capture, and when the bootstrap
arrives with the wrong shape (not an outage: FPL changed something). Captures
are independent on both schedulers: one FPL refuses is reported and fails the
run, and the others in that run are kept.

Review of #687 found one more way FPL could still stop the copy:
`assertShape` accepts any string as `deadline_time`, and `seasonLabelFrom`,
which throws when the first event's deadline does not parse, ran outside the
bootstrap's error handling. It now runs inside it, so such a bootstrap is
dropped: the season comes from the export's list, the copy completes, nothing
is captured from that bootstrap, and the run exits 1 (bad data, not an
outage). Archive-release R14 failed on the code before this change and passes
after it; mutants `archive-season-outside-handler` and
`archive-unreadable-bootstrap-kept`.

**Left as it is.** No retry of a 403 (no evidence that a second request from
the same runner address seconds later would pass, and the first rule of a
block is not to push it), and no proxy or other egress for FPL. If FPL refused
GitHub's runners for good, every run would still copy and warn; the gate's
backup capture would be gone, and only the Netlify health run would report a
deadline Netlify missed.

**Open follow-up, NOT done (monitoring gaps, recorded 2026-11-23):**
- *The copy workflow stopping or falling behind is not detected.* Nothing
  compares the release with the staging store. A failed run emails the owner,
  but a workflow that stops being scheduled, or one that keeps passing while
  the release lags the staging store, reports nothing. The staging store is
  never pruned, so no data is lost while it lags, but the release is the
  permanent record. Wanted: a check that alerts when a staged entry has been
  missing from the release for longer than the copy job's normal gap (its
  scheduled runs land 4 to 8 hours apart, measured 2026-10-27 to 11-23).
- *An overdue live capture is not detected.* `archiveCoverageFailures` checks
  pre and post captures only. The gate owes a live capture only for the NEWEST
  gameweek that is finished and `data_checked`, so if one is missed and the
  next gameweek is checked first, no run ever owes the earlier one again, and
  no check says it is missing. A missed one can be taken by hand
  (`--phase live --gw N`); GW5's live payload was captured by a local run on
  2026-10-09, days after GW5 finished. Whether FPL serves an old gameweek's
  live payload unchanged indefinitely has not been verified. Wanted: the coverage check
  reports any finished, data_checked gameweek of the season with no live
  capture after a grace period.

### The release copy must survive a failed run (2026-11-13)

Run 43330644438 (2026-11-12 23:39 UTC) failed with `TypeError: fetch failed`
on one staged-file download. Nothing was lost: every staged capture was already
on the release, and the release's 52 snapshot files all matched their manifest
sizes and hashes when read back on 2026-11-13. The failure was avoidable, and
the code around it had worse states in it (ledger row 51):

- **Every run downloaded every staged file.** The runner directory is empty
  each time, so the `existsSync` skip never fired: 42 downloads an hour in
  November, about 420 by the end of the season, each one a chance to fail. The
  pull now reads the release FIRST and downloads only staged entries the
  release's manifest does not list and whose bytes it does not already store
  (two real staged files, live GW5 and post GW7 event-status, are pointers on
  the release because GitHub stored the same payload first; keying on file
  names would have downloaded them forever).
- **"Archived" means listed AND present.** `readRelease` checks every listed
  file is an `uploaded` asset of the listed `gzBytes`, and stops otherwise.
- **gh's `--clobber` deletes before it uploads** (`uploadWithDelete` in
  cli/cli `pkg/cmd/release/shared/upload.go`, read at v2.4.0 and v2.104.0), so
  any replace has a window in which that asset does not exist. The index
  therefore lives in three assets: `manifest.json`, which consumers read, and
  `manifest.copy-1.json` / `manifest.copy-2.json`. An update writes the copy
  holding the least first, then `manifest.json`, each read back before the
  next, so whichever one gh is deleting, another still holds at least what it
  did. The next run reads all three, takes the longest as the base after
  checking every other is a prefix of it, and rewrites whatever is behind.
  Only if all three are gone (no run does that) is the release refused rather
  than re-indexed from the staged copy, which lacks the captures GitHub made
  before staging.
- **A snapshot uploaded but never indexed is indexed from its own record.**
  Each record carries every manifest field but `captureId`, which is the file
  name minus its endpoint. Checked on the real archive 2026-11-13: all 52
  stored entries rebuilt from their records alone carry production's values
  exactly (40 list `gzBytes` before `sameAs`, key order only). That matters
  for a capture the GitHub job made itself: the runner that held it is gone,
  and the release is the only copy. A pointer entry of a run that died before
  its index is not recoverable this way, but it only records "unchanged at
  time t", and the bytes it points at are stored.
- **An interrupted upload leaves a `starter` asset that gh does not list.**
  Measured 2026-11-13 on a temporary release: a 300 MB upload killed after 6 s
  left `big.bin` in state `starter`, listed by the paginated
  `releases/{id}/assets` endpoint but absent from the release object, so absent
  from `gh release view`; a later upload of the same name succeeded (gh 2.4.0)
  and replaced it. So a killed upload never wedges a name. Asset names that
  already exist are adopted when byte-identical and refused when they differ.
- **gh lists every asset, at least to 900.** Measured 2026-11-13 on a
  temporary release: `gh release view --json assets` (2.4.0 and 2.104.0), the
  REST release object and the paginated assets endpoint all returned 250 of
  250 and 900 of 900, and download, no-clobber refusal and `--clobber` all
  worked on asset #900. gh's upload, download and clobber all resolve names
  through that same list (`FetchRelease`), and the script stops at 900. A
  shorter list would still stop the run: the files the index names would be
  missing.
- **gh 2.4.0's own upload retry never retries**: its condition returns on the
  first 5xx (`retries < maxRetries`). The script retries gh itself.
- **A failed staged pull no longer stops the run.** If Netlify is down its
  capture may be down too, and the gate's own capture is then the only one; the
  run carries on and still exits 1 at the end.

Recovery needs no schedule change: the staging store is never pruned
(`fpl-cache-prune` touches only the `fpl-planner` store), so a copy that is
hours or days late loses nothing.

What still needs a person, each failing the run with what to do: all three
index assets gone at once; index assets that disagree (neither a prefix of
the other); an asset of a snapshot's name holding different bytes; an index
asset that is not JSON. A capture the GitHub job made itself is lost if the
job dies before uploading it (Netlify's staged captures are not: the next run
pulls them again), and the gate re-captures it while its window is open.

### GitHub's scheduler cannot carry a deadline archive (2026-10-10)

The archive shipped capturing on an hourly GitHub Actions cron. On its first
day the `17 * * * *` schedule fired once in eleven slots (09:46 UTC, by luck
inside GW6's final two hours) and GW6's post-deadline window (10:00 to 13:00)
passed with no run, so that snapshot was taken by hand 4.5 hours late. This
repository's daily 06:00 job had been starting 5 to 8 hours late all week.
Free-tier GitHub schedules are best effort; nothing deadline-bound may depend
on them. The capture moved to a Netlify scheduled function (the cache prune
had fired at 04:00 to the second), staging into Netlify Blobs; GitHub only
copies staged snapshots to the release, which tolerates any delay.

That left the capture itself unwatched (found 2026-10-11): a failing Netlify
scheduled function alerts nobody, GitHub's backstop gate runs hours late, and
a pre-deadline capture cannot be taken once the deadline has passed, so a
missed one would have been lost with no word. The health probe, which does
alert, now also checks the staging store (`archiveCoverageFailures`): a pre
capture must exist once the next deadline is under 24 hours away (the first
is due at T-26h, so two hourly runs have had their chance), and a post capture
from 4 to 30 hours after the last deadline (due inside 3 hours). Older
deadlines are not re-checked, so GW6, which predates staging, raises nothing,
and a miss is reported for about a day rather than forever. Against the live
manifest on 2026-10-11 it passes now and stays quiet until the 12:41 UTC probe
on 16 October, the first one at which GW7's pre capture (due 08:07) must exist.

The health probe followed the same day, for the same reason: a six-hourly
check that may fire eight hours late cannot promise detection within a quarter
of a day. It now runs as the `fpl-health` scheduled function (`41 * * * *` since 2026-10-17: every six hours, and hourly while red).
What Netlify does NOT give, and how each gap is covered:

- **No failure notification** below Enterprise (log drains are
  Enterprise-only), and a scheduled function's return status alerts nobody.
  So the result is stored (`fpl-health` blob store) and served by
  `fpl-health-status`, which answers 503 on a failed run, when no run has
  landed for 7 hours (a scheduler that silently stops), and when a run claimed
  its slot more than two minutes ago and stored nothing (a run killed at the
  limit; the next run also fails "the previous scheduled run recorded its
  result", so it alerts even if nobody reads the endpoint).
- **Who actually gets told** was measured, not assumed (2026-10-10, the
  owner's inbox). Failed workflow runs reach it ("Run failed: ..."), and so
  does an @mention from `github-actions[bot]`. Nothing the repository's bots
  open reaches it otherwise (the daily Rising Shows PRs never have: the owner
  does not watch the repository), and GitHub never notifies anyone of their
  own activity, so an issue opened with the owner's token would have been
  silent. That killed the first design (#591: the function opens the issue
  with an Issues token). Instead the function only STARTS the `fpl-health`
  workflow (mode `monitor`), with a fine-grained token that can do nothing
  else (Actions read/write, this repository); the workflow keeps one
  `[fpl-health]` issue with GITHUB_TOKEN, mentioning the owner, and ends red
  while anything is wrong. GitHub's own schedule runs the same script as the
  backstop, so the two triggers can never disagree, and runs are serialized
  (concurrency, never cancelled) so they cannot open two issues. A repeat of
  the same problem set posts nothing; a changed set posts one comment;
  recovery comments and closes. The drill (`mode: drill-failure`, twice, then
  `drill-recovery`) measured it end to end on real GitHub: issue opened, the
  mention and the red-run emails both in the inbox about 25 seconds after
  the trigger, the repeat silent, the recovery closed it. A dispatch for a
  healthy steady state is never sent; a healthy run only reads the workflow,
  so an expired token is recorded on the run (`latest.alert`) and the
  backstop raises it as an incident.
- **The backstop is independent and late**: it judges the endpoint by its OWN
  clock (a result older than 7 hours is stale even if something answered
  200), so a run hours behind schedule cannot read an old result as healthy,
  and it still fires when Netlify runs nothing at all. Its lateness is the
  only delay when Netlify itself is the thing that stopped.
- **No exact start time and a 30-second limit.** Measured: the probe takes
  about 2 seconds locally (the plan 1.2 to 1.5 seconds at every captured
  deadline of 2026/27, chips evaluated or not), and 13.5 seconds on Netlify
  (first scheduled run, 2026-10-10 18:41, the plan 10.1 of them). The
  function CPU is about seven times slower than a desktop core, and the plan
  is the cost; it does not grow with chip evaluation, so 2x headroom is
  steady rather than a lucky week. The two proxy reads run in parallel. The
  six-hour slot is claimed with an etag-conditional write before anything is
  fetched, so a duplicated or retried invocation costs FPL nothing, and the
  result is stored BEFORE GitHub is asked anything (with a 5-second timeout),
  so neither a GitHub outage nor the limit can lose it.
- **Production deploys only**: the schedule exists only on published
  production deploys, never on a draft, so the first real run is only
  observable after a merge. Environment variables reach a function only on
  the next deploy, so setting `FPL_HEALTH_GITHUB_TOKEN` takes a redeploy.

The probe now also has a memory it never had on a CI runner: the previous
healthy reading (`last-reading`), which arms the "best eleven has not moved
without a reason" invariant on every scheduled run.

### Incident #604 (14 October 2026): a real stale bootstrap, then a recovery that could not be seen

- **06:41 UTC, real.** The probe saw the proxy serve bootstrap-static with
  `x-fpl-stale: true` and `x-fpl-age-seconds: 21603`: the copy the 00:41 probe
  had fetched, because nothing else asked overnight. A copy that old is past
  TTL + `STALE_SERVE_SECONDS`, so `serveFpl` only returns it from its
  upstream-failure path (a 5xx, the 9 s timeout, a malformed body; the quota
  fails open). Fixtures were fetched fresh in the same run, so FPL was
  reachable. WHY bootstrap failed is unknown and stays unknown: the reason is
  only in the `fpl` function's log, the CLI only streams live logs, and the
  historical log API answers `401 Analytics are disabled on this site` on
  this plan. Nothing in the proxy changed overnight, it passed every run from
  10 October on and has passed since, so its cache behaviour was left alone.
  So the next one explains itself: on a stale answer the probe now asks FPL
  directly, once, with a 5 s timeout, and records "FPL itself answered 503 in
  840 ms" or "unreachable after 5001 ms (timeout)" on the failed check. This
  is a second request, so it shows what FPL answers a moment later, not
  necessarily what the proxy got. It adds at most 5 s to a run that takes
  about 15 s, against Netlify's 30 s limit.
- **12:41 UTC, a monitoring bug.** The probe passed, stored `latest`, then
  dispatched the recovery check, which read the 06:41 failure 12 seconds
  later, failed again and left #604 open on a healthy site. Cause, verified in
  the bundled `@netlify/blobs` 10.7.13: `getStore(name)` with no
  `consistency` reads through the cached edge URL (`edgeURL`), whose reads may
  lag writes by up to 60 seconds (its README); only `consistency: 'strong'`
  uses `uncachedEdgeURL`. The same lag was already measured on the proxy's own
  cache on 2026-09-13 (see "Back-to-back requests can both miss"). Fixed two
  ways: every health store (and the probe's read of the `fpl-archive`
  manifest) is opened strong through `openStrongStore`, and the dispatch
  passes `expect_at` (the run's own `at`), so the monitor waits up to 90 s for
  the status to show that run. If it never does, the monitor fails with
  `status-behind` and does not repeat the older result's verdict. That is
  red, so an incident is never closed on an old pass, and an old failure is
  never re-reported as current. The backstop passes no `expect_at`.
- **Races checked and left as they are.** A GitHub concurrency group keeps
  only the newest pending run, so a dispatch can be replaced by a backstop
  run queued behind it. That is harmless, because each run reads the status
  itself. The backstop slot 06:53 fired at 12:28 (5.5 h late) and correctly
  re-read the 06:41 failure, because that was still current. Duplicate
  issues are prevented by the open-issue lookup under that concurrency
  group. Strong reads are slower, which does not matter on an endpoint read
  a few times a day.
- **Recovering by hand:** check `fpl-health-status` answers 200 with a fresh
  `latest.at`, then run the workflow with mode `monitor`. That closed #604
  at 16:08 UTC. Never close the issue by hand.
- **It recurred on 2026-11-05 at 06:41 UTC (#644), the same slot.** The
  proxy served bootstrap-static and the owner's GW9 picks with
  `x-fpl-stale: true` at 21,601 to 21,603 s, the 00:41 copies, while FPL itself
  answered the probe's direct read 200 in 32 ms. The run took 25.1 s against
  a usual 15, which fits the proxy waiting out its 9 s upstream timeout. So
  the proxy's own read stalled while FPL was up a moment later. The
  hourly recheck passed at 07:41 and closed #644, and the proxy served fresh
  copies when read by hand at 13:09. Both incidents fell in the 06:41 slot.
  The function log that would name the cause is still out of reach, so
  this is recorded, not fixed. A third stale answer at 06:41 would make the
  slot itself the lead.

### The data layer around a deadline

The TTL collapse covered the six hours BEFORE a deadline and reverted to the
base TTL at the deadline itself, so the minutes when FPL moves the gameweek on
were served from pre-deadline copies labelled fresh, and the page's forced
reload got the same copy back from the proxy and stopped trying. The collapse
now also covers the hour after the most recent deadline, on blob, edge and
browser, and the page retries every 75 s while FPL still names the locked
gameweek. Netlify answers a compressed conditional GET with a full 200, so
`max-age=0, must-revalidate` on the planner's JS is a real per-visit cost
(about 348 KB brotli), accepted because a mixed module graph after a deploy is a
dead page. Blob keys per manager and gameweek are pruned daily after 14 days
by a scheduled function (see the pre-merge review above).

---

## "Why not a different player?" named the wrong man and could answer about the wrong plan (found and FIXED 2026-10-09)

Entry 3855835, GW6 2026-27, 1 free transfer, recommendation Isak to Gonzalo.
Asking "why not João Pedro?" printed **"Isak is preferred because +0.9 xP in
Gameweek 6 and +3.7 xP over the horizon"** (Isak being the injured player BOTH
plans sell) and "João Pedro projects 14.2 points more than Isak" (true, and
irrelevant: Isak is out either way).

**Was the recommendation right? Yes, on the model's own inputs, re-derived
independently.** Live payload 2026-10-09 17:19 UTC, every legal single transfer
scored with `squadTrajectory`, plus two-move routes with the hit:

| Strategy | 5-GW xP, net |
| --- | --- |
| Isak to Gonzalo (recommended, 1 FT) | 207.43, best single transfer |
| Isak to Thiago | 206.49 |
| Isak to João Pedro | 203.70 |
| Hold | 202.35 |
| Isak to Gonzalo + Rúben to Gabriel (-4) | 208.5, +1.1, below the 2.0 hit bar |

Gonzalo (FUL, £6.0m) projects 4.94 GW6 and 24.3 over five (18.2 weighted)
against João Pedro (CHE, £7.7m) 4.02 and 19.1 (14.2). The separation is:
start probability 0.91 against 0.78 (Gonzalo 5/5 starts; João Pedro missed
GW5 with a knock, 0 minutes, news since cleared), Gonzalo is Fulham's first
penalty taker in FPL's own `penalties_order`, and fixtures (IPS, HUL, COV at
difficulty 2, against an average of 3.0). Underlying per-90 rates are nearly
equal (xG 0.47 vs 0.50); João Pedro's 33 points are six goal involvements on
2.36 xG+xA, which the model rightly does not project forward. Scaling João
Pedro to Gonzalo's minutes still leaves him 1.9 behind, so minutes alone do not
decide it. **Known model limit, deliberately not changed here:** a missed match
through injury lowers `pStart` the same way rotation does. Changing that is a
model experiment and belongs in `experiments/registry.md`, not in a UI fix.

**What was actually wrong, four separate things:**

1. **The comparator.** `preferenceLine` took `direct.out` as the winner, and in
   season `direct` came from the ROUTE's own moves out of the held squad, so
   `out` was the player both plans sell. Pre-season and "keep" answers diff
   recommended squad against alternative squad, where `out` really is the
   recommended player, which is why only the in-season path was wrong. The same
   pairing made `individualGapReason` and `swapReasons` compare João Pedro with
   Isak. Fixed by building an explicit direct comparison whose comparator is the
   recommended INCOMING player in that position.
2. **Two scorers.** The alternative was `squadTrajectory - hitPointsFor` while
   the baseline was the plan's stored `xPointsHorizon`, and `hitPointsFor`
   ignored chips and the rolled-transfer value the planner ranks on. Every
   scenario now goes through the planner's exported `scoreCandidate` with
   `bundle.planOptions`; the recommended column re-scores to exactly the
   plan's `xPointsHorizon` (asserted), and any drift is reported, not hidden.
3. **A stale plan.** The worker kept ONE plan (`last`), whichever ran last, and
   the team sandbox runs plans through the same worker. Asking "why not?" after
   "Ask the planner from this team" answered against the SANDBOX plan under the
   real one. The worker now holds plans by role, each question quotes the run
   id of the plan on screen, and the card refuses an answer whose `basis`
   (gw, free transfers, bank, squad, moves, total) does not match.
4. **"None of them scored higher" was false.** The Alternatives card printed
   "Isak to Gonzalo, Rúben to Gabriel (-4): +1.1 pts" under that sentence. The
   plan projects 1.1 MORE and is rejected by the balanced profile's
   `hitMarginPoints` (2.0 on top of the 4-point hit, `planner.js` "Hits must
   clear the free plan by the profile's margin"). That is policy, not a bug, but
   the card must say so: alternatives now carry `belowHitMargin`, and the "why
   not" verdict applies the same margin, so it can never call "better" a route
   the planner is built to refuse.

**The 3.7 was right all along**: Isak to Gonzalo against Isak to João Pedro,
same transfer count, same hit, one player different, 207.43 - 203.70. Of it,
3.96 weighted is the two players' own gap and -0.23 is João Pedro sitting on the
bench in GW10. The GW6 figure is now the canonical expected score the hero shows
(57.6, auto-substitutions included), so it reads 0.7 rather than the 0.9 the
objective's lineup-plus-captain figure gave; both sides use the same basis.

**Pins**: `tests/counterfactual.test.mjs` ("regression 2026-10-09", hand-checked
weighted arithmetic, a better individual losing on squad level, tie, genuinely
better, club limit, extra transfer under the hit bar, contradiction sweep, plan
basis), `tests/ui-plan-runner.test.mjs` (sandbox run and replaced plan),
`tests/ui-dashboard.test.mjs` (the two sections, stale refusal, the card copy).
The first regression assertion fails on the pre-fix module with exactly the
screenshot's sentence ("PlEAE is preferred because", PlEAE being the sold
player).

## A Wildcard or Free Hit week granted a free transfer it does not earn (found and FIXED 2026-10-09)

Entry 3855835 ("Am I bad") read **2 free transfers for GW6 2026-27; FPL said
1**. The planner duly recommended two moves (Isak to Gonzalo, Rúben to Gabriel)
with no hit, and reported "Plan unchanged" on every sync, because the input was
wrong the same way each time and the plan agreed with itself.

**Root cause: one line in `advance()` (`js/engine/transfer-state.js`).** A
wildcard or free hit week kept the bank (right) and then added the usual +1
(wrong). Under the current rules the chip USES that week's free transfer: the
following gameweek starts with exactly what was banked going into the chip
week. premierleague.com's wording: "if you had three saved transfers before
using the Wildcard, you still have three saved transfers afterwards".

The manager's real `entry/3855835/history`, replayed:

| Into | Old rule | FPL | Why |
| --- | --- | --- | --- |
| GW2 | 1 | 1 | first deadline |
| GW3 | 1 | 1 | GW2 spent one |
| GW4 | 2 | 2 | GW3 rolled |
| GW5 | **3** | 2 | GW4 Wildcard: bank kept, no +1 |
| GW6 | **2** | 1 | GW5 made 2 (Bench Boost week, `event_transfers_cost: 0`) |

**How the rule was settled, not assumed.** FPL publishes no free-transfer count
outside the authenticated `my-team`, but it does publish
`event_transfers_cost`, which is a check on the count every gameweek. Over the
68 managers in the top 240 of the overall league who had played a Wildcard or
Free Hit by GW5 2026-27, replaying each history and pricing every non-chip
week's transfers: the old rule disagreed with the hit FPL actually charged for
**11** of them (it saw free moves FPL charged 4 for); the corrected rule
disagreed for **0**. Only "bank kept, no +1" explains entry 3855835's own data
too: "bank reset" (the pre-2024-25 rule) would have charged GW5's two
transfers a hit, and FPL charged nothing.

**Why 1,259 tests never caught it.** `tests/transfer-state.test.mjs` walked
seasons, exactly as "The verification lesson" asks, but the walks ENCODED the
wrong rule ("the usual +1 still arrives" was a test name). Sequence tests check
the code against its author's reading of the rules; they cannot check the
reading. The new pin is `the replay agrees with the hit FPL charged in every
gameweek of a history`, which checks the replay against FPL's own
`event_transfers_cost`, an independent witness, plus the entry-3855835 walk
itself.

**Blast radius.** Every manager who has played a Wildcard or Free Hit this
season (or since 2024-25 in replays) read one free transfer too many, and
the error persisted from week to week until the two counts converged at the
cap of 5 or at 0 after a hit. Plans for them could recommend a "free" move that cost 4
points. Multi-gameweek plans that schedule a future Wildcard also projected
the extra transfer into later weeks. All of it flows through `advance`, so the
one-line fix covers live squads, the horizon (`projectedSquadState`), the
backtest (`applyDecision`) and the UI copy alike. The plan fingerprint already
carries `ft:`, so a stored plan built on the old count is invalidated on the
next load and the "Plan updated" card says "You have 1 free transfer now, down
from 2". Replay totals in `experiments/registry.md` measured before this date
for 2024-25 onward ran chip-week managers one transfer rich; none of those
entries was re-run as part of this fix.

## The replay knew every double gameweek from the first deadline (found and FIXED 2026-09-17)

The production-regime replay rebuilt every deadline's fixtures payload from the
archive, and the archive only holds the FINAL fixture list: a match postponed
out of round 29 and played in a gameweek 34 double sat in gameweek 34 from the
first deadline. Chips off that was worth nothing measurable (the planner looks
four weeks ahead, a move is known about three weeks ahead). Chips on it was
worth 10 to 17 points a window of instrument 3, not ordered by how early the
move was assumed known, so it was hindsight itself, and every chips-on number in
registry entry 30 had it. Found as an owner-requested "limit" of entry 30, not
by a failing check: nothing in the replay could notice that a payload knew more
than production did. Registry entries 31 to 34.

- **The original calendar is in the fixture ids.** FPL numbers fixtures in the
  order of the original schedule, ten to a round, so id n was scheduled in round
  ceil(n / 10): 366, 375 and 375 of 380 fixtures in 2023-24, 2024-25 and 2025-26
  were played there, and every exception is a known reschedule. No archive
  records WHEN a move was announced, so that is a modelled lead (three
  gameweeks before the week the match moved into; 1 and 6 read the same within
  noise). `tests/replay-known-fixtures.test.mjs` pins it, including that the week
  being decided always reads exactly as the final list does, so current-week
  projections and their calibration are untouched.
- **What it moved.** A later week's estimate now gets revised when a reschedule
  is announced, as it does live, so revision noise rose: a captain's estimate
  five to eight weeks out moves by 1.6 points, not 1.0, and the Triple Captain
  margin went from 1.0 to 2.0 on the chip calibration re-recorded under both
  models (2.0 is best or within 0.03 of best in each); the Bench Boost hold from
  4.7 to 5.0. The chip rules still beat the pre-entry-30 logic by +5.9 a window
  (t 1.22) on the honest calendar.
- **Measured while here, both kept.** The lineup's `minutesRiskWeight` (0.35)
  peaks around 0.7 (+5.2 a window, t 1.90) and falls back by 1.4, short of its
  registered t 2.0, so it stays and is the first thing to re-test with a fourth
  season; `riskAversion` is inert.
- **Double-gameweek benches, measured and rejected.** Selling any bench player
  for a Bench Boost never built a double bench (0.00 doubling players a boost):
  a double is visible about three weeks ahead and the chip has been spent on a
  good bench by then. Holding the chip for a double got 0.17 doubling players a
  boost, fewer Bench Boost points (150 to 140 over nine season replays) and lost on both
  instruments. Requiring availability of the outfield bench players only
  (letting a non-playing keeper through) read well chips off and on instrument 3
  but lost 10.6 a season on the full seasons, failing its registration.
- **A trap for any future harness change:** a replay can only be as blind as
  production if every payload field is rebuilt as it was known. The fixture
  list was the one field whose final state differs from its state at a
  deadline in a way no test of the current week can see.

---

## A Bench Boost rested on 0.03 points, with a suspended player on the bench (found and FIXED 2026-09-17)

The day #558 went live, the reporter's GW5 plan was "Play your Bench Boost" with
no transfers, on a bench of Trafford, Muharemović, Egan and Foden (suspended
until 17 October, 0.0 xP): 9.54 projected against the 8-point bar, gameweek 9
at 9.52. Registry entry 30 has the audit of every chip and hit constant, the
experiments and the tables; the constants in `chips.js` carry their evidence.

### It was not the 8

Every chip and hit constant was written into the first engine commit with prose
and no measurement, and none had ever been chosen by an experiment, but the bar
was the least of it. Seven structural defects made the call, largest first:

- **A chip plan was credited with the chip's whole raw value** (the 9.54 bench)
  and a transfer plan with nothing for keeping the chip, so no transfer plan
  could beat a Bench Boost plan.
- **The Bench Boost and Triple Captain were only evaluated on the squad already
  owned**, so "sell Foden, then boost" did not exist as a plan.
- **The weak-bench penalty was charged only to LATER weeks**, as the hits it
  would take to repair, and with a free transfer in hand it was 0.
- **Comparisons crossed chip windows**: a first-half chip was compared with
  second-half weeks up to gameweek 38, which a different chip covers.
- **No chip was played in the last week of its window**; the Triple Captain
  expired in 18 of 108 replayed windows.
- **Past the horizon, estimates run high under analytic-2** (+0.5 points a bench
  at 9+ weeks, against -0.2 under analytic-1), so "this week beats the best week
  left in the season" compared one real week with the best of up to thirty
  optimistic ones, and the Bench Boost slid to gameweek 38, where
  auto-substitutions already recover most of a bench. The same rule realized
  6.1 points a window under analytic-1 and 1.7 under analytic-2: the recalibration
  of #558 broke a rule nobody had re-measured.
- **The chip card read the owned squad's evaluation**, not the plan's chip.

### What measures a chip rule, and what cannot

A chips-on replay plays each chip once or twice a season, far too few decisions
to calibrate anything. `scripts/calibration/calibrate-chips.mjs` replays the
planner with chips OFF and records every deadline; a Bench Boost and a Triple
Captain do not change the squad, so what either would have added in ANY week is
observed, and a rule can be scored on 108 windows per chip, with every fitted
quantity held out by season. Recording the same deadlines on both model trees
(`--tree analytic2`, `--tree analytic1`) is what showed the old rule was broken
by the new scale rather than wrong all along.

Its blind spots are real and decided two things. It never sells anyone, so it
cannot see what a bench gate buys (a gated bench just waits), which is why the
gate's measurement is the chips-on replays. And no chips-off squad ever built a
bench with a double gameweek; that was measured separately with chips on and
rejected (next section, registry entry 34).

### What replaced it

The rules in README "When a chip is played": one window at a time; a Bench Boost
or Triple Captain played in its last week, and earlier when the two share a
deadline (a Wildcard or Free Hit is never forced); Bench Boost when all four are
likely to play, the bench projects more than 8, and no week inside the horizon
is 5.0 points better; Triple Captain by a 2.0 margin (4.7 and 1.0 when first
shipped, on the final fixture list; next section); Wildcard and Free Hit at 12. A
chip plan is credited with its NET value, which is above zero exactly when the
chip's rule says play (an earlier draft credited the bench against the best near
week less 1.7 while holding at 4.7, so between the two a "play" could lose to a
tie of objectives); both timing chips are evaluated on every candidate squad;
and when the owned bench has a player unlikely to play, the transfer search is
run again restricted to selling exactly those players, because a bench sale
moves the horizon too little for the open search to rank it (a unit test found
the planner otherwise kept a suspended player on the bench whatever the free
transfers). Neither timing chip is recommended while transfers are unlimited:
the browser suite found a restored pre-season fifteen being rebuilt around a
gameweek 1 Bench Boost ("Play your Bench Boost" where the opening squad had
been, and a different fifteen after a reload), because a free transfer that
strengthens the bench looks like a gain once the boost is credited, and the
rules were never measured at gameweek 1 (the replays build their opening squad
as a draft).

Live since 2026-09-17 (PR #560, deploy `6aab91d8e2d64d0a141b7326`, RELEASE_ID
`7f1757bb0076`; the 29 served engine files are byte-identical to the merge). On
the live GW5 payload (07:09 UTC) the plan is now Foden to Gibbs-White and Isak to
Thiago, then the Bench Boost on Trafford, Szoboszlai, Muharemović and Egan (13.67
projected; the best week inside the horizon, gameweek 8, is 13.70, a tie, so it
is played), credited 4.68 over keeping the chip; captain Gibbs-White, 73.3 xP.
The owned bench, with Foden, reads `unusable` at 9.54. Playwright on shevato.com
with the Team ID renders exactly that at 1280 and 390, no page errors.

The hero's chip fact still said "This gameweek is the best window for it" for
every played chip, above a Chips card naming gameweek 8 as 0.03 points better.
A note that asserts a superlative the engine no longer computes is the same
class of defect as the chip card contradicting the plan, so it now reports the
rule's conclusion ("No week in reach is clearly better for it", "Played now
rather than lost when its window closes", "Clearly better now than any week left
in its window", or for a Wildcard or Free Hit "Clears its bar this gameweek").

### The second look, and why it is reported

The chips-on guard was pre-registered (instrument 3: t > -2 and no season below
-15 a window). Candidate B, which also forced a Wildcard and Free Hit in their
last week, FAILED it: 2023-24 read -17.7, most of it a Free Hit forced into
gameweek 38 that returned -20 in all three seeds. Forced Wildcards and Free Hits
returned from -55 to +47 across B's replays, and nothing had measured them (the
calibration instrument only scores chips that do not change the squad), so that
behaviour was removed rather than tuned, and the shipped candidate C reads +5.9
a window, t 0.98, 10 wins to 5, seasons -2.3 / +18.0 / +1.9. C exists because B
failed on the same trajectories, which makes its pass weaker evidence than a
first look, and the registry says so. Two lessons worth keeping:

- **A chips-on window replay is biased toward playing chips early**: a window
  does not end where a chip window ends, so a chip kept past the replay's last
  gameweek costs nothing there. It can guard against a collapse; it cannot judge
  timing. Timing is judged on the calibration instrument.
- **Do not extend a measured rule to a chip it was not measured on.** "Play it
  rather than lose it" is safe for a chip that cannot score below zero (a bench
  boost, a triple captain) and is a bet for one that replaces the squad.

### Things that looked like improvements and were not

- **A higher Bench Boost bar.** Under analytic-2 the lowest bench with all four
  likely to play projected 8.1, so the 8 almost never binds, and a bar of 12 is
  chosen in every held-out fold and realizes 7.5 against 5.8. It is two
  decisions (one 22-point bench found identically by all three 2023-24 seeds,
  one 15-point bench in 2024-25), 13 collapses to 4.8, and 12 loses 1.4 under
  analytic-1. Do not re-open it without new seasons.
- **"Save on a tie"** (this week must beat later weeks by the noise) pushed the
  Bench Boost to the last week of every window: 0.7 and 2.1 a window.
- **Optimal stopping** on a fitted value curve waited too long: 2.7 and 4.2.
- **A 0.5 Triple Captain margin** is the analytic-2 pick and loses 1.6 under
  analytic-1; 1.0 is near the best in both.

---

## Every nailed starter was projected as a rotation risk (found 2026-09-16, FIXED and live 2026-09-17, PR #558)

Reported on the GW5 squad of 2026/27: fifteen players between 2.7 and 3.8 xP,
Saka and Bruno Fernandes level with an average midfielder, Isak below Barry. The
audit found the whole league compressed, not the squad: at the GW4 deadline the
median player who had started all three of his club's matches was projected to
start **73%** of the time (he started 88%), the best player in the league
projected **3.87**, and the best possible eleven **38.4**, while those eleven
scored 51. Registry entry 29 has the experiment record; the module headers of
`minutes.js`, `projections.js` and `strength.js` have the model as it now is.

### Why every health check passed

Every check the app had was a SHAPE check: a spread between the best player and
the median (it was 1.4), a best eleven between 30 and 100 (38), attackers above
defenders (they were), no start probability pinned at 1. A league compressed
toward its mean passes all of them. Compression is a CALIBRATION defect, and the
only thing that sees it is a projection compared with what then happened, which
nothing in the estate did. That is the class this app keeps meeting (the table
in "The verification lesson"): every test checked a number was legal and
ordered, none that it was right.

### The causes, largest first

1. **Start probability over-shrunk.** `baseStart` was
   `(starts + 6 * posRate) / (matches + 6)`, with `posRate` the position's start
   rate over every player with a minute (0.4 to 0.6). The shipped baseline
   retired at three club matches, so from GW4 a 3-from-3 starter carried three
   matches of evidence against six of pull: 0.64 for a forward, 0.76 for a
   defender. **The old argument that "an established starter carries 19 to 38
   matches of evidence and barely feels the prior" (entry 10) was true of the
   replay, which seeded half of last season all year, and false of production
   for the first two months of every season.**
2. **No bench opportunities read as "never comes on".** A player who started
   every match had zero non-starts, so `subOnRate` was 0 and `pAppear` equalled
   `pStart`, while a squad player with two cameos read above him: 57% to 89% of
   ever-present starters sat below the median bench player's appearance
   probability at GW3 to GW5.
3. **The replay did not run production's regime.** It seeded 0.5 of last season
   into both sides of every rate all season; production stood the baseline in at
   full weight and then dropped it. Every minutes experiment before 2026-09-16
   (entries 10, 18, 20, 21, 23, 24, 28) was measured on a regime the app never
   ran.
4. **Team strength was goal noise.** Early-season ratings came from a handful
   of scorelines, and the "measurable" threshold flagged every club as promoted
   in the opening weeks, so fixture difficulty barely separated anybody.
5. **Assists read from raw xA.** FPL awards 1.37 assists per xA over the
   archive, but not uniformly: forwards run higher, defenders lower, the
   highest-xA creators lower (their chances are the ones everybody counts).
6. **Bonus came from a BPS curve alone**, which regresses everyone to the
   middle; a player's own bonus rate carries information the curve does not.
7. **The hour curve was one logistic on mean minutes.** Keepers who start play
   90 in 99% of starts and were given 0.83.
8. **Home advantage inflated every rate by about 4.8%**: team rates were
   normalised to a home-weighted mean and then scaled by venue again.

### What replaced them

Every parameter was fitted on a prediction target (start, appearance, 60
minutes, goals, assists, bonus, next-gameweek team goals), held out by season,
in the production regime (`scripts/calibration/*.mjs`, outputs gitignored under
`.data/calibration/`). None was fitted on planner points, and none on 2026/27.

- **The replay reproduces production** (`engine/world.js`): the app and the
  replay resolve a payload through the same `resolveGameState`, the replay
  rebuilds the raw FPL payload at each deadline (GW1 is the pre-season payload
  carrying last season's totals), and the previous-season asset holds exactly
  what production's does: players registered this season, keyed by current id
  with `code`. `evidenceRegime: 'seeded'` keeps the old regime for reference;
  `experiment.mjs`, `backtest.mjs` and `calibration-report.mjs` default to
  production. `tests/replay-production-regime.test.mjs` pins the equivalence.
- **The previous season is a prior, all season** (`player.prior`,
  `gameState.priorSeason`), never added into this season's totals and never
  retired. `baselineSource: 'baseline'` now only means it is standing in for an
  incomplete payload.
- **Start**: `pStart = (s + K * mu) / (m + K)`, `K = 0.5 + 0.15m`, `mu` last
  season's start rate through a calibration fitted on opening gameweeks. The
  per-bucket optimal K rose in every season (0.5 to 0.75 in GW1-3, 2 to 3 by
  GW9-19), which agrees with entry 20's measurement that the prior is worth 2 to
  3 matches. No previous season: `mu` from price percentile, `K = 0.75 + 0.05m`.
- **Bench**: substitute appearances inferred from residual minutes at 18.18
  minutes a spell, shrunk toward a position by start-probability table at 40
  opportunities, with last season at 5% weight. No opportunities is no
  evidence, so a nailed starter gets the table's rate for a player like him.
- **60 minutes**: given a start, keepers 0.99, forwards 0.92, defenders and
  midfielders a logistic in minutes per start; given a substitute appearance,
  0.7% to 9%.
- **Rates** carry last season at a measured weight per stat and position
  (`PRIOR_SEASON_CARRY`), anchored on the position's rate at two gameweeks of
  minutes.
- **Assists** convert xA with a fitted multiplier conditioned on position and
  on the player's xA and xG relative to his position (`ASSIST_CONVERSION`).
- **Bonus** is 0.7 of the player's own carried bonus rate plus 0.3 of the curve.
- **Strength** starts from last season's squad xG and xGC aggregated by each
  player's CURRENT club (it follows transfers), blends this season's squad xG,
  and lets goals move it only at 160 pseudo-matches. FPL's strength tiers were
  measured and are not used: the archive cannot validate them.
- **Venue**: the fixture baseline is `mu * attack * (1 + HA) / 2`.

### Before and after

The archive, three seasons in the production regime (`calibration-report.mjs`):

| | GW2-3 before | after | GW4-8 before | after | GW9-19 before | after |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ever-present pStart (started) | 0.61 (0.87) | 0.83 (0.87) | 0.75 (0.88) | 0.91 (0.88) | 0.84 (0.90) | 0.94 (0.90) |
| ever-present xP (scored) | 2.18 (2.98) | 2.94 (2.98) | 2.51 (3.11) | 3.20 (3.11) | 2.90 (3.29) | 3.38 (3.29) |
| top fifth xP (scored) | 3.17 (3.06) | 3.72 (4.10) | 3.01 (3.60) | 3.85 (3.84) | 3.23 (3.49) | 3.69 (3.56) |
| bottom fifth xP (scored) | 0.67 (0.45) | 0.59 (0.48) | 0.91 (0.62) | 0.72 (0.81) | 0.72 (0.60) | 0.75 (0.90) |
| best eleven xP (scored) | 48.0 (47.0) | 51.9 (53.3) | 40.4 (55.3) | 54.4 (57.7) | 46.3 (50.4) | 54.2 (51.7) |
| start log loss | 0.3627 | 0.2454 | 0.3073 | 0.2920 | 0.3065 | 0.3093 |
| appearance log loss | 0.6693 | 0.3390 | 0.4457 | 0.3413 | 0.4721 | 0.3493 |
| rank correlation xP vs points | 0.449 | 0.647 | 0.603 | 0.609 | 0.602 | 0.589 |

GW20-38 moves the same way (ever-present xP 3.11 to 3.44 against 3.50 scored,
best eleven 53.0 to 56.4 against 58.8), with start log loss 0.3312 to 0.3359
and rank correlation 0.584 to 0.578.

The 2026/27 deadlines, out of sample (`tests/fixtures/xp-calibration-2026`):

| | GW3 before | after | GW4 before | after |
| --- | ---: | ---: | ---: | ---: |
| ever-present pStart (started) | 0.61 (0.89) | 0.86 (0.89) | 0.73 (0.88) | 0.88 (0.88) |
| ever-present pAppear (appeared) | 0.72 (0.95) | 0.90 (0.95) | 0.73 (0.93) | 0.92 (0.93) |
| ever-present xP (scored) | 2.37 (3.41) | 3.30 (3.41) | 2.62 (3.60) | 3.33 (3.60) |
| likely starters p10 / median / p90 / max | 1.64 / 2.52 / 3.91 / 6.42 | 2.10 / 3.07 / 4.31 / 7.81 | 1.95 / 2.50 / 3.11 / 3.87 | 2.17 / 3.03 / 4.30 / 6.18 |
| best eleven xP (scored) | 53.7 (52) | 59.4 (42) | 38.4 (51) | 56.3 (65) |

**Planner points, the guard rather than the target** (pre-registered in
`experiments/configs/xp-calibration.mjs`): +13.8 a window, t 1.01, 9 windows
won to 6, seasons +41.8 / -9.0 / +8.5. Captaincy value 1497 to 1562, projection
bias -5.42 to -1.07 points a gameweek. Shipped under the registered rule.

### Live in production (verified 2026-09-17)

Merged as #558 (aa19bb2c) and published by CLI deploy
`6aab6443875378a9fff79f4c` (RELEASE_ID `aa19bb2cca86`). The model and data
status panel reads "Model version planner-1+analytic-2". The engine bytes
shevato.com serves reproduce the GW3/GW4 calibration above with no band broken,
and on the live GW5 payload through the production proxy (04:06 UTC, 17
September) `evidence-probe.mjs` reads 138 regulars at a median start
probability of 0.897, none below the bench median's appearance probability,
every invariant ok and readiness `chips`. The fifteen players in the original
report now read 2.9 (Trafford) to 5.9 (B.Fernandes) xP, against 2.7 to 3.8
before the fix.

### What is still wrong

- **The chip bars had not been re-measured on the new projections** and a live
  GW5 Bench Boost rested on 0.03 points with a suspended player on the bench.
  FIXED the same day: "A Bench Boost rested on 0.03 points" above, registry
  entry 30.
- **A player whose role changed with his club keeps last season's shape for a
  while.** Trafford started 4 of 38 matches in 2025-26 as a back-up and all 4
  of Leeds' this season, and still reads 0.83 to start at GW5 (2.94 xP): the
  prior says back-up, four matches say starter, and the posterior sits
  between. Nothing in the payload says a player moved into a starting role.
- **An injury-hit previous season reads as rotation.** Isak's 8 starts (694
  minutes) of 2025-26 give him a lower prior mean than a fit season would, so
  4 from 4 this season reads 0.84.
- **The archive carries no injury flags**, so the start calibration absorbs
  injury base rates it cannot condition on: roughly four points of start
  probability at GW1 for a top returner, and the upper start bins over-predict
  by 4 to 6 points from GW9 (0.95 predicted, 0.89 started at GW9-19). An
  injury-conditioned refit improved GW1-3 and worsened GW4-19 on the two
  seasons that could fit it, so it was not adopted.
- **Defenders are over-projected mid-season** (GW9-19 3.08 against 2.73 for
  those who played) **and forwards under late** (4.43 against 4.89).
- **Keepers remain somewhat under**: appearance 1.61 against 1.99 and saves 0.51
  against 0.67 for keepers who played, GW4-8.
- **The defensive-contribution carry is unmeasured** (weight 1 assumed; one
  season of data).
- **Several strength parameters sit at the edge of their fitting grid**, and
  set-piece orders are absent from the replay.
- **GW1 in the archive is not gated** by the calibration check: with no
  availability flags the bottom fifth projects about 0.43 above what it
  scores under both models.
- **Late-season rank correlation is slightly lower** (0.589 against 0.602 at
  GW9-19). The ablation traces it to the calibrated bench model; the old bench
  estimator ranks marginally better and predicts appearances far worse, and was
  not kept.

### It made the lineup search four times slower, until the bound was fixed

The first CI run of the repair failed five CPU budgets: a live-sized horizon-8
plan measured 33.4s against 16s, and on the development machine it went from
2.8s to 11.8s. Projections cost the same; 12.3s of it was `expectedRecoveryAll`
in `lineup.js`. The exact lineup search prunes an eleven when its separable
score plus a ceiling on bench recovery cannot beat the incumbent, and that
ceiling (`autosubCeiling`, squad-wide) was only tight because the old model
pinned most starters at pAppear 1: no absences, a ceiling near zero, almost
nothing simulated. With every starter now carrying a real chance of missing,
the ceiling became several points and 99.6% of the elevens sent to the
simulation were two or more points behind the incumbent.

`elevenAutosubBound` is the fix: the exact expected recovery with only formation
legality relaxed (the first `a` bench players to turn up, by conditional points,
weighted by the Poisson-binomial chance of `a` outfield absences). It never
undercuts the simulation, so pruning on it is bit-identical: the plans at
horizons 3, 5 and 8 on the sample world are byte-identical with and without it,
and `tests/lineup.test.mjs` checks the bound against the simulation for every
legal eleven of randomized squads, and its equality when legality cannot bind
(a 0.9x mutant fails that and the exhaustive-search test). A live-sized plan is
now 0.8s at horizon 5 and 0.84s at horizon 8, faster than before the repair.
Expect the same from any future change that makes starters' absences real:
anything whose cost was held down by a pinned probability will surface.

### What now guards it

- **At runtime**, `readiness.js` asks two questions no aggregate could:
  `minutes_compressed` (available players who have started every club match,
  median start probability below 0.8) and `appearance_inverted` (a quarter or
  more of them less likely to appear than the median bench player). Both cap
  the ladder at `lineup`, need two club matches and 30 players, and read
  facts `planner.js` `projectionRowsFor` attaches to each row. Replayed over
  three seasons the repaired model's median never read below 0.87 and its
  inversion share was 0.00 at every deadline; the shipped model read 0.60 to
  0.80 and 0.43 to 1.00 through GW1-8, and both blocks fire on it at the real
  GW3, GW4 and GW5 of 2026/27. `evidence-probe.mjs` reports and checks the
  same two facts, and now resolves the payload exactly as the app does.
- **Against outcomes**, `scripts/lib/calibration-guard.mjs` states the bands
  (ever-present start, appearance and points; start calibration by bucket; top
  and bottom fifths and the gap between them; spread and top of the league
  among likely starters; the best eleven, with a tolerance scaled to its
  17-point per-deadline noise). No band is a value any model produces.
  `tests/xp-calibration-guard.test.mjs` holds the captured 2026/27 GW3 and GW4
  deadlines to them hermetically, and proves the bands are not vacuous by
  compressing the repaired projections the way the shipped model did.
  `calibration-report.mjs --check` holds every archive season's buckets to the
  same bands: the repaired model passes all 12 gated buckets, the shipped
  model breaks 8.

## The pause was a caption, not a refusal (2026-09-16)

Both live-season incidents are written up in full further down this file. This
section is about what they had in common, and about the part that was still
open until now.

The engine was never the last line that failed. In both incidents the ladder in
`readiness.js` correctly capped the level at DISPLAY, `assessConfidence`
correctly returned the `unusable` band, and `planner.js` correctly proposed no
transfer. And then `heroCard` printed "Recommendations paused" directly above a
captain worth "1.0 xP doubled", a chip verdict and a projected gameweek total,
because the numeric facts were rendered unconditionally with
`confidenceStrip(band)` merely inserted alongside them. A caption does not
unsay a number: anything rendered as a fact is a claim, whatever the label
beside it says.

Two surfaces were publishing recommendations without asking the ladder anything:

- `heroCard` (`js/ui/dashboard.js`) rendered the captain xP, the chip call and
  the projected-points fact regardless of band. `readiness.allow.lineup` and
  `allow.display` were computed by `assessReadiness` and read by NOTHING in
  production; `pausedHeadline()` existed and was called only by tests.
- `counterfactual()` (`js/engine/counterfactual.js`) never referenced
  `readiness` or `evidence` at all. It re-runs `buildSquad`/`squadTrajectory`
  off the same projections, so during either incident a manager could ask "why
  not Haaland?" and get a worded verdict and a point delta while every other
  surface on the screen said recommendations were paused. This path is reached
  from the UI, from `js/worker.js`'s `why-not` message and from
  `js/ui/plan-runner.js`, and none of the three guarded it.

### The shared root cause

It is not a football question, it is a freshness one. Every data-vintage signal
in this app is a RATIO whose numerator and denominator are refreshed by
different, independently observable events:

| Incident | Numerator moves at | Denominator moves at | Window |
|---|---|---|---|
| GW1 wipe | the rollover instant (totals cleared) | per match, as fixtures finish | hours |
| GW4 live window | kickoff (starts credited) | full time (played-out count) | up to 2h, every matchday |
| not yet triggered | bootstrap cache, 10 min TTL | fixtures cache, 30 min TTL | up to 30 min |

While a window is open the ratio inverts, every projection downstream is wrong,
and nothing about the payload looks malformed. That is why each incident was
found by a human looking at a screen rather than by a test: the arithmetic is
valid, the inputs are well-formed, and only the MEANING is wrong.

The third row has not fired yet and is currently held off only by
`TOTALS_LEAD_TOLERANCE_MATCHES = 1`. Expect a fourth instance anywhere two FPL
fields that update on different clocks get divided by one another.

### What now enforces it

`readiness.js` gained two predicates, and they are the point of the change:
deciding stays in the ladder, enforcing moves to the places that publish.

- `canQuoteProjections(readiness)` - may a number derived from the projections
  be shown as a fact? Lineup level, because that is the first rung that claims
  the projections describe football at all. `heroCard` now renders the pause
  headline and a plain-English explanation INSTEAD of the three numeric facts
  and the action line, not beside them.
- `canCompareSquads(readiness)` - may one player be compared against another
  and a verdict published? Transfer level, because a counterfactual is a
  transfer recommendation wearing a question mark: "you would gain 2.1 points"
  is the same claim as "make this transfer". `counterfactual()` returns a
  refusal carrying a `data_unusable` blocker before it builds anything, so all
  three entry points inherit the guard.

A new surface that forgets to ask is the failure mode this is designed against,
so both predicates are exported from the module that already owns the decision
rather than being re-derived at each call site.

### Regression cover

`tests/live-match-window.test.mjs` grew three tests on the REAL gw4-2026
fixture, driven through the rendered card rather than stopping at the engine,
which is where all the previous coverage stopped:

- the hero states no projected number while paused (no `xP` anywhere in the
  rendered text, no "xP doubled", no "Projected points")
- the hero states its numbers again once the reading is sound, on the same
  fixture, so the guard cannot become a blanket silence
- "why not this player" refuses while paused: no verdict, no `deltaHorizon`,
  no comparison rows, and a `data_unusable` blocker

Verified to fail before the fix and pass after it. The middle test is the one
that matters most in six months: without it, the cheapest way to make the other
two pass is to stop rendering the hero at all.

## The verification lesson (read this first)

The app shipped with thousands of passing tests and three serious bugs an owner
found by clicking around for minutes. All three shared one cause: **every test
compared the system to itself.** Snapshot legality tests (squad legal,
affordable, within limits) pass happily on a wrong premise, because they
inherit it.

| Bug | What tests checked | What nobody checked |
| --- | --- | --- |
| Free transfers showed 5 pre-season, off-by-one all season | plan legal given the state | whether the STATE was right |
| A Wildcard week added a free transfer (2 shown, FPL said 1) | the season walk the author wrote down | whether FPL's own `event_transfers_cost` agreed with the replay |
| Counterfactual "beat" the recommended squad | each optimizer returns a legal squad | that two paths answering one question AGREE |
| Cross-season join on `element` ids | the join produced rows | that the rows were the SAME PLAYER |
| pStart pinned at 1.000 for most of every replayed season | 0 <= pStart <= pAppear <= 1, exhaustively | that the number was ever anything but 1 |
| 2022-23 replayed as a league with no starters | the column parsed, the season replayed | that a season contains 8,360 starts |
| The season-statistics rollover collapses every projection | every projection is a finite number | that a gameweek total was ever near 50 rather than 20 |
| Every GW4 match window projected a 6.4 point best eleven | every probability legal, and the pause fired | that the two match counts the classifier compared described the same matches |
| Every nailed starter projected to start 64-76% of the time, best eleven 38 | spread, best eleven 30-100, attackers above defenders | that a league of projections matched the gameweek that then happened |
| 19 of 21 live-season defects reached the owner first (2026-10-16) | the payload, and a plan for a squad the probe built | a REAL manager's squad state against FPL's witnesses, and his plan against its own numbers |
| A Bench Boost alternative read "+0.52" while ranking 0.43 below | each card's sentence on hand-built alternatives | that the figure a card prints is the gap the planner ranked on |

The last two are 2026-08-12 and they are the same joke as the first three: the
whole suite passed, because a probability of exactly 1 is a legal probability.
The class is **a quantity nobody ever checks for VARIATION**, only for legality.
A constant is legal.

The test classes that catch this, all present and to be maintained:

1. **Sequence tests**: state evolution across gameweeks (`tests/transfer-state.test.mjs`, 22 walks).
2. **Cross-feature agreement**: one question via two paths must agree (`tests/optimizer-consistency.test.mjs`).
3. **Ground-truth joins**: identity verified empirically, wrong keys refused (`tests/player-identity.test.mjs`).
4. **Target correctness**: validate a model against the thing it predicts (see pStart below).
5. **Arithmetic of the sport**: a club fields eleven, a player cannot start more
   matches than he was present for (`tests/replay-evidence.test.mjs`). Both are
   facts about football that no amount of internal consistency can supply.
6. **Calibration against outcomes**: a league of projections compared with the
   gameweek that happened, in bands (`tests/xp-calibration-guard.test.mjs`,
   `calibration-report.mjs --check`), because a compressed league is legal,
   ordered and wrong.
7. **Real managers against FPL's witnesses**: real squads at a real deadline,
   held to the hits FPL charged, its chip ledger and its values, and their plans
   to their own numbers (`tests/real-deadline-gw7.test.mjs`,
   `tests/transfer-state-real.test.mjs`, and the health probe's pinned entry),
   because a state machine checked only against its author's walks is checked
   against its author's reading.

Raw test count is not evidence of correctness. Do not report it as if it were.

## FPL rules and API facts (verified against live data)

- **FPL publishes its own price-change predictions, and no predictor site is
  needed** (measured 2026-09-05 against the live payload). Every player in
  `bootstrap-static` carries `price_change_percent` (signed progress towards a
  change), `price_change_projections` (three `{offset, projected_percent,
  likelihood}` entries for tonight / +1 day / +2 days), `price_change_hourly_rate`,
  `price_change_locked_until` and `price_change_calibrating`, and
  `game_config.settings.price_change_deadlines` gives the exact application
  times. On the live payload that day: 653 players carried the fields, 51 were
  locked, none were calibrating, and 2 rises and 12 falls were projected for that
  night.

  **The external predictors are re-serving these fields.** LiveFPL's
  `livefpl.us/api/prices.json` (200, CORS `*`, 108 KB) was matched player by
  player against `price_change_percent`: median absolute difference **0.00**
  percentage points, p90 0.10, sign agreement 651/653. fplstatistics.co.uk timed
  out on both hosts, fplpricechanges.com is DNS-dead, and Fantasy Football
  Scout/Fix are paid. So adding one buys no information and costs a dependency,
  a CORS surface and a failure mode. **Do not add one.**

  **THE ±100 THRESHOLD IS MEASURED, NOT GUESSED (14/14).** Two snapshots were
  taken either side of the 23:00 UTC window on 2026-09-05 (21:30 and 23:43).
  Applying `|projected_percent| >= 100` at offset 0 to the first snapshot
  predicted 2 rises (Barry, Wissa) and 12 falls. Diffing `now_cost` between the
  snapshots found **exactly those 14 moves: no misses, no false positives, no
  extra movers.** The rule the app uses is therefore the rule FPL applies, on a
  full cycle. Re-verify if FPL ever changes the field's scale.

  **Two semantics remain INFERRED** and are marked as such in
  `js/engine/price-change.js`: the -5..+5 `likelihood` scale being an ordinal
  confidence tier (NEVER a probability, and nothing may render it as a
  percentage), and offsets 0/1/2 being consecutive windows. If FPL documents
  these, that module is the one place to correct.

  **`price_change_hourly_rate` units, and why it is still unused.** Measured on
  the same two snapshots (2.2 hours apart): `rate / ~2270` is percentage points
  per hour, p25-p75 of 2123-2430 across the 32 players whose rate was large
  enough to clear the 0.1 reporting quantum. The earlier "`rate/75` per day"
  guess from a single payload was wrong; the measured figure is about `rate/95`
  per day. That is a ballpark from a window that crossed a change event, so it
  is NOT precise enough to drive anything, and it does not need to be:
  `price_change_projections` is first-party, carries its own confidence and
  answers the question directly, so a rate we fitted ourselves would be
  strictly worse. `normalize.js` does not carry the field, so nothing can start.
  This is a CLOSED decision, not a pending item.

- **A price move is worth at most 0.12 points to the transfer search, by
  construction.** The tie-break adds a bounded key (`sortScore = score +
  adjustment`, `|adjustment| <= 0.1 * ftValuePoints`) rather than a "reorder if
  within epsilon" comparator. That distinction is the whole design: a band
  comparator is NOT transitive (a<b, b<c, c<a are all reachable) and
  `Array.sort` on an intransitive comparator gives an engine-defined order. The
  bounded key is a total order and provably reorders only candidates within
  `2 * cap` of each other. `score` itself stays pure football, for the same
  reason `hitMargin` and `churnCost` stay out of `xPointsHorizon`: the number
  shown to a user must be what the engine expects to score.

  **A signal every candidate shares decides nothing**, which is not obvious and
  cost a wrong test on the way in. In the sample squad every top one-transfer
  candidate sells the same player, so marking him a faller adds the identical
  constant to all of them and the ordering cannot move. A tie-break only
  separates plans it treats differently, so a test that paints a shared player
  and expects a reorder is testing nothing. Paint the INCOMING player, which is
  what differs between candidates. Pinned both ways in
  `tests/transfers-price-tiebreak.test.mjs`.

- **The ±100 edge hid a player 0.3 short of a fall, so transfer cards now show
  a near state (2026-09-15).** Foden, suspended and sold by 97,284 net managers
  in GW5, was the recommended sale with projections -64.4 / -82.1 / -99.7, and
  his card showed nothing, exactly like a player drifting at -3%. Measured on
  that day's payload (659 players): 48 crossed ±100 in some window, and a
  further 18 peaked in [90, 100), 50 in [80, 100), 155 in [50, 100).
  `PRICE_CHANGE_NEAR = 90` adds the 18. It is a PRESENTATION choice, not a fact
  about the game, which is why it gets the quiet gray chip and the threshold
  keeps the colours.

  Decisions and their reasons, all in `js/engine/price-change.js`:
  - **Not "progress now".** Showing `price_change_percent` on every card was
    considered and rejected: current progress ranks players the wrong way
    (Foden -62 vs Gabriel -69 that day, heading for -99.7 vs -71), 84 of the
    148 players at ±50 or more would not reach ±90 inside three days, and a bare
    "-62%" on a card reads as a probability.
  - **The CLOSEST window, not the earliest.** "Near" is a claim about how close.
    A crossing in any window still wins, and a crossing is never also "near".
  - **The same lock gate as a crossing** (the `reachable` closure), so "near a
    rise tonight" under a lock that covers tonight is never claimed.
  - **`near` never sets `direction` or `displayable`.** That is what keeps it
    out of `priceUrgency` and `priceAdjustment` by construction rather than by
    a check someone could forget; tests pin both at zero. A future caller that
    keys urgency off `model.near` would let a price FPL does not project
    reorder plans.
  - **Opt-in per surface** (`priceBadge(model, dir, { near: true })`), and only
    the transfer card opts in. Progress alone (no projections) is never near.

  The demo carries it in sample slot `id % 30 === 29` (8 of 320 players; the
  live share was 18 of 659). Re-measure the band's size if FPL ever changes the
  field's scale, alongside the threshold.

- **The API is fully public.** No key, no registration, no terms-acceptance
  flow, no robots.txt on the host. The authenticated `my-team` endpoint (exact
  selling prices, FTs) needs the user's FPL login, so nothing THIS APP runs ever
  calls it: it is absent from the proxy allowlist and cannot be reached from a
  page here. A bookmarklet that called it from the user's own browser was built
  and then removed; see "The write path, and why there is not one" below, which
  also records that FPL's session cookie is now HttpOnly and carries no readable
  CSRF token.
- **No CORS headers at all**, verified with a real browser origin. A browser
  cannot call the API directly; the Netlify proxy is the only working path.
- **Free transfers**: unlimited before the GW1 deadline (a state, not a
  number), then 1 per gameweek, roll to a cap of 5, hits 4 points each.
  Wildcard and free-hit weeks make that week's transfers free WITHOUT spending
  the banked count, and they consume that week's +1: the next gameweek starts
  with exactly what was banked before the chip (verified 2026-10-09 against
  FPL's charged hits, see the section at the top). `js/engine/transfer-state.js` is the single owner of this
  arithmetic; the off-by-one that lived in scattered copies (seeded ft=1
  BEFORE gameweek 1) contaminated every replay until 2026-08-11, and the
  pre-season branch returned the CAP (5) as if it were a current value.
- **Not in the payload, hardcoded in exactly one documented place each**
  (`rules.js`): the 4-point hit, the defensive-contribution thresholds (DEF 10,
  MID/FWD 12), the saves-per-point divisor (3) and goals-conceded divisor (2).
  Everything else, including the full scoring table and chip windows, is read
  from `bootstrap-static`.
- **Chips come twice** in the CURRENT season: 8 entries, one per half-season.
  Wildcard and free hit are NOT legal in GW1 (windows open GW2); bench boost and
  triple captain are. Always route through `chipAvailableAt`. That doubling
  arrived in 2025-26: 2022-23 through 2024-25 had two wildcards but one free
  hit, one bench boost and one triple captain, and the replay scores those
  seasons under their own catalogues via `historicalRules` in
  `scripts/backtest.mjs` (registry entry 14), along with the era's 2-transfer
  bank, chip weeks not banking, and 2022-23's unlimited-transfer World Cup week.
- **Defensive contribution composition differs by position**: DEF = CBIT +
  tackles; MID/FWD = CBIT + recoveries + tackles; GKP none. Verified against
  live per-player sums.
- **`entry/{id}/transfers` is served newest-first.** Never assume order.
- **`entry_history.value` is the fifteen at their LISTED prices plus the bank**,
  FROZEN at that gameweek's deadline. It is not their selling value, and it does
  not track later price moves (deadline freeze measured 2026-08-28, listed not
  selling on 2026-09-13; see "Fact 3, answered"). It can check the fifteen and
  the bank, never a purchase price. Affordability never depends on it; only the
  empty-picks display fallback and the `value_mismatch` check read it.
- **Pre-season quirks**: every event has `is_current: false` (so
  `currentEvent === null` is normal), `cost_change_start` is 0 for everyone
  (live data cannot exercise purchase/sell divergence; fixtures inject it),
  picks 404 for every team, and `bootstrap-static.elements` carries LAST
  season's full totals, which is the pre-season feature base.
- **Selling price** is `purchase + floor((now - purchase)/2)` when the player
  rose, `now` when he fell. `now_cost` is never the sell price.
- **The pre-season payload publishes ZERO for every per-venue strength field.**
  Measured on the live 2026/27 bootstrap on 2026-08-14: `strength` is `null` and
  `strength_attack_home/away` and `strength_defence_home/away` are `0` for all
  twenty clubs. Only `strength_overall_home/away` carry signal, as a 1-5 tier.
  `normalize.js` reads exactly those two and nothing else, so the zeros reach
  nobody - but any future code tempted by the per-venue fields would silently
  divide by zero for the whole of pre-season.
- **`entry/{id}` resolves for a 2026/27 team before GW1 while every scoring
  field is `null`** (`summary_overall_points`, `summary_overall_rank`), and
  `entry/{id}/history` returns `{current: [], past: [], chips: []}` with
  `transfers` an empty array. `started_event` is present and is the honest way
  to tell a late joiner from a manager whose picks simply have not published
  yet. `noSquadReason` in `js/ui/preseason.js` reads it to separate the two,
  and each gets its own banner.
- **The live 2026/27 pool is 587 elements**, against the 320 in the committed
  sample dataset. Anything that reasons about "a live season" from the sample
  is reasoning about a pool 45% smaller; see the plan-time note under Optimizer.

## What the public endpoints hide until a deadline (measured 2026-09-13)

**A gameweek's transfers and its chip are not on the public endpoints until
that gameweek's deadline has passed.** Measured on 2026-09-13 at 19:15 UTC,
31 hours after the GW4 deadline with GW4 in play: the live bootstrap already
counted 3,148,560 transfers for GW5 (`transfers_in_event` summed over the
pool), roughly one for every three or four managers, yet `entry/{id}/transfers`
and `entry/{id}/history` for 500 managers (300 from the top of the overall
league, 200 from random standings pages between ranks 50,000 and 7.5 million)
carried no GW5 transfer and no GW5 chip at all. The newest transfer on any of
them was 2026-09-12T12:29:44Z, a minute before the GW4 deadline. The
bootstrap's own GW5 event read `transfers_made: 0` and `chip_plays: []` as well.

What follows, because this app only ever reads those endpoints:

- **Moves made since the last deadline are invisible to the planner.** A
  manager who has already transferred for the next gameweek is shown the frozen
  squad and the replayed free-transfer count, and can be recommended the move
  he has already made. The only read that would see them is FPL's
  authenticated `my-team`, which this app does not call (next section).
- **An activated Wildcard or Free Hit is invisible for the same reason.** The
  2026-09-12 audit's E-1 (transfers under an ACTIVE chip priced as hits, 0 free
  transfers shown, the Wildcard re-offered) was reproduced only on a hand-built
  history carrying the chip on the planned gameweek, a state these endpoints
  never serve before the deadline; after it, the chip's gameweek is the current
  one and the plan is for the gameweek after. Closed as not reachable, with no
  code change. Reopen it if an authenticated read is ever added or FPL starts
  publishing pending chips: `buildSquadState` passes `chipPlayed: null` for the
  transfers already made, `chipsRemaining` and `evaluateChips` do not know a
  chip is in play, `searchTransfers` and `scoreCandidate` price further moves
  off the banked count, `validatePlan` would reject the active chip as already
  played, and `projectedSquadState` would revert a Free Hit to the
  post-transfer squad rather than the frozen one.
- **The reachable case, a chip played in the CURRENT gameweek, is handled.**
  Checked on real payloads the same day, GW4 in play, planning GW5 exactly as
  `loadWorld` and `loadTeam` do: entry 895045 (Wildcard in GW4) read 2 free
  transfers, no hit, and only the Free Hit still offered (that count was the
  planner's own replay, made under the chip-week +1 that was wrong until
  2026-10-09, not a figure FPL published); entry 1068212 (Free
  Hit in GW4) reverts to its GW3 squad with 3 free transfers and no first-half
  chip left. FPL records both chip weeks as `event_transfers: 0` and
  `event_transfers_cost: 0`, and `transfer-state.js` treats the week as
  unlimited either way. That run did find one real bug, a false
  `value_mismatch` on every Free Hit revert, fixed below in "The value check
  compares like with like".
- **`pendingTransfers` and `applyPending` still run**, in the minutes after a
  deadline while the cached bootstrap still names that gameweek as next, and on
  hand-built payloads. "A transfer existing is not a PENDING transfer" below
  predates this measurement.

Re-verify before relying on it in either direction, ideally late in a gameweek
week (this was 31 hours after a deadline, not the evening before the next one):
sum `transfers_in_event` over `bootstrap-static`, then read
`entry/{id}/transfers` for a few hundred ids taken from
`leagues-classic/314/standings/?page_standings=<random page>` and count rows
whose `event` is the next gameweek. A non-zero count means pending moves are
public, and both bullets above reopen.

## The write path, and why there is not one

Built 2026-09-02 (transfers), widened 2026-09-03 (the whole plan: eleven, bench
order, armband, chips), **removed the same day on the owner's instruction after
it was found not to work against live FPL.** The app recommends; the manager
applies it on FPL by hand. This section exists so nobody rebuilds it without
first reading what stopped it.

### The three ways to close the gap, and why only one was ever plausible

1. **Server-side, on the user's behalf.** Needs their FPL email and password
   stored somewhere this site controls, a login flow behind bot protection, and
   a rewrite of `privacy.html` (which promises the FPL Planner sends nothing but
   the team ID). A static site with no secrets backend holding third-party
   passwords is the worst version of this feature. Never attempted.
2. **Widen the proxy to POST.** Same credential problem, plus it would put a
   write path behind an origin guard whose whole design is that it is
   read-only. Never attempted.
3. **A bookmarklet in the user's own browser**, where the credential already
   exists, belongs to that origin and never moves. This is the one that was
   built, and the one that failed.

### What actually stopped it: FPL's auth is no longer Django session + CSRF

The bookmarklet POSTed with `credentials: 'same-origin'` and an `X-CSRFToken`
header read out of `document.cookie`, which is how FPL's own pages worked when
the API was a Django app. Measured on fantasy.premierleague.com on 2026-09-03,
signed in, in the owner's browser:

- **There is no `csrftoken` cookie, and no `sessionid` cookie.** The full set of
  cookie NAMES visible to JavaScript was: `AMCV_…@AdobeOrg`,
  `OptanonAlertBoxClosed`, `OptanonConsent`, `__eoi`, `__gads`, `__gpi`,
  `__spdt`, `_fbp`, `_gcl_au`, `_tt_enable_cookie`, `_ttp`, `datadome`,
  `global_sso_id`, `kndctr_…_AdobeOrg_identity`, `pl_guest_id`, `req_language`,
  `s_nr`, `ttcsid`, `ttcsid_…`. Analytics, consent, bot protection, and an SSO
  id. Nothing Django-shaped.
- **Reads still work.** `GET /api/my-team/{entry}/` returned the owner's squad
  with cookies alone, which is how the confirm panel got built at all. So the
  session cookie exists and is **HttpOnly**: the browser sends it, JavaScript
  cannot read it.
- **So `csrfFrom(document.cookie)` returned null and the write could never
  fire.** The user got "Fantasy Premier League has not given this tab a
  session", which was itself a wrong diagnosis: they were signed in, and only
  the token was unreadable. Nothing was ever submitted.
- **CSRF may not even be the gate.** A `POST /api/my-team/{someone-elses-id}/`
  with a body carrying no `picks` key came back `404 {"detail":"Not found."}`
  from the view rather than a 403 from a CSRF check. Suggestive, not
  conclusive: that request was for an entry the session does not own, so DRF
  may simply not have session-authenticated it.

### What would have to be true before trying again

- Capture what FPL's OWN team page sends when you press Save Your Team: the
  URL, the method, and whether it carries an `Authorization` /
  `X-API-Authorization` bearer header. That single capture answers the endpoint,
  the auth mechanism and the body shape, and nothing should be built before it
  exists. It was requested and the feature was cancelled first.
- **`datadome` is on the origin.** Even with the right token, automated writes
  are a bot-protection target. A write path that works today can start
  returning challenges without any change here.
- Neither `POST /api/transfers/` nor `POST /api/my-team/` was EVER observed to
  succeed from this code. Both are undocumented and unsupported. Everything the
  repo verified was the payload, the refusals and the request bodies, never a
  round trip.

### What was kept from the attempt

- **An action never renders as a disclosure in this app.** The first version
  shipped as a collapsed `<details>` at the foot of the transfers card and the
  owner could not find it. That is a verdict on the design, not on the owner:
  the app has one action and everything else on screen is a number or an
  explanation, so disclosure chrome made it read as more to read.
- **The action belongs beside the recommendation, not beside one component of
  it.** Living on the transfers card meant it did not exist in a week that made
  no transfer, which is most weeks. It moved to the hero for the day it existed.
- **A clipboard write must start inside the click.** `navigator.clipboard
  .writeText` is only permitted while a user gesture is being handled.
- **`?demo=1` could not show it**, because the sample team id belongs to nobody.
  Any future screenshot of an action gated on a real team id needs the sample
  gate turned off locally for the run.
- **A `--virtual-time-budget` screenshot never sees this app.** The plan is
  computed in a worker on the real clock, so the shot fires while the loader
  still reads "Analyzing players". Drive it through `tests/browser/cdp.mjs` and
  wait on `.fpl-pp` (`node --experimental-websocket` on Node 20).
- **Objects built inside a `node:vm` carry that realm's prototypes**, so
  `assert.deepEqual` from `node:assert/strict` rejects structurally identical
  payloads AND arrays derived from them with `.map`. Compare the JSON.

## Cross-season player identity (critical)

- **FPL reassigns `element` ids every season.** Measured: of element ids shared
  by two consecutive seasons, **0.0 to 0.13%** are the same footballer. A join
  on `element` across seasons matches noise (it produced a start-rate
  persistence slope of 0.017 where the truth is about 0.69).
- **`code` is the permanent id**, verified stable across all four held seasons
  (89.7 to 97.3% identical names on shared codes; the residual is
  name-formatting drift, not identity error).
- **The per-gameweek archive (`merged_gw.csv`) does not carry `code`.** The
  identity table comes from each season's `players_raw.csv`
  (`scripts/fetch-history.mjs` downloads it; `js/engine/player-identity.js`
  builds the index). The tests that check this against the REAL archive
  (`tests/player-identity.test.mjs`, `tests/train-dedupe.test.mjs`) skip
  without the gitignored download, so until 2026-10-17 they had never run on
  CI; `scheduled.yml` `fpl-archive` now fetches the archive weekly and fails
  if any of them skips. `assertCrossSeasonField` THROWS on any season-scoped key
  (`element`, `id`, `player_id`, ...) rather than warning, because the failure
  mode is a full table of plausible wrong numbers.
- Name matching, where unavoidable (API-Football joins), uses a
  club-constrained ladder requiring a UNIQUE candidate at each rung, with
  accent folding including letters NFD cannot decompose (o-slash, ae,
  eszett...). Unmatched falls back to assumed-fit, never to unavailable;
  ambiguity ("Gabriel" at Arsenal) is never guessed. Match rates 94.6 to
  99.0% per season.

## The measurement instruments (before ANY planner experiment)

Ranked in `experiments/registry.md` Methodology; the short version:

1. **One full-season replay: sanity check only.** One forked chip cascades
   through everything after it (a moved wildcard swung a half-season by 211).
2. **Nine chip-free windows** (3 seasons x 3 splits): better; still one seed,
   and seed alone moves 9-10 of 15 windows by 21-32 points.
3. **Paired trajectories READ AS WINDOWS** (5 sliding windows per season, each
   at 3 seeds, chips off, arm paired against control per trajectory): the
   decider. Counts derive from `KNOWN_SEASONS`; on the current FOUR seasons
   (2025-26 qualified 2026-08-12, registry entry 15) that is 20 window
   observations and 60 paired trajectories.

**`scripts/experiment.mjs` runs instrument 3 in three to four minutes** on eight
workers, writes a markdown report with the statistics and the per-window table,
and fingerprints the engine, scripts and season data before AND after the run so
a tree that moved underneath an experiment is reported as void rather than
reported. `experiments/configs/null-arm.mjs` runs two identical arms and must
report exactly zero on every trajectory (60 on the current four-season
configuration); run it after touching the runner or the replay. There is deliberately no way to compare against a stored baseline:
the control arm is re-measured every time.

**Do not run several experiments at once on this machine.** Four concurrent
runs (26 workers at 1.1 to 1.7 GB each) on 2026-09-17 met the kernel's OOM
killer, and the pool counted only a non-zero exit CODE as a dead worker: a
worker killed by a signal exits with code null, so all four runs waited forever
on cells nobody was replaying, with their results only in memory. The pool now
fails the run when a worker dies holding a cell however it died
(`tests/experiment.test.mjs`), but a failed run is still a lost run. Alone,
instrument 3 takes about three minutes; four together took over half an hour
before they hung.

**Average the seeds inside a window before counting anything.** Three seeds
through one window are the same thirteen gameweeks with the same fixtures,
prices and injuries; only the search RNG differs. Pairing removes that noise,
which is what it is for, but it does not make three correlated replays into
three observations. Counting them separately triple-counts any effect that
lands in one window. That is not hypothetical: it is the whole difference
between the availability signal reading t 1.51 (27W/15L) and t 1.06 (7W/7L/1T)
on the same 90 replays.

**Check that the instrument can represent what the change does, before
measuring the change.** The availability signal is a minutes signal and was
measured three times, across four sessions, against a replay whose pStart was
pinned at 1.000 for most of every season. Two of those rounds measured nothing.

Never decide on a weaker instrument when a stronger reading exists; never pick
the best cell of a non-monotone sweep (that is fitting noise); always re-measure
the control arm on your own tree.

**Prediction metrics decide nothing.** FIVE separate changes improved log loss /
Brier / calibration / bias and none improved planner points: the trained start
calibrator (cost 160 and 90 points in two leakage-free replays; shipped disabled
via `engineConsumes: []`), the availability signal (7 wins 7 losses on the
deciding instrument), rate shrinkage alone (a wash until paired with the
zero-minutes fix), the ownership-conditioned start prior (+2.9 a window, t 0.37),
and the assist-ratio correction (bias improved 2.3 points a gameweek, planner
LOST 10.4 a window, entry 12). Historical FPL points from the complete planner
are the only accepted arbiter; the base rate for "better metrics, better team"
in this project is zero for five. The sharpened form of the lesson, from entry
12: an aggregate gap sits mostly on the LEVEL, the level cancels out of every
ranking, and only the part of a correction that changes ORDER changes decisions
so ask what a candidate does to order before running it.

## Optimizer

- **The builder and every comparison share one objective** (`squadObjective`).
  It used to maximize a different quantity than the counterfactual compared
  with, and the counterfactual compared a STORED squad against a FRESH search,
  producing "recommended 131.9" above "with Haaland 134.1" on screen. Both
  sides are now rebuilt in the same call from the same snapshot;
  `optimizer-consistency.test.mjs` asserts forced-inclusion can never beat
  unconstrained (verified: 25 forced builds across 6 player classes, zero
  violations).
- The squad search is a seeded heuristic (greedy construction, 1/2-swap
  descent, swap CHAINS for premium inclusion, a counterfactual challenge pass,
  restarts). Chains matter: fitting a premium needs several coordinated
  downgrades and every intermediate state is worse, so 1-swap search cannot
  cross that valley. Full build ~1.8s; `buildPlan` median ~190ms at horizon 3.
- **Transfer search performance: the exact bench-ordering was the whole cost,
  and it was restructured bit-identically** (2026-08-17). The
  `TRANSFER_SEARCH_BUDGET_CPU_MS` invariant (1500 ms CPU) started flaking on
  GitHub runners at ~1520-1550 ms on back-to-back CI attempts while master
  passed, and profiling showed why: the search had grown ~4x since the budget
  was sized (~100 ms then, ~416 ms local by 2026-08-17), because the exact
  shortlist re-rank runs ~100 exact `optimizeLineup` calls per search, those
  consider ~50k elevens, and every considered eleven ran `orderBench` exact:
  6 bench permutations x `expectedRecovery`, each re-walking ~64 absence
  states and calling an allocating `simulateSubs` ~3.4M times per search.
  The fix (in `lineup.js`): evaluate all 6 permutations in ONE shared pass
  over the absence states; deduplicate `simulateSubs` by the ordered sequence
  of playing bench players (a compacted all-playing sequence walks the same
  branches as the masked original); reuse scratch buffers; memoize the
  rules-derived structures (`fixed`/`outfield`/`posIndex`/`minPlay`/`maxPlay`
  per rules object in a WeakMap) and `legalFormations` per (rules,
  headcounts). Result: ~209 ms local median, est. ~750 ms on a GitHub runner.
  - **Bit-identity was the acceptance test, so this is NOT a registry
    experiment**: per permutation, additions still accumulate in the exact
    (state, mask-ascending) order and each permutation's combination
    probabilities multiply in the original per-slot order, because float
    arithmetic is not commutative under reordering. Proven by a differential
    harness importing both engines (working tree vs origin/master) into one
    process: `searchTransfers` at horizons 1-5 and 400 seeded random squads
    through `optimizeLineup` (exact and fast), all SHA-identical JSON.
  - The memoized structures are cached by rules-object identity and shared
    between calls; consumers must treat them as read-only, and anything that
    mutates a rules object in place instead of building a new one will get
    stale derived data.
- **The performance budget was measured on a fixture 45% smaller than the live
  season, which hid the production-sized problem** (found 2026-08-14, addressed
  2026-08-15). The committed sample carries 320 players; the live 2026/27
  payload carries 587, and plan time does not scale linearly, so
  `perf-budget.test.mjs` could pass comfortably while the real thing was over
  budget. Its comment claiming the sample was "the same size as a live season"
  is what made that invisible.

  **Current measurements** (2026-08-15, live payload, CPU time, best of three;
  CPU rather than wall because `npm test` runs suites in parallel and wall time
  then measures the machine):

  | path | CPU | wall | budget |
  | --- | ---: | ---: | ---: |
  | sample in-season h5 (the old reference) | 2246 ms | 2158 ms | - |
  | live pre-season opening build h5 | 4460 ms | 3481 ms | 8000 ms |
  | live pre-season opening build h8 | 7785 ms | 5895 ms | 8000 ms |
  | live in-season h5 | 4855 ms | 4024 ms | 5000 ms |
  | live in-season h8 | 8516 ms | 7388 ms | 16000 ms |

  `perf-live-size.test.mjs` now measures a pool expanded to the live count so a
  regression at production size is visible; the opening build carries its own
  budget because a fifteen-man search is a heavier operation than the transfer
  path and inheriting the other number would not be honest. Expand the pool from
  the CHEAPER half of the sample: cloning across the whole price range
  manufactures premiums and makes the search about twice as hard as reality.

  **These numbers are this machine's, and that is a trap the budgets fell into.**
  Every budget above was derived here, all of them passed here, and four of them
  then failed on the GitHub runner (2026-08-15, PR #380): the sample plan at
  6197 ms of CPU against 5000, its wall-clock twin in `invariants.test.mjs` at
  5216 ms, the live-sized opening build at **11114 ms** against 8000, and the
  live-sized plan at 5772 ms. Nothing was slower than designed; the runner is
  slower per core. Pinning cores locally (`taskset -c 0,1`) does NOT reproduce it
  - the whole suite still passes - so a budget cannot be validated by narrowing
  this machine, only by watching CI. The budgets were re-derived from those CI
  observations with the ~1.65x headroom the policy in `perf-budget.test.mjs`
  already described, which is the same thing PR #374 did when it moved 3000 to
  5000.

  The number worth carrying forward is the 11 seconds. On hardware in the
  runner's class, building the opening fifteen costs on the order of eleven
  seconds of CPU. It runs in a Web Worker behind a loading state so nothing
  freezes, but that is what a manager on a slow phone waits in the week before
  GW1. It is a candidate for the post-GW1 optimisation round, alongside chip
  gating, and deliberately not something to tune during a release.

  **No optimisation was made, and the improvement was not one.** The audit
  measured live in-season h5 at 7269 ms; it is now 4855 ms because the B1 fix
  changed the projections the search runs on (start rates are no longer pinned
  at 1.000), not because any planner code got faster.

  B1 moves plan time in BOTH directions, and on the committed fixture it moves
  it up. Measured on the same machine, master against this branch:

  | apps/fpl-planner/data/sample | start rate median | pinned at 1.000 | wall | CPU |
  | --- | ---: | ---: | ---: | ---: |
  | before `seasonEvidence()` | 1.000 | 208 of 320 | 1157 ms | 1376 ms |
  | after | 0.508 | 0 of 320 | 2312 ms | 2468 ms |

  Two thirds of that pool used to be certain starters, which is a strictly
  easier problem than the real one, so roughly double the CPU is the price of
  not projecting every player as an ever-present. This is the direct cause of
  the CI budget failures above: the budget was calibrated against the degenerate
  workload. The stage profile that
  motivated a chip-gating change still stands - `evaluateChips` was 5543 ms of a
  7918 ms plan, two unconditional full squad rebuilds - and gating it is
  deliberately NOT done: it can change which chip clears its bar, and that is a
  measurement to make after GW1 rather than a last-week production tweak. Note
  also that wildcard and free hit are illegal in GW1, so the opening gameweek
  never pays for those two rebuilds at all.
- **The CPU budgets are compared on the plain run only, never under V8
  coverage** (2026-09-14). Once the weekly coverage job stopped killing whole
  test files at the per-file timeout, two budgets failed there: a live-sized
  plan at 10062 ms of CPU against 10000, and the transfer search at 2315 ms
  against 1500. The same run's uninstrumented unit job passed both. Coverage
  instrumentation slows this code unevenly (`optimizer-consistency.test.mjs`
  2.5 times, `backtest.test.mjs` 8 times, one file alone on four cores), so an
  instrumented number is not a planner number and no scaled budget would be
  one either. All six budget comparisons go through
  `tests/helpers/cpu-budget.mjs`: without `NODE_V8_COVERAGE` it asserts exactly
  as before, and under coverage the work and every assertion on its output
  still run and the cost is printed as a diagnostic.
  `tests/cpu-budget.test.mjs` fails if a raw `assert.ok(ms < ..._BUDGET...)`
  comes back.
- **CPU budgets are compared alone on a runner, on their cheapest run**
  (2026-11-09). `process.cpuUsage` rises when other processes share the core's
  cache and siblings, and it counts JIT and GC threads. Measured on GitHub, the
  transfer search cost 678 to 1195 ms alone (24 samples, at least four CPU models) and 912
  to 1564 ms in a test share, with single runs up to 2238. So the budget files
  run in CI's `test-budgets` job, one at a time (`CPU_BUDGETS_ALONE=1`), at
  ceilings about 1.3 times the worst measured alone: 1600, 4500, 8500 and 12000
  ms. `npm test` keeps the older, looser ceilings because it runs in parallel.
  **What this can and cannot catch**, with slowdowns injected on the isolated
  job: 1.0 times passed 2 of 2, 1.5 times failed 1 of 3, 2.5 times failed 2 of 2.
  The CPU model decides how close a run sits to the line: healthy cheapest runs
  measured 575 to 1211 ms, so the 1600 ms ceiling fires at about 1.3 times on the
  slowest runner seen and only at about 2.8 times on the fastest. **Do not
  describe this as reliably catching a 1.5 times slowdown: it does not.** A CPU
  speed calibration was tried and rejected (2026-11-09, 24 GitHub jobs, a 300 to
  600 ms workload): dividing by it cut the spread across CPU models from 1.85 to
  1.44 times, but one healthy Xeon run (ratio 2.66) sat above slowed AMD runs
  (2.60), so any threshold catching every 1.5 times slowdown would also fail
  healthy runs. The first of three runs is about 1.3 times the later ones (JIT warm
  up) and is not judged, so a cost that only hits a cold start is not seen.
  **A deterministic guard covers the other half** (2026-11-10):
  `tests/search-work.test.mjs` counts the transfer search's engine function
  calls with V8 precise coverage. The count was identical on 8 GitHub runners
  (three CPU models) and locally: 5,734,158. It fails outside 0.8 to 1.2
  times that, so it catches the search doing 20% more work on any runner,
  which is how this search has regressed before; removing the
  `elevenAutosubBound` prune raised it 11 times (mutant
  `lineup-autosub-bound-off`). It cannot see each call getting slower, which
  the CPU budgets still cover, and it is skipped under V8 coverage, whose
  counts taking precise coverage would reset.
  Every budget prints what it measured on green runs too, in that job's summary.
- **A search limit must never be written into game state.** The manual
  pre-season squad hardcoded `freeTransfers: 2` "because the search only
  enumerates two moves"; same bug class as the FT=5 display. The reach of the
  search belongs in on-screen copy, never in state downstream code reads as
  fact.
- `validate.js` keeps its own independent accounting on purpose; routing it
  through the modules it checks would make the verifier tautological.
- **The horizon default is 5** (2026-08-12, registry entry 9). It was 3 for two
  days on evidence that has been withdrawn twice over: the first justification
  was an artefact of the free-transfer bug, the second was measured on a replay
  whose pStart was pinned at 1.000. On the then-15-window instrument, horizon 5 beats 3 by +21.6 a
  window (t 2.32, 11-4-0, positive in all three seasons) and horizon 8 beats 3
  by less, so 5 is an interior optimum. Three constants must move together:
  `planner.js DEFAULT_HORIZON`, `lineup.js DEFAULT_HORIZON` and
  `store.js DEFAULT_SETTINGS.horizon`; tests now assert the EQUALITY rather than
  the literal, and that the default is one of the values Settings offers (a
  default outside `HORIZON_CHOICES` renders a select with nothing selected and
  the browser silently substitutes the first option). It roughly doubles plan
  time, to about 1.1s on the sample dataset, inside a Web Worker.

### The armband is not the top xP, and the pitch could not say so (2026-09-01)

Reported as "the app captains Thiago on 4.9 while B.Fernandes shows 5.0, which
looks wrong". It was not wrong, and it was not rounding, staleness or two
snapshots disagreeing. It was the one number the pitch prints being the one
number the armband is not chosen on.

**The live GW3 values, reproduced from the proxy payload:**

| | Thiago (106) | B.Fernandes (426) |
|---|---|---|
| xPoints | 4.8868768368893285 | 4.952746603840873 |
| ceiling / sd | 9 / 3.586 | 9 / 3.643 |
| pAppear / pStart | 1.0 / 0.884 | 1.0 / 0.849 |
| confidence | high | high |
| penalties / set pieces | 1st / none | 1st / corners + free kicks |
| fixture | home, FDR 2 | away, FDR 3 |
| **captaincy value** | **6.3151576277** | **6.3145599529** |

Thiago won by **0.0005976747863**. His 0.15 fixture tilt (`0.15 * (3 - 2)`)
just outweighed Bruno's higher mean (`0.75 * 0.0659 = 0.0494`) plus his
set-piece duty (0.10). Both were nailed, so `(1 - pAppear)` is zero and the
joint vice-fallback term contributed **nothing** to either side.

**What was verified and found healthy**, so nobody re-investigates it:

- Hero card and pitch both read `bundle.projections` at `plan.gw` in the same
  render pass, through the same `getProjection`. One snapshot, never two.
- `xp()` is `toFixed(1)`. 4.8869 -> "4.9" and 4.9527 -> "5.0" preserve the true
  order; the display is honest and the captain really does project less.
- "9.8 xP doubled" is `captainRow.xPoints * 2`, and the captain does contribute
  exactly twice his xP to `plan.xPointsGw` (`captainExtra` in `squadTrajectory`
  is the captain's own xPoints). The arithmetic is right.
- Nothing is cached or stale: `chooseCaptain` runs inside `squadTrajectory` on
  the same `projections` object the UI later renders.
- The risk profile reaching `chooseCaptain` was `balanced` (the default), which
  is what the reproduction matched to the digit.

**The real defect was that every surface stated the objection and none
answered it.** The pitch showed 4.9 next to 5.0; the Why card said "Thiago
projects 4.9 points, doubled as captain" and then "B.Fernandes takes over if he
does not play, projecting 5.0 points"; and the sandbox, if the manager moved the
armband to Bruno himself, reported "Your eleven projects +0.1 points this
gameweek" - the app telling him in its own words that overriding its own
recommendation gains points. Meanwhile `chooseCaptain` had already computed the
deciding term and `squadTrajectory` was already carrying the full ranked
candidate list, components and all, on `gws[0].captainCandidates`. The
explanation layer simply never read it.

Fixed by making `captainReason` in `explain.js` answer for a captain the pitch
shows behind a team mate: it finds the highest-xP eligible starter that is not
the captain, and when that player leads, states the gap and the component(s)
that actually paid for it (`captain_over_alternative`), plus a near-tie note
when the two are within a tenth on the captaincy score (`captain_close`). Only
terms that genuinely favour the captain by more than 0.01 are named, so the
sentence can never claim an edge he did not have.

Two traps in that copy, both pinned by tests:

- A gap under 0.05 formats as "0.0", and "projects 0.0 more points" reads as a
  rendering fault. The template switches to "fractionally more" and drops the
  quantity while keeping it on the reason's `value`.
- `confidencePenalty` is SUBTRACTED, so the edge belongs to the player with the
  SMALLER one. Comparing it in the same direction as the other components would
  credit the wrong player.

### The sandbox judged the armband with the wrong ruler (2026-09-01)

The same root cause, second surface, fixed in the same round on the owner's
call. `comparison()` scored an edit with `xiPoints`, which is expected points,
and `verdictLine` led with that number whenever no transfer was made. Expected
points is the right measure for an ELEVEN and the wrong one for the armband, so
moving the armband onto the higher-xP name produced

    "Your eleven projects +0.1 points this gameweek."   (in green)

The app applauding a manager for overruling its own recommendation, on a ruler
that recommendation never used.

`comparison()` now also returns `captaincy: { before, after, delta }`, from a
new `captaincyScoreOf(xi, captainId, ctx, ...)` that runs `chooseCaptain` on the
given eleven and reads the NAMED captain's row out of the ranked candidate list.
When the armband is the only thing that moved, that score leads the verdict and
the points figure follows as the separate fact it is. When a transfer leads, the
armband stays a footnote but one that now says which way it went.

**ELIGIBILITY HAS TO TRAVEL WITH THE SCORE, and this is the trap that makes the
feature dangerous without it.** captain.js gives every candidate a finite
`captainScore` and then sorts every ineligible one below every eligible one,
because a player under the 0.5 minutes floor is not a captaincy option: most of
his score is the FALLBACK term, the value of his vice playing instead of him. In
the sample eleven Diop scores **4.87 on a pAppear of 0.461**, of which **3.47**
is that fallback - beating five players who will actually start. A bare score
comparison would have told a manager that captaining someone who probably will
not play was better than captaining Rice, which is worse than the bug being
fixed. So `captaincyScoreOf` returns `{ score, eligible, pAppear }`, `delta` is
**null** across the eligibility floor rather than a number, and the verdict
checks unplayability BEFORE the delta and says the thing that actually matters:
"Your captain is only 46% to appear, so the armband would most likely pass to
your vice." A null delta must never be allowed to surface as "level".

**"No transfer" does not mean "only the armband moved", and assuming it did was
a regression caught by verifying the deploy on live data rather than by the
suite.** The first cut gated the armband verdict on `!movedSquad &&
captainChanged`. But `isDirty` measures against the scenario SEED while
`comparison` baselines against the manager's PICKS, so a scenario seeded from
the recommendation (app.js's `copy-recommended` action) differs from that
baseline in both the eleven and the armband with **zero transfers**. The verdict
then announced "Your armband is level on the captaincy score" over a **+3.0 xP**
rearrangement of the eleven. `comparison` now also returns `xiChanged`, and the
armband leads only when the armband is genuinely the only thing that moved;
otherwise points lead and the armband stays the footnote, which is what
`armbandTail` is for. Reachable without `copy-recommended` too: move the armband
and swap a bench player in, same fifteen, and that is how the test pins it.

### One baseline for "changed?" and "changed by how much?" (2026-09-02)

The follow-up to the above, and the actual root cause under it. `isDirty` and
`comparison` each decided independently what a scenario was being measured
against: the scenario's own SEED for one, the manager's PICKS for the other
(falling back to the seed when the picks are a roster rather than a lineup).

For a scenario opened from the manager's own team those are the same object, so
the split cost nothing and hid for months. For one opened from the
RECOMMENDATION - app.js's `copy-recommended` action, with a real team on file -
they are not. On the sample squad that state reads **2 transfers, +5.8 xP this
gameweek, +8.3 over the horizon**, and the sandbox greeted it with "This is your
team exactly as it stands. Change something and the effect appears here." The
first edit the manager then made reported the whole difference as its own
effect, which is also what let the armband verdict fire over a moved eleven.

Both now resolve through one exported `scenarioBaseline(sc, ctx)`. It builds the
baseline by asking `createScenario` for the manager's own team rather than
re-deriving slots, because a baseline that IS a scenario is guaranteed to be
comparable to one, field for field. It returns a `source` of `picks`, `roster`
or `seed` so a caller can tell which question it is answering. `isDirty` now
takes the sandbox `ctx` rather than a `squadState` it ignored.

`comparison` is behaviourally UNCHANGED by this - it already used the picks. Only
`isDirty` moved, which is why the whole existing suite passed without a single
expectation edit. The horizon side still measures against `baseSquadIds`: picks
always carry the SQUAD correctly, and only the LINEUP can be a roster.

The invariant that pins it, swept across both origins and four edit kinds:
**whatever reads clean must also compare identical.** One-way on purpose -
reordering the bench is an edit that moves no xP, so dirty does not imply a
points difference. Mutation-checked against the old seed-only `isDirty`: both new
tests fail on it.

**And the lesson about the test, which is the durable part.** The first two
regression tests written for this hand-built the one state already known to
break - the kind of test that only ever catches the bug you already found. The
test that would have caught it cold is an INVARIANT SWEEP: enumerate every
armband the eleven allows crossed with every legal bench swap, and hold the
whole space to one rule, "if the verdict leads with the armband, the armband is
the only thing that moved" (plus its converse, so the branch cannot be quietly
disabled). It mentions neither `copy-recommended` nor `xiChanged` nor the
baseline mismatch. Mutation-checked against three broken gates - the original
`!movedSquad && captainChanged`, the branch disabled, and the branch always on -
and it catches all three, naming the offending captain, swap and verdict text.
Prefer this shape wherever a UI picks WHICH of several quantities to lead with:
the enumeration is small, the states are cheap, and the rule is the thing the
feature actually promises.

Both surfaces now name the same quantity, "the captaincy score", so a manager
who reads it in the Why card meets the same words in the sandbox. The
`captain_close` reason was reworded from "on that score" to "on the captaincy
score" for exactly that reason.

**Deliberately not changed:** the objective, and `xiPoints`. Captaincy being a
certainty equivalent rather than an expectation is the documented design
(`captain.js` header, and `tests/captain.test.mjs` has asserted "the captain is
not simply the highest expected scorer" since the module was written).
`xiPoints` stays expected points because the compare strip's "This gameweek"
cell is a true statement about expected points and should remain one; only the
VERDICT changed, and only for the armband. The hero note and the pitch card
still print xP only. If the objection recurs there, the next cheapest step is a
line under the hero fact, not a change to the weights.

### The bench order was decided by player id, and nobody could see it (2026-09-03)

Reported against team 3855835 in GW3 of 2026/27: the recommended bench read
Dubravka (GK) 2.7, then **Calvert-Lewin 3.6, Obi 0.2, Senesi 3.6**. A
fourth-choice forward worth a fifth of a point was second in the auto-sub
order, ahead of a defender worth eighteen times as much.

**It was not a UI sort and not a serialization slip.** The displayed xP is
`projections.get(id, gw).xPoints`, the same field `buildRows` scores on, and
`pitch.js` renders `plan.bench.order` in array order. The order really was the
one the optimizer produced. Reproduced exactly, offline, from the live payload
plus `data/opening-baseline.json` (see the repro note below).

**Root cause.** `orderBench` maximizes expected auto-substitution recovery, and
that quantity is IDENTICALLY ZERO for every bench order when no starter can be
absent: nothing comes on, so nothing is recovered. In this squad every one of
the eleven outfield starters had `pAppear` of exactly 1, so all six
permutations scored 0.0 and the maximum was a plateau. The tie was then broken
by `permLexLower`, which is ascending player id - Calvert-Lewin 346, Obi 441,
Senesi 498. That is the order that shipped. The tie-break was written as a
determinism device (two runs must not disagree) and was never meant to carry a
football decision, but on the opening-baseline path it carries all of them.

**The fix** (`lineup.js`): a lexicographic refinement. The objective is
unchanged and still decides first; orders it rates equal are then compared on
what they would recover IF a starter did miss, by re-running the same exact
model - the same Poisson-binomial walk, the same `simulateSubs`, so formation
legality still decides who may legally come on - with every starter's absence
probability floored at `TIEBREAK_ABSENCE_FLOOR` (0.01, one match in a hundred).
`permLexLower` survives as the final tie-break for genuinely identical players.

**It costs nothing, and getting there took one more step.** The second pass only
runs when the primary pass leaves more than one order standing, which a squad
with real minutes risk never does - but the plateau state is exactly the state
where EVERY candidate eleven ties, and running it per candidate doubled full
plan CPU on the reported payload (501-589 ms to 1065-1174 ms). The tie-break
cannot move `autosubValue`, which is the only thing the eleven is ranked on, so
`optimizeLineup` now passes `resolveTies: false` through the search and resolves
the order ONCE, on the eleven that won. Measured back at 509-552 ms, with
`xPointsGw` bit-identical at 54.65439932876405 across all three variants.

**Nothing the app reports changed.** `autosubValue` is still the primary
maximum, so the eleven (chosen on `score + autosubValue`), `xPointsWithAutosubs`
and every squad-level number are bit-identical. Only which of several
equally-valued orders is returned changed. That is why this is a bug fix and
not a registry experiment.

**Two structural facts learned here, both worth keeping:**

- **A substitute who cannot legally come on is FREE, not costly.**
  `simulateSubs` skips an ineligible bench player without consuming an absence,
  so putting him first never denies the man behind him a slot. The consequence
  is that bench slot 1 always goes to the highest expected-recovery player,
  and formation legality changes the VALUE of an order (and the weights inside
  it) rather than the winner. The old test `a substitute who cannot legally
  come on is ordered behind one who can` asserted the opposite and only passed
  because the ascending-id tie-break happened to agree with it; it now asserts
  what is actually true, that the bench is worth 0.5 x 1.5 rather than
  0.5 x 5.0, which is the real proof the rule is applied.
- **The ordering rule that falls out is points-if-he-plays, not expected
  points.** Because a bench player who does not play is skipped rather than
  wasted, a rarely-playing substitute costs the man behind him almost nothing.
  The measured crossover in `tests/lineup.test.mjs` is exact: a forward who
  appears 9.8% of the time is ordered AHEAD of a certain 3.63 as soon as his
  conditional points clear 3.63, and behind it below. Obi's conditional points
  were 2.07, so last is where he belongs - the model would have said so all
  along if the plateau had not silenced it.

**Reproducing this class of report offline.** `scripts/evidence-probe.mjs`
wiring plus `entry/<id>/event/<currentEvent>/picks` is not enough: `app.js`
rebuilds the game state through `resolveBaseline(first, kept, { shipped })`
when `openingBaselineApplies`, and WITHOUT that step every projection is a bare
position prior (identical `pAppear` for every defender, every midfielder) and
the reported numbers are unrecognisable - Dubravka reads 0.14 rather than 2.7.
Load `data/opening-baseline.json` and rebuild the game state with it before
concluding anything about an opening-weeks report.

### Headline xP was not the expected gameweek score (found and FIXED 2026-09-04)

Three different numbers, and the app shows the first:

| number | formula | includes |
| --- | --- | --- |
| `plan.current.xPointsGw` (the hero card) | `xPointsXi + captainExtra` (+ chip) | eleven + armband |
| `lineup.xPointsWithAutosubs` | `xPoints + autosubValue` | eleven + auto-subs, NO armband |
| the honest expectation | `xPointsXi + captainExtra + autosubValue` | all three |

`chips.js` `squadTrajectory` sets `xPoints = xPointsXi + captainExtra` and
`lineup.js` documents the omission on purpose: the bench does not appear in the
reported number because the hero card does not pay a manager for points his
bench might recover.

**That is defensible only while `autosubValue` is near zero, and today it is
EXACTLY zero** for a squad whose starters are all pinned at `pAppear` 1. So the
omission is currently invisible - and any correction to `pAppear` makes the
headline move the WRONG WAY. On team 3855835 at GW3 under the (rejected)
estimator arm D:

| | shipped | arm D |
| --- | ---: | ---: |
| XI xP | 49.699 | 46.592 |
| autosubValue | 0.000 | 3.649 |
| captain extra | 4.955 | 4.641 |
| **headline xPointsGw** | **54.654** | **51.233** |
| eleven + armband + auto-subs | 54.654 | **54.882** |

The headline falls 3.4 while the honest expectation RISES. A manager reading the
hero card would conclude a better-calibrated model had made his team worse.

**Two terms were missing, not one.** Vice succession is the second, and it was
the more embarrassing: `captain.js` has computed `xPointsCaptaincy` - the
captain's points when he plays and the VICE'S when he does not, with a
club-correlation factor - since it was written, `tests/captain.test.mjs` has
pinned it since then, and `transfers.js:363` already scored its candidates on
`lineup.xPoints + lineup.autosubValue + captaincy.xPointsCaptaincy`. The
reported total was the only place that used the captain's raw xP instead. So
the canonical formula was already the intended contract; one construction site
had drifted.

**FIXED.** `planner.js` `gameweekPoints()` is now the single definition, called
from both construction sites (`scoreCandidate` and the draft path), and the plan
carries the named components `xPointsXi` / `xPointsAutosubs` /
`xPointsCaptaincy` / `xPointsBenchPaid`. Chip semantics follow `scoreGameweek`
in backtest.js, which is the authority because it scores real gameweeks from
real minutes: Bench Boost pays the bench INSTEAD of auto-substitutions (FPL
makes no substitution when all fifteen score), Triple Captain pays two extra
armband copies, and wildcard and free hit change the squad rather than the
scoring.

**The objective was deliberately NOT changed.** `xPointsHorizon` and `objective`
are still built from `trajectory.total`, which is the sum of
`xPointsXi + captainExtra` and contains neither term; that is documented in
lineup.js and `optimizer-consistency.test.mjs` asserts `squadObjective` is
bit-identical to it. Proof the fix is reporting-only: replaying 2024-25 gw1-13
before and after scores **884 points both times**, with identical captaincy
value, transfers and hits, and only the reported `projection bias` moving
(-19.4 to -19.0 points per gameweek, i.e. less under-projection). Whether the
planner should also OPTIMIZE the canonical number is a model change and needs
the registry.

On live data today the correction is a no-op: both omitted terms are exactly
zero under the `pAppear` pin, so team 3855835 still reads 54.654. Pinned by
`tests/gameweek-points.test.mjs` (cases A-H). See registry entries 23 and 24.

### The triple captain undervaluation is real and provably inert (2026-09-04, re-measured 2026-09-17)

**Re-measured by entry 30 with the gate that hid it gone.** The margin is now
1.0 and compared within the chip's window, so the correction is no longer
inert, and on the calibration instrument it realizes +0.34 extra armband points
a window under analytic-2 and -0.14 under analytic-1, with 6 bad windows where
there were none. Still not adopted. What follows is the 2026-09-04 account.

`evaluateTripleCaptain` values the chip at `now.captainExtra`, the captain's own
xP. FPL passes a TRIPLED armband to the vice exactly as it passes a doubled one
(`scoreGameweek` applies the vice rule before the multiplier), so the chip's
marginal value is one more copy of `xPointsCaptaincy`. Measured, REJECTED as
inert, registry entry 25.

**The numbers.** Over 129 replay gameweeks where the chip was available,
`valueNow` differs in 50 (38.8%), by +0.16 on average, largest single uplift
1.78. The recommendation flips in **0** of them, because the bar is
`valueNow - bestValue >= TRIPLE_CAPTAIN_MARGIN` and that margin was **2.5** - an
order of magnitude larger than the correction. `chipCandidates()` then refuses
to score any chip its evaluator did not recommend, so the corrected `chipBonus`
never reaches a played chip either. Two gates in series, both closed. Replays
with chips ON: +0 on all 72 trajectories, both instruments.

**Two traps recorded for whoever picks this up.**

- **The deciding instrument cannot see chips at all.** `INSTRUMENTS.paired` and
  `INSTRUMENTS.windows` both set `chips: false`. A chip experiment on the
  default instrument returns a clean, meaningless zero. Override `chips: true`
  in the config, as entry 25's two configs do.
- **The two sides of the comparison are not the same quantity.** `valueNow` is
  the CHOSEN captain's expectation; `bestValue` is a max over the whole squad of
  `estimateXp` for a future week, with no captain choice and no vice term. The
  2.5 margin exists partly to compensate for that optimism. Correcting only the
  now side tilts the comparison toward playing the chip early; it did not matter
  here because nothing crossed the bar, but any arm that also touches the margin
  must fix both sides together.

## Minutes and projections

- **pStart's target is the NEXT FIXTURE, not a season rate.** Validating
  against next-season full-season start rate understates it badly: 90%+
  starters average ~76% of the following SEASON but start **88.2% / 82.9%** of
  the following GW1s (the two clean transitions). The pre-season model's 85.2%
  for a nailed starter is correct against the right target. Do not re-litigate
  it with the wrong one.
- **THE SEASON-STATISTICS ROLLOVER IS A GUARDED SEAM** (found 2026-08-14, fixed
  2026-08-15). A start rate is `starts / matches`: the numerator is a season
  total on `bootstrap-static.elements`, the denominator is the count of finished
  fixtures, and FPL rolls the two over at DIFFERENT moments. Around the first
  gameweek they therefore describe different seasons, and reading them together
  is silently wrong in both directions:

  | payload state | fixtures finished | what it used to produce |
  | --- | --- | --- |
  | last season's totals | 0 | correct: pStart median 0.53 |
  | last season's totals | 1 | pStart median **1.000**, 73% of the pool pinned |
  | totals cleared | 0 | xP median halved, a **20-point** gameweek, a **goalkeeper captain** |

  Neither failure is visible from legality: 1.000 is a legal probability and a
  collapsed projection is a finite number, so the whole suite stayed green
  through both.

  **`seasonEvidence()` in `minutes.js` now classifies the payload** from an
  arithmetic fact about the sport rather than from a date or a gameweek number:
  a player cannot have started more matches than his club has played. It returns
  `previous-season` (measure over `rules.totalEvents`), `current-season`
  (measure over matches played) or `none`, and `teamMatchesPlayed` is that
  classification rather than a fixture count read in isolation. A payload with
  no evidence at all reaches the UI through `dataStatus.evidence` and the plan
  is **withheld** rather than presented, for the same reason a plan built on
  stale injury news is. `scripts/evidence-probe.mjs` prints the classification
  and the two quantities that show whether it landed, against the live proxy or
  a captured payload.

  The regression invariants, in `tests/season-rollover.test.mjs`, are about
  MEANING rather than legality: start rates must VARY (a pinned pool is legal
  and wrong), a legal eleven must project 30-100 points, and the captain must
  not be a goalkeeper, which is what a collapse to appearance points produces.

  **What remains genuinely unobservable** is FPL's own timing: when it clears
  the element totals relative to the first finished fixture. That does not need
  observing, because both orderings are handled and neither needs a code change;
  `GW1-RUNBOOK.md` records which way it actually went.
- **`pAppear` pinned at exactly 1 until 2026-09-16, and the replacement also
  ended the opposite defect.** The old `subOnRate` was the inferred share of
  non-starts a player came on in, with no shrinkage: an ever-present with a
  full previous season overlaid read 1.0 (eleven of eleven outfield starters for
  team 3855835 in GW3), and once the baseline retired the same player had ZERO
  non-starts, so his rate was 0 and `pAppear` equalled `pStart` while a squad
  player with cameos read above him. Three fixes aimed at the pin were measured
  as points changes and rejected (entries 23, 24, 28). The bench model that
  replaced it (entry 29) was fitted on appearance outcomes as part of the
  calibration repair: substitute appearances inferred at 18.18 minutes a spell,
  shrunk at 40 opportunities toward a position by start-probability table.
  Appearance log loss fell from 0.4457 to 0.3413 at GW4-8, and no probability
  pins at either end. The residual flaw entry 24 named survives in a weaker
  form: appearances are still INFERRED from minutes (B.Fernandes plays 87.7 a
  start against a league 82.3, and the surplus still reads as a little bench
  time), because production has no appearance count to read.
- **Whoever builds the numerator owns the denominator.** A start rate is starts
  over MATCHES. The replay broke this until 2026-08-12 by seeding half of last
  season into the numerator and none into the denominator (**pStart 1.000 at
  the median AND the 90th percentile of the owned pool through gameweek 10**;
  see `experiments/replay-evidence.md`), and production broke it in the
  opposite direction the day the overlay added a season of totals to players
  the baseline knew and nothing to the ones it did not (see "The players the
  baseline has never heard of"). Since 2026-09-16 neither can happen by
  construction: the previous season is a separate prior (`player.prior`), this
  season's totals are read over this season's club matches, and the two meet
  only inside the models, at a measured weight. `evidenceMatches` survives only
  in the replay's legacy `seeded` regime. On a live payload FPL's numerator
  includes a match IN PLAY (starts are credited at kickoff), so the count a
  player is read over is the matches his own club has KICKED OFF; see "One
  live match read the whole league as last season".
- **The start prior's weight is now measured per stage of the season** (entry
  29): `K = 0.5 + 0.15m` for a returning player, `0.75 + 0.05m` for one with no
  previous season. The fixed `START_RATE_SHRINK_MATCHES = 6` it replaced served
  both cross-season and within-season evidence and pulled toward the wrong
  population (see the next bullet).
- **The engine UNDER-projects, by 4 to 15 points a gameweek depending on the
  season** (`projectionBiasExAutosubs` reads -14.6 / -3.9 / -8.2 at the shipped
  horizon; the raw `projectionBias` is 3 to 4 worse because it charges the model
  for auto-substitution recoveries its headline number deliberately does not
  claim). The old near-zero bias was two errors cancelling: pStart pinned at 1
  inflated every projection and the mechanism below deflates it.

  **Where the bias lives depends on which population you ask, and the two
  answers are different.** Measured over 9,727 projected player-gameweeks of
  2024-25, leakage-free:

  | quantity | predicted | observed |
  | --- | ---: | ---: |
  | points per 90, among players who actually started | 3.825 | 3.823 |
  | pStart | 0.532 | 0.565 |
  | xMins | 48.5 | 50.5 |
  | xPoints | 2.054 | 2.209 |
  | top 11 by projection, per gameweek | 52.2 | 57.5 |

  **POOLED over the whole projected pool**, the points-per-90 model is
  calibrated to three decimals and the aggregate bias is minutes: pStart is 3
  to 5 points of probability low in every decile from the second up.

  **In the TOP PROJECTION DECILE**, which is where transfers, captains and
  premium holds are decided, the opposite: expected minutes are within 1%
  (75.9 predicted against 76.8) and POINTS are 7.6% low (4.178 against 4.494).
  A pooled per-90 that averages to zero across a gradient (over-projecting the
  bottom decile, under-projecting the top) is exactly what hides this. Do not
  quote the pooled 3.825-vs-3.823 as proof the rate model is fine for the
  players that matter; it is proof only in aggregate.

  **The mechanism is the shrinkage TARGET, not the shrinkage.** `baseStart` is
  pulled toward the position's league-wide start rate, measured over every
  player with a minute to his name. The pool the planner actually projects is
  the 260 most-owned, whose true start rate is well above that average, so the
  pull is downward for essentially every player it evaluates and never
  disappears: the weight caps out around 0.86, leaving 14% on a target that is
  0.17 too low, which is the -0.033 observed. Removing shrinkage fixes the bias
  (-0.004) and wrecks everything else (log loss 0.64 against 0.55), so the
  answer is a better target rather than less shrinkage. Conditioning the target
  on ownership quartile within position, which is public pre-deadline
  information the pool is already selected on, removes most of it: bias -0.033
  to -0.008 in 2024-25 and -0.019 to +0.003 in 2023-24, with Brier and log loss
  improving in all three seasons and 2022-23 overcorrecting to +0.025.

  The obvious objection is that conditioning on ownership must help when the
  pool is SELECTED on ownership, so it was also scored over every player with
  history rather than the pool. It still wins there (Brier 0.1566 to 0.1542, log
  loss 0.4780 to 0.4696, ECE 0.0338 to 0.0240), and the flat prior's bias there
  is +0.023, the opposite sign from its -0.033 on the pool. A target that is too
  high for fringe players and too low for owned ones is an unconditional target,
  not a wrong one, which is what makes conditioning the fix rather than a tweak.

  **The obvious fix was built, measured and REJECTED** (registry entry 10), and
  the way it failed is the useful part. Conditioning the target on ownership
  quartile is worth +2.9 points a window, t 0.37, seven wins to eight, with one
  season 4-11 against. The argument for it was that under-projection makes the
  engine too timid at its ABSOLUTE thresholds (a hit must beat 4 points, a
  wildcard 12), so correcting it should buy more hits. Hits went DOWN, 6 to 2,
  and projection bias closed by 0.8 points of the 8 it was supposed to close.

  **A shrinkage target only matters in proportion to `1 - w`**, and entry 10
  argued that `w` is large exactly for the players who make the eleven, because
  an established starter carries 19 to 38 matches of evidence. **That was true
  of the replay and false of production** (corrected 2026-09-16): the replay
  seeded half of last season into every player all year, while production
  retired the baseline at three club matches, so from GW4 an established
  starter carried three matches against a six-match pull and felt the prior
  more than anyone. It is the largest single cause of the compression found on
  2026-09-16 (the section at the top of this file). The replay now runs
  production's regime, so a measurement of this kind can no longer describe a
  model the app does not run.

  **So the open question is relocated, not answered.** The top decile of
  projections is 7.6% low on POINTS while its expected minutes are within 1%
  (4.178 projected on 75.9 minutes against 4.494 on 76.8). Whatever is missing at
  the top of the market is not minutes. The next hypothesis is the per-90 RATE
  shrinkage: an elite player's rate is pulled toward his position's by the same
  empirical-Bayes k, and while a midfielder's expected goals uses a weak k of 3.7
  nineties, bonus uses 19 to 24. Look there before looking at minutes again.
- **Zero-minutes players used to get pStart up to 0.78 from PRICE alone**, and
  unshrunk per-90 rates gave a 2-minute cameo 19.9 projected points. The two
  defects masked each other (each fix alone measured as a wash; together +78
  on the nine windows). Shipped: empirical-Bayes shrinkage (k derived from
  between/within variance, never tuned on seasons) plus
  `NO_HISTORY_PRIOR_MATCHES`. Zero-minutes calibration went from a 2.49x
  overshoot to 0.84x. GW1 is untouched by construction (decay weight is
  exactly 1 with no match played). Since 2026-09-16 (entry 29) the no-history
  start prior is `mu = 0.08 + 0.52 * price percentile` capped at 0.60, worth
  `K = 0.75 + 0.05m` matches, so a signing who starts every match overtakes it
  within a few gameweeks (4 from 4 reads above 0.8).
- **The 2022-23 archive has NO `starts` column for gameweeks 1 to 15**, and a
  correct one from 16. Not "partly populated": exactly zero, because FPL added
  the field mid-season. Summed per season, `starts` is 8,360 in 2023-24,
  2024-25 and 2025-26 (11 x 2 x 380, exactly) against 5,368 in 2022-23. Left
  alone it inverts the model: no starts means no starters, every minute is read
  as a substitute minute, and the whole division comes out at pStart 0 with
  pAppear near 1. `reconstructStarts` in `backtest.js` fills the gap with the
  eleven highest-minute players per club per fixture, which is 98.66% and 98.64%
  row-accurate against the two seasons that carry the truth and exact on the
  count. It runs only where a gameweek has minutes and no starts at all, so real
  data is never overwritten.
- **2022-23 has no gameweek 7 at all.** The round was postponed after the death
  of Queen Elizabeth II and the fixtures were rescheduled, so the archive has no
  rows and the replay scores it as a blank for all twenty clubs. That is
  correct, not a data defect. It also means that season has 37 scoring
  gameweeks, which is why its totals sit below the other two.
- **2025-26 is a replayable season** (registry entry 15): complete, exact
  points reconstruction including defensive contribution, 534/534 returning
  players on `code`, rules pinned in `historicalRules` (two chips of each per
  half, GW19/GW20 boundary) so a future fixture refresh cannot silently change
  its replay. Its ten byte-duplicate archive rows are dropped at load by
  `buildDataset` (a player plays a fixture once; double gameweeks have distinct
  fixture ids and survive). Its like-for-like projection bias, +2.1 a gameweek,
  is the best-calibrated of the four seasons.
- Historical data: xG/xA/`starts` do NOT exist before 2022-23 (hard floor),
  and **within 2022-23 they exist only from gameweek 16**: the payload change
  that added `starts` mid-season added the expected_* columns in the same
  release, so gameweeks 1-15 carry zeros for all of them. Starts are
  reconstructed (a club fields eleven); xG cannot be, so those minutes are
  excluded from the xG/xA DENOMINATOR instead (`xMinutes` on the accumulator,
  `xNineties` as the rates' own evidence weight in `shrinkRates`). Before that
  fix the replay read Haaland's mid-2022-23 xG/90 as 0.369 against a
  covered-minutes truth of 0.723, and 2022-23's totals seeded 2023-24's replay
  with the same understatement. Worth +387 on the deciding instrument
  (+231 / +156 / +0 by season; 2024-25 is bit-identical, which is the control).
  Predictive returns saturate at ~2 seasons; 2022-23 survives only under
  recency decay (weight 0.016). Do not download older seasons.
- Archive duplicates are DOUBLE GAMEWEEKS (distinct fixture ids, preserve)
  except 10 byte-identical rows in 2025-26 GW1-8 (0.011%, dropped at ingestion
  by `dedupeRows`, which must keep the DGW pairs).
- **Defensive-contribution columns exist from 2025-26 and only from 2025-26**
  (`clearances_blocks_interceptions`, `recoveries`, `tackles`,
  `defensive_contribution`). The replay hardcoded them to zero with a comment
  saying the archive did not carry them, which was true when written and stopped
  being true when the season turned over. Fixed 2026-08-12: they are parsed,
  accumulated and published with a per-90, and a season without the columns
  reports zero exactly as before (the three seasons in use replay bit-identical,
  2209 / 2208 / 2453). It matters for anyone adding 2025-26 as a fourth season:
  its actual points INCLUDE defensive contribution on about one played row in
  eight, so projecting zero would under-project the archetype the rule exists to
  reward.
- **`scripts/validate-history.mjs` checks the archive against facts from outside
  it** and would have caught both 2026-08-12 defects in seconds: a season
  contains 11 x 2 x 380 starts, a row's points rebuild from its own components
  under the scoring table, `players_raw.csv` must exist for `code` joins, and
  duplicates are classified as double gameweeks or as real duplicates. Run it
  after `fetch-history.mjs` and when a season rolls over. It is a script rather
  than a test because the archive is gitignored and machine-local.
- **The scoring table in `tests/fixtures/bootstrap.json` is correct for every
  season in use.** Rebuilding each played row's `total_points` from its own
  components matches at **100.00%** on 2022-23, 2023-24, 2024-25 and 2025-26
  (11,345 / 11,384 / 11,566 / 11,498 rows). That also verifies the two
  thresholds `rules.js` hardcodes, DEF 10 and MID/FWD 12, against 11,498 real
  defensive-contribution awards, and the saves-per-point and goals-conceded
  divisors. A projected-versus-actual gap is therefore never the scoring table.
- The AM (assistant manager) rows in 2024-25 poisoned training: 322 rows, zero
  minutes, points from `mng_*` columns no other season has. They, not model
  weakness, made v1's points model "lose" to its baseline. Non-footballers are
  excluded and season-specific columns are schema-guarded
  (`SEASON_SPECIFIC_COLUMNS` in `scripts/train-model.mjs`).

## Shared infrastructure, discovered during this app's build

- **Gitignored build output is a blind spot of diff review, and it bit this
  app** (2026-08-12). Rising Shows and Gym Tracker generate ~35,000 static
  pages at Netlify DEPLOY time (`npm run build:site` in netlify.toml), each
  carrying a cross-app footer. The footer templates were correctly updated for
  this app, but (a) the machine-local generated pages stayed stale until
  regenerated, (b) the templates hand-duplicated the app list in TWO files
  with a "keep in sync" comment, and (c) no test read them - so the owner
  found a live page advertising an app inventory without this app on it after
  three "production-ready" audits had passed. The audits failed because they
  verified the DIFF and the tested surfaces, never a rendered SIBLING page,
  and generated output is invisible to `git diff` by construction. Fixed by
  `assets/apps-manifest.json` as THE canonical app list, both generators
  rendering from it, and registry-to-render invariants in
  `sync-system/tests/app-naming-consistency.test.mjs` (manifest == apps/
  directories == tested surfaces == generated footers). Adding the NEXT app
  fails tests until the manifest is updated, and the manifest update flows to
  every generated page at the next deploy.


- **A dynamic `import()` one directory level short shipped a production 404,
  and every test passed** (2026-08-17). `js/ui/settings.js` reached the sync
  layer through `import('../../../sync-system/storage-sync-robust.js')`. That
  file sits at `apps/fpl-planner/js/ui/`, so three levels up is `/apps/` and
  the browser requested `/apps/sync-system/storage-sync-robust.js` - a 404. The
  canonical module is at the REPO ROOT (`/sync-system/`), which needs four.
  Two things made it survive from the app's first commit to production:
  (a) a **dynamic** import is not fetched at page load, so the app booted
  perfectly and the break was reachable only through Settings -> "Delete all
  FPL Planner data", and (b) the unit-test resolution hook
  (`tests/helpers/sync-module-hook.mjs`) matched the specifier with
  `endsWith('sync-system/storage-sync-robust.js')`, which is true at ANY depth,
  so the stub answered a path the browser could never load. The user-visible
  symptom was honest but misleading: the deletion UI correctly reported that
  the account copy could not be deleted, naming the import failure as the
  reason. Fixed by the fourth `../`; the hook now resolves the specifier
  against `parentURL` and refuses to substitute the stub for a path that does
  not exist on disk, and `tests/static/module-imports.test.mjs` asserts that
  every relative module specifier in shipped JS resolves to a real, git-tracked
  file. Rule: **HTML `src` and JS `import` live at different depths in the same
  app** - `index.html` uses `../../sync-system/`, anything under `js/ui/` needs
  `../../../../sync-system/`. Gym Tracker's equivalent call in
  `apps/gym-tracker/js/views/settings-view.js` had it right and is the reference.
- `assets/css/main.css` paints `button { color:#555 !important }`, a red
  `button:hover` AND a red `input[type=text]:focus` box-shadow. Every
  interactive element needs counter-pins verified by computed style, never by
  eye. `--text-faint` here is `#77869a` because anything darker fails WCAG AA
  on its five surfaces; the lightest surface is the binding one. EVERY NEW
  BUTTON CLASS inherits the generic `--text` pin; a button that should read
  quieter (table sort headers) needs its own explicit pin in the counter-pin
  section or it silently renders full-brightness.
- **main.css also uppercases headings site-wide.** The app's `h1-h4` reset
  (`text-transform: none` on the root wrapper) is what keeps "FPL Planner" and
  every card heading in the case it was written in; before 2026-08-12 the
  landing rendered fully uppercase without anyone noticing, because nobody had
  written a heading whose case mattered. Labels that ARE uppercase (card
  heads, stat keys) set text-transform themselves.
- **Site chrome z-index registry** (from main.css): header 10001, sync modals
  10002-10003. An app-level modal (the player drawer) must sit ABOVE 10003 or
  its top edge renders underneath the fixed header; the drawer overlay uses
  10010. First attempt used 1200 and the drawer title was invisible on every
  viewport, found only by screenshot.
- **In-app sticky bars must be near-opaque.** `backdrop-filter` is skipped by
  headless Chromium (and some engines), so a translucent sticky topbar lets
  content bleed through the bar exactly where screenshots are taken. The
  topbar uses a 97%-opaque background with blur as progressive enhancement.
  On phones the identity+stats+tabs block is too tall to pin, so it goes
  `position: static` under 640px.
- **Modal overlays lock the page through `ui/scroll-lock.js`**, never their own
  way. A `position: fixed` overlay does NOT stop the document behind it from
  scrolling; the shipped drawer scrolled the background until the fixed-body
  lock landed (pin body at `-scrollY`, compensate the vanished scrollbar with
  body padding, restore inline styles + `scrollTo` on release; reference-
  counted so re-entrant opens cannot unlock early). Two adjacent traps found
  while verifying: `focus()` on close scrolls the trigger into view and undoes
  the restored offset (always `focus({ preventScroll: true })` around a lock),
  and Space on a focused close button ACTIVATES it - a probe that "tests
  keyboard scrolling" by pressing Space on a button is testing button
  activation. In-page popup lists (combobox, pre-season search results) are
  not modals: they keep the page scrollable but carry
  `overscroll-behavior: contain` so their boundary never chains a fling into
  the page.
- **The favicon is owner-supplied art; the apps-hub card is not** (art
  supplied 2026-08-12, card revised 2026-09-07). The shield-and-ball at
  `images/fpl-planner-icon.png` is the favicon, chosen because it stays
  legible at 16px. The tactics-board at `images/fpl-planner-logo.png` was the
  apps.html card mark until 2026-09-07, when the owner asked for the card to
  match the other seven: a 5rem image tile read as bigger and heavier next to
  seven thin blue glyphs. Every card now uses a Font Awesome glyph in
  `brand-color-primary`; FPL Planner's is `fa-list-ol` (the owner's pick), the
  numbered list standing for the ranked starting XI and bench order. The
  per-card `.app-logo` CSS override in apps.html went with the image. Two
  glyphs were tried and dropped on the way: `fa-clipboard`, which in FA 4.7 is
  aliased to `fa-paste` and renders as two overlapping pages, so it reads as
  copy/paste rather than planning, and `fa-calendar-check-o`. The PNG is kept
  but unreferenced. Both images were cropped from larger uploads to rounded
  tiles with transparent corners and palette-quantized (11 KB / 3 KB); the
  originals are deleted, so reviving the logo means re-cropping new art, not
  tweaking a source file.
- **The apps-hub preview is generated, not art: do not hand-edit it.**
  `images/app-previews/fpl-planner.webp` comes from
  `tests/app-previews/build-previews.mjs`, which loads `?demo=1`, hides the
  `.fpl-sample-banner` (demo-mode scaffolding, not product), and clips a 16:9
  window centred on `.fpl-hero`. The banner has to go or the top third of the
  thumbnail is a disclaimer; the DATA is still the sample dataset either way,
  which is what the sample-data-only rule in the root README is about. The
  clip is anchored to `.fpl-hero` rather than to coordinates, so if that class
  is renamed the script throws instead of silently shipping a crop of the
  wrong thing. Before 2026-09-07 this preview was a hand-captured whole-page
  screenshot that included the site nav and rendered every label unreadably
  small; the hub's own framing cannot rescue a capture like that, because
  reaching legibility needs roughly a 3x upscale of a 720px file.
- **Emphasized sentences are multiple inline nodes, and flex containers wedge
  them apart.** `parts.js emphasize()` splits an engine sentence into text
  fragments and `<strong>` spans; any list item styled `display: flex` with
  `gap` then inserts that gap between EVERY fragment ("Gameweek 13 ." with a
  space before the period). Containers that hold emphasized prose use block
  flow with an absolutely positioned bullet, never flex-with-gap. Bit the
  "why not" evidence bullets on 2026-08-12, visible only in a rendered
  screenshot.
- **UI charts are hand-rolled HTML/SVG** (`ui/charts.js`): single accent hue,
  thin marks, hairline solid grid, hover/focus tooltips, and every charted
  value also printed as text nearby (the history table, the future card's
  per-GW columns, the drawer's per-GW rows), so no number is tooltip-gated.
  SVG lines use `preserveAspectRatio="none"` + `vector-effect:
  non-scaling-stroke`, with dots and labels as HTML overlays so nothing
  distorts when the container resizes.
- Shared-UI scoping is enforced by
  `sync-system/tests/shared-ui-consistency.test.mjs`: app styles on the ROOT
  WRAPPER div, page tokens on the body class, never style shared chrome.
  `fpl-planner` must stay OUT of `LEGACY_BODY_SCOPED`.
- **Account deletion ordering is a safety property** (site-level, in
  `sync-system/app-sync-init.js`): reauthenticate FIRST (fail closed), STOP
  SYNC before deleting (an attached onSnapshot reads a vanishing doc as "cloud
  empty" and re-uploads local data, undoing the delete), then data, local,
  credential LAST. Namespaces come from `getSyncNamespaces()` (derived from
  `APP_SYNC_CONFIG`, never a second list). Two stores live OUTSIDE
  `users/{uid}` and are handled explicitly: the root user doc (Arena trivia
  fields) and the MapTap network identity. Firestore rules forbid the owner
  deleting Arena leaderboard/H2H/daily/chat rows; `privacy.html` says so and
  must keep saying so.
- **`privacy.html` is BINDING for this app**: exactly one analytics event
  (plan calculated: duration + model version; never the team id, squad or
  transfers), the browser never contacts FPL directly, the proxy keys no
  per-browser identifier, and the two deletion controls do exactly what the
  page says. Code changes touching any of those must update the page in the
  same change, and vice versa. Netlify log retention: only the function-logs
  figure is documented upstream (at least 24h, 7 days on some paid plans); no
  figure exists for general access logs, so none is claimed.
- `netlify dev` listens on TWO ports; only the Netlify port (8888, pinned in
  netlify.toml) routes functions. The internal static port (commonly 3999)
  404s every function call, then the direct fallback dies on CORS. The app
  names this failure (`ProxyUnavailableError` in `js/data/api.js`), with a
  regression test that an unknown team id still reads as not-found rather than
  being swallowed by it.
- Headless verification: the plan computes in a Web Worker, so
  `screenshot.sh`'s virtual-time budget expires on the loading screen; use
  `tests/browser/cdp.mjs` with `node --experimental-websocket` and poll for 15
  `.fpl-pp-meta` cards. Fresh repo-relative `--user-data-dir` per run or you
  will screenshot cached CSS (bit us: a contrast fix "did not work" until the
  profile was deleted). Concurrent CDP runs collide on port 9222.
- **Testing PRODUCTION is a different exercise from testing the app**, and three
  traps cost a full run each on 2026-08-15:
  - *Seed nothing.* The E2E suites seed `fplPlannerTeamId` and intercept the
    proxy. A real visitor gets neither, lands on the `#fpl-team-id` onboarding
    form, and a driver that clears storage and waits for a pitch waits forever.
    Type a Team ID and submit `#fpl-onboard-go`. Team `1234567`, the ID used as
    the field's own placeholder, is a real entry.
  - *A deploy preview cannot read FPL data at all.* `originAllowed()` admits
    shevato.com and local dev only, so the proxy 403s the
    `deploy-preview-N--shevato.netlify.app` origin and the app correctly refuses
    to plan. Useful as a free test of the failure UI, useless for testing
    anything behind it: the sandbox can only be exercised on production.
  - *Overlap is not coverage.* Asserting that the action bar's rectangle does
    not intersect the shared back-to-top FAB FAILS while every control is
    perfectly clickable, because the bar's container legitimately extends under
    a control that floats above it. The question is whether any BUTTON is
    covered, which only `document.elementsFromPoint(cx, cy)` at each button's
    own centre can answer. On production, 0 of 6 are.
  - Related sequencing trap: an open combobox swallows the next click, so a
    step that "fails" may simply have been aimed at a picker left open by the
    step before it. Dismiss deliberately and re-query between actions.
- The API-Football key lives in NETLIFY PROJECT ENV as `APIFOOTBALL_KEY`
  (`netlify env:get`), NOT in the repo `.env`. Free tier, 100 requests/day,
  active to 2027. EPL injuries come one season per request with NO pagination,
  so the whole 3-season backfill costs 3 requests.

### The page had the sync banner but not the script that drives it (fixed 2026-09-13)

`index.html` shipped `#sync-banner` and `assets/css/sync-status.css`, and an HTML
comment saying the banner is "Managed by assets/js/sync-status.js", but never
loaded that script (audit S-1). Nothing threw and every test was green, so the
page simply showed no offline, failed-write, sync-start or conflict banner, ever.
Signed-in FPL writes that were rejected read as silence.

The fix is one classic `<script>` tag before `firebase-config.js`, the position
Trip Planner uses. The widget needs nothing else from the page: it mounts on
`DOMContentLoaded` against `#sync-banner` (and any `[data-sync-status-slot]`,
of which this page has none), reads `window.gymGetGlobalSyncStatus` from
`storage-sync-robust.js` and `window.firebaseAuth` defensively, and guards double
mounting with `window.__syncStatusMounted` both at the top of its IIFE and in
`mount()`. Lesson: a markup contract ("managed by X") is not evidence that X is
loaded; grep the script list.

## Operational state (release state verified 2026-08-21; hardening shipped 2026-08-22)

- **The GW1 live-season hardening shipped.** It was written on
  `fix/fpl-live-gameweek-state` after the 2026-08-21 incident and merged and
  deployed as PR #429 on 2026-08-22 (timeline under "The shipped opening-season
  baseline"). Until then a payload FPL cleared mid-season poisoned projections
  in production. The GW1 pre-season work, the sandbox and the two pre-season
  encodings had already shipped and were verified byte-for-byte against the
  served files on 2026-08-21 (60 of 60 identical), and the 2026-09-12 site-wide
  audit found the served app files identical to master.
- **Earlier release state, still true of what shipped: SHIPPED.** The GW1 hardening, the team sandbox (PR #380,
  `2bd2bd2`, deployed 2026-08-15) and the sandbox interaction rework (PR #399,
  merged as `91d5e23`) are all on production. The current production build is
  Netlify deploy `6a8200c6d0a44e0008bfd662`, published from `master` at
  2026-08-16 18:27 UTC.

  Verified the only way that means anything, by hashing what the server
  actually returns against the merged tree. The #380 verification matched 17
  of 17 files; after #399 the four files that round touched were re-verified
  on production (`js/ui/sandbox.js`, `js/app.js`, `css/styles.css`,
  `js/ui/scenario.js`, all md5-identical to `origin/master`) and the live
  site then passed a 40/40 behavioural check of the reworked scenario
  workflow at 1280 and 390 (zero app-caused scroll, card DOM preserved on
  selection, dock and picker pinned in-viewport, stale planner answers
  discarded, no console errors).

  Everything this file says about the rollover guard, the deadline transition,
  the transfer overlay, the cache behaviour and the sandbox interaction
  architecture is now true of what users are running. Rollback point, if the
  opening gameweek exposes something the suites missed: deploy
  `6a816a845083eb000852c084` (commit `5b97e9a`, the last production build
  before the interaction rework), restored with
  `netlify api restoreSiteDeploy --data '{"site_id":"fe5f021f-f41b-4b5a-b553-a03729fe4f6d","deploy_id":"6a816a845083eb000852c084"}'`.
  That build still contains all of the GW1 hardening; rolling back further,
  to before PR #380 (`6a7ec55690fee400083c64b1`, commit `5666094`), would
  also surrender the rollover guard and the sandbox itself.

  **Verify before trusting any audit of this app**, because a finding is only
  about what users hit if the bytes match:

  ```sh
  for f in js/app.js js/engine/minutes.js js/engine/squad.js js/data/api.js; do
    printf '%s  branch=%s master=%s prod=%s\n' "$f" \
      "$(md5sum apps/fpl-planner/$f | cut -c1-8)" \
      "$(git show master:apps/fpl-planner/$f | md5sum | cut -c1-8)" \
      "$(curl -s https://shevato.com/apps/fpl-planner/$f | md5sum | cut -c1-8)"
  done
  ```

  (No commit counts here on purpose; `git log --oneline origin/master..` is the
  truth.)
- **Production is serverless/static; nothing must stay running.** The app is a
  static browser bundle; planning runs in a Web Worker; live reads go through
  the Netlify function proxy with Blob caching. The trained artifact is loaded
  and deliberately not consumed (`engineConsumes: []`), the status panel says
  so (`dashboard.js`), and the analytic engine (`planner-1+analytic-2` since the 2026-09-16
  calibration repair) is what produces every plan.
- **Season-start transition is data-driven, no manual switch:**
  `seasonStarted = events.some(isCurrent || isPrevious || finished)` off the
  live bootstrap; pre-season routes to the draft builder with the full budget,
  and the in-season import path activates by itself when GW1 goes live.
- **Nothing durable is collected by this repo, and nothing needs to be.** All
  FPL reads are on-demand; caches (Netlify Blobs, browser memory,
  localStorage) are temporary by design. Historical evidence comes from the
  vaastav/Fantasy-Premier-League archive, which preserves the per-gameweek
  deadline-relevant columns (value, selected, xG/xA, starts, defcon) and
  **is already tracking 2026-27** (players_raw.csv live as of 2026-08-12).
  Availability records remain retrospectively fetchable per season from
  API-Football (key active to 2027). No collector was built, on purpose: the
  only ephemeral quantities (live chance_of_playing at deadlines) feed a
  signal this project measured and REJECTED.
- **Wake-up triggers, in order of likelihood:** (1) GW1 of 2026-27 goes live
  on 2026-08-21 17:30Z: validate the real import path once (squad, transfer
  history, selling prices, live defcon) - a production-validation trigger, not
  a tuning licence. Four facts about FPL cannot be observed before then and
  each decides a live behaviour: WHEN the element statistics roll over relative
  to the first finished fixture (decides which half of the rollover seam
  fires), whether `picks` is served immediately after the deadline and whether
  its `entry_history` carries `bank`/`value` for a current unscored gameweek
  (if not, the planner believes every manager is broke), whether
  `entry_history.value` tracks daily price moves (decides whether the
  `value_mismatch` warning is a constant false alarm), and what upstream
  actually returns while the game is updating. **All four are now answered**
  (Facts 1, 2 and 4 on 2026-08-21, Fact 3 on 2026-08-28: it does not track
  them; that it counts listed rather than selling prices was only settled on
  2026-09-13, and the warning no longer fires on either).
  `GW1-RUNBOOK.md` beside this file is the
  checklist for all four, with the commands and what each answer means; capture
  the bootstrap at 17:25 and 17:35 and keep both; (2) early 2026-27: confirm vaastav's merged_gw.csv is accumulating
  gameweeks - if that archive ever stops, THEN build the minimal collector;
  (3) a fifth complete season, which un-parks the prior-weight family and any
  underpowered question; (4) discovery of the 2023-24 prior-value channel;
  (5) an observed real-use planner failure, which outranks all speculative
  work.

## The team sandbox (added 2026-08-14)

- **A scenario is a SquadState, and that is the entire design.** Editing
  produces the same shape `buildSquadState` produces, so "recommend from THIS
  team" is the ordinary `buildPlan` on a different input rather than a second
  planning path. Anything that tempts a future session into a parallel engine
  here is a mistake: the value to change is the squad state, never the planner.
- **Transfers are the DIFFERENCE between the scenario squad and the imported
  one, never a log of clicks.** Selling a player and buying him back nets to
  zero, which is what FPL does with a transfer reversed before the deadline and
  what keeps a chain (A for B, then B for C) reading as one transfer of A for C.
  A click log would have charged for all three.
- **Legality is decided by APPLYING the edit and asking `validate.js`**, then
  throwing the result away if it fails. That costs one validation per candidate
  when the pitch marks swap targets, and it buys the guarantee that what the UI
  offers and what the commit allows cannot drift apart. The cheap pre-checks in
  `transferBlockedReason` exist only to phrase a refusal in the picker; the
  commit path always runs the full gate.
- **`squadHorizonValue` scores a SQUAD, not a chosen eleven.** Every future
  gameweek inside it is optimized, so an edit that keeps the fifteen and only
  moves the armband or the eleven leaves the horizon EXACTLY unchanged. Leading
  the verdict with that number reported "level over the horizon" to a manager
  who had just cost himself 2.2 points that Saturday. The verdict now leads with
  the gameweek figure whenever no transfer was made. Anything comparing before
  and after must ask which quantity actually moves.
- **Two bugs the browser found that the module tests could not.** The picker
  opened onto an empty box because `combobox` only opens on a keystroke (it now
  exposes `open()`, and the picker focuses and opens on mount), and the picker
  originally rendered ABOVE the pitch while the button that summoned it sat
  below the bench, so on a phone nothing appeared to happen. Since the
  2026-08-16 rework it renders in the pinned action dock, exactly where the
  press happened. Neither bug is visible from a passing assertion about state.
- **`.fpl-seg` does not wrap, and a third option in the squad switch pushed the
  whole PAGE sideways at 390px** (measured 392px of control in a 390px
  viewport). Fixed for every `.fpl-seg` under 640px, which also fixes the
  pre-existing horizontal scroll on the Settings horizon control. **Measure
  `scrollWidth` against the DEVICE width, not `window.innerWidth`**: under
  mobile emulation `innerWidth` grows to the expanded layout viewport, so the
  obvious check reports no overflow while the page is visibly scrolling.
- **Pre-season needed its own branch, twice.** With no picks the diff called all
  fifteen players transfers (eleven hits for picking a team) and the money
  ledger reported the full budget as the bank while fifteen players sat in the
  squad. Both now take the fresh-build path, matching `validate.js`'s own
  `isFreshBuild`. Separately, the squad-view switch was gated on HOLDING picks,
  which hid the editable view during the one week it matters most.
- **Benching a captain must reassign BOTH armbands.** Promoting the vice and
  leaving the vice field alone produces one player wearing both, which
  `validate.js` rejects as `captain_vice_same`. `reassignArmbands` is the single
  rule: the vice inherits, then the vacated vice slot is refilled.
- Nothing about the scenario is persisted, synced, or counted: no new storage
  key, and no second analytics event, because `privacy.html` commits this app to
  exactly one. A hypothetical plan is deliberately absent from plan history, so
  the diff between stored versions still describes real recommendations only.

## The sandbox interaction architecture (rework of 2026-08-16)

The scenario shipped correct and felt broken: every click flickered, the page
jumped, and the workflow read as the app rebuilding itself. The engine was
untouched by the fix; every root cause was in how the frontend rendered. The
rules below are what future work must preserve, with the measurements that
motivated them (probe: scrollY captured at the click event vs settled,
document-absolute element positions, MutationObserver node counts).

- **Root cause 1, the flicker: every sandbox action called `renderApp()`,
  which rebuilt the ENTIRE app DOM** (topbar, hero, every dashboard card, the
  pitch, the sandbox) via `mount(appEl, ...)`. A full subtree replacement
  repaints everything the user is looking at, throws keyboard focus to
  `<body>` (measured: focus on BODY after every single action), and defeats
  the browser's scroll anchoring. It is also invisible to CLS: freshly
  inserted nodes do not count as "shifted", so the layout-shift metric read
  0.000 throughout. THE RULE: scenario interactions never call `renderApp()`.
  They flow through `createSandboxView().update(props)`, which diffs on object
  identity (exact, because every scenario edit returns a new object) and
  rewrites only the slots whose inputs changed. A selection click toggles
  classes on the EXISTING cards; node identity is asserted by unit test and
  by the E2E probe-mark check. `renderApp()` remains for genuine view-level
  navigation (tab switches, a new plan), where scroll-to-top is intended.
- **Root cause 2, the jumping: in-flow content above or at the interaction
  point changed height.** Three concrete cases, all measured: entering swap
  mode grew EVERY card by a blocked-reason line (+33px per card, bench pushed
  +133px); the first transfer mounted the moves disclosure above the pitch and
  moved the whole pitch 133px; on a phone the verdict wrapping one line longer
  moved it 22px. THE RULE: everything rendered ABOVE the pitch (flag, summary
  strip, formation note) keeps a stable height through every edit; reactions
  to an edit (verdict, moves list, refusal messages) render BELOW the pitch,
  next to the dock where the edit was made; swap-mode refusals mark cards with
  classes only (the sentence appears in the dock on press, and stays
  pre-phrased in the card's aria-label for screen readers).
- **Root cause 3, "nothing happened" / forced scrolling: the action bar and
  picker lived below the bench and the picker `scrollIntoView`-ed itself**
  (+192px of forced page scroll per open, more on a phone). THE RULE: one
  action dock, a single stable slot after the bench that PINS near the
  viewport bottom (`position: sticky; bottom`) while a selection or the picker
  is live. The picker renders into it, its option list opens UPWARD anchored
  to the picker box (not the input, or the list covers the picker's own
  header), and nothing in the sandbox ever calls `scrollIntoView` or
  `scrollTo`. After the rework the app-caused scroll delta is 0px for every
  interaction on desktop and mobile, with the dock and picker fully inside
  the viewport.
- **Root cause 4, a stale async overwrite: "Ask the planner from this team"
  stored whatever the worker returned**, so an answer computed for a squad the
  user had already edited away rendered as if it described the newer one. THE
  RULE: capture the scenario object the question was asked about and compare
  by identity when the answer lands; discard on mismatch. The busy state never
  replaces the sandbox, only the answer slot below it. Pinned by the E2E
  stability block (edit mid-ask, assert the stale card never renders and the
  edit survives).
- **The open picker is a cached node keyed on the picker request object**, so
  an unrelated update (the expected-points toggle) cannot rebuild it and eat
  the user's typed search. The flip side: any action that changes the squad
  under an open picker must CLOSE it (`undo`, `reset`, `copy-recommended` do),
  because a cached candidate list priced against a squad that no longer exists
  would offer wrong affordability.
- **Selection is kept across captain/vice edits** (the armband appearing on the
  selected card is the feedback, and the player's remaining actions stay one
  press away); it clears on completed swaps and transfers. A completed
  transfer flashes and focuses the incoming card, so "what changed" is visible
  on the pitch itself. Focus never falls to `<body>`: a rebuilt dock refocuses
  the same-labelled button, and a vanished control hands focus to the card the
  action was about, always with `preventScroll`.
- **Cost per interaction, before vs after:** a selection click ran
  `scenarioSummary` (two `squadHorizonValue` lineup optimizations) plus a
  whole-app rebuild, 3.3-7.5ms of synchronous work on the 320-player sample
  and strictly worse at live size; it is now 0.4-0.6ms and touches 3 nodes.
  `scenarioSummary` runs only when the scenario/projections actually changed.
  Ordinary edits still run NO planner work; the worker is involved only for
  the explicit "Ask the planner from this team".
- **The regression net:** `tests/ui-sandbox.test.mjs` pins node identity,
  slot behaviour, dock content and toolbar state under the mini DOM;
  `apps/fpl-planner/e2e/scenario.mjs` carries a stability block (desktop AND
  390px mobile) asserting zero app-caused scroll, card-DOM preservation,
  dock/picker inside the viewport, unclipped buttons via
  `elementsFromPoint`, typed-search survival, pitch position unchanged
  through a completed transfer, the stale-answer discard, and no horizontal
  overflow.

## The gameweek boundaries, and what each one broke (fixed 2026-08-15)

Everything in this section was found by driving the shipped code through
pre-season -> deadline -> matches in progress -> matches finished -> gameweek
finalised against the LIVE 2026/27 payload, one week before GW1. Every one of
them is a SEAM between two data states rather than a bug inside either state,
and the whole suite was green through all of them. They are fixed; what is
recorded here is the shape, because the next seam will look like these.

- **The season-statistics rollover has two failure windows, and neither is
  detectable from legality.** A start rate is `starts / matches`: the numerator
  is a bootstrap season total, the denominator is the finished fixture count,
  and FPL rolls those over at different moments. Last season's totals with one
  fixture played reads as 34 starts over 1 match and pins pStart at 1.000 for
  most of the owned pool; totals already zeroed with nothing played collapses
  every rate to zero, and the planner then recommends a squad projecting 20
  points captaining a goalkeeper. Both keep every probability inside [0,1].
  `seasonEvidence()` in `minutes.js` now classifies the payload from an
  arithmetic fact about the sport (a player cannot have started more matches
  than his club has played) into `previous-season` / `current-season` / `none`,
  the denominator follows the classification, and a payload with NO evidence is
  reported through `dataStatus.evidence` and withheld by the UI rather than
  projected from. Regression coverage asserts start rates VARY and that a legal
  eleven projects a plausible total, not merely that the numbers are finite.
- **The committed sample dataset is itself in the previous-season shape**: its
  element totals are full-season sized (3420 minutes, 38 matches) while it
  declares twelve gameweeks played. Demo mode had therefore been running with
  pStart pinned at 1.000 for a large part of the pool, and correcting the
  denominator moved its median to 0.66. Two optimizer tests were built on those
  pinned projections and had to be repaired; if a sample-derived expectation
  moves again, check this first.
- **A deadline is a lifecycle boundary, not a repaint.** The ticker redrew the
  hero every thirty seconds and never re-read anything, so a tab open across
  17:30 kept offering transfer advice for a locked gameweek, and pre-season
  stayed pre-season after the season started. It now detects the crossing once,
  refetches, discards a bundle whose `seasonStarted` no longer holds, and routes
  to the import path; `visibilitychange` covers the tab that slept through it.
  `countdown()` words the passed case, so the hero prints only its own prefix -
  writing both rendered "Deadline passed Deadline passed".
- **Frozen picks are not the squad the manager owns.**
  `entry/{id}/event/{gw}/picks` is frozen at that gameweek's deadline, and a
  transfer made for the NEXT gameweek appears immediately on
  `entry/{id}/transfers` and nowhere else. `buildSquadState` now overlays the
  transfer rows belonging to the gameweek being planned, in time order so a
  chain collapses to its net effect, moves the bank by the row's own
  `element_out_cost` / `element_in_cost`, and spends the free transfers through
  `transferAccounting` rather than a second copy of the arithmetic. The
  `value_mismatch` warning is only meaningful against the FROZEN squad, so it is
  suppressed once a transfer has been applied: FPL's `entry_history.value`
  describes a squad that no longer exists.
- **The cache is an optimisation and must never be a single point of failure.**
  A transient upstream 404 (FPL returns them while processing a gameweek) used
  to discard a perfectly good cached copy and throw the manager back to
  onboarding; a failed blob WRITE threw away a body already fetched; an
  unreachable store escaped as a platform 500. Now: a 404 with a cached copy
  serves it stale, a 404 with nothing cached is still a real unknown-team answer,
  a write failure is logged and the fresh body still returned, and a store that
  cannot be acquired degrades to an uncached direct fetch.
- **Two different ages, and conflating them pinned the browser cache forever.**
  Cache expiry may only be decided on a clock that shares an origin with the
  timestamp it is compared against, so it now uses a locally recorded
  `receivedAt`. The age SHOWN to the user is the data's age, which is the
  proxy's own `x-fpl-age-seconds` plus the response `Age` header at receipt
  (the time a CDN held that copy, since 2026-09-13) plus the time held since. Measuring
  either with the other produced an entry that never expired on a slow device
  and fresh data reported as stale on a fast one.
- **The client cache has to honour the deadline window too.** The proxy
  collapses every TTL to two minutes inside six hours of a deadline; the browser
  sits in front of the proxy and short-circuits before it is asked, so leaving
  it on a ten minute TTL meant the shared cache was fresher than the screen in
  the hour that matters most. It reads the deadline out of the bootstrap it
  already holds, so this costs no extra request.
- **The bootstrap is memory-only.** At 2.6 MiB of a roughly 5 MiB per-origin
  budget shared with every other app on the domain, persisting it spent more
  than half the quota to save at most one refetch per session, and the old quota
  handler responded to one failure by deleting every FPL key including the one
  it had just written. Eviction is now oldest-first.
- **The persisted cache has a budget: `PERSIST_BUDGET_CHARS`, 1.2M characters
  (2026-12-10, ledger row 59).** `event/N/live` (~0.5M) is requested only for
  the current gameweek, so every finished gameweek's copy was dead weight, and
  the cache only trimmed itself after the shared origin refused a write: on the
  owner's device it held 2.0M and a Trip Planner save was refused. Before a
  write, `writeCache` now drops this app's oldest entries (never the key being
  written) until the new copy fits; a copy larger than the whole budget is
  served from memory and not stored, like the bootstrap. The working set a
  visit reads back is ~0.99M (fixtures 0.44M, current live 0.51M, the
  manager's entries ~0.03M), so the budget never evicts what the next visit
  needs. The old reactive eviction stays behind it for an origin filled by
  something else. The Trip Planner also reclaims keys under `CACHE_PREFIX`
  when a trip save meets a full origin (`setItemMakingRoom` in its
  trip-logic); its `storage-room.test.mjs` fails if the prefix is renamed.
  Guards: `api-storage-budget.test.mjs`, the Trip Planner's
  `cross-app-storage.test.mjs`, mutants `cache-budget-off` and
  `cache-oversize-persisted`.
- **A key that is written and never read is not persistence.**
  `fplPlannerSquadSnapshot` was saved on every plan and had no readers, so a
  hand-built pre-season squad was lost on reload during the one week when
  building one by hand is the only thing the app can do. It now stores ids plus
  the team, season and gameweek the ids belong to, is restored on boot when all
  three still apply, and the draft card carries "Edit this squad" and "Start
  over" so the restored fifteen can be changed.
- **`state.busy` is held for the whole of `connectAndPlan`**, so anything called
  from inside it that guards on `busy` silently does nothing. Restoring a squad
  through `planManualSquad` from there produced a permanent loading screen with
  no error; the restore calls `computePlan` directly instead. Check this before
  adding another entry point.
- **The card must not answer a question the engine did not ask.** Pre-season the
  planner takes the draft branch and never evaluates chips, yet the chips card
  reported "no chip clears its bar"; the per-chip row keyed on `bestGw` alone,
  so a recommended wildcard rendered "Wildcard: Hold" directly under "Play your
  Wildcard this gameweek"; and each chip exists twice a season, so one was
  listed as usable now AND not open until GW20. All three are rendered-card
  tests now, because none of them is visible from state.
- **Perf budgets have to be measured at production size, in CPU time.** The
  existing budget measured the 320-player sample and its comment claimed that
  was "the same size as a live season"; the live pool is 587 and plan time does
  not scale linearly. `perf-live-size.test.mjs` expands the sample to the live
  count (drawing the extra players from the CHEAPER half, because cloning across
  the whole price range manufactures premiums and makes the search twice as hard
  as reality). Wall time under `npm test` measures how busy the machine is, so
  the assertions use `process.cpuUsage()`; the opening build carries its own
  measured budget because a fifteen-man search is a heavier operation than the
  transfer path and inheriting the other number would not be honest.

## The two pre-season encodings (fixed 2026-08-20, the day before GW1)

- **Before GW1 the same fifteen exists in two SquadState encodings, and any
  screen that assumes one of them is nonsense for the other.** A DRAFT
  (optimizer-built) holds no picks: the whole budget sits in `bankTenths` and
  the plan's `moneyOutTenths` is what the fifteen costs. A MANUAL squad (typed
  in, or restored from `fplPlannerSquadSnapshot` on a reload) holds the
  fifteen as picks with only the change in the bank. Both are correct for the
  engine. On production, reloading a saved opening squad produced: "It costs
  £0.0m of the £0.0m budget" (draftCard read `bankBeforeTenths` as the
  budget), a "Roll your transfer / bank this week's transfer, 1 free transfer"
  hero directly under a header saying transfers are unlimited (every is-this-a-
  draft predicate tested `source === 'draft'` only), "Plan unchanged. Your
  bank fell from £100.0m to £0.0m" (the version differ compared bank across
  the two conventions), and a CHIPS card that appeared only after the reload.
  The plan itself (squad, captain, XI, 53.1 xP) was correct throughout; every
  defect was presentation reading engine encoding as user truth.
- **The fix is one adapter plus one predicate.** `openingSquadMoney` in
  `engine/squad.js` is the single pre-season money derivation (budget from
  rules, remaining = the plan's closing bank, spend = the difference; valid
  for both encodings because a pre-season squad's value IS the budget), used
  by draftCard and the explain draft_spend bullet. "Draft" to the UI and to
  the explanation layer now means `source === 'draft' || source === 'manual'`
  (manual only exists pre-season); the SEARCH keeps the narrow predicate,
  because a draft searches for a fifteen and a manual squad must keep the
  user's. `inputFingerprint` and `planInputs` record a draft as the squad the
  plan settled on, so a built draft and its restored twin carry the SAME
  fingerprint (no phantom version per reload), and `budgetReasons` stays
  silent on bank when either version has no finite free-transfer count (the
  pre-season marker; also covers versions stored before this fix).
  `planHeadline` checks the chip before the opening-squad frame: a manual GW1
  squad can legally play Bench Boost, a built draft never carries a chip.
- **Why five audits missed it: every prior check asserted persistence, never
  the story.** The E2E reload test (lifecycle section 7) asserted the same 15
  names came back, the "saved on an earlier visit" note, and the edit buttons,
  all of which pass with the broken money copy on screen. The typed-squad
  variant had shipped broken since the first release (b64e649, 2026-08-12) and
  the restore path since 2026-08-15 (8f46685); no commit after the 2026-08-16
  audit touched any of it. That audit was scoped to the scenario interaction
  rework, and the runbook's "a squad built or typed here survives a browser
  reload" is likewise a survival check. Section 7 now also asserts the STORY:
  hero headline, no roll copy in the hero, real budget figures, no bank-moved
  notice, unlimited-transfers wording, and that the reload renders the exact
  card set the build rendered. Five unit tests pin the layers underneath
  (headline wiring, spend bullet, fingerprint equality, planInputs
  convention, differ silence). All were proven to fail on the pre-fix code.
- **Probe-harness trap that muddied the diagnosis: snap chromium silently
  remaps a `/tmp` `--user-data-dir` into its private namespace and shared it
  across "fresh" profiles**, so later probe runs carried the earlier run's
  localStorage and the restore bug looked like a same-visit flip. Same family
  as the known snap `/tmp` screenshot gotcha: give probes a repo-relative
  profile dir, one per run.
- **Second member of the class, found by the post-merge production sweep
  (fixed 2026-08-20 evening): manual picks are a ROSTER, not a LINEUP.**
  `manualSquadState` assigns slots in the order the fifteen arrived
  (position-ordered from a restored snapshot, goalkeepers first), every
  multiplier 1, nobody flagged captain. Two consumers read those slots as
  FPL-assigned lineup slots: `createScenario`'s "current" seed and
  `pitchViewModel`'s "Current team" view. On production, a restored squad
  that opened "My scenario" was greeted with "This team is not legal yet:
  that would field 2 GKP" about a squad it never edited, with slot-1 Raya
  auto-captained; the "Current team" pitch tab showed the same arrangement.
  Pre-existing (identical code on the pre-#424 deploy), reachable since the
  sandbox shipped; the scenario E2E suite missed it because its pre-season
  state is the DRAFT (no picks), which seeds from the plan. The fix is
  `picksCarryLineup` in `engine/squad.js` (false for `source === 'manual'`):
  the sandbox seeds from the plan (origin 'recommended', whose banner copy
  already fits) and no "Current team" view is offered before a real lineup
  exists. Pinned by a unit test reproducing the literal symptom (2 GKP in
  the seeded eleven) and two lifecycle checks, all failing pre-fix.
- **Third member, found by auditing the STATE MODEL forwards instead of a
  symptom backwards: the scenario comparison's "before" eleven.**
  `comparison()` in `ui/scenario.js` built its baseline from the same roster
  slots (2 GKP, no captain), so an UNTOUCHED restored squad's sandbox strip
  read "This gameweek 42.7 -> 54.1" - a phantom gain over a fabricated
  eleven. For squads whose picks carry no lineup the baseline is now the
  scenario's own seed (the plan's arrangement of the same fifteen): untouched
  compares level, an edit reads as the edit's own effect. The full sweep that
  found it enumerated every SquadState representation (draft, manual,
  imported picks, scenario, planner-internal projected) and every consumer of
  every field whose meaning differs between them; the ONLY raw readers of
  pick slots/captain flags in the app are createScenario, pitchViewModel and
  comparison (all now guarded by `picksCarryLineup`) plus
  `projectedSquadState`, whose roster-style picks are engine-internal
  (membership, selling prices and transfer state only; each future gameweek's
  eleven is re-optimized, never read from those slots).

## The first live gameweek, and the five assumptions it broke (2026-08-21)

The 2026/27 opening gameweek broke the planner in production while 949 unit
tests and 148 browser assertions stayed green. Everything below is measured
against payloads captured off the live proxy that evening and now committed,
trimmed and sanitized, under `tests/fixtures/gw1-2026/`.

- **The trigger was one field, rewritten under a running app.** At 18:04 UTC,
  the moment GW1 went current and before a ball was kicked, FPL cleared every
  element total. Raya went from `starts: 37, minutes: 3330` to `starts: 1,
  minutes: 90`. Nothing in the app could notice, because a payload was whatever
  the last fetch said it was.
- **The chain, end to end, reproduced on the real payloads.** `seasonEvidence`
  read "no fixture has finished, so these totals are last season's" - true every
  previous August, false the instant the totals are wiped - and kept a 38
  gameweek denominator. `observedStartRate = 1/38 = 0.026` became `pStart 0.026`
  became `xMins 2.4` became `xPoints 0.08`, and the best eleven in the game fell
  from 49.2 to 33.4. The optimizer saw eleven replaceable players and
  recommended a Wildcard.
- **The discriminator was `hasHistory = player.minutes > 0`** (`minutes.js`). A
  player who had just played carried an observed rate of one-in-thirty-eight; a
  player who had never played fell through to the price-informed prior and
  scored 3.17. **Having played was punished, by a factor of 35.** Arsenal
  collapsed only because they were the first club to play; every club would have
  hit it in turn. This is the generic statement, and it is now a test.
- **`finished` is not the end of a match.** FPL sets `finished_provisional` at
  full time and leaves `finished` false until bonus and stat corrections land.
  The opening match was STILL unsigned eleven hours after the whistle (captured
  at 04:58 UTC the next morning). `normalizeFixture` was DISCARDING
  `finished_provisional`, so `matchesPlayedByTeam` returned zero for every club
  while twenty-two players carried ninety minutes each. Both now count a
  provisional full time.
- **Clubs are not level, and the pool is not comparable until they are.** Two of
  twenty clubs had played. Any question of the form "have the matches happened"
  had no single answer, and `clubsLevel` now says so explicitly.
- **The probe went from PROBLEM to OK while the defect was unchanged.** It ended
  in `30 < xP < 100`. The broken pipeline read 14.5 (failed), then drifted to
  31.5 as minutes accumulated (passed). An absolute threshold cannot separate
  healthy from wrong-by-a-factor because both sides of it contain both. Health
  is now named invariants plus change detection against a recorded reading.
- **Why five audits missed it: every test asserted a state the app was designed
  for.** Pre-season, a finished gameweek, a rolled-over season. The state that
  occurred - totals cleared, minutes accruing, no finished fixture - was in
  none of them, and it exists only during the very first match of a season.

### What the repair actually changed

- **A payload is no longer automatically the truth.** `engine/baseline.js`
  scores every payload, keeps the last good one, and stands it in for cleared
  totals. Completeness is measured PER ACTIVE PLAYER (16.8 starts each before
  the wipe, 1.0 after) rather than as a league aggregate, because an aggregate
  silently encodes the pool size and rejected every hand-built test world - the
  first version of this check broke thirteen engine tests and was wrong, not the
  tests. The baseline retires once every club has played three matches, so one
  bad August payload cannot freeze the app on last season.
- **Restored, not merely refused - and since 2026-08-22, the rates too.** With
  the kept baseline applied to the exact payload that broke production, Raya
  goes from 0.08 xP back to 5.40 and the best eleven from 33.4 to 58.2. The
  first version of the snapshot restored starts and minutes ONLY, which are the
  DENOMINATORS of every rate; FPL clears the numerators (`expected_goals`,
  `expected_assists`, `expected_goals_conceded`, `bps`, saves, goals, assists,
  clean sheets, the defcon parts) in the same wipe, so `underlyingRates` divided
  one match of attacking output by a season of minutes. Measured on the
  2026-08-22 production payload: best forward in the pool 1.9 xP (Haaland 1.7,
  xG 0.0028 a match), best midfielder 2.7, top defenders 4.8-5.5 with
  xCleanSheet 0.83; the plan was 5-4-1, captain Virgil, vice Lacroix, transfer
  Gabriel -> Virgil, readiness `transfers`, confidence HIGH. The snapshot is now
  version 2 and carries every numerator whose denominator it restores
  (`RATE_FIELDS`), the blend is `baseline + this season` over `baseline matches +
  this club's matches` so numerators and denominators fade together, and every
  per-90 division reads its denominator through `rateMinutesOf`. Same payload
  after the fix: best FWD 5.1, best MID 6.5, best DEF 4.6, formation 3-5-2,
  captain B.Fernandes, vice Enzo, "Roll your transfer". Pinned by
  `season-lifecycle.test.mjs` ("with the baseline in force the plan attacks",
  "the 2026-08-22 production payload ... projects a football-shaped pool", "a
  legacy minutes-only snapshot is read honestly") on the committed
  `tests/fixtures/gw1-2026/live-2026-08-22.json`.
- **Recommendations are a ladder, not a boolean** (`engine/readiness.js`).
  Display, lineup, transfers, chips. `planner.js` consults it before proposing
  anything: chips are not evaluated without a chip-grade licence and transfer
  candidates are not built without a transfer-grade one, so a refusal degrades
  to holding the squad. On the captured payload with no baseline the level is
  `display` and every recommendation is blocked; with a baseline it is
  `transfers` and chips remain blocked because the clubs are uneven and the
  gameweek is unsettled. The Wildcard is unreachable in both.
- **Confidence gained a fourth band that is not the bottom of the scale.**
  "Moderate confidence" over "100% of this gameweek's projected points sits on
  players whose minutes are unclear" was a sentence about broken inputs under a
  band about model uncertainty. `unusable` states the former.
- **Live points exist at all.** `event/{gw}/live` was wired into `data/api.js`
  and called from nowhere. The squad's actual score reconciles to FPL's
  published number (14 = 6 + 5 + 3 on the captured squad) and is checked rather
  than trusted.
- **Three renderings for three states.** A dash for a player whose match has not
  kicked off, a zero for one whose match finished without him, a tinted figure
  for one who played. The first version derived the number from the player's
  minutes and the caption from his club's fixture, which produced a card reading
  "6 yet to play"; both now come from one `liveState()`. Found by looking at a
  screenshot, not by a DOM assertion, which had passed.
- **`OUT` meant transfer, not availability.** `pitch.js` and `squad-table.js`
  both rendered it, so a Wildcard put eleven OUT badges over the team the
  manager owns. Now SELL and BUY. On the bench the ribbon also sat at
  `top:-8px/left:-6px` against `.fpl-bench-num` at `top:-7px/left:-6px`, exactly
  overlapping; it moved to the bottom-left.
- **The drawer labelled seasons from the misclassification.** "LAST SEASON: 6
  points, 90 minutes, 1 start" was this season's opening match. The heading now
  reads the baseline source and whether the season has started, and
  `normalizePlayer` keeps `seasonStarts`/`seasonMinutes`/`seasonPoints` separate
  from the evidence totals a baseline may overlay.
- **The History glance tiles contradicted their own screen (runbook pass 3,
  2026-08-22).** With GW1 in play and nothing finalised, "Overall rank" read
  "-" while the live row directly below printed 3,847,330, and "Total points
  14" sat under a sentence saying "these totals do not include it yet". Both
  came from `seasonSummary` keeping the live row out of `latest` (correct: a
  live gameweek must not be averaged or treated as the season's standing) and
  the tiles reading ONLY `latest`. `glanceFacts()` now falls back to the live
  row's published rank and running total when no gameweek is finalised, each
  labelled "Gameweek N so far, provisional"; a rank FPL has not published stays
  "-", and the sentence says the figures below are provisional rather than
  excluded. Once a gameweek is finalised the tiles describe it and the live one
  is excluded exactly as before - verified on the real finalised GW1 in pass 4
  (2026-08-25): the LIVE chip and the "is being played" sentence are gone, the
  tiles read "after Gameweek 1" with the same overall rank the row prints
  (6,124,832), "Points per gameweek" shows 44.0 instead of "-", and the row's 44
  points match `history.current[0].points` with bonus included. The e2e probe
  for the tile had been stripping every "s" from the text (`/\s+/` inside a
  template literal is `/s+/`), which is why its loose regex never noticed.

### A consequence worth knowing: the first weeks without a baseline

**Confirmed against the real thing on 2026-08-25** (runbook pass 4): the
simulation below was right. On the finalised payload the probe reads lifecycle
`complete` with 20/20 clubs played and every invariant ok, a kept baseline gives
a start-rate median of 0.485 with 0 of 260 players pinned, and the GW2 plan is
53.4 xP captained by a midfielder. Readiness reached `chips` for the first time,
because `clubs_uneven` and `gameweek_unsettled` both cleared when the gameweek
was signed off. Two facts about the finalisation itself are worth keeping:
`data_checked` lagged the last full time by between 7.5 and 21 hours (false at
FT+7h20m with every fixture already `finished_provisional` and bonus posted,
true by FT+21h), and a cold visitor is STILL refused afterwards, now with the
level-clubs message ("This season is only 1 match old") rather than the
uneven-clubs one - the branch that could not be exercised while the gameweek was
in play.

Simulating the finalisation states FPL has not reached yet, on the real FT+11h
payload, shows the repair working through all of them **for anyone who has a
baseline** - phases progress `in-progress` to `finalising` to `complete`,
`settled` flips only at the last, evidence stays `previous-season`, readiness
stays `transfers`, and the plan reads 44.5 to 47.6 xP. The total was never the
tell: it stayed a football score all through the collapse, which is why a
best-eleven range cannot be the health check and `projection_inverted` had to
be added to readiness. With the version 2 baseline the same states captain a
midfielder.

As first written, `projection_inverted` fired when the best forward AND the
best midfielder sat below the best defender. That shape also happens in real
weeks: on GW10 2026/27 Gabriel (Arsenal at home to Hull) projected 5.98
against Mbeumo's 5.45 and Haaland's 4.97, and FPL's own ep_next also put a
defender (Konsa, 9.2) above every midfielder. Readiness fell to `display`
and the app withheld lineup, transfers and chips from everyone from the GW9
deadline on 31 October until the fix on 5 November (ledger 44).
What separates a fixture week from a collapse is depth, not the top spot.
Across all 152 deadlines of the 2022-23 to 2025-26 production-regime replays,
plus GW10, at most ONE defender out-projected the best attacker (2025-26 GW22
and GW10 2026/27). Collapsed attacking rates put 4 to 21 defenders there
(2022-23 weeks 1 to 16, whose replay has no expected-goals data), and the
2026-08-22 payload put at least five there (best forward 1.9, best midfielder
2.7, top defenders 4.8 to 5.5). The check now needs three or more
(`MIN_DEFENDERS_ABOVE_ATTACK`). A ratio margin was considered and rejected,
because the starved 2022-23 weeks sit at a best-attacker-to-best-defender
ratio of 0.79 to 0.90 and GW10 at 0.91. The probe only ever checked that the
ladder never licensed too much, so it passed all day. It now also fails on any
pool-shape refusal on current-season evidence ("the pool's shape does not
withhold the plan"). Such a refusal withholds advice from every manager, so it
is an incident either way.

For a manager whose FIRST EVER visit is after the rollover there is no baseline
to keep, and one gameweek of this season is genuinely not enough: the underlying
projection reads 22 to 27 xP even once every club has played once and the pool
is level again. So that manager is refused - `partial-season`, readiness
`display` - until `baselineIsSuperseded` opens at three matches per club.

That is the honest answer rather than a gap: the numbers really are unusable,
and the app says so instead of showing them. But it means a brand-new user in
the opening fortnight of a season sees no plan, and it is worth deciding
deliberately rather than discovering it. The two ways out, if that is judged too
harsh, are a heavier price prior for the early weeks or shipping a committed
opening-season baseline; both are model changes and neither belongs in an
incident fix.

The refusal message follows the actual state: while the clubs are uneven it
says so, and once a gameweek has completed it says the season is only N matches
old. Telling someone whose gameweek has finished that "the clubs have not played
the same number of games" is simply wrong, and it was.

### The shipped opening-season baseline, and the ordering that made it necessary

**The 2026-08-21 repair was correct and it helped nobody.** It kept the last
complete payload a browser had seen; it could only do that for a browser that
was ALREADY RUNNING IT when a complete payload last arrived. Nobody was:

| when (UTC) | what |
| --- | --- |
| 2026-08-21 18:04 | FPL clears every element total |
| 2026-08-22 16:04 | PR #429, which keeps a baseline, merges and deploys |

`snapshotFrom` returns null unless the payload it is handed is COMPLETE
(`baseline.js`), and no payload has been complete since the wipe. So
`saveSnapshotIfBetter` - the only writer - never had anything to write, no
browser ever held `fplPlannerSeasonBaseline.v1`, and every visitor resolved to
`source: 'none'` and was refused a plan until `baselineIsSuperseded` opened at
three matches per club. That is the whole of GW2 and GW3: **the app was
unusable for its actual purpose for the opening month of the season, for
everyone, not just for first-time visitors.**

Why five days of runbook passes did not catch it: **every check that exercised
a baseline SEEDED one**, in node from a captured pre-wipe payload on the
maintainer's disk, or into localStorage before loading the page. A seeded state
production cannot reach is not a test of production. Passes 3 and 4 both
reported "returning visitor with a kept baseline: plan renders, 46-53 xP" and
both were describing a browser that did not exist. The class is the same one
this app keeps meeting: **the test supplied the precondition that was itself
the broken thing.** If a fixture has to be injected by hand, ask what writes it
in production and when.

**The repair is to ship the baseline with the app** (`data/opening-baseline.json`,
built by `scripts/build-opening-baseline.mjs` from the last complete capture,
`bootstrap-after.json` at 17:32:59 UTC on 2026-08-21, 31 minutes before the
wipe; an independent capture 16 minutes earlier agrees on every total for all
600 players, so these are settled figures rather than a mid-update read). It is
the same shape `snapshotFrom` produces, so one code path reads both, and it is
fetched only when `openingBaselineApplies` says the season has rolled over and
is not yet a season of its own.

The order `resolveBaseline` picks in, and why:

1. **a kept snapshot that carries its rate numerators** - this browser's own
   record of a complete payload, the best evidence there is;
2. **the shipped asset** - the same kind of record, captured once, centrally;
3. **a version 1 kept snapshot** - minutes only, so every rate falls back to a
   position average: strictly less than the asset can say, which is why it is
   below it rather than above;
4. **nothing**, and the plan is withheld.

It retires exactly as a kept baseline does, at three matches per club
(2026-09-06 for this season), and it may only ever be applied to the season it
was captured in: `validateOpeningBaseline` pins BOTH the season label from
`static_content_url` and the opening deadline, so a payload that claims 2026/27
on another calendar is refused too. Kept snapshots gained the same protection -
`buildGameState` now SETS `seasonLabel`, a field `snapshotFrom` had been
reading since the day it was written and which was therefore always null - and
are refused two seasons out, with unlabelled legacy snapshots dated against the
opening deadline instead. The tolerance is one season, not zero, because
`seasonLabel` has meant both "the season of the payload" and "the season of the
totals" depending on the writer, and an equality test refuses half the
snapshots it was meant to accept.

### The players the baseline has never heard of (found and FIXED 2026-09-04)

**The overlay moved the pool's denominator and gave a matching numerator to
only some of the pool.** `snapshotFrom` records a player only if he actually
played, so anyone with no Premier League minutes last season has no row: a
signing from abroad, a promoted club's squad, a youth player. `normalize.js`
skipped them with a bare `if (!row) continue`, so `evidenceMatches` was never
declared for them and `evidenceMatchesFor` fell back to the pool-wide
`teamMatches`. But the overlay had just lifted the rest of the pool to a full
season's totals, which is what makes `seasonEvidence` classify the payload as
`previous-season` and set that fallback to 38. Their numerator was two matches
old. Every one of their start rates was therefore wrong by the ratio of the two
seasons.

Measured on the live payload of 2026-09-04, two matches in:

| | pStart | GW3 xP |
| --- | --- | --- |
| Suzuki (AVL GK, 1 start in 2) as shipped | 0.090 | **0.26** |
| the same player given zero minutes instead | 0.200 | 0.63 |
| the same player over his club's 2 matches | 0.505 | 1.60 |

**99 players were in that state and 38 of them had started every match**, all
pinned near pStart 0.09 against 0.63 for the ever-presents the baseline did
know. It also reproduced the one thing `minutes.js` says must never happen:
having played was evidence AGAINST a player, because zero minutes takes the
price-prior branch instead and that branch reads the club's real match count.

The fix is one line of intent: the `!row` case sets `evidenceMatches` to the
matches the player's club has played, which is the denominator his own totals
were accumulated against. Pre-season `played` is 0, the field stays null, and a
player with no minutes still takes the price prior, so nothing before GW1
moves. It self-healed at three matches per club (2026-09-06) when
`baselineIsSuperseded` retired the baseline, which is why it was a two-week
window rather than a permanent defect, and why nothing in the suite noticed.

**Why the tests did not catch it, which is the part worth keeping.** The guard
that owns this arithmetic, `opening-baseline.test.mjs`, walked the blended pool
and did `if (!row) continue` - the SAME branch the implementation took. It
proved the overlay was right for every player it touched and asserted nothing
at all about the players it skipped, which were exactly the broken ones. A test
written from the implementation's control flow inherits the implementation's
blind spot. Write the population first, then check that every member of it is
covered by some assertion: the two tests added below that one now split the
pool into overlaid and not-overlaid and assert on both, and they fail on the
pre-fix code by 0.079 against a floor of 0.35.

The general rule, which this app has now paid for twice (see also "whoever
builds the numerator owns the denominator" in `minutes.js`): **a fallback that
applies to a subset while changing a global is a bug until the complement is
named.** `continue` in a loop that is also mutating shared state is where to
look for it.

### One live match read the whole league as last season (found and FIXED 2026-09-13)

Reported during GW4, with MUN v MCI in the second half: nearly every player on
0.3 to 0.5 xP, "the best eleven in the game projects 6.4 points", a recommended
eleven of 7.5, captain Szoboszlai "1.0 xP doubled", and recommendations paused.
The pause was right. The question was why the inputs had collapsed.

**Upstream was sane, and production served it unchanged.** The live API at
16:27 UTC: 657 elements; league starts 858, which is exactly 22 x the 39
fixtures that had kicked off; Szoboszlai 4 starts and 360 minutes; GW4 current,
GW5 next with ten fixtures and their difficulties. The production proxy returned
the same payload (cache miss, age 0). `event/4/live` showed Haaland with 45
minutes and one start in fixture 39, which had started and was not at full time.
No gameweek, fixture id, deadline or percentage was wrong anywhere.

**The chain, first wrong number first.**

1. FPL credits `starts` to the eleven named at kickoff and accrues `minutes`
   live, so the 22 starters of fixture 39 already carried their fourth start.
2. `seasonEvidence` bounded each player's starts by his club's PLAYED-OUT
   matches (`finished || finished_provisional`), which for MUN and MCI was 3.
   **This comparison is where the numbers became wrong**: 13 ever-presents "had
   started more matches than their club had played".
3. `IMPOSSIBLE_STARTS_QUORUM` is 12, so the payload was classified
   `previous-season` and `teamMatches` became `rules.totalEvents`, 38.
4. Once the baseline has retired no player declares `evidenceMatches`, so every
   player in the league fell back to 38. Szoboszlai: observed start rate
   4/38 = 0.105, pStart 0.098, xMins 8.9, GW5 xP 0.52 (the "1.0 doubled").
   The position start priors, pooled over the same denominator, fell to
   0.04 to 0.06.
5. Best eleven 6.35, top-median gap 0.59, so `projection_implausible` and
   `projection_collapsed` capped readiness at `display`.

| GW5, same payload | Szoboszlai | Haaland | Saka | Palmer | Raya | best XI | plan |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| as served, before the fix (denominator 38) | 0.52 | 0.43 | 0.56 | 0.43 | 0.44 | 6.35 | 9.1 |
| the same payload rewound to 15:29 UTC | 3.17 | 3.15 | 3.74 | 2.69 | 3.45 | 40.1 | 49.0 |
| as served, after the fix (denominator 4) | 3.22 | 2.90 | 3.79 | 2.73 | 3.52 | 39.8 | 50.0 |

**Why it started at 14:00 UTC on 2026-09-12, and why it came and went.** It
needs two things at once. The baseline must have retired (every club three
matches played, 2026-09-06): through GW2 and GW3 the overlay put the payload in
the previous-season shape ON PURPOSE, with every player declaring his own
denominator, so a 38 fallback reached nobody. And a match must be in play at a
club that has already played: the bound skips a club with nothing played, which
is why GW1's in-play state never tripped it. The first kickoff with both was
GW4's opening slot. Rebuilt from the live stats, window by window: Saturday
14:00 (five matches) put 73 players over the line; 16:30, TOT v EVE, only 11, so
that window was healthy; 19:00, SUN v ARS, 19; Sunday 13:00, COV v BHA, 13; 15:30,
MUN v MCI, 13. Each window healed itself at provisional full time, when the
played-out count caught up, so a manager saw sane numbers between matches and
garbage during them. Monday's LEE v NEW would have repeated it.

**Not a regression.** The quorum and the played-out bound date from 2026-08-15
(`8f46685`), the provisional count from 2026-08-21. The captured payload
collapses identically on the engine at `bccbb12` (2026-08-25) and at the commit
before #523 (2026-09-08). No September commit touched the path.

**A second trigger that had not fired yet: the two endpoints are cached apart.**
The proxy caches `bootstrap-static` for 10 minutes and `fixtures` for 30, and the
browser does the same again, so for up to half an hour after any kickoff the
fixture list can still call a match upcoming that the totals already include.
Counting kicked-off matches alone would have collapsed there too: that payload
pair, simulated, reads 6.4 again.

**The fix.**

- `lifecycle.js` gains `fixtureHasKickedOff` and `matchesKickedOffByClub`: the
  matches the totals COVER. `matchesPlayedByClub` stays the lifecycle question
  (which branch applies, baseline retirement, strength ratings), and the
  classifier now keeps the two apart.
- The impossibility bound is kicked-off matches plus
  `TOTALS_LEAD_TOLERANCE_MATCHES` (1). A club plays one match at a time, so one
  is the most a stale fixture list can trail; a real season boundary is off by
  tens, and a test pins that two matches still reads as one.
- Denominators are PER CLUB (`evidence.matchesByClub`), and a club whose
  starters are already credited with a match its fixture list has not caught up
  with is read over that match too, capped at one. `teamMatches` survives as the
  league's most, for display.
- The baseline overlay's `evidenceMatches` counts kicked-off matches, for the
  same reason.
- `normalizePlayer` runs every season count through `num`. Found by the bad-data
  sweep, not by the incident: counts served as strings concatenate in
  `positionPriors`, and the best eleven inflated from 39.8 to 65.9 with no
  readiness block.

**Why per club had to come with the rest.** The old single denominator was the
league's most played-out count. Counting kicked-off matches while keeping a
league maximum reads every club that has not kicked off yet against a match it
never played: in the ten-club Saturday slot, Raya's pStart moved 0.18 because
other clubs had kicked off. Per club, the most another club's kickoff moves
anyone is what the pooled position prior learns from it (0.037, identical at full
time), and a stale fixture list and the final whistle move nothing at all.

**Verified.** The app itself, served locally with the proxy answered from the
captured payload for team 3855835, reproduced the report exactly before the fix
("Recommendations paused", "Roll your transfer", 7.5 xP, captain Szoboszlai "1.0
xP doubled") and after it reads "Make 2 transfers", 50.4 xP, captain Barry "7.2
xP doubled", at 1280 and 390. The four states of the 15:30 window (rewound, as
served, fixture list lagging, provisional full time) read best eleven 40.3 /
39.8 / 39.8 / 40.2 and plan 50.1 / 50.0 / 50.0 / 50.4 with every probe invariant
ok. The 2025-26
replay (planner and hold) is byte-identical before and after, because the replay
declares every player's `evidenceMatches` and marks `started` equal to
`finished`; that is also why this is a data-handling fix and not a registry
experiment, since it cannot move a replayable decision.
`tests/live-match-window.test.mjs` fails 10 of its 15 tests on the pre-fix
engine (the five that pass are the guards that must hold either way: the
window count, the safeguard, missing inputs, the two-match lead), a league-wide-denominator mutant fails the 14:00 window, and a mutant
without the one-match lead fails all five windows.

**Why the suite missed it.** The only captured lifecycle states were GW1's, where
no club had played before its match was in play, which is exactly the condition
under which the bound was never evaluated. No payload anywhere in the estate held
a match in play at a club with matches behind it. The class is the one this file
keeps meeting: two counts that agree in every state the tests hold and disagree
in the one that happens every Saturday.

**The probe was red the whole time for an unrelated reason.** "The totals
describe a season, or are refused" failed on EVERY healthy in-season payload from
the day the baseline retired (a thin early-season payload is never `complete`),
so a real failure was indistinguishable from the standing one. It now accepts
`current-season`, and a new invariant fails any `previous-season` reading once a
gameweek has finished.

### "Plan unchanged" over "we are not showing a plan"

Both withheld branches in `app.js` rendered the same top-of-page notices as a
normal plan screen, and the plan-diff card asked only whether a diff had been
COMPUTED. It had been: the planner still produces a bundle in the refused
state, the diff still runs against the stored history, and the view then
refuses to show the plan it just described. So a recalculation on a refused
screen printed "Plan unchanged. Nothing that feeds the plan has moved since it
was last calculated." directly above "We are not showing a plan right now".

Neither notice was wrong on its own, which is what made it a STATE bug rather
than a copy bug, and why hiding the element would have been the wrong fix. The
rule is a property of each notice: `outdated`, the plan diff and "Plan rebuilt"
describe A PLAN and may only appear on a screen showing one, while the sample,
staleness and squad-warning banners describe the INPUTS and are true either
way. That decision now lives in `noticeKinds()` in `ui/plan-model.js`, pure and
unit tested, and `topNotices()` only turns the chosen kinds into nodes.

The refusal text was wrong in the same round: it appended "and until the first
matches are played there is nothing to project from" to an `evidence.message`
that already said the opposite ("This season is only 1 match old"). The generic
sentence is now used only before a ball has been kicked.

### The legacy snapshot, and why it is not simply thrown away

A version 1 (minutes-only) snapshot under `fplPlannerSeasonBaseline.v1` is
still read wherever one exists - the mechanism predates the discovery above
that no production browser ever wrote one, and a browser that keeps a complete
payload in some later pre-season will write one again. Deleting it on sight
would put such a manager back on a payload with no evidence at all, so it is
still read:
the minutes serve the minutes model, `rateMinutes` restricts every rate to this
season's own minutes (so a cleared numerator is never divided by a restored
denominator), the shrinkage layer resolves those rates to the position priors,
and readiness blocks transfers with `baseline_rates_missing`. If the resulting
pool is still inverted, `projection_inverted` withholds the lineup too - which
is what happens on the 2026-08-22 payload, and the test asserts exactly that
rather than a fixed level. `saveSnapshotIfBetter` replaces a version 1 snapshot
with the next complete payload regardless of season label, which is the upgrade
path.

### The trap that is still open

Withholding is not a repair of the projections underneath. With one match of
evidence and no baseline, the minutes model still ranks a player who has just
played below one who never has - the refusal is what makes it safe, not the
arithmetic. `season-rollover.test.mjs` asserts the two together: either the
payload is refused, or the asymmetry is gone. Whoever later makes this state
usable - a heavier price prior, a longer-lived baseline - fails that test until
the asymmetry is fixed too, which is the order the changes have to happen in.

**And it escaped once, by the door that section did not guard.** The baseline
path is not the refused path: a payload with a baseline standing in IS usable,
so the "either refused, or the asymmetry is gone" test never runs on it, and
the asymmetry appeared there in September 2026 for every player the baseline
had no row for (previous section). The invariant is not "refuse the states
where the arithmetic inverts"; it is "the arithmetic must not invert in any
state we plan from". Assert it wherever a plan is produced, not only where one
is withheld.

### Fact 3, answered 2026-08-28, corrected 2026-09-13: `entry_history.value` is the deadline MARKET value

`entry_history.value` is **the fifteen at their listed prices as of the frozen
gameweek's deadline, plus the bank**. Two separate properties, established on
two separate days:

- **Frozen at the deadline** (2026-08-28). It does not track daily price moves.
  Measured on the first overnight move of the season: Anderson (MCI) fell 6.5 to
  6.4 with nobody else in the fifteen moving, and `entry/3855835/event/1/picks`
  still served `value: 1000, bank: 0` while the fifteen at that day's `now_cost`
  summed to 999.
- **Listed prices, not selling prices** (2026-09-13). Team ID 1, GW4, fetched
  through the site proxy: `value` 1012, bank 0. The fifteen at
  `now_cost - cost_change_event` sum to exactly 1012; the reconstructed selling
  total is 1004. The 0.8 between them is eight players held since purchase
  below their listed price, each by 0.1 of sell-on fee (Calafiori bought at 5.6
  per the transfer log, listed 5.8, sells for 5.7; Palmer bought 9.5, listed
  9.7, sells for 9.6; and six more). The season's history rows read 1000, 1001,
  1007, 1012, which only a listed-price total produces for that squad.

**Why this was written up as "selling value plus bank" for two weeks.** Every
observation available was a FALL, and a player at or below his purchase price
sells for exactly his listed price (`sellingPrice` returns `now`), so the two
readings predicted identical numbers. A GW1 squad bought at start prices holds
no risers at all. The test fixture (999) and the sample dataset (1009) were
then both built as selling totals, so no test could tell the difference either,
and the check shipped comparing the wrong total (see the next section).

Consequences worth keeping:

- **Reconstructing selling prices per player is load-bearing, not defensive.**
  Trusting `value` would have the planner spending half the profit on every
  riser, money the manager does not have, and drifting further with every price
  move after the deadline.
- **`value` cannot validate the purchase-price reconstruction at all.** It
  carries no purchase prices, and no public endpoint serves a selling price, so
  a wrong purchase price is invisible to every number FPL hands out. What it
  can check is the fifteen and the bank.
- **The header shows the selling total, which is LOWER than FPL's own "Team
  value" whenever a riser is held.** That gap is expected. The display fix is
  "The header states what can be spent today" below.

### The value check compares like with like, in time and in kind (2026-09-01, 2026-09-13)

`value_mismatch` compares `value` against the fifteen priced the SAME WAY at the
SAME MOMENT:

- **Aligned to the current event** (`entry_history.event === currentEvent`):
  `sum(nowCost - costChangeEvent) + bank`. `cost_change_event` is the movement
  since the current gameweek's deadline, which is exactly the interval `value`
  was frozen across.
- **Otherwise** (an older gameweek's picks, which in the live flow means a Free
  Hit revert): no comparison. Nothing public prices each player at that older
  deadline, and the raw comparison at today's prices this used to make reported
  ordinary drift as a mismatch: on 2026-09-13 a real GW4 Free Hit (entry
  1068212) read "101.4 does not match FPL's squad value of 101.0" with nothing
  wrong, and the same banner reached every manager reverting from a Free Hit that
  week. The revert squad is FPL's own picks for that gameweek, so there was
  nothing for the check to catch.
- **Never once a transfer has been applied** for the gameweek being planned:
  `value` then describes a squad that no longer exists.

It got there in two steps, and each fixed one axis.

**Time, 2026-09-01.** The check compared a LIVE total against a total frozen at
the deadline, so one 0.1 fall put a banner on a page whose arithmetic was
perfect. Rolling prices back with `cost_change_event` fixed that, verified on
the owner's live payload ("99.8 does not match FPL's 99.9" before, silence
after). But it rolled back SELLING prices, and it was verified on a fall, where
selling equals listed, so the wrong kind of total passed.

**Kind, 2026-09-13 (audit E-2).** On live data the banner fired for almost every
manager: Team ID 1 read "Reconstructed squad value 100.4 does not match FPL's
101.2" with nothing wrong. The comparison now sums listed prices. The selling
total is still what the header shows and what transfers are priced from; it is
simply no longer compared against a number that does not contain it. The
message names the listed total it actually compared, and says the players or
the bank read here may not be the ones FPL holds, because that is now the only
thing a mismatch can mean.

Things to keep:

- **What the check still catches is a squad or bank that disagrees with FPL** (a
  transfer missing from the payload changes both). It no longer claims to catch
  a wrong purchase price, and in practice it never did: the selling comparison
  fired on correct squads, so its signal was noise.
- **Test the silence on a RISER, not only a fall.** `squad.test.mjs` "a riser
  held since purchase does NOT raise a value mismatch" builds `value` from the
  raw payload's listed prices and asserts no warning while the header stays at
  the lower selling figure; "a riser who moved UP since the deadline" covers the
  live Joao Pedro shape (`cost_change_event: 1`). Both fail on the pre-E-2
  engine. The exact-arithmetic fall test still picks a player at or below his
  purchase price, so a 0.1 fall moves the header by exactly 0.1.
- **Fixtures must carry FPL's real `value`, not the selling total.**
  `tests/fixtures/entry-picks.json` (and the GW5 history row) moved 999 to 1008;
  `data/sample/entry-picks.json` (and its GW12 history row) must read 1020, or
  the demo squad shows the banner.
- Verified against live Team ID 1 on 2026-09-13: the old engine emits the
  banner, the new one emits nothing, and the header reads 100.4 in both.

### A transfer existing is not a PENDING transfer, 2026-09-01

Pass 5 of the GW1 runbook was declared runnable the moment
`entry/{id}/transfers` stopped being `[]`. That was wrong, and the distinction
is worth keeping because it is invisible from the transfers payload alone.

`entry/{id}/event/{gw}/picks` is frozen at that gameweek's DEADLINE, so where a
transfer shows up depends on which side of the deadline it was made:

- **Made before its own deadline** - it is absorbed into that gameweek's picks.
  `transfers` and `picks` agree, `pendingTransfers({ transfers, gw })` returns
  nothing, and none of the reconciliation code runs. The account's only transfer
  (Lacroix out, Tarkowski in) was made at 2026-08-28T05:33Z against a 17:30Z
  deadline, so this is the state it produced.
- **Made after it** - it was expected to land on `transfers` while `picks`
  still describes the older squad, and pass 5 was built to test that
  divergence. **The public endpoints never show it** (measured 2026-09-13, see
  "What the public endpoints hide until a deadline"): a move is not listed
  until its own deadline, by which time that gameweek's picks contain it too.
  Pass 5 cannot run on live data as written, and `applyPending` is exercised
  live only in the minutes after a deadline while the bootstrap is still cached.

So the test for "can pass 5 run?" is not "is `transfers` non-empty". It is
whether the newest transfer's `event` is the gameweek being PLANNED and its
`element_in` is absent from the frozen picks.

What this cost: two boxes closed live (bank match; the -4 hit on a second
transfer, verified in the scenario sandbox), three checked and left open because
only the end state was observable, and one ("Check for changes" reporting a
change) untouched. The reconciliation itself is not unverified - `gw2-window` in
`e2e/lifecycle.mjs` drives exactly that shape - but it has never been seen
against live FPL, and before a deadline it cannot be.

### The header states what can be spent today, 2026-08-31

`squadValueTenths` is now always `sellingTotal + bankTenths`. The fallback to
FPL's frozen `value` survives in exactly one place: an in-season payload that
carried `entry_history` but no fifteen (`empty_picks`), where there is nothing
to reconstruct FROM and reporting the bank alone would say the manager owns no
players.

Why it had to change, in the owner's own words: "show me the reconstructed value
instead of the frozen one". The live shape that prompted it, 2026-08-31 - Enzo
Fernandez 7.0 to 6.9 after the GW2 deadline, `entry_history.value` still 999
against a reconstruction of 998 - is Fact 3 happening for the second time in a
week, which is the frequency that settled it: a snapshot frozen at a deadline is
wrong for most of the days a manager looks at it.

- **Nothing about affordability moved.** Transfers were always priced off the
  per-player reconstruction; the fallback only ever chose what was DISPLAYED,
  and it displayed the stale half. `scenario.js` and `backtest.js` already
  computed `sellingTotal + bankTenths` directly, so this also removes a
  divergence between the engine and the two callers that reimplemented it.
- **The check still fires.** Displaying the right number is not a reason to stop
  reporting that the two sources disagree; `value_mismatch` is unchanged.
- **The banner copy names the header.** It now says the squad value shown,
  transfers and affordability all come from the reconstruction, so the sentence
  explains a header that agrees with it rather than one that contradicts it.
- **Both figures print to one decimal.** The message divided by 10 raw, so a
  frozen 1010 rendered "does not match FPL's 101" beside a reconstructed
  "100.9".
- **The regression test is the divergence itself**, not the equality: the sample
  fixture is self-consistent, so a test built on it passes either way. The pin
  doctors `entry_history.value` by one tenth and asserts the reported value is
  the reconstruction and NOT the frozen figure. It fails on the pre-2026-08-31
  engine.

Verified in the browser at 1280 and 390 with the same doctored payload: header
SQUAD VALUE £100.9m against a frozen £101.0m (the old engine printed £101.0m at
both widths under an identical run), banner present and agreeing, no layout
change.

## Browser E2E, and why it exists here now

`apps/fpl-planner/e2e/` follows the trip-planner pattern
(`npm run test:fpl-planner:e2e`): raw CDP through `tests/browser/cdp.mjs`, no
framework and no dependency, real coordinate clicks so hit-testing is exercised,
waits on real application state, and a screenshot written only when a check
fails. Two things are specific to this app:

- **Readiness is fifteen rendered player cards**, not DOMContentLoaded, because
  the plan is computed in a Web Worker.
- **The whole lifecycle is served by INTERCEPTING the proxy.** `payloadsFor()`
  mutates the committed sample into pre-season, deadline-soon, GW1 locked, GW1
  live, GW1 finished or a GW2 transfer window, and the page clock is shifted so
  a deadline crossing needs no waiting. None of those states is reachable from
  `?demo=1`, which is why the interactive scenario shipped with green unit tests
  and was unusable: **every interaction bounced the user back to "Recommended"**
  because the selected view was derived from whether the squad held picks, and
  pre-season it holds none. A DOM test cannot see that; the state was correct
  and the view was wrong.

Suites clear this app's storage between blocks. A squad saved by an earlier
block is otherwise restored on boot, which is the feature working and the test
lying.

## Test-estate rules (hardened 2026-08-15)

An audit pass over the tests themselves, fixing the assertions that could not
fail and pinning the surfaces that had none. The rules worth keeping:

- **Performance budgets are CPU time with ONE owner.**
  `perf-live-size.test.mjs` owns the full-plan ceiling (`FULL_PLAN_BUDGET_MS`),
  `invariants.test.mjs` mirrors it (keep the two equal), and
  `perf-budget.test.mjs` deliberately asserts NO full-plan ceiling: the same
  number on its smaller pool was strictly dominated (320 players cannot breach
  a ceiling 587 are held under) and a duplicated budget constant is exactly
  what drifted in PR #374. The invariants budget was also the suite's last
  wall-clock timing assertion, and it flaked when the machine was busy, never
  when the planner was slow; it measures `process.cpuUsage()` now.
- **A count quoted from the docs must be derived from the source of truth.**
  `experiment.test.mjs` asserted `3 * windows * seeds = 45` after the fourth
  season qualified: a frozen fact that could never fail. It now derives the
  season count from `scripts/backtest.mjs KNOWN_SEASONS` and asserts the
  current 60, so it fails ON PURPOSE when the season list moves, which is the
  prompt to update the counts in README, this file and the registry.
- **The e2e lifecycle fixture no longer bakes a passed deadline into GW1.**
  Until 2026-08-22 `deadlineOffsetMs` put the PLAN gameweek's deadline 30
  minutes in the past for every GW1 state, so every one of those screens said
  "Deadline passed" for GW2 and any actionability assertion there was measuring
  the harness. GW1's own deadline is now the one in the past and GW2's is days
  ahead, which is the real shape of a transfer window; `lifecycle.mjs` asserts
  it (block 7b).
- **A silent skip is a coverage change nobody approved.** The archive-gated
  tests (`player-identity.test.mjs`, 4; `train-dedupe.test.mjs`, 1) each carry
  a guard that scans the file's own source for the gated-skip count and asserts
  the exact skip set for the machine's archive state: zero skips with the
  archive present, exactly the pinned number without it. One further skip is
  deliberate and self-reporting: `optimizer-consistency.test.mjs` skips a
  forced-inclusion class when the sample squad does not exercise it
  (data-dependent, worded in the skip message).
- **Nothing in a test reads the wall clock: not the fixtures, and not the
  assertions.** `pending-transfers.test.mjs` and `season-rollover.test.mjs`
  used `new Date()` for `fetchedAt`; both pin the sample's own capture time
  now, like every other file.

  The assertion half of the rule cost a red CI on 2026-08-31.
  `opening-baseline.test.mjs` called `gameweekLifecycle(gs)` with no `now`
  and asserted `planGw === 2`. Its fixtures carry the REAL 2026/27 deadlines
  (GW1 2026-08-21 17:30 UTC, GW2 2026-08-28 17:30 UTC), so the engine
  correctly began answering GW3 the moment GW2's deadline passed and the test
  failed from 2026-08-28 17:30 UTC onwards, on every branch, for good. Nothing
  had changed in the planner. Everything else in that scenario was already
  pinned to GW2 by hand (`buildStrength` `asOfGw`, `buildProjections`
  `gwFrom`/`gwTo`, `buildSquadState` `gw`, `plan.current.gw`), so the clock was
  the single input allowed to drift away from the rest of the test.

  It now pins `AS_OF = 2026-08-25T00:00:00Z`, the instant the file's own prose
  reconstructs. `season-lifecycle.test.mjs` and `ui-confidence.test.mjs`
  already did this; that call was the only unpinned one in the estate.

  How to check the class rather than the instance: run the suite with the
  process clock shifted a year ahead (`--import` a module that redefines
  `Date.now`). The old code fails under it, the fixed code passes. A test
  whose verdict depends on the day it runs is a test that will go red on a
  branch that did not touch the app.
- **`installDom()` at module scope must return its teardown** and register it
  with `after()` (the ui-combobox pattern): a leaked fake `document` reaches
  whatever the runner loads next in the same process. ui-pitch-markers,
  ui-manual-entry and ui-sandbox now do.
- **Module-scope state gets a fresh copy per test via a query-string dynamic
  import** (`import('.../scroll-lock.js?fresh=N')` in
  `ui-scroll-lock.test.mjs`): each specifier is a distinct module registry
  entry, so reference-counting tests cannot leak state into each other.
- **The proxy handler is drivable end to end by stubbing the GLOBAL fetch**
  (`netlify/functions/tests/fpl.test.mjs`): outside a Netlify Blobs context
  `fplStore()` throws, so every such request exercises the memoryStore
  fallback, and the four `x-fpl-*` response headers and the labelled 503 are
  pinned through the real default export. The handler's own catch around
  `serveFpl` is NOT reachable by injection (every constructible failure is
  already caught inside `serveFpl`); it shields future defects and is
  documented as such in the test file.
- **The availability env gate is pinned** (`availability-env-gate.test.mjs`):
  OFF unless `FPL_AVAILABILITY` is exactly `1` or `true`, and the suite fails
  loudly if the variable is exported in the environment running it, because
  every replay-driven test would otherwise measure the rejected arm silently.
- New rendered coverage, all under the mini DOM: the squad table's row model
  and sort (`ui-squad-table.test.mjs`), the charts including the "every charted
  number also appears as text" contract (`ui-charts.test.mjs`), the drawer's
  season-totals caption over the whole evidence enum
  (`ui-player-drawer.test.mjs`), and the dashboard cards that had none - hero
  (including exactly ONE "Deadline passed"), transfers in both shapes, why /
  why-not / renderWhyNot, future, alternatives, chip ledger arithmetic, status
  panel and the withheld view (`ui-dashboard.test.mjs`).
- E2E lifecycle assertion repairs, all verified 3x stable at 95/95: the
  "Check for changes" check was a ternary whose branches were identical (now
  `after && !before`), "says so exactly once" passed at zero occurrences (now
  `=== 1`), the made-transfer check built a regex from unescaped `web_name`
  values and was purely negative (names are escaped and a positive companion
  asserts a recommendation actually rendered), and the scenario captain reader
  ran the same `.find()` three times behind an always-true guard (now the
  vice reader's shape).

- **The e2e lifecycle fixture pins the PLAN gameweek's deadline to 30
  minutes ago for every GW1 state** (`deadlineOffsetMs = -30 min` on
  `planGw`), so those screens always say "Deadline passed" for GW2 and present
  a plan as actionable until the 30-second tick. Any assertion about
  actionability in those states is measuring the harness, not the app.

## What the 2026-08-22 site-wide audit found, and what pins each fix

Every defect below was confirmed in the browser against the production payload
or the e2e fixtures, then fixed with a regression that fails on the old code.

- **The baseline collapse (P1)** is the section above ("Restored, not merely
  refused"), plus `projection_inverted` in `readiness.js`.
- **A null or empty `entry/{id}/history` in-season** read as "no chips used,
  1 FT" and recommended a Wildcard to a manager who had already played his,
  because a 200 with a `null` body is a successful fetch. `historyIsMissing()`
  now names the state, `buildSquadState` offers NO chip on it and raises a
  `history_missing` warning, and readiness caps the ladder at `lineup`. The
  banner is titled by what it is rather than as a price mismatch
  (`squadWarningsBanner`). Pinned by `squad.test.mjs` ("a missing or empty
  season history in-season is flagged, and no chip is offered on it", "an empty
  history before the season starts is not degenerate"),
  `season-lifecycle.test.mjs` ("a missing season history holds the ladder at
  lineup") and the e2e block "a null season history is named on screen".
- **A pick the player list does not carry** produced
  `Cannot read properties of undefined (reading 'position')` behind the generic
  failure screen. `buildSquadState` throws `UnknownPlayerError` naming the ids,
  and `friendlyFailure` maps it (and the validator's own refusal string) to a
  sentence. Pinned by `squad.test.mjs` and the e2e "an unknown pick id is
  refused in a sentence".
- **Disconnect and Delete all left `fpl-planner:cache:entry/*`** (squad, bank,
  history, keyed by team id). Both now clear them, in storage and in memory
  (`entryCacheKeys()`, `fplApi.clearCache({ prefix: 'entry/' })`). Pinned by
  `ui-deletion.test.mjs` (the seed carries three entry-cache keys and a public
  one; the public one must survive) and the e2e "Delete all removes every
  fpl-planner:cache:entry/* key". **privacy.html needs the matching sentence.**
- **Wrong-typed settings** (`{"horizon":"x","risk":42}`, reachable by sync from
  an older version) hit the generic load-failure screen. `sanitizeSettings`
  validates each field against its closed set. Pinned by `ui-store.test.mjs`.
- **Every source `x-fpl-stale: true` under six hours was invisible**: the banner
  keyed off `data_age` alone. `staleSourcesBanner` renders the stale names while
  the plan still shows; past six hours the plan is withheld exactly as before.
  Pinned by `ui-dashboard.test.mjs` and the e2e stale block.
- **An empty fixture list** rendered "Roll your transfer" with a captain reading
  "No fixture, 0.0 xP". `assessData` now withholds the plan with a reason
  (`fixturesMissing`), judging the planner's own source list as well as the
  fetch layer's. Pinned by `ui-plan-model.test.mjs` and an e2e block.
- **An empty `picks` array in-season** rendered the pre-season "Build this
  opening 15" headline; `buildSquadState` raises `empty_picks` and the banner
  says the plan is a fresh build rather than advice about the owned team.
- **The History chart drew the best gameweek shorter than lower ones**: the
  caption was a flex sibling of the track, so a captioned column lost the
  caption's height. The cap now sits INSIDE the track, positioned on top of its
  own fill. Pinned by `ui-charts.test.mjs` (geometry: caps inside the track,
  fill heights monotone in value) and by a rendered-geometry e2e check.
- **Manual entry called a squad "legal so far" that could not be completed**:
  `squadLegality` computes the cheapest legal fill for the positions still short
  and says so when it exceeds the bank. Pinned by `ui-manual-entry.test.mjs`.
- **Swap mode had no exit**: the action bar carries a Cancel button and Escape
  backs out of a swap, an open picker or a selection.
- **A plan computed past its own deadline** read as actionable until the 30
  second tick. `computePlan` now schedules `reactToDeadline` on the next turn -
  inline it did nothing, because the caller still holds the busy flag
  `reactToDeadline` refuses to run under.
- **Live scores never refreshed by themselves** during a gameweek in play; the
  ticker now re-reads the live endpoint on its own TTL while the tab is visible.
- **a11y and mobile**: the History tables and the manual-entry results list are
  focusable scroll regions (`tabindex="0"`, `role="region"`); `.fpl-note > b`,
  the dimmed scenario cards and the transfer picker's heading (which inherits
  the site's `button { color:#555 !important }`) are pinned to readable tones;
  the deadline pill wraps as two phrases rather than three lines at 360; names
  in the five-wide and bench rows wrap instead of truncating; the sticky app
  header sits below the site's fixed 3.25rem header instead of under it.

Two things the audit reported that are NOT app defects, both proved by probe:

- **The axe contrast readings on the plan view** (86 to 139 serious nodes)
  come from scanning while `.fpl-view.is-active` is still fading in: axe
  composites ancestor opacity into every measurement. Waiting for opacity to
  reach 1 gives a clean scan on the same page. Any axe check in this app must
  wait for the fade (`settled()` in `e2e/audit-2026-08.mjs`).
- **The 1px document overflow at 390** is the site's shared `<header>`, which
  renders 391px wide in a 390px viewport on every page. The app root itself
  measures 390/390, which is what the app's own assertions check.

## The armband was ranked on inputs that were not comparable (fixed 2026-09-09)

A manager asked why Bruno Fernandes was vice-captain at 3.5 xP when Foden (3.8),
Isak (3.7) and Raya (3.7) were all in the same eleven. Nothing was stale, no
field was mismatched and no sort was wrong: the pitch and the armband read the
SAME `bundle.projections` at the SAME `plan.gw`. The armband is simply not
ranked on xP, and four of the things it IS ranked on were broken.

**1. Confidence was not season-aware, and contradicted the rest of the model.**
The tiers were cumulative-minute thresholds, `>= 900` high and `>= 270` medium.
Those are late-season numbers with no season attached. At gameweek 4 a club has
played three matches, so 270 is every minute there was: `high` is arithmetically
unreachable by anyone, `medium` means "never once substituted", everyone else is
`low`, and the captaincy penalty charged 0.30 points for the difference - larger
than the whole mean-weighted xP spread of a realistic eleven. It also
contradicted the minutes model that produced it: Foden held `pAppear` 1.000, the
highest appearance certainty in the eleven, while being charged the largest
uncertainty penalty available. Confidence is now the posterior standard
deviation of a Beta on the START rate over `evidenceMatches`, normalised by the
no-evidence prior sqrt(1/12). It is season-aware because `evidenceMatches` is,
it carries prior seasons through the baseline blend, and one start in one match
scores 0.18 rather than certainty. The tier survives, derived from the score at
even thirds, because `confidence.js` and the drawer read it.

**It deliberately does NOT fold in how much a player plays.** A settled fringe
player scores HIGH, because his start rate is one of the best-known numbers in
the model. That reads oddly until you remember the level already lives in
`pStart` and `pAppear`, which every consumer reads beside it and which
`captain.js` floors on before confidence is consulted. Charging the same fact
twice is exactly the incoherence this replaced.

**2. The ceiling was a step function.** `distQuantile` returns `offset + i`, an
integer, so at an upside weight of 0.25 the captaincy upside term moved in
0.25-point jumps. Bruno's ceiling of 8 against Foden's 7 was worth +0.25 while
their real projection gap was 0.24: a hair of extra threat was worth either
nothing or a full quarter-point. `distQuantileInterpolated` interpolates across
the bucket under the standard lattice continuity correction, CLAMPED to the
support - an unclamped version reported a ceiling of 0.35 for a player who
cannot play, whose distribution is all mass on zero. `distQuantile` itself is
unchanged and still correct; it is simply the wrong statistic to rank on.

**3. The same-club vice discount was wrong by a factor of about fifty, and the
archives could say so directly.** The constant assumed half a same-club vice's
value survives the captain not playing. Measured over 153,158 same-club pairs of
nailed players across the four season archives: P(team mate appears) 0.8830,
P(team mate appears | the other was absent) 0.8701, ratio 0.9854. The
different-club control over 3,110,050 pairs reads 0.9947, which is the
league-wide common cause. The effect genuinely attributable to sharing a club is
**0.9906**, and every season agrees (0.984 / 0.991 / 0.994 / 0.977). A captain
misses a gameweek far more often for reasons private to him than for reasons
that take his whole club with him. Now 0.95, which is the measured 0.9906 times
the 1.77% of team-gameweeks in an otherwise-full round carrying no fixture,
rounded down for squad-wide events the appearance record books against
individuals.

**4. The four tilts were unbounded.** Penalty duty, set-piece duty, fixture and
confidence spanned 1.4 points between them, enough to overturn 1.87 points of
projection at the 0.75 mean weight, while the module header called them
"deliberately small". Their sum now passes through tanh at a bound of 0.375,
which is half a projected point of authority: below that gap the tilts may
decide the armband, above it they may not. tanh rather than a clamp so there is
no edge for a candidate to sit on.

**And the UI never explained any of it.** `explain.js` had a
`captain_over_alternative` sentence that fires only when the CAPTAIN is
out-projected, and nothing at all for the vice. In the reported case the captain
happened to be top of the pitch, so the whole disagreement went unmentioned and
the only sentence about the vice restated the very number that looked wrong.
There is now a `vice_over_alternative` sentence, both sentences name the one to
three terms that measurably separated the two rather than a fixed list in a
fixed order, and neither fires when the armband matches the pitch order.

**Measured on the deciding instrument** (registry entry 26): +2.6 points a
window, se 2.3, t 1.13, 8W/3L/9T over 20 windows, all four seasons positive.
That is NOT a points win and is not claimed as one. Nine windows read exactly
+0.0, which is the number that matters: the change alters few decisions and
improves the ones it alters, unlike the sub-on corrections of entries 23 and 24
that were worth nothing while reshuffling half of all gameweeks.

**What was NOT changed, and why.** `subOnRate` still has no shrinkage, so one
substitute appearance in one non-start still returns exactly 1.0 and pins
`pAppear`. That is a real defect and it is why Foden reads 1.000. It had no part
in the complaint above: `pAppear` is not a term in the captaincy `value`. Where
it does reach the armband is the captain's fallback term,
`(1 - pAppear) * viceValue`, which a pinned captain collects nothing from.

## The subOnRate pin is closed as a points question (2026-09-09)

**Superseded 2026-09-16.** The bench model was replaced as part of the xP
calibration repair (registry entry 29, the section at the top of this file),
which was run with calibration as the objective and points as a registered
guard, at the owner's request. What follows is kept because it is still the
evidence that bench-model accuracy on its own does not move planner points.

Three fixes for it have now been measured on the deciding instrument and all
three are worth nothing:

| attempt | what it was | per window | t |
| --- | --- | ---: | ---: |
| registry 23 | positional shrinkage on the inferred rate | +7.9 | 0.93 |
| registry 24 | bounded empirical-Bayes estimator | +0.8 | 0.10 |
| **registry 28** | **the appearance record itself** | **+0.0** | **0.00** |

Entry 28 is the one that settles it, because it is not a rival model. It is
`playedMatches - starts`, counted from the same per-fixture record the replay
already holds, with no prior and no shrinkage in it. It does everything it was
supposed to do: the `pAppear` pin falls from 16.0% of players with minutes to
3.9% at 2025-26 gameweek 30, 31 players with 15+ starts and zero real substitute
appearances stop being modelled as certain to appear, and Brier improves in all
four seasons (0.1835 to 0.1750, 0.1898 to 0.1818, 0.1840 to 0.1728, 0.1861 to
0.1748). It is worth **one point across 60 trajectories**, +376 in one season
and -404 in another, 9 windows won to 11 lost, with a per-window standard
deviation of 39.7 against 10.5 for the captaincy repair on the same instrument.

So the correct reading is not "the fix does not work". It is that **`pAppear`
accuracy is not what limits this planner's points**, and four experiments have
now said so (12, 13, 23, 24 and 28 all improved a prediction metric and returned
nothing). Do not attempt a fourth fix for the pin as a points change.

The harms that remain are real and are NOT point-scoring harms, so each should
be fixed at its own site against its own evidence rather than routed through
`pAppear` again:

- `autosubValue`, `gkValue` and the `minutesRiskWeight * (1 - pAppear)` term all
  go identically zero for an eleven of pinned players, which is how the
  bench-order tie-break came to decide a recommendation by ascending player id.
- `chips.js`'s `BENCH_WEAK_P_APPEAR` gate (0.5) cannot fire for 41% of the pool
  owned by 5% of managers or more.
- The headline-xP semantics described elsewhere in this document.

The production half of entry 28 was never built. Accumulating real appearance
counts in the browser needs one `event/<gw>/live` fetch per finished gameweek
(654 players, ~460 KB each), cached as derived per-player counts; that is a
sound design and it is written down here so nobody re-derives it, but there is
no reason to build it for a change worth zero points.

## The words in "How sure is this plan?" (2026-09-15)

The confidence breakdown inside "Why this plan?" has had three sets of row
tags, and each replacement fixed a reading problem rather than a taste:

- **"For" / "Against"** read as truncated words, and "Against" overstated a
  close runner-up as an argument not to make the move.
- **"More sure" / "Less sure"** matched the old heading ("How sure is this?")
  but was a comparative with no reference, and under a pill that already said
  HIGH CONFIDENCE a column of MORE SURE, MORE SURE, LESS SURE read like the
  answer changing row by row. Worse, "Nobody in this eleven is injured... MORE
  SURE" reads as certainty about the SENTENCE, not as its effect on the plan.
- **"Supports" / "Weakens"** (current) names what the row does to the
  recommendation, reads correctly without the green/amber colour, and is
  narrower than the pill it replaced (88px for MORE SURE at 9.5px uppercase).
  Two pairs were rejected on the way: "Boost" (FPL managers read it as Bench
  Boost) and "Raises / Lowers" (bare verbs that need "confidence" beside them,
  the same cut-off reading as For/Against).

The heading became "How sure is this plan?" because "this" was ambiguous in a
section whose rows are about players and data. The band pills (High / Moderate
/ Low confidence, and "Recommendations paused") did not change.

A projected gameweek used to say "which the planner discounts to 85% of this
week's certainty" in the band row and "{v} as certain as this week" in its own
explanation bullet: a percentage beside the word certainty reads as a
probability, which `confidence.js` exists to refuse. Both now say "a projection
2 gameweeks ahead, so it is less certain than this week's plan", from
`plan.gwsAhead` (set in `planFromScored`, 0 for the current plan) through one
shared `projectionDistance()`. The distance is the reason's `value` (unit
`count`), not the discount: every reason's sentence must carry its own value,
and `tests/explain.test.mjs` sweeps every sentence for exactly that. The first
cut printed the distance while leaving 0.85 on `value`, and that sweep failed
it. The discount is still on the confidence factor as `certainty`. A stored
plan without `gwsAhead` gets the unnumbered sentence, with no value, rather
than a wrong number.

One nuance the tags cannot carry: the engine only ever SUBTRACTS confidence. A
"Supports" row scored zero ("no problem found"); it does not offset a
"Weakens" row, and the band is the sum of the penalties alone.

## Open questions / next highest-value work

**Ranked 2026-10-09, after the backend audit round (registry 35-45):**

1. **Let the deadline archive accumulate, then re-test on 2026-27.** Every
   verdict of the round rests on three seasons, and several mechanisms
   (ruled-out return dates, the 0.75 return-week availability, the captain's
   tilts, loan clauses) cannot be replayed from the community archive at all.
   The archive (`scripts/archive-snapshot.mjs`) starts producing a fourth,
   flag-bearing production season the day it merges; the scorecard reads it.
2. **The banked-transfer value table (entry 38)**: +7.0 a window, t 1.76,
   positive in every season. First in line when a fourth season exists.
3. **Recency without the churn (entry 37)**: the best prediction gain ever
   measured here lost on points through twice the hits. Try it on who is
   bought and fielded only, or with the hit margin re-measured under it.
4. **Defensive actions by fixture (entry 40)** was accepted on one season;
   re-test on 2026-27.
5. The search proxy prices a spent transfer at `ftValuePoints` 1.2 and a hit
   at 1.5 while the planner uses 0.6 and 2.0; the shortlist protection makes
   it harmless today, and aligning them is a model change for the registry.
6. Blob keys per manager and gameweek: pruned daily since 2026-10-10
   (`netlify/functions/fpl-cache-prune.mjs`); watch its first runs' log line
   for the size of the backlog it clears.

The ranking below is the 2026-08-12 one, kept for its closed items.

Ranked 2026-08-12, evening, after 2025-26 qualified (entry 15), bonus closed
(entry 16), the defcon denominator landed (entry 17) and the prior-weight sweep
read out (entry 18).

0. **The xP calibration repair shipped 2026-09-16** (entry 29) and moved
   several items below: production now carries a previous-season prior all
   season (item 1's production-path question is answered by construction), the
   bench model was replaced (item 5), and the replay runs production's regime,
   so every earlier minutes and prior-weight measurement describes a regime the
   app no longer runs. Its remaining weaknesses are listed at the end of that
   section; the largest is that the archive has no injury flags.
1. **The prior-weight family is PARKED** (entries 18, 20, 21; two
   pre-registered inconclusives). The decay hypothesis was disconfirmed by
   diagnosis: implied K is 1-5 equivalent matches at every m in every season
   pair, flat. The derived small weight then failed its primary (t 0.52 with a
   2023-24 collapse), and the durable discovery is that per-season optimal
   weights genuinely differ (2023-24 wants K~19+, 2025-26 wants K~2-5) through
   a channel start-rate persistence does not see. Reopening requires (a) a
   fifth season, or (b) finding the 2023-24 channel first - candidate suspects
   are xG/xA rate quality and opening-15 construction. The production-path
   contrast (light prior vs none) has now read +14.5 to +15.6 a window at
   t 1.5-1.7, positive in every exposed season, twice - consistent evidence,
   below every registered bar.
2. **Multi-season player-history features**, unblocked by `code` identity and
   the evidence-denominator fixes. One mechanistic feature at a time; each must
   say what decision error it fixes and how it changes ORDER. Prerequisite if
   the training pipeline gets involved: fix `buildTeamHistory`'s name-vs-index
   club join (two features identically zero).
3. **Transfer round-trip churn pricing at the `planner.js` objective level**
   (the searchTransfers version filters rather than decides; measured and
   rejected, see `experiments/transfer-churn.md`). Derive what the planner
   fails to price before constructing an experiment.
4. **The top-decile question is WORKED, not open** (entries 12, 13, 16): both
   measurable components have verdicts (assists REJECT for reranking the wrong
   way; bonus REJECT-CLOSED with the held-out season voting it down). The
   residual (cards over-penalized ~15%) is below the instrument's resolution.
   Any new candidate must first pass the entry-12 order test: a level
   correction cancels out of every ranking and only crosses hit/chip
   thresholds.
5. **`pAppear` pins at exactly 1 and kills the auto-substitution model**
   (found 2026-09-03; the first fix REJECTED 2026-09-04, registry entry 23).
   `subOnRate` is the one rate in `minutes.js` with no shrinkage, so a full
   previous season of minutes produces certainty: 66 of 505 playable players and
   41% of the pool owned by 5%+ of managers, and eleven of eleven outfield
   starters for the team that surfaced it. `autosubValue`, `gkValue` and the
   minutes-risk term all read zero. Shrinking the rate fixes the calibration
   outright and wins no points (t 0.93, two of four seasons negative), so the
   open question is now sharper, not closed: **does this defect cost points at
   all, or only calibration?** Diagnose by measuring how often a correction
   changes the eleven, the armband or the transfer rather than the numbers - the
   evidence so far says rarely, which would make it a level correction of the
   kind entry 12 says cancels out of every ranking. Fixing the contaminated
   `benchMinutes` estimator was tried too and also REJECTED (entry 24, arm D:
   t 0.10, sign test 1.00). **The question is now answered: it costs
   calibration, not points.** Arm D changes the recommended plan in 52-87% of
   gameweeks and the eleven in 45-71%, moving 1.3-1.9 players, for zero net
   points - so the decisions it changes are near-indifferent and the churn is a
   cost. Any further attempt should be a DATA change (accumulate appearances
   from `event/<gw>/live`) rather than another estimator. Do not remove
   `minutesRiskWeight` on the double-charge argument: tested, and the planner
   then cannot name a vice-captain (`vice_missing`, 3 of 120 cells).
6. **Bookmaker odds stay deferred** (owner decision; `odds.js` inert). Every
   correctness round so far has been worth more than any unproven external
   signal.

Known and deliberately unfixed:

- **Historical seasons now replay under the rules they were played by**
  (registry entry 14): per-season chip catalogues with verified wildcard
  windows, one FH/BB/TC each through 2024-25, the 2-transfer bank before
  2024-25, chip weeks not banking before 2024-25, and 2022-23's unlimited
  transfers at GW17 (the World Cup break). `scripts/backtest.mjs
  historicalRules` owns the season table; the engine reads `maxFreeTransfers`,
  `chipPreservesBank` and `unlimitedEvents` off the rules object with defaults
  that ARE the live game, so a payload that never heard of the flags behaves
  identically. Chip-strategy experiments are unblocked. Chips-on totals from
  before this fix were measured with three chips those seasons did not have.
- **Do not run `npm test` while an experiment is running.**
  `tests/perf-budget.test.mjs` budgets full plan generation, and eight worker
  processes saturating the machine push it over. Two failures chased on
  2026-08-12 were entirely that; the same suite passes completely on an idle
  machine. (No literal test count here on purpose: the count moves with every
  added test and a stale number reads as a discrepancy. The 3211-vs-3215
  confusion of 2026-08-12 was exactly this, four regression tests landing
  between two measurements.)

- The counterfactual minutes sentence compares only the DIRECT pair; knock-ons
  can bring in near-zero-minutes players while the sentence says "level".
  (Behaviour change, do it on purpose.)
- `projectMinutes` reads each player over his own club's kicked-off matches
  (`evidence.matchesByClub`), so a game in hand no longer understates a club's
  start rates.
- `buildTeamHistory` in `scripts/train-model.mjs` keys clubs by NAME and is
  queried with a season-scoped club INDEX, so two of twenty-four declared
  features are identically zero. Reaches no user (`engineConsumes: []`).
- **The weeks after the baseline retired were a low-evidence regime** (2026-09-12
  audit, F2), and the tapered retirement that audit proposed is what shipped on
  2026-09-16 in a stronger form: the baseline no longer retires at all, it is a
  prior whose weight falls as matches accumulate, per stat and position
  (entry 29).

## A Free Hit squad is RENTED, and the planner has to hand it back

A Free Hit team exists for one gameweek. At the next deadline FPL restores the
squad the manager had at the start of the gameweek he played the chip in, and
the transfers made under it are discarded with it.

`entry/{id}/event/{fhGw}/picks/` therefore returns a rented fifteen with
`active_chip: "freehit"`, and `buildSquadState` read it as the squad the
manager owns. `app.js` fetches picks for `currentEvent` and plans `nextEvent`,
so the gameweek AFTER a Free Hit was planned entirely from players the manager
no longer had. Reproduced against the live payloads: the plan sold two players
he did not own, kept six more, and `validatePlan` against his real squad
returned eight violations (`transfer_out_not_owned`,
`transfer_in_already_owned`, `squad_transfer_mismatch`, two `transfer_count`,
two `money_arithmetic`, `affordability`). Nothing in the suite could see it:
before this round no test in `apps/fpl-planner/tests` mentioned `active_chip`
at all.

**What the fix does.** `app.js` detects the chip from the picks payload's
`active_chip` OR from `history.chips` (the durable record, so a reload, a
forced refresh and a restored session all behave alike) and fetches
`event/{fhGw - 1}/picks`, which is the squad the chip reverts to.
`buildSquadState` takes it as `revertPicks` and plans from it, taking bank and
squad value from the SAME payload the fifteen came from. `state.picks` keeps
the Free Hit team deliberately: those are the players actually scoring this
gameweek, which is what the live pitch must show.

**Three behaviours, not one:**

| situation | behaviour |
|---|---|
| Free Hit behind us, revert squad readable | plan from the persistent squad, `free_hit_reverted` notice |
| Free Hit behind us, revert squad unreadable | `free_hit_squad` warning, readiness capped at LINEUP, no transfer or chip advice |
| the Free Hit gameweek is itself the one being planned | no revert: that team is the right one for that week |

The unreadable case matters because the alternative is planning against a squad
the manager does not keep, which is exactly the bug.

**Two smaller things the same rule implies.** Transfers recorded against a Free
Hit gameweek did not persist either, so `reconstructPurchasePrices` now ignores
them (`ignoreGws`); left in, a player who was both owned and rented took the
rented price and every affordability figure inherited it. And the free-transfer
arithmetic needed nothing: `replayTransferState` already reads `history.chips`
and treats a Free Hit week as free.

**Not touched, deliberately:** `projectedSquadState` in planner.js already
implements the same revert for a Free Hit the planner RECOMMENDS in a future
gameweek (`const revert = prevPlan.chip === 'freehit'`). The semantics were
always known; the gap was only at the input boundary. A wildcard is explicitly
not reverted, because a wildcard rebuilds the permanent squad, and there is a
regression test saying so.

## The proxy edge cache has to honour the deadline window (fixed 2026-09-13)

`netlify/functions/fpl.mjs` sends `Netlify-CDN-Cache-Control: public, max-age=N`
on a fresh 200 so Netlify's edge can answer repeats without invoking the
function (added 2026-09-07, F11). Stale copies, errors, 404s and every 429 are
`no-store`, and `Cache-Control` to the browser stays `no-store`.

- **The edge ignored the pre-deadline collapse (2026-09-12 audit Q-1).**
  `edgeCachePolicy` asked `ttlSeconds()` for the TTL with `nextDeadline: null`,
  so it always got the base TTL: `max-age=600` for bootstrap-static (fixtures
  1800, entry 300) in the six hours before a deadline, while the function and
  the browser both collapsed to 120 s. A copy the edge repeats is never
  re-judged by the function, so for up to ten minutes of the window the CDN
  could hand out prices and team news the rest of the stack considered expired.
- **The fix: the edge window ends before the data outgrows the TTL the function
  would apply at that moment.** `serveFpl` now returns the `nextDeadline` it
  judged a fresh answer against (the stored `meta:next-deadline` on a hit or a
  non-bootstrap miss, the bootstrap body itself on a bootstrap miss), and
  `edgeCachePolicy(result, now)` uses it. Inside the window: `120 - age`. Before
  the window, when it opens inside the copy's base lifetime: until the window
  opens or `120 - age`, whichever is longer, never past `base - age`, so a copy
  stored at 6 h 01 m is not carried into the window at 30 minutes. No deadline
  known: base TTL, which is also what the function applies. The rule is pinned
  as an invariant in `netlify/functions/tests/fpl-edge-cache.test.mjs` (every
  path class, many ages and deadline offsets, every second the edge may serve:
  data age stays below `ttlSeconds` at that second), plus boundary cases just
  either side of the 6 h mark and handler-level header checks.
- **`x-fpl-age-seconds` is frozen on an edge-served copy; the client adds
  `Age`.** The header is computed when the function answers, and the edge
  repeats it verbatim. Observed on production 2026-09-13, before the fix and
  outside any deadline window: `cache-status: "Netlify Edge"; hit; ttl=529`,
  `age: 18`, `x-fpl-age-seconds: 53`, i.e. a copy 71 s old labelled 53 s, from
  a store at `max-age=547` (600 minus the 53 s the blob copy already had).
  Most repeats in that probe were `fwd=miss` (different edge nodes), so hits
  are intermittent, not absent. Shortening the edge window cannot make a frozen
  number honest without making the edge nearly useless, so the honest layer is
  the client: `js/data/api.js` now takes `x-fpl-age-seconds + Age` as the data
  age at receipt. Both are server-side durations, so the "Two different ages"
  rule above (never subtract a server timestamp from the device clock) still
  holds. A response the edge forwarded to the function still carries a small
  `Age` (2 and 4 s on two fresh misses measured 2026-09-13, both with
  `x-fpl-age-seconds: 0`), so the shown age can be over-stated by a few seconds,
  never under-stated; a missing or junk `Age` is treated as 0. Cache EXPIRY in
  the browser is unchanged (local receipt time).
- **Back-to-back requests can both miss the blob cache (observed 2026-09-13).**
  `fplStore()` opens the store with Netlify Blobs' default eventual consistency,
  so a read shortly after another instance's write may not see it yet: two
  bootstrap-static requests 3 s apart were both `x-fpl-cache: miss` with their
  own fresh `x-fpl-fetched-at`, and a request 70 s after a miss was a `hit` on
  the copy that miss wrote (`x-fpl-age-seconds: 68`). Each extra miss is one
  upstream fetch and one metered quota unit, limited to the first minute after
  a copy expires; what is served stays correct. Left unchanged (only the edge
  window was in scope for Q-1); `getStore({ name, consistency: 'strong' })` is
  the lever if the miss volume ever matters.
- **What bounds staleness now, inside the window:** edge at most `120 - age`,
  then the browser at most 120 s of its own, so a planner screen inside the
  window shows data at most about four minutes old, and says how old.
- Verify after deploy with two or three
  `curl -sD - -o /dev/null -H 'Origin: https://shevato.com' 'https://shevato.com/.netlify/functions/fpl?path=bootstrap-static'`:
  on an edge hit, `ttl` (from `cache-status`) + `age` + `x-fpl-age-seconds`
  is the data age at the end of the edge window and must never exceed 600
  outside the window, or 120 inside it (the probe above: 529 + 18 + 53 = 600). `Netlify-CDN-Cache-Control`
  itself is consumed by the edge and never reaches the client, so read it from
  the `ttl=` value or from a local handler test, not from the response.

## No JSON file backup (2026-11-30)

FPL Planner deliberately has no JSON export/import (root README, "JSON import
and export"). Its only input is a team ID and three settings (horizon, risk,
last view); squads, fixtures and prices are fetched from FPL. The plan history
(`fplPlannerPlanHistory`) is the one thing re-entering a team ID does NOT bring
back: it is the planner's own past recommendations, carried by sign-in sync,
and on a signed-out device it lives only there. That loss was judged
acceptable because it is a record of output for comparing plans within a
season, not anything the user entered. Reconsider if the app gains
user-authored data or the history becomes something people rely on.
