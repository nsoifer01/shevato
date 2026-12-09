'use strict';

// "REVIEW ONE BY ONE" HOLDS BACK WHAT THE BULK IMPORT HOLDS BACK (2026-12-09
// audit, g2 U2). The assistant's cards added a stay over a booked hotel's
// nights, a flight at the time of a booked one and an item outside the trip's
// dates with no word, while "Add the AI's reply" refuses or gates all three.
// validateTripAction now carries the bulk import's reasons as `held`; the
// card shows them and the add asks first (e2e/agenda-import.mjs, "review held").
// Every expected reason is written here from the fixture, not read from the app.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateTripAction, planAgendaImport } = require('../js/trip-logic.js');

const it = o => ({ location: 'Harbourtown', endDate: '', startTime: '', endTime: '', status: 'booked', cost: null, costNote: '', details: '', createdAt: '2026-11-01T00:00:00.000Z', ...o });
const trip = { id: 'h', name: 'Held', currency: 'USD', items: [
  it({ id: 'f', type: 'flight', title: 'SHV to HND', startDate: '2027-03-01', startTime: '10:00' }),
  it({ id: 's', type: 'stay', title: 'Harbour Hotel', startDate: '2027-03-01', endDate: '2027-03-05' }),
  it({ id: 'x', type: 'flight', title: 'Dropped flight', status: 'cancelled', startDate: '2027-03-02', startTime: '12:00' }),
  it({ id: 'a', type: 'activity', title: 'Museum', startDate: '2027-03-03', startTime: '11:00' }),
] };
const add = item => ({ op: 'add', item: { location: 'Harbourtown', ...item } });
const held = item => validateTripAction(add(item), trip).proposal.held;

const CASES = [
  [{ type: 'stay', title: 'Garden Inn', startDate: '2027-03-03', endDate: '2027-03-05' }, ['overlaps the nights of "Harbour Hotel" (2027-03-01 to 2027-03-05)']],
  [{ type: 'flight', title: 'Second flight', startDate: '2027-03-01', startTime: '10:00' }, ['may be the same leg as "SHV to HND" on 2027-03-01']],
  [{ type: 'transport', title: 'Untimed train', startDate: '2027-03-01' }, ['may be the same leg as "SHV to HND" on 2027-03-01']],
  [{ type: 'activity', title: 'Far away walk', startDate: '2027-03-20', startTime: '09:00' }, ['is on 2027-03-20, outside the trip\'s dates']],
  [{ type: 'stay', title: 'Late Inn', startDate: '2027-03-04', endDate: '2027-03-09' }, ['overlaps the nights of "Harbour Hotel" (2027-03-01 to 2027-03-05)', 'is on 2027-03-04, outside the trip\'s dates']],
];

test('a card carries the reasons the bulk import would hold it back for', () => {
  for (const [item, reasons] of CASES) assert.deepEqual(held(item), reasons, item.title);
});

test('the neighbours are not held: another clock, a cancelled leg\'s slot, a free slot, the last trip day', () => {
  for (const item of [
    { type: 'flight', title: 'Evening flight', startDate: '2027-03-01', startTime: '18:00' },
    { type: 'flight', title: 'Rebooked flight', startDate: '2027-03-02', startTime: '12:00' },
    { type: 'activity', title: 'Fine lunch', startDate: '2027-03-03', startTime: '13:00' },
    { type: 'activity', title: 'Last day walk', startDate: '2027-03-05', startTime: '09:00' },
  ]) assert.equal(held(item), undefined, item.title);
});

test('a booking read from a document is the traveller\'s own fact and is not held', () => {
  for (const [item] of CASES) {
    assert.equal(validateTripAction({ ...add(item), source: 'document' }, trip).proposal.held, undefined, item.title);
  }
});

test('the bulk import still names the same reasons for the same entries', () => {
  const plan = planAgendaImport(trip, CASES.slice(0, 4).map(([item]) => add(item)));
  const why = [...plan.conflicts, ...plan.outside].map(x => x.reason);
  assert.deepEqual(why.sort(), CASES.slice(0, 4).map(([, r]) => r[0]).sort());
});
