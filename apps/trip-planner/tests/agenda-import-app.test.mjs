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
import { createRequire } from 'node:module';
import { bootApp, makeStorage, target, LS_KEY } from './app-harness.mjs';

const TL = createRequire(import.meta.url)('../js/trip-logic.js');

const fixture = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8');
const EXPORT = JSON.parse(fixture('japan-thailand-2027.json'));
const KYOTO = fixture('acceptance/kyoto-2027-01-14-15-reply.txt');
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
// the fixture's items in the canonical key order every save writes (2026-12-09)
const byId = (items) => new Map(items.map((it) => [it.id, JSON.stringify(TL.canonicalItem(it))]));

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
  const broken = KYOTO.replace(/("title": "Kinkaku-ji",\s*"location": "Kyoto",\s*"startDate": )"2027-01-15"/, '$1"2027-15-01"');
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

// ---- round 2: approval, provenance, failed imports leave no trace ----------

async function tick(app, id, checked = true) {
  const box = target({});
  box.id = id;
  box.checked = checked;
  await Promise.all(app.$('#assistTierBody').dispatch('change', { target: box }));
}
const MIXED = JSON.stringify([
  { type: 'activity', title: 'Philosopher\'s Path', location: 'Kyoto', startDate: '2027-01-14', startTime: '10:00' },
  { type: 'stay', title: 'Second Kyoto hotel', location: 'Kyoto', startDate: '2027-01-14', endDate: '2027-01-15' },
  { type: 'activity', title: 'Far later', startDate: '2027-03-01' },
]);

test('a partial import is refused until the traveller approves exactly that outcome, and the refusal leaves no write and no undo step', async () => {
  const storage = seeded();
  const app = bootApp({ storage });
  const before = storage.get(LS_KEY);
  const writes = app.writes.length;
  app.$('#assistPasteBox').value = MIXED;
  await Promise.all(app.$('#assistTierBody').dispatch('input', { target: app.$('#assistPasteBox') }));
  await pasteAndAdd(app, MIXED);
  assert.equal(storage.get(LS_KEY), before);
  assert.equal(app.writes.slice(writes).filter(k => k === LS_KEY).length, 0, 'not one write of the trip');
  assert.equal(app.$('#undoBtn').disabled, true, 'no undo step was filed');
  assert.equal(app.toasts().length, 0, 'no toast over the button');
  // the summary said so, and named both
  const html = String(app.$('#assistPasteSummary').innerHTML);
  assert.match(html, /Second Kyoto hotel/);
  assert.match(html, /Far later/);
  assert.match(html, /the trip goes from 60 items to 61 items/);
  await tick(app, 'agendaApprove');
  await pasteAndAdd(app, MIXED);
  const items = stored(storage).items;
  assert.equal(items.length, 61, 'exactly what the summary predicted');
  assert.ok(items.some(i => i.title === 'Philosopher\'s Path'));
  assert.ok(!items.some(i => i.title === 'Second Kyoto hotel' || i.title === 'Far later'));
});

test('an approval does not carry over to a different outcome', async () => {
  const storage = seeded();
  const app = bootApp({ storage });
  app.$('#assistPasteBox').value = MIXED;
  await tick(app, 'agendaApprove');
  // ticking "add outside items" changes what would be left out: approval resets
  await tick(app, 'agendaIncludeOutside');
  const before = storage.get(LS_KEY);
  await pasteAndAdd(app, MIXED);
  assert.equal(storage.get(LS_KEY), before);
});

test('an AI agenda claiming a booking lands as To book with its price as an estimate; a trusted export restore keeps them', async () => {
  const reply = readFileSync(fileURLToPath(new URL('./fixtures/ai-replies/fabricated-booking.txt', import.meta.url)), 'utf8');
  const storage = seeded();
  const app = bootApp({ storage });
  const confirmedBefore = stored(storage).items.filter(i => i.status === 'booked').length;
  await pasteAndAdd(app, reply);
  const items = stored(storage).items;
  const kik = items.find(i => i.title === 'Kikunoi Honten');
  assert.equal(kik.status, 'to-book');
  assert.equal(kik.cost, null);
  assert.equal(kik.estCost, 38000);
  assert.equal(kik.confirmation, '');
  assert.equal(kik.place, undefined);
  assert.equal(items.filter(i => i.status === 'booked').length, confirmedBefore, 'no new confirmed booking');

  const data = structuredClone(EXPORT);
  const hotel = data.trip.items.find(i => i.confirmation);
  data.trip.items = [{ ...hotel, title: 'Restored booking', startDate: '2027-02-01', endDate: '2027-02-02' }];
  const text = JSON.stringify(data);
  const storage2 = makeStorage({ [LS_KEY]: { version: 1, activeTripId: 'e', trips: [{ id: 'e', name: 'Empty', currency: 'USD', items: [] }] }, 'trip-planner:assist:tier': 'copy' });
  const app2 = bootApp({ storage: storage2 });
  app2.$('#assistPasteBox').value = text;
  await tick(app2, 'agendaTrusted');
  await pasteAndAdd(app2, text);
  const restored = stored(storage2).items[0];
  assert.equal(restored.status, 'booked');
  assert.equal(restored.cost, hotel.cost);
  assert.equal(restored.confirmation, hotel.confirmation);
});

