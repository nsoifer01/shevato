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

test('osmQueriesFor: name with city, then name alone, the title only for a bare name, a host building last; never a street address', () => {
  const qs = list => list.map(x => [x.q, x.role]);
  // the Maps query is a full address: only its head (before the first comma)
  // is a name worth searching; "Rue de Rivoli" is a street, not a building
  // the venue is inside, and the address already says which place it is, so
  // the title is not searched
  assert.deepEqual(qs(L.osmQueriesFor('Louvre Museum, Rue de Rivoli, 75001 Paris', 'Louvre + Tuileries', 'Paris')),
    [['Louvre Museum, Paris', 'venue'], ['Louvre Museum', 'venue']]);
  // a bare name: the title's first place is a further form
  assert.deepEqual(qs(L.osmQueriesFor('Louvre Museum', 'Louvre + Tuileries', 'Paris')),
    [['Louvre Museum, Paris', 'venue'], ['Louvre Museum', 'venue'], ['Louvre, Paris', 'venue']]);
  // a restaurant inside a store: the store is searched last, as the host
  assert.deepEqual(qs(L.osmQueriesFor('Sushi Bar Kazu, Grand Store, Tokyo', 'Dinner', 'Tokyo')),
    [['Sushi Bar Kazu, Tokyo', 'venue'], ['Sushi Bar Kazu', 'venue'], ['Grand Store, Tokyo', 'host']]);
  // no Maps query: the title's first place
  assert.deepEqual(qs(L.osmQueriesFor('', 'Musee d\'Orsay (tickets booked)', 'Paris')), [['Musee d\'Orsay, Paris', 'venue']]);
  // the city already in the name is not appended twice
  assert.deepEqual(qs(L.osmQueriesFor('Paris Opera', '', 'Paris')), [['Paris Opera', 'venue']]);
  assert.deepEqual(qs(L.osmQueriesFor('Sagrada Familia', 'Sagrada Familia', '')), [['Sagrada Familia', 'venue']]);
  assert.deepEqual(L.osmQueriesFor('', '', 'Paris'), []);
  // never a street number, a postcode or anything after the second segment
  for (const q of L.osmQueriesFor('Name, 1-22-7 Jinnan, Shibuya City, Tokyo 150-0041', 'T', 'Tokyo')) assert.doesNotMatch(q.q, /\d|Jinnan/, q.q);
  assert.ok(L.osmQueriesFor('One, Two Hall, Three', 'Four', 'Five').length <= 4);
});

