'use strict';

// Pasted agenda import (trip-logic.js: findAgendaPayloads, combineAgendaPayloads,
// agendaNeedsReview, validateAgendaItem, planAgendaImport).
//
// The defect this pins: "Add the AI's reply" read ONLY {"tripActions":[...]}
// and turned each action into a card to accept one at a time, so a native
// export, a bare item list or {"items":[...]} was dumped into the thread as
// prose and a complete agenda took one press per item.
//
// Every expected count below comes from how the test BUILT its input (n items
// over d days, k of them already in the trip), never from re-running the
// planner, and the fixtures are a sanitized copy of a real 60-item export and
// a real-shaped two-day Kyoto reply.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const TL = require('../js/trip-logic.js');

const FIX = path.join(__dirname, 'fixtures');
const EXPORT_TEXT = fs.readFileSync(path.join(FIX, 'japan-thailand-2027.json'), 'utf8');
const KYOTO_REPLY = fs.readFileSync(path.join(FIX, 'kyoto-2027-01-14-15-reply.txt'), 'utf8');
const exportTrip = () => JSON.parse(EXPORT_TEXT).trip;

// What the Kyoto fixture holds, counted by hand from the file.
const KYOTO_JAN14 = 10;
const KYOTO_JAN15 = 9;

function readAndPlan(text, trip, opts) {
  const found = TL.findAgendaPayloads(text);
  assert.equal(found.parseError, '', `no parse error expected, got: ${found.parseError}`);
  const combined = TL.combineAgendaPayloads(found.payloads);
  assert.equal(combined.ok, true, combined.error);
  return { found, combined, plan: TL.planAgendaImport(trip, combined.entries, opts) };
}

// n items spread over `days` consecutive days from `start`, one per slot.
function agenda(n, days, start = '2027-01-01', over = {}) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const day = TL.addDays(start, i % days);
    const slot = Math.floor(i / days);
    const h = String(6 + (slot % 17)).padStart(2, '0');
    out.push({
      type: 'activity', title: `Stop ${i + 1}`, location: 'Kyoto', startDate: day,
      startTime: `${h}:${slot >= 17 ? '30' : '00'}`, estCost: 10, estCostCurrency: 'JPY',
      details: 'x'.repeat(120), ...over,
    });
  }
  return out;
}

const emptyTrip = () => ({ id: 't', currency: 'USD', items: [] });

test('the fixture export is the real shape: versioned root, a trip, 60 items of all six types', () => {
  const data = JSON.parse(EXPORT_TEXT);
  assert.equal(data.version, 1);
  assert.equal(data.trip.items.length, 60);
  assert.deepEqual([...new Set(data.trip.items.map(i => i.type))].sort(),
    ['activity', 'flight', 'local', 'note', 'stay', 'transport']);
});

test('before this change the paste path found NOTHING in a native export, a bare list or {"items"}', () => {
  // The old reader, which the card flow still uses, recognises tripActions only.
  const items = exportTrip().items.slice(0, 3);
  for (const text of [EXPORT_TEXT, JSON.stringify(items), JSON.stringify({ items })]) {
    assert.equal(TL.extractTripActions(text).actions.length, 0);
    assert.equal(TL.findAgendaPayloads(text).payloads.length, 1);
  }
});

test('single item: a lone item object, a one-element list and a one-action tripActions all import it', () => {
  const one = { type: 'activity', title: 'Kinkaku-ji', startDate: '2027-01-15', startTime: '14:00' };
  for (const text of [JSON.stringify(one), JSON.stringify([one]), JSON.stringify({ tripActions: [{ op: 'add', item: one }] })]) {
    const { plan } = readAndPlan(text, emptyTrip());
    assert.equal(plan.ok, true);
    assert.equal(plan.add.length, 1);
    assert.equal(plan.add[0].raw.startDate, '2027-01-15');
  }
});

