# FPL Planner experiment registry

One entry per experiment that changed, or tried to change, how the planner
decides. It exists so that a known-failed idea is not re-tested from scratch,
and so that an accepted number can be traced back to the run that justified it.

An entry is written when the decision is made, whichever way it goes. A REJECT
is as useful as an ACCEPT: it is the only record that the idea was tried.

Rules for this file:

- Season points come from `node apps/fpl-planner/scripts/backtest.mjs --season
  <season>` at the shipped default horizon, all 38 gameweeks, seed 1, balanced
  risk, analytic projections, in the production evidence regime (entry 29: the
  payloads and previous-season asset production would have read, resolved
  through `engine/world.js`). Entries before 29 were measured with the previous
  season seeded at weight 0.5, a regime production never ran; `--regime seeded`
  reproduces it. From entry 31 the production regime shows each deadline the
  fixture list as it was known then (`fixtureLead`, default 3). Anything else is
  stated in the entry.
- All three comparable seasons are reported (2022-23, 2023-24, 2024-25), never a
  single season and never an aggregate on its own. Consistency is part of the
  result.
- Before and after are replayed back to back on the same working tree. The
  absolute numbers move whenever the replay harness or the projection path
  moves, so a delta is only meaningful against a baseline measured beside it.
- A prediction metric that improves is not a result. Only season points decide.

Baselines, same settings. Measured 2026-08-12 on the corrected replay evidence
(`experiments/replay-evidence.md`) at the shipped default horizon, which is now
5 (entry 9):

| strategy  | 2022-23 | 2023-24 | 2024-25 |  total |
|-----------|--------:|--------:|--------:|-------:|
| planner   |    2209 |    2208 |    2453 |   6870 |
| greedy-xp |    2076 |    2219 |    2253 |   6548 |
| hold      |    1453 |    2107 |    2112 |   5672 |
| fdr       |    1255 |    1010 |    1282 |   3547 |

(2026-10-09: the deciding instrument is THREE production-regime seasons,
2023-24 to 2025-26, x 5 windows x 3 seeds = 15 windows and 45 trajectories, and
its control on the current tree is 34,470, entry 45. 2022-23 replays in the
production regime since 2021-22 was downloaded but stays out: it has no xG
before gameweek 16. The paragraph below is the pre-2026-09-16 seeded-regime
record.)

The deciding instrument is now FOUR seasons x 5 sliding windows x 3 seeds =
**20 window observations, 60 paired trajectories** (entry 15). Current control:
**44,296** (10,897 / 10,943 / 11,779 / 10,677), measured after entry 17's
defcon-denominator fix, which also corrected the pooled shrinkage target and so
moved every season. Chips-on full seasons under each season's own rules were
9,015 before entry 17. Superseded: 44,181 (entry 15), 34,051 (entries 11+14),
34,071, 33,684, 32,713.

`greedy-xp` is this planner at horizon 1 and so does not move with the default;
`hold` and `fdr` do, because their opening squad is built over the horizon.

**Do not compare a new number against any of these without re-measuring the
control arm on your own tree.** That instruction has now been vindicated four
times, most recently by a 1253-point move.

> ### DO NOT QUOTE ANY PLANNER NUMBER PUBLISHED IN THIS FILE BEFORE 2026-08-12
>
> The replay's minutes model was degenerate. Its start-rate numerator carried
> half of the previous season and its denominator counted only this one, so
> pStart was pinned at 1.000 for 89% of the owned pool at gameweek 3 and for a
> majority of it through gameweek 20. Separately, the 2022-23 archive has no
> `starts` column at all for gameweeks 1 to 15, which inverted that stretch into
> a league of substitutes.
>
> Expected minutes multiply every other component of a projection, so for roughly
> half of every replayed season the instrument had its single most
> decision-relevant quantity held at a constant. Correcting both is worth +1253
> points over 45 paired trajectories, larger than any effect this file has ever
> accepted or rejected.
>
> The full audit, the 98.6%-validated reconstruction and the before/after tables
> are in `experiments/replay-evidence.md`.
>
> The older warnings below still stand as history: the broken cross-season join
> (2026-08-11) and the broken transfer model (2026-08-11).

> ### EVERY PLANNER NUMBER IN THIS FILE WAS MEASURED WITH A BROKEN CROSS-SEASON
> ### JOIN, INCLUDING THE ONES CORRECTED FOR THE TRANSFER MODEL
>
> The replay seeds a player's rates at gameweek 1 from the season before, which
> at gameweek 1 is the only evidence there is. It matched the two seasons on the
> archive's raw `name` string, and the archive respells returning players freely:
> accents restored, maternal surnames added, nicknames expanded, Japanese names
> flipped. So the join silently dropped 14 of 526 returning players entering
> 2023-24 and 23 of 513 entering 2024-25, throwing away 11,366 and 19,061
> prior-season minutes. Rodri, Tomiyasu, Mitoma, Coufal and Joe Gomez each began
> a season looking to the planner like a man who had never played.
>
> It never matched the WRONG player, so no entry below is corrupt the way an
> `element` join would have made it. It is understated, in a different direction
> and by a different amount in each season, which is enough to make any two
> entries measured either side of the fix incomparable.
>
> `code` is now the canonical identity, verified stable on all four seasons we
> hold, and the join resolves 100% of returning players with zero collisions. The
> full audit, the evidence that `element` is reassigned every season, and the
> before/after replays are in `experiments/cross-season-identity.md`.
>
> Entries below have NOT been re-run except where an entry says so.
>
> ### EVERY PLANNER NUMBER PUBLISHED IN THIS FILE BEFORE 2026-08-11 WAS MEASURED
> ### WITH A BROKEN TRANSFER MODEL
>
> The engine gave itself ONE FREE TRANSFER TOO MANY in every gameweek of every
> season of every replay. `computeFreeTransfers` seeded the count at 1 BEFORE
> gameweek 1 and then added the weekly transfer for gameweek 2 on top, so a
> manager who never transferred was modelled with 2 free transfers going into
> gameweek 2, 3 into gameweek 3, 4 into gameweek 4 and 5 into gameweek 5, against
> a true 1, 2, 3 and 4. Separately, the pre-season branch reported
> `rules.maxFreeTransfers` (five, the CAP) where the true answer is unlimited.
>
> This was not cosmetic. The free-transfer count enters the optimizer's objective
> twice: it decides how many of a candidate's transfers are charged at
> `rules.hitCost`, and it prices what a candidate banks. Every transfer decision
> in every replay behind the entries below was therefore taken under a constraint
> the real game does not have.
>
> The old baseline table read planner 2151 / 1817 / 2371 = 6339, greedy-xp 6128,
> hold 5543, and the nine chip-free windows read 6324 before registry entry 4 and
> 6402 after it. Those are superseded, not archived as valid. The per-entry
> tables below have NOT been re-run; each entry now carries a note saying so.
>
> `js/engine/transfer-state.js` is the only module allowed to do this arithmetic
> now, and `tests/transfer-state.test.mjs` walks the transitions as sequences,
> which is what the previous 3000 passing assertions could not do: every one of
> them checked that a snapshot was LEGAL, and a manager carrying one extra free
> transfer all season is legal in every single gameweek.

---

## 1. Default planning horizon, 5 to 3

- **Date:** 2026-08-10
- **What changed:** `DEFAULT_HORIZON` in `js/engine/planner.js`, 5 to 3. The
  horizon stays user configurable at 3, 5 or 8 in Settings; this is only the
  number a manager gets before they choose one.
- **Prediction metric:** projection bias, reported by the backtest, on 2024-25:
  +0.3 points per gameweek at horizon 3 against +8.0 at horizon 5 (positive
  means the model overprojected).
- **Planner points, measured against greedy-xp:**

  | season         | h3 vs greedy | h5 vs greedy |
  |----------------|-------------:|-------------:|
  | 2022-23        |          +85 |         +159 |
  | 2023-24        |          +39 |          +93 |
  | 2024-25        |          +87 |         -222 |
  | 3 season total |         +211 |          +30 |

- **Decision: ACCEPT.** Horizon 3 beats the greedy baseline in every season.
  Horizon 5 wins two seasons and collapses in the third, so its three season
  edge is a coin toss dressed as a strategy. The mechanism is projection bias:
  each extra gameweek of horizon imports more projection error than the fixture
  swing it is reading is worth.
- **Re-test if:** projection calibration materially improves. The bias is the
  whole reason the shorter horizon wins, so a better calibrated projection could
  move the answer back out. Do not move the number without re-running the sweep.

- **2026-08-11, THE JUSTIFICATION ABOVE NO LONGER HOLDS AS WRITTEN. The DECISION
  survives, on a different instrument.** Both tables in this entry were measured
  with the broken transfer model. Re-measured on the corrected one, all 38
  gameweeks, seed 1, balanced:

  | season         | h3 points | h5 points | greedy | h3 vs greedy | h5 vs greedy |
  |----------------|----------:|----------:|-------:|-------------:|-------------:|
  | 2022-23        |      2131 |      2150 |   1995 |         +136 |         +155 |
  | 2023-24        |      1898 |      1947 |   1950 |          -52 |           -3 |
  | 2024-25        |      2087 |      2232 |   2131 |          -44 |         +101 |
  | 3 season total |      6116 |      6329 |   6076 |          +40 |         +253 |

  The claim "horizon 3 beats the greedy baseline in every season" is now FALSE:
  it beats it in one. The claim "horizon 5 collapses in the third season" is also
  now false: horizon 5 beats horizon 3 in all three, by 213 points in total.

  On the deciding instrument, the nine chip-free windows, the answer is the other
  way and it is not close:

  | season  | window  |   h3 |   h5 |
  |---------|---------|-----:|-----:|
  | 2022-23 | gw1-13  |  507 |  539 |
  | 2022-23 | gw14-26 |  794 |  787 |
  | 2022-23 | gw27-38 |  821 |  801 |
  | 2023-24 | gw1-13  |  747 |  745 |
  | 2023-24 | gw14-26 |  639 |  615 |
  | 2023-24 | gw27-38 |  802 |  728 |
  | 2024-25 | gw1-13  |  814 |  746 |
  | 2024-25 | gw14-26 |  883 |  756 |
  | 2024-25 | gw27-38 |  565 |  533 |
  | total   |         | **6572** | 6250 |

  Horizon 3 wins 8 of the 9 windows and the aggregate by 322. The Methodology
  section of this file ranks a single full-season replay as the WEAKEST
  instrument precisely because one forked chip cascades through everything after
  it, and the chips are exactly where the two full-season columns diverge. So
  `DEFAULT_HORIZON` stays at 3 and has NOT been changed.

  What must not be repeated is the sentence that justified it. The horizon's
  advantage over greedy is thinner and less consistent than this entry claimed,
  and it was the extra free transfer that made it look otherwise.
- **Re-test properly:** this comparison deserves instrument 3 (45 paired
  trajectories), which has never been run for the horizon. Two instruments
  disagreeing by 535 points is the signature the Methodology section says means
  the sample is too small to decide with.

- **2026-08-12: SUPERSEDED BY ENTRY 9. The decision is reversed and this entry's
  evidence is withdrawn.** Both tables here, and the nine-window table that
  rescued the decision on 2026-08-11, were measured on a replay whose start
  probability was pinned at 1.000 for most of the owned pool for half of every
  seeded season (entry 7). The re-test condition this entry wrote for itself
  fired at the same time, because correcting that evidence moved projection bias
  from about zero to -7 points a gameweek. Re-run on 45 paired trajectories read
  as 15 windows, horizon 5 beats horizon 3 by 21.6 points a window, t 2.32,
  11 windows to 4, positive in all three seasons. `DEFAULT_HORIZON` is 5.

  The durable lesson is not about the horizon. It is that this entry was decided
  twice, on two instruments, and both readings were of an engine whose most
  decision-relevant quantity was a constant. Check that the instrument can
  represent the change before measuring the change.

## 2. Trained ML artifact feeding the engine

- **Date:** 2026-08-10
- **What changed:** nothing shipped. `models/fpl-planner-v2.json` is loaded at
  runtime with `engineConsumes: []`, so no field of it reaches the engine.
- **Prediction metric:** the artifact's start calibrator beats its own
  statistical baseline on held-out data: test log loss 0.3006 against 0.3135,
  expected calibration error 0.0447 down to 0.0221.
- **Planner points, leakage-free replay** (train excluding the replayed season,
  then replay that season with and without the artifact):

  | season  | strategy  | without | with | delta |
  |---------|-----------|--------:|-----:|------:|
  | 2024-25 | planner   |    2371 | 2211 |  -160 |
  | 2024-25 | greedy-xp |    2284 | 2215 |   -69 |
  | 2024-25 | hold      |    2006 | 1953 |   -53 |
  | 2023-24 | planner   |    1943 | 1853 |   -90 |
  | 2023-24 | greedy-xp |    1947 | 1892 |   -55 |
  | 2023-24 | hold      |    1928 | 1944 |   +16 |

  Projection bias on 2024-25 moved from +0.33 to +2.6 points per gameweek, and
  the planner's edge over greedy collapsed from +87 to -4.
- **Decision: REJECT for production.** The artifact improves its own statistical
  metrics and loses season points in leakage-free replay, in both seasons and
  under two different decision rules. The calibrator JSON stays in the file so
  the decision can be re-tested, not because it is pending.
- **2026-08-11:** the table above was measured with the broken transfer model and
  has NOT been re-run. The verdict is not in doubt: the artifact loses in both
  seasons under all three decision rules, including `hold`, which makes no
  transfers at all and is provably untouched by the transfer fix. A defect that
  cannot reach `hold` cannot be what produced a -53 on `hold`.
- **Re-test if:** the engine's own projection path changes enough that the
  comparison is against a different baseline. A better log loss on its own is
  not grounds to re-enable it. Re-test with `scripts/backtest.mjs --model`
  against a season the artifact was not trained on; the script refuses a leaking
  combination.

## 3. Wildcard information maturity premium

- **Date:** 2026-08-11
- **The defect this was aimed at:** replay plays the first wildcard at gameweek 2
  in two of three seasons. The opening 15 is built with no in-season information
  at all, so after one gameweek the optimizer has enough new signal that a
  rebuild clears the flat 12 point `WILDCARD_HORIZON_THRESHOLD` easily. That one
  decision was worth +117 points in 2024-25 and -96 in 2023-24.
- **What was tried:** the wildcard bar stopped being a constant and became the
  flat threshold plus an optimism premium priced off how much football is behind
  the projections of the players the rebuild buys:

  ```
  premium = z * sigma * W * SUM over incoming players of
            max(0, 1/sqrt(n_i + n0) - 1/sqrt(n_mature))
  ```

  sigma = 2.7, the within-player SD of a gameweek score, measured over the three
  seasons (2.67, 2.76, 2.62). n_i = minutes/90 behind player i, read from the
  field `underlyingRates()` itself divides by. n0 = 0.25 nineties, the floor that
  says a cameo is not a sample. n_mature = 20 nineties, the evidence a later
  rebuild would stand on, which makes the premium vanish for a squad of
  established players instead of taxing April rebuilds for uncertainty there is
  no longer any way to reduce. W = the sum of the horizon's discount weights, so
  the premium is in the same discounted horizon points as the advantage. The sum
  is linear rather than a root sum of squares because selection turns estimation
  error into a one sided bias, and biases add. The same premium at weight 1 was
  also applied to the free hit, which is the same optimizer-built squad measured
  the same way.

- **Prediction metrics:** two were measured first, and neither supports the
  mechanism the premium assumes.
  - Attenuation of the projections (slope of realized on projected points, top
    260 owned players, per gameweek, leakage-free) does not degrade early. The
    slope sits near 1.0 from gameweek 2 onward and the correlation improves only
    mildly, r about 0.33 at m below 5 against 0.38 at m above 20.
  - Selection optimism of the top 15 projected players (their mean projection
    minus their mean realized score, net of the same gap over the whole pool)
    shows no decay through the season: +0.37 points per player at m 6 to 10
    against -0.13 at m 21 to 33, inside the noise of the measurement.

- **Planner points.** Before and after replayed back to back on the same tree,
  all 38 gameweeks, horizon 3, seed 1:

  | season  | wildcard gws before | wildcard gws after | before | after | delta |
  |---------|---------------------|--------------------|-------:|------:|------:|
  | 2022-23 | 6, 20               | 21                 |   2151 |  2065 |   -86 |
  | 2023-24 | 2, 24               | 2, 24              |   1817 |  1817 |     0 |
  | 2024-25 | 2, 30               | 8, 23              |   2371 |  2124 |  -247 |
  | total   |                     |                    |   6339 |  6006 |  -333 |

  | measure   | before | after |
  |-----------|-------:|------:|
  | vs greedy |   +211 |  -269 |
  | vs hold   |   +796 |  +463 |

  Variants, measured the same way earlier in the same session (directional: some
  of these runs straddled another agent's in-flight edits to `backtest.js`, and
  the baseline in that state was the same 6339 total):

  | variant                                     | 2022-23 | 2023-24 | 2024-25 | total |
  |---------------------------------------------|--------:|--------:|--------:|------:|
  | crude gate, no wildcard before m>=3          |    2151 |    1917 |    2250 |  6318 |
  | crude gate, no wildcard before m>=5          |    2151 |    1986 |    2326 |  6463 |
  | crude gate, no wildcard before m>=10         |    2111 |    1932 |    2333 |  6376 |
  | premium, no maturity term, z=0.4             |    2094 |    1895 |    2371 |  6360 |
  | premium, no maturity term, z=0.7             |    2094 |    1895 |    2256 |  6245 |
  | premium, no maturity term, z=1.0             |    2163 |    1809 |    2256 |  6228 |
  | premium, maturity term, wildcard only, z=1.0 |    2064 |    1817 |    2250 |  6131 |

- **Decision: REJECT.** The premium costs 333 points over three seasons, no
  season improves, and the planner's edge over greedy-xp inverts from +211 to
  -269. No setting of z was better than neutral, and z was not tuned to rescue
  it: 1 is the neutral anchor (one standard error of upward bias per selected
  player) and the sweep either did nothing below it or made things worse above.
- **2026-08-11:** every number in this entry, including the before column and the
  whole variant sweep, was measured with the broken transfer model, and none has
  been re-run. The verdict stands on its mechanism rather than its arithmetic:
  the measured rebuild advantage INVERTS the outcomes it is supposed to order
  (+116 measured for a wildcard worth -96, +42 for one worth +117), and the
  transfer allowance does not enter that inversion at all. The absolute totals in
  the tables are dead numbers; do not quote them or compare a new run against
  them.

- **Why it cannot work, which is the part worth keeping.** The measured rebuild
  advantage does not order the outcomes, it inverts them.

  | season  | gw2 rebuild, measured advantage | what that wildcard was worth |
  |---------|--------------------------------:|-----------------------------:|
  | 2023-24 |                    +116 points |                    -96 points |
  | 2024-25 |                     +42 points |                   +117 points |

  Any bar, uncertainty-scaled or not, blocks the +42 before it blocks the +116,
  so it removes the good early wildcard and keeps the bad one. That is exactly
  what the replay shows: 2023-24's gameweek 2 wildcard survived the premium
  untouched while 2024-25's was pushed to gameweek 8 and lost 247 points.

  Two supporting facts. The 2023-24 gameweek 2 rebuild projects 96 points per
  gameweek for an eleven plus captain, which is not a football number: it is
  built out of players with 2 and 16 minutes on the board whose per 90 rates are
  extrapolations of a cameo (one player with 2 minutes played projected 19.9
  points). And the weeks the planner currently plays a profitable wildcard have
  measured advantages of 13 to 18 points, barely over the flat 12, so a premium
  large enough to matter at gameweek 2 is also large enough to suppress those.
  The two regimes differ by a factor of 3 to 9 in measured advantage but only by
  a factor of about 5 in evidence, entering as 1/sqrt. No monotone function of
  evidence separates them.

- **Where the defect actually lives:** in the projection of a player who has
  played a cameo, not in `chips.js`. A per 90 rate estimated from 2 minutes with
  no shrinkage is what manufactures the 116 point advantage, and the chip
  evaluator is only the first place it becomes expensive. Shrinking early season
  rates toward a pre-season prior inside `projections.js` would fix the input
  rather than tax the output, and would improve transfers and lineups at the
  same time.
- **Do not re-test:** an uncertainty, standard error, shrinkage or value of
  information bar on the wildcard's measured advantage, in any of these forms.
  The measurement it would be scaling is the broken quantity.
- **Worth testing instead:** shrinkage of per 90 rates toward a pre-season prior
  when in-season minutes are thin, measured on transfers and lineups as well as
  chips. The crude gate rows above also hint that a wildcard held through the
  first few gameweeks is not itself harmful (m>=5 scored 6463 against a 6339
  baseline), but a gate is a rule with no mechanism, and the m>=3 and m>=10 rows
  either side of it move the other way, so the m>=5 row is a coin toss and not a
  finding.

---

# Methodology: how to measure a planner change

Read this before running another experiment. Four experiments have now been
rejected, and at least one of those rejections is under suspicion because the
instrument was too weak, not because the idea was bad. Getting the protocol
right matters more than the change being tested.

## The instruments, weakest to strongest

1. **One full-season replay.** Nearly useless on its own. It is a single
   deterministic trajectory, and one forked chip decision cascades through
   everything after it. Observed: moving a wildcard from gameweek 30 to 22
   diverged a second half by 211 points. Use it to sanity-check that a change
   did something, never to decide.
2. **Nine chip-free windows** (three seasons x gw1-13 / gw14-26 / gw27-38,
   chips removed from the rules catalogue so none can be played). Removes the
   chip cascade. **Current baseline total 6412**, measured 2026-08-11 on the
   corrected transfer state machine and the canonical identity join. The 6572
   this section used to quote was the same tree with the broken join; the 6324
   before that, and the 6402 that superseded it in entry 4, were both measured
   with the broken transfer model as well. Better than instrument 1, but still
   one seed, and the seed alone moves 9-10 of 15 windows with a mean spread of
   21-32 points.
3. **45 paired trajectories, read as FIFTEEN WINDOWS** (5 sliding windows x 3
   seasons, each replayed at 3 seeds, chips off). Pairs each arm against the
   control on the same trajectory so seed noise cancels instead of masquerading
   as signal. This is the instrument that decides.

   **Average the seeds inside a window before you count anything.** Three seeds
   through one window are the same thirteen gameweeks of the same season, with
   the same fixtures, the same prices and the same injuries; only the search RNG
   differs. Pairing removes that noise, which is what it is for, but it does not
   turn three correlated replays into three observations. Counting them
   separately triple-counts any effect that happens to land in one window, and
   that is not hypothetical: it is the entire difference between the availability
   signal reading t 1.51 (27W/15L) and t 1.06 (7W/7L/1T) on the same 90 replays.

   Report, in this order: the per-window mean, its standard error and t, the
   win/loss/tie split over the fifteen windows, the per-season split, and the
   per-window table so a total carried by one window cannot hide.

**Running it is one command and takes about three minutes:**

```sh
node apps/fpl-planner/scripts/experiment.mjs --config <experiments/configs/x.mjs>
```

`scripts/experiment.mjs` fingerprints the engine, the scripts and the season data
before the run and again after it, and refuses to report a run whose tree moved
underneath it. It re-measures the control arm every time and offers no way to
compare against a stored baseline. `experiments/configs/null-arm.mjs` runs two
identical arms and must report exactly zero on all 45 trajectories; run it after
touching the runner or the replay.

## The result that forced this

The availability experiment was REJECTED on instrument 2 at +5 points, a wash.
Re-measured on instrument 3 by a later experiment it read +620, t 1.88, 24 wins
/ 18 losses. Those were the same change, and the disagreement is what this
section was written to explain.

**2026-08-12: and the resolution was that neither reading meant anything.** Run
on a tree whose minutes model works, and counted per window rather than per
trajectory, the same change reads +11.4 a window with a standard error of 10.8,
seven wins and seven losses, and a sign test of exactly 1.00. Both of the
readings this section was built to reconcile were artefacts: instrument 2 was
noise, and instrument 3 was seed-triple-counting one good window on top of an
instrument that could not represent minutes.

**Both of those numbers are now void.** They were produced by replays whose
cross-season prior seeding matched two seasons on a raw name string and dropped
14 to 23 returning players per season. Re-measured with both join arms run on
one frozen tree, so the fix is separable from the tree:

| instrument | broken join | corrected join | swing |
| --- | ---: | ---: | ---: |
| 2, nine windows | -86 (4W/5L) | +113 (6W/3L) | +199, sign flips |
| 3, 45 trajectories | +542 (t 1.60, 30W/15L) | +574 (t 2.02, 31W/14L) | +32 |