test('the summary lists the warnings the import would add and says plainly what was not checked', async () => {
  const storage = seeded();
  const app = bootApp({ storage });
  const text = JSON.stringify([{ type: 'activity', title: 'Lunch near Kansai airport', location: 'Osaka', startDate: '2027-01-16', startTime: '12:00', endTime: '13:00' }]);
  app.$('#assistPasteBox').value = text;
  await tick(app, 'agendaTrusted', false);
  const html = String(app.$('#assistPasteSummary').innerHTML);
  assert.match(html, /Checked by the app/);
  assert.match(html, /is scheduled while &quot;Osaka \(KIX\) to Bangkok \(BKK\)&quot; is under way/);
  assert.match(html, /Not checked: opening hours, weekly closing days and holidays for 1 timed place/);
});

test('details far past the old 500 limit survive the import, a reload and the stored export', async () => {
  const long = 'Reserve on the official website. '.repeat(100).trim();
  assert.ok(long.length > 3000 && long.length < 5000);
  const storage = seeded();
  const app = bootApp({ storage });
  await pasteAndAdd(app, JSON.stringify([{ type: 'activity', title: 'Long notes', location: 'Kyoto', startDate: '2027-01-14', details: long }]));
  // stored split for older copies (first 500 on the item, the rest on the trip)
  const raw = stored(storage).items.find(i => i.title === 'Long notes');
  assert.equal(raw.details, long.slice(0, 500));
  assert.equal(stored(storage).detailsOverflow.find(e => e.id === raw.id).rest, long.slice(500));
  const unpacked = () => { const db = storage.json(LS_KEY); TL.unpackDetailsFromStorage(db); return db.trips[0].items.find(i => i.title === 'Long notes').details; };
  assert.equal(unpacked(), long);
  bootApp({ storage });
  assert.equal(unpacked(), long, 'repair on load keeps it');
});