test('the Kyoto January 14-15 reply: prose around a fenced block, every item on its own date', () => {
  const trip = exportTrip();
  const { plan } = readAndPlan(KYOTO_REPLY, trip);
  assert.equal(plan.ok, true);
  assert.equal(plan.detected, KYOTO_JAN14 + KYOTO_JAN15);
  assert.equal(plan.add.length, KYOTO_JAN14 + KYOTO_JAN15);
  assert.equal(plan.days, 2);
  assert.equal(plan.start, '2027-01-14');
  assert.equal(plan.end, '2027-01-15');
  assert.equal(plan.add.filter(a => a.raw.startDate === '2027-01-14').length, KYOTO_JAN14);
  assert.equal(plan.add.filter(a => a.raw.startDate === '2027-01-15').length, KYOTO_JAN15);
  assert.equal(plan.duplicates.length + plan.conflicts.length + plan.outside.length + plan.invalid.length, 0);
  // the two "Return to hotel" legs are on different days, so neither is a duplicate
  assert.equal(plan.add.filter(a => a.raw.title === 'Return to hotel').length, 2);
  // estimates stay estimates, in the currency the reply gave
  // the contract prefix becomes the meal field, as on every other entry path
  const lunch = plan.add.find(a => a.raw.title === 'Shoraian').raw;
  assert.equal(lunch.estCost, 4500);
  assert.equal(lunch.estCostCurrency, 'JPY');
  assert.equal(lunch.cost, undefined);
  assert.equal(lunch.meal, 'lunch');
});

test('raw, minified, pretty-printed, fenced and commentary-wrapped JSON all read the same items', () => {
  const items = agenda(12, 3);
  const actions = { tripActions: items.map(item => ({ op: 'add', item })) };
  const variants = {
    raw: JSON.stringify(items),
    minified: JSON.stringify(actions),
    pretty: JSON.stringify(actions, null, 2),
    fenced: '```json\n' + JSON.stringify(actions, null, 2) + '\n```',
    fencedUpperNoTag: '```\n' + JSON.stringify({ items }, null, 4) + '\n```',
    commentary: 'Sure! Here is the plan {as asked} [three days]:\n\n' + JSON.stringify(actions) + '\n\nEnjoy the trip.',
    trailingProse: JSON.stringify({ items }) + '\n\nHope this helps!',
  };
  for (const [name, text] of Object.entries(variants)) {
    const { plan } = readAndPlan(text, emptyTrip());
    assert.equal(plan.add.length, 12, name);
    assert.deepEqual(plan.add.map(a => a.raw.title), items.map(i => i.title), name);
  }
});

test('seven consecutive days, nonconsecutive dates and a whole 40-day trip place every item on its date', () => {
  const week = agenda(35, 7, '2027-01-10');
  let plan = readAndPlan(JSON.stringify(week), emptyTrip()).plan;
  assert.equal(plan.days, 7);
  assert.equal(plan.add.length, 35);

  const scattered = ['2027-01-02', '2027-01-09', '2027-01-20', '2027-02-03']
    .map((d, i) => ({ type: 'activity', title: `Visit ${i}`, startDate: d }));
  plan = readAndPlan(JSON.stringify(scattered), emptyTrip()).plan;
  assert.deepEqual(plan.add.map(a => a.raw.startDate), scattered.map(s => s.startDate));
  assert.equal(plan.days, 4);

  const trip40 = agenda(40 * 12, 40, '2026-12-29');
  plan = readAndPlan(JSON.stringify({ tripActions: trip40.map(item => ({ op: 'add', item })) }), emptyTrip()).plan;
  assert.equal(plan.days, 40);
  assert.equal(plan.add.length, 480);
  assert.equal(plan.start, '2026-12-29');
  assert.equal(plan.end, TL.addDays('2026-12-29', 39));
});

test('100 and 500 items, and a payload over 100 KB, import with nothing truncated', () => {
  for (const n of [100, 500]) {
    const items = agenda(n, 40);
    const text = JSON.stringify({ tripActions: items.map(item => ({ op: 'add', item })) }, null, 2);
    if (n === 500) assert.ok(text.length > 100 * 1024, `500 items is ${text.length} characters`);
    const t0 = Date.now();
    const { plan } = readAndPlan('Here you go:\n```json\n' + text + '\n```', emptyTrip());
    assert.ok(Date.now() - t0 < 2000, 'read and planned in under two seconds');
    assert.equal(plan.add.length, n);
    assert.deepEqual(plan.add.map(a => a.raw.details), items.map(i => i.details), 'every field kept whole');
  }
});

