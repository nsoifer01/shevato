// Pure helpers of two-step verification (assets/js/account-security-core.mjs).
// Expected values are the rules written out here: a 6-digit code, the claim
// Firebase sets on a second-factor token, the stateless resolve flow.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  tokenHasSecondFactor, isPreEnrollmentSession, normaliseCode, formatSetupKey,
  defaultFactorName, cleanFactorName, describeFactors, isLastFactor,
  MFA_ERROR_MESSAGES, mfaErrorMessage, GENERIC_MFA_ERROR, withSecondFactor, SECOND_FACTOR_REQUIRED, MAX_FACTORS,
  createSecondFactorFlow
} from '../account-security-core.mjs';
import qrcode from '../vendor/qrcode-generator.mjs';

test('tokenHasSecondFactor reads firebase.sign_in_second_factor and nothing else', () => {
  assert.equal(tokenHasSecondFactor({ firebase: { sign_in_second_factor: 'totp' } }), true);
  assert.equal(tokenHasSecondFactor({ firebase: { sign_in_second_factor: 'phone' } }), true);
  for (const claims of [null, undefined, {}, { firebase: null }, { firebase: { sign_in_provider: 'password' } },
    { firebase: { sign_in_second_factor: '' } }, { firebase: { sign_in_second_factor: true } }, { sign_in_second_factor: 'totp' }]) {
    assert.equal(tokenHasSecondFactor(claims), false, JSON.stringify(claims));
  }
});

test('isPreEnrollmentSession: enrolled account, token without a second factor', () => {
  const pw = { firebase: { sign_in_provider: 'password' } };
  const tf = { firebase: { sign_in_second_factor: 'totp' } };
  assert.equal(isPreEnrollmentSession({ enrolledCount: 1, claims: pw }), true);
  assert.equal(isPreEnrollmentSession({ enrolledCount: 2, claims: tf }), false);
  assert.equal(isPreEnrollmentSession({ enrolledCount: 0, claims: pw }), false);
});

test('normaliseCode: exactly six digits after dropping spaces and dashes', () => {
  assert.equal(normaliseCode('123456'), '123456');
  assert.equal(normaliseCode(' 123 456 '), '123456');
  assert.equal(normaliseCode('123-456'), '123456');
  for (const bad of ['', '12345', '1234567', '12a456', null, undefined, '１２３４５６']) assert.equal(normaliseCode(bad), '', String(bad));
  assert.equal(normaliseCode('12345678', 8), '12345678');
});

test('formatSetupKey groups in fours for reading, keeping every character', () => {
  const key = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
  const shown = formatSetupKey(key);
  assert.equal(shown, 'JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP');
  assert.equal(shown.replace(/ /g, ''), key);
});

test('factor names: defaults never collide, given names are trimmed and bounded', () => {
  assert.equal(defaultFactorName([]), 'Authenticator app');
  assert.equal(defaultFactorName(['Authenticator app']), 'Authenticator app 2');
  assert.equal(cleanFactorName('  My   phone ', []), 'My phone');
  assert.equal(cleanFactorName('', ['Authenticator app']), 'Authenticator app 2');
  assert.equal(cleanFactorName('x'.repeat(80), []).length, 40);
});

test('describeFactors keeps only what the list shows', () => {
  const out = describeFactors([{ uid: 'a', factorId: 'totp', displayName: 'Phone', enrollmentTime: 'Tue, 01 Dec 2026 10:00:00 GMT', secret: 'never' }, null, { factorId: 'totp' }]);
  assert.deepEqual(out, [{ uid: 'a', factorId: 'totp', name: 'Phone', enrolledAt: 'Tue, 01 Dec 2026 10:00:00 GMT' }]);
});

test('isLastFactor only for the single remaining one', () => {
  assert.equal(isLastFactor([{ uid: 'a' }], 'a'), true);
  assert.equal(isLastFactor([{ uid: 'a' }, { uid: 'b' }], 'a'), false);
  assert.equal(isLastFactor([{ uid: 'a' }], 'b'), false);
  assert.equal(isLastFactor([], 'a'), false);
});

