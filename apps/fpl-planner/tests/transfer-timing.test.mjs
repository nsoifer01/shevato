import { test } from 'node:test';
import assert from 'node:assert/strict';

import { compareTransferTiming } from '../scripts/lib/transfer-timing.mjs';
import { RISK_PROFILES } from '../js/engine/planner.js';
import { normalizePriceChange } from '../js/engine/normalize.js';

const gw = 7;
const move = (out, into) => ({ transfersOut: out, transfersIn: into, transferCount: into.length });
const hold = move([], []);

function scenario({ outgoing = [6, 3, 3], incoming = [5, 7, 7], continuation = [],
  freeTransfers = 2, risk = 'balanced', priceOffset, rising = true, listed = 60,
  purchase = 58, bankTenths = 1, pairedForecast = false, strict = false, totalEvents = 38, alternate = null, otherIncoming = [4, 4, 4] } = {}) {
  // Generated 2/5/5/3 squad. One fixed captain, all appearances certain.
  const positions = [1, 1, ...Array(5).fill(2), ...Array(5).fill(3), 4, 4, 4, 3, 3, ...Array(5).fill(2)];
  const players = new Map(positions.map((position, i) => {
    const id = i + 1;
    return [id, { id, position, teamId: id, nowCost: id === 8 ? listed : 60 }];
  }));
  const deadlines = ['2030-09-10T00:00:00Z', '2030-09-11T00:00:00Z'];
  if (priceOffset !== undefined) {
    const delta = rising ? 1 : -1;
    const id = rising ? 16 : 8;
    players.get(id).priceChange = normalizePriceChange({
      price_change_percent: String(95 * delta),
      price_change_projections: [{ offset: priceOffset, projected_percent: String(110 * delta), likelihood: 5 * delta }],
    });
  }
  if (pairedForecast) {
    for (const [id, delta] of [[16, 1], [17, -1]]) {
      players.get(id).priceChange = normalizePriceChange({
        price_change_percent: String(95 * delta),
        price_change_projections: [{ offset: 1, projected_percent: String(110 * delta), likelihood: 5 * delta }],
      });
    }
  }
  const gameState = {
    players, fetchedAt: '2030-09-09T10:00:00Z',
    events: [10, 17, 24].map((day, i) => ({ id: gw + i, deadline: `2030-09-${day}T12:00:00Z` })),
  };
  const rules = {
    positions: {
      1: { id: 1, short: "GKP", squadSelect: 2, minPlay: 1, maxPlay: 1 },
      2: { id: 2, short: "DEF", squadSelect: 5, minPlay: 3, maxPlay: 5 },
      3: { id: 3, short: "MID", squadSelect: 5, minPlay: 2, maxPlay: 5 },
      4: { id: 4, short: "FWD", squadSelect: 3, minPlay: 1, maxPlay: 3 },
    },
    squadSize: 15, starters: 11, clubLimit: 3, maxFreeTransfers: 5,
    totalEvents, hitCost: 4, sellFeeRate: 0.5, priceChangeDeadlines: deadlines,
  };
  const squadState = {
    gw, freeTransfers, bankTenths,
    picks: positions.slice(0, 15).map((_, i) => ({
      playerId: i + 1, purchaseTenths: i === 7 ? purchase : 60,
      sellingTenths: i === 7 ? purchase + Math.floor((listed - purchase) / 2) : 60,
    })),
  };
  const d = RISK_PROFILES[risk];
  const cfg = { ...d, horizon: 3, seed: 7, lineupOptions: { risk } };
  const projections = {
    get(id, week) {
      const value = id === 8 ? outgoing[week - gw] : id === 16 ? incoming[week - gw]
        : id === 17 ? otherIncoming[week - gw] : id === 9 ? 9 : id >= 18 ? 3.5 : id <= 2 || id >= 13 ? 2 : 2.5;
      return { xPoints: value, pAppear: 1, pStart: 1, variance: 0, sd: 0 };
    },
  };
  const transfers = pairedForecast ? move([8, 10], [16, 17]) : move([8], [16]);
  const primary = { candidate: transfers, acct: { hits: 0 }, transferCount: transfers.transferCount };
  return compareTransferTiming({
    primary, candidates: alternate ? [alternate] : [], continuation, squadState,
    projections, gameState, rules, cfg, gw, strict, bankedValue: ft => d.rollBonus * ft,
  });
}

test('timing keeps the better starter and uses the same discounted squad after buying', () => {
  for (const risk of Object.keys(RISK_PROFILES)) {
    const r = scenario({ risk });
    assert.ok(r.reverse, risk);
    assert.equal(r.targetGw, gw + 1);
    assert.equal(r.wait.points - r.now.points, 1);
    assert.equal(r.now.terminal, r.wait.terminal);
    assert.equal(r.wait.score - r.now.score, 1);
    assert.deepEqual(r.wait.weeks.slice(1), r.now.weeks.slice(1));
  }
});

test('can defer two gameweeks or skip a consistently weaker signing', () => {
  assert.equal(scenario({ outgoing: [6, 6, 3], incoming: [5, 5, 8] }).targetGw, gw + 2);
  const never = scenario({ outgoing: [6, 6, 6], incoming: [5, 5, 5] });
  assert.equal(never.targetGw, null);
  assert.ok(never.reverse);
});

