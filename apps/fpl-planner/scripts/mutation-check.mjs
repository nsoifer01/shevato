#!/usr/bin/env node
// A small, curated, dependency-free mutation check for the FPL Planner: it
// tests the TESTS.
//
// WHY THIS EXISTS (2026-10-16). Several defects escaped past a green suite
// because the test that was meant to catch them could not fail:
//   - a brute-force optimality test filtered candidates on `rules.maxPerClub`,
//     a field that does not exist, so the club limit never applied and the
//     "reference" optimum was an illegal squad (real-deadline-gw7.test.mjs);
//   - a test that skipped on every run, so it reported nothing for weeks;
//   - e2e fixtures in states FPL cannot produce, so the assertions about them
//     held for a world that never happens;
//   - evidence that could not have disproved the claim it was quoted for.
// A passing test proves something only if it would FAIL when the rule it names
// is broken. This script breaks each rule on purpose (one "mutant" at a time),
// runs the tests that claim to guard it, and expects them to go red. A mutant
// the tests do not notice ("SURVIVED") is a rule nobody is actually checking.
//
// WHY CURATED, NOT GENERATED. Stryker and friends need npm dependencies, which
// this repo does not take (root CLAUDE.md: code runs unchanged under plain
// `node --test`), and a generated mutant set on a 5,000-line engine is hours of
// noise. Each entry below is a rule that was either broken in production or
// claimed by a test that turned out to be inert, so every survivor is worth a
// human's attention.
//
// WHY EXACT STRINGS. Every mutant is an exact `find` -> `replace` text edit,
// and the `find` must occur EXACTLY ONCE in its file. If a refactor moves or
// rewrites the code, the checker fails loudly ("find occurs 0 times") instead
// of silently mutating nothing and reporting a kill that never happened.
// tests/mutation-check.test.mjs checks the same thing on every `npm test`, so
// a refactor breaks CI on its own pull request, not on the weekly run.
//
// WHY A BASELINE. A mutant counts as KILLED when its tests fail. If those tests
// already fail on the unmutated code (an environment problem, a missing file in
// the working copy, someone's in-flight work), every mutant would read KILLED
// and the report would be worthless. So the mapped test files run first on the
// pristine copy, and nothing else runs unless that baseline is green. Each
// mutated file is also parsed (`node --check`) so a replacement that is simply
// a syntax error is reported as INVALID rather than counted as a kill.
//
// NEVER THE REAL TREE. Everything happens in a working copy under
// os.tmpdir(): one pristine copy is made from the repo, then one clone per
// worker, and each worker applies a mutant, runs its tests, and restores the
// file before taking the next. The repo is only ever read.
//
// Usage:
//   node apps/fpl-planner/scripts/mutation-check.mjs            run every mutant
//   node apps/fpl-planner/scripts/mutation-check.mjs --list     print the table
//   node apps/fpl-planner/scripts/mutation-check.mjs --only a,b run these ids
//   node apps/fpl-planner/scripts/mutation-check.mjs --shard 1/3 run one third
// Exit 1 when any mutant survives, is invalid, or cannot be applied, or when
// the baseline is red.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const APP = 'apps/fpl-planner';
const ENGINE = `${APP}/js/engine`;
const T = (name) => `${APP}/tests/${name}.test.mjs`;
const NT = (name) => `netlify/functions/tests/${name}.test.mjs`;

// What the working copy needs. The app without its local data cache (.data/ is
// tens of megabytes of fetched FPL payloads no unit test reads) and the
// Netlify functions the proxy tests import, plus the root package.json so a
// stray `.js` outside a typed package resolves the same way as in the repo.
// netlify/functions/node_modules is LINKED, not copied: it is 30+ MB and the
// mutants never touch it.
export const COPY_PATHS = [
  { path: 'package.json' },
  { path: APP, skip: ['.data', 'node_modules'] },
  { path: 'netlify/functions', skip: ['node_modules'], link: ['node_modules'] },
];

