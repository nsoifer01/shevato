// The revision-checked flush (2026-11-30, PR #697).
//
// THE DEFECT, reproduced on the real engine before the fix: device B edits
// while offline, device A edits the same key online, B reconnects, and B's
// queued write lands over A's - on the server and therefore on A - with no
// conflict, no recovery copy and no notice. The blind
// `setDoc(..., { merge: true })` was the hole: nothing compared what B was
// about to overwrite with what B had last seen.
//
// Here "device A" writes straight into the stub's server store, which is
// what the flush now reads inside its transaction; B is the real engine.
// Every test states the server's final value and where the other side went.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { hashValue, valueIndex } from '../sync-helpers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
register('./helpers/storage-sync-hook.mjs', import.meta.url, {
  data: {
    firestoreUrl: pathToFileURL(join(here, 'helpers', 'firestore-stub.mjs')).href,
    firebaseConfigUrl: pathToFileURL(join(here, 'helpers', 'firebase-config-stub.mjs')).href
  }
});
for (const level of ['log', 'warn', 'error']) console[level] = () => {};
if (typeof globalThis.CustomEvent !== 'function') {
  globalThis.CustomEvent = class CustomEvent extends Event {
    constructor(type, options = {}) { super(type, options); this.detail = options.detail ?? null; }
  };
}
const backingStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (backingStore.has(k) ? backingStore.get(k) : null),
  setItem: (k, v) => { backingStore.set(k, String(v)); },
  removeItem: (k) => { backingStore.delete(k); }
};
const windowTarget = new EventTarget();
globalThis.window = {
  addEventListener: (...a) => windowTarget.addEventListener(...a),
  removeEventListener: (...a) => windowTarget.removeEventListener(...a),
  dispatchEvent: (ev) => windowTarget.dispatchEvent(ev),
  __shevatoSyncChannel: { tabId: 't', isLive: false, publish: () => {}, subscribe: () => () => {}, close: () => {} }
};
globalThis.document = { visibilityState: 'hidden', addEventListener() {} };

const { authFakes } = await import('./helpers/firebase-config-stub.mjs');
const { firestoreFakes, isServerTimestampSentinel } = await import('./helpers/firestore-stub.mjs');
const USER = { uid: 'uid-cw', getIdToken: async () => 'fake-token' };
authFakes().currentUser = USER;
const mod = await import('../storage-sync-robust.js');

const settle = async (rounds = 6) => { for (let i = 0; i < rounds; i++) await new Promise((r) => setImmediate(r)); };
let serverClock = 1000;
let nsCounter = 0;

async function start(t, value) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fakes = firestoreFakes();
  fakes.offline = false;
  fakes.beforeCommit = null;
  fakes.beforeTransaction = null;
  const namespace = `condNs${++nsCounter}`;
  const key = `${namespace}:k`;
  const docPath = `users/${USER.uid}/apps/${namespace}`;
  const base = { value, rev: 1, updatedAt: ++serverClock, hash: hashValue(value) };
  // the agreed starting point, on the server and delivered to this device
  fakes.docs.set(docPath, { data: { [key]: base }, meta: { lastUpdated: serverClock, writeRev: 1 } });
  const handle = mod.startStorageSync({ namespace, keys: [key] });
  await settle();
  const listener = fakes.snapshotListeners.filter((l) => l.path === docPath && l.active).pop();
  listener.onNext({ data: () => ({ data: { [key]: base } }), metadata: { fromCache: false, hasPendingWrites: false } });
  await settle();
  const conflicts = [];
  const onConflict = (e) => { if (e.detail.key === key) conflicts.push(e.detail); };
  windowTarget.addEventListener('syncConflict', onConflict);
  t.after(() => { windowTarget.removeEventListener('syncConflict', onConflict); handle.stop(); fakes.offline = false; fakes.beforeCommit = null; fakes.beforeTransaction = null; });
  /** Device A writes the key on the server (B hears nothing: it is offline, or the echo has not come). */
  const peer = (v, rev = 2) => {
    const doc = fakes.docs.get(docPath);
    doc.data = { ...doc.data, [key]: { value: v, rev, updatedAt: ++serverClock, hash: hashValue(v) } };
    doc.meta = { ...doc.meta, writeRev: (doc.meta.writeRev || 0) + 1 };
    fakes.docVersions = fakes.docVersions || new Map();
    fakes.docVersions.set(docPath, (fakes.docVersions.get(docPath) || 0) + 1);
  };
  const server = () => {
    const e = fakes.docs.get(docPath).data[key];
    return e && e.value;
  };
  const edit = async (v) => { localStorage.setItem(key, JSON.stringify(v)); };
  const flush = async (ms = 500) => { t.mock.timers.tick(ms); await settle(); };
  const copies = () => mod.listConflictCopies().filter((c) => c.key === key).map((c) => mod.readConflictCopy(c.id).value);
  /** The cloud's current entry for the key, delivered by the watch stream. */
  const deliver = () => listener.onNext({ data: () => ({ data: { [key]: fakes.docs.get(docPath).data[key] } }), metadata: { fromCache: false, hasPendingWrites: false } });
  return { namespace, key, docPath, peer, server, edit, flush, conflicts, copies, fakes, deliver,
    local: () => JSON.parse(localStorage.getItem(key)), status: () => mod.getSyncStatus(namespace) };
}

