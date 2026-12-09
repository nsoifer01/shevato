// Planning state is not booking status (2026-12-09).
//
// `plan` ('optional' | 'conditional' | 'alternative', absent = planned),
// `planGroup` and `planActive` say whether an activity is going to HAPPEN;
// `status` says whether it is booked, and `noBooking` (on a To book item) says
// nothing needs booking at all. Every expected value below is written by hand
// from those rules (an invented island trip: two alternative boat trips for
// one day, a weather-dependent beach club, optional evening bars), never read
// back from the engine. The app paths run through the shipped app.js
// (app-harness) and are read back from storage, the HTML it wrote, the files
// it downloaded and the text it copied.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { bootApp, makeStorage, target, LS_KEY, dbOf, legacySources } from './app-harness.mjs';

const TL = createRequire(import.meta.url)('../js/trip-logic.js');

const act = (over) => ({
  type: 'activity', title: 'x', location: 'Vela', startDate: '2027-07-14', endDate: '', startTime: '', endTime: '',
  status: 'to-book', cost: null, costNote: '', details: '', createdAt: '2027-01-01T00:00:00.000Z', ...over,
});

// One island day. Money, in USD: planned and booked 100 (the ferry), a booked
// OPTIONAL bar that is off the plan (30, paid), an unbooked optional bar (50),
// boat A chosen (80) and boat B not chosen (120), and a conditional beach club
// not activated (40).
function islandItems() {
  return [
    act({ id: 'ferry', type: 'local', title: 'Ferry to Vela', startTime: '08:00', status: 'booked', cost: 100, costCurrency: 'USD' }),
    act({ id: 'boatA', title: 'Sea caves boat trip', startTime: '10:00', plan: 'alternative', planGroup: 'Boat day', planActive: true, cost: 80, costCurrency: 'USD' }),
    act({ id: 'boatB', title: 'Snorkel catamaran', startTime: '10:00', plan: 'alternative', planGroup: 'Boat day', cost: 120, costCurrency: 'USD' }),
    act({ id: 'club', title: 'Beach club afternoon', startTime: '15:00', plan: 'conditional', cost: 40, costCurrency: 'USD' }),
    act({ id: 'bar1', title: 'Harbour wine bar', startTime: '21:00', plan: 'optional', status: 'booked', cost: 30, costCurrency: 'USD' }),
    act({ id: 'bar2', title: 'Rooftop cocktail bar', startTime: '22:00', plan: 'optional', cost: 50, costCurrency: 'USD' }),
  ];
}
const islandTrip = (items = islandItems()) => ({ id: 'T', name: 'Island summer', currency: 'USD', budget: null, visaExtras: [], items });
const seed = (trips) => makeStorage({ [LS_KEY]: dbOf(trips) });
const stored = (storage) => storage.json(LS_KEY).trips[0];
const byId = (t, id) => t.items.find((i) => i.id === id);
const chipValue = (app, key) => {
  const m = new RegExp(`<div class="k">${key}</div><div class="v">([^<]*)`).exec(app.$('#summary').innerHTML);
  return m ? m[1] : null;
};
const boardClick = (app, act, id) => {
  const row = target({ dataset: { id } });
  const btn = target({ dataset: { act, id }, matches: ['button[data-act]'], closest: { '.tp-row': row } });
  return Promise.all(app.$('#board').dispatch('click', { target: btn }));
};

// ---- 1. the model ---------------------------------------------------------
test('absent plan is planned; an off-plan activity is on only when activated; other types ignore it', () => {
  assert.equal(TL.isPlanOn(act({})), true, 'a record saved before the field existed is planned');
  assert.equal(TL.isPlanOn(act({ plan: 'optional' })), false);
  assert.equal(TL.isPlanOn(act({ plan: 'optional', planActive: true })), true);
  assert.equal(TL.isPlanOn(act({ plan: 'conditional' })), false);
  assert.equal(TL.isPlanOn(act({ plan: 'alternative' })), false);
  assert.equal(TL.isPlanOn(act({ plan: 'maybe' })), true, 'a value the app does not know is planned');
  assert.equal(TL.isPlanOn(act({ type: 'stay', plan: 'optional' })), true, 'a stay is always planned');
  assert.equal(TL.planLabel(act({})), '');
  assert.equal(TL.planLabel(act({ plan: 'optional' })), 'Optional, not on the plan');
  assert.equal(TL.planLabel(act({ plan: 'alternative', planActive: true })), 'Alternative, chosen');
});

