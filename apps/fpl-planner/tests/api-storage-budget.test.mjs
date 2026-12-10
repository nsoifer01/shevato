// The persisted cache stays inside its budget (2026-12-10). It used to write
// until the shared shevato.com localStorage refused it, one ~0.5 MB
// `event/N/live` key per gameweek that nothing read once N had passed, and a
// Trip Planner save was then refused for want of room (Trip Planner FINDINGS,
// "A full origin"). Every expectation here is measured by summing what is
// actually in the storage under CACHE_PREFIX, never read from the client's own
// accounting; the storage refuses writes past a character quota the way
// Chromium's does (5,242,880 characters per origin, measured).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFplApi, CACHE_PREFIX, PERSIST_BUDGET_CHARS } from '../js/data/api.js';

const QUOTA = 5242880;
const NOW = Date.parse('2026-08-10T12:00:00Z');

function quotaStorage(cap = QUOTA, init = {}) {
  const map = new Map(Object.entries(init));
  const used = () => [...map].reduce((n, [k, v]) => n + k.length + v.length, 0);
  return {
    map,
    used,
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem(k, v) {
      v = String(v);
      if (used() - (map.has(k) ? k.length + map.get(k).length : 0) + k.length + v.length > cap) {
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      }
      map.set(k, v);
    },
    removeItem: (k) => { map.delete(k); },
  };
}
const cacheChars = (st) => [...st.map].filter(([k]) => k.startsWith(CACHE_PREFIX)).reduce((n, [k, v]) => n + k.length + v.length, 0);
const cacheKeys = (st) => [...st.map.keys()].filter((k) => k.startsWith(CACHE_PREFIX)).map((k) => k.slice(CACHE_PREFIX.length)).sort();

function proxyResponse(body) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'x-fpl-cache': 'miss', 'x-fpl-fetched-at': '2026-08-10T12:00:00Z', 'x-fpl-stale': 'false', 'x-fpl-age-seconds': '0' },
  });
}
// Bodies the size the owner's device stored (2026-12-09): live 514,668, fixtures 438,385, picks ~2,000.
const SIZES = { live: 514000, fixtures: 438000, picks: 1900, entry: 5800, history: 3700, transfers: 3100 };
function fakeProxy(sizeOf) {
  return async (url) => {
    const path = decodeURIComponent(new URL(url, 'https://x.test').searchParams.get('path'));
    return proxyResponse({ path, pad: 'p'.repeat(sizeOf(path)) });
  };
}
const sizeFor = (path) => (/live$/.test(path) ? SIZES.live : path === 'fixtures' ? SIZES.fixtures : /picks$/.test(path) ? SIZES.picks
  : /history$/.test(path) ? SIZES.history : /transfers$/.test(path) ? SIZES.transfers : SIZES.entry);

// What other apps keep in the same origin: never this client's to touch.
const OTHERS = {
  maptapRivalsGames: 'm'.repeat(486000), gymTrackerSessions: 'g'.repeat(308000), 'trip-planner:v1': 't'.repeat(164000),
  'shevato:sync-conflict:a': 'c'.repeat(151000), fplPlannerPlanHistory: 'h'.repeat(24700), fplPlannerTeamId: '3855835',
};

