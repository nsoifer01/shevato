// WHAT IS A STOP ON A ROUTE (owner report, 2026-12-08: "Gym: Railay Bay
// Resort & Spa not located" in a day footer, about a NOTE of gym
// recommendations). The browser half is e2e/route-stops.mjs; this pins the
// rule itself and the route surfaces that live outside the Days view.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bootApp, makeStorage, LS_KEY } from './app-harness.mjs';

const require = createRequire(import.meta.url);
const L = require('../js/trip-logic.js');

// The oracle, written from the rule rather than read from the code: a route
// stop is somewhere the traveller actually goes or arrives. Every status that
// is still a plan (booked, to book, decide later) is one; a cancelled plan is
// not. A note is reference material and never is.
const TYPES = ['flight', 'transport', 'local', 'activity', 'stay', 'note'];
const STATUSES = ['booked', 'to-book', 'decide', 'cancelled'];
const expectedStop = (type, status) => type !== 'note' && status !== 'cancelled';

test('isRouteStop: every stored type under every status', () => {
  assert.equal(typeof L.isRouteStop, 'function');
  for (const type of TYPES) {
    for (const status of STATUSES) {
      assert.equal(L.isRouteStop({ type, status, location: 'Railay' }), expectedStop(type, status), `${type} / ${status}`);
    }
  }
});

test('isRouteStop: an unknown type or no item is never a stop', () => {
  assert.equal(L.isRouteStop({ type: 'food', status: 'booked' }), false);
  assert.equal(L.isRouteStop(null), false);
  assert.equal(L.isRouteStop(undefined), false);
});

test('the six stored types are exactly the ones the rule decides about', () => {
  // A seventh type added to the app must be classified here on purpose.
  assert.deepEqual([...L.AGENDA_TYPES].sort(), [...TYPES].sort());
});

const DAY = '2027-01-12';
const act = (over) => ({ id: over.title, type: 'activity', status: 'to-book', startDate: DAY, endDate: '', startTime: '', endTime: '', location: 'Kyoto', ...over });

test('assistant origin: a timed note is not where the traveller is standing', () => {
  const items = [
    act({ title: 'Nishiki Market', startTime: '10:00', mapsQuery: 'Nishiki Market Kyoto' }),
    act({ type: 'note', title: 'Gym options', startTime: '12:00', location: 'Kyoto' }),
  ];
  const o = L.proposalOrigin(items, DAY, '14:00', () => true);
  assert.equal(o && o.item && o.item.title, 'Nishiki Market');
});

test('assistant origin: a cancelled plan is not either, and an activity still is', () => {
  const items = [
    act({ title: 'Nishiki Market', startTime: '10:00', mapsQuery: 'Nishiki Market Kyoto' }),
    act({ title: 'Old plan', startTime: '12:00', status: 'cancelled', mapsQuery: 'Old plan Kyoto' }),
    act({ title: 'Kiyomizu-dera', startTime: '13:00', mapsQuery: 'Kiyomizu-dera Kyoto' }),
  ];
  assert.equal(L.proposalOrigin(items, DAY, '14:00', () => true).item.title, 'Kiyomizu-dera');
});

const flight = { id: 'f', type: 'flight', status: 'booked', title: 'Tokyo (HND) to Osaka (KIX)', startDate: DAY, endDate: DAY, startTime: '13:00', endTime: '14:15', location: '' };

test('arrival anchor: a timed note before landing does not cancel the arrival', () => {
  const items = [flight, act({ type: 'note', title: 'Packing list', startTime: '08:00', location: 'Tokyo' })];
  const arr = L.dayArrival(items, DAY);
  assert.equal(arr && arr.iata, 'KIX');
});

test('arrival anchor: a real stop before landing still means the day did not start at the airport', () => {
  const items = [flight, act({ title: 'Tsukiji breakfast', startTime: '08:00', location: 'Tokyo', mapsQuery: 'Tsukiji Outer Market Tokyo' })];
  assert.equal(L.dayArrival(items, DAY), null);
});

// The agenda import's distance check, in the real app.js. An unlocated ACTIVITY
// is a stop nobody could measure and must still be counted; a note is not a
// stop and has no travel time to check at all.
const EXPORT = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/japan-thailand-2027.json', import.meta.url)), 'utf8'));
function seeded() {
  const trip = structuredClone(EXPORT.trip);
  return makeStorage({
    [LS_KEY]: { version: 1, activeTripId: trip.id, trips: [trip] },
    'trip-planner:assist:tier': 'copy',
  });
}
async function preview(app, text) {
  app.$('#assistPasteBox').value = text;
  await Promise.all(app.$('#assistTierBody').dispatch('input', { target: app.$('#assistPasteBox') }));
  app.runTimers();
  await app.settle();
  return String(app.$('#assistPasteSummary').innerHTML);
}
const one = (it) => JSON.stringify([{ startDate: '2027-02-01', location: 'Phuket', ...it }]);

test('agenda import: a note is not counted as an item whose distance went unchecked', async () => {
  const app = bootApp({ storage: seeded() });
  const html = await preview(app, one({ type: 'note', title: 'Gym: Sugar Marina' }));
  assert.match(html, /1 item/);
  assert.doesNotMatch(html, /travel time and distance for/);
  assert.deepEqual(app.errors, []);
});

test('agenda import: an activity with no exact location is still counted as unchecked', async () => {
  const app = bootApp({ storage: seeded() });
  const html = await preview(app, one({ type: 'activity', title: 'Kata Viewpoint', startTime: '09:00' }));
  assert.match(html, /travel time and distance for 1 item\b/);
  assert.deepEqual(app.errors, []);
});

