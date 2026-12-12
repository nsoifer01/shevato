// The app's OpenStreetMap lookup (app.js startOsmJob) and the Place locations
// dialog, run in the real app.js (app-harness.mjs) against a stub Nominatim.
//
// What is pinned, and what it is checked against:
//   - NOTHING is asked until the traveller starts a lookup (Nominatim's
//     policy: use directly triggered by the user; periodic app requests are
//     bulk): a boot, a render and a refresh send no venue search;
//   - a place is located with NO Google call, and the point is OpenStreetMap's
//     (`geo`, src 'osm'), never `place`;
//   - two rows naming one place are ONE search; "not found" is stored ON THE
//     ITEM (synced), so no device asks again;
//   - an outage or a 429 stops the job and records nothing as missing;
//   - the provider file can switch the lookup off without an app update;
//   - a lease on the trip from another device stops a second job;
//   - a point the traveller entered outranks Google's and is never replaced
//     by a lookup; a Google Maps link is refused;
//   - only the name part of the query, the city and a country code are sent.
// The counts are of the requests the stub saw, decided by the fixture, never
// read back from the app.
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { bootApp, makeStorage, item, trip, dbOf, LS_KEY, target } from './app-harness.mjs';

const PARIS = { lat: '48.8566', lon: '2.3522' };
const CITY_ROW = { ...PARIS, class: 'place', type: 'city', addresstype: 'city', name: 'Paris', importance: 0.9,
  display_name: 'Paris, Ile-de-France, France', address: { city: 'Paris', state: 'Ile-de-France', country: 'France', country_code: 'fr' } };
const LOUVRE_ROW = { lat: '48.8606', lon: '2.3376', class: 'tourism', type: 'museum', addresstype: 'tourism', name: 'Louvre Museum', importance: 0.6,
  display_name: 'Louvre Museum, Rue de Rivoli, 1st Arrondissement, Paris, Ile-de-France, France' };
const ORSAY_ROW = { lat: '48.8600', lon: '2.3266', class: 'tourism', type: 'museum', addresstype: 'tourism', name: "Musee d'Orsay", importance: 0.6,
  display_name: "Musee d'Orsay, Rue de la Legion d'Honneur, 7th Arrondissement, Paris, Ile-de-France, France" };

