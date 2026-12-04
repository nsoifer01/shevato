// The FPL Planner's health probe: what the app makes of a live payload, and
// whether it is healthy, judged as NAMED INVARIANTS (see
// scripts/evidence-probe.mjs for why it is shaped this way).
//
// Shared by the CLI (scripts/evidence-probe.mjs, any payload, any machine) and
// the scheduled Netlify function (netlify/functions/fpl-health.mjs, every six
// hours against production), so the two can never judge differently. Pure
// apart from the engine's own work: the caller supplies the payloads, the
// clock, where they came from, the previous reading and how to load the
// shipped previous-season asset.

import { buildGameState } from '../../js/engine/normalize.js';
import { buildSquadState, historyCaughtUp } from '../../js/engine/squad.js';
import { buildPlan, projectionRowsFor } from '../../js/engine/planner.js';
import { openingBaselineApplies, resolveGameState } from '../../js/engine/world.js';
import { buildStrength } from '../../js/engine/strength.js';
import { buildProjections } from '../../js/engine/projections.js';
import { seasonEvidence } from '../../js/engine/minutes.js';
import { goalkeeperPositionId, validatePlan } from '../../js/engine/validate.js';
import { gameweekLifecycle } from '../../js/engine/lifecycle.js';
import { assessBaseline } from '../../js/engine/baseline.js';
import { assertShape } from './archive.mjs';
import {
  freeTransferWitnessFailures, chipLedgerFailures, squadReadFailures, planConsistencyFailures,
} from './plan-audit.mjs';
import { DEFAULT_SETTINGS } from '../../js/ui/store.js';
import { spearman } from './archive-scorecard.mjs';
import {
  assessReadiness, projectionVitals, MIN_EVER_PRESENT_START_MEDIAN, MAX_APPEARANCE_INVERSION_SHARE,
  MIN_GROUP_FOR_MINUTES_CHECKS,
} from '../../js/engine/readiness.js';

// One minute past a deadline FPL still names that gameweek as next; it flips
// within minutes. A next deadline more than this far in the past is stale.
export const DEADLINE_GRACE_HOURS = 3;
// readiness.js refusals that judge the projection pool's shape rather than
// the manager's records or the gameweek's lifecycle.
export const POOL_SHAPE_BLOCKS = Object.freeze([
  'projection_implausible', 'projection_collapsed', 'start_rates_pinned',
  'projection_inverted', 'minutes_compressed', 'appearance_inverted',
]);
// Spearman between the engine's gameweek projection and FPL's own ep_next over
// every player with a fixture. Measured 0.835 over all 667 players (0.764 over
// the 421 with minutes) on the live payload before the 2026/27 GW6 deadline
// (2026-10-09, 12h out). Scrambling the projection of a random 10% of the pool
// read 0.765, 25% read 0.603, half 0.377, all of it -0.008. The floor is a
// tripwire for a pipeline that has lost track of WHO is good (a mis-joined id,
// a shuffled column, a minutes model gone wrong), not a quality bar. It cannot
// see a level fault: an order-preserving compression keeps every rank, which
// is what the best-eleven and top-median invariants are for.
export const MIN_EP_NEXT_SPEARMAN = 0.6;
// The seed js/app.js planOptions() hands every plan; with DEFAULT_SETTINGS it
// makes the probe's plan for a real entry the plan a visitor sees.
export const APP_PLAN_SEED = 7;
// How old a FRESH proxy answer may be, per path. An hour for everything the
// app reads to plan (bootstrap, fixtures, the entry, history, transfers and
// the current picks: their TTLs are minutes). A finished gameweek's picks are
// different (2026-10-16): they never change again, so the proxy keeps them a
// day (netlify/functions/lib/fpl-cache.mjs FINISHED_PICKS_TTL_SECONDS, which
// probe-freshness.test.mjs holds this equal to; it is not imported because
// the GitHub workflow checks out apps/fpl-planner alone). The run reads them
// in any week after the monitored manager played a Free Hit (the squad the
// chip reverts to), and holding them to the hour turned the second run of
// that week red on correct data. Finished means before the gameweek the
// bootstrap calls current, the same test the proxy applies.
export const FRESH_PROXY_SECONDS = 3600;
export const FINISHED_PICKS_FRESH_SECONDS = 24 * 3600;
const PICKS_PATH_RE = /^entry\/\d+\/event\/(\d+)\/picks$/;
export function freshLimitSeconds(name, currentEvent) {
  const m = PICKS_PATH_RE.exec(name);
  return m && Number.isInteger(currentEvent) && Number(m[1]) < currentEvent
    ? FINISHED_PICKS_FRESH_SECONDS : FRESH_PROXY_SECONDS;
}

