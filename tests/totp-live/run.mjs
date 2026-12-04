// Genuine TOTP check against Firebase: a disposable project, or production
// with --allow-production (owner-approved runs only).
//
// The Auth emulator has no TOTP (root FINDINGS.md, "Two-step verification"),
// so every automated two-step test in this repo uses an SMS factor or a
// stubbed SDK. This script is the one place real TOTP codes meet Firebase:
// it drives the same REST endpoints the pinned SDK (10.7.1) calls, computes
// codes with RFC 6238 itself, and prints what Firebase actually does,
// including the things no Google page states (code replay, revocation).
//
// It creates ONE synthetic account (totp-live-<time>@example.com), never
// touches any other, and deletes it (and its Firestore documents) at the end.
// It refuses shevato-site and the production API key unless
// --allow-production is given; then the key is read from firebase-config.js,
// never typed or copied. The procedures are in the root README, "Two-step
// verification (TOTP)".
//
//   node tests/totp-live/run.mjs --project <test-project-id> --api-key <its web API key> [--firestore]
//   node tests/totp-live/run.mjs --project shevato-site --allow-production [--firestore]
//
// Timing (measured on production, 2026-12-04, FINDINGS "Two-step
// verification"): a code is sent a few seconds INTO a fresh window, never at
// the boundary; once a code for a window has been accepted (enrollment
// included), codes for that window and every earlier one are refused, so each
// acceptance check uses a window nothing has used yet. Wrong codes are kept to
// two: about seven in a row make Firebase answer QUOTA_EXCEEDED for minutes.
//
// Admin calls (verify the test email, recovery, cleanup) use the owner's own
// `gcloud auth print-access-token`. --firestore also checks the rules, which
// must have been deployed to the test project first.

