// The app's OpenStreetMap pass (app.js resolveOsmLocations), run in the real
// app.js (app-harness.mjs) against a stub Nominatim (owner report,
// 2026-12-09: a day's places were "not located" until "Check rating" was
// pressed on each one).
//
// What is pinned, and what it is checked against:
//   - a place is located with NO Google call: no request reaches the
//     functions host at all, and the stored point is OpenStreetMap's (`geo`,
//     src 'osm'), never `place`;
//   - two rows naming one place are ONE search; a place the map does not have
//     is asked once and remembered, not re-asked by the next boot;
//   - an outage is not "not found": nothing is remembered as missing, and the
//     run stops after the first failure instead of asking for every place;
//   - a place Google already located is not asked for, and a stored point
//     for what the item USED to say is replaced when the item changes.
// The counts are of the requests the stub saw, decided by the fixture, never
// read back from the app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootApp, makeStorage, item, trip, dbOf, LS_KEY } from './app-harness.mjs';

const PARIS = { lat: '48.8566', lon: '2.3522' };
const CITY_ROW = { ...PARIS, class: 'place', type: 'city', addresstype: 'city', name: 'Paris', importance: 0.9,
  display_name: 'Paris, Ile-de-France, France', address: { city: 'Paris', state: 'Ile-de-France', country: 'France', country_code: 'fr' } };
const LOUVRE_ROW = { lat: '48.8606', lon: '2.3376', class: 'tourism', type: 'museum', addresstype: 'tourism', name: 'Louvre Museum', importance: 0.6,
  display_name: 'Louvre Museum, Rue de Rivoli, 1st Arrondissement, Paris, Ile-de-France, France' };
const ORSAY_ROW = { lat: '48.8600', lon: '2.3266', class: 'tourism', type: 'museum', addresstype: 'tourism', name: "Musee d'Orsay", importance: 0.6,
  display_name: "Musee d'Orsay, Rue de la Legion d'Honneur, 7th Arrondissement, Paris, Ile-de-France, France" };

const nominatimQ = url => (/nominatim\.openstreetmap\.org/.test(url) ? new URL(url).searchParams.get('q') : null);
function stubNominatim(log, { fail = false } = {}) {
  return async (url) => {
    const q = nominatimQ(url);
    if (q == null) throw new Error('blocked in tests: ' + url);
    log.push(q);
    if (fail) throw new TypeError('Failed to fetch');
    const k = q.trim().toLowerCase();
    const rows = k === 'paris' ? [CITY_ROW]
      : /^louvre museum(, paris)?$/.test(k) ? [LOUVRE_ROW]
        : /^musee d'orsay(, paris)?$/.test(k) ? [ORSAY_ROW] : [];
    return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } });
  };
}

// The app's timers never fire on their own here: run them and let the
// promise chains settle until the stub has been quiet for a while.
async function pump(app, rounds = 60) {
  for (let i = 0; i < rounds; i++) { app.runTimers(); await app.settle(5); }
}
const items = storage => storage.json(LS_KEY).trips[0].items;
const byId = (storage, id) => items(storage).find(i => i.id === id);

const parisTrip = () => trip('t1', 'Paris days', [
  item({ id: 'a', title: 'Louvre + Tuileries', location: 'Paris', mapsQuery: 'Louvre Museum, Rue de Rivoli, 75001 Paris', startDate: '2027-06-10', startTime: '09:00' }),
  item({ id: 'b', title: 'Louvre again', location: 'Paris', mapsQuery: 'Louvre Museum, Rue de Rivoli, 75001 Paris', startDate: '2027-06-11', startTime: '09:00' }),
  item({ id: 'c', title: 'Imaginary Noodle Counter', location: 'Paris', startDate: '2027-06-10', startTime: '19:00' }),
  item({ id: 'n', type: 'note', title: 'Packing list', location: 'Paris', startDate: '2027-06-10' }),
]);

