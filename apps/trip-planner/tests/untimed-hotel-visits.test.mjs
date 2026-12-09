// UNTIMED STOPS AND HOTEL VISITS (owner spec, 2026-12-09, sections 4 and 5).
// A stop with no time says nothing about when it happens, so the day card
// lists it apart and the route leaves it out (e2e/route-stops.mjs block K);
// a time of day (morning, afternoon, evening) places it without a clock. A
// check-in is listed where the day's route reaches the hotel: at a planned
// arrival, right after a leg that arrives there, or at the end of the day.
// Synthetic data only; every expected order is written from the rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const L = require('../js/trip-logic.js');

const D = '2031-04-10';
const stay = (id, title, location, startDate, endDate, extra = {}) =>
  ({ id, type: 'stay', status: 'booked', title, location, startDate, endDate, ...extra });
const act = (id, title, location, extra = {}) =>
  ({ id, type: 'activity', status: 'to-book', title, location, startDate: D, ...extra });
const OLD = stay('old', 'Riverside Lodge', 'Westbury', '2031-04-08', D);
const NEW = stay('new', 'Harbour View Inn', 'Eastport', D, '2031-04-13');
const day = (items, date = D) => L.dayCards({ items }).find(c => c.date === date);
const order = card => card.events.map(e => (e.kind === 'item' ? e.item.id : `${e.kind}:${e.item.id}`));

test('an untimed stop stays out of the timed list; a time of day puts it in its window', () => {
  const items = [OLD, NEW,
    act('breakfast', 'Bakery', 'Westbury', { startTime: '08:00' }),
    act('castle', 'Castle Walk', 'Westbury', { daypart: 'morning' }),
    act('lunch', 'Noodle Bar', 'Westbury', { startTime: '12:00' }),
    act('market', 'Flea Market', 'Westbury'),
    { id: 'train', type: 'transport', status: 'booked', title: 'Westbury to Eastport', startDate: D, startTime: '16:00', endTime: '17:30' },
    act('dinner', 'Pier Grill', 'Eastport', { startTime: '19:30' }),
    act('jazz', 'Jazz Cellar', 'Eastport', { daypart: 'evening' }),
  ];
  const c = day(items);
  assert.deepEqual(c.untimed.map(e => e.item.id), ['market'], 'no time and no time of day: "No time set"');
  // the morning item after the 08:00 row and before 12:00; the evening one
  // after the 19:30 dinner; tonight's new bed at the end of the day
  assert.deepEqual(order(c), ['breakfast', 'checkout:old', 'castle', 'lunch', 'train', 'dinner', 'jazz', 'checkin:new']);
  const castle = c.events.find(e => e.item.id === 'castle');
  assert.equal(castle.time, '', 'a time of day is never a clock time');
  assert.equal(castle.daypart, 'morning');
  // the Timeline's order agrees
  const tl = L.sortedItems({ items }).filter(it => it.startDate === D && it.type !== 'stay').map(it => it.id);
  assert.deepEqual(tl, ['breakfast', 'castle', 'lunch', 'train', 'dinner', 'jazz', 'market']);
});

test('a time of day whose window a flight or a transfer leaves or lands in is unordered', () => {
  const train = { id: 'train', type: 'transport', status: 'booked', title: 'Westbury to Eastport', startDate: D, startTime: '14:10', endTime: '16:20' };
  const items = [OLD, NEW, train,
    act('gallery', 'Gallery', 'Westbury', { daypart: 'afternoon' }),
    act('temple', 'Temple', 'Westbury', { daypart: 'morning' }),
    act('bar', 'Rooftop', 'Eastport', { daypart: 'evening' })];
  const c = day(items);
  const flag = id => !!c.events.find(e => e.item.id === id).unordered;
  assert.equal(flag('gallery'), true, 'the 14:10 train leaves inside the afternoon');
  assert.equal(flag('temple'), false);
  assert.equal(flag('bar'), false);
  // a landing time alone counts too (a flight with only an arrival time)
  const fl = { id: 'f', type: 'flight', status: 'booked', title: 'Westbury (WBX) to Eastport (EPX)', startDate: D, endTime: '18:30' };
  const c2 = day([OLD, NEW, fl, act('bar', 'Rooftop', 'Eastport', { daypart: 'evening' })]);
  assert.equal(c2.events.find(e => e.item.id === 'bar').unordered, true);
  // a cancelled transfer is no crossing
  const c3 = day([OLD, NEW, { ...train, status: 'cancelled' }, act('gallery', 'Gallery', 'Westbury', { daypart: 'afternoon' })]);
  assert.equal(!!c3.events.find(e => e.item.id === 'gallery').unordered, false);
});

