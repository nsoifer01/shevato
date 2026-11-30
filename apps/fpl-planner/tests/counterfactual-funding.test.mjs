// "Why not him?" when only three or more sales pay for him (ledger 55).
//
// WHY THIS EXISTS. On 2026-11-30 the owner asked "why not Haaland?" for his
// GW13 squad (three free transfers, 0.1m in the bank) and was told Haaland
// "cannot be fitted into any legal squad". Selling Gonzalo, B.Fernandes and
// Rice and buying Haaland, Hughes and Schlager is legal, costs no hit and
// leaves 0.0m: the routes of three moves and more grew only from LEGAL
// two-move routes, none existed, so the deeper ones were never searched and a
// limit of the search was reported as a rule of the game. The money sentence
// ("needs another 0.2m, even after selling the two players who raise the
// most") was the smallest shortfall among pairs that could not cover his
// price, before any replacement was paid for.
//
// THE ORACLES ARE THE TEST'S OWN. Selling prices are recomputed from FPL's raw
// transfer list and start prices; a route's legality from the raw element
// positions and clubs; feasibility by enumerating every set of at most k sales
// and filling the other places at the exact cheapest legal cost (branch and
// bound over the price order, club limit included). Nothing here asks the
// engine what the answer should be.
//
// The fixture is the whole league as served on 2026-11-30 (GW12 finished, GW13
// next) with the owner's entry, identity removed (tests/fixtures/gw13-2026,
// derived by scripts/derive-gw7-fixtures.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildGameState } from '../js/engine/normalize.js';
import { openingBaselineApplies, resolveGameState } from '../js/engine/world.js';
import { buildSquadState } from '../js/engine/squad.js';
import { buildPlan } from '../js/engine/planner.js';
import { counterfactual } from '../js/engine/counterfactual.js';
import { DEFAULT_SETTINGS } from '../js/ui/store.js';
import { APP_PLAN_SEED } from '../scripts/lib/probe.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = join(HERE, 'fixtures', 'gw13-2026');
const J = (f) => JSON.parse(readFileSync(join(DIR, f), 'utf8'));
const expand = ({ fields, rows }) => rows.map((r) => Object.fromEntries(fields.map((f, i) => [f, r[i]])));

const raw = J('bootstrap.json');
const BOOTSTRAP = { ...raw, elements: expand(raw.elements) };
const FIXTURES = expand(J('fixtures.json'));
const OWNER = J('entries.json').owner;
const FETCHED_AT = '2026-11-30T15:35:03.000Z';
const PLAN_GW = 13;
const first = buildGameState(BOOTSTRAP, FIXTURES, { fetchedAt: FETCHED_AT, ageSeconds: 0 });
const shipped = openingBaselineApplies(first)
  ? JSON.parse(readFileSync(join(HERE, '..', 'data', 'opening-baseline.json'), 'utf8'))
  : null;
const GAME_STATE = resolveGameState(first, {
  bootstrap: BOOTSTRAP, fixtures: FIXTURES, fetchedAt: FETCHED_AT, kept: null, shipped,
}).gameState;
const rules = GAME_STATE.rules;
const APP_OPTIONS = { horizon: DEFAULT_SETTINGS.horizon, risk: DEFAULT_SETTINGS.risk, seed: APP_PLAN_SEED };

// ---- FPL's raw facts, read from the payload, not from the engine ----------
const RAW = new Map(BOOTSTRAP.elements.map((e) => [e.id, e]));
const CLUB_LIMIT = BOOTSTRAP.game_settings.squad_team_limit;
const SQUAD_SELECT = new Map(BOOTSTRAP.element_types.map((t) => [t.id, t.squad_select]));
const UNBUYABLE = new Set(['u', 'n']);
const HELD = OWNER.picks.picks.map((p) => p.element);
const BANK = OWNER.picks.entry_history.bank;
const idOf = (webName) => BOOTSTRAP.elements.find((e) => e.web_name === webName).id;
const HAALAND = idOf('Haaland');

// FPL's sell-on rule: the price paid is the last transfer in, else the start
// price (the manager joined before GW1); a rise is shared half and half,
// rounded down to the tenth; a fall is passed on in full.
function fplSelling(id, priceOf = (x) => RAW.get(x).now_cost) {
  const buys = OWNER.transfers.filter((t) => t.element_in === id).sort((a, b) => b.event - a.event);
  const paid = buys.length ? buys[0].element_in_cost : RAW.get(id).now_cost - RAW.get(id).cost_change_start;
  const now = priceOf(id);
  return now > paid ? paid + Math.floor((now - paid) / 2) : now;
}
const SELLING = new Map(HELD.map((id) => [id, fplSelling(id)]));