test('the documented limits: 3,000,000 characters and 2,000 items, refused in words, never truncated', () => {
  assert.equal(TL.AGENDA_MAX_CHARS, 3000000);
  assert.equal(TL.AGENDA_MAX_ITEMS, 2000);
  assert.equal(TL.findAgendaPayloads('x'.repeat(TL.AGENDA_MAX_CHARS + 1)).tooLarge, true);
  const over = agenda(2001, 40);
  const plan = TL.planAgendaImport(emptyTrip(), over.map(item => ({ op: 'add', item })));
  assert.equal(plan.ok, false);
  assert.equal(plan.add.length, 0);
  assert.match(plan.error, /2001 items, more than the 2000/);
  const at = TL.planAgendaImport(emptyTrip(), agenda(2000, 40).map(item => ({ op: 'add', item })));
  assert.equal(at.ok, true);
  assert.equal(at.add.length, 2000);
});

test('a native export pasted back merges its items and never carries trip metadata', () => {
  const data = JSON.parse(EXPORT_TEXT);
  data.trip.name = 'Something else'; data.trip.currency = 'EUR'; data.trip.budget = 1; data.trip.visaExtras = ['FR'];
  data.trip.items = [{ type: 'activity', title: 'Philosopher\'s Path', location: 'Kyoto', startDate: '2027-01-12', startTime: '10:00' }];
  const { found, plan } = readAndPlan(JSON.stringify(data), exportTrip());
  assert.equal(found.payloads[0].shape, 'export');
  assert.equal(plan.add.length, 1);
  assert.deepEqual(Object.keys(plan.add[0].raw).sort(), ['location', 'startDate', 'startTime', 'title', 'type']);
});

test('the trip\'s own export pasted back is 60 duplicates and nothing new', () => {
  const { plan } = readAndPlan(EXPORT_TEXT, exportTrip());
  assert.equal(plan.ok, true);
  assert.equal(plan.add.length, 0);
  assert.equal(plan.duplicates.length, 60);
});

test('importing the same reply twice adds nothing the second time', () => {
  const trip = exportTrip();
  const first = readAndPlan(KYOTO_REPLY, trip).plan;
  // what the app stores, in the shape sanitizeItem gives it (meal split off)
  for (const a of first.add) {
    const it = { id: `new-${a.index}`, status: 'to-book', ...a.raw };
    TL.normalizeMealItem(it);
    trip.items.push(it);
  }
  const second = readAndPlan(KYOTO_REPLY, trip).plan;
  assert.equal(second.add.length, 0);
  assert.equal(second.duplicates.length, KYOTO_JAN14 + KYOTO_JAN15);
  // and the same JSON with its ids stripped is caught the same way
  const noIds = JSON.parse(KYOTO_REPLY.slice(KYOTO_REPLY.indexOf('{'), KYOTO_REPLY.lastIndexOf('}') + 1));
  const third = readAndPlan(JSON.stringify(noIds), trip).plan;
  assert.equal(third.add.length, 0);
});

test('a repeated venue on another day, or at another hour the same day, is NOT a duplicate', () => {
  const trip = { currency: 'USD', items: [
    { id: 's', type: 'stay', title: 'Cross Hotel Kyoto', location: 'Kyoto', startDate: '2027-01-10', endDate: '2027-01-16', status: 'booked' },
    { id: 'a', type: 'activity', title: 'Ichiran', location: 'Kyoto', startDate: '2027-01-14', startTime: '12:00', status: 'to-book' },
  ] };
  const { plan } = readAndPlan(JSON.stringify([
    { type: 'activity', title: 'Ichiran', location: 'Kyoto', startDate: '2027-01-15', startTime: '12:00' },
    { type: 'activity', title: 'Ichiran', location: 'Kyoto', startDate: '2027-01-14', startTime: '20:00' },
    { type: 'activity', title: 'ICHIRAN!', location: 'kyoto', startDate: '2027-01-14', startTime: '12:00' },
  ]), trip);
  assert.equal(plan.add.length, 2);
  assert.equal(plan.duplicates.length, 1, 'only the same name, day and hour is the same plan');
});

test('the same item twice inside one paste is added once', () => {
  const one = { type: 'activity', title: 'Nishiki Market', startDate: '2027-01-15', startTime: '16:00' };
  const { plan } = readAndPlan(JSON.stringify([one, { ...one }]), emptyTrip());
  assert.equal(plan.add.length, 1);
  assert.equal(plan.duplicates.length, 1);
});

