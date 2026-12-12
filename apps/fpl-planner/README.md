# FPL Planner

**Enter your Fantasy Premier League Team ID and get one plan for the gameweek: the transfers to make, whether to take a hit or roll, who to captain and vice-captain, whether to play a chip, and the eleven to start. Every recommendation is explained from the numbers that produced it.**

Data comes from the public Fantasy Premier League API. This app is not affiliated with, endorsed by, or connected to the Premier League or Fantasy Premier League.

## How it works

You give the app one number. Everything else is read: your squad, bank, squad value, transfer history, chips played, overall rank, plus the whole player database and fixture list. The engine then rebuilds the state that FPL does not hand out directly, projects points per player per gameweek, and searches for the best legal, affordable plan.

Plans are scored over a rolling horizon, and the default is **5 gameweeks**. It was 3 until 2026-08-12, on evidence measured with a replay that could not represent expected minutes; on the deciding instrument (paired trajectories read as windows, chips off; 15 windows on the three seasons then replayable) horizon 5 beats horizon 3 by 21.6 points a window with a t of 2.32, winning 11 windows to 4 and gaining in every season then measurable. Horizon 8 also beats 3 but by less, so 5 is an interior optimum rather than "longer is better". Full-season replays WITH chips read +66 for horizon 5 while losing two seasons of three, which is the weakest instrument in the project and is reported rather than acted on. The tables live next to `DEFAULT_HORIZON` in `js/engine/planner.js` and in `experiments/registry.md` entry 9. Settings offers 3, 5 or 8.

### The FPL API, and what it does and does not give you

- It is fully public: **no key, no account, no credentials**.
- It sends **no CORS headers**, so a browser on shevato.com cannot call it. Every read goes through `netlify/functions/fpl.mjs`.
- After a **Free Hit** it hands back the rented team, not the squad you keep.
  `entry/{id}/event/{gw}/picks/` for a Free Hit gameweek carries
  `active_chip: "freehit"` and the fifteen you rented for that week only. The
  app detects that (from the payload or from `history.chips`, so a reload and a
  refresh behave alike), fetches the previous gameweek's picks, which is the
  squad the chip reverts to, and plans from those. If it cannot read them it
  says so and withholds transfer and chip advice rather than planning against a
  team you do not own. The live pitch still shows the Free Hit team, because
  those are the players actually scoring.
