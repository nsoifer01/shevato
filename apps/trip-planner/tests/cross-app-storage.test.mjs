// Two apps, one origin (2026-12-10). shevato.com's apps share ONE localStorage
// quota, so the Trip Planner and the FPL Planner are tested here on the SAME
// storage, with the real code of both: the FPL Planner's client (its persisted
// cache and its budget) and the Trip Planner app booted through the harness
// (its save, its reclaim, its cards). The storage refuses writes past
// Chromium's quota of 5,242,880 characters (measured), and it starts from the
// owner's measured mix of data (sizes from a read-only copy of the owner's
// Chrome profile, 2026-12-09 and 2026-12-10; synthetic contents). Every
// expectation is a sum or a comparison over what is actually stored.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { bootApp, makeStorage, target, LS_KEY, item, trip, dbOf } from './app-harness.mjs';
import { createFplApi, CACHE_PREFIX as FPL_PREFIX, PERSIST_BUDGET_CHARS } from '../../fpl-planner/js/data/api.js';

const TL = createRequire(import.meta.url)('../js/trip-logic.js');
const QUOTA = 5242880;
const NOW = Date.parse('2026-12-01T12:00:00Z');

// Other apps' data and the sync engine's keys, at the owner's sizes. None of it
// is a cache any app may give up.
const OWNER_DATA = {
  maptapRivalsGames: 'm'.repeat(486078), gymTrackerSessions: 'g'.repeat(308395), maptapRivalsDays: 'd'.repeat(88825),
  marioKartWorldRaces: 'k'.repeat(60756), marioKartWorldAutoBackup: 'b'.repeat(50302), gymTrackerAchievements: 'a'.repeat(38699),
  fplPlannerPlanHistory: 'h'.repeat(24724), footballH2HGames: 'f'.repeat(15924), 'shevato:sync-base:gymTrackerApp': 's'.repeat(101909),
  // what the retired World Cup tools kept that is not a cache: never removed
  'wcf-squad': '[1,2,3]', 'sp-wc-locks': 'l'.repeat(14896), 'sp-wc-results': 'r'.repeat(21895),
  ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`shevato:sync-conflict:c${i}`, 'c'.repeat(30850)])),
};
// What the retired tools left that the Trip Planner's boot removes (the caches, and the API key the owner approved removing), at the owner's sizes.
const RETIRED = { 'wcf-players': 'w'.repeat(758417), 'wcf-rounds': 'r'.repeat(72689), 'wcf-squads': 's'.repeat(3518), 'sp-wc-cache': 'o'.repeat(8425), 'sp-wc-key': 'k'.repeat(32) };
const TP_CACHES = { 'trip-planner:visa:v1': 'v'.repeat(370292), 'trip-planner:venuegeo:v2': 'p'.repeat(16694), 'trip-planner:geo:v3': 'q'.repeat(11331) };

const sumOf = (map, pred) => [...map].filter(([k]) => pred(k)).reduce((n, [k, v]) => n + k.length + v.length, 0);
const fplChars = (map) => sumOf(map, (k) => k.startsWith(FPL_PREFIX));

// The harness's storage, refusing past the quota, and the Storage view of the
// same map that the FPL client is given: one origin, two apps.
function sharedOrigin(init) {
  const storage = makeStorage(init);
  const used = () => sumOf(storage.map, () => true);
  const set = storage.map.set.bind(storage.map);
  storage.map.set = (k, v) => {
    v = String(v);
    if (used() - (storage.map.has(k) ? k.length + storage.map.get(k).length : 0) + k.length + v.length > QUOTA) {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    }
    return set(k, v);
  };
  const view = {
    get length() { return storage.map.size; },
    key: (i) => [...storage.map.keys()][i] ?? null,
    getItem: (k) => storage.get(k),
    setItem: (k, v) => { storage.map.set(k, String(v)); },
    removeItem: (k) => { storage.map.delete(k); },
  };
  return { storage, view, used };
}

const SIZES = { live: 514000, fixtures: 438000, picks: 1900, entry: 5800 };
function fpl(view, clock) {
  const size = (p) => (/live$/.test(p) ? SIZES.live : p === 'fixtures' ? SIZES.fixtures : /picks$/.test(p) ? SIZES.picks : SIZES.entry);
  const requests = [];
  const api = createFplApi({
    storage: view, now: () => clock.t,
    fetchImpl: async (url) => {
      const path = decodeURIComponent(new URL(url, 'https://x.test').searchParams.get('path'));
      requests.push(path);
      return new Response(JSON.stringify({ path, pad: 'p'.repeat(size(path)) }), {
        headers: { 'Content-Type': 'application/json', 'x-fpl-cache': 'miss', 'x-fpl-fetched-at': '2026-12-01T12:00:00Z', 'x-fpl-stale': 'false', 'x-fpl-age-seconds': '0' },
      });
    },
  });
  return { api, requests };
}
// One FPL Planner visit: what its app reads on load.
async function fplVisit(api, gw, force = false) {
  await api.getFixtures({ force });
  await api.getEntry(1, { force });
  await api.getEntryPicks(1, gw, { force });
  await api.getEventLive(gw, { force });
}