// ---------- where a day's route starts and ends (owner report, 2026-12-08) ----------
// "Ebisuholic Hotel -> Usagi Ramen" never came back to the hotel. The day ends
// at tonight's bed (dayEndStay) and the next day starts at the same one
// (dayAnchor). Expected values are written from the owner's rules, not read
// from the engine.
const stay = (id, title, location, startDate, endDate, extra = {}) =>
  ({ id, type: 'stay', title, location, startDate, endDate, status: 'booked', ...extra });
const A = stay('A', 'Hotel Alpha', 'Tokyo', '2027-03-01', '2027-03-04');
const B = stay('B', 'Hotel Beta', 'Kyoto', '2027-03-04', '2027-03-06');

test('dayEndStay: a quiet day inside one stay ends where it starts', () => {
  assert.equal(L.dayEndStay([A, B], '2027-03-02').id, 'A');
  assert.equal(L.dayAnchor([A, B], '2027-03-02').item.id, 'A');
});

test('dayEndStay: a hotel-change day starts at the old hotel and ends at the new one', () => {
  const items = [A, B, { id: 't', type: 'transport', title: 'Tokyo to Kyoto', startDate: '2027-03-04', startTime: '10:00', endTime: '12:15', status: 'to-book' }];
  assert.equal(L.dayAnchor(items, '2027-03-04').item.id, 'A', 'woke up at Alpha, even with a timed transfer that lands in Kyoto');
  assert.equal(L.dayEndStay(items, '2027-03-04').id, 'B', 'sleeps at Beta');
});

test('dayEndStay: several check-ins on one day end at the last one in card order, and the next day starts there', () => {
  const R = stay('R', 'Harbour Inn', 'Kyoto', '2027-03-04', '2027-03-05', { createdAt: '2027-01-01T00:00:01Z' });
  const S = stay('S', 'Cliff Lodge', 'Kyoto', '2027-03-04', '2027-03-06', { createdAt: '2027-01-01T00:00:02Z' });
  assert.equal(L.dayEndStay([A, S, R], '2027-03-04').id, 'S', 'stored order does not matter');
  assert.equal(L.dayAnchor([A, S, R], '2027-03-05').item.id, 'S', 'the morning after starts where the night was spent');
  const later = { ...R, createdAt: '2027-01-01T00:00:03Z' };
  assert.equal(L.dayEndStay([A, S, later], '2027-03-04').id, 'R', 'swap the order, swap the answer');
  // a day-use room that covers no night is never the endpoint
  const dayUse = stay('U', 'Day Room', 'Kyoto', '2027-03-04', '2027-03-04', { createdAt: '2027-01-01T00:00:09Z' });
  assert.equal(L.dayEndStay([A, B, dayUse], '2027-03-04').id, 'B');
});

test('dayEndStay: no bed tonight means no return, and nothing is invented', () => {
  const flightHome = { id: 'f', type: 'flight', title: 'Phuket (HKT) to Shreveport (SHV)', startDate: '2027-03-06', startTime: '22:55', endDate: '2027-03-07', endTime: '11:35', status: 'booked' };
  assert.equal(L.dayEndStay([A, B, flightHome], '2027-03-06'), null, 'check-out day, flight home');
  // an overnight leg leaves today: the night is spent in transit even if a stay still nominally covers it
  const nightTrain = { id: 'n', type: 'transport', title: 'Tokyo to Sapporo', startDate: '2027-03-02', startTime: '21:00', endDate: '2027-03-03', endTime: '07:00', status: 'to-book' };
  assert.equal(L.dayEndStay([A, nightTrain], '2027-03-02'), null);
  // ...but a CANCELLED night train changes nothing
  assert.equal(L.dayEndStay([A, { ...nightTrain, status: 'cancelled' }], '2027-03-02').id, 'A');
  // a cancelled stay is no bed, and neither is a stay with no place at all
  assert.equal(L.dayEndStay([{ ...A, status: 'cancelled' }], '2027-03-02'), null);
  assert.equal(L.dayEndStay([{ ...A, location: '' }], '2027-03-02'), null);
});

test('dayAnchor: no bed last night still opens at the arrival', () => {
  const arrive = { id: 'f', type: 'flight', title: 'Shreveport (SHV) to Tokyo (HND)', startDate: '2027-02-28', startTime: '06:00', endDate: '2027-03-01', endTime: '17:45', status: 'booked' };
  const a = L.dayAnchor([arrive, A], '2027-03-01');
  assert.equal(a.source, 'arrival');
  assert.equal(a.iata, 'HND');
});

test('dayEndStay: a reference note plays no part in where a day starts or ends', () => {
  const note = { id: 'g', type: 'note', title: 'Gym: Hotel Beta', location: 'Osaka', startDate: '2027-03-04', startTime: '23:00', status: 'to-book' };
  assert.equal(L.dayEndStay([A, B, note], '2027-03-04').id, 'B');
  assert.equal(L.dayAnchor([A, B, note], '2027-03-05').item.id, 'B');
});

