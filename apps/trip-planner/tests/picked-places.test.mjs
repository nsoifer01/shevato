// A place, hotel or venue the traveller PICKED from a list is their choice,
// not a cache line (2026-12-10). It shares two stores with automatic lookups:
// `trip-planner:geo:v3` (the free geocoder's answers, plus picked hotels and
// places) and `trip-planner:venuegeo:v2` (Google's and Photon's venue points,
// plus picked venues). These tests hold picks to surviving everything that
// trims or gives up those stores: the caps, the 29-day expiry, a later
// automatic answer for the same place, a reload, and quota recovery whether it
// succeeds or not. Expected results are written out here, never read back
// from the code under test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { bootApp, makeStorage, target, LS_KEY, item, trip, dbOf } from './app-harness.mjs';

const TL = createRequire(import.meta.url)('../js/trip-logic.js');
const here = dirname(fileURLToPath(import.meta.url));
const app = readFileSync(resolve(here, '../js/app.js'), 'utf8');
const DAY = 86400000;
const NOW = Date.parse('2027-03-01T12:00:00Z');

const pickedHotel = { lat: 13.739, lon: 100.56, name: 'Harbour Hotel', cc: 'TH', country: 'Thailand', conf: 'confident', admin: ['Bangkok'], picked: true };
// written by the picker before the marker existed: no `kind`, no `picked`
const legacy = { lat: 35.0116, lon: 135.7681, name: 'Kyoto', cc: 'JP', country: 'Japan', conf: 'confident', admin: [] };
const auto = (i) => ({ lat: i / 10, lon: i / 10, name: `Town ${i}`, cc: 'XX', country: 'X', conf: 'confident', kind: 'town', admin: [] });

/* ---------------- the geocode store ---------------- */

test('geocode cap: only entries known to be automatic are trimmed, oldest inserted first; picks and unmarked older entries never are', () => {
  const cache = { 'harbour hotel': { ...pickedHotel }, kyoto: { ...legacy } };
  for (let i = 0; i < 520; i++) cache[`town ${i}`] = auto(i);
  cache['late pick'] = { ...pickedHotel, name: 'Late pick' };
  TL.trimGeoCache(cache, 500);
  // 520 automatic entries, cap 500: towns 0..19 go, nothing else
  for (let i = 0; i < 20; i++) assert.equal(cache[`town ${i}`], undefined, `town ${i} trimmed`);
  for (let i = 20; i < 520; i++) assert.deepEqual(cache[`town ${i}`], auto(i), `town ${i} kept`);
  assert.deepEqual(cache['harbour hotel'], pickedHotel);
  assert.deepEqual(cache['late pick'], { ...pickedHotel, name: 'Late pick' });
  assert.deepEqual(cache.kyoto, legacy, 'cannot be told apart from a pick, so kept');
  assert.equal(Object.keys(cache).length, 503);
  assert.equal(TL.GEO_AUTO_MAX, 500);
});

test('geocode cap: a store of picks and unmarked entries alone is never trimmed, however many', () => {
  const cache = {};
  for (let i = 0; i < 700; i++) cache[`pick ${i}`] = i % 2 ? { ...pickedHotel, name: `p${i}` } : { ...legacy, name: `l${i}` };
  const before = JSON.stringify(cache);
  TL.trimGeoCache(cache, 500);
  assert.equal(JSON.stringify(cache), before);
});

