// Stands in for EVERY Firebase SDK URL firebase-config.js imports (app and
// auth) under `node --test`, so the real config module
// can be evaluated and its window.firebaseAuth adapter exercised.
//
// Only what firebase-config.js touches at load time or from the adapter.
// Calls are recorded on globalThis.__firebaseSdkFakes in order, so a test can
// assert what happened before what (the sign-out flush must precede
// auth.signOut). Nothing here talks to a network.

export function sdkFakes() {
  return (globalThis.__firebaseSdkFakes ||= { calls: [], authListeners: [] });
}

const noop = () => {};

// firebase-app
export function initializeApp() { return { __kind: 'fake-app' }; }

// firebase-auth
export function initializeAuth(_app, options) {
  sdkFakes().calls.push('initializeAuth');
  return { __kind: 'fake-auth', currentUser: null, options };
}
export const connectAuthEmulator = noop;
export const browserLocalPersistence = { __kind: 'browserLocalPersistence' };
export const indexedDBLocalPersistence = { __kind: 'indexedDBLocalPersistence' };
export const browserSessionPersistence = { __kind: 'browserSessionPersistence' };
export function onAuthStateChanged(_auth, callback) {
  sdkFakes().authListeners.push(callback);
  return noop;
}
export function signOut() {
  sdkFakes().calls.push('signOut');
  return Promise.resolve();
}
// sdkFakes().signIn, when set, answers signInWithEmailAndPassword.
export function signInWithEmailAndPassword(_auth, email, password) {
  const fakes = sdkFakes();
  fakes.calls.push(`signIn:${email}`);
  return fakes.signIn ? fakes.signIn(email, password) : Promise.reject(new Error('not stubbed'));
}

// Two-step verification. sdkFakes().mfa = { factors: [{uid, displayName}],
// validCode } makes the resolver accept that code for an enrolled factor.
export function multiFactor(user) {
  return { enrolledFactors: (user && user.__enrolledFactors) || [] };
}
export const TotpMultiFactorGenerator = {
  FACTOR_ID: 'totp',
  assertionForSignIn(enrollmentId, code) { return { enrollmentId, code }; }
};
export function getMultiFactorResolver(_auth, error) {
  const fakes = sdkFakes();
  if (!error || error.code !== 'auth/multi-factor-auth-required') throw new Error('not a multi-factor error');
  return {
    hints: fakes.mfa.factors.map((f) => ({ factorId: 'totp', ...f })),
    async resolveSignIn(assertion) {
      fakes.calls.push(`resolveSignIn:${assertion.enrollmentId}:${assertion.code}`);
      // mfa.failNext: Firebase codes to answer with first, one per call
      // (an expired challenge, the wrong-code throttle).
      if (Array.isArray(fakes.mfa.failNext) && fakes.mfa.failNext.length) {
        const code = fakes.mfa.failNext.shift();
        throw Object.assign(new Error(`Firebase: Error (${code}).`), { code });
      }
      if (assertion.code !== fakes.mfa.validCode) {
        const err = new Error('Firebase: Error (auth/invalid-verification-code).');
        err.code = 'auth/invalid-verification-code';
        throw err;
      }
      return { user: { uid: 'mfa-user' } };
    }
  };
}
export function createUserWithEmailAndPassword() { return Promise.reject(new Error('not stubbed')); }
export function sendPasswordResetEmail() { return Promise.resolve(); }
export function signInAnonymously() { return Promise.reject(new Error('not stubbed')); }