// A trip whose notes are long (the owner's trip was 150-164K characters).
const LONG = (i) => `Day plan ${i}: ` + 'walk to the station, take the line two stops, allow time for tickets. '.repeat(70).trim();
function bigTrip(n = 40) {
  return trip('T', 'Long trip', Array.from({ length: n }, (_, i) => item({
    id: `it${i}`, title: `Stop ${i}`, location: 'Harbourtown', startDate: '2027-01-1' + (i % 9), startTime: '10:00', details: LONG(i),
  })));
}
const reply = (actions) => `Here are the changes.\n\n\`\`\`json\n${JSON.stringify({ tripActions: actions })}\n\`\`\``;
// The cards of THIS reply only (earlier replies' cards stay in the panel).
async function paste(app, actions) {
  const had = app.proposalCards('#assistMessages').length;
  app.$('#assistPasteBox').value = reply(actions);
  await Promise.all(app.$('#assistTierBody').dispatch('click', { target: target({ closest: { '#assistPasteReview': {} } }) }));
  return app.proposalCards('#assistMessages').slice(had);
}
async function press(app, card) {
  const btn = target({ dataset: { act: 'accept-proposal' }, matches: ['button[data-act]'], closest: { '.assist-proposal': card } });
  await Promise.all(app.$('#assistMessages').dispatch('click', { target: btn }));
}
const storedNotes = (storage, id) => { const db = storage.json(LS_KEY); TL.unpackDetailsFromStorage(db); return db.trips[0].items.find((x) => x.id === id).details; };
const unchanged = (storage, keys) => keys.filter((k) => storage.get(k) !== (OWNER_DATA[k] ?? TP_CACHES[k]));

test('prolonged use: a season of FPL visits between Trip Planner edits never fills the origin, and no trip save ever has to give a cache up', async () => {
  const { storage, view, used } = sharedOrigin({ [LS_KEY]: dbOf([bigTrip()]), ...OWNER_DATA, ...TP_CACHES, ...RETIRED });
  const app = bootApp({ storage });
  await app.settle();
  for (const k of Object.keys(RETIRED)) assert.equal(storage.get(k), null, `${k}: removed at boot`);
  const clock = { t: NOW };
  const { api } = fpl(view, clock);
  let maxUsed = 0;
  for (let gw = 1; gw <= 38; gw++) {
    await fplVisit(api, gw);
    await fplVisit(api, gw, true); // a refresh later the same week
    assert.ok(fplChars(storage.map) <= PERSIST_BUDGET_CHARS, `gw ${gw}: FPL holds ${fplChars(storage.map)}`);
    // a Trip Planner edit after each visit: one item's notes rewritten, ~5k characters
    const [card] = await paste(app, [{ op: 'update', match: { id: `it${gw % 40}` }, set: { details: LONG(gw + 100) } }]);
    await press(app, card);
    await app.settle();
    assert.equal(card.classList.contains('done'), true, `gw ${gw}: the edit was stored`);
    assert.equal(storedNotes(storage, `it${gw % 40}`), LONG(gw + 100));
    assert.deepEqual(unchanged(storage, Object.keys({ ...OWNER_DATA, ...TP_CACHES })), [], `gw ${gw}: no data and no Trip Planner cache was touched`);
    maxUsed = Math.max(maxUsed, used());
    clock.t += 7 * 86400000;
  }
  assert.ok(QUOTA - maxUsed > 700000, `at its fullest the origin still had ${QUOTA - maxUsed} characters free`);
  assert.equal(app.toasts().some((m) => /Could not save/.test(m)), false);
});

