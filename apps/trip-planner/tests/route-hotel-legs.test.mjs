// WHERE A GROUND LEG STARTS AND ENDS, AND WHAT A DAY ROUTE HANDS TO GOOGLE MAPS
// (owner audit, 2026-12-09). A leg titled "Old Lodge to New Hotel" is the
// traveller physically at both hotels; a leg ending "(HKT)" lands at that
// airport; a stop nobody has located is still a stop on the way. The browser
// half is e2e/route-stops.mjs, block H. Every expected value here is written
// from the rule, never read back from the code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const L = require('../js/trip-logic.js');

const DAY = '2027-03-10';
const stay = (id, title, location, startDate, endDate, extra = {}) =>
  ({ id, type: 'stay', status: 'booked', title, location, startDate, endDate, ...extra });
const leg = (id, title, extra = {}) =>
  ({ id, type: 'local', status: 'to-book', title, location: 'Harbourtown', startDate: DAY, startTime: '09:00', ...extra });

const OLD = stay('s1', 'Sakura Lodge', 'Harbourtown', '2027-03-07', DAY);
const NEW = stay('s2', 'Bayview Grand Hotel Harbourtown', 'Harbourtown', DAY, '2027-03-13');

test('legTitleStay: a leg between two hotels names where it leaves from and where it lands', () => {
  const l = leg('l', 'Sakura Lodge to Bayview Grand Hotel Harbourtown');
  const items = [OLD, NEW, l];
  assert.equal(L.legTitleStay(l, items, 'to'), NEW);
  assert.equal(L.legTitleStay(l, items, 'from'), OLD);
  assert.equal(L.legDestinationStay(l, items), NEW, 'with no Maps query, the title is the claim');
  // a shortened hotel name still names it: every word of the half is in the
  // title, and it carries the title's first distinctive word
  const short = leg('m', 'Sakura Lodge to Bayview Harbourtown');
  assert.equal(L.legTitleStay(short, [OLD, NEW, short], 'to'), NEW);
});

test('legTitleStay: a CITY in the title is not a hotel named after that city', () => {
  const kyotoHotel = stay('k', 'Riverside Hotel Kyoto', 'Kyoto', DAY, '2027-03-12');
  const train = leg('t', 'Tokyo to Kyoto', { type: 'transport', location: 'Tokyo' });
  assert.equal(L.legTitleStay(train, [kyotoHotel, train], 'to'), null, 'the first distinctive word "riverside" is not in the half');
  // a hotel whose distinctive word IS the city ("Kyoto Inn") is still not
  // reached by "Kyoto to ...", because Kyoto is some item's Location
  const inn = stay('i', 'Kyoto Inn', 'Kyoto', '2027-03-08', DAY);
  const out = leg('o', 'Kyoto to Kansai Airport (KIX T1)', { type: 'transport', location: 'Kyoto' });
  assert.equal(L.legTitleStay(out, [inn, out], 'from'), null);
});

test('legTitleStay: only a live stay covering the leg\'s date, and only one, is ever answered', () => {
  const l = leg('l', 'Sakura Lodge to Bayview Grand Hotel Harbourtown');
  assert.equal(L.legTitleStay(l, [OLD, { ...NEW, status: 'cancelled' }, l], 'to'), null, 'cancelled');
  assert.equal(L.legTitleStay(l, [OLD, { ...NEW, startDate: '2027-03-11' }, l], 'to'), null, 'starts tomorrow');
  const twin = stay('s3', 'Bayview Grand Hotel Harbourtown', 'Harbourtown', DAY, '2027-03-12');
  assert.equal(L.legTitleStay(l, [OLD, NEW, twin, l], 'to'), null, 'two candidates: no guess');
  const fly = { ...leg('f', 'Sakura Lodge to Bayview Grand Hotel Harbourtown'), type: 'flight' };
  assert.equal(L.legTitleStay(fly, [OLD, NEW, fly], 'to'), null, 'a flight never lands at a hotel');
  const short = leg('x', 'Hotel to Spa');
  assert.equal(L.legTitleStay(short, [OLD, NEW, short], 'to'), null, 'no word of four letters or more');
});