// The curated table. Each mutant: a stable id, the file, the exact text to
// find (once), its replacement, the SMALLEST set of existing test files that
// should kill it (they run in a fresh `node --test` per mutant, so a slow file
// costs its full runtime every time it is mapped), and the rule it guards.
export const MUTANTS = [
  {
    id: 'cache-budget-off',
    file: `${APP}/js/data/api.js`,
    find: 'while (used + size > PERSIST_BUDGET_CHARS) {',
    replace: 'while (false) {',
    tests: [T('api-storage-budget')],
    guards: 'The persisted cache stays inside PERSIST_BUDGET_CHARS, dropping its own oldest copies BEFORE a write, so a finished gameweek\'s live data cannot accumulate until the shared origin is full (2026-12-10, ledger row 59).',
  },
  {
    id: 'cache-oversize-persisted',
    file: `${APP}/js/data/api.js`,
    find: 'if (size > PERSIST_BUDGET_CHARS) {',
    replace: 'if (false) {',
    tests: [T('api-storage-budget')],
    guards: 'A copy larger than the whole budget is served from memory and never stored (2026-12-10, ledger row 59).',
  },
  {
    id: 'lineup-autosub-bound-off',
    file: `${ENGINE}/lineup.js`,
    find: 'if (best !== null && score + elevenAutosubBound(xiRows, benchRows, rules) <= best.total) return;',
    replace: 'if (best !== null && score + Infinity <= best.total) return;',
    tests: [T('search-work')],
    guards: 'The search counts its work, so losing the bound that prunes elevens from simulation fails without a timer (2026-11-10).',
  },
  {
    id: 'probe-refusal-waiver-without-proof',
    file: `${APP}/scripts/lib/probe.mjs`,
    find: "return Object.values(responses).some((r) => r.get('x-fpl-cache') === 'miss' && r.get('x-fpl-stale') !== 'true' && !(Number(r.get('age')) > 0));",
    replace: 'return true;',
    tests: [T('probe-refusal-waiver')],
    guards: 'A run where nothing was fetched fresh from FPL is a block and stays red; only a partial refusal is waived (2026-11-09, ledger row 48).',
  },
  {
    id: 'probe-refusal-waiver-replayed-miss',
    file: `${APP}/scripts/lib/probe.mjs`,
    find: " && !(Number(r.get('age')) > 0));",
    replace: ');',
    tests: [T('probe-refusal-waiver')],
    guards: 'A miss the CDN replayed from before a block is no proof FPL is answering now (2026-11-09, ledger row 48).',
  },
  {
    id: 'health-run-wall-clock',
    file: 'netlify/functions/lib/fpl-health-run.mjs',
    find: 'rereadDelayMs = REREAD_DELAY_MS, clockMs = () => performance.now() } = {}) {',
    replace: 'rereadDelayMs = REREAD_DELAY_MS, clockMs = () => Date.now() } = {}) {',
    tests: [NT('fpl-health')],
    guards: 'The run is timed on the monotonic clock, like the plan inside it: a wall-clock step cannot shorten or lengthen it (2026-11-28, ledger row 54).',
  },
  {
    id: 'health-refusal-judged-from-run-start',
    file: 'netlify/functions/lib/fpl-health-run.mjs',
    find: 'const check = refusalCheck(refusal, judgedUpTo(before), at);',
    replace: 'const check = refusalCheck(refusal, before && before.at, at);',
    tests: [NT('fpl-health')],
    guards: 'A refusal the previous run already judged, drawn by its own fetches after it started, is not reported again an hour later (2026-12-08, ledger row 58).',
  },
  {
    id: 'health-recheck-ignores-waiver',
    file: 'netlify/functions/lib/fpl-health-run.mjs',
    find: 'if (before && (before.ok === false || before.waived > 0)) return',
    replace: 'if (before && before.ok === false) return',
    tests: [T('probe-refusal-waiver')],
    guards: 'A waived run is rechecked within the hour, as a red one is, or a lasting refusal waits six hours (2026-11-09, ledger row 48).',
  },
  {
    id: 'health-waiver-every-run',
    file: 'netlify/functions/lib/fpl-health-run.mjs',
    find: 'allowRefusalWaiver: !(before && before.waived > 0) });',
    replace: 'allowRefusalWaiver: true });',
    tests: [NT('fpl-health')],
    guards: 'A second partial refusal in a row fails the run, so a refusal that lasts cannot read green (2026-11-09, ledger row 48).',
  },
  {
    id: 'probe-refusal-waiver-any-cause',
    file: `${APP}/scripts/lib/probe.mjs`,
    find: "|| !FPL_REFUSAL_CAUSES.includes(headers.get('x-fpl-upstream'))) return false;",
    replace: ') return false;',
    tests: [T('probe-refusal-waiver')],
    guards: 'A stale copy from an FPL error, our quota or no stated cause is never waived; only an FPL refusal is (2026-11-09, ledger row 48).',
  },
  {
    id: 'probe-refusal-waiver-ignores-direct-answer',
    file: `${APP}/scripts/lib/probe.mjs`,
    find: '  if (fplAnswered) return true;\n',
    replace: '',
    tests: [T('probe-refusal-waiver')],
    guards: 'FPL answering the run directly proves a refusal partial when every other read was a cache hit (#708, 2026-12-04, ledger row 56).',
  },
  {
    id: 'health-direct-answer-always-proof',
    file: 'netlify/functions/lib/fpl-health-run.mjs',
    find: 'fplAnswered: !!(diagnosis && diagnosis.answered),',
    replace: 'fplAnswered: true,',
    tests: [NT('fpl-health')],
    guards: 'Only a 2xx from FPL is proof: FPL refusing the direct request too is a block, red at once (#708, 2026-12-04, ledger row 56).',
  },
  {
    id: 'probe-transient-5xx-not-retried',
    file: `${APP}/scripts/evidence-probe.mjs`,
    find: "['network', 'timeout', 'server'].includes(err.kind)",
    replace: "['network', 'timeout'].includes(err.kind)",
    tests: [T('probe-sample')],
    guards: 'One 5xx outside the update window is asked again before the GitHub probe fails on it (2026-12-04, ledger row 57).',
  },
  // ---- transfer-state.js: the free-transfer bank (FPL's five rules). ----
  {
    id: 'ts-chip-week-plus-one',
    file: `${ENGINE}/transfer-state.js`,
    find: 'return seasonState(preserves ? state.banked : 1, rules, nextGw);',
    replace: 'return seasonState(preserves ? state.banked + 1 : 1, rules, nextGw);',
    tests: [T('transfer-state'), T('transfer-state-real')],
    guards: 'A Wildcard or Free Hit week freezes the bank and grants no +1 (rule 5, 2024-25 rules; 2026-10-16 rollover audit).',
  },
  {
    id: 'ts-bank-cap-4',
    file: `${ENGINE}/transfer-state.js`,
    find: 'const cap = rules.maxFreeTransfers;',
    replace: 'const cap = rules.maxFreeTransfers - 1;',
    tests: [T('transfer-state'), T('transfer-state-real')],
    guards: 'The bank caps at 5 free transfers (1 + max_extra_free_transfers), not 4 (mutant added 2026-10-16).',
  },
  {
    id: 'ts-hit-cost-zero',
    file: `${ENGINE}/transfer-state.js`,
    find: 'return hitsFor(state, transfersMade, chipPlayed) * rules.hitCost;',
    replace: 'return hitsFor(state, transfersMade, chipPlayed) * 0;',
    tests: [T('transfer-state'), T('transfer-state-real')],
    guards: 'Each transfer beyond the bank costs 4 points (hitCost) (mutant added 2026-10-16).',
  },
  {
    id: 'rules-bank-cap-4',
    file: `${ENGINE}/rules.js`,
    find: 'maxFreeTransfers: 1 + settings.max_extra_free_transfers,',
    replace: 'maxFreeTransfers: settings.max_extra_free_transfers,',
    tests: [T('rules'), T('transfer-state-real')],
    guards: 'Rules derive the bank cap as 1 + max_extra_free_transfers (5 since 2024-25) (mutant added 2026-10-16).',
  },
  {
    id: 'rules-hit-cost-zero',
    file: `${ENGINE}/rules.js`,
    find: 'const HIT_COST_POINTS = 4;',
    replace: 'const HIT_COST_POINTS = 0;',
    tests: [T('rules'), T('transfer-state-real')],
    guards: 'The 4-point hit is not in bootstrap-static, so rules.js is its one source (mutant added 2026-10-16).',
  },

  // ---- squad.js: a manager-state payload that lags (2026-10-16 follow-up audit). ----
  {
    id: 'squad-caught-up-identity',
    file: `${ENGINE}/squad.js`,
    find: 'export function historyCaughtUp(history, picks) {\n',
    replace: 'export function historyCaughtUp(history, picks) {\n  return history;\n',
    tests: [T('manager-state-lag'), T('squad')],
    guards: 'A history one week behind the picks is filled from the picks row (2 banked + 2 made read 2 free where FPL said 1, 2026-10-16).',
  },
  {
    id: 'squad-gaps-empty',
    file: `${ENGINE}/squad.js`,
    find: 'export function historyGaps(history) {\n',
    replace: 'export function historyGaps(history) {\n  return [];\n',
    tests: [T('manager-state-lag')],
    guards: 'A history two or more weeks behind is treated as missing (1 free read as 2, a played Bench Boost offered back, 2026-10-16).',
  },
  {
    id: 'squad-transfers-behind-empty',
    file: `${ENGINE}/squad.js`,
    find: 'export function transfersBehind(history, transfers) {\n',
    replace: 'export function transfersBehind(history, transfers) {\n  return [];\n',
    tests: [T('manager-state-lag')],
    guards: 'A transfer list behind the history is detected (100.4 read as 100.1 selling value, 2026-10-16).',
  },
  {
    id: 'squad-unexplained-empty',
    file: `${ENGINE}/squad.js`,
    find: 'export function unexplainedPlayers({ picks, startPicks, transfers, history }) {\n',
    replace: 'export function unexplainedPlayers({ picks, startPicks, transfers, history }) {\n  return [];\n',
    tests: [T('manager-state-properties')],
    guards: 'A transfer list ending before a Wildcard week is detected (Wildcard buys sold at 5.9 for 5.5, 2026-10-17).',
  },
  {
    id: 'rules-selling-price-ceil',
    file: `${ENGINE}/rules.js`,
    find: 'return purchaseTenths + Math.floor((nowTenths - purchaseTenths) * rules.sellFeeRate);',
    replace: 'return purchaseTenths + Math.ceil((nowTenths - purchaseTenths) * rules.sellFeeRate);',
    tests: [T('rules'), T('squad')],
    guards: 'FPL sell-on rule: purchase + floor(gain / 2), never rounded up (mutant added 2026-10-16).',
  },

  // ---- rules.js / chips.js: chip windows and chip copy. ----
  {
    id: 'rules-chip-window-stop-plus-one',
    file: `${ENGINE}/rules.js`,
    find: 'if (gw < w.startEvent || gw > w.stopEvent) continue;',
    replace: 'if (gw < w.startEvent || gw > w.stopEvent + 1) continue;',
    // rules.test.mjs never asks about the GW after a stop event; the chip
    // windows in chips.test.mjs do, through chipAvailableAt.
    tests: [T('chips')],
    guards: 'A chip is playable only inside its start/stop window (first-half chips expire at the GW19 stop event) (mutant added 2026-10-16).',
  },
  {
    id: 'chips-window-stop-plus-one',
    file: `${ENGINE}/chips.js`,
    find: 'if (gw < w.startEvent || gw > w.stopEvent) continue;',
    replace: 'if (gw < w.startEvent || gw > w.stopEvent + 1) continue;',
    tests: [T('chips')],
    guards: 'chipWindowAt names the unspent window gw falls in, and none past its stop event (mutant added 2026-10-16).',
  },
  {
    id: 'chips-better-later-on-tie',
    file: `${ENGINE}/chips.js`,
    find: 'return entry.bestValue > entry.valueNow ? entry.bestGw : null;',
    replace: 'return entry.bestValue >= entry.valueNow ? entry.bestGw : null;',
    tests: [T('chips')],
    guards: 'A chip held on a tie never claims a later week is better (8 of 61 managers told GW16 was better, 2026-10-16).',
  },

  // ---- transfers.js: the transfer search. ----
  {
    id: 'transfers-hit-depth-off',
    file: `${ENGINE}/transfers.js`,
    find: '  hitDepth: true,\n',
    replace: '  hitDepth: false,\n',
    // transfers.test.mjs does not notice this mutant (measured 2026-10-16: its
    // worlds never need a third move); search-corrections.test.mjs pins the
    // depth that hits reach.
    tests: [T('search-corrections')],
    guards: 'The search depth counts allowed hits, so 2 free transfers can reach a third move (registry 48, 2026-10-16).',
  },
  {
    id: 'transfers-funding-pairs-off',
    file: `${ENGINE}/transfers.js`,
    find: '  fundingPairs: true,\n',
    replace: '  fundingPairs: false,\n',
    tests: [T('optimizer-reference')],
    guards: 'A sale made only for the money it frees reaches the pair search (variant-21, registry 50, 2026-11-02).',
  },
  {
    id: 'transfers-shortlist-proxy',
    file: `${ENGINE}/transfers.js`,
    find: '  shortlistOnObjective: true,\n',
    replace: '  shortlistOnObjective: false,\n',
    tests: [T('optimizer-reference')],
    guards: 'The shortlist ranks on the planner\'s objective, not a proxy with the bench\'s auto-sub value (stress-5, registry 50, 2026-11-02).',
  },
  {
    id: 'transfers-exact-stage-proxy',
    file: `${ENGINE}/transfers.js`,
    find: '    ? squadObjective(squad, projections, gw, R, { ...opts, armbandCache })\n',
    replace: '    ? squadHorizonValue(squad, projections, gw, R, opts)\n',
    tests: [T('optimizer-reference')],
    guards: 'The exact re-score is squadObjective itself, so within a move count it orders plans as the planner does (registry 50, 2026-11-02).',
  },
  {
    id: 'transfers-fast-stage-autosubs',
    file: `${ENGINE}/transfers.js`,
    find: '    for (const g of r.byGw) total += g.weight * (g.value - g.autosubValue);\n',
    replace: '    for (const g of r.byGw) total += g.weight * g.value;\n',
    tests: [T('optimizer-reference')],
    guards: 'The fast stage leaves out the bench\'s auto-sub value, which cut the variant-29 and stress-5 plans (registry 50, 2026-11-02).',
  },
  {
    id: 'transfers-club-limit-off',
    file: `${ENGINE}/transfers.js`,
    find: '    if (clubLimitBreaches(squad, players, R.clubLimit, ownedIds).length) return;\n',
    replace: '    if (false) return;\n',
    tests: [T('transfers'), T('inherited-club-limit')],
    guards: 'No candidate holds more than 3 players from one club, and none keeps a club a player moved to over it (2026-10-16; whole squad since 2026-10-24).',
  },

  // ---- planner.js: ranking and what the alternatives show. ----
  {
    id: 'planner-polish-off',
    file: `${ENGINE}/planner.js`,
    find: 'polish: options.polish === undefined ? true : !!options.polish,',
    replace: 'polish: options.polish === undefined ? false : !!options.polish,',
    // search-corrections alone stopped noticing this mutant on 2026-11-02:
    // registry 50's search reaches its plans unpolished. The neighbourhood
    // test's deep squads (variant-31 at 4 FT, variant-21 at 5) still need it.
    tests: [T('search-corrections'), T('optimizer-reference')],
    guards: 'The leading transfer plans are polished on the ranking objective by default (registry 48, 2026-10-16).',
  },
  {
    id: 'planner-chip-delta-same-chip',
    file: `${ENGINE}/planner.js`,
    find: 'deltaWithChipValue: scored.chip !== primaryScored.chip || TIMING_CHIPS.has(scored.chip)',
    replace: 'deltaWithChipValue: scored.chip !== primaryScored.chip',
    tests: [T('real-deadline-gw7')],
    guards: 'A same-chip Bench Boost / Triple Captain alternative is compared on the ranking gap ("+0.52 pts" while ranked 0.43 below, 2026-10-16).',
  },

  {
    id: 'timing-credits-transfer-twice',
    file: `${APP}/scripts/lib/transfer-timing.mjs`,
    find: 'score: points - hits + variance + terminal, weeks',
    replace: 'score: points - hits + variance + 2 * terminal, weeks',
    tests: [T('transfer-timing')],
    guards: 'The timing score credits remaining free transfers once (2026-12-11).',
  },
  {
    id: 'timing-brings-all-price-changes-forward',
    file: `${APP}/scripts/lib/transfer-timing.mjs`,
    find: 'shift && shift.at < deadlineFor(week)',
    replace: 'shift',
    tests: [T('transfer-timing')],
    guards: 'Only forecast price windows before a transfer deadline affect that transfer (2026-12-11).',
  },

  {
    id: 'timing-values-postseason-transfers',
    file: `${APP}/scripts/lib/transfer-timing.mjs`,
    find: 'const terminal = gw + cfg.horizon > rules.totalEvents',
    replace: 'const terminal = false',
    tests: [T('transfer-timing')],
    guards: 'Transfer timing assigns zero value to free transfers after the final gameweek (2026-12-11).',
  },
  {
    id: 'timing-ignores-adverse-price-subset',
    file: `${APP}/scripts/lib/transfer-timing.mjs`,
    find: "const adverse = strict && changes.size ? run(entry.candidate, offset, schedule, 'adverse') : forecast;",
    replace: 'const adverse = forecast;',
    tests: [T('transfer-timing')],
    guards: 'A favorable price forecast cannot make an adverse delayed route appear affordable (2026-12-11).',
  },
  {
    id: 'replay-future-registration-fallback',
    file: `${ENGINE}/backtest.js`,
    find: '  return observed;\n}',
    replace: '  return observed ?? player.rows[0];\n}',
    tests: [T('replay-known-fixtures')],
    guards: 'The replay excludes a player before the first observed deadline registration (2026-12-11).',
  },

  // ---- confidence.js: the number the UI prints for an alternative. ----
  {
    id: 'confidence-shown-delta-horizon',
    file: `${ENGINE}/confidence.js`,
    find: 'return Number.isFinite(alt.deltaWithChipValue) ? alt.deltaWithChipValue : alt.deltaHorizon;',
    replace: 'return alt.deltaHorizon;',
    tests: [T('gw7-audit-followup-ui')],
    guards: 'The confidence copy uses the chip-valued gap the planner ranked on, not the raw horizon gap (GW7 Bench Boost manager, 2026-10-16).',
  },

  // ---- validate.js: the plan validator every output passes through. ----
  {
    id: 'validate-formation-off',
    file: `${ENGINE}/validate.js`,
    find: 'if (actual < pos.minPlay || actual > pos.maxPlay) {',
    replace: 'if (false) {',
    tests: [T('validate')],
    guards: 'An XI outside 1 GK, 3-5 DEF, 2-5 MID, 1-3 FWD is rejected as illegal (mutant added 2026-10-16).',
  },

  // ---- the pool-shape readiness checks (ledger row 44, 2026-11-05). ----
  {
    id: 'readiness-inverted-best-defender',
    file: `${APP}/js/engine/readiness.js`,
    find: 'export const MIN_DEFENDERS_ABOVE_ATTACK = 3;',
    replace: 'export const MIN_DEFENDERS_ABOVE_ATTACK = 1;',
    tests: [T('real-deadline-gw10'), T('season-lifecycle'), T('probe')],
    guards: 'One defender above every attacker is a fixture week, not a collapsed pool (GW10 2026/27 was withheld from every manager, 2026-11-05).',
  },
  {
    id: 'readiness-inverted-never',
    file: `${APP}/js/engine/readiness.js`,
    find: 'export const MIN_DEFENDERS_ABOVE_ATTACK = 3;',
    replace: 'export const MIN_DEFENDERS_ABOVE_ATTACK = 10;',
    tests: [T('season-lifecycle'), T('probe')],
    guards: 'Three or more defenders above every attacker (the 2026-08-22 shape) still withholds the lineup (2026-11-05).',
  },
  {
    id: 'probe-shape-check-off',
    file: `${APP}/scripts/lib/probe.mjs`,
    find: '    shapeBlocks.length === 0,',
    replace: '    true,',
    tests: [T('probe')],
    guards: 'A pool-shape refusal on current-season evidence fails the health probe instead of passing silently (GW10, 2026-11-05).',
  },
  {
    id: 'probe-shape-blocks-partial',
    file: `${APP}/scripts/lib/probe.mjs`,
    find: "  'projection_inverted', 'minutes_compressed', 'appearance_inverted',\n]);",
    replace: ']);',
    tests: [T('probe')],
    guards: 'The probe reads every pool-shape refusal code, not just the ones it was written for (2026-11-05).',
  },

  // ---- the production probe and the FPL proxy. ----
  {
    id: 'probe-fresh-limit-flat',
    file: `${APP}/scripts/lib/probe.mjs`,
    find: '? FINISHED_PICKS_FRESH_SECONDS : FRESH_PROXY_SECONDS;',
    replace: '? 3600 : 3600;',
    tests: [T('probe-freshness')],
    guards: "A finished gameweek's picks may be a day old before the probe calls the proxy stale (false alarms every Monday, 2026-10-16).",
  },
  {
    id: 'cache-scrub-identity',
    file: 'netlify/functions/lib/fpl-cache.mjs',
    find: 'export function scrubUpstreamText(text) {\n',
    replace: 'export function scrubUpstreamText(text) {\n  return String(text == null ? \'\' : text);\n',
    tests: [NT('fpl')],
    guards: 'No team id leaves in a recorded upstream body (privacy.html: the store holds public FPL responses only, 2026-10-16).',
  },
  {
    id: 'cache-retry-after-ignores-dates',
    file: 'netlify/functions/lib/fpl-cache.mjs',
    find: 'else if (/[a-z]/i.test(raw) && Number.isFinite(Date.parse(raw)))',
    replace: 'else if (false && /[a-z]/i.test(raw) && Number.isFinite(Date.parse(raw)))',
    tests: [NT('fpl')],
    guards: 'An HTTP-date Retry-After from FPL sets the refusal backoff, not just a seconds value (2026-10-16).',
  },
  {
    id: 'cache-single-403-backs-off',
    file: 'netlify/functions/lib/fpl-cache.mjs',
    find: 'record.until = told || corroborated ?',
    replace: 'record.until = true ?',
    tests: [NT('fpl')],
    guards: 'One 403 is one refused request: it never backs off every caller on every path (#616, 2026-10-17).',
  },
  {
    id: 'cache-corroboration-ignored',
    file: 'netlify/functions/lib/fpl-cache.mjs',
    find: 'record.until = told || corroborated ?',
    replace: 'record.until = told ?',
    tests: [NT('fpl')],
    guards: 'A second refusal inside the window is a block and backs off (the 2026-10-16 two-hour block, #616 fix).',
  },
  {
    id: 'health-reread-our-own-degradation',
    file: 'netlify/functions/lib/fpl-health-run.mjs',
    find: 'if (!degraded || !UPSTREAM_CAUSES.includes(cause)) return first;',
    replace: 'if (!degraded) return first;',
    tests: [NT('fpl-health')],
    guards: 'The health run re-reads only an answer FPL degraded, never one our quota or our own bug degraded (#616, 2026-10-17).',
  },
  {
    id: 'health-reread-never',
    file: 'netlify/functions/lib/fpl-health-run.mjs',
    find: 'if (!degraded || !UPSTREAM_CAUSES.includes(cause)) return first;',
    replace: 'return first;',
    tests: [NT('fpl-health')],
    guards: 'A single FPL blip is read again as the app retries it, and does not fail the run (#616, 2026-10-17).',
  },
  {
    id: 'health-no-hourly-recheck',
    file: 'netlify/functions/lib/fpl-health-run.mjs',
    find: 'if (before && (before.ok === false || before.waived > 0)) return { slot: slotOf(at, RECHECK_HOURS), recheck: true };',
    replace: 'if (false) return { slot: slotOf(at, RECHECK_HOURS), recheck: true };',
    tests: [NT('fpl-health')],
    guards: 'While red, the health run re-checks every hour, so a recovery closes the incident within an hour (#616, 2026-10-17).',
  },
  {
    id: 'health-redispatch-unchanged',
    file: 'netlify/functions/lib/fpl-health-run.mjs',
    find: 'if ((!latest.ok || priorUnsettled) && !unchanged) {',
    replace: 'if (!latest.ok || priorUnsettled) {',
    tests: [NT('fpl-health')],
    guards: 'An hourly recheck that fails exactly as before starts no workflow run, so an open incident is not an email an hour (2026-10-17).',
  },
  // ---- the club limit binds on a change, not on what is held (2026-10-24). ----
  {
    id: 'club-limit-held-not-exempt',
    file: `${ENGINE}/validate.js`,
    find: 'if (same.size === held.size && squad.length === held.size && squad.every(id => held.has(id))) return [];',
    replace: 'if (false) return [];',
    tests: [T('inherited-club-limit')],
    guards: 'A squad held over the limit because a player moved club is legal to keep; the planner refused to plan it (four Arsenal, 2026-10-24).',
  },
  {
    id: 'club-limit-never-binds-in-validate',
    file: `${ENGINE}/validate.js`,
    find: 'clubLimitBreaches(known, players, R.clubLimit, heldIds.length ? heldIds : null)',
    replace: 'clubLimitBreaches(known, players, R.clubLimit, known)',
    tests: [T('inherited-club-limit'), T('validate')],
    guards: 'validatePlan still refuses a transferred squad over the limit, including one that keeps four from a club a player moved to (2026-10-24).',
  },
  {
    id: 'club-limit-polish-unchecked',
    file: `${ENGINE}/planner.js`,
    find: 'const legalSquad = (squad) => !clubLimitBreaches(squad, players, rules.clubLimit, held).length;',
    replace: 'const legalSquad = () => true;',
    tests: [T('inherited-club-limit'), T('search-corrections')],
    guards: "The planner's polish never swaps into a squad over the club limit (2026-10-24).",
  },
  {
    id: 'club-limit-whynot-incoming-only',
    file: `${ENGINE}/explain.js`,
    find: '    if (clubLimitBreaches(squad, gameState.players, rules.clubLimit, held).length) continue;\n',
    replace: '',
    tests: [T('inherited-club-limit')],
    guards: '"Why not" offers no single swap that keeps four from a club a player moved to (2026-10-24).',
  },
  {
    id: 'club-limit-counterfactual-held-judged',
    file: `${ENGINE}/counterfactual.js`,
    find: 'clubLimitBreaches(ids, ctx.gameState.players, ctx.rules.clubLimit, heldIdsOf(ctx))',
    replace: 'clubLimitBreaches(ids, ctx.gameState.players, ctx.rules.clubLimit)',
    tests: [T('inherited-club-limit')],
    guards: 'Every "why not" answer has the held squad, rolled, as a legal scored baseline even when it is over the limit (2026-10-24).',
  },
  // ---- "why not" when only three or more sales pay for him (2026-11-30, ledger 55). ----
  {
    id: 'whynot-funding-search-off',
    file: `${ENGINE}/counterfactual.js`,
    find: 'const funding = proxies.length || depthMax < 3 ?',
    replace: 'const funding = true ?',
    tests: [T('counterfactual-funding')],
    guards: 'A player only three or more sales pay for is reached by a route, not called "cannot fit" (Haaland, GW13 2026/27; 2026-11-30, ledger 55).',
  },
  {
    id: 'whynot-cannot-fit-unproven',
    file: `${ENGINE}/counterfactual.js`,
    find: 'if (bound.money >= 0 && bound.clubMoney >= 0) {',
    replace: 'if (false) {',
    tests: [T('counterfactual-funding')],
    guards: '"Cannot fit" is said only when the bound proves it; a route the search did not find is reported as not ruled out (2026-11-30, ledger 55).',
  },
  {
    id: 'whynot-bound-ignores-refill',
    file: `${ENGINE}/counterfactual.js`,
    find: '.map(id => ({ id, h: (selling.get(id) || 0) - cheapest(players.get(id).position) }))',
    replace: '.map(id => ({ id, h: (selling.get(id) || 0) }))',
    tests: [T('counterfactual-funding')],
    guards: 'The money a sale frees is its selling price less the cheapest refill, so a real shortfall is proven and stated (2026-11-30, ledger 55).',
  },
  {
    id: 'whynot-bound-one-sale',
    file: `${ENGINE}/counterfactual.js`,
    find: '.slice(0, k - 1).map(x => x.h)',
    replace: '.slice(0, 1).map(x => x.h)',
    tests: [T('counterfactual-funding')],
    guards: 'The proof counts every sale the searched depth allows; a tighter count would call a reachable player "cannot fit" (2026-11-30, ledger 55).',
  },
  // ---- request pacing on the monotonic clock (2026-10-25). ----
  {
    id: 'probe-pacing-on-wall-clock',
    file: `${APP}/scripts/evidence-probe.mjs`,
    find: '    const wait = lastRequestAt + gapMs - performance.now();\n    if (wait > 0) await sleep(wait);\n    try { return await fetchThroughUpdate(name); } finally { lastRequestAt = performance.now(); }',
    replace: '    const wait = lastRequestAt + gapMs - Date.now();\n    if (wait > 0) await sleep(wait);\n    try { return await fetchThroughUpdate(name); } finally { lastRequestAt = Date.now(); }',
    tests: [T('probe-sample')],
    guards: 'The sample\'s requests to FPL stay a second apart even when the wall clock steps forward (21 ms apart on Date.now(), 2026-10-25).',
  },
  // ---- plan history per team and season (2026-10-25). ----
  {
    id: 'history-memory-any-team',
    file: `${APP}/js/ui/store.js`,
    find: '  const record = memory && memory.key === memoryKey ? memory.record : null;',
    replace: '  const record = memory ? memory.record : null;',
    tests: [T('plan-history-scope')],
    guards: 'A team opened after another in the same session is never compared with the other team\'s plan (found verifying #628, 2026-10-25).',
  },
  {
    id: 'history-memory-any-gameweek',
    file: `${APP}/js/ui/store.js`,
    find: '  if (record && record.plan && record.plan.gw === gw) return record;',
    replace: '  if (record) return record;',
    tests: [T('plan-history-scope')],
    guards: 'A plan for the next gameweek, computed in the same session after a deadline, is never compared with the previous gameweek\'s plan (reviewing #630, 2026-10-25).',
  },
  {
    id: 'history-mislabelled-bucket-trusted',
    file: `${APP}/js/ui/store.js`,
    find: '      if (!scope || scope.key !== key) continue;',
    replace: '      if (!scope) continue;',
    tests: [T('plan-history-scope')],
    guards: 'A stored bucket whose contents claim another team than its key is nobody\'s history (2026-10-25).',
  },
  {
    id: 'history-scopes-uncapped',
    file: `${APP}/js/ui/store.js`,
    find: '    .slice(0, MAX_HISTORY_SCOPES);',
    replace: '    .slice(0);',
    tests: [T('plan-history-scope')],
    guards: 'Synced plan history keeps the most recently used teams only, so it cannot grow with every team opened (2026-10-25).',
  },
  // ---- the inherited club-limit notice (2026-10-25). ----
  {
    id: 'club-notice-for-every-squad',
    file: `${APP}/js/ui/plan-model.js`,
    find: '  if (!breaches.length) return null;',
    replace: '',
    tests: [T('ui-club-limit-notice')],
    guards: 'An ordinary squad, three from a club at most, shows no club-limit notice (2026-10-25).',
  },
  {
    id: 'club-notice-not-shown',
    file: `${APP}/js/ui/plan-model.js`,
    find: "    if (clubLimit) kinds.push('club-limit');",
    replace: '',
    tests: [T('ui-club-limit-notice')],
    guards: 'A squad over the club limit by a club change is told so beside the plan (2026-10-25).',
  },
  {
    id: 'club-sale-note-missing',
    file: `${APP}/js/ui/plan-model.js`,
    find: '  if (!club) return null;',
    replace: '  return null;',
    tests: [T('ui-club-limit-notice')],
    guards: 'A sale the club limit makes necessary carries a note saying so, and no other sale does (2026-10-25).',
  },
  {
    id: 'club-notice-as-warning',
    file: `${APP}/js/ui/dashboard.js`,
    find: "    tone: 'info',\n    mark: 'i',\n    title,\n",
    replace: "    tone: 'warn',\n    mark: '!',\n    title,\n",
    tests: [T('ui-club-limit-notice')],
    guards: 'The notice is information, not a warning: FPL lets the squad stand (2026-10-25).',
  },
  // ---- FPL's update after a deadline (2026-10-24). ----
  {
    id: 'update-window-never',
    file: `${APP}/scripts/lib/probe.mjs`,
    find: 'if (last === null || nowMs - last >= UPDATE_WINDOW_MS) return null;',
    replace: 'return null;',
    tests: [T('probe-freshness'), T('probe-sample'), NT('fpl-health')],
    guards: "A probe that lands in FPL's update after a deadline waits it out (CLI) or defers (Netlify) instead of failing on FPL's maintenance (GW8, 2026-10-23).",
  },
  {
    id: 'update-window-open-ended',
    file: `${APP}/scripts/lib/probe.mjs`,
    find: 'if (last === null || nowMs - last >= UPDATE_WINDOW_MS) return null;',
    replace: 'if (last === null) return null;',
    tests: [T('probe-freshness'), T('probe-sample'), NT('fpl-health')],
    guards: 'The update window closes an hour after the deadline: FPL failing past it is an UPSTREAM failure, and a run then probes normally (2026-10-24).',
  },
  {
    id: 'probe-update-notice-only',
    file: `${APP}/scripts/evidence-probe.mjs`,
    find: "!(err.kind === 'server' || err.kind === 'updating')",
    replace: "!(err.kind === 'updating')",
    tests: [T('probe-sample')],
    guards: "Inside the window a plain 503 is FPL's update too, not only one carrying its notice (2026-10-24).",
  },
  // ---- the sample's standings pages span the ranked list (2026-11-22). ----
  {
    id: 'probe-sample-pages-by-total-players',
    file: `${APP}/scripts/evidence-probe.mjs`,
    find: 'samplePlan(slot, bootstrap.total_players, n, rankedTotal(bootstrap))',
    replace: 'samplePlan(slot, bootstrap.total_players, n)',
    tests: [T('probe-sample')],
    guards: 'Standings pages are drawn inside the ranked list (ranked_count), not up to total_players, whose last pages are empty (2026-11-22, page 225810).',
  },
  {
    id: 'probe-sample-no-page-redraw',
    file: `${APP}/scripts/evidence-probe.mjs`,
    find: 'const PAGE_REDRAWS = 3;',
    replace: 'const PAGE_REDRAWS = 0;',
    tests: [T('probe-sample')],
    guards: 'A standings page past the end of the ranked list is drawn again below it, so the sample still reads every manager asked for (2026-11-22).',
  },
  {
    id: 'probe-sample-empty-page-always-past-end',
    file: `${APP}/scripts/evidence-probe.mjs`,
    find: 'if (body.standings.has_next !== false) {',
    replace: 'if (false) {',
    tests: [T('probe-sample')],
    guards: 'Only an empty page that says nothing follows is past the end; an empty page that says more follow is an UPSTREAM failure, never redrawn (2026-11-22).',
  },
  {
    id: 'health-defer-never',
    file: 'netlify/functions/lib/fpl-health-run.mjs',
    find: 'if (updateWindow) return { claimed: false, deferred: true, previous, slot };',
    replace: 'if (false) return { claimed: false, deferred: true, previous, slot };',
    tests: [NT('fpl-health')],
    guards: "The Netlify run inside FPL's update leaves its slot to the next hour rather than failing on it (GW10's 18:30 deadline vs the 18:41 run, 2026-10-24).",
  },
  {
    id: 'health-deferral-not-alive',
    file: 'netlify/functions/lib/fpl-health-run.mjs',
    find: 'return Number.isFinite(d) && !(d <= at) ? d : at;',
    replace: 'return at;',
    tests: [NT('fpl-health')],
    guards: 'A deferral counts as the scheduler running, so the hour it adds never reads as a stopped scheduler on the status endpoint (2026-10-24).',
  },
  {
    id: 'monitor-deferral-not-alive',
    file: `${APP}/scripts/health-monitor.mjs`,
    find: 'const runAt = Number.isFinite(deferredMs) && deferredMs > Date.parse(latest.at) ? deferredMs : Date.parse(latest.at);',
    replace: 'const runAt = Date.parse(latest.at);',
    tests: [NT('fpl-health')],
    guards: 'The monitor judges staleness on the same clock as the status endpoint, deferral included (2026-10-24).',
  },
  {
    id: 'archive-pull-everything',
    file: `${APP}/scripts/lib/archive-release.mjs`,
    find: '    if (known.has(entryKey(e)) || stored.has(e.sha256)) continue;',
    replace: '    if (false) continue;',
    tests: [T('archive-release')],
    guards: 'The release copy downloads only the staged snapshots the release lacks, not all of them every hour (2026-11-13, ledger row 51).',
  },
  {
    id: 'archive-fetch-no-retry',
    file: `${APP}/scripts/lib/archive.mjs`,
    find: '    if (n >= attempts) {',
    replace: '    if (true) {',
    tests: [T('archive-release')],
    guards: 'A dropped connection on a staged file or an FPL payload is retried, not the end of the run (2026-11-13, ledger row 51).',
  },
  {
    id: 'archive-rate-limit-final',
    file: `${APP}/scripts/lib/archive.mjs`,
    find: 'export const RETRY_STATUSES = Object.freeze([408, 429, 500, 502, 503, 504]);',
    replace: 'export const RETRY_STATUSES = Object.freeze([500, 502, 503, 504]);',
    tests: [T('archive-release')],
    guards: 'A 408 or 429 is asked again after a wait, not treated as final (2026-11-13, ledger row 51).',
  },
  {
    id: 'archive-view-failure-means-absent',
    file: `${APP}/scripts/lib/archive-release.mjs`,
    find: '    if (/release not found/i.test(err.message)) return { exists: false, assets: new Map(), manifest: null, stored: {}, restoredFrom: null, recovered: [], orphans: [] };',
    replace: '    return { exists: false, assets: new Map(), manifest: null, stored: {}, restoredFrom: null, recovered: [], orphans: [] };',
    tests: [T('archive-release')],
    guards: 'A failing `gh release view` is retried, never read as a release that does not exist (2026-11-13, ledger row 51).',
  },
  {
    id: 'archive-lost-index-rebuilt',
    file: `${APP}/scripts/lib/archive-release.mjs`,
    find: '  if (!manifest && snapshots.length) {',
    replace: '  if (false) {',
    tests: [T('archive-release')],
    guards: 'A release that lost manifest.json and both copies is refused, never re-indexed from the staged copy alone (2026-11-13, ledger row 51).',
  },
  {
    id: 'archive-orphan-not-adopted',
    file: `${APP}/scripts/lib/archive-release.mjs`,
    find: "      if (remote.equals(local)) return 'already-there';",
    replace: "      if (false) return 'already-there';",
    tests: [T('archive-release')],
    guards: 'A snapshot an interrupted run already uploaded is adopted when identical, so one dead run cannot wedge every later one (2026-11-13, ledger row 51).',
  },
  {
    id: 'archive-manifest-not-read-back',
    file: `${APP}/scripts/lib/archive-release.mjs`,
    find: '      if (back && back.equals(want)) return;',
    replace: '      return;',
    tests: [T('archive-release')],
    guards: "The manifest upload counts only once the release serves those bytes: gh's --clobber deletes before it uploads (2026-11-13, ledger row 51).",
  },
  {
    id: 'archive-manifest-race-ignored',
    file: `${APP}/scripts/lib/archive-release.mjs`,
    find: '  if (INDEXES.some((n) => !same(now[n] || null, stored[n] || null))) {',
    replace: '  if (false) {',
    tests: [T('archive-release')],
    guards: 'A manifest another run replaced meanwhile is never overwritten (2026-11-13, ledger row 51).',
  },
  {
    id: 'archive-manifest-before-copy',
    file: `${APP}/scripts/lib/archive-release.mjs`,
    find: '  if (!same(stored[MANIFEST], manifest)) out.push(MANIFEST);',
    replace: '  if (!same(stored[MANIFEST], manifest)) out.unshift(MANIFEST);',
    tests: [T('archive-release')],
    guards: "A copy holds the new index before manifest.json is replaced, since gh's --clobber deletes before it uploads (2026-11-13, ledger row 51).",
  },
  {
    id: 'archive-no-index-copy',
    file: `${APP}/scripts/lib/archive-release.mjs`,
    find: '  if (!MANIFEST_COPIES.some((n) => same(stored[n], manifest))) {',
    replace: '  if (false) {',
    tests: [T('archive-release')],
    guards: 'Every index update writes a copy, so a failed manifest.json replace is restored by the next run (2026-11-13, ledger row 51).',
  },
  {
    id: 'archive-copy-replaced-is-newest',
    file: `${APP}/scripts/lib/archive-release.mjs`,
    find: '    out.push(MANIFEST_COPIES.reduce((x, y) => (size(y) < size(x) ? y : x)));',
    replace: '    out.push(MANIFEST_COPIES.reduce((x, y) => (size(y) > size(x) ? y : x)));',
    tests: [T('archive-release')],
    guards: 'The copy replaced is the one holding the least, never the only one holding the newest index (2026-11-13, ledger row 51).',
  },
  {
    id: 'archive-copies-ignored',
    file: `${APP}/scripts/lib/archive-release.mjs`,
    find: '  const held = INDEXES.filter((n) => stored[n]);',
    replace: '  const held = [MANIFEST].filter((n) => stored[n]);',
    tests: [T('archive-release')],
    guards: 'A copy ahead of manifest.json (a run that died between the two) is the base the next run builds on (2026-11-13, ledger row 51).',
  },
  {
    id: 'archive-orphan-not-indexed',
    file: `${APP}/scripts/lib/archive-release.mjs`,
    find: '    (entry ? found : orphans).push(entry || name);',
    replace: '    orphans.push(name);',
    tests: [T('archive-release')],
    guards: 'A snapshot an interrupted run uploaded but never indexed is indexed from its own record, so a capture only the release holds is not lost (2026-11-13, ledger row 51).',
  },
  {
    id: 'archive-copy-waits-on-fpl',
    file: `${APP}/scripts/lib/archive-run.mjs`,
    find: '  } catch (err) {\n    fplError = err;\n  }',
    replace: '  } catch (err) {\n    throw err;\n  }',
    tests: [T('archive-release')],
    guards: 'An FPL that refuses or cannot be reached no longer stops the run before it copies what Netlify staged (run 45087799507, 2026-11-23, ledger row 53).',
  },
  {
    id: 'archive-season-outside-handler',
    file: `${APP}/scripts/lib/archive-run.mjs`,
    find: '    bootstrapSeason = seasonLabelFrom(got.body);\n    bootstrapFetch = got;\n  } catch (err) {\n    fplError = err;\n  }\n  let season = seasonLabel || bootstrapSeason;',
    replace: '    bootstrapFetch = got;\n  } catch (err) {\n    fplError = err;\n  }\n  let season = seasonLabel || (bootstrapFetch ? seasonLabelFrom(bootstrapFetch.body) : null);',
    tests: [T('archive-release')],
    guards: 'A bootstrap with no readable first deadline does not stop the staged copy (review of #687, 2026-11-23, ledger row 53).',
  },
  {
    id: 'archive-unreadable-bootstrap-kept',
    file: `${APP}/scripts/lib/archive-run.mjs`,
    find: '    bootstrapSeason = seasonLabelFrom(got.body);\n    bootstrapFetch = got;',
    replace: '    bootstrapFetch = got;\n    bootstrapSeason = seasonLabelFrom(got.body);',
    tests: [T('archive-release')],
    guards: 'A bootstrap whose season cannot be derived is never the gate input, so nothing is captured from it (review of #687, 2026-11-23, ledger row 53).',
  },
  {
    id: 'archive-fpl-outage-fails-run',
    file: `${APP}/scripts/lib/archive-run.mjs`,
    find: "    return phase === 'auto' && fplError.upstream ? 75 : 1;",
    replace: '    return 1;',
    tests: [T('archive-release')],
    guards: 'A scheduled run that copied everything staged and only could not read FPL is a warning (75), not a failure email (2026-11-23, ledger row 53).',
  },
  {
    id: 'archive-requested-capture-refusal-warns',
    file: `${APP}/scripts/lib/archive-run.mjs`,
    find: "    return phase === 'auto' && fplError.upstream ? 75 : 1;",
    replace: '    return fplError.upstream ? 75 : 1;',
    tests: [T('archive-release')],
    guards: 'A capture a person asked for that FPL refused fails the run, since nobody got what was asked (2026-11-23, ledger row 53).',
  },
  {
    id: 'archive-shape-refusal-warns',
    file: `${APP}/scripts/lib/archive-run.mjs`,
    find: "    return phase === 'auto' && fplError.upstream ? 75 : 1;",
    replace: "    return phase === 'auto' ? 75 : 1;",
    tests: [T('archive-release')],
    guards: 'Only an FPL that could not be read is a warning; a bootstrap of the wrong shape fails the run (2026-11-23, ledger row 53).',
  },
  {
    id: 'archive-capture-failure-drops-others',
    file: `${APP}/scripts/lib/archive-run.mjs`,
    find: '      captureErrors.push(err);',
    replace: '      throw err;',
    tests: [T('archive-release')],
    guards: 'One capture FPL refuses does not cost another taken in the same run on the GitHub side (2026-11-23, ledger row 53).',
  },
  {
    id: 'archive-stage-capture-failure-drops-others',
    file: 'netlify/functions/lib/fpl-archive-stage.mjs',
    find: '      failed = failed || err;\n      continue;',
    replace: '      throw err;',
    tests: [NT('fpl-archive-stage')],
    guards: 'One capture FPL refuses does not cost another staged in the same Netlify run (2026-11-23, ledger row 53).',
  },
  {
    id: 'archive-refusal-unexplained',
    file: `${APP}/scripts/lib/archive.mjs`,
    find: "  return parts.join(', ');",
    replace: "  return '';",
    tests: [T('archive-release')],
    guards: 'A refused FPL read names the edge that refused it and what it said; on 2026-11-23 the log held only "HTTP 403" (ledger row 53).',
  },
];