// Feasibility within k sales, written from the rules: one sale in his position
// is his place, every other sale is refilled in its own position by a player
// not held, not him, buyable, no player twice, at most CLUB_LIMIT a club in
// the final fifteen, and the bank never below zero. Returns the minimum depth
// and the most money a legal route of that depth or less can leave.
function oracle({ target, k, bank = BANK, selling = SELLING, priceOf = (x) => RAW.get(x).now_cost }) {
  const T = RAW.get(target);
  const pool = new Map();
  for (const e of RAW.values()) {
    if (HELD.includes(e.id) || e.id === target || UNBUYABLE.has(e.status)) continue;
    if (!pool.has(e.element_type)) pool.set(e.element_type, []);
    pool.get(e.element_type).push({ id: e.id, club: e.team, cost: priceOf(e.id) });
  }
  for (const list of pool.values()) list.sort((a, b) => a.cost - b.cost || a.id - b.id);
  const cheapest = (pos) => (pool.get(pos) || [{ cost: Infinity }])[0].cost;
  let depth = null;
  let money = -Infinity;
  const sets = [];
  const pick = (start, chosen) => {
    if (chosen.length) sets.push(chosen.slice());
    if (chosen.length === k) return;
    for (let i = start; i < HELD.length; i++) { chosen.push(HELD[i]); pick(i + 1, chosen); chosen.pop(); }
  };
  pick(0, []);
  for (const S of sets) {
    const ai = S.findIndex((id) => RAW.get(id).element_type === T.element_type);
    if (ai < 0) continue;
    const slots = S.filter((_, i) => i !== ai).map((id) => RAW.get(id).element_type).sort();
    const clubs = new Map();
    for (const id of HELD) if (!S.includes(id)) clubs.set(RAW.get(id).team, (clubs.get(RAW.get(id).team) || 0) + 1);
    clubs.set(T.team, (clubs.get(T.team) || 0) + 1);
    if (clubs.get(T.team) > CLUB_LIMIT) continue;
    const funds = bank + S.reduce((s, id) => s + selling.get(id), 0) - priceOf(target);
    let best = Infinity;
    const used = new Set();
    const rest = (i) => slots.slice(i).reduce((s, pos) => s + cheapest(pos), 0);
    const fill = (i, cost, from) => {
      if (cost + rest(i) >= best) return;
      if (i === slots.length) { best = cost; return; }
      const list = pool.get(slots[i]) || [];
      for (let j = slots[i - 1] === slots[i] ? from + 1 : 0; j < list.length; j++) {
        const p = list[j];
        if (cost + p.cost + rest(i + 1) >= best) break;
        if (used.has(p.id) || (clubs.get(p.club) || 0) + 1 > CLUB_LIMIT) continue;
        used.add(p.id); clubs.set(p.club, (clubs.get(p.club) || 0) + 1);
        fill(i + 1, cost + p.cost, j);
        used.delete(p.id); clubs.set(p.club, clubs.get(p.club) - 1);
      }
    };
    fill(0, 0, -1);
    const left = funds - best;
    money = Math.max(money, left);
    if (left >= 0) depth = depth === null ? S.length : Math.min(depth, S.length);
  }
  return { feasible: depth !== null, depth, money };
}

// A route the answer offers, held to the rules from the raw payload.
function assertLegalRoute(answer, { target, ft, k, bank = BANK, selling = SELLING, priceOf = (x) => RAW.get(x).now_cost }) {
  const squad = answer.squad;
  assert.ok(Array.isArray(squad), `${answer.verdict}: the answer carries the squad it ends with`);
  assert.equal(new Set(squad).size, 15, 'fifteen different players');
  assert.ok(squad.includes(target), 'the squad holds the player asked about');
  const out = HELD.filter((id) => !squad.includes(id));
  const inn = squad.filter((id) => !HELD.includes(id));
  assert.equal(out.length, inn.length);
  assert.equal(answer.transfers, out.length, 'the transfer count is the moves the squad differs by');
  assert.ok(out.length <= k, `${out.length} moves, inside the ${k} the planner searches`);
  for (const [pos, n] of SQUAD_SELECT) assert.equal(squad.filter((id) => RAW.get(id).element_type === pos).length, n, `position ${pos}`);
  const clubs = new Map();
  for (const id of squad) clubs.set(RAW.get(id).team, (clubs.get(RAW.get(id).team) || 0) + 1);
  assert.ok([...clubs.values()].every((n) => n <= CLUB_LIMIT), 'no club over the limit');
  for (const id of inn) assert.ok(!UNBUYABLE.has(RAW.get(id).status), `${RAW.get(id).web_name} can be bought`);
  const left = bank + out.reduce((s, id) => s + selling.get(id), 0) - inn.reduce((s, id) => s + priceOf(id), 0);
  assert.ok(left >= 0, `affordable on selling prices (${left})`);
  assert.equal(answer.bankTenths, left, 'the bank it states is the bank FPL would leave');
  assert.equal(answer.hitPoints, Math.max(0, out.length - ft) * 4, 'hits as FPL charges them');
}

