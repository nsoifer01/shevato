// The Security panel: two-step verification (TOTP) and password change.
//
// Loaded on demand from the sign-out dialog (assets/js/main.js), never on page
// load. Built on Firebase Authentication's own TOTP support (Identity
// Platform); nothing here implements any cryptography or keeps any secret.
// The TOTP secret exists only in this module's memory between "Set up" and
// "Turn on", and is dropped as soon as the dialog closes or the step ends.
//
// Every step that changes how the account signs in (adding or removing an
// authenticator, changing the password) first confirms it is the account
// holder: password, plus a code when the account already has a second factor.
// Firebase itself refuses those changes without a recent sign-in; the code is
// what makes a stolen password alone useless for them.
//
// What the server enforces does not depend on this file: firestore.rules
// (accountSecurity, meetsAccountPolicy) and the MapTap snapshot function.

import { auth, app, firebaseEmulatorsEnabled } from '../../firebase-config.js';
import { FIREBASE_EMULATOR_PORTS } from '../../sync-system/firebase-emulator-flag.mjs';
import { db, firestore } from '../../firebase-firestore.js';
import {
  multiFactor,
  TotpMultiFactorGenerator,
  getMultiFactorResolver,
  reauthenticateWithCredential,
  EmailAuthProvider,
  sendEmailVerification,
  updatePassword
} from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js';
import qrcode from './vendor/qrcode-generator.mjs';
import {
  SECURITY_COLLECTION,
  TOTP_ISSUER,
  MAX_FACTORS,
  SECOND_FACTOR_REQUIRED,
  createSecondFactorFlow,
  tokenHasSecondFactor,
  normaliseCode,
  formatSetupKey,
  cleanFactorName,
  describeFactors,
  isLastFactor,
  mfaErrorMessage,
  MFA_ERROR_MESSAGES
} from './account-security-core.mjs';

const SDK = { auth, getMultiFactorResolver, TotpMultiFactorGenerator };
const ROOT_CLASS = 'security-modal';

/* --------------------------------------------------------------------------
   Account operations (no DOM)
   -------------------------------------------------------------------------- */

function markerRef(uid) {
  return firestore.doc(db, SECURITY_COLLECTION, uid);
}

/** Whether this account's synced data needs a second factor (the marker). */
export async function isDataProtected(uid) {
  const snap = await firestore.getDoc(markerRef(uid));
  return snap.exists();
}

/**
 * Turn the requirement on. Any signed-in owner may (firestore.rules), so it
 * can go on BEFORE the authenticator does. Create-only: the rules refuse an
 * update, so an existing marker is left as it is.
 */
export async function protectData(user) {
  if (await isDataProtected(user.uid)) return;
  await firestore.setDoc(markerRef(user.uid), { requireSecondFactor: true });
}

/**
 * Confirm it is the account holder: password, then code when enrolled. `flow`
 * is one createSecondFactorFlow() per confirmation, so the challenge from the
 * password is kept for the code (one request per code, nothing sent twice).
 */
export async function confirmIdentity(user, password, secondFactor, flow = createSecondFactorFlow(SDK)) {
  return flow.run(
    password,
    () => reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password)),
    secondFactor
  );
}

/** Start enrolling: a fresh secret from Firebase (needs a recent sign-in). */
export async function startEnrollment(user) {
  const session = await multiFactor(user).getSession();
  return TotpMultiFactorGenerator.generateSecret(session);
}

