// A sync conflict keeps the losing device's whole planner value as a recovery
// copy; "Download the saved copy" writes it in the shape Import JSON reads
// (sync-system/storage-sync-robust.js downloadConflictCopies). Importing it
// must bring the losing edit back, next to the live trip and told apart from
// it, without touching the live trip or adding back trips nothing changed in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootApp, makeStorage, LS_KEY } from './app-harness.mjs';

const item = (id, title, details) => ({ id, type: 'activity', title, location: 'Vela', startDate: '2027-05-03', startTime: '10:00', status: 'to-book', details, createdAt: 1 });
const live = () => ({ version: 1, activeTripId: 't1', trips: [
  { id: 't1', name: 'Island week', currency: 'USD', items: [item('a', 'Boat trip', 'Cloud note'), item('b', 'Market', '')] },
  { id: 't2', name: 'Weekend away', currency: 'USD', items: [item('c', 'Museum', '')] },
] });

test('importing a recovery copy brings the losing edit back as a named copy, live trip untouched', async () => {
  const storage = makeStorage({ [LS_KEY]: JSON.stringify(live()) });
  const app = bootApp({ storage });
  const before = JSON.parse(storage.get(LS_KEY));
  // the losing device's value: same trip ids, one item edited offline
  const saved = live();
  saved.trips[0].items[0].details = 'Offline note from B';
  await app.pickImportFile(new File([JSON.stringify(saved)], 'trip-planner-saved-copy.json', { type: 'application/json' }));
  await app.settle();
  const after = JSON.parse(storage.get(LS_KEY));
  assert.equal(after.trips.length, 3, 'only the trip that differs is added; the unchanged one is recognised as already here');
  const kept = after.trips.find((t) => t.id === 't1');
  assert.equal(JSON.stringify(kept.items.map((i) => i.details)), JSON.stringify(before.trips[0].items.map((i) => i.details)), 'the live trip is untouched');
  const added = after.trips.find((t) => t.id !== 't1' && t.id !== 't2');
  assert.ok(added.items.some((i) => i.details === 'Offline note from B'), 'the losing edit is recovered');
  assert.notEqual(added.name, kept.name, 'the recovered trip can be told apart from the live one');
  assert.match(added.name, /^Island week \(imported copy\)$/);
});

test('an ordinary import of a trip that is not here keeps its name', async () => {
  const storage = makeStorage({ [LS_KEY]: JSON.stringify(live()) });
  const app = bootApp({ storage });
  const other = { app: 'trip-planner', version: 1, trip: { id: 'zz', name: 'Island week', currency: 'USD', items: [item('q', 'Hike', '')] } };
  await app.pickImportFile(new File([JSON.stringify(other)], 'trip.json', { type: 'application/json' }));
  await app.settle();
  const after = JSON.parse(storage.get(LS_KEY));
  assert.equal(after.trips.filter((t) => t.name === 'Island week').length, 2, 'a different trip with the same name is not renamed');
});