const withFt = (bundle, ft) => ({
  ...bundle,
  squadState: { ...bundle.squadState, transferState: { phase: 'season', gw: PLAN_GW, banked: ft }, freeTransfers: ft },
});
// The depth the planner searches for `ft` free transfers under the app's risk
// profile, read from the sentence that prints it on a question no route can
// answer is circular; this restates transfers.js THE DEPTH instead: the free
// transfers plus the hits the balanced profile allows (1), at least 2, at most 5.
const depthFor = (ft) => Math.max(2, Math.min(5, ft + 1));

const squadState = buildSquadState({ ...OWNER, gameState: GAME_STATE, gw: PLAN_GW });
const planned = buildPlan({ gameState: GAME_STATE, squadState, options: APP_OPTIONS });

test('the owner\'s GW13 squad, read as FPL holds it', () => {
  assert.equal(squadState.freeTransfers, 3);
  assert.equal(squadState.bankTenths, BANK);
  for (const p of squadState.picks) assert.equal(p.sellingTenths, SELLING.get(p.playerId), RAW.get(p.playerId).web_name);
  assert.equal(SELLING.get(idOf('Calvert-Lewin')), 60, 'bought 6.0 at the start, now 6.1: FPL keeps the half tenth');
  assert.equal(SELLING.get(idOf('B.Fernandes')), 116, 'bought 12.0, now 11.6: a fall is passed on in full');
  assert.equal(SELLING.get(idOf('Tavernier')), 64, 'bought 6.0, now 6.8');
});

test('Haaland: no legal route of two moves, a legal one of three, and the answer is a route, never "cannot fit"', async () => {
  const bundle = await planned;
  assert.equal(oracle({ target: HAALAND, k: 2 }).feasible, false, 'no pair of sales pays for him and a refill');
  assert.equal(oracle({ target: HAALAND, k: 3 }).depth, 3, 'three sales do');
  const answer = counterfactual(HAALAND, { planBundle: bundle, gameState: GAME_STATE, rules });
  assert.notEqual(answer.verdict, 'impossible', answer.text);
  assert.doesNotMatch(answer.text, /cannot be fitted/);
  assertLegalRoute(answer, { target: HAALAND, ft: 3, k: depthFor(3) });
  // The route was built by the funding search: it is the best FOUND, and the
  // answer must not call it the best there is.
  assert.ok(answer.rows.some((r) => r.code === 'alternative_total' && r.label === 'Best route found containing Haaland'));
  assert.ok(answer.reasons.some((r) => r.code === 'funding_route'));
  // It says nothing about shorter routes (the funding search can itself find a
  // two-move one, and one-move routes may exist beside it), and the headline
  // compares the plan with the route FOUND, not with every route.
  assert.ok(answer.reasons.every((r) => !/one or two transfers/.test(r.text)), answer.text);
  assert.equal(answer.headline, 'Haaland fits, but the recommended plan projects higher than the best route found with him.');
});