/** Finish enrolling with the first code the app shows, then protect the data. */
export async function finishEnrollment(user, secret, code, name) {
  const digits = normaliseCode(code, secret.codeLength || 6);
  if (!digits) {
    const err = new Error(mfaErrorMessage({ code: 'auth/missing-verification-code' }));
    err.code = 'auth/missing-verification-code';
    throw err;
  }
  const names = describeFactors(multiFactor(user).enrolledFactors).map((f) => f.name);
  // The marker goes on FIRST, so no moment exists with a factor and no
  // marker: a session from before this one (refused by the rules once the
  // marker exists) cannot read the data while the tab dies between the two
  // steps. If the marker cannot be written, nothing is enrolled. If the
  // enrollment then fails or is abandoned, the data stays locked until an
  // authenticator is added (the panel says so): closed, not open.
  await protectData(user);
  await multiFactor(user).enroll(
    TotpMultiFactorGenerator.assertionForEnrollment(secret, digits),
    cleanFactorName(name, names)
  );
  // Once more after: a removal in another tab may have taken the marker in
  // between. Best effort; the factor is on either way, and the next page
  // signed in with a code puts a missing marker back (app-sync-init.js).
  try { await protectData(user); } catch (_) { /* repaired on the next visit */ }
}

/**
 * Delete the marker with an ID token captured before the last factor was
 * removed. Removing the factor this session signed in with signs it out, so
 * the SDK has no session left to delete with; the captured token still has
 * the second-factor claim and the recent sign-in the delete rule asks for, and
 * Firestore checks a token's signature and expiry, not whether its session
 * was since revoked. The REST API, because it takes that token directly.
 */
async function deleteMarkerWithToken(uid, idToken) {
  const host = firebaseEmulatorsEnabled
    ? `http://127.0.0.1:${FIREBASE_EMULATOR_PORTS.firestore}`
    : 'https://firestore.googleapis.com';
  const url = `${host}/v1/projects/${app.options.projectId}/databases/(default)/documents/${SECURITY_COLLECTION}/${uid}`;
  const res = await fetch(url, { method: 'DELETE', headers: { Authorization: `Bearer ${idToken}` } });
  if (!res.ok) throw new Error(`marker delete refused (${res.status})`);
}

/**
 * Remove one authenticator. Needs a confirmIdentity() just before. When it is
 * the last one, the marker goes AFTER the factor, so an interruption between
 * the two leaves the data locked (marker, no factor), never open (factor, no
 * marker). `stillLocked` reports that case: the panel then says how to unlock
 * (add an authenticator, which opens the data again).
 * @returns {Promise<{signedOut: boolean, stillLocked: boolean}>}
 */
export async function removeFactor(user, factorUid) {
  const factors = describeFactors(multiFactor(user).enrolledFactors);
  const last = isLastFactor(factors, factorUid) && await isDataProtected(user.uid);
  const token = last ? await user.getIdToken() : null;
  let signedOut = false;
  try {
    await multiFactor(user).unenroll(factorUid);
  } catch (error) {
    // Firebase documents this: removing the factor the session was verified
    // with ends the session. The factor is gone; the user signs in again.
    if (!(error && error.code === 'auth/user-token-expired')) throw error;
    signedOut = true;
  }
  let stillLocked = false;
  if (last) {
    try { await deleteMarkerWithToken(user.uid, token); } catch (_) { stillLocked = true; }
  }
  return { signedOut: signedOut || !auth.currentUser, stillLocked };
}

/* --------------------------------------------------------------------------
   DOM helpers
   -------------------------------------------------------------------------- */

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of [].concat(children)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function button(label, onclick, variant = 'secondary', extra = {}) {
  return el('button', { type: 'button', class: `${ROOT_CLASS}__btn ${ROOT_CLASS}__btn--${variant}`, onclick, ...extra }, label);
}

/** The setup QR code as an SVG built node by node (no markup strings). */
export function qrSvg(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const quiet = 4;
  const size = count + quiet * 2;
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('class', `${ROOT_CLASS}__qr`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'QR code for your authenticator app');
  svg.setAttribute('shape-rendering', 'crispEdges');
  const bg = document.createElementNS(ns, 'rect');
  bg.setAttribute('width', String(size));
  bg.setAttribute('height', String(size));
  bg.setAttribute('fill', '#ffffff');
  svg.append(bg);
  let d = '';
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) d += `M${c + quiet} ${r + quiet}h1v1h-1z`;
    }
  }
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', d);
  path.setAttribute('fill', '#000000');
  svg.append(path);
  return svg;
}