- It does **not** publish selling prices. `now_cost` is the wrong number to spend against: FPL takes half the profit on any player who has risen since you bought him. Purchase prices are reconstructed from `entry/{id}/transfers` and the sell-on rule is applied on top (`js/engine/squad.js`). A player never bought by a transfer is priced at his season-start price, exact for a squad built before GW1; for a squad built later (`entry.started_event` > 1) the price paid is published nowhere, so the app reads those players' `element-summary` histories and uses the lower of the start price and the lowest listed price up to the joining gameweek, which understates a sale in every case the public data can show (a price that dipped and recovered between two fixtures before the manager joined is recorded nowhere, and can leave the floor up to 0.1m a player above what was paid).
- Its `entry_history.value` is the fifteen at their **listed** prices plus the bank, as a **snapshot frozen at that gameweek's deadline**: it is not what the squad would sell for, and it does not move when prices do. SQUAD VALUE in the header is therefore the reconstructed total (the fifteen at their selling prices, plus the bank), which sits below FPL's figure whenever an owned player has risen since purchase. The `value_mismatch` check compares like with like: the fifteen at their listed prices rolled back to the deadline with `cost_change_event` (raw listed prices when the picks are not the current gameweek's), plus the bank, against `value`. An owned riser and an ordinary overnight move are therefore silent, while a squad or bank that disagrees with FPL (a transfer missing from the payload) is reported. It checks the fifteen and the bank only: `value` carries no purchase prices, so nothing FPL serves can validate the selling-price reconstruction. The frozen figure is used for display in one case only: an in-season payload that arrives with no picks, where there is nothing to reconstruct from.
- It does **not** publish your free transfer count. That is replayed from `entry/{id}/history` by `js/engine/transfer-state.js`, the ONE module allowed to know the transfer arithmetic: unlimited before the GW1 deadline (a state, not a number), then 1 per gameweek, rolling to a cap of 5, with wildcard and free hit weeks preserving the banked count and consuming that week's +1 (the next gameweek starts with exactly what was banked before the chip; a chip-week +1 showed entry 3855835 two free transfers when FPL said one, fixed 2026-10-09). Every other module (planner, transfer search, chips, replay, UI wording) consumes it rather than re-deriving it; the off-by-one that lived in the scattered copies contaminated every replay until 2026-08-11.
- It does **not** show a gameweek's transfers or chip until that gameweek's deadline. `entry/{id}/transfers` and `history.chips` list a move or an activated chip only once its deadline has passed (measured 2026-09-13), so transfers made, or a Wildcard or Free Hit activated, for the gameweek being planned are invisible to the app. See "The squad you own, not the squad you fielded".
- It **does** publish its own short-term price-change predictions, per player, and the app reads them rather than calling any predictor site. `price_change_percent` is signed progress towards a change, `price_change_projections` is three entries (`offset` 0, 1, 2 = tonight, tomorrow, the day after) of `projected_percent` and an integer `likelihood`, `price_change_locked_until` marks a player who recently moved and cannot move again yet, and `price_change_calibrating` says the prediction is still settling. `game_config.settings.price_change_deadlines` gives the exact moments changes are applied, so no time of day is ever hardcoded. See "Price changes" below.
- Two rules genuinely are not in the payload and are the only hardcoded ones, both in `js/engine/rules.js` with a comment saying so: the defensive-contribution thresholds (10 actions for a defender, 12 for a midfielder or forward) and the 4-point transfer hit. Everything else, including the scoring table, squad size, budget, club limit, sell-on fee, free-transfer cap, position limits, chip windows and the season label, is read from `bootstrap-static`.

### Price changes

FPL moves player prices by 0.1m overnight, and the direction matters twice over:
buying a player the night before he rises costs a tenth more, and holding one
through a fall loses a tenth of team value (a fall is passed on in full, while
FPL takes half of any profit on a rise, see `sellingPrice` in `js/engine/rules.js`).

**The source is Fantasy Premier League itself.** No third-party predictor is
called. The public predictors were measured against these fields on 2026-09-05:
LiveFPL's `progress` matched `price_change_percent` with a median absolute
difference of 0.00 percentage points across all 653 players, so it is re-serving
the same numbers and adding a dependency would buy nothing.

`js/engine/price-change.js` is the ONE module that interprets the raw fields;
nothing else knows the arithmetic. It produces a display model with a direction,
the earliest window that crosses, a confidence tier, and the lock and
calibrating states.

**The ±100 threshold is measured, not assumed.** Two snapshots either side of
the 23:00 UTC window on 2026-09-05 showed that applying `|projected_percent| >=
100` at offset 0 predicted exactly the 2 rises and 12 falls that then happened:
**14 out of 14, no misses and no false positives.** It is a named constant,
never a literal in a caller.

**Two things are still inferred rather than documented**, and are marked as such
in the code:

1. **The likelihood scale.** `likelihood` is an integer in -5..+5 whose sign
   tracks direction. It is treated as an ordinal CONFIDENCE TIER (strong /
   moderate / slight) and is never rendered as a probability, because FPL never
   published one.
2. **The offset calendar.** Offsets 0/1/2 are consecutive change windows, and
   which wall-clock moment each is comes from `price_change_deadlines`.

**`price_change_hourly_rate` is deliberately unused.** Its units were measured
on the same two snapshots (`rate / ~2270` is percentage points per hour), but
that is a ballpark from a window crossing a change event, and it is not needed:
`price_change_projections` is first-party, carries its own confidence and
answers the question directly. Nothing extrapolates from the rate and
`normalize.js` does not carry it. This is a closed decision.

**The demo shows it.** `data/sample/bootstrap.json` carries the fields, so
`?demo=1` demonstrates the feature rather than hiding it. The states are spread
deterministically by player id (`id % 30`): slots 0 to 5 carry a projected
change, a lock or a calibrating prediction, and slot 29 is near a change
(Foden's live 2026-09-15 numbers, a near fall, where `id % 60 === 59`, and a
near rise otherwise). That leaves 76.6% of the sample with nothing to show
anywhere, which keeps the demo honest about how rarely prices actually move. On
the default demo plan Garner's outgoing side carries the near chip.

**Where it shows.** A compact chip under the price on each transfer side, and a
"Price change" section in the player drawer. The chip appears only when a
crossing is actually projected (or, on a transfer card, nearly projected; see
below), never for the hundreds of players drifting in the middle. A player FPL
has locked reads "Price locked" and never claims a move the game forbids; a
calibrating one is hedged and never marked urgent.

**Near a change, on the transfer card only.** The ±100 edge is hard, so a player
projected at -99.7% by the last window before a deadline looked exactly like one
drifting at -3%: Foden on 2026-09-15, suspended and sold by 97k managers. A
transfer side now carries a quiet "↓ Near fall in 2 days" chip when a projection
reaches `PRICE_CHANGE_NEAR` (90) without crossing, naming the window that comes
closest rather than the earliest. Its tooltip gives the approach as a distance
("99.7% of the way to a fall") and says no change is projected. It is gray like
the locked and calibrating chips, never urgent, passes the same lock gate as a
crossing, and never reaches `priceUrgency` or the tie-break, because FPL projects
no move. 90 is a presentation choice rather than a measurement: on that day's
payload it added 18 players to the 48 projected to cross, where 80 would have
added 50 and 50 would have added 155. The pitch, squad table and sandbox cards
do not ask for it; `priceChangeChip({ near: true })` is the transfer card's
opt-in.

The raw current progress is deliberately NOT put on the card. It is the drawer's
number, and on its own it ranks players the wrong way: that day Foden sat at
-62% and Gabriel at -69%, heading for -99.7% and -71%, and 84 of the 148 players
at ±50% or more would not reach ±90% within the three published windows.

**Urgency is asymmetric.** Buying a riser and selling a faller are the two cases
where waiting costs money, and only those are highlighted. Selling a riser or
buying a faller is shown in the same quiet style, because what those argue for is
waiting.

**How it affects the recommendation, and how far.** It is a TIE-BREAK, and the
bound is structural rather than a matter of tuning. The price signal never enters
`score`, the number the app shows and explains; it lands in a separate
`sortScore = score + adjustment` with `|adjustment| <= priceUrgencyCap`, which is
a tenth of `ftValuePoints` (0.12 points). Because it is a bounded additive key
rather than a "reorder within a band" comparator, the sort stays a valid total
order, and a candidate can only ever be promoted over one at most 0.24 points
better, which is deep inside the model's own error. A plan that is genuinely
better on expected points cannot be displaced. The roll (zero transfers) is
adjusted by exactly zero, so the signal can never talk a manager into a transfer.
Locked and calibrating players contribute nothing to a decision even while they
still display. Full reasoning is in the header of `js/engine/transfers.js`.
One limit on that, measured 2026-10-09: `sortScore` exists only inside the
transfer search. `buildPlan` re-scores the search's shortlist and ranks it on
the objective alone, so the price signal can decide which near-equal candidates
reach the shortlist and break an exact tie (the sort is stable), but it never
reorders the final ranking.

**The horizon is three days, not five gameweeks.** FPL projects offsets 0, 1 and
2 and no further, and nothing invents a price beyond them. The future-plan copy
says exactly that: near-term official signals are used, later gameweeks assume
prices unchanged.

### Transfer timing experiment

The timing experiments and prototype explanation are preserved in an
[offline research patch](experiments/transfer-timing/README.md). The live
planner and dashboard use their original source. The research patch is loaded
only by applying it explicitly in a disposable checkout.

### Pre-season

The 2026/27 season kicked off on 2026-08-21 and GW1 was finalised on 2026-08-25
(see `GW1-RUNBOOK.md`), so the normal in-season import path is what runs today.
What follows describes the pre-season state the app still has to handle, both
between seasons and for anyone loading the app before a new season's GW1.

Before a season starts, no event carries `is_current` and `entry/{id}/event/{gw}/picks` returns 404 for every gameweek, so **no real squad can be imported**. That is a normal state, not an error: `buildGameState` reports `seasonStarted: false` and `currentEvent: null`, `buildSquadState` returns a `source: 'draft'` squad state with the full 100.0m budget, and the app routes to the pre-season squad builder. When GW1 goes live the normal import path takes over with no code change.

A pre-season squad exists in two encodings: the optimizer's draft (`source: 'draft'`, no picks, the budget in the bank) and a typed or snapshot-restored squad (`source: 'manual'`, the fifteen held as picks with the change in the bank). Everything that shows pre-season money reads it through `openingSquadMoney` in `engine/squad.js`, and every "is this a draft?" question outside the transfer search treats both sources as the opening squad, so the two encodings can never tell different stories on screen (FINDINGS, "The two pre-season encodings").

To exercise the in-season experience today, load the app with **`?demo=1`**. See "Sample data" below.

## Layout

```
apps/fpl-planner/
  README.md              this file: what the app is and how it works
  FINDINGS.md            accumulated engineering knowledge; read before working here
  index.html             app shell (SEO head, shared chrome, root wrapper)
  css/styles.css         all app styling, scoped to .fpl-planner-app
  js/
    app.js               UI orchestration: boot, load, run, render, persist
    worker.js            plan computation worker (and "why not" answers)
    ui/dom.js            element helpers, card and disclosure shells
    ui/format.js         display formatting (points, money, relative time, countdown)
    ui/plan-model.js     pure readers over a PlanBundle, plus the worker wire shape;
                         which notices show (noticeKinds), including the
                         informational club-limit notice for a squad a club
                         change put over three from one club (inheritedClubNotice)
    ui/store.js          the four localStorage keys, team-id validation, plan versions
    ui/plan-runner.js    worker lifecycle with an inline fallback
    ui/parts.js          banners, the sample-data label, staged loading
    ui/dashboard.js      hero, transfers, chips, pitch card, why, future, alternatives, status
    ui/pitch.js          formation rows, bench order, player cards
    ui/charts.js         SVG/HTML column chart, trend line and sparkline (no libraries;
                         every charted number also appears as text nearby)
    ui/squad-table.js    the squad as a sortable table, the pitch's alternate view
    ui/player-drawer.js  modal player drawer: projections, minutes, points breakdown,
                         season totals, all read from the plan's own inputs
    engine/price-change.js  FPL's own price predictions -> one safe display
                         model; the only module that knows the threshold,
                         the near band, the tier scale and the lock gating
    ui/scroll-lock.js    reference-counted page scroll lock for modal overlays;
                         any future modal locks through it, never its own way
    ui/combobox.js       searchable, keyboard-accessible player picker
    ui/scenario.js       the editable copy of a squad: edits, money, legality,
                         and the SquadState the planner is re-asked with
    ui/sandbox.js        the editable team view (select-then-act, the action
                         dock, the picker, the before/after strip); a
                         persistent view updated in place, draws and
                         dispatches only
    ui/plan-diff.js      "what changed" between two stored plan versions
    ui/history.js        gameweek history, season-at-a-glance charts, saved plan versions
    ui/settings.js       planner settings and the two deletion actions
    ui/preseason.js      pre-season routing, assisted manual squad entry
    data/api.js          browser FPL client (proxy, caching, freshness, dedupe)
    data/model.js        loads the trained-model artifact, honours engineConsumes
    data/sample.js       ?demo=1 sample dataset loader
    data/opening-baseline.js  fetches the shipped opening-season baseline
    engine/
      rules.js           rules, scoring table and chip catalogue from bootstrap
      normalize.js       bootstrap + fixtures -> Player / Team / Fixture / Event
      lifecycle.js       THE gameweek and fixture phase model (provisional vs final)
      baseline.js        payload completeness, the kept last-good season totals,
                         and which previous season (kept or shipped) is the prior
      world.js           THE payload resolution: raw payload plus previous season
                         -> the GameState, shared by app.js and the replay
      readiness.js       what the data licenses: display / lineup / transfers / chips
      live.js            event/{gw}/live -> actual points, reconciled to FPL's total
      transfer-state.js  THE free-transfer state machine (pre-season, rolling, chips)
      squad.js           entry data -> SquadState (prices, bank, FTs, chips,
                         and the Free Hit revert to the squad you keep)
      strength.js        team attack and defence ratings (last season's squad
                         xG by current club, this season's, goals lightly)
      fixtures.js        Poisson fixture model
      minutes.js         pStart / pAppear / p60 / xMins, with last season as a prior;
                         ruled-out players (injured, suspended, loan-ineligible)
                         over the horizon from FPL's news dates
      projections.js     position-specific expected points, carried rates
      ml.js              ridge / poisson / logistic regression, calibration, metrics
      lineup.js          optimal XI and bench order
      captain.js         captain and vice-captain, ranked on a certainty
                         equivalent plus four BOUNDED tilts (duty, fixture,
                         confidence), with the vice discounted by a MEASURED
                         same-club appearance correlation
      transfers.js       transfer search up to the free transfers held (max 5)
                         by a beam, budget enablers, hits, roll value
      squad-builder.js   full 15-man build (wildcard, free hit, pre-season)
      chips.js           when each chip is played: window, bar, hold margin,
                         last week, and the net value a chip plan is credited
      planner.js         multi-gameweek rolling horizon, top-level entry point
      explain.js         model-derived explanations
      counterfactual.js  "why not this player": forced-inclusion re-optimization
      confidence.js      HIGH / MODERATE / LOW band, derived from engine state
      odds.js            bookmaker-odds abstraction (inert, nothing imports it)
      validate.js        the single legality gate
      backtest.js        historical replay harness
      experiment.js      paired-trajectory plan, statistics and report
      player-identity.js canonical cross-season identity (`code`), and the
                         refusal to key a cross-season join on `element`
  models/                versioned model artifacts (JSON)
  data/sample/           trimmed sample dataset for ?demo=1
  data/opening-baseline.json  last complete pre-wipe season totals, with provenance
  experiments/           registry.md (every experiment + verdict), leaderboard.md,
                         one write-up per experiment; the registry's Methodology
                         section ranks the measurement instruments and is required
                         reading before running a new experiment
    configs/             one file per runnable experiment, including null-arm.mjs
                         (the runner's own control) and baseline.mjs
  scripts/               fetch-history, fetch-availability, validate-history,
                         train-model, evaluate-model, backtest, experiment
                         (+ its worker), evidence-probe (health invariants
                         against the live payload), health-monitor (the
                         health incident issue), derive-gw1-fixtures,
                         derive-gw4-fixtures and derive-calibration-fixtures
                         (sanitized fixtures from captured payloads),
                         calibration-report (projections scored against what
                         happened beside naive reference baselines, --check
                         for the bands), decision-report (captain hit rate,
                         per-transfer gain, banked-transfer use), fetch-odds
                         (football-data.co.uk, offline experiments only),
                         archive-snapshot and scorecard (the live-season
                         deadline archive and its accuracy scorecard),
                         calibration/ calibrate-chips (every deadline's chip
                         facts and how each timing rule would have done)
    calibration/         the fits behind the minutes, rates, strength, goal
                         model, recency and defensive-contribution parameters
                         (outputs in .data/calibration/, gitignored)
    lib/calibration-guard.mjs  the calibration bands, shared by the report
                         and tests/xp-calibration-guard.test.mjs
    lib/archive*.mjs     archive naming, gating, manifest and scorecard metrics, release sync
    lib/odds-football-data.mjs  football-data.co.uk team-name map and loader
    lib/probe.mjs        the health-probe invariants (evidence-probe.mjs and fpl-health)
  e2e/                   browser suites (raw CDP): the interactive scenario
                         workflow and the gameweek lifecycle boundaries
  GW1-RUNBOOK.md         the live checks to run around the opening deadline
  tests/                 *.test.mjs plus committed fixtures/
netlify/functions/fpl.mjs           the FPL read proxy
netlify/functions/lib/fpl-cache.mjs its allowlist, TTL policy and cache pipeline
netlify/functions/fpl-health.mjs    scheduled health probe (`41 * * * *`: every 6 h, hourly while red)
netlify/functions/fpl-health-status.mjs    serves the probe's latest result
netlify/functions/fpl-archive-capture.mjs  scheduled deadline-archive capture (`7 * * * *`)
netlify/functions/fpl-archive-export.mjs   serves the staged archive to fpl-archive.yml
netlify/functions/fpl-cache-prune.mjs      scheduled per-manager cache prune (`0 4 * * *`)
netlify/functions/lib/fpl-health-run.mjs   the probe run, slot claim and alert
netlify/functions/lib/fpl-archive-stage.mjs  the staging store the capture writes
```

**The one expected-points number, and its named parts.** `plan.xPointsGw` is
"expected final FPL points this gameweek": what the manager should expect to
score. `planner.js` `gameweekPoints()` is the only place it is computed:

    xPointsGw = xPointsXi                       the eleven that starts
              + xPointsAutosubs                 legal auto-substitutions,
                                                zero under Bench Boost
              + m * xPointsCaptaincy            m = 2 under Triple Captain else
                                                1; each copy is the captain when
                                                he plays and the VICE when he
                                                does not
              + xPointsBenchPaid                Bench Boost only

Each component is carried on the plan under those names, so nothing downstream
re-derives "expected points" a second way. `xPointsNet` is the same number less
the hit. `xPointsHorizon` and `objective` are a DIFFERENT quantity - the
discounted ranking objective - and deliberately contain neither
auto-substitutions nor vice succession; see the note in `gameweekPoints`.

Every module under `js/engine/` is a pure ES module with no DOM access, so `node --test` imports it directly. Only `app.js`, `worker.js`, `ui/*` and `data/*` touch browser APIs. `apps/fpl-planner/package.json` sets `"type": "module"` so the `.js` engine files are ESM under Node as well as in the browser.

## Conventions that matter

- **All money is integer tenths of a million.** `now_cost: 155` is 15.5m. Nothing stores money as a float; formatting happens only at the UI edge (`formatMoney`).
- Position ids are `1 GKP, 2 DEF, 3 MID, 4 FWD`. Players cross module boundaries as numeric FPL element ids, never names.
- **An element id identifies a player only WITHIN one season.** FPL reassigns them every year: of the element ids present in two consecutive seasons of the archive, 0.0% to 0.13% are the same footballer. Anything that spans a season boundary must key on `code`, which is permanent, through `js/engine/player-identity.js`. It throws rather than falling back to an id, because the failure mode is silent: a wrong join returns a full table of plausible numbers. See `experiments/cross-season-identity.md`.
- Probabilities are 0..1 floats. Times are ISO 8601 UTC.
- Zero npm dependencies. No bundler, no TypeScript, no build step.

## The data layer

`netlify/functions/fpl.mjs` fronts an anchored allowlist of read-only endpoints (`bootstrap-static`, `fixtures`, `event-status`, `entry/<id>`, `entry/<id>/history`, `entry/<id>/transfers`, `entry/<id>/event/<gw>/picks`, `element-summary/<id>`, `event/<gw>/live`). Anything else is refused with 400 before it can reach upstream, and requests from an origin other than shevato.com or local dev are refused with 403.

Responses are cached in Netlify Blobs, so a thousand visitors cost roughly one upstream fetch per TTL window: 10 minutes for the bootstrap, 30 for fixtures, 5 for entry endpoints, 15 for a player summary, 1 for live scores and `event-status`, and a day for the picks of a gameweek before the current one (they can no longer change). Inside the six hours before a deadline AND the hour after the most recent one every TTL collapses to 2 minutes: before, because that is when prices and injury news move; after, because that is when FPL moves the gameweek on, and until 2026-10-09 a copy fetched just before the deadline was served as fresh for up to ten minutes after it (thirty for fixtures). A 200 whose body is not the shape its endpoint serves (bootstrap without `elements`/`events`/`teams` arrays, fixtures that are not an array, and so on) is never cached: the last good copy is served as stale, or the client gets `502 upstream_malformed`. If upstream fails, the last cached copy is served with `x-fpl-stale: true` and its age in seconds; only when there is no cached copy at all does the function return 503. When FPL REFUSES the proxy (a 403 or a 429, as its Fastly edge did from 16:50 UTC on 2026-10-16) the refusal is stored as `meta:upstream-refusal` with the status, the edge headers and the start of the body, and when the refusal is a block, nobody goes upstream for 120 seconds (or Retry-After, up to 900): every caller is served the cached copy marked stale, or a 503, instead of answering a block with more requests. A block is a 429, a refusal that carries a positive Retry-After, or a second refusal within 5 minutes of the last (`REFUSAL_CORROBORATION_SECONDS`); a lone 403 is recorded and counted in its episode but stops nobody else, because FPL's edge refuses single requests from some of Netlify's addresses while answering the rest (2026-10-16 21:41, 2026-10-17 12:41), and backing the whole site off for one of them turned one refused read into two minutes of 503s and defeated the app's own retry. Every stale or error answer says why in `x-fpl-upstream` (`refused`, `backoff`, `error`, `refreshing`, or `quota` for our own per-network quota). Retry-After is read in both its forms (seconds or an HTTP date); the record is updated compare-and-set so concurrent refusals all count; its body is scrubbed of team ids; and for an hour after a refusal a copy older than it is refreshed by one caller under the lease rather than by every caller the second the backoff ends. An unknown team id passes through as a 404 and is never cached. The CDN in front of the function may repeat a fresh answer, but only for that answer's remaining TTL (collapsed near a deadline in the same way), and a stale answer, an error or a 429 is never edge-cached. Because the edge replays `x-fpl-age-seconds` unchanged, the client adds the response `Age` header to it, so a repeated copy never reads as younger than it is.

`js/data/api.js` wraps that with a memory and `localStorage` cache under the `fpl-planner:cache:` prefix, per-endpoint TTLs, and single-flight de-duplication so a dashboard asking four components for the bootstrap downloads it once. Those cache keys are deliberately **not** in the app's sync namespace: they are large, identical for every user and fully derivable. Every app on shevato.com shares one localStorage quota, so what this cache persists is held to `PERSIST_BUDGET_CHARS` (1.2M characters): before a write the oldest stored entries are dropped until the new one fits, a copy larger than the budget stays in memory only, and a refused write never fails a request.

The browser cache mirrors the proxy's deadline policy, and
`tests/api-server-parity.test.mjs` holds the two tables equal: inside the six
hours before a deadline and the hour after one its TTLs collapse to two minutes
as well, a copy the proxy marked stale lives twenty seconds rather than a full
TTL, and while FPL still names the locked gameweek as next after a deadline the
page re-reads every 75 seconds for that hour, read from the
deadline in the bootstrap it already holds (on a cold page load a stored copy
old enough for the collapse to expire waits for the bootstrap already on its
way), so a stale local copy cannot mask a fresher shared one in the hour that
matters. Freshness is measured from a
locally recorded receipt time rather than by subtracting a server timestamp from
the device clock, so a device with a wrong clock neither pins the cache forever
nor expires good data instantly; the age SHOWN is still the data's age. A
transient 5xx or aborted request is retried once with jitter, inside the same
timeout budget. A 429 is not: from the proxy it is always the function's own
quota, which a retry half a second later is certain to meet again. The
bootstrap is held in memory only, because at 2.6 MB it is over half the
origin's localStorage budget and every other app on the domain
shares it; when a write does fail, the oldest cached endpoint is evicted rather
than the whole cache.

The data's age is carried into the engine skew-safe: `api.js` returns
`ageSeconds` measured from local receipt times, `buildGameState` records it with
the device clock at that moment, and the plan's `dataStatus` reads receipt age
plus local elapsed time, so a device whose clock is hours wrong cannot flag fresh
data as stale.

The planner runs in a Web Worker with a watchdog: sixty seconds without a
message (a hung worker, a phone's out-of-memory kill, an undeliverable reply)
terminates it and the computation falls back to the inline path once; a "why
not" after a worker death rebuilds the lost plan from its inputs. The FPL
planner's JS is served `max-age=0, must-revalidate`, because its modules are
imported unversioned and a cached mix of an old `app.js` with new engine
modules is a dead page; Netlify answers a compressed revalidation with the full
body rather than a 304, so this costs the whole JS tree (about 348 KB brotli) per
page load, measured 2026-10-09.

## The trained model, and why nothing from it is used

`scripts/train-model.mjs` writes a versioned artifact into `models/` and records
it in `models/index.json`. **Superseded artifacts stay in `models/` and stay
registered in the index on purpose.** Only the highest version is ever loaded,
so `models/fpl-planner-v1.json` never reaches the engine. It is kept as the
dated record of the first trained artifact and the metrics it was accepted or
rejected on, which `models/index.json` still carries beside it.

Two things this file is NOT, both of which an earlier version of this paragraph
claimed and neither of which survives testing (checked 2026-09-11):

- It is not the evidence behind the REJECT in `experiments/registry.md`
  section 2. That section never mentions v1; its evidence is v2's own
  calibrator metrics plus the two leakage-free season replays, whose artifacts
  live in the gitignored `.data/experiments/`.
- It is not a re-scorable comparison baseline. v1 carries feature version
  `fv1`, `scripts/train-model.mjs` now builds `fv2`, and
  `scripts/evaluate-model.mjs` refuses the mismatch by design. Run
  `node apps/fpl-planner/scripts/evaluate-model.mjs --model fpl-planner-v1.json`
  and it explains that clearly rather than failing obscurely, which is the
  correct behaviour: keep the refusal, do not "fix" it into a silent re-score
  against features the artifact was never trained on.

So: retained history, and only history. Deleting it loses a record; it does not
make any verdict un-retestable.

`js/data/model.js` loads that index at boot, takes the
highest version in it, and passes on only the parts the artifact names in its own
`engineConsumes` list, as `options.model` into `buildPlan` and from there into the
worker where planning actually runs. A retrain is a file drop: append to the
index, ship the JSON, no code edit and no version string to update.

**The current artifact names nothing, so every plan runs on the analytic priors
in `js/engine/projections.js`.** `models/fpl-planner-v2.json` declares
`engineConsumes: []`, and its `engineConsumesDisabledBecause` field carries the
measurement behind that. The short version: its start calibrator is better than
its own statistical baseline (test log loss 0.3006 against 0.3135, expected
calibration error 0.0447 improved to 0.0221) and it costs FPL points. Two
leakage-free full-season replays, each run with a model trained excluding the
season being replayed, then that season replayed with and without it:

| Season replayed | Model trained on | planner | greedy-xp | hold |
| --- | --- | --- | --- | --- |
| 2024-25 | 2022-23, 2023-24 | 2371 to 2211 (-160) | 2284 to 2215 (-69) | 2006 to 1953 (-53) |
| 2023-24 | 2022-23, 2024-25, 2025-26 | 1943 to 1853 (-90) | 1947 to 1892 (-55) | 1928 to 1944 (+16) |

Both seasons, both decision-making strategies, same direction. In 2024-25 the
planner's edge over greedy collapsed from +87 to -4 and projection bias went from
+0.33 to +2.6 points per gameweek. A better log loss is not a better team, and a
better log loss on its own is not grounds to switch this back on.

**Those totals are dead numbers.** Like everything measured before 2026-08-12
they came off a replay whose expected-minutes model was degenerate
(`experiments/replay-evidence.md`), so do not compare a new run against them. The
verdict is not in doubt: the artifact lost in both seasons under all three
decision rules including `hold`, which makes no transfers, and a defect in the
transfer path cannot be what produced a loss there. Re-testing it means
re-measuring both arms.

The calibrator stays in the artifact so the decision can be re-tested.
`scripts/backtest.mjs --model <path>` is the way: it applies the artifact
directly, ignoring `engineConsumes` so the runtime switch cannot mute the
experiment, and it refuses to run when that artifact's `seasons` list includes
the season being replayed, printing the `train-model.mjs` command that would
produce a clean one. `js/engine/backtest.js` passes no model on any normal run,
so the default replay stays leakage-free.

The points model was never consumed either, for a different reason recorded in
`pointsModelNotConsumedBecause`: it was measured against a points-per-game
baseline rather than against this engine's component-built projection, so
clearing that bar is not evidence it would improve anything here.

The trained start calibrator has a second defect beyond its lost points: it was
fitted on the LOGISTIC start model's own outputs (`scripts/train-model.mjs`,
`winner.predictValidation`) and is applied to the ANALYTIC `pStart`, a different
model with a different distribution, and its clamp to `pAppear` moves any
reduction into "came off the bench" rather than "did not play". A re-test has to
refit the calibrator on the engine's own start probability first, and that
was done on 2026-10-10 (`scripts/calibration/calibrate-start.mjs`): a correctly
specified calibrator improves log loss in every season and still loses points
(registry entry 46). Both defects are now closed by construction: a calibrator
is applied in `minutes.js` to the base start probability before the bench is
built, and only one that declares `startCalibratorFittedOn` equal to
`minutes.js START_CALIBRATOR_INPUT` is accepted, by `js/data/model.js` and by
`buildProjections`; both shipped artifacts are refused even if the index were
reordered, and `train-model.mjs` now labels what its calibrator was fitted on. `models/index.json` now carries
each artifact's `engineConsumes` list, and an empty one means the app reads the
index alone and never downloads the artifact.

A missing, unreachable or malformed artifact is not an error either. The model
and data status panel reports the version that actually produced the plan
(`planner-1+analytic-3` today; `analytic-2` was the model before the 2026-10-09 audit fixes and `analytic-1` before the 2026-09-16 calibration repair) and, on the "Trained model" row, which of three
states it is in: loaded and used, loaded and deliberately not used, or not loaded
with the reason why.

## The team sandbox

"Your team" carries three views of the same fifteen, and keeping them distinct
is the feature's whole safety property:

- **Current team**, the squad FPL says the manager owns.
- **My scenario**, an editable copy.
- **Recommended**, what the planner would do.

The scenario is where a manager answers his own questions. Selecting a player
offers what can be done to him in the **action dock**: a control surface that
lives in the flow after the bench and pins near the bottom of the viewport
while a selection or the picker is live, so the actions are visible wherever
on the pitch the press happened. Swap him with a substitute, transfer him out,
give him the armband, move him up the bench, or open the existing player
drawer. Transfers open a ranked picker in the same dock, of same-position
replacements carrying club, price and projection, with unaffordable or
club-limited options left visible and annotated rather than hidden; its option
list opens upward so it never leaves the screen. "Show expected points" adds
start probability, expected minutes and the per-gameweek shape to every card.
Undo steps back one edit at a time (offered both in the toolbar and beside the
dock right after an edit) and "Reset to my team" returns to the import.

The view renders through `createSandboxView` in `js/ui/sandbox.js`: one stable
DOM skeleton, updated in place by diffing props on object identity (every
scenario edit returns a new object, so `!==` is exact). A selection click
toggles classes on existing cards; only a real edit rebuilds the pitch; the
whole app is never re-rendered for a sandbox interaction. FINDINGS.md records
why that discipline exists and the measurements behind it.

**The flow is `imported SquadState -> Scenario -> SquadState -> buildPlan`**, and
only the first arrow copies. `js/ui/scenario.js` owns that value and no rules:
free transfers and hits come from `transfer-state.js`, selling prices from the
imported pick or `rules.js`, and legality from `validate.js`, the same gate
every recommendation passes, which is why a refused edit is explained in the
validator's own words instead of arriving as a disabled button. "Ask the planner
from this team" hands the edited squad to the ordinary `buildPlan`, so a
hypothetical needs no second engine; its answer is held apart from the real one,
is labelled as being about the edited team, and is never written to plan history
or counted by analytics.

Two quantities are reported and they measure different things. **This gameweek**
is the eleven and the armband the manager actually chose. **Squad, next N GWs**
scores the fifteen with the best eleven each week, because today's lineup does
not bind next week's, so a change that only moves the armband leaves it
identical by construction, and the verdict line leads with the gameweek number
whenever no transfer was made.

Before the first deadline there is no squad to import, so the scenario is seeded
from the opening fifteen the optimizer built and the "Current team" tab is not
offered. A change there is a build rather than a transfer: it costs no hit and
the bank is simply the budget less the fifteen, which is the same distinction
`validate.js` draws with `isFreshBuild`.

## Why the app cannot make your transfers for you

The app recommends; Fantasy Premier League is where a plan becomes real, and
the manager applies it there by hand. Nothing here can bridge that: FPL's write
endpoints need the manager's own login, this app has no account system for
third-party credentials, and the proxy is a read-only allowlist that would have
to be widened to a POST for a password it must never hold.

A bookmarklet was built to close that gap in September 2026 and removed on
2026-09-03 when it turned out it could not work. FINDINGS, "The write path, and
why there is not one", records what was tried, what FPL's authentication
actually looks like now, and what would have to change before it is worth
attempting again. Do not rebuild it without reading that first.

## The gameweek lifecycle

A gameweek is not "before" or "after". `js/engine/lifecycle.js` derives a phase
from the payload itself, because every consumer that guessed one from
`fixture.finished` guessed differently:

| Phase | What it means |
| --- | --- |
| `preseason` | no event current, deadline ahead |
| `pre-deadline` | in-season, squad still editable |
| `deadline-passed` | locked, nothing kicked off |
| `in-progress` | at least one fixture live |
| `provisional` | every started fixture at full time, none signed off |
| `finalising` | fixtures final, event not `data_checked` |
| `complete` | event `finished` AND `data_checked` |

Each fixture carries its own phase too: `upcoming`, `live`, `provisional`,
`final`. The distinction that matters is the third one. **FPL leaves `finished`
false from the final whistle until bonus and stat corrections are applied** - the
opening match of 2026/27 was still unsigned eleven hours later - and
`normalizeFixture` used to discard
`finished_provisional` entirely, so the app could not tell a match being played
from a match that was over. Every count of matches played now counts a
provisional full time, because a match that has been played has been played.

Clubs do not move through a gameweek together, either. `clubsLevel` says whether
every club has played at least once (or none has); until it is true, some clubs'
players carry observed rates while the rest carry untouched priors, so players
are not comparable across the league. Later in a season clubs are routinely a
match apart, and each player is read against his own club's matches.

## Which season the numbers describe

`bootstrap-static.elements` carries season totals and the fixture list carries
the matches played, and Fantasy Premier League rolls those two over at different
moments. Around the first gameweek they routinely describe different seasons,
and reading them together is silently wrong in both directions: last season's
totals against one played match make every regular look like a certain starter,
while totals already cleared to zero make every player look like he never plays.
Neither is visible from the numbers themselves, because both stay inside every
legal range.

`seasonEvidence()` in `js/engine/minutes.js` decides which season the totals
belong to from arithmetic facts about football rather than from a date: a player
cannot have started more matches than his club has played, and a payload where
almost nobody carries a minute is not a season. It returns `previous-season`,
`current-season`, `partial-season` or `none`, and only the first two are usable.

**"His club has played" means kicked off, and it is counted per club.** FPL
credits `starts` at kickoff and `minutes` while a match is played, so a season
total includes a match in play. The classifier's bound, and every denominator a
player falls back to (`evidence.matchesByClub`), count the matches his own club
has kicked off (`matchesKickedOffByClub` in `engine/lifecycle.js`), allowing the
totals to lead the fixture list by one match because the proxy and the browser
cache the two endpoints for different lengths of time. Comparing against played
out matches instead read every GW4 match window of 2026/27 as last season and
projected a 6.4 point best eleven (FINDINGS, "One live match read the whole
league as last season").

### The baseline, and why a wiped payload cannot destroy it

At 18:04 UTC on 2026-08-21, the moment GW1 went current, FPL cleared every
element total. Raya went from `starts: 37, minutes: 3330` to `starts: 1,
minutes: 90` while the app was running, and the old code had no way to notice
because a payload was whatever the last fetch said it was.

`js/engine/baseline.js` separates "the newest payload" from "the best evidence":

1. every payload is scored by `assessBaseline()` before it is believed;
2. the last one that scored well is kept in `localStorage`;
3. a payload that fails does not replace it, and the kept baseline supplies the
   season totals until this season has enough matches of its own.

**And the app ships a baseline of its own, because step 2 could not save
anybody in 2026.** The guard above reached production 22 hours after FPL wiped
the totals, and `snapshotFrom` only ever snapshots a COMPLETE payload, so no
browser ever kept one and every visitor was refused a plan for the opening
month. `data/opening-baseline.json` is the last complete payload before that
wipe, derived by `scripts/build-opening-baseline.mjs` and committed with its
provenance (source file, sha256, capture time). `resolveBaseline` picks, in
order: a kept snapshot that carries its rate numerators, then the shipped
asset, then a minutes-only kept snapshot, then nothing. The shipped asset is
fetched whenever the payload is this season's rather than last season's
(`openingBaselineApplies` in `engine/world.js`), and may only be applied to the
season it was captured in (`appliesToSeason` AND the opening deadline both have
to match).

**The previous season is a prior for the whole season, not a stand-in**
(2026-09-16). `buildGameState` attaches it to each player as `player.prior`
and to the state as `gameState.priorSeason`, and never adds it into this
season's totals. The minutes model reads this season's starts over this
season's club matches with last season as the prior mean, worth a number of
matches that grows as the season does; every rate carries last season in at a
weight measured per stat and position; team strength starts from last season's
squad xG aggregated by each player's current club. Until then the baseline was
overlaid on the totals and retired outright at three matches per club, which
left every nailed starter projected to start 64% to 76% of the time from
gameweek 4 (FINDINGS, "Every nailed starter was projected as a rotation risk").
`engine/world.js` `resolveGameState` is the one function that turns a payload
and a previous season into the GameState; `app.js` and the historical replay
both call it.

Completeness is measured **per active player**, not as a league aggregate:
16.8 starts each over 400 players before the wipe against 1.0 each over 22
after. A league aggregate silently encodes the pool size and fails on any pool
smaller than a real league.

**The snapshot carries every numerator whose denominator it restores** (version
2, `RATE_FIELDS` in `engine/baseline.js`). Version 1 kept `{starts, minutes}`
only, which are the DIVISORS of every rate the engine computes, while FPL
clears the dividends (`expected_goals`, `expected_assists`,
`expected_goals_conceded`, `bps`, saves, goals, assists, clean sheets, the
defensive-contribution parts) in the same wipe. One match of attacking output
over a season of minutes is how the planner came to field five defenders and
captain one of them on 2026-08-22.

**Every player is read over his own club's matches**, including the ones the
baseline has never heard of. A snapshot records only players who actually
played, so anyone with no Premier League minutes last season (a signing from
abroad, a promoted club's squad, a youth player) has no prior and is priced off
his price percentile within his position until this season's matches overtake
it. While the baseline was overlaid, those players were once read against a
full season's denominator (FINDINGS, "The players the baseline has never heard
of"); with the prior kept separate that cannot recur.

**A version 1 snapshot already in a user's localStorage is read, but not
divided.** Its minutes still serve the minutes model as a prior; it carries no
rate numerators, so every rate is read over THIS season's minutes and shrunk to
the position priors, and `readiness` blocks transfers with
`baseline_rates_missing` and says so. The next complete payload replaces it
with a version 2 snapshot.

`baselineIsSuperseded()` decides only whether the previous season is STANDING
IN for an incomplete payload (`gameState.baselineSource === 'baseline'`, until
every club has played three matches), which caps readiness below chips and is
said in the UI. It stays attached as the prior after that.

Data species are kept apart: `starts`/`minutes` and `seasonStarts`/
`seasonMinutes`/`seasonPoints` are this season's, and `player.prior` is the
previous season's. Conflating them is what once let the player drawer label one
match of a new season "Last season".

## Injured, suspended and ineligible players over the horizon

FPL publishes when a ruled-out player is back, in the news line
("Suspended until 19 Oct", "Hamstring injury - Expected back 10 Oct"), and
`minutes.js` reads it per gameweek (`ruledOutAvailability`):

- a suspension is zero until the first gameweek with a fixture on or after the
  date, then fully available (a ban is a ruling, and "until D" means eligible
  from D, checked against the 2026-10-09 payload's bans);
- an injury with an expected date is zero before it, 0.75 in its first
  gameweek, recovering by the measured 0.92 a week after that;
- an injury or ban with no date, or with a date that has already passed while
  the flag is still up, is zero this gameweek and then recovers exactly like a
  0% doubt;
- a loanee FPL lists as ineligible against his parent club (`scout_risks`,
  `loan_ineligible`) is zero in exactly those gameweeks;
- `u` (left the club) and `n` (not eligible) stay zero across the horizon.

The gameweek being decided is never relaxed. Until 2026-10-09 every `i` and `s`
was zero for the whole horizon, so a premium serving a one-match ban lost about
13 discounted horizon points, enough to clear the hit bar for a sale and a later
buy-back.

A mid-season signing's start rate is read over his new club's matches since
`team_join_date`, unless his minutes this season could not fit into them (he
played for another Premier League club first). Set-piece duty no longer
multiplies xG and xA: the rates already contain the penalties and corners a
taker takes, and on the archive takers convert them no faster than anyone else.

## What the data is good enough to recommend

`evidence.usable` was a single boolean the UI checked at render time, so showing
a rough projection and betting a Wildcard cleared exactly the same bar. On
2026-08-21 the app recommended playing a Wildcard - eleven changes - on
projections that had collapsed, under a caption reading "100% of this gameweek's
projected points sits on players whose minutes are unclear".

`js/engine/readiness.js` makes it a ladder, and `planner.js` consults it
**before proposing anything**:

| Level | Licenses |
| --- | --- |
| `display` | the squad, live points, fixtures |
| `lineup` | ordering an eleven the manager already owns |
| `transfers` | spending money and free transfers |
| `chips` | spending a once-or-twice-a-season asset |

Chips are not evaluated at all without a chip-grade licence, and transfer
candidates are not built without a transfer-grade one, so a refusal degrades to
holding the squad rather than to a blank screen. Every refusal carries a code
and a sentence. The pool is also checked for shape - a collapsed spread, start
rates pinned at one, a best eleven that is not a football score, and three or
more defenders projecting ABOVE the best forward or midfielder (`projection_inverted`,
the 2026-08-22 shape, which every aggregate check passed; one defender on top is
an ordinary fixture week, as in GW10 2026/27) - and those checks apply only to a
real-sized pool, because they are claims about a league. Any of them firing on
current-season evidence fails the health probe ("the pool's shape does not
withhold the plan"), because it withholds advice from every manager.

Two more shape checks came from the 2026-09-16 xP audit, whose compressed
league passed every check above: `minutes_compressed` (the median available
player who has started every club match is given under 0.8 to start) and
`appearance_inverted` (a quarter or more of those players are less likely to
appear than the median bench player). Both cap the ladder at `lineup`, need two
club matches and 30 players in each group, and read facts `planner.js`
`projectionRowsFor` attaches to every row (club matches, season starts,
availability, fixture count).

Two further blocks are about the manager's own records rather than the pool:
`baseline_rates_missing` (a minutes-only snapshot is standing in, so rates are
position averages) and `history_missing` (`entry/{id}/history` came back null or
with no gameweek rows in-season, so the chips already played and the banked free
transfers are unknown). Both cap the ladder at `lineup`, and `buildSquadState`
offers no chip at all when the history is degenerate: a 200 with a `null` body
is a successful fetch, which is how a Wildcard came to be recommended to a
manager who had already played his.

Confidence follows: `assessConfidence` returns a fourth band, `unusable`, which
is **not** the bottom of the same scale. The three ordinary bands grade how sure
a sound projection is; this one says the inputs failed, and reads
"Recommendations paused" with the reason.

## When a chip is played

`js/engine/chips.js` decides each chip for one squad, and `planner.js` asks it of
every squad a candidate plan leads to. The rules were re-measured on analytic-2
projections on 2026-09-17 (registry entry 30) and recalibrated the same day on
the calendar as it was known at each deadline (entries 31 and 33); every number
below has its evidence in a comment beside the constant.

- **One window at a time.** From 2025-26 each chip exists twice, once per half.
  A chip is only compared with later weeks of its OWN window. A Bench Boost or
  Triple Captain is played in the window's last week rather than lost, and when
  both are unspent near the end each is due as soon as the weeks left no longer
  cover both (`dueChipsAt`), because only one chip can be played a week.
- **Bench Boost** is played when all four bench players are likely to play
  (appearance probability 0.5 or more), the bench projects more than 8 points,
  and no week INSIDE the projection horizon beats it by 5.0 points or more,
  which is how far a near-week bench estimate is high on average (1.7) plus how
  much it moves before its week (3.2). A tie is played. Weeks past the horizon
  are never compared: their estimates run high and the best of thirty of them
  used to slide the chip to gameweek 38. A bench with a player who will not play
  is "not ready", and the planner searches separately for the sales that repair
  it (`searchTransfers` with `outIds`), so "sell him, then boost" is a plan it
  can find. Requiring availability of the three outfield players only, selling
  any bench player to build a bench for a double gameweek, and holding the chip
  for a double were each measured and rejected (entries 33 and 34).
- **Triple Captain** is played when this week's extra armband copy beats the
  best later week of its window by 2.0 points, between the SD of a captain
  estimate five to eight weeks out (1.6) and further out (1.9); inside that
  margin the two weeks are a tie and it is saved.
- **Not before the first deadline.** While transfers are unlimited the fifteen
  is still being chosen, so neither timing chip is recommended: a chip plan
  would reshape the opening squad around one week's bench or armband, and the
  rules were measured from gameweek 2.
- **Wildcard and Free Hit** keep their 12-point bars, priced in hits, and are
  never forced by a closing window: forced ones realized from -55 to +47 points
  in the chips-on replays, and nothing measured them beforehand.
- **"Better later" means worth more.** A Bench Boost or Triple Captain held
  because a later week sits inside its margin is held on a tie, and is never
  told that week "looks better" or shown "Best around GWn" unless that week is
  worth more than this one (`betterLaterGw` in `chips.js`, the one answer for
  the sentence, the chip row and the chip note).
- **What a chip plan is credited with.** Not the chip's raw points, which no
  transfer could ever beat, but what the chip adds now less what keeping it is
  worth: for a Triple Captain its lead over the best later week, for a Bench
  Boost the bench less the larger of the bar and the best near week less 5.0.
  Both are above zero exactly when the chip's rule says play. The chip card is
  rewritten to describe the chip the plan actually plays, and an alternative
  that differs in its chip, or plays the same Bench Boost or Triple Captain on
  another squad (each squad is credited its own net value), shows the gap the
  planner ranked on, "counting what the chip is worth later", under a title
  that names its moves.
- **A Free Hit plan is scored as FPL pays it**: the rented squad for its one
  gameweek, then the squad the manager keeps for the rest of the horizon
  (`candidateTrajectory` in `planner.js`), exactly as the week after it is
  planned. Until 2026-10-09 the rented squad was scored over the whole horizon,
  which credited a one-week rental with five weeks of points (178.9 against a
  true 125.0 on the audit's sample) and could make it beat a transfer plan it
  actually trailed.
- **A double gameweek shares one availability between its fixtures**: a doubt
  is the same doubt in both matches, so a 50% flag can never read likelier
  than 50% to appear in a double (it read 0.69 and passed the Bench Boost gate).

`scripts/calibration/calibrate-chips.mjs record --tree <label>` replays the
planner with chips off in the production regime and records, at every deadline,
what each chip evaluator saw and what the week produced; `analyze --tree <label>`
scores every timing rule on 108 chip windows per chip with every fitted quantity
held out by season, and labels which calendar a recording was made on
(`record --fixture-lead final` reproduces the final fixture list). The chips-on experiment instruments cannot calibrate a chip
on their own: each chip is played once or twice a season.

## Live points during a gameweek

`event/{gw}/live` was wired into the API layer and called from nowhere, so the
app had no per-player points at all. `js/engine/live.js` now consumes it, and
the Current team pitch shows what each player has ACTUALLY scored above what he
is expected to score next gameweek. The two never share a field or a label.

The arithmetic is FPL's: `picks[].multiplier` already encodes the armband and
the bench, a player's score is `live.elements[].stats.total_points`, and
automatic substitutions are applied by FPL at gameweek end rather than live. The
team total is checked against `entry_history.points` rather than trusted, and
`reconciles` reports the answer.

Three renderings, because three states are genuinely different: a dash for a
player whose match has not kicked off (he has no score), a zero for one whose
match finished without him (that IS his score), and a tinted figure for one who
played, captioned `live`, `bonus pending` or final.

While the gameweek is `in-progress` and the tab is visible, the 30 second ticker
also re-reads `event/{gw}/live` (`refreshLive` in `app.js`). The data layer's
own 60 second TTL bounds the requests, and the view is re-rendered only when a
score actually moved, so an open disclosure is not closed for nothing. Before
this the endpoint was read at boot and again only on "Check for changes", so a
manager watching a match saw frozen scores under a freshness line that kept
ticking.

## The squad you own, not the squad you fielded

`entry/{id}/event/{gw}/picks` is frozen at that gameweek's deadline. When the
payloads carry transfers belonging to the gameweek being planned,
`buildSquadState` overlays them: the players change, the bank moves by the
prices in the transfer rows, and the free transfers already spent come off the
count through `transfer-state.js`. Without it the planner would recommend a move
that has already been made and understate a hit by four points for every free
transfer already used.

**A history a gameweek behind the picks** is completed from the picks
(`historyCaughtUp` in `engine/squad.js`). The two are cached separately, so for
a few minutes after FPL moves the gameweek on the picks can be the new week's
while the history still ends a week earlier; the picks payload carries FPL's
own row for its week (`entry_history`) and the chip played in it
(`active_chip`), which fill the gap rather than a guess that over-counted free
transfers whenever that week made any. A history with a hole the picks cannot
fill (two or more weeks behind, `historyGaps`) is treated as missing: no
transfer and no chip is recommended, and the banner names the weeks. So is a
transfer list behind the history (`transfersBehind`: fewer rows in a week
without a Wildcard or Free Hit than FPL's own `event_transfers`), because the
recent buys' purchase and selling prices are then unknown. Both are exact on
real payloads (FINDINGS, "The follow-up audit of #611"). A Wildcard week counts
no transfers, so a list that ends before one is caught by a third check
(`unexplainedPlayers`): every player held must be in the squad the manager
started with (the picks of `entry.started_event`, read quietly by `loadTeam`)
or have been bought by a listed transfer.

**What it cannot see.** FPL's public `entry/{id}/transfers` and
`entry/{id}/history` do not list a gameweek's transfers or its chip until that
gameweek's deadline has passed (measured 2026-09-13; FINDINGS "What the public
endpoints hide until a deadline"). Before the deadline the planner therefore
works from the squad and free transfers as they stood at the LAST deadline: a
manager who has already transferred, or activated a Wildcard or Free Hit, for
the gameweek being planned is not told about it, and may be recommended a move
he has already made. The overlay applies in the minutes after a deadline while
the cached bootstrap still names that gameweek as next.

## How many transfers it looks at

`js/engine/transfers.js` searches single moves, pairs, and, when the manager
holds more free transfers, deeper combinations up to the free transfers held
plus the hits the risk profile allows (at most five; until 2026-10-16 the hits
were not counted, so a hit was only ever generated with one free transfer and a
manager holding two was never shown a one-hit third move, registry 48): a beam of eight is extended one move at a time from the best
pairs, with budget at selling prices, the club limit and positions checked at
every step, and the best candidates of every depth are kept so the planner can
still choose fewer moves or roll. The club limit binds on a changed squad, not
on the one held (`clubLimitBreaches` in `js/engine/validate.js`, since
2026-10-24): a squad over three from a club because a player moved club after
being bought is FPL's own and is planned, rolled and explained as it stands,
while any transfer (a Wildcard and a Free Hit included) must leave every club
at three or under. Validation, the transfer search, the polish and both
"why not" paths all ask that one function. Until 2026-10-09 it stopped at two, so a
manager banking three to five transfers was recommended the same two moves he
would make with two. The pair pool also carries budget enablers (the cheapest
player at each price step per position), so "downgrade one to fund another" is
found on a tight bank, and every outgoing pair is also completed budget-aware:
each player of one slot's full pool is paired with the two most valuable
players the remaining money buys for the other slot. That last step closed the
one case of fourteen tight-budget variants the search still missed (a 1.0m
bank with selling prices cut to three quarters: Gabriel to Senesi and Garner to
Zubimendi, 174.49, two players ranked 9th to 24th by value who are the best
pair only once the money is counted); 20 of 20 variants now match a screened
optimum. Since 2026-11-02 every outgoing candidate is also paired, the same
budget-aware way, with every other owned player, because a sale made only for
the money it frees (a 7.6m forward for the best 6.1m one, paying for a winger
upgrade) is neither a big upgrade nor cheap cash per point, so the outgoing
prune never offered it (registry 50). The search ranks its candidates on a
fast lineup proxy and re-scores the best 24 exactly before the planner ranks
them (16 until 2026-10-16, when a real manager's better three-move plan was cut
at 16; registry 47). Both stages rank on the planner's own objective: the fast
stage leaves out the bench's auto-substitution value and the exact stage is
`squadObjective` itself. Until 2026-11-02 both added that bench value, which
the planner's objective does not pay, and that alone moved plans the planner
preferred out of the shortlist (registry 50). Because the fast stage still
plays a quicker lineup and captains the top projection, the best plan without a
hit and the best with one are then POLISHED on the objective itself
(`polishTopCandidates` in planner.js): single swaps of a move's incoming or
outgoing player within his position, legal and scored exactly, taken while they
improve (registry 48). On 40 stress squads this closed six of thirteen misses,
nine of 0.1 to 1.3 points left that differ in two or more moves at once.
Against the exact 0 to 2 move reference in `tests/optimizer-reference.test.mjs`
the search missed 7 of 396 seeded squads (0, 1, 2, 4 and 5 free transfers)
before registry 50 and misses none after it.
Deterministic throughout; a full plan costs one to two seconds of CPU on a
live-sized pool against a ten-second budget, up to about five for a manager
holding a Wildcard and a Free Hit.

The projected future plan plans each later gameweek the way the planner will
when its deadline comes round, over the full horizon from that week, with
projections of its own that reach that far. It used to inherit this week's
projections and plan gameweek gw+k over the 5-k weeks left in them, so the last
card was a one-week decision that could sell a player bought the week before.
This week's decision never reads the longer projections.

The roll is valued by the risk profile's `rollBonus` per transfer carried into
next week, and the explanation quotes the value of each transfer a roll keeps
(0.6 balanced, nothing at the cap), which is the number the decision turns on.
An alternative that projects more but spends free transfers the plan keeps
(two for a two-move plan, so 1.2 points), or takes a hit short of the
profile's bar, says so on the card with its own figure, and the
confidence band never calls such a runner-up a tie. The risk profile
(balanced, aggressive, conservative) reaches every lineup and armband the plan
scores, not only the ranking.

## Answering "why", "why not" and "how sure"

Three layers sit on top of the plan, all fed by engine numbers rather than
written alongside them (a test asserts the number in a sentence equals the
number in the model):

- **Why not this player?** (`js/engine/counterfactual.js`) re-runs the SAME
  optimizer with the player forced in and compares like for like. Pre-season the
  baseline is rebuilt unconstrained in the same call, from the same snapshot,
  with identical options, because a stored squad compared against a fresh search
  once produced the contradiction "best squad 131.9" above "best squad with
  Haaland 134.1". `tests/optimizer-consistency.test.mjs` now asserts a forced
  build can never beat the unconstrained one. In season the answer has two
  sections that are never merged: **(A) the direct comparison**, the
  recommended plan with only its incoming player in that position swapped for
  the one asked about (same seller, same other moves, same transfer count), or,
  when the plan buys nobody in his position, the plan plus one more transfer for
  him, shown as a two-column table of the two players and the two squads; and
  **(B) the best overall plan containing him** (routes as deep as the planner
  searches for the free transfers held, up to five, plus the direct swap), with its full route, a "like for like?" line, and the gap split
  into "the player swap" and "its other moves". When no route of two moves
  exists (a player only three or more sales pay for, such as Haaland for a
  squad with 0.1m in the bank), the routes are also grown from partial ones:
  sales refilled with the cheapest player the club limit allows until one more
  sale pays for him, then completed with the best replacement the money buys.
  Such a route is labelled "Best route found containing him", with a line
  saying it is the best found and not shown to be the best there is.
  Every scenario is scored by the
  planner's own `scoreCandidate` under the options the plan was built with
  (`bundle.planOptions`), so hits, chip points and the rolled-transfer value are
  counted once, and the verdict follows the planner's rule, including the risk
  profile's hit margin. "Cannot fit" is only ever a claim about the game
  (unavailable, budget-impossible, club limit, unfillable position), never about
  the search: when no route is found, it is said only if an upper bound on
  the money any route of the searched depth can leave (the sales that free the
  most, each refilled by the cheapest player of its position) is below zero,
  and the shortfall stated is that bound's, so never more than the real one.
  Otherwise the verdict is "Unknown": no route was found within that many
  transfers, and one is not ruled out. Answers carry a `basis` (`js/engine/plan-basis.js`) and the worker
  holds plans per role (`plan`, `scenario`), so an answer is only ever shown
  under the plan it was computed against. Under a Bench Boost or Triple Captain
  plan each scenario is credited with the chip's NET value only when the chip's
  own rule says play on that squad, exactly as the planner credits it; under a
  Wildcard or Free Hit plan the comparison is a full rebuild with the player
  locked in (2.5 to 4 s of CPU, the cost a pre-season "why not" already pays).
- **Confidence** (`js/engine/confidence.js`) renders HIGH / MODERATE / LOW with
  the reasons, derived from minutes uncertainty, injury flags, data freshness,
  horizon distance and how close the runner-up plan is. Never an invented
  percentage. "Why this plan?" shows the working under **How sure is this
  plan?**: one row per factor, tagged **Supports** or **Weakens** by what it
  does to the recommendation. A projected gameweek is described by its distance
  ("a projection 2 gameweeks ahead", from `plan.gwsAhead`), never by the
  discount as a percentage of this week's certainty, which read as a
  probability.
- **Why this captain, and why this vice?** (`js/engine/explain.js`) The pitch
  prints one number per player, xP, and the armband is not ranked on it, so
  whenever the two disagree the app shows a captain or a vice standing below a
  team mate and has to say why. Both sentences fire only when the pitch order is
  actually contradicted, so the obvious armband is never explained at the
  reader; when they do fire they name the one to three terms that MEASURABLY
  separated the two, ranked by size, out of the components `captain.js` already
  computed. The vice half of this did not exist before 2026-09-09: the only
  sentence about the vice was "X takes over if he does not play, projecting 3.5
  points", which restates the thing that looks wrong and explains none of it.
- **What changed?** (`js/ui/plan-diff.js`) diffs the stored plan versions when a
  resync moves the recommendation, and cites the field that moved ("Player A is
  now flagged injured"). Computed, never narrated.

## Measuring a change to the engine

`scripts/backtest.mjs` replays one season. That is a sanity check, not evidence:
a single trajectory forks on one chip decision and diverges by hundreds of
points. The instrument that decides is **paired trajectories read as windows**
(five sliding chip-free windows per season, each replayed at three seeds, seeds
averaged within a window before inference; on the three seasons replayable in
the production regime, 2023-24 to 2025-26, that is 15 windows and 45
trajectories), and `scripts/experiment.mjs`
runs it on eight worker processes in about six minutes for a two-arm
comparison:

```sh
node apps/fpl-planner/scripts/experiment.mjs \
  --config apps/fpl-planner/experiments/configs/availability.mjs
```

**Replay dates and rosters are reconstructed from bounded evidence.** The
archive holds the final fixture list. Where fixture ids recover the original
round, a moved match keeps that round until the postponement or actual
gameweek becomes observable in the replay. The conservative default is
`fixtureLead: 0`, which reveals the new round in the actual gameweek.
`fixtureLead: 3` is the prior sensitivity assumption. `null` uses the final
list as a hindsight witness. When the original round cannot be recovered,
the conservative run leaves future fixtures undated. Exact announcement
timestamps are unavailable.

The first match row of the deadline supplies the observed listed price, club,
position and ownership. In a blank the last observed row carries forward.
Players without an observation are excluded until the first observed deadline.
The opening baseline's roster is restricted to that opening pool. A missed
registration, a club move between a deadline and a fixture, and price changes
during a blank cannot be dated from these files. Daily forecasts and live
team news are absent.

**The replay runs production's evidence regime.** At each deadline it rebuilds
the raw bootstrap-static and fixtures payloads FPL would have served (gameweek 1
is the pre-season payload, still carrying last season's totals), builds the
previous-season asset production would have shipped (players registered this
season, keyed by current id with `code`), and resolves them through the same
`engine/world.js` as the app (`productionGameStateAt` in `engine/backtest.js`).
Until 2026-09-16 the replay instead seeded half of last season into every rate
all season, a regime production never ran, and every minutes measurement made
on it described a different model. `--regime seeded` (backtest) or
`evidenceRegime: 'seeded'` keeps that regime for reference only; seasons
without a downloaded predecessor cannot be replayed as production.

**Transfer timing diagnostics.** Run `node apps/fpl-planner/scripts/timing-diagnostic.mjs SEASON RISK off`
to compare the original decision, a next-week commitment when legal and
hit-free, and a next-week replan. Each disjoint replay window forks at its
first eligible decision with identical holdings, purchase prices, bank,
chip ledger and free transfers. The commitment keeps the normal plan when
that plan already executes the package. The diagnostic records the reason for
each branch and its realized points. It never forces transfers in the app.

**Calibration, not just points.** `scripts/calibration-report.mjs` replays every
deadline in the production regime, scores each player's projection against what
that gameweek produced, and prints, per gameweek bucket: ever-present starters
(start and appearance probability, minutes and points against actual), the top
and bottom fifths of projections, the likely starters' distribution, the best
eleven by projection and what it scored, start calibration by bin, log losses,
rank correlation, and each points component. `--check` holds every season's
buckets from gameweek 2 on to the bands in `scripts/lib/calibration-guard.mjs`
and exits 1 if any breaks. Run it after any change to minutes, rates, strength
or resolution. Planner points still decide model experiments; a change whose
objective is calibration pre-registers points as a guard instead (registry
entry 29).

**Reference baselines and decisions.** The calibration report scores three
naive baselines on the same rows as the engine (points per club match, season
points per game, last-five points per game), per position and segment (new
signings, low-minutes players, regulars, double gameweeks), with paired
per-deadline differences; `--model-options <json>` scores a projection-model
candidate and `--no-reference` turns the section off. Measured 2026-10-09 over
2023-24 to 2025-26: the engine's top twenty score +0.40 points a player a
gameweek over the strongest naive baseline (70 wins, 37 losses), while its
overall rank correlation (0.589) sits just under it (0.598) and its captain
ties it. `scripts/decision-report.mjs` replays the shipped strategy (season
points equal `backtest.mjs`) and reports captain hit rate, per-transfer gain at
one, three and five gameweeks, bench points, hits and how banked transfers
were used; backtest reports now record every gameweek's squad, eleven, armband,
bench and transfer ids, so these can be computed after the fact.

**Projection-model candidates** are switched by `planOptions.modelOptions` and
are all off in the app: `odds` (football-data.co.uk prices blended into the
decided gameweek's expected goals, offline only), `goalDispersion` (a
Conway-Maxwell-Poisson goals-conceded count), `recency` (the start probability
corrected by the last three gameweeks, `player.recentGws`), and
`defconFixtureBeta` (defensive actions scaled by the fixture). The planner side
has `rollBonus` as a table, `pathPlanning` (rank this week by its best
two-gameweek path) and the armband's `captainWeights` / `captainTilts`. Each is
measured by a pre-registered config in `experiments/configs/` and recorded in
the registry.

**2022-23 and 2021-22.** `fetch-history.mjs` also downloads 2021-22 as a prior,
which makes 2022-23 replayable in the production regime. It is NOT in the
deciding instrument: the archive has no expected goals before 2022-23 gameweek
16 (registry entry 11), so three of its five windows would run on flat
projections. It is used for calibration (whose buckets with no xG at all are
printed but not gated) and as a minutes season, where xG does not matter.

A config names the arms; one of them must be called `control`. An arm may carry
`env` (applied around its own cells), `opts` (merged into the replay options;
`opts.planOptions` reaches `buildPlan`'s options, its `transferOptions` the
transfer search's margins and its `lineupOptions` the lineup's risk weights,
which is how `configs/hit-thresholds.mjs` and `configs/lineup-risk.mjs` move a
planner constant) or `strategy` (so "planner against greedy on the same
trajectories" is the same kind of measurement as everything else). The deciding
instruments run chips OFF; a chip experiment sets `chips: true` in its config. The runner:

- re-measures the control arm every time, and offers no way to compare against a
  stored baseline, because four separate experiments in this project have been
  invalidated by a baseline that moved;
- fingerprints `js/engine`, `scripts/` and the season data before the run and
  again after it, and refuses to report a run whose tree changed underneath it;
- fails the run, rather than waiting forever, when a worker dies while it holds
  a cell, including a worker killed by a signal (the kernel's OOM killer, when
  several runs share the machine);
- averages the seeds inside a window before counting, because three seeds
  through one window are the same thirteen gameweeks with a different search RNG
  and counting them separately triple-counts any effect that lands in one
  window;
- writes a markdown report with the per-window table, the win/loss/tie split,
  the standard error, a t statistic, a sign test and the caveat that overlapping
  windows make the standard error optimistic;
- computes no verdict. That is a human decision, recorded in
  `experiments/registry.md`.

`experiments/configs/null-arm.mjs` runs two IDENTICAL arms and must report
exactly zero on every trajectory (60 on the current configuration). Run it after touching the runner, the
worker or the replay harness. `--rerender <results.json>` recomputes the
statistics and the report from a finished run's stored cells, which is how a
change to the statistics is applied without re-running the replays.

Before measuring anything on a freshly downloaded archive, check it against
facts that do not come from the app:

```sh
node apps/fpl-planner/scripts/validate-history.mjs
```

A season contains 11 x 2 x 380 starts; a row's points rebuild from its own
components under the scoring table; `players_raw.csv` has to exist or a
cross-season join has no `code` to key on; a repeated player-gameweek is a
double gameweek when the fixture ids differ and a duplicate when they do not.
Both data defects found on 2026-08-12 would have shown up here in seconds.

## The availability signal (off by default)

`scripts/fetch-availability.mjs` pulls historical EPL injury and doubt records
from API-Football (the key lives in Netlify env as `APIFOOTBALL_KEY`, free tier,
one request per season, no pagination) and the replay can consume them behind
`FPL_AVAILABILITY=1`. It ships OFF: the signal is retrospective by construction
(a record's fixture date is a kickoff, which is after the deadline, so only
earlier gameweeks may inform a prediction), which means it flags a player the
week AFTER he goes down and clears him the week AFTER he returns.

Its prediction metrics improve on all three seasons and its planner points do
not. Settled on 2026-08-12 on a corrected instrument: **+11.4 points a window
with a standard error of 10.8, seven wins and seven losses, sign test p = 1.00**,
and the whole aggregate is one window (2023-24 gw20-32). A REJECT in
`experiments/registry.md`, reopened only by a pre-deadline source of team news or
an expected return date. With the flag unset the replay is bit-identical to not
having the feature.

## Sample data (`?demo=1`)

`data/sample/` holds a synthetic in-season snapshot (about 120 KB): 320 players across all 20 clubs, all 380 fixtures with 12 gameweeks played, a 15-man squad whose purchase prices differ from current prices, a bank, 2 rolled free transfers, a wildcard and a bench boost already spent, an injured player in the squad, and a blank gameweek at GW16 with the matching double at GW17.

It exists because the in-season experience cannot be tested against live data until the season starts. **It is never a silent fallback.** It loads only when the URL asks for it, `api.useSampleData()` refuses any bundle not labelled `sample: true`, and the flag travels all the way to the data-status panel.

Players and fixtures are stored as a column table (field names once, one row per record) purely for size; `expandTable()` in `js/data/sample.js` restores the exact upstream shape before anything else sees it.

## Storage, sync and removal

Four keys, all in the `fplPlannerApp` sync namespace registered in
`sync-system/app-sync-init.js`: `fplPlannerTeamId`, `fplPlannerSettings`,
`fplPlannerPlanHistory` and `fplPlannerSquadSnapshot`. Plan history is kept per
FPL team ID and season (`{ v: 2, scopes: { "<teamId>|<season>": { teamId,
season, touchedAt, gws } } }`, `js/ui/store.js`): each scope holds at most 5
versions per gameweek and 8 gameweeks, and only the 3 most recently written
scopes are kept, so the synced value stays bounded (143 KB at every cap, measured
with real snapshots). Every reader gets one scope's per-gameweek map, so a plan
is compared only with the same team's earlier plan for the same season and
gameweek (the version kept in memory is used only for its own gameweek), and the
History tab lists only that team's plans. Sample mode has no scope: it reads
and writes no stored history. History saved before 2026-10-25 had no team or
season and is never attributed to anyone; the first scoped write replaces it.
A season the payload does not name gives no scope, so nothing is stored rather
than seasons being mixed. The bulk FPL data is NOT synced: it is large, public
and identical for every user, so `js/data/api.js` caches it under the unsynced
`fpl-planner:cache:` prefix. Signed out, everything works from localStorage.
One more key sits outside the namespace: `fplPlannerSeasonBaseline.v1`
(`js/engine/baseline.js`), the last complete season's public per-player totals
kept as the baseline. It is not synced, and neither removal below clears it.

Sync trouble is shown by the site's shared widget, `assets/js/sync-status.js`,
loaded as a classic script before `firebase-config.js` exactly as the other apps
load it. The page has no `[data-sync-status-slot]` pill, so the widget renders
into `#sync-banner` alone: the offline notice, a failed or rejected cloud write,
a sync that could not start, and a merge conflict. Until 2026-09-13 the page
carried the banner element and its stylesheet but never loaded the script, so
none of those ever appeared here.

Settings offers two removals, and says plainly that it cannot do the third:

- **Disconnect your FPL team** clears the team id and the squad snapshot. Both
  go through `localStorage.removeItem`, which the sync layer turns into a
  tombstone, so the cloud copy of those two keys goes with them. Plans and
  settings are untouched, and reconnecting the same team id restores everything.
- **Delete all FPL Planner data** clears all four keys and, when signed in,
  calls `eraseCloudData('fplPlannerApp')` to delete the whole Firestore
  document. It asks for confirmation first.
- Both also drop `fpl-planner:cache:entry/*`, the unsynced cache entries that
  hold this manager's squad, bank, history and transfers under a key containing
  his team id (`entryCacheKeys()` plus `fplApi.clearCache({ prefix: 'entry/' })`,
  which clears the in-memory copies too). The public bulk cache is kept: it is
  identical for every user and says nothing about anyone. Until 2026-08-22 both
  buttons left the entry keys behind.
- **Deleting the Shevato account** is not offered here, because the account
  spans every app on the site.

Both say which copies they actually removed, and say so differently when signed
out. `privacy.html` describes this behaviour, so the two have to stay in step.

## Viewing locally

It is a static app, but the FPL API cannot be read from a browser without the proxy, so how you serve it decides what data you get:

```sh
# Full experience, including live FPL data: runs the Netlify function too.
netlify dev
# open http://localhost:8888/apps/fpl-planner/        (netlify.toml pins 8888)

# Plain static server: the proxy does not exist, and a direct call to FPL is
# blocked by CORS. Use the sample dataset.
python3 -m http.server 8082
# open http://localhost:8082/apps/fpl-planner/?demo=1
```

**The two-port trap:** `netlify dev` listens twice, on the Netlify proxy (8888)
and on an internal static file server (commonly 3999). Only the proxy routes
`/.netlify/functions/*`. Open the internal port and every data call 404s, then
the direct fallback dies on CORS. The app detects that exact combination and
says which port to use (`ProxyUnavailableError` in `js/data/api.js`) instead of
showing a generic network error.

## Running tests

```sh
npm run test:fpl-planner          # apps/fpl-planner/tests/
node --test netlify/functions/tests/fpl.test.mjs
npm test                          # everything, from the repo root
npm run test:fpl-planner:e2e      # the browser suites in e2e/
npm run test:mutation:fpl         # do the tests catch a broken rule? (weekly on CI)
node apps/fpl-planner/scripts/evidence-probe.mjs --direct --entry 3855835 --sample 12
```

**The regression safeguards (2026-10-17).** Four files test whole categories
of defect against oracles the engine does not supply (FINDINGS, "Regression
prevention: the defect ledger"; the rules are in the repository `CLAUDE.md`):

- `tests/manager-state-properties.test.mjs`: an FPL rules calculator written
  inside the test, 1,000 generated seasons and every prefix, and the payloads
  the app can actually receive perturbed (history 1 to 3 weeks behind, the
  transfer list short, a chip row missing): the engine returns the truth or
  withholds, never a different number. About 3 s.
- `tests/optimizer-reference.test.mjs`: every legal single and pair scored
  exactly on squads derived from real managers (0 to 5 free transfers, bank 0,
  a binding club limit, each risk profile), differential checks between paths
  that answer the same question ("why not" depth, re-scored plans, ordering,
  determinism) and metamorphic properties, plus a property that within one
  move count the search's exact stage orders plans exactly as the planner's
  `scoreCandidate` does. About 28 s. The five squads registry 50 was found on
  are reference cases (they were `todo` until 2026-11-02, ledger row 33).
- `tests/surface-consistency.test.mjs`: 60 real plans (managers, risk
  profiles, horizons, chip states, the GW19 expiry week) rendered with the
  shipped dashboard code in worker threads; the surfaces must agree with the
  numbers and each other, and a copy lint runs over every rendered line.
- `scripts/mutation-check.mjs` (`npm run test:mutation:fpl`, and weekly in
  `scheduled.yml`, in four shards): breaks 92 critical rules one at a time in a
  temporary copy and requires the mapped tests to fail, after those tests pass
  on the unmutated copy; `--shard i/n` runs one share, and each kill names the
  test that made it. `tests/mutation-check.test.mjs` keeps the table in step
  with the code on every run and fails if it outgrows the weekly job's limit.

The GitHub health probe also plans a rotating sample of real managers every
six hours (`--sample`, top, deep and newest ranks, at most about 75 polite
reads, one at a time and at least a second apart on the monotonic clock, so a
wall clock that steps cannot shorten the gap; standings pages are drawn
inside the ranked list, the latest `ranked_count`, and a page past its end is
drawn again below it up to three times), prints the paths they exercise, and exits 1 on an application failure
and 2 on an upstream-only one; a requested check that could not run is never
reported as OK.

`e2e/` drives a real headless browser through the interactive scenario workflow
and through the gameweek boundaries (pre-season, the deadline crossing, a
gameweek in play, a transfer made between gameweeks) by intercepting the proxy
and shifting the page clock. It exists because the states that matter most are
not reachable from `?demo=1`, and because the interactive squad editor shipped
with green unit tests while being unusable in a browser.

Engine tests never touch the network. They run against committed fixtures in `tests/fixtures/`, documented in `tests/fixtures/README.md`, which deliberately include an injured player, a doubtful player, promoted-club players with no Premier League minutes, real price movement, a blank gameweek and a double gameweek.

`tests/fixtures/gw1-2026/` is different: it is the real 2026/27 opening gameweek,
captured off the live proxy on 2026-08-21 and trimmed to a base plus one delta
per lifecycle state (pre-season, the totals cleared at the rollover, a match in
play, full time with bonus outstanding), plus a squad and its live scores. It is
sanitized of any real entry identity and regenerated by
`scripts/derive-gw1-fixtures.mjs`. `tests/season-lifecycle.test.mjs` pins the
live incident to it.

`tests/fixtures/xp-calibration-2026/` is the whole league as served after
gameweek 4 of 2026/27 was signed off, plus gameweek 3's and 4's live stats per
player, derived by `scripts/derive-calibration-fixtures.mjs`.
`tests/xp-calibration-guard.test.mjs` rebuilds the GW3 and GW4 deadlines from
it, resolves them exactly as the app does, and holds the projections to the
calibration bands against what those gameweeks produced; the model that shipped
before 2026-09-16 breaks them, and the test proves the bands are not vacuous by
compressing today's projections the same way.

`tests/fixtures/gw7-2026/` is the whole league as served the day before the
GW7 deadline of 2026/27 with five REAL managers beside it (identities removed),
each chosen for a path that broke or was found broken that day: the owner, a
three-free-transfer squad, a Bench Boost plan, a Triple Captain held on a tie
and a GW6 Free Hit. `tests/real-deadline-gw7.test.mjs` plans each exactly as the
app does and runs every `plan-audit.mjs` check on it; it is derived by
`scripts/derive-gw7-fixtures.mjs`. `tests/fixtures/real-histories-2026-gw6.json`
is 411 real managers' season histories reduced to transfers, charged hits and
chips; `tests/transfer-state-real.test.mjs` holds the free-transfer replay to
every one of those 2,454 charges.

`tests/fixtures/gw10-2026/` is the whole league on 2026-11-05 (GW9 finished,
GW10 next), with no managers, derived the same way. That gameweek one defender
out-projects every attacker, which the old `projection_inverted` rule read as a
collapsed pool; `tests/real-deadline-gw10.test.mjs` holds the app to its full
licence there, and `tests/probe.test.mjs` runs the probe on it with and without
the attackers' numerators cleared.

`tests/fixtures/gw4-2026/` is the payload served on 2026-09-13 with MUN v MCI in
play, plus that gameweek's live stats per player, derived by
`scripts/derive-gw4-fixtures.mjs`. `tests/live-match-window.test.mjs` rebuilds
every GW4 kickoff window from it (before kickoff, in play, with the fixture list
lagging the totals, at full time) and asserts that no match being played moves
the league.

### The live-season archive and scorecard

Nothing archived FPL's payloads as they stood at each deadline, so the live
season could never be scored, FPL's own `ep_next` could never be used as an
honest baseline (the community archive's `xP` column contains the result it
predicts), and injury flags had no history. `scripts/lib/archive.mjs` holds the
gate, the records and the dedupe; two schedulers run it:

- **The capture runs on Netlify** (`netlify/functions/fpl-archive-capture.mjs`,
  hourly at :07) into the `fpl-archive` blob store
  (`netlify/functions/lib/fpl-archive-stage.mjs`). GitHub fires this
  repository's schedules hours late or not at all: on 2026-10-10, the day after
  the archive shipped on GitHub Actions alone, its hourly cron ran once between
  03:17 and 14:17 UTC and GW6's post-deadline snapshot was lost. Netlify's
  scheduler fires on time.
- **The release copy runs on GitHub** (`.github/workflows/fpl-archive.yml`,
  `scripts/archive-snapshot.mjs --release --staged`): whenever it runs it pulls
  what Netlify staged (`netlify/functions/fpl-archive-export.mjs`, read-only,
  public data only, a snapshot name or nothing), downloads only what the
  release does not already hold, checks each file against its manifest hash,
  uploads what the release lacks, and then runs the same gate itself to fill
  any gap Netlify left. Network and gh calls are retried with backoff, a run
  that died half way is finished by the next one, and the new manifest is read
  back before the run counts as done (`scripts/lib/archive-release.mjs`). The
  copy does not need FPL: when FPL's bootstrap cannot be read the season comes
  from the export's season list, everything staged is still copied, and only
  the gate's own capture waits for the next run (`scripts/lib/archive-run.mjs`,
  which runs the whole sequence).

The gate:

| phase | when | what |
| --- | --- | --- |
| `pre` | within 26 h of the next deadline, at most every 6 h, always once in the final 2 h | `bootstrap-static`, `fixtures`, `event-status` |
| `post` | once in the 3 h after a deadline | the same |
| `live` | once when a gameweek is finished and `data_checked` | `event/{gw}/live` |

Each file is gzipped JSON holding the body exactly as served, its sha256, the
URL, the capture time and FPL's `Date` header, named
`<season>/<phase>-gw<NN>-<timestamp>-<kind>.json.gz`, created exclusively and
never overwritten; an unchanged payload is recorded in the manifest as a
pointer to the earlier file. Files live as assets of a prerelease per season
(`fpl-archive-2026-27`), uploaded without `--clobber`; the manifest is the one
thing replaced, after checking the new one keeps every old entry. It lives in
three assets, `manifest.json` (what consumers read) and `manifest.copy-1.json`
/ `manifest.copy-2.json`, replaced one at a time, copy first, so gh's
delete-then-upload never leaves the release without the newest index. About 1.1 MB
a gameweek, 40 MB a season. Exit codes: 0 done; 75, a warning the workflow
passes, when FPL could not be read ("the game is being updated", a refusal, no
answer) on a scheduled run that still copied everything staged, since the next
run retries and a missed deadline is the health run's alert; 1 for a failed
copy, a capture the gate found due and could not take, or a capture a person
asked for that FPL refused. One capture failing never discards another taken
in the same run, on either scheduler. A refused read is logged with the
answering edge's headers and the start of its body.

`scripts/scorecard.mjs` rebuilds every archived `pre` snapshot exactly as the
app resolves it, projects that gameweek and scores it against the archived
`live` stats beside points-per-club-match and FPL's `ep_next` from the same
snapshot: bias, MAE, RMSE, MAE at 60+ minutes, rank correlation, top-twenty
points, captain points and start calibration, appended to a cumulative history
with a drift flag (engine rank correlation under the naive baseline three
gameweeks running). It refuses a snapshot captured after its deadline.
`--fixtures` scores the committed 2026 captures as a smoke test.

Release limits and recovery: GitHub caps a release at 1000 assets, so the
script stops at 900 with instructions to start a second release for the
season; a snapshot asset the manifest does not list (a run that died between
the snapshot upload and the manifest upload) is indexed from its own record by
the next run, a copy ahead of `manifest.json` becomes the base, and an asset
that is not a whole record is reported on every run and never deleted. Release creation is plain `--prerelease` (a prerelease is never the
repository's latest), which works on old `gh` versions too.

The proxy's own cache is pruned separately: `netlify/functions/fpl-cache-prune.mjs`,
a Netlify scheduled function at 04:00 UTC daily, deletes per-manager cache
copies (`v1:entry__...`) fetched more than 14 days ago and leases expired more
than an hour, at most 2000 a run, and never a shared key, the deadline meta or
the quota counters. Those copies are re-fetchable caches of public FPL data;
history lives in the archive above.

### The health probe

```sh
node apps/fpl-planner/scripts/evidence-probe.mjs             # live proxy
node apps/fpl-planner/scripts/evidence-probe.mjs --bootstrap FILE --fixtures FILE
node apps/fpl-planner/scripts/evidence-probe.mjs --record    # save this reading
node apps/fpl-planner/scripts/evidence-probe.mjs --json
node apps/fpl-planner/scripts/evidence-probe.mjs --entry 3855835  # also plan a real manager
```

It resolves the payload exactly as the app does for a first-time visitor
(`engine/world.js` with the shipped previous season), reports the lifecycle
phase, the evidence classification, the prior in force, the baseline assessment
and the readiness level, then judges a set of NAMED INVARIANTS and exits
non-zero if any fails. Two of them are the 2026-09-16 audit's: players who have
started every match are read as starters, and none of them is less likely to
play than a substitute. Since 2026-10-09 it also checks payload shape first, that the next deadline is
in the future, that every fixture of a finished gameweek was played, that
projections build for every player, that the engine's projections
rank-correlate with FPL's `ep_next` at 0.6 or more (0.835 over 667 players on
2026-10-09; scrambling a quarter of the projections reads 0.603), and that a
plan built from the payload passes `validatePlan`. `--direct` reads FPL itself
(the proxy refuses a CI runner's origin) and `--now` judges freshness for
saved files. The invariants live in `scripts/lib/probe.mjs`, shared by this CLI
and the scheduled run.

**A real manager, not only a built squad** (2026-10-16). `--entry ID` (or
`--entry-dir DIR` for saved payloads) reads one manager's entry, history,
transfers and current picks, and the revert squad after a Free Hit, the way
`js/app.js` `loadTeam` does, and adds the checks of
`scripts/lib/plan-audit.mjs`: his free-transfer replay reproduces every hit FPL
charged (`chargedHitDisagreements` in `transfer-state.js`), the chips offered
equal the raw bootstrap catalogue less the chips he played, the squad, bank and
value read agree with FPL, and his plan, built with the app's default
settings, agrees with its own numbers (no runner-up ranked above it unless the
hit bar overruled it, none projecting visibly more without its card saying
why, the expected points equal their parts, money, free transfers, the
headline and the projected chain). Until then nothing automated ever read a
real manager, which is why 19 of the 21 live-season defects reached the owner
first (FINDINGS, "Why every pre-gameweek audit found something").

On a schedule it runs on Netlify, not GitHub: `netlify/functions/fpl-health.mjs`
is invoked hourly at :41 and probes production through the proxy once per
six-hour slot (00:41, 06:41, 12:41 and 18:41 UTC; a slot the scheduler skipped
is made up the next hour), and in the hours between only while the last stored
result is red (`slotFor`), so a recovery is seen within an hour rather than at
the next slot. It stores the result in the `fpl-health` blob store. A run is the payload invariants plus "the previous scheduled
run recorded its result" and "the deadline archive holds the captures due by
now" (a pre capture once the next deadline is under 24 hours away, a post
capture from 4 to 30 hours after the last one, read from the `fpl-archive`
staging store; `archiveCoverageFailures` in `scripts/lib/archive.mjs`), and the
real-entry squad-state checks above on the manager `FPL_HEALTH_ENTRY` names
(default the owner's 3855835, `none` turns it off), read through the proxy,
about 2 seconds locally and 10 to 19 on Netlify (its limit is 30). That run
plans the built squad, not the manager: a manager holding a Wildcard and a Free
Hit costs about three times the plan CPU, which the limit cannot carry, so his
plan and its consistency checks run in the workflow's `full` mode, which also
runs on its schedule. `/.netlify/functions/fpl-health-status` serves it: 200 when the
last run passed and is under 7 hours old; 503 when it failed, when no run has
landed for 7 hours, when a run claimed its slot and never stored a result, or
before the first run (`?history` adds the last 120 runs). Each result and
history row also carries `plan: { wallMs, cpuMs }`, the built-squad plan's
wall and process CPU time (`timePlan` in `scripts/lib/probe.mjs`; `null` when
no plan was built, absent on rows before 2026-11-22), and the report's plan
line prints both. It is diagnostic only and decides no check. Every reader and
writer of the store opens it with strong consistency (`openStrongStore`), so
the status shows a run the moment it is stored. When the proxy answers a payload
stale, its own call to FPL has just failed, so the run asks FPL once, directly
(5-second timeout), and adds the answer and how long it took to the failed
check and the report (for a non-200, also the edge that answered and the start
of its body); a healthy run asks FPL nothing. The run reads the proxy as the
app does, which retries a 503 once (`js/data/api.js`): a 503 or a stale copy
whose `x-fpl-upstream` header names an FPL-side cause (`refused`, `backoff`,
`error`, `refreshing`) is read once more a second later and judged on that
second answer, and the first is printed as a `transient` line and counted in
the history (`transient`). An answer degraded for our own reasons (no header,
`quota`) or any other status is never re-read, and a second bad answer fails
the check as before. Two more checks close the run:
"FPL has not refused the proxy for long since the last run" reads the proxy's
refusal record (below) and fails on an episode of 30 minutes or more, printing
shorter ones in the report; it skips refusals the previous run already judged
(stored as `refusalSeen`), so one episode is reported once, and "the run finishes well inside Netlify's
30-second limit" fails past 24 seconds, so a run drifting towards the kill says
so while it can still store a result. Since the follow-up audit (2026-10-16): each proxy answer is held
to the freshness its own path is allowed (`freshLimitSeconds`: a finished
gameweek's picks, read after a Free Hit, may be a day old; everything the plan
reads, an hour), so the week after a Free Hit no longer goes red on correct
data; anything quoted from an upstream body is scrubbed of team ids before it
is stored or published (`scrubUpstreamText`); a throw while reading the
previous reading is stored as a failed run, and a failed history write no
longer costs the alert. `--entry none` probes without a manager on GitHub as
on Netlify, and any other non-numeric entry fails before fetching.

FPL's update after a deadline (since 2026-10-24). For about half an hour after
every deadline FPL 503s manager reads while it moves the gameweek on; both
probes treat the hour after the most recent deadline (`UPDATE_WINDOW_MS` in
`scripts/lib/probe.mjs`, equal to the proxy's `POST_DEADLINE_WINDOW_MS`) as
FPL's maintenance, not a failure. The CLI (`evidence-probe.mjs`) asks a read
that comes back 5xx, or with FPL's "The game is being updated." at any status,
again every minute (`FPL_PROBE_UPDATE_POLL_MS` in tests) until FPL answers or
the window closes, then runs every check; an `update` line says what was
waited. A read still failing when the window closes is UPSTREAM as before and
says it outlasted the update; a 403, 429, 404, timeout or network error is
never waited for. The workflow's `probe` job allows 75 minutes for this. The
Netlify run cannot wait inside 30 seconds, so when the proxy's stored deadlines
put it inside the window it claims nothing, writes `deferred`
(`{ at, slot, deadline, until }`) to the `fpl-health` store and leaves the slot
to the next hourly invocation, which is past the window by construction.
`fpl-health-status` shows a deferral newer than `latest` as `deferred`, and it
and the monitor count it as the scheduler running for the 7-hour staleness
check; it never changes `latest`'s verdict, so a red run stays red.

Alerting. A failure is logged as an error, and when `FPL_HEALTH_GITHUB_TOKEN`
(fine-grained, Actions read/write on this repository only) is set in Netlify,
the run starts `.github/workflows/fpl-health.yml` in mode `monitor` at once,
on a failure and on a possible recovery, with `expect_at` naming itself (but
not for a run that fails exactly as the one before it did, so the hourly
recheck of an open incident is not an email an hour). That
job runs `scripts/health-monitor.mjs`, which reads the status endpoint (waiting
up to 90 seconds for it to show the run named by `expect_at`, and failing as
"status endpoint shows an old result" rather than judging an older run), judges
it by its own clock, keeps one `[fpl-health]` issue (opened with an @mention of the
owner, silent while the same thing stays wrong, one comment when it changes,
closed on recovery) and fails while anything is wrong, so GitHub emails the
owner. The workflow's own schedule (`53 */6 * * *`) runs the same job as the
independent, late backstop, and the same schedule runs mode `full`: the probe
on a runner with `--direct --entry`, failing (and so emailing the owner) when
the manager's plan or squad state breaks a check. By hand: mode `full` runs it
on demand; `drill-failure` and `drill-recovery` rehearse the alert on a
synthetic status against a separate `[fpl-health drill]` issue. Why it is built
this way, and Netlify's limits: FINDINGS, "GitHub's scheduler cannot carry a
deadline archive".

It used to end in a bare "is the projected total
between 30 and 100", which passed a broken pipeline at 31.5 the same day it
failed the same pipeline at 14.5. Absolute thresholds cannot separate healthy
from wrong-by-a-factor, so the invariants include change detection: `--record`
stores a reading, and a later run fails if the best eleven has moved more than
25% without the classification changing. Once any gameweek has finished, a
`previous-season` reading is itself a failure, because FPL clears the totals when
GW1 goes current, and a previous season attached as the prior never makes a
payload read as last season.

The historical replay is NOT covered by that: it runs on a gitignored archive
that only exists on a machine that has downloaded it. `tests/backtest.test.mjs`
and `tests/replay-evidence.test.mjs` generate synthetic seasons in the archive's
own CSV shape and drive the identical code path, so the suite stays hermetic
while still walking the replay end to end. The few tests that DO want the real
archive (`tests/player-identity.test.mjs`, `tests/train-dedupe.test.mjs`) skip
without it, and each of those files carries a guard test asserting the exact
skip set for the machine's archive state, so a silently changed skip count
fails instead of vanishing.

Performance budgets are asserted in CPU time (`process.cpuUsage()`), never
wall time, because `npm test` runs suites in parallel and wall time then
measures the machine rather than the planner. The full-plan ceiling has one
owner, `tests/perf-live-size.test.mjs`, mirrored by `tests/invariants.test.mjs`;
`tests/perf-budget.test.mjs` keeps the fast fixture-sized measurement without a
ceiling of its own, because a ceiling on the smaller pool is strictly dominated
by the same number on the live-sized one.