test('the day the assistant was opened on plays no part: the planner reads only the JSON dates', () => {
  // planAgendaImport takes no focus date at all, which is the guarantee; the
  // browser suite drives the panel opened from another day card.
  assert.equal(TL.planAgendaImport.length, 2);
  const { plan } = readAndPlan(KYOTO_REPLY, exportTrip(), { focusDate: '2027-01-02' });
  assert.deepEqual([...new Set(plan.add.map(a => a.raw.startDate))], ['2027-01-14', '2027-01-15']);
});

test('protected items: a stay, a flight, transport and a booked event are never replaced, even in replace mode', () => {
  const trip = { currency: 'USD', items: [
    { id: 'stay', type: 'stay', title: 'Cross Hotel Kyoto', startDate: '2027-01-10', endDate: '2027-01-16', status: 'booked', confirmation: 'C1' },
    { id: 'flight', type: 'flight', title: 'Osaka (KIX) to Bangkok (BKK)', startDate: '2027-01-14', startTime: '11:00', status: 'booked' },
    { id: 'train', type: 'transport', title: 'Kyoto to Nara', startDate: '2027-01-14', status: 'to-book' },
    // unbooked, on a covered date: protected by TYPE alone
    { id: 'ryokan', type: 'stay', title: 'Maybe a ryokan night', startDate: '2027-01-14', endDate: '2027-01-15', status: 'to-book' },
    { id: 'hop', type: 'flight', title: 'Maybe fly ITM to HND', startDate: '2027-01-15', startTime: '07:00', status: 'decide' },
    { id: 'ticket', type: 'activity', title: 'Sumo tickets', startDate: '2027-01-14', startTime: '13:00', status: 'booked' },
    { id: 'conf', type: 'activity', title: 'Tea ceremony', startDate: '2027-01-15', startTime: '10:00', status: 'to-book', confirmation: 'T9' },
    { id: 'gone', type: 'activity', title: 'Cancelled tour', startDate: '2027-01-14', status: 'cancelled' },
    { id: 'plan1', type: 'activity', title: 'Old lunch idea', startDate: '2027-01-14', startTime: '12:00', status: 'to-book' },
    { id: 'plan2', type: 'note', title: 'Maybe rest', startDate: '2027-01-15', status: 'decide' },
    { id: 'plan3', type: 'local', title: 'Taxi', startDate: '2027-01-15', startTime: '22:00', status: 'to-book' },
    { id: 'other', type: 'activity', title: 'Untouched other day', startDate: '2027-01-12', status: 'to-book' },
  ] };
  const { plan } = readAndPlan(KYOTO_REPLY, trip, { mode: 'replace' });
  assert.deepEqual(plan.removeIds.sort(), ['plan1', 'plan2', 'plan3']);
  const add = readAndPlan(KYOTO_REPLY, trip, { mode: 'add' }).plan;
  assert.deepEqual(add.removeIds, [], 'add only never removes anything');
  for (const id of ['stay', 'flight', 'train', 'ryokan', 'hop', 'ticket', 'conf', 'gone', 'other']) {
    assert.equal(TL.isReplaceableAgendaItem(trip.items.find(i => i.id === id)) && ['2027-01-14', '2027-01-15'].includes(trip.items.find(i => i.id === id).startDate), false, id);
  }
});

test('replace mode keeps an existing plan the import repeats, so a second replace changes nothing', () => {
  const trip = { currency: 'USD', items: [
    { id: 's', type: 'stay', title: 'Cross Hotel Kyoto', location: 'Kyoto', startDate: '2027-01-10', endDate: '2027-01-16', status: 'booked' },
    { id: 'keep', type: 'activity', title: 'Kinkaku-ji', location: 'Kyoto', startDate: '2027-01-15', startTime: '14:15', status: 'to-book' },
    { id: 'drop', type: 'activity', title: 'Something else', startDate: '2027-01-15', startTime: '14:00', status: 'to-book' },
  ] };
  const { plan } = readAndPlan(KYOTO_REPLY, trip, { mode: 'replace' });
  assert.deepEqual(plan.removeIds, ['drop']);
  assert.equal(plan.duplicates.length, 1);
  assert.equal(plan.add.length, KYOTO_JAN14 + KYOTO_JAN15 - 1);
});

