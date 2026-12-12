// Bounded counterfactuals for the current transfer decision. The continuation
// comes from the incumbent once. Reusing it prevents a speculative second
// search from giving one side a better squad merely because it searched again.
import { squadTrajectory } from '../../js/engine/chips.js';
import { readPriceChange } from '../../js/engine/price-change.js';
import { sellingPrice } from '../../js/engine/rules.js';
import { advance, freeTransfersFor, transferAccounting, transferStateOf } from '../../js/engine/transfer-state.js';
import { clubLimitBreaches } from '../../js/engine/validate.js';

function priceScenarios({ ids, gameState, rules }) {
  const now = Date.parse(gameState.fetchedAt);
  const changes = new Map();
  if (!Number.isFinite(now)) return changes;
  for (const id of ids) {
    const signal = readPriceChange(gameState.players.get(id), { now, deadlines: rules.priceChangeDeadlines });
    if (!signal.locked && !signal.calibrating && signal.changeAt && signal.tier === 'strong') {
      changes.set(id, { at: Date.parse(signal.changeAt), delta: signal.direction === 'rise' ? 1 : -1 });
    }
  }
  return changes;
}

function movesFor(first, follow, picks) {
  const out = [...first.transfersOut, ...follow.transfersOut];
  const into = [...first.transfersIn, ...follow.transfersIn];
  if (new Set(out).size !== out.length || new Set(into).size !== into.length
    || out.some(id => !picks.has(id)) || into.some(id => picks.has(id))) return null;
  return { out, into };
}

const HOLD = { transfersOut: [], transfersIn: [] };

