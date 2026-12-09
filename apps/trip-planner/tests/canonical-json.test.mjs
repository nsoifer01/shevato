// The canonical JSON order (owner spec, 2026-12-09): every JSON the app writes
// lists keys in one documented order, whatever order the objects were built
// in, and a difference in key order alone is never read as a change.
//
// Oracles: the expected key orders are the literal lists below, written from
// the README's "Canonical JSON order" table, never read back from the code;
// "same content" is a key-sorted comparison written here; the app paths run
// through the shipped app.js (app-harness) and are read back from what it
// downloaded or stored.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { bootApp, makeStorage, target, LS_KEY, dbOf } from './app-harness.mjs';
import { hashValue } from '../../../sync-system/sync-helpers.mjs';

const TL = createRequire(import.meta.url)('../js/trip-logic.js');

// ---- the documented order (README, "Canonical JSON order") ----------------
const ITEM_ORDER = ['id', 'type', 'title', 'location', 'fromStay', 'toStay',
  'startDate', 'endDate', 'startTime', 'endTime', 'order', 'meal',
  'plan', 'planGroup', 'planActive',
  'status', 'noBooking', 'bookBy', 'confirmation',
  'cost', 'costCurrency', 'estCost', 'estCostCurrency', 'costNote', 'payment', 'paidBy', 'travelers', 'splitAmounts',
  'mapsQuery', 'place', 'hoursOverride', 'details', 'createdAt'];
const TRIP_ORDER = ['id', 'name', 'currency', 'budget', 'budgetFrom', 'budgetCurrency',
  'travelers', 'visaExtras', 'essentials', 'packing', 'items', 'detailsOverflow'];
const PLACE_ORDER = ['id', 'city', 'lat', 'lon', 'verified', 'stale', 'at'];
const ESSENTIALS_ORDER = ['contactName', 'contactPhone', 'insurer', 'insurerPhone', 'medical'];
const PACKING_ORDER = ['id', 'text', 'done', 'who'];

// Known keys in the documented order, then the rest sorted.
function expectedKeys(obj, order) {
  const keys = Object.keys(obj);
  return [...order.filter((k) => keys.includes(k)), ...keys.filter((k) => !order.includes(k)).sort()];
}
// Same content, key order ignored (written here, not the app's canonicalKey).
function sorted(v) {
  if (Array.isArray(v)) return v.map(sorted);
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])]));
}
const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
// The same object with its keys inserted in reverse, at every depth.
function reversed(v) {
  if (Array.isArray(v)) return v.map(reversed);
  if (!v || typeof v !== 'object') return v;
  const out = {};
  for (const k of Object.keys(v).reverse()) out[k] = reversed(v[k]);
  return out;
}