// FPL'S UPDATE AFTER A DEADLINE (2026-10-24). For a while after every deadline
// FPL answers manager reads with a 503 ("The game is being updated."): 17:30
// to 17:57 UTC at GW1 (GW1-RUNBOOK.md, Fact 4), and at the GW8 deadline of
// 2026-10-23 17:30 UTC a GitHub run that started five seconds after it got a
// 503 for the owner's entry and for all 14 managers it sampled. That is FPL's scheduled maintenance, not an
// outage and not ours, and a probe that lands in it measures nothing. The
// window is the proxy's post-deadline hour (netlify/functions/lib/
// fpl-cache.mjs POST_DEADLINE_WINDOW_MS, which probe-freshness.test.mjs holds
// this equal to; not imported, for the sparse checkout reason above). The CLI
// waits it out and then runs every check; the Netlify run, which cannot wait,
// defers to its next hourly invocation. FPL still failing once the window has
// closed fails exactly as before.
export const UPDATE_WINDOW_MS = 60 * 60e3;

/**
 * The update window `nowMs` is in, or null: the most recent of `deadlines`
 * (ISO strings, any order, junk ignored) that has passed, if it passed less
 * than UPDATE_WINDOW_MS ago.
 */
export function updateWindowAt(deadlines, nowMs) {
  let last = null;
  for (const d of deadlines || []) {
    const ms = Date.parse(d);
    if (Number.isFinite(ms) && ms <= nowMs && (last === null || ms > last)) last = ms;
  }
  if (last === null || nowMs - last >= UPDATE_WINDOW_MS) return null;
  return { deadline: new Date(last).toISOString(), until: new Date(last + UPDATE_WINDOW_MS).toISOString() };
}

/**
 * Shape first: everything else assumes it, and a payload without these arrays
 * is an error page in disguise, which must fail as itself rather than as a
 * TypeError three functions deep. Returns the failure messages (empty = ok).
 */
export function payloadShapeFailures(bootstrap, fixtures) {
  const out = [];
  for (const [name, body] of [['bootstrap', bootstrap], ['fixtures', fixtures]]) {
    try { assertShape(name, body); } catch (err) { out.push(err.message); }
  }
  return out;
}

/**
 * The payload resolved exactly as js/app.js resolves it for a first-time
 * visitor. Exported so the CLI's sample of managers (evidence-probe.mjs
 * `--sample`) plans them against the same world runProbe judged.
 */
export async function resolveProbeWorld({ bootstrap, fixtures, fetchedAt, loadShipped }) {
  const first = buildGameState(bootstrap, fixtures, { fetchedAt });
  const shipped = openingBaselineApplies(first) ? await loadShipped() : null;
  const { gameState, resolution } = resolveGameState(first, { bootstrap, fixtures, fetchedAt, kept: null, shipped });
  return { first, gameState, resolution };
}

/**
 * One real manager's squad state, read as the app reads it for the gameweek
 * the app plans, and judged against FPL's own witnesses. Throws when the
 * squad cannot be read. Shared by runProbe (the monitored entry) and the CLI's
 * sample, so every manager is judged by the same code.
 *
 * @param {object} p.entry  `{ id, entry, history, transfers, picks, revertPicks }`
 * @returns {{ squadState, verdict }}
 */
export function entrySquadVerdict({ entry, gameState, bootstrap, gw }) {
  const rules = gameState.rules;
  const planGw = gameState.nextEvent ?? gameState.currentEvent ?? gw;
  const squadState = buildSquadState({
    entry: entry.entry, history: entry.history, transfers: entry.transfers,
    picks: entry.picks, revertPicks: entry.revertPicks || null, gameState, gw: planGw,
  });
  // The history the engine replayed, so a witness never disagrees with
  // the planner over a week the picks have and the history does not yet.
  const history = historyCaughtUp(entry.history, entry.picks);
  const verdict = {
    id: entry.id,
    gw: planGw,
    freeTransfers: squadState.freeTransfers,
    offered: squadState.chipsAvailable || [],
    witness: freeTransferWitnessFailures({ history, rules }),
    chips: chipLedgerFailures({ bootstrap, history, offered: squadState.chipsAvailable, gw: planGw }),
    squad: squadReadFailures({ squadState, picks: squadState.freeHitGw ? entry.revertPicks : entry.picks, rules }),
    planned: false,
    consistency: [],
  };
  return { squadState, verdict };
}

