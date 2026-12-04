// Two-step verification in the real firebase-config.js, with every Firebase
// SDK URL swapped for helpers/firebase-sdk-stub.mjs (no network, MOCKED auth:
// this proves the adapter's flow, not Firebase's; the Auth emulator does not
// implement TOTP, see FINDINGS.md "Two-step verification").
//
//  - signIn: an enrolled account answers the password with our
//    SECOND_FACTOR_REQUIRED code and the authenticators, never a raw SDK error;
//    the second call with the code completes it; a wrong code is a plain
//    message and nothing else.
//  - a session from before enrollment (token without a second factor, account
//    with factors) is signed out, with an event for the UI; a normal or a
//    second-factor session is left alone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

register('./helpers/firebase-config-hook.mjs', import.meta.url, {
  data: { sdkUrl: pathToFileURL(join(here, 'helpers', 'firebase-sdk-stub.mjs')).href }
});

for (const level of ['log', 'warn', 'error']) console[level] = () => {};

if (typeof globalThis.CustomEvent !== 'function') {
  globalThis.CustomEvent = class CustomEvent extends Event {
    constructor(type, options = {}) {
      super(type, options);
      this.detail = options.detail ?? null;
    }
  };
}

const windowTarget = new EventTarget();
globalThis.window = {
  addEventListener: (...args) => windowTarget.addEventListener(...args),
  removeEventListener: (...args) => windowTarget.removeEventListener(...args),
  dispatchEvent: (ev) => windowTarget.dispatchEvent(ev),
  location: { hostname: 'shevato.com' },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  __shevatoSyncChannel: { tabId: 'mfa-tab', isLive: false, publish() {}, subscribe: () => () => {}, close() {} }
};

const { sdkFakes } = await import('./helpers/firebase-sdk-stub.mjs');
await import('../../firebase-config.js');
const adapter = globalThis.window.firebaseAuth;

const MFA = { factors: [{ uid: 'f1', displayName: 'Phone' }, { uid: 'f2', displayName: 'Tablet' }], validCode: '246810' };
const mfaRequired = () => Promise.reject(Object.assign(new Error('Firebase: Error (auth/multi-factor-auth-required).'), { code: 'auth/multi-factor-auth-required' }));

function reset() {
  const f = sdkFakes();
  f.calls.length = 0;
  f.mfa = { ...MFA, failNext: [] };
  f.signIn = mfaRequired;
  adapter.cancelSignIn();
}

async function settle(rounds = 6) {
  for (let i = 0; i < rounds; i++) await new Promise((resolve) => setImmediate(resolve));
}