test('every free-transfer count: "cannot fit" only when no legal route exists, and a legal route whenever one does', async () => {
  const bundle = await planned;
  let deep = 0;
  for (let ft = 1; ft <= 5; ft++) {
    const k = depthFor(ft);
    const asked = withFt(bundle, ft);
    // Every target whose cheapest route needs three moves or more, or none
    // exists, plus the first few one- and two-move ones (the routes a pair
    // already reached must still be found).
    const sample = { 1: 0, 2: 0 };
    const targets = [];
    for (const e of BOOTSTRAP.elements) {
      if (HELD.includes(e.id) || UNBUYABLE.has(e.status)) continue;
      const o = oracle({ target: e.id, k });
      if (!o.feasible || o.depth >= 3) targets.push([e.id, o]);
      else if (sample[o.depth] < 3) { sample[o.depth]++; targets.push([e.id, o]); }
    }
    for (const [id, o] of targets) {
      const answer = counterfactual(id, { planBundle: asked, gameState: GAME_STATE, rules });
      const label = `${RAW.get(id).web_name} with ${ft} free (depth ${k}, oracle ${o.depth})`;
      if (o.feasible) {
        assert.notEqual(answer.verdict, 'impossible', `${label}: ${answer.text}`);
        assert.notEqual(answer.verdict, 'unknown', `${label}: ${answer.text}`);
        assertLegalRoute(answer, { target: id, ft, k });
        assert.ok(answer.transfers >= o.depth, `${label}: no route shorter than the oracle's minimum`);
        if (o.depth >= 3) deep++;
      } else {
        assert.equal(answer.verdict, 'impossible', `${label}: ${answer.text}`);
      }
    }
  }
  assert.ok(deep >= 4, `the deep case is exercised (${deep})`);
});

// Raising one price makes him reachable only by four, or only by five, sales:
// the funding search must go as deep as the planner does, not one level.
test('routes of four and five moves are found when nothing shorter pays for him', async () => {
  const bundle = await planned;
  const asked = withFt(bundle, 5);
  const found = new Map();
  for (let price = RAW.get(HAALAND).now_cost; price <= 300 && found.size < 2; price++) {
    const priceOf = (x) => (x === HAALAND ? price : RAW.get(x).now_cost);
    const o = oracle({ target: HAALAND, k: 5, priceOf });
    if (!o.feasible) break;
    if ((o.depth === 4 || o.depth === 5) && !found.has(o.depth)) found.set(o.depth, price);
  }
  assert.deepEqual([...found.keys()].sort(), [4, 5], 'prices that need exactly four and exactly five sales exist');
  for (const [depth, price] of found) {
    const players = new Map(GAME_STATE.players);
    players.set(HAALAND, { ...players.get(HAALAND), nowCost: price });
    const answer = counterfactual(HAALAND, { planBundle: asked, gameState: { ...GAME_STATE, players }, rules });
    assert.notEqual(answer.verdict, 'impossible', `${price}: ${answer.text}`);
    assertLegalRoute(answer, { target: HAALAND, ft: 5, k: 5, priceOf: (x) => (x === HAALAND ? price : RAW.get(x).now_cost) });
    assert.ok(answer.transfers >= depth);
  }
});

test('a price no route of the searched depth can pay is "cannot fit", and the shortfall stated is never more than the real one', async () => {
  const bundle = await planned;
  for (const ft of [1, 5]) {
    const k = depthFor(ft);
    // The first price the oracle rules out at this depth.
    let price = RAW.get(HAALAND).now_cost;
    const priceAt = (pr) => (x) => (x === HAALAND ? pr : RAW.get(x).now_cost);
    while (oracle({ target: HAALAND, k, priceOf: priceAt(price) }).feasible) price++;
    const o = oracle({ target: HAALAND, k, priceOf: priceAt(price) });
    const players = new Map(GAME_STATE.players);
    players.set(HAALAND, { ...players.get(HAALAND), nowCost: price });
    const answer = counterfactual(HAALAND, { planBundle: withFt(bundle, ft), gameState: { ...GAME_STATE, players }, rules });
    if (ft === 1) {
      // The real price, the real squad: two moves cannot pay for him, and the
      // proof is exact here (the 2.2m the oracle finds), so it must be made.
      assert.equal(price, RAW.get(HAALAND).now_cost);
      assert.equal(answer.verdict, 'impossible', answer.text);
      assert.equal(answer.blockers.find((b) => b.code === 'budget').value, -o.money);
    }
    if (answer.verdict === 'unknown') {
      // Allowed: the proof is a bound, and a bound may fail to prove what is
      // true. It must then say so rather than claim either way.
      assert.match(answer.headline, /not ruled out/);
      continue;
    }
    assert.equal(answer.verdict, 'impossible', `${ft} free at ${price}: ${answer.text}`);
    const budget = answer.blockers.find((b) => b.code === 'budget');
    assert.ok(budget, 'the binding constraint is named as money');
    assert.match(budget.text, new RegExp(`Within ${k} transfers`));
    assert.ok(budget.value > 0 && budget.value <= -o.money, `stated ${budget.value}, real ${-o.money}: a refill is paid for, and nothing is overstated`);
    assert.doesNotMatch(answer.text, /two players who raise the most/);
  }
});