test('legDestinationStay: an explicit Maps query that names no stay is NOT overridden by the title', () => {
  const l = leg('l', 'Sakura Lodge to Bayview Grand Hotel Harbourtown', { mapsQuery: 'Harbourtown Ferry Pier' });
  assert.equal(L.legDestinationStay(l, [OLD, NEW, l]), null);
});

test('legArrivalIata: the airport a ground leg lands at, terminal or not', () => {
  assert.equal(L.legArrivalIata(leg('a', 'Bayview Grand Hotel to Phuket Airport (HKT)')), 'HKT');
  assert.equal(L.legArrivalIata(leg('b', 'Kyoto to Kansai Airport (KIX T1)', { type: 'transport' })), 'KIX');
  assert.equal(L.legArrivalIata(leg('c', 'Bangkok Airport (BKK) to Sakura Lodge')), '', 'a code on the departure half is not where it lands');
  assert.equal(L.legArrivalIata(leg('d', 'Sakura Lodge to the airport')), '');
  assert.equal(L.legArrivalIata({ ...leg('e', 'Osaka (KIX) to Bangkok (BKK)'), type: 'flight' }), '', 'flights have flightEnds');
});

// ---------- dayRoute's ordered stops (seq): what Google Maps is handed ----------
const pt = (label, lat, lon, extra = {}) => ({ label, lat, lon, key: 'k:' + label, query: label, ...extra });
const HOTEL = pt('Sakura Lodge', 35.6450, 139.7100);
const MUSEUM = pt('Harbour Museum', 35.6300, 139.7400);
const BAR = pt('Lantern Bar', 35.6600, 139.7000);

test('dayRoute seq: every stop in visiting order, located or not, with the way back', () => {
  const r = L.dayRoute(HOTEL, [
    { ...MUSEUM, id: 0 },
    { id: 1, label: 'Unmapped Noodle Bar', query: 'Unmapped Noodle Bar Harbourtown' }, // no coordinates
    { ...BAR, id: 2 },
    { ...HOTEL, id: 'return', implied: true },
  ]);
  assert.deepEqual(r.seq.map(s => [s.id, s.query, s.placed, s.rseg]), [
    ['anchor', 'Sakura Lodge', true, 0],
    [0, 'Harbour Museum', true, 0],
    [1, 'Unmapped Noodle Bar Harbourtown', false, 0],
    [2, 'Lantern Bar', true, 0],
    ['return', 'Sakura Lodge', true, 0],
  ]);
  // the unlocated stop measures nothing, and nothing is measured ACROSS it:
  // museum -> bar would be a leg nobody travels (the noodle bar is between)
  assert.deepEqual(r.legs.map(l => [l.id, l.from, l.to]), [
    [0, 'Sakura Lodge', 'Harbour Museum'], ['return', 'Lantern Bar', 'Sakura Lodge'],
  ]);
});

test('dayRoute seq: a flight splits the Maps route; an airport is a stop on each side', () => {
  const KIX = pt('Osaka (KIX)', 34.4273, 135.2440);
  const BKK = pt('Bangkok (BKK)', 13.6811, 100.7470);
  const BKK_HOTEL = pt('Riverside Bangkok', 13.7387, 100.5600);
  const r = L.dayRoute(pt('Kyoto Inn', 35.006, 135.769), [
    { id: 0, flight: true, dep: KIX, arr: BKK, depLabel: KIX.label, arrLabel: BKK.label },
    { ...BKK_HOTEL, id: 1, checkin: true },
  ]);
  const bySeg = {};
  for (const s of r.seq) (bySeg[s.rseg] = bySeg[s.rseg] || []).push(s.query);
  assert.deepEqual(Object.values(bySeg), [['Kyoto Inn', 'Osaka (KIX)'], ['Bangkok (BKK)', 'Riverside Bangkok']]);
});

test('dayRoute seq: a transfer of unknown mode ends a Maps route; a city-centre point is flagged approximate', () => {
  const ISLAND = pt('Island Pier', 35.4000, 139.9000);
  const TOWN = pt('Harbourtown', 35.6200, 139.7300, { precision: 'city' });
  const r = L.dayRoute(HOTEL, [{ ...TOWN, id: 0 }, { ...ISLAND, id: 1, transfer: true, title: 'Ferry' }]);
  assert.deepEqual(r.seq.map(s => [s.query, s.rseg, s.approx]), [
    ['Sakura Lodge', 0, false], ['Harbourtown', 0, true], ['Island Pier', 1, false],
  ]);
  // a leg touching a city centre at EITHER end is a rough figure
  assert.deepEqual(r.legs.map(l => l.approx), [true, true]);
  const exact = L.dayRoute(HOTEL, [{ ...MUSEUM, id: 0 }]);
  assert.deepEqual(exact.legs.map(l => l.approx), [false]);
});

