// Stands in for the Firestore SDK under `node --test`.
//
// Only the functions storage-sync-robust.js imports. State lives on
// globalThis.__syncFirestoreFakes so the test file can:
//   - inspect every setDoc call (path, payload, options),
//   - make individual setDoc calls fail or hang via setDocResponders,
//   - emit fake document snapshots into the listeners the engine attached.
//
// Nothing here talks to a network.

export function firestoreFakes() {
  return (globalThis.__syncFirestoreFakes ||= {
    // Every setDoc invocation: { path, payload, options }.
    setDocCalls: [],
    // FIFO of functions (call) => Promise. Shifted per setDoc call; when
    // empty, setDoc resolves immediately. Lets a test reject a specific
    // flush or hold it in flight while the "user" keeps typing.
    setDocResponders: [],
    // Every onSnapshot attachment: { path, options, onNext, onError, active }.
    snapshotListeners: [],
    deleteDocCalls: [],
    // path -> last written body, so getDoc can serve chunk part documents.
    docs: new Map()
  });
}

// The engine's estimatePayloadBytes helper recognises Firestore sentinels by
// constructor names containing "FieldValue"; mirror that so the 700 KB guard
// measures payloads exactly the way it does in production.
class StubFieldValue {
  constructor(kind) {
    this._methodName = kind;
  }
}

/** A field path, as the engine names one entry under `data`. */
export class FieldPath {
  constructor(...segments) { this.segments = segments.map(String); }
}

export function serverTimestamp() {
  return new StubFieldValue('serverTimestamp');
}

export function deleteField() {
  return new StubFieldValue('deleteField');
}

export function isServerTimestampSentinel(v) {
  return v instanceof StubFieldValue && v._methodName === 'serverTimestamp';
}

export function isDeleteSentinel(v) {
  return v instanceof StubFieldValue && v._methodName === 'deleteField';
}

export function doc(_db, ...segments) {
  return { __kind: 'doc', path: segments.join('/') };
}

export function onSnapshot(docRef, options, onNext, onError) {
  const listener = { path: docRef.path, options, onNext, onError, active: true };
  firestoreFakes().snapshotListeners.push(listener);
  return () => { listener.active = false; };
}

/**
 * Backing store for chunked values: path -> document body. `setDoc` fills
 * it for every write so `getDoc` can serve the part documents the engine
 * reassembles, which is the only read path the engine has.
 */
export function getDoc(docRef) {
  const state = firestoreFakes();
  const read = () => {
    const stored = state.docs.get(docRef.path);
    return { exists: () => stored !== undefined, data: () => stored };
  };
  // A responder (FIFO, like setDocResponders) can hold a read open, which is
  // how a test keeps a chunked value's part documents on the wire.
  const responder = (state.getDocResponders || []).shift();
  return responder ? Promise.resolve(responder(docRef)).then(read) : Promise.resolve(read());
}

export function setDoc(docRef, payload, options) {
  const state = firestoreFakes();
  const call = { path: docRef.path, payload, options };
  state.setDocCalls.push(call);
  // `{ merge: true }` MERGES, top level, the way Firestore does. It used to
  // replace, which is the opposite: a caller writing one field to keep the
  // rest (account deletion anonymising its own name on a record two people
  // share) looked like it had wiped the document, and a test could not tell
  // the two apart. Nested merge is deliberately not modelled - nothing in
  // this repo relies on it, and a half-right merge would be worse than none.
  applyWrite(state, docRef.path, payload, options);
  const responder = state.setDocResponders.shift();
  return responder ? responder(call) : Promise.resolve();
}

// `{ merge: true }` merges NESTED maps, the way Firestore does: writing
// `{ data: { k: entry } }` keeps every other key under `data`. The stub used
// to merge only the top level, which was enough while every flush was a
// blind write; the conditional flush reads the whole `data` map back, so a
// top-level replace would hide exactly the entries it has to compare. Arrays
// and sentinels are values, replaced whole, as in Firestore.
const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof StubFieldValue);
function mergeInto(base, patch) {
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) out[k] = isMap(v) && isMap(out[k]) ? mergeInto(out[k], v) : v;
  return out;
}
// `mergeFields` writes exactly the listed paths, each REPLACED whole with the
// value at that path in the payload; every other field is left as it was.
function readPath(obj, segments) { return segments.reduce((o, k) => (o == null ? undefined : o[k]), obj); }
function writePath(obj, segments, value) {
  const out = { ...obj };
  let cur = out;
  segments.forEach((k, i) => {
    if (i === segments.length - 1) { cur[k] = value; return; }
    cur[k] = isMap(cur[k]) ? { ...cur[k] } : {};
    cur = cur[k];
  });
  return out;
}
function applyWrite(state, path, payload, options) {
  state.docVersions = state.docVersions || new Map();
  state.docVersions.set(path, (state.docVersions.get(path) || 0) + 1);
  if (options && Array.isArray(options.mergeFields)) {
    let next = state.docs.get(path) || {};
    for (const fp of options.mergeFields) {
      const segments = fp instanceof FieldPath ? fp.segments : String(fp).split('.');
      next = writePath(next, segments, readPath(payload, segments));
    }
    state.docs.set(path, next);
  } else if (options && options.merge && state.docs.has(path)) state.docs.set(path, mergeInto(state.docs.get(path), payload));
  else state.docs.set(path, payload);
}

/**
 * runTransaction, optimistic like Firestore's: reads record the version of
 * each document they saw; at commit, a document written since (by anyone)
 * makes the attempt start again, up to five attempts. Knobs a test can set:
 *   - `offline = true`: the attempt fails with code 'unavailable', as the
 *     SDK does when it cannot reach the server (transactions never queue);
 *   - `beforeCommit(attempt)`: runs between the reads and the commit, which
 *     is where a test plays "another device wrote just now";
 *   - `transactionResponders`: FIFO of (attempt) => Promise, like the
 *     setDoc responders, to fail or hold a specific commit.
 * Every write a committed transaction makes is ALSO recorded in setDocCalls,
 * so every existing assertion about what reached Firestore still holds.
 */