// Count non-overlapping occurrences: the `find` must be unique, or the mutant
// is ambiguous and a refactor could make it mutate the wrong place.
export function occurrences(text, needle) {
  if (!needle) return 0;
  let n = 0;
  for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + needle.length)) n++;
  return n;
}

// What one full run of each mapped test file costs, in seconds, rounded up from
// a run of the whole table without stopping at the first failure (2026-11-09,
// five workers; probe-sample re-measured 2026-11-22 at 87 s, the mutation
// baseline, after its standings tests). A mutant killed early costs less, so
// this is the worst case.
// Only two things read it: packShards, where a wrong number only unbalances the
// shards, and the guard in tests/mutation-check.test.mjs that fails `npm test`
// when the table no longer fits the weekly job's limit.
export const FILE_COST_SECONDS = {
  'transfer-timing': 0.2, 'replay-known-fixtures': 0.3,
  'fpl-health': 220, 'probe-freshness': 205, chips: 190, 'gw7-audit-followup-ui': 85,
  'optimizer-reference': 75, 'probe-sample': 95, 'search-corrections': 40,
  'real-deadline-gw7': 25, 'real-deadline-gw10': 25, 'season-lifecycle': 25, probe: 25,
  transfers: 20, 'manager-state-properties': 15, 'inherited-club-limit': 14,
  'probe-refusal-waiver': 1, 'archive-release': 2, 'fpl-archive-stage': 1, 'search-work': 30, 'manager-state-lag': 7, 'ui-club-limit-notice': 4, 'plan-history-scope': 3,
  squad: 2, validate: 1, rules: 1, fpl: 1, 'transfer-state': 1, 'transfer-state-real': 1, 'api-storage-budget': 1,
  'counterfactual-funding': 25,
};