test('a stay or a flight takes no time of day, and a clock time wins over one', () => {
  assert.equal(L.itemDaypart({ type: 'stay', daypart: 'evening' }), '');
  assert.equal(L.itemDaypart({ type: 'flight', daypart: 'evening' }), '');
  assert.equal(L.itemDaypart({ type: 'activity', daypart: 'evening', startTime: '20:00' }), '');
  assert.equal(L.itemDaypart({ type: 'activity', daypart: 'night' }), '');
  assert.equal(L.itemDaypart({ type: 'local', daypart: 'afternoon' }), 'afternoon');
});

// ---------- where a check-in is listed (section 5) ----------

test('no flight, no leg to the hotel, no planned arrival: tonight\'s bed is listed at the END of the day', () => {
  const c = day([OLD, NEW,
    act('museum', 'Museum', 'Eastport', { startTime: '10:00' }),
    act('dinner', 'Pier Grill', 'Eastport', { startTime: '19:30' })]);
  assert.deepEqual(order(c), ['museum', 'checkout:old', 'dinner', 'checkin:new']);
  const ci = c.events.find(e => e.kind === 'checkin');
  assert.equal(ci.visit, 'end');
  assert.equal(ci.time, '', 'no time is invented for it');
});

test('a leg that arrives at the hotel (by title or by "Arrives at stay") is followed by its check-in', () => {
  const byTitle = { id: 'drop', type: 'local', status: 'to-book', title: 'Riverside Lodge to Harbour View Inn', startDate: D, startTime: '09:00' };
  const c = day([OLD, NEW, byTitle,
    act('aqua', 'Aquarium', 'Eastport', { startTime: '10:00' }),
    act('dinner', 'Pier Grill', 'Eastport', { startTime: '19:30' })]);
  assert.deepEqual(order(c), ['checkout:old', 'drop', 'checkin:new', 'aqua', 'dinner']);
  assert.equal(c.events.find(e => e.kind === 'checkin').visit, 'leg');
  const byId = { id: 'cab', type: 'local', status: 'to-book', title: 'Morning cab', startDate: D, startTime: '18:00', toStay: 'new' };
  const c2 = day([OLD, NEW, act('lunch', 'Noodle Bar', 'Westbury', { startTime: '12:00' }), byId,
    act('dinner', 'Pier Grill', 'Eastport', { startTime: '19:30' })]);
  assert.deepEqual(order(c2), ['checkout:old', 'lunch', 'cab', 'checkin:new', 'dinner']);
  // a cancelled leg arrives nowhere
  const c3 = day([OLD, NEW, { ...byId, status: 'cancelled' }, act('dinner', 'Pier Grill', 'Eastport', { startTime: '19:30' })]);
  assert.equal(c3.events.find(e => e.kind === 'checkin').visit, 'end');
});

test('a leg that lands nowhere of its own, last before mid-afternoon and after the check-out, lands at tonight\'s bed', () => {
  const ferry = { id: 'ferry', type: 'transport', status: 'booked', title: 'Westbury to Eastport', location: '', startDate: D, startTime: '09:15', endTime: '11:30' };
  const c = day([OLD, NEW, ferry, act('bar', 'Reggae Bar', 'Eastport', { startTime: '20:00' })]);
  assert.deepEqual(order(c), ['checkout:old', 'ferry', 'checkin:new', 'bar']);
  // a stop after it and before mid-afternoon: the ferry no longer ends at the hotel
  const c2 = day([OLD, NEW, ferry, act('lunch', 'Beach Shack', 'Eastport', { startTime: '12:30' }), act('bar', 'Reggae Bar', 'Eastport', { startTime: '20:00' })]);
  assert.deepEqual(order(c2), ['checkout:old', 'ferry', 'lunch', 'bar', 'checkin:new']);
  // an errand BEFORE the check-out is no way to the new hotel
  const errand = { id: 'errand', type: 'local', status: 'to-book', title: 'Market to Pier', startDate: D, startTime: '09:00' };
  const c3 = day([OLD, NEW, errand]);
  assert.deepEqual(order(c3), ['errand', 'checkout:old', 'checkin:new']);
});

