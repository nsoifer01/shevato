// Offline paired diagnostic. One intervention per independent start window.
// The first strictly matched opportunity is selected from deadline projections.
import { loadSeason, loadRules, previousSeason } from './backtest.mjs';
import { replaySeason } from '../js/engine/backtest.js';
import { classifyDelayed, observeTiming, packageExecutionDeadline, replayCandidate, ROLL } from './lib/timing-diagnostic.mjs';

const [season, risk = 'balanced', chips = 'off', lead = '0', seed = '1', onlyFrom] = process.argv.slice(2);
if (!season || !['on', 'off'].includes(chips) || !['0', '3'].includes(lead) || !['1', '2', '3'].includes(seed)) {
  throw new Error('usage: timing-diagnostic.mjs SEASON [risk] [off|on] [0|3] [1|2|3] [window-start]');
}
const dataset = loadSeason(season);
const priorDataset = loadSeason(previousSeason(season));
const loadedRules = loadRules(season);
const rules = chips === 'on' ? loadedRules : { ...loadedRules, chips: [] };
const base = { seed: Number(seed), risk, priorDataset, fixtureLead: Number(lead), planOptions: { futureTransfers: true } };
const replay = opts => replaySeason({ dataset, season, strategy: 'planner', rules, opts: { ...base, ...opts } });
const brief = p => ({
  points: p.netPoints, gross: p.points, hits: p.hits, hitPoints: p.hitCostPoints,
  transfers: p.transfers, chip: p.chip, bank: p.bankTenths, ft: p.freeTransfers,
  ftNext: p.decision.freeTransfersAfter, objective: p.objective,
});
const totals = rows => rows.reduce((out, row) => {
  out.net += row.netPoints;
  out.gross += row.points;
  out.transfers += row.transfers;
  out.hits += row.hits;
  out.hitPoints += row.hitCostPoints;
  out.chips += Number(Boolean(row.chip));
  return out;
}, { net: 0, gross: 0, transfers: 0, hits: 0, hitPoints: 0, chips: 0 });

for (const [gwFrom, gwTo] of [[1, 13], [14, 26], [27, 38]]) {
  if (onlyFrom && gwFrom !== Number(onlyFrom)) continue;
  let selected = null;
  const screening = { checked: 0, strict: 0, noContinuationStrict: 0, legacyAgrees: 0 };
  const control = await replay({ gwFrom, gwTo, onPlanBundle(context) {
    if (context.gw >= gwTo) return;
    const matched = observeTiming(context);
    if (!matched) return;
    screening.checked++;
    const noContinuation = observeTiming(context, { continuation: 'none' });
    screening.noContinuationStrict += Number(noContinuation?.comparison?.reverse ?? false);
    if (!matched.comparison?.reverse) return;
    screening.strict++;
    screening.legacyAgrees += Number(matched.roll.objective.total > matched.now.objective.total);
    selected ??= {
      gw: context.gw, state: structuredClone(context.squadState), matched,
      players: new Map([...matched.now.plan.transfersIn, ...matched.now.plan.transfersOut]
        .map(id => [id, {
          status: context.gameState.players.get(id)?.status,
          xPoints: context.projections.get(id, context.gw + 1)?.xPoints,
        }])),
    };
  } });
  const config = { season, risk, chips, lead: Number(lead), seed: Number(seed), gwFrom, gwTo };
  if (!selected) {
    console.log(JSON.stringify({ config, screening, control: totals(control.gws), durationMs: control.durationMs }));
    continue;
  }
  const { gw, state, matched, players } = selected;
  const packageMoves = matched.now.plan;
  const records = {};
  for (const arm of ['commit', 'replan']) {
    const execution = {};
    const result = await replay({
      gwFrom: gw, gwTo, startSquad: state,
      selectReplayPlan(context) {
        if (context.gw === gw) return replayCandidate(context, ROLL).plan;
        if (context.gw !== gw + 1) return null;
        const forced = replayCandidate(context, packageMoves);
        const chosen = context.bundle.current;
        Object.assign(execution, classifyDelayed({ forced, chosen, packageMoves,
          moneyChanged: JSON.stringify(forced.money) !== JSON.stringify(matched.now.money),
        }), {
          proposal: forced.money, forced: forced.objective, original: chosen.objective,
          normalScorePoints: chosen.xPointsNet, forcedScorePoints: forced.plan?.xPointsNet,
          ftBefore: context.squadState.freeTransfers,
          evidenceChanges: [...players].map(([id, before]) => ({
            id, before, after: { status: context.gameState.players.get(id)?.status, xPoints: context.projections.get(id, context.gw)?.xPoints },
          })),
        });
        if (arm === 'commit' && execution.outcome !== 'executed' && forced.plan && !forced.plan.hits) {
          execution.outcome = 'executed';
          return forced.plan;
        }
        return null;
      },
    });
    execution.eventuallyExecutedGw = packageExecutionDeadline(result.gws.slice(1), packageMoves);
    records[arm] = { execution, durationMs: result.durationMs, first: brief(result.gws[0]),
      next: brief(result.gws[1]), total: totals(result.gws), remaining: totals(result.gws.slice(1)) };
  }
  const controlTail = control.gws.filter(row => row.gw >= gw);
  console.log(JSON.stringify({ config, screening, control: totals(control.gws), durationMs: control.durationMs,
    intervention: { gw, targetGw: gw + 1, out: packageMoves.transfersOut, in: packageMoves.transfersIn,
      immediate: { ...matched.now.objective, thisWeek: matched.now.plan.xPointsNet },
      roll: { ...matched.roll.objective, thisWeek: matched.roll.plan.xPointsNet }, finance: matched.now.money, ftBefore: state.freeTransfers,
      matched: matched.comparison, control: { first: brief(controlTail[0]), next: brief(controlTail[1]),
        total: totals(controlTail), remaining: totals(controlTail.slice(1)) }, ...records } }));
}