const nominatimQ = url => (/nominatim\.openstreetmap\.org/.test(url) ? new URL(url).searchParams.get('q') : null);
function stubNominatim(log, { fail = false, status = 200, provider = null, urls = null } = {}) {
  return async (url) => {
    if (/geo-provider\.json/.test(url)) {
      if (!provider) throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify(provider), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    const q = nominatimQ(url);
    if (q == null) throw new Error('blocked in tests: ' + url);
    log.push(q);
    if (urls) urls.push(url);
    if (fail) throw new TypeError('Failed to fetch');
    if (status !== 200) return new Response('slow down', { status, headers: { 'Retry-After': '120' } });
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
// a click on one of the dialog's buttons, the way the delegated handler sees it
function clickPlaces(app, act, { key = '', input = '', i } = {}) {
  const row = target({ dataset: { key } });
  const field = target();
  field.value = input;
  row.querySelector = sel => (sel === '.pl-input' ? field : target());
  const btn = target({ dataset: { pl: act, ...(i != null ? { i: String(i) } : {}) }, closest: { '.pl-row': row } });
  btn.closest = sel => (sel === '[data-pl]' ? btn : sel === '.pl-row' ? row : null);
  app.$('#placesOverlay').dispatch('click', { target: btn });
}

const parisTrip = () => trip('t1', 'Paris days', [
  item({ id: 'a', title: 'Louvre + Tuileries', location: 'Paris', mapsQuery: 'Louvre Museum, Rue de Rivoli, 75001 Paris', startDate: '2027-06-10', startTime: '09:00' }),
  item({ id: 'b', title: 'Louvre again', location: 'Paris', mapsQuery: 'Louvre Museum, Rue de Rivoli, 75001 Paris', startDate: '2027-06-11', startTime: '09:00' }),
  item({ id: 'c', title: 'Imaginary Noodle Counter', location: 'Paris', startDate: '2027-06-10', startTime: '19:00', details: 'Booking ABC123, call +33 1 23 45 67 89' }),
  item({ id: 'n', type: 'note', title: 'Packing list', location: 'Paris', startDate: '2027-06-10' }),
]);
const keyOf = (storage, id) => { const g = byId(storage, id).geo; return g && g.key; };

test('nothing is looked up until the traveller starts it: a boot and a refresh send no venue search', async () => {
  const storage = makeStorage({ [LS_KEY]: dbOf([parisTrip()]) });
  const log = [];
  const app = bootApp({ storage, online: true, fetch: stubNominatim(log) });
  await pump(app);
  assert.deepEqual(log.filter(q => q.toLowerCase() !== 'paris'), [], JSON.stringify(log));
  for (const it of items(storage)) assert.equal(it.geo, undefined);
  assert.deepEqual(app.errors, []);
});

test('a started lookup locates places from OpenStreetMap, one search per place, "not found" kept on the item', async () => {
  const storage = makeStorage({ [LS_KEY]: dbOf([parisTrip()]) });
  const log = [], urls = [];
  const app = bootApp({ storage, online: true, fetch: stubNominatim(log, { urls }) });
  await pump(app);
  clickPlaces(app, 'job');
  await pump(app);

  const a = byId(storage, 'a'), b = byId(storage, 'b'), c = byId(storage, 'c');
  assert.equal(a.geo && a.geo.src, 'osm', JSON.stringify(a.geo));
  assert.equal(a.geo.status, 'ok');
  assert.deepEqual([a.geo.lat, a.geo.lon], [48.8606, 2.3376]);
  assert.equal(b.geo && b.geo.key, a.geo.key, 'the second row naming the same place shares the point');
  assert.equal(a.place, undefined, 'nothing is written to the Google record');
  assert.equal(c.geo && c.geo.status, 'notfound', 'a miss is stored on the item, so it syncs');
  assert.equal(byId(storage, 'n').geo, undefined, 'a note is not a place');
  assert.equal(storage.json(LS_KEY).trips[0].geoJob, undefined, 'the lease is gone when the job ends');

  // no Google: nothing at all went to the functions host (tp-places)
  assert.deepEqual(app.fetches.filter(u => /netlify\/functions/.test(u)), []);
  assert.equal(log.filter(q => /^louvre museum/i.test(q)).length, 1, JSON.stringify(log));
  // never the street address, the details or the booking text
  for (const q of log) assert.doesNotMatch(q, /Rivoli|75001|ABC123|\+33/, q);
  // the venue searches ask for the place's other names and stay in France
  for (const u of urls.filter(x => !/q=Paris$/i.test(x))) {
    assert.match(u, /namedetails=1/);
    assert.match(u, /countrycodes=fr/);
  }

  // the next boot (a refresh, another device with the synced trip) asks for nothing
  const log2 = [];
  const again = bootApp({ storage, online: true, fetch: stubNominatim(log2) });
  await pump(again);
  clickPlaces(again, 'job');
  await pump(again);
  assert.deepEqual(log2.filter(q => q.toLowerCase() !== 'paris'), [], JSON.stringify(log2));
  assert.deepEqual(again.errors, []);
  assert.deepEqual(app.errors, []);
});

test('an outage is not "not found": one failed request stops the job and nothing is recorded', async () => {
  const storage = makeStorage({ [LS_KEY]: dbOf([parisTrip()]) });
  const log = [];
  const app = bootApp({ storage, online: true, fetch: stubNominatim(log, { fail: true }) });
  await pump(app);
  clickPlaces(app, 'job');
  await pump(app);
  assert.ok(log.length <= 2, `stops after the first failure, got ${JSON.stringify(log)}`);
  for (const it of items(storage)) assert.equal(it.geo, undefined);
  assert.deepEqual(app.errors, []);
});

test('a 429 stops the job at once: no second request, nothing recorded', async () => {
  const t = trip('t1', 'Paris days', [
    item({ id: 'a', title: 'Louvre', location: 'Paris', mapsQuery: 'Louvre Museum', startDate: '2027-06-10', startTime: '09:00' }),
    item({ id: 'o', title: 'Orsay', location: 'Paris', mapsQuery: "Musee d'Orsay", startDate: '2027-06-10', startTime: '14:00' }),
  ]);
  const storage = makeStorage({ [LS_KEY]: dbOf([t]), 'trip-planner:geocode:v1': '{}' });
  const log = [];
  // the city is already known, so the first request is a venue search
  const app = bootApp({ storage, online: true, fetch: stubNominatim(log, { status: 429 }) });
  await pump(app, 5);
  const before = log.length;
  clickPlaces(app, 'job');
  await pump(app, 20);
  assert.ok(log.length - before <= 1, `one request, then the job stops: ${JSON.stringify(log.slice(before))}`);
  for (const it of items(storage)) assert.equal(it.geo, undefined);
});

test('the provider file switches the lookup off with no app update: nothing is sent', async () => {
  const storage = makeStorage({ [LS_KEY]: dbOf([parisTrip()]) });
  const log = [];
  const app = bootApp({ storage, online: true, fetch: stubNominatim(log, { provider: { enabled: false } }) });
  await pump(app);
  const before = log.length;
  clickPlaces(app, 'job');
  await pump(app);
  assert.equal(log.length, before, JSON.stringify(log.slice(before)));
  for (const it of items(storage)) assert.equal(it.geo, undefined);
});

test('another device holding the lease: this one does not start a second job', async () => {
  const t = parisTrip();
  t.geoJob = { by: 'other-device', until: Date.now() + 120000 };
  const storage = makeStorage({ [LS_KEY]: dbOf([t]) });
  const log = [];
  const app = bootApp({ storage, online: true, fetch: stubNominatim(log) });
  await pump(app);
  const before = log.length;
  clickPlaces(app, 'job');
  await pump(app);
  assert.equal(log.length, before, JSON.stringify(log.slice(before)));
});

test('offline, nothing is asked', async () => {
  const storage = makeStorage({ [LS_KEY]: dbOf([parisTrip()]) });
  const log = [];
  const app = bootApp({ storage, online: false, fetch: stubNominatim(log) });
  await pump(app);
  clickPlaces(app, 'job');
  await pump(app);
  assert.deepEqual(log, []);
});

test('a point the traveller enters: saved on every row of the place, outranks Google, never replaced by a lookup', async () => {
  const now = Date.now();
  const t = parisTrip();
  // a fresh Google point on the first row: the traveller's own still wins
  t.items[0].place = { id: 'ChIJ-louvre', at: now - 86400000, lat: 48.8606, lon: 2.3376 };
  const storage = makeStorage({ [LS_KEY]: dbOf([t]) });
  const log = [];
  const app = bootApp({ storage, online: true, fetch: stubNominatim(log) });
  await pump(app);
  // learn the place key the app uses (the stored geo carries it)
  clickPlaces(app, 'job');
  await pump(app);
  const key = keyOf(storage, 'c');
  assert.ok(key, 'the miss was recorded with its key');

  // a Google Maps link is refused, nothing written
  clickPlaces(app, 'save', { key, input: 'https://www.google.com/maps/place/@48.86,2.35,17z' });
  await pump(app, 5);
  assert.equal(byId(storage, 'c').geo.status, 'notfound');

  // an OpenStreetMap link is accepted
  clickPlaces(app, 'save', { key, input: 'https://www.openstreetmap.org/#map=18/48.85661/2.35222' });
  await pump(app, 5);
  const c = byId(storage, 'c');
  assert.deepEqual([c.geo.src, c.geo.lat, c.geo.lon], ['manual', 48.85661, 2.35222]);

  // a later lookup leaves it alone
  const n = log.length;
  clickPlaces(app, 'job');
  await pump(app);
  assert.equal(log.filter((q, i) => i >= n && /noodle/i.test(q)).length, 0);
  assert.equal(byId(storage, 'c').geo.src, 'manual');
  assert.deepEqual(app.errors, []);
});

test('"Not a place" takes a row off the route and out of the lookups; removing it brings it back', async () => {
  const storage = makeStorage({ [LS_KEY]: dbOf([parisTrip()]) });
  const log = [];
  const app = bootApp({ storage, online: true, fetch: stubNominatim(log) });
  await pump(app);
  clickPlaces(app, 'job');
  await pump(app);
  const key = keyOf(storage, 'c');
  clickPlaces(app, 'none', { key });
  await pump(app, 5);
  assert.deepEqual(byId(storage, 'c').geo, { src: 'manual', status: 'none', at: byId(storage, 'c').geo.at });
  clickPlaces(app, 'clear', { key });
  await pump(app, 5);
  assert.equal(byId(storage, 'c').geo, undefined);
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
  clickPlaces(app, 'job');
  await pump(app);
  assert.equal(log.filter(q => /louvre/i.test(q)).length, 0, JSON.stringify(log));
  const e = byId(storage, 'e');
  assert.notEqual(e.geo.key, 'old place@paris');
  assert.deepEqual([e.geo.lat, e.geo.lon], [48.86, 2.3266]);
  assert.deepEqual(byId(storage, 'g').place.id, 'ChIJ-louvre', 'the Google record is untouched');
  assert.equal(byId(storage, 'g').geo, undefined);
});

test('an expired Google point is DELETED from storage on load, not just ignored; a fresh one is kept', async () => {
  const day = 86400000, now = Date.now();
  const t = trip('t1', 'Paris days', [
    item({ id: 'old', title: 'Louvre', location: 'Paris', mapsQuery: 'Louvre Museum', startDate: '2027-06-10', startTime: '09:00',
      place: { id: 'ChIJ-old', at: now - 30 * day, lat: 48.8606, lon: 2.3376 } }),
    item({ id: 'new', title: 'Orsay', location: 'Paris', mapsQuery: "Musee d'Orsay", startDate: '2027-06-10', startTime: '14:00',
      place: { id: 'ChIJ-new', at: now - 2 * day, lat: 48.86, lon: 2.3266 } }),
  ]);
  const storage = makeStorage({ [LS_KEY]: dbOf([t]) });
  const app = bootApp({ storage });
  await pump(app, 5);
  // read the RAW stored text: what sync uploads and an export writes
  const raw = storage.get(LS_KEY);
  const old = byId(storage, 'old').place, fresh = byId(storage, 'new').place;
  assert.deepEqual([old.id, old.lat, old.lon, old.stale], ['ChIJ-old', undefined, undefined, true]);
  assert.doesNotMatch(raw, /2\.3376/, 'the expired coordinate is gone from the stored bytes');
  assert.deepEqual([fresh.lat, fresh.lon], [48.86, 2.3266]);
  assert.deepEqual(app.errors, []);
});

const dayA = '2096-03-04', dayB = '2096-03-05';
function scopedTrip({ shared = false, pair = false, gate } = {}) {
  const stop = (id, title, startDate) => item({ id, title, startDate, location: 'Zorbopolis' });
  const rows = [stop('a', 'Quillberry Hall', dayA), stop('b', 'Fizzleaf Tower', dayB)];
  if (shared) rows.push(stop('repeat', 'Quillberry Hall', dayB));
  if (pair) rows.push(stop('second', 'Wispfruit Dome', dayA));
  const storage = makeStorage({ [LS_KEY]: dbOf([trip('scope', 'Synthetic days', rows)]) });
  const log = [];
  const app = bootApp({ storage, online: true, fetch: async url => {
    if (url.includes('geo-provider.json')) return Response.json({});
    const q = nominatimQ(url);
    if (!q) throw new Error('Unexpected service');
    log.push(q);
    if (gate) await gate;
    const name = q.split(',')[0];
    const city = name === 'Zorbopolis';
    return Response.json([{ name, lat: '0.12345', lon: '-0.12345', importance: 0.9,
      class: city ? 'place' : 'tourism', type: city ? 'city' : 'museum',
      addresstype: city ? 'city' : 'tourism', address: { city: 'Zorbopolis', country_code: 'zz' } }]);
  } });
  return { app, storage, log, list: app.$('#placesList'), job: app.$('#placesJob') };
}

test('scope: Fix locations lists and counts only the selected day', async () => {
  const { app, list, job, log } = scopedTrip();
  await app.dayAct('fix-places', dayA);
  assert.match(list.innerHTML, /Quillberry Hall/);
  assert.doesNotMatch(list.innerHTML, /Fizzleaf Tower/);
  assert.match(app.$('#placesTitle').textContent, /Mar 4, 2096/);
  assert.match(job.innerHTML, /Look up 1 place for Mar 4, 2096/);
  assert.deepEqual(log, []);
});

test('scope: day lookup saves its point and leaves another day untouched', async () => {
  const { app, storage, log } = scopedTrip();
  await app.dayAct('fix-places', dayA);
  clickPlaces(app, 'job');
  await pump(app);
  assert.deepEqual(log, ['Zorbopolis', 'Quillberry Hall Zorbopolis']);
  assert.equal(byId(storage, 'a').geo.status, 'ok');
  assert.equal(byId(storage, 'b').geo, undefined);
});

test('scope: trip menu clears the day and looks up both dates', async () => {
  const { app, storage, list, job } = scopedTrip();
  await app.dayAct('fix-places', dayB);
  await app.menu('places');
  assert.doesNotMatch(app.$('#placesTitle').textContent, /Mar 5/);
  assert.match(list.innerHTML, /Quillberry Hall/);
  assert.match(list.innerHTML, /Fizzleaf Tower/);
  assert.match(job.innerHTML, /Look up 2 places on OpenStreetMap/);
  clickPlaces(app, 'job');
  await pump(app);
  for (const id of ['a', 'b']) assert.equal(byId(storage, id).geo.status, 'ok');
});

test('scope: a shared key appears on both days and one lookup persists on both rows', async () => {
  const { app, storage, list, log, job } = scopedTrip({ shared: true });
  for (const date of [dayB, dayA]) {
    await app.dayAct('fix-places', date);
    assert.match(list.innerHTML, /Quillberry Hall/);
  }
  clickPlaces(app, 'job');
  await pump(app);
  assert.equal(byId(storage, 'a').geo.status, 'ok');
  assert.deepEqual(byId(storage, 'repeat').geo, byId(storage, 'a').geo);
  assert.equal(byId(storage, 'b').geo, undefined);
  await app.dayAct('fix-places', dayB);
  assert.match(job.innerHTML, /Look up 1 place for Mar 5, 2096/);
  assert.equal(log.length, 2);
});

test('scope: a resolved day offers no job even when another day needs one', async () => {
  const { app, job } = scopedTrip();
  await app.dayAct('fix-places', dayA);
  clickPlaces(app, 'job');
  await pump(app);
  await app.dayAct('fix-places', dayB);
  assert.match(job.innerHTML, /data-pl="job"/);
  await app.dayAct('fix-places', dayA);
  assert.doesNotMatch(job.innerHTML, /data-pl="job"/);
});

test('scope: navigating during a job preserves its progress, work and ownership', async () => {
  const { promise, resolve } = Promise.withResolvers();
  const { app, job, storage, log } = scopedTrip({ pair: true, gate: promise });
  await app.dayAct('fix-places', dayA);
  assert.match(job.innerHTML, /Look up 2 places for Mar 4, 2096/);
  clickPlaces(app, 'job');
  await pump(app);
  await app.dayAct('fix-places', dayB);
  assert.match(job.innerHTML, /Looking up 1 of 2.*Mar 4, 2096/);
  assert.doesNotMatch(job.innerHTML, /data-pl="job"/);
  clickPlaces(app, 'job');
  await app.menu('places');
  await pump(app);
  assert.match(job.innerHTML, /Looking up 1 of 2.*Mar 4, 2096/);
  resolve();
  await pump(app);
  assert.deepEqual(log, ['Zorbopolis', 'Quillberry Hall Zorbopolis', 'Wispfruit Dome Zorbopolis']);
  assert.equal(byId(storage, 'b').geo, undefined);
  assert.equal(storage.json(LS_KEY).trips[0].geoJob, undefined);
});

test('a shared view refuses both the trip menu and a direct lookup click', async () => {
  const plan = trip('readonly', 'Synthetic share', [
    item({ title: 'Quillberry Hall', startDate: dayA, location: 'Zorbopolis' }),
  ]);
  const hash = '#share=' + deflateSync(JSON.stringify({ version: 1, trip: plan })).toString('base64url');
  const log = [];
  const app = bootApp({ hash, online: true, fetch: stubNominatim(log) });
  await app.until(() => app.bodyHas('tp-shared'));
  await app.menu('places');
  assert.equal(app.$('#placesOverlay').classList.contains('open'), false);
  clickPlaces(app, 'job');
  await pump(app);
  assert.deepEqual(log, []);
});