// ---------- flight days: a flight is a break between two ground segments ----------
// Points are written here by hand; every expected distance is a haversine
// computed in this file.
const hav = (a, b) => {
  const r = d => d * Math.PI / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
};
const pt = (label, lat, lon) => ({ label, lat, lon, key: 'k:' + label, query: label });
const KYOTO_HOTEL = pt('Cross Hotel Kyoto', 35.0060, 135.7690);
const TEMPLE = pt('Kiyomizu-dera', 34.9949, 135.7850);
const KIX = pt('Osaka (KIX)', 34.4273, 135.2440);
const BKK = pt('Bangkok (BKK)', 13.6811, 100.7470);
const BKK_HOTEL = pt('Sotetsu Grand Fresa Bangkok', 13.7387, 100.5600);
const fl = (id, dep, arr, extra = {}) => ({ id, flight: true, dep, arr, depLabel: dep ? dep.label : 'Somewhere', arrLabel: arr ? arr.label : 'Elsewhere', ...extra });
const legPairs = r => r.legs.map(l => [l.from, l.to, l.seg]);
const close = (a, b) => Math.abs(a - b) < 1e-6;

test('dayAnchor / routeAnchor: a flight day starts at the hotel the traveller slept in', () => {
  const C = stay('C', 'Sotetsu Grand Fresa Bangkok', 'Bangkok', '2027-03-06', '2027-03-09');
  const fly = { id: 'f', type: 'flight', title: 'Osaka (KIX) to Bangkok (BKK)', startDate: '2027-03-06', startTime: '11:00', endTime: '15:30', status: 'booked' };
  assert.equal(L.dayAnchor([A, B, C, fly], '2027-03-06').item.id, 'B', 'woke up at Beta');
  assert.equal(L.routeAnchor([A, B, C, fly], '2027-03-06').item.id, 'B');
  assert.equal(L.dayEndStay([A, B, C, fly], '2027-03-06').id, 'C');
  // a ground transfer on a hotel-change day starts at the old hotel too
  const ferry = { id: 'x', type: 'transport', title: 'Railay Beach to Ko Phi Phi', startDate: '2027-03-04', startTime: '09:15', endTime: '11:30', status: 'to-book' };
  assert.equal(L.dayAnchor([A, B, ferry], '2027-03-04').item.id, 'A');
});

test('routeAnchor: with no bed last night, a flight that leaves AND lands today is not the route anchor', () => {
  const fly = { id: 'f', type: 'flight', title: 'Tokyo (HND) to Bangkok (BKK)', startDate: '2027-03-06', startTime: '09:00', endTime: '13:30', status: 'booked' };
  assert.equal(L.dayAnchor([fly], '2027-03-06').source, 'arrival', 'the assistant keeps its answer');
  assert.equal(L.routeAnchor([fly], '2027-03-06'), null, 'the route reaches HND through the flight row instead');
  // a night flight that landed this morning is still where the day opens
  const night = { ...fly, startDate: '2027-03-05', startTime: '22:00', endDate: '2027-03-06', endTime: '06:00' };
  assert.equal(L.routeAnchor([night], '2027-03-06').iata, 'BKK');
});

test('routeAnchor: a train that lands after a same-day flight does not anchor the route either (review)', () => {
  const fly = { id: 'f', type: 'flight', title: 'Tokyo (HND) to Sapporo (CTS)', startDate: '2027-03-06', startTime: '09:00', endTime: '10:30', status: 'booked' };
  const train = { id: 't', type: 'transport', title: 'Sapporo to Otaru', startDate: '2027-03-06', startTime: '18:00', endTime: '18:45', status: 'booked' };
  assert.equal(L.dayAnchor([fly, train], '2027-03-06').item.id, 't', 'dayArrival picks the last landing');
  assert.equal(L.routeAnchor([fly, train], '2027-03-06'), null);
  assert.equal(L.routeAnchor([train], '2027-03-06').item.id, 't', 'no flight: the train still opens the day');
});

test('proposalOrigin: on a day a flight lands, a suggestion is measured from where it lands, not from the hotel left that morning', () => {
  const C = stay('C', 'Sotetsu Grand Fresa Bangkok', 'Bangkok', '2027-03-06', '2027-03-09');
  const fly = { id: 'f', type: 'flight', title: 'Osaka (KIX) to Bangkok (BKK)', startDate: '2027-03-06', startTime: '11:00', endTime: '15:30', status: 'booked' };
  const items = [A, B, C, fly];
  assert.equal(L.proposalOrigin(items, '2027-03-06', '').source, 'arrival');
  assert.equal(L.proposalOrigin(items, '2027-03-06', '').iata, 'BKK');
  assert.equal(L.proposalOrigin(items, '2027-03-06', '13:00').iata, 'BKK');
  assert.equal(L.proposalOrigin(items, '2027-03-06', '16:00').item.id, 'C', 'landed and checked in');
  // a transfer day by ferry keeps the old hotel
  const ferry = { id: 'x', type: 'transport', title: 'Railay Beach to Ko Phi Phi', startDate: '2027-03-04', startTime: '09:15', endTime: '11:30', status: 'to-book' };
  assert.equal(L.proposalOrigin([A, B, ferry], '2027-03-04', '').item.id, 'A');
});

test('flightEnds reads the two airports from the title, and nothing from a title with no codes', () => {
  assert.deepEqual(L.flightEnds({ title: 'Osaka (KIX) to Bangkok (BKK)' }),
    { dep: { label: 'Osaka (KIX)', iata: 'KIX' }, arr: { label: 'Bangkok (BKK)', iata: 'BKK' } });
  assert.deepEqual(L.flightEnds({ title: 'Flight to Lisbon' }),
    { dep: { label: 'Flight', iata: '' }, arr: { label: 'Lisbon', iata: '' } });
  assert.equal(L.flightEnds({ title: 'Red-eye' }), null);
});