test('with locations this device already knows, the summary flags an unreachable hop and a stop far from that night\'s stay; nothing is looked up', async () => {
  const storage = makeStorage({
    [LS_KEY]: { version: 1, activeTripId: 'T', trips: [{ id: 'T', name: 'Kyoto', currency: 'USD', items: [
      { id: 'stay', type: 'stay', title: 'Cross Hotel Kyoto', location: 'Kyoto', startDate: '2027-01-10', endDate: '2027-01-16', status: 'booked' },
    ] }] },
    'trip-planner:assist:tier': 'copy',
    'trip-planner:geo:v3': { kyoto: { lat: 35.0116, lon: 135.7681, conf: 'confident' }, tokyo: { lat: 35.6762, lon: 139.6503, conf: 'confident' } },
  });
  const app = bootApp({ storage });
  // the app's own boot lookup (a stay with no saved position is anchored
  // once, README "the one lookup made regardless") settles first
  await new Promise(r => setTimeout(r, 50));
  const fetches = app.fetches.length;
  app.$('#assistPasteBox').value = JSON.stringify([
    { type: 'activity', title: 'Kiyomizu-dera', location: 'Kyoto', startDate: '2027-01-14', startTime: '10:00' },
    { type: 'activity', title: 'Shibuya Sky', location: 'Tokyo', startDate: '2027-01-14', startTime: '10:30' },
  ]);
  await tick(app, 'agendaTrusted', false);
  const html = String(app.$('#assistPasteSummary').innerHTML);
  assert.match(html, /&quot;Shibuya Sky&quot; is about .* away but is scheduled 30 min after &quot;Kiyomizu-dera&quot;/);
  assert.match(html, /&quot;Shibuya Sky&quot; on Jan 14, 2027 is about 3\d\d km from that night&#39;s stay, &quot;Cross Hotel Kyoto&quot;/);
  // Kiyomizu-dera and the hotel are both located only by the Kyoto centroid,
  // which cannot measure a distance inside Kyoto (warnablePair): said, not judged
  assert.match(html, /travel time and distance for 1 item\b/);
  await new Promise(r => setTimeout(r, 50));
  assert.equal(app.fetches.length, fetches, 'the summary made no network request');
});

// ---- round 3: failed writes, and changes arriving from elsewhere ---------

test('a storage write that fails (quota) leaves the trip, the screen and the undo history exactly as before; a retry imports once', async () => {
  const storage = seeded();
  const app = bootApp({ storage });
  const before = storage.get(LS_KEY);
  const realSet = storage.map.set.bind(storage.map);
  storage.map.set = (k, v) => { if (k === LS_KEY) throw new Error('QuotaExceededError'); return realSet(k, v); };
  await pasteAndAdd(app, KYOTO);
  storage.map.set = realSet;
  assert.equal(storage.get(LS_KEY), before);
  assert.equal(app.$('#undoBtn').disabled, true, 'no undo step for a write that never happened');
  assert.ok(app.toasts().some(m => /could not be saved .* nothing was added/.test(m)), app.toasts().join(' | '));
  await app.settle();
  assert.equal(app.toasts().filter(m => /Could not save:/.test(m)).length, 0, 'taken back, so not also the generic unsaved-changes toast');
  assert.equal(app.$('#assistPasteBox').value.length > 0, true, 'the paste is still there to retry');
  await pasteAndAdd(app, KYOTO);
  assert.equal(stored(storage).items.length, 79, 'the retry adds the 19 once, not 38');
});

test('an approval given before another device changed the trip does not carry over to the changed trip', async () => {
  const storage = seeded();
  const app = bootApp({ storage });
  app.$('#assistPasteBox').value = MIXED;
  await tick(app, 'agendaApprove');
  const remote = storage.json(LS_KEY);
  remote.trips[0].items.push({ id: 'remote-1', type: 'note', title: 'Added on the phone', startDate: '2027-01-12', status: 'to-book', createdAt: '2026-11-29T00:00:00.000Z' });
  app.deliverRemote(LS_KEY, remote);
  const after = storage.get(LS_KEY);
  await pasteAndAdd(app, MIXED);
  assert.equal(storage.get(LS_KEY), after, 'refused: the trip it was approved against no longer exists as it was');
  await tick(app, 'agendaApprove');
  await pasteAndAdd(app, MIXED);
  assert.equal(stored(storage).items.length, 62, '60 + the phone note + the one valid item');
});

test('an item another device added meanwhile is recognised at the press: the import skips it rather than doubling it', async () => {
  const storage = seeded();
  const app = bootApp({ storage });
  app.$('#assistPasteBox').value = KYOTO;
  const remote = storage.json(LS_KEY);
  remote.trips[0].items.push({ id: 'remote-k', type: 'activity', title: 'Kinkaku-ji', location: 'Kyoto', startDate: '2027-01-15', startTime: '14:15', status: 'to-book', createdAt: '2026-11-29T00:00:00.000Z' });
  app.deliverRemote(LS_KEY, remote);
  await pasteAndAdd(app, KYOTO);
  const items = stored(storage).items;
  assert.equal(items.filter(i => i.title === 'Kinkaku-ji').length, 1);
  assert.equal(items.length, 61 + 18);
});

// A pasted reply that only EDITS existing items, pasted after a guided "Plan my
// day" request on the copy tier (owner report 2026-11-30). The remembered plan
// makes the paste a discovery turn, but nothing in it is a place to look up.
// verifyDiscoveryProposals returned the bare proposals as `kept`, the caller
// read `k.proposal` on each, and the render threw "Cannot read properties of
// undefined (reading 'pid')" into the fallback. The reply must render as an
// ordinary turn: one card per update, no Maps check, no rewritten counts.
test('an update-only reply pasted after a guided plan request renders its cards without an error', async () => {
  const storage = seeded();
  const app = bootApp({ storage });
  await app.dayAct('ask-day', '2027-01-14');
  await Promise.all(app.$('#assistPlanner').dispatch('click', { target: target({ matches: ['[data-plan-send]'] }) }));
  assert.ok(app.clipboard.some((t) => t.includes('IMPORT FORMAT')), 'the guided request was copied first');
  const reply = 'Here are the edits, three options considered.\n```json\n' + JSON.stringify({ tripActions: [
    { op: 'update', match: { id: 'a25f226b-fecc-421a-b008-4bdce4eb8e0c' }, set: { details: 'Bag over 160 cm: book an oversized-baggage seat' } },
    { op: 'update', match: { title: 'Cross Hotel Kyoto' }, set: { details: 'Pay at hotel' } },
  ] }) + '\n```';
  const before = JSON.stringify(stored(storage).items);
  await pasteAndAdd(app, reply);
  await app.settle();

  assert.deepEqual(app.errors, []);
  const cards = app.proposalCards('#assistMessages');
  assert.deepEqual(cards.map((c) => c.dataset.op), ['update', 'update']);
  assert.ok(cards.every((c) => /^ap\d+$/.test(c.dataset.proposalId)), 'every card carries a real proposal id');
  const shown = [];
  const walk = (el) => { for (const c of el.children || []) { shown.push(String(c.textContent || c.innerHTML || '')); walk(c); } };
  walk(app.$('#assistMessages'));
  assert.ok(!shown.some((t) => /Checking these places|could not verify|did not send any items/i.test(t)), shown.join(' | '));
  assert.ok(shown.some((t) => /three options considered/.test(t)), 'the prose is not rewritten to a count of 0');
  assert.equal(JSON.stringify(stored(storage).items), before, 'nothing is applied until a card is accepted');
});
