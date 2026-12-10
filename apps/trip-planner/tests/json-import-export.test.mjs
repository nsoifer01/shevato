// JSON export and Import JSON, driven through the shipped app.js (app-harness).
//
// What is pinned: the standard filenames (assets/js/json-file.js), that an
// export writes nothing, that a file round-trips into an equivalent trip,
// that importing the same trip twice adds it once, that a file from another
// app / an empty / malformed file is refused with nothing changed, that a
// refused write leaves storage as it was, and that the non-JSON exports
// (CSV, ICS) kept their names and content types through the shared download.
//
// Oracles: the expected trips are the literal fixtures below, compared field
// by field, never the app's own output re-read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { bootApp, makeStorage, LS_KEY, item, trip, dbOf } from './app-harness.mjs';

const TL = createRequire(import.meta.url)('../js/trip-logic.js');

const STAMP = /\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(-\d+)?\.json$/;

// Every field an export must carry back. Values are already in the form the
// importer stores (three-letter currency, in-range dates, known type/status).
const TOKYO_ITEMS = [
  item({ id: 'a1', type: 'flight', title: 'NRT arrival', location: 'Narita', startDate: '2027-06-10', startTime: '09:30', endTime: '13:45', status: 'booked', cost: 640, costCurrency: 'USD', costNote: 'one way', confirmation: 'ABC123', details: 'Seat 31A', payment: 'card' }),
  item({ id: 'a2', type: 'stay', title: 'Shinjuku hotel', location: 'Shinjuku', startDate: '2027-06-10', endDate: '2027-06-14', status: 'to-book', bookBy: '2027-05-01', estCost: 900, estCostCurrency: 'USD' }),
  item({ id: 'a3', type: 'activity', title: 'teamLab', location: 'Toyosu', startDate: '2027-06-11', startTime: '18:00', status: 'decide' }),
];
const tokyo = () => ({ ...trip('t-tokyo', 'Tokyo & Kyoto: 2027!', TOKYO_ITEMS.map((i) => ({ ...i }))), budget: 5000, travelers: ['Ana', 'Ben'], packing: [{ id: 'p1', text: 'Adapter', done: false }] });

// The parts of a trip an import must hand back: everything except the ids
// and createdAt stamps an import regenerates. An empty value ('' / null / [])
// and an absent field are the same thing to the app (the importer writes the
// defaults out explicitly), so both read as absent here; any real value that
// differs still fails the comparison.
function content(t) {
  const empty = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
  const strip = (v) => {
    if (Array.isArray(v)) return v.map(strip);
    if (!v || typeof v !== 'object') return v;
    const out = {};
    for (const k of Object.keys(v).sort()) if (k !== 'id' && k !== 'createdAt' && !empty(v[k])) out[k] = strip(v[k]);
    return out;
  };
  return strip(JSON.parse(JSON.stringify(t)));
}

const file = (text, name = 'x.json') => new File([text], name, { type: 'application/json' });
const trips = (app) => app.storage.json(LS_KEY).trips;

test('Export trip (JSON): standard name, {app, version, trip} payload, and nothing written', async () => {
  const app = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([tokyo()]) }) });
  await app.settle();
  const before = app.writes.length;
  await app.menu('export-trip');
  assert.equal(app.downloads.length, 1);
  const { filename, attached } = app.downloads[0];
  assert.match(filename, /^trip-planner-tokyo-kyoto-2027-/);
  assert.match(filename, STAMP);
  assert.ok(attached, 'the anchor is attached to the document before the click');
  const payload = JSON.parse(await app.downloadText(0));
  assert.equal(payload.app, 'trip-planner');
  assert.equal(payload.version, 1);
  assert.deepEqual(content(payload.trip), content(tokyo()));
  assert.equal(app.writes.length, before, 'exporting must not write to storage');
  assert.ok(app.toasts().some((t) => t.includes(filename)), 'the toast names the file');
});

test('Export trip (JSON): a name with no Latin letters falls back to "trip"', async () => {
  const app = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([trip('t1', '東京旅行', [item()])]) }) });
  await app.menu('export-trip');
  assert.match(app.downloads[0].filename, /^trip-planner-trip-\d{4}-/);
});