test('route: an off-plan activity is not a stop until it is activated (isRouteStop)', () => {
  assert.equal(TL.isRouteStop(act({ plan: 'optional' })), false);
  assert.equal(TL.isRouteStop(act({ plan: 'optional', planActive: true })), true);
  assert.equal(TL.isRouteStop(act({ plan: 'alternative', planActive: true })), true);
  assert.equal(TL.isRouteStop(act({ plan: 'alternative' })), false);
  assert.equal(TL.isRouteStop(act({})), true);
  assert.equal(TL.isRouteStop(act({ plan: 'optional', planActive: true, status: 'cancelled' })), false);
});

test('alternatives: one chosen per group (named group, or the same day when blank); keepId wins; junk goes', () => {
  const items = [
    act({ id: 'a', plan: 'alternative', planGroup: 'Boats', planActive: true }),
    act({ id: 'b', plan: 'alternative', planGroup: ' boats ', planActive: true }),
    act({ id: 'c', plan: 'alternative', planActive: true, startDate: '2027-07-15' }),
    act({ id: 'd', plan: 'alternative', planActive: true, startDate: '2027-07-15' }),
    act({ id: 'e', plan: 'alternative', planActive: true, startDate: '2027-07-16' }),
    act({ id: 'f', plan: 'someday', planActive: 'yes', planGroup: 7 }),
  ];
  const changed = TL.normalizePlanFields(items);
  assert.deepEqual(items.filter((i) => i.planActive === true).map((i) => i.id), ['a', 'c', 'e'], 'first chosen per group stays');
  assert.equal(changed, 3, 'b, d and the junk record f changed');
  assert.deepEqual(Object.keys(items[5]).filter((k) => k.startsWith('plan')), [], 'junk plan fields are removed');
  const again = [act({ id: 'a', plan: 'alternative', planActive: true }), act({ id: 'b', plan: 'alternative', planActive: true })];
  TL.normalizePlanFields(again, 'b');
  assert.deepEqual(again.map((i) => i.planActive === true), [false, true], 'the item just chosen wins');
  assert.equal(TL.normalizePlanFields([act({}), act({ plan: 'optional' })]), 0, 'clean records are not touched');
});

// ---- 2. money -------------------------------------------------------------
test('money: paid is paid whatever the plan; only the chosen alternative counts; tripStats/traveller/cash agree', () => {
  const t = islandTrip();
  // by hand: ferry (planned), boatA (chosen) and bar1 (booked) count
  assert.equal(TL.tripStats(t).planned, 100 + 80 + 30);
  assert.equal(TL.tripStats(t).confirmed, 100 + 30, 'the booked optional bar is confirmed spend');
  const pair = { ...t, travelers: ['Ana', 'Ben'] };
  assert.deepEqual({ ...TL.travelerTotals(pair, null) }, { Ana: 105, Ben: 105 });
  const cash = { ...t, items: t.items.map((i) => ({ ...i, payment: 'cash' })) };
  assert.deepEqual(TL.cashNeeded(cash), [{ currency: 'USD', total: 210 }]);
  assert.deepEqual(t.items.filter(TL.countsTowardPlan).map((i) => i.id), ['ferry', 'boatA', 'bar1']);
});