// ---- synthetic fixture: every field the app stores, legacy-scrambled ------
const NOW = Date.now();
function richTrip() {
  return {
    items: [
      { createdAt: '2027-01-01T08:00:00.000Z', details: 'Gate B', endTime: '13:10', startTime: '09:05', endDate: '2027-05-01',
        startDate: '2027-05-01', confirmation: 'QX12AB', bookBy: '', status: 'booked', costNote: 'one way', cost: 180,
        costCurrency: 'USD', location: 'Lisbon', title: 'Flight in', type: 'flight', id: 'f1', payment: 'card' },
      { id: 's1', type: 'stay', title: 'Harbour hotel', location: 'Lisbon', startDate: '2027-05-01', endDate: '2027-05-04',
        startTime: '', endTime: '', status: 'to-book', cost: null, costNote: '', confirmation: '', bookBy: '2027-04-01',
        details: '', createdAt: '2027-01-02T08:00:00.000Z', estCost: 420, estCostCurrency: 'EUR',
        place: { at: NOW - 60000, verified: true, lon: -9.14, lat: 38.71, city: 'Lisbon', id: 'pl-hotel' } },
      { details: 'Window seat', mapsQuery: 'Seafood place Alfama Lisbon', meal: 'dinner', createdAt: '2027-01-03T08:00:00.000Z',
        id: 'a1', type: 'activity', title: 'Seafood place', location: 'Lisbon', startDate: '2027-05-02', endDate: '',
        startTime: '19:30', endTime: '21:00', status: 'decide', cost: 40, costCurrency: 'USD', costNote: '', confirmation: '',
        bookBy: '', splitAmounts: { Ben: 30, Ana: 10 }, travelers: ['Ana', 'Ben'], paidBy: 'Ana',
        zLegacy: 'kept', aExtra: { b: 2, a: 1 } },
      { toStay: 's1', fromStay: 's1', id: 'l1', type: 'local', title: 'Tram to the castle', location: 'Lisbon',
        startDate: '2027-05-03', endDate: '', startTime: '10:00', endTime: '10:20', status: 'to-book', cost: null,
        costNote: '', confirmation: '', bookBy: '', details: '', createdAt: '2027-01-04T08:00:00.000Z', order: 1 },
      { planActive: true, noBooking: true, planGroup: 'Castle morning', plan: 'alternative',
        id: 'a2', type: 'activity', title: 'Castle', location: 'Lisbon', startDate: '2027-05-03', endDate: '',
        startTime: '10:00', endTime: '12:00', status: 'to-book', cost: null, costNote: '', confirmation: '', bookBy: '',
        details: '', createdAt: '2027-01-05T08:00:00.000Z', order: 0 },
      { details: 'Bring the adapter', createdAt: '2027-01-06T08:00:00.000Z', bookBy: '', confirmation: '', costNote: '',
        cost: null, status: 'to-book', endTime: '', startTime: '', endDate: '', startDate: '2027-05-02', location: '',
        title: 'Reminder', type: 'note', id: 'n1' },
      { id: 't1', type: 'transport', title: 'Train to Porto', location: 'Lisbon', startDate: '2027-05-04', endDate: '2027-05-04',
        startTime: '11:00', endTime: '14:00', status: 'to-book', cost: null, costNote: '', confirmation: '', bookBy: '',
        details: '', createdAt: '2027-01-07T08:00:00.000Z', fromStay: 's1' },
    ],
    packing: [{ done: false, text: 'Adapter', id: 'p1' }, { who: ['Ben'], done: true, text: 'Sunscreen', id: 'p2' }],
    essentials: { medical: 'None', contactName: 'Sam' },
    zTripLegacy: true,
    visaExtras: ['JP'],
    travelers: ['Ana', 'Ben'],
    budgetCurrency: 'EUR', budgetFrom: 1000, budget: 2000,
    currency: 'USD', name: 'Lisbon spring', id: 'trip-lis',
  };
}
const seed = (trips) => makeStorage({ [LS_KEY]: dbOf(trips) });
const file = (text) => new File([text], 'x.json', { type: 'application/json' });
async function exportTrip(app) {
  await app.menu('export-trip');
  return app.downloadText(app.downloads.length - 1);
}
async function exportAll(app) {
  await app.menu('export-all');
  return app.downloadText(app.downloads.length - 1);
}
function lineDiff(a, b) {
  const x = a.split('\n'), y = b.split('\n');
  assert.equal(x.length, y.length, 'same number of lines');
  return x.map((l, i) => [l, y[i]]).filter(([l, r]) => l !== r);
}
function assertCanonical(file) {
  const t = file.trip;
  assert.deepEqual(Object.keys(file), ['app', 'version', 'trip']);
  assert.deepEqual(Object.keys(t), expectedKeys(t, TRIP_ORDER), 'trip keys');
  for (const it of t.items) {
    assert.deepEqual(Object.keys(it), expectedKeys(it, ITEM_ORDER), `${it.title} keys`);
    if (it.place) assert.deepEqual(Object.keys(it.place), expectedKeys(it.place, PLACE_ORDER));
    if (it.splitAmounts) assert.deepEqual(Object.keys(it.splitAmounts), Object.keys(it.splitAmounts).sort());
  }
  if (t.essentials) assert.deepEqual(Object.keys(t.essentials), expectedKeys(t.essentials, ESSENTIALS_ORDER));
  for (const r of t.packing || []) assert.deepEqual(Object.keys(r), expectedKeys(r, PACKING_ORDER));
}
async function openEdit(app, id) {
  await Promise.all(app.$('#daysList').dispatch('click', { target: target({ dataset: { act: 'edit', id }, matches: ['button[data-act]'] }) }));
}

