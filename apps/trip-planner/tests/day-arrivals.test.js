'use strict';

// AN OVERNIGHT LEG LANDS ON THE DAY IT LANDS (2026-12-09 audit). The Days view
// listed a flight only on its departure day, so the landing day of the flight
// home read "No plans yet" although it landed at 11:35. dayCards now gives
// each day the legs that land on it as `arrivals`, kept OUT of `events` so the
// landing is never a second route stop, a second cost or a "clear day" target.
// Expected values come from the fixture's own dates, not from the engine.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { dayCards } = require('../js/trip-logic.js');

const it = over => ({ status: 'booked', location: '', startTime: '', endTime: '', endDate: '', createdAt: '2027-01-01T00:00:00.000Z', ...over });
const trip = items => ({ id: 't', name: 'Syn', currency: 'USD', items });
const card = (cards, d) => cards.find(c => c.date === d);
const ids = list => list.map(e => e.item.id);

const items = [
  it({ id: 'out', type: 'flight', title: 'OMA to HND', startDate: '2027-03-01', startTime: '10:00', endDate: '2027-03-02', endTime: '17:45' }),
  it({ id: 'st', type: 'stay', title: 'Harbour Hotel', location: 'Tokyo', startDate: '2027-03-02', endDate: '2027-03-05' }),
  it({ id: 'train', type: 'transport', title: 'Sleeper', startDate: '2027-03-03', startTime: '21:00', endDate: '2027-03-05', endTime: '07:10' }),
  it({ id: 'same', type: 'flight', title: 'Hop', startDate: '2027-03-04', startTime: '08:00', endDate: '2027-03-04', endTime: '09:00' }),
  it({ id: 'gone', type: 'flight', title: 'Cancelled red-eye', status: 'cancelled', startDate: '2027-03-04', startTime: '23:00', endDate: '2027-03-05', endTime: '06:00' }),
  it({ id: 'fest', type: 'activity', title: 'Two-day festival', startDate: '2027-03-03', endDate: '2027-03-04' }),
  it({ id: 'home', type: 'flight', title: 'HND to OMA', startDate: '2027-03-05', startTime: '22:55', endDate: '2027-03-06', endTime: '11:35' }),
];
const cards = dayCards(trip(items));

test('the landing day lists the landing with its time and day count, and is no longer empty', () => {
  const last = card(cards, '2027-03-06');
  assert.deepEqual(last.arrivals.map(a => [a.item.id, a.time, a.plusDays]), [['home', '11:35', 1]]);
  assert.equal(last.empty, false);
  assert.deepEqual(card(cards, '2027-03-02').arrivals.map(a => [a.item.id, a.time, a.plusDays]), [['out', '17:45', 1]]);
});

test('a two-night train lands on its last day only, two days on', () => {
  assert.deepEqual(ids(card(cards, '2027-03-04').arrivals), []);
  assert.deepEqual(card(cards, '2027-03-05').arrivals.map(a => [a.item.id, a.plusDays]), [['train', 2]]);
});

test('same-day legs, cancelled legs and multi-day activities have no landing row', () => {
  const all = cards.flatMap(c => ids(c.arrivals));
  for (const id of ['same', 'gone', 'fest']) assert.equal(all.includes(id), false, id);
});

test('a landing is never one of the day\'s events, so it is not a second stop, cost or clear-day item', () => {
  for (const c of cards) {
    const own = new Set(ids(c.arrivals));
    assert.deepEqual([...ids(c.events), ...ids(c.untimed)].filter(id => own.has(id)), [], c.date);
  }
  assert.deepEqual(ids(card(cards, '2027-03-06').events), []);
});
