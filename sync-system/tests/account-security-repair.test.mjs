// ensureAccountSecurity (storage-sync-robust.js): putting back the two-step
// record after an enrollment or authenticator removal that was interrupted
// between its two requests. The REAL engine runs against the Firestore stub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
register('./helpers/storage-sync-hook.mjs', import.meta.url, {
  data: {
    firestoreUrl: pathToFileURL(join(here, 'helpers', 'firestore-stub.mjs')).href,
    firebaseConfigUrl: pathToFileURL(join(here, 'helpers', 'firebase-config-stub.mjs')).href
  }
});

// The engine module builds its manager at load time and touches these.
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const target = new EventTarget();
globalThis.window = {
  addEventListener: (...a) => target.addEventListener(...a),
  removeEventListener: (...a) => target.removeEventListener(...a),
  dispatchEvent: (e) => target.dispatchEvent(e),
  __shevatoSyncChannel: { tabId: 'repair-tab', isLive: false, publish() {}, subscribe: () => () => {}, close() {} }
};
globalThis.document = { visibilityState: 'visible', addEventListener() {} };

const { ensureAccountSecurity } = await import('../storage-sync-robust.js');
const { firestoreFakes } = await import('./helpers/firestore-stub.mjs');
const { authFakes } = await import('./helpers/firebase-config-stub.mjs');

const PATH = 'accountSecurity/uid-7';
function session(secondFactor) {
  authFakes().currentUser = {
    uid: 'uid-7',
    async getIdTokenResult() {
      return { claims: { firebase: secondFactor ? { sign_in_second_factor: 'totp' } : { sign_in_provider: 'password' } } };
    }
  };
  const state = firestoreFakes();
  state.docs.delete(PATH);
  state.setDocCalls.length = 0;
}

test('an enrolled account whose record is missing gets exactly { requireSecondFactor: true }', async () => {
  session(true);
  assert.equal(await ensureAccountSecurity(1), true);
  assert.deepEqual(firestoreFakes().setDocCalls.map((c) => [c.path, c.payload]), [[PATH, { requireSecondFactor: true }]]);
});

test('an existing record is left alone (the rules refuse an update anyway)', async () => {
  session(true);
  firestoreFakes().docs.set(PATH, { requireSecondFactor: true });
  assert.equal(await ensureAccountSecurity(2), false);
  assert.equal(firestoreFakes().setDocCalls.length, 0);
});

test('no factors on the server: nothing is created, even from a session that still has the claim', async () => {
  // The last authenticator was removed on another device: this session's
  // token predates that and still says second factor.
  session(true);
  assert.equal(await ensureAccountSecurity(0), false);
  assert.equal(firestoreFakes().setDocCalls.length, 0);
});

test('a password-only session never writes (the rules would refuse it)', async () => {
  session(false);
  assert.equal(await ensureAccountSecurity(1), false);
  assert.equal(firestoreFakes().setDocCalls.length, 0);
});

test('signed out: nothing', async () => {
  authFakes().currentUser = null;
  assert.equal(await ensureAccountSecurity(1), false);
});