function formatDate(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/* --------------------------------------------------------------------------
   The panel
   -------------------------------------------------------------------------- */

let open = null; // { root, state }

function close() {
  if (!open) return;
  open.state.secret = null; // the TOTP secret goes with the dialog
  document.removeEventListener('keydown', open.onKey);
  open.root.remove();
  open.release();
  // The link that opened the panel lived in the sign-out dialog, which is
  // gone by now: fall back to the account button that opened that dialog.
  const back = open.returnFocus && open.returnFocus.isConnected ? open.returnFocus : document.getElementById('auth-signout-btn');
  // preventScroll: giving focus back must not scroll the page away from where it was.
  if (back && typeof back.focus === 'function') back.focus({ preventScroll: true });
  open = null;
}

/**
 * Make the page behind the panel unreachable while it is open, the way the
 * site's other dialogs do (a body class with overflow hidden, see
 * firebase-auth.css), plus `inert` on everything else in <body> so neither a
 * pointer, a touch nor the keyboard reaches it. Returns the undo: only what
 * this call changed is put back, and the scroll position with it.
 */
function isolate(root) {
  const changed = [];
  for (const node of Array.from(document.body.children)) {
    if (node === root || node.hasAttribute('inert')) continue;
    node.setAttribute('inert', '');
    changed.push(node);
  }
  const x = window.scrollX;
  const y = window.scrollY;
  document.body.classList.add(`${ROOT_CLASS}-open`);
  return () => {
    for (const node of changed) node.removeAttribute('inert');
    document.body.classList.remove(`${ROOT_CLASS}-open`);
    if (window.scrollX !== x || window.scrollY !== y) window.scrollTo(x, y);
  };
}

/** Tab and Shift+Tab go round the panel's own controls and never leave it. */
function keepFocusInside(event) {
  const items = Array.from(open.root.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
    .filter((n) => !n.disabled && n.getClientRects().length > 0);
  const active = document.activeElement;
  const inside = open.root.contains(active);
  if (!items.length) { event.preventDefault(); return; }
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && (active === first || !inside)) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && (active === last || !inside)) { event.preventDefault(); first.focus(); }
}

