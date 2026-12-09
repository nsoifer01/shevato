// What the traveller is told when storage, another tab or the network fails
// (2026-12-09 real-trip resilience audit, D2 D3 D4 U1 U2 U4). Driven through
// the shipped app.js in the harness; every expectation is the rule written
// out here (what was sent, what is stored, which words appear), never a
// number read back from the app. D1 and D5 need a browser (the rating row
// controls and the weather calls) and live in e2e/places.mjs and
// e2e/audit-fixes.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootApp, makeStorage, LS_KEY, item, trip, dbOf, target } from './app-harness.mjs';

const CLIENT_ID_KEY = 'trip-planner:assist:clientId';
const TIER_KEY = 'trip-planner:assist:tier';
const TIMEFMT_KEY = 'trip-planner:timefmt';

// A device whose storage refuses new writes to `keys`, the way a full
// localStorage throws QuotaExceededError from setItem.
function fullFor(storage, keys) {
  const real = storage.map.set.bind(storage.map);
  storage.map.set = (k, v) => {
    if (keys.includes(k)) { const e = new Error('The quota has been exceeded.'); e.name = 'QuotaExceededError'; throw e; }
    return real(k, v);
  };
  return () => { storage.map.set = real; };
}

const seeded = (extra = {}) => makeStorage({
  [LS_KEY]: dbOf([trip('t1', 'Syn trip', [item({ id: 'a1', title: 'Harbour museum', location: 'Harbourtown', startDate: '2027-03-02', startTime: '10:00' })]), trip('t2', 'Other trip')]),
  ...extra,
});

function textUnder(el) {
  return [el.textContent || '', ...(el.children || []).map(textUnder)].join(' ');
}

async function sendToSiteAssistant(app) {
  app.$('#assistInput').value = 'Plan my day';
  await app.fire('#assistSend', 'click');
  await app.settle();
}

test('D2 a full storage does not stop the free assistant: the request goes out with an id kept for the page', async () => {
  const storage = seeded({ [TIER_KEY]: 'site' });
  const bodies = [];
  const app = bootApp({
    storage,
    fetch: async (url, init) => {
      if (/tp-assist/.test(url)) bodies.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ reply: 'A synthetic reply.' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
  });
  await app.settle();
  fullFor(storage, [CLIENT_ID_KEY]);
  await sendToSiteAssistant(app);
  assert.equal(bodies.length, 1, 'one request reached the assistant');
  assert.match(bodies[0].clientId, /\S/, 'it carries an id');
  assert.doesNotMatch(textUnder(app.$('#assistMessages')), /Network error/);
  assert.equal(storage.get(CLIENT_ID_KEY), null, 'nothing was stored');
  await sendToSiteAssistant(app);
  assert.equal(bodies.length, 2);
  assert.equal(bodies[1].clientId, bodies[0].clientId, 'the same id for the rest of the page');
});

test('U4 an assistant request that never answers ends as a timeout, not a network error', async () => {
  const storage = seeded({ [TIER_KEY]: 'site' });
  const app = bootApp({
    storage,
    fetch: (url, init) => new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')));
    }),
  });
  await app.settle();
  await sendToSiteAssistant(app);
  app.runTimers(); // the 60 s abort
  await app.settle();
  const said = textUnder(app.$('#assistMessages'));
  assert.match(said, /did not answer in time/);
  assert.doesNotMatch(said, /Network error/);
});

test('U4 a request that is refused outright is still a network error', async () => {
  const app = bootApp({ storage: seeded({ [TIER_KEY]: 'site' }) }); // the harness fetch rejects
  await app.settle();
  await sendToSiteAssistant(app);
  assert.match(textUnder(app.$('#assistMessages')), /Network error, check your connection/);
});

test('D3 a preference toggled with storage full applies for the visit and says it was not saved', async () => {
  const storage = seeded();
  const app = bootApp({ storage });
  await app.settle();
  fullFor(storage, [TIMEFMT_KEY]);
  await app.menu('timefmt');
  assert.equal(app.bodyHas('tp-24h'), true, 'times switched to 24-hour on screen');
  assert.equal(storage.get(TIMEFMT_KEY), null);
  assert.ok(app.toasts().some(m => /24-hour for this visit\. It could not be saved on this device/.test(m)), app.toasts().join(' | '));
  for (const act of ['tempunit', 'distunit']) {
    const n = app.toasts().length;
    fullFor(storage, ['trip-planner:' + act]);
    await app.menu(act);
    assert.match(app.toasts().slice(n).join(' | '), /could not be saved on this device/, act);
  }
});

test('D3 with room to store it, a preference says only what changed', async () => {
  const storage = seeded();
  const app = bootApp({ storage });
  await app.settle();
  await app.menu('timefmt');
  assert.equal(storage.get(TIMEFMT_KEY), '24');
  assert.deepEqual(app.toasts().filter(m => /24-hour/.test(m)), ['Times now shown as 24-hour']);
});