// ---- 3. warnings ----------------------------------------------------------
test('conflicts: two alternatives at one time never clash; the chosen one still clashes with a planned item', () => {
  const items = [
    act({ id: 'a', title: 'Boat A', startTime: '10:00', plan: 'alternative', planGroup: 'g' }),
    act({ id: 'b', title: 'Boat B', startTime: '10:00', plan: 'alternative', planGroup: 'g' }),
  ];
  assert.deepEqual(TL.sameTimeCollisions(items), []);
  items[0].planActive = true;
  assert.deepEqual(TL.sameTimeCollisions(items), [], 'one chosen, the other is still off the plan');
  items.push(act({ id: 'm', title: 'Market', startTime: '10:00' }));
  assert.deepEqual(TL.sameTimeCollisions(items).map((c) => [c.aId, c.bId].sort()), [['a', 'm']]);
});

test('arrival conflicts ignore an activity that is not on the plan', () => {
  const leg = { id: 'fl', type: 'flight', title: 'Fly to Vela', location: 'Vela', startDate: '2027-07-14', endDate: '2027-07-15',
    startTime: '22:00', endTime: '06:00', status: 'booked', createdAt: '2027-01-01T00:00:00.000Z' };
  const early = act({ id: 'e', title: 'Night swim', location: 'Vela', startDate: '2027-07-14', startTime: '23:00' });
  const planned = TL.arrivalConflicts([leg, early]).map((c) => c.id);
  assert.deepEqual(TL.arrivalConflicts([leg, { ...early, plan: 'optional' }]), []);
  assert.deepEqual(TL.arrivalConflicts([leg, { ...early, plan: 'optional', planActive: true }]).map((c) => c.id), planned);
});

test('booking reminders: no Book-by for off-plan or no-booking items, back once activated', () => {
  const today = '2027-07-01';
  const base = act({ id: 'r', title: 'Boat', bookBy: '2027-07-03' });
  assert.equal(TL.bookingDeadlines([base], today).length, 1);
  assert.deepEqual(TL.bookingDeadlines([{ ...base, plan: 'optional' }], today), []);
  assert.deepEqual(TL.bookingDeadlines([{ ...base, noBooking: true }], today), []);
  assert.equal(TL.bookingDeadlines([{ ...base, plan: 'optional', planActive: true }], today).length, 1);
});

test('Up next skips what is not on the plan', () => {
  const items = [act({ id: 'o', title: 'Bar', startTime: '21:00', plan: 'optional' }), act({ id: 'p', title: 'Dinner', startTime: '22:00' })];
  assert.equal(TL.nextUpEvent(items, '2027-07-14T20:00').id, 'p');
});

// ---- 4. exports -----------------------------------------------------------
test('ICS: an off-plan item is TENTATIVE and named so; no Book-by event; "No booking needed" reads as such', () => {
  const t = islandTrip([
    act({ id: 'o', title: 'Rooftop bar', startTime: '21:00', plan: 'optional', bookBy: '2027-07-10' }),
    act({ id: 'a', title: 'Sea caves', startTime: '10:00', plan: 'alternative', planActive: true }),
    act({ id: 'w', title: 'Old town walk', startTime: '17:00', noBooking: true }),
  ]);
  const ics = TL.buildIcs(t, new Date('2027-01-01T00:00:00Z')).replace(/\r\n /g, '');
  const ev = (uid) => ics.split('BEGIN:VEVENT').find((b) => b.includes(`UID:${uid}@`));
  assert.match(ev('o'), /SUMMARY:Optional: Rooftop bar/);
  assert.match(ev('o'), /STATUS:TENTATIVE/);
  assert.match(ev('o'), /Plan: Optional\\, not on the plan/);
  assert.equal(ics.includes('UID:o-bookby@'), false, 'no deadline event for an off-plan item');
  assert.doesNotMatch(ev('a'), /STATUS:TENTATIVE/);
  assert.match(ev('a'), /SUMMARY:Sea caves/);
  assert.match(ev('a'), /Plan: Alternative\\, chosen/);
  assert.match(ev('w'), /Status: No booking needed/);
});

test('CSV: the plan column is appended and the status reads "No booking needed"', () => {
  const t = islandTrip([act({ id: 'o', title: 'Bar', plan: 'optional' }), act({ id: 'w', title: 'Walk', noBooking: true })]);
  const [head, r1, r2] = TL.buildCsv(t, 'USD', null).split('\n');
  assert.ok(head.endsWith(',category,plan'));
  assert.ok(r1.endsWith(',"","Optional, not on the plan"'), r1);
  assert.ok(r2.endsWith(',"",""'), 'a planned row has an empty plan cell');
  assert.ok(r2.includes(',"No booking needed",'), r2);
});

