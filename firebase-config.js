// Firebase configuration + auth adapter — single source of truth.
//
// This file is loaded once per page as `<script type="module">`. It
// initialises the Firebase modular v10 SDK exactly once and exposes a
// minimal auth adapter on `window.firebaseAuth` for the non-module
// scripts (assets/js/main.js, sync-modal-integration.js,
// sync-debug.js) that need to read auth state without importing
// modules themselves.
//
// History: the site previously loaded BOTH the v9 compat SDK (via
// `<script src="firebase-app-compat.js">` + `firebase-auth-compat.js`)
// AND this modular SDK. Each created its own `<authDomain>/__/auth/iframe`
// for cross-origin auth-state sharing; each iframe pulled
// `apis.google.com/js/api.js?onload=__iframefcb<id>` and registered a
// callback by that name on `window`. On mobile the two iframes raced
// — one iframe's `__iframefcb<id>` slot was cleared before that
// iframe's gapi.js finished loading, so gapi tried to invoke a
// callback that was already `undefined` (`Uncaught TypeError:
// u[v] is not a function`). The compat SDK has been removed; the
// adapter below provides the same surface main.js needs.

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
// Auth only. Firestore lives in firebase-firestore.js, imported by the sync
// engine and by the apps that talk to Firestore, so a page that needs nothing
// but the header's sign-in no longer downloads and starts the Firestore SDK
// (2026-09-12 audit S-7). The Realtime Database path is gone everywhere.
import {
  initializeAuth,
  indexedDBLocalPersistence,
  browserSessionPersistence,
  connectAuthEmulator,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInAnonymously,
  signOut,
  browserLocalPersistence,
  multiFactor,
  getMultiFactorResolver,
  TotpMultiFactorGenerator
} from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import {
  createSecondFactorFlow,
  SECOND_FACTOR_REQUIRED,
  MFA_ERROR_MESSAGES,
  tokenHasSecondFactor,
  isPreEnrollmentSession
} from './assets/js/account-security-core.mjs';
import { createCrossTabChannel, CHANNEL_MESSAGE_TYPES } from './sync-system/cross-tab-channel.mjs';
import {
  shouldUseFirebaseEmulators,
  FIREBASE_EMULATOR_FLAG_KEY,
  FIREBASE_EMULATOR_PORTS
} from './sync-system/firebase-emulator-flag.mjs';

const firebaseConfig = {
  apiKey: "AIzaSyDlawczS-pufHS_Oi5LUeU_EzcwTFyU_2I",
  authDomain: "shevato-site.firebaseapp.com",
  projectId: "shevato-site",
  storageBucket: "shevato-site.firebasestorage.app",
  messagingSenderId: "1082724320778",
  appId: "1:1082724320778:web:e374cbaeeae1bdaeee81f3",
  measurementId: "G-2C9F2PCXHP"
};

const app = initializeApp(firebaseConfig);

// initializeAuth rather than getAuth: getAuth also installs the popup and
// redirect resolver, which on a mobile browser loads Google's auth iframe on
// every page view, and nothing on this site signs in by popup or redirect
// (email and password, plus anonymous guests for Arena). localStorage comes
// first, as setPersistence(browserLocalPersistence) used to make it; the other
// two are only read to find a session saved before that.
export const auth = initializeAuth(app, {
  persistence: [browserLocalPersistence, indexedDBLocalPersistence, browserSessionPersistence]
});
export { app };