test('conflicts with protected items are named and not added: an overlapping stay, the same flight, a reused id', () => {
  const trip = exportTrip();
  const kyotoStay = trip.items.find(i => i.title === 'Cross Hotel Kyoto');
  const flight = trip.items.find(i => i.title === 'Osaka (KIX) to Bangkok (BKK)');
  const { plan } = readAndPlan(JSON.stringify([
    { type: 'stay', title: 'Hotel Granvia Kyoto', location: 'Kyoto', startDate: '2027-01-14', endDate: '2027-01-15' },
    { type: 'flight', title: 'Flight to Bangkok', startDate: '2027-01-16', startTime: '11:00' },
    { id: kyotoStay.id, type: 'activity', title: 'Renamed', startDate: '2027-01-14' },
    { type: 'activity', title: 'Fine', startDate: '2027-01-14' },
  ]), trip);
  assert.equal(plan.ok, true);
  assert.equal(plan.conflicts.length, 3);
  assert.match(plan.conflicts[0].reason, /Cross Hotel Kyoto/);
  assert.match(plan.conflicts[1].reason, new RegExp(flight.title.replace(/[()]/g, '\\$&')));
  assert.match(plan.conflicts[2].reason, /protected/);
  assert.deepEqual(plan.add.map(a => a.raw.title), ['Fine']);
});

test('overnight: an activity ending after midnight gets the next day as its end date, a flight keeps its own', () => {
  const { plan } = readAndPlan(JSON.stringify([
    { type: 'activity', title: 'Zojo-ji bell ringing', startDate: '2026-12-31', startTime: '22:00', endTime: '01:30' },
    { type: 'flight', title: 'Tokyo (HND) to Honolulu (HNL)', startDate: '2027-01-03', startTime: '21:00', endTime: '09:00' },
    { type: 'activity', title: 'Late show', startDate: '2027-01-03', startTime: '23:00', endTime: '00:30', endDate: '2027-01-04' },
  ]), emptyTrip());
  assert.equal(plan.add[0].raw.endDate, '2027-01-01');
  assert.equal(plan.add[0].raw.startTime, '22:00');
  assert.equal(plan.add[0].raw.endTime, '01:30');
  assert.equal(plan.add[1].raw.endDate, undefined, 'a same-day earlier landing is a time zone, not an overnight');
  assert.equal(plan.add[2].raw.endDate, '2027-01-04');
  assert.equal(plan.warnings.length, 1);
});

test('local times are stored as written, with no time zone conversion', () => {
  const { plan } = readAndPlan(JSON.stringify([{ type: 'activity', title: 'A', startDate: '2027-01-14', startTime: '7:05', endTime: '23:59' }]), emptyTrip());
  assert.equal(plan.add[0].raw.startTime, '07:05');
  assert.equal(plan.add[0].raw.endTime, '23:59');
  assert.equal(plan.add[0].raw.startDate, '2027-01-14');
});

test('invalid JSON is an error with its line and column, and nothing is planned', () => {
  const broken = '```json\n{"tripActions":[\n  {"op":"add","item":{"type":"activity","title":"A",}}\n]}\n```';
  const found = TL.findAgendaPayloads(broken);
  assert.equal(found.payloads.length, 0);
  assert.match(found.parseError, /line 2, column \d+/);
  const cut = TL.findAgendaPayloads('Plan: {"tripActions":[{"op":"add","item":{"type":"activity"');
  assert.equal(cut.payloads.length, 0);
  assert.match(cut.parseError, /cut off/);
});

test('one bad item blocks the whole import and is named by index, title and field', () => {
  const items = agenda(30, 3);
  items[7] = { ...items[7], startDate: '2027-02-30' };
  items[12] = { ...items[12], type: 'museum' };
  items[20] = { ...items[20], title: '' };
  items[21] = { ...items[21], startTime: '25:00' };
  items[22] = { ...items[22], cost: 'cheap' };
  const { plan } = readAndPlan(JSON.stringify(items), emptyTrip());
  assert.equal(plan.ok, false);
  assert.equal(plan.add.length, 0);
  assert.deepEqual(plan.invalid.map(x => [x.index, x.field]),
    [[7, 'startDate'], [12, 'type'], [20, 'title'], [21, 'startTime'], [22, 'cost']]);
  assert.match(plan.invalid[0].label, /^Item 8 "Stop 8"$/);
  assert.match(plan.invalid[1].message, /flight, transport, local, activity, stay, note/);
  assert.match(plan.error, /5 problems .* nothing was added/);
});