export async function runTransaction(_db, fn) {
  const state = firestoreFakes();
  state.transactionCalls = (state.transactionCalls || 0) + 1;
  // Runs before the transaction's first read: what the watch stream delivers
  // between the flush taking its values and the transaction starting.
  if (typeof state.beforeTransaction === 'function') await state.beforeTransaction(state.transactionCalls);
  for (let attempt = 1; attempt <= 5; attempt++) {
    if (state.offline) {
      const err = new Error('Failed to get document because the client is offline.');
      err.code = 'unavailable';
      throw err;
    }
    state.docVersions = state.docVersions || new Map();
    const seen = new Map();
    const writes = [];
    const tx = {
      get(ref) {
        seen.set(ref.path, state.docVersions.get(ref.path) || 0);
        const stored = state.docs.get(ref.path);
        return Promise.resolve({ exists: () => stored !== undefined, data: () => stored });
      },
      set(ref, payload, options) { writes.push({ ref, payload, options }); return tx; },
    };
    const result = await fn(tx);
    if (typeof state.beforeCommit === 'function') await state.beforeCommit(attempt);
    const responder = (state.transactionResponders || []).shift();
    if (responder) await responder({ attempt, writes });
    const moved = [...seen].some(([path, v]) => (state.docVersions.get(path) || 0) !== v);
    if (moved) { state.transactionRetries = (state.transactionRetries || 0) + 1; continue; }
    // Each write is recorded and answered by the setDoc responders in order,
    // exactly as the separate setDoc calls were, so a test that fails, holds
    // or counts a write keeps working. Nothing is applied unless every one of
    // them succeeds: a commit is all or nothing.
    const calls = writes.map((w) => ({ path: w.ref.path, payload: w.payload, options: w.options, transaction: true }));
    const answers = calls.map((call) => {
      state.setDocCalls.push(call);
      const r = state.setDocResponders.shift();
      return r ? r(call) : Promise.resolve();
    });
    await Promise.all(answers);
    for (const w of writes) applyWrite(state, w.ref.path, w.payload, w.options);
    return result;
  }
  const err = new Error('Transaction failed all retries.');
  err.code = 'aborted';
  throw err;
}

/**
 * Resolves once every write this client has issued is acknowledged. The stub
 * acknowledges writes as they are made (a responder can hold one), so this
 * waits for the responders a test left pending, which is what lets account
 * deletion be tested against a write that is still on the wire.
 */
export function waitForPendingWrites() {
  const state = firestoreFakes();
  state.waitForPendingWritesCalls = (state.waitForPendingWritesCalls || 0) + 1;
  return Promise.all(state.pendingAcks || []).then(() => undefined);
}

export function deleteDoc(docRef) {
  const state = firestoreFakes();
  state.deleteDocCalls.push(docRef.path);
  state.docs.delete(docRef.path);
  return Promise.resolve();
}

export function collection(_db, name) {
  return { __kind: 'collection', name };
}

/**
 * A collection-group query matches every collection with this NAME at any
 * depth: `collectionGroup(db, 'scores')` finds
 * globeDropDailyLeaderboard/2026-09-07/scores/<uid> as well as any other
 * `scores` collection. Account deletion uses it to find a user's daily
 * scores, whose date documents cannot be listed.
 */
export function collectionGroup(_db, name) {
  return { __kind: 'collectionGroup', name };
}

/** Every stored document directly under a collection path. */
function docsUnder(prefix) {
  const state = firestoreFakes();
  const out = [];
  for (const [path, data] of state.docs) {
    if (!path.startsWith(prefix + '/')) continue;
    if (path.slice(prefix.length + 1).includes('/')) continue;
    out.push({ ref: { __kind: 'doc', path }, data: () => data, exists: () => true });
  }
  return out;
}

/** Every document whose PARENT collection segment is `name`, at any depth. */
function docsInGroup(name) {
  const state = firestoreFakes();
  const out = [];
  for (const [path, data] of state.docs) {
    const parts = path.split('/');
    if (parts.length < 2 || parts[parts.length - 2] !== name) continue;
    out.push({ ref: { __kind: 'doc', path }, data: () => data, exists: () => true });
  }
  return out;
}

/**
 * `where` clauses are RECORDED and applied, not discarded.
 *
 * They used to be dropped, so `getDocs(query(collection(...), where('uid',
 * '==', me)))` returned every document in the collection and a test could not
 * tell "deleted only mine" from "deleted everyone's" - which is exactly the
 * distinction account deletion has to get right.
 */
export function query(base, ...clauses) {
  return { __kind: 'query', base, clauses: clauses.filter((c) => c && c.__kind === 'where') };
}

export function where(field, op, value) {
  return { __kind: 'where', field, op, value };
}

function matches(data, clause) {
  const actual = data ? data[clause.field] : undefined;
  if (clause.op === '==') return actual === clause.value;
  if (clause.op === 'array-contains') return Array.isArray(actual) && actual.includes(clause.value);
  return true;
}

export function getDocs(base) {
  const source = base && base.__kind === 'query' ? base.base : base;
  const clauses = base && base.__kind === 'query' ? base.clauses : [];
  let docs = [];
  if (source && source.__kind === 'collection') docs = docsUnder(source.name);
  else if (source && source.__kind === 'collectionGroup') docs = docsInGroup(source.name);
  for (const clause of clauses) docs = docs.filter((d) => matches(d.data(), clause));
  return Promise.resolve({ docs });
}