// Test-only emulator seam. Provably inert in production: enabling it
// requires BOTH a loopback hostname AND an explicit per-origin opt-in
// (localStorage['shevato:firebase-emulators'] === '1'), so no deployed
// host can ever qualify and ordinary local development against
// production Firebase stays unchanged until a developer or a test
// harness opts in. The decision logic is a pure module
// (sync-system/firebase-emulator-flag.mjs) with its own unit tests; the
// Arena multiplayer e2e it was built for was removed on 2026-10-17, and a
// developer pointing a page at local emulators still uses it. Must
// run before any auth network traffic, hence directly after the instance
// is created; firebase-firestore.js does the same for Firestore.
const useEmulators = (() => {
  try {
    return typeof window !== 'undefined' && shouldUseFirebaseEmulators(
      window.location.hostname,
      window.localStorage.getItem(FIREBASE_EMULATOR_FLAG_KEY)
    );
  } catch (_) {
    // Storage access can throw (privacy modes); production behavior wins.
    return false;
  }
})();
if (useEmulators) {
  connectAuthEmulator(auth, `http://127.0.0.1:${FIREBASE_EMULATOR_PORTS.auth}`, { disableWarnings: true });
  console.warn('[firebase-config] EMULATOR MODE: all Firebase traffic is routed to local emulators.');
}
// firebase-firestore.js connects Firestore through the same decision.
export const firebaseEmulatorsEnabled = useEmulators;
// What a test harness checks BEFORE it signs in or writes anything: the
// destination this page actually chose, not the flag it was meant to read.
// tests/sync-emulator refuses to continue unless this is exactly true.
// Inert in production: it is false there, and nothing reads it but tests.
try { if (typeof window !== 'undefined') window.__shevatoFirebaseEmulators = useEmulators === true; } catch (_) { /* no window */ }

// Adapter for non-module callers.
let currentUser = null;
const listeners = new Set();
let authReady = false;
let resolveReady;
const readyPromise = new Promise((r) => { resolveReady = r; });

// Cross-tab signal. Shared singleton on the window so storage-sync-robust
// and any future module can reuse the same channel (BroadcastChannel
// instances are cheap, but a single broadcast surface is easier to reason
// about — and tests can swap a fake into window.__shevatoSyncChannel
// before this module loads).
export const crossTabChannel = (typeof window !== 'undefined' && window.__shevatoSyncChannel)
  ? window.__shevatoSyncChannel
  : createCrossTabChannel();
if (typeof window !== 'undefined') {
  window.__shevatoSyncChannel = crossTabChannel;
}

function notifyAuthListeners(user) {
  for (const cb of listeners) {
    try { cb(user); } catch (err) { console.error('Auth listener error:', err); }
  }
}

onAuthStateChanged(auth, (user) => {
  const prevUid = currentUser?.uid || null;
  currentUser = user;
  if (!authReady) {
    authReady = true;
    resolveReady();
  }
  notifyAuthListeners(user);
  signOutPreEnrollmentSession(user);

  // Tell sibling tabs immediately. They will re-check their own auth state
  // (Firebase's IndexedDB cross-tab eventually catches up, but the broadcast
  // is synchronous between same-origin tabs and avoids the multi-second
  // mobile latency window).
  const nextUid = user?.uid || null;
  if (prevUid !== nextUid) {
    crossTabChannel.publish(CHANNEL_MESSAGE_TYPES.AUTH_CHANGED, { uid: nextUid });
  }
});

// A device still signed in from BEFORE its account turned on two-step
// verification. Firebase keeps such a session's refresh token working after
// enrollment (measured in the Auth emulator), and its tokens carry no second
// factor. The server already refuses it (firestore.rules meetsAccountPolicy,
// the MapTap snapshot function), so this is about the person, not the data:
// sign the session out and say why, instead of leaving a tab that looks
// signed in while every sync is refused. Runs once per page load for a
// session without a second factor (one accounts:lookup, off the page's
// critical path); not cached across loads, because a tab that checked before
// the account enrolled must check again afterwards. Offline it does nothing.
async function signOutPreEnrollmentSession(user) {
  if (!user || user.isAnonymous) return;
  try {
    const { claims } = await user.getIdTokenResult();
    if (tokenHasSecondFactor(claims)) return;
    await user.reload();
    if (auth.currentUser !== user) return;
    if (!isPreEnrollmentSession({ enrolledCount: multiFactor(user).enrolledFactors.length, claims })) return;
    await window.firebaseAuth.signOut();
    window.dispatchEvent(new CustomEvent('shevato:second-factor-sign-in-needed'));
  } catch (err) {
    console.warn('Could not check this session for two-step verification:', err?.code || 'error');
  }
}