test('dayRoute: the way in to tonight\'s NEW bed, after a transfer on a day with no flight, is ground travel, not the transfer', () => {
  const OTHER_TOWN = pt('Cliff Town Cafe', 34.9000, 139.1000);
  const NEW_BED = pt('Cliff Lodge', 34.9050, 139.1050);
  const r = L.dayRoute(HOTEL, [
    { ...OTHER_TOWN, id: 0, transfer: true, title: 'Harbourtown to Cliff Town' },
    { ...NEW_BED, id: 'return', implied: true },
  ]);
  assert.deepEqual(r.legs.map(l => [l.id, l.to, !!l.transfer]), [[0, 'Cliff Town Cafe', true], ['return', 'Cliff Lodge', false]]);
  // the same bed the day STARTED at, reached back across the transfer, still is
  const back = L.dayRoute(HOTEL, [{ ...OTHER_TOWN, id: 0, transfer: true, title: 'Day trip' }, { ...HOTEL, id: 'return', implied: true }]);
  assert.equal(back.legs[back.legs.length - 1].transfer !== undefined && !!back.legs[back.legs.length - 1].transfer, true);
});

test('normalizePlaceRecord keeps the verified flag the record was written with', () => {
  const now = Date.UTC(2027, 0, 1);
  const rec = L.normalizePlaceRecord({ id: 'pid', at: now - 1000, verified: true, lat: 35.6, lon: 139.7, city: 'Tokyo' }, { now });
  assert.equal(rec.verified, true);
  assert.equal('verified' in L.normalizePlaceRecord({ id: 'pid', at: now, lat: 35.6, lon: 139.7 }, { now }), false);
});

test('an aged place record loses its coordinates but keeps its ID and the fact that they expired', () => {
  const now = Date.UTC(2027, 0, 20);
  const day = 86400000;
  const aged = { id: 'ChIJagedPlace0001', at: now - 30 * day, lat: 35.6, lon: 139.7, city: 'Tokyo' };
  const rec = L.normalizePlaceRecord(aged, { now });
  assert.deepEqual([rec.id, rec.lat, rec.lon, rec.stale], ['ChIJagedPlace0001', undefined, undefined, true]);
  // read again (the stored form): still expired, still no coordinates
  assert.equal(L.normalizePlaceRecord(rec, { now }).stale, true);
  assert.equal(L.placeCoordsExpired(rec, { now }), true);
  assert.equal(L.placeCoordsExpired(aged, { now }), true, 'a raw record past 29 days');
  // fresh coordinates are never expired, whatever an old flag says
  const fresh = { id: 'ChIJagedPlace0001', at: now - day, lat: 35.6, lon: 139.7, stale: true };
  assert.equal(L.placeCoordsExpired(fresh, { now }), false);
  assert.equal('stale' in L.normalizePlaceRecord(fresh, { now }), false);
  // a record that never had coordinates was never located: not "expired"
  assert.equal(L.placeCoordsExpired({ id: 'ChIJnoCoords00001', at: now }, { now }), false);
  assert.equal(L.placeCoordsExpired(null), false);
});