test('rolling at the cap yields no extra terminal value', () => {
  const atCap = scenario({ freeTransfers: 5, outgoing: [6, 3, 3], incoming: [5, 7, 7] });
  assert.equal(atCap.wait.weeks[0].freeTransfersNextGw, 5);
  assert.equal(atCap.now.weeks[0].freeTransfersNextGw, 5);
  assert.equal(atCap.now.terminal, atCap.wait.terminal);
});

test('delaying cannot displace a sale required by the incumbent continuation', () => {
  assert.equal(scenario({ continuation: [move([16], [17]), hold] }), null);
});

test('an immediate move can win despite lower current points when a full deadline would force a hit', () => {
  const r = scenario({
    freeTransfers: 5, outgoing: [6, 3, 3], incoming: [5.9, 8, 8],
    continuation: [move([3, 4, 5, 6, 7], [18, 19, 20, 21, 22]), hold],
  });
  assert.equal(r.reverse, false);
  assert.equal(r.now.hits, 0);
  assert.equal(r.targetGw, gw + 1);
  assert.equal(r.wait.hits, 0.85 * 4);
});

test('an alternative signing can be better than the incumbent even after choosing its timing', () => {
  const alternate = { candidate: move([8], [17]), acct: { hits: 0 }, transferCount: 1 };
  const r = scenario({ alternate, otherIncoming: [1, 8, 8] });
  assert.equal(r.reverse, true);
  assert.deepEqual(r.transfersIn, [17]);
});

test('price windows before and after the deadline change the relevant path only', () => {
  const before = scenario({ priceOffset: 0 });
  assert.equal(before.changesBeforeDeadline, true);
  assert.equal(before.nowForecast, null);
  const after = scenario({ priceOffset: 1 });
  assert.equal(after.changesBeforeDeadline, false);
  assert.ok(after.nowForecast);
  assert.equal(after.reverse, false);
  assert.equal(after.waitForecast, null);
});

test('a one-tick outgoing fall may leave the rounded sale unchanged', () => {
  const unaffected = scenario({ priceOffset: 1, rising: false, purchase: 57, bankTenths: 2 });
  assert.ok(unaffected.reverse);
  assert.equal(unaffected.waitForecast.weeks[1].bankTenths, unaffected.wait.weeks[1].bankTenths);
  const affected = scenario({ priceOffset: 1, rising: false });
  assert.equal(affected.reverse, false);
  assert.equal(affected.waitForecast, null);
});

test('the terminal free-transfer value enters exactly once across uncapped and capped paths', () => {
  for (const freeTransfers of [1, 2, 4, 5]) {
    const r = scenario({ freeTransfers });
    const nowFt = Math.min(5, freeTransfers + 2);
    const waitFt = Math.min(5, Math.min(5, freeTransfers + 1) + 1);
    assert.equal(r.now.terminal, 0.85 ** 2 * (0.6 * nowFt));
    assert.ok(Math.abs(r.now.score - r.now.points - 0.85 ** 2 * 0.6 * nowFt) < 1e-10);
    assert.equal(r.wait.terminal, 0.85 ** 2 * (0.6 * waitFt));
    assert.ok(Math.abs(r.wait.score - r.now.score - (1 + 0.85 ** 2 * 0.6 * (waitFt - nowFt))) < 1e-10);
  }
});

test('strict matches the terminal squad and transfer bank and can delay only one week', () => {
  const result = scenario({ strict: true });
  assert.equal(result.reverse, true);
  assert.equal(result.targetGw, gw + 1);
  assert.equal(result.wait.weeks.at(-1).squad, result.now.weeks.at(-1).squad);
  assert.equal(result.wait.weeks.at(-1).freeTransfersNextGw, result.now.weeks.at(-1).freeTransfersNextGw);
  assert.equal(scenario({ strict: true, outgoing: [6, 6, 3], incoming: [5, 5, 8] }).reverse, true);
  assert.equal(scenario({ strict: true, priceOffset: 1 }).reverse, false);
  assert.equal(scenario({ strict: true, freeTransfers: 5 }).reverse, true);
});

test('the timing objective credits no transfer balance at the end of the season', () => {
  const result = scenario({ strict: true, totalEvents: gw + 2 });
  assert.equal(result.now.terminal, 0);
  assert.equal(result.wait.terminal, 0);
  assert.equal(result.now.score, result.now.points);
  assert.equal(result.wait.score, result.wait.points);
});

test('strict rejects a favorable points path when rolling at the cap loses a later free transfer', () => {
  const settings = { freeTransfers: 5, continuation: [move([3, 4], [18, 19]), hold] };
  const strict = scenario({ ...settings, strict: true });
  assert.equal(strict.now.weeks.at(-1).freeTransfersNextGw, 5);
  assert.equal(strict.wait.weeks.at(-1).freeTransfersNextGw, 4);
  assert.ok(strict.wait.score > strict.now.score);
  assert.equal(strict.reverse, false);
});

test('strict tests an adverse price subset without relying on an offsetting fall', () => {
  const result = scenario({ strict: true, pairedForecast: true, otherIncoming: [2.5, 2.5, 2.5] });
  assert.ok(result.wait.score > result.now.score);
  assert.ok(result.waitForecast, 'the combined forecasts offset one another');
  assert.equal(result.waitAdverse, null, 'a rise without the predicted fall makes the delay unaffordable');
  assert.equal(result.reverse, false);
});