test('dayRoute: hotel, temple, flight, hotel: ground to the airport, a break, ground from the airport', () => {
  const r = L.dayRoute(KYOTO_HOTEL, [
    { ...TEMPLE, id: 0 },
    fl(1, KIX, BKK),
    { ...BKK_HOTEL, id: 2, checkin: true },
    { ...BKK_HOTEL, id: 'return', implied: true },
  ]);
  assert.deepEqual(legPairs(r), [
    ['Cross Hotel Kyoto', 'Kiyomizu-dera', 0],
    ['Kiyomizu-dera', 'Osaka (KIX)', 0],
    ['Bangkok (BKK)', 'Sotetsu Grand Fresa Bangkok', 1],
  ]);
  assert.ok(close(r.legs[1].km, hav(TEMPLE, KIX)) && r.legs[1].toAirport === true);
  assert.ok(close(r.legs[2].km, hav(BKK, BKK_HOTEL)));
  assert.ok(!r.legs.some(l => (l.from === 'Osaka (KIX)' && l.to === 'Bangkok (BKK)')), 'never a ground leg between two airports a flight connects');
  const kinds = r.path.map(e => e.kind === 'flight' ? 'FLIGHT' : e.point.label);
  assert.deepEqual(kinds, ['Cross Hotel Kyoto', 'Kiyomizu-dera', 'Osaka (KIX)', 'FLIGHT', 'Bangkok (BKK)', 'Sotetsu Grand Fresa Bangkok', 'Sotetsu Grand Fresa Bangkok']);
  // the way back adds nothing: the check-in already ended the day at that hotel
  assert.equal(r.path[r.path.length - 1].leg, null);
});

test('dayRoute: an airport nobody can place ends or starts a segment, and nothing is invented', () => {
  const noDep = L.dayRoute(KYOTO_HOTEL, [{ ...TEMPLE, id: 0 }, fl(1, null, BKK), { ...BKK_HOTEL, id: 2 }]);
  assert.deepEqual(legPairs(noDep), [['Cross Hotel Kyoto', 'Kiyomizu-dera', 0], ['Bangkok (BKK)', 'Sotetsu Grand Fresa Bangkok', 1]]);
  const noArr = L.dayRoute(KYOTO_HOTEL, [{ ...TEMPLE, id: 0 }, fl(1, KIX, null), { ...BKK_HOTEL, id: 2 }, { ...pt('Wat Pho', 13.7465, 100.4927), id: 3 }]);
  assert.deepEqual(legPairs(noArr), [
    ['Cross Hotel Kyoto', 'Kiyomizu-dera', 0], ['Kiyomizu-dera', 'Osaka (KIX)', 0],
    ['Sotetsu Grand Fresa Bangkok', 'Wat Pho', 1],
  ], 'the hotel after an unplaced arrival gets no leg into it');
});

test('dayRoute: an overnight flight ends the day at its departure airport, with no way back', () => {
  const PHUKET_HOTEL = pt('Sugar Marina', 7.8200, 98.2990);
  const HKT = pt('Phuket (HKT)', 8.1133, 98.3174);
  const SHV = pt('Shreveport (SHV)', 32.4447, -93.8267);
  const r = L.dayRoute(PHUKET_HOTEL, [fl(0, HKT, SHV, { lands: '2027-02-06' })]);
  assert.deepEqual(legPairs(r), [['Sugar Marina', 'Phuket (HKT)', 0]]);
  assert.ok(close(r.legs[0].km, hav(PHUKET_HOTEL, HKT)));
  assert.equal(r.path.filter(e => e.kind === 'pin' && e.point.label === 'Shreveport (SHV)').length, 0, 'the arrival belongs to tomorrow');
  assert.equal(r.path[r.path.length - 1].kind, 'flight');
});

test('dayRoute: connecting flights, through one airport or two', () => {
  const DOH = pt('Doha (DOH)', 25.2731, 51.6081);
  const LHR = pt('London (LHR)', 51.4700, -0.4543);
  const LGW = pt('London (LGW)', 51.1537, -0.1821);
  const LIS = pt('Lisbon (LIS)', 38.7742, -9.1342);
  const same = L.dayRoute(BKK_HOTEL, [fl(0, BKK, DOH), fl(1, DOH, LHR)]);
  assert.deepEqual(legPairs(same), [['Sotetsu Grand Fresa Bangkok', 'Bangkok (BKK)', 0]], 'a same-airport connection adds no ground leg');
  const across = L.dayRoute(BKK_HOTEL, [fl(0, BKK, LHR), fl(1, LGW, LIS)]);
  assert.deepEqual(legPairs(across), [['Sotetsu Grand Fresa Bangkok', 'Bangkok (BKK)', 0], ['London (LHR)', 'London (LGW)', 1]],
    'Heathrow to Gatwick is real ground travel, counted in its own segment');
  assert.ok(close(across.legs[1].km, hav(LHR, LGW)));
});

test('dayRoute: a check-in that sorts before the flight is taken after it', () => {
  // 15:00 is an ASSUMED check-in time; a 16:00 flight into Bangkok must not
  // make the Bangkok hotel a ground leg from Kyoto
  const r = L.dayRoute(KYOTO_HOTEL, [{ ...BKK_HOTEL, id: 0, checkin: true }, fl(1, KIX, BKK), { ...BKK_HOTEL, id: 'return', implied: true }]);
  assert.deepEqual(legPairs(r), [['Cross Hotel Kyoto', 'Osaka (KIX)', 0], ['Bangkok (BKK)', 'Sotetsu Grand Fresa Bangkok', 1]]);
});