The lesson this section drew is now much better evidenced, and it is sharper than
it was. The SAME underlying change, measured either side of the same data fix,
moves by 199 points and changes sign on instrument 2 and by 32 points on
instrument 3. The nine windows are not merely noisy, they are noisy enough to
invert a verdict on a defect that the stronger instrument barely registers.

The verdict remains NOT reopened: a voided rejection is not an acceptance, and
the mechanism that justified it is untouched. See the box at the top of
`experiments/availability-minutes.md`.

## Rules

- Report per-season AND aggregate. An aggregate gain hiding a single-season
  collapse is a rejection, not a win.
- Report wins, losses and ties, not only the total. A total can be carried by
  one lucky window.
- Re-measure the BEFORE arm yourself, on the tree you are testing. Several
  experiments here ran concurrently and the baseline moved under three of them.
- A non-monotone parameter sweep means noise dominates. Do not pick the best
  cell out of a non-monotone sweep, that is fitting the noise.
- Prediction metrics do not decide anything. Two experiments improved log loss,
  Brier, calibration and MAE, and both cost points or washed out. Points decide.
- **Before tuning anything, check that the replay runs the regime production
  runs.** Every minutes and prior-weight entry before 29 was measured on a
  replay that seeded half of last season all year, while production overlaid
  it at full weight and then dropped it at three matches. The model tuned on
  one shipped into the other and compressed every projection in the league
  (entry 29).
- **Before measuring a change to a model, check that the instrument can
  represent what the model does.** An availability signal was measured three
  times against a replay whose start probability was pinned at 1.000, and a
  start-rate experiment would have been measured against a season with no starts
  column. Both defects were invisible to 739 passing tests, because a
  probability of exactly 1 is a legal probability and a missing column parses as
  a zero.

---

## 4. Small-sample shrinkage + zero-minutes start probability

**Decision: ACCEPT.** Shipped. Reversible in one step, see section 12 of
`experiments/zero-minutes-and-shrinkage.md`.

Two defects that masked each other, which is why each failed alone:

- per-90 rates were computed from any sample size without shrinkage, so a
  2-minute cameo produced an xA/90 of 16.65 and a 19.9 point projection
- a player with ZERO minutes was assigned a start probability up to 0.78 from
  his PRICE, so shrinkage handed that phantom starter a plausible rate

Fixed together: quasi-Poisson empirical Bayes on the rates (k derived from
between vs within variance over 1686 player-seasons, not tuned), plus
`NO_HISTORY_PRIOR_MATCHES` fitted by maximum likelihood per season and shipped
at the conservative end of its range.

### The evidence, and why the instruments disagree

| protocol | before | after | delta | W-L-T |
| --- | ---: | ---: | ---: | --- |
| nine chip-free windows (decider) | 6324 | 6402 | **+78** | 5-4-0 |
| chip-free full 38 | 6247 | 6348 | **+101** | 2-1 |
| full season WITH chips | 6339 | 6107 | -232 | 1-2 |

**2026-08-11: all six of those numbers were measured with the broken transfer
model and have NOT been re-run.** The verdict is not reopened, on the mechanism
rather than the arithmetic: the defect this entry fixed is a per-90 rate
estimated from a 2-minute cameo, which is a PROJECTION defect, and the transfer
allowance does not appear anywhere in it. The calibration evidence below
(predicted 0.157 to 0.053 against an observed 0.063) is a property of the
projection model alone and is unaffected. The deltas are the part worth keeping;
the absolute totals are dead and the corrected tree scores 6116 with chips and
6572 across the nine windows.

Zero-minutes calibration, the number that says the defect was real: predicted
0.157 -> 0.053 against an observed 0.063, so a 2.49x overshoot became 0.84x.
The top price bin predicted 0.740 and observed 0.050. Aggregate error improved
too: MAE 2.155 -> 2.121, bias +0.144 -> +0.080.

**Why the chips-on loss did not decide it.** 2024-25 falls 278, but about 93 of
that is chips simply scoring less (free hit +49 to -2, bench boost +10 to 0) and
chip-free that same season loses only 6 across its three windows. The Methodology
section above ranks a single full-season replay as the WEAKEST instrument
precisely because one forked chip cascades through everything after it, and both
chip-free protocols are positive. Deciding on the weakest instrument, against two
stronger ones, would contradict the rule this file already sets.

### The other reason, stated plainly

This is not only a points question. All eight of the worst sub-90-minute
projections in the archive are gone: gameweek 3 of 2023-24 went from a 2-minute
player at 19.92 points to an 87-minute player at 3.72. The real season starts in
ten days, when EVERY player has near-zero minutes and this failure mode is at its
worst. Shipping a recommendation engine that projects a cameo substitute above a
premium striker costs trust that a backtest cannot measure.

**Gameweek 1 is untouched**: the decay weight is exactly 1 with no match played.

### Known cost, not hidden

A January signing is charged for the 20 matches he was not eligible for. Pooled,
that group starts 0.9% of the time so the aggregate is right, but the individual
answer is wrong until he plays once.

### What would overturn this

A 45-paired-trajectory run (instrument 3) showing a loss. It was started and did
not finish. Until then this rests on instruments 2 and 2b, both positive.

---

## 5. Free transfers: an authoritative state machine, and a season-long off-by-one

- **Date:** 2026-08-11
- **This is a correctness fix, not an experiment.** It is in this file because it
  invalidates every planner number the file published, and because the way it
  survived the test suite is the most useful thing in the entry.

### The defect

Two of them, both in `js/engine/squad.js`, and four more copies of the same
arithmetic scattered across `planner.js`, `transfers.js`, `chips.js` and
`backtest.js`.

1. **`computeFreeTransfers` was off by one for the whole season.** It seeded the
   count at 1 BEFORE gameweek 1 and then applied the weekly +1 for gameweek 2 on
   top. A manager who never transfers:

   | going into | it reported | the rules say |
   |------------|------------:|--------------:|
   | GW2        |           2 |             1 |
   | GW3        |           3 |             2 |
   | GW4        |           4 |             3 |
   | GW5        |           5 |             4 |
   | GW6        |           5 |             5 |

   The replay harness had the same seed independently (`emptySquad` started at
   `freeTransfers: 1`), so every gameweek of every historical replay ran one free
   transfer rich.

2. **Pre-season reported the CAP.** The draft branch set `freeTransfers:
   rules.maxFreeTransfers`, so the app told a manager with no squad that he had
   5 free transfers. Before the first deadline transfers are UNLIMITED, and the
   first gameweek after it has exactly ONE. Unlimited does not roll over. The
   projected plan then compounded it into "you go into next gameweek with 5 free
   transfers" for gameweeks 2 and 3.

### Optimizer-affecting, not display-only

The count enters the objective in two places, so this changed decisions rather
than captions:

- `hits = max(0, transfers - free)` decides how many of a candidate's transfers
  are charged 4 points. A candidate that was free at 2 banked is a hit at 1.
- the roll term prices what a candidate banks, in both `transfers.js`
  (`ftValuePoints`) and `planner.js` (`rollBonus`).

The proof is in the replay: transfer counts fall (217 to 202 across three
seasons), a hit appears in 2024-25 that the old model never had to take, and the
chip trajectory forks. The check that says it is the transfers and nothing else:
`hold`, which never transfers, is bit-identical before and after in all three
seasons (1605 / 1592 / 1771).

### Why 3000 passing tests did not catch it

Every assertion in the suite tested a SNAPSHOT: is this count between 0 and the
cap, is this plan legal, is this hit priced at 4. A manager carrying one extra
free transfer all season satisfies all of them, in every gameweek. There was no
test anywhere that walked gameweek 1 to gameweek 6 and asserted 1, 2, 3, 4, 5.

`tests/transfer-state.test.mjs` is that test, and it reads as sequences.

### The replay, before and after

Both arms replayed back to back on the same tree, all 38 gameweeks, horizon 3,
seed 1, balanced, previous season seeded where one exists.

| season  | measure   | before | after | delta |
|---------|-----------|-------:|------:|------:|
| 2022-23 | planner   |   2121 |  2131 |   +10 |
|         | vs greedy |   +139 |  +136 |    -3 |
|         | vs hold   |   +516 |  +526 |   +10 |
|         | transfers |     68 |    66 |    -2 |
|         | hits      |      0 |     0 |     0 |
| 2023-24 | planner   |   1893 |  1898 |    +5 |
|         | vs greedy |    -62 |   -52 |   +10 |
|         | vs hold   |   +301 |  +306 |    +5 |
|         | transfers |     73 |    72 |    -1 |
|         | hits      |      0 |     0 |     0 |
| 2024-25 | planner   |   2093 |  2087 |    -6 |
|         | vs greedy |    -13 |   -44 |   -31 |
|         | vs hold   |   +322 |  +316 |    -6 |
|         | transfers |     76 |    64 |   -12 |
|         | hits      |      0 |     1 |    +1 |
| total   | planner   |   6107 |  6116 |    +9 |

Baselines beside them: greedy-xp 6043 to 6076, hold 4968 to 4968.

Nine chip-free windows, the deciding instrument:

| season  | window  | before | after | delta |
|---------|---------|-------:|------:|------:|
| 2022-23 | gw1-13  |    559 |   507 |   -52 |
| 2022-23 | gw14-26 |    755 |   794 |   +39 |
| 2022-23 | gw27-38 |    783 |   821 |   +38 |
| 2023-24 | gw1-13  |    756 |   747 |    -9 |
| 2023-24 | gw14-26 |    617 |   639 |   +22 |
| 2023-24 | gw27-38 |    695 |   802 |  +107 |
| 2024-25 | gw1-13  |    780 |   814 |   +34 |
| 2024-25 | gw14-26 |    910 |   883 |   -27 |
| 2024-25 | gw27-38 |    547 |   565 |   +18 |
| total   |         |   6402 |  6572 | **+170**, 6-3-0 |

**The points are not the point.** +9 over three seasons with chips and +170
across the windows is well inside the noise this file documents (the seed alone
moves 9-10 of 15 windows). The change ships because the old arithmetic was not
the game's, not because the corrected arithmetic scores better. If it had cost
200 points it would still ship.

### What it changed structurally

`js/engine/transfer-state.js` is now the only module that knows how the
allowance evolves: a pre-season state that means unlimited rather than a number,
one `advance` that owns the gameweek-to-gameweek transition, one `hitCost`, one
`transferAccounting`. `squad.js`, `planner.js`, `transfers.js`, `chips.js`,
`backtest.js` and `explain.js` consume it and no longer carry copies of
`Math.min(cap, kept + 1)` or `max(0, count - free)`.

### Do not

- Do not compare a new experiment against any planner total published in this
  file before 2026-08-11. Re-measure the before arm on your own tree, which this
  file's Methodology section already required and which would have caught this
  four experiments ago.

---

## 6. Canonical cross-season player identity

- **Date:** 2026-08-11
- **Kind:** data-integrity fix, not a modelling change. No model behaviour was
  altered except where a join was wrong.
- **Files:** new `js/engine/player-identity.js`; `js/engine/backtest.js`,
  `scripts/fetch-history.mjs`, `scripts/backtest.mjs`, `scripts/train-model.mjs`,
  new `tests/player-identity.test.mjs`.
- **Full write-up:** `experiments/cross-season-identity.md`.

### What was wrong

FPL reassigns `element` every season. An element id present in two consecutive
seasons is the same footballer in 0.13%, 0.00% and 0.12% of cases across the
three pairs we hold, so a cross-season join keyed on it is a shuffle rather than
a lossy join. Found by regressing start rate in season N+1 on season N: slope
0.017 joined on `element` against 0.691 joined on name, for a quantity that is
one of the most persistent in the sport.

**No production code joined on `element` across a season.** The audit checked
every use of `element`, `id`, `code`, `player_id` and every player-keyed Map in
the repository, and the trainer, the availability pipeline, the minutes model
and the projection path are all within-season. The single cross-season join in
the shipped tree is the replay's prior-season seeding, and it matched on the
archive's raw `name` string: never the wrong player, but it discarded 14 of 526
returning players entering 2023-24 and 23 of 513 entering 2024-25, with 11,366
and 19,061 of their prior-season minutes. Rodri, Tomiyasu, Mitoma, Coufal and
Joe Gomez each started a season with no history at all.

### What was established

`code` is the canonical identifier, and that was measured rather than assumed.
It is ABSENT from `merged_gw.csv` in all four seasons; it is present in
`players_raw.csv` in the same archive, which also carries `id` equal to
merged_gw's `element`, so `element + season -> code` is an exact bridge. Every
code shared by two consecutive seasons names the same footballer: 526/526,
513/513 and 534/534.

### Points

Both arms replayed back to back on a frozen tree, the AFTER arm being the BEFORE
arm plus only the files this entry owns, because other work was editing
`lineup.js`, `squad-builder.js` and `counterfactual.js` concurrently.

| instrument | broken join | corrected join |
| --- | ---: | ---: |
| full seasons, planner | 6234 | 6434 |
| nine chip-free windows | 6572 | 6412 |

2022-23 is bit-identical for all four strategies, because 2021-22 is not
downloaded and that season therefore has no prior to join. That is the control.

### Decision

**SHIP.** The same reasoning as entry 5: this is what the data says, and a
replay that discards a returning player's season is not measuring the game. The
two instruments disagreeing in sign is the point, not a problem to resolve. No
verdict in this file was re-decided on the strength of it.

### What it invalidates

- Every planner points number in this file and in `leaderboard.md` measured
  before this entry. Baseline tables at the top of both files are re-measured.
- The availability experiment's rejection, on both instruments. Re-run: see
  entry above and the box in `experiments/availability-minutes.md`.
- The `+620` in `experiments/transfer-churn.md`, re-run to +574 (t 2.02,
  31W/14L). The churn-cost rejection itself stands on a non-monotone sweep and
  is not disturbed.

### Open, deliberately not fixed here

`buildTeamHistory` in `scripts/train-model.mjs` keys clubs by NAME and is queried
with `opponent_team`, a season-scoped club INDEX, so `oppConcededPerMatch` and
`oppScoredPerMatch` are identically zero on all 27,138 rows of every season. Two
of twenty-four declared features are dead and carry a fitted weight of exactly
zero. Same class of defect, an id joined against the wrong key space, but WITHIN
a season and therefore not this entry's subject. It reaches no user:
`engineConsumes` is empty. Reviving two features changes every fitted candidate
and needs a retrain, a re-evaluation and its own before/after, which is a
modelling round and was not smuggled into an integrity fix.

### Re-test if

The archive gains a `code` column of its own, or `players_raw.csv` stops being
published. `tests/player-identity.test.mjs` fails loudly in both cases rather
than falling back to a name match.

---

## 7. The replay's evidence: a missing starts column and a numerator without its denominator

- **Date:** 2026-08-12
- **Kind:** correctness fix to the MEASURING INSTRUMENT, not a modelling change.
  Production behaviour is unchanged by construction and a test asserts it.
- **Files:** `js/engine/backtest.js`, `js/engine/minutes.js`, new
  `tests/replay-evidence.test.mjs`.
- **Full write-up:** `experiments/replay-evidence.md`.

Two defects, both in what the replay told the minutes model it knew.

1. **The 2022-23 archive has no `starts` column for gameweeks 1 to 15.** FPL
   added the field mid-season. Summed over each archive, `starts` is 8,360 in
   2023-24, 2024-25 and 2025-26, which is exactly 11 x 2 x 380, and 5,368 in
   2022-23. With starts at zero the model reads a league in which nobody starts,
   infers every minute was a substitute minute, and returns pStart 0 with pAppear
   near 1. Reconstructed as the eleven players with the most minutes in each
   club's fixture, validated at 98.66% and 98.64% of rows against the two seasons
   that carry the truth, with the count exact by construction.

2b. **A third defect, found the same day and shipped with them:** the 2025-26
   archive carries the four defensive-contribution columns and the replay was
   hardcoding them to zero, under a comment that was true when it was written.
   No current experiment touches that season and the three that are replayed
   have no such columns, so they are bit-identical either way (2209 / 2208 /
   2453). It is fixed because the season is already downloaded and adding it to
   `KNOWN_SEASONS` is a one-line change, after which the replay would project no
   defensive contribution against actuals that contain it on one played row in
   eight. Found by rebuilding every row's `total_points` from its own
   components: three seasons reconstruct at 100.00%, 2025-26 missed by exactly
   -2 on 12.3% of rows, and closing that gap verified the DEF 10 and MID/FWD 12
   thresholds against 11,498 real awards. `scripts/validate-history.mjs` keeps
   the check.

2. **The previous season was seeded into the numerator and not the denominator.**
   The replay seeds a player's totals from last season at half weight;
   `minutes.js` divided them by the matches THIS season had played. On 2024-25's
   260 most-owned players, 89% read a start rate at or above 1 at gameweek 3,
   82% at gameweek 5, 71% at gameweek 10. Median AND 90th-percentile pStart:
   1.000. Every position prior: 1.000. Fixed by publishing `evidenceMatches`
   alongside the totals, which the archive already counts as `appearances`.

### Points

45 paired trajectories, the same cells either side, tree fingerprinted on both:

| season | before | after | delta | W-L-T |
| --- | ---: | ---: | ---: | --- |
| 2022-23 | 10,851 | 10,872 | +21 | 6-9-0 |
| 2023-24 | 9,727 | 10,471 | +744 | 13-2-0 |
| 2024-25 | 10,882 | 11,370 | +488 | 11-4-0 |
| total | 31,460 | **32,713** | **+1253** | 30-15-0 |

2022-23 has no downloaded predecessor and so never had the second defect. It
barely moves, which is the control that says the gain is the fix.

Full seasons with chips: planner 6336 to 6804, greedy-xp 6161 to 6548, hold 4759
to 5534. `hold` never transfers, so its +775 is the opening squad being picked on
real minutes.

### Decision

**SHIP.** As with entries 5 and 6, this is what the data says rather than what
scores better, and it would ship if it cost points. What it changes for everyone
else is that no planner number in this file measured before today is comparable
to one measured after it.

### What it leaves open

Projection bias moved from about zero to **-7 points a gameweek** in the seeded
seasons (the model now UNDER-projects by roughly 11%, measured like for like with
auto-substitutions taken off the actual side). The old near-zero was two errors
cancelling. That is the largest open modelling question on the board and it fires
entry 1's own re-test condition; see entry 9.

## 8. Availability signal: REJECTED, settled

- **Date:** 2026-08-12
- **Write-up:** `experiments/availability-minutes.md`, box at the top.
- **Instrument:** 45 paired trajectories read as 15 windows, on the corrected
  evidence tree, both arms in one fingerprinted run.

| statistic | per window | per trajectory |
| --- | ---: | ---: |
| observations | 15 | 45 |
| total | +171 | +514 |
| mean | +11.4 | +11.4 |
| se | 10.8 | 7.5 |
| t | **1.06** | 1.51 |
| W / L / T | **7 / 7 / 1** | 27 / 15 / 3 |
| sign test p | **1.00** | 0.09 |

The aggregate is one window: 2023-24 gw20-32 at +131.7, three seeds of which
contributed +119, +131 and +145 to the per-trajectory view. Drop it and the mean
is +2.8.

- **Decision: REJECT.** Three measurements on three trees have never produced a
  consistent effect. The mechanism that justified the original rejection is
  untouched: the signal is retrospective by construction, fires the week after a
  player goes down and clears the week after he returns. It stays behind
  `FPL_AVAILABILITY=1`, off by default.
- **Re-test only if** a pre-deadline source of team news or an expected return
  date becomes available. Not otherwise.
- **What this experiment cost the project is worth recording:** it was rejected,
  voided, re-measured, quoted as the reason to distrust a whole instrument, and
  rejected again, across four sessions. Two of those rounds were spent measuring
  a minutes signal on a replay that had no working minutes model.

## 9. Default planning horizon, 3 back to 5

- **Date:** 2026-08-12
- **What changed:** `DEFAULT_HORIZON` in `js/engine/planner.js`, 3 to 5, plus the
  two constants required to equal it (`js/engine/lineup.js`, `js/ui/store.js`
  `DEFAULT_SETTINGS`). Settings still offers 3, 5 and 8.
- **Why this was reopened:** entry 1 wrote its own re-test condition, "if
  projection calibration materially improves, re-run the sweep. The bias is why
  the shorter horizon wins." Entry 7 moved projection bias from about zero to
  -7 points a gameweek in the seeded seasons, which fired it. Entry 1's evidence
  was also nine chip-free windows at one seed, measured on the replay whose
  pStart was pinned at 1.000, so it is withdrawn rather than outweighed.

### The deciding instrument: 45 paired trajectories read as 15 windows, chips off

| arm | per-window mean | se | t | p | W-L-T | trajectory total |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| horizon 5 | **+21.6** | 9.3 | **2.32** | 0.04 | **11-4-0** | +971 |
| horizon 8 | +17.7 | 13.8 | 1.28 | 0.22 | 9-6-0 | +795 |

Per season, horizon 5 against horizon 3: **+16, +546, +409**. Positive in all
three, which is the consistency this file requires of an aggregate.

Both candidates beat the control and 5 beats 8, so this is an interior optimum
rather than "more horizon is always better". That shape is itself evidence: a
result that improved monotonically to the edge of the sweep would be the
signature of a bug in the parameter, and a peak in the middle is what a real
trade-off looks like.

### The weakest instrument disagrees, and is reported anyway

Full 38 gameweeks WITH chips, one seed:

| arm | 2022-23 | 2023-24 | 2024-25 | total |
| --- | ---: | ---: | ---: | ---: |
| horizon 3 (control) | 2247 | 2229 | 2328 | 6804 |
| horizon 5 | 2209 | 2208 | **2453** | **6870** |
| horizon 8 | 2067 | 2229 | 2450 | 6746 |

Horizon 5 gains 66 points while losing two seasons of three. Three trajectories
cannot separate a 20-point-a-window effect from chip cascade, and these replays
additionally run on the 2025-26 chip catalogue, which hands those seasons three
chips they did not have. It is reported because it was measured.

### Cost

Plan generation on the sample dataset roughly doubles, 613-801ms to
1098-1536ms, in a Web Worker behind a loading state.
`tests/perf-budget.test.mjs` carries the measurement and still has several times
its budget in hand.

### Decision: ACCEPT

The instrument that decides says horizon 5 by 21.6 points a window with a t of
2.32, positive in every season, 11 windows to 4. Nothing now supports 3: its
evidence was measured on a replay that could not represent expected minutes.

- **Re-test if:** the under-projection entry 7 leaves open is fixed. The
  horizon's value depends on how much projection error each extra gameweek
  imports, so the quantity that reopened this question will reopen it again when
  it moves. Run `experiments/configs/horizon.mjs`; about twenty minutes.
- **Do not** decide this on full-season replays. Two sessions have now reached
  two different answers from three chips-on trajectories.

## 10. The start-rate shrinkage target, conditioned on ownership

- **Date:** 2026-08-12
- **Decision: REJECT.** The candidate is removed from the tree; `baseStart`
  shrinks toward the flat position rate exactly as before.

### The defect it was aimed at, which is real and stays open

With the replay's minutes evidence corrected (entry 7), the engine
under-projects. Diagnosed over 9,727 projected player-gameweeks of 2024-25,
leakage-free:

| quantity | predicted | observed |
| --- | ---: | ---: |
| points per 90, among players who actually started | 3.825 | 3.823 |
| pStart | 0.532 | 0.565 |
| xMins | 48.5 | 50.5 |
| top 11 by projection, per gameweek | 52.2 | 57.5 |

The points-given-minutes model is calibrated to three decimal places. pStart is
3 to 5 points of probability low, in every decile from the second up.

The mechanism looked clear. `baseStart` is shrunk toward the position's
league-wide start rate, measured over every player with a minute to his name,
while the pool the planner projects is the 260 most-owned, whose true rate is
well above that. The pull is downward for nearly everything the engine
evaluates, and it never disappears because the weight caps out near 0.86.

### The candidate

Shrink toward the position rate for the player's OWNERSHIP QUARTILE instead,
each bucket itself shrunk toward the position rate by its own sample size.
Ownership is published pre-deadline, needs no new data source, and is already
what the pool is selected on.

It fires as designed: at gameweek 12 of 2024-25 the midfielder buckets read
0.196 / 0.238 / 0.383 / 0.600 against a flat 0.396, and 244 of the 260 pooled
players' pStart moved, mean +0.026, largest +0.088.

Prediction metrics improve, and not only where the pool is selected:

