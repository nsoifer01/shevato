// Long notes (details over 500 characters) against the PREVIOUS production
// build. Every copy of Trip Planner before build 89 cuts `details` to 500 in
// repairItemFields on each boot and each delivery and writes that back, and
// its item form rebuilds the item from the fields it knows. Build 88 here is
// the real source of origin/master ccf3c16d (tests/fixtures/legacy), booted in
// the same harness and on the same storage as the new code: one browser's
// tabs, or a device the sync engine hands the stored value to.
//
// The first test is the control: the same storage WITHOUT the split is cut
// to 500 by the old build, which is the data loss this guards against.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { bootApp, makeStorage, target, LS_KEY, legacySources } from './app-harness.mjs';

const TL = createRequire(import.meta.url)('../js/trip-logic.js');
const OLD = legacySources();
const NOTE = Array.from({ length: 60 }, (_, i) => `Line ${i + 1}: reserve via the official website, order the yudofu set.`).join(' ');
const DATE = '2027-01-14';

function seeded(notes = NOTE) {
  return makeStorage({
    [LS_KEY]: { version: 1, activeTripId: 'T', trips: [{ id: 'T', name: 'Kyoto', currency: 'USD', items: [
      { id: 'stay', type: 'stay', title: 'Garden Hotel Kyoto', location: 'Kyoto', startDate: '2027-01-10', endDate: '2027-01-16', status: 'booked', cost: 900, costCurrency: 'USD', confirmation: 'C1', details: '' },
    ] }] },
    'trip-planner:assist:tier': 'copy',
    __notes: notes,
  });
}

// The new code imports one item carrying the long note, through the real paste box.
async function importLongNote(storage) {
  const app = bootApp({ storage });
  app.$('#assistPasteBox').value = JSON.stringify([{ type: 'activity', title: 'Shoraian', location: 'Kyoto', startDate: DATE, startTime: '12:00', details: NOTE }]);
  await Promise.all(app.$('#assistTierBody').dispatch('click', { target: target({ matches: ['#assistPasteParse'] }) }));
  return app;
}
const storedTrip = (storage, i = 0) => storage.json(LS_KEY).trips[i];
const fullNotes = (storage, title = 'Shoraian', tripIndex = 0) => {
  const db = storage.json(LS_KEY);
  TL.unpackDetailsFromStorage(db);
  return (db.trips[tripIndex].items.find(it => it.title === title) || {}).details;
};
const itemId = (storage, title = 'Shoraian') => storedTrip(storage).items.find(it => it.title === title).id;

test('control: the old build really cuts a stored note over 500 to 500 on boot and writes it back', () => {
  assert.ok(NOTE.length > 3000);
  const storage = makeStorage({ [LS_KEY]: { version: 1, activeTripId: 'T', trips: [{ id: 'T', name: 'K', currency: 'USD', items: [
    { id: 'a', type: 'activity', title: 'Shoraian', startDate: DATE, status: 'to-book', details: NOTE },
  ] }] } });
  bootApp({ storage, sources: OLD });
  assert.equal(storedTrip(storage).items[0].details.length, 500, 'this is the loss the split prevents');
});

test('a long note imported by the new build survives the old build booting on the same data, and reads whole again', async () => {
  const storage = seeded();
  await importLongNote(storage);
  const before = storage.get(LS_KEY);
  assert.ok(storedTrip(storage).items.find(it => it.title === 'Shoraian').details.length <= 500, 'stored within the old limit');
  const old = bootApp({ storage, sources: OLD });
  assert.deepEqual(old.errors, []);
  assert.equal(storage.get(LS_KEY), before, 'the old build had nothing to repair, so it wrote nothing');
  bootApp({ storage });
  assert.equal(fullNotes(storage), NOTE);
});

test('the old build receiving the long note from another device keeps it', async () => {
  const source = seeded();
  await importLongNote(source);
  const device = seeded();
  const old = bootApp({ storage: device, sources: OLD });
  old.deliverRemote(LS_KEY, source.get(LS_KEY));
  assert.equal(fullNotes(device), NOTE);
});

test('the old build editing ANOTHER field of that item keeps the whole note', async () => {
  const storage = seeded();
  await importLongNote(storage);
  const old = bootApp({ storage, sources: OLD });
  const id = itemId(storage);
  await Promise.all(old.$('#daysList').dispatch('click', { target: target({ dataset: { act: 'edit', id }, matches: ['button[data-act]'] }) }));
  old.$('#inTime').value = '12:30';
  await old.fire('#itemForm', 'submit');
  const item = storedTrip(storage).items.find(it => it.title === 'Shoraian');
  assert.equal(item.startTime, '12:30', 'the old edit landed');
  assert.equal(fullNotes(storage), NOTE, 'and the note is whole');
  const fresh = bootApp({ storage });
  assert.deepEqual(fresh.toasts().filter(m => /long note/.test(m)), []);
});