test('dayRoute: a check-in between two same-day flights stays between them (review)', () => {
  const HND = pt('Tokyo (HND)', 35.5497, 139.7870);
  const GMP = pt('Seoul (GMP)', 37.5583, 126.7910);
  const SEOUL_HOTEL = pt('Seoul Hotel', 37.5665, 126.9780);
  const ICN = pt('Seoul (ICN)', 37.4691, 126.4510);
  const r = L.dayRoute(pt('Tokyo Hotel', 35.6580, 139.7016), [
    fl(0, HND, GMP, { depTime: '08:00', arrTime: '10:30' }),
    { ...SEOUL_HOTEL, id: 1, checkin: true },
    fl(2, ICN, KIX, { depTime: '18:00', arrTime: '20:00' }),
    { ...SEOUL_HOTEL, id: 'return', implied: true },
  ]);
  assert.deepEqual(legPairs(r), [
    ['Tokyo Hotel', 'Tokyo (HND)', 0], ['Seoul (GMP)', 'Seoul Hotel', 1], ['Seoul Hotel', 'Seoul (ICN)', 1],
  ], 'no Osaka-to-Seoul ground leg, and no way back across the second flight');
  // the other way round: a Taipei check-in sorted (at its assumed 15:00)
  // between a morning and a 16:00 flight belongs after the second one
  const TPE = pt('Taipei (TPE)', 25.0777, 121.2330);
  const TPH = pt('Taipei Hotel', 25.0330, 121.5654);
  const r2 = L.dayRoute(pt('Tokyo Hotel', 35.6580, 139.7016), [
    fl(0, HND, GMP, { depTime: '08:00', arrTime: '10:30' }),
    { ...TPH, id: 1, checkin: true },
    fl(2, ICN, TPE, { depTime: '16:00', arrTime: '18:00' }),
    { ...TPH, id: 'return', implied: true },
  ]);
  assert.deepEqual(legPairs(r2), [['Tokyo Hotel', 'Tokyo (HND)', 0], ['Seoul (GMP)', 'Seoul (ICN)', 1], ['Taipei (TPE)', 'Taipei Hotel', 2]]);
});

test('dayRoute: a departure-side check-in before a flight stays before it (review)', () => {
  const DAYUSE = pt('Kyoto Day Room', 35.0000, 135.7600);
  const r = L.dayRoute(KYOTO_HOTEL, [{ ...DAYUSE, id: 0, checkin: true }, fl(1, KIX, BKK, { depTime: '16:00', arrTime: '20:30' })]);
  assert.deepEqual(legPairs(r).map(l => l.slice(0, 2)), [['Cross Hotel Kyoto', 'Kyoto Day Room'], ['Kyoto Day Room', 'Osaka (KIX)']], 'no Bangkok-to-Kyoto leg');
});

test('dayRoute: with no arrival airport known, a check-in still never pulls a ground leg across the flight (review)', () => {
  // an unknown arrival code, or a card painted before the airports table loads
  const r = L.dayRoute(KYOTO_HOTEL, [
    { ...TEMPLE, id: 0 },
    { ...BKK_HOTEL, id: 1, checkin: true },
    fl(2, KIX, null, { depTime: '16:00', arrTime: '20:30' }),
    { ...BKK_HOTEL, id: 'return', implied: true },
  ]);
  assert.deepEqual(legPairs(r), [['Cross Hotel Kyoto', 'Kiyomizu-dera', 0], ['Kiyomizu-dera', 'Osaka (KIX)', 0]]);
  const none = L.dayRoute(KYOTO_HOTEL, [{ ...TEMPLE, id: 0 }, { ...BKK_HOTEL, id: 1, checkin: true }, fl(2, null, null), { ...BKK_HOTEL, id: 'return', implied: true }]);
  assert.deepEqual(legPairs(none), [['Cross Hotel Kyoto', 'Kiyomizu-dera', 0]]);
  // a known earlier arrival must not win over a LATER flight whose arrival is unknown
  const HND = pt('Tokyo (HND)', 35.5497, 139.7870);
  const GMP = pt('Seoul (GMP)', 37.5583, 126.7910);
  const JEJU = pt('Jeju Hotel', 33.4996, 126.5312);
  const two = L.dayRoute(pt('Tokyo Hotel', 35.6580, 139.7016), [
    fl(0, HND, GMP, { depTime: '08:00', arrTime: '10:30' }),
    { ...JEJU, id: 1, checkin: true },
    fl(2, GMP, null, { depTime: '18:00', arrTime: '19:10' }),
    { ...JEJU, id: 'return', implied: true },
  ]);
  assert.deepEqual(legPairs(two), [['Tokyo Hotel', 'Tokyo (HND)', 0]], 'no Seoul-to-Jeju ground leg out and back');
});

// airports carry the city the airports table names, which is what a same-day
// round trip by air is judged by (never distance)
const ap = (label, lat, lon, city) => ({ ...pt(label, lat, lon), city });