test('a stay with no check-out, an end before the start and a book-by after the date are invalid', () => {
  const plan = TL.planAgendaImport(emptyTrip(), [
    { type: 'stay', title: 'H', startDate: '2027-01-14' },
    { type: 'activity', title: 'B', startDate: '2027-01-14', endDate: '2027-01-13' },
    { type: 'activity', title: 'C', startDate: '2027-01-14', bookBy: '2027-01-20' },
    { type: 'activity', title: 'D', startDate: '2027-01-14', status: 'maybe' },
    { type: 'activity', title: 'E', startDate: '2027-01-14', meal: 'supper' },
  ].map(item => ({ op: 'add', item })));
  assert.deepEqual(plan.invalid.map(x => x.field), ['endDate', 'endDate', 'bookBy', 'status', 'meal']);
});

test('every supported field survives as given; costs and currencies are never changed', () => {
  const src = {
    id: 'keep-me', type: 'activity', title: 'Wrestle Kingdom', location: 'Tokyo', startDate: '2027-01-04', endDate: '',
    startTime: '16:00', endTime: '21:00', status: 'booked', cost: 12000, costCurrency: 'jpy', estCost: 80,
    estCostCurrency: 'USD', costNote: 'Arena seats', details: 'Tokyo Dome', mapsQuery: 'Tokyo Dome', meal: 'other',
    bookBy: '2026-12-01', confirmation: 'ABC123', createdAt: '2026-11-01T00:00:00.000Z', payment: 'card',
    place: { id: 'p1', at: 1, city: 'Tokyo' },
  };
  const v = TL.validateAgendaItem(src, 'USD');
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  // written out by hand: every field as given, the currency code upper-cased,
  // and the empty endDate (no end date) simply absent
  const expected = {
    id: 'keep-me', type: 'activity', title: 'Wrestle Kingdom', location: 'Tokyo', startDate: '2027-01-04',
    startTime: '16:00', endTime: '21:00', status: 'booked', cost: 12000, costCurrency: 'JPY', estCost: 80,
    estCostCurrency: 'USD', costNote: 'Arena seats', details: 'Tokyo Dome', mapsQuery: 'Tokyo Dome', meal: 'other',
    bookBy: '2026-12-01', confirmation: 'ABC123', createdAt: '2026-11-01T00:00:00.000Z', payment: 'card',
    place: { id: 'p1', at: 1, city: 'Tokyo' },
  };
  assert.deepEqual(v.raw, expected);
  assert.deepEqual(v.ignored, []);
});

test('a cost with no currency is read in the trip currency, and says so', () => {
  const v = TL.validateAgendaItem({ type: 'activity', title: 'A', startDate: '2027-01-14', estCost: 15 }, 'THB');
  assert.equal(v.raw.estCostCurrency, 'THB');
  assert.match(v.warnings[0], /read as THB/);
});

test('fields the app does not store are reported, and prototype keys are never copied', () => {
  const text = '[{"type":"activity","title":"A","startDate":"2027-01-14","rating":4.8,"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}]';
  const { plan } = readAndPlan(text, emptyTrip());
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.ignored, [['rating', 1], ['__proto__', 1], ['constructor', 1]]);
  assert.equal(Object.getPrototypeOf(plan.add[0].raw), Object.prototype);
  assert.equal(({}).polluted, undefined);
  assert.equal(plan.add[0].raw.polluted, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(plan.add[0].raw, 'constructor'), false);
  const bad = TL.validateAgendaItem({ type: '__proto__', title: 'x', startDate: '2027-01-14' });
  assert.equal(bad.ok, false);
  const bad2 = TL.validateAgendaItem({ type: 'constructor', title: 'x', startDate: '2027-01-14' });
  assert.equal(bad2.ok, false);
});

test('text that is not JSON is never evaluated: a script tag or a function stays inert data', () => {
  const v = TL.validateAgendaItem({ type: 'activity', title: '<img src=x onerror=alert(1)>', startDate: '2027-01-14', mapsQuery: 'javascript:alert(1)' });
  assert.equal(v.ok, true);
  assert.equal(v.raw.title, '<img src=x onerror=alert(1)>', 'kept as text; every renderer escapes it');
  assert.equal(TL.findAgendaPayloads('{"items":[{"type":"activity","title":"x","startDate":"2027-01-14","cost":(function(){return 1})()}]}').payloads.length, 0);
});

