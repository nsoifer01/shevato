'use strict';

// Venue positions from OpenStreetMap (Nominatim), stored on the item
// (trip-logic.js osmPlaceName / osmQueriesFor / pickOsmPoint / osmGeoRecord /
// normalizeGeoRecord / itemGeoPoint; owner report 2026-12-09).
//
// A day read "X and 5 more not located · Distances need located stops" until
// "Check rating" was pressed on each row, because the only per-venue position
// the app kept was Google's rating answer. These pin the free rung that now
// locates a venue without it: which searches are sent for an item, which
// Nominatim answer is accepted as THE place (and which namesakes, areas and
// far-away matches are refused), and how the stored point stays tied to what
// the item says.
//
// The rows below are shaped like Nominatim's format=json answers, the form
// app.js asks for (lat/lon as strings, class, type, addresstype, name,
// display_name). Every expected
// answer follows from the rule as written in the test, never from running the
// function on the same input first.

const { test } = require('node:test');
const assert = require('node:assert/strict');

const L = require('../js/trip-logic.js');

const PARIS = { lat: 48.8566, lon: 2.3522 };
const row = (o) => ({ class: 'tourism', type: 'attraction', addresstype: 'tourism', importance: 0.5, ...o });

// ---------- the searches ----------

test('osmPlaceName: the first named place, without notes, floors or quoted sub-venues', () => {
  assert.equal(L.osmPlaceName('Louvre + Tuileries/Palais Royal'), 'Louvre');
  assert.equal(L.osmPlaceName('Louvre / Tuileries'), 'Louvre');
  assert.equal(L.osmPlaceName('Grand Store 7F "Food Hall"'), 'Grand Store');
  assert.equal(L.osmPlaceName('Grand Store B1F'), 'Grand Store');
  assert.equal(L.osmPlaceName('Sainte-Chapelle (morning slot)'), 'Sainte-Chapelle');
  assert.equal(L.osmPlaceName('Orsay and Rodin'), 'Orsay');
  assert.equal(L.osmPlaceName('Orsay & Rodin'), 'Orsay');
  assert.equal(L.osmPlaceName('Montmartre - Sacre-Coeur'), 'Montmartre');
  assert.equal(L.osmPlaceName('Lunch: Bistro Vingt'), 'Lunch');
  // a hyphen INSIDE a name is part of it, only a spaced dash separates
  assert.equal(L.osmPlaceName('Saint-Germain-des-Pres'), 'Saint-Germain-des-Pres');
  assert.equal(L.osmPlaceName(null), '');
  assert.equal(L.osmPlaceName(''), '');
});

test('osmQueriesFor: name with city, then name alone, then the title; never a street address, at most three', () => {
  // the Maps query is a full address: only its head (before the first comma)
  // is a name worth searching
  assert.deepEqual(L.osmQueriesFor('Louvre Museum, Rue de Rivoli, 75001 Paris', 'Louvre + Tuileries', 'Paris'),
    ['Louvre Museum, Paris', 'Louvre Museum', 'Louvre, Paris']);
  // no Maps query: the title's first place
  assert.deepEqual(L.osmQueriesFor('', 'Musee d\'Orsay (tickets booked)', 'Paris'),
    ['Musee d\'Orsay, Paris']);
  // the city already in the name is not appended twice, and the duplicate
  // second form is dropped
  assert.deepEqual(L.osmQueriesFor('Paris Opera', '', 'Paris'), ['Paris Opera']);
  // no city: names only
  assert.deepEqual(L.osmQueriesFor('Sagrada Familia', 'Sagrada Familia', ''), ['Sagrada Familia']);
  // nothing searchable
  assert.deepEqual(L.osmQueriesFor('', '', 'Paris'), []);
  for (const q of L.osmQueriesFor('A, B', 'C + D', 'E')) assert.ok(!/,.*,/.test(q), q);
  assert.ok(L.osmQueriesFor('One, x', 'Two', 'Three').length <= 3);
});

// ---------- which answer is the place ----------

