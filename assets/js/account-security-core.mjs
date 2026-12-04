// Two-step verification (TOTP), the parts that need no SDK and no DOM.
//
// Imported by firebase-config.js (sign-in), assets/js/account-security.mjs (the
// Security panel) and sync-system/app-sync-init.js (account deletion), and
// tested directly under node. Nothing here decides who may read what: the
// Firestore rules and the Netlify function enforce that on the server. This
// file only shapes what the browser asks for and what it shows.

/** Where a protected account's marker lives: accountSecurity/{uid}. */
export const SECURITY_COLLECTION = 'accountSecurity';

/** The issuer shown in the authenticator app. */
export const TOTP_ISSUER = 'Shevato';

/**
 * The most authenticators one account can hold. Identity Platform allows one
 * TOTP factor per account: a second mfaEnrollment:start answers 400
 * SECOND_FACTOR_LIMIT_EXCEEDED ("Too many TOTP based second factors enrolled
 * for this account"), measured in production on 2026-12-04. A second device
 * holds the SAME setup (scan the QR code on both), it is not a second factor.
 */
export const MAX_FACTORS = 1;

/**
 * Does this ID token come from a sign-in that passed a second factor?
 * `claims` is getIdTokenResult().claims, or a decoded token payload.
 * The same claim the Firestore rules read (firebase.sign_in_second_factor).
 */
export function tokenHasSecondFactor(claims) {
  const firebase = claims && typeof claims === 'object' ? claims.firebase : null;
  const factor = firebase && typeof firebase === 'object' ? firebase.sign_in_second_factor : null;
  return typeof factor === 'string' && factor.length > 0;
}

/**
 * A session that signed in without a second factor, for an account that now
 * has one enrolled. Firebase keeps a refresh token issued BEFORE enrollment
 * working (measured in the Auth emulator, 2026-12-03), so this is a real
 * state: a device left signed in from before the user turned the feature on.
 */
export function isPreEnrollmentSession({ enrolledCount, claims }) {
  return Number(enrolledCount) > 0 && !tokenHasSecondFactor(claims);
}

/**
 * A typed code, normalised: digits only, spaces and dashes dropped (people
 * copy "123 456" out of their app). Returns '' for anything that is not
 * exactly `length` digits after that.
 */
export function normaliseCode(value, length = 6) {
  const digits = String(value == null ? '' : value).replace(/[\s-]/g, '');
  return new RegExp(`^\\d{${length}}$`).test(digits) ? digits : '';
}

/**
 * The setup key grouped in fours, so it can be read and typed by hand.
 * Display only: the authenticator accepts it with or without the spaces.
 */
export function formatSetupKey(secretKey) {
  return String(secretKey || '').replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim();
}

