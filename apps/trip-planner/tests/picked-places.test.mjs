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

test('every write into the geocode store goes through the one trim, and both pickers write a marked pick made room for', () => {
  // the insertion sites of geoCache in app.js, by their assignment
  const inserts = [...app.matchAll(/geoCache\[[^\]]+\] = /g)].length;
  assert.equal(inserts, 4, 'an automatic answer, its two refreshes, and two picks (one per picker)');
  // the automatic answer is trimmed before it is written
  assert.match(app, /geoCache\[job\.key\] = prev \? \{ \.\.\.prev, admin: hit\.admin \} : hit;[\s\S]{0,600}?trimGeoCache\(geoCache\);\s*try \{ localStorage\.setItem\(GEO_KEY/);
  // a refresh keeps the coordinates (and the marker) it found
  assert.match(app, /geoCache\[job\.key\] = \{ \.\.\.geoCache\[job\.key\], admin: \[\] \};/);
  // both pickers: marked, then persisted through persistGeoPick, which trims and makes room
  const picks = [...app.matchAll(/geoCache\[key\] = \{[^}]*?picked: true,\s*\};\s*geoMisses\.delete\(key\);\s*persistGeoPick\(\);/g)];
  assert.equal(picks.length, 2, 'rememberPickedPlace and rememberPickedHotel');
  assert.match(app, /function persistGeoPick\(\) \{\s*trimGeoCache\(geoCache\);\s*const r = setItemMakingRoom\(localStorage, GEO_KEY,/);
  assert.equal(/for \(const old of geoKeys/.test(app), false, 'no second, unmarked trim remains');
});

test('an automatic geocode never replaces a stored place: lookups answer from the store first', () => {
  // geocode() resolves a stored key before any request is queued; the admin
  // refresh only runs for an entry WITHOUT an admin list, and every pick has one
  assert.match(app, /if \(geoCache\[key\]\) return resolve\(\{ ok: true, \.\.\.geoCache\[key\] \}\);/);
  assert.match(app, /if \(!hit \|\| Array\.isArray\(hit\.admin\) \|\| geoFailedRecently\(key\)\) return Promise\.resolve\(hit \|\| null\);/);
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

test('a venue picked in the form is stored as a pick and made room for', () => {
  assert.match(app, /rememberVenuePoint\(lookup\.key, \{ lat: venuePick\.lat, lon: venuePick\.lon \}, true\);\s*saveVenueCache\(true\);/);
  assert.match(app, /function saveVenueCache\(pick = false\) \{[\s\S]{0,300}?setItemMakingRoom\(localStorage, VENUE_GEO_KEY, json\)/);
  // every other writer is automatic
  assert.equal([...app.matchAll(/rememberVenuePoint\(/g)].length, 4, 'the definition, the pick, Photon and Google');
  assert.match(app, /rememberVenuePoint\(job\.key, hit\);/);
  assert.match(app, /for \(const u of located\) rememberVenuePoint\(u\.key, u\);/);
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

test('quota recovery that FAILS (nothing derivable left) refuses the save and still keeps the picks to the byte', async () => {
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
  assert.equal(storage.get('trip-planner:geo:v3'), GEO, 'the geocode store was not given up');
  assert.equal(storage.get('trip-planner:venuegeo:v2'), VENUE, 'the venue store was not given up');
  for (const [k, v] of Object.entries(OTHER)) assert.equal(storage.get(k), v, k);
});

test('a reload keeps picks: boot reads the stores without rewriting or trimming them', async () => {
  const storage = makeStorage({ [LS_KEY]: dbOf([plan()]), 'trip-planner:geo:v3': GEO, 'trip-planner:venuegeo:v2': VENUE });
  await bootApp({ storage }).settle();
  await bootApp({ storage }).settle();
  assert.equal(storage.get('trip-planner:geo:v3'), GEO);
  assert.equal(storage.get('trip-planner:venuegeo:v2'), VENUE);
});
