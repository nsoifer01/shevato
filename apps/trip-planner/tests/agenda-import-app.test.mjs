// The pasted-agenda import through the REAL app.js (app-harness): one press of
// "Add the AI's reply" on the copy/paste tier, against the sanitized 60-item
// Japan + Thailand export, read back from storage. The expected numbers are
// counted from the fixtures by hand (10 Kyoto items on Jan 14, 9 on Jan 15),
// and "protected items unchanged" is a byte comparison of the stored items
// before and after, never the planner's own report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bootApp, makeStorage, target, LS_KEY } from './app-harness.mjs';

const fixture = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8');
const EXPORT = JSON.parse(fixture('japan-thailand-2027.json'));
const KYOTO = fixture('kyoto-2027-01-14-15-reply.txt');
const KYOTO_COUNT = 19;

function seeded(extraItems = []) {
  const trip = structuredClone(EXPORT.trip);
  trip.items.push(...extraItems);
  return makeStorage({
    [LS_KEY]: { version: 1, activeTripId: trip.id, trips: [trip] },
    'trip-planner:assist:tier': 'copy',
  });
}

const stored = (storage) => storage.json(LS_KEY).trips[0];
const byId = (items) => new Map(items.map((it) => [it.id, JSON.stringify(it)]));

async function pasteAndAdd(app, text) {
  app.$('#assistPasteBox').value = text;
  const btn = target({ matches: ['#assistPasteParse'] });
  await Promise.all(app.$('#assistTierBody').dispatch('click', { target: btn }));
}

async function setMode(app, value) {
  const radio = target({});
  radio.name = 'agendaMode';
  radio.value = value;
  await Promise.all(app.$('#assistTierBody').dispatch('change', { target: radio }));
}

test('one press adds the whole Kyoto Jan 14-15 agenda and leaves all 60 existing items byte-identical', async () => {
  const storage = seeded();
  const app = bootApp({ storage });
  const before = stored(storage).items;
  // opened from a DIFFERENT day's card: the JSON dates still decide placement
  await app.dayAct('ask-day', '2027-01-02');
  await pasteAndAdd(app, KYOTO);

  const after = stored(storage).items;
  assert.equal(after.length, 60 + KYOTO_COUNT);
  const was = byId(before);
  for (const [id, json] of was) assert.equal(JSON.stringify(after.find((it) => it.id === id)), json, `item ${id} unchanged`);
  const added = after.filter((it) => !was.has(it.id));
  assert.equal(added.filter((it) => it.startDate === '2027-01-14').length, 10);
  assert.equal(added.filter((it) => it.startDate === '2027-01-15').length, 9);
  assert.equal(added.filter((it) => it.startDate === '2027-01-02').length, 0);
  // the trip's own settings are untouched
  const t = stored(storage);
  assert.equal(t.name, EXPORT.trip.name);
  assert.equal(t.currency, EXPORT.trip.currency);
  assert.equal(t.budget, EXPORT.trip.budget);
  assert.deepEqual(t.visaExtras, EXPORT.trip.visaExtras);
  // fields as the reply gave them, in the app's stored shape
  const lunch = added.find((it) => it.title === 'Shoraian');
  assert.equal(lunch.meal, 'lunch');
  assert.equal(lunch.estCost, 4500);
  assert.equal(lunch.estCostCurrency, 'JPY');
  assert.equal(lunch.cost, null, 'an estimate never becomes a confirmed cost');
  assert.equal(lunch.status, 'to-book');
  assert.equal(lunch.details, 'Tofu kaiseki in a riverside villa; ask the hotel to reserve.');
  assert.equal(new Set(added.map((it) => it.id)).size, KYOTO_COUNT, 'fresh unique ids');
  assert.equal(app.$('#assistPasteBox').value, '', 'the box is cleared after a successful import');
  assert.ok(app.toasts().some((m) => /Added 19 items across 2 days/.test(m)), app.toasts().join(' | '));
  assert.deepEqual(app.errors, []);
});

test('the import is ONE undo step, redo brings it all back, and a reload keeps it', async () => {
  const storage = seeded();
  const app = bootApp({ storage });
  await pasteAndAdd(app, KYOTO);
  assert.equal(stored(storage).items.length, 79);
  await app.fire('#undoBtn', 'click');
  assert.equal(stored(storage).items.length, 60, 'a single undo removes every imported item');
  await app.fire('#redoBtn', 'click');
  assert.equal(stored(storage).items.length, 79);
  const reloaded = bootApp({ storage });
  assert.equal(stored(storage).items.length, 79);
  assert.deepEqual(reloaded.errors, []);
});