test('the owner\'s state before the fix (FPL holding 2 MB, the origin full): a long-notes import stores, then FPL rebuilds inside its budget and the next import needs nothing', async () => {
  // three finished gameweeks' live data and the fixtures, as an older FPL client left them
  const clock = { t: NOW };
  const legacy = {};
  for (const [k, n, at] of [['event/12/live', 514600, NOW - 3e9], ['event/13/live', 512400, NOW - 2e9], ['event/14/live', 514400, NOW - 1e9], ['fixtures', 438300, NOW - 5e8]]) {
    legacy[FPL_PREFIX + k] = JSON.stringify({ fetchedAt: '2026-11-01T00:00:00Z', stale: false, receivedAt: at, data: { pad: 'p'.repeat(n - 80) } });
  }
  const base = { [LS_KEY]: dbOf([bigTrip()]), ...OWNER_DATA, ...TP_CACHES, ...legacy };
  const total = sumOf(new Map(Object.entries(base).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])), () => true);
  // fill to the owner's measured state: within ~1,100 characters of the quota
  const { storage, view, used } = sharedOrigin({ ...base, gymTrackerPrograms: 'x'.repeat(QUOTA - total - 1100 - 18) });
  assert.ok(QUOTA - used() <= 1200, `starts full: ${QUOTA - used()} free`);
  const app = bootApp({ storage });
  await app.settle();
  // the owner's import, in shape: many updates with long notes, applied through the cards
  const cards = await paste(app, Array.from({ length: 28 }, (_, i) => ({ op: 'update', match: { id: `it${i}` }, set: { details: LONG(i + 500) } })));
  for (const c of cards) await press(app, c);
  await app.settle();
  assert.equal(cards.filter((c) => c.classList.contains('done')).length, 28);
  for (let i = 0; i < 28; i++) assert.equal(storedNotes(storage, `it${i}`), LONG(i + 500));
  assert.deepEqual(unchanged(storage, Object.keys(OWNER_DATA)), [], 'no other app\'s data was touched');

  // the FPL Planner's next visit rebuilds what it needs, inside its budget
  const { api, requests } = fpl(view, clock);
  await fplVisit(api, 15);
  assert.ok(fplChars(storage.map) <= PERSIST_BUDGET_CHARS, String(fplChars(storage.map)));
  assert.ok(requests.includes('event/15/live'));
  // and the next import, as big again, stores without giving anything up
  const before = Object.fromEntries([...storage.map].filter(([k]) => k.startsWith(FPL_PREFIX) || k.startsWith('trip-planner:') && k !== LS_KEY));
  const more = await paste(app, Array.from({ length: 28 }, (_, i) => ({ op: 'update', match: { id: `it${i}` }, set: { details: LONG(i + 900) } })));
  for (const c of more) await press(app, c);
  await app.settle();
  assert.equal(more.filter((c) => c.classList.contains('done')).length, 28);
  for (const [k, v] of Object.entries(before)) assert.equal(storage.get(k), v, `${k} kept: nothing had to be given up`);
});

test('switching back and forth 50 times: storage settles, FPL asks again only when its copies expire, and no cache is given up', async () => {
  const { storage, view } = sharedOrigin({ [LS_KEY]: dbOf([bigTrip()]), ...OWNER_DATA, ...TP_CACHES });
  const app = bootApp({ storage });
  await app.settle();
  const clock = { t: NOW };
  const { api, requests } = fpl(view, clock);
  const totals = [];
  for (let i = 0; i < 50; i++) {
    await fplVisit(api, 20);
    const [card] = await paste(app, [{ op: 'update', match: { id: `it${i % 40}` }, set: { details: LONG(i + 2000) } }]);
    await press(app, card);
    await app.settle();
    totals.push(sumOf(storage.map, () => true));
    clock.t += 20 * 1000; // twenty seconds a switch
  }
  // the trip's own notes vary by a few characters an edit; nothing else may grow
  assert.ok(Math.max(...totals) - Math.min(...totals) < 2000, `${Math.min(...totals)}..${Math.max(...totals)}`);
  // live data lives 60 s, fixtures 30 min, the manager's entries 5 min (CLIENT_TTL): 50 switches 20 s apart span 1,000 s
  const count = (p) => requests.filter((x) => x === p).length;
  assert.equal(count('fixtures'), 1, 'fixtures were read from the stored copy every time after the first');
  assert.ok(count('event/20/live') <= 17, `live data refetched ${count('event/20/live')} times, about once a minute at most`);
  assert.deepEqual(unchanged(storage, Object.keys({ ...OWNER_DATA, ...TP_CACHES })), []);
});

test('genuinely full with nothing to give up: the trip save is refused whole and says why, FPL still answers, and nobody else\'s data moves', async () => {
  const base = { [LS_KEY]: dbOf([bigTrip()]), ...OWNER_DATA };
  const total = sumOf(new Map(Object.entries(base).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])), () => true);
  const { storage, view } = sharedOrigin({ ...base, gymTrackerPrograms: 'x'.repeat(QUOTA - total - 200 - 18) });
  const app = bootApp({ storage });
  await app.settle();
  const stored = storage.get(LS_KEY);
  const [card] = await paste(app, [{ op: 'update', match: { id: 'it1' }, set: { details: LONG(1) + ' and one more long paragraph '.repeat(30) } }]);
  await press(app, card);
  await app.settle();
  assert.equal(storage.get(LS_KEY), stored);
  assert.equal(card.classList.contains('done'), false);
  assert.ok(app.toasts().some((m) => /storage for shevato\.com is full/.test(m)), app.toasts().join(' | '));
  // the FPL Planner opened now: every write refused, every request still answered
  const { api } = fpl(view, { t: NOW });
  const live = await api.getEventLive(16);
  assert.equal(live.data.pad.length, SIZES.live);
  assert.equal(fplChars(storage.map), 0);
  assert.deepEqual(unchanged(storage, Object.keys(OWNER_DATA)), []);
  assert.equal(storage.get(LS_KEY), stored);
});