// Remote tab signalled an auth change. Re-fire our listeners with the
// current `auth.currentUser` so app UI re-evaluates without waiting for
// Firebase's own IndexedDB-backed cross-tab sync. This is a hint, not a
// source of truth: `auth.currentUser` is still owned by the Firebase SDK.
// We let the SDK settle for one tick before re-fanning so its IndexedDB
// listener has a chance to update `currentUser` first.
crossTabChannel.subscribe(CHANNEL_MESSAGE_TYPES.AUTH_CHANGED, () => {
  // Microtask delay is enough — Firebase's storage listener fires
  // synchronously on the IndexedDB write event from the peer tab.
  Promise.resolve().then(() => {
    notifyAuthListeners(auth.currentUser);
  });
});

// Edits made in the sync engine's 500 ms debounce window just before "Sign
// out" used to be stranded (2026-09-12 audit S-3): signOut ran first, the
// auth-state listener stopped every sync, and a write attempted after that is
// rejected for want of credentials. So ask the engine to flush first, and
// wait. The wait is bounded, because offline a Firestore write does not
// resolve until the server acknowledges it; that is fine, since once setDoc
// has been called the SDK's persistent cache owns the write and sends it the
// next time this user signs in. storage-sync-robust.js registers the hook;
// pages without the engine have none and sign out exactly as before.
const SIGN_OUT_FLUSH_TIMEOUT_MS = 1500;

async function flushSyncBeforeSignOut() {
  const flush = typeof window !== 'undefined' ? window.__shevatoFlushSync : null;
  if (typeof flush !== 'function') return;
  let timer = null;
  try {
    await Promise.race([
      Promise.resolve().then(flush),
      new Promise((resolve) => { timer = setTimeout(resolve, SIGN_OUT_FLUSH_TIMEOUT_MS); })
    ]);
  } catch (err) {
    // A broken flush must never stop someone signing out.
    console.warn('Could not flush pending sync before sign out:', err?.message || err);
  } finally {
    clearTimeout(timer);
  }
}

// Every message a visitor can see. The fallback is deliberately generic:
// the raw SDK string ("Firebase: Error (auth/network-request-failed).") is
// never shown, whatever code comes back. Unmapped codes are logged by the
// callers so they can be added here.
const ERROR_MESSAGES = {
  'auth/user-not-found': 'No account found with this email address.',
  'auth/wrong-password': 'Incorrect password.',
  'auth/invalid-login-credentials': 'Invalid email or password. Please check your credentials and try again.',
  'auth/invalid-credential': 'Invalid email or password. Please check your credentials and try again.',
  'auth/email-already-in-use': 'An account with this email already exists.',
  'auth/weak-password': 'Password should be at least 6 characters.',
  'auth/invalid-email': 'Please enter a valid email address.',
  'auth/missing-password': 'Please enter your password.',
  'auth/too-many-requests': 'Too many authentication attempts. Please wait a few minutes before trying again.',
  'auth/network-request-failed': 'We could not reach the sign-in service. Check your connection and try again.',
  'auth/user-disabled': 'This account has been disabled. Contact us if you think that is a mistake.',
  'auth/operation-not-allowed': 'Email sign-in is not enabled right now. Please try again later.',
  'auth/requires-recent-login': 'Please sign in again to continue.',
  'auth/user-token-expired': 'Your session has expired. Please sign in again.',
  'auth/internal-error': 'Something went wrong on the sign-in service. Please try again.'
};
const GENERIC_AUTH_ERROR = 'Sign-in failed. Please try again in a moment.';

function formatAuthError(err) {
  return new Error(ERROR_MESSAGES[err?.code] || MFA_ERROR_MESSAGES[err?.code] || GENERIC_AUTH_ERROR);
}

const SECOND_FACTOR_SDK = { auth, getMultiFactorResolver, TotpMultiFactorGenerator };

// The sign-in in progress: its challenge lives here, in memory, from the
// password to the code, and goes on success, cancelSignIn() or a new email or
// password. One code is one request (account-security-core.mjs).
const signInFlow = createSecondFactorFlow(SECOND_FACTOR_SDK);

