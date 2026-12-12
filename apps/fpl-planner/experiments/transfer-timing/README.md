# Transfer timing research archive

Production keeps its existing optimizer and explanation. The timing scorer
lives under `scripts/lib`, outside the live planner's module graph. The rejected
planner integration, forced replay continuation and prototype card are stored
in [offline.patch](offline.patch). They require an explicit patch applied in
a disposable checkout. The replay refuses timing options when that integration
is absent. The card has no production setting or activation path.

[results.tsv](results.tsv) contains the archived per-cell results from both
rounds, including the null comparison. Columns describe seasons, windows,
seeds, arms, scores, transfer and chip counts, and workload. The table carries
only numeric metrics and experiment metadata. The engine and data fingerprints
identify the original runs. Different versions of the evidence are separate
experiments even when their arm names coincide. See the [registry](../registry.md)
for results and limitations.

Barnes → Groß in GW15 is a qualitative witness. Holding the outgoing player
for the current XI and completing the same swap a week later improved the
matched projection while preserving the intended follow-ups. The original
manager input and squad-level figures are private. The generated cases in
`tests/transfer-timing.test.mjs` preserve the shape of the example independently.
The witness demonstrates a projected opportunity within that scenario.
Historical realized points and independent validation determine release.

## Reproduce the final development comparisons

Use a clean, disposable checkout of this branch with the repository's Node
version. Fetch the public historical archive into its ignored data directory
and verify its fingerprint against the table. The upstream archive can change.
A different fingerprint is a new data run.

```sh
node apps/fpl-planner/scripts/fetch-history.mjs 2022-23 2023-24 2024-25 2025-26
git apply --unidiff-zero apps/fpl-planner/experiments/transfer-timing/offline.patch
node apps/fpl-planner/scripts/experiment.mjs --config apps/fpl-planner/experiments/configs/transfer-timing-components.mjs --seeds 1
node apps/fpl-planner/scripts/experiment.mjs --config apps/fpl-planner/experiments/configs/transfer-timing-seasons.mjs --seeds 1
node apps/fpl-planner/scripts/timing-diagnostic.mjs 2023-24 balanced off
node apps/fpl-planner/scripts/timing-diagnostic.mjs 2024-25 aggressive on
node apps/fpl-planner/scripts/timing-diagnostic.mjs 2025-26 conservative on
node apps/fpl-planner/scripts/timing-diagnostic.mjs 2025-26 balanced off
```

Set `FPL_AVAILABILITY=0` for the original team-news coverage. Earlier results
remain archival comparisons under the evidence and policy described in the
registry. In particular, running the early configs against the current replay
does not recreate their old evidence regimes. Wall times depend on hardware
and concurrent load. Keep raw inputs and detailed squad traces outside any
publication. Apply the patch only for local research.

## Frozen prospective protocol

- **Control and challenger.** Freeze the clean planner at the preservation
  revision as control. The challenger is the strict policy in the archived
  patch and scorer, with the same model, profile, horizon, chip rules and
  production candidate generator. It tests the incumbent package one week
  later with the same continuation, equal terminal squad and FTs, equal
  weekly hit cost, better current lineup, and no terminal cash loss under
  snapshot, combined forecast and adverse forecast scenarios. The challenger
  replans normally at the next deadline. A forced commitment remains a
  mechanism diagnostic.
- **As-of evidence and eligibility.** Require timestamped pre-deadline player
  pool, prices, registrations, positions, club membership, fixtures and
  announcement state, flags and news available at the time, rules and chips,
  plus the starting squad's purchase prices, bank, allowance and chip ledger.
  Record whether a contemporaneous daily price forecast exists. Analyze
  missing forecasts as a declared separate stratum. If prices, roster,
  fixtures, state or observation timestamps cannot establish an as-of
  decision, exclude the paired deadline or window and record why. Freeze the
  input manifest, dates, roster selection, model and missing-data rules
  before observing results. Access to a manager input grants no publication
  permission.
- **Pairing and reporting.** Start both arms from identical conditions and
  seeds, carry each arm's actual subsequent state, and score only after the
  outcomes become available. Primary outcome is paired realized net points.
  Report gross points, transfers, hits and deductions, FTs carried and used,
  chip use, timing reversals and executed delays. Report all risk profiles,
  chips on and off, season and deadline splits, worst trajectories, and
  production-sized median and p95 CPU and elapsed time. Benchmark both arms
  on the same host and workload.
- **Dependence.** Average repeated seeds within each pair. Aggregate pairs
  within season blocks and report a season-clustered interval and leave-one-season-out
  results. Shared deadlines, overlapping windows and repeated profiles do
  not add independent observations. Require at least five previously unexposed
  complete season blocks before using the interval as a rollout gate. Data
  inspected during either development round cannot enter this panel.
- **Acceptance.** Require a positive lower bound on the one-sided 95% interval
  for paired realized net points. No risk-profile/chip stratum may lose more
  than four net points on average per complete trajectory, or add more than
  one charged hit on average. Four points is one hit under the current rules.
  Require the existing production CPU budgets to pass and p95 CPU to stay
  within 10% of the paired control. Investigate major tail losses and verify
  explanation accuracy and privacy checks before recommending rollout.
- **Keep disabled** if the independent panel is unavailable, inputs fail the
  as-of checks, any release gate fails, or material losses remain unexplained.
  Do not tune against the held-out panel. A changed scoring or eligibility
  rule requires a new frozen policy and unexposed evidence.

No available historical panel meets this prospective protocol.