// The proof ignores club limits on refills and lets one cheap player fill two
// places, so it can fail to prove what is true. Built here exactly: one cheap
// defender in the game, every other player priced out, and Haaland priced
// between what one defender downgrade frees and what two would.
test('when the search finds no route and cannot rule one out, it says exactly that', async () => {
  const cheapDef = BOOTSTRAP.elements.find((e) => e.element_type === 2 && !HELD.includes(e.id) && e.status === 'a').id;
  const priceOf = (x) => (HELD.includes(x) ? RAW.get(x).now_cost : x === HAALAND ? 120 : x === cheapDef ? 35 : 150);
  const players = new Map([...GAME_STATE.players].map(([id, p]) => [id, { ...p, nowCost: priceOf(id) }]));
  const gameState = { ...GAME_STATE, players };
  assert.equal(oracle({ target: HAALAND, k: depthFor(3), priceOf }).feasible, false, 'no legal route exists');
  const bundle = await buildPlan({ gameState, squadState: buildSquadState({ ...OWNER, gameState, gw: PLAN_GW }), options: APP_OPTIONS });
  const answer = counterfactual(HAALAND, { planBundle: bundle, gameState, rules });
  assert.equal(answer.verdict, 'unknown', answer.text);
  assert.match(answer.headline, /No route containing Haaland was found within \d transfers, and one is not ruled out\./);
  assert.doesNotMatch(answer.text, /cannot be fitted/);
  assert.ok(answer.blockers.some((b) => b.code === 'search_limit'));
});

test('his club already full: a route that sells a club mate is found when one exists, "cannot fit" only when none does', async () => {
  const bundle = await planned;
  const heldClubs = new Map();
  for (const id of HELD) heldClubs.set(RAW.get(id).team, (heldClubs.get(RAW.get(id).team) || 0) + 1);
  const fullClub = [...heldClubs].find(([, n]) => n === CLUB_LIMIT)[0];
  const targets = BOOTSTRAP.elements.filter((e) => e.team === fullClub && !HELD.includes(e.id) && !UNBUYABLE.has(e.status)).slice(0, 6);
  assert.ok(targets.length >= 3);
  for (const ft of [1, 3, 5]) {
    const k = depthFor(ft);
    for (const e of targets) {
      const o = oracle({ target: e.id, k });
      const answer = counterfactual(e.id, { planBundle: withFt(bundle, ft), gameState: GAME_STATE, rules });
      if (o.feasible) assertLegalRoute(answer, { target: e.id, ft, k });
      else assert.equal(answer.verdict, 'impossible', `${e.web_name}: ${answer.text}`);
    }
  }
});

// What the club sentence may claim: a place can always be freed by selling a
// club mate; what is proven is that no route doing so can pay for him.
test('a full club and no money: the club sentence states what is proven, not that no move frees a place', async () => {
  const bundle = await planned;
  const heldClubs = new Map();
  for (const id of HELD) heldClubs.set(RAW.get(id).team, (heldClubs.get(RAW.get(id).team) || 0) + 1);
  const fullClub = [...heldClubs].find(([, n]) => n === CLUB_LIMIT)[0];
  const target = BOOTSTRAP.elements.find((e) => e.team === fullClub && !HELD.includes(e.id) && !UNBUYABLE.has(e.status) && e.now_cost > 40).id;
  const poor = withFt(bundle, 3);
  poor.squadState = { ...poor.squadState, bankTenths: 0, picks: poor.squadState.picks.map((p) => ({ ...p, sellingTenths: 1 })) };
  // Asked against the roll, as optimizer-reference does: the recommended moves
  // would not be affordable at these prices, and the comparison needs a baseline.
  poor.current = { ...poor.current, transfersOut: [], transfersIn: [], squad: HELD.slice() };
  const selling = new Map(HELD.map((id) => [id, 1]));
  assert.equal(oracle({ target, k: depthFor(3), bank: 0, selling }).feasible, false);
  const answer = counterfactual(target, { planBundle: poor, gameState: GAME_STATE, rules });
  assert.equal(answer.verdict, 'impossible', answer.text);
  const club = answer.blockers.find((b) => b.code === 'club_limit');
  assert.ok(club, answer.text);
  assert.match(club.text, /which is the limit, so a route must also sell one of them, and no such route inside \d transfers can pay for him\./);
  assert.doesNotMatch(answer.text, /frees a place/);
});