test('pickOsmPoint: the venue in the item\'s city is accepted, word order and hyphens aside', () => {
  const rows = [row({ lat: '48.8606', lon: '2.3376', name: 'Louvre Museum', display_name: 'Louvre Museum, Rue de Rivoli, 1st Arrondissement, Paris, Ile-de-France, France' })];
  assert.deepEqual(L.pickOsmPoint('Louvre Museum, Paris', rows, 'Paris', PARIS), { lat: 48.8606, lon: 2.3376, name: 'Louvre Museum' });
  const bar = [row({ class: 'amenity', type: 'bar', addresstype: 'amenity', lat: '41.3786', lon: '2.1724', name: 'Bar Marsella', display_name: 'Bar Marsella, Carrer de Sant Pau, Barcelona, Catalonia, Spain' })];
  assert.ok(L.pickOsmPoint('Marsella Bar, Barcelona', bar, 'Barcelona', null), 'word order');
  const chapel = [row({ lat: '48.8554', lon: '2.3450', name: 'Sainte-Chapelle', display_name: 'Sainte-Chapelle, Boulevard du Palais, Paris, France' })];
  assert.ok(L.pickOsmPoint('Sainte Chapelle, Paris', chapel, 'Paris', PARIS), 'hyphen');
});

test('pickOsmPoint: a different business with an overlapping name is refused', () => {
  const rows = [row({ class: 'amenity', type: 'restaurant', addresstype: 'amenity', lat: '48.86', lon: '2.34', name: 'Bistro Vingt Deux', display_name: 'Bistro Vingt Deux, Rue X, Paris, France' })];
  // "Bistro Vingt Deux" has a word the search does not, and the search has
  // none the answer lacks... so the searched words are all in the answer:
  // that IS accepted (a longer official name)
  assert.ok(L.pickOsmPoint('Bistro Vingt, Paris', rows, 'Paris', PARIS));
  // but an answer missing a searched word, and carrying one of its own, is not
  const other = [row({ class: 'amenity', type: 'restaurant', addresstype: 'amenity', lat: '48.86', lon: '2.34', name: 'Bistro Trente', display_name: 'Bistro Trente, Rue X, Paris, France' })];
  assert.equal(L.pickOsmPoint('Bistro Vingt, Paris', other, 'Paris', PARIS), null);
});

test('pickOsmPoint: a namesake far from the city is refused, even when it is the only answer', () => {
  // the address names another town, and it is 95 km from the city's point
  const far = [row({ class: 'amenity', type: 'restaurant', addresstype: 'amenity', lat: '49.70', lon: '2.35', name: 'Le Petit Zinc', display_name: 'Le Petit Zinc, Rue Y, Amiens, Somme, France' })];
  assert.equal(L.pickOsmPoint('Le Petit Zinc, Paris', far, 'Paris', PARIS), null);
  // with no anchor the address must name the city: it does not, refused
  assert.equal(L.pickOsmPoint('Le Petit Zinc', far, 'Paris', null), null);
  // the address names the city, but the point is past PLACE_AREA_MAX_KM from
  // the city's own position (a "Paris" street in another country): refused
  const texas = [row({ class: 'amenity', type: 'restaurant', addresstype: 'amenity', lat: '33.66', lon: '-95.55', name: 'Le Petit Zinc', display_name: 'Le Petit Zinc, Main Street, Paris, Texas, United States' })];
  assert.equal(L.pickOsmPoint('Le Petit Zinc, Paris', texas, 'Paris', PARIS), null);
});

test('pickOsmPoint: an answer near the city is accepted although its address names a neighbouring town', () => {
  // Disneyland Paris is in Chessy, about 32 km from the centre of Paris
  const rows = [row({ class: 'leisure', type: 'park', addresstype: 'leisure', lat: '48.8722', lon: '2.7758', name: 'Disneyland Paris', display_name: 'Disneyland Paris, Chessy, Seine-et-Marne, France' })];
  assert.ok(L.pickOsmPoint('Disneyland Paris', rows, 'Paris', PARIS));
  // the same answer with no position to measure from is refused
  assert.equal(L.pickOsmPoint('Disneyland Paris', rows, 'Paris', null), null);
});

test('pickOsmPoint: an area, a boundary or a city-only answer is the search failing', () => {
  const city = [{ class: 'place', type: 'city', addresstype: 'city', lat: '48.8566', lon: '2.3522', name: 'Paris', display_name: 'Paris, Ile-de-France, France' }];
  assert.equal(L.pickOsmPoint('Paris', city, 'Paris', PARIS), null);
  const boundary = [{ class: 'boundary', type: 'administrative', addresstype: 'suburb', lat: '48.86', lon: '2.34', name: 'Marais', display_name: 'Marais, Paris, France' }];
  assert.equal(L.pickOsmPoint('Marais, Paris', boundary, 'Paris', PARIS), null);
  const quarter = [{ class: 'place', type: 'quarter', addresstype: 'quarter', lat: '48.86', lon: '2.34', name: 'Marais', display_name: 'Marais, Paris, France' }];
  assert.equal(L.pickOsmPoint('Marais, Paris', quarter, 'Paris', PARIS), null);
  // a search that is only the city's own name is never sent to a venue rung
  assert.equal(L.pickOsmPoint('Paris, Paris', [row({ lat: '48.86', lon: '2.35', name: 'Paris Museum', display_name: 'Paris Museum, Paris, France' })], 'Paris', PARIS), null);
});