test('a whole season of gameweeks: the stored cache never passes its budget, and holds what the next visit reads', async () => {
  const st = quotaStorage(QUOTA, OTHERS);
  let clock = NOW;
  const api = createFplApi({ fetchImpl: fakeProxy(sizeFor), storage: st, now: () => clock });
  for (let gw = 1; gw <= 38; gw++) {
    await api.getFixtures();
    await api.getEntry(1);
    await api.getEntryHistory(1);
    await api.getEntryTransfers(1);
    await api.getEntryPicks(1, gw);
    await api.getEventLive(gw);
    await api.getEventLive(gw, { force: true }); // a refresh mid-gameweek
    assert.ok(cacheChars(st) <= PERSIST_BUDGET_CHARS, `gameweek ${gw}: ${cacheChars(st)} stored`);
    const keys = cacheKeys(st);
    assert.ok(keys.includes(`event/${gw}/live`) && keys.includes('fixtures'), `gameweek ${gw}: ${keys.join(', ')}`);
    assert.deepEqual(keys.filter((k) => /live$/.test(k)), [`event/${gw}/live`], 'a finished gameweek\'s live data is never kept beside the current one');
    for (const [k, v] of Object.entries(OTHERS)) assert.equal(st.getItem(k), v, `${k} untouched`);
    clock += 7 * 86400000;
  }
  // and the origin kept its room: other apps' data plus at most the budget
  const others = Object.entries(OTHERS).reduce((n, [k, v]) => n + k.length + v.length, 0);
  assert.ok(st.used() <= others + PERSIST_BUDGET_CHARS);
});

test('the budget\'s edge: a copy exactly at the budget is stored, one character over is served but kept in memory only', async () => {
  // calibrate the stored overhead of one entry around its body, from storage itself
  const probe = quotaStorage();
  await createFplApi({ fetchImpl: fakeProxy(() => 10), storage: probe, now: () => NOW }).getFixtures();
  const stored = [...probe.map].find(([k]) => k.startsWith(CACHE_PREFIX));
  const overhead = stored[0].length + stored[1].length - 10;

  const exact = quotaStorage();
  const a = await createFplApi({ fetchImpl: fakeProxy(() => PERSIST_BUDGET_CHARS - overhead), storage: exact, now: () => NOW }).getFixtures();
  assert.equal(cacheChars(exact), PERSIST_BUDGET_CHARS, 'stored, at exactly the budget');
  assert.equal(a.data.pad.length, PERSIST_BUDGET_CHARS - overhead);

  const over = quotaStorage(QUOTA, { [CACHE_PREFIX + 'fixtures']: '{"old":true}' });
  const b = await createFplApi({ fetchImpl: fakeProxy(() => PERSIST_BUDGET_CHARS - overhead + 1), storage: over, now: () => NOW }).getFixtures();
  assert.equal(b.data.pad.length, PERSIST_BUDGET_CHARS - overhead + 1, 'the caller still gets the data');
  assert.equal(cacheChars(over), 0, 'not stored, and the older copy of it is gone rather than left stale');
});

test('making room inside the budget takes this app\'s oldest copies, never the newest and never another app\'s key', async () => {
  const st = quotaStorage(QUOTA, OTHERS);
  let clock = NOW;
  const api = createFplApi({ fetchImpl: fakeProxy(sizeFor), storage: st, now: () => clock });
  await api.getEventLive(11); clock += 1000;
  await api.getFixtures(); clock += 1000;
  await api.getEntry(1); clock += 1000;
  await api.getEventLive(12);
  // live 11 is the oldest receipt; it alone has to go for live 12 to fit
  assert.deepEqual(cacheKeys(st), ['entry/1', 'event/12/live', 'fixtures']);
  for (const [k, v] of Object.entries(OTHERS)) assert.equal(st.getItem(k), v, k);
});

test('a storage that refuses every write still answers every request', async () => {
  const st = quotaStorage(0);
  const api = createFplApi({ fetchImpl: fakeProxy(sizeFor), storage: st, now: () => NOW });
  const live = await api.getEventLive(14);
  const fx = await api.getFixtures();
  assert.equal(live.data.pad.length, SIZES.live);
  assert.equal(fx.data.pad.length, SIZES.fixtures);
  assert.equal(st.map.size, 0);
  // and the copy held in memory serves the next read without a request
  let calls = 0;
  const counting = createFplApi({ fetchImpl: async (u) => { calls++; return fakeProxy(sizeFor)(u); }, storage: st, now: () => NOW });
  await counting.getFixtures(); await counting.getFixtures();
  assert.equal(calls, 1);
});