test('Export all trips (JSON): full-backup name, every trip, and the save banner uses the same export', async () => {
  const t2 = trip('t-2', 'Lisbon', [item({ title: 'Tram 28' })]);
  const app = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([tokyo(), t2]) }) });
  await app.menu('export-all');
  assert.match(app.downloads[0].filename, /^trip-planner-full-backup-/);
  assert.match(app.downloads[0].filename, STAMP);
  const payload = JSON.parse(await app.downloadText(0));
  assert.equal(payload.app, 'trip-planner');
  assert.deepEqual(payload.trips.map(content), [content(tokyo()), content(t2)]);
});

test('round trip: a one-trip export imports on another device as an equivalent trip', async () => {
  const from = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([tokyo()]) }) });
  await from.menu('export-trip');
  const text = await from.downloadText(0);

  const to = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([trip('t-own', 'My own trip', [item({ title: 'Keep me' })])]) }) });
  const input = await to.pickImportFile(file(text, from.downloads[0].filename));
  await to.settle();
  const stored = trips(to);
  assert.equal(stored.length, 2, 'import adds, it never replaces');
  assert.equal(stored[0].name, 'My own trip', 'the existing trip is untouched');
  assert.deepEqual(content(stored[1]), content(tokyo()));
  assert.equal(input.value, '', 'the input is reset so the same file can be picked again');
  assert.ok(to.toasts().some((t) => t.startsWith('Imported 1 trip')), to.toasts().join(' | '));
});

test('round trip: a full backup restores every trip on an empty device', async () => {
  const t2 = trip('t-2', 'Lisbon', [item({ title: 'Tram 28' })]);
  const from = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([tokyo(), t2]) }) });
  await from.menu('export-all');
  const to = bootApp();
  await to.pickImportFile(file(await from.downloadText(0)));
  await to.settle();
  const names = trips(to).map((t) => t.name);
  assert.ok(names.includes('Tokyo & Kyoto: 2027!') && names.includes('Lisbon'), names.join(', '));
  assert.deepEqual(content(trips(to).find((t) => t.name === 'Lisbon')), content(t2));
});

test('duplicates: importing the same file twice adds the trip once', async () => {
  const text = JSON.stringify({ version: 1, trip: tokyo() });
  const app = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([trip('t-own', 'Mine', [item()])]) }) });
  await app.pickImportFile(file(text));
  await app.settle();
  assert.equal(trips(app).length, 2);
  const writes = app.writes.length;
  await app.pickImportFile(file(text));
  await app.settle();
  assert.equal(trips(app).length, 2, 'the second import adds nothing');
  assert.equal(app.writes.length, writes, 'and writes nothing');
  assert.ok(app.toasts().some((t) => t.includes('already here')), app.toasts().join(' | '));
});

test('duplicates: a backup restored onto a device that has some of its trips adds only the missing ones', async () => {
  const t2 = trip('t-2', 'Lisbon', [item({ title: 'Tram 28' })]);
  const app = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([tokyo()]) }) });
  await app.pickImportFile(file(JSON.stringify(dbOf([tokyo(), t2]))));
  await app.settle();
  assert.deepEqual(trips(app).map((t) => t.name), ['Tokyo & Kyoto: 2027!', 'Lisbon']);
  assert.ok(app.toasts().some((t) => t.includes('Imported 1 trip (1 already here, skipped)')), app.toasts().join(' | '));
});

test('conflicts: a file trip that differs from the stored one is added alongside, never over it', async () => {
  const edited = tokyo();
  edited.items[0].title = 'NRT arrival (moved)';
  const app = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([tokyo()]) }) });
  await app.pickImportFile(file(JSON.stringify({ version: 1, trip: edited })));
  await app.settle();
  const stored = trips(app);
  assert.equal(stored.length, 2);
  assert.equal(stored[0].items[0].title, 'NRT arrival', 'the stored trip is not overwritten');
  assert.equal(stored[1].items[0].title, 'NRT arrival (moved)');
});