test('dayRoute: no way back across a flight to a bed the day flew away from; said instead (review)', () => {
  // a Kyoto stay still covering tonight, no Bangkok check-in: the booking
  // contradicts the flight, so no way back is drawn and the bed is named
  const KIXc = ap('Osaka (KIX)', 34.4273, 135.2440, 'Osaka');
  const BKKc = ap('Bangkok (BKK)', 13.6811, 100.7470, 'Bangkok');
  const r = L.dayRoute(KYOTO_HOTEL, [fl(0, KIXc, BKKc, { depTime: '11:00', arrTime: '15:30' }), { ...KYOTO_HOTEL, id: 'return', implied: true }]);
  assert.deepEqual(legPairs(r), [['Cross Hotel Kyoto', 'Osaka (KIX)', 0]]);
  assert.equal(r.returnBlocked, 'Cross Hotel Kyoto');
  // a short hop changes nothing: road distance does not make a way back (the
  // 150 km exception is gone)
  const PHUKET_HOTEL = pt('Phuket Hotel', 7.8200, 98.2990);
  const HKT = ap('Phuket (HKT)', 8.1133, 98.3174, 'Phuket');
  const KBV = ap('Krabi (KBV)', 8.0992, 98.9862, 'Krabi');
  const hop = L.dayRoute(PHUKET_HOTEL, [fl(0, HKT, KBV, { depTime: '10:00', arrTime: '10:45' }), { ...PHUKET_HOTEL, id: 'return', implied: true }]);
  assert.deepEqual(legPairs(hop), [['Phuket Hotel', 'Phuket (HKT)', 0]]);
  assert.equal(hop.returnBlocked, 'Phuket Hotel');
  // an unknown arrival airport: nothing to contradict, nothing said
  const unknown = L.dayRoute(KYOTO_HOTEL, [fl(0, KIXc, null), { ...KYOTO_HOTEL, id: 'return', implied: true }]);
  assert.equal(unknown.returnBlocked, '');
});

test('dayRoute: a same-day round trip by air still comes home, judged by the airports\' city (review)', () => {
  const HND = ap('Tokyo (HND)', 35.5497, 139.7870, 'Tokyo');
  const ITM = ap('Osaka (ITM)', 34.7855, 135.4382, 'Osaka');
  const TOKYO_HOTEL = pt('Tokyo Hotel', 35.6580, 139.7016);
  const rt = L.dayRoute(TOKYO_HOTEL, [fl(0, HND, ITM, { depTime: '07:00', arrTime: '08:15' }), fl(1, ITM, HND, { depTime: '19:00', arrTime: '20:15' }), { ...TOKYO_HOTEL, id: 'return', implied: true }]);
  assert.deepEqual(legPairs(rt), [['Tokyo Hotel', 'Tokyo (HND)', 0], ['Tokyo (HND)', 'Tokyo Hotel', 2]]);
  assert.equal(rt.returnBlocked, '');
  // out from Gimpo, back into Incheon: the airports table names both Seoul
  const GMP = ap('Seoul (GMP)', 37.5583, 126.7910, 'Seoul');
  const ICN = ap('Seoul (ICN)', 37.4691, 126.4510, 'Seoul');
  const CJU = ap('Jeju (CJU)', 33.5113, 126.4930, 'Jeju');
  const SEOUL_HOTEL = pt('Seoul Hotel', 37.5600, 126.8200);
  const two = L.dayRoute(SEOUL_HOTEL, [fl(0, GMP, CJU, { depTime: '07:00', arrTime: '08:10' }), fl(1, CJU, ICN, { depTime: '19:00', arrTime: '20:10' }),
    { ...SEOUL_HOTEL, id: 'return', implied: true }]);
  assert.deepEqual(legPairs(two).slice(-1), [['Seoul (ICN)', 'Seoul Hotel', 2]]);
  // a round trip needs the bed to be where the day STARTED
  const OTHER = pt('Other Tokyo Hotel', 35.6900, 139.7000);
  const elsewhere = L.dayRoute(TOKYO_HOTEL, [fl(0, HND, ITM, { depTime: '07:00', arrTime: '08:15' }), fl(1, ITM, HND, { depTime: '19:00', arrTime: '20:15' }), { ...OTHER, id: 'return', implied: true }]);
  assert.equal(elsewhere.legs.some(l => l.to === 'Other Tokyo Hotel'), false);
  assert.equal(elsewhere.returnBlocked, 'Other Tokyo Hotel');
});

test('dayRoute: two airports of one city per the airports table (a shared metro code, a city inside another) still come home (review)', () => {
  const HND = { ...ap('Tokyo (HND)', 35.5497, 139.7870, 'Tokyo'), alt: 'TYO' };
  const NRT = { ...ap('Tokyo (NRT)', 35.7686, 140.3887, 'Narita'), alt: 'TYO Tokyo New' };
  const ITM = { ...ap('Osaka (ITM)', 34.7855, 135.4382, 'Osaka'), alt: 'OSA' };
  const TOKYO_HOTEL = pt('Tokyo Hotel', 35.6580, 139.7016);
  const r = L.dayRoute(TOKYO_HOTEL, [fl(0, HND, ITM, { depTime: '07:00', arrTime: '08:15' }), fl(1, ITM, NRT, { depTime: '19:00', arrTime: '20:15' }), { ...TOKYO_HOTEL, id: 'return', implied: true }]);
  assert.deepEqual(legPairs(r).slice(-1), [['Tokyo (NRT)', 'Tokyo Hotel', 2]]);
  assert.equal(r.returnBlocked, '');
  const SAW = ap('Istanbul (SAW)', 40.8986, 29.3092, 'Pendik, Istanbul');
  const IST = ap('Istanbul (IST)', 41.2749, 28.7321, 'Istanbul');
  const ESB = ap('Ankara (ESB)', 40.1281, 32.9951, 'Ankara');
  const IST_HOTEL = pt('Istanbul Hotel', 41.0369, 28.9850);
  const r2 = L.dayRoute(IST_HOTEL, [fl(0, SAW, ESB, { depTime: '07:00', arrTime: '08:15' }), fl(1, ESB, IST, { depTime: '19:00', arrTime: '20:15' }), { ...IST_HOTEL, id: 'return', implied: true }]);
  assert.deepEqual(legPairs(r2).slice(-1), [['Istanbul (IST)', 'Istanbul Hotel', 2]]);
});