// ---- 1. two exports of an unchanged trip ---------------------------------
test('1 two exports of an unchanged trip are byte-identical, also across a no-change form save; only the file name differs', async () => {
  const app = bootApp({ storage: seed([richTrip()]) });
  await app.settle();
  const first = await exportTrip(app);
  assert.equal(await exportTrip(app), first);
  // Save on the edit form with nothing changed: the form rebuilds the item
  // object in its own key order, and that must not show in the file
  await openEdit(app, 'a2');
  await app.fire('#itemForm', 'submit');
  const third = await exportTrip(app);
  assert.equal(third, first);
  const backup = await exportAll(app);
  assert.equal(await exportAll(app), backup);
  // the one intentionally dynamic part: the timestamp in the file name
  const names = app.downloads.map((d) => d.filename.replace(/\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(-\d+)?\.json$/, 'STAMP'));
  assert.deepEqual([...new Set(names)], ['trip-planner-lisbon-spring-STAMP', 'trip-planner-full-backup-STAMP']);
  assert.doesNotMatch(first, /exportedAt/);
});

// ---- 2. same values, different insertion order ---------------------------
test('2 the same trip built in a different key order exports the same bytes (trip file and full backup)', async () => {
  const a = bootApp({ storage: seed([richTrip()]) });
  const b = bootApp({ storage: seed([reversed(richTrip())]) });
  await a.settle(); await b.settle();
  assert.equal(await exportTrip(a), await exportTrip(b));
  assert.equal(await exportAll(a), await exportAll(b));
  // and the pure utility agrees
  assert.equal(JSON.stringify(TL.canonicalTrip(richTrip())), JSON.stringify(TL.canonicalTrip(reversed(richTrip()))));
});

// ---- 3. one edit, one line ----------------------------------------------
test('3 editing one field on the item form changes exactly that line of the export', async () => {
  const app = bootApp({ storage: seed([richTrip()]) });
  await app.settle();
  const before = await exportTrip(app);
  await openEdit(app, 'a2');
  app.$('#inTitle').value = 'Castle and gardens';
  await app.fire('#itemForm', 'submit');
  const diff = lineDiff(before, await exportTrip(app));
  assert.deepEqual(diff, [['        "title": "Castle",', '        "title": "Castle and gardens",']]);
});

test('7 a form edit keeps a key the app does not know (a newer build\'s field)', async () => {
  const trip = richTrip();
  const it = trip.items.find((x) => x.id === 'a2');
  it.zFutureField = { kept: true };
  const app = bootApp({ storage: seed([trip]) });
  await app.settle();
  await openEdit(app, 'a2');
  app.$('#inTitle').value = 'Castle and gardens';
  await app.fire('#itemForm', 'submit');
  const exported = JSON.parse(await exportTrip(app)).trip.items.find((x) => x.title === 'Castle and gardens');
  assert.ok(exported, 'edited item exported');
  assert.deepEqual(exported.zFutureField, { kept: true });
});

// ---- 4. bulk updates -------------------------------------------------------
test('4 a bulk update that rewrote several items in another key order shows only the changed values', async () => {
  const storage = seed([richTrip()]);
  const app = bootApp({ storage });
  await app.settle();
  const before = await exportTrip(app);
  // another device updates three items the way a bulk applier does: delete
  // and re-set fields, which moves them to the END of each object
  const db = storage.json(LS_KEY);
  for (const id of ['a1', 'l1', 'n1']) {
    const it = db.trips[0].items.find((x) => x.id === id);
    const status = it.status, details = it.details, title = it.title;
    delete it.status; delete it.details; delete it.title;
    it.details = details; it.title = title;
    it.status = id === 'n1' ? status : 'booked';
  }
  app.deliverRemote(LS_KEY, db);
  await app.settle();
  const diff = lineDiff(before, await exportTrip(app));
  assert.equal(diff.length, 2, JSON.stringify(diff));
  for (const [, r] of diff) assert.match(r, /"status": "booked"/);
});

// ---- 5. legacy import -----------------------------------------------------
test('5 a legacy file in scrambled key order imports and exports in the canonical order', async () => {
  const app = bootApp();
  await app.pickImportFile(file(JSON.stringify({ trip: reversed(richTrip()), version: 1, app: 'trip-planner' })));
  await app.settle();
  const out = JSON.parse(await exportTrip(app));
  assert.equal(out.trip.items.length, 7);
  assertCanonical(out);
});