test('legacy files: an export and a backup written before the app field existed still import', async () => {
  // exactly what exportTrip / exportAll wrote until 2026-11-30
  const legacyExport = JSON.stringify({ version: 1, trip: tokyo() }, null, 2);
  const legacyBackup = JSON.stringify({ version: 1, activeTripId: 't-2', trips: [trip('t-2', 'Lisbon', [item({ title: 'Tram 28' })])] }, null, 2);
  const app = bootApp();
  await app.pickImportFile(file(legacyExport, 'tokyo-kyoto-2027.json'));
  await app.settle();
  await app.pickImportFile(file(legacyBackup, 'trip-planner-backup.json'));
  await app.settle();
  assert.deepEqual(trips(app).map((t) => t.name).filter((n) => n !== 'My trip'), ['Tokyo & Kyoto: 2027!', 'Lisbon']);
});

for (const [label, text, expect] of [
  ['an empty file', '', /That file is empty/],
  ['a whitespace-only file', '  \n ', /That file is empty/],
  ['malformed JSON', '{"trips": [', /not valid JSON/],
  ['a JSON array', '[1,2,3]', /holds JSON, but not an export/],
  ['a MapTap Rivals backup', JSON.stringify({ app: 'maptap-rivals', version: 1, rivals: [], games: [] }), /MapTap Rivals export, not a Trip Planner one/],
  ['a legacy Gym Tracker export', JSON.stringify({ programs: [], sessions: [], settings: {}, version: '2.0' }), /Gym Tracker export/],
  ['an unrelated object', JSON.stringify({ hello: 'world' }), /not a Trip Planner export/],
  ['a backup holding no usable trips', JSON.stringify({ trips: [{ name: 'no items' }] }), /No trips found/],
]) {
  test(`refused with nothing changed: ${label}`, async () => {
    const app = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([tokyo()]) }) });
    await app.settle();
    const stored = app.storage.get(LS_KEY);
    const writes = app.writes.length;
    await app.pickImportFile(file(text));
    await app.settle();
    assert.equal(app.storage.get(LS_KEY), stored);
    assert.equal(app.writes.length, writes);
    const last = app.toasts().at(-1) || '';
    assert.match(last, /^Import failed: /);
    assert.match(last, expect);
  });
}

test('cancelling the picker (no file) does nothing and says nothing', async () => {
  const app = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([tokyo()]) }) });
  await app.settle();
  const toasts = app.toasts().length;
  const writes = app.writes.length;
  await app.pickImportFile(null);
  await app.settle();
  assert.equal(app.writes.length, writes);
  assert.equal(app.toasts().length, toasts);
});

test('a refused write (storage full) takes every imported trip back out', async () => {
  const app = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([tokyo()]) }) });
  const stored = app.storage.get(LS_KEY);
  const set = app.storage.map.set.bind(app.storage.map);
  app.storage.map.set = (k, v) => { if (k === LS_KEY) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); return set(k, v); };
  await app.pickImportFile(file(JSON.stringify(dbOf([trip('t-2', 'Lisbon', [item()]), trip('t-3', 'Porto', [item()])]))));
  await app.settle();
  app.storage.map.set = set;
  assert.equal(app.storage.get(LS_KEY), stored, 'storage holds exactly what it held before');
  assert.match(app.toasts().at(-1), /out of storage space \(every app on shevato\.com shares it\)\. Nothing was changed/);
  // the in-memory db was rolled back too: the next ordinary save writes no Lisbon
  await app.menu('export-all');
  const payload = JSON.parse(await app.downloadText(app.downloads.length - 1));
  assert.deepEqual(payload.trips.map((t) => t.name), ['Tokyo & Kyoto: 2027!']);
});

test('non-JSON exports keep their names and types through the shared download', async () => {
  const app = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([tokyo()]) }) });
  await app.menu('export-csv');
  await app.menu('export-ics');
  assert.equal(app.downloads[0].filename, 'tokyo-kyoto-2027.csv');
  assert.equal(app.downloads[1].filename, 'tokyo-kyoto-2027.ics');
  const { resolveObjectURL } = await import('node:buffer');
  assert.equal(resolveObjectURL(app.downloads[0].href).type, 'text/csv');
  assert.equal(resolveObjectURL(app.downloads[1].href).type, 'text/calendar');
  assert.match(await app.downloadText(0), /NRT arrival/);
  assert.match(await app.downloadText(1), /BEGIN:VCALENDAR/);
});