test('two JSON blocks: identical copies collapse, different dates combine, shared dates are refused', () => {
  const a = JSON.stringify([{ type: 'activity', title: 'A', startDate: '2027-01-14' }]);
  const b = JSON.stringify([{ type: 'activity', title: 'B', startDate: '2027-01-15' }]);
  const b2 = JSON.stringify([{ type: 'activity', title: 'B2', startDate: '2027-01-14' }]);
  const fence = s => '```json\n' + s + '\n```';
  let c = TL.combineAgendaPayloads(TL.findAgendaPayloads(`Day 1\n${fence(a)}\nDay 2\n${fence(b)}`).payloads);
  assert.equal(c.ok, true); assert.equal(c.entries.length, 2); assert.equal(c.blocks, 2);
  c = TL.combineAgendaPayloads(TL.findAgendaPayloads(`${fence(a)}\nAgain:\n${fence(a)}`).payloads);
  assert.equal(c.ok, true); assert.equal(c.entries.length, 1);
  c = TL.combineAgendaPayloads(TL.findAgendaPayloads(`Draft\n${fence(a)}\nRevised\n${fence(b2)}`).payloads);
  assert.equal(c.ok, false);
  assert.match(c.error, /2 separate JSON blocks .* 2027-01-14/);
});

test('a backup of several trips is refused rather than guessing which trip is meant', () => {
  const found = TL.findAgendaPayloads(JSON.stringify({ version: 1, trips: [exportTrip(), exportTrip()] }));
  const c = TL.combineAgendaPayloads(found.payloads);
  assert.equal(c.ok, false);
  assert.match(c.error, /2 trips/);
});

test('alternatives and edits still go to the review cards; a plain agenda does not', () => {
  const add = { op: 'add', item: { type: 'activity', title: 'A', startDate: '2027-01-14' } };
  assert.equal(TL.agendaNeedsReview([add]), false);
  assert.equal(TL.agendaNeedsReview([{ ...add, group: 'dinner-2027-01-14' }]), true);
  assert.equal(TL.agendaNeedsReview([{ op: 'update', match: { title: 'A' }, set: {} }]), true);
  assert.equal(TL.agendaNeedsReview([{ op: 'remove', match: { title: 'A' } }]), true);
});

test('items outside the trip\'s dates are held back unless the traveller asks, so the trip never silently grows', () => {
  const trip = exportTrip(); // 2026-12-29 .. 2027-02-06
  const items = [
    { type: 'activity', title: 'Inside', startDate: '2027-01-14' },
    { type: 'activity', title: 'Before', startDate: '2026-12-20' },
    { type: 'activity', title: 'After', startDate: '2027-02-10' },
  ];
  let plan = readAndPlan(JSON.stringify(items), trip).plan;
  assert.deepEqual(plan.add.map(a => a.raw.title), ['Inside']);
  assert.equal(plan.outside.length, 2);
  assert.deepEqual(plan.range, { start: '2026-12-29', end: '2027-02-06' });
  plan = readAndPlan(JSON.stringify(items), trip, { includeOutside: true }).plan;
  assert.equal(plan.add.length, 3);
});

test('the copy package states the exact import fields and the estimate rule, and forbids invented facts', () => {
  const pkg = TL.buildAssistPackage({ trip: exportTrip(), focusDate: '2027-01-14', request: 'Plan Jan 14 and 15', mode: 'plan' });
  for (const f of ['type', 'title', 'startDate', 'endDate', 'startTime', 'endTime', 'location', 'mapsQuery', 'meal', 'estCost', 'estCostCurrency', 'costNote', 'details']) {
    assert.ok(pkg.includes(f), f);
  }
  assert.match(pkg, /write it as estCost and estCostCurrency, never as cost/);
  assert.match(pkg, /Never invent a booking, a confirmation code, a Google place ID, a rating/);
  assert.match(pkg, /ONE\s+```json block/);
  // the server prompt (the other two tiers) is unchanged
  assert.equal(TL.buildAssistSystemPrompt({ trip: exportTrip() }).includes('IMPORT FORMAT'), false);
});

test('the card path reads an estCost as the estimate it is', () => {
  const r = TL.validateTripAction({ op: 'add', item: { type: 'activity', title: 'A', startDate: '2027-01-14', estCost: 15, estCostCurrency: 'JPY' } }, emptyTrip());
  assert.equal(r.ok, true);
  assert.equal(r.proposal.display.estCost, 15);
  assert.equal(r.proposal.display.estCostCurrency, 'JPY');
});