/** A label for a new authenticator, so two of them can be told apart. */
export function defaultFactorName(existingNames = []) {
  const taken = new Set(existingNames.map((n) => String(n || '').trim().toLowerCase()));
  for (let i = 1; i <= MAX_FACTORS + 1; i++) {
    const name = i === 1 ? 'Authenticator app' : `Authenticator app ${i}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
  return 'Authenticator app';
}

/** A factor's label as given, trimmed and kept short; the default when empty. */
export function cleanFactorName(value, existingNames = []) {
  const name = String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, 40);
  return name || defaultFactorName(existingNames);
}

/**
 * The enrolled factors, in the order the account management list shows them,
 * reduced to what the UI may display. The TOTP secret is never part of a
 * factor's info, and nothing else sensitive is either.
 */
export function describeFactors(enrolledFactors) {
  return (Array.isArray(enrolledFactors) ? enrolledFactors : [])
    .filter((f) => f && typeof f.uid === 'string')
    .map((f) => ({
      uid: f.uid,
      factorId: f.factorId || '',
      name: f.displayName || 'Authenticator app',
      enrolledAt: f.enrollmentTime || ''
    }));
}

/**
 * Removing this factor would leave the account with no second factor at all.
 * The protection marker must go FIRST in that case (see removeFactor in
 * account-security.mjs): once the last factor is gone the session is signed
 * out, and a password-only session can never delete the marker again.
 */
export function isLastFactor(factors, uid) {
  const list = Array.isArray(factors) ? factors : [];
  return list.length === 1 && list[0] && list[0].uid === uid;
}

// What a person sees for every two-step error the SDK can raise. Never the raw
// SDK string. Codes verified against the pinned 10.7.1 bundle.
export const MFA_ERROR_MESSAGES = Object.freeze({
  'auth/invalid-verification-code': 'That code is not correct. Check the newest code in your authenticator app and try again.',
  'auth/missing-verification-code': 'Enter the 6-digit code from your authenticator app.',
  'auth/code-expired': 'That code has expired. Enter the newest code from your authenticator app.',
  'auth/invalid-multi-factor-session': 'This sign-in took too long. Start again.',
  'auth/missing-multi-factor-session': 'This sign-in took too long. Start again.',
  'auth/multi-factor-info-not-found': 'That authenticator is no longer on this account. Start again.',
  'auth/unverified-email': 'Verify your email address before turning on two-step verification.',
  'auth/second-factor-already-in-use': 'That authenticator is already set up on this account.',
  'auth/maximum-second-factor-count-exceeded': 'This account already has an authenticator, and an account can have only one. To use it on another device, remove it and set it up again, scanning the new QR code on both devices.',
  'auth/requires-recent-login': 'For your security, confirm your password again.',
  'auth/operation-not-allowed': 'Two-step verification is not available yet. Please try again later.',
  'auth/admin-restricted-operation': 'Two-step verification is not available yet. Please try again later.',
  'auth/unsupported-first-factor': 'Two-step verification is not available for this kind of account.',
  'auth/too-many-requests': 'Too many authentication attempts. Please wait a few minutes before trying again.',
  // Firebase answers mfaSignIn:finalize with QUOTA_EXCEEDED after several
  // wrong codes on one account (7 in a row, measured 2026-12-04; correct
  // codes were refused for about 4 to 6 minutes after). Not the project quota.
  'auth/quota-exceeded': 'Too many authentication attempts. Please wait a few minutes before trying again.',
  'auth/network-request-failed': 'We could not reach the sign-in service. Check your connection and try again.',
  'auth/user-token-expired': 'You have been signed out. Sign in again to continue.',
  'auth/wrong-password': 'That password is not correct.',
  'auth/invalid-credential': 'That password is not correct.',
  'auth/invalid-login-credentials': 'That password is not correct.',
  'auth/missing-password': 'Enter your password.',
  'auth/weak-password': 'Choose a password of at least 6 characters.'
});

export const GENERIC_MFA_ERROR = 'Something went wrong. Please try again in a moment.';

/**
 * Thrown (as error.code) when a sign-in or reauthentication passed the
 * password and now needs a code. Not a Firebase code: ours, so the UI can tell
 * "ask for the code" apart from every real failure. `error.factors` lists the
 * authenticators to choose from.
 */
export const SECOND_FACTOR_REQUIRED = 'shevato/second-factor-required';

function codedError(code, message) {
  const err = new Error(message || MFA_ERROR_MESSAGES[code] || GENERIC_MFA_ERROR);
  err.code = code;
  return err;
}

function secondFactorRequired(factors) {
  const err = codedError(SECOND_FACTOR_REQUIRED, 'Enter the 6-digit code from your authenticator app.');
  err.factors = factors;
  return err;
}

/**
 * The first factor (signInWithEmailAndPassword or reauthenticateWithCredential).
 * Returns { credential } when no code is needed, or { challenge } when Firebase
 * answers that the account needs its second factor. The challenge holds the
 * SDK's resolver (the pending credential) in memory only, never anywhere else.
 */
export async function passwordStep(attempt, sdk) {
  try {
    return { credential: await attempt() };
  } catch (error) {
    if (!error || error.code !== 'auth/multi-factor-auth-required') throw error;
    const resolver = sdk.getMultiFactorResolver(sdk.auth, error);
    const totpId = sdk.TotpMultiFactorGenerator.FACTOR_ID;
    const factors = describeFactors((resolver.hints || []).filter((h) => h && h.factorId === totpId));
    if (!factors.length) throw codedError('auth/unsupported-first-factor');
    return { challenge: { resolver, factors } };
  }
}

/** The code against a challenge from passwordStep: one request to Firebase. */
export async function codeStep(challenge, sdk, secondFactor = {}) {
  const code = normaliseCode(secondFactor && secondFactor.code);
  if (!code) throw codedError('auth/missing-verification-code');
  const wanted = secondFactor.factorUid;
  const factor = wanted ? challenge.factors.find((f) => f.uid === wanted) : challenge.factors[0];
  if (!factor) throw codedError('auth/multi-factor-info-not-found');
  return challenge.resolver.resolveSignIn(sdk.TotpMultiFactorGenerator.assertionForSignIn(factor.uid, code));
}

const typedSomething = (secondFactor) =>
  !!secondFactor && secondFactor.code !== undefined && secondFactor.code !== null && String(secondFactor.code).trim() !== '';

/**
 * Firebase's answers, AT THE CODE STEP, for a challenge that is no longer
 * valid (measured in production 2026-12-04): a challenge older than a few
 * minutes (fine at 4, refused at 9) answers 400 TOTP_CHALLENGE_TIMEOUT, which
 * the SDK passes on as auth/totp-challenge-timeout; a malformed or unknown one
 * answers INVALID_PENDING_TOKEN, which it turns into auth/invalid-credential.
 * The password was already accepted by then, so here that can only mean the
 * challenge.
 */
export const EXPIRED_CHALLENGE_CODES = Object.freeze([
  'auth/totp-challenge-timeout', 'auth/invalid-multi-factor-session', 'auth/missing-multi-factor-session', 'auth/invalid-credential'
]);

/**
 * A sign-in or reauthentication that keeps its challenge between the password
 * and the code, so each code costs exactly one request and the password is
 * not sent again for every attempt.
 *
 *  - run(key, attempt, { code, factorUid }): `key` names the first factor the
 *    challenge belongs to (the email and password); a different key starts
 *    over. Without a code it stops at SECOND_FACTOR_REQUIRED. With a code, and
 *    no challenge yet, it runs the password and then the code in one go, so a
 *    code typed before the field was asked for is still used, never dropped.
 *  - A wrong code keeps the challenge, so the next code is tried against it.
 *    Nothing is retried automatically, except one thing: a challenge Firebase
 *    calls expired (the code was never checked) is started again once, with
 *    the same code.
 *  - cancel() forgets the challenge; success forgets it too.
 */
export function createSecondFactorFlow(sdk) {
  let pending = null;
  async function start(key, attempt) {
    pending = null;
    const step = await passwordStep(attempt, sdk);
    if (step.credential) return step.credential;
    pending = { key, challenge: step.challenge };
    return null;
  }
  async function finish(secondFactor) {
    const credential = await codeStep(pending.challenge, sdk, secondFactor);
    pending = null;
    return credential;
  }
  return {
    async run(key, attempt, secondFactor = {}) {
      if (!pending || pending.key !== key) {
        const credential = await start(key, attempt);
        if (credential) return credential;
      }
      if (!typedSomething(secondFactor)) throw secondFactorRequired(pending.challenge.factors);
      try {
        return await finish(secondFactor);
      } catch (error) {
        if (!error || !EXPIRED_CHALLENGE_CODES.includes(error.code)) throw error;
        const credential = await start(key, attempt);
        if (credential) return credential;
        return finish(secondFactor);
      }
    },
    cancel() { pending = null; },
    hasChallenge() { return pending !== null; }
  };
}

/**
 * The same, without keeping anything between calls: the caller runs it again
 * with the code, and the password is checked again. Used where a second press
 * is the design (deleting the account), not for sign-in.
 */
export async function withSecondFactor(attempt, sdk, secondFactor = {}) {
  const step = await passwordStep(attempt, sdk);
  if (step.credential) return step.credential;
  if (!typedSomething(secondFactor)) throw secondFactorRequired(step.challenge.factors);
  return codeStep(step.challenge, sdk, secondFactor);
}

export function mfaErrorMessage(error) {
  return MFA_ERROR_MESSAGES[error && error.code] || GENERIC_MFA_ERROR;
}