// ---- 6 and 7. round trips keep every value --------------------------------
test('6 storage -> export keeps every value, unknown keys, and missing vs empty vs null exactly', async () => {
  const t = richTrip();
  delete t.items[5].bookBy; // missing stays missing
  const app = bootApp({ storage: seed([t]) });
  await app.settle();
  const stored = app.storage.json(LS_KEY).trips[0];
  const exported = JSON.parse(await exportTrip(app)).trip;
  assert.ok(same(exported, stored), 'the export holds exactly what is stored');
  assert.ok(same(exported, t), 'and what was seeded');
  const note = exported.items.find((i) => i.id === 'n1');
  assert.equal('bookBy' in note, false);
  assert.equal(note.costNote, '');
  assert.equal(note.cost, null);
  assert.equal(exported.items.find((i) => i.id === 'a1').zLegacy, 'kept');
  assert.equal(exported.zTripLegacy, true);
});

test('6/7 export -> import -> export keeps every field, unknown keys and createdAt; only ids are fresh', async () => {
  const from = bootApp({ storage: seed([richTrip()]) });
  await from.settle();
  const first = JSON.parse(await exportTrip(from)).trip;
  const to = bootApp();
  await to.pickImportFile(file(JSON.stringify({ app: 'trip-planner', version: 1, trip: first })));
  await to.settle();
  const second = JSON.parse(await exportTrip(to)).trip;
  // ids are the one thing an import regenerates, so compare them by position
  const byPos = (tr) => {
    const pos = new Map(tr.items.map((it, i) => [it.id, `#${i}`]));
    const c = structuredClone(tr);
    delete c.id;
    for (const it of c.items) {
      it.id = pos.get(it.id);
      for (const f of ['fromStay', 'toStay']) if (it[f]) it[f] = pos.get(it[f]);
    }
    for (const r of c.packing || []) delete r.id;
    return c;
  };
  assert.deepEqual(byPos(second), byPos(first));
  assert.equal(JSON.stringify(byPos(second)), JSON.stringify(byPos(first)), 'and in the same key order');
  assert.equal(second.items.find((i) => i.title === 'Seafood place').zLegacy, 'kept');
  assert.deepEqual(second.items.find((i) => i.title === 'Seafood place').aExtra, { a: 1, b: 2 });
  assert.deepEqual(second.items.map((i) => i.createdAt), first.items.map((i) => i.createdAt));
});

test('7 canonicalTrip keeps unknown keys after the known ones, sorted, at every level, and never touches its input', () => {
  const t = richTrip();
  const snapshot = JSON.stringify(t);
  const c = TL.canonicalTrip(t);
  assert.equal(JSON.stringify(t), snapshot, 'input untouched');
  assert.ok(same(c, t));
  assert.deepEqual(Object.keys(c).slice(-1), ['zTripLegacy']);
  const a1 = c.items.find((i) => i.id === 'a1');
  assert.deepEqual(Object.keys(a1).slice(-2), ['aExtra', 'zLegacy']);
  assert.deepEqual(Object.keys(a1.aExtra), ['a', 'b']);
  // a "__proto__" key read from JSON stays an ordinary key
  const odd = TL.canonicalItem(JSON.parse('{"title":"x","__proto__":{"polluted":1}}'));
  assert.deepEqual(Object.keys(odd), ['title', '__proto__']);
  assert.equal(odd.polluted, undefined);
  assert.equal(JSON.stringify(odd), '{"title":"x","__proto__":{"polluted":1}}');
  // missing, '' and null are three different things
  const m = TL.canonicalItem({ cost: null, costNote: '', title: 'y' });
  assert.equal(JSON.stringify(m), '{"title":"y","cost":null,"costNote":""}');
});