test('a planned arrival is listed and printed at its time; a planned departure likewise', () => {
  const c = day([{ ...OLD, leaveTime: '10:15' }, { ...NEW, arriveTime: '13:30' },
    act('museum', 'Museum', 'Eastport', { startTime: '15:00' }),
    act('breakfast', 'Bakery', 'Westbury', { startTime: '08:00' })]);
  assert.deepEqual(order(c), ['breakfast', 'checkout:old', 'checkin:new', 'museum']);
  const ci = c.events.find(e => e.kind === 'checkin');
  const co = c.events.find(e => e.kind === 'checkout');
  assert.deepEqual([ci.time, ci.visit, co.time, co.planned], ['13:30', 'planned', '10:15', true]);
  // a planned departure is the traveller's: it is not moved above an earlier leg
  const early = { id: 'cab', type: 'transport', status: 'booked', title: 'Westbury to Eastport', startDate: D, startTime: '09:00' };
  const c2 = day([{ ...OLD, leaveTime: '10:15' }, NEW, early]);
  assert.deepEqual(order(c2).slice(0, 2), ['cab', 'checkout:old']);
  // and without one the check-out still moves above it (unchanged)
  const c3 = day([OLD, NEW, early]);
  assert.deepEqual(order(c3).slice(0, 2), ['checkout:old', 'cab']);
});

test('on a flight day a check-in with no planned arrival and no arriving leg keeps the assumed position', () => {
  const fl = { id: 'f', type: 'flight', status: 'booked', title: 'Westbury (WBX) to Eastport (EPX)', startDate: D, startTime: '16:00', endTime: '18:00' };
  const c = day([OLD, NEW, fl, act('bar', 'Rooftop', 'Eastport', { startTime: '21:00' })]);
  // dayRoute places it against the flights (the airports are not known here)
  assert.deepEqual(order(c), ['checkout:old', 'checkin:new', 'f', 'bar']);
  assert.equal(c.events.find(e => e.kind === 'checkin').visit, '');
  // a timed leg that arrives at it puts it after that leg, flight day or not
  const cab = { id: 'cab', type: 'local', status: 'to-book', title: 'Eastport Airport to Harbour View Inn', startDate: D, startTime: '18:45' };
  const c2 = day([OLD, NEW, fl, cab, act('bar', 'Rooftop', 'Eastport', { startTime: '21:00' })]);
  assert.deepEqual(order(c2), ['checkout:old', 'f', 'cab', 'checkin:new', 'bar']);
});

test('dayEndStay: of two check-ins the later planned arrival is tonight\'s bed', () => {
  const a = stay('a', 'Lantern House', 'Eastport', D, '2031-04-12', { createdAt: '2031-01-01T00:00:02Z' });
  const b = stay('b', 'Quay Rooms', 'Eastport', D, '2031-04-12', { createdAt: '2031-01-01T00:00:01Z' });
  assert.equal(L.dayEndStay([a, b], D), a, 'no times: card order (createdAt) decides, as before');
  assert.equal(L.dayEndStay([{ ...a, arriveTime: '12:00' }, { ...b, arriveTime: '20:00' }], D).id, 'b');
});

test('the agenda import keeps a valid time of day and planned hotel times, and says why it drops the rest', () => {
  const ok = L.validateAgendaItem({ type: 'activity', title: 'Castle Walk', startDate: D, daypart: 'Afternoon' }, 'USD');
  assert.equal(ok.raw.daypart, 'afternoon');
  const timed = L.validateAgendaItem({ type: 'activity', title: 'Castle Walk', startDate: D, startTime: '10:00', daypart: 'morning' }, 'USD');
  assert.equal('daypart' in timed.raw, false);
  assert.ok(timed.notes.some(n => /time of day/.test(n)));
  const bad = L.validateAgendaItem({ type: 'activity', title: 'Castle Walk', startDate: D, daypart: 'night' }, 'USD');
  assert.equal(bad.ok, false);
  const st = L.validateAgendaItem({ type: 'stay', title: 'Quay Rooms', location: 'Eastport', startDate: D, endDate: '2031-04-12', arriveTime: '9:30', leaveTime: '10:00' }, 'USD');
  assert.deepEqual([st.raw.arriveTime, st.raw.leaveTime], ['09:30', '10:00']);
  assert.deepEqual(st.ignored, []);
  const notStay = L.validateAgendaItem({ type: 'activity', title: 'Museum', startDate: D, arriveTime: '10:00' }, 'USD');
  assert.equal('arriveTime' in notStay.raw, false);
});

test('the new fields ride in a share link and in canonical order, after the clock fields', () => {
  const trip = { id: 't', name: 'T', currency: 'USD', items: [{ ...NEW, leaveTime: '10:00', arriveTime: '18:00' }, act('c', 'Castle', 'Westbury', { daypart: 'morning' })] };
  const slim = L.slimTripForShare(trip);
  assert.deepEqual([slim.items[0].arriveTime, slim.items[0].leaveTime, slim.items[1].daypart], ['18:00', '10:00', 'morning']);
  const keys = Object.keys(L.canonicalItem({ daypart: 'morning', startTime: '', arriveTime: '18:00', leaveTime: '10:00', endTime: '', order: 1 }));
  assert.deepEqual(keys, ['startTime', 'endTime', 'daypart', 'arriveTime', 'leaveTime', 'order']);
});