test('pickOsmPoint: a place word in the search that is the answer\'s address, not its name, is set aside', () => {
  const rows = [row({ class: 'amenity', type: 'place_of_worship', addresstype: 'amenity', lat: '41.4036', lon: '2.1744', name: 'Sagrada Familia', display_name: 'Sagrada Familia, Carrer de Mallorca, Barcelona, Catalonia, Spain' })];
  assert.ok(L.pickOsmPoint('Sagrada Familia Barcelona', rows, 'Barcelona', null));
});

test('pickOsmPoint: no city, bad coordinates or no rows accept nothing', () => {
  const rows = [row({ lat: '48.8606', lon: '2.3376', name: 'Louvre Museum', display_name: 'Louvre Museum, Paris, France' })];
  assert.equal(L.pickOsmPoint('Louvre Museum', rows, '', PARIS), null);
  assert.equal(L.pickOsmPoint('Louvre Museum', [{ ...rows[0], lat: 'x' }], 'Paris', PARIS), null);
  assert.equal(L.pickOsmPoint('Louvre Museum', null, 'Paris', PARIS), null);
  assert.equal(L.pickOsmPoint('', rows, 'Paris', PARIS), null);
});

// ---------- the stored point ----------

test('osmGeoRecord / normalizeGeoRecord: six decimals, OpenStreetMap as the source, anything else dropped', () => {
  const rec = L.osmGeoRecord({ lat: 48.86061234567, lon: 2.33764987654 }, 'louvre museum@paris', 1000);
  assert.deepEqual(rec, { src: 'osm', lat: 48.860612, lon: 2.33765, key: 'louvre museum@paris', at: 1000 });
  assert.equal(L.osmGeoRecord({ lat: 91, lon: 0 }, 'k', 1), null);
  assert.equal(L.osmGeoRecord({ lat: 1, lon: 1 }, '', 1), null);
  assert.deepEqual(L.normalizeGeoRecord({ ...rec, extra: 'x' }), rec);
  assert.equal(L.normalizeGeoRecord({ ...rec, src: 'google' }), null);
  assert.equal(L.normalizeGeoRecord({ ...rec, key: '  ' }), null);
  assert.equal(L.normalizeGeoRecord({ ...rec, lat: 'north' }), null);
  assert.equal(L.normalizeGeoRecord('louvre'), null);
  assert.equal(L.normalizeGeoRecord({ ...rec, at: 'yesterday' }).at, 0);
});

test('itemGeoPoint: the point belongs to what the item says NOW (an edit retires it) and to its city', () => {
  const geo = L.osmGeoRecord({ lat: 48.8606, lon: 2.3376 }, 'louvre museum@paris', 1);
  const it = { title: 'Louvre', geo };
  assert.deepEqual(L.itemGeoPoint(it, 'louvre museum@paris', PARIS), geo);
  // the Maps query or the city changed: the key differs and the point is not used
  assert.equal(L.itemGeoPoint(it, 'musee d orsay@paris', PARIS), null);
  assert.equal(L.itemGeoPoint(it, '', PARIS), null);
  // a point implausibly far from the city's own point is not used
  assert.equal(L.itemGeoPoint(it, 'louvre museum@paris', { lat: 35.0116, lon: 135.7681 }), null);
  assert.equal(L.itemGeoPoint({ title: 'x' }, 'louvre museum@paris', PARIS), null);
});

test('canonical order: the stored point sits in its fixed place in an item, its own fields in order', () => {
  // canonicalItem keeps every key and orders the known ones, so a reordered
  // object must come out identical to the canonical one
  const out = L.canonicalItem({ geo: { at: 1, key: 'k@p', lon: 2, lat: 1, src: 'osm' }, title: 'T', id: 'i', mapsQuery: 'q', place: { id: 'p' } });
  const keys = Object.keys(out);
  assert.ok(keys.indexOf('mapsQuery') < keys.indexOf('place') && keys.indexOf('place') < keys.indexOf('geo'), keys.join(','));
  assert.deepEqual(Object.keys(out.geo), ['src', 'lat', 'lon', 'key', 'at']);
});