test('directionsRouteUrl: place IDs ride along; waypoint IDs only when every waypoint has one', () => {
  const ids = { origin: 'ChIJoriginPlace01', destination: 'ChIJdestPlace0001', waypoints: ['ChIJwayPlace00001', 'ChIJwayPlace00002'] };
  const u = new URL(L.directionsRouteUrl('Inn', ['Museum', 'Cafe'], 'Inn', '', ids));
  assert.equal(u.searchParams.get('origin_place_id'), 'ChIJoriginPlace01');
  assert.equal(u.searchParams.get('destination_place_id'), 'ChIJdestPlace0001');
  assert.equal(u.searchParams.get('waypoint_place_ids'), 'ChIJwayPlace00001|ChIJwayPlace00002');
  assert.equal(u.searchParams.get('travelmode'), null, 'no mode the app does not know');
  const partial = new URL(L.directionsRouteUrl('Inn', ['Museum', 'Cafe'], 'Inn', 'walking', { ...ids, waypoints: ['ChIJwayPlace00001', ''] }));
  assert.equal(partial.searchParams.get('waypoint_place_ids'), null, 'IDs pair by position, so a gap sends none');
  assert.equal(partial.searchParams.get('travelmode'), 'walking');
  assert.equal(new URL(L.directionsRouteUrl('Inn', [], 'Cafe', '', { origin: 'not an id' })).searchParams.get('origin_place_id'), null);
});

// EXPLICIT ENDPOINTS (2026-12-09). A `local` or `transport` leg may name its
// hotels by id (`fromStay`, `toStay`, picked in the item form). The id wins
// over the title and the Maps query; an id naming no live stay is ignored and
// the title match below it answers, as it does for every older record.
test('toStay: an explicit stay beats a title that names another hotel', () => {
  const l = leg('l', 'Sakura Lodge to Bayview Grand Hotel Harbourtown', { toStay: 's1' });
  assert.equal(L.legDestinationStay(l, [OLD, NEW, l]), OLD);
  const q = leg('q', 'Ferry to the pier', { toStay: 's2', mapsQuery: 'Harbourtown Ferry Pier' });
  assert.equal(L.legDestinationStay(q, [OLD, NEW, q]), NEW, 'and beats a Maps query too');
});

test('toStay: a stay renamed since is still the leg\'s end, while the title no longer reaches it', () => {
  const renamed = { ...NEW, title: 'Seafront Plaza Harbourtown' };
  const titled = leg('t', 'Sakura Lodge to Bayview Grand Hotel Harbourtown');
  assert.equal(L.legDestinationStay(titled, [OLD, renamed, titled]), null, 'the title names a hotel that is not there any more');
  const linked = { ...titled, toStay: 's2' };
  assert.equal(L.legDestinationStay(linked, [OLD, renamed, linked]), renamed);
});

test('toStay: two hotels with similar names are told apart by id, where the title matches neither', () => {
  const a = stay('h1', 'Crestmoor Harbourtown', 'Harbourtown', DAY, '2027-03-12');
  const b = stay('h2', 'Crestmoor Harbourtown Bay', 'Harbourtown', DAY, '2027-03-12');
  const l = leg('l', 'Station to Crestmoor Harbourtown');
  assert.equal(L.legDestinationStay(l, [a, b, l]), null, 'both hotels contain every word of the half: no guess');
  assert.equal(L.legDestinationStay({ ...l, toStay: 'h2' }, [a, b, l]), b);
  assert.equal(L.legDestinationStay({ ...l, toStay: 'h1' }, [a, b, l]), a);
});

test('toStay: a cancelled or deleted stay falls back to the title; only local and transport read it', () => {
  const l = leg('l', 'Sakura Lodge to Bayview Grand Hotel Harbourtown', { toStay: 's1' });
  assert.equal(L.legDestinationStay(l, [{ ...OLD, status: 'cancelled' }, NEW, l]), NEW, 'cancelled: the title answers');
  assert.equal(L.legDestinationStay(l, [NEW, l]), NEW, 'deleted: the title answers');
  assert.equal(L.legDestinationStay({ ...l, toStay: 'nope' }, [OLD, NEW, l]), NEW, 'an id naming nothing');
  assert.equal(L.legDestinationStay({ ...l, toStay: 'x'.repeat(101) }, [OLD, NEW, l]), NEW, 'an id past 100 characters is not one');
  const train = { ...l, type: 'transport' };
  assert.equal(L.legDestinationStay(train, [OLD, NEW, train]), OLD, 'transport reads it like local');
  const act = { ...l, type: 'activity' };
  assert.equal(L.legDestinationStay(act, [OLD, NEW, act]), null, 'an activity is not a leg');
});