test('dayRoute: a way back that crosses a transfer is a transfer, with or without a flight that day (review)', () => {
  // no flight: a ferry out and the way home to the same hotel
  const BKK_PIER = pt('Samet Pier', 12.5660, 101.4500);
  const BEACH = pt('Beach', 12.5550, 101.4560);
  const r = L.dayRoute(BKK_HOTEL, [{ ...BKK_PIER, id: 0, transfer: true, title: 'Ferry' }, { ...BEACH, id: 1 }, { ...BKK_HOTEL, id: 'return', implied: true }]);
  assert.deepEqual(r.legs.map(l => [l.id, !!l.transfer]), [[0, true], [1, false], ['return', true]]);
  // after a flight: the hotel was reached after landing, then a train out:
  // no contradiction, and the way back is a transfer
  const KIXc = ap('Osaka (KIX)', 34.4273, 135.2440, 'Osaka');
  const BKKc = ap('Bangkok (BKK)', 13.6811, 100.7470, 'Bangkok');
  const AYU = pt('Ayutthaya', 14.3532, 100.5689);
  const r2 = L.dayRoute(KYOTO_HOTEL, [fl(0, KIXc, BKKc, { depTime: '09:00', arrTime: '13:00' }), { ...BKK_HOTEL, id: 1, checkin: true },
    { ...AYU, id: 2, transfer: true, title: 'Train' }, { ...BKK_HOTEL, id: 'return', implied: true }]);
  assert.equal(r2.returnBlocked, '');
  assert.deepEqual(r2.legs.slice(-1).map(l => [l.id, l.to, !!l.transfer]), [['return', 'Sotetsu Grand Fresa Bangkok', true]]);
  // a transfer with no point right before the way back: the leg keeps the
  // way back's id, so the strip still knows it
  const r3 = L.dayRoute(BKK_HOTEL, [{ ...AYU, id: 0 }, { id: 1, transfer: true, title: 'Bus' }, { ...BKK_HOTEL, id: 'return', implied: true }]);
  assert.deepEqual(r3.legs.map(l => [l.id, !!l.transfer]), [[0, false], ['return', true]]);
});

test('dayRoute: after landing, the way back to a hotel reached since landing is kept, known airport or not', () => {
  const DINNER = pt('Dinner', 13.7240, 100.5170);
  const unk = L.dayRoute(KYOTO_HOTEL, [fl(0, KIX, null, { depTime: '11:00', arrTime: '15:30' }), { ...BKK_HOTEL, id: 1, checkin: true },
    { ...DINNER, id: 2 }, { ...BKK_HOTEL, id: 'return', implied: true }]);
  assert.deepEqual(legPairs(unk), [['Cross Hotel Kyoto', 'Osaka (KIX)', 0], ['Sotetsu Grand Fresa Bangkok', 'Dinner', 1], ['Dinner', 'Sotetsu Grand Fresa Bangkok', 1]]);
});

test('dayRoute: a check-in whose side of a flight is unclear (close airports) is not placed at all (review)', () => {
  // Krabi hotel sorted (at its assumed 15:00) before a 16:00 Phuket-to-Krabi
  // hop: both airports are within the hotel's area, so proximity cannot say
  // which side it is on
  const HKT = ap('Phuket (HKT)', 8.1133, 98.3174, 'Phuket');
  const KBV = ap('Krabi (KBV)', 8.0992, 98.9862, 'Krabi');
  const KRABI_HOTEL = pt('Krabi Hotel', 8.0600, 98.9200);
  const r = L.dayRoute(pt('Phuket Hotel', 7.8200, 98.2990), [
    { ...KRABI_HOTEL, id: 0, checkin: true }, fl(1, HKT, KBV, { depTime: '16:00', arrTime: '16:45' }), { ...KRABI_HOTEL, id: 'return', implied: true },
  ]);
  assert.deepEqual(legPairs(r), [['Phuket Hotel', 'Phuket (HKT)', 0]]);
  assert.deepEqual(r.unplaced, [0]);
  assert.equal(r.returnBlocked, '', 'named as unplaced, not as a contradiction');
  // far apart, the same shape is placed: Bangkok hotel after a Kyoto departure
  const far = L.dayRoute(KYOTO_HOTEL, [{ ...BKK_HOTEL, id: 0, checkin: true }, fl(1, KIX, BKK, { depTime: '16:00', arrTime: '20:30' })]);
  assert.deepEqual(far.unplaced, []);
  assert.deepEqual(legPairs(far).map(l => l[1]), ['Osaka (KIX)', 'Sotetsu Grand Fresa Bangkok']);
});

