// A LEG'S CHOSEN STAYS IN STORAGE (2026-12-09). `fromStay` and `toStay` hold a
// stay's id, and ids are local to one stored trip: every path that gives the
// items fresh ids (a JSON import, a share link, a trusted agenda restore) has
// to move the link onto the stay's NEW id, and the repair on load drops a value
// that is not one. An AI agenda may never set them. Driven through the shipped
// app.js (app-harness); the expected link is found by the stay's TITLE in what
// was stored, never by asking the app which stay it resolves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { bootApp, makeStorage, target, LS_KEY, item, trip, dbOf } from './app-harness.mjs';

const TL = createRequire(import.meta.url)('../js/trip-logic.js');

const items = () => [
  item({ id: 'st-old', type: 'stay', title: 'Sakura Lodge', location: 'Harbourtown', startDate: '2027-03-07', endDate: '2027-03-10', status: 'booked' }),
  item({ id: 'st-new', type: 'stay', title: 'Seafront Plaza', location: 'Harbourtown', startDate: '2027-03-10', endDate: '2027-03-13', status: 'booked' }),
  item({ id: 'lg', type: 'local', title: 'Morning transfer', location: 'Harbourtown', startDate: '2027-03-10', startTime: '09:00', fromStay: 'st-old', toStay: 'st-new' }),
];
const stored = (app) => app.storage.json(LS_KEY).trips;
const byTitle = (t, title) => t.items.find((it) => it.title === title);
const file = (text) => new File([text], 'x.json', { type: 'application/json' });

function assertLinked(t, what) {
  const legRow = byTitle(t, 'Morning transfer');
  assert.equal(legRow.fromStay, byTitle(t, 'Sakura Lodge').id, `${what}: fromStay is the old hotel's id`);
  assert.equal(legRow.toStay, byTitle(t, 'Seafront Plaza').id, `${what}: toStay is the new hotel's id`);
}

test('repair on load keeps a valid id and drops anything that is not one', async () => {
  const list = items();
  list.push(item({ id: 'bad1', type: 'local', title: 'Odd one', startDate: '2027-03-11', fromStay: 42, toStay: 'x'.repeat(101) }));
  list.push(item({ id: 'bad2', type: 'transport', title: 'Blank one', startDate: '2027-03-11', toStay: '   ' }));
  const app = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([trip('t1', 'Coast', list)]) }) });
  await app.settle();
  const t = stored(app)[0];
  assertLinked(t, 'after boot');
  for (const title of ['Odd one', 'Blank one']) {
    const row = byTitle(t, title);
    assert.equal('fromStay' in row || 'toStay' in row, false, `${title}: junk dropped`);
  }
});

test('JSON export and import: the link moves onto the imported stays\' fresh ids', async () => {
  const from = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([trip('t1', 'Coast', items())]) }) });
  await from.menu('export-trip');
  const to = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([trip('t-own', 'Mine', [item()])]) }) });
  await to.pickImportFile(file(await from.downloadText(0)));
  await to.settle();
  const imported = stored(to)[1];
  assert.notEqual(byTitle(imported, 'Seafront Plaza').id, 'st-new', 'the import gave fresh ids');
  assertLinked(imported, 'imported');
  // the same file a second time is recognised as the trip already here
  await to.pickImportFile(file(await from.downloadText(0)));
  await to.settle();
  assert.equal(stored(to).length, 2, 'duplicate detection still sees one trip');
});

test('share link: the shared copy and "Import as my trip" keep the link', async () => {
  const shared = TL.slimTripForShare(trip('t1', 'Coast', items()));
  const bytes = new TextEncoder().encode(JSON.stringify({ version: 1, trip: shared }));
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  const hash = '#share=' + TL.bytesToBase64url(new Uint8Array(await new Response(stream).arrayBuffer()));
  const storage = makeStorage({ [LS_KEY]: dbOf([trip('M', 'Mine', [])]) });
  const app = bootApp({ storage, hash });
  await app.until(() => app.bodyHas('tp-shared'), 'the shared view');
  await app.fire('#sharedImport', 'click');
  await app.settle();
  assertLinked(storage.json(LS_KEY).trips.find((t) => t.name === 'Coast'), 'imported from a link');
});

async function paste(app, text, trusted) {
  app.$('#assistPasteBox').value = text;
  const box = target({});
  box.id = 'agendaTrusted';
  box.checked = trusted;
  await Promise.all(app.$('#assistTierBody').dispatch('change', { target: box }));
  await Promise.all(app.$('#assistTierBody').dispatch('click', { target: target({ matches: ['#assistPasteParse'] }) }));
}
const emptyTrip = () => makeStorage({ [LS_KEY]: dbOf([trip('e', 'Empty', [])]), 'trip-planner:assist:tier': 'copy' });

test('an AI agenda cannot set a leg\'s stays; a trusted restore of the app\'s own export keeps them', async () => {
  const ai = JSON.stringify(items().map(({ createdAt, ...rest }) => ({ ...rest, status: 'to-book' })));
  const storage = emptyTrip();
  const app = bootApp({ storage });
  await paste(app, ai, false);
  const t = storage.json(LS_KEY).trips[0];
  const legRow = byTitle(t, 'Morning transfer');
  assert.ok(legRow, 'the leg itself was added');
  assert.equal('fromStay' in legRow || 'toStay' in legRow, false, 'an AI agenda never links a leg to a hotel');

  const exported = JSON.stringify({ app: 'trip-planner', version: 1, trip: trip('t1', 'Coast', items()) });
  const storage2 = emptyTrip();
  const app2 = bootApp({ storage: storage2 });
  await paste(app2, exported, true);
  assertLinked(storage2.json(LS_KEY).trips[0], 'trusted restore');
});