const fileCostName = (test) => path.basename(test, '.test.mjs');
export const mutantCostSeconds = (m) => m.tests.reduce((sum, t) => sum + (FILE_COST_SECONDS[fileCostName(t)] ?? 0), 0);

// Splits the table into `n` shards of similar cost: heaviest mutant first, each
// to the lightest shard, ties by id, so the split is the same on every machine.
export function packShards(mutants, n) {
  const shards = Array.from({ length: n }, () => ({ cost: 0, mutants: [] }));
  const heaviestFirst = [...mutants].sort((a, b) => mutantCostSeconds(b) - mutantCostSeconds(a) || a.id.localeCompare(b.id));
  for (const m of heaviestFirst) {
    const lightest = shards.reduce((best, s) => (s.cost < best.cost ? s : best));
    lightest.cost += mutantCostSeconds(m);
    lightest.mutants.push(m);
  }
  return shards;
}

function parseArgs(argv) {
  const out = { list: false, only: null, shard: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--list') out.list = true;
    else if (a === '--only') out.only = String(argv[++i] || '').split(',').filter(Boolean);
    else if (a.startsWith('--only=')) out.only = a.slice(7).split(',').filter(Boolean);
    else if (a === '--shard') out.shard = parseShard(argv[++i]);
    else if (a.startsWith('--shard=')) out.shard = parseShard(a.slice(8));
    else throw new Error(`unknown argument: ${a}`);
  }
  return out;
}