test('U1 the first save a full storage refuses says so in a toast, once per failure streak', async () => {
  const storage = seeded();
  const app = bootApp({ storage });
  await app.settle();
  const restore = fullFor(storage, [LS_KEY]);
  const refused = () => app.toasts().filter(m => /Could not save: this device.{1,6}s storage is full/.test(m)).length;
  await app.menu('duplicate-trip');
  await app.settle();
  assert.equal(refused(), 1, app.toasts().join(' | '));
  await app.menu('duplicate-trip');
  await app.settle();
  assert.equal(refused(), 1, 'the second refused save of the same streak adds no toast');
  restore();
  await app.menu('duplicate-trip');
  await app.settle();
  fullFor(storage, [LS_KEY]);
  await app.menu('duplicate-trip');
  await app.settle();
  assert.equal(refused(), 2, 'a stored save ends the streak, so the next refusal is said again');
});

test('U1 an import that takes itself back speaks for itself, with no second toast', async () => {
  const storage = seeded();
  const app = bootApp({ storage });
  await app.settle();
  fullFor(storage, [LS_KEY]);
  const file = new File([JSON.stringify({ app: 'trip-planner', version: 1, trip: trip('t9', 'Imported', [item({ title: 'Pier walk', startDate: '2027-04-01' })]) })], 'trip.json', { type: 'application/json' });
  await app.pickImportFile(file);
  await app.settle();
  assert.ok(app.toasts().some(m => /Import failed: this device is out of storage space/.test(m)), app.toasts().join(' | '));
  assert.equal(app.toasts().filter(m => /Could not save/.test(m)).length, 0, app.toasts().join(' | '));
});

test('U2 a trip deleted in another tab is said, like a delete on another device', async () => {
  const storage = seeded();
  const app = bootApp({ storage });
  await app.settle();
  assert.equal(app.openTripId(), 't1');
  const db = storage.json(LS_KEY);
  db.trips = db.trips.filter(t => t.id !== 't1');
  storage.map.set(LS_KEY, JSON.stringify(db));
  app.storageEvent(LS_KEY);
  await app.settle();
  assert.equal(app.openTripId(), 't2');
  assert.ok(app.toasts().includes('The trip you had open was deleted in another tab'), app.toasts().join(' | '));
});

test('U2 another tab deleting a trip that is not open here says nothing', async () => {
  const storage = seeded();
  const app = bootApp({ storage });
  await app.settle();
  const db = storage.json(LS_KEY);
  db.trips = db.trips.filter(t => t.id !== 't2');
  storage.map.set(LS_KEY, JSON.stringify(db));
  app.storageEvent(LS_KEY);
  await app.settle();
  assert.equal(app.openTripId(), 't1');
  assert.equal(app.toasts().filter(m => /deleted/.test(m)).length, 0, app.toasts().join(' | '));
});

// The edit form, opened here, while "another tab" renames the same item
// (written to the shared storage and announced with the storage event).
async function staleForm(otherTabChange) {
  const storage = seeded();
  const app = bootApp({ storage });
  await app.settle();
  await Promise.all(app.$('#daysList').dispatch('click', { target: target({ dataset: { act: 'edit', id: 'a1' }, matches: ['button[data-act]'] }) }));
  app.$('#inCost').value = '40';
  const db = storage.json(LS_KEY);
  otherTabChange(db);
  storage.map.set(LS_KEY, JSON.stringify(db));
  app.storageEvent(LS_KEY);
  await app.settle();
  return { app, storage, stored: () => storage.json(LS_KEY).trips[0].items.find(i => i.id === 'a1') };
}

test('D4 a form opened before another tab changed the item asks before putting the older values back', async () => {
  const { app, stored } = await staleForm(db => { db.trips[0].items[0].title = 'Harbour museum (renamed in tab A)'; });
  await app.fire('#itemForm', 'submit');
  assert.equal(stored().title, 'Harbour museum (renamed in tab A)', 'the newer change is still there');
  assert.equal(stored().cost, null);
  assert.equal(app.overlayOpen('#itemOverlay'), true, 'the form stays open');
  assert.match(app.$('#itemFormErr').textContent, /changed in another tab or on another device/);
  await app.fire('#itemForm', 'submit');
  assert.equal(stored().title, 'Harbour museum', 'a second press saves this form');
  assert.equal(stored().cost, 40);
  assert.deepEqual(app.errors, []);
});

test('D4 a change to a different item in another tab does not make the form ask', async () => {
  const { app, stored, storage } = await staleForm(db => { db.trips[1].name = 'Other trip (renamed in tab A)'; });
  await app.fire('#itemForm', 'submit');
  assert.equal(stored().cost, 40);
  assert.equal(storage.json(LS_KEY).trips[1].name, 'Other trip (renamed in tab A)');
  assert.equal(app.overlayOpen('#itemOverlay'), false);
});