// ---- 8. every item type ---------------------------------------------------
test('8 every item type exports in its documented order', async () => {
  const app = bootApp({ storage: seed([reversed(richTrip())]) });
  await app.settle();
  const out = JSON.parse(await exportTrip(app));
  const keys = (id) => Object.keys(out.trip.items.find((i) => i.id === id));
  assert.deepEqual(keys('f1'), ['id', 'type', 'title', 'location', 'startDate', 'endDate', 'startTime', 'endTime',
    'status', 'bookBy', 'confirmation', 'cost', 'costCurrency', 'costNote', 'payment', 'details', 'createdAt']);
  assert.deepEqual(keys('s1'), ['id', 'type', 'title', 'location', 'startDate', 'endDate', 'startTime', 'endTime',
    'status', 'bookBy', 'confirmation', 'cost', 'estCost', 'estCostCurrency', 'costNote', 'place', 'details', 'createdAt']);
  assert.deepEqual(keys('a1'), ['id', 'type', 'title', 'location', 'startDate', 'endDate', 'startTime', 'endTime', 'meal',
    'status', 'bookBy', 'confirmation', 'cost', 'costCurrency', 'costNote', 'paidBy', 'travelers', 'splitAmounts',
    'mapsQuery', 'details', 'createdAt', 'aExtra', 'zLegacy']);
  assert.deepEqual(keys('l1'), ['id', 'type', 'title', 'location', 'fromStay', 'toStay', 'startDate', 'endDate', 'startTime',
    'endTime', 'order', 'status', 'bookBy', 'confirmation', 'cost', 'costNote', 'details', 'createdAt']);
  assert.deepEqual(keys('t1'), ['id', 'type', 'title', 'location', 'fromStay', 'startDate', 'endDate', 'startTime', 'endTime',
    'status', 'bookBy', 'confirmation', 'cost', 'costNote', 'details', 'createdAt']);
  assert.deepEqual(keys('n1'), ['id', 'type', 'title', 'location', 'startDate', 'endDate', 'startTime', 'endTime',
    'status', 'bookBy', 'confirmation', 'cost', 'costNote', 'details', 'createdAt']);
  assert.deepEqual(Object.keys(out.trip), ['id', 'name', 'currency', 'budget', 'budgetFrom', 'budgetCurrency',
    'travelers', 'visaExtras', 'essentials', 'packing', 'items', 'zTripLegacy']);
});

// ---- 9. nested objects ----------------------------------------------------
test('9 nested objects follow their own order, map-like ones are sorted, and arrays keep their order', async () => {
  const app = bootApp({ storage: seed([reversed(richTrip())]) });
  await app.settle();
  const out = JSON.parse(await exportTrip(app));
  assertCanonical(out);
  const t = out.trip;
  assert.deepEqual(Object.keys(t.items.find((i) => i.id === 's1').place), ['id', 'city', 'lat', 'lon', 'verified', 'at']);
  assert.deepEqual(Object.keys(t.essentials), ['contactName', 'medical']);
  assert.deepEqual(t.packing.map((r) => Object.keys(r)), [['id', 'text', 'done'], ['id', 'text', 'done', 'who']]);
  assert.deepEqual(Object.keys(t.items.find((i) => i.id === 'a1').splitAmounts), ['Ana', 'Ben']);
  // arrays: the order is meaning, and reversed() reversed no array
  assert.deepEqual(t.items.map((i) => i.id), ['f1', 's1', 'a1', 'l1', 'a2', 'n1', 't1']);
  assert.deepEqual(t.travelers, ['Ana', 'Ben']);
  assert.deepEqual(t.packing.map((r) => r.text), ['Adapter', 'Sunscreen']);
});

test('9 the stored db, the share payload, the assistant context and the prompt example are canonical too', async () => {
  const app = bootApp({ storage: seed([reversed(richTrip())]) });
  await app.settle();
  // any save writes the canonical order (no write is made just to reorder)
  await openEdit(app, 'a2');
  app.$('#inTitle').value = 'Castle and gardens';
  await app.fire('#itemForm', 'submit');
  const db = app.storage.json(LS_KEY);
  assert.deepEqual(Object.keys(db), ['version', 'activeTripId', 'trips']);
  assertCanonical({ app: 1, version: 1, trip: db.trips[0] });
  const share = TL.slimTripForShare(reversed(richTrip()));
  assertCanonical({ app: 1, version: 1, trip: share });
  const ctx = TL.slimTripForAssistant(reversed(richTrip()));
  assertCanonical({ app: 1, version: 1, trip: ctx });
  assert.equal(JSON.stringify(TL.slimTripForAssistant(richTrip())), JSON.stringify(ctx));
  const pkg = TL.buildAssistPackage({ trip: reversed(richTrip()), request: 'x', mode: 'agenda' });
  assert.ok(pkg.includes(JSON.stringify(TL.slimTripForAssistant(richTrip()))), 'the package carries the canonical context');
  const example = JSON.parse(/```json\n(\{"tripActions".*\})\n```/.exec(pkg)[1]);
  for (const a of example.tripActions) assert.deepEqual(Object.keys(a.item), expectedKeys(a.item, ITEM_ORDER));
});