import { createHmac, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const PRODUCTION_PROJECT = 'shevato-site';
// Read from the site's own config rather than repeated here.
export const PRODUCTION_API_KEY = /apiKey:\s*["']([^"']+)["']/.exec(
  readFileSync(new URL('../../firebase-config.js', import.meta.url), 'utf8'))[1];

/** RFC 4648 base32 (the alphabet Firebase's sharedSecretKey uses). */
export function base32Decode(text) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = String(text).toUpperCase().replace(/[\s=]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) throw new Error(`not base32: ${ch}`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** RFC 6238 TOTP for a raw key; `step` offsets the time window (-1 = previous). */
export function totp(key, { atMs = Date.now(), periodSec = 30, digits = 6, algorithm = 'SHA1', step = 0 } = {}) {
  const counter = Math.floor(atMs / 1000 / periodSec) + step;
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac(algorithm.toLowerCase().replace('-', ''), key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

/** Refuse anything that could be production. Returns the reason, or null. */
export function refuseProduction({ project, apiKey, allowProduction = false }) {
  if (allowProduction) {
    if (project !== PRODUCTION_PROJECT) return `--allow-production is only for ${PRODUCTION_PROJECT}`;
    return null;
  }
  if (!project || !apiKey) return 'both --project and --api-key are required';
  if (project === PRODUCTION_PROJECT) return `refusing ${PRODUCTION_PROJECT}: this script creates accounts (owner-approved runs add --allow-production)`;
  if (apiKey === PRODUCTION_API_KEY) return 'refusing the production API key: this script creates accounts';
  return null;
}

function args(argv) {
  const out = { firestore: false, allowProduction: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--project') out.project = argv[++i];
    else if (argv[i] === '--api-key') out.apiKey = argv[++i];
    else if (argv[i] === '--firestore') out.firestore = true;
    else if (argv[i] === '--allow-production') out.allowProduction = true;
  }
  return out;
}

/** Milliseconds to wait so a code is sent `intoWindowSec` into the next window. */
export function msUntilFreshWindow(nowMs, periodSec = 30, intoWindowSec = 5) {
  const period = periodSec * 1000;
  return period - (nowMs % period) + intoWindowSec * 1000;
}

async function main() {
  const opt = args(process.argv.slice(2));
  const refusal = refuseProduction(opt);
  if (refusal) { console.error(refusal); process.exit(2); }
  const { project } = opt;
  const apiKey = opt.allowProduction ? PRODUCTION_API_KEY : opt.apiKey;
  const owner = execFileSync('gcloud', ['auth', 'print-access-token'], { encoding: 'utf8' }).trim();
  const ID = 'https://identitytoolkit.googleapis.com';
  const results = [];
  const check = (name, pass, detail = '') => { results.push(pass); console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? `  [${detail}]` : ''}`); };
  const note = (name, detail) => console.log(`info ${name}: ${detail}`);
  const call = async (path, body, { admin = false } = {}) => {
    const res = await fetch(`${admin ? `${ID}/v1/projects/${project}` : ID}${path}${admin ? '' : `?key=${apiKey}`}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(admin ? { Authorization: `Bearer ${owner}`, 'x-goog-user-project': project } : {}) },
      body: JSON.stringify(body),
    });
    return { ok: res.ok, status: res.status, json: await res.json().catch(() => ({})) };
  };
  const errorOf = (r) => (r.json && r.json.error && r.json.error.message) || String(r.status);
  const claims = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString('utf8'));
  const refresh = async (rt) => (await fetch(`https://securetoken.googleapis.com/v1/token?key=${apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(rt)}`,
  }).then((r) => r.json()));
  const windowOf = (periodSec) => Math.floor(Date.now() / 1000 / periodSec);
  const waitForFreshWindow = async (periodSec) => {
    const ms = msUntilFreshWindow(Date.now(), periodSec);
    console.log(`     (waiting ${Math.round(ms / 1000)} s, to a few seconds into the next code window)`);
    await new Promise((r) => setTimeout(r, ms));
  };
  // Firebase's own throttle, not an application defect: say so plainly.
  const why = (r) => (errorOf(r) === 'QUOTA_EXCEEDED' || /^QUOTA_EXCEEDED/.test(errorOf(r)))
    ? `${errorOf(r)} (Firebase's wrong-code throttle, a provider limit: wait about 6 minutes)` : errorOf(r);

  const cfg = await fetch(`${ID}/admin/v2/projects/${project}/config`, { headers: { Authorization: `Bearer ${owner}`, 'x-goog-user-project': project } }).then((r) => r.json());
  const totpCfg = ((cfg.mfa && cfg.mfa.providerConfigs) || []).find((p) => p.totpProviderConfig);
  const adjacent = totpCfg ? Number(totpCfg.totpProviderConfig.adjacentIntervals ?? 5) : null;
  check('the test project has TOTP enabled', !!totpCfg && totpCfg.state === 'ENABLED', JSON.stringify(totpCfg || null));
  if (!totpCfg) process.exit(1);
  note('adjacentIntervals', adjacent);

  const email = `totp-live-${Date.now()}-${randomBytes(3).toString('hex')}@example.com`;
  const password = randomBytes(12).toString('base64url');
  const created = await call('/v1/accounts:signUp', { email, password, returnSecureToken: true });
  if (!created.ok) { check('sign up', false, errorOf(created)); process.exit(1); }
  const uid = created.json.localId;
  try {
    await call('/accounts:update', { localId: uid, emailVerified: true }, { admin: true });
    const before = await call('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });

    // Enrollment.
    const start = await call('/v2/accounts/mfaEnrollment:start', { idToken: before.json.idToken, totpEnrollmentInfo: {} });
    check('enrollment starts and returns a secret', start.ok && !!start.json.totpSessionInfo, start.ok ? '' : errorOf(start));
    const s = start.json.totpSessionInfo;
    const key = base32Decode(s.sharedSecretKey);
    const params = { periodSec: Number(s.periodSec || 30), digits: Number(s.verificationCodeLength || 6), algorithm: (s.hashingAlgorithm || 'SHA1').replace('HMAC_', '') };
    note('secret parameters', JSON.stringify({ ...params, keyBytes: key.length }));
    const wrongEnroll = await call('/v2/accounts/mfaEnrollment:finalize', { idToken: before.json.idToken, displayName: 'wrong', totpVerificationInfo: { sessionInfo: s.sessionInfo, verificationCode: '000000' === totp(key, params) ? '111111' : '000000' } });
    check('a wrong code does not enroll', !wrongEnroll.ok, errorOf(wrongEnroll));
    await waitForFreshWindow(params.periodSec);
    const enrolledWindow = windowOf(params.periodSec);
    const enrolled = await call('/v2/accounts/mfaEnrollment:finalize', { idToken: before.json.idToken, displayName: 'Phone A', totpVerificationInfo: { sessionInfo: s.sessionInfo, verificationCode: totp(key, params) } });
    check('the right code enrolls', enrolled.ok, enrolled.ok ? '' : errorOf(enrolled));
    const enrolledClaims = claims(enrolled.json.idToken).firebase;
    check('the enrollment token carries sign_in_second_factor (what the marker create rule needs)', !!enrolledClaims.sign_in_second_factor, JSON.stringify(enrolledClaims));
    const staleRefresh = await refresh(before.json.refreshToken);
    note('pre-enrollment refresh token after enrollment', staleRefresh.id_token ? 'STILL WORKS (Google documents revocation)' : `revoked: ${staleRefresh.error && staleRefresh.error.message}`);

    // Sign-in.
    const pending = await call('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
    check('a password sign-in returns no ID token, only a pending credential', !pending.json.idToken && !!pending.json.mfaPendingCredential);
    const factorA = (pending.json.mfaInfo || [])[0] || {};
    check('the pending sign-in lists a TOTP factor', !!factorA.totpInfo, JSON.stringify(factorA).slice(0, 120));
    const finalize = (p, code, enrollmentId = factorA.mfaEnrollmentId) =>
      call('/v2/accounts/mfaSignIn:finalize', { mfaPendingCredential: p.json.mfaPendingCredential, mfaEnrollmentId: enrollmentId, totpVerificationInfo: { verificationCode: code } });
    // Every check below reuses this one pending credential, the way the site
    // keeps its challenge: one request per code, the password sent once.
    const near = new Set(Array.from({ length: 2 * adjacent + 7 }, (_, i) => totp(key, { ...params, step: i - adjacent - 3 })));
    let typo = '000000';
    for (let n = 135791; near.has(typo); n += 7919) typo = String(n % 10 ** params.digits).padStart(params.digits, '0');
    const wrong = await finalize(pending, typo);
    check('a wrong code does not sign in', !wrong.ok && /INVALID_CODE/.test(errorOf(wrong)), why(wrong));
    // A future window outside adjacentIntervals: refused by the window alone
    // (no code for it was ever used, so replay protection plays no part).
    const ahead = await finalize(pending, totp(key, { ...params, step: adjacent + 2 }));
    check(`a code ${adjacent + 2} windows ahead (outside adjacentIntervals ${adjacent}) does not sign in`, !ahead.ok, why(ahead));
    let first = { ok: false, json: {} };
    if (adjacent >= 1) {
      // The previous window's code, for a window after the enrollment's, so
      // it was never used: this checks the window, not replay.
      while (windowOf(params.periodSec) - 1 <= enrolledWindow) await waitForFreshWindow(params.periodSec);
      const prev = await finalize(pending, totp(key, { ...params, step: -1 }));
      check('the previous window\'s code (never used) is accepted (adjacentIntervals >= 1)', prev.ok, prev.ok ? '' : why(prev));
      if (prev.ok) first = prev;
    }
    // The current code, on a fresh pending credential (the one above is spent
    // once a code is accepted).
    const again = await call('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
    const code = totp(key, params);
    const current = await finalize(again, code);
    check('the current code signs in', current.ok, current.ok ? '' : why(current));
    if (current.ok) first = current;
    const signedClaims = first.ok ? claims(first.json.idToken).firebase : {};
    note('second-factor token claims', JSON.stringify({ sign_in_second_factor: signedClaims.sign_in_second_factor, second_factor_identifier: signedClaims.second_factor_identifier, sign_in_provider: signedClaims.sign_in_provider }));
    // Replay, on purpose: the code just accepted, again.
    const replayPending = await call('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
    const replay = await finalize(replayPending, code);
    check('replay protection: the code just used is refused when sent again', !replay.ok, replay.ok ? 'ACCEPTED' : why(replay));
    let session = first.json;

    // Firestore rules with real TOTP tokens.
    if (opt.firestore) {
      const FS = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;
      const fs = (method, path, token, body) => fetch(`${FS}/${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) }).then((r) => r.status);
      const marker = { fields: { requireSecondFactor: { booleanValue: true } } };
      check('a real TOTP token creates it', (await fs('POST', `accountSecurity?documentId=${uid}`, session.idToken, marker)) === 200);
      check('the real TOTP token writes the user document', (await fs('PATCH', `users/${uid}`, session.idToken, { fields: { probe: { stringValue: 'totp-live' } } })) === 200);
      check('the pre-enrollment ID token is refused on it', (await fs('GET', `users/${uid}`, before.json.idToken)) === 403);
      check('the real TOTP token reads it', (await fs('GET', `users/${uid}`, session.idToken)) === 200);
    }

    // A second TOTP factor: Identity Platform allows one per account, so a
    // second device carries the same setup instead (a provider limit).
    const start2 = await call('/v2/accounts/mfaEnrollment:start', { idToken: session.idToken, totpEnrollmentInfo: {} });
    check('a second TOTP factor is refused by Firebase (SECOND_FACTOR_LIMIT_EXCEEDED, one per account)', !start2.ok && /SECOND_FACTOR_LIMIT_EXCEEDED/.test(errorOf(start2)), errorOf(start2));
    // The same setup on a second device: the same secret, so the same codes;
    // either device's code signs in.
    await waitForFreshWindow(params.periodSec);
    const secondDevice = await finalize(await call('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true }), totp(Buffer.from(key), params));
    check('a second device holding the same setup signs in with its code', secondDevice.ok, secondDevice.ok ? '' : why(secondDevice));
    if (secondDevice.ok) session = secondDevice.json;

    // Password change.
    const newPassword = randomBytes(12).toString('base64url');
    const changed = await call('/v1/accounts:update', { idToken: session.idToken, password: newPassword, returnSecureToken: true });
    check('a recent second-factor session changes the password', changed.ok, changed.ok ? '' : errorOf(changed));
    const otherDevice = await refresh(first.json.refreshToken);
    note('another device\'s refresh token after the password change', otherDevice.id_token ? 'STILL WORKS' : `revoked: ${otherDevice.error && otherDevice.error.message}`);
    const afterChange = await call('/v1/accounts:signInWithPassword', { email, password: newPassword, returnSecureToken: true });
    check('after the change the new password still needs a code', !afterChange.json.idToken && !!afterChange.json.mfaPendingCredential);

    // Removing a factor.
    const live = changed.ok ? changed.json.idToken : session.idToken;
    const withdrawn = await call('/v2/accounts/mfaEnrollment:withdraw', { idToken: live, mfaEnrollmentId: factorA.mfaEnrollmentId });
    check('a recent second-factor session removes the authenticator', withdrawn.ok, withdrawn.ok ? '' : errorOf(withdrawn));

    // Owner-run recovery.
    const recovered = await call('/accounts:update', { localId: uid, mfa: {} }, { admin: true });
    check('admin recovery (accounts:update with "mfa": {}) succeeds', recovered.ok, recovered.ok ? '' : errorOf(recovered));
    const afterRecovery = await call('/v1/accounts:signInWithPassword', { email, password: newPassword, returnSecureToken: true });
    check('after recovery the password signs in without a code', !!afterRecovery.json.idToken);
    if (opt.firestore) {
      const status = await fetch(`https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/users/${uid}`, { headers: { Authorization: `Bearer ${afterRecovery.json.idToken}` } }).then((r) => r.status);
      check('but the data stays locked by the record until a new authenticator', status === 403, String(status));
    }
  } finally {
    const del = await call('/accounts:delete', { localId: uid }, { admin: true });
    if (opt.firestore) {
      for (const path of [`accountSecurity/${uid}`, `users/${uid}`]) {
        await fetch(`https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/${path}`, { method: 'DELETE', headers: { Authorization: `Bearer ${owner}`, 'x-goog-user-project': project } });
      }
    }
    console.log(del.ok ? 'cleanup: test account deleted' : `cleanup FAILED, delete ${uid} by hand: ${errorOf(del)}`);
  }
  const failed = results.filter((r) => !r).length;
  console.log(`\n${results.length} checks, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();