test('dayRoute: a transfer (transport of unknown mode, such as a ferry) is its own leg and a segment boundary (review)', () => {
  const RAILAY = pt('Railay Bay Resort', 8.0094, 98.8409);
  const CHAOKOH = pt('Chaokoh Phi Phi', 7.7386, 98.7770);
  const REGGAE = pt('Reggae Bar', 7.7399, 98.7735);
  // a transfer row with no Location: the leg that spans it is the transfer
  const r = L.dayRoute(RAILAY, [{ id: 0, transfer: true, title: 'Railay Beach to Ko Phi Phi' }, { ...CHAOKOH, id: 1, checkin: true },
    { ...REGGAE, id: 2 }, { ...CHAOKOH, id: 'return', implied: true }]);
  assert.deepEqual(r.legs.map(l => [l.id, l.from, l.to, l.seg, !!l.transfer]), [
    [0, 'Railay Bay Resort', 'Chaokoh Phi Phi', 1, true],
    [2, 'Chaokoh Phi Phi', 'Reggae Bar', 1, false],
    ['return', 'Reggae Bar', 'Chaokoh Phi Phi', 1, false],
  ]);
  assert.ok(close(r.legs[0].km, hav(RAILAY, CHAOKOH)));
  // a transfer row WITH a landing point: the leg into it is the transfer
  const PIER = pt('Tonsai Pier', 7.7380, 98.7760);
  const r2 = L.dayRoute(RAILAY, [{ ...PIER, id: 0, transfer: true, title: 'Ferry' }, { ...CHAOKOH, id: 1 }]);
  assert.deepEqual(r2.legs.map(l => [l.to, !!l.transfer]), [['Tonsai Pier', true], ['Chaokoh Phi Phi', false]]);
  // a transfer to the airport ("Kyoto to Kansai Airport", no mode): the leg to
  // the departure airport is that transfer, on the transfer's row
  const r3 = L.dayRoute(KYOTO_HOTEL, [{ id: 0, transfer: true, title: 'Kyoto to Kansai Airport' }, fl(1, KIX, BKK, { depTime: '11:00', arrTime: '15:30' })]);
  assert.deepEqual(r3.legs.map(l => [l.id, l.to, !!l.transfer, !!l.toAirport]), [[0, 'Osaka (KIX)', true, true]]);
});

test('dayRoute: an isolated flight (one the caller cannot order) is reached by no ground leg (review)', () => {
  const NRT = pt('Tokyo (NRT)', 35.7720, 140.3929);
  const ITM = pt('Osaka (ITM)', 34.7855, 135.4382);
  const HND = pt('Tokyo (HND)', 35.5497, 139.7870);
  const r = L.dayRoute(null, [fl(0, NRT, BKK, { depTime: '18:00', arrTime: '23:00', isolated: true }), fl(1, ITM, HND, { isolated: true })]);
  assert.deepEqual(legPairs(r), [], 'no Bangkok-to-Itami leg');
});

test('dayRoute: two overlapping flights (alternatives both left live) are never joined by a ground leg (review)', () => {
  const ITM = pt('Osaka (ITM)', 34.7855, 135.4382);
  const r = L.dayRoute(KYOTO_HOTEL, [
    fl(0, KIX, BKK, { depTime: '11:00', arrTime: '15:30' }),
    fl(1, ITM, BKK, { depTime: '11:30', arrTime: '16:00' }),
    { ...BKK_HOTEL, id: 2 },
  ]);
  assert.deepEqual(legPairs(r), [['Cross Hotel Kyoto', 'Osaka (KIX)', 0], ['Bangkok (BKK)', 'Sotetsu Grand Fresa Bangkok', 2]],
    'no Bangkok-to-Itami leg');
  // a real connection, later the same day, is still ground travel
  const LHR = pt('London (LHR)', 51.4700, -0.4543);
  const LGW = pt('London (LGW)', 51.1537, -0.1821);
  const ok = L.dayRoute(BKK_HOTEL, [fl(0, BKK, LHR, { depTime: '01:00', arrTime: '07:00' }), fl(1, LGW, KIX, { depTime: '12:00', arrTime: '23:00' })]);
  assert.deepEqual(legPairs(ok).map(p => p.slice(0, 2)), [['Sotetsu Grand Fresa Bangkok', 'Bangkok (BKK)'], ['London (LHR)', 'London (LGW)']]);
});

test('proposalOrigin: a suggestion timed before a late flight takes off is measured from where the day started (review)', () => {
  const C = stay('C', 'Sotetsu Grand Fresa Bangkok', 'Bangkok', '2027-03-06', '2027-03-09');
  const late = { id: 'f', type: 'flight', title: 'Osaka (KIX) to Bangkok (BKK)', startDate: '2027-03-06', startTime: '18:00', endTime: '22:30', status: 'booked' };
  const items = [A, B, C, late];
  assert.equal(L.proposalOrigin(items, '2027-03-06', '09:00').item.id, 'B', 'still at the Kyoto-side hotel');
  assert.equal(L.proposalOrigin(items, '2027-03-06', '19:00').iata, 'BKK', 'in the air: where it lands');
  assert.equal(L.proposalOrigin(items, '2027-03-06', '').iata, 'BKK', 'untimed: unchanged');
});

test('dayDistanceChain is still the ground legs alone, for every existing caller', () => {
  const stops = [{ ...TEMPLE, id: 0 }, fl(1, KIX, BKK), { ...BKK_HOTEL, id: 2 }];
  assert.deepEqual(L.dayDistanceChain(KYOTO_HOTEL, stops), L.dayRoute(KYOTO_HOTEL, stops).legs);
  assert.deepEqual(L.dayDistanceChain(KYOTO_HOTEL, [{ ...TEMPLE, id: 0 }]).map(l => l.to), ['Kiyomizu-dera']);
});