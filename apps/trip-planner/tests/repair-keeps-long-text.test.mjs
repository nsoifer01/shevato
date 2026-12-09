// REPAIR NEVER THROWS TEXT AWAY (owner's trip, 2026-11-30). repairItemFields
// caps title/location/costNote/confirmation on EVERY load and writes the
// repaired db back, so a stored costNote of 103 characters - "Fly TG681 first,
// then call Thai +66 2 356 1111 by Oct 24 11:30 ICT to cancel the KP4WZR Oct 25
// leg only" - was stored as "...to cancel the" after one boot, with no notice.
//
// Now an over-long field keeps a shortened copy ending in an ellipsis, and the
// FULL original moves into the item's details, labelled. The oracle is the
// original text itself: after boot, every character of it must still be in
// the stored item, and booting again must change nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootApp, makeStorage, target, LS_KEY } from './app-harness.mjs';

const NOTE = 'Fly TG681 first, then call Thai +66 2 356 1111 by Oct 24 11:30 ICT to cancel the KP4WZR Oct 25 leg only';

function bootWith(items) {
  const storage = makeStorage({ [LS_KEY]: { version: 1, activeTripId: 'T', trips: [{ id: 'T', name: 'Trip', currency: 'USD', items }] } });
  bootApp({ storage });
  return storage;
}
const stored = (storage, id) => storage.json(LS_KEY).trips[0].items.find(i => i.id === id);
const base = (over) => ({ id: 'f', type: 'flight', title: 'Osaka (KIX) to Bangkok (BKK)', startDate: '2027-10-23', status: 'booked', details: 'TG681, seat 33D, 1 bag 23 kg', ...over });

test('the owner\'s 103-character costNote survives a load: shortened in place, whole in details', () => {
  assert.equal(NOTE.length, 103);
  const storage = bootWith([base({ costNote: NOTE })]);
  const it = stored(storage, 'f');
  assert.ok(it.costNote.length <= 80, `costNote is ${it.costNote.length}`);
  assert.ok(it.costNote.endsWith('…'), 'the shortened copy says it is shortened');
  assert.ok(NOTE.startsWith(it.costNote.slice(0, -1)), 'the shortened copy is the start of the original');
  assert.ok(it.details.startsWith('TG681, seat 33D, 1 bag 23 kg'), 'existing details are kept first');
  assert.ok(it.details.includes(NOTE), 'every character of the original survives');
});

test('a second load changes nothing (no repeated move, no second write)', () => {
  const storage = bootWith([base({ costNote: NOTE })]);
  const once = storage.get(LS_KEY);
  bootApp({ storage });
  assert.equal(storage.get(LS_KEY), once);
});

test('at the cap nothing moves; one over the cap moves', () => {
  const at = 'x'.repeat(80), over = 'y'.repeat(81);
  const storage = bootWith([base({ id: 'a', costNote: at }), base({ id: 'b', costNote: over })]);
  assert.equal(stored(storage, 'a').costNote, at);
  assert.equal(stored(storage, 'a').details, 'TG681, seat 33D, 1 bag 23 kg');
  assert.ok(stored(storage, 'b').details.includes(over));
});

test('every capped text field keeps its whole text the same way: title, place, confirmation', () => {
  const title = 'T'.repeat(130), location = 'L'.repeat(90), confirmation = 'C'.repeat(45);
  const storage = bootWith([base({ id: 'm', title, location, confirmation, details: '' })]);
  const it = stored(storage, 'm');
  assert.ok(it.title.length <= 120 && it.location.length <= 80 && it.confirmation.length <= 40);
  for (const full of [title, location, confirmation]) assert.ok(it.details.includes(full), full.slice(0, 5));
});

test('an item with no details gets the moved text as its details; a surrogate pair is never split', () => {
  const emoji = 'a'.repeat(78) + '\u{1F370}' + 'tail';   // the cake straddles the cut
  const storage = bootWith([base({ id: 'e', details: undefined, costNote: emoji })]);
  const it = stored(storage, 'e');
  assert.ok(it.details.includes(emoji));
  assert.ok(!/[\ud800-\udbff]…$/.test(it.costNote), 'no lone high surrogate before the ellipsis');
});

// The same text through the two import doors that build items with
// sanitizeItem: a JSON file (export or backup) and a pasted agenda. Both used
// to slice silently (the file import gave no notice at all).
test('a JSON file import keeps a long cost note whole', async () => {
  const storage = makeStorage({ [LS_KEY]: { version: 1, activeTripId: 'T', trips: [{ id: 'T', name: 'Trip', currency: 'USD', items: [] }] } });
  const app = bootApp({ storage });
  const exported = { version: 1, trip: { id: 'X', name: 'Imported', currency: 'USD', items: [base({ id: 'x1', costNote: NOTE })] } };
  await app.pickImportFile(new File([JSON.stringify(exported)], 'trip.json', { type: 'application/json' }));
  await app.settle();
  const imported = storage.json(LS_KEY).trips.find(t => t.name === 'Imported');
  assert.ok(imported, 'the file imported a trip');
  const it = imported.items[0];
  assert.ok(it.costNote.length <= 80 && it.costNote.endsWith('…'));
  assert.ok(it.details.includes(NOTE));
});

test('a pasted agenda keeps a long cost note whole, with a note and no approval needed', async () => {
  const storage = makeStorage({
    [LS_KEY]: { version: 1, activeTripId: 'T', trips: [{ id: 'T', name: 'Trip', currency: 'USD', items: [] }] },
    'trip-planner:assist:tier': 'copy',
  });
  const app = bootApp({ storage });
  app.$('#assistPasteBox').value = JSON.stringify([{ type: 'activity', title: 'Call Thai Airways', startDate: '2027-10-23', costNote: NOTE }]);
  await Promise.all(app.$('#assistTierBody').dispatch('click', { target: target({ matches: ['#assistPasteParse'] }) }));
  const it = storage.json(LS_KEY).trips[0].items.find(i => i.title === 'Call Thai Airways');
  assert.ok(it, 'imported in one press, no approval asked');
  assert.ok(it.details.includes(NOTE));
});
