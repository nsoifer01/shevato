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
const KYOTO_REPLY = fs.readFileSync(path.join(FIX, 'acceptance', 'kyoto-2027-01-14-15-reply.txt'), 'utf8');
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
  assert.match(plan.conflicts[2].reason, /Add only never changes an existing item/);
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
  assert.equal(plan.notes.length, 1);
  assert.match(plan.notes[0], /read as ending the next day \(2027-01-01\)/);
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

test('trusted restore: every supported field survives as given; costs and currencies are never changed', () => {
  const src = {
    id: 'keep-me', type: 'activity', title: 'Wrestle Kingdom', location: 'Tokyo', startDate: '2027-01-04', endDate: '',
    startTime: '16:00', endTime: '21:00', status: 'booked', cost: 12000, costCurrency: 'jpy', estCost: 80,
    estCostCurrency: 'USD', costNote: 'Arena seats', details: 'Tokyo Dome', mapsQuery: 'Tokyo Dome', meal: 'other',
    bookBy: '2026-12-01', confirmation: 'ABC123', createdAt: '2026-11-01T00:00:00.000Z', payment: 'card',
    place: { id: 'p1', at: 1, city: 'Tokyo' },
  };
  const v = TL.validateAgendaItem(src, 'USD', { trusted: true });
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  assert.deepEqual(v.adjusted, []);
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
  assert.match(v.notes[0], /read as THB/);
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

test('the card path reads an estCost as the estimate it is', () => {
  const r = TL.validateTripAction({ op: 'add', item: { type: 'activity', title: 'A', startDate: '2027-01-14', estCost: 15, estCostCurrency: 'JPY' } }, emptyTrip());
  assert.equal(r.ok, true);
  assert.equal(r.proposal.display.estCost, 15);
  assert.equal(r.proposal.display.estCostCurrency, 'JPY');
});

// ======================================================================
// Round 2 (owner review of PR #697): atomicity, duplicates, provenance,
// replace mode, text limits, schedule checks, the prompt, real-shaped replies.
// Every expected value below is written out by hand from the input the test
// builds; none is read back from the planner.
// ======================================================================

const AI = path.join(FIX, 'ai-replies');
const aiReply = name => fs.readFileSync(path.join(AI, name), 'utf8');

// The trip after an import, applied the way the app applies it: drop the
// removed ids, append the new raws. Used to compare WHOLE trips.
const applied = (trip, plan) => trip.items.filter(it => !plan.removeIds.includes(it.id)).concat(plan.add.map(a => a.raw));
const byIdJson = items => new Map(items.map(it => [it.id, JSON.stringify(it)]));

const kyotoTrip = (extra = []) => ({ currency: 'USD', items: [
  { id: 'stay', type: 'stay', title: 'Cross Hotel Kyoto', location: 'Kyoto', startDate: '2027-01-10', endDate: '2027-01-20', status: 'booked', confirmation: 'C1' },
  ...extra,
] });
const act = (id, title, date, time, over = {}) => ({ id, type: 'activity', title, location: 'Kyoto', startDate: date, startTime: time, status: 'to-book', ...over });
const plan = (trip, list, opts) => TL.planAgendaImport(trip, list.map(item => ({ op: 'add', item })), opts);

test('atomicity: one invalid item blocks everything, however many valid, duplicate or conflicting items sit beside it', () => {
  const trip = kyotoTrip([act('a', 'Nishiki Market', '2027-01-14', '10:00')]);
  const p = plan(trip, [
    { type: 'activity', title: 'Valid', startDate: '2027-01-14', startTime: '12:00' },
    { type: 'activity', title: 'Nishiki Market', location: 'Kyoto', startDate: '2027-01-14', startTime: '10:00' },
    { type: 'stay', title: 'Other hotel', startDate: '2027-01-14', endDate: '2027-01-15' },
    { type: 'activity', title: 'Bad', startDate: '2027-01-32' },
  ]);
  assert.equal(p.ok, false);
  assert.equal(p.ready, false);
  assert.deepEqual(p.add, []);
  assert.deepEqual(p.removeIds, []);
  assert.deepEqual(p.invalid.map(x => x.index), [3]);
});

test('atomicity: anything left out needs approval of exactly that outcome; exact duplicates alone do not', () => {
  const trip = kyotoTrip([act('a', 'Nishiki Market', '2027-01-14', '10:00')]);
  const list = [
    { type: 'activity', title: 'Valid', startDate: '2027-01-14', startTime: '12:00' },
    { type: 'activity', title: 'Nishiki Market', location: 'Kyoto', startDate: '2027-01-14', startTime: '10:00' },
  ];
  const onlyDup = plan(trip, list);
  assert.equal(onlyDup.ready, true, 'an exact duplicate is skipped without asking');
  assert.deepEqual(onlyDup.approvalRequired, []);

  const mixed = [...list,
    { type: 'stay', title: 'Other hotel', startDate: '2027-01-14', endDate: '2027-01-15' },
    { type: 'activity', title: 'Far later', startDate: '2027-03-01' }];
  const p = plan(trip, mixed);
  assert.equal(p.ok, true);
  assert.equal(p.ready, false, 'a conflict and an out-of-range item are held, so the import waits for approval');
  assert.deepEqual(p.add.map(a => a.raw.title), ['Valid']);
  assert.equal(p.conflicts.length, 1);
  assert.equal(p.outside.length, 1);
  assert.match(p.approvalRequired[0], /2 items are left out/);
  // the summary's prediction is the stored result
  assert.equal(p.finalCount, 2 + 1);
  assert.equal(applied(trip, p).length, p.finalCount);
  const approved = plan(trip, mixed, { approved: true });
  assert.equal(approved.ready, true);
  // the approval key names exactly what is left out, so another outcome is another key
  assert.notEqual(TL.agendaApprovalKey(p), TL.agendaApprovalKey(plan(trip, mixed, { includeOutside: true })));
});

test('replace: identical items are kept in place, not deleted and re-added', () => {
  const trip = kyotoTrip([act('k', 'Kinkaku-ji', '2027-01-15', '14:00'), act('x', 'Old idea', '2027-01-15', '16:00')]);
  const p = plan(trip, [{ type: 'activity', title: 'Kinkaku-ji', location: 'Kyoto', startDate: '2027-01-15', startTime: '14:00' }], { mode: 'replace' });
  assert.deepEqual(p.removeIds, ['x']);
  assert.deepEqual(p.add, []);
  const after = applied(trip, p);
  assert.deepEqual(after.map(i => i.id), ['stay', 'k']);
});

test('replace: a modified version (new time, or the same id with new details) replaces the old one, never doubles it', () => {
  const trip = kyotoTrip([act('k', 'Kinkaku-ji', '2027-01-15', '09:00'), act('t', 'Tea', '2027-01-15', '11:00')]);
  const p = plan(trip, [
    { type: 'activity', title: 'Kinkaku-ji', location: 'Kyoto', startDate: '2027-01-15', startTime: '15:00' },
    { id: 't', type: 'activity', title: 'Tea ceremony at Camellia', location: 'Kyoto', startDate: '2027-01-16', startTime: '11:00' },
  ], { mode: 'replace' });
  assert.deepEqual(p.removeIds.sort(), ['k', 't']);
  assert.deepEqual(p.add.map(a => [a.raw.title, a.raw.startDate, a.raw.startTime]),
    [['Kinkaku-ji', '2027-01-15', '15:00'], ['Tea ceremony at Camellia', '2027-01-16', '11:00']]);
  const after = applied(trip, p);
  assert.equal(after.filter(i => i.title === 'Kinkaku-ji').length, 1);
});

test('replace: a mixture of duplicates and new items removes only the plans not repeated', () => {
  const trip = kyotoTrip([act('d', 'Nishiki Market', '2027-01-14', '10:00'), act('x', 'Old lunch', '2027-01-14', '12:00')]);
  const p = plan(trip, [
    { type: 'activity', title: 'Nishiki Market', startDate: '2027-01-14', startTime: '10:00' },
    { type: 'activity', title: 'New lunch', startDate: '2027-01-14', startTime: '12:30' },
  ], { mode: 'replace' });
  assert.deepEqual(p.removeIds, ['x']);
  assert.deepEqual(p.add.map(a => a.raw.title), ['New lunch']);
});

test('replace: an invalid item stops the whole replace; a conflicting one keeps its date intact', () => {
  const trip = kyotoTrip([act('x', 'Old plan', '2027-01-14', '12:00'), act('y', 'Other old plan', '2027-01-16', '12:00')]);
  const invalid = plan(trip, [
    { type: 'activity', title: 'New', startDate: '2027-01-14', startTime: '12:00' },
    { type: 'activity', title: 'Broken', startDate: 'tomorrow' },
  ], { mode: 'replace' });
  assert.equal(invalid.ok, false);
  assert.deepEqual(invalid.removeIds, []);
  // the only entry for the 16th is a conflict: nothing goes in on the 16th,
  // so nothing on the 16th comes out
  const conflicted = plan(trip, [
    { type: 'activity', title: 'New', startDate: '2027-01-14', startTime: '12:00' },
    { type: 'stay', title: 'Second hotel', startDate: '2027-01-16', endDate: '2027-01-17' },
  ], { mode: 'replace', approved: true });
  assert.deepEqual(conflicted.removeIds, ['x']);
  assert.ok(applied(trip, conflicted).some(i => i.id === 'y'));
});

test('replace: a possible duplicate held for review keeps the item it may duplicate', () => {
  const trip = kyotoTrip([act('f', 'Fushimi Inari', '2027-01-14', '08:00'), act('x', 'Old plan', '2027-01-14', '15:00')]);
  const p = plan(trip, [
    { type: 'activity', title: 'Fushimi Inari Taisha', location: 'Kyoto', startDate: '2027-01-14', startTime: '08:15' },
    { type: 'activity', title: 'Gion walk', location: 'Kyoto', startDate: '2027-01-14', startTime: '19:00' },
  ], { mode: 'replace', approved: true });
  assert.equal(p.possible.length, 1);
  assert.deepEqual(p.removeIds, ['x'], 'Fushimi Inari stays: its maybe-replacement was not added');
  assert.ok(applied(trip, p).some(i => i.id === 'f'));
});

test('replace: importing the same replacement twice changes nothing the second time', () => {
  const trip = kyotoTrip([act('x', 'Old plan', '2027-01-14', '12:00')]);
  const list = [{ type: 'activity', title: 'New plan', location: 'Kyoto', startDate: '2027-01-14', startTime: '12:30' }];
  const first = plan(trip, list, { mode: 'replace' });
  const after = { ...trip, items: applied(trip, first).map((it, i) => ({ id: it.id || `n${i}`, status: 'to-book', ...it })) };
  const second = plan(after, list, { mode: 'replace' });
  assert.deepEqual(second.removeIds, []);
  assert.deepEqual(second.add, []);
  assert.equal(second.duplicates.length, 1);
});

test('replace: an overnight import replaces its START date only; the next date keeps its plans', () => {
  const trip = kyotoTrip([act('a', 'Evening plan', '2026-12-31', '18:00'), act('b', 'New Year breakfast', '2027-01-01', '09:00')]);
  const p = plan(trip, [{ type: 'activity', title: 'Bell ringing', location: 'Kyoto', startDate: '2026-12-31', startTime: '22:00', endTime: '01:00' }], { mode: 'replace', includeOutside: true });
  assert.equal(p.add[0].raw.endDate, '2027-01-01');
  assert.deepEqual(p.removeIds, ['a']);
});

test('replace: nonconsecutive dates replace those dates and nothing between them', () => {
  const trip = kyotoTrip([act('a', 'A', '2027-01-11', '10:00'), act('b', 'B', '2027-01-12', '10:00'), act('c', 'C', '2027-01-13', '10:00')]);
  const p = plan(trip, [
    { type: 'activity', title: 'New 11', startDate: '2027-01-11', startTime: '11:00' },
    { type: 'activity', title: 'New 13', startDate: '2027-01-13', startTime: '11:00' },
  ], { mode: 'replace' });
  assert.deepEqual(p.removeIds.sort(), ['a', 'c']);
});

test('replace: a booked event, unbooked transport and a stay on a replaced date are all kept', () => {
  const trip = kyotoTrip([
    act('show', 'Kabuki', '2027-01-14', '20:00', { status: 'booked' }),
    { id: 'train', type: 'transport', title: 'Kyoto to Nara', startDate: '2027-01-14', startTime: '07:00', status: 'to-book' },
    { id: 'leg', type: 'local', title: 'Taxi', startDate: '2027-01-14', startTime: '19:30', status: 'to-book', confirmation: 'TX1' },
    act('plan', 'Plan', '2027-01-14', '13:00'),
  ]);
  const before = byIdJson(trip.items);
  const p = plan(trip, [{ type: 'activity', title: 'New', location: 'Kyoto', startDate: '2027-01-14', startTime: '13:30' }], { mode: 'replace' });
  assert.deepEqual(p.removeIds, ['plan']);
  const after = byIdJson(applied(trip, p));
  for (const id of ['stay', 'show', 'train', 'leg']) assert.equal(after.get(id), before.get(id), id);
});

test('replace: an existing item spanning several dates is judged by its START date', () => {
  const trip = kyotoTrip([
    act('span-in', 'Two-day course', '2027-01-14', '09:00', { endDate: '2027-01-15' }),
    act('span-from-before', 'Retreat', '2027-01-13', '09:00', { endDate: '2027-01-15' }),
  ]);
  const p = plan(trip, [{ type: 'activity', title: 'New', startDate: '2027-01-14', startTime: '15:00' }], { mode: 'replace' });
  assert.deepEqual(p.removeIds, ['span-in']);
});

test('duplicates, false negatives caught: run-together, accented, "&", mapsQuery and place IDs', () => {
  const at = (title, over = {}) => ({ type: 'activity', title, location: 'Kyoto', startDate: '2027-01-14', startTime: '10:00', ...over });
  const exact = [
    [at('Kinkaku-ji'), at('Kinkakuji')],
    [at('Sensō-ji'), at('SENSO-JI')],
    [at('Café & Bar Lucky'), at('Cafe and Bar Lucky')],
    [at('Dinner: Saba'), at('Saba', { meal: 'dinner' })],
    [at('Golden Pavilion', { mapsQuery: 'Kinkaku-ji Kyoto' }), at('Kinkaku-ji', { mapsQuery: 'kinkaku-ji, Kyoto' })],
    [at('Place A', { place: { id: 'P1' } }), at('Place B', { place: { id: 'P1' } })],
    [at('Untimed', { startTime: '' }), at('Untimed')],
  ];
  for (const [a, b] of exact) assert.equal(TL.agendaMatch(a, b) && TL.agendaMatch(a, b).kind, 'exact', `${a.title} / ${b.title}`);
  const possible = [
    [at('Fushimi Inari'), at('Fushimi Inari Taisha')],
    [at('Fushimi Inari'), at('Fushimi Inari Shrine', { startTime: '10:40' })],
    [at('Kinkakuji'), at('Kinkaku-ji Temple')],
    [at('Kinkaku-ji'), at('Kinkaku-ji', { startTime: '10:30' })],
    [at('Spot one', { place: { id: 'A', lat: 35.0, lon: 135.7 } }), at('Spot two', { place: { id: 'B', lat: 35.0005, lon: 135.7 } })],
  ];
  for (const [a, b] of possible) assert.equal(TL.agendaMatch(a, b) && TL.agendaMatch(a, b).kind, 'possible', `${a.title} / ${b.title}`);
});

test('duplicates, false positives avoided: repeat visits, other days, other cities, numbered names, short words', () => {
  const at = (title, over = {}) => ({ type: 'activity', title, location: 'Kyoto', startDate: '2027-01-14', startTime: '10:00', ...over });
  const none = [
    [at('Ichiran'), at('Ichiran', { startDate: '2027-01-15' })],
    [at('Ichiran', { startTime: '12:00', endTime: '12:45' }), at('Ichiran', { startTime: '19:00' })],
    [at('Ichiran'), at('Ichiran', { location: 'Osaka' })],
    [at('Stop 10'), at('Stop 100')],
    [at('Gate 1'), at('Gate 12')],
    [at('Cafe'), at('Cafe Kitsune')],
    [at('Nishiki Market'), at('Nishiki Market', { type: 'note' })],
    [at('Spot one', { place: { id: 'A', lat: 35.0, lon: 135.7 } }), at('Spot two', { place: { id: 'B', lat: 35.01, lon: 135.7 } })],
  ];
  for (const [a, b] of none) assert.equal(TL.agendaMatch(a, b), null, `${a.title} / ${b.title}`);
});

// Found auditing the import contract, 2026-11-30. Each case is what the
// importer must do by the rule the prompt states, checked on the item it
// returns, not on a count.
test('validator: meal is case-insensitive, an AI cannot record a cancellation, a stay start time is said to be dropped', () => {
  const v = (over, trusted) => TL.validateAgendaItem({ type: 'activity', title: 'Saba', startDate: '2027-01-14', ...over }, 'USD', { trusted });
  // one "Dinner" used to block a whole agenda
  for (const m of ['Dinner', 'DINNER', ' dinner ']) {
    const r = v({ meal: m });
    assert.equal(r.ok, true, m);
    assert.equal(r.raw.meal, 'dinner', m);
  }
  assert.equal(v({ meal: 'Supper' }).ok, false, 'an unknown meal is still an error');
  // cancelled from an AI lands as To book and says so; a trusted export keeps it
  const ai = v({ status: 'cancelled' });
  assert.equal(ai.raw.status, 'to-book');
  assert.ok(ai.adjusted.some(t => /was marked cancelled/.test(t)), ai.adjusted.join(' | '));
  assert.equal(v({ status: 'canceled' }).raw.status, 'to-book', 'the US spelling too');
  assert.equal(v({ status: 'cancelled' }, true).raw.status, 'cancelled');
  assert.equal(v({ status: 'decide' }).raw.status, 'decide');
  // a stay's start time is not kept, and the summary says so
  const stay = TL.validateAgendaItem({ type: 'stay', title: 'Hotel', startDate: '2027-01-14', endDate: '2027-01-15', startTime: '15:00' }, 'USD');
  assert.equal(stay.raw.startTime, undefined);
  assert.ok(stay.notes.some(t => /no start time .* 15:00 is not kept/.test(t)), stay.notes.join(' | '));
});

test('the agenda copy prompt offers adds only; the general assistant contract still offers update and remove', () => {
  const trip = exportTrip();
  const agenda = TL.buildAssistPackage({ trip, focusDate: '2027-01-14', request: 'plan it', mode: 'agenda' });
  assert.match(agenda, /no "update", "remove" or "group"/);
  assert.doesNotMatch(agenda, /"op":"update"/);
  assert.doesNotMatch(agenda, /"op":"remove"/);
  const general = TL.buildAssistPackage({ trip, focusDate: '2027-01-14', request: 'plan it' });
  assert.match(general, /"op":"update"/);
});

// Owner report, 2026-11-30: "Bang Niang Market" 17:00-18:00 and "Bang Niang
// Market - street food" 18:00-19:30 (dinner at the market straight after
// browsing it) was held as a possible duplicate, so the default press left the
// dinner out. Two real spans that do not overlap are a sequence; the hour
// window is only for an entry whose length is unknown. Neighbours on both
// sides of the boundary, derived from that rule, not from the engine.
test('duplicates: back-to-back spans are a sequence; an overlap or an unknown length is still held', () => {
  const at = (title, s, e, over = {}) => ({ type: 'activity', title, location: 'Khao Lak', startDate: '2027-01-20', startTime: s, ...(e ? { endTime: e } : {}), ...over });
  const market = at('Bang Niang Market', '17:00', '18:00');
  const kind = (a, b) => { const m = TL.agendaMatch(a, b); return m ? m.kind : null; };
  // the report itself, both orders
  assert.equal(kind(market, at('Bang Niang Market \u2014 street food', '18:00', '19:30', { meal: 'dinner' })), null);
  assert.equal(kind(at('Bang Niang Market \u2014 street food', '18:00', '19:30'), market), null);
  // a gap inside the old hour window, still two real spans
  assert.equal(kind(at('Bang Niang Market', '17:00', '17:30'), at('Bang Niang Market food', '17:45', '18:30')), null);
  // one minute of overlap: held
  assert.equal(kind(market, at('Bang Niang Market \u2014 street food', '17:59', '19:30')), 'possible');
  // the later entry has no end: its length is unknown, so the hour window holds it
  assert.equal(kind(market, at('Bang Niang Market \u2014 street food', '18:00')), 'possible');
  assert.equal(kind(at('Bang Niang Market', '17:00'), at('Bang Niang Market \u2014 street food', '18:00', '19:30')), 'possible');
  // ...and past the hour it is a repeat visit even then
  assert.equal(kind(at('Bang Niang Market', '17:00'), at('Bang Niang Market \u2014 street food', '18:01')), null);
  // the same start is still an exact duplicate, spans or not
  assert.equal(kind(market, at('Bang Niang Market', '17:00', '18:30')), 'exact');
});

test('a possible duplicate is shown and held for a decision, never silently dropped; ticking it adds it', () => {
  const trip = kyotoTrip([act('f', 'Fushimi Inari', '2027-01-14', '08:00')]);
  const list = [{ type: 'activity', title: 'Fushimi Inari Taisha', location: 'Kyoto', startDate: '2027-01-14', startTime: '08:00' }];
  const held = plan(trip, list);
  assert.equal(held.possible.length, 1);
  assert.match(held.possible[0].reason, /may be "Fushimi Inari", already in the trip \(a name inside the other\)/);
  assert.equal(held.ready, false);
  const added = plan(trip, list, { addPossible: [0] });
  assert.equal(added.add.length, 1);
  assert.equal(added.ready, true);
});

test('an AI agenda cannot mark bookings, count costs as spent, or set codes and places', () => {
  const { plan: p } = readAndPlan(aiReply('fabricated-booking.txt'), exportTrip());
  assert.equal(p.ready, true);
  assert.equal(p.trusted, false);
  const [kikunoi, maiko, sake] = p.add.map(a => a.raw);
  assert.equal(kikunoi.status, 'to-book');
  assert.equal(kikunoi.cost, undefined);
  assert.equal(kikunoi.estCost, 38000);
  assert.equal(kikunoi.estCostCurrency, 'JPY');
  assert.equal(kikunoi.confirmation, undefined);
  assert.match(kikunoi.details, /Reference given in the pasted reply \(not verified\): KIK-55821/);
  assert.equal(kikunoi.place, undefined);
  assert.equal(kikunoi.payment, undefined);
  assert.equal(maiko.status, 'to-book');
  assert.equal(maiko.estCost, 5000);
  assert.match(maiko.details, /Price given in the pasted reply \(not confirmed\): 5500 JPY/);
  assert.equal(sake.status, 'decide');
  assert.equal(p.adjusted.length, 7);
  assert.deepEqual(p.ignored, [['rating', 1], ['reviews', 1], ['googleRating', 1]]);
});

test('trusted restore keeps the booked status, cost, code and place of the traveller\'s own export', () => {
  const data = JSON.parse(EXPORT_TEXT);
  const own = data.trip.items.find(i => i.confirmation);
  const copy = { ...own, id: 'other-id', startDate: '2027-02-10', endDate: '2027-02-12', title: 'Restored hotel' };
  data.trip.items = [copy];
  const text = JSON.stringify(data);
  const trusted = readAndPlan(text, emptyTrip(), { trusted: true }).plan.add[0].raw;
  assert.equal(trusted.status, 'booked');
  assert.equal(trusted.cost, own.cost);
  assert.equal(trusted.confirmation, own.confirmation);
  assert.deepEqual(trusted.place, own.place);
  const ai = readAndPlan(text, emptyTrip()).plan.add[0].raw;
  assert.equal(ai.status, 'to-book');
  assert.equal(ai.cost, undefined);
});

test('details up to 5,000 characters import whole; beyond that the exact lost ending is shown and needs approval', () => {
  assert.equal(TL.DETAILS_MAX, 5000);
  const at = n => ({ type: 'activity', title: 'Long', startDate: '2027-01-14', details: 'a'.repeat(n - 4) + 'TAIL' });
  const fits = plan(emptyTrip(), [at(5000)]);
  assert.equal(fits.ready, true);
  assert.equal(fits.add[0].raw.details.length, 5000);
  const over = plan(emptyTrip(), [at(5003)]);
  assert.equal(over.ready, false);
  assert.deepEqual(over.shortened.map(s => [s.field, s.cap, s.length, s.lost]), [['details', 5000, 5003, 'AIL']]);
  assert.match(over.approvalRequired[0], /1 field is shortened/);
  // a title (like a place, cost note or confirmation) over its cap loses
  // nothing: the field keeps a shortened copy and the whole text goes into
  // details (app.js keepWholeText), so it is a note, not an approval
  const title = plan(emptyTrip(), [{ type: 'activity', title: 'T'.repeat(119) + 'XY', startDate: '2027-01-14' }]);
  assert.deepEqual(title.shortened, []);
  assert.equal(title.ready, true);
  assert.ok(title.notes.some(n => /title is 121 characters, longer than the 120 .* whole text goes into details/.test(n)), title.notes.join(' | '));
});

test('the long Gemini-style details (over the old 500 limit) import whole', () => {
  const { plan: p } = readAndPlan(aiReply('gemini-kyoto.txt'), exportTrip());
  const tofuku = p.add[0].raw;
  assert.equal(tofuku.title, 'Tōfuku-ji', '\\u escapes decode');
  assert.ok(tofuku.details.length > 500 && tofuku.details.length < 5000, String(tofuku.details.length));
  assert.ok(tofuku.details.endsWith('🍵'));
  assert.deepEqual(p.shortened, []);
});

test('schedule overlaps: an activity during a flight and two overlapping spans are found; same start and removed items are not', () => {
  const existing = [
    { id: 'f', type: 'flight', title: 'KIX to BKK', startDate: '2027-01-16', startTime: '11:00', endTime: '15:30', status: 'booked' },
    { id: 'red', type: 'flight', title: 'Red-eye', startDate: '2027-01-17', startTime: '23:00', endDate: '2027-01-18', endTime: '06:00', status: 'booked' },
    act('m', 'Museum', '2027-01-15', '10:00', { endTime: '12:00' }),
    act('gone', 'Removed plan', '2027-01-15', '13:00', { endTime: '14:00' }),
  ];
  const added = [
    { type: 'activity', title: 'Lunch in Osaka', startDate: '2027-01-16', startTime: '12:00', endTime: '13:00' },
    { type: 'activity', title: 'Early breakfast', startDate: '2027-01-18', startTime: '05:00' },
    { type: 'activity', title: 'Market', startDate: '2027-01-15', startTime: '11:00', endTime: '12:30' },
    { type: 'activity', title: 'Same start', startDate: '2027-01-15', startTime: '10:00', endTime: '10:30' },
    { type: 'activity', title: 'Over removed', startDate: '2027-01-15', startTime: '13:30' },
  ];
  const texts = TL.agendaScheduleClashes(existing, added, ['gone']).map(c => c.text);
  assert.equal(texts.length, 3, texts.join(' | '));
  assert.ok(texts.some(t => /"Lunch in Osaka" .* while "KIX to BKK" is under way/.test(t)));
  assert.ok(texts.some(t => /"Early breakfast" .* while "Red-eye" is under way/.test(t)));
  assert.ok(texts.some(t => /"Market" .* starts before "Museum" ends/.test(t)));
  // "Same start" meets Museum only at the identical 10:00 start, which is the
  // issues panel's own warning, and it ends before Market begins
  assert.ok(!texts.some(t => /Same start/.test(t)));
  assert.ok(!texts.some(t => /Over removed/.test(t)));
  // in the air nothing can be a stop on the way
  assert.ok(!texts.some(t => /stop on the way/.test(t)), texts.join(' | '));
});

test('schedule overlaps: a stop during a GROUND transfer may be the plan, so it is asked, not asserted', () => {
  // owner audit 2026-12-09: a viewpoint on the way between two beach towns
  const existing = [{ id: 't', type: 'transport', title: 'Beach Town to Bay Town', startDate: '2027-01-22', startTime: '10:00', endTime: '13:00', status: 'to-book' }];
  const added = [{ type: 'activity', title: 'Cliff Viewpoint', startDate: '2027-01-22', startTime: '11:00', endTime: '11:30' }];
  const [c] = TL.agendaScheduleClashes(existing, added, []);
  assert.match(c.text, /"Cliff Viewpoint" .* while "Beach Town to Bay Town" is under way .*: fine if it is a stop on the way, otherwise one of them needs another time$/);
});

test('prompt drift: every field the copy prompt offers is one the importer stores, with the same enums and limits', () => {
  const offered = TL.assistImportFields().flatMap(f => f[0]);
  for (const name of offered) assert.ok(TL.AGENDA_FIELDS.includes(name), name);
  const text = TL.assistImportFormat();
  assert.ok(text.includes(TL.AGENDA_TYPES.join(', ')));
  for (const meal of ['breakfast', 'brunch', 'lunch', 'dinner', 'drinks', 'cafe', 'snack', 'other']) assert.ok(text.includes(meal), meal);
  for (const [field, cap] of Object.entries(TL.AGENDA_TEXT_CAPS)) {
    if (offered.includes(field)) assert.ok(text.includes(`${cap} characters or shorter`), field);
  }
  for (const s of ['to-book', 'decide']) assert.ok(TL.AGENDA_STATUSES.includes(s));
  // status: the prompt offers exactly the statuses an AI paste keeps unchanged
  for (const s of TL.AGENDA_STATUSES) {
    const kept = TL.validateAgendaItem({ type: 'activity', title: 'X', startDate: '2027-01-14', status: s }, 'USD').raw.status === s;
    assert.equal(text.includes(`"${s}"`), kept, `status ${s}: offered in the prompt exactly when an AI paste keeps it`);
  }
  // the worked example in the prompt imports cleanly as an AI agenda, unchanged
  const m = /```json\n([\s\S]*?)\n```/.exec(text);
  const p = plan(emptyTrip(), JSON.parse(m[1]).tripActions.map(a => a.item));
  assert.equal(p.ready, true);
  assert.deepEqual([p.adjusted, p.shortened, p.notes, p.ignored], [[], [], [], []]);
  assert.equal(p.days, 2);
});

test('the copy prompt states every rule the importer relies on', () => {
  const pkg = TL.buildAssistPackage({ trip: exportTrip(), focusDate: '2027-01-14', request: TL.buildPlanRequest({ date: '2027-01-14' }, exportTrip(), { agenda: true }), mode: 'agenda' });
  const must = [
    /ONE ```json block shaped \{"tripActions":\[\{"op":"add","item":\{\.\.\.\}\}/,  // structure
    /a plain list of item objects is also accepted/,
    /type \(required: one of flight, transport, local, activity, stay, note\)/,     // required + enum
    /may leave out any field that is not required/,
    /LOCAL date and clock time at that place.*no time zones, no UTC and no offsets/, // local time
    /write it as estCost and estCostCurrency\. Never write cost or costCurrency/,     // estimate vs confirmed
    /the next day for an activity that ends after midnight/,                           // overnight
    /A multi-day agenda is one block.*days need not be consecutive/,                   // multi-day
    /Do not add, repeat, move or replace them/,                                        // protection
    /no booked status, no confirmation or reservation code, no Google place ID/,       // invented booking/ids
    /weekly closing days, public holidays and seasonal hours on that date/,            // hours
    /realistic travel time between consecutive stops/,                                 // travel time
    /Give ONE agenda: one item per stop, with no "group" field, no alternatives/,      // no alternatives
  ];
  for (const re of must) assert.match(pkg, re);
  // and nothing in the agenda package contradicts it
  assert.doesNotMatch(pkg, /propose EXACTLY 3 candidates/);
  assert.doesNotMatch(pkg, /give every candidate of that slot the same "group" value/);
  assert.doesNotMatch(pkg, /costCurrency \(a 3-letter code like USD\)/);
  assert.doesNotMatch(TL.buildPlanRequest({ date: '2027-01-14', meals: { breakfast: true, lunch: true, dinner: true } }, exportTrip(), { agenda: true }), /options for each one/);
  // the free assistant and API-key tiers keep their option contract unchanged
  const chat = TL.buildAssistPackage({ trip: exportTrip(), request: 'x', mode: 'plan' });
  assert.match(chat, /propose EXACTLY 3 candidates/);
  assert.match(TL.buildPlanRequest({ date: '2027-01-14' }, exportTrip()), /give me 3 options for each one/);
  assert.equal(TL.buildAssistSystemPrompt({ trip: exportTrip() }).includes('IMPORT FORMAT'), false);
});

test('representative Claude, ChatGPT and Gemini replies import every item on its own date (hand-counted)', () => {
  const cases = [
    ['claude-kyoto.txt', 9, { '2027-01-14': 5, '2027-01-15': 4 }, 1],
    ['chatgpt-kyoto.txt', 8, { '2027-01-14': 4, '2027-01-15': 4 }, 2],
    ['gemini-kyoto.txt', 6, { '2027-01-14': 2, '2027-01-15': 4 }, 1],
  ];
  for (const [file, n, perDay, blocks] of cases) {
    const { combined, plan: p } = readAndPlan(aiReply(file), exportTrip());
    assert.equal(combined.blocks, blocks, file);
    assert.equal(p.ready, true, file);
    assert.equal(p.add.length, n, file);
    for (const [d, k] of Object.entries(perDay)) assert.equal(p.add.filter(a => a.raw.startDate === d).length, k, `${file} ${d}`);
  }
  const claude = readAndPlan(aiReply('claude-kyoto.txt'), exportTrip()).plan.add.map(a => a.raw);
  assert.equal(claude[3].title, 'Kiyomizu-dera (清水寺)');
  assert.match(claude[3].details, /the "jump off the stage"/);
  assert.equal(claude[0].details.split('\n').length, 3, 'multiline details keep their line breaks');
  assert.equal(claude[7].title, 'Arashiyama Yoshimura', 'a meal prefix is split off');
  const chatgpt = readAndPlan(aiReply('chatgpt-kyoto.txt'), exportTrip()).plan.add.map(a => a.raw);
  assert.equal(chatgpt[5].title, 'Philosopher’s Path');
  assert.equal(chatgpt[3].endTime, undefined, 'missing optional fields stay missing');
});

test('the maximum documented boundaries: exactly 3,000,000 characters is read, one more is refused', () => {
  const body = JSON.stringify(agenda(10, 2));
  const padded = body + ' '.repeat(TL.AGENDA_MAX_CHARS - body.length);
  assert.equal(padded.length, TL.AGENDA_MAX_CHARS);
  assert.equal(TL.findAgendaPayloads(padded).payloads.length, 1);
  assert.equal(TL.findAgendaPayloads(padded + ' ').tooLarge, true);
});

// ======================================================================
// Round 3: reused ids never reach outside the import's scope without a
// per-item tick; possible duplicates are decided one at a time.
// ======================================================================

const wholeTripAfter = (trip, p) => JSON.stringify(applied(trip, p).filter(it => it.id).sort((a, b) => a.id.localeCompare(b.id)));
const untouchedExcept = (trip, p, changedIds) => {
  const after = byIdJson(applied(trip, p));
  for (const it of trip.items) if (!changedIds.includes(it.id)) assert.equal(after.get(it.id), JSON.stringify(it), `${it.id} unchanged`);
};

test('reused id, Add only: an existing id from another date is a conflict and changes nothing', () => {
  const trip = kyotoTrip([act('k', 'Kinkaku-ji', '2027-01-12', '10:00')]);
  const p = plan(trip, [{ id: 'k', type: 'activity', title: 'Kinkaku-ji', location: 'Kyoto', startDate: '2027-01-15', startTime: '14:00' }]);
  assert.equal(p.conflicts.length, 1);
  assert.match(p.conflicts[0].reason, /Add only never changes an existing item/);
  assert.deepEqual([p.add, p.removeIds], [[], []]);
  untouchedExcept(trip, p, []);
});

test('reused id, Replace: an unbooked plan on a date OUTSIDE the import is a held move, untouched until ticked', () => {
  const trip = kyotoTrip([act('k', 'Kinkaku-ji', '2027-01-12', '10:00'), act('x', 'Old plan', '2027-01-15', '09:00')]);
  const list = [{ id: 'k', type: 'activity', title: 'Kinkaku-ji', location: 'Kyoto', startDate: '2027-01-15', startTime: '14:00' }];
  const held = plan(trip, list, { mode: 'replace' });
  assert.equal(held.moves.length, 1);
  assert.match(held.moves[0].reason, /would move "Kinkaku-ji" from 2027-01-12, a date this import does not cover, to 2027-01-15/);
  assert.equal(held.ready, false);
  assert.deepEqual(held.removeIds, [], 'nothing on the 12th or the 15th is removed while the move waits');
  untouchedExcept(trip, held, []);
  const moved = plan(trip, list, { mode: 'replace', allowMoves: [0] });
  assert.deepEqual(moved.moves, []);
  assert.deepEqual(moved.removeIds.sort(), ['k', 'x']);
  assert.deepEqual(moved.add.map(a => [a.raw.startDate, a.raw.startTime]), [['2027-01-15', '14:00']]);
  untouchedExcept(trip, moved, ['k', 'x']);
});

test('reused id, Replace: an in-scope unbooked plan (on one of the import dates) is replaced without a move tick', () => {
  const trip = kyotoTrip([act('k', 'Kinkaku-ji', '2027-01-15', '10:00')]);
  const p = plan(trip, [{ id: 'k', type: 'activity', title: 'Kinkaku-ji', location: 'Kyoto', startDate: '2027-01-15', startTime: '14:00' }], { mode: 'replace' });
  assert.deepEqual([p.moves.length, p.removeIds, p.ready], [0, ['k'], true]);
});

test('reused id, Replace: a protected item, or a different type, is a conflict that no tick can override', () => {
  const trip = kyotoTrip([
    act('b', 'Booked show', '2027-01-15', '20:00', { status: 'booked' }),
    { id: 'tr', type: 'transport', title: 'Kyoto to Nara', startDate: '2027-01-15', startTime: '08:00', status: 'to-book' },
    act('a', 'Unbooked plan', '2027-01-15', '10:00'),
  ]);
  const list = [
    { id: 'b', type: 'activity', title: 'Changed show', startDate: '2027-01-15', startTime: '21:00' },
    { id: 'tr', type: 'transport', title: 'Kyoto to Nara by bus', startDate: '2027-01-15', startTime: '08:30' },
    { id: 'a', type: 'note', title: 'Now a note', startDate: '2027-01-15' },
  ];
  const p = plan(trip, list, { mode: 'replace', allowMoves: [0, 1, 2], addPossible: [0, 1, 2], approved: true });
  assert.equal(p.conflicts.length, 3);
  assert.match(p.conflicts[0].reason, /protected/);
  assert.match(p.conflicts[1].reason, /protected/);
  assert.match(p.conflicts[2].reason, /different type \(activity there, note here\)/);
  assert.deepEqual([p.add, p.removeIds], [[], []]);
  untouchedExcept(trip, p, []);
});

test('reused id claimed twice in one paste: the second is a conflict, the existing item is replaced once', () => {
  const trip = kyotoTrip([act('k', 'Kinkaku-ji', '2027-01-15', '10:00')]);
  const p = plan(trip, [
    { id: 'k', type: 'activity', title: 'Kinkaku-ji', location: 'Kyoto', startDate: '2027-01-15', startTime: '14:00' },
    { id: 'k', type: 'activity', title: 'Kinkaku-ji again', location: 'Kyoto', startDate: '2027-01-15', startTime: '16:00' },
  ], { mode: 'replace', approved: true });
  assert.equal(p.conflicts.length, 1);
  assert.match(p.conflicts[0].reason, /reuses the id that item 1 in this paste already uses/);
  assert.deepEqual(p.removeIds, ['k']);
  assert.equal(p.add.length, 1);
});

test('an intentional reschedule: the same activity moved to an import date is a move the traveller ticks', () => {
  const trip = kyotoTrip([act('t', 'Tea ceremony', '2027-01-13', '11:00')]);
  const list = [{ id: 't', type: 'activity', title: 'Tea ceremony', location: 'Kyoto', startDate: '2027-01-15', startTime: '11:00' }];
  assert.equal(plan(trip, list, { mode: 'replace' }).moves.length, 1);
  const done = plan(trip, list, { mode: 'replace', allowMoves: [0] });
  assert.equal(wholeTripAfter(trip, done).includes('"startDate":"2027-01-13"') && wholeTripAfter(trip, done).includes('Tea ceremony","location":"Kyoto","startDate":"2027-01-13"'), false);
  assert.deepEqual(applied(trip, done).filter(i => i.title === 'Tea ceremony').map(i => i.startDate), ['2027-01-15']);
});

test('possible duplicates are decided one by one: ticking one adds that one only', () => {
  const trip = kyotoTrip([act('f', 'Fushimi Inari', '2027-01-14', '08:00'), act('k', 'Kinkakuji', '2027-01-15', '14:00')]);
  const list = [
    { type: 'activity', title: 'Fushimi Inari Taisha', location: 'Kyoto', startDate: '2027-01-14', startTime: '08:10' },
    { type: 'activity', title: 'Kinkaku-ji Temple', location: 'Kyoto', startDate: '2027-01-15', startTime: '14:10' },
    { type: 'activity', title: 'Gion walk', location: 'Kyoto', startDate: '2027-01-14', startTime: '19:00' },
  ];
  const both = plan(trip, list);
  assert.deepEqual(both.possible.map(x => x.index), [0, 1]);
  const one = plan(trip, list, { addPossible: [0] });
  assert.deepEqual(one.add.map(a => a.raw.title), ['Fushimi Inari Taisha', 'Gion walk'], 'the legitimate one goes in under its own name');
  assert.deepEqual(one.possible.map(x => x.index), [1]);
  assert.equal(one.ready, false, 'the other is still held, so the rest still needs approval');
  const all = plan(trip, list, { addPossible: [0, 1] });
  assert.equal(all.ready, true);
  assert.equal(all.finalCount, trip.items.length + 3);
  untouchedExcept(trip, all, []);
});

test('the approval key changes with the mode, the trust choice, the per-item decisions and what would be removed', () => {
  const trip = kyotoTrip([act('f', 'Fushimi Inari', '2027-01-14', '08:00'), act('x', 'Old', '2027-01-14', '12:00')]);
  const list = [{ type: 'activity', title: 'Fushimi Inari Taisha', location: 'Kyoto', startDate: '2027-01-14', startTime: '08:10' },
    { type: 'activity', title: 'New', startDate: '2027-01-14', startTime: '13:00' },
    { type: 'activity', title: 'Far', startDate: '2027-03-01' }];
  const keys = [
    plan(trip, list), plan(trip, list, { mode: 'replace' }), plan(trip, list, { trusted: true }),
    plan(trip, list, { addPossible: [0] }), plan({ ...trip, items: trip.items.slice(0, 1) }, list, { mode: 'replace' }),
  ].map(TL.agendaApprovalKey);
  assert.equal(new Set(keys).size, keys.length, keys.join('\n'));
});

test('a title too long for a summary line is cut with an ellipsis, never mid-word without one', () => {
  const long = 'Tonsai Pier — afternoon Maya Bay and snorkeling longtail tour';
  const texts = TL.agendaScheduleClashes(
    [{ id: 'm', type: 'activity', title: 'Monkey Beach', startDate: '2027-01-27', startTime: '14:00', endTime: '16:30' }],
    [{ type: 'activity', title: long, startDate: '2027-01-27', startTime: '13:30', endTime: '18:30' }], []).map(c => c.text);
  assert.equal(texts.length, 1, texts.join(' | '));
  assert.ok(texts[0].includes(long.slice(0, 59).trimEnd() + '…"'), texts[0]);
  assert.ok(!texts[0].includes('longtail tou"'), texts[0]);
});