test('THE REPRODUCTION: B edits offline, A edits online, B reconnects - both edits survive, merged', async (t) => {
  const h = await start(t, { x: 1 });
  h.fakes.offline = true;
  await h.edit({ x: 1, b: 2 });               // B, offline
  await h.flush();
  assert.deepEqual(h.server(), { x: 1 }, 'nothing left B while offline');
  h.peer({ x: 1, a: 3 });                     // A, online, meanwhile
  h.fakes.offline = false;
  windowTarget.dispatchEvent(new Event('online'));
  await settle();
  for (let i = 0; i < 5; i++) await h.flush(2000);
  assert.deepEqual(h.server(), { x: 1, a: 3, b: 2 }, 'A\'s edit is not overwritten, and B\'s is not lost');
  assert.deepEqual(h.local(), { x: 1, a: 3, b: 2 });
  assert.equal(h.conflicts.length, 1);
  assert.equal(h.conflicts[0].resolution, 'merged');
});

test('the same field edited on both: the cloud\'s edit stays live, B\'s is kept as a recovery copy, and the page is told', async (t) => {
  const h = await start(t, { x: 1 });
  h.fakes.offline = true;
  await h.edit({ x: 2 });
  await h.flush();
  h.peer({ x: 3 });
  h.fakes.offline = false;
  windowTarget.dispatchEvent(new Event('online'));
  await settle();
  for (let i = 0; i < 5; i++) await h.flush(2000);
  assert.deepEqual(h.server(), { x: 3 }, 'the newer online edit is not overwritten');
  assert.deepEqual(h.local(), { x: 3 });
  assert.ok(h.copies().some((v) => JSON.stringify(v) === JSON.stringify({ x: 2 })), 'B\'s offline edit is recoverable');
  assert.equal(h.conflicts.length, 1);
  assert.deepEqual(h.conflicts[0].conflictedRecordIds, ['x']);
});

test('a write that lands between the check and the commit makes the transaction look again: nothing is overwritten', async (t) => {
  const h = await start(t, { x: 1 });
  let first = true;
  h.fakes.beforeCommit = () => { if (first) { first = false; h.peer({ x: 1, a: 3 }); } };
  await h.edit({ x: 1, b: 2 });
  await h.flush();
  await h.flush();
  assert.ok(h.fakes.transactionRetries >= 1, 'the commit was retried');
  assert.deepEqual(h.server(), { x: 1, a: 3, b: 2 });
});

test('offline, the flush never queues a blind write: the edit stays dirty and nothing reaches the server', async (t) => {
  const h = await start(t, { x: 1 });
  const before = h.fakes.setDocCalls.filter((c) => c.path === h.docPath).length;
  h.fakes.offline = true;
  await h.edit({ x: 9 });
  for (let i = 0; i < 6; i++) await h.flush(5000);
  assert.equal(h.fakes.setDocCalls.filter((c) => c.path === h.docPath).length, before, 'no write was issued at all');
  assert.deepEqual(h.server(), { x: 1 });
  assert.deepEqual(h.local(), { x: 9 }, 'the edit is kept on the device');
  h.fakes.offline = false;
  windowTarget.dispatchEvent(new Event('online'));
  await settle();
  await h.flush();
  assert.deepEqual(h.server(), { x: 9 }, 'and lands once the device is back');
});