| scored over | arm | bias | Brier | log loss | ECE |
| --- | --- | ---: | ---: | ---: | ---: |
| owned pool, 2024-25 | flat | -0.033 | 0.1859 | 0.5502 | 0.0350 |
| owned pool, 2024-25 | ownership | -0.008 | 0.1838 | 0.5448 | 0.0146 |
| every player with history, 2024-25 | flat | +0.023 | 0.1566 | 0.4780 | 0.0338 |
| every player with history, 2024-25 | ownership | +0.021 | 0.1542 | 0.4696 | 0.0240 |

The flat prior is too LOW for the owned pool and too HIGH for everyone else,
which is the signature of an unconditional target rather than a wrong one.

### Planner points, 45 paired trajectories read as 15 windows

| statistic | per window | per trajectory |
| --- | ---: | ---: |
| total | +43 | +129 |
| mean | +2.9 | +2.9 |
| se | 7.7 | 6.0 |
| t | 0.37 | 0.48 |
| W / L / T | 7 / 8 / 0 | 23 / 21 / 1 |
| sign test p | 1.00 | 0.88 |

Per season: +272, **-218**, +75. Seven wins, eight losses, and the one season
that goes backwards does so 4 windows to 11.

### Why it does not pay, which is the part worth keeping

The predicted mechanism did not fire, and the counters say so plainly:

| measure, summed over 45 trajectories | control | ownership |
| --- | ---: | ---: |
| hits taken | 6 | **2** |
| transfers | 521 | 526 |
| bench points left | 3,474 | **3,844** |
| projection bias per gameweek | -11.27 | -10.46 |

The argument for this change was that under-projection makes the engine too
timid at its ABSOLUTE thresholds, so a correction should buy more hits. Hits went
DOWN, and the projection bias closed by 0.8 points of the eight it was supposed
to close.

The reason given at the time was that a shrinkage target only matters in
proportion to `1 - w`, and `w` is large exactly for the players who make the
eleven: established starters carry 19 to 38 matches of evidence, so the
correction moved only the low-evidence fringe.

> **Corrected 2026-09-16 (entry 29).** That was true of the REPLAY, which seeded
> half of last season into every player all year, and false of PRODUCTION,
> which retired the baseline at three club matches. From gameweek 4 an
> established starter in the app carried three or four matches of evidence
> against a six-match pull toward a position rate measured over every player
> with a minute, and read 0.64 to 0.76 to start. This entry's verdict stands for
> the replay it was measured on; its mechanism does not describe the app, and
> it is not evidence that the start prior's target is unimportant.

**Which relocates the open question rather than answering it.** The top decile of
projections is 7.6% low on points while its expected minutes are within 1%
(predicted 4.178 points on 75.9 minutes against an observed 4.494 on 76.8), so
whatever is missing at the top of the market is NOT minutes. The next hypothesis
is the per-90 rate shrinkage: an elite attacker's rate is pulled toward his
position's by the same empirical-Bayes k, and `PRIOR_NINETIES` for a midfielder's
expected goals is only 3.7 nineties, which is weak, but bonus (k = 19 to 24) is
not. Look there before looking at minutes again.

### What was removed

The bucket machinery and the `tuning` option that carried it through
`buildProjections` and `projectMinutes` are gone; production never consumed
either. To re-run this, the change is one block in `positionPriors`, one term in
`baseStart`, and a `tuning` pass-through in three call sites, plus an arm with
`opts: { tuning: { startPrior: 'ownership' } }`.

## 11. The xG/xA denominator: expected data starts at 2022-23 gameweek 16

- **Date:** 2026-08-12
- **Kind:** correctness fix to the measuring instrument, entry 7's fourth
  member. Same bug class (a numerator divided by minutes it does not cover),
  same fix pattern (the caller that builds the numerator declares the
  denominator), same production guarantee (a live payload never sets the field
  and is bit-identical by construction; tests assert it).
- **Files:** `js/engine/backtest.js` (`flagExpectedData`, `xMinutes`),
  `js/engine/projections.js` (`xNineties` in `underlyingRates`/`shrinkRates`),
  `scripts/validate-history.mjs` (coverage check), four new tests in
  `tests/replay-evidence.test.mjs`.
- **Write-up:** `experiments/replay-evidence.md`, defect 4.

The 2022-23 archive's expected_* columns are exactly zero before gameweek 16
(they shipped with `starts`). The replay accumulated xG from gameweek 16 on and
divided by minutes from gameweek 1, so every 2022-23 attacking rate was
understated in proportion to pre-16 minutes: Haaland's mid-season xG/90 read
0.369 against a covered-minutes 0.723. The season's totals then seeded 2023-24
at the same understatement.

### Points, 45 paired trajectories

| season | before | after | delta |
| --- | ---: | ---: | ---: |
| 2022-23 | 10,888 | 11,119 | +231 |
| 2023-24 | 11,017 | 11,173 | +156 |
| 2024-25 | 11,779 | 11,779 | **0, bit-identical** |
| total | 33,684 | **34,071** | **+387**, 7-2-6 by window |

The exposure gradient is the proof: the unexposed season does not move by a
single point, and within 2022-23 the uncovered opening window moves by exactly
zero. Null arm clean before and after.

### Decision

**SHIP.** Correctness, not modelling; it would ship at -387. The deciding
instrument's control arm is now **34,071** and nothing measured against 33,684
is comparable.

### Re-test if

`fetch-history.mjs` ever swaps archive sources, or a future season introduces a
column mid-year again. `validate-history.mjs` now warns on any gameweek whose
league-wide expected sum is zero with minutes on the board.

## 12. Assist lambda scaled by the measured FPL-assists-per-xA ratio

- **Date:** 2026-08-12
- **Decision: REJECT.** The candidate is removed; the assist lambda comes
  straight from xA exactly as before.

### The mechanism it was aimed at, which is real and now measured

An FPL assist is broader than the Opta assist xA models: rebounds, deflections,
winning a converted penalty and forcing an own goal all count. League-wide,
actual FPL assists run at **1.42 / 1.37 / 1.38 times xA** in the three complete
recent seasons, while goals sit at 0.98 to 1.0 times xG. The component
decomposition (this entry's parent diagnosis) measured missing assists as 55%
of the top projection decile's gap in 2024-25 and 49% in 2023-24, the single
largest component in both.

### The candidate

Multiply the assist lambda by an ONLINE league ratio: summed pre-deadline
assists over summed pre-deadline xA, covered rows only so 2022-23's
half-coverage cannot poison it, capped at 2, defaulting to 1 with no evidence.
Nothing typed in, nothing fitted to the replayed seasons. Verified live: the
ratio reads 1.35-1.43 from gameweek 1 (seeded) and exactly 1.0 in 2022-23 until
covered data exists.

### Planner points, 45 paired trajectories read as 15 windows

| statistic | per window | per trajectory |
| --- | ---: | ---: |
| total | **-156** | -467 |
| mean | -10.4 | -10.4 |
| se | 6.0 | 4.4 |
| t | -1.73 | -2.36 |
| W / L / T | 4 / 9 / 2 | 13 / 26 / 6 |

Per season: -121 (0W-9L-6T), -309 (6W-9L), -37 (7W-8L). Negative in all three.

### Why a true correction loses points, which is the entry worth keeping

Projection bias improved (-9.40 to -7.14 a gameweek) and points fell: the fifth
change in this project to improve a calibration quantity and not the planner.
The decision-level counters say how:

| summed over 45 trajectories | control | candidate |
| --- | ---: | ---: |
| captaincy value | 1,766 | **1,709** |
| hits | 12 | **19** |
| transfers | 523 | 539 |

1. **The planner acts on rankings, and the correction reranks wrongly.** The
   quartile table held the warning before the run: the TOP creativity quartile
   has the LOWEST assists-per-xA ratio (1.32-1.40 against 1.45-1.50 for the
   middle). The league multiplier hands its largest absolute boosts to exactly
   the players whose extra-assist premium is smallest, tilting captaincy and
   transfers toward elite creators and away from finishers.
2. **A level correction crosses absolute thresholds.** Inflated assist
   projections pushed seven more swaps over the 4-point hit bar, and they did
   not pay.

The general lesson, sharper than before: a component can be genuinely
under-projected IN AGGREGATE while every decision-relevant COMPARISON is
already right, because the aggregate gap sits mostly on the level, and the
level cancels out of a ranking. Only the part of a correction that changes
ORDER changes decisions, and here the induced order-change pointed the wrong
way.

### Do not re-test

- A flat multiplicative assist scale, at any strength, measured or tuned.
- An additive per-90 assist constant: it changes levels only, so it cannot
  change decisions except through the hit/chip thresholds it just failed at.

### Worth testing instead, if assists are ever revisited

A ratio conditioned on WHERE the extra assists come from (penalty-winning
dribblers, corner takers, rebound-generating shot volume), because the failure
was the gradient, not the level. Set-piece order is already in the payload and
`setPieceMultipliers` is the natural seam. Requires evidence that the
conditioning signal is stable season over season before any run.

### Reconstruction

One multiplier in `projectFixtureForPlayer` (`lamAssists *= ratio`), a cached
`leagueAssistRatio(gameState)` summing player totals, an `assistsCovered`
accumulator field beside `xMinutes`, and a `tuning` pass-through in
`buildProjections`/`projectPlayerGw` and the backtest's `plannerDecide`. All
removed; this entry is the spec.

## 13. Bonus curve fitted in its query space

- **Date:** 2026-08-12
- **Decision: INCONCLUSIVE, not shipped.** Direction positive, no
  significance, and the same rule that rejected the availability signal at
  t 1.06 applies at t 0.80.

### The mismatch, which is real and measured

`bonusModel` fits an isotonic curve on RAW season bps/90 and the projection
queries it with a SHRUNK rate. A curve convex at the top under-reads queries
drawn from that compressed distribution: on the top raw-bps decile (players
with 8+ nineties of evidence), curve(shrunk input) predicts 0.550 bonus/90 in
2024-25 against an observed 0.749, while curve(raw input) predicts 0.696 - the
curve itself is nearly calibrated and the query transformation is what loses
the points. Bonus is 24-54% of the top projection decile's gap.

Unlike entry 12, the ORDER diagnostic passed before the run: inside the top
decile the bonus deficit grows monotonically with projected points (gaps 0.083
/ 0.128 / 0.305 by tercile in 2024-25, 0.049 / 0.142 / 0.184 in 2023-24), so
the correction steepens an ordering that is already right.

### The candidate

Fit the same isotonic curve on (shrunk bps/90 -> raw bonus/90), so fit and
query live in one space. No new constants; noise control preserved. Verified to
move the top-26 of a live pool by +0.06 bonus points and the mid-pool by +0.02.

### Planner points, 45 paired trajectories read as 15 windows

| statistic | per window | per trajectory |
| --- | ---: | ---: |
| total | +99 | +297 |
| mean | +6.6 | +6.6 |
| se | 8.3 | 6.3 |
| t | 0.80 | 1.05 |
| W / L / T | 10 / 5 / 0 | 28 / 17 / 0 |

Per season: +228 (12W-3L), -7 (7W-8L), +76 (9W-6L). Spread across windows, no
single-window carry, no season collapse - the healthiest-looking null this
project has produced, and still a null.

### Why this is INCONCLUSIVE rather than REJECT

Two things distinguish it from entries 8, 10 and 12. The pre-registered order
diagnostic passed, and the theoretical direction is one-sided (a convex curve
under a compressed query distribution can only under-read). But the achievable
effect is small - the shrunk-fit curve recovers ~0.06 xPoints for top players -
and a true effect that size cannot clear t 2 on fifteen windows. The instrument
cannot decide effects this small; that is a statement about the instrument, and
it is why this entry is not a rejection of the mechanism.

There is also a genuine counter-argument recorded for balance: isotonic
regression on noisy raw x already suffers regression dilution, which FLATTENS
the fitted curve and partially compensates the shrinkage of the query. The two
biases offset by different amounts at different evidence levels, so "fit and
query in one space" is a modelling preference, not an external truth like a
free-transfer count. That is why it does not ship on principle the way entries
5, 6, 7 and 11 did.

### Re-test when the instrument gains power

When 2025-26 becomes a replayable season (complete, chip catalogue corrected
per the open-work list, defensive contribution already parsed), the instrument
grows to 20 windows and a +6.6 mean with this spread would read at roughly
t 1.1-1.3; two such seasons would decide it. Do not re-run before then and do
not bundle it with another bonus change.

### Reconstruction

`bonusModel(gameState, { tuning })` keyed cache; fit x = `shrinkRates(
underlyingRates(p, {}), { position, priors }).bps` when
`tuning.bonusFitSpace === 'shrunk'`; `tuning` threaded through
`buildProjections` and the backtest's `plannerDecide`. All removed; this entry
is the spec.

## 14. Historical season rules: chips, the transfer cap and the World Cup break

- **Date:** 2026-08-12
- **Kind:** correctness fix to the replay's rules fidelity. Ships on principle.
- **Files:** `scripts/backtest.mjs` (`historicalRules`, `loadRules(season)`),
  `js/engine/transfer-state.js` (two era flags with live-game defaults),
  `scripts/experiment-worker.mjs` (per-season rules), four sequence tests in
  `tests/transfer-state.test.mjs`.

The replay scored every historical season under the 2026-27 bootstrap fixture:
two of every chip, a 5-transfer bank, chip weeks preserving the bank, and no
World Cup break. The seasons actually played were:

| season | chips | FT cap | chip week banks? | other |
| --- | --- | --- | --- | --- |
| 2022-23 | 2 WC (2-16, 18-38), 1 FH, 1 BB, 1 TC | 2 | no | unlimited transfers at GW17 |
| 2023-24 | 2 WC (2-20, 21-38), 1 FH, 1 BB, 1 TC | 2 | no | |
| 2024-25 | 2 WC (2-19, 20-38), 1 FH, 1 BB, 1 TC | 5 | yes | AM chip, not modelled |

Windows verified against premierleague.com announcements. Season literals live
in the script (the engine bans them); the engine reads `maxFreeTransfers`,
`chipPreservesBank` and `unlimitedEvents` off the rules object with defaults
that reproduce the live game, and the unlimited week reuses the pre-season
phase (no count; the following week starts at exactly one).

### What it changed

Chips-on full seasons, the first totals ever measured under the rules those
seasons were played by: **2239 / 2283 / 2453 = 6975**. Every chip lands inside
its historical window, one FH/BB/TC each, and the 2022-23 replay takes its
second wildcard at GW18, the free rebuild after the World Cup break that real
managers took. Prior chips-on totals (6870 and everything before) were measured
under a catalogue with three chips those seasons did not have; do not compare
against them.

Chip-free paired instrument: 34,071 to **34,051** (+19 / -39 / 0 by season), a
wobble from the 2-cap and the GW17 unlimited week in the two affected seasons;
2024-25 is bit-identical because its era rules match the modern fixture with
chips stripped. Null arm exactly zero.

### What it unblocks

Chip-strategy experiments, which were invalid under the anachronistic
catalogue, and (with the already-parsed defensive contribution) the path to
2025-26 as a fourth replayable season, which is entry 13's re-test condition.

### Known residual approximations

- The GW17 unlimited week models the ALLOWANCE correctly but the planner still
  only searches its normal move depth, so it rebuilds less than a real manager
  could. A search limit, correctly NOT written into game state.
- 2022-23 prices during the break and the January-window value drift are the
  archive's own, unchanged.

## 15. 2025-26 becomes the fourth replay season; the instrument grows to 20 windows

- **Date:** 2026-08-12
- **Kind:** instrument expansion plus one correctness fix found while qualifying
  the season.

### Qualification, checked against facts outside the app

- 380 fixtures, 38 gameweeks, no truncation; full expected-data coverage.
- Points reconstruct from components at 100.00% on 11,498 played rows,
  INCLUDING defensive contribution, which doubles as proof of the scoring
  table and the DEF 10 / MID-FWD 12 thresholds.
- Identity: 841/841 players coded; 534/534 returning players resolved from
  2024-25 on `code`, zero collisions, zero unresolved.
- Schema: the only columns new against 2024-25 are the four
  defensive-contribution ones (already parsed); the AM-chip `mng_*` columns are
  2024-25-only; no non-footballer positions.
- Starts: 8,362 raw = 8,360 + the 2 duplicated rows below. After dedupe the
  football arithmetic is exact.

### The correctness fix: byte-duplicate rows now dropped at load

The archive carries ten byte-identical rows (one Bournemouth player duplicated
across gameweeks 1-9). The TRAINER already dropped them; the REPLAY did not, so
a replayed squad owning that player would have scored him twice and his
accumulated evidence was doubled. `buildDataset` now drops a repeated
(gameweek, player, fixture) key - a player plays a fixture at most once in any
season - while distinct fixture ids in one gameweek (double gameweeks) pass
through untouched. Regression test added; the three prior seasons carry no
duplicates and replay bit-identical.

### 2025-26 historical rules

Pinned in `historicalRules` even though they match the committed 2026-27
fixture today (two of each chip, first set through GW19, second set GW20-38,
5-transfer bank, chips preserve the bank, no AM chip, no unlimited event):
the fixture is a live payload that will be refreshed when a future season
changes the rules, and a historical season's replay must not silently change
with it. Verified against premierleague.com news 4362027 and 4362211.

### The instrument is now 4 seasons x 5 windows x 3 seeds

- **20 window observations, 60 paired trajectories.** The unit of inference
  remains the window; seeds are still averaged first.
- Null arm: exactly zero on all 60 trajectories.
- Counts derive from `KNOWN_SEASONS`; nothing hardcodes 45 or 15.

### Baselines on this tree

| instrument | 2022-23 | 2023-24 | 2024-25 | 2025-26 | total |
| --- | ---: | ---: | ---: | ---: | ---: |
| paired, chips off | 11,138 | 11,134 | 11,779 | 10,130 | **44,181** |
| full seasons, chips on | 2,239 | 2,283 | 2,453 | 2,040 | **9,015** |

The three prior seasons are bit-identical to entry 14's baseline (34,051), so
the addition changed nothing it should not have. 2025-26's lower level is the
season, not the engine: within it the ordering planner 2040 > greedy 1961 >
hold 1521 > fdr 1191 holds with normal margins, every chip lands inside its
legal window (including one bench boost per half), and its like-for-like
projection bias of +2.1 a gameweek is the best-calibrated of the four seasons -
consistent with it being the only season whose archive carries every scoring
input the live game has.

### What this changes for older entries

Nothing is re-decided. The three-season 15-window instrument remains what
entries 8-13 were measured on; new experiments run on 20 windows. Entry 13's
re-test condition has FIRED.

## 16. Bonus fit-space re-test on 20 windows: REJECT, closed

- **Date:** 2026-08-12
- **What happened:** entry 13's re-test condition fired (entry 15 made the
  instrument 20 windows), the arm was reconstructed exactly from entry 13's
  spec, and the decision standard was PRE-REGISTERED in the config before the
  run: SHIP needed t >= 2.0 and >= 13 wins with no season collapse; REJECT on a
  window mean <= 0; a second inconclusive would close the question.

### The mechanism check on the held-out season, run before the experiment

2025-26's top decile still shows the order gradient (bonus gaps 0.078 / 0.088 /
0.137 by projected-points tercile) and curve(shrunk) still under-reads the top
(0.446 against 0.589 observed) - but curve(RAW) OVER-reads it there (0.651
against 0.589), the first season where the dilution counter-argument visibly
outweighs the shrinkage effect. That was the warning.

### Result, 20 windows, 60 paired trajectories

| statistic | per window | per trajectory |
| --- | ---: | ---: |
| total | -14 | -42 |
| mean | -0.7 | -0.7 |
| se | 7.6 | 5.7 |
| t | -0.09 | -0.12 |
| W / L / T | 10 / 10 / 0 | 34 / 26 / 0 |

Per season: +9.5 / -0.1 / +5.1 / **-17.3** (6W-9L in 2025-26). The three
original seasons roughly reproduced entry 13's readings; the held-out season
voted against, exactly as its own diagnostic predicted.

### Decision: REJECT under the pre-registered standard, and CLOSED

The window mean is below zero. More importantly, the two measurements together
establish the real shape: the raw-x fit's regression dilution and the query's
shrinkage genuinely offset by SEASON-DEPENDENT amounts, so "fit and query in
one space" is not a correction, it is a trade whose sign varies. Production
keeps the raw fit. Bonus is closed to further replays; only a NEW mechanism
(not more measurement of this one) may reopen it. The candidate code is
removed; entry 13 holds the reconstruction spec if that ever happens.

This is also the held-out season doing exactly what entry 15 said it was for:
2025-26 was not used to tune anything, and its first vote killed a candidate
that three-season evidence had left alive.

## 17. The defensive-contribution denominator, found by the prior-weight anomaly

- **Date:** 2026-08-12
- **Kind:** correctness fix, third member of the covered-minutes family
  (entries 7 and 11), found exactly the way the Methodology says defects
  announce themselves: a dramatic experiment result concentrated in one season.

### How it was found

The first prior-weight run (see entry 18) produced an impossible-looking split:
removing the prior season entirely was worth **+56.5 a window in 2025-26**
(14W-1L) while costing 40.7 in 2023-24, with a monotone collapse as the weight
grew (w=1: -52.9 in 2025-26). The one thing unique to 2025-26 is defensive
contribution - and its prior season's archive has no defcon columns.

### The defect

Minutes seeded from 2024-25 carried no defcon data, but a returning player's
composite rate divided by ALL his minutes. Measured mid-season: a defender with
a true within-season rate of ~13-14 actions per 90 read **8.30**, the
difference between comfortably clearing the DEF threshold of 10 and projecting
almost nothing. The position-level shrinkage TARGET had the same dilution, so
every shrunk defcon rate was dragged toward a diluted league prior as well.

### The fix

`flagDefConData` marks coverage per gameweek (a played round whose league-wide
composite sums to zero did not carry the columns); the accumulator keeps
`dcMinutes`; per-player rates AND `positionRatePriors` divide defcon by covered
minutes with its own evidence weight (`dcNineties`) in shrinkage. Zero covered
minutes is zero evidence resolved to the prior, never a zero rate. Live
payloads never set the fields and are bit-identical by construction. The
SPEC 14.4 cheat-hook was updated to declare `xMinutes` alongside the xG it
injects - the covered-minutes contract now applies to feature injectors too.

Null arm exactly zero on all 60 trajectories; validator clean; 787/787.

## 18. Prior-season evidence weight: default stays 0.5, production path not yet earned

- **Date:** 2026-08-12
- **Pre-registered** in `experiments/configs/prior-weight.mjs` before the run:
  arms 0 / 0.25 / 0.5 (control) / 1.0; the replay default changes only on
  t >= 2 against control with no season collapse; the PRIMARY question is
  whether w=0 (the shipped in-season production app, which has no prior
  evidence at all) is materially worse than the best nonzero arm at t >= 2; a
  best cell in a non-monotone sweep is noise.
- **The first run is VOID for 2025-26**: it surfaced the defcon-denominator
  defect (entry 17) exactly as a season-concentrated anomaly should. Numbers
  below are the clean re-run on the corrected tree. 2022-23 has no downloadable
  predecessor, so its five windows are structural ties in every arm and the
  effective sample is 15 windows.

### Results, 20 windows (per-window mean vs control 0.5)

| arm | mean | t | W-L-T | 2023-24 | 2024-25 | 2025-26 |
| --- | ---: | ---: | --- | ---: | ---: | ---: |
| w0 | -5.2 | -0.40 | 8-7-5 | -28.0 | -12.7 | +20.0 |
| w25 | +10.4 | 1.32 | 10-5-5 | -9.0 | +18.3 | +32.3 |
| w100 | -17.1 | -1.87 | 5-10-5 | +8.1 | -26.1 | -50.3 |

Pre-registered primary contrast, w25 against w0: **+15.6 a window, t 1.55,
10W-5L-5T, positive in all three seeded seasons** (+19.0 / +31.0 / +12.3).

Decision counters across the 60 trajectories: hits fall monotonically with
weight (22 / 13 / 6 / 5 for w0 / control / w25 / w100) and captaincy value
peaks at w25 (1566 / 2096 / 2184 / 1979). The no-prior app churns more and
captains worse; the full-weight app is over-anchored, catastrophically so in
2025-26 (-50.3 a window), a regime-change season whose scoring environment
dropped sharply from its predecessor - THAT reading survived the defcon fix
and is about the weight, not the instrument.

### Verdicts

- **Replay default: stays 0.5.** The sweep has an interior shape (-5.2 / +10.4
  / 0 / -17.1 across 0 / 0.25 / 0.5 / 1.0) but w25 does not clear the
  registered bar. Not cell-picked.
- **Primary question: INCONCLUSIVE, direction consistent.** Moderate prior
  evidence beats none in every season that can express it, by about 15 a
  window, at t 1.55 against a registered bar of 2. Under section 9 discipline a
  replay win is required BEFORE production data-path work, so no production
  prior-evidence path is designed yet.