/**
 * One plan build, timed on the wall clock and in process CPU time over the
 * same span. Diagnostic only: nothing judges either number. buildPlan does no
 * I/O, so wall well above CPU means the process was waiting for a CPU, and
 * both rising together means slower hardware or more work; neither names the
 * infrastructure cause. process.cpuUsage counts every thread (GC and JIT
 * included), so CPU can exceed wall.
 */
export async function timePlan(build) {
  const c0 = process.cpuUsage();
  const t0 = performance.now();
  const plan = await build();
  const wallMs = performance.now() - t0;
  const cpu = process.cpuUsage(c0);
  return { plan, wallMs, cpuMs: (cpu.user + cpu.system) / 1000 };
}

/**
 * That manager planned exactly as the app plans him (DEFAULT_SETTINGS and
 * the app's seed), validated, and held to its own numbers. Fills
 * `verdict.planned` and `verdict.consistency`.
 */
export async function planEntryVerdict({ gameState, squadState, verdict }) {
  const rules = gameState.rules;
  const { plan, wallMs, cpuMs } = await timePlan(() => buildPlan({
    gameState, squadState,
    options: { horizon: DEFAULT_SETTINGS.horizon, risk: DEFAULT_SETTINGS.risk, seed: APP_PLAN_SEED },
  }));
  const planVerdict = validatePlan(plan.current, squadState, gameState, rules);
  verdict.planned = true;
  verdict.consistency = planConsistencyFailures({ bundle: plan, squadState, rules });
  return { plan, planVerdict, seconds: wallMs / 1000, cpuSeconds: cpuMs / 1000 };
}

/** The named checks one manager's verdict makes, in runProbe's words. */
export function entryVerdictChecks(e, rules) {
  const said = (list) => (list.length ? list.slice(0, 4).join('; ') : 'holds');
  const out = [
    { name: `entry ${e.id}: the free-transfer replay reproduces every hit FPL charged`, ok: !e.witness.length, saw: said(e.witness),
      expected: 'event_transfers_cost equal to 4 x max(0, transfers - free) in every gameweek (0 under a Wildcard or Free Hit)' },
    { name: `entry ${e.id}: the chips offered are the ones left in their half`, ok: !e.chips.length, saw: said(e.chips),
      expected: 'the bootstrap chip windows less history.chips' },
    { name: `entry ${e.id}: the squad, bank and value read agree with FPL`, ok: !e.squad.length, saw: said(e.squad),
      expected: `${rules.squadSize} players, FPL's bank, no value_mismatch` },
  ];
  if (e.planned) {
    out.push({ name: `entry ${e.id}: the plan agrees with its own numbers`, ok: !e.consistency.length, saw: said(e.consistency),
      expected: 'no runner-up above it, money, free transfers and headline consistent' });
  }
  return out;
}

/**
 * Judge one payload pair.
 *
 * @param {object} p
 * @param {object} p.bootstrap, p.fixtures  the payloads (shape already checked)
 * @param {string} p.fetchedAt             when they were read
 * @param {string|null} p.now              the clock freshness is judged at (null: skip)
 * @param {'proxy'|'fpl'|'files'} p.source where they came from
 * @param {object} [p.responses]           response headers by endpoint, for the proxy checks
 * @param {object|null} [p.prev]           the previous reading, for change detection
 * @param {() => Promise<object|null>} p.loadShipped  the shipped previous-season asset
 * @param {object|null} [p.entry]  a real manager to plan, as the app reads him:
 *   `{ id, entry, history, transfers, picks, revertPicks }`, or `{ id, error }`
 *   when his payloads could not be read. `picks: null` (pre-season) falls back
 *   to the built squad.
 * @param {boolean} [p.planEntry]  plan that manager (true) or only check his
 *   squad state and plan the built squad (false: the Netlify run's budget)
 * @returns {Promise<{ reading, checks, readiness, blocked, failed, usable, lines }>}
 */