test('every commit advances meta.writeRev by exactly one (what firestore.rules requires)', async (t) => {
  const h = await start(t, { x: 1 });
  await h.edit({ x: 2 });
  await h.flush();
  assert.equal(h.fakes.docs.get(h.docPath).meta.writeRev, 2);
  await h.edit({ x: 3 });
  await h.flush();
  assert.equal(h.fakes.docs.get(h.docPath).meta.writeRev, 3);
  const commits = h.fakes.setDocCalls.filter((c) => c.path === h.docPath && c.transaction);
  assert.ok(commits.length >= 2);
  assert.ok(commits.every((c) => isServerTimestampSentinel(c.payload.meta.lastUpdated) && Number.isInteger(c.payload.meta.writeRev)));
  assert.deepEqual(Object.keys(commits[commits.length - 1].payload.data), [h.key], 'only the flushed key is written, never the whole document');
});

test('a deletion on one side and an addition on the other: the deletion holds and nothing is resurrected', async (t) => {
  const h = await start(t, { x: 1, y: 2 });
  h.fakes.offline = true;
  await h.edit({ x: 1 });                     // B deletes y
  await h.flush();
  h.peer({ x: 1, y: 2, z: 3 });               // A adds z
  h.fakes.offline = false;
  windowTarget.dispatchEvent(new Event('online'));
  await settle();
  for (let i = 0; i < 5; i++) await h.flush(2000);
  assert.deepEqual(h.server(), { x: 1, z: 3 });
});

test('a key the peer did not touch is written normally; no conflict is invented', async (t) => {
  const h = await start(t, { x: 1 });
  h.peer({ x: 1 }, 1);                        // the same value re-written: not a move
  await h.edit({ x: 2 });
  await h.flush();
  assert.deepEqual(h.server(), { x: 2 });
  assert.equal(h.conflicts.length, 0);
});

test('no loop: after a conflict is resolved the next flush lands, and an idle engine sends nothing more', async (t) => {
  const h = await start(t, { x: 1 });
  h.fakes.offline = true;
  await h.edit({ x: 1, b: 2 });
  await h.flush();
  h.peer({ x: 1, a: 3 });
  h.fakes.offline = false;
  windowTarget.dispatchEvent(new Event('online'));
  await settle();
  for (let i = 0; i < 4; i++) await h.flush(2000);
  const tx = h.fakes.transactionCalls;
  for (let i = 0; i < 6; i++) await h.flush(5000);
  assert.equal(h.fakes.transactionCalls, tx, 'nothing more is sent once the two sides agree');
  assert.equal(h.status().queueSize, 0);
});

// Found by the emulator suite (tests/sync-emulator), not by this file: a
// 147-item import undone on the server. The flush takes its values, then the
// watch stream delivers the newer cloud value and the conflict is resolved
// (remote wins, local copy saved) BEFORE the transaction reads. The cloud is
// now "seen", so the revision check passed - and the transaction committed
// the value taken before the resolution: the stale one.
test('a conflict resolved between the flush taking its values and the transaction: the stale value is never committed', async (t) => {
  const h = await start(t, { x: 1 });
  h.fakes.offline = true;
  await h.edit({ x: 2 });                     // B, offline
  await h.flush();
  h.peer({ x: 3 });                           // A, the same field, meanwhile
  h.fakes.offline = false;
  h.fakes.beforeTransaction = async (n) => { if (n === 2) { h.deliver(); await settle(); } };
  windowTarget.dispatchEvent(new Event('online'));
  await settle();
  for (let i = 0; i < 5; i++) await h.flush(2000);
  assert.ok(h.fakes.transactionCalls >= 2, 'the race was exercised');
  assert.deepEqual(h.server(), { x: 3 }, 'A\'s value stays on the server');
  assert.deepEqual(h.local(), { x: 3 });
  assert.deepEqual(h.copies(), [{ x: 2 }], 'B\'s value is the recovery copy');
});