test('the old build rewriting the visible part keeps the earlier continuation below the edit, and says so', async () => {
  const storage = seeded();
  await importLongNote(storage);
  const old = bootApp({ storage, sources: OLD });
  const id = itemId(storage);
  await Promise.all(old.$('#daysList').dispatch('click', { target: target({ dataset: { act: 'edit', id }, matches: ['button[data-act]'] }) }));
  old.$('#inDetails').value = 'Rewritten on the old copy.';
  await old.fire('#itemForm', 'submit');
  const fresh = bootApp({ storage });
  // THE REGRESSION this round found: counting the rewritten note referenced a
  // variable declared after the first loadDb(), loadDb's catch answered an
  // empty db, and boot saved a fresh "My trip" over every trip.
  const trips = storage.json(LS_KEY).trips;
  assert.deepEqual(trips.map(t => [t.id, t.items.map(i => i.title).sort()]), [['T', ['Garden Hotel Kyoto', 'Shoraian']]]);
  assert.deepEqual(fresh.errors, []);
  const notes = fullNotes(storage);
  assert.ok(notes.startsWith('Rewritten on the old copy.\n\n(Continued from the longer notes saved before this was edited elsewhere:) '), notes.slice(0, 160));
  assert.ok(notes.endsWith(NOTE.slice(500)), 'nothing of the earlier text past 500 is lost');
  assert.ok(fresh.toasts().some(m => /1 long note was edited in an older open copy/.test(m)), fresh.toasts().join(' | '));
});

test('the old build duplicating the trip gives the copy the whole note too', async () => {
  const storage = seeded();
  await importLongNote(storage);
  const old = bootApp({ storage, sources: OLD });
  await old.menu('duplicate-trip');
  assert.equal(storage.json(LS_KEY).trips.length, 2);
  bootApp({ storage });
  assert.equal(fullNotes(storage, 'Shoraian', 0), NOTE);
  assert.equal(fullNotes(storage, 'Shoraian', 1), NOTE);
});

test('the old build deleting the item leaves nothing broken, and the next new save drops the orphan', async () => {
  const storage = seeded();
  await importLongNote(storage);
  const old = bootApp({ storage, sources: OLD });
  await Promise.all(old.$('#daysList').dispatch('click', { target: target({ dataset: { act: 'delete', id: itemId(storage) }, matches: ['button[data-act]'] }) }));
  await old.fire('#confirmYes', 'click');
  const fresh = bootApp({ storage });
  assert.deepEqual(fresh.errors, []);
  assert.equal(storedTrip(storage).items.some(it => it.title === 'Shoraian'), false);
});

test('an old tab watching the same browser writes nothing when the new tab saves a long note', async () => {
  const storage = seeded();
  const old = bootApp({ storage, sources: OLD });
  const tripWrites = () => old.writes.filter(k => k === LS_KEY).length;
  const writes = tripWrites();
  await importLongNote(storage);
  old.storageEvent(LS_KEY);
  assert.equal(tripWrites(), writes, 'the old tab never wrote the trips');
  assert.equal(fullNotes(storage), NOTE);
});

test('pack and unpack: every note up to 5,000 survives exactly, a surrogate pair is never split, short notes are untouched', () => {
  const emoji = 'a'.repeat(499) + '🍵' + 'tail';
  const db = { trips: [{ id: 'T', items: [
    { id: '1', details: 'short' }, { id: '2', details: NOTE }, { id: '3', details: emoji }, { id: '4', details: 'x'.repeat(5000) },
  ] }] };
  const packed = JSON.parse(JSON.stringify(TL.packDetailsForStorage(db)));
  assert.ok(packed.trips[0].items.every(it => it.details.length <= 500));
  assert.equal(packed.trips[0].items[2].details.length, 499, 'cut before the surrogate pair');
  assert.equal(packed.trips[0].detailsOverflow.length, 3);
  assert.equal(db.trips[0].items[1].details, NOTE, 'packing never touches the in-memory db');
  TL.unpackDetailsFromStorage(packed);
  assert.deepEqual(packed.trips[0].items.map(it => it.details), ['short', NOTE, emoji, 'x'.repeat(5000)]);
  assert.equal(packed.trips[0].detailsOverflow, undefined);
  // a db with nothing long is passed through unchanged (no extra key appears)
  const plain = { trips: [{ id: 'T', items: [{ id: '1', details: 'short' }] }] };
  assert.equal(TL.packDetailsForStorage(plain), plain);
});

test('an export written by the old build (split notes) imports whole, by file or by paste', () => {
  const db = { version: 1, trip: { id: 'T', name: 'K', items: [{ id: '2', type: 'activity', title: 'Shoraian', startDate: DATE, details: NOTE }] } };
  const old = { ...db, trip: TL.packDetailsForStorage({ trips: [db.trip] }).trips[0] };
  const found = TL.findAgendaPayloads(JSON.stringify(old));
  assert.equal(found.payloads[0].entries[0].item.details, NOTE);
});