test('fromStay: legOriginStay names the chosen stay, and falls back to the title the same way', () => {
  const l = leg('l', 'Morning transfer', { fromStay: 's1' });
  assert.equal(L.legOriginStay(l, [OLD, NEW, l]), OLD, 'the title names no hotel at all');
  const titled = leg('t', 'Sakura Lodge to Bayview Grand Hotel Harbourtown', { fromStay: 's2' });
  assert.equal(L.legOriginStay(titled, [OLD, NEW, titled]), NEW, 'the id beats the title');
  assert.equal(L.legOriginStay(titled, [OLD, { ...NEW, status: 'cancelled' }, titled]), OLD, 'cancelled: the title answers');
  assert.equal(L.legOriginStay(titled, [OLD, titled]), OLD, 'deleted: the title answers');
  assert.equal(L.legOriginStay(leg('n', 'Morning transfer'), [OLD, NEW]), null, 'no id, no hotel in the title');
});

// What the title match CANNOT do, which is why the explicit fields exist.
test('title fallback limits: an abbreviation does not match, and two similar names give null', () => {
  const ic = stay('ic', 'Grandcrest Harbourtown Shinagawa', 'Harbourtown', DAY, '2027-03-12');
  const abbr = leg('a', 'Sakura Lodge to GC Shinagawa');
  assert.equal(L.legTitleStay(abbr, [OLD, ic, abbr], 'to'), null, '"GC" is not the brand word "grandcrest"');
  assert.equal(L.legDestinationStay(abbr, [OLD, ic, abbr]), null);
  const a = stay('h1', 'Crestmoor Harbourtown', 'Harbourtown', DAY, '2027-03-12');
  const b = stay('h2', 'Crestmoor Harbourtown Bay', 'Harbourtown', DAY, '2027-03-12');
  const l = leg('l', 'Sakura Lodge to Crestmoor Harbourtown');
  assert.equal(L.legTitleStay(l, [OLD, a, b, l], 'to'), null);
});

test('share and assistant projections: a leg\'s stays follow the renumbered ids, and never reach the model', () => {
  const l = leg('l', 'Morning transfer', { fromStay: 's1', toStay: 's2' });
  const gone = leg('g', 'Evening transfer', { toStay: 'deleted-stay' });
  const trip = { id: 't', name: 'T', currency: 'USD', items: [OLD, NEW, l, gone] };
  const slim = L.slimTripForShare(trip);
  assert.equal(slim.items[2].fromStay, 'i1');
  assert.equal(slim.items[2].toStay, 'i2');
  assert.equal('toStay' in slim.items[3], false, 'a dangling id is not shared');
  const ai = L.slimTripForAssistant(trip);
  assert.equal('fromStay' in ai.items[2] || 'toStay' in ai.items[2], false);
});

test('agenda import: an AI agenda cannot set a leg\'s stays; a trusted restore keeps them', () => {
  const entry = { type: 'local', title: 'Morning transfer', startDate: DAY, fromStay: 's1', toStay: 's2' };
  const ai = L.validateAgendaItem(entry, 'USD');
  assert.equal(ai.ok, true);
  assert.equal('fromStay' in ai.raw || 'toStay' in ai.raw, false);
  assert.equal(ai.adjusted.filter(t => /fromStay|toStay/.test(t)).length, 2, 'each is listed as changed');
  assert.deepEqual(ai.ignored, []);
  const own = L.validateAgendaItem(entry, 'USD', { trusted: true });
  assert.equal(own.raw.fromStay, 's1');
  assert.equal(own.raw.toStay, 's2');
  const junk = L.validateAgendaItem({ ...entry, toStay: 42 }, 'USD', { trusted: true });
  assert.equal('toStay' in junk.raw, false, 'not a string: dropped');
});

test('remapLegStayRefs: a copy with fresh ids keeps its legs on its own stays', () => {
  const items = [{ id: 'n1', type: 'stay' }, { id: 'n2', type: 'local', toStay: 'old1', fromStay: 'elsewhere' }];
  const ids = new Map([['old1', 'n1']]);
  L.remapLegStayRefs(items, ids, false);
  assert.equal(items[1].toStay, 'n1');
  assert.equal('fromStay' in items[1], false, 'an id the copy does not hold is dropped');
  const kept = [{ id: 'n2', type: 'local', toStay: 'existing' }];
  L.remapLegStayRefs(kept, ids, true);
  assert.equal(kept[0].toStay, 'existing', 'keepUnknown keeps it');
});
