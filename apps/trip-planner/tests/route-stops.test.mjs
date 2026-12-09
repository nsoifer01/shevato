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

test('dayAnchor: a day a FLIGHT lands on still opens at the airport, even after a night in a hotel', () => {
  const C = stay('C', 'Sotetsu Grand Fresa Bangkok', 'Bangkok', '2027-03-06', '2027-03-09');
  const fly = { id: 'f', type: 'flight', title: 'Osaka (KIX) to Bangkok (BKK)', startDate: '2027-03-06', startTime: '11:00', endTime: '15:30', status: 'booked' };
  const a = L.dayAnchor([A, B, C, fly], '2027-03-06');
  assert.equal(a.source, 'arrival', 'not a Kyoto-to-Bangkok taxi leg');
  assert.equal(a.iata, 'BKK');
  assert.equal(L.dayEndStay([A, B, C, fly], '2027-03-06').id, 'C');
  // a ground transfer on a hotel-change day starts at the old hotel
  const ferry = { id: 'x', type: 'transport', title: 'Railay Beach to Ko Phi Phi', startDate: '2027-03-04', startTime: '09:15', endTime: '11:30', status: 'to-book' };
  assert.equal(L.dayAnchor([A, B, ferry], '2027-03-04').item.id, 'A');
});
