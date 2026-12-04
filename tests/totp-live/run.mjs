// Genuine TOTP check against a SEPARATE, disposable Firebase project.
//
// The Auth emulator has no TOTP (root FINDINGS.md, "Two-step verification"),
// so every automated two-step test in this repo uses an SMS factor or a
// stubbed SDK. This script is the one place real TOTP codes meet Firebase:
// it drives the same REST endpoints the pinned SDK (10.7.1) calls, computes
// codes with RFC 6238 itself, and prints what Firebase actually does,
// including the things no Google page states (code replay, revocation).
//
// NEVER against production: it creates and deletes accounts, and it refuses
// shevato-site and the production API key outright. The procedure that sets
// up the test project (owner-run) is in the root README, "Two-step
// verification (TOTP)", "Checking real TOTP before production".
//
//   node tests/totp-live/run.mjs --project <test-project-id> --api-key <its web API key> [--firestore]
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
export function refuseProduction({ project, apiKey }) {
  if (!project || !apiKey) return 'both --project and --api-key are required';
  if (project === PRODUCTION_PROJECT) return `refusing ${PRODUCTION_PROJECT}: this script creates accounts`;
  if (apiKey === PRODUCTION_API_KEY) return 'refusing the production API key: this script creates accounts';
  return null;
}

function args(argv) {
  const out = { firestore: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--project') out.project = argv[++i];
    else if (argv[i] === '--api-key') out.apiKey = argv[++i];
    else if (argv[i] === '--firestore') out.firestore = true;
  }
  return out;
}

async function main() {
  const opt = args(process.argv.slice(2));
  const refusal = refuseProduction(opt);
  if (refusal) { console.error(refusal); process.exit(2); }
  const { project, apiKey } = opt;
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
  const waitForNextWindow = async (periodSec) => {
    const ms = periodSec * 1000 - (Date.now() % (periodSec * 1000)) + 500;
    console.log(`     (waiting ${Math.round(ms / 1000)} s for the next code window)`);
    await new Promise((r) => setTimeout(r, ms));
  };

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
    const signInWith = async (code, enrollmentId = factorA.mfaEnrollmentId) => {
      const p = await call('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
      return call('/v2/accounts/mfaSignIn:finalize', { mfaPendingCredential: p.json.mfaPendingCredential, mfaEnrollmentId: enrollmentId, totpVerificationInfo: { verificationCode: code } });
    };
    const wrong = await signInWith(totp(key, { ...params, step: 40 }));
    check('a wrong code does not sign in', !wrong.ok, errorOf(wrong));
    const old = await signInWith(totp(key, { ...params, step: -(adjacent + 2) }));
    check(`a code ${adjacent + 2} windows old (outside adjacentIntervals ${adjacent}) does not sign in`, !old.ok, errorOf(old));
    if (adjacent >= 1) {
      const prev = await signInWith(totp(key, { ...params, step: -1 }));
      check('the previous window\'s code is accepted (adjacentIntervals >= 1)', prev.ok, prev.ok ? '' : errorOf(prev));
    }
    await waitForNextWindow(params.periodSec);
    const code = totp(key, params);
    const first = await signInWith(code);
    check('the current code signs in', first.ok, first.ok ? '' : errorOf(first));
    const signedClaims = first.ok ? claims(first.json.idToken).firebase : {};
    note('second-factor token claims', JSON.stringify({ sign_in_second_factor: signedClaims.sign_in_second_factor, second_factor_identifier: signedClaims.second_factor_identifier, sign_in_provider: signedClaims.sign_in_provider }));
    const replay = await signInWith(code);
    note('the same code used again in the same window', replay.ok ? 'ACCEPTED (replay possible within the window)' : `refused: ${errorOf(replay)}`);
    let session = first.json;

    // Firestore rules with real TOTP tokens.
    if (opt.firestore) {
      const FS = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;
      const fs = (method, path, token, body) => fetch(`${FS}/${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) }).then((r) => r.status);
      const marker = { fields: { requireSecondFactor: { booleanValue: true } } };
      check('the pre-enrollment ID token cannot create the record', (await fs('POST', `accountSecurity?documentId=${uid}`, before.json.idToken, marker)) === 403);
      check('a real TOTP token creates it', (await fs('POST', `accountSecurity?documentId=${uid}`, session.idToken, marker)) === 200);
      check('the real TOTP token writes the user document', (await fs('PATCH', `users/${uid}`, session.idToken, { fields: { probe: { stringValue: 'totp-live' } } })) === 200);
      check('the pre-enrollment ID token is refused on it', (await fs('GET', `users/${uid}`, before.json.idToken)) === 403);
      check('the real TOTP token reads it', (await fs('GET', `users/${uid}`, session.idToken)) === 200);
    }

    // A second authenticator, from the second-factor session.
    const start2 = await call('/v2/accounts/mfaEnrollment:start', { idToken: session.idToken, totpEnrollmentInfo: {} });
    const key2 = start2.ok ? base32Decode(start2.json.totpSessionInfo.sharedSecretKey) : null;
    const enrolled2 = start2.ok ? await call('/v2/accounts/mfaEnrollment:finalize', { idToken: session.idToken, displayName: 'Phone B', totpVerificationInfo: { sessionInfo: start2.json.totpSessionInfo.sessionInfo, verificationCode: totp(key2, params) } }) : start2;
    check('a second authenticator enrolls', enrolled2.ok, enrolled2.ok ? '' : errorOf(enrolled2));
    if (enrolled2.ok) session = enrolled2.json;
    const lookup = await call('/accounts:lookup', { localId: [uid] }, { admin: true });
    const factors = (lookup.json.users && lookup.json.users[0].mfaInfo) || [];
    check('the account lists two factors', factors.length === 2, String(factors.length));
    const factorB = factors.find((f) => f.displayName === 'Phone B');
    await waitForNextWindow(params.periodSec);
    const viaB = factorB ? await signInWith(totp(key2, params), factorB.mfaEnrollmentId) : { ok: false };
    check('the second authenticator signs in on its own', viaB.ok, viaB.ok ? '' : errorOf(viaB));
    if (viaB.ok) session = viaB.json;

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
    check('a recent second-factor session removes one authenticator', withdrawn.ok, withdrawn.ok ? '' : errorOf(withdrawn));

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
