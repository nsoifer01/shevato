// Room for the trip (2026-12-09). A 28-change batch was refused with "this
// device's storage is full": shevato.com's apps share ONE localStorage quota,
// and it was within about a thousand characters of Chromium's limit, most of
// it re-downloadable caches (the FPL Planner's client cache alone held 2 MB).
// The trip write now gives up derivable caches on a genuine quota refusal and
// tries again; anything else that goes wrong is reported as what it was.
//
// Every expectation here comes from a rule written out in this file: a storage
// that models a fixed character budget the way a browser's quota refuses
// writes, the eviction order stated below, and the key lists read from the
// other apps' own source. The real-quota, 40-update batch with Photon stalled
// is block L of e2e/bulk-proposals.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import vm from 'node:vm';
import { bootApp, makeStorage, target, LS_KEY, item, trip, dbOf } from './app-harness.mjs';

const TL = createRequire(import.meta.url)('../js/trip-logic.js');
const here = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(resolve(here, p), 'utf8');

const quota = () => new DOMException('The quota has been exceeded.', 'QuotaExceededError');

// A Storage with a budget of `cap` characters over every key and value, which
// is how Chromium counts its per-origin localStorage quota. A write that would
// take the total over the budget throws, and leaves the old value in place.
function budgetStorage(cap, init = {}) {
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
      const after = used() - (map.has(k) ? k.length + map.get(k).length : 0) + k.length + v.length;
      if (after > cap) throw quota();
      map.set(k, v);
    },
    removeItem: (k) => { map.delete(k); },
  };
}

// The order the rule promises: stores no build reads first, then the largest
// derivable entry first. Written out here. The geocode and venue stores are
// never in it: they hold the places the traveller picked (2026-12-10).
function expectedOrder(entries) {
  const dead = ['trip-planner:venuegeo:v1', 'trip-planner:weather:v1'].filter((k) => k in entries);
  const derivable = Object.keys(entries).filter((k) => ['trip-planner:visa:v1', 'trip-planner:forecast:v2',
    'trip-planner:weather:v2', 'trip-planner:rates:v1'].includes(k) || k.startsWith('fpl-planner:cache:'))
    .sort((a, b) => entries[b].length - entries[a].length);
  return [...dead, ...derivable];
}

// What a full shevato.com origin holds besides caches: other apps' data, the
// sync engine's bookkeeping and conflict copies, this app's own settings.
const KEEP = {
  maptapRivalsGames: 'm'.repeat(30000),
  gymTrackerSessions: 'g'.repeat(20000),
  fplPlannerPlanHistory: 'h'.repeat(4000),
  'shevato:sync-conflict:abc': 'c'.repeat(9000),
  'shevato:sync-base:tripPlannerApp': 'b'.repeat(400),
  'trip-planner:timefmt': '24',
  'trip-planner:passport': 'NZ',
  'trip-planner:places:ownerToken': 't'.repeat(40),
  // they hold the traveller's picked places and hotels as well as lookups
  'trip-planner:geo:v3': 'q'.repeat(1100),
  'trip-planner:venuegeo:v2': 'p'.repeat(1600),
};
const CACHES = {
  'trip-planner:venuegeo:v1': 'o'.repeat(2700),
  'trip-planner:visa:v1': 'v'.repeat(37000),
  'fpl-planner:cache:event/12/live': 'f'.repeat(51000),
  'fpl-planner:cache:fixtures': 'x'.repeat(43000),
};
const total = (o) => Object.entries(o).reduce((n, [k, v]) => n + k.length + v.length, 0);

/* ---------------- isQuotaError ---------------- */