// A stale copy FPL's edge refused, in a run where FPL still answered the proxy.
// On 2026-11-05, 11-06 and 11-09 one Fastly node (cache-iad-*) answered 403 to
// two or three of a run's parallel reads, the proxy served its last copy marked
// stale exactly as designed, the rest of the run was fetched fresh, FPL answered
// the run's own direct request 200 in about 30 ms, and the next hourly probe
// passed. The re-read cannot recover it, because two refusals are a corroborated
// refusal and the proxy honours that for 120 s. Whether a refusal is an incident
// is refusalCheck's question (REFUSAL_ALERT_MINUTES), so this one is reported
// and not failed, ONCE: a waived run is rechecked within the hour like a red
// one, and a second waived run in a row fails (allowRefusalWaiver, set by
// runScheduledProbe), so a refusal that lasts is an incident. A real block is
// red at once: nothing in the run was fetched fresh, so there is no proof FPL
// was answering. A `miss` the CDN replayed (an Age header) proves nothing about
// now, so it does not count. The run's own direct request to FPL answering 2xx
// (`fplAnswered`, fpl-health-run.mjs) is the same proof: on 2026-12-04 at 00:41
// one node refused three reads in under three seconds, every other read was a
// fresh cache HIT, so no miss proved anything, and FPL answered the direct
// request 200 in 64 ms (#708).
export const FPL_REFUSAL_CAUSES = ['refused', 'backoff'];
export function refusedWhileFplAnswered(headers, responses, { fplAnswered = false } = {}) {
  if (headers.get('x-fpl-stale') !== 'true' || !FPL_REFUSAL_CAUSES.includes(headers.get('x-fpl-upstream'))) return false;
  if (fplAnswered) return true;
  return Object.values(responses).some((r) => r.get('x-fpl-cache') === 'miss' && r.get('x-fpl-stale') !== 'true' && !(Number(r.get('age')) > 0));
}