test('osmAddressEvidence: the postcode and the locality words of the address, never the name or a house number', () => {
  const ev = L.osmAddressEvidence('Ichiran Shibuya, 1-22-7 Jinnan, Shibuya City, Tokyo 150-0041');
  assert.equal(ev.postcode, '150-0041');
  assert.deepEqual([...ev.words].sort(), ['jinnan', 'shibuya', 'tokyo']);
  assert.equal(L.osmAddressEvidence('Louvre Museum').postcode, '');
  assert.equal(L.osmAddressEvidence('Bar, 12 Soi 5, Ao Nang, Krabi 81000').postcode, '81000');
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
  // "Bistro Vingt Deux" carries a word the search does not: a longer official
  // name, or another place. With only the city to go on it is offered to
  // choose, never accepted
  assert.equal(L.pickOsmPoint('Bistro Vingt, Paris', rows, 'Paris', PARIS), null);
  const v = L.classifyOsmRows({ search: 'Bistro Vingt', city: 'Paris', cc: 'FR', anchor: PARIS }, rows);
  assert.deepEqual([v.status, v.cands.map(c => c.name)], ['ambiguous', ['Bistro Vingt Deux']]);
  // the same row with the Maps query's district in its address is accepted
  const inDistrict = [row({ class: 'amenity', type: 'restaurant', addresstype: 'amenity', lat: '48.86', lon: '2.34', name: 'Bistro Vingt Deux', display_name: 'Bistro Vingt Deux, Rue X, Marais, Paris, France' })];
  assert.equal(L.classifyOsmRows({ search: 'Bistro Vingt', city: 'Paris', cc: 'FR', anchor: PARIS, addr: L.osmAddressEvidence('Bistro Vingt, Rue X, Marais, Paris') }, inDistrict).status, 'ok');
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

test('an exact name near the city whose address names another town is offered to CONFIRM, never accepted on distance', () => {
  // Disneyland Paris is in Chessy, about 32 km from the centre of Paris: real,
  // but so is a namesake in the next town, and only the traveller can tell
  const rows = [row({ class: 'leisure', type: 'park', addresstype: 'leisure', lat: '48.8722', lon: '2.7758', name: 'Disneyland Paris', display_name: 'Disneyland Paris, Chessy, Seine-et-Marne, France' })];
  assert.equal(L.pickOsmPoint('Disneyland Paris', rows, 'Paris', PARIS), null);
  const r = L.classifyOsmRows({ search: 'Disneyland Paris', city: 'Paris', anchor: PARIS }, rows);
  assert.equal(r.status, 'ambiguous');
  assert.deepEqual(r.cands.map(c => c.name), ['Disneyland Paris']);
  // with no position to measure from, nothing at all
  assert.equal(L.classifyOsmRows({ search: 'Disneyland Paris', city: 'Paris', anchor: null }, rows).status, 'none');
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

test('osmGeoRecord / normalizeGeoRecord: the four record forms, six decimals, anything else dropped', () => {
  const rec = L.osmGeoRecord({ lat: 48.86061234567, lon: 2.33764987654 }, 'louvre museum@paris', 1000);
  assert.deepEqual(rec, { src: 'osm', status: 'ok', lat: 48.860612, lon: 2.33765, key: 'louvre museum@paris', at: 1000 });
  assert.equal(L.osmGeoRecord({ lat: 91, lon: 0 }, 'k', 1), null);
  assert.equal(L.osmGeoRecord({ lat: 1, lon: 1 }, '', 1), null);
  assert.deepEqual(L.normalizeGeoRecord({ ...rec, extra: 'x' }), rec);
  // a record from the first version (no status) is an ok point
  const { status, ...legacy } = rec;
  assert.equal(status, 'ok');
  assert.deepEqual(L.normalizeGeoRecord(legacy), rec);
  assert.equal(L.normalizeGeoRecord({ ...rec, src: 'google' }), null);
  assert.equal(L.normalizeGeoRecord({ ...rec, key: '  ' }), null);
  assert.equal(L.normalizeGeoRecord({ ...rec, lat: 'north' }), null);
  assert.equal(L.normalizeGeoRecord('louvre'), null);
  assert.equal(L.normalizeGeoRecord({ ...rec, at: 'yesterday' }).at, 0);
  // a chosen candidate, a host building
  assert.deepEqual(L.osmGeoRecord({ lat: 1, lon: 2 }, 'k', 5, { confirmed: true, host: ' Grand Store ' }),
    { src: 'osm', status: 'ok', lat: 1, lon: 2, key: 'k', at: 5, host: 'Grand Store', confirmed: true });
  // not found: no coordinates
  assert.deepEqual(L.normalizeGeoRecord({ src: 'osm', status: 'notfound', key: 'k', at: 5, lat: 1, lon: 2 }), { src: 'osm', status: 'notfound', key: 'k', at: 5 });
  // ambiguous: two to three valid candidates, or nothing
  const cands = [{ name: 'A', where: 'X', lat: 1, lon: 1 }, { name: 'B', where: 'Y', lat: 1.1, lon: 1.1 }, { name: 'C', lat: 1.2, lon: 1.2 }, { name: 'D', lat: 1.3, lon: 1.3 }];
  const amb = L.normalizeGeoRecord({ src: 'osm', status: 'ambiguous', key: 'k', at: 5, cands });
  assert.equal(amb.cands.length, 3);
  assert.equal(L.normalizeGeoRecord({ src: 'osm', status: 'ambiguous', key: 'k', at: 5, cands: cands.slice(0, 1) }).cands.length, 1, 'one to confirm');
  assert.equal(L.normalizeGeoRecord({ src: 'osm', status: 'ambiguous', key: 'k', at: 5, cands: [] }), null);
  // the traveller's own point, with or without a key; "not a place"
  assert.deepEqual(L.normalizeGeoRecord({ src: 'manual', lat: 35.0116, lon: 135.7681, at: 9 }), { src: 'manual', lat: 35.0116, lon: 135.7681, at: 9 });
  assert.equal(L.normalizeGeoRecord({ src: 'manual', lat: 135, lon: 35, at: 9 }), null);
  assert.deepEqual(L.normalizeGeoRecord({ src: 'manual', status: 'none', at: 9, lat: 1 }), { src: 'manual', status: 'none', at: 9 });
  assert.equal(L.normalizeGeoRecord({ src: 'osm', status: 'none', key: 'k', at: 1 }), null, 'only the traveller says "not a place"');
});

test('itemGeoPoint / itemGeoState: the traveller\'s point is kept whatever the item says now; an automatic one only for its own key', () => {
  const manual = { title: 'x', geo: { src: 'manual', lat: 35.0116, lon: 135.7681, at: 1 } };
  // explicit: used with any key, even far from the city a lookup would check
  assert.deepEqual([L.itemGeoPoint(manual, 'other@paris', PARIS).lat], [35.0116]);
  const chosen = { geo: L.osmGeoRecord({ lat: 48.87, lon: 2.33 }, 'old@paris', 1, { confirmed: true }) };
  assert.ok(L.itemGeoPoint(chosen, 'new@paris', PARIS));
  assert.equal(L.geoIsExplicit(chosen.geo), true);
  assert.equal(L.geoIsExplicit(L.osmGeoRecord({ lat: 1, lon: 1 }, 'k', 1)), false);
  // states, only for the key the item has now
  const nf = { geo: { src: 'osm', status: 'notfound', key: 'a@p', at: 1 } };
  assert.equal(L.itemGeoState(nf, 'a@p'), 'notfound');
  assert.equal(L.itemGeoState(nf, 'b@p'), '', 'an edited query is a new question');
  assert.equal(L.itemGeoState({ geo: { src: 'manual', status: 'none', at: 1 } }, 'anything'), 'none');
  assert.equal(L.itemGeoState({}, 'a@p'), '');
  assert.equal(L.isNotAPlace({ geo: { src: 'manual', status: 'none', at: 1 } }), true);
  // "not a place" leaves the route
  assert.equal(L.isRouteStop({ type: 'activity', status: 'booked', geo: { src: 'manual', status: 'none', at: 1 } }), false);
  assert.equal(L.isRouteStop({ type: 'activity', status: 'booked' }), true);
});

test('parseManualPoint: coordinates or an OpenStreetMap link; a Google link is refused; nothing else is guessed', () => {
  assert.deepEqual(L.parseManualPoint('35.0116, 135.7681'), { lat: 35.0116, lon: 135.7681 });
  assert.deepEqual(L.parseManualPoint(' (35.0116 135.7681) '), { lat: 35.0116, lon: 135.7681 });
  assert.deepEqual(L.parseManualPoint('-33.8568;151.2153'), { lat: -33.8568, lon: 151.2153 });
  assert.deepEqual(L.parseManualPoint('https://www.openstreetmap.org/#map=18/48.85661/2.35222'), { lat: 48.85661, lon: 2.35222 });
  assert.deepEqual(L.parseManualPoint('https://www.openstreetmap.org/?mlat=13.7563&mlon=100.5018#map=16/13.7563/100.5018'), { lat: 13.7563, lon: 100.5018 });
  assert.deepEqual(L.parseManualPoint('https://www.google.com/maps/place/@48.86,2.35,17z'), { error: 'google' });
  assert.deepEqual(L.parseManualPoint('https://maps.app.goo.gl/abc'), { error: 'google' });
  assert.equal(L.parseManualPoint('135.7681, 35.0116'), null, 'swapped: no latitude of 135');
  assert.equal(L.parseManualPoint('Kyoto'), null);
  assert.equal(L.parseManualPoint(''), null);
  assert.equal(L.parseManualPoint('0, 0'), null, 'the Gulf of Guinea is a missing value, not a place');
});

test('provider file, Retry-After and the cross-device lease', () => {
  const def = L.normalizeGeoProvider(null);
  assert.deepEqual(def, { enabled: true, endpoint: 'https://nominatim.openstreetmap.org/search', intervalMs: 1100 });
  assert.equal(L.normalizeGeoProvider({ enabled: false }).enabled, false);
  assert.equal(L.normalizeGeoProvider({ minIntervalMs: 200 }).intervalMs, 1100, 'never faster than one a second');
  assert.equal(L.normalizeGeoProvider({ minIntervalMs: 15000 }).intervalMs, 15000);
  assert.equal(L.normalizeGeoProvider({ endpoint: '/.netlify/functions/geo' }).endpoint, '/.netlify/functions/geo');
  assert.equal(L.normalizeGeoProvider({ endpoint: 'http://insecure.example/search' }).endpoint, def.endpoint);
  assert.equal(L.normalizeGeoProvider({ endpoint: 'javascript:alert(1)' }).endpoint, def.endpoint);

  assert.equal(L.retryAfterMs('120', 0), 120000);
  assert.equal(L.retryAfterMs('Wed, 01 Jan 2027 00:01:00 GMT', Date.parse('Wed, 01 Jan 2027 00:00:00 GMT')), 60000);
  assert.equal(L.retryAfterMs('99999', 0), 3600000, 'capped at an hour');
  assert.equal(L.retryAfterMs(null, 0), 0);
  assert.equal(L.retryAfterMs('soon', 0), 0);

  const now = 1e12;
  assert.equal(L.geoLeaseActive({ by: 'other', until: now + 60000 }, 'me', now), true);
  assert.equal(L.geoLeaseActive({ by: 'me', until: now + 60000 }, 'me', now), false, 'my own lease');
  assert.equal(L.geoLeaseActive({ by: 'other', until: now - 1 }, 'me', now), false, 'expired');
  assert.equal(L.geoLeaseActive({ by: 'other', until: now + 3600000 }, 'me', now), false, 'a lease no job could hold');
  assert.equal(L.geoLeaseActive(undefined, 'me', now), false);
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
  const full = L.canonicalItem({ id: 'i', geo: { cands: [], at: 1, confirmed: true, host: 'h', key: 'k', lon: 2, lat: 1, status: 'ok', src: 'osm' } });
  assert.deepEqual(Object.keys(full.geo), ['src', 'status', 'lat', 'lon', 'key', 'host', 'confirmed', 'cands', 'at']);
});

// ---------- the evidence matrix (2026-12-10 review) ----------
// Each case names the evidence the rule uses; none is decided by distance alone.

const TOKYO = { lat: 35.6812, lon: 139.7671 };
const KYOTO = { lat: 35.0116, lon: 135.7681 };
const shop = (o) => row({ class: 'amenity', type: 'restaurant', addresstype: 'amenity', ...o });
const SHIBUYA = shop({ lat: '35.6610', lon: '139.6990', name: 'Ichiran', display_name: 'Ichiran, Jinnan, Shibuya, Tokyo, 150-0041, Japan',
  address: { suburb: 'Jinnan', city_district: 'Shibuya', city: 'Tokyo', postcode: '150-0041', country_code: 'jp' } });
const SHINJUKU = shop({ lat: '35.6900', lon: '139.7020', name: 'Ichiran', display_name: 'Ichiran, Kabukicho, Shinjuku, Tokyo, 160-0021, Japan',
  address: { suburb: 'Kabukicho', city_district: 'Shinjuku', city: 'Tokyo', postcode: '160-0021', country_code: 'jp' } });

test('same-name branches in one city: ambiguous, unless the search or its address says which', () => {
  const both = [SHIBUYA, SHINJUKU];
  const r = L.classifyOsmRows({ search: 'Ichiran, Tokyo', city: 'Tokyo', cc: 'JP', anchor: TOKYO }, both);
  assert.equal(r.status, 'ambiguous');
  assert.equal(r.cands.length, 2);
  // a branch word in the search, found in one address
  const b = L.classifyOsmRows({ search: 'Ichiran Shibuya, Tokyo', city: 'Tokyo', cc: 'JP', anchor: TOKYO }, both);
  assert.equal(b.status, 'ok');
  assert.equal(b.point.lat, 35.661);
  // the Maps query's postcode: the other branch's differs and is refused
  const addr = L.osmAddressEvidence('Ichiran, 3-34-11 Shinjuku, Shinjuku City, Tokyo 160-0021');
  const p = L.classifyOsmRows({ search: 'Ichiran, Tokyo', city: 'Tokyo', cc: 'JP', anchor: TOKYO, addr }, both);
  assert.equal(p.status, 'ok');
  assert.equal(p.point.lat, 35.69);
});

test('the same hotel name in nearby cities: the one whose address names the trip city wins; the other alone is only to confirm', () => {
  const hotel = (o) => row({ class: 'tourism', type: 'hotel', addresstype: 'tourism', ...o });
  const kyoto = hotel({ lat: '34.9858', lon: '135.7588', name: 'Hotel Sunrise', display_name: 'Hotel Sunrise, Shimogyo, Kyoto, Japan', address: { city: 'Kyoto', country_code: 'jp' } });
  // Nara, about 35 km from Kyoto: inside the old 40 km "near" rule
  const nara = hotel({ lat: '34.6851', lon: '135.8048', name: 'Hotel Sunrise', display_name: 'Hotel Sunrise, Nara, Japan', address: { city: 'Nara', country_code: 'jp' } });
  const want = { search: 'Hotel Sunrise, Kyoto', city: 'Kyoto', cc: 'JP', anchor: KYOTO, kind: 'stay' };
  const r = L.classifyOsmRows(want, [nara, kyoto]);
  assert.equal(r.status, 'ok');
  assert.equal(r.point.lat, 34.9858);
  // the namesake 35 km away, alone: a wrong match within 40 km is NOT accepted
  const only = L.classifyOsmRows(want, [nara]);
  assert.equal(only.status, 'ambiguous');
  assert.deepEqual(only.cands.map(c => c.where), ['Nara, Japan']);
  // a stay is lodging: a restaurant with the hotel's name is not it
  const diner = shop({ lat: '34.99', lon: '135.76', name: 'Hotel Sunrise', display_name: 'Hotel Sunrise, Kyoto, Japan', address: { city: 'Kyoto', country_code: 'jp' } });
  assert.equal(L.classifyOsmRows(want, [diner]).status, 'none');
});

test('wrong country: refused, even with the right name in a city of the same name', () => {
  const other = shop({ lat: '35.68', lon: '139.77', name: 'Ichiran', display_name: 'Ichiran, Tokyo, Somewhere', address: { city: 'Tokyo', country_code: 'kr' } });
  assert.equal(L.classifyOsmRows({ search: 'Ichiran, Tokyo', city: 'Tokyo', cc: 'JP', anchor: TOKYO }, [other]).status, 'none');
});

test('a far attraction: accepted when its address names the item\'s city; to confirm when it is listed under a base city', () => {
  const fuji = row({ lat: '35.3606', lon: '138.7274', name: 'Mount Fuji', class: 'natural', type: 'volcano', addresstype: 'peak',
    display_name: 'Mount Fuji, Fujiyoshida, Yamanashi, Japan', address: { city: 'Fujiyoshida', country_code: 'jp' } });
  const ok = L.classifyOsmRows({ search: 'Mount Fuji, Fujiyoshida', city: 'Fujiyoshida', cc: 'JP', anchor: { lat: 35.4875, lon: 138.8077 } }, [fuji]);
  assert.equal(ok.status, 'ok');
  // the same mountain on a day whose city is Tokyo, ~100 km away: real, not refused, confirmed by the traveller
  const based = L.classifyOsmRows({ search: 'Mount Fuji, Tokyo', city: 'Tokyo', cc: 'JP', anchor: TOKYO }, [fuji]);
  assert.equal(based.status, 'ambiguous');
  // past PLACE_AREA_MAX_KM with no postcode: refused
  const osaka = { lat: 34.6937, lon: 135.5023 };
  assert.equal(L.classifyOsmRows({ search: 'Mount Fuji, Osaka', city: 'Osaka', cc: 'JP', anchor: osaka }, [fuji]).status, 'none');
});

test('a restaurant inside a hotel or a store: the host building, searched as the host, is the point', () => {
  const store = row({ class: 'shop', type: 'department_store', addresstype: 'shop', lat: '35.6717', lon: '139.7650', name: 'Grand Store',
    display_name: 'Grand Store, Ginza, Chuo, Tokyo, Japan', address: { suburb: 'Ginza', city: 'Tokyo', country_code: 'jp' } });
  const r = L.classifyOsmRows({ search: 'Grand Store, Tokyo', city: 'Tokyo', cc: 'JP', anchor: TOKYO, role: 'host' }, [store]);
  assert.equal(r.status, 'ok');
  // a host lookup for a stay is not held to "lodging": the hotel's restaurant
  // is inside the hotel, and the hotel is lodging anyway
  const hotel = row({ class: 'tourism', type: 'hotel', addresstype: 'tourism', lat: '35.0', lon: '135.76', name: 'Riverside Hotel', display_name: 'Riverside Hotel, Kyoto, Japan', address: { city: 'Kyoto', country_code: 'jp' } });
  assert.equal(L.classifyOsmRows({ search: 'Riverside Hotel, Kyoto', city: 'Kyoto', cc: 'JP', anchor: KYOTO, role: 'host' }, [hotel]).status, 'ok');
});

test('transliteration: a place mapped in its own script matches by its English or alternative name', () => {
  const temple = row({ class: 'amenity', type: 'place_of_worship', addresstype: 'amenity', lat: '35.0394', lon: '135.7292', name: '鹿苑寺',
    namedetails: { name: '鹿苑寺', 'name:en': 'Kinkaku-ji', alt_name: 'Golden Pavilion' },
    display_name: '鹿苑寺, Kita, Kyoto, Japan', address: { city: 'Kyoto', country_code: 'jp' } });
  for (const q of ['Kinkakuji, Kyoto', 'Kinkaku-ji, Kyoto', 'Golden Pavilion, Kyoto']) {
    assert.equal(L.classifyOsmRows({ search: q, city: 'Kyoto', cc: 'JP', anchor: KYOTO }, [temple]).status, 'ok', q);
  }
  // without the other names the same row cannot be matched
  const bare = { ...temple, namedetails: undefined };
  assert.equal(L.classifyOsmRows({ search: 'Kinkakuji, Kyoto', city: 'Kyoto', cc: 'JP', anchor: KYOTO }, [bare]).status, 'none');
});

test('one place mapped twice (a point and its building) is one place, not a choice', () => {
  const a = shop({ lat: '35.6610', lon: '139.6990', name: 'Ichiran', display_name: 'Ichiran, Shibuya, Tokyo, Japan', address: { city: 'Tokyo', country_code: 'jp' } });
  const b = { ...a, class: 'building', type: 'yes', lat: '35.6612', lon: '139.6992' };
  assert.equal(L.classifyOsmRows({ search: 'Ichiran, Tokyo', city: 'Tokyo', cc: 'JP', anchor: TOKYO }, [a, b]).status, 'ok');
});

// Found on a 40-day run (2026-12-10), rebuilt here with invented names.
const BKK = { lat: 13.7563, lon: 100.5018 };
test('a chain\'s other hotel in the same city is offered to choose, never accepted on the city alone', () => {
  const hotel = (o) => row({ class: 'tourism', type: 'hotel', addresstype: 'tourism', ...o });
  // the search names the branch (GARDEN, Palm Bay); OSM has only the chain's
  // other hotel, in the right city and 30 km from the one meant
  const other = hotel({ lat: '13.98', lon: '100.61', name: 'Sea Marina', display_name: 'Sea Marina, Lagoon Road, Don Mueang, Bangkok, Thailand',
    address: { road: 'Lagoon Road', suburb: 'Don Mueang', city: 'Bangkok', country_code: 'th' } });
  const v = L.classifyOsmRows({ search: 'Sea Marina Hotel - GARDEN - Palm Bay Bangkok', city: 'Bangkok', cc: 'TH', anchor: BKK, kind: 'stay' }, [other]);
  assert.deepEqual([v.status, v.cands.map(c => c.name)], ['ambiguous', ['Sea Marina']]);
  // the branch word in the row's address settles it
  const right = hotel({ lat: '13.73', lon: '100.56', name: 'Sea Marina', display_name: 'Sea Marina, Palm Bay, Khlong Toei, Bangkok, Thailand',
    address: { suburb: 'Palm Bay', city: 'Bangkok', country_code: 'th' } });
  const w = L.classifyOsmRows({ search: 'Sea Marina Palm Bay', city: 'Bangkok', cc: 'TH', anchor: BKK, kind: 'stay' }, [other, right]);
  assert.deepEqual([w.status, w.point.lat], ['ok', 13.73]);
});

test('a host building is not vouched for by its own name, nor by a word every second Thai district shares', () => {
  // "1F Lanepark, 18 Soi Example 99, Khlong Mon Nuea, Phrayaburi": the host is
  // a building; OSM's only "Lanepark" is an estate across the city whose
  // address shares "khlong" and carries the name "Lanepark" itself
  const estate = row({ class: 'landuse', type: 'residential', addresstype: 'landuse', lat: '13.89', lon: '100.64', name: 'Rasa Lanepark',
    display_name: 'Rasa Lanepark, Khlong Phet Subdistrict, Don Kaeo District, Bangkok, Thailand',
    address: { residential: 'Rasa Lanepark', suburb: 'Khlong Phet Subdistrict', city_district: 'Don Kaeo District', city: 'Bangkok', country_code: 'th' } });
  const addr = L.osmAddressEvidence('Bistro Nawi, 1F Lanepark, 18 Soi Example 99, Khlong Mon Nuea, Phrayaburi');
  const v = L.classifyOsmRows({ search: 'Lanepark', city: 'Bangkok', cc: 'TH', anchor: BKK, addr, role: 'host' }, [estate]);
  assert.equal(v.status, 'ambiguous');
  // the generic words never count as district evidence
  for (const wd of ['khlong', 'nuea', 'ban', 'moo', 'kita', 'minami']) assert.ok(!L.osmAddressEvidence(`X, ${wd} Something`).words.has(wd), wd);
  // a real district word of the query, in the row's address, still does
  const inDistrict = row({ class: 'building', type: 'commercial', addresstype: 'building', lat: '13.73', lon: '100.59', name: 'Lanepark',
    display_name: 'Lanepark, Soi Example 99, Phrayaburi, Bangkok, Thailand', address: { city_district: 'Phrayaburi', city: 'Bangkok', country_code: 'th' } });
  const ok = L.classifyOsmRows({ search: 'Lanepark', city: 'Bangkok', cc: 'TH', anchor: BKK, addr, role: 'host' }, [estate, inDistrict]);
  assert.deepEqual([ok.status, ok.point.lat], ['ok', 13.73]);
});