test('isQuotaError: every engine\'s quota refusal, and nothing else', () => {
  assert.equal(TL.isQuotaError(quota()), true, 'Chrome and Safari');
  assert.equal(TL.isQuotaError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' }), true, 'older Firefox');
  assert.equal(TL.isQuotaError({ name: 'Error', code: 22 }), true, 'legacy code');
  assert.equal(TL.isQuotaError({ name: 'Error', code: 1014 }), true, 'legacy Firefox code');
  assert.equal(TL.isQuotaError(new Error('QuotaExceededError')), false, 'a message that only mentions it is not one');
  assert.equal(TL.isQuotaError(new DOMException('denied', 'SecurityError')), false);
  assert.equal(TL.isQuotaError(new TypeError('x')), false);
  assert.equal(TL.isQuotaError(null), false);
  assert.equal(TL.isQuotaError(undefined), false);
});

/* ---------------- setItemMakingRoom ---------------- */

test('a write that fits gives nothing up', () => {
  const st = budgetStorage(1e6, { ...KEEP, ...CACHES });
  const r = TL.setItemMakingRoom(st, LS_KEY, 'x'.repeat(1000));
  assert.deepEqual(r, { ok: true, quota: false, error: null, evicted: [], thinned: [] });
  assert.equal(st.map.size, Object.keys(KEEP).length + Object.keys(CACHES).length + 1);
});

test('a full origin: caches go in the promised order, only until the write fits, and nothing else is touched', () => {
  const init = { ...KEEP, ...CACHES, [LS_KEY]: 'o'.repeat(5000) };
  const cap = total(init) + 500; // 500 characters of room left
  for (const grow of [400, 3000, 30000, 60000, 100000, 130000]) {
    const st = budgetStorage(cap, init);
    const value = 'n'.repeat(5000 + grow);
    // the rule: walk the order, freeing each entry, until the growth fits
    const order = expectedOrder(CACHES);
    let room = 500;
    const want = [];
    for (const k of order) { if (room >= grow) break; want.push(k); room += k.length + CACHES[k].length; }
    const r = TL.setItemMakingRoom(st, LS_KEY, value);
    assert.deepEqual(r.evicted, want, `growth ${grow}`);
    assert.equal(r.ok, room >= grow, `growth ${grow}`);
    assert.equal(st.getItem(LS_KEY), r.ok ? value : init[LS_KEY], 'a refused write keeps the old trip');
    for (const [k, v] of Object.entries(KEEP)) assert.equal(st.getItem(k), v, `${k} untouched at growth ${grow}`);
    for (const k of Object.keys(CACHES)) if (!want.includes(k)) assert.equal(st.getItem(k), CACHES[k], `${k} kept`);
    if (!r.ok) assert.equal(r.quota, true);
  }
});

test('nothing left to give up: refused as a quota failure, the stored trip unchanged', () => {
  const init = { ...KEEP, [LS_KEY]: 'o'.repeat(5000) };
  const st = budgetStorage(total(init), init);
  const r = TL.setItemMakingRoom(st, LS_KEY, 'n'.repeat(5001));
  assert.equal(r.ok, false);
  assert.equal(r.quota, true);
  assert.deepEqual(r.evicted, []);
  assert.equal(st.getItem(LS_KEY), init[LS_KEY]);
  assert.deepEqual(Object.fromEntries(st.map), init);
});

test('any other refusal is reported as itself and gives no cache up', () => {
  const st = budgetStorage(1e9, { ...KEEP, ...CACHES });
  const set = st.setItem;
  st.setItem = (k, v) => { if (k === LS_KEY) throw new DOMException('denied', 'SecurityError'); return set(k, v); };
  const r = TL.setItemMakingRoom(st, LS_KEY, 'x');
  assert.equal(r.ok, false);
  assert.equal(r.quota, false);
  assert.equal(r.error.name, 'SecurityError');
  assert.deepEqual(r.evicted, []);
  for (const k of Object.keys(CACHES)) assert.equal(st.getItem(k), CACHES[k]);
});

test('scales: a 2,000-item trip of 4,900-character notes stores once the derivable caches make room', () => {
  const items = Array.from({ length: 2000 }, (_, i) => ({ id: `i${i}`, details: `${i} `.padEnd(4900, 'w') }));
  const value = JSON.stringify({ trips: [{ items }] });
  const bigCaches = { 'fpl-planner:cache:a': 'f'.repeat(4e6), 'fpl-planner:cache:b': 'f'.repeat(4e6), 'trip-planner:visa:v1': 'v'.repeat(37e4) };
  const st = budgetStorage(value.length + 8e6, { ...KEEP, ...bigCaches });
  const r = TL.setItemMakingRoom(st, LS_KEY, value);
  assert.equal(r.ok, true);
  assert.equal(st.getItem(LS_KEY), value);
  for (const [k, v] of Object.entries(KEEP)) assert.equal(st.getItem(k), v);
});

/* ---------------- the lists, held to the code that owns each key ---------------- */

test('the cache lists name exactly this app\'s cache stores, and the FPL Planner\'s own derivable prefix', () => {
  const app = read('../js/app.js');
  const declared = (name) => (app.match(new RegExp(`const ${name} = '([^']+)'`)) || [])[1];
  const live = ['WEATHER_KEY', 'FORECAST_CACHE_KEY', 'RATES_KEY', 'VISA_KEY'].map(declared);
  const holdsPicks = ['GEO_KEY', 'VENUE_GEO_KEY'].map(declared);
  assert.ok([...live, ...holdsPicks].every(Boolean), JSON.stringify([live, holdsPicks]));
  assert.deepEqual([...TL.OWN_CACHE_KEYS].sort(), live.sort());
  for (const k of holdsPicks) {
    assert.equal([...TL.DEAD_CACHE_KEYS, ...TL.OWN_CACHE_KEYS].includes(k), false, `${k} holds picks: never a candidate`);
    assert.equal(TL.SHARED_CACHE_PREFIXES.some((p) => k.startsWith(p)), false, k);
  }
  for (const k of TL.DEAD_CACHE_KEYS) assert.equal(app.includes(`'${k}'`), false, `${k} is read by no build`);
  const fplPrefix = (read('../../fpl-planner/js/data/api.js').match(/export const CACHE_PREFIX = '([^']+)'/) || [])[1];
  assert.deepEqual(TL.SHARED_CACHE_PREFIXES, [fplPrefix]);
});

test('no reclaimable key is ever synced, so giving one up is never a delete on another device', () => {
  const cfg = read('../../../sync-system/app-sync-init.js');
  const synced = [...cfg.matchAll(/^\s*'([^']+)',?\s*(\/\/.*)?$/gm)].map((m) => m[1]);
  assert.ok(synced.includes(LS_KEY), 'the key list was read');
  for (const k of [...TL.DEAD_CACHE_KEYS, ...TL.OWN_CACHE_KEYS]) assert.equal(synced.includes(k), false, k);
  for (const p of TL.SHARED_CACHE_PREFIXES) assert.equal(synced.some((k) => k.startsWith(p)), false, p);
});

/* ---------------- through the site's real sync override ---------------- */

test('local and cloud agree: a refused write forwards nothing to sync, a stored one forwards exactly what was stored', () => {
  const init = { ...KEEP, ...CACHES, [LS_KEY]: 'o'.repeat(5000) };
  const st = budgetStorage(total(init) + 100, init);
  const forwarded = [];
  const win = new EventTarget();
  const fakeWindow = { addEventListener: (...a) => win.addEventListener(...a), dispatchEvent: (e) => win.dispatchEvent(e) };
  vm.runInContext(read('../../../sync-system/sync-immediate.js'), vm.createContext({
    window: fakeWindow, localStorage: st, console: { log() {}, warn() {}, error() {} }, Date, Map, Event, Error,
  }));
  fakeWindow.syncManager = { processChange: (key, value) => forwarded.push([key, value]) };
  fakeWindow.dispatchEvent(new Event('syncSystemReady'));

  // nothing reclaimable is enough: refused, and sync hears no trip write
  const tooBig = 'n'.repeat(5000 + 500000);
  const r1 = TL.setItemMakingRoom(st, LS_KEY, tooBig);
  assert.equal(r1.ok, false);
  assert.equal(forwarded.some(([k]) => k === LS_KEY), false, 'a refused write never reaches the sync layer');
  assert.equal(st.getItem(LS_KEY), init[LS_KEY]);

  // put the caches back and grow by what they can cover: one stored write, forwarded once with the stored value
  for (const [k, v] of Object.entries(CACHES)) st.map.set(k, v);
  forwarded.length = 0;
  const fits = 'n'.repeat(5000 + 40000);
  const r2 = TL.setItemMakingRoom(st, LS_KEY, fits);
  assert.equal(r2.ok, true);
  const tripForwards = forwarded.filter(([k]) => k === LS_KEY);
  assert.deepEqual(tripForwards, [[LS_KEY, fits]]);
  assert.deepEqual(forwarded.filter(([k]) => k !== LS_KEY).map(([k, v]) => [k, v]), r2.evicted.map((k) => [k, null]),
    'the only other forwards are the given-up caches, which no sync namespace owns');
});

/* ---------------- the app ---------------- */

const reply = (actions) => `Here are the changes.\n\n\`\`\`json\n${JSON.stringify({ tripActions: actions })}\n\`\`\``;
async function paste(app, actions) {
  app.$('#assistPasteBox').value = reply(actions);
  await Promise.all(app.$('#assistTierBody').dispatch('click', { target: target({ closest: { '#assistPasteReview': {} } }) }));
  return app.proposalCards('#assistMessages');
}
async function press(app, card) {
  const btn = target({ dataset: { act: 'accept-proposal' }, matches: ['button[data-act]'], closest: { '.assist-proposal': card } });
  await Promise.all(app.$('#assistMessages').dispatch('click', { target: btn }));
}
const DAY = '2027-06-12';
const plan = () => trip('A', 'Harbour week', [
  item({ id: 'a1', title: 'Harbour gym', location: 'Harbourtown', startDate: DAY, startTime: '09:00', details: 'Short note.' }),
  item({ id: 'k1', title: 'Ferry', type: 'transport', location: 'Harbourtown', startDate: DAY, startTime: '18:00', status: 'booked', confirmation: 'FX1', details: 'Keep me exactly.' }),
]);
// The app over a budgeted origin: the harness's storage, refusing past `cap`.
function budgetApp(cap, extra) {
  const storage = makeStorage({ [LS_KEY]: dbOf([plan()]), ...extra });
  const used = () => [...storage.map].reduce((n, [k, v]) => n + k.length + v.length, 0);
  const set = storage.map.set.bind(storage.map);
  storage.map.set = (k, v) => {
    const after = used() - (storage.map.has(k) ? k.length + storage.map.get(k).length : 0) + k.length + String(v).length;
    if (after > cap) throw quota();
    return set(k, v);
  };
  return { storage, app: bootApp({ storage }), used };
}
const LONG = 'Visitor pass, passport, indoor shoes, towel. '.repeat(100).slice(0, 4600).trim(); // the app trims notes

test('an Apply change on a full origin gives up caches and stores; other data and the untouched item are identical', async () => {
  const seed = makeStorage({ [LS_KEY]: dbOf([plan()]), ...KEEP, ...CACHES });
  const cap = [...seed.map].reduce((n, [k, v]) => n + k.length + v.length, 0) + 300;
  const { storage, app } = budgetApp(cap, { ...KEEP, ...CACHES });
  await app.settle();
  const [card] = await paste(app, [{ op: 'update', match: { id: 'a1' }, set: { details: LONG } }]);
  await press(app, card);
  await app.settle();
  const t = storage.json(LS_KEY).trips[0];
  // stored form: the first 500 characters on the item, the rest at trip level
  assert.equal(TL.unpackDetailsFromStorage(storage.json(LS_KEY)), 0);
  const db = storage.json(LS_KEY); TL.unpackDetailsFromStorage(db);
  assert.equal(db.trips[0].items.find((x) => x.id === 'a1').details, LONG);
  assert.deepEqual(t.items.find((x) => x.id === 'k1'), plan().items.find((x) => x.id === 'k1'));
  for (const [k, v] of Object.entries(KEEP)) assert.equal(storage.get(k), v, k);
  assert.equal(card.classList.contains('done'), true);
  assert.equal(app.toasts().some((m) => /Could not save/.test(m)), false, app.toasts().join(' | '));
});

test('a full origin with nothing to give up: the message says so, the card stays, and the press after room frees applies it', async () => {
  const seed = makeStorage({ [LS_KEY]: dbOf([plan()]), ...KEEP });
  const cap = [...seed.map].reduce((n, [k, v]) => n + k.length + v.length, 0) + 200;
  const { storage, app } = budgetApp(cap, KEEP);
  await app.settle();
  const stored = storage.get(LS_KEY);
  const [card] = await paste(app, [{ op: 'update', match: { id: 'a1' }, set: { details: LONG } }]);
  await press(app, card);
  await app.settle();
  assert.equal(storage.get(LS_KEY), stored);
  assert.equal(card.classList.contains('done'), false);
  assert.ok(app.toasts().some((m) => /^Could not save \(this device.{1,6}s storage for shevato\.com is full; every app on the site shares it/.test(m)
    && /nothing was changed/.test(m)), app.toasts().join(' | '));
  for (const [k, v] of Object.entries(KEEP)) assert.equal(storage.get(k), v, k);
  // the traveller frees room in another app, then presses again
  storage.map.delete('maptapRivalsGames');
  await press(app, card);
  await app.settle();
  const db = storage.json(LS_KEY); TL.unpackDetailsFromStorage(db);
  assert.equal(db.trips[0].items.find((x) => x.id === 'a1').details, LONG);
  assert.equal(card.classList.contains('done'), true);
});

test('a refusal that is NOT a full storage is not called one, and no cache is given up for it', async () => {
  const storage = makeStorage({ [LS_KEY]: dbOf([plan()]), ...CACHES });
  const app = bootApp({ storage });
  await app.settle();
  const set = storage.map.set.bind(storage.map);
  storage.map.set = (k, v) => { if (k === LS_KEY) throw new DOMException('The operation is insecure.', 'SecurityError'); return set(k, v); };
  const [card] = await paste(app, [{ op: 'update', match: { id: 'a1' }, set: { details: 'New' } }]);
  await press(app, card);
  await app.settle();
  const all = app.toasts().join(' | ');
  assert.ok(app.toasts().some((m) => m === 'Could not save (the browser refused the write: SecurityError), so nothing was changed.'), all);
  assert.equal(/storage is full|storage for shevato\.com is full/.test(all), false, all);
  // (the dead stores went at boot, by design; every live cache is untouched)
  for (const [k, v] of Object.entries(CACHES)) if (!TL.DEAD_CACHE_KEYS.includes(k)) assert.equal(storage.get(k), v, k);
  assert.equal(card.classList.contains('done'), false);
});

test('a display preference refused for another reason is not called a full storage; a quota refusal still is', async () => {
  for (const [err, said] of [[new DOMException('denied', 'SecurityError'), /\(the browser refused the write: SecurityError\)/], [quota(), /\(storage is full\)/]]) {
    const storage = makeStorage({ [LS_KEY]: dbOf([plan()]) });
    const app = bootApp({ storage });
    await app.settle();
    const set = storage.map.set.bind(storage.map);
    storage.map.set = (k, v) => { if (k === 'trip-planner:timefmt') throw err; return set(k, v); };
    await app.menu('timefmt');
    const msg = app.toasts().find((m) => /could not be saved on this device/.test(m)) || '';
    assert.match(msg, said, app.toasts().join(' | '));
  }
});

test('boot drops only the stores no build reads; every other key, cache or data, is left as it was', async () => {
  const dead = { 'trip-planner:venuegeo:v1': 'o'.repeat(2700), 'trip-planner:weather:v1': 'w'.repeat(1200) };
  const live = Object.fromEntries(Object.entries(CACHES).filter(([k]) => !(k in dead)));
  const storage = makeStorage({ [LS_KEY]: dbOf([plan()]), ...KEEP, ...live, ...dead });
  const app = bootApp({ storage });
  await app.settle();
  for (const k of Object.keys(dead)) assert.equal(storage.get(k), null, `${k} removed`);
  for (const [k, v] of Object.entries({ ...KEEP, ...live })) assert.equal(storage.get(k), v, `${k} kept`);
  assert.deepEqual(Object.keys(dead).sort(), [...TL.DEAD_CACHE_KEYS].sort());
});

test('newestByAt keeps the newest entries by their stamp, and the typical-weather store is capped with it', () => {
  const cache = {};
  for (let i = 0; i < 400; i++) cache[`place${i}|0${(i % 9) + 1}`] = { at: 1000 + i, lo: 1, hi: 2, wet: 3 };
  cache.unstamped = { lo: 1 };
  const kept = TL.newestByAt(cache, 300);
  const want = Object.keys(cache).filter((k) => k !== 'unstamped').sort((a, b) => cache[b].at - cache[a].at).slice(0, 300);
  assert.deepEqual(Object.keys(kept).sort(), want.sort());
  assert.equal(Object.keys(cache).length, 401, 'the input is untouched');
  assert.deepEqual(TL.newestByAt({ a: { at: 1 } }, 300), { a: { at: 1 } });
  const app = read('../js/app.js');
  assert.match(app, /const WEATHER_CACHE_MAX = 300;/);
  assert.match(app, /weatherCache = newestByAt\(weatherCache, WEATHER_CACHE_MAX\);\s*try \{ localStorage\.setItem\(WEATHER_KEY/);
});

// The retired World Cup tools' caches (2026-12-10). The expected list is
// written out here from the removed pages (git show f535fc88^:tools/*.html),
// not read from trip-logic, and so are the keys those pages kept that are NOT
// caches: they must survive every boot.
const RETIRED_CACHES = { 'wcf-players': JSON.stringify({ ts: 1, data: 'p'.repeat(7000) }), 'wcf-squads': '{"ts":1,"data":[]}', 'wcf-rounds': '{"ts":1,"data":[]}', 'sp-wc-cache': '{"ts":1,"events":[]}', 'sp-wc-key': 'k'.repeat(32) };
const RETIRED_NOT_CACHES = {  'wcf-squad': '[1,2,3]', 'sp-wc-auto': '1', 'sp-wc-sound': '0', 'sp-wc-locks': '{"e1":{"h":1.9}}', 'sp-wc-results': '{"e1":"2-1"}', shopifySelectors: '{"a":1}', 'wcf-something-new': 'x' };

test('boot removes the retired tools\' caches by exact name, keeps everything else to the byte, and a second boot changes nothing', async () => {
  assert.deepEqual([...TL.RETIRED_TOOL_KEYS].sort(), Object.keys(RETIRED_CACHES).sort());
  const others = { [LS_KEY]: dbOf([plan()]), ...KEEP, ...CACHES, ...RETIRED_NOT_CACHES };
  const storage = makeStorage({ ...others, ...RETIRED_CACHES });
  // every key but the trip, which boot rewrites in its canonical form (repair on load, unrelated)
  const want = Object.fromEntries([...storage.map].filter(([k]) => k !== LS_KEY && !(k in RETIRED_CACHES) && !TL.DEAD_CACHE_KEYS.includes(k)));
  await bootApp({ storage }).settle();
  for (const k of Object.keys(RETIRED_CACHES)) assert.equal(storage.get(k), null, `${k} removed`);
  const after1 = Object.fromEntries(storage.map);
  for (const [k, v] of Object.entries(want)) assert.equal(after1[k], v, `${k} kept, whole value`);
  // nothing else removed; the one key boot adds is which trip is open
  assert.deepEqual(Object.keys(after1).filter((k) => k !== LS_KEY && k !== 'trip-planner:open-trip').sort(), Object.keys(want).sort());
  assert.equal(after1[LS_KEY].includes('Keep me exactly.'), true);
  await bootApp({ storage }).settle();
  assert.deepEqual(Object.fromEntries(storage.map), after1, 'idempotent: a second boot removes nothing more');
});

test('no code on the site writes or reads a retired key, and none is synced, so removing one never takes live data', () => {
  const root = resolve(here, '../../..');
  const files = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (['node_modules', '.git', 'dist', '.features', '.reports', '.screenshots', 'vendor', 'data'].includes(e.name)) continue;
      const p = resolve(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(m?js|html)$/.test(e.name)) files.push(p);
    }
  };
  walk(root);
  const allowed = new Set([resolve(here, '../js/trip-logic.js'), resolve(here, 'storage-room.test.mjs'), resolve(here, 'cross-app-storage.test.mjs')]);
  const hits = files.filter((f) => !allowed.has(f) && TL.RETIRED_TOOL_KEYS.some((k) => readFileSync(f, 'utf8').includes(k)));
  assert.deepEqual(hits.map((f) => f.slice(root.length + 1)), []);
  const synced = read('../../../sync-system/app-sync-init.js');
  for (const k of TL.RETIRED_TOOL_KEYS) assert.equal(synced.includes(`'${k}'`), false, k);
});