- **Re-test when** a fifth season qualifies (2026-27), or with a
  mechanism-driven redesign (a prior that DECAYS over the season instead of a
  flat weight - w100's 2025-26 collapse and w0's early-window losses point the
  same direction: the right weight is high early and low late). That redesign
  is a new pre-registered experiment, not a tweak of this one.

### Baseline note

Entry 17's fix moved the control itself (the pooled shrinkage target was
diluted too, which reaches even 2022-23 through its xG prior): the deciding
instrument's control arm is now **44,296** (10,897 / 10,943 / 11,779 / 10,677),
superseding entry 15's 44,181. As always, nothing compares against a stored
baseline; the runner re-measures control every run.

## 19. Structural windows: declared exposure in the experiment statistics

- **Date:** 2026-08-12
- **Kind:** correction to the inferential machinery, applied generally rather
  than as a prior-weight special case.

### The problem

2022-23 has no downloadable predecessor, so any experiment that differs only
through prior-season evidence produces five windows there whose delta is zero
BY CONSTRUCTION - deterministic zeros known before the run, not draws from the
effect distribution. Entry 18 averaged them in, which shrank every mean by a
quarter and handed the t-test five free degrees of freedom: an estimate of
"the average effect including windows where the treatment cannot operate",
which is not the question any experiment asks.

### The fix

A config may pre-register `exposure: { seasons: [...] }`. Primary inference
(window stats, pair stats, per-season stats) then runs on exposed windows
only; structural windows are still replayed, still shown in every table
(tagged), and double as an in-experiment null arm: a declared-structural
window that moves at all raises a SCOPE LEAK alarm, because an arm reaching
outside its declared exposure makes the whole result uninterpretable.
Eligibility is DECLARED, never detected: a window where the treatment ran and
changed nothing is a genuine tie and stays in the sample. With no declaration
the behaviour is exactly as before; the null arm is unchanged and still reads
zero everywhere.

### Entry 18, re-stated under the corrected estimand (not silently)

Same stored trajectories, re-derived; the registry entry's original numbers
remain what they were.

| arm | mean/window (was) | t (was) | W-L-T on 15 exposed |
| --- | ---: | ---: | --- |
| w0 | -6.9 (-5.2) | -0.39 (-0.40) | 8-7-0 |
| w25 | +13.8 (+10.4) | 1.33 (1.32) | 10-5-0 |
| w100 | -22.8 (-17.1) | -1.92 (-1.87) | 5-10-0 |

The means rise by a third to their undiluted values; the t statistics barely
move because the zeros suppressed mean and standard error nearly
proportionally. **No verdict changes**: w25 still does not clear the
pre-registered bar, and both structural-window alarms read exactly zero. The
primary contrast (w25 vs w0, +15.6 a window, t 1.55) was already computed on
exposed windows only and is unaffected.

## 20. The decay hypothesis is disconfirmed by diagnosis; the prior is worth 2-3 matches, flat

- **Date:** 2026-08-12
- **Kind:** mechanism diagnosis (registry Methodology step: diagnose before
  coding). No planner points were consumed in the derivation.

### What entry 18's raw windows actually show

Grouping the clean run's paired deltas by window start, exposed seasons only
(mean delta per window vs control 0.5):

| window start | w0 | w25 | w100 |
| --- | ---: | ---: | ---: |
| gw1 (EARLY) | **-95.6** | -34.9 | -40.4 |
| gw7 | -13.9 | +25.4 | -42.3 |
| gw14 | +27.6 | +49.9 | -15.2 |
| gw20 | +34.2 | +27.9 | +18.8 |
| gw27 (LATE) | +13.1 | +0.9 | -34.7 |

Two facts, one of which kills the decay framing: (1) removing the prior is
catastrophic ONLY in the opening windows, consistently across all three
exposed seasons (-100 / -161 / -26 at gw1-13); (2) full weight is bad nearly
EVERYWHERE, including early - "good early, bad late" is false. The early
optimum among tested arms is 0.5, the mid/late optimum is 0.25 or less: the
ranking inverts around gw14.

### The leakage-free derivation

The engine's flat weight w IS an equivalent-sample prior with K = 38w: the
blended rate is (K*P + m*C)/(K + m). So "should w decay?" is "does the K that
best predicts near-future performance fall with m?" - measurable from the
archive alone. For every returning player with 10+ prior matches, blend his
prior-season start rate P with his current-to-date rate C at each m and score
it against his realized NEXT-5-match start rate, across all three season
pairs (~1,500 players per m):

| m | 2 | 4 | 6 | 9 | 12 | 16 | 20 | 25 | 30 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| best K | 2 | 2 | 2 | 2 | 3 | 5 | 3 | 3 | 3 |

Per season pair the picture is identical (K in {1,2,3,5} everywhere, including
regime-change 2025-26). **There is no decay. The prior is worth 2-3 equivalent
matches at every point of the season** - one seventh of what the replay's 0.5
default (K=19) grants it, and K=19's prediction error is worse than K=2-3 at
EVERY m, worse even than K=0 from m=4 on.

### Why the planner table looked like decay

The boundary regime. At m~0 the blend equals P for ANY K > 0, so a small K
substitutes fully for absent evidence; w0's early collapse is not "the prior
matters more early", it is players falling to crude price priors when NOTHING
else exists. One small flat K covers both regimes: full substitution at m~0,
near-optimal light weighting after. What made 0.25 look like an interior peak
in entry 18 is that the true optimum (~w 0.07) lies LEFT of every nonzero arm
tested.

### What follows

Entry 21: a pre-registered test of the DERIVED weight w = 2.5/38 = 0.066, with
a K=5 robustness bracket that can warn but cannot ship. The decaying-prior
experiment that FINDINGS ranked first is cancelled as designed - building it
after this diagnosis would have been manufacturing an experiment for a
mechanism the data says does not exist.

## 21. The derived prior weight: INCONCLUSIVE, and the family is now PARKED

- **Date:** 2026-08-12
- **Pre-registered** in `experiments/configs/prior-weight-derived.mjs` before
  the run: primary w007 (the persistence-derived 0.066) vs control 0.5, SHIP at
  t >= 2 with no exposed-season mean below -15 and no loss to w0; secondary
  w007 vs w0 as the production-path question; w013 as a bracket that can warn
  but not ship; a second INCONCLUSIVE parks the family until a fifth season.

### Results, 15 exposed windows (2022-23 structural, alarms clean)

| contrast | mean/window | t | W-L-T | 2023-24 | 2024-25 | 2025-26 |
| --- | ---: | ---: | --- | ---: | ---: | ---: |
| w007 vs control | +7.6 | 0.52 | 10-5-0 | **-21.7** | +2.1 | +42.3 |
| w013 vs control | +12.2 | 0.93 | 9-6-0 | **-29.3** | +23.9 | +41.9 |
| w0 vs control | -6.9 | -0.39 | 8-7-0 | -28.0 | -12.7 | +20.0 |
| w007 vs w0 (secondary) | +14.5 | 1.74 | 11-4-0 | +6.3 | +14.9 | +22.3 |
| w013 vs w007 (bracket) | +4.6 | 0.65 | 5-10-0 | -7.7 | +21.8 | -0.4 |

Decision counters: w007 has the fewest hits of any arm ever measured on this
instrument (6, against control's 13 and w0's 22) and cuts transfers, with
captaincy value above w0 but below control (1906 vs 2096).

### Verdict: INCONCLUSIVE. The family is PARKED until a fifth season exists.

The primary fails twice over - t 0.52, and a 2023-24 collapse at -21.7 a
window (3W-12L), below the registered line. The bracket does not warn (it
loses 10 of 15 windows to the candidate). The secondary production-path
question reads +14.5 at t 1.74, positive in all three exposed seasons - the
second consecutive consistent-direction sub-bar reading of that contrast
(entry 18's w25-vs-w0: +15.6 at t 1.55) - and stays evidence, not a mandate.
The replay default remains 0.5; no production prior-evidence infrastructure is
built.

### The durable discovery, which narrows any future reopening

**The per-season optimal prior weight is strongly season-dependent, and
next-5-match start-rate persistence does not capture what drives it.** Every
light-prior arm loses 2023-24 by 20-30 a window (that season wants K near 19+;
even w100 was +8.1 there) while 2025-26 wants K of 2-5 and 2024-25 sits
between - yet entry 20's per-player persistence measurement reads K=1-5 in ALL
THREE pairs, including for 2023-24. So the planner value of the prior flows
through channels the start-rate diagnostic does not see (candidate suspects:
xG/xA rate quality, and early-window squad construction where a wrong opening
15 echoes for weeks). Any future reopening must first find the 2023-24
channel; running more weights is known to be useless, because no flat weight
can satisfy three seasons whose optima genuinely differ.

## 50. Funding pairs and the shortlist on the objective: ACCEPT (the shortlist by OWNER OVERRIDE of its guard)

- **Date:** 2026-11-02
- **Decision:** `fundingPairs: true` ACCEPT under the pre-registered rule.
  `shortlistOnObjective: true` failed that rule (2023-24 at -15.4 a window
  against a -15 limit) and ships anyway: **the owner overrode the guard** on
  2026-11-02, on the reasoning below. Both in transfers.js.
- **Pre-registered** in `experiments/configs/pair-search.mjs` (registry 35's
  standard for a correction: kept unless it loses with t <= -2.0 or any season
  loses more than 15 a window).
- **Why it was run.** Ledger row 33: the exact 0 to 2 move reference in
  `tests/optimizer-reference.test.mjs` beat the planner's free pair on two
  squads (0.18 and 0.40 on its own objective), pinned as `todo`. Sweeping the
  reference over 396 seeded squads (0, 1, 2, 4, 5 free transfers) found 7
  misses, of two causes. FUNDING: the better pair sold a player only for the
  money he frees (João Pedro to Gonzalo, paying for Mudryk to Mbeumo), who is
  neither a top upgrade nor top cash per point, so the outgoing prune never
  offered him. SHORTLIST: the better plan was generated but ranked 25th to
  54th and cut, because the shortlist ranked on `squadHorizonValue`, which adds
  the bench's auto-substitution value that the planner's objective
  (`squadObjective`) leaves out. With that term removed, the search's exact
  score equals `scoreCandidate`'s objective to the last digit within one move
  count; with it they disagreed by 0.5 to 0.8 (one sd).

| arm vs control | per window | se | t | W-L-T | 2023-24 | 2024-25 | 2025-26 |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: |
| funding | +1.3 | 1.6 | 0.82 | 3-2-10 | +5.0 | +1.1 | -2.1 |
| objective | -2.4 | 5.3 | -0.45 | 5-4-6 | **-15.4** | +0.1 | +8.0 |
| both | -3.2 | 5.4 | -0.59 | 5-5-5 | -14.7 | +0.1 | +4.9 |

Paired instrument, chips off, 180 cells in 314 s. Totals: control 34,532,
funding 34,592, objective 34,422, both 34,386 (the new control on this tree).
The 2023-24 loss is two windows: gw7-19 at -56 on all three seeds (one
deterministic decision) and gw1-13 at -32; 2025-26 gains +39.7 in gw27-38.

**Why the override.** The shortlist correction changes nothing about what the
planner maximizes; it only lets the planner see the plans its own objective
prefers, which the proxy had been cutting. Neither correction alone closes
either `todo` (funding alone generates variant-21's pair and the proxy then
cuts it). The overall effect is noise (t -0.45, CI -14 to +9), and the season
that trips the line does so by 0.4 a window. What the loss does suggest is
worth stating: auto-substitution points are real FPL points, and the proxy
that counted them carried information the objective throws away. That is a
question about the OBJECTIVE, not the search, and it is the next experiment if
this family is revisited: put the bench's auto-sub value into
`squadObjective` (a model change that moves reported xP on every surface).

On the reference: 7 of 396 misses before, 0 after (funding alone: 4 of 118 at
1 to 3 free transfers, as many as before, a different four). Plan CPU on those
squads 601 ms to 640 ms. Ranking the fast stage on `squadObjective` itself (a
real armband per eleven) closed nothing more on 118 squads at 2.2x CPU, so the
fast stage only drops the auto-sub term. Pinned by
`tests/optimizer-reference.test.mjs` (five reference cases, the two former
`todo`s among them, and a same-move-count ordering property against
`scoreCandidate`), `tests/transfers.test.mjs` (restated on chips.js
`squadTrajectory`) and four mutants.

## 49. One basis for a Triple Captain's later weeks: ACCEPT (the fixed-rate variant REJECT)

- **Date:** 2026-10-16
- **Decision: ACCEPT** `tcLaterBasis: 'extrapolated'` (planner.js
  resolveOptions; chips.js tripleCaptainDecision / estimateXp), and REJECT
  `'extrapolated-3'`.
- **Pre-registered** in `experiments/configs/tc-later-basis.mjs` (both runs,
  each before it ran). A chip decision moves, so this is a model change and the
  rule was the strict one: adopt only if it does not lose (per-window delta
  >= 0, no season below -15 a window).
- **Why it was run.** The follow-up audit of #611 found the Triple Captain
  compared this week's armband with later weeks valued on two scales: a
  projection inside the planning horizon, a per-fixture extrapolation past it.
  The same week disagreed with itself (the owner's GW10 5.45 extrapolated at
  horizon 3, 6.30 projected at 5; GW14 6.00 against 7.00), so the week named
  best moved with the Horizon setting (GW8 at 3, GW10 at 5, GW14 at 8), and the
  play-or-hold comparison mixed the two.

Chips-on paired instrument, 15 windows x 3 seeds:

| run | arm vs control | per window | se | t | W-L-T | 2023-24 | 2024-25 | 2025-26 |
| --- | --- | ---: | ---: | ---: | --- | ---: | ---: | ---: |
| 1 | extrapolated vs mixed (shipped) | +2.4 | 1.4 | 1.68 | 3-2-10 | +1.5 | +0.0 | +5.6 |
| 2 | extrapolated-3 vs extrapolated | -0.7 | 0.7 | -1.00 | 0-1-14 | +0.0 | -2.1 | +0.0 |

Totals: mixed 35,154, extrapolated 35,260, extrapolated-3 35,229. Run 2
replayed run 1's two arms beside its own and reproduced both totals exactly.

`extrapolated` values every week after this one by the extrapolation, so all
later weeks share one scale. Its per-fixture rate is still read over the
horizon, which is why run 2 tried a fixed three-week rate: that names the
owner's GW14 at every horizon (the shipped basis names GW14 at 3, 4, 6 and 8
and GW10 at 5), but it lost one 2024-25 window by 10.3 and nothing anywhere
else, so it is rejected under the rule written for it. What is left is a rate
window, not two scales: at the default horizon the owner's later weeks are
within a few tenths of each other and the decision (hold, by more than the
2.0 margin) is the same on every basis and every horizon. The 2.0 margin
(registry 31) was selected on the mixed basis and was not re-selected.

## 48. The hit depth and the exact-objective polish: ACCEPT as search corrections

- **Date:** 2026-10-16
- **Decision: ACCEPT** both: `hitDepth: true` (transfers.js, the depth is the
  free transfers held plus the hits the profile allows, capped at 5) and
  `polish: true` (planner.js polishTopCandidates). Kept under registry 35's
  standard for a correction: unless it loses with t <= -2.0 or any season loses
  more than 15 a window.
- **Pre-registered** in `experiments/configs/search-polish.mjs`.
- **Why it was run.** The follow-up audit of #611 searched 40 squads derived
  from the real GW7 managers (a few picks swapped for random legal players,
  free transfers 1 to 5, bank 0 to 3.9m) with an independent search over the
  planner's own objective (every legal single, about 3,000 pairs, a beam of
  three to five moves; about 8,000 exact scores each). The shipped search
  returned a strictly worse plan on 13: three by 2.7 to 8.2, all holding two
  free transfers, where the better plan was a one-hit triple the search never
  generated (it ignored `maxHits` in the depth, so a hit was only ever built
  with ONE free transfer); and ten by 0.1 to 1.3, holding two to five, where
  the fast proxy the search ranks on disagreed with the objective. Registry
  47's wider shortlist moves that line; half of the ten were out of reach of
  any width.

| arm vs control | per window | se | t | W-L-T | 2023-24 | 2024-25 | 2025-26 |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: |
| hit-depth | +0.0 | 0.0 | 0.00 | 0-0-15 | +0.0 | +0.0 | +0.0 |
| polish | -0.2 | 0.2 | -1.00 | 0-1-14 | +0.0 | +0.0 | -0.6 |
| both | -0.2 | 0.2 | -1.00 | 0-1-14 | +0.0 | +0.0 | -0.6 |

Paired instrument, chips off, 180 cells in 262 s. Control 34,541, which is
entry 47's shipped total reproduced. As for entry 35, chips-off windows start
from a fresh squad and rarely hold two free transfers with a hit worth taking,
so the replay barely exposes either correction; the value is in live seasons
(at GW7, 221 of 411 real managers held two or more free transfers).

On the 40 stress squads: the hit depth closes the three large misses (8.21 to
0, 2.67 to 0.17, 3.76 to 0.32), the polish three more and narrows one, nine
remain at 0.1 to 1.3 (two or more moves differ from the better plan at once).
Replacing a whole move in the polish (selling a player of another position)
was tried as well: it closed none of the nine and doubled plan CPU, so it is
not shipped. Plan CPU on those squads 1.10 s to 1.17 s with the polish.
Pinned by `tests/search-corrections.test.mjs` (four of the squads, each shown
to fail on the shipped search) and `tests/transfers-depth.test.mjs`. The "why
not" routes (counterfactual.js) follow the same depth, with the profile's hit
allowance rather than the search module's default of two.

## 47. The exact re-score shortlist, 16 to 24: ACCEPT as a search correction

- **Date:** 2026-10-16
- **Decision: ACCEPT** at 24 (`transfers.js` `rerankCandidates`), under the
  pre-registered rule in `experiments/configs/rerank-width.mjs` (the
  transfer-depth standard of entry 35: kept unless it loses with t <= -2.0 or
  any season loses more than 15 a window).
- **Why it was run.** A sweep of 61 real managers before the GW7 deadline found
  one (3 free transfers) whose recommended three-move plan was beaten by a legal
  neighbour (sell Konsa rather than Dedić) by 0.31 on the planner's own
  objective. The better plan was generated, then cut when the search kept the
  top 16 of the fast lineup proxy for exact re-scoring; the planner only ranks
  what survives. 20 or more finds it. A wider shortlist can only raise the
  planner's own objective (it chooses the best of a superset), so this is a
  correction of the search, not a change of strategy, and points were measured
  as a guard.

| arm | per window | se | t | W-L-T | 2023-24 | 2024-25 | 2025-26 |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: |
| rerank-24 | -0.2 | 0.2 | -1.46 | 0-2-13 | -0.4 | -0.3 | +0.0 |
| rerank-32 | -1.4 | 2.2 | -0.64 | 3-2-10 | -4.6 | +0.3 | +0.0 |

Thirteen of fifteen windows are identical at 24: the shortlist rarely binds on
the archive, whose seasons replay few three-to-five transfer weeks. Neither
arm trips a stopping condition. 32 is not taken: it moves more windows in both
directions for nothing. Plan CPU on the live pool rose about 10%, and
`tests/perf-live-size.test.mjs` passes. Pinned by `tests/real-deadline-gw7.test.mjs`
("deep-search"), which also shows the width of 16 misses the plan on that
manager's real squad.

## 46. A start calibrator fitted on the engine's own start probability: REJECT

- **Date:** 2026-10-10
- **Decision: REJECT.** No calibrator is applied; the engine now refuses any
  calibrator that does not declare it was fitted on the base start probability
  (`minutes.js START_CALIBRATOR_INPUT`), which both shipped artifacts do not.
- **Pre-registered** in `experiments/configs/start-calibration.mjs`.

The artifacts' calibrator (registry entry 2) was mis-specified: fitted on the
logistic start model's outputs and applied to the analytic pStart, then clamped
to pAppear so a lowered start became a free bench appearance (audit B15). The
honest re-test fits one on the quantity it corrects
(`scripts/calibration/calibrate-start.mjs`, monotone bins, leave-one-season-out)
and applies it in minutes.js before the bench is built. Held out it does what a
calibrator should: log loss better in all four seasons (0.3685 to 0.3649,
0.3418 to 0.3382, 0.3556 to 0.3536, 0.3314 to 0.3277) and the top bin
(predicted 0.94) brought to 0.90 against 0.90-0.91 observed. On points:

| arm | per window | se | t | W-L-T | 2023-24 | 2024-25 | 2025-26 |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: |
| calibrated | -8.4 | 7.8 | -1.07 | 5-10-0 | -11.1 | -24.9 | +10.8 |

A season below -15. Entry 2's conclusion now holds for a correctly specified
calibrator too: lowering every nailed starter's start chance by a few points is
a level shift, and what it changes is the margin by which they beat rotation
options, not who the better buy is.

## 45. The 2026-10-09 round as a whole, against master: before and after

- **Date:** 2026-10-09
- **Kind:** the before/after reading of everything this round shipped (backend
  audit B1-B16, entries 35, 40 and 43, the squad builder's challengers 24 to
  40), measured two-tree: master a6dd048e (engine 441f14815630) and the branch
  (engine 8547241b6847), each run as a single-arm config on identical
  trajectories and paired with `--rerender` (the method of entry 29). The
  master control reproduces the null arm's 34,252 exactly.

| instrument | per window | se | t | W-L-T | 2023-24 | 2024-25 | 2025-26 | total |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| 3, chips off | +4.8 | 4.3 | 1.13 | 9-2-4 | +6.3 | +4.5 | +3.7 | 34,252 to 34,470 |
| 3, chips on | +5.6 | 7.3 | 0.76 | 7-8-0 | +5.1 | +2.9 | +8.7 | 34,883 to 35,133 |
| 1, full seasons, seed 1, chips on | | | | | 2230 to 2255 | 2322 to 2337 | 2213 to 2253 | 6,765 to 6,845 |

Positive in every season on both instruments, significant on neither. That is
the expected shape: most of the round fixes behaviour the replay cannot
represent (injury and suspension news, loan clauses, join dates, set-piece
orders, the deadline cache, the explanations), so the replay measures a lower
bound made mostly of entry 40 and the Free Hit scoring. Prediction metrics on
the same three seasons are unchanged to the second decimal (engine rank
correlation 0.589, top twenty 4.76 against 4.74, captain 7.17; the calibration
bands all pass).

**Re-measured 2026-10-10 after the pre-merge review** (budget-aware pair
completion, the calibrator guard, the per-alternative roll cost), the branch
side re-run against the same master runs:

| instrument | per window | se | t | W-L-T | 2023-24 | 2024-25 | 2025-26 | total |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| 3, chips off | +6.7 | 4.7 | 1.41 | 10-2-3 | +8.8 | +9.7 | +1.5 | 34,252 to 34,552 |
| 3, chips on | +4.9 | 7.1 | 0.69 | 6-9-0 | +5.1 | +4.6 | +5.1 | 34,883 to 35,104 |