test('secondary guard: the geocode and venue stores have one write path each, and nothing else writes them', () => {
  // the behaviour is tested below; this only stops a new direct write appearing
  const direct = [...app.matchAll(/localStorage\.setItem\((GEO_KEY|VENUE_GEO_KEY)\b/g)].length;
  assert.equal(direct, 2, 'one best-effort write in writeGeoStore and one in writeVenueStore');
  assert.equal([...app.matchAll(/setItemMakingRoom\(localStorage, (GEO_KEY|VENUE_GEO_KEY)\b/g)].length, 2);
  assert.equal([...app.matchAll(/function (writeGeoStore|writeVenueStore)\(/g)].length, 2);
});

/* ---------------- the venue store ---------------- */

test('venue store: a pick outlives the 29-day expiry and the cap on reload, while unmarked entries keep both rules', () => {
  const stored = {
    'picked venue|kyoto': { lat: 35.01, lon: 135.77, at: NOW - 400 * DAY, picked: true },
    'old google point|kyoto': { lat: 35.02, lon: 135.78, at: NOW - 30 * DAY },
    'fresh point|kyoto': { lat: 35.03, lon: 135.79, at: NOW - DAY },
  };
  for (let i = 0; i < 305; i++) stored[`auto ${i}|x`] = { lat: 1, lon: 1, at: NOW - 2 * DAY + i };
  const loaded = TL.normalizeVenueCache(JSON.parse(JSON.stringify(stored)), NOW);
  assert.deepEqual(loaded['picked venue|kyoto'], stored['picked venue|kyoto'], 'kept with its marker, a year on');
  assert.equal(loaded['old google point|kyoto'], undefined, 'Google coordinates still go at 29 days');
  // 306 fresh automatic entries, cap 300: the 6 oldest go
  const autos = Object.keys(loaded).filter((k) => !loaded[k].picked);
  assert.equal(autos.length, 300);
  for (let i = 0; i < 6; i++) assert.equal(loaded[`auto ${i}|x`], undefined, `auto ${i} trimmed`);
  assert.ok(loaded['fresh point|kyoto']);
});

test('venue store: an automatic answer for a picked venue leaves the pick alone; a new pick replaces anything', () => {
  const cache = { 'v|kyoto': { lat: 35.01, lon: 135.77, at: NOW - DAY, picked: true } };
  TL.rememberVenue(cache, 'v|kyoto', { lat: 40, lon: 40 }, NOW, false);
  assert.deepEqual(cache['v|kyoto'], { lat: 35.01, lon: 135.77, at: NOW - DAY, picked: true });
  TL.rememberVenue(cache, 'v|kyoto', { lat: 36, lon: 136 }, NOW, true);
  assert.deepEqual(cache['v|kyoto'], { lat: 36, lon: 136, at: NOW, picked: true });
  const plain = { 'w|kyoto': { lat: 1, lon: 1, at: NOW - DAY } };
  TL.rememberVenue(plain, 'w|kyoto', { lat: 2, lon: 2 }, NOW, false);
  assert.deepEqual(plain['w|kyoto'], { lat: 2, lon: 2, at: NOW }, 'automatic over automatic, as before');
});

test('venue store: the cap counts and trims automatic entries only', () => {
  const cache = {};
  for (let i = 0; i < 10; i++) cache[`p${i}`] = { lat: 1, lon: 1, at: NOW - 900 * DAY, picked: true };
  for (let i = 0; i < 300; i++) cache[`a${i}`] = { lat: 1, lon: 1, at: NOW - 300 + i };
  TL.rememberVenue(cache, 'a-new', { lat: 2, lon: 2 }, NOW, false);
  for (let i = 0; i < 10; i++) assert.ok(cache[`p${i}`], `pick ${i} kept`);
  assert.equal(cache.a0, undefined, 'the oldest automatic entry made room');
  assert.equal(Object.keys(cache).filter((k) => !cache[k].picked).length, 300);
});

/* ---------------- quota recovery, through the app ---------------- */

const GEO = JSON.stringify({ 'harbour hotel': pickedHotel, kyoto: legacy, 'town 1': auto(1) });
const VENUE = JSON.stringify({ 'picked venue|harbourtown': { lat: 13.74, lon: 100.55, at: NOW - 60 * DAY, picked: true } });
const OTHER = { maptapRivalsGames: 'm'.repeat(20000), 'shevato:sync-conflict:x': 'c'.repeat(4000) };

function plan() {
  return trip('A', 'Harbour week', [
    item({ id: 'a1', type: 'activity', title: 'Harbour gym', location: 'Harbourtown', startDate: '2027-06-12', startTime: '09:00', details: 'Short note.' }),
  ]);
}
// a storage refusing writes past `cap` characters, the way the browser's quota does
function capped(cap, init) {
  const storage = makeStorage(init);
  const used = () => [...storage.map].reduce((n, [k, v]) => n + k.length + v.length, 0);
  const set = storage.map.set.bind(storage.map);
  storage.map.set = (k, v) => {
    v = String(v);
    if (used() - (storage.map.has(k) ? k.length + storage.map.get(k).length : 0) + k.length + v.length > cap) {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    }
    return set(k, v);
  };
  return { storage, used };
}
async function applyNote(app, note) {
  app.$('#assistPasteBox').value = `Here.\n\n\`\`\`json\n${JSON.stringify({ tripActions: [{ op: 'update', match: { id: 'a1' }, set: { details: note } }] })}\n\`\`\``;
  await Promise.all(app.$('#assistTierBody').dispatch('click', { target: target({ closest: { '#assistPasteReview': {} } }) }));
  const cards = app.proposalCards('#assistMessages');
  const card = cards[cards.length - 1];
  await Promise.all(app.$('#assistMessages').dispatch('click', { target: target({ dataset: { act: 'accept-proposal' }, matches: ['button[data-act]'], closest: { '.assist-proposal': card } }) }));
  await app.settle();
  return card;
}
const LONG = 'Walk to the gym, then the pier. '.repeat(120).trim();

// A geocode store with picks AND enough automatic entries to be the largest
// store on the device: the size-ordered reclaim would take it first.
const BIG_GEO = JSON.stringify(Object.assign({ 'harbour hotel': pickedHotel, kyoto: legacy },
  Object.fromEntries(Array.from({ length: 90 }, (_, i) => [`town ${i}`, auto(i)]))));

test('quota recovery that SUCCEEDS gives up caches only: the picks in both stores are kept to the byte', async () => {
  // the visa cache alone makes the room; the geocode store is larger, and is still not touched
  const init = { [LS_KEY]: dbOf([plan()]), 'trip-planner:geo:v3': BIG_GEO, 'trip-planner:venuegeo:v2': VENUE, ...OTHER,
    'trip-planner:visa:v1': 'v'.repeat(6000) };
  assert.ok(BIG_GEO.length > 6000, String(BIG_GEO.length));
  const total = Object.entries(init).reduce((n, [k, v]) => n + k.length + (typeof v === 'string' ? v : JSON.stringify(v)).length, 0);
  const { storage } = capped(total + 600, init);
  const app = bootApp({ storage });
  await app.settle();
  const card = await applyNote(app, LONG);
  assert.equal(card.classList.contains('done'), true, 'stored, after making room');
  assert.equal(storage.get('trip-planner:visa:v1'), null, 'room came from the visa cache');
  assert.equal(storage.get('trip-planner:geo:v3'), BIG_GEO);
  assert.equal(storage.get('trip-planner:venuegeo:v2'), VENUE);
  for (const [k, v] of Object.entries(OTHER)) assert.equal(storage.get(k), v, k);
});

test('quota recovery that FAILS (nothing derivable left) gives up only automatic entries, refuses the save, and keeps every pick to the byte', async () => {
  const init = { [LS_KEY]: dbOf([plan()]), 'trip-planner:geo:v3': GEO, 'trip-planner:venuegeo:v2': VENUE, ...OTHER };
  const total = Object.entries(init).reduce((n, [k, v]) => n + k.length + (typeof v === 'string' ? v : JSON.stringify(v)).length, 0);
  const { storage } = capped(total + 600, init);
  const app = bootApp({ storage });
  await app.settle();
  const stored = storage.get(LS_KEY);
  const card = await applyNote(app, LONG);
  assert.equal(card.classList.contains('done'), false, 'refused');
  assert.equal(storage.get(LS_KEY), stored);
  assert.ok(app.toasts().some((m) => /storage for shevato\.com is full/.test(m)), app.toasts().join(' | '));
  // the automatic "town 1" went; the pick and the unmarked (possibly picked) Kyoto stayed
  assert.equal(storage.get('trip-planner:geo:v3'), JSON.stringify({ 'harbour hotel': pickedHotel, kyoto: legacy }));
  assert.equal(storage.get('trip-planner:venuegeo:v2'), VENUE, 'a store of picks only has nothing to give');
  for (const [k, v] of Object.entries(OTHER)) assert.equal(storage.get(k), v, k);
});

test('a reload keeps picks: boot reads the stores without rewriting or trimming them', async () => {
  const storage = makeStorage({ [LS_KEY]: dbOf([plan()]), 'trip-planner:geo:v3': GEO, 'trip-planner:venuegeo:v2': VENUE });
  await bootApp({ storage }).settle();
  await bootApp({ storage }).settle();
  assert.equal(storage.get('trip-planner:geo:v3'), GEO);
  assert.equal(storage.get('trip-planner:venuegeo:v2'), VENUE);
});

/* ---------------- behaviour, through the app (2026-12-10, review round 5) ---------------- */

// Open-Meteo (the Place field's list), Nominatim (the free geocoder) and Photon
// (the title list) answers, in the shapes those services send.
const OPEN_METEO = (name, lat, lon) => new Response(JSON.stringify({ results: [{ name, latitude: lat, longitude: lon, country_code: 'JP', country: 'Japan', admin1: name, feature_code: 'PPLA', population: 1000000 }] }));
const NOMINATIM = (name, lat, lon, type = 'city') => new Response(JSON.stringify([{ lat: String(lat), lon: String(lon), display_name: `${name}, Japan`, importance: 0.7, addresstype: type, address: { country_code: 'jp', country: 'Japan' } }]));
const PHOTON = (name, lat, lon) => new Response(JSON.stringify({ features: [{ geometry: { coordinates: [lon, lat] }, properties: { name, osm_key: 'amenity', osm_value: 'restaurant', city: 'Kyoto', country: 'Japan', countrycode: 'JP' } }] }));
const PICK = { lat: 35.0116, lon: 135.7681 };          // Kyoto, as picked
const PREFECTURE = { lat: 35.25, lon: 135.44 };        // what the geocoder answers for "Kyoto"
const OSAKA = { lat: 34.6937, lon: 135.5023 };
const osakaEntry = { ...OSAKA, name: 'Osaka', cc: 'JP', country: 'Japan', conf: 'confident', kind: 'city', admin: [] };
const R = 6371;
const km = (a, b) => {
  const r = (x) => x * Math.PI / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
const emptyDb = () => dbOf([trip('T', 'Trip', [])], 'T');
const geoOf = (storage) => JSON.parse(storage.get('trip-planner:geo:v3') || '{}');
const venueOf = (storage) => JSON.parse(storage.get('trip-planner:venuegeo:v2') || '{}');

async function pickPlace(app, text) {
  app.$('#inLocation').value = text;
  await app.fire('#inLocation', 'input');
  app.runTimers(); await app.settle();
  await app.fire('#inLocation', 'keydown', { key: 'ArrowDown' });
  await app.fire('#inLocation', 'keydown', { key: 'Enter' });
}
// the route dialog's distance, as the page shows it ("📏 43 km")
async function routeKm(app, from, to) {
  app.$('#routeFrom').value = from; app.$('#routeTo').value = to;
  await app.fire('#routeForm', 'submit');
}
const shownKm = (app) => Number((/📏 ([\d.,]+) km/.exec(app.$('#routeResult').innerHTML) || [])[1]);

test('an automatic answer that lands AFTER a pick of the same place leaves the pick: stored, marked, and what every waiting caller gets', async () => {
  let release;
  const held = new Promise((r) => { release = r; });
  const fetch = (url) => url.includes('nominatim') ? held.then(() => NOMINATIM('Kyoto Prefecture', PREFECTURE.lat, PREFECTURE.lon, 'province'))
    : url.includes('open-meteo') ? Promise.resolve(OPEN_METEO('Kyoto', PICK.lat, PICK.lon)) : Promise.reject(new Error('offline'));
  const storage = makeStorage({ [LS_KEY]: emptyDb(), 'trip-planner:distunit': 'km', 'trip-planner:geo:v3': { osaka: osakaEntry } });
  const app = bootApp({ storage, fetch, online: true });
  await app.settle();
  // typing a city in Place warms it: a geocode of "kyoto" leaves and is held
  app.$('#inLocation').value = 'Kyoto';
  await app.fire('#inLocation', 'change', { target: app.$('#inLocation') });
  app.runTimers(); await app.settle();
  // the route dialog asks for the same place and waits on that same request
  await routeKm(app, 'Kyoto', 'Osaka');
  await pickPlace(app, 'Kyoto');
  release(); await app.settle(); app.runTimers(); await app.settle();
  assert.deepEqual(geoOf(storage).kyoto, { lat: PICK.lat, lon: PICK.lon, name: 'Kyoto', cc: 'JP', country: 'Japan', conf: 'confident', admin: [], picked: true });
  const pickKm = km(PICK, OSAKA), answerKm = km(PREFECTURE, OSAKA);
  assert.ok(Math.abs(pickKm - answerKm) > 10, 'the two answers are told apart by the distance');
  assert.equal(shownKm(app), Math.round(pickKm), `the route measured from the pick (${pickKm.toFixed(1)} km), not the answer (${answerKm.toFixed(1)} km)`);
  // and after a reload the page still measures from the pick
  const again = bootApp({ storage, fetch, online: true });
  await again.settle();
  await routeKm(again, 'Kyoto', 'Osaka'); await again.settle();
  assert.equal(shownKm(again), Math.round(pickKm));
});

test('two tabs: a stale tab\'s automatic write keeps the other tab\'s pick, two picks of different places both stay, and the later pick of the same place wins', async () => {
  const fetch = (url) => url.includes('nominatim') ? Promise.resolve(NOMINATIM('Nara', 34.6851, 135.8048))
    : url.includes('open-meteo') ? Promise.resolve(OPEN_METEO(decodeURIComponent(/name=([^&]+)/.exec(url)[1]), url.includes('Kobe') ? 34.69 : PICK.lat, url.includes('Kobe') ? 135.19 : PICK.lon))
      : Promise.reject(new Error('offline'));
  const storage = makeStorage({ [LS_KEY]: emptyDb() });
  const tabB = bootApp({ storage, fetch, online: true }); await tabB.settle();   // B read the store first
  const tabA = bootApp({ storage, fetch, online: true }); await tabA.settle();
  await pickPlace(tabA, 'Kyoto');
  // B, still holding the store as it read it, writes an automatic answer
  tabB.$('#inLocation').value = 'Nara';
  await tabB.fire('#inLocation', 'change', { target: tabB.$('#inLocation') });
  tabB.runTimers(); await tabB.settle(); tabB.runTimers(); await tabB.settle();
  assert.equal(geoOf(storage).kyoto.picked, true, 'A\'s pick survived B\'s write');
  assert.equal(geoOf(storage).nara.kind, 'city', 'B\'s answer was stored too');
  // B picks another place: both picks stay
  await pickPlace(tabB, 'Kobe');
  assert.deepEqual(Object.keys(geoOf(storage)).sort(), ['kobe', 'kyoto', 'nara']);
  assert.equal(geoOf(storage).kobe.picked, true);
  assert.equal(geoOf(storage).kyoto.picked, true);
});

test('the same place picked in two tabs: the later pick is the one stored', () => {
  const a = { kyoto: { ...legacy, picked: true, lat: 35.01 } };
  const b = { kyoto: { ...legacy, picked: true, lat: 35.02 } };
  assert.equal(TL.mergeLocationStore(a, b, ['kyoto'], TL.geoEntryRank).kyoto.lat, 35.02, 'the writing tab\'s new pick');
  assert.equal(TL.mergeLocationStore(a, b, [], TL.geoEntryRank).kyoto.lat, 35.01, 'a write about other keys keeps the stored pick');
});

test('merge rules, worked by hand: rank decides, then the keys this write is about', () => {
  const pick = { lat: 1, lon: 1, picked: true }, maybe = { lat: 2, lon: 2 }, autoE = { lat: 3, lon: 3, kind: 'city' };
  const m = (stored, mine, changed) => TL.mergeLocationStore(stored, mine, changed, TL.geoEntryRank);
  assert.deepEqual(m({ k: pick }, { k: autoE }, ['k']), { k: pick }, 'an automatic answer never replaces a stored pick');
  assert.deepEqual(m({ k: maybe }, { k: autoE }, ['k']), { k: maybe }, 'nor an unmarked entry that may be one');
  assert.deepEqual(m({ k: autoE }, { k: pick }, []), { k: pick }, 'a pick this page holds outranks a stored automatic entry');
  assert.deepEqual(m({ k: autoE }, { k: { ...autoE, lat: 9 } }, []), { k: autoE }, 'same rank, not this write: what is stored');
  assert.deepEqual(m({ k: autoE }, { k: { ...autoE, lat: 9 } }, ['k']), { k: { ...autoE, lat: 9 } }, 'same rank, this write: this write');
  assert.deepEqual(Object.keys(m({ a: autoE, b: pick }, { c: autoE, a: autoE }, [])), ['a', 'b', 'c'], 'stored entries first, in stored order');
  const v = (stored, mine, changed) => TL.mergeLocationStore(stored, mine, changed, TL.venueEntryRank);
  assert.deepEqual(v({ k: { lat: 1, lon: 1, at: 1, picked: true } }, { k: { lat: 5, lon: 5, at: 2 } }, ['k']), { k: { lat: 1, lon: 1, at: 1, picked: true } });
});

for (const [label, error, quota] of [['the shared quota is full', new DOMException('full', 'QuotaExceededError'), true], ['the browser refuses for another reason', new DOMException('denied', 'SecurityError'), false]]) {
  test(`a pick the browser refuses (${label}) is said, used on this page, and stored by the next change once it fits`, async () => {
    const fetch = (url) => url.includes('open-meteo') ? Promise.resolve(OPEN_METEO('Kyoto', PICK.lat, PICK.lon)) : Promise.reject(new Error('offline'));
    const storage = makeStorage({ [LS_KEY]: dbOf([plan()]), 'trip-planner:distunit': 'km', 'trip-planner:geo:v3': { osaka: osakaEntry } });
    const app = bootApp({ storage, fetch, online: true });
    await app.settle();
    const set = storage.map.set.bind(storage.map);
    let refuse = true;
    storage.map.set = (k, v) => { if (refuse && k === 'trip-planner:geo:v3') throw error; return set(k, v); };
    await pickPlace(app, 'Kyoto');
    const said = app.toasts().join(' | ');
    assert.match(said, /The exact location you picked for &quot;Kyoto&quot; could not be saved/);
    assert.match(said, quota ? /storage for shevato\.com is full/ : /the browser refused the write: SecurityError/);
    assert.match(said, /used on this page, and saving it is tried again with your next change/);
    assert.equal(geoOf(storage).kyoto, undefined, 'not stored');
    // used on this page: the route measures from it, with no lookup
    await routeKm(app, 'Kyoto', 'Osaka'); await app.settle();
    assert.equal(shownKm(app), Math.round(km(PICK, OSAKA)));
    // the next change, while it still cannot fit: nothing stored, nothing lost
    await applyNote(app, 'first note');
    assert.equal(geoOf(storage).kyoto, undefined);
    // room again: the next change stores the pick and says so
    refuse = false;
    await applyNote(app, 'second note');
    assert.equal(geoOf(storage).kyoto.picked, true, 'stored by the retry');
    assert.ok(app.toasts().some((m) => /The exact location you picked is now saved on this device/.test(m)), app.toasts().join(' | '));
    const again = bootApp({ storage, fetch, online: true }); await again.settle();
    await routeKm(again, 'Kyoto', 'Osaka'); await again.settle();
    assert.equal(shownKm(again), Math.round(km(PICK, OSAKA)), 'a reload keeps it');
  });
}

// An activity whose venue is picked from the title list in the item form.
async function pickVenueInForm(app, id, title) {
  const row = target({ dataset: { id } });
  await Promise.all(app.$('#board').dispatch('click', { target: target({ dataset: { act: 'edit', id }, matches: ['button[data-act]'], closest: { '.tp-row': row } }) }));
  app.$('#inTitle').value = title;
  await app.fire('#inTitle', 'input');
  app.runTimers(); await app.settle();
  await app.fire('#inTitle', 'keydown', { key: 'ArrowDown' });
  await app.fire('#inTitle', 'keydown', { key: 'Enter' });
  await app.fire('#itemForm', 'submit');
  await app.settle();
}
const venueKey = (title, city) => TL.placeCacheKey(TL.itemMapsQuery({ type: 'activity', title, location: city }), { city });
const kyotoTrip = (items) => dbOf([trip('T', 'Kyoto', items)], 'T');
const kyotoGeo = { kyoto: { lat: 35.0116, lon: 135.7681, name: 'Kyoto', cc: 'JP', country: 'Japan', conf: 'confident', kind: 'city', admin: [] } };

test('a venue picked in the item form is stored marked; refused, it is said and stored by the next change', async () => {
  const fetch = (url) => url.includes('photon') ? Promise.resolve(PHOTON('Ramen Ya', 35.004, 135.77)) : Promise.reject(new Error('offline'));
  const storage = makeStorage({ [LS_KEY]: kyotoTrip([item({ id: 'a', title: 'lunch', location: 'Kyoto', startDate: '2027-10-21' }),
    item({ id: 'a1', title: 'Harbour gym', location: 'Kyoto', startDate: '2027-10-22' })]), 'trip-planner:geo:v3': kyotoGeo });
  const app = bootApp({ storage, fetch, online: true });
  await app.settle();
  const set = storage.map.set.bind(storage.map);
  let refuse = true;
  storage.map.set = (k, v) => { if (refuse && k === 'trip-planner:venuegeo:v2') throw new DOMException('full', 'QuotaExceededError'); return set(k, v); };
  await pickVenueInForm(app, 'a', 'Ramen Ya');
  const key = venueKey('Ramen Ya', 'Kyoto');
  assert.equal(JSON.parse(storage.get(LS_KEY)).trips[0].items[0].title, 'Ramen Ya', 'the item itself saved');
  assert.equal(venueOf(storage)[key], undefined);
  assert.ok(app.toasts().some((m) => /The exact location you picked for &quot;Ramen Ya&quot; could not be saved/.test(m)), app.toasts().join(' | '));
  refuse = false;
  await applyNote(app, 'later change');
  assert.deepEqual({ ...venueOf(storage)[key], at: 0 }, { lat: 35.004, lon: 135.77, at: 0, picked: true });
});

// The import summary measures timed stops from what the device holds (placePoint),
// so a hop it calls unreachable says which point a row was located by.
async function hopSummary(storage) {
  const app = bootApp({ storage });
  await app.settle();
  app.$('#assistPasteBox').value = JSON.stringify([{ type: 'activity', title: 'Tea House', location: 'Kyoto', startDate: '2027-10-21', startTime: '10:30' }]);
  const box = target({}); box.id = 'agendaTrusted'; box.checked = false;
  await Promise.all(app.$('#assistTierBody').dispatch('change', { target: box }));
  return String(app.$('#assistPasteSummary').innerHTML);
}
const HOP = /Tea House&quot; is about .* away but is scheduled 30 min after &quot;Ramen Ya/;
function placeScene(ramenVenue, placeLat = 36.01) {
  const now = Date.now();
  return makeStorage({
    [LS_KEY]: kyotoTrip([item({ id: 'a', title: 'Ramen Ya', location: 'Kyoto', startDate: '2027-10-21', startTime: '10:00',
      // Google's record for the row, filled in the background: 111 km north, inside the 150 km area gate
      place: { id: 'gpA', city: 'Kyoto', lat: placeLat, lon: 135.7681, at: now - DAY } })]),
    'trip-planner:assist:tier': 'copy',
    'trip-planner:geo:v3': kyotoGeo,
    'trip-planner:venuegeo:v2': { ...(ramenVenue ? { [venueKey('Ramen Ya', 'Kyoto')]: { ...ramenVenue, at: now - 3600000 } } : {}),
      [venueKey('Tea House', 'Kyoto')]: { lat: 35.0050, lon: 135.7710, at: now - 3600000 } },
  });
}

test('where a row IS: a picked venue outranks the background Google record; an automatic point still does not, and a pick outside the city is refused', async () => {
  // picked 0.1 km from the next stop: no hop to warn about
  assert.doesNotMatch(await hopSummary(placeScene({ lat: 35.0040, lon: 135.7700, picked: true })), HOP);
  // the same point found by a lookup (not picked): the record still wins, as before
  assert.match(await hopSummary(placeScene({ lat: 35.0040, lon: 135.7700 })), HOP);
  // a pick 300 km from the row's vouched-for city is not this row's: the record answers
  assert.match(await hopSummary(placeScene({ lat: 37.7, lon: 135.77, picked: true })), HOP);
});

test('where a stay IS: a hotel picked under its name outranks the background record for the stay', async () => {
  const now = Date.now();
  const seed = (pickedHotelEntry) => makeStorage({
    [LS_KEY]: kyotoTrip([
      item({ id: 's', type: 'stay', title: 'Harbour Inn', location: 'Kyoto', startDate: '2027-10-20', endDate: '2027-10-23', status: 'booked',
        place: { id: 'gpS', city: 'Kyoto', lat: 36.10, lon: 135.7681, at: now - DAY } }),
    ]),
    'trip-planner:assist:tier': 'copy',
    'trip-planner:geo:v3': { ...kyotoGeo, ...(pickedHotelEntry ? { 'harbour inn': pickedHotelEntry } : {}) },
    // the tea house is in the south of the city's area, 57 km from the centre
    'trip-planner:venuegeo:v2': { [venueKey('Tea House', 'Kyoto')]: { lat: 34.50, lon: 135.7710, at: now - 3600000 } },
  });
  const app = async (s) => {
    const a = bootApp({ storage: s }); await a.settle();
    a.$('#assistPasteBox').value = JSON.stringify([{ type: 'activity', title: 'Tea House', location: 'Kyoto', startDate: '2027-10-21', startTime: '10:30' }]);
    const box = target({}); box.id = 'agendaTrusted'; box.checked = false;
    await Promise.all(a.$('#assistTierBody').dispatch('change', { target: box }));
    return String(a.$('#assistPasteSummary').innerHTML);
  };
  const AWAY = /Tea House&quot; on Oct 21, 2027 is about \d+ km from that night&#39;s stay/;
  // the record alone is 121 km north of the centre, 178 km from the tea house: "far from the stay" is said
  assert.match(await app(seed(null)), AWAY);
  // the hotel the traveller picked, in the centre (57 km): nothing to warn about
  assert.doesNotMatch(await app(seed({ lat: 35.012, lon: 135.76, name: 'Harbour Inn', cc: 'JP', country: 'Japan', conf: 'confident', admin: [], picked: true })), AWAY);
});

test('an automatic venue point is dropped at 29 days on an open page and from storage; a picked one is not', async () => {
  const clock = { now: Date.now() };
  const k = venueKey('Tea House', 'Kyoto'), p = venueKey('Ramen Ya', 'Kyoto');
  const storage = makeStorage({
    [LS_KEY]: kyotoTrip([item({ id: 'a', title: 'Ramen Ya', location: 'Kyoto', startDate: '2027-10-21', startTime: '10:00' })]),
    'trip-planner:assist:tier': 'copy', 'trip-planner:geo:v3': kyotoGeo,
    'trip-planner:venuegeo:v2': {
      [k]: { lat: 36.01, lon: 135.77, at: clock.now - 28 * DAY },                   // a lookup's point, 28 days old
      [p]: { lat: 35.004, lon: 135.77, at: clock.now - 400 * DAY, picked: true },
      'old|kyoto': { lat: 35, lon: 135.7, at: clock.now - 40 * DAY },              // already expired
    },
  });
  const app = bootApp({ storage, clock });
  await app.settle(); app.runTimers(); await app.settle();
  assert.deepEqual(Object.keys(venueOf(storage)).sort(), [k, p].sort(), 'the expired entry left storage at boot');
  const summary = async () => {
    app.$('#assistPasteBox').value = JSON.stringify([{ type: 'activity', title: 'Tea House', location: 'Kyoto', startDate: '2027-10-21', startTime: '10:30' }]);
    const box = target({}); box.id = 'agendaTrusted'; box.checked = false;
    await Promise.all(app.$('#assistTierBody').dispatch('change', { target: box }));
    return String(app.$('#assistPasteSummary').innerHTML);
  };
  assert.match(await summary(), HOP, 'day 28: the lookup\'s point still measures (110 km from the pick)');
  clock.now += 2 * DAY;
  assert.doesNotMatch(await summary(), HOP, 'day 30, same page: it is no longer used');
  app.runTimers(); await app.settle();
  assert.deepEqual(Object.keys(venueOf(storage)), [p], 'and it left storage; the pick stayed');
});

test('making room: whole caches first, then the geocoder\'s automatic entries, then automatic venue points; picks and possible picks stay', () => {
  const geo = JSON.stringify({ 'harbour hotel': pickedHotel, kyoto: legacy, 'town 1': auto(1), 'town 2': auto(2) });
  const venue = JSON.stringify({ 'v|kyoto': { lat: 35, lon: 135, at: 1, picked: true }, 'g|kyoto': { lat: 35.1, lon: 135.1, at: 2 } });
  const init = { [LS_KEY]: 'x'.repeat(1000), 'trip-planner:visa:v1': 'v'.repeat(300), 'trip-planner:geo:v3': geo, 'trip-planner:venuegeo:v2': venue };
  const run = (growBy) => {
    const map = new Map(Object.entries(init));
    const used = () => [...map].reduce((n, [k, v]) => n + k.length + v.length, 0);
    const cap = used();
    const st = {
      map, get length() { return map.size; }, key: (i) => [...map.keys()][i] ?? null,
      getItem: (k) => (map.has(k) ? map.get(k) : null), removeItem: (k) => { map.delete(k); },
      setItem: (k, v) => { const n = used() - (map.has(k) ? k.length + map.get(k).length : 0) + k.length + String(v).length; if (n > cap) throw new DOMException('q', 'QuotaExceededError'); map.set(k, String(v)); },
    };
    return { r: TL.setItemMakingRoom(st, LS_KEY, 'x'.repeat(1000 + growBy)), map };
  };
  const autoGeoChars = geo.length - JSON.stringify({ 'harbour hotel': pickedHotel, kyoto: legacy }).length;
  // the visa cache covers it: nothing else changes
  let { r, map } = run(300);
  assert.deepEqual([r.ok, r.evicted, r.thinned], [true, ['trip-planner:visa:v1'], []]);
  assert.equal(map.get('trip-planner:geo:v3'), geo);
  // past the visa cache: the geocoder's automatic entries go next, the venue store is untouched
  ({ r, map } = run(300 + 'trip-planner:visa:v1'.length + autoGeoChars - 5));
  assert.deepEqual([r.ok, r.evicted, r.thinned], [true, ['trip-planner:visa:v1'], ['trip-planner:geo:v3']]);
  assert.equal(map.get('trip-planner:geo:v3'), JSON.stringify({ 'harbour hotel': pickedHotel, kyoto: legacy }));
  assert.equal(map.get('trip-planner:venuegeo:v2'), venue);
  // past those too: the automatic venue point goes last, the pick stays
  ({ r, map } = run(300 + 'trip-planner:visa:v1'.length + autoGeoChars + 20));
  assert.deepEqual([r.ok, r.thinned], [true, ['trip-planner:geo:v3', 'trip-planner:venuegeo:v2']]);
  assert.equal(map.get('trip-planner:venuegeo:v2'), JSON.stringify({ 'v|kyoto': { lat: 35, lon: 135, at: 1, picked: true } }));
  // and with nothing left to give, the refusal keeps every pick
  ({ r, map } = run(100000));
  assert.equal(r.ok, false);
  assert.equal(map.get('trip-planner:geo:v3'), JSON.stringify({ 'harbour hotel': pickedHotel, kyoto: legacy }));
  assert.equal(map.get('trip-planner:venuegeo:v2'), JSON.stringify({ 'v|kyoto': { lat: 35, lon: 135, at: 1, picked: true } }));
});
