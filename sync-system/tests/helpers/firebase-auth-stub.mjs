// Stands in for the Firebase Auth SDK under `node --test`.
//
// Only the functions account deletion imports. Failures are injected by
// setting globalThis.__deletionFakes.reauthError / .deleteUserError to a
// Firebase-style error code, which is how the tests exercise the
// auth/requires-recent-login path without a real stale session.

function fakes() {
  return (globalThis.__deletionFakes ||= { calls: [], failures: {} });
}

function firebaseError(code) {
  const err = new Error(`Firebase: Error (${code}).`);
  err.code = code;
  return err;
}

export const EmailAuthProvider = {
  credential(email, password) {
    return { providerId: 'password', email, password };
  }
};

// Two-step verification: set globalThis.__deletionFakes.mfa to
// { factors: [{ uid, displayName }], validCode } and the password step answers
// auth/multi-factor-auth-required, the way Firebase does for an enrolled
// account; the resolver accepts only validCode for an enrolled factor.
export async function reauthenticateWithCredential(user, credential) {
  const state = fakes();
  state.calls.push(`reauthenticate:${credential.email}:${credential.password}`);
  if (state.reauthError) throw firebaseError(state.reauthError);
  if (state.mfa) throw firebaseError('auth/multi-factor-auth-required');
  return { user };
}

export const TotpMultiFactorGenerator = {
  FACTOR_ID: 'totp',
  assertionForSignIn(enrollmentId, code) {
    return { enrollmentId, code };
  }
};

export function getMultiFactorResolver(_auth, error) {
  const state = fakes();
  if (error?.code !== 'auth/multi-factor-auth-required') throw firebaseError('auth/argument-error');
  return {
    hints: state.mfa.factors.map((f) => ({ factorId: 'totp', ...f })),
    async resolveSignIn(assertion) {
      state.calls.push(`resolveSignIn:${assertion.enrollmentId}:${assertion.code}`);
      const known = state.mfa.factors.some((f) => f.uid === assertion.enrollmentId);
      if (!known) throw firebaseError('auth/multi-factor-info-not-found');
      if (assertion.code !== state.mfa.validCode) throw firebaseError('auth/invalid-verification-code');
      return { user: { uid: 'uid-1' } };
    }
  };
}

// The factors as the server has them: __deletionFakes.enrolledCount, else the
// mfa fake's factors.
export function multiFactor(_user) {
  const state = fakes();
  const n = state.enrolledCount ?? (state.mfa ? state.mfa.factors.length : 0);
  return { enrolledFactors: Array.from({ length: n }, (_, i) => ({ uid: `f${i}`, factorId: 'totp' })) };
}

export async function deleteUser(user) {
  const state = fakes();
  state.calls.push(`deleteUser:${user.uid}`);
  if (state.deleteUserError) throw firebaseError(state.deleteUserError);
}