function parseShard(text) {
  const m = /^(\d+)\/(\d+)$/.exec(String(text));
  const [index, total] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
  if (!(index >= 1 && index <= total)) throw new Error(`--shard expects i/n with 1 <= i <= n, got: ${text}`);
  return { index, total };
}

function copyInto(dest) {
  for (const entry of COPY_PATHS) {
    const src = path.join(REPO_ROOT, entry.path);
    const dst = path.join(dest, entry.path);
    const skip = new Set(entry.skip || []);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(src, dst, {
      recursive: true,
      // Skip only the named directories directly under the copied root; a
      // nested folder that happens to share a name is real content.
      filter: (from) => !skip.has(path.relative(src, from)),
    });
    for (const name of entry.link || []) {
      const target = path.join(src, name);
      if (fs.existsSync(target)) fs.symlinkSync(target, path.join(dst, name), 'dir');
    }
  }
}

// Clone one copy into another, re-creating the node_modules links rather than
// copying through them.
function cloneCopy(from, to) {
  fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true });
}

// The name of the failing test on one TAP line, or null. A `todo` or `skip`
// that fails is not a failure, so it never counts as a kill.
export function failingTestOn(line) {
  const m = /^\s*not ok \d+ - (.*)$/.exec(line);
  if (!m || /\s#\s*(TODO|SKIP)\b/i.test(m[1])) return null;
  return m[1];
}

// `stopOnFailure` ends the run at the first failing test. A mutant needs only
// one test to go red, and running the rest of the file is what took a 4-core
// runner past the job's limit three weeks in a row (ledger row 47). Each run is
// its own process group, because `node --test` starts a child per file and
// killing only the parent left those children running against a file the next
// mutant was about to rewrite.
// Runs still going, so a Ctrl-C or a job cancel takes them with it: being their
// own process group, they no longer hear the terminal's signal.
const liveRuns = new Set();
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => { for (const kill of liveRuns) kill(); process.exit(1); });
}