// Also found by the emulator suite: a record both sides changed was decided
// by a content-hash tie-break, and the recovery copy saved THIS device's
// value. When this device's hash was the larger, its version was published,
// the copy held the winner, and the cloud's version - on screen everywhere
// else - was kept nowhere. The case is chosen so the old tie-break favours
// this device, which is the case that lost data.
test('a record both sides changed keeps the cloud\'s version live and saves this device\'s as the copy, whichever hash is larger', async (t) => {
  const entryHash = (v) => valueIndex({ x: v }).entries.x;
  let mine = 2;
  while (!(entryHash(mine) > entryHash(3))) mine++;
  const h = await start(t, { x: 1, keep: 0 });
  h.fakes.offline = true;
  await h.edit({ x: mine, keep: 0, mineOnly: 1 });   // B, offline
  await h.flush();
  h.peer({ x: 3, keep: 0, theirsOnly: 1 });          // A, meanwhile
  h.fakes.offline = false;
  windowTarget.dispatchEvent(new Event('online'));
  await settle();
  for (let i = 0; i < 5; i++) await h.flush(2000);
  assert.deepEqual(h.server(), { x: 3, keep: 0, theirsOnly: 1, mineOnly: 1 }, 'the cloud\'s x stays; what only one side added is merged');
  assert.deepEqual(h.copies(), [{ x: mine, keep: 0, mineOnly: 1 }], 'B\'s version of x survives as the copy');
  assert.deepEqual(h.conflicts.map((c) => c.conflictedRecordIds), [['x']]);
});

// A page reloading onto this engine with storage exactly as an engine left it:
// this device's value dirty at rev 4, an agreed base equal to the cloud's
// value, and a revision record written by a pre-#697 engine (no marker) or by
// this one. The pre-#697 engine left that state when it resolved a conflict in
// this device's favour (a record tie-break) and its upload was then refused by
// the writeRev rule; its base is the CLOUD's value, which it kept nowhere else.
async function startAfterReload(t, { cloud, local, legacy, parked = false }) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fakes = firestoreFakes();
  fakes.offline = false;
  fakes.beforeCommit = null;
  fakes.beforeTransaction = null;
  const namespace = `condNs${++nsCounter}`;
  const key = `${namespace}:k`;
  const docPath = `users/${USER.uid}/apps/${namespace}`;
  const entry = { value: cloud, rev: 3, updatedAt: ++serverClock, hash: hashValue(cloud) };
  fakes.docs.set(docPath, { data: { [key]: entry }, meta: { lastUpdated: serverClock, writeRev: 2 } });
  const base = { ...valueIndex(cloud), hash: hashValue(cloud) };
  if (parked) {
    // Parked for this account while another one used the device, by that engine.
    localStorage.setItem(`shevato:sync-parked:${namespace}`, JSON.stringify({ owners: { [USER.uid]: { at: new Date().toISOString(), keys: { [key]: {
      raw: JSON.stringify(local), hash: hashValue(local), rev: 4, syncedHash: hashValue(local), dirty: true, base, work: true,
      ...(legacy ? {} : { engine: 2 }) } } } } }));
  } else {
    localStorage.setItem(key, JSON.stringify(local));
    localStorage.setItem(`shevato:sync-revs:${namespace}`, JSON.stringify({
      uid: USER.uid, ...(legacy ? {} : { engine: 2 }),
      keys: { [key]: { rev: 4, hash: hashValue(local), updatedAt: 1, dirty: true } }
    }));
    localStorage.setItem(`shevato:sync-base:${namespace}`, JSON.stringify({ __owner: USER.uid, [key]: base }));
  }
  const conflicts = [];
  const onConflict = (e) => { if (e.detail.key === key) conflicts.push(e.detail); };
  windowTarget.addEventListener('syncConflict', onConflict);
  const handle = mod.startStorageSync({ namespace, keys: [key] });
  t.after(() => { windowTarget.removeEventListener('syncConflict', onConflict); handle.stop(); });
  await settle();
  const listener = fakes.snapshotListeners.filter((l) => l.path === docPath && l.active).pop();
  listener.onNext({ data: () => ({ data: { [key]: fakes.docs.get(docPath).data[key] } }), metadata: { fromCache: false, hasPendingWrites: false } });
  await settle();
  for (let i = 0; i < 5; i++) { t.mock.timers.tick(2000); await settle(); }
  return {
    server: () => fakes.docs.get(docPath).data[key].value,
    local: () => JSON.parse(localStorage.getItem(key)),
    copies: () => mod.listConflictCopies().filter((c) => c.key === key).map((c) => mod.readConflictCopy(c.id).value),
    conflicts,
    record: () => JSON.parse(localStorage.getItem(`shevato:sync-revs:${namespace}`))
  };
}