test('places are located from OpenStreetMap without any rating lookup, one search per place, misses remembered', async () => {
  const storage = makeStorage({ [LS_KEY]: dbOf([parisTrip()]) });
  const log = [];
  const app = bootApp({ storage, online: true, fetch: stubNominatim(log) });
  await pump(app);

  const a = byId(storage, 'a'), b = byId(storage, 'b'), c = byId(storage, 'c');
  assert.equal(a.geo && a.geo.src, 'osm', JSON.stringify(a.geo));
  assert.deepEqual([a.geo.lat, a.geo.lon], [48.8606, 2.3376]);
  assert.equal(b.geo && b.geo.key, a.geo.key, 'the second row naming the same place shares the point');
  assert.equal(a.place, undefined, 'nothing is written to the Google record');
  assert.equal(c.geo, undefined, 'a place the map does not have gets no point');
  assert.equal(byId(storage, 'n').geo, undefined, 'a note is not a place');

  // no Google: nothing at all went to the functions host (tp-places)
  assert.deepEqual(app.fetches.filter(u => /netlify\/functions/.test(u)), []);
  // the Louvre was asked ONCE for two rows (the first query answers)
  assert.equal(log.filter(q => /^louvre museum/i.test(q)).length, 1, JSON.stringify(log));
  // the unknown place was asked in each of its forms once, then remembered
  const noodle = log.filter(q => /noodle/i.test(q)).length;
  assert.ok(noodle >= 1 && noodle <= 3, JSON.stringify(log));
  assert.equal(Object.keys(storage.json('trip-planner:osm-miss:v1') || {}).length, 1);
  assert.ok(log.length <= 1 + 1 + 3, `city + Louvre + noodle forms, got ${JSON.stringify(log)}`);

  // the next boot (a refresh, another tab) asks for nothing at all
  const log2 = [];
  const again = bootApp({ storage, online: true, fetch: stubNominatim(log2) });
  await pump(again);
  assert.deepEqual(log2.filter(q => q.toLowerCase() !== 'paris'), [], JSON.stringify(log2));
  assert.deepEqual(again.errors, []);
  assert.deepEqual(app.errors, []);
});

test('an outage is not "not found": one failed request stops the run and nothing is remembered as missing', async () => {
  const storage = makeStorage({ [LS_KEY]: dbOf([parisTrip()]) });
  const log = [];
  const app = bootApp({ storage, online: true, fetch: stubNominatim(log, { fail: true }) });
  await pump(app);
  assert.ok(log.length <= 2, `stops after the first failure, got ${JSON.stringify(log)}`);
  assert.equal(storage.get('trip-planner:osm-miss:v1'), null);
  for (const it of items(storage)) assert.equal(it.geo, undefined);
  assert.deepEqual(app.errors, []);
});

test('offline, nothing is asked', async () => {
  const storage = makeStorage({ [LS_KEY]: dbOf([parisTrip()]) });
  const log = [];
  const app = bootApp({ storage, online: false, fetch: stubNominatim(log) });
  await pump(app);
  assert.deepEqual(log, []);
});

test('a place Google already located is not asked for; a point for what the item USED to say is replaced', async () => {
  const now = Date.now();
  const t = trip('t1', 'Paris days', [
    // located by an earlier rating lookup (fresh, inside Google's window)
    item({ id: 'g', title: 'Louvre', location: 'Paris', mapsQuery: 'Louvre Museum', startDate: '2027-06-10', startTime: '09:00',
      place: { id: 'ChIJ-louvre', at: now - 86400000, lat: 48.8606, lon: 2.3376 } }),
    // its Maps query was edited after a point was stored for the old one
    item({ id: 'e', title: "Musee d'Orsay", location: 'Paris', mapsQuery: "Musee d'Orsay", startDate: '2027-06-10', startTime: '14:00',
      geo: { src: 'osm', lat: 48.85, lon: 2.35, key: 'old place@paris', at: now - 86400000 } }),
  ]);
  const storage = makeStorage({ [LS_KEY]: dbOf([t]) });
  const log = [];
  const app = bootApp({ storage, online: true, fetch: stubNominatim(log) });
  await pump(app);
  assert.equal(log.filter(q => /louvre/i.test(q)).length, 0, JSON.stringify(log));
  const e = byId(storage, 'e');
  assert.notEqual(e.geo.key, 'old place@paris');
  assert.deepEqual([e.geo.lat, e.geo.lon], [48.86, 2.3266]);
  assert.deepEqual(byId(storage, 'g').place.id, 'ChIJ-louvre', 'the Google record is untouched');
  assert.equal(byId(storage, 'g').geo, undefined);
});
