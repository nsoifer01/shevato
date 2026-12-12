import * as planner from '../../js/engine/planner.js';
import { compareTransferTiming } from './transfer-timing.mjs';
import { validatePlan } from '../../js/engine/validate.js';
const { bankedValueOf, planFromScored, resolveOptions, scoreCandidate } = planner;

export const ROLL = { transfersIn: [], transfersOut: [] };

export function replayCandidate(context, moves) {
  if (!planFromScored) throw new Error("Apply the offline transfer timing patch in a disposable checkout first.");
  const { bundle, gameState, squadState, projections, rules, gw } = context;
  const { transfersIn, transfersOut } = moves;
  const owned = new Map(squadState.picks.map(pick => [pick.playerId, pick]));
  if (transfersOut.some(id => !owned.has(id)) || transfersIn.some(id => owned.has(id) || !gameState.players.has(id))) {
    return { reason: 'membership' };
  }
  const money = {
    bankBefore: squadState.bankTenths,
    outgoing: transfersOut.map(id => ({ id, purchase: owned.get(id).purchaseTenths, sell: owned.get(id).sellingTenths })),
    incoming: transfersIn.map(id => ({ id, price: gameState.players.get(id).nowCost })),
  };
  money.bankAfter = money.bankBefore + money.outgoing.reduce((sum, pick) => sum + pick.sell, 0)
    - money.incoming.reduce((sum, pick) => sum + pick.price, 0);
  if (money.bankAfter < 0) return { reason: 'unaffordable', money };
  const cfg = resolveOptions(bundle.planOptions, rules, gw);
  const candidate = {
    transfersOut, transfersIn,
    squad: [...owned.keys()].filter(id => !transfersOut.includes(id)).concat(transfersIn),
  };
  const scored = scoreCandidate({ candidate, chip: null, squadState, projections, gameState, rules, cfg, gw });
  if (!scored) return { reason: 'hit-limit', money };
  const plan = planFromScored(scored, { squadState, gameState, rules, cfg, gw, certainty: 'current' });
  const validation = validatePlan(plan, squadState, gameState, rules);
  if (!validation.ok) return { reason: 'illegal', violations: validation.violations.map(v => v.code), money };
  return {
    plan, scored, money, cfg,
    objective: {
      total: scored.objective, points: scored.trajectory.total, hits: scored.acct.hitCostPoints,
      variance: cfg.variancePreference * plan.sd, chip: scored.chipBonus,
      banked: bankedValueOf(scored.acct.freeTransfersNextGw, cfg.rollBonus),
    },
  };
}

export function observeTiming(context, { continuation = 'matched', strict = true } = {}) {
  const { bundle, gameState, squadState, projections, rules, gw } = context;
  const incumbent = bundle.current;
  if (!incumbent.transferCount || incumbent.chip || incumbent.hits || gw >= rules.totalEvents
    || !Number.isFinite(squadState.freeTransfers) || !squadState.picks.length) return null;
  const now = replayCandidate(context, incumbent);
  const roll = replayCandidate(context, ROLL);
  if (!now.plan || !roll.plan) return null;
  const comparison = compareTransferTiming({
    primary: now.scored, candidates: [], continuation: continuation === 'matched' ? bundle.future : [],
    gameState, squadState, projections, rules, gw, cfg: now.cfg, strict,
    bankedValue: count => bankedValueOf(count, now.cfg.rollBonus),
  });
  return { now, roll, comparison };
}

export function classifyDelayed({ forced, chosen, packageMoves, moneyChanged = false }) {
  if (!forced.plan || forced.plan.hits) return { outcome: forced.reason || 'would-require-hit', moneyChanged };
  const includes = (actual, expected) => expected.every(id => actual.includes(id));
  const executed = chosen.chip !== 'freehit' && includes(chosen.transfersIn, packageMoves.transfersIn)
    && includes(chosen.transfersOut, packageMoves.transfersOut);
  const objectiveDelta = chosen.objective - forced.plan.objective;
  const materiallyBetter = Number.isFinite(objectiveDelta) && objectiveDelta > 1e-8;
  return {
    outcome: executed ? 'executed' : chosen.transferCount || chosen.chip ? 'displaced' : 'abandoned',
    chosenChip: chosen.chip, objectiveDelta, betterOnDeadlineObjective: materiallyBetter, moneyChanged,
  };
}

// The package counts as a later execution only if all its legs settle in the
// same deadline. A Free Hit rents the incoming players and never settles it.
export function packageExecutionDeadline(rows, moves) {
  return rows.find(row => row.chip !== 'freehit'
    && moves.transfersIn.every(id => row.decision.transfersIn.includes(id))
    && moves.transfersOut.every(id => row.decision.transfersOut.includes(id)))?.gw ?? null;
}