function setStatus(text, kind = 'info') {
  if (!open) return;
  const node = open.root.querySelector(`.${ROOT_CLASS}__status`);
  node.textContent = text || '';
  node.className = `${ROOT_CLASS}__status${text ? ` ${ROOT_CLASS}__status--visible ${ROOT_CLASS}__status--${kind}` : ''}`;
  // The message sits below the panel's content: bring it into view when the
  // content is long enough to scroll.
  if (text && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest' });
}

async function busy(fn) {
  if (!open || open.state.busy) return;
  open.state.busy = true;
  open.root.querySelectorAll('button, input, select').forEach((n) => { n.disabled = true; });
  try {
    await fn();
  } finally {
    if (open) {
      open.state.busy = false;
      open.root.querySelectorAll('button, input, select').forEach((n) => { n.disabled = false; });
    }
  }
}

function currentUser() {
  const user = auth.currentUser;
  return user && !user.isAnonymous ? user : null;
}

async function loadState() {
  const user = currentUser();
  if (!user) return null;
  // Factors and email verification as the server has them now: another device
  // may have added or removed an authenticator since this page loaded.
  try { await user.reload(); } catch (_) { /* offline: show what this page knows */ }
  const { claims } = await user.getIdTokenResult();
  let isProtected = null;
  try {
    isProtected = await isDataProtected(user.uid);
  } catch (_) {
    isProtected = null; // offline or refused: shown as unknown, not as off
  }
  return {
    email: user.email || '',
    emailVerified: !!user.emailVerified,
    factors: describeFactors(multiFactor(user).enrolledFactors),
    sessionHasSecondFactor: tokenHasSecondFactor(claims),
    isProtected
  };
}

function section(title, children) {
  return el('section', { class: `${ROOT_CLASS}__section` }, [
    el('h3', { class: `${ROOT_CLASS}__heading`, text: title }),
    ...children
  ]);
}

function field(id, label, input) {
  return el('div', { class: `${ROOT_CLASS}__field` }, [el('label', { for: id, text: label }), input]);
}

function codeInput(id) {
  return el('input', {
    id, type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code',
    maxlength: '9', placeholder: '123456', class: `${ROOT_CLASS}__input`
  });
}

function renderOverview() {
  const s = open.state.account;
  const body = open.root.querySelector(`.${ROOT_CLASS}__body`);
  body.replaceChildren();
  open.state.secret = null;

  const on = s.factors.length > 0;
  body.append(
    el('p', { class: `${ROOT_CLASS}__lead` },
      'Two-step verification asks for a 6-digit code from an authenticator app each time you sign in. ' +
      'This browser then stays signed in, also after you close it, so reloading, moving between apps or reopening the browser never asks again. ' +
      'Signing out ends the session: the next sign-in asks for a code again.'),
    el('p', { class: `${ROOT_CLASS}__state` }, [
      el('strong', { text: 'Status: ' }),
      on ? `On, ${s.factors.length} authenticator${s.factors.length === 1 ? '' : 's'}` : 'Off'
    ])
  );

  if (on && s.isProtected === false && s.sessionHasSecondFactor) {
    body.append(el('div', { class: `${ROOT_CLASS}__warning`, role: 'note' }, [
      el('p', { text: 'Your synced data is not yet locked to two-step verification, so a device that was signed in before you turned it on can still reach it.' }),
      button('Protect my synced data', () => busy(async () => {
        try {
          await protectData(currentUser());
          await refresh('Your synced data now needs two-step verification.', 'success');
        } catch (error) {
          setStatus('Could not turn this on. Check your connection and try again.', 'error');
        }
      }), 'primary')
    ]));
  }

  if (!on && s.isProtected === true) {
    body.append(el('div', { class: `${ROOT_CLASS}__warning`, role: 'note' }, [
      el('p', { text: 'Your synced data needs two-step verification, but this account has no authenticator, so the data stays locked. ' +
        'This happens when setting up or removing an authenticator did not finish, or after an account recovery. Add an authenticator below to open it again.' })
    ]));
  }

  if (!s.emailVerified) {
    body.append(section('Verify your email first', [
      el('p', { text: `Two-step verification needs a verified email address. We will send a link to ${s.email}.` }),
      el('div', { class: `${ROOT_CLASS}__row` }, [
        button('Send verification email', () => busy(async () => {
          try {
            await sendEmailVerification(currentUser());
            setStatus('Sent. Open the link in the email, then come back and press "I have verified it".', 'success');
          } catch (error) {
            setStatus(mfaErrorMessage(error), 'error');
          }
        }), 'primary'),
        button('I have verified it', () => busy(async () => {
          try {
            const user = currentUser();
            await user.reload();
            await user.getIdToken(true);
            await refresh(user.emailVerified ? 'Email verified.' : 'Not verified yet. Open the link in the email first.',
              user.emailVerified ? 'success' : 'info');
          } catch (error) {
            setStatus(mfaErrorMessage(error), 'error');
          }
        }))
      ])
    ]));
  }

  if (on) {
    const list = el('ul', { class: `${ROOT_CLASS}__factors` });
    for (const f of s.factors) {
      const added = formatDate(f.enrolledAt);
      list.append(el('li', { class: `${ROOT_CLASS}__factor` }, [
        el('span', { class: `${ROOT_CLASS}__factor-name` }, [
          el('strong', { text: f.name }),
          added ? el('span', { class: `${ROOT_CLASS}__muted`, text: ` added ${added}` }) : null
        ]),
        button('Remove', () => confirmThen(`Remove "${f.name}"`, async (user) => {
          const last = isLastFactor(s.factors, f.uid);
          const { signedOut, stillLocked } = await removeFactor(user, f.uid);
          const offMessage = stillLocked
            ? 'Two-step verification is off, but your synced data could not be unlocked and stays locked. Sign in with your password and add an authenticator to open it again.'
            : 'Two-step verification is off.';
          if (signedOut) {
            close();
            window.dispatchEvent(new CustomEvent('shevato:security-signed-out', {
              detail: { message: last
                ? (stillLocked ? offMessage : 'Two-step verification is off. Sign in again with your password.')
                : `"${f.name}" was removed. Sign in again with one of your other authenticators.` }
            }));
            return;
          }
          await refresh(last ? offMessage : `"${f.name}" was removed.`, last && stillLocked ? 'error' : 'success');
        }), 'danger')
      ]));
    }
    body.append(section('Your authenticators', [list]));
  }

  if (s.emailVerified && s.factors.length < MAX_FACTORS) {
    body.append(el('div', { class: `${ROOT_CLASS}__row` }, [
      button('Set up an authenticator app',
        () => confirmThen('Turn on two-step verification', async (user) => {
          const secret = await startEnrollment(user);
          renderEnrollment(secret);
        }), 'primary')
    ]));
  }

  body.append(section('If you lose your phone', [
    el('p', { text: 'An account has one authenticator, and a backup device holds that SAME authenticator, not a second one: ' +
      'when you set it up, scan the QR code on your phone and on a second device (another phone, a tablet or a password manager that shows codes). ' +
      'Both then show the same codes, and either one signs you in. Removing the authenticator here removes it for every device.' }),
    on ? el('p', { text: 'To put your existing authenticator on another device, use your authenticator app\u2019s own transfer, export or sync feature if it has one ' +
      '(for example Google Authenticator\u2019s "Transfer accounts", or an app that syncs, such as 1Password, Authy or Microsoft Authenticator with backup). ' +
      'Nothing changes here, and Shevato keeps no copy of the setup code, so it cannot show it again. ' +
      'Only if your app cannot transfer it: remove the authenticator and set it up again, scanning the new QR code on every device you want to use.' }) : null,
    el('p', { text: 'Losing every device that has it means asking us through the contact page to switch two-step verification off, which we do only once we are sure the account is yours.' }),
    el('p', { text: 'Resetting your password by email does not switch two-step verification off: you still need a code to sign in.' })
  ]));

  body.append(section('Sign out other devices', [
    el('p', { text: 'Changing your password signs out every other device and browser within an hour. This one stays signed in.' }),
    el('div', { class: `${ROOT_CLASS}__row` }, [
      button('Change password', () => confirmThen('Change your password', async () => renderPasswordChange()))
    ])
  ]));
}

/**
 * Ask for the password (and the code, when the account has a factor), then
 * run `action` with the freshly confirmed user.
 */
function confirmThen(title, action) {
  const body = open.root.querySelector(`.${ROOT_CLASS}__body`);
  body.replaceChildren();
  setStatus('');
  const pw = el('input', { id: 'security-password', type: 'password', autocomplete: 'current-password', class: `${ROOT_CLASS}__input` });
  const code = codeInput('security-code');
  const factorSelect = el('select', { id: 'security-factor', class: `${ROOT_CLASS}__input` });
  const codeField = field('security-code', 'Code from your authenticator app', code);
  const factorField = field('security-factor', 'Authenticator', factorSelect);
  codeField.hidden = true;
  factorField.hidden = true;
  let needsCode = false;
  // The challenge from the password, kept for the code; a new password starts over.
  const flow = createSecondFactorFlow(SDK);
  pw.addEventListener('input', () => flow.cancel());

  const submit = () => busy(async () => {
    const user = currentUser();
    if (!user) { close(); return; }
    if (!pw.value) { setStatus('Enter your password.', 'error'); return; }
    try {
      await confirmIdentity(user, pw.value, needsCode ? { code: code.value, factorUid: factorSelect.value || undefined } : {}, flow);
    } catch (error) {
      if (error && error.code === SECOND_FACTOR_REQUIRED) {
        needsCode = true;
        factorSelect.replaceChildren(...error.factors.map((f) => el('option', { value: f.uid, text: f.name })));
        factorField.hidden = error.factors.length < 2;
        codeField.hidden = false;
        setStatus(error.message, 'info');
        setTimeout(() => code.focus(), 0);
        return;
      }
      // A refused code is cleared, with the reason; the challenge stays.
      if (error && (error.code === 'auth/invalid-verification-code' || error.code === 'auth/missing-verification-code')) {
        code.value = '';
        setTimeout(() => code.focus(), 0);
      }
      setStatus(mfaErrorMessage(error), 'error');
      return;
    }
    pw.value = '';
    code.value = '';
    setStatus('');
    try {
      await action(currentUser() || user);
    } catch (error) {
      // Back to the overview WITH the reason: refresh() sets the status after
      // drawing, so the message stays (it used to be wiped by the redraw).
      if (!MFA_ERROR_MESSAGES[error && error.code]) console.warn('Security step failed:', error && error.code ? error.code : 'error');
      if (open) await refresh(mfaErrorMessage(error), 'error').catch(() => setStatus(mfaErrorMessage(error), 'error'));
    }
  });

  const form = el('form', { class: `${ROOT_CLASS}__form`, novalidate: true, onsubmit: (e) => { e.preventDefault(); submit(); } }, [
    el('h3', { class: `${ROOT_CLASS}__heading`, text: title }),
    el('p', { text: 'For your security, confirm it is you.' }),
    field('security-password', 'Your password', pw),
    factorField,
    codeField,
    el('div', { class: `${ROOT_CLASS}__row` }, [
      el('button', { type: 'submit', class: `${ROOT_CLASS}__btn ${ROOT_CLASS}__btn--primary` }, 'Continue'),
      button('Back', () => renderOverview())
    ])
  ]);
  body.append(form);
  setTimeout(() => pw.focus(), 0);
}

function renderEnrollment(secret) {
  open.state.secret = secret;
  const body = open.root.querySelector(`.${ROOT_CLASS}__body`);
  body.replaceChildren();
  const user = currentUser();
  const uri = secret.generateQrCodeUrl(user.email, TOTP_ISSUER);
  const code = codeInput('security-enroll-code');
  const names = describeFactors(multiFactor(user).enrolledFactors).map((f) => f.name);
  const name = el('input', { id: 'security-enroll-name', type: 'text', maxlength: '40', autocomplete: 'off',
    class: `${ROOT_CLASS}__input`, placeholder: cleanFactorName('', names) });

  const submit = () => busy(async () => {
    try {
      await finishEnrollment(currentUser(), open.state.secret, code.value, name.value);
    } catch (error) {
      if (error && error.code && error.code.startsWith('auth/')) {
        setStatus(mfaErrorMessage(error), 'error');
        return;
      }
      // The marker goes first, so this is that write failing: nothing was enrolled.
      setStatus('Could not turn two-step verification on. Check your connection and try again.', 'error');
      return;
    }
    await refresh('Two-step verification is on. You will need a code the next time you sign in on a new device.', 'success');
  });

  body.append(el('form', { class: `${ROOT_CLASS}__form`, novalidate: true, onsubmit: (e) => { e.preventDefault(); submit(); } }, [
    el('h3', { class: `${ROOT_CLASS}__heading`, text: 'Set up your authenticator app' }),
    el('ol', { class: `${ROOT_CLASS}__steps` }, [
      el('li', { text: 'Open an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password, Authy or similar) and add an account.' }),
      el('li', { text: 'Scan this QR code. On the same phone, or if scanning does not work, type the setup key instead.' }),
      el('li', { text: 'Scan it on a second device too (another phone, a tablet or a password manager): that backup holds the same authenticator, so losing one device does not lock you out. This QR code is shown only now; Shevato keeps no copy of it.' }),
      el('li', { text: 'Enter the 6-digit code the app shows.' })
    ]),
    el('div', { class: `${ROOT_CLASS}__qr-wrap` }, [qrSvg(uri)]),
    el('p', { class: `${ROOT_CLASS}__key-label`, text: 'Setup key (time-based)' }),
    el('p', { class: `${ROOT_CLASS}__key`, text: formatSetupKey(secret.secretKey) }),
    field('security-enroll-code', '6-digit code', code),
    field('security-enroll-name', 'Name for this authenticator (optional)', name),
    el('div', { class: `${ROOT_CLASS}__row` }, [
      el('button', { type: 'submit', class: `${ROOT_CLASS}__btn ${ROOT_CLASS}__btn--primary` }, 'Turn on'),
      button('Cancel', () => renderOverview())
    ])
  ]));
  setStatus('');
  setTimeout(() => code.focus(), 0);
}

function renderPasswordChange() {
  const body = open.root.querySelector(`.${ROOT_CLASS}__body`);
  body.replaceChildren();
  const pw = el('input', { id: 'security-new-password', type: 'password', autocomplete: 'new-password', minlength: '6', class: `${ROOT_CLASS}__input` });
  const submit = () => busy(async () => {
    if (pw.value.length < 6) { setStatus('Choose a password of at least 6 characters.', 'error'); return; }
    try {
      await updatePassword(currentUser(), pw.value);
    } catch (error) {
      setStatus(mfaErrorMessage(error), 'error');
      return;
    }
    pw.value = '';
    await refresh('Password changed. Other devices are signed out within an hour.', 'success');
  });
  body.append(el('form', { class: `${ROOT_CLASS}__form`, novalidate: true, onsubmit: (e) => { e.preventDefault(); submit(); } }, [
    el('h3', { class: `${ROOT_CLASS}__heading`, text: 'Choose a new password' }),
    field('security-new-password', 'New password (at least 6 characters)', pw),
    el('div', { class: `${ROOT_CLASS}__row` }, [
      el('button', { type: 'submit', class: `${ROOT_CLASS}__btn ${ROOT_CLASS}__btn--primary` }, 'Change password'),
      button('Cancel', () => renderOverview())
    ])
  ]));
  setTimeout(() => pw.focus(), 0);
}

async function refresh(message, kind) {
  if (!open) return;
  const account = await loadState();
  if (!account) { close(); return; }
  open.state.account = account;
  renderOverview();
  setStatus(message || '', kind);
}

/** Open the panel for the signed-in account. */
export async function openSecurityPanel() {
  if (open) return;
  if (!currentUser()) return;
  const returnFocus = document.activeElement;
  const root = el('div', { class: ROOT_CLASS, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'security-modal-title' }, [
    el('div', { class: `${ROOT_CLASS}__content` }, [
      el('div', { class: `${ROOT_CLASS}__header` }, [
        el('h2', { id: 'security-modal-title', class: `${ROOT_CLASS}__title`, text: 'Security' }),
        el('button', { type: 'button', class: `${ROOT_CLASS}__close`, 'aria-label': 'Close security settings', onclick: close }, '×')
      ]),
      el('div', { class: `${ROOT_CLASS}__body` }, [el('p', { text: 'Loading...' })]),
      el('div', { class: `${ROOT_CLASS}__status`, role: 'status', 'aria-live': 'polite' })
    ])
  ]);
  root.addEventListener('click', (event) => { if (event.target === root && !open?.state.busy) close(); });
  const onKey = (event) => {
    if (!open) return;
    if (event.key === 'Escape' && !open.state.busy) close();
    else if (event.key === 'Tab') keepFocusInside(event);
  };
  document.addEventListener('keydown', onKey);
  document.body.append(root);
  const release = isolate(root);
  open = { root, onKey, release, returnFocus, state: { busy: false, account: null, secret: null } };
  try {
    await refresh();
  } catch (error) {
    console.warn('Could not load security settings:', error && error.code ? error.code : 'error');
    setStatus('Could not load your security settings. Check your connection and try again.', 'error');
  }
  root.querySelector(`.${ROOT_CLASS}__close`)?.focus();
}

// Signing out (here or in another tab) closes the panel and forgets the secret.
auth.onAuthStateChanged((user) => { if (!user || user.isAnonymous) close(); });