export function run(cmd, args, cwd, timeoutMs, { stopOnFailure = false } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NODE_OPTIONS: '' } });
    const killGroup = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } };
    liveRuns.add(killGroup);
    let output = '';
    let partial = '';
    const failedTests = [];
    const keep = (d) => { output = (output + d).slice(-20000); };
    child.stdout.on('data', (d) => {
      keep(d);
      if (stopOnFailure && failedTests.length) return;
      partial += d;
      const lines = partial.split('\n');
      partial = lines.pop();
      failedTests.push(...lines.map(failingTestOn).filter(Boolean));
      if (stopOnFailure && failedTests.length) killGroup();
    });
    child.stderr.on('data', keep);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; killGroup(); }, timeoutMs);
    child.on('close', (code) => { clearTimeout(timer); liveRuns.delete(killGroup); resolve({ code, timedOut, output, failedTest: failedTests[0] || null, failedTests }); });
  });
}

// A mutant that loops forever is a kill (the tests did not pass), but it must
// not hold the run hostage. Ten minutes is far above the slowest mapped file.
const RUN_TIMEOUT_MS = 10 * 60 * 1000;

async function runMutant(m, copy) {
  const abs = path.join(copy, m.file);
  const original = fs.readFileSync(abs, 'utf8');
  const count = occurrences(original, m.find);
  if (count !== 1) return { status: 'MISSING', detail: `find occurs ${count} times in ${m.file}` };
  fs.writeFileSync(abs, original.replace(m.find, () => m.replace));
  const started = Date.now();
  try {
    const check = await run(process.execPath, ['--check', abs], copy, 60000);
    if (check.code !== 0) return { status: 'INVALID', detail: check.output.trim().split('\n').slice(0, 4).join(' | ') };
    const res = await run(process.execPath, ['--test', '--test-reporter=tap', ...m.tests], copy, RUN_TIMEOUT_MS, { stopOnFailure: true });
    const seconds = (Date.now() - started) / 1000;
    if (res.timedOut) return { status: 'KILLED', detail: 'timeout', seconds };
    if (res.failedTest) return { status: 'KILLED', detail: '', killedBy: res.failedTest, seconds };
    if (res.code === 0) return { status: 'SURVIVED', detail: '', seconds };
    // No test failed and the runner died anyway (out of memory, a crash): that
    // says nothing about the mutant, so it must not count as a kill.
    return { status: 'INVALID', detail: `runner exited ${res.code} with no failing test`, seconds };
  } finally {
    fs.writeFileSync(abs, original);
  }
}