test('sign-in: the password alone yields the code step, with the authenticators and no SDK text', async () => {
  reset();
  await assert.rejects(adapter.signIn('a@example.test', 'pw'), (err) => {
    assert.equal(err.code, adapter.secondFactorRequiredCode);
    assert.deepEqual(err.factors.map((f) => [f.uid, f.name]), [['f1', 'Phone'], ['f2', 'Tablet']]);
    assert.doesNotMatch(err.message, /firebase|auth\//i);
    return true;
  });
  assert.ok(!sdkFakes().calls.some((c) => c.startsWith('resolveSignIn')), 'no code was tried');
});

test('sign-in: the right code for the chosen authenticator signs in', async () => {
  reset();
  const user = await adapter.signIn('a@example.test', 'pw', { code: '246 810', factorUid: 'f2' });
  assert.equal(user.uid, 'mfa-user');
  assert.deepEqual(sdkFakes().calls, ['signIn:a@example.test', 'resolveSignIn:f2:246810']);
});

test('sign-in: a wrong, short or foreign-factor code fails with a plain message', async () => {
  for (const second of [{ code: '111111' }, { code: '12345' }, { code: '246810', factorUid: 'not-mine' }]) {
    reset();
    await assert.rejects(adapter.signIn('a@example.test', 'pw', second), (err) => {
      assert.notEqual(err.code, adapter.secondFactorRequiredCode);
      assert.doesNotMatch(err.message, /firebase|auth\//i);
      assert.match(err.message, /code|authenticator/i);
      return true;
    }, JSON.stringify(second));
  }
});

// PR #710 ran the password again for every code (two requests a try), and
// the dialog dropped a code typed before the field was asked for. Each test
// below fails on that version: its call list has a second signIn.
test('sign-in: password, then the code against the kept challenge - one request for the code, the password sent once', async () => {
  reset();
  await assert.rejects(adapter.signIn('a@example.test', 'pw'), { code: adapter.secondFactorRequiredCode });
  const user = await adapter.signIn('a@example.test', 'pw', { code: '246810' });
  assert.equal(user.uid, 'mfa-user');
  assert.deepEqual(sdkFakes().calls, ['signIn:a@example.test', 'resolveSignIn:f1:246810']);
});

test('sign-in: a wrong code keeps the challenge; the retry is one request and succeeds', async () => {
  reset();
  await assert.rejects(adapter.signIn('a@example.test', 'pw'), { code: adapter.secondFactorRequiredCode });
  await assert.rejects(adapter.signIn('a@example.test', 'pw', { code: '111111' }), (err) => {
    assert.equal(err.code, 'auth/invalid-verification-code');
    assert.match(err.message, /not correct/);
    return true;
  });
  await adapter.signIn('a@example.test', 'pw', { code: '246810' });
  assert.deepEqual(sdkFakes().calls, ['signIn:a@example.test', 'resolveSignIn:f1:111111', 'resolveSignIn:f1:246810']);
});

test('sign-in: pasted codes with spaces and leading zeroes reach Firebase as six digits', async () => {
  reset();
  sdkFakes().mfa.validCode = '012345';
  await adapter.signIn('a@example.test', 'pw', { code: ' 012 345 ' });
  assert.deepEqual(sdkFakes().calls, ['signIn:a@example.test', 'resolveSignIn:f1:012345']);
});

test('sign-in: Firebase throttling (auth/quota-exceeded) is a plain wait message, not retried, and a later code works', async () => {
  reset();
  sdkFakes().mfa.failNext = ['auth/quota-exceeded'];
  await assert.rejects(adapter.signIn('a@example.test', 'pw', { code: '246810' }), (err) => {
    assert.equal(err.code, 'auth/quota-exceeded');
    assert.equal(err.message, 'Too many authentication attempts. Please wait a few minutes before trying again.');
    return true;
  });
  assert.deepEqual(sdkFakes().calls, ['signIn:a@example.test', 'resolveSignIn:f1:246810'], 'no automatic retry');
  await adapter.signIn('a@example.test', 'pw', { code: '246810' });
  assert.equal(sdkFakes().calls.filter((c) => c.startsWith('signIn')).length, 1, 'recovery uses the same challenge');
});

test('sign-in: an expired challenge is started again once with the same, never-checked code', async () => {
  reset();
  await assert.rejects(adapter.signIn('a@example.test', 'pw'), { code: adapter.secondFactorRequiredCode });
  sdkFakes().mfa.failNext = ['auth/invalid-multi-factor-session'];
  await adapter.signIn('a@example.test', 'pw', { code: '246810' });
  assert.deepEqual(sdkFakes().calls, ['signIn:a@example.test', 'resolveSignIn:f1:246810', 'signIn:a@example.test', 'resolveSignIn:f1:246810']);
  // Production answers an unknown or stale pending credential with
  // INVALID_PENDING_TOKEN, which the SDK calls auth/invalid-credential.
  reset();
  await assert.rejects(adapter.signIn('a@example.test', 'pw'), { code: adapter.secondFactorRequiredCode });
  sdkFakes().mfa.failNext = ['auth/invalid-credential'];
  assert.equal((await adapter.signIn('a@example.test', 'pw', { code: '246810' })).uid, 'mfa-user');
  assert.equal(sdkFakes().calls.filter((c) => c.startsWith('signIn')).length, 2);
  // A challenge older than a few minutes: TOTP_CHALLENGE_TIMEOUT.
  reset();
  await assert.rejects(adapter.signIn('a@example.test', 'pw'), { code: adapter.secondFactorRequiredCode });
  sdkFakes().mfa.failNext = ['auth/totp-challenge-timeout'];
  assert.equal((await adapter.signIn('a@example.test', 'pw', { code: '246810' })).uid, 'mfa-user');
  assert.equal(sdkFakes().calls.filter((c) => c.startsWith('signIn')).length, 2);
});

test('sign-in: a different password, or cancelSignIn, starts over from the password', async () => {
  reset();
  await assert.rejects(adapter.signIn('a@example.test', 'pw'), { code: adapter.secondFactorRequiredCode });
  await assert.rejects(adapter.signIn('a@example.test', 'other'), { code: adapter.secondFactorRequiredCode });
  adapter.cancelSignIn();
  await adapter.signIn('a@example.test', 'other', { code: '246810' });
  assert.deepEqual(sdkFakes().calls, ['signIn:a@example.test', 'signIn:a@example.test', 'signIn:a@example.test', 'resolveSignIn:f1:246810']);
});

test('sign-in: an account without two-step verification is unchanged', async () => {
  reset();
  sdkFakes().signIn = () => Promise.resolve({ user: { uid: 'plain' } });
  assert.equal((await adapter.signIn('a@example.test', 'pw')).uid, 'plain');
  assert.deepEqual(sdkFakes().calls, ['signIn:a@example.test']);
});

function fakeUser({ uid = 'u1', secondFactor = false, enrolled = 0 } = {}) {
  const user = {
    uid,
    isAnonymous: false,
    reloads: 0,
    __enrolledFactors: [],
    async getIdTokenResult() {
      return { claims: { firebase: secondFactor ? { sign_in_provider: 'password', sign_in_second_factor: 'totp' } : { sign_in_provider: 'password' } } };
    },
    async reload() {
      this.reloads++;
      this.__enrolledFactors = Array.from({ length: enrolled }, (_, i) => ({ uid: `f${i}` }));
    }
  };
  return user;
}

async function deliver(user) {
  const listener = sdkFakes().authListeners[0];
  const auth = (await import('../../firebase-config.js')).auth;
  auth.currentUser = user;
  listener(user);
  await settle();
}

test('session check: a pre-enrollment session is signed out, with an event for the UI', async () => {
  reset();
  let told = 0;
  const onNeeded = () => { told++; };
  globalThis.window.addEventListener('shevato:second-factor-sign-in-needed', onNeeded);
  const user = fakeUser({ enrolled: 1 });
  await deliver(user);
  globalThis.window.removeEventListener('shevato:second-factor-sign-in-needed', onNeeded);
  assert.equal(user.reloads, 1, 'enrollment is read fresh from the server');
  assert.ok(sdkFakes().calls.includes('signOut'));
  assert.equal(told, 1);
});

test('session check: a session without factors stays signed in, and every page load checks again', async () => {
  reset();
  const user = fakeUser({ enrolled: 0 });
  await deliver(user);
  {
    assert.equal(user.reloads, 1);
    assert.ok(!sdkFakes().calls.includes('signOut'));
  }
  // The account enrolls on another device; the next page load must notice.
  user.reload = async function () { this.reloads++; this.__enrolledFactors = [{ uid: 'f0' }]; };
  await deliver(user);
  assert.equal(user.reloads, 2);
  assert.ok(sdkFakes().calls.includes('signOut'), 'a tab that checked before enrollment is signed out after it');
});

test('session check: a second-factor session is never reloaded or signed out', async () => {
  reset();
  const user = fakeUser({ secondFactor: true, enrolled: 1 });
  await deliver(user);
  assert.equal(user.reloads, 0);
  assert.ok(!sdkFakes().calls.includes('signOut'));
});