test('error messages: every mapped code is plain words, unknown codes get the generic text', () => {
  for (const [code, text] of Object.entries(MFA_ERROR_MESSAGES)) {
    assert.doesNotMatch(text, /auth\/|firebase/i, code);
    // main.js showMessage() escapes before .text(), so an apostrophe or
    // quote would show as an entity in the sign-in banner.
    assert.doesNotMatch(text, /['"&<>]/, code);
  }
  assert.equal(mfaErrorMessage({ code: 'auth/something-new' }), GENERIC_MFA_ERROR);
  assert.equal(mfaErrorMessage(null), GENERIC_MFA_ERROR);
  // Identity Platform holds one TOTP factor per account (measured 2026-12-04).
  assert.equal(MAX_FACTORS, 1);
  assert.match(MFA_ERROR_MESSAGES['auth/maximum-second-factor-count-exceeded'], /only one/);
  assert.equal(MFA_ERROR_MESSAGES['auth/quota-exceeded'], 'Too many authentication attempts. Please wait a few minutes before trying again.');
});

function fakeSdk({ hints, validCode }) {
  const calls = [];
  return {
    calls,
    sdk: {
      auth: { name: 'fake' },
      TotpMultiFactorGenerator: { FACTOR_ID: 'totp', assertionForSignIn: (uid, code) => ({ uid, code }) },
      getMultiFactorResolver: (_auth, error) => {
        assert.equal(error.code, 'auth/multi-factor-auth-required');
        return {
          hints,
          async resolveSignIn(a) {
            calls.push(`${a.uid}:${a.code}`);
            if (a.code !== validCode) throw Object.assign(new Error('x'), { code: 'auth/invalid-verification-code' });
            return { user: { uid: 'ok' } };
          }
        };
      }
    }
  };
}
const needsMfa = async () => { throw Object.assign(new Error('x'), { code: 'auth/multi-factor-auth-required' }); };
const HINTS = [{ uid: 'p', factorId: 'phone', displayName: 'SMS' }, { uid: 't1', factorId: 'totp', displayName: 'Phone' }, { uid: 't2', factorId: 'totp', displayName: 'Tablet' }];

test('withSecondFactor: no code asks for one, listing only TOTP factors, and tries nothing', async () => {
  const f = fakeSdk({ hints: HINTS, validCode: '000111' });
  await assert.rejects(withSecondFactor(needsMfa, f.sdk, {}), (err) => {
    assert.equal(err.code, SECOND_FACTOR_REQUIRED);
    assert.deepEqual(err.factors.map((x) => x.uid), ['t1', 't2']);
    return true;
  });
  assert.deepEqual(f.calls, []);
});

test('withSecondFactor: the chosen factor and normalised code are what reach Firebase', async () => {
  const f = fakeSdk({ hints: HINTS, validCode: '000111' });
  assert.equal((await withSecondFactor(needsMfa, f.sdk, { code: '000 111', factorUid: 't2' })).user.uid, 'ok');
  assert.deepEqual(f.calls, ['t2:000111']);
  const g = fakeSdk({ hints: HINTS, validCode: '000111' });
  await withSecondFactor(needsMfa, g.sdk, { code: '000111' });
  assert.deepEqual(g.calls, ['t1:000111'], 'the first TOTP factor when none is chosen');
});

test('withSecondFactor: wrong, malformed, foreign-factor and SMS-only cases are refused', async () => {
  const f = fakeSdk({ hints: HINTS, validCode: '000111' });
  await assert.rejects(withSecondFactor(needsMfa, f.sdk, { code: '999999' }), { code: 'auth/invalid-verification-code' });
  await assert.rejects(withSecondFactor(needsMfa, f.sdk, { code: '99999' }), { code: 'auth/missing-verification-code' });
  await assert.rejects(withSecondFactor(needsMfa, f.sdk, { code: '000111', factorUid: 'p' }), { code: 'auth/multi-factor-info-not-found' },
    'an SMS factor is never used, even when named');
  await assert.rejects(withSecondFactor(needsMfa, f.sdk, { code: '000111', factorUid: 'elsewhere' }), { code: 'auth/multi-factor-info-not-found' });
  const sms = fakeSdk({ hints: [HINTS[0]], validCode: '000111' });
  await assert.rejects(withSecondFactor(needsMfa, sms.sdk, { code: '000111' }), { code: 'auth/unsupported-first-factor' });
  assert.deepEqual(f.calls, ['t1:999999']);
});

test('withSecondFactor: other errors and plain successes pass straight through', async () => {
  const f = fakeSdk({ hints: HINTS, validCode: '000111' });
  await assert.rejects(withSecondFactor(async () => { throw Object.assign(new Error('x'), { code: 'auth/wrong-password' }); }, f.sdk, { code: '000111' }),
    { code: 'auth/wrong-password' });
  assert.equal(await withSecondFactor(async () => 'cred', f.sdk, {}), 'cred');
  assert.deepEqual(f.calls, []);
});

test('createSecondFactorFlow: the password once, then one request per code, the challenge kept after a wrong one', async () => {
  const f = fakeSdk({ hints: HINTS, validCode: '000111' });
  const flow = createSecondFactorFlow(f.sdk);
  let passwords = 0;
  const attempt = () => { passwords++; return needsMfa(); };
  await assert.rejects(flow.run('k', attempt, {}), (err) => err.code === SECOND_FACTOR_REQUIRED && err.factors.length === 2);
  assert.equal(flow.hasChallenge(), true);
  await assert.rejects(flow.run('k', attempt, { code: '999999' }), { code: 'auth/invalid-verification-code' });
  await assert.rejects(flow.run('k', attempt, { code: '12' }), { code: 'auth/missing-verification-code' });
  assert.equal((await flow.run('k', attempt, { code: '000111', factorUid: 't2' })).user.uid, 'ok');
  assert.equal(passwords, 1);
  assert.deepEqual(f.calls, ['t1:999999', 't2:000111']);
  assert.equal(flow.hasChallenge(), false, 'success forgets the challenge');
});

test('createSecondFactorFlow: a code typed with the password is used in the same call, never dropped', async () => {
  const f = fakeSdk({ hints: HINTS, validCode: '000111' });
  const flow = createSecondFactorFlow(f.sdk);
  assert.equal((await flow.run('k', needsMfa, { code: '000111' })).user.uid, 'ok');
  assert.deepEqual(f.calls, ['t1:000111']);
});

test('createSecondFactorFlow: an expired challenge restarts once; other failures are never retried', async () => {
  let expiredOnce = true;
  const f = fakeSdk({ hints: HINTS, validCode: '000111' });
  const realResolver = f.sdk.getMultiFactorResolver;
  f.sdk.getMultiFactorResolver = (a, e) => {
    const r = realResolver(a, e);
    return { ...r, async resolveSignIn(x) {
      if (expiredOnce) { expiredOnce = false; f.calls.push('expired'); throw Object.assign(new Error('x'), { code: 'auth/invalid-multi-factor-session' }); }
      return r.resolveSignIn(x);
    } };
  };
  const flow = createSecondFactorFlow(f.sdk);
  let passwords = 0;
  const attempt = () => { passwords++; return needsMfa(); };
  assert.equal((await flow.run('k', attempt, { code: '000111' })).user.uid, 'ok');
  assert.equal(passwords, 2);
  assert.deepEqual(f.calls, ['expired', 't1:000111']);
  const g = fakeSdk({ hints: HINTS, validCode: '000111' });
  const throttled = createSecondFactorFlow({ ...g.sdk, getMultiFactorResolver: (a, e) => ({ ...g.sdk.getMultiFactorResolver(a, e),
    resolveSignIn: async () => { g.calls.push('try'); throw Object.assign(new Error('x'), { code: 'auth/quota-exceeded' }); } }) });
  await assert.rejects(throttled.run('k', needsMfa, { code: '000111' }), { code: 'auth/quota-exceeded' });
  assert.deepEqual(g.calls, ['try']);
});

test('createSecondFactorFlow: a different key or cancel() starts again from the password', async () => {
  const f = fakeSdk({ hints: HINTS, validCode: '000111' });
  const flow = createSecondFactorFlow(f.sdk);
  let passwords = 0;
  const attempt = () => { passwords++; return needsMfa(); };
  await assert.rejects(flow.run('k1', attempt, {}), { code: SECOND_FACTOR_REQUIRED });
  await assert.rejects(flow.run('k2', attempt, {}), { code: SECOND_FACTOR_REQUIRED });
  flow.cancel();
  assert.equal(flow.hasChallenge(), false);
  await flow.run('k2', attempt, { code: '000111' });
  assert.equal(passwords, 3);
  assert.equal(await createSecondFactorFlow(f.sdk).run('k', async () => 'plain', { code: '000111' }), 'plain', 'no second factor: straight through');
});

test('vendored QR encoder builds the setup URI at a scannable size', () => {
  const qr = qrcode(0, 'M');
  qr.addData('otpauth://totp/Shevato:someone.long.name%2Btag@example.test?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Shevato&algorithm=SHA1&digits=6&period=30');
  qr.make();
  assert.ok(qr.getModuleCount() >= 21 && qr.getModuleCount() <= 77);
  // Finder pattern: the top-left 7x7 ring is dark, as every QR code's is.
  for (let i = 0; i < 7; i++) {
    assert.equal(qr.isDark(0, i), true);
    assert.equal(qr.isDark(i, 0), true);
  }
});