function printTable(rows) {
  const head = ['id', 'status', 'secs', 'file', 'killed by'];
  const lines = rows.map(r => [r.id, r.status + (r.detail ? ` (${r.detail})` : ''), r.seconds === undefined ? '-' : r.seconds.toFixed(1), r.file.replace(`${APP}/`, ''), (r.killedBy || '-').slice(0, 90)]);
  const widths = head.map((h, i) => Math.max(h.length, ...lines.map(l => String(l[i]).length)));
  const fmt = (l) => l.map((c, i) => String(c).padEnd(widths[i])).join('  ').trimEnd();
  console.log(fmt(head));
  console.log(widths.map(w => '-'.repeat(w)).join('  '));
  for (const l of lines) console.log(fmt(l));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let mutants = MUTANTS;
  if (args.only) {
    const unknown = args.only.filter(id => !MUTANTS.some(m => m.id === id));
    if (unknown.length) throw new Error(`unknown mutant id(s): ${unknown.join(', ')}`);
    mutants = MUTANTS.filter(m => args.only.includes(m.id));
  }
  if (args.shard) mutants = packShards(mutants, args.shard.total)[args.shard.index - 1].mutants;
  if (args.list) {
    for (const m of mutants) console.log(`${m.id}\n  file:   ${m.file}\n  tests:  ${m.tests.join(' ')}\n  guards: ${m.guards}`);
    return 0;
  }

  const t0 = Date.now();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'fpl-mutation-'));
  try {
    const base = path.join(work, 'base');
    copyInto(base);
    // Each mapped test file is itself one process; half the cores keeps the
    // slow optimiser files from starving each other on a laptop and still
    // runs every mutant at once on a 4-core CI runner's worth of work.
    const workers = Math.max(1, Math.min(mutants.length, Math.floor(os.availableParallelism() / 2) || 1));
    const copies = [];
    for (let i = 0; i < workers; i++) {
      const c = path.join(work, `w${i}`);
      cloneCopy(base, c);
      copies.push(c);
    }
    console.log(`mutation-check: ${mutants.length} mutant(s), ${workers} worker(s), working copy ${work}`);

    // The baseline runs on the pristine copy FIRST, and alone: every mapped test
    // file must pass unmutated, or a "kill" proves nothing. It used to run
    // beside the mutants, and on a 4-core runner that starved it past
    // RUN_TIMEOUT_MS, which read as a red baseline on healthy code (2 of 3
    // GitHub runs of one shard, 2026-11-09, ledger row 49).
    const baselineFiles = [...new Set(mutants.flatMap(m => m.tests))];
    const base0 = await run(process.execPath, ['--test', '--test-reporter=tap', ...baselineFiles], base, RUN_TIMEOUT_MS);
    const baselineSeconds = (Date.now() - t0) / 1000;
    if (base0.code !== 0) {
      console.log(`\nBASELINE RED after ${baselineSeconds.toFixed(0)} s: the mapped tests fail on the UNMUTATED copy, so no mutant was run.${base0.timedOut ? ` It hit the ${RUN_TIMEOUT_MS / 60000}-minute limit.` : ''}\nFailing tests:\n${base0.failedTests.map((n) => `  - ${n}`).join('\n') || '  (none named)'}\n${base0.output.slice(-4000)}`);
      return 1;
    }
    console.log(`baseline green in ${baselineSeconds.toFixed(0)} s over ${baselineFiles.length} file(s)`);

    const results = new Map();
    let next = 0;
    await Promise.all(copies.map(async (copy) => {
      while (next < mutants.length) {
        const m = mutants[next++];
        const r = await runMutant(m, copy);
        results.set(m.id, r);
        console.log(`  ${m.id}: ${r.status}${r.detail ? ` (${r.detail})` : ''}${r.seconds === undefined ? '' : ` ${r.seconds.toFixed(1)}s`}${r.killedBy ? ` by: ${r.killedBy.slice(0, 90)}` : ''}`);
      }
    }));

    const rows = mutants.map(m => ({ ...m, ...results.get(m.id) }));
    console.log('');
    printTable(rows);
    const bad = rows.filter(r => r.status !== 'KILLED');
    const killed = rows.length - bad.length;
    console.log(`\n${killed}/${rows.length} killed in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    for (const r of bad) console.log(`\n${r.status}: ${r.id}\n  ${r.guards}\n  ${r.file}\n  tests: ${r.tests.join(' ')}`);
    return bad.length ? 1 : 0;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().then((code) => { process.exitCode = code; }, (err) => { console.error(err); process.exitCode = 1; });
}