test('the same reply pasted twice adds nothing the second time', async () => {
  const storage = seeded();
  const app = bootApp({ storage });
  await pasteAndAdd(app, KYOTO);
  const once = JSON.stringify(stored(storage).items);
  await pasteAndAdd(app, KYOTO);
  assert.equal(JSON.stringify(stored(storage).items), once);
  assert.ok(app.toasts().some((m) => /Nothing new to add/.test(m)));
});

test('the trip\'s own export pasted back changes nothing and replaces no trip metadata', async () => {
  const storage = seeded();
  const app = bootApp({ storage });
  const before = storage.get(LS_KEY);
  const other = structuredClone(EXPORT);
  other.trip.name = 'Not my trip'; other.trip.currency = 'EUR';
  await pasteAndAdd(app, JSON.stringify(other, null, 2));
  assert.equal(storage.get(LS_KEY), before);
});

test('invalid JSON and a partly invalid agenda change nothing at all', async () => {
  const storage = seeded();
  const app = bootApp({ storage });
  const before = storage.get(LS_KEY);
  await pasteAndAdd(app, '```json\n{"tripActions":[{"op":"add","item":{"type":"activity",}}]}\n```');
  assert.equal(storage.get(LS_KEY), before);
  const broken = KYOTO.replace('"startDate": "2027-01-15", "startTime": "14:15"', '"startDate": "2027-15-01", "startTime": "14:15"');
  assert.notEqual(broken, KYOTO);
  await pasteAndAdd(app, broken);
  assert.equal(storage.get(LS_KEY), before, 'not one of the 18 valid items was added');
  assert.ok(app.toasts().some((m) => /could not be read/.test(m)));
  assert.ok(app.toasts().some((m) => /One problem in the JSON, so nothing was added/.test(m)));
  assert.match(String(app.$('#assistPasteSummary').innerHTML), /Item 15 &quot;Kinkaku-ji&quot;: startDate/);
});

test('Replace unbooked agenda removes only the unbooked plans on the covered dates', async () => {
  const plans = [
    { id: 'old-1', type: 'activity', title: 'Old idea', location: 'Kyoto', startDate: '2027-01-14', startTime: '10:00', status: 'to-book' },
    { id: 'old-2', type: 'note', title: 'Maybe', startDate: '2027-01-15', status: 'decide' },
    { id: 'ticket', type: 'activity', title: 'Booked show', startDate: '2027-01-14', startTime: '20:00', status: 'booked', confirmation: 'X1' },
    { id: 'elsewhere', type: 'activity', title: 'Other day', startDate: '2027-01-13', status: 'to-book' },
  ];
  const storage = seeded(plans);
  const app = bootApp({ storage });
  const before = stored(storage).items;
  await setMode(app, 'replace');
  await pasteAndAdd(app, KYOTO);
  const after = stored(storage).items;
  const ids = new Set(after.map((it) => it.id));
  assert.equal(ids.has('old-1'), false);
  assert.equal(ids.has('old-2'), false);
  for (const it of before.filter((x) => !['old-1', 'old-2'].includes(x.id))) {
    assert.equal(JSON.stringify(after.find((x) => x.id === it.id)), JSON.stringify(it), `${it.title} unchanged`);
  }
  assert.equal(after.length, before.length - 2 + KYOTO_COUNT);
  // and that whole replace is one undo step
  await app.fire('#undoBtn', 'click');
  assert.equal(JSON.stringify(stored(storage).items), JSON.stringify(before));
});

test('a JSON export of the trip after the import carries every imported field', async () => {
  const storage = seeded();
  const app = bootApp({ storage });
  await pasteAndAdd(app, KYOTO);
  // export trip JSON is the stored trip; what is stored is what exports
  const t = stored(storage);
  const kinkaku = t.items.find((it) => it.title === 'Kinkaku-ji');
  assert.deepEqual(
    { location: kinkaku.location, startDate: kinkaku.startDate, startTime: kinkaku.startTime, endTime: kinkaku.endTime, mapsQuery: kinkaku.mapsQuery, estCost: kinkaku.estCost, estCostCurrency: kinkaku.estCostCurrency },
    { location: 'Kyoto', startDate: '2027-01-15', startTime: '14:15', endTime: '15:15', mapsQuery: 'Kinkaku-ji Kyoto', estCost: 500, estCostCurrency: 'JPY' },
  );
});

test('"Review one by one" keeps the card flow: the same reply becomes cards and nothing is stored', async () => {
  const storage = seeded();
  const app = bootApp({ storage });
  const before = storage.get(LS_KEY);
  app.$('#assistPasteBox').value = KYOTO;
  await Promise.all(app.$('#assistTierBody').dispatch('click', { target: target({ matches: ['#assistPasteReview'] }) }));
  assert.equal(storage.get(LS_KEY), before);
  assert.ok(app.proposalCards('#assistMessages').length > 0, 'the reply rendered as review cards');
});
