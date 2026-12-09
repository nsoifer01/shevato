'use strict';
// Real-trip audit 2026-12-09: an untimed check-out sorted at an assumed 11:00,
// below the morning ride that leaves that hotel. Synthetic data only.
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../js/trip-logic.js');

const stayA = { id: 'a', type: 'stay', title: 'Harbour Lodge', location: 'Portsea', startDate: '2030-03-01', endDate: '2030-03-03', status: 'booked' };
const stayB = { id: 'b', type: 'stay', title: 'Hill House', location: 'Hilltown', startDate: '2030-03-03', endDate: '2030-03-05', status: 'booked' };
const kinds = (trip, date) => L.dayCards(trip).find(c => c.date === date).events
  .map(e => (e.kind === 'item' ? e.item.title : `${e.kind}:${e.item.title}`));

test('a check-out sits above the morning transport that leaves for another city', () => {
  const trip = { items: [stayA, stayB,
    { id: 'c', type: 'activity', title: 'Breakfast', location: 'Portsea', startDate: '2030-03-03', startTime: '07:00' },
    { id: 'd', type: 'transport', title: 'Portsea to Hilltown', startDate: '2030-03-03', startTime: '08:30' },
    { id: 'e', type: 'activity', title: 'Lunch', location: 'Hilltown', startDate: '2030-03-03', startTime: '12:30' }] };
  assert.deepEqual(kinds(trip, '2030-03-03'),
    ['Breakfast', 'checkout:Harbour Lodge', 'Portsea to Hilltown', 'Lunch', 'checkin:Hill House']);
});

test('a local hop that leaves the hotel by name moves the check-out; one that does not keeps 11:00', () => {
  const leaves = { items: [stayA, stayB,
    { id: 'd', type: 'local', title: 'Harbour Lodge to Portsea Station', startDate: '2030-03-03', startTime: '09:00', order: 0 }] };
  assert.deepEqual(kinds(leaves, '2030-03-03').slice(0, 2), ['checkout:Harbour Lodge', 'Harbour Lodge to Portsea Station']);
  const errand = { items: [stayA, stayB,
    { id: 'd', type: 'local', title: 'Market to Pier', startDate: '2030-03-03', startTime: '09:00' }] };
  assert.deepEqual(kinds(errand, '2030-03-03').slice(0, 2), ['Market to Pier', 'checkout:Harbour Lodge']);
});

test('a leg after 11:00 or a cancelled one leaves the check-out at 11:00', () => {
  const trip = { items: [stayA, stayB,
    { id: 'c', type: 'activity', title: 'Museum', location: 'Portsea', startDate: '2030-03-03', startTime: '10:00' },
    { id: 'd', type: 'transport', title: 'Early ferry', startDate: '2030-03-03', startTime: '08:00', status: 'cancelled' },
    { id: 'e', type: 'transport', title: 'Portsea to Hilltown', startDate: '2030-03-03', startTime: '13:00' }] };
  const k = kinds(trip, '2030-03-03');
  assert.ok(k.indexOf('Museum') < k.indexOf('checkout:Harbour Lodge'), k.join(' | '));
  assert.ok(k.indexOf('checkout:Harbour Lodge') < k.indexOf('Portsea to Hilltown'), k.join(' | '));
});