test('reload onto this engine from a pre-#697 record: a dirty value over a base equal to the cloud does not replace the cloud; it is kept as a recovery copy', async (t) => {
  const cloud = { trip: { items: 79 } };              // the other device's import
  const local = { trip: { items: 61, note: 'old copy' } };
  const h = await startAfterReload(t, { cloud, local, legacy: true });
  assert.deepEqual(h.server(), cloud, 'the cloud keeps the import');
  assert.deepEqual(h.local(), cloud, 'this device shows the import');
  assert.ok(h.copies().some((c) => JSON.stringify(c) === JSON.stringify(local)), 'this device\'s version is a recovery copy');
  assert.ok(h.conflicts.length >= 1, 'and the page is told');
  assert.equal(h.record().engine, 2, 'the record is this engine\'s from now on');
});

test('reload from this engine\'s own record: the same state is an offline edit over an unchanged cloud and it uploads, with no copy', async (t) => {
  const cloud = { trip: { items: 79 } };
  const local = { trip: { items: 79, note: 'offline edit' } };
  const h = await startAfterReload(t, { cloud, local, legacy: false });
  assert.deepEqual(h.server(), local);
  assert.deepEqual(h.local(), local);
  assert.deepEqual(h.copies(), []);
  assert.equal(h.conflicts.length, 0);
});

test('parked by a pre-#697 engine and restored by this one: the same dirty value is kept as a recovery copy and the cloud stays', async (t) => {
  const cloud = { trip: { items: 79 } };
  const local = { trip: { items: 61, note: 'parked work' } };
  const h = await startAfterReload(t, { cloud, local, legacy: true, parked: true });
  assert.deepEqual(h.server(), cloud);
  assert.deepEqual(h.local(), cloud);
  assert.ok(h.copies().some((c) => JSON.stringify(c) === JSON.stringify(local)));
});

test('parked by this engine and restored: its base still holds, so the offline edit uploads', async (t) => {
  const cloud = { trip: { items: 79 } };
  const local = { trip: { items: 79, note: 'parked work' } };
  const h = await startAfterReload(t, { cloud, local, legacy: false, parked: true });
  assert.deepEqual(h.server(), local);
  assert.deepEqual(h.copies(), []);
});

test('first start from a pre-#697 record shows the newest recovery copy that engine kept for the app, once', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fakes = firestoreFakes();
  fakes.offline = false;
  const namespace = `condNs${++nsCounter}`;
  const key = `${namespace}:k`;
  const docPath = `users/${USER.uid}/apps/${namespace}`;
  const cloud = { trip: { items: 79 } };
  fakes.docs.set(docPath, { data: { [key]: { value: cloud, rev: 3, updatedAt: ++serverClock, hash: hashValue(cloud) } }, meta: { lastUpdated: serverClock, writeRev: 2 } });
  // The old engine took the cloud's version and kept this device's edit as a copy.
  localStorage.setItem(key, JSON.stringify(cloud));
  localStorage.setItem(`shevato:sync-revs:${namespace}`, JSON.stringify({ uid: USER.uid, keys: { [key]: { rev: 3, hash: hashValue(cloud), updatedAt: 1, dirty: false } } }));
  localStorage.setItem(`shevato:sync-base:${namespace}`, JSON.stringify({ __owner: USER.uid, [key]: { ...valueIndex(cloud), hash: hashValue(cloud) } }));
  const copyId = `shevato:sync-conflict:legacy-${namespace}`;
  localStorage.setItem(copyId, JSON.stringify({ key, reason: 'local-superseded', recordIds: [], at: '2026-11-30T00:00:00.000Z', value: { trip: { items: 61, note: 'set aside' } } }));
  const index = JSON.parse(localStorage.getItem('shevato:sync-conflicts') || '[]');
  index.push({ id: copyId, key, reason: 'local-superseded', at: '2026-11-30T00:00:00.000Z' });
  localStorage.setItem('shevato:sync-conflicts', JSON.stringify(index));

  const events = [];
  const on = (e) => { if (e.detail.key === key) events.push(e.detail); };
  windowTarget.addEventListener('syncConflict', on);
  t.after(() => windowTarget.removeEventListener('syncConflict', on));
  const first = mod.startStorageSync({ namespace, keys: [key] });
  await settle();
  first.stop();
  assert.equal(events.length, 1, 'announced on the first start');
  assert.deepEqual(events[0].copies.map((c) => c.id), [copyId], 'with that copy, for Download the saved copy');
  assert.equal(JSON.parse(localStorage.getItem(`shevato:sync-revs:${namespace}`)).engine, 2);
  const second = mod.startStorageSync({ namespace, keys: [key] });
  await settle();
  second.stop();
  assert.equal(events.length, 1, 'and not again');
});