export function compareTransferTiming({ primary, candidates, continuation, squadState, projections, gameState, rules, cfg, gw, bankedValue, strict = false, incumbentOnly = false }) {
  const held = squadState.picks.map(p => p.playerId);
  const players = gameState.players;
  const packages = strict || incumbentOnly ? [primary] : [primary, ...candidates.filter(c => c !== primary && !c.chip && !c.acct.hits && c.transferCount).slice(0, 3)];
  const allIds = new Set(packages.flatMap(c => [...c.candidate.transfersIn, ...c.candidate.transfersOut]));
  const changes = priceScenarios({ ids: allIds, gameState, rules });
  const trajectoryCache = new Map();
  const deadlineFor = week => Date.parse(gameState.events?.find(event => event.id === week)?.deadline);
  const firstDeadline = deadlineFor(gw);

  function run(candidate, offset, schedule, forecastMode) {
    const focal = new Set([...candidate.transfersIn, ...candidate.transfersOut]);
    const picks = new Map(squadState.picks.map(p => [p.playerId, p]));
    let bank = squadState.bankTenths;
    let ft = transferStateOf(squadState, rules);
    let points = 0, hits = 0, variance = 0;
    const weeks = [];
    for (let k = 0; k < cfg.horizon; k++) {
      const week = gw + k;
      const moves = movesFor(k === offset ? candidate : HOLD, schedule[k - 1] ?? HOLD, picks);
      if (!moves) return null;
      const { out, into } = moves;
      const price = id => {
        const published = forecastMode && focal.has(id) && changes.get(id);
        const adverse = candidate.transfersIn.includes(id) ? published?.delta > 0 : published?.delta < 0;
        const shift = forecastMode === 'adverse' && !adverse ? null : published;
        return players.get(id).nowCost + (shift && shift.at < deadlineFor(week) ? shift.delta : 0);
      };
      const squad = [...picks.keys()].filter(id => !out.includes(id)).concat(into);
      if (out.length && clubLimitBreaches(squad, players, rules.clubLimit, [...picks.keys()]).length) return null;
      for (const id of out) {
        const pick = picks.get(id);
        bank += forecastMode && price(id) !== players.get(id).nowCost && Number.isFinite(pick.purchaseTenths)
          ? sellingPrice(pick.purchaseTenths, price(id), rules) : pick.sellingTenths;
        picks.delete(id);
      }
      for (const id of into) {
        const cost = price(id);
        picks.set(id, { purchaseTenths: cost, sellingTenths: cost });
        bank -= cost;
      }
      if (bank < 0) return null;
      const acct = transferAccounting({ state: ft, transfersMade: into.length, rules });
      if (acct.hits > cfg.maxHits) return null;
      const key = squad.slice().sort((a, b) => a - b).join(',');
      let trajectory = trajectoryCache.get(key);
      if (!trajectory) {
        trajectory = squadTrajectory({
          squadIds: squad, projections, gameState, rules, gwFrom: gw, horizon: cfg.horizon,
          discount: cfg.discount, opts: { seed: cfg.seed, ...cfg.lineupOptions },
        });
        trajectoryCache.set(key, trajectory);
      }
      const row = trajectory.gws[k];
      points += row.xPoints * row.weight;
      hits += acct.hitCostPoints * row.weight;
      variance += cfg.variancePreference * row.sd * row.weight;
      ft = advance(ft, { gw: week, transfersMade: into.length, rules });
      weeks.push({
        gw: week, bankTenths: bank, freeTransfersNextGw: acct.freeTransfersNextGw,
        hitCostPoints: acct.hitCostPoints, xPoints: row.xPoints,
        squad: key, startingXI: row.startingXI, captain: row.captain,
        xPointsAutosubs: row.xPointsAutosubs, xPointsCaptaincy: row.xPointsCaptaincy,
        discount: row.weight,
      });
    }
    const terminal = gw + cfg.horizon > rules.totalEvents
      ? 0 : cfg.discount ** (cfg.horizon - 1) * bankedValue(freeTransfersFor(ft));
    return { points, hits, variance, terminal, score: points - hits + variance + terminal, weeks };
  }

  // Compare a schedule only if the incumbent can also execute it. Require
  // every recommendation to work at snapshot prices, and veto a reversal
  // when the timed price scenario breaks it or reverses its advantage.
  const schedule = continuation.some(p => p.transferCount) ? continuation : [];
  const paths = [];
  for (const entry of packages) {
    for (let offset = 0; offset < (strict ? Math.min(2, cfg.horizon) : cfg.horizon); offset++) {
      const base = run(entry.candidate, offset, schedule, false);
      if (!base) continue;
      const forecast = changes.size ? run(entry.candidate, offset, schedule, 'all') : base;
      const adverse = strict && changes.size ? run(entry.candidate, offset, schedule, 'adverse') : forecast;
      paths.push({ entry, offset, base, forecast, adverse });
    }
  }
  const hold = strict ? null : run(HOLD, 0, schedule, false);
  if (hold) paths.push({ entry: null, offset: Infinity, base: hold, forecast: changes.size ? run(HOLD, 0, schedule, 'all') : hold });
  const incumbent = paths.find(p => p.entry === primary && p.offset === 0);
  if (!incumbent) return null;
  const bestWait = paths.filter(p => p.offset > 0 && p.forecast
    && (!incumbent.forecast || p.forecast.score >= incumbent.forecast.score)
    && p.base.hits <= incumbent.base.hits)
    .sort((a, b) => b.base.score - a.base.score || a.offset - b.offset)[0];
  const comparisonState = bestWait && (!strict || (
    incumbent.forecast && incumbent.adverse && bestWait.adverse && bestWait.base.weeks[0].xPoints > incumbent.base.weeks[0].xPoints
    && bestWait.base.weeks.at(-1).squad === incumbent.base.weeks.at(-1).squad
    && bestWait.base.weeks.at(-1).freeTransfersNextGw === incumbent.base.weeks.at(-1).freeTransfersNextGw
    && bestWait.base.weeks.at(-1).bankTenths >= incumbent.base.weeks.at(-1).bankTenths
    && bestWait.forecast.weeks.at(-1).bankTenths >= incumbent.forecast.weeks.at(-1).bankTenths
    && bestWait.adverse.weeks.at(-1).bankTenths >= incumbent.adverse.weeks.at(-1).bankTenths
    && bestWait.base.weeks.every((week, k) => week.hitCostPoints === incumbent.base.weeks[k].hitCostPoints)
  ));
  const reverse = !!comparisonState && bestWait.base.score > incumbent.base.score + 1e-8;
  const comparison = bestWait || paths.filter(p => p.offset > 0).sort((a, b) => b.base.score - a.base.score)[0];
  if (!comparison) return null;
  const targetGw = Number.isFinite(comparison.offset) ? gw + comparison.offset : null;
  return {
    reverse, targetGw, now: incumbent.base, wait: comparison.base,
    bestAlternativeNow: paths.filter(p => p.entry !== primary && p.offset === 0)
      .reduce((score, p) => Math.max(score ?? -Infinity, p.base.score), null),
    waitForecast: comparison.forecast, nowForecast: incumbent.forecast,
    ...(strict ? { waitAdverse: comparison.adverse, nowAdverse: incumbent.adverse } : {}),
    changesBeforeDeadline: [...primary.candidate.transfersIn, ...primary.candidate.transfersOut,
      ...(comparison.entry?.candidate.transfersIn ?? []), ...(comparison.entry?.candidate.transfersOut ?? [])]
      .some(id => changes.get(id)?.at < firstDeadline),
    transfersIn: comparison.entry?.candidate.transfersIn ?? [],
    transfersOut: comparison.entry?.candidate.transfersOut ?? [],
  };
}