// A person's own mistakes and Firebase's throttling, shown to them in plain
// words. Nothing to log: only an unexpected code is worth a console line.
const EXPECTED_SIGN_IN_CODES = new Set([
  'auth/invalid-verification-code', 'auth/missing-verification-code', 'auth/quota-exceeded',
  'auth/too-many-requests', 'auth/wrong-password', 'auth/invalid-credential',
  'auth/invalid-login-credentials', 'auth/user-not-found', 'auth/missing-password', 'auth/invalid-email'
]);

window.firebaseConfig = firebaseConfig;

window.firebaseAuth = {
  initialized: true,
  isAvailable: () => true,
  getCurrentUser: () => currentUser,
  isSignedIn: () => currentUser !== null,
  ready: () => readyPromise,
  onAuthStateChange(callback) {
    listeners.add(callback);
    if (authReady) {
      try { callback(currentUser); } catch (err) { console.error('Auth listener error:', err); }
    }
    return () => listeners.delete(callback);
  },
  // An account with two-step verification answers the password with an error
  // whose code is SECOND_FACTOR_REQUIRED and whose `factors` name the
  // authenticators; the caller asks for a code and calls again with
  // { code, factorUid }, which is checked against the challenge kept from the
  // first call. Only the error code is ever logged: a multi-factor error
  // carries the pending credential in its customData.
  secondFactorRequiredCode: SECOND_FACTOR_REQUIRED,
  async signIn(email, password, secondFactor = {}) {
    try {
      const cred = await signInFlow.run(
        `${email}\n${password}`,
        () => signInWithEmailAndPassword(auth, email, password),
        secondFactor
      );
      return cred.user;
    } catch (err) {
      if (err?.code === SECOND_FACTOR_REQUIRED) throw err;
      if (!EXPECTED_SIGN_IN_CODES.has(err?.code)) console.error('Sign in error:', err?.code || 'unknown');
      const shown = formatAuthError(err);
      shown.code = err?.code || null;
      throw shown;
    }
  },
  // Forget a two-step sign-in in progress (the dialog closed, or the email or
  // password changed).
  cancelSignIn() {
    signInFlow.cancel();
  },
  async signUp(email, password) {
    try {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      return cred.user;
    } catch (err) {
      console.error('Sign up error:', err);
      throw formatAuthError(err);
    }
  },
  // Send a password-reset email. Privacy: never reveal whether an address is
  // registered. Firebase throws `auth/user-not-found` for unknown emails
  // unless the project has Email Enumeration Protection enabled, so we swallow
  // that specific code and resolve as if it succeeded. The caller shows the
  // same neutral confirmation either way, so the modal cannot be used to probe
  // which emails exist. Other errors (invalid address, rate limit) still throw.
  async resetPassword(email) {
    try {
      await sendPasswordResetEmail(auth, email);
    } catch (err) {
      if (err?.code === 'auth/user-not-found') {
        return;
      }
      console.error('Password reset error:', err);
      throw formatAuthError(err);
    }
  },
  // Guest mode — used by Arena to let users try multiplayer without
  // creating an account. The returned uid is per-device and resets when
  // browser storage is cleared, so callers must NOT write to any
  // persistent collection (leaderboard, profile, H2H) for anon users.
  async signInAsGuest() {
    try {
      const cred = await signInAnonymously(auth);
      return cred.user;
    } catch (err) {
      console.error('Anonymous sign in error:', err);
      throw formatAuthError(err);
    }
  },
  async signOut() {
    try {
      await flushSyncBeforeSignOut();
      await signOut(auth);
    } catch (err) {
      console.error('Sign out error:', err);
      throw err;
    }
  }
};

// Signal readiness. Non-module scripts (main.js's AuthUI) listen for
// this; if they load AFTER this file evaluates, they fall back to the
// `window.firebaseAuth` flag which is already set above.
window.dispatchEvent(new CustomEvent('firebaseAuthReady'));