test('share and assistant projections carry the state; a trip that never used it is unchanged', () => {
  const t = islandTrip();
  const slim = TL.slimTripForShare(t);
  assert.deepEqual(slim.items.map((i) => [i.plan, i.planGroup, i.planActive]), [
    [undefined, undefined, undefined],
    ['alternative', 'Boat day', true], ['alternative', 'Boat day', undefined],
    ['conditional', undefined, undefined], ['optional', undefined, undefined], ['optional', undefined, undefined]]);
  const ai = TL.slimTripForAssistant({ ...t, items: [...t.items, act({ id: 'w', noBooking: true })] });
  assert.equal(ai.items[1].plan, 'alternative');
  assert.equal(ai.items[1].planActive, true);
  assert.equal(ai.items[6].noBooking, true);
  const plain = TL.slimTripForShare(islandTrip([act({ id: 'p', title: 'Plain' })]));
  assert.deepEqual(Object.keys(plain.items[0]), ['id', 'type', 'title', 'location', 'startDate', 'status', 'createdAt'].filter((k) => k in plain.items[0]));
  assert.equal(['plan', 'planGroup', 'planActive', 'noBooking'].some((k) => k in plain.items[0]), false);
});

test('canonical order: plan, planGroup, planActive after meal; noBooking right after status', () => {
  const keys = Object.keys(TL.canonicalItem({ noBooking: true, planActive: true, status: 'to-book', planGroup: 'g', plan: 'alternative', meal: 'drinks', order: 1, id: 'x' }));
  assert.deepEqual(keys, ['id', 'order', 'meal', 'plan', 'planGroup', 'planActive', 'status', 'noBooking']);
});

test('day share text says an item is not on the plan', () => {
  const t = islandTrip();
  const card = TL.dayCards(t).find((c) => c.date === '2027-07-14');
  const text = TL.dayShareText(card, t.items, (d) => d, (x) => x);
  assert.match(text, /Snorkel catamaran, Vela \(Alternative, not chosen\)/);
  assert.match(text, /Sea caves boat trip, Vela \(Alternative, chosen\)/);
  assert.match(text, /Ferry to Vela, Vela$/m);
});

// ---- 5. AI agenda ---------------------------------------------------------
test('agenda import: an AI may say optional/alternative, never chosen and never "no booking needed"; a trusted paste keeps both', () => {
  const input = { type: 'activity', title: 'Snorkel catamaran', startDate: '2027-07-14', plan: 'Alternative', planGroup: 'Boat day', planActive: true, noBooking: true };
  const ai = TL.validateAgendaItem(input, 'USD');
  assert.equal(ai.ok, true);
  assert.equal(ai.raw.plan, 'alternative');
  assert.equal(ai.raw.planGroup, 'Boat day');
  assert.equal('planActive' in ai.raw, false);
  assert.equal('noBooking' in ai.raw, false);
  assert.equal(ai.adjusted.length, 2);
  const own = TL.validateAgendaItem(input, 'USD', { trusted: true });
  assert.equal(own.raw.planActive, true);
  assert.equal(own.raw.noBooking, true);
  assert.equal(TL.validateAgendaItem({ ...input, plan: 'perhaps' }, 'USD').ok, false);
  const stay = TL.validateAgendaItem({ type: 'stay', title: 'H', startDate: '2027-07-14', endDate: '2027-07-15', plan: 'optional' }, 'USD');
  assert.equal(stay.ok, true);
  assert.equal('plan' in stay.raw, false, 'a stay is always planned');
  assert.equal(TL.validateAgendaItem({ ...input, plan: 'planned' }, 'USD').raw.plan, undefined);
});