**New control on this tree:** instrument 3, chips off, 15 windows: 34,552.
Re-measure it on your own tree before comparing anything (the file's rule).

## 44. Two-gameweek transfer paths: REJECT

- **Date:** 2026-10-09
- **Decision: REJECT.** `pathPlanning` stays off (the switch is kept, off).
- **Pre-registered** in `experiments/configs/transfer-paths.mjs`.

Ranking this week's six leading candidates (and the roll) by the best
two-gameweek path each opens, with next week searched and scored by the same
`scoreCandidate` over the rest of the same horizon, instead of holding each
squad for the horizon plus 0.6 per banked transfer:

| arm vs control | per window | se | t | W-L-T | 2023-24 | 2024-25 | 2025-26 | transfers / hits |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | --- |
| paths | -8.4 | 8.8 | -0.95 | 2-13-0 | -24.7 | +3.7 | -4.1 | 521 / 3 (control 525 / 14) |

Losing 13 windows of 15 with a season below -15 is a REJECT under the
registered rule. The mechanism read off the counters: paths took 3 hits where
control took 14, so crediting a banked transfer with what it buys next week
made the planner more reluctant, not more clever. The next week's search is the
same one-week greedy re-solve the future plan uses and inherits its optimism
about a follow-up that rarely happens as planned. Cost was about 1.7x the plan's
CPU. **Re-test if** the future plan stops being a greedy re-solve.

## 43. Suspensions over the horizon, legacy against dated: the fix stands

- **Date:** 2026-10-09
- **Decision: KEEP** the date-aware treatment of `i` and `s` (backend audit B2);
  points were the guard, not the target.
- **Pre-registered** in `experiments/configs/suspensions.mjs`.

The archive has no flags, so suspensions were synthesized without leakage from
red cards (`syntheticSuspensions`: a player sent off is banned from his club's
next fixture, about 49 player-deadlines a season). `legacy` projects him at
zero for the whole horizon (the pre-fix treatment), `dated` carries FPL's
"Suspended until" news:

| arm vs control (no suspensions) | per window | t | 2023-24 | 2024-25 | 2025-26 |
| --- | ---: | ---: | ---: | ---: | ---: |
| legacy | -1.4 | -0.60 | -6.2 | +3.9 | -2.0 |
| dated | +0.2 | 0.09 | -1.9 | +2.4 | +0.0 |

dated minus legacy, paired per window: **+1.6 (se 1.4, t 1.12), 3-2-10**, seasons
+4.3 / -1.5 / +2.0. Not significantly worse, so the guard passes. Small because
one-match bans are rare in a planner's squad; the real exposure is long injuries
with dated returns, which the archive cannot replay (the deadline archive will).

## 42. Bookmaker odds blended into the decided gameweek: REJECT

- **Date:** 2026-10-09
- **Decision: REJECT.** Nothing reads odds at runtime; `odds.js` stays offline.
- **Pre-registered** in `experiments/configs/odds-blend.mjs`, which records the
  prediction-level evidence and the plan's failed clean-sheet Brier gate.

Free football-data.co.uk pre-closing market averages (Pinnacle is stale from
2025-26), gated to prices collected before each deadline, blended at the
prediction-fitted w = 0.65:

| arm vs control | per window | se | t | W-L-T | 2023-24 | 2024-25 | 2025-26 |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: |
| blend-065 | +3.9 | 7.2 | 0.54 | 8-7-0 | -19.1 | +9.9 | +20.7 |
| replace-100 (bracket) | +8.8 | 10.6 | 0.83 | 10-5-0 | +16.5 | +6.1 | +4.0 |

A season below -15 makes blend-065 a REJECT. replace-100 does not beat it by
more than a standard error, so the registered re-open condition is not met.
The terms (private individuals, no commercial use) would also have kept any
ACCEPT offline until the owner ruled. **Re-test if** a fifth production season
exists or pre-deadline odds for later rounds become available.

## 41. Conway-Maxwell goal dispersion for clean sheets: REJECT

- **Date:** 2026-10-09
- **Decision: REJECT.** `goalDispersion` stays off.
- **Pre-registered** in `experiments/configs/goal-dispersion.mjs`.

nu fitted on prediction targets, leave-one-season-out, 1.17 / 1.16 / 1.15
(full fit 1.16, AIrsenal's published 1.17), with goal log-likelihood +0.002 a
side and clean-sheet calibration better in two seasons of three. On points:

| arm | per window | se | t | W-L-T | 2023-24 | 2024-25 | 2025-26 |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: |
| nu116 | -2.5 | 7.4 | -0.33 | 5-9-1 | +8.1 | +6.7 | -22.2 |

A season below -15. Another calibration gain that does not change decisions for
the better (entry 12's pattern): a dispersion lowers every clean sheet together,
a near level shift for defences that the ranking cancels.

## 40. Defensive actions follow the fixture: ACCEPT

- **Date:** 2026-10-09
- **Decision: ACCEPT** `DEFCON_FIXTURE_BETA` = **0.10** in `projections.js`
  (model version analytic-3).
- **Pre-registered** in `experiments/configs/defcon-fixture.mjs`.

A player's defensive-action count is scaled by `defenceScale ^ beta`, the
opponent's expected goals over what his club usually concedes. Fitted by
Poisson likelihood on 2025-26, the only season with the data
(`scripts/calibration/calibrate-defcon-fixture.mjs`): beta 0.10 on gameweeks
2-19 and on the full season (DEF 0.15, MID 0.05, FWD -0.05); held out on 20-38
log likelihood per row -2.51800 to -2.51656, award Brier 0.11727 to 0.11710.

| arm | per window (exposed) | se | t | W-L-T | 2025-26 windows gw1-13 / 7-19 / 14-26 / 20-32 / 27-38 |
| --- | ---: | ---: | ---: | --- | --- |
| beta-010 | +15.9 | 7.5 | 2.12 | 5-0-0 | +0.3 / +5.0 / +6.0 / +36.0 / +32.0 |

The two structural seasons read exactly zero, as they must. The large gains are
in the windows the first-half fit never saw. Clears the registered bar. What it
does not settle: five windows of one season, and an effect larger on points
than its tiny prediction gain suggests, which is the profile of a lucky draw as
much as of a real one. **Re-test** on 2026-27 once the deadline archive holds
it; reverting is one constant.

## 39. The armband on expected value, and without the tilts: REJECT / INERT

- **Date:** 2026-10-09
- **Decision: REJECT** ev-only; **no-tilts is INERT on the replay** and nothing
  changed.
- **Pre-registered** in `experiments/configs/captain-ev.mjs`.

| arm | per window | se | t | W-L-T | 2023-24 | 2024-25 | 2025-26 |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: |
| ev-only (mean 1, upside 0, no tilts) | -3.0 | 3.8 | -0.79 | 4-3-8 | -12.5 | +0.2 | +3.4 |
| no-tilts | 0.0 | 0.0 | - | 0-0-15 | 0 | 0 | 0 |

no-tilts changed no decision anywhere: the archive carries no set-piece orders
and no fixture difficulty, and minutes confidence never reordered an armband on
its own, so the replay cannot see the tilts at all. Their value in the live app
is therefore UNMEASURED, not zero. The 0.75 / 0.25 mean-ceiling blend is kept.

## 38. Banked-transfer value by how many are banked: INCONCLUSIVE

- **Date:** 2026-10-09
- **Decision: INCONCLUSIVE**, not shipped (`rollBonus` stays a flat 0.6).
- **Pre-registered** in `experiments/configs/ft-value.mjs`.

| arm | per window | se | t | W-L-T | 2023-24 | 2024-25 | 2025-26 | transfers / hits |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | --- |
| falling [0.6, 0.8, 0.64, 0.52, 0.44] | +7.0 | 4.0 | 1.76 | 7-4-4 | +2.3 | +16.5 | +2.1 | 520 / 11 (525 / 14) |

Positive in all three seasons and below the bar (t 1.76). The most promising
reading of this round. **Re-test** first when a fourth production season exists;
do not sweep the table on these windows.

## 37. Recent form in the start probability: REJECT

- **Date:** 2026-10-09
- **Decision: REJECT.** `modelOptions.recency` stays off; the replay keeps
  attaching `recentGws` (it is free and the scorecard can use it).
- **Pre-registered** in `experiments/configs/recency-start.mjs`.

The largest prediction gain this project has measured: held-out start log loss
0.3685 to 0.2977, 0.3418 to 0.2690, 0.3556 to 0.2948 and 0.3314 to 0.2694
(2022-23 to 2025-26), better in every gameweek bucket; regulars who started none
of their last three gameweeks went from a predicted 0.69 to 0.16-0.18 against
0.20-0.22 actual. On points:

| arm | per window | se | t | W-L-T | 2023-24 | 2024-25 | 2025-26 | transfers / hits |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | --- |
| recency | +2.9 | 10.2 | 0.28 | 7-8-0 | +30.7 | -4.3 | -17.8 | 560 / 29 (525 / 14) |

A season below -15: REJECT. The counters say why: twice the hits and 35 more
transfers. Recent form moves many near-indifferent decisions (selling a player
for one benching) and pays a hit to do it, entry 24's churn cost in a new form.
**What would reopen it:** using recency to change who is BOUGHT and fielded but
not to trigger sales, or a hit margin re-measured with it on.

## 36. The planner against greedy and hold, on the deciding instrument

- **Date:** 2026-10-09
- **Kind:** reference reading, not a decision (`experiments/configs/strategies.mjs`).

| arm vs the planner | per window | se | t | W-L-T | 2023-24 | 2024-25 | 2025-26 |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: |
| greedy-xp (horizon 1) | -45.1 | 11.8 | -3.84 | 3-12-0 | -51.0 | -38.4 | -46.0 |
| hold (never transfer) | -74.0 | 16.2 | -4.56 | 2-13-0 | -85.8 | -81.1 | -55.0 |

The first reading of "the planner beats the simple rules" on paired windows
rather than single seasons: the horizon is worth 45 points a 13-gameweek window
and the transfer engine 74, both significant in every season.

## 35. The deeper transfer search: kept as a correction

- **Date:** 2026-10-09
- **Decision: KEEP** the beam to the free transfers held (max 5) with budget
  enablers (backend audit B3).
- **Pre-registered** in `experiments/configs/transfer-depth.mjs`.

| arm vs the shipped search | per window | se | t | W-L-T | transfers / hits |
| --- | ---: | ---: | ---: | --- | --- |
| old-search (2 moves, no enablers) | -0.2 | 1.4 | -0.13 | 1-4-10 | 525 / 10 (525 / 14) |
| no-enablers | (totals 34226 against 34260) | | | | 525 / 10 |

No measurable effect on points, as registered for a correction, and the old
search does not beat it.

**Re-measured 2026-10-10 after the pre-merge review** added budget-aware pair
completion (`pairBestResponse` 2: every player of one slot's full pool paired
with the best the remaining money buys for the other, which found the one
tight-budget case of fourteen the search had missed):

| arm vs the shipped search | per window | se | t | W-L-T | seasons |
| --- | ---: | ---: | ---: | --- | --- |
| old-search (2 moves, no enablers, no completion) | -2.7 | 3.9 | -0.69 | 2-8-5 | -7.7 / -5.6 / +5.3 |
| no-enablers | +0.6 | 1.4 | 0.44 | 1-1-13 | -1.8 / +0.0 / +3.7 |
| no-best-response | -1.8 | 2.5 | -0.73 | 2-3-10 | -2.5 / -5.2 / +2.2 |

The shipped search reads ahead of the old one in two seasons of three and is
kept; the completion is kept as a correction (it finds strictly better pairs
on the planner's own objective: 20 of 20 bank and price variants match a
screened optimum, against 15 of 20 for the old search). New control on this
tree: 34,552. Chips-off windows start from a fresh squad and rarely
bank three or more transfers, so the instrument barely exposes the depth; the
enablers account for the small difference and four extra hits. The value is in
live seasons where managers bank transfers, which the replay under-represents.

## 34. Double-gameweek benches: building and holding for them, REJECT

- **Date:** 2026-09-17
- **Decision: REJECT**, all three arms; nothing shipped.
- **Kind:** planner policy, requested by the owner as a limit of entry 30
  ("double-gameweek benches are unmeasured").
- **Pre-registered** in `experiments/configs/chip-rules-known.mjs` (the upgrade)
  and `bench-double-hold.mjs` (the hold), each before its arms ran.

Entry 30's calibration replays run chips off, and a chips-off squad never
builds a bench for a boost, so no recorded bench held a player with two
fixtures. Two ways the planner could, each measured with chips on, on the
calendar as it was known (entry 31); `benchDoubles` in each replay's chip record
counts a boosted bench's players who played twice that week:

- **The bench upgrade**: THE BENCH REPAIR widened from the sales of a bench
  player unlikely to play to the sales of any bench player, offered to the
  Bench Boost.
- **The double hold**: a Bench Boost whose window reaches gameweek 30 waits for a
  week in which at least two clubs play twice (a seasonal pattern, not any
  season's calendar), or its last week; with and without the upgrade.

| arm vs the shipped rules | instrument 3, per window (t) | full seasons, per replay | Bench Boosts, full seasons | bench players with a double, per boost |
| --- | ---: | ---: | --- | ---: |
| shipped | | | 12, 150 points | 0.00 |
| bench upgrade | +2.1 (1.00) | -17.0 (+0.0 / -51.0 / +0.0) | 12, 153 | 0.00 |
| double hold | -5.0 (-1.04) | -3.0 (+49.0 / -38.0 / -20.0) | 12, 140 | 0.17 |
| double hold with the upgrade | -4.6 (-0.94) | -3.0 | 12, 140 | 0.17 |

- **The upgrade never built a double bench** (0.00 a boost): on the known
  calendar a double is visible about three weeks ahead, and by then the chip has
  been spent on a good ordinary bench. Its points differences are the transfer
  path, not the mechanism. REJECT (the full seasons lose, and the registered
  mechanism is absent).
- **Holding for a double** produced doubling bench players on 0.17 of a boost
  and fewer Bench Boost points (150 to 140), and lost on both instruments.
  REJECT.
- What this measures, stated plainly: three seasons, a handful of doubles each,
  seeds that barely move a chip decision. It does not prove a double-gameweek
  Bench Boost is worthless to a manager who plans for one months ahead; it
  shows this planner, seeing doubles as late as FPL announces them, does better
  playing the chip on a good bench when it has one.

Both switches (`benchUpgrade`, `benchDoubleHold`) were removed after the runs;
restore them from commit a043aa68 to re-run.

### Re-test if

- a fourth production-regime season exists, or dated fixture announcements
  replace the modelled lead;
- the planner learns to plan transfers several weeks ahead for a chip (it
  plans each week's transfers for the horizon, not for a chip week).

## 33. The chip rules recalibrated on the known calendar: ACCEPT

- **Date:** 2026-09-17
- **Decision: ACCEPT** `TRIPLE_CAPTAIN_MARGIN` 1.0 to **2.0** and
  `BENCH_BOOST_HOLD_MARGIN` 4.7 to **5.0**, with the Bench Boost's edges drawn so
  `play` is exactly a positive net value (above the bar, a later week less than
  the margin better). **REJECT** applying the availability condition to the
  three outfield bench players only.
- **Kind:** decision-rule recalibration, forced by entry 31: entry 30 measured
  every chip rule on the final fixture list.
- **Pre-registered** in `experiments/configs/chip-rules-known.mjs` before any arm
  ran. The margins were chosen on the calibration instrument before it.

### What the honest calendar moved

`calibrate-chips.mjs record` again, on the calendar as it was known (entry 31),
under analytic-2 (`--tree analytic2-known`) and on the analytic-1 tree
(`analytic1-known`), 333 deadlines each:

| revision of a later week's estimate | final list (entry 30) | known calendar |
| --- | ---: | ---: |
| bench, under 5 weeks: bias / SD | 1.72 / 2.97 | 1.74 / 3.24 |
| captain, 5 to 8 weeks: SD | 1.03 | 1.58 (analytic-1 1.61) |
| captain, 9 weeks and more: SD | 1.39 | 1.91 (analytic-1 1.87) |

A list that knows every reschedule from the first deadline never revises a
later week for one; the honest calendar does, and the triple captain's
comparison spans a whole window, most of it 9 weeks and more away.

### Triple captain

Held out by season, 108 windows, extra armband points a window:

| margin | known, analytic-2 | known, analytic-1 | final, analytic-2 | final, analytic-1 |
| --- | ---: | ---: | ---: | ---: |
| pre-entry-30 rule | 9.89 | 11.39 | 9.39 | 12.06 |
| 1.0 (entry 30) | 9.61 | 10.31 | 10.81 | 13.69 |
| 1.5 | 11.00 | 12.19 | 8.81 | 13.69 |
| **2.0** | **11.11** | **12.86** | 9.72 | 13.60 |
| 2.5, within the window | 10.22 | 12.89 | 9.72 | 13.56 |
| chosen on the other seasons | 11.00 (1.5, 2, 2) | 12.72 (2, 2.5, 2.5) | 11.19 | 13.31 |

2.0 is the best margin under analytic-2 and within 0.03 of the best under
analytic-1 on the known calendar, and it sits between the revision noise of a
5-to-8-week estimate (1.6) and a further one (1.9). The final-list columns are
kept to show why entry 30 chose 1.0 and why that choice did not survive the
calendar correction.

### Bench boost

The hold margin is the near-week bias plus its revision SD, 1.74 + 3.24 = 5.0
under analytic-2 (4.8 under analytic-1); it decides identically to 4.7 on both
known recordings (5.62 and 5.37 a window). The table that matters is the one
entry 30 could not settle, the availability condition:

| rule, known calendar | analytic-2 | analytic-1 |
| --- | ---: | ---: |
| pre-entry-30 rule | 3.30 | 7.79 |
| first legal week | 6.20 | 5.95 |
| **shipped: all four likely to play, bar 8, hold 5.0, last week** | **5.62** | **5.37** |
| without the availability condition | 6.45 | 7.44 |
| the condition on the three outfield players only | 6.45 | 7.63 |
| bar 12 | 6.76 | 4.52 |
| optimal stopping | 9.38 | 4.71 |

On this instrument the condition costs points in both models, as entry 30
predicted it would: a chips-off replay never sells the player, so a held bench
just waits. Optimal stopping reads 9.38 under analytic-2 on one event (2023-24,
19.0 in all three seeds) and 2.69 on the final list, which is the size of the
path noise between two replays of the same seasons: nothing here is chosen on a
difference that small.

### Chips on, the guard and the outfield condition

Instrument 3 (15 windows) and full seasons (9 replays), known calendar. The
control is the chip logic before entry 30 (d4cae20c `chips.js`, `planner.js`,
`transfers.js`) run on this harness in its own tree; the candidate and the
outfield arm run in this tree, merged by trajectory.

| comparison | instrument 3, per window | t | W / L / T | seasons | full seasons, per replay |
| --- | ---: | ---: | --- | --- | ---: |
| **candidate vs pre-entry-30** | **+5.9** | **1.22** | 8 / 7 / 0 | +6.7 / +4.9 / +6.0 | +8.9 (-56.0 / +26.0 / +56.7) |
| outfield condition vs candidate | +5.9 | 1.72 | 5 / 0 / 10 | +0.0 / +15.4 / +2.3 | **-10.6** (+0.0 / -15.0 / **-16.7**) |

The guard passes. The outfield condition was registered to ship only if both
instruments read at least 0 with no season below -15; the full seasons read
-10.6 with 2025-26 at -16.7, so it is rejected and its switch removed.

Per chip, pre-entry-30 logic against this entry (full seasons; instrument 3):

| chip | plays | expired | mean a play | total | windows: plays, mean a play |
| --- | --- | --- | --- | --- | --- |
| Bench Boost | 10 to 12 | 2 to 0 | 8.3 to 12.5 | 83 to 150 | 20 to 44, 9.3 to 12.1 |
| Triple Captain | 9 to 12 | 3 to 0 | 13.0 to 11.6 | 117 to 139 | 17 to 33, 13.4 to 10.8 |
| Wildcard | 14 to 16 | 4 to 2 | 54.4 to 43.8 | 762 to 700 | 25 to 24, 68.3 to 64.3 |
| Free Hit | 3 to 3 | 9 to 9 | 18.0 to 24.0 | 54 to 72 | 2 to 1 |

The pre-entry-30 logic played seven of its ten Bench Boosts in the last week of
a window (the gameweek 38 slide); this entry played none there. Against the
same logic, entry 30's rules read +5.9 a window on the final fixture list, and
this entry's rules read +5.9 on the known calendar.

The final tree (engine 75111db3e724: these margins, the outfield and upgrade
switches removed) reproduces the candidate arm (engine c08f0c2271ab) cell for
cell, 45 of 45 on instrument 3 and 9 of 9 full seasons, and `null-arm` reads +0
on 45 trajectories with the control at 34,252.

### Re-test if

- a fourth production-regime season exists;
- the announcement lead of entry 31 is replaced by measured dates (the captain
  revision noise, and so the margin, depends on it).

## 32. The lineup's risk weights on analytic-2: KEEP

- **Date:** 2026-09-17
- **Decision: KEEP** `riskAversion` 0.05 and `minutesRiskWeight` 0.35 (lineup.js
  balanced profile), as both pre-registrations required. The non-appearance
  weight is measured as probably under-weighted, and the evidence stops short of
  the bar.
- **Kind:** decision parameter re-measured, requested by the owner as a limit of
  entry 30.
- **Pre-registered** in `experiments/configs/lineup-risk.mjs` and, for the
  extension, `lineup-risk-extended.mjs`, each before its arms ran.

`optimizeLineup` ranks an eleven on `xPoints - riskAversion * sd -
minutesRiskWeight * (1 - pAppear)`. Both weights were written with the engine
on 2026-08-12, never measured, and `minutesRiskWeight` is in points on a scale
analytic-2 moved. They are now reachable from an experiment arm
(`planOptions.lineupOptions`, passed to every lineup the planner scores: the
transfer search, chip evaluations, the plan itself).

Instrument 3, chips off, known calendar (entry 31), 15 windows:

| arm | per window | se | t | W / L / T | 2023-24 | 2024-25 | 2025-26 |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: |
| minutesRiskWeight 0 | -5.8 | 6.3 | -0.93 | 6 / 8 / 1 | -18.3 | -2.1 | +3.0 |
| 0.175 | -7.4 | 5.8 | -1.27 | 3 / 7 / 5 | -8.1 | -4.7 | -9.4 |
| **0.35 (shipped)** | | | | | | | |
| 0.7 | +5.2 | 2.7 | **1.90** | 8 / 3 / 4 | +7.4 | +9.6 | -1.5 |
| 1.05 (extension) | +2.9 | 2.5 | 1.15 | 8 / 5 / 2 | -0.5 | +6.3 | +3.1 |
| 1.4 (extension) | +0.2 | 3.2 | 0.08 | 7 / 6 / 2 | -6.3 | +4.4 | +2.6 |
| riskAversion 0 | -0.7 | 1.1 | -0.64 | 3 / 3 / 9 | -2.1 | +0.6 | -0.7 |
| riskAversion 0.1 | -3.8 | 6.6 | -0.58 | 8 / 4 / 3 | -7.7 | +0.1 | -3.9 |

- **`riskAversion` is inert** within noise either way and stays.
- **`minutesRiskWeight` has a shape**: rising from 0 to a peak around 0.7 and
  falling back by 1.4, which is what a penalty set on a lower points scale looks
  like once the scale rises. 0.7 read +5.2 a window, 8 wins to 3, but t 1.90
  against a registered 2.0, and the extension, registered to adopt the largest
  qualifying weight, found none qualifying. It stays at 0.35, and the peak is
  the reason to re-test rather than a result.

### Re-test if

- a fourth production-regime season exists (2026-27 completing): re-run
  `lineup-risk.mjs` with 0.35 against 0.7 on the widened instrument;
- the minutes or appearance model changes.

## 31. The replay's calendar as it was known at each deadline: ACCEPT

- **Date:** 2026-09-17
- **Decision: ACCEPT**, an instrument correction, accepted on correctness. The
  replay default is a three-gameweek announcement lead.
- **Kind:** replay harness. Requested by the owner as a limit of entry 30: "the
  replay's fixture list is the final one".
- **Pre-registered** in `experiments/configs/known-fixtures.mjs` before any arm
  ran.

### The defect

The production-regime replay rebuilt every deadline's `fixtures` payload from
the archive, and the archive holds one fixture list, the final one. A match
postponed out of round 29 and played in a gameweek 34 double sat in gameweek 34
from the first deadline of the season, so every decision that looks past the
week being decided saw doubles and blanks months before anyone could: a triple
captain compared with later weeks of its window, a chip held for a double, a
squad built toward one. Production reads `event: null` for a postponed match
until the league dates it, typically three to six weeks ahead.

### The reconstruction

FPL numbers fixtures in the order of the original calendar, one round of ten at
a time, so fixture `id` n was scheduled in round ceil(n / 10). The replayed
seasons confirm it exactly: 366 (2023-24), 375 (2024-25) and 375 (2025-26) of
380 fixtures were played in that round (359 in 2022-23, the World Cup season),
and every exception is a known reschedule (2023-24's round 29 FA Cup clashes
played in the gameweek 34 double, round 34's in gameweek 37, and so on). When a
move was announced is in no archive, so it is modelled with one lead, three
gameweeks before the week the match moved into: a match moved later sits in its
original round at deadlines before that round, is undated from then until three
weeks before its new week, and is dated from then; a match moved earlier sits in
its original round until three weeks before its new week. `knownFixtureEvent`
and `originalSchedule` in `js/engine/backtest.js`;
`tests/replay-known-fixtures.test.mjs` pins the phases, the payload, and that
the week being decided always reads exactly as the final list does (a match
moved into it is dated by its deadline, a match moved out of it is not in it),
so current-week projections, and every calibration measured on them, are
unchanged. `fixtureLead: null` replays the final list.

### What the hindsight was worth

Instrument 3, 15 windows, the final list as control:

| arm | chips off, per window (t) | chips on, per window (t) | chips on, full seasons per replay |
| --- | ---: | ---: | ---: |
| lead 1 | +0.9 (0.13) | -16.8 (-1.59) | +3.8 |
| **lead 3 (default)** | **+1.8 (0.30)** | **-10.4 (-1.09)** | **+26.7** |
| lead 6 | -6.5 (-1.14) | -16.7 (-2.05) | -2.9 |

Chips off, the calendar is worth nothing measurable: the planner looks four
weeks past the deadline and a move is known three weeks before its week. Chips
on, instrument 3 read 10 to 17 points a window higher on the final list than on
any known calendar, and the difference is not ordered by the lead, so it is the
hindsight itself rather than its size: chip timing decisions that look across a
whole window were being made against doubles nobody could see. The full-season
readings (9 replays) are noise either way. Every chips-on number in entry 30
was measured on the final list.

### What it changes

- **New baselines on the known calendar**, same instruments: instrument 3 chips
  off 34,252 over 45 trajectories (was 34,171 on the final list); chips on
  34,754 (was 35,224); full seasons chips on 20,764 over 9 replays (was
  20,524).
- **The chip calibration was recorded again on the known calendar** under both
  models, and two measured quantities moved, which is entry 33.
- **Recordings made before this entry say so**: `calibrate-chips.mjs analyze`
  labels each recording's calendar, and `record --fixture-lead final` reproduces
  the old one.

### Re-test if

- a source of historical fixture announcements (dated snapshots of the
  `fixtures` endpoint) becomes available: the lead should then be measured, not
  modelled;
- anything changes `deadlinePayload`, the fixture ids' numbering, or a season
  arrives whose fixture ids do not number a whole calendar (it replays its
  final list, and says so only through `originalSchedule` returning null).

## 30. Chip timing, and the hit and roll margins, re-measured on analytic-2: ACCEPT

- **Date:** 2026-09-17
- **Superseded in part by entries 31 and 33 (same day):** every chips-on number
  below was measured on the final fixture list, which knew every double from the
  first deadline. On the calendar as it was known, the triple captain margin is
  2.0 (not 1.0) and the bench boost hold margin 5.0 (not 4.7); the structure of
  the rules below stands.
- **Decision: ACCEPT** for the chip decisions below; the wildcard and free hit
  bars, the hit margins and the roll values are KEPT, each on the measurement
  given for it. Shipped in #560 (squash 7f1757bb), live 2026-09-17 by CLI deploy
  `6aab91d8e2d64d0a141b7326` (RELEASE_ID `7f1757bb0076`): all 29 engine files
  shevato.com serves are byte-identical to the merge, and run on the live GW5
  payload (07:09 UTC) they produce the plan in FINDINGS. The hero's chip note
  claimed "This gameweek is the best window for it" for every played chip, which
  a tie-played Bench Boost contradicts; it now says what the rule concluded
  (the follow-up PR to #560).
- **Kind:** decision-rule recalibration, requested by the owner after the live
  GW5 plan (a day after entry 29 shipped) played a Bench Boost with no transfers
  on a bench of Trafford, Muharemović, Egan and Foden, who is suspended until 17
  October and projects 0.0: 9.54 projected against the 8-point bar, with
  gameweek 9 at 9.52, so "play" rested on 0.03 points.
- **Pre-registered** in `experiments/configs/chip-thresholds.mjs` and
  `experiments/configs/hit-thresholds.mjs` before any arm ran. The timing rules
  were chosen on the calibration instrument below, never on planner points.

### The audit: every chip and hit constant, and where it came from

Every points constant in the chip evaluator and the transfer decision was
written into the first engine commit (b64e649a, 2026-08-12) with a sentence of
reasoning and no measurement, on projections entry 29 showed were 20 to 30%
low. None had ever been selected by an experiment. Entry 3 tried a premium on
top of the wildcard bar (REJECT) and entry 25 found the triple captain's vice
correction inert behind the 2.5 margin, both in the seeded regime.

| constant | where | value | selected by | kind | now |
| --- | --- | --- | --- | --- | --- |
| `BENCH_BOOST_THRESHOLD` | chips.js, evaluateBenchBoost | 8 | prose ("an average bench returns less") | absolute points bar | `BENCH_BOOST_BAR` 8, measured below |
| `BENCH_WEAK_P_APPEAR` and the structure cost | chips.js | 0.5; one hit per weak bench player, charged to LATER weeks only | prose | appearance probability; points | 0.5 kept as a gate on THIS week (`BENCH_USABLE_P_APPEAR`); the cost is gone |
| comparison set | chips.js | every later legal week of the season, extrapolated past the horizon | none | rule | same window only; bench boost inside the horizon only |
| `TRIPLE_CAPTAIN_MARGIN` | chips.js | 2.5 | prose ("cannot be won back") | points margin over the best later week | **1.0**, measured below |
| `WILDCARD_HORIZON_THRESHOLD` | chips.js | 12 | prose (4 to 6 transfers of hits) | points, priced in hits | 12 kept, below |
| `FREE_HIT_THRESHOLD` | chips.js | 12 | prose | points | 12 kept, below |
| `CHIP_PATIENCE_PER_GW` | chips.js | 0.99 | prose | relative, per week | kept: scale-free |
| `FDR_SENSITIVITY` | chips.js | 0.12 | prose | relative | kept: scale-free |
| `hitMarginPoints` | planner.js RISK_PROFILES.balanced | 2.0 | prose | points margin | swept below, kept |
| `rollBonus` | planner.js | 0.6 | prose | points per banked transfer | swept below, kept |
| `hitMargin` | transfers.js TRANSFER_DEFAULTS | 1.5 | prose | points margin | swept below, kept |
| `ftValuePoints` | transfers.js | 1.2 | prose | points per banked transfer | swept below, kept |
| `retentionCredit` | transfers.js | 0 | swept, REJECT (transfer-churn.md, seeded, void tables) | share | 0, nothing to scale |
| `priceUrgencyFraction` | transfers.js | 0.1 | derived: a tenth of `ftValuePoints` | share | moves with `ftValuePoints` |
| `riskAversion`, `minutesRiskWeight` | lineup.js balanced | 0.05, 0.35 | prose | points per SD, per unit of non-appearance | NOT re-measured (limitations) |
| `FIXTURE_WEIGHT`, `MAX_TILT`, `CONFIDENCE_MAX_PENALTY` | captain.js | 0.15, 0.375, 0.45 | prose; entry 26 | relative multipliers | scale-free |
| `ALTERNATIVE_TOLERANCE` | explain.js | 0.5 | prose | wording of an explanation only | decides nothing |
| `PLAUSIBLE_GW_MIN/MAX`, `MIN_TOP_MEDIAN_GAP` | readiness.js | 30 to 100, 1.0 | entry 29 checked them on analytic-2 | guard bands | unchanged |

Seven defects, not one number, made the live call:

1. **The objective credited a chip's raw value with no opportunity cost.** A
   Bench Boost plan scored its whole bench (9.54) and a transfer plan scored
   nothing for keeping the chip, so no transfer could beat it.
2. **A bench boost and a triple captain were only evaluated on the squad
   already owned**, never on the squad a transfer leads to, so "sell Foden, then
   boost" was not a plan the search could produce.
3. **The weak-bench cost was charged only to later weeks**, and with a free
   transfer in hand it was 0: a bench with a player who cannot play was never
   worse THIS week.
4. **Comparisons crossed chip windows.** From 2025-26 a first-half chip was
   compared with second-half weeks up to gameweek 38, which another chip covers.
5. **No chip was played in the last week of its window**, so the triple
   captain expired in 18 of 108 replayed windows.
6. **Estimates past the horizon run high under analytic-2**, and "this week
   beats every later week" compared one real week with the best of up to 30
   estimates, so the bench boost slid to gameweek 38, where auto-substitutions
   already recover most of a bench.
7. **The chip card could disagree with the plan**: it read the owned squad's
   evaluation, not the chip the plan played.

### The instrument: every deadline, not the one a chip happened to fire

`scripts/calibration/calibrate-chips.mjs record` replays the planner with chips
OFF in the production regime (three seasons with a predecessor, three seeds,
nine replays, 333 scored deadlines) and at every deadline records what each
chip evaluator would see for the post-transfer squad (the bench and its
appearance probabilities, the captain, the estimated value of every later legal
week) and what the week then produced (the bench's points not already
auto-substituted in, the extra armband copy). A bench boost and a triple captain
do not change the squad, so their value in ANY week is observed, not
counterfactual. `analyze` cuts each chip window into episodes starting every
third gameweek (108 per chip), walks a rule through each, and scores what the
chip realized. Every fitted quantity is fitted on the other two seasons and
scored on the held-out one. The pre-change rules are rebuilt from the recorded
facts and agree with the old evaluator at all 684 recorded deadlines; the
committed tool, re-run on 2025-26 seed 1 after the change, reproduces the
original recording's facts exactly. Recordings were made on both model trees,
`--tree analytic2` (this branch) and `--tree analytic1` (the pre-#558 tree), so
every rule is checked on the projections it did not come from.

What the recordings say about scale (analytic-2, then analytic-1):

- median projected bench 9.1 and 8.9; mean captain projection 6.60 and 5.67
  (+16%). The bench is the one place the scale barely moved.
- bench projection against what a boost added: r 0.48 and 0.44.
- a boost added 8.45 points with all four bench players likely to play (130
  deadlines) and 3.90 with one or more unlikely (203); 7.95 and 3.82.
- a bench estimate for a week under 5 gameweeks away is 1.72 points above that
  week's own projection when it arrives, SD 2.97 (1,248 revisions); 1.61 and
  2.97. Past 8 weeks the bias is +0.51 under analytic-2 and -0.18 under
  analytic-1, which is what flipped the season-long comparison into sliding.
- a captain estimate 5 to 8 weeks away moves by SD 1.03 (1,056); 1.19.

### Bench boost

Held out by season, 108 episodes, points the chip realized (analytic-2 /
analytic-1):

| rule | mean a-2 | bad | expired | in last week | mean a-1 |
| --- | ---: | ---: | ---: | ---: | ---: |
| pre-change | 1.67 | 95 | 18 | 52 | 6.13 |
| first legal week | 6.12 | 59 | 0 | 0 | 5.81 |
| **shipped: bar 8, all four likely to play, hold for a near week 4.7 better, last week** | **5.76** | 60 | 0 | 30 | **6.44** |
| the same, bias and SD fitted per fold | 5.76 | 60 | 0 | 30 | 6.44 |
| without the availability gate | 5.86 | 66 | 0 | 12 | 7.23 |
| without the hold | 5.94 | 57 | 0 | 30 | 5.86 |
| bar 6, 7, 9, 10 | 5.76 to 5.80 | | | | 6.07 to 6.52 |
| bar 11 / 12 / 13 | 6.75 / 7.53 / 4.78 | | | | 6.42 / 5.08 / 4.98 |
| bar chosen on the other seasons (12, 12, 12 / 11, 6, 8) | 7.53 | 47 | 0 | 30 | 6.17 |
| REJECTED save on a tie: beat every later window week by bias + SD | 0.72 | 107 | 0 | 108 | 2.11 |
| REJECTED beat the mean of later window weeks | 6.05 | 60 | 0 | 30 | 6.06 |
| REJECTED optimal stopping (bar from a fitted value curve) | 2.69 | 93 | 0 | 90 | 4.24 |

Standard errors 0.5 to 0.7. "bad" is below the episode's average week.

- **The pre-change rule is the defect.** 1.67 a window under analytic-2 against
  6.13 under analytic-1: the same rule, broken by the scale of the far
  estimates. Anything that stops comparing with them recovers about 4 points.
- **The bar.** Under analytic-2 the lowest bench with all four likely to play
  projected 8.1, so bars 6 to 10 decide identically and the availability
  condition does the work. The nested selection picks 12 in every analytic-2
  fold, and bar 12 realizes 7.53. That gain is two decisions: a 22-point
  gameweek 7 bench in 2023-24 (the same in all three seeds, so one event) and a
  15-point gameweek 36 bench in 2024-25 seed 2; bar 13 collapses to 4.78, and
  bar 12 loses 1.36 under analytic-1, where the folds choose 11, 6 and 8. Not
  adopted on two events at the edge of a cliff. 8 is kept, and stated as
  non-binding.
- **The hold.** A near week has to beat this one by the estimate's bias plus its
  noise (1.7 + 3.0) before waiting is chosen; the fitted per-fold margin
  decides identically to the constant. The hold is worth nothing measurable
  here (5.76 against 5.94 without it, 6.44 against 5.86 the other way) and is
  kept because it is what makes a tie play: a later week must be clearly better,
  and "save on a tie" collapsed the chip to the season's end in both models.
- **The availability gate reads as no gain on this instrument** (5.86 without
  it, and gates from 0.05 to 0.5 all within 0.2 of none under analytic-2; 0.8 to
  1.25 worse under analytic-1), and that is expected: a chips-off replay never
  sells the player, so a gated bench simply waits. What the gate buys is the
  repair, which only the chips-on replays below can see, and there no bench
  boost realized 0 or less (3 did in the control's windows).
- **Doubles and blanks.** No recorded bench ever held a player with two
  fixtures: a chips-off squad never builds a double-gameweek bench. A blank
  bench player projects 0 and falls under the gate. A rule that waits for bench
  doubles is pushed to the last week of every window (0.72). Building a bench
  for a double is not measurable on this instrument (limitations).

### Triple captain

| rule | mean a-2 | bad | expired | in last week | mean a-1 |
| --- | ---: | ---: | ---: | ---: | ---: |
| pre-change: margin 2.5 over the best week of the SEASON | 9.39 | 51 | 18 | 48 | 12.06 |
| **shipped: margin 1.0 over the best week of the WINDOW, last week** | **10.81** | 25 | 0 | 30 | **13.69** |
| margin = 5-8 week revision SD fitted per fold (1.00, 0.90, 1.16) | 10.22 | 34 | 0 | 21 | 13.69 |
| margin by distance | 11.03 | 25 | 0 | 18 | 13.31 |
| margin 2.5 inside the window, last week | 9.72 | 49 | 0 | 66 | 13.56 |
| margin chosen on the other seasons (0.5 x3 / 1, 0.75, 1) | 11.19 | 22 | 0 | 18 | 13.31 |
| valued with vice succession (entry 25) | 10.56 | 31 | 0 | 21 | 13.55 |

Sweep, analytic-2 / analytic-1: margin 0 10.82 / 11.80, 0.25 10.92 / 11.78,
0.5 11.19 / 12.06, 0.75 10.56 / 13.31, 1.0 10.81 / 13.69, 1.25 10.81 / 13.69,
1.5 8.81 / 13.69, 2.0 9.72 / 13.60, 3.0 9.72 / 10.89. 1.0 is the one value near
the best in both models and the one the revision noise gives; 0.5, the
analytic-2 pick, loses 1.63 under analytic-1. Entry 25's vice succession is
re-measured here with the margin that hid it gone: +0.34 under analytic-2 and
-0.14 under analytic-1, with 6 bad episodes where there were none, so it stays
out.

### Wildcard and free hit

Their bars are priced in hits (4 points each), which the projection scale does
not move, and both became HARDER to reach under analytic-2, not easier: the
rebuild gain the wildcard evaluator reports averages 4.78 against 7.12 and is at
or above 12 at 9.0% of deadlines against 19.8%; a free hit reaches 12 at 1.5%
against 1.8%. Both keep 12, and neither is forced by a closing window (candidate
B below). The only change is that their "best week" scans stay inside their own
window, which moves a sentence, not a decision. In the chips-on replays the
wildcard's realized value per play barely moved (52.3 to 48.9 a play, 12 to 14
plays over nine seasons).

### The planner side

- **Net value in the objective.** A timing chip plan is credited with what the
  chip adds now less what keeping it is worth: for a triple captain its
  advantage over the best later window week, for a bench boost the bench less
  the larger of the bar and the best near week less 4.7. Both are positive
  exactly when the chip's own rule says play, so there is no band where the rule
  plays and the objective holds (tested at every quarter point of the edge).
- **Evaluated on every candidate squad**, not only the owned one.
- **The bench repair.** When the owned bench has a player unlikely to play, the
  transfer search is run a second time restricted to selling exactly those
  players (`searchTransfers` `opts.outIds`), because selling a bench player
  moves the horizon too little for the open search to rank it, and each repair
  is offered to the bench boost. Found by a unit test: without it the planner
  held a suspended player on the bench whatever the free transfers.
- **Shared deadlines (`dueChipsAt`).** Only one chip is played a gameweek, so
  when the unspent bench boost and triple captain of a window need every week
  left of it, each is due. Found by candidate A's full-season replays below.
  Wildcard and free hit are never forced and do not count (candidate B).
- **Not before the first deadline.** While transfers are unlimited neither
  timing chip is recommended (status `opening`). Found by the browser suite: a
  restored pre-season fifteen was rebuilt around a gameweek 1 Bench Boost. The
  replays never meet this state (their opening squad is a draft, which plays no
  chip), and the chips-on runs on the final tree reproduce candidate C cell for
  cell.
- **The card follows the plan** (`reconcileChipEvaluation`), and an alternative
  that differs from the plan in its chip is compared on the objective
  (`deltaWithChipValue`, "counting what the chip is worth later").

### Chips on: the guard

Pre-registered: SHIP if the per-window mean on instrument 3 with chips ON is
not significantly negative (t > -2.0 on 15 windows) AND no exposed season's
per-window mean is below -15. The control is the pre-change tree (origin/master
at d4cae20c) run once, each candidate the branch tree, merged by trajectory as
entry 29 was. Three candidates were run against the same control runs, and all
three are reported, because the second look is a second look:

| candidate | what it was | instrument 3, per window | t | W / L | per season | full seasons, per replay |
| --- | --- | ---: | ---: | --- | --- | --- |
| A | no bench repair, no shared deadline, the bench boost credited against its best near week less 1.7 | not run | | | | +5.0 (+4.0 / +3.0 / +8.0) |
| B | A + the repair, the shared deadline over all four chips, the credit consistent with the hold (4.7), EVERY chip forced in its last week | +2.0 | 0.27 | 9 / 6 | **-17.7** / +22.0 / +1.5 | +11.3 (-24.0 / +15.7 / +42.3) |
| **C, shipped** | B with only the bench boost and triple captain forced; wildcard and free hit back to their bars | **+5.9** | **0.98** | **10 / 5** | -2.3 / +18.0 / +1.9 | +9.1 (-24.0 / +11.0 / +40.3) |

- **A** was run on the full-season instrument only, as a first check. Its
  triple captain expired in a 2025-26 replay behind a bench boost played in the
  same last week, and a unit test written for this entry showed its planner
  kept a suspended player on the bench whatever the free transfers. Both were
  fixed before B, and the credit was made consistent with the hold after the
  live GW5 plan showed a 1.7-to-4.7 band where the rule played and the objective
  could tie.
- **B failed the season guard**: 2023-24 read -17.7 a window, and the per-window
  table put -78 of it in gw27-38, where a free hit forced into gameweek 38
  returned -20 in all three seeds. Forced wildcards and free hits across B's
  replays returned from -55 (a wildcard forced into gameweek 18 of 2025-26 by
  the shared deadline) to +47. Their last-week play had been added by analogy
  with the timing chips and never measured on the calibration instrument, which
  only scores chips that do not change the squad, so it was taken out rather
  than tuned: a wildcard or free hit is played only at its bar, and the shared
  deadline counts only the two timing chips. Nothing else changed between B and
  C.
- **The shipped tree is C.** One change came after C ran (neither timing chip
  is recommended while transfers are unlimited, below), a state no replay
  reaches; re-run on the final tree (engine 8caf1d88f614 against C's
  0b326e973ab9 and the control's 9b7ee9f2a5ef), all 45 paired and 9 full-season
  cells are identical, and `null-arm` reads +0 on 45 trajectories with the
  control at 34,171, the same total as entry 29's candidate and this entry's
  hit sweep.
- **C passes both registered conditions.** Stated plainly: C is the candidate
  that exists because B failed, on the same trajectories, so its pass is weaker
  evidence than a first-look pass would be. The change between them removes an
  unmeasured behaviour rather than fitting a parameter, which is why it was
  made rather than rejecting the whole entry.

Per chip, control against C (full seasons, 9 replays; instrument 3, 45
trajectories):

| chip | plays, seasons | expired, seasons | mean realized, seasons | plays, windows | mean / median realized, windows | at or below 0, windows |
| --- | --- | --- | --- | --- | --- | --- |
| Bench Boost | 9 to 12 | 3 to 0 | 9.0 to 9.0 (8 of 9 control plays in gameweek 38 or 20, none of C's) | 15 to 40 | 13.6 / 16 to 10.8 / 9 | 3 to 0 |
| Triple Captain | 6 to 12 | 6 to 0 | 15.5 to 10.8 | 13 to 27 | 13.9 / 11 to 10.2 / 11 | 0 to 3 |
| Wildcard | 12 to 14 | 6 to 4 | 52.3 to 48.9 | 27 to 29 | 57.5 / 58 to 60.7 / 66 | 5 to 3 |
| Free Hit | 3 to 3 | 9 to 9 | 31.0 to 19.0 | 0 to 0 | | |

The shape is the one the calibration instrument predicted: no timing chip
expires, the bench boost stops waiting for gameweek 38, and each chip is played
more often for less a play and more in total (the bench boost's realized total
over the nine seasons 81 to 108, the triple captain's 93 to 130). The three
triple captains forced into gameweek 19 of 2025-26 returned 2, 2 and 0, where
the control's expired. Opportunity cost against the best week of the window is
the calibration instrument's regret: 14.9 to 10.8 for the bench boost and 8.5 to
7.1 for the triple captain, a window, under analytic-2. The chips-on
instruments cannot measure it (a window replay does not end where a chip window
ends, so a chip kept past it costs nothing there, which is also why they favour
earlier plays and are guards rather than judges of timing).

How often each rule says play, at the 333 deadlines of the analytic-2
recordings: bench boost 37 to 107, triple captain 15 to 36; wildcard at or above
its bar 30 and free hit 5, unchanged.

### Hits and rolls

`experiments/configs/hit-thresholds.mjs`, instrument 3, chips off, 15 windows,
each pair of margins moved together to half and to double (the search ranks hit
plans with its own margin and the planner accepts one with its own, so moving
one alone leaves the other binding):

| arm | per window | se | t | W / L / T | 2023-24 | 2024-25 | 2025-26 | hits | hit gain / cost |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| control (2.0 + 1.5, 0.6 + 1.2) | | | | | | | | 12 | 295 / 48 |
| hits-half (1.0 + 0.75) | +0.7 | 3.3 | 0.21 | 3 / 2 / 10 | -5.5 | +7.6 | +0.0 | 22 | 455 / 88 |
| hits-double (4.0 + 3.0) | -3.7 | 2.9 | -1.27 | 1 / 4 / 10 | -0.7 | -10.5 | +0.0 | 4 | 95 / 16 |
| roll-half (0.3 + 0.6) | -4.8 | 3.9 | -1.22 | 4 / 7 / 4 | +4.3 | -5.4 | -13.2 | 14 | 264 / 56 |
| roll-double (1.2 + 2.4) | -6.9 | 6.6 | -1.04 | 5 / 10 / 0 | -10.5 | +7.4 | -17.5 | 8 | 155 / 32 |

**KEEP all four**, as pre-registered: no arm beats control with t >= 2. The
shape is the evidence that the shipped values still sit where they should on
the new scale: halving the hit margins doubles the hits (12 to 22) for nothing
(+0.7), doubling them costs points (-3.7), and moving the roll values either
way costs points (-4.8 and -6.9), so the shipped roll value is at the top of
what was measured. The control scored 34,171 over the 45 trajectories, exactly
entry 29's candidate: nothing in this entry changes a chips-off replay.

### Also measured and not adopted

- **A higher bench boost bar (11 or 12).** Two events; see the bar above.
- **Forcing the wildcard and free hit in their last week** (candidate B).
- **Save on a tie** for the bench boost, **optimal stopping** and **beat the
  mean of later weeks**: all in the table above.
- **A per-distance triple captain margin** (11.03 against 10.81 under
  analytic-2, 13.31 against 13.69 under analytic-1).
- **Vice succession on the triple captain's value** (entry 25's correction).
- **Gating the bench on outfield players only** (5.41 / 7.44 against 5.76 /
  6.44), or on expected appearances of 3.25 of 4 (6.06 / 6.08): opposite signs
  in the two models.

### Limitations, still open

- **Double gameweek benches are unmeasured.** The chips-off replays never build
  one, so the bench boost's value of a bench built for a double, and whether to
  spend transfers building it, has no evidence behind it. The hold margin will
  wait for a double inside the horizon; it will not engineer one.
- **The replay's fixture list is the final one.** A postponed match sits in its
  rescheduled gameweek from the start of the replay, so a double inside the
  horizon is visible earlier in a replay than it was live. The bench boost only
  looks inside the horizon, which limits this to about four weeks.
- **A seed changes little.** 2023-24's three seeds make the same chip decisions,
  so the 108 episodes carry fewer independent decisions than their count, which
  is why the bar was not moved on two of them.
- **The lineup's risk weights** (`riskAversion` 0.05, `minutesRiskWeight` 0.35)
  are absolute points and were not re-measured; neither is reachable from an
  experiment arm without plumbing through every lineup call.
- **The wildcard and free hit gains are the evaluator's**, not what the chip
  realized; realized values come only from the chips-on replays, a handful of
  plays each.

### Re-test if

- a season with double gameweeks in its first half completes in the production
  regime, or the replay learns to build benches for a double;
- the projection model changes version again (the far-estimate bias is what
  broke the old rule, and a model can move it back);
- the planner's default horizon changes (the bench boost's hold looks only
  inside it).

## 29. The xP calibration repair, measured in the production regime: ACCEPT

- **Date:** 2026-09-16
- **Decision: ACCEPT.** Shipped in #558 (squash aa19bb2c), live 2026-09-17.
- **Kind:** model repair with CALIBRATION as the objective, requested by the
  owner after the xP audit of the same day. Points were pre-registered as a
  guard, not the target. That is a deliberate departure from this file's "points
  decide" rule for this one change, and it is recorded as such: entries 12, 13,
  23, 24 and 28 all showed that a calibration gain on its own wins nothing, and
  the owner's objective here was projections that describe football, which no
  earlier entry had measured.
- **Pre-registered** in `experiments/configs/xp-calibration.mjs` before either
  arm ran: exposure 2023-24, 2024-25, 2025-26; SHIP if the per-window mean is
  not significantly negative (t > -2.0 on 15 windows) AND no exposed season's
  per-window mean is below -15; expected larger gains in the opening windows and
  more hits.
- **Instrument:** 3, paired trajectories, 15 exposed windows / 45 trajectories,
  chips off. 2022-23 cannot be replayed as production (no predecessor).

### What the audit found

At the GW4 deadline of 2026/27 the median ever-present starter was projected to
start 73% of the time and started 88%; the best player in the league projected
3.87 and the best eleven 38.4 (scored 51). Every shape check passed. Causes, in
order of size: the start prior (six matches of pull toward a position rate over
every player with a minute, the baseline retired at three matches); a bench
model that read zero non-starts as "never comes on" and so ranked nailed
starters below squad players on appearance; the replay running a regime
production did not; team strength built from a few scorelines with every club
flagged promoted; assists read from raw xA; bonus from a curve alone; one hour
curve for all positions; and venue normalisation inflating rates by about 4.8%.
FINDINGS, "Every nailed starter was projected as a rotation risk", has each
with its numbers.

### The instrument had to be repaired first

The replay seeded 0.5 of last season into every rate all season. Production
never ran that: it overlaid last season at full weight until three matches and
then used nothing. So the replay now rebuilds the raw payload at each deadline,
builds the previous-season asset production would have shipped (players
registered this season only; including departed players inflated the league's
goal level), and resolves both through `engine/world.js`, the same function
`app.js` calls. `tests/replay-production-regime.test.mjs` pins the equivalence,
and `null-arm` reported +0 on all 45 trajectories in the new regime.

### The candidate

The previous season became a per-player prior for the whole season, and every
parameter below was fitted on a prediction target, held out by season, in the
production regime (`scripts/calibration/*.mjs`), never on planner points:

- start: `pStart = (s + K * mu) / (m + K)`, `K = 0.5 + 0.15m` (no previous
  season: `mu` from price percentile, `K = 0.75 + 0.05m`); the per-bucket optimal
  K rose from 0.5-0.75 in GW1-3 to 2-3 by GW9-19, in line with entry 20;
- bench: inferred substitute appearances shrunk at 40 opportunities toward a
  position by start-probability table;
- 60 minutes given a start and given a substitute appearance, per position;
- every rate carries last season at a weight per stat and position;
- assists: xA times a multiplier conditioned on position and relative xA and xG;
- bonus: 0.7 own carried rate plus 0.3 curve;
- strength: last season's squad xG and xGC by current club, this season's squad
  xG blended in, goals at 160 pseudo-matches;
- the venue factor taken out of the fixture baseline.

### Calibration, which was the objective

Archive, production regime, three seasons (`scripts/calibration-report.mjs`):

| bucket | ever-present pStart, before / after / started | ever-present xP, before / after / scored | best eleven, before / after / scored after | rank correlation, before / after |
| --- | --- | --- | --- | --- |
| GW2-3 | 0.61 / 0.83 / 0.87 | 2.18 / 2.94 / 2.98 | 48.0 / 51.9 / 53.3 | 0.449 / 0.647 |
| GW4-8 | 0.75 / 0.91 / 0.88 | 2.51 / 3.20 / 3.11 | 40.4 / 54.4 / 57.7 | 0.603 / 0.609 |
| GW9-19 | 0.84 / 0.94 / 0.90 | 2.90 / 3.38 / 3.29 | 46.3 / 54.2 / 51.7 | 0.602 / 0.589 |
| GW20-38 | 0.90 / 0.96 / 0.95 | 3.11 / 3.44 / 3.50 | 53.0 / 56.4 / 58.8 | 0.584 / 0.578 |

Start log loss 0.3627 to 0.2454 (GW2-3) and 0.3073 to 0.2920 (GW4-8), slightly
worse later (0.3065 to 0.3093, 0.3312 to 0.3359); appearance log loss better in
every bucket (0.4457 to 0.3413 at GW4-8). Out of sample on 2026/27 GW4:
ever-present pStart 0.73 to 0.88 (started 0.88), xP 2.62 to 3.33 (scored 3.60),
top fifth 3.00 to 4.03 (scored 4.38 and 4.88 for the two populations), bottom
fifth 0.92 to 0.63 (scored 0.30 and 0.71), best eleven 38.4 to 56.3.

`calibration-report.mjs --check` (bands in `scripts/lib/calibration-guard.mjs`):
the candidate passes all 12 gated season buckets, the control breaks 8.

### Points, the guard

| measure | per window (seeds averaged) |
| --- | ---: |
| observations | 15 |
| mean | **+13.8** |
| standard error | 13.7 |
| t | **1.01** |
| wins / losses / ties | 9 / 6 / 0 |
| sign test p | 0.61 |

| season | control | candidate | per window | W-L-T (trajectories) |
| --- | ---: | ---: | ---: | --- |
| 2023-24 | 10520 | 11147 | +41.8 | 14-1-0 |
| 2024-25 | 11953 | 11818 | -9.0 | 6-9-0 |
| 2025-26 | 11079 | 11206 | +8.5 | 7-7-1 |

Control 33,552 across 45 trajectories, candidate 34,171. Captaincy value 1497
to 1562, hits 10 to 12, projection bias -5.42 to -1.07 points a gameweek.

**Both registered conditions hold** (t 1.01 > -2.0; lowest season -9.0 > -15),
so it ships. **The registered mechanism did not show:** the opening windows
(gw1-13) read +24.0 / -33.3 / -16.0, not the largest gains; the gains sit in
gw14-26 (+14.3 / +101.0 / +52.0). Stated plainly because a prediction that
failed is information: the early-window calibration gain is the largest of the
season and it did not convert into early points.

**The control and candidate are separate trees**, because the change replaces
the evidence regime itself: control is a snapshot taken after the
production-regime harness landed and before any model change (engine
7e9c0d436ae1), candidate the repaired tree (d4a577279bb7), each run as a single
arm on identical trajectories and merged by trajectory. The tree after the
readiness guards below and a rounding of one fitted assist coefficient (0.2066
to 0.207), engine 16600db29ea4, was re-run afterwards: points, gross points,
transfers, hits, bench points and captaincy value are identical in all 45
trajectories, and projection bias differs by 0.002.

**What shipped adds two changes after that re-run, and neither can move a
decision.** The projection model version string became `analytic-2`, a label.
And the
first CI run of #558 failed five CPU budgets: with starters no longer pinned at
pAppear 1, the exact lineup search's squad-wide pruning ceiling stopped pruning
and a live-sized horizon-8 plan went from 2.8s to 11.8s of CPU.
`elevenAutosubBound` in `lineup.js` restores the pruning without changing the
answer: it only skips elevens that cannot win, by construction, and the plans
at horizons 3, 5 and 8 are byte-identical with and without it (horizon 8 now
0.84s).

**Found after shipping, closed by entry 30:** the chip bars were not
re-measured. On the live GW5 payload the reporter's plan played a Bench Boost on
a bench that included a suspended player, 9.54 projected against the 8-point bar
with gameweek 9 at 9.52, where the pre-fix engine sold that player and held its
chips.

### Also measured and not adopted

- **A start calibration refitted on the population production applies it to**
  (rows where the player was NOT listed missing in the API-Football
  availability records, since production caps a listed player through
  `chance_of_playing` instead), on the two seasons with an availability file
  (2023-24, 2024-25): better in GW1-3, worse in GW4-19. Not adopted; the
  archive's lack of injury flags remains the largest open calibration gap.
- **The old bench estimator inside the new start model** ranked marginally
  better late in the season and predicted appearances far worse. The late-season
  rank-correlation dip (0.602 to 0.589 at GW9-19) traces to the calibrated bench
  model, and was accepted for the appearance calibration.

### Guards added with it

`readiness.js` blocks `minutes_compressed` and `appearance_inverted` at
`lineup`; both fire on the control's projections at the real 2026/27 GW3, GW4
and GW5 deadlines and on none of the candidate's, and the shipped tree's re-run
made identical decisions in all 45 trajectories, so neither changed a replayed
decision. `tests/xp-calibration-guard.test.mjs` holds
the captured 2026/27 GW3 and GW4 deadlines to the calibration bands.

### What this changes for older entries

Entries 10, 18, 20, 21, 23, 24 and 28 were measured in the seeded regime. Their
verdicts stand as statements about that replay. Entry 10's mechanism ("starters
barely feel the prior") is corrected in place. Entries 18 and 21's "no
production prior-evidence path" is superseded: production now carries the
previous season as a prior all season, by this entry, with the prior weight
measured per stage of the season rather than as one flat weight.

### Re-test if

- 2026-27 completes and qualifies as a fourth production-regime season;
- a source of historical injury flags becomes available (the start calibration
  should then be refitted conditioned on them);
- anything changes `engine/world.js`, the replay's payload rebuild, or the
  previous-season asset.

## 28. Counted substitute appearances: the DATA change entry 24 asked for, REJECT

- **Date:** 2026-09-09
- **Decision: REJECT.** Nothing shipped; `js/engine/minutes.js` and
  `js/engine/backtest.js` are unchanged. This is the THIRD rejection of a fix
  for the same defect, and the first one that was not an estimator.
- **Kind:** minutes-model data correction.
- **Question:** entry 24 closed by asking that any future attempt COUNT
  substitute appearances from the appearance record rather than model them.
  Does counting them win FPL points?
- **Instrument:** 3, paired trajectories, 20 windows / 60 trajectories.
  `null-arm` was run first on the same tree and reported +0 on all 60.
- **Command:** 120 replays in 218.5s. The candidate added a `played` total to
  the replay accumulator (one per row with minutes on it), published it as
  `playedMatches` beside the existing `evidenceMatches`, and had `minutes.js`
  take `subApps = playedMatches - starts` instead of inferring it. The control
  arm ignored the count via a temporary `FPL_NO_COUNTED_APPEARANCES` gate, and
  both the gate and the plumbing were reverted after the run.

**The candidate is not a better guess, it is the answer.** There is no prior, no
shrinkage and no positional table in it: the number of matches a player came off
the bench is the number of matches he played minus the number he started, and
both are in the archive per player per fixture. This is what entry 24 asked for.

**It fixes the defect it was aimed at, comprehensively.** At 2025-26 gameweek
30, `pAppear` pinned at exactly 1.0000 falls from **16.0% of players with
minutes to 3.9%**. Of the 69 players with 15+ starts and ZERO real substitute
appearances, the old inference modelled **31 as certain to appear**; none now.
Salah, 19 starts and 21 appearances in 29 covered matches, moves from 1.0000 to
0.6911.

**And it predicts appearances better, in every season.** Out of sample over
66,614 player-gameweeks, inferred -> counted:

| season | Brier before | Brier after | pinned before | pinned after |
| --- | ---: | ---: | ---: | ---: |
| 2022-23 | 0.1835 | **0.1750** | 14.6% | 8.8% |
| 2023-24 | 0.1898 | **0.1818** | 14.4% | 5.1% |
| 2024-25 | 0.1840 | **0.1728** | 13.1% | 7.8% |
| 2025-26 | 0.1861 | **0.1748** | 14.9% | 7.9% |

Mean appearance bias moves the other way, from about 0.000 to **+0.030**: the
counted model is sharper but slightly optimistic, because the old near-zero bias
was the pin's over-prediction cancelling under-prediction elsewhere rather than
calibration.

**The points, which are what decide:**

| measure | per window (seeds averaged) |
| --- | ---: |
| observations | 20 |
| total delta | **+0** |
| mean | **+0.0** |
| standard deviation | 39.7 |
| standard error | 8.9 |
| t | **0.00** |
| 95% CI | -18.6 to +18.6 |
| wins / losses / ties | 9 / 11 / 0 |
| sign test p | 0.82 |

| season | control | candidate | delta | W-L-T |
| --- | ---: | ---: | ---: | --- |
| 2022-23 | 10630 | 10703 | +73 | 5-8-2 |
| 2023-24 | 10946 | 11322 | **+376** | 10-5-0 |
| 2024-25 | 11789 | 11745 | -44 | 7-8-0 |
| 2025-26 | 10729 | 10325 | **-404** | 5-10-0 |

Control 44094 across 60 trajectories, candidate 44095. **One point.**

**Why this is a rejection and not a wash to be waved through.** t is 0.00 and
the sign test is 0.82, so there is no effect to accept. What there IS, and what
entries 23 and 24 did not have to this degree, is VARIANCE: a per-window
standard deviation of 39.7 against 10.5 for entry 26 on the same instrument, a
+376 season sitting beside a -404 season, and 0 ties in 20 windows where entry
26 had 9. The arms disagree in every single window. That is the churn signature
entry 24 named as a cost, arriving with no gain to pay for it, and this file's
own rule applies without needing the churn harness to confirm it: an aggregate
that hides a single-season collapse is a rejection, and here there is no
aggregate at all.

**A same-squad churn count was started and deliberately abandoned once the
points landed on zero**, so this entry does NOT quote one. The variance above is
evidence of decision movement, not a measurement of it. If this is ever
reopened, measure churn first: it is the cheaper instrument and it would have
answered the question before 218 seconds of replay did.

**This is the calibration trap for the fourth time**, and it is the sharpest
instance yet, because this candidate is not a rival model that might be worse
than it looks. It is the ground truth, it improves Brier in all four seasons, it
halves the pin, and it is worth exactly nothing. Entries 12, 13, 23 and 24
recorded the same shape. The rule holds: prediction metrics decide nothing,
points decide.

**What this closes.** The defect is now understood as well as it is going to be
without a new instrument, and three fixes have failed on points: a positional
shrinkage (entry 23), a bounded empirical-Bayes estimator (entry 24) and the
ground truth itself (this entry). **Do not attempt a fourth fix for the
`subOnRate` pin as a points change.** The remaining harms are real but they are
not point-scoring harms: `autosubValue`, `gkValue` and the minutes-risk term go
identically zero for a pinned eleven, `chips.js`'s `BENCH_WEAK_P_APPEAR` gate
cannot fire for 41% of the owned pool, and the bench-order tie-break degenerates
to ascending player id. If one of those is to be fixed, fix it AT ITS OWN SITE
against its own evidence, and do not route it through `pAppear` again.

## 26. The captaincy model made coherent: four inputs repaired, ACCEPT

- **Date:** 2026-09-09
- **Decision: ACCEPT.** Shipped. A DEFECT REPAIR measured on the deciding
  instrument to confirm it costs nothing, not a points experiment: the case for
  it is that the armband was ranked on inputs that were not comparable between
  players, and three of the four are demonstrably wrong rather than merely
  untuned.
- **Kind:** captaincy-model correction.
- **Instrument:** 3, paired trajectories, 20 windows / 60 trajectories.
  `null-arm` was run first on the same tree and reported +0 on all 60.
- **Command:** the control arm was produced by a TEMPORARY `FPL_LEGACY_CAPTAINCY`
  gate at four call sites (the confidence tier in `minutes.js`, the ceiling
  quantile in `projections.js`, and the confidence penalty and same-club factor
  in `captain.js`), removed before commit rather than left in production code.
  120 replays in 122.3s, tree engine ec65961b9972.

**What was wrong, and how each was established.**

1. **Confidence was not season-aware.** The tiers were cumulative-minute
   thresholds, 900 for high and 270 for medium. Before roughly gameweek 10 they
   sort players by whether their manager substitutes them, not by how much is
   known about them: at gameweek 4 a club has played three matches, so 270 is
   every minute there was, `high` is arithmetically unreachable by anyone, and
   everybody else is `low`. The captaincy penalty then charged 0.30 points for
   that. It also contradicted the rest of the model - Foden at gameweek 4 of
   2026/27 carried `pAppear` 1.000, the highest appearance certainty in the
   eleven, while being charged the largest uncertainty penalty available.
   Replaced by the standard deviation of a Beta posterior on the start rate over
   `evidenceMatches`, normalised by the no-evidence prior sqrt(1/12).
2. **The ceiling was a step function.** `distQuantile` returns an integer, so at
   an upside weight of 0.25 a hair of extra threat was worth either nothing or a
   full 0.25 of captaincy value. Bruno's ceiling of 8 against Foden's 7 was worth
   +0.25 while their real projection gap was 0.24. Replaced by an interpolated
   quantile, clamped to the support.
3. **The same-club vice discount was wrong by a factor of about fifty, and this
   is measured.** Over 153,158 same-club pairs of nailed players in the four
   season archives, P(team mate appears) is 0.8830 and P(team mate appears | the
   other was absent) is 0.8701, a ratio of 0.9854. The different-club control
   over 3,110,050 pairs reads 0.9947, so the effect genuinely attributable to
   sharing a club is **0.9906**. Every season agrees: 0.984 / 0.991 / 0.994 /
   0.977. The shipped constant assumed 0.5. Set to 0.95, which is 0.9906 times
   the 1.77% of team-gameweeks in an otherwise-full round that carry no fixture
   (53 of 3,000, an upper bound since most are scheduled blanks the projection
   has already priced), rounded down to leave room for squad-wide events the
   appearance record books against individuals.
4. **The four tilts were unbounded.** Penalty duty, set-piece duty, fixture and
   confidence spanned 1.4 points between them, enough to overturn a 1.87-point
   projection gap at the 0.75 mean weight, while the module documented them as
   "deliberately small". Their sum now passes through tanh with a bound of 0.375,
   which is half a projected point of authority.

**The result:**

| measure | per window (seeds averaged) |
| --- | ---: |
| observations | 20 |
| mean | +2.6 |
| standard deviation | 10.5 |
| standard error | 2.3 |
| t | 1.13 |
| 95% CI | -2.3 to +7.5 |
| wins / losses / ties | 8 / 3 / 9 |
| sign test p | 0.23 |

| season | control | candidate | delta | W-L-T |
| --- | ---: | ---: | ---: | --- |
| 2022-23 | 10602 | 10630 | +28 | 6-0-9 |
| 2023-24 | 10943 | 10946 | +3 | 6-3-6 |
| 2024-25 | 11714 | 11789 | +75 | 5-1-9 |
| 2025-26 | 10677 | 10729 | +52 | 4-3-8 |

**How to read it, honestly.** t is 1.13 and this file's own standard is that a t
near 2 is suggestive rather than a result, so **this is not a points win and is
not claimed as one**. What it is is a clean absence of harm on the instrument
that has rejected four previous ideas: all four seasons positive, 8 windows won
against 3 lost, and NINE windows at exactly +0.0 because the change frequently
does not alter a decision at all. That last number is the important one. Entry
24 rejected a correction that was also worth nothing in points but reshuffled
the recommendation in 52% to 87% of gameweeks; churn like that is a cost. This
one changes little and improves what it changes.

- **Re-test if:** the risk profile weights move, or the projection's variance
  model changes enough to move ceilings materially.

## 27. subOnRate shrinkage, asked for again and REFUSED on the existing evidence

- **Date:** 2026-09-09
- **Decision: DO NOT SHIP, and no new arm was run.** This is recorded because
  the request to fix it was explicit and reasonable, and the reason for
  declining is evidence rather than preference.
- **SUPERSEDED THE SAME DAY by entry 28**, which ran the arm this entry declined
  to run, in the DATA form entry 24 asked for rather than as another estimator.
  It fixes the defect completely and is worth exactly zero points. Read entry 28
  instead of this one; what survives here is only the account of why an estimator
  was not the thing to try.

`subOnRate = clamp01(inferredSubApps / benchMatches)` has no shrinkage, so one
substitute appearance in one non-start returns exactly 1.0 and `pAppear` becomes
a hard 1.000. That is the defect, it is real, and it is the reason Foden reads
`pAppear` 1.000 at gameweek 4 of 2026/27.

It has been attacked twice on the deciding instrument and rejected both times:

- **Entry 23** shrank it toward a measured per-position prior: +7.9 a window,
  t 0.93, 11W/8L/1T, two of four seasons losing and they are the two most recent.
- **Entry 24** attacked the estimator itself, including a bound that makes a
  phantom impossible and an empirical-Bayes prior measured over 76,475 non-start
  player-matches: **+0.8 a window, t 0.10, 10W/9L/1T, sign test p 1.00** - while
  changing the recommendation in 52% to 87% of gameweeks and moving one to two
  players in and out of the eleven whenever it moved it at all.

Entry 24 closes with an explicit instruction: any future attempt should be a
DATA change, accumulating real appearance counts from `event/<gw>/live`, rather
than another estimator, and must clear the churn bar as well as the points bar.
Shipping a third estimator variant would be re-running a rejected arm against
that instruction.

**It also does not touch the complaint that prompted this round.** `pAppear` is
not a term in the captaincy `value`, so `subOnRate` had no part in ranking either
armband. Where it does reach the armband is the captain's fallback term,
`(1 - pAppear) * viceValue`: a captain pinned at `pAppear` 1.000 is credited
nothing for having a good vice behind him. That is worth fixing, and it is worth
fixing as the data change entry 24 asked for, on evidence, not by a fourth pass
at the estimator.

## 25. Triple captain, valued with vice succession: REJECT because it is INERT

**Decision: REJECT.** Nothing shipped. The correction is mathematically right,
changes the number in 39% of gameweeks, and changes **no decision anywhere**.

- **Kind:** chip-valuation correction.
- **Question:** FPL passes a TRIPLED armband to the vice exactly as it passes a
  doubled one, so the chip's marginal value is one more copy of
  `xPointsCaptaincy` (the captain when he plays, the vice when he does not) and
  not the captain's raw xP. Does valuing it correctly win points?
- **Candidate:** `evaluateTripleCaptain`'s `valueNow` and `scoreCandidate`'s
  `chipBonus` for `3xc` both read `xPointsCaptaincy` instead of `captainExtra`.
  Nothing else touched. Env-gated on `FPL_3XC_VICE`.
- **Full write-up:** this entry; the arithmetic is in FINDINGS.

**THE INSTRUMENT COULD NOT HAVE MEASURED THIS, AND THAT IS THE FIRST FINDING.**
`INSTRUMENTS.paired` (rank 3, the decider) and `INSTRUMENTS.windows` (rank 2)
BOTH set `chips: false`, so the rules catalogue has no chips and no chip
decision exists to change. Only `seasons` (rank 1, the one the Methodology
section calls "nearly useless on its own") runs chips on. A chip experiment run
on the default instrument would have reported a clean, meaningless zero. Both
runs below therefore override the chip flag, and any future chip experiment
must do the same.

| instrument | cells | observations | total delta | W-L-T | sign test |
| --- | ---: | ---: | ---: | ---: | ---: |
| full seasons, chips on, 3 seeds | 24 | 4 windows / 12 traj | **+0** | 0-0-4 | 1.00 |
| paired windows, `chips: true` | 120 | 20 windows / 60 traj | **+0** | 0-0-20 | 1.00 |

Control 26,796 vs candidate 26,796 (seasons); 45,155 vs 45,155 (windows). Every
season, every window and every one of the 72 trajectories is bit-identical.
t = 0.00, p = 1.00, CI +0.0 to +0.0.

**Why it is exactly zero, and this is the useful part.** The correction is real:
across 129 gameweeks where the chip was available, `valueNow` differs in **50
(38.8%)**, by **+0.16 points on average** with a largest single-gameweek uplift
of **1.78**. But `evaluateTripleCaptain` recommends the chip on
`valueNow - bestValue >= TRIPLE_CAPTAIN_MARGIN`, and that margin is **2.5**. The
correction is an order of magnitude smaller than the bar it would have to cross,
so the recommendation flips in **0 of 129** gameweeks and the recommended chip
changes in **0 of 129**.

`planner.js chipCandidates()` then refuses to score any chip its own evaluator
did not recommend ("A chip is only offered when its own evaluator recommended
it"), so the corrected `chipBonus` never reaches a chip candidate that gets
played either. The two gates in series make the change provably inert.

**What this does NOT mean.** It is not evidence the shipped valuation is right;
it is evidence that the 2.5 margin swamps the difference. Two things could make
it bite, and both are separate questions:

- a captain with real absence risk. The uplift is `(1 - pAppear_captain) *
  xP_vice * correlation`, which is zero while `pAppear` is pinned at 1 (see
  entries 23 and 24) and 0.16 on replay evidence where it is not. A model that
  fixed the pin would roughly double the population of gameweeks where the term
  is non-zero.
- `TRIPLE_CAPTAIN_MARGIN` itself. It was set to compensate for the future side
  being "a max over many weeks and therefore optimistic already", and the now
  side has just become less pessimistic, so strictly the margin is now slightly
  too big. Re-deriving it is a separate experiment and must not be swept.

**Asymmetry noted, deliberately not changed.** The now side is the CHOSEN
captain's expectation; the future side is `max over the whole squad` of
`estimateXp`, with no captain choice and no vice term at all. Correcting only
the now side makes the comparison more favourable to playing the chip now.
That bias did not matter here because nothing crossed the bar, but a future arm
that moves the margin must fix both sides together or it will over-fire.

## 24. The sub-on ESTIMATOR: phantom bench minutes proven, every fix REJECT

**Decision: REJECT, all arms.** Nothing shipped; the engine is unchanged.
Entry 23 damped the symptom and lost; this entry attacks the estimator itself
and loses too, but it settles what the defect IS and what it is worth.

**The defect, proven against the archives.** `benchMinutes = minutes - starts *
prior.starterMinutes` subtracts a LEAGUE-AVERAGE starter-minutes constant, so
for any player who plays more than average per start it manufactures "bench
minutes" out of the excess. Bruno Fernandes in 2025-26: 35 starts, 3065
minutes, **zero substitute appearances all season**; the model computes 193
bench minutes (= 35 x (87.6 - 82.1)), infers 3.00 sub appearances, and returns
`subOnRate` 1.0000 against a truth of 0.0000.

Over the four archives, players with 30+ starts:

| quantity | truth | model | ratio |
| --- | ---: | ---: | ---: |
| substitute appearances | 555 | 1227.8 | **2.21x** |
| substitute minutes | 13,829 | 68,532 | **4.96x** |

`subOnRate` saturates at exactly 1 for 259 of 376 nailed player-seasons, and
**110 of those made no substitute appearance at all**.

**The archives can answer this directly and the live payload cannot.**
`merged_gw.csv` carries `starts` and `minutes` per player per fixture, so
started / appeared / came-on / unused-sub / club-match are all directly
observed. `bootstrap-static` carries season aggregates only, with no appearance
count, and the shipped opening baseline is a captured bootstrap so it inherits
the same gap. An appearance count could be accumulated in production from
`event/<gw>/live`, which the app already fetches - but not for the opening
weeks, which is exactly where the pin bites hardest.

**Arms.** B oracle (observed sub rate; replay-only, not shippable, kept as a
ceiling). C sound bound: only minutes a start cannot explain (`M - 90*S`), which
makes a phantom impossible, shrunk to a positional prior. D the same bound
shrunk toward a prior measured as position x the player's own start rate,
over 76,475 non-start player-matches and stable under leave-one-season-out
(position sets the level, GKP 0.0048 / DEF 0.1143 / MID 0.2048 / FWD 0.2327;
start rate sets the shape, 0.0505 at start-rate under 0.1 rising to 0.33-0.41).

**Arm D on the deciding instrument:** mean **+0.8** a window, se 8.0,
**t 0.10**, CI -16.0 to +17.5, **10W/9L/1T**, **sign test p 1.00**. Per season
+502 / -260 / -4 / -192.

**Calibration, out of sample, 83,238 player-gameweeks** (control -> S -> C -> D):
overall bias +0.0260 -> +0.0126 -> -0.0348 -> -0.0205; Brier 0.1434 -> 0.1400
-> 0.1421 -> 0.1398. Every arm deletes the saturation. None is clearly better
calibrated than entry 23's simple shrinkage, and none wins points.

**THE FINDING THAT MATTERS, and it refutes entry 23's own guess.** Entry 23
supposed this was a level correction that cancels out of every ranking. It is
not. Measured as a counterfactual on the SAME squad (the control plays the
season; each candidate re-plans the control's own squad state, so there is no
cascade), arm D changes:

| season | XI | captain | vice | bench | transfer | chip | ANY plan | XI players moved |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2023-24 | 47.4% | 18.4% | 26.3% | 60.5% | 39.5% | 5.3% | **57.9%** | 1.28 |
| 2024-25 | 71.1% | 28.9% | 34.2% | 60.5% | 65.8% | 7.9% | **86.8%** | 1.85 |
| 2025-26 | 44.7% | 5.3% | 13.2% | 55.3% | 39.5% | 5.3% | **52.6%** | 1.47 |

So the correction reshuffles the recommendation in half to seven-eighths of all
gameweeks, moves one to two players in and out of the eleven when it moves the
eleven at all, and is worth **zero points**. The decisions it changes are
near-indifferent in true value: the model cannot tell which side is better, and
churning a manager's XI and transfer every other week for no measurable gain is
a cost, not a neutral.

**The season split is 2022-23, not "recent seasons are worse."** Both entry 23
and arm D gain about +500 in 2022-23 (10-2-3 and 11-1-3) while the other three
seasons are noise that flips sign between two near-identical candidates
(2023-24: +296 under entry 23, -260 under arm D). The football is stable: true
sub-on rate for nailed players is 0.415 / 0.347 / 0.369 / 0.371 and the
measured starter-minutes prior is 82-84 in every season. The 2022-23 gain sits
in the windows spanning the World Cup break and its unlimited-transfer
gameweek, and the one window entirely inside the reconstructed-starts block
(gw1-13) reads **exactly +0.0** in both arms. That is trajectory forking, which
the Methodology section already names as the reason a single replay decides
nothing.

**A side experiment, VOID, and its failure is the result.** `minutesRiskWeight`
looked like a double charge: the objective is `sum(score) + autosubValue`,
`xPoints` already contains the zero for a non-appearance and `autosubValue`
already prices the recovery and the slot it consumes, which is what
`lineup.js` says the term is FOR. Setting it to zero did not measure: 3 of 120
cells failed with `vice_missing`, because without it the optimizer fields an
eleven where nobody clears `MIN_VICE_PAPPEAR` (0.35) and validation refuses the
plan. The term is load-bearing, not redundant. Do not remove it.

**What stays open.** The estimator is provably wrong and provably worth nothing
in points. The remaining harms are calibration and reporting, not ranking: the
pin makes `chips.js`'s `BENCH_WEAK_P_APPEAR` gate (0.5) unable to fire for 41%
of the owned pool, and it hides the headline-xP semantics described in FINDINGS.
Any future attempt should be a DATA change (accumulate appearances from
`event/<gw>/live`) rather than another estimator, and must clear the churn bar
above as well as the points bar.

## 23. Sub-on rate shrinkage: REJECT, and the defect it aimed at is still open

**Decision: REJECT.** Nothing shipped; `js/engine/minutes.js` is unchanged.

- **Kind:** minutes-model correction.
- **Question:** does shrinking `subOnRate` toward a measured per-position prior
  win FPL points?
- **Instrument:** 3, paired trajectories, 20 windows / 60 trajectories.
- **Command:** `node apps/fpl-planner/scripts/experiment.mjs --config
  apps/fpl-planner/experiments/configs/subon-shrinkage.mjs`, tree engine
  50514c8f8267 / git 863c985, data 53e66c698d74, 120 replays in 343.5s.
  `null-arm` was run first on the same tree and reported +0 on all 60.
- **Full write-up:** `experiments/subon-rate-shrinkage.md`.

**The defect is real and is NOT closed by this rejection.** `subOnRate` is the
only rate in `minutes.js` with no shrinkage, and its numerator is a residual
against a league-average starter-minutes constant, so it saturates at exactly 1
for good starters and `pAppear` becomes a hard 1.0000. On the live 2026/27
payload at GW3 that is 66 of 505 playable players and 41% of the pool owned by
5% of managers or more; without the shipped baseline it is still 29 of 505.
`pStart`, which IS shrunk, is pinned for nobody. Measured truth over 283
nailed player-seasons: P(appear) 0.9323, P(appear | did not start) 0.3632.

A whole eleven at `pAppear` 1 makes `autosubValue`, `gkValue` and the
minutes-risk term identically zero, which is how the bench-order tie-break
came to decide a recommendation by ascending player id (see FINDINGS,
2026-09-03).

**The result:**

| measure | per window (seeds averaged) |
| --- | ---: |
| observations | 20 |
| mean | +7.9 |
| standard error | 8.5 |
| t | 0.93 |
| 95% CI | -9.8 to +25.6 |
| wins / losses / ties | 11 / 8 / 1 |
| sign test p | 0.65 |

| season | control | candidate | delta | W-L-T |
| --- | ---: | ---: | ---: | --- |
| 2022-23 | 10606 | 11122 | +516 | 10-2-3 |
| 2023-24 | 10943 | 11239 | +296 | 11-4-0 |
| 2024-25 | 11788 | 11723 | -65 | 6-9-0 |
| 2025-26 | 10677 | 10403 | -274 | 6-9-0 |

Two of four seasons lose and they are the two most recent; t is 0.93 against
this file's own "a t near 2 is suggestive, not a result"; the sign test is 0.65.
The priors were measured on three of the four evaluated seasons, so the +473
aggregate is if anything optimistic.

**And it is the calibration trap for the third time.** Out of sample over
83,238 player-gameweeks on the replay's leakage-guarded path, overall
appearance bias halves (+0.0260 to +0.0126), Brier improves (0.1434 to 0.1400),
the pinned bin (9.49% of rows, predicted 1.0000 against an observed 0.8531)
disappears, nailed-player bias goes +0.0632 to +0.0103, every season improves
and no new floor or ceiling appears. The points still say nothing. Entries 12
and 13 recorded this shape; this is another instance, and the Methodology rule
holds: prediction metrics do not decide, points decide.

**Do not re-run this arm as-is.** The likely mechanism is that it is a LEVEL
correction, and entry 12's order test says a level correction cancels out of
every ranking. Diagnose first: measure how often the candidate changes the
eleven, the armband or the transfer rather than the numbers. On team 3855835 at
GW3 it changed neither the eleven nor either armband, only the bench order and
`autosubValue`. If the decision-change rate is low, no variant of this
shrinkage will read differently on this instrument, and the estimator itself
(the contaminated `benchMinutes` residual) is the thing to fix instead.

## 22. The season baseline carries its rate numerators, not only its denominators

- **Date:** 2026-08-22
- **Decision: ACCEPT.** Shipped. Not a points experiment: a defect repair whose
  before and after are measured on the live payload rather than on the replay,
  because the state it fixes exists only in the opening fortnight of a season
  and the replay never enters it.

### The defect

`snapshotFrom` kept `{starts, minutes}` per player. Those are the DIVISORS of
every rate the projection computes. FPL clears the DIVIDENDS in the same wipe
(`expected_goals`, `expected_assists`, `expected_goals_conceded`, `bps`,
`saves`, goals, assists, clean sheets, the defensive-contribution parts), so a
restored baseline had `underlyingRates` dividing one match of attacking output
by a full season of minutes, while the clean-sheet term kept a strength model
fed the same way.

Measured on the production payload of 2026-08-22 20:30 UTC (GW1 current, six of
ten fixtures at provisional full time), 320-player pool, pre-season snapshot
applied:

| | best GKP | best DEF | best MID | best FWD | formation | captain | move |
| --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| before | 5.2 | 5.1 | 2.7 | 1.9 | 5-4-1 | Virgil (DEF) | Gabriel -> Virgil |
| after | 3.6 | 4.6 | 6.5 | 5.1 | 3-5-2 | B.Fernandes (MID) | roll |

Readiness read `transfers` and confidence HIGH in the before column: the best
eleven was 46-49, a legitimate football score, and the pool kept a spread, so
every shape check passed. That is the durable lesson - an aggregate total
cannot detect a pool whose POSITIONS have inverted.

### The change

1. Snapshot version 2 carries every numerator whose denominator it restores
   (`RATE_FIELDS`, rounded to two decimals; the 2026 pool costs about 90 KB).
2. `normalizePlayer` blends: evidence totals become `baseline + this season`
   and the denominators become `baseline season + this club's matches played`,
   so both fade at one pace until `baselineIsSuperseded` retires the snapshot.
3. Every per-90 division reads its denominator through `rateMinutesOf`
   (`projections.underlyingRates`, `positionRatePriors`, `bonusModel`,
   `strength.aggregateSquadXg`), which for a version 1 snapshot is THIS
   season's minutes alone: a cleared numerator is never divided by a restored
   denominator, and the shrinkage layer resolves those rates to position priors.
4. `readiness` gains two structural refusals: `projection_inverted` (best FWD
   AND best MID below best DEF on a real-sized pool, ceiling `display`) and
   `baseline_rates_missing` (a minutes-only snapshot in force, ceiling
   `lineup`).

### What it does NOT claim

No replay was re-run and no season-points number moves: the archive seeds its
own totals and never passes through a wiped payload, so the instrument is blind
to this state by construction. The blend rule (`baseline + current` over
`baseline matches + current matches`) is the same arithmetic the replay already
uses for its prior-season seed, at weight 1.0, which entries 18 and 20-21 show
is not the weight the replay prefers; if a production prior-evidence weight is
ever built, this blend is the place it lands, and it must be measured on the
instrument then. Until then the baseline is evidence-of-last-resort that
retires after three matches per club, not a tuned prior.

### Re-test if

The snapshot ever grows a third version, or FPL changes which fields it clears
at a rollover. The fixture `tests/fixtures/gw1-2026/live-2026-08-22.json` is the
sanitized production payload this entry was measured on.

## Matched transfer timing: REJECT for production

On 2026-12-11 the timing challenger tested holding, moving a leading transfer
package immediately or moving it at a later deadline. It evaluated each route
with the same follow-up moves, end week and score terms. The continuation came
from the existing planner once. The challenger protected the immediate chip
and hit decisions, refused reversals that added hit cost and counted remaining
free transfers once at the end of each route. Entry 44 instead reranked on a
fresh next-week search. That search changed the reward for waiting and shifted
the hit threshold in practice.

Both arms used the production evidence regime, past matches for projection
inputs, the fixture announcement lead model, and the same initial squads and
seeds within each pair. The deciding experiment used 15 overlapping windows,
three seeds per window, the Balanced profile and chips off. The historical
rows lack archived daily price signals. Price timing was verified separately
on generated cases and a private deadline snapshot. The narrow sensitivity
run kept the same candidate package and deferred it by exactly one week
only when it improved immediate lineup points, used no more hits and ended
with at least as many free transfers. It used seed 1 across the same windows.

| Metric | Production, three seeds | Timing, three seeds | Production, seed 1 | Same transfer only, seed 1 |
|---|---:|---:|---:|---:|
| Realized net points | 34,425 | 34,341 | 11,498 | 11,419 |
| Realized gross points | 34,461 | 34,357 | 11,506 | 11,423 |
| Sum of selected legacy objectives | 117,565.72 | 117,559.41 | 39,194.90 | 39,158.33 |
| Transfers | 530 | 522 | 177 | 174 |
| Hits | 9 | 4 | 2 | 1 |
| Deadlines with more free transfers next GW | 78 | 136 | 24 | 43 |
| Timing checks / reversals | 0 / 0 | 427 / 60 | 0 / 0 | 143 / 19 |
| Sum of matched objective gains on reversals | 0 | 27.44 | 0 | 11.03 |
| Sum of replay cell wall times, seconds | 2,987.8 | 2,991.9 | 861.5 | 962.4 |

Window deltas below are challenger minus control, with seeds averaged for the
three-seed run.

| Window | 2023–24 timing | 2024–25 timing | 2025–26 timing | 2023–24 same transfer | 2024–25 same transfer | 2025–26 same transfer |
|---|---:|---:|---:|---:|---:|---:|
| GW1–13 | 0.0 | −7.0 | +17.0 | 0 | 0 | +33 |
| GW7–19 | +20.0 | +20.3 | −5.0 | +20 | +8 | −5 |
| GW14–26 | −0.7 | −12.0 | −19.3 | +21 | −12 | −58 |
| GW20–32 | +3.7 | −21.0 | +3.0 | −10 | −23 | −1 |
| GW27–38 | −23.0 | −4.0 | 0.0 | −52 | 0 | 0 |

The main challenger won five windows, lost eight and tied two, at
−1.9 points per window (paired t = −0.53). The narrow challenger won four,
lost seven and tied four, at −5.3 per window (t = −0.83). Control totals in the
narrow run were identical to the seed-1 subset of the main run. Wall times
include contention from concurrent suites. The timing scorer added no second
transfer search for the speculative route. On a private deadline snapshot,
four alternating measurements per arm gave median CPU times of about 5.03 s
for control and 4.49 s with timing. These timings are descriptive.

**Decision: REJECT both ranking changes.** The improvement required by the
pre-registered gate did not materialize. Preserving an incumbent hit protected
the immediate comparison but still shifted hit frequency over complete
trajectories. The fixed continuation answers a useful what-if question. A
future deadline reruns the planner on new information, so it can take a
different move. In the 2025–26 GW14–26 seed-1 trace, the first reversal was
a roll instead of a free pair in GW16. The challenger bought neither of
the pair in GW17 and bought only one in GW18. It lost 16 realized points
in GW16 and 25 in GW17, accounting for 41 of the 58 points lost in that
trajectory. A better projected fixed path consequently need not improve
realized points. A replay that observes the intended move being executed, lost,
or displaced at the next deadline would distinguish these cases before a new
ranking rule is evaluated. Chips-on and other risk profiles remain additional
evaluation dimensions for any candidate to ship.

Reproduce the broad comparison with
`node apps/fpl-planner/scripts/experiment.mjs --config apps/fpl-planner/experiments/configs/transfer-timing.mjs`.

## Strict transfer timing on deadline-bounded evidence: REJECT for rollout

### Evidence audit

The old archive reader used a later first price for 526 players over 7,917
player-deadlines across the three replayed seasons. Some players could already
have been registered. The defect is the use of a future price without an
observed registration. It also used the final recorded club in 753
player-deadlines with a different observed club. The correction carries only
the first row at a deadline or the last known row, excludes players with no
observation and restricts the opening asset to the observed opening pool.
All three calendars recover 380 original fixture ids. No earlier-gameweek
fixture kicked off at or after the following simulated deadline in these
seasons. The conservative calendar reveals a moved fixture in the actual
gameweek, assumes its original round until an observable postponement, and
leaves unverifiable future fixtures undated. The three-week lead remains
an explicit sensitivity arm. Exact announcement and registration timestamps,
daily price forecasts and live team news remain unavailable.

### Controlled decision experiment

This is development evidence. Every season had already featured in previous
timing experiments. The non-overlapping windows were GW1–13, GW14–26 and
GW27–38. Mid-season windows redraft at the start. Full seasons below carry
squad, money, chip history and free transfers across all 38 deadlines. Neither
instrument substitutes for previously unobserved manager histories.

| Arm | Net | Gross | Transfers | Hits | Deadlines adding FTs | Reversals | W–L–T vs control |
|---|---:|---:|---:|---:|---:|---:|---:|
| Production policy, conservative calendar | 6843 | 6847 | 103 | 1 | 17 | 0 | — |
| Broad | 6809 | 6813 | 101 | 1 | 26 | 8 | 2–3–4 |
| Broad without terminal FT value | 6809 | 6813 | 101 | 1 | 26 | 8 | 2–3–4 |
| Broad with incumbent package only | 6809 | 6813 | 101 | 1 | 26 | 8 | 2–3–4 |
| Broad with no projected continuation | 6863 | 6867 | 97 | 1 | 30 | 21 | 4–4–1 |
| Strict matched state | 6809 | 6813 | 101 | 1 | 25 | 7 | 2–3–4 |
| Production policy, three-week calendar lead | 6937 | 6949 | 107 | 3 | 13 | 0 | 5–2–2 |

Three-week sensitivity is neither a planner improvement nor a measured
historical announcement policy. Its +94 points is larger than the tested
timing effects. The +20 no-continuation result includes +79 in one season
and −59 elsewhere. The intermediate overlapping panel, before restricting
the opening asset, read production 11,371, broad 11,360, strict 11,352, and
the three-week control 11,507. Those results are retained as an intermediate
audit witness. Use the complete deadline-roster correction for comparisons.

Strict requires a better current lineup score, equal final membership and
free transfers, equivalent hit costs each week, and at least as much bank
at the end. It tests snapshot prices, the combined strong forecasts, and
an adverse subset that withholds offsetting favorable predictions. The
matched paths contain no chip moves, and the incumbent chip decision remains
in place. A terminal FT has zero value if the horizon reaches the last
deadline. In the historical corpus the price forecast arms collapse because
there are no archived forecasts. Generated tests check their separate logic.

### Full-season chips-on development checks

| Profile | 2023–24 | 2024–25 | 2025–26 | Net control → strict | Hits | Chip uses |
|---|---:|---:|---:|---:|---:|---:|
| Balanced | −25 | +156 | +7 | 6906 → 7044 | 2 → 2 | 14 → 14 |
| Aggressive | −29 | −8 | +76 | 6983 → 7022 | 6 → 7 | 13 → 14 |
| Conservative | 0 | −45 | 0 | 6941 → 6896 | 0 → 0 | 13 → 15 |

Balanced loses 18 points when the largest positive season is left out.
Aggressive loses 37 without its positive season, and conservative declines
overall. The signs vary across profiles and seasons. Nine disjoint windows
are three season clusters, and the full-season profile comparisons reuse
the same three seasons. Neither pool supplies independent validation.

### Paired intervention diagnostic

Of 84 ordinary decisions screened in 12 development windows, 14 met strict
criteria with the incumbent continuation and 17 met them without it. The
diagnostic forked the first eligible decision in each of ten windows. A and
D are the same production policy. B commits at the next deadline if legal,
affordable and hit-free, while letting normal replanning stand when it already
executes the package. C replans without a commitment. All branches replan
normally after the execution deadline.

| Arm | Net tail points | Gross tail points | Transfers | Hits | Chips |
|---|---:|---:|---:|---:|---:|
| A/D immediate | 4321 | 4325 | 63 | 1 | 1 |
| B delay and commit | 4309 | 4309 | 67 | 0 | 2 |
| C delay and replan | 4304 | 4304 | 67 | 0 | 2 |

C executed the package on the specified deadline eight times and displaced
it twice. No sampled package became infeasible. Eight quotes changed between
the two deadlines. C gained 12 realized points on the roll weeks versus a
projected 5.10, then lost 29 across the remaining tails. B matched C when C
already made the package. The two displacements swung points in opposite
directions, leaving C five behind B. Neither full package was executed later
in its replay window. Across those cases the four focal-player forecasts
changed by at most 0.117 xP and their availability classifications held.
Displacement did not require substantial new news about the focal player. The remaining 12-point gap between B
and A includes different squads, later actions and chip use, even though B
executed the intended package. Replanning alone does not explain the result.
The old immediate FT-credit comparison agreed with none of the 14 screened
strict reversals. That proxy counts a transfer before the path spends it.
Removing terminal value from the broad matched scorer was the cleaner
isolated experiment, and produced identical scores and reversal counts
across all nine windows.

**Decision: REJECT all tested overrides for rollout.** The calendar and
registration corrections improve the instrument. The diagnosed delay paths
do not show a reliable improvement in realized decisions. Retain the
experiments behind explicit options. An independent release panel needs
unexposed as-of evidence, positive paired net points at the season level,
no material risk-profile or season decline, and the existing runtime and hit
guards. No such panel is currently available. The conditional comparison
can describe a useful choice in an individual deadline. It is not a
calibrated prediction of the manager's next decision.

Commands are recorded in `experiments/configs/transfer-timing-components.mjs`,
`experiments/configs/transfer-timing-seasons.mjs` and
`scripts/timing-diagnostic.mjs`.

The [preservation and validation notes](transfer-timing/README.md) contain the
offline reproduction steps, per-cell results, and frozen prospective protocol.