test('the pasted-agenda reader still recognises the export shape with the new app field', async () => {
  const from = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([tokyo()]) }) });
  await from.menu('export-trip');
  const found = TL.findAgendaPayloads(await from.downloadText(0));
  assert.equal(found.payloads.length, 1);
  assert.equal(found.payloads[0].shape, 'export');
  assert.equal(found.payloads[0].entries.length, TOKYO_ITEMS.length);
});

test('a refused import keeps an earlier unsaved edit\'s warning: it restores the banner state, never clears it', async () => {
  const app = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([tokyo()]) }) });
  await app.settle();
  // the warning is taken down by #saveBanner.remove(), and only then
  let cleared = 0;
  app.$('#saveBanner').remove = () => { cleared++; };
  const set = app.storage.map.set.bind(app.storage.map);
  app.storage.map.set = (k, v) => { if (k === LS_KEY) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); return set(k, v); };
  await app.menu('duplicate-trip'); // an ordinary edit fails: it exists only in memory now
  await app.settle();
  await app.pickImportFile(file(JSON.stringify(dbOf([trip('t-9', 'Porto', [item()])]))));
  await app.settle();
  assert.equal(cleared, 0, 'the failed import must not take down the earlier edit\'s warning');
  app.storage.map.set = set;
  await app.menu('duplicate-trip'); // storage works again: this save carries both duplicates
  await app.settle();
  assert.equal(cleared, 1, 'the warning comes down once a save succeeds');
  assert.equal(app.storage.json(LS_KEY).trips.length, 3, 'the earlier unsaved duplicate was kept in memory and stored now');
});

test('share link: "Import as my trip" twice adds the trip once and opens the copy already here', async () => {
  const { bytesToBase64url } = TL;
  const shared = { name: 'Friend weekend', currency: 'EUR', items: [{ type: 'activity', title: 'Cliff walk', location: 'Lisbon', startDate: '2027-06-10', startTime: '10:00', status: 'booked' }] };
  const bytes = new TextEncoder().encode(JSON.stringify({ version: 1, trip: shared }));
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  const hash = '#share=' + bytesToBase64url(new Uint8Array(await new Response(stream).arrayBuffer()));
  const storage = makeStorage({ [LS_KEY]: dbOf([trip('M', 'My own plans', [])]) });
  for (let i = 0; i < 2; i++) {
    const app = bootApp({ storage, hash });
    await app.until(() => app.bodyHas('tp-shared'), 'the shared view');
    await app.fire('#sharedImport', 'click');
    await app.settle();
    if (i === 1) assert.ok(app.toasts().some((t) => /Friend weekend.{0,6} is already in your planner\. Nothing was added\./.test(t)), app.toasts().join(' | '));
  }
  assert.deepEqual(storage.json(LS_KEY).trips.map((t) => t.name), ['My own plans', 'Friend weekend']);
});

test('duplicates: two identical trips in one backup are both kept; only stored copies cause a skip', async () => {
  const twin = (id) => ({ ...trip(id, 'Bali', [item({ title: 'Uluwatu', startDate: '2027-07-01' })]) });
  const backup = JSON.stringify(dbOf([twin('b1'), twin('b2')]));
  const empty = bootApp();
  await empty.settle();
  const own = empty.storage.json(LS_KEY) ? empty.storage.json(LS_KEY).trips.length : 0;
  await empty.pickImportFile(file(backup));
  await empty.settle();
  assert.equal(trips(empty).filter((t) => t.name === 'Bali').length, 2, 'both twins land on a device that has neither');
  assert.equal(trips(empty).length, own + 2);

  const one = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([twin('b1')]) }) });
  await one.pickImportFile(file(backup));
  await one.settle();
  assert.equal(trips(one).filter((t) => t.name === 'Bali').length, 2, 'the device had one, so one is added');
  assert.ok(one.toasts().some((t) => t.includes('Imported 1 trip (1 already here, skipped)')), one.toasts().join(' | '));
});