// ---- 6. the app -----------------------------------------------------------
test('app: Confirmed counts the booked optional bar; Full plan counts only what is planned, chosen or paid', async () => {
  const app = bootApp({ storage: seed([islandTrip()]) });
  await app.settle();
  assert.equal(chipValue(app, 'Confirmed'), '$130.00');
  assert.equal(chipValue(app, 'Full plan'), '$210.00');
  assert.match(app.$('#board').innerHTML, /<div class="k">Full plan<\/div><div class="v">\$210\.00<\/div>/);
});

test('app: Timeline shows each state and one button; a click activates, and again deactivates', async () => {
  const storage = seed([islandTrip()]);
  const app = bootApp({ storage });
  await app.settle();
  const html = app.$('#board').innerHTML;
  assert.match(html, /data-id="bar2">[\s\S]*?Optional: not on the plan[\s\S]*?data-act="plan-toggle" data-id="bar2" aria-pressed="false"[^>]*>Add to plan</);
  assert.match(html, /Alternative \(Boat day\): chosen/);
  assert.match(html, /is-offplan" data-id="boatB"/);
  assert.doesNotMatch(html, /is-offplan" data-id="ferry"/);
  await boardClick(app, 'plan-toggle', 'bar2');
  assert.equal(byId(stored(storage), 'bar2').planActive, true);
  assert.equal(chipValue(app, 'Full plan'), '$260.00');
  await boardClick(app, 'plan-toggle', 'bar2');
  assert.equal('planActive' in byId(stored(storage), 'bar2'), false);
  assert.equal(chipValue(app, 'Full plan'), '$210.00');
});

test('app: choosing the other alternative un-chooses the first in the same save; the total never holds both', async () => {
  const storage = seed([islandTrip()]);
  const app = bootApp({ storage });
  await app.settle();
  await boardClick(app, 'plan-toggle', 'boatB');
  const t = stored(storage);
  assert.equal(byId(t, 'boatB').planActive, true);
  assert.equal('planActive' in byId(t, 'boatA'), false);
  assert.equal(chipValue(app, 'Full plan'), '$250.00', '100 + 120 + 30');
  assert.ok(app.toasts().some((m) => /Chose &quot;Snorkel catamaran&quot;; 1 other alternative un-chosen/.test(m)));
});

test('app: Days view drops off-plan rows from the route (no distance stamp) and toggles from the card', async () => {
  const storage = seed([islandTrip()]);
  const app = bootApp({ storage, hash: '#days' });
  await app.settle();
  const days = app.$('#daysList').innerHTML;
  const row = (id) => days.split('<div class="dc-event ').find((r) => r.includes(`data-id="${id}"`));
  assert.ok(row('bar2'), 'the optional bar is drawn on its day');
  assert.match(row('bar2'), /is-offplan/);
  assert.doesNotMatch(row('bar2').split('>')[0], /data-dist-label/, 'not on the route');
  assert.match(row('boatA').split('>')[0], /data-dist-label/, 'the chosen boat is');
  const btn = target({ dataset: { act: 'plan-toggle', id: 'bar2' }, matches: ['button[data-act]'] });
  await Promise.all(app.$('#daysList').dispatch('click', { target: btn }));
  assert.equal(byId(stored(storage), 'bar2').planActive, true);
  const after = app.$('#daysList').innerHTML.split('<div class="dc-event ').find((r) => r.includes('data-id="bar2"'));
  assert.match(after.split('>')[0], /data-dist-label/, 'activated, it joins the route');
});

test('app: issues ignore the alternative not chosen and the past to-book noise of walk-ins and off-plan items', async () => {
  const past = '2026-01-10';
  const t = islandTrip([
    act({ id: 'p', title: 'Planned past', startDate: past }),
    act({ id: 'w', title: 'Walk-in past', startDate: past, noBooking: true }),
    act({ id: 'o', title: 'Optional past', startDate: past, plan: 'optional' }),
    act({ id: 'a', title: 'Boat A', startTime: '10:00', plan: 'alternative', planActive: true }),
    act({ id: 'b', title: 'Boat B', startTime: '10:00', plan: 'alternative' }),
  ]);
  const app = bootApp({ storage: seed([t]) });
  await app.settle();
  const list = app.$('#issuesList').innerHTML;
  assert.match(list, /Planned past/);
  assert.doesNotMatch(list, /Walk-in past/);
  assert.doesNotMatch(list, /Optional past/);
  assert.doesNotMatch(list, /Same time/);
});

test('app: records without the field boot with no write; two chosen alternatives in storage are repaired once', async () => {
  const plain = seed([islandTrip([act({ id: 'p', title: 'Plain' })])]);
  const before = plain.get(LS_KEY);
  const a = bootApp({ storage: plain });
  await a.settle();
  assert.equal(plain.get(LS_KEY), before, 'no migration write');
  const both = islandTrip();
  byId(both, 'boatB').planActive = true;
  const s = seed([both]);
  const b = bootApp({ storage: s });
  await b.settle();
  assert.deepEqual(stored(s).items.filter((i) => i.planActive === true).map((i) => i.id), ['boatA']);
  assert.equal(chipValue(b, 'Full plan'), '$210.00');
});

test('app: the item form writes, keeps and clears the state; "No booking needed" is To book + noBooking', async () => {
  const storage = seed([islandTrip()]);
  const app = bootApp({ storage });
  await app.settle();
  const edit = (id) => boardClick(app, 'edit', id);
  await edit('bar2');
  assert.equal(app.$('#inPlan').value, 'optional');
  assert.equal(app.$('#inPlanActive').checked, false);
  await app.fire('#itemForm', 'submit');
  assert.equal(byId(stored(storage), 'bar2').plan, 'optional', 'an edit that did not touch it keeps it');
  await edit('ferry');
  assert.equal(app.$('#inPlan').value, '');
  await edit('boatB');
  app.$('#inPlanActive').checked = true;
  app.$('#inStatus').value = 'none';
  await app.fire('#itemForm', 'submit');
  const t = stored(storage);
  assert.equal(byId(t, 'boatB').planActive, true);
  assert.equal('planActive' in byId(t, 'boatA'), false, 'the form choosing B un-chose A');
  assert.equal(byId(t, 'boatB').status, 'to-book');
  assert.equal(byId(t, 'boatB').noBooking, true);
  await edit('boatB');
  assert.equal(app.$('#inStatus').value, 'none');
  app.$('#inPlan').value = '';
  app.$('#inStatus').value = 'booked';
  await app.fire('#itemForm', 'submit');
  const b = byId(stored(storage), 'boatB');
  assert.equal(['plan', 'planGroup', 'planActive', 'noBooking'].some((k) => k in b), false, 'Planned and Booked store nothing extra');
});

test('app: the status filter tells "No booking needed" from "To book"', async () => {
  const items = islandItems();
  byId({ items }, 'club').noBooking = true;
  const app = bootApp({ storage: seed([islandTrip(items)]) });
  await app.settle();
  const shown = () => [...app.$('#board').innerHTML.matchAll(/class="tp-row [^"]*" data-id="([^"]+)"/g)].map((m) => m[1]).sort();
  app.$('#filterStatus').value = 'none';
  await app.fire('#filterStatus', 'input');
  assert.deepEqual(shown(), ['club']);
  app.$('#filterStatus').value = 'to-book';
  await app.fire('#filterStatus', 'input');
  assert.deepEqual(shown(), ['bar2', 'boatA', 'boatB']);
  assert.match(app.$('#board').innerHTML, /<option value="none">No booking needed<\/option>/, 'the row select offers it');
});

test('app: JSON export then import keeps every field and one chosen alternative per group', async () => {
  const from = bootApp({ storage: seed([islandTrip()]) });
  await from.settle();
  await from.menu('export-trip');
  const text = await from.downloadText(0);
  const exported = JSON.parse(text).trip.items;
  assert.deepEqual(Object.keys(exported.find((i) => i.id === 'boatA')).filter((k) => k.startsWith('plan')), ['plan', 'planGroup', 'planActive']);
  const tampered = JSON.parse(text);
  tampered.trip.items.find((i) => i.id === 'boatB').planActive = true;
  const to = makeStorage({ [LS_KEY]: dbOf([{ id: 'M', name: 'Mine', currency: 'USD', items: [] }]) });
  const app = bootApp({ storage: to });
  await app.settle();
  await app.pickImportFile(new File([JSON.stringify(tampered)], 'x.json', { type: 'application/json' }));
  await app.settle();
  const imported = to.json(LS_KEY).trips.find((t) => t.name === 'Island summer');
  const get = (title) => imported.items.find((i) => i.title === title);
  assert.equal(get('Sea caves boat trip').planActive, true);
  assert.equal('planActive' in get('Snorkel catamaran'), false, 'the file chose both; the import keeps the first');
  assert.equal(get('Rooftop cocktail bar').plan, 'optional');
  assert.equal(get('Beach club afternoon').plan, 'conditional');
});

test('app: a share link shows the states read-only and "Import as my trip" keeps them', async () => {
  const shared = TL.slimTripForShare(islandTrip());
  const bytes = new TextEncoder().encode(JSON.stringify({ version: 1, trip: shared }));
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  const hash = '#share=' + TL.bytesToBase64url(new Uint8Array(await new Response(stream).arrayBuffer()));
  const storage = makeStorage({ [LS_KEY]: dbOf([{ id: 'M', name: 'Mine', currency: 'USD', items: [] }]) });
  const app = bootApp({ storage, hash });
  await app.until(() => app.bodyHas('tp-shared'), 'the shared view');
  const html = app.$('#board').innerHTML;
  assert.match(html, /Optional: not on the plan/);
  assert.doesNotMatch(html, /data-act="plan-toggle"/, 'nothing to press in a read-only view');
  await app.fire('#sharedImport', 'click');
  await app.settle();
  const t = storage.json(LS_KEY).trips.find((x) => x.name === 'Island summer');
  assert.deepEqual(t.items.map((i) => [i.title, i.plan || '', i.planActive === true]), [
    ['Ferry to Vela', '', false], ['Sea caves boat trip', 'alternative', true], ['Snorkel catamaran', 'alternative', false],
    ['Beach club afternoon', 'conditional', false], ['Harbour wine bar', 'optional', false], ['Rooftop cocktail bar', 'optional', false]]);
});

test('sync: another device\'s value with the fields arrives as written, and a stale double choice is repaired', async () => {
  const storage = seed([islandTrip([act({ id: 'p', title: 'Plain' })])]);
  const app = bootApp({ storage });
  await app.settle();
  const remote = JSON.stringify(TL.canonicalTripFile(dbOf([islandTrip()])));
  app.deliverRemote(LS_KEY, remote);
  await app.settle();
  assert.equal(storage.get(LS_KEY), remote, 'nothing to repair, so the delivered bytes stand');
  assert.match(app.$('#board').innerHTML, /Alternative \(Boat day\): chosen/);
  const twice = islandTrip();
  byId(twice, 'boatB').planActive = true;
  app.deliverRemote(LS_KEY, JSON.stringify(dbOf([twice])));
  await app.settle();
  assert.deepEqual(stored(storage).items.filter((i) => i.planActive === true).map((i) => i.id), ['boatA']);
});

test('older copy of the app (build 88): boots on the fields without a write and keeps them through a status change', async () => {
  const storage = seed([islandTrip()]);
  const canonical = JSON.stringify(TL.canonicalTripFile(JSON.parse(storage.get(LS_KEY))));
  storage.map.set(LS_KEY, canonical);
  const old = bootApp({ storage, sources: legacySources() });
  await old.settle();
  assert.deepEqual(old.errors, []);
  assert.equal(storage.get(LS_KEY), canonical, 'an unknown field is not something build 88 repairs');
  const sel = target({ dataset: { statusFor: 'bar2' }, matches: ['select[data-status-for]'] });
  sel.value = 'booked';
  await Promise.all(old.$('#board').dispatch('change', { target: sel }));
  const bar = byId(stored(storage), 'bar2');
  assert.equal(bar.status, 'booked');
  assert.equal(bar.plan, 'optional', 'the old copy\'s write carried the field');
});