export async function runProbe({ bootstrap, fixtures, fetchedAt, now = null, source, responses = {}, prev = null, loadShipped, entry = null, planEntry = true, allowRefusalWaiver = false, fplAnswered = false }) {
  const { first, gameState, resolution } = await resolveProbeWorld({ bootstrap, fixtures, fetchedAt, loadShipped });
  const rules = gameState.rules;

  const evidence = seasonEvidence(gameState);
  const lifecycle = gameweekLifecycle(gameState);
  // The payload's own completeness, before any prior is attached.
  const baseline = assessBaseline(first);
  const gw = lifecycle.planGw ?? gameState.nextEvent ?? gameState.currentEvent ?? 1;

  /* ------------------------------------------------------------ the reading */

  // Everything the invariants are judged on, gathered once so the printed report
  // and the recorded baseline cannot describe different runs.
  const reading = {
    at: new Date().toISOString(),
    season: rules.season,
    pool: gameState.players.size,
    phase: lifecycle.phase,
    gw,
    clubsPlayed: lifecycle.clubsPlayed,
    clubsTotal: lifecycle.clubsTotal,
    evidenceKind: evidence.kind,
    evidenceUsable: evidence.usable,
    prior: resolution && resolution.snapshot ? `${resolution.origin} (${resolution.source})` : null,
    denominator: evidence.teamMatches,
    activeShare: baseline.activeShare,
    startsPerActive: baseline.startsPerActive,
    baselineComplete: baseline.complete,
    finishedGameweeks: gameState.events.filter(e => e.finished).length,
  };

  // The real manager's squad state, read exactly as the app reads it for the
  // gameweek the app plans, and judged against FPL's own witnesses. Cheap (no
  // plan), and independent of whether the payload can be projected from.
  let realSquad = null;
  let entryVerdict = null;
  let entryError = entry && entry.error ? entry.error : null;
  if (entry && !entry.error && entry.picks) {
    try {
      ({ squadState: realSquad, verdict: entryVerdict } = entrySquadVerdict({ entry, gameState, bootstrap, gw }));
      reading.entry = { id: entry.id, gw: entryVerdict.gw, freeTransfers: realSquad.freeTransfers };
    } catch (err) {
      entryError = `reading the squad threw: ${err && err.message ? err.message : String(err)}`;
    }
  }

  let vitals = null;
  let captainPosition = null;
  let medianStart = null;
  let pinnedHigh = null;

  let projectionError = null;
  let unprojected = null;
  let epSpearman = null;
  let epCompared = 0;
  let planVerdict = null;
  let planSeconds = null;
  let planCpuSeconds = null;
  let projections = null;

  if (evidence.usable) {
    try {
      const strength = buildStrength(gameState, { asOfGw: gw });
      projections = buildProjections({ gameState, strength, gwFrom: gw, gwTo: gw });
    } catch (err) {
      projectionError = err && err.message ? err.message : String(err);
    }
    if (projections) {
      // Every player in the pool gets a row, finite and non-negative, blank
      // gameweeks included (a blank is 0, not a missing row).
      unprojected = [];
      for (const p of gameState.players.values()) {
        const row = projections.get(p.id, gw);
        if (!row || !Number.isFinite(row.xPoints) || row.xPoints < 0) unprojected.push(p.webName || p.id);
      }
      // FPL's ep_next is for its own next event; compare only when that is the
      // gameweek being planned.
      const nextId = (bootstrap.events.find((e) => e.is_next) || {}).id;
      if (nextId === gw) {
        const ep = new Map(bootstrap.elements.map((e) => [e.id, Number(e.ep_next)]));
        const xs = []; const ys = [];
        for (const [id, list] of projections.byPlayer) {
          const r = list.find((x) => x.gw === gw);
          if (!r || !r.fixtures.length || !Number.isFinite(ep.get(id))) continue;
          xs.push(r.xPoints); ys.push(ep.get(id));
        }
        epCompared = xs.length;
        epSpearman = spearman(xs, ys);
      }
    }
  }
  reading.epNextSpearman = epSpearman;

  if (evidence.usable && projections) {
    vitals = projectionVitals(projectionRowsFor(projections, gw, gameState));

    const owned = [...gameState.players.values()]
      .sort((a, b) => b.selectedByPercent - a.selectedByPercent)
      .slice(0, 260);
    const ps = [];
    for (const p of owned) {
      const row = projections.get(p.id, gw);
      if (row && Number.isFinite(row.pStart)) ps.push(row.pStart);
    }
    ps.sort((a, b) => a - b);
    medianStart = ps.length ? ps[Math.floor(ps.length / 2)] : null;
    pinnedHigh = ps.filter(v => v >= 0.9999).length;

    // A REAL manager, planned exactly as the app plans him, when the caller
    // asks for it (`planEntry`): his plan is what every manager-state defect
    // of 2026/27 reached the owner through. A manager holding a Wildcard and a
    // Free Hit costs about three times the built squad's plan (4.5 s against
    // 1.4 s of CPU locally, measured 2026-10-16), which Netlify's 30-second
    // limit cannot carry, so the scheduled function checks his squad state
    // below and plans the built squad, and the GitHub workflow plans him.
    const planReal = !!(realSquad && planEntry);
    let plan;
    if (planReal) {
      ({ plan, planVerdict, seconds: planSeconds, cpuSeconds: planCpuSeconds } = await planEntryVerdict({ gameState, squadState: realSquad, verdict: entryVerdict }));
    } else {
      const squadState = buildSquadState({ entry: null, history: null, transfers: null, picks: null, gameState, gw });
      const timed = await timePlan(() => buildPlan({ gameState, squadState, options: { horizon: 3 } }));
      plan = timed.plan;
      planSeconds = timed.wallMs / 1000;
      planCpuSeconds = timed.cpuMs / 1000;
      planVerdict = validatePlan(plan.current, squadState, gameState, rules);
    }
    const captain = gameState.players.get(plan.current.captain);
    captainPosition = captain ? captain.position : null;
    reading.planXp = plan.current.xPointsGw;
    reading.captain = captain ? captain.webName : null;
    reading.chip = plan.current.chip || 'hold';
    reading.transfers = (plan.current.transfersOut || []).length;
  }

  reading.best11 = vitals && !vitals.empty ? vitals.best11 : null;
  reading.topMedianGap = vitals && !vitals.empty ? vitals.topMedianGap : null;
  reading.everPresent = vitals && !vitals.empty ? vitals.everPresentCount : null;
  reading.everPresentStartMedian = vitals && !vitals.empty ? vitals.everPresentStartMedian : null;
  reading.appearanceInversionShare = vitals && !vitals.empty ? vitals.appearanceInversionShare : null;
  reading.medianStart = medianStart;
  reading.pinnedHigh = pinnedHigh;

  const readiness = assessReadiness({
    evidence, lifecycle, vitals,
    baseline: { source: gameState.baselineSource, rates: gameState.baselineRates },
  });
  reading.readiness = readiness.level;

  /* --------------------------------------------------------- the invariants */

  // Each one is a claim about football or about the pipeline, named so a failure
  // says WHICH claim broke rather than that a number left a range.
  const checks = [];
  const waived = [];
  const check = (name, ok, saw, expected, { skip = false } = {}) => {
    checks.push({ name, ok: skip ? null : !!ok, saw, expected });
  };

  check('season identity is stable',
    !prev || prev.season === reading.season,
    reading.season, prev ? `unchanged from ${prev.season}` : 'no prior reading');

  check('the pool is a whole league',
    reading.pool > 300,
    `${reading.pool} players`, 'more than 300');

  // A payload that is not a complete season in its own right may still be
  // projected from once this season has enough matches of its own, which is
  // exactly what `current-season` means: seasonEvidence returns it only for a
  // complete payload or once every club has played three matches. Until
  // 2026-09-13 this check failed on every healthy in-season payload from the day
  // the baseline retired, so the probe was red whether the pipeline was broken or
  // not, and a red that never turns green is not a signal.
  check('the totals describe a season, or are refused',
    reading.baselineComplete || !reading.evidenceUsable || reading.evidenceKind === 'current-season',
    `complete=${reading.baselineComplete} usable=${reading.evidenceUsable} kind=${reading.evidenceKind}`,
    'an incomplete payload is refused unless this season has enough matches of its own');

  // Once a gameweek has finished the totals cannot be last season's: FPL clears
  // them when GW1 goes current, and the probe builds its game state without a
  // baseline, so nothing can have put the payload into that shape on purpose.
  // This is the reading that was wrong in every match window of GW4 of 2026/27.
  check('an in-season payload is not read as last season',
    !(reading.finishedGameweeks > 0 && reading.evidenceKind === 'previous-season'),
    `${reading.evidenceKind} with ${reading.finishedGameweeks} finished gameweeks`,
    'previous-season only before the first gameweek has finished');

  check('the start-rate denominator matches the season the totals belong to',
    reading.evidenceKind !== 'previous-season' || reading.denominator === rules.totalEvents,
    `${reading.evidenceKind} over ${reading.denominator}`,
    `previous-season totals read over ${rules.totalEvents}`);

  if (evidence.usable) {
    check('start rates keep a real spread',
      medianStart !== null && medianStart > 0.25 && medianStart < 0.95,
      medianStart === null ? 'none' : medianStart.toFixed(3), 'median between 0.25 and 0.95');

    check('no player is a certain starter on thin evidence',
      pinnedHigh === 0 || reading.denominator > 5,
      `${pinnedHigh} pinned at 1.000 over ${reading.denominator} matches`,
      'nothing pinned while the denominator is tiny');

    check('the projection pool has not collapsed',
      vitals && vitals.topMedianGap >= 1.0,
      vitals ? vitals.topMedianGap.toFixed(2) : 'n/a', 'best minus median at least 1.0');

    check('a legal eleven scores like a football team',
      vitals && vitals.best11 > 30 && vitals.best11 < 100,
      vitals ? vitals.best11.toFixed(1) : 'n/a', 'between 30 and 100');

    // The 2026-09-16 audit's two findings, which no aggregate above could see:
    // regulars read as rotation risks, and read as less likely to play than
    // substitutes. They only apply once clubs have played twice and the groups
    // are big enough to have a median (readiness.js).
    const minutesJudged = vitals && vitals.everPresentCount >= MIN_GROUP_FOR_MINUTES_CHECKS;
    check('players who have started every match are read as starters',
      !minutesJudged || vitals.everPresentStartMedian >= MIN_EVER_PRESENT_START_MEDIAN,
      minutesJudged ? `median ${vitals.everPresentStartMedian.toFixed(3)} over ${vitals.everPresentCount}` : 'n/a',
      `median start probability at least ${MIN_EVER_PRESENT_START_MEDIAN}`, { skip: !minutesJudged });
    check('nobody who starts every match is less likely to play than a substitute',
      !minutesJudged || !(vitals.appearanceInversionShare >= MAX_APPEARANCE_INVERSION_SHARE),
      minutesJudged && vitals.appearanceInversionShare !== null ? `${(vitals.appearanceInversionShare * 100).toFixed(0)}% below the bench median` : 'n/a',
      `under ${MAX_APPEARANCE_INVERSION_SHARE * 100}%`, { skip: !minutesJudged || vitals.appearanceInversionShare === null });

    check('the captain is not a goalkeeper',
      captainPosition !== goalkeeperPositionId(rules),
      reading.captain, 'an outfield player');

    // THE ONE THE OLD PROBE COULD NOT MAKE. A projection that moves a long way
    // without the football moving is the signature of a pipeline fault, and it is
    // invisible to any absolute threshold.
    if (prev && Number.isFinite(prev.best11) && Number.isFinite(reading.best11)) {
      const drift = Math.abs(reading.best11 - prev.best11) / Math.max(1, prev.best11);
      const explained = prev.evidenceKind !== reading.evidenceKind || prev.season !== reading.season;
      check('the best eleven has not moved without a reason',
        drift < 0.25 || explained,
        `${prev.best11.toFixed(1)} -> ${reading.best11.toFixed(1)} (${(drift * 100).toFixed(0)}%)`,
        'less than 25% between readings, unless the classification changed');
    }
  }

  /* ------------------------------------------- freshness and the pipeline */

  const nowIso = now || (source === 'files' ? null : fetchedAt);
  const nextEvent = bootstrap.events.find((e) => e.is_next) || null;
  if (nowIso) {
    const lagHours = nextEvent ? (Date.parse(nowIso) - Date.parse(nextEvent.deadline_time)) / 3600e3 : null;
    check('the next deadline is in the future',
      !nextEvent ? bootstrap.events.every((e) => e.finished) : lagHours < DEADLINE_GRACE_HOURS,
      nextEvent ? `GW${nextEvent.id} deadline ${nextEvent.deadline_time}` : 'no next event',
      `after ${nowIso}, or under ${DEADLINE_GRACE_HOURS}h past it while FPL rolls over`);
  }
  // A postponed match leaves its gameweek with event null, so it never appears
  // here; anything that does is a fixture list older than the bootstrap.
  const finishedIds = new Set(bootstrap.events.filter((e) => e.finished).map((e) => e.id));
  const unplayed = fixtures.filter((f) => finishedIds.has(f.event) && !f.finished && !f.finished_provisional);
  check('every fixture of a finished gameweek has been played',
    unplayed.length === 0,
    unplayed.length ? `${unplayed.length} unplayed, first ${unplayed[0].id} in GW${unplayed[0].event}` : 'all played',
    'the fixture list agrees with the events (postponed matches carry no gameweek)');

  if (evidence.usable) {
    check('projections build for every player',
      !projectionError && unprojected && unprojected.length === 0,
      projectionError ? `threw: ${projectionError}` : `${unprojected.length} without a finite row${unprojected.length ? ` (${unprojected.slice(0, 5).join(', ')})` : ''}`,
      `a finite, non-negative GW${gw} projection for all ${reading.pool}`);
    check("the projections rank-correlate with FPL's ep_next",
      epSpearman === null || epSpearman >= MIN_EP_NEXT_SPEARMAN,
      epSpearman === null ? 'n/a' : `Spearman ${epSpearman.toFixed(3)} over ${epCompared}`,
      `at least ${MIN_EP_NEXT_SPEARMAN}`, { skip: epSpearman === null });
    if (planVerdict) {
      check(entryVerdict && entryVerdict.planned ? `the plan for entry ${entryVerdict.id} passes validatePlan` : 'the plan for a built squad passes validatePlan',
        planVerdict.ok,
        planVerdict.ok ? `valid, built in ${planSeconds.toFixed(1)}s` : planVerdict.violations.map((v) => v.code).join(', '),
        'no violations');
    }
  }
  if (entryVerdict) {
    for (const c of entryVerdictChecks(entryVerdict, rules)) check(c.name, c.ok, c.saw, c.expected);
  }
  if (entryError) {
    check(`the proxy serves entry ${entry.id}`, false, entryError, 'HTTP 200 for entry, history, transfers and picks, and a squad read from them');
  }

  // The proxy's own promises (README, "The data layer"): browsers never cache
  // it, a stale copy says so, and a fresh copy is minutes old, not hours (a
  // finished gameweek's picks: within their day, freshLimitSeconds).
  if (source === 'proxy') {
    const currentEvent = (bootstrap.events.find((e) => e.is_current) || {}).id;
    for (const [name, h] of Object.entries(responses)) {
      const waive = allowRefusalWaiver && refusedWhileFplAnswered(h, responses, { fplAnswered });
      if (waive) waived.push(name);
      const age = Number(h.get('x-fpl-age-seconds')) + (Number(h.get('age')) || 0);
      const cc = String(h.get('cache-control') || '');
      const limit = freshLimitSeconds(name, currentEvent);
      check(`the proxy serves ${name} fresh and uncached by browsers`,
        cc.includes('no-store') && h.get('x-fpl-stale') !== 'true' && Number.isFinite(age) && age < limit,
        `cache-control "${cc}", stale ${h.get('x-fpl-stale')}, age ${age}s`,
        `no-store, not stale, under ${limit === FRESH_PROXY_SECONDS ? 'an hour' : `${limit / 3600} hours`} old`,
        { skip: waive });
    }
  }

  check('the readiness ladder agrees with the evidence',
    !(readiness.allow.chips && !evidence.usable),
    `${readiness.level}`, 'a chip is never licensed on unusable evidence');

  // The other direction. A pool-shape block on this season's own evidence
  // withholds advice from EVERY manager, so it is an incident whichever way it
  // is wrong: the data broke, or the check misread a real week. GW10 2026/27
  // was the second (ledger row 44): `projection_inverted` held the app at
  // `display` for five days (31 October to 5 November) while every check here
  // passed, because this probe only ever asked whether the ladder licensed too
  // much.
  const shapeBlocks = evidence.usable && evidence.kind === 'current-season'
    ? readiness.blocked.filter((b) => POOL_SHAPE_BLOCKS.includes(b.code))
    : [];
  check("the pool's shape does not withhold the plan",
    shapeBlocks.length === 0,
    shapeBlocks.length ? `${readiness.level}, blocked ${shapeBlocks.map((b) => b.code).join(', ')}` : `${readiness.level}`,
    'no pool-shape refusal on current-season evidence', { skip: !evidence.usable });

  const lines = [];
    lines.push(`season          ${rules.season}`);
    lines.push(`players         ${reading.pool}`);
    lines.push(`lifecycle       ${lifecycle.phase}   gw ${lifecycle.gw} -> planning ${gw}   clubs played ${lifecycle.clubsPlayed}/${lifecycle.clubsTotal}`);
    lines.push(`evidence        ${evidence.kind}   usable=${evidence.usable}   denominator ${evidence.teamMatches}   prior ${reading.prior || 'none'}`);
    lines.push(`baseline        complete=${baseline.complete}   ${baseline.active}/${baseline.pool} with minutes (${(baseline.activeShare * 100).toFixed(1)}%)   ${baseline.startsPerActive.toFixed(1)} starts each`);
    if (evidence.message) lines.push(`note            ${evidence.message}`);
    lines.push(`readiness       ${readiness.level}   display=${readiness.allow.display} lineup=${readiness.allow.lineup} transfers=${readiness.allow.transfers} chips=${readiness.allow.chips}`);
    for (const b of readiness.blocked) lines.push(`                blocked ${b.code} (ceiling ${b.ceiling})`);
    if (evidence.usable) {
      const planned = entryVerdict && entryVerdict.planned;
      lines.push(`plan            ${planned ? `entry ${entryVerdict.id}` : 'built squad'}   ${reading.planXp.toFixed(1)} xP for GW${planned ? entryVerdict.gw : gw}   captain ${reading.captain}   chip ${reading.chip}   transfers ${reading.transfers}   built in ${planSeconds.toFixed(1)}s (CPU ${planCpuSeconds.toFixed(1)}s)`);
      if (entryVerdict) lines.push(`entry           ${entryVerdict.id}   GW${entryVerdict.gw}   free transfers ${entryVerdict.freeTransfers}   chips ${entryVerdict.offered.join(', ') || 'none'}`);
      if (epSpearman !== null) lines.push(`ep_next         Spearman ${epSpearman.toFixed(3)} over ${epCompared} players with a GW${gw} fixture`);
      lines.push(`pool            best-11 ${reading.best11.toFixed(1)}   top-median gap ${reading.topMedianGap.toFixed(2)}   median start ${medianStart.toFixed(3)}   pinned ${pinnedHigh}`);
      if (reading.everPresent) {
        const share = reading.appearanceInversionShare;
        lines.push(`regulars        ${reading.everPresent} started every match   median start ${reading.everPresentStartMedian.toFixed(3)}   below bench appearance ${share === null ? 'n/a' : `${(share * 100).toFixed(0)}%`}`);
      }
    }
    lines.push('');
    for (const c of checks) {
      if (c.ok === null) continue;
      lines.push(`${c.ok ? 'ok  ' : 'FAIL'}  ${c.name}`);
      if (!c.ok) lines.push(`        saw ${c.saw}, expected ${c.expected}`);
    }
  const failed = checks.filter((c) => c.ok === false);
  lines.push('');
  if (failed.length) {
    lines.push(`PROBLEM: ${failed.length} invariant${failed.length === 1 ? '' : 's'} failed`);
    for (const f of failed) lines.push(`  - ${f.name}: saw ${f.saw}, expected ${f.expected}`);
  } else if (!evidence.usable) {
    lines.push('OK: the payload is refused, which is the designed behaviour, and every invariant that applies holds.');
  } else {
    lines.push('OK: every invariant holds.');
  }
  // Diagnostic only (timePlan): null when no plan was built.
  const planTiming = planSeconds === null ? null : { wallMs: Math.round(planSeconds * 1000), cpuMs: Math.round(planCpuSeconds * 1000) };
  return { reading, checks, waived, readiness: readiness.level, blocked: readiness.blocked, failed, usable: evidence.usable, lines, planTiming };
}