// ---- 10. comparisons that must ignore key order ----------------------------
test('10 duplicate detection: a reordered copy of a trip already here is skipped', async () => {
  const app = bootApp({ storage: seed([richTrip()]) });
  await app.settle();
  await app.pickImportFile(file(JSON.stringify({ app: 'trip-planner', version: 1, trip: reversed(richTrip()) })));
  await app.settle();
  assert.equal(app.storage.json(LS_KEY).trips.length, 1);
  assert.ok(app.toasts().some((m) => m.includes('already here')), app.toasts().join(' | '));
});

test('10 undo history: a save that changed nothing but key order is not an Undo step', async () => {
  const app = bootApp({ storage: seed([richTrip()]) });
  await app.settle();
  assert.equal(app.$('#undoBtn').disabled, true);
  await openEdit(app, 'a2');
  await app.fire('#itemForm', 'submit');
  assert.equal(app.$('#undoBtn').disabled, true, 'nothing to undo');
  await openEdit(app, 'a2');
  app.$('#inTitle').value = 'Castle and gardens';
  await app.fire('#itemForm', 'submit');
  assert.equal(app.$('#undoBtn').disabled, false, 'a real edit still is one');
});

test('10 essentials: saving them unchanged offers no Undo even when stored in another key order', async () => {
  const app = bootApp({ storage: seed([richTrip()]) });
  await app.settle();
  await app.menu('essentials');
  await app.fire('#essentialsForm', 'submit');
  const saved = app.$('#toasts').children.map((t) => String(t.innerHTML)).filter((h) => h.includes('Trip essentials saved'));
  assert.equal(saved.length, 1);
  assert.doesNotMatch(saved[0], /<button/);
});

test('10 stale-form check: another tab rewriting the same item in another key order does not make the form ask', async () => {
  const storage = seed([richTrip()]);
  const app = bootApp({ storage });
  await app.settle();
  await openEdit(app, 'a2');
  app.$('#inTitle').value = 'Castle and gardens';
  const db = storage.json(LS_KEY);
  db.trips[0].items = db.trips[0].items.map(reversed);
  storage.map.set(LS_KEY, JSON.stringify(db));
  app.storageEvent(LS_KEY);
  await app.settle();
  await app.fire('#itemForm', 'submit');
  assert.equal(app.$('#itemFormErr').textContent || '', '');
  assert.equal(storage.json(LS_KEY).trips[0].items.find((i) => i.id === 'a2').title, 'Castle and gardens');
});

test('10 cross-tab: a reordered copy of the same data keeps this tab\'s Undo', async () => {
  const storage = seed([richTrip()]);
  const app = bootApp({ storage });
  await app.settle();
  await openEdit(app, 'a2');
  app.$('#inTitle').value = 'Castle and gardens';
  await app.fire('#itemForm', 'submit');
  assert.equal(app.$('#undoBtn').disabled, false);
  storage.map.set(LS_KEY, JSON.stringify(reversed(storage.json(LS_KEY))));
  app.storageEvent(LS_KEY);
  await app.settle();
  assert.equal(app.$('#undoBtn').disabled, false, 'nothing changed, so the history stands');
});

test('10 sync: a delivery that differs only in key order is not announced, and the sync hash ignores key order', async () => {
  const storage = seed([richTrip()]);
  const app = bootApp({ storage });
  await app.settle();
  app.deliverRemote(LS_KEY, reversed(storage.json(LS_KEY)));
  await app.settle();
  assert.equal(app.toasts().filter((m) => /another device/.test(m)).length, 0, app.toasts().join(' | '));
  assert.equal(hashValue(richTrip()), hashValue(reversed(richTrip())));
  // a real change still is announced
  const db = storage.json(LS_KEY);
  db.trips[0].items[0].title = 'Flight in (moved)';
  app.deliverRemote(LS_KEY, db);
  await app.settle();
  assert.equal(app.toasts().filter((m) => /Updated from another device/.test(m)).length, 1);
});

test('10 pasted agenda: two blocks that differ only in key order are one block, not a conflict', () => {
  const a = JSON.stringify([{ type: 'activity', title: 'A', startDate: '2027-01-14', startTime: '10:00' }]);
  const b = JSON.stringify([{ startTime: '10:00', startDate: '2027-01-14', title: 'A', type: 'activity' }]);
  const fence = (s) => '```json\n' + s + '\n```';
  const c = TL.combineAgendaPayloads(TL.findAgendaPayloads(`${fence(a)}\nAgain:\n${fence(b)}`).payloads);
  assert.equal(c.ok, true, c.error);
  assert.equal(c.entries.length, 1);
});
