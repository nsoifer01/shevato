// Sync regression suite: the REAL site, the REAL sync engine and the REAL
// Firebase SDK in headless Chrome, against the local Auth and Firestore
// emulators. Never production.
//
//   npm run test:sync:emulator        (CI: the rules-shard job, SYNC_EMULATOR_REQUIRE=1)
//
// WHY IT EXISTS (PR #697). The engine used to write with a blind
// setDoc(merge: true). An edit made offline sat in the Firebase SDK's own
// queue and was replayed on reconnect over whatever another device had saved
// meanwhile, and the other devices took the replayed value as the newest
// state: an import of 147 items on one device could be silently undone by a
// second device that merely came back online. 7,900 unit tests could not see
// it, because the stub they run against has no offline queue. This suite
// reproduces it with the real SDK, and pins the fix: every commit is a
// transaction that reads the server first (storage-sync-robust.js
// flushToFirestore), and firestore.rules refuses a write that does not
// advance meta.writeRev by exactly one, which is what stops a copy of the
// app from BEFORE the change (fixtures/storage-sync-robust-before-pr697.js.gz,
// origin/master ccf3c16d) once that ruleset is deployed.
//
// ISOLATION, fail closed. Nothing here can reach production:
//   1. Every page is opened through cdp.mjs newPage(), which answers the CDN
//      from the committed mirror and REFUSES every other non-loopback request,
//      so identitytoolkit, securetoken and firestore.googleapis.com are
//      unreachable whatever the page decides.
//   2. Before any sign-in, the page must report the destination it actually
//      chose: window.__shevatoFirebaseEmulators === true (firebase-config.js)
//      and its "EMULATOR MODE" console line. Anything else stops the run.
//   3. At the end, any refused request to a Google/Firebase host fails the
//      run: a page that tried production is a defect even though it failed.
//   4. The emulator is checked to be the one this run configured (a blind
//      write under the repo's rules must be refused) before a page loads.
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { newPage, closePage, goto, evaluate, evalAsync, waitForExpr, setOffline, sleep, pressKey, setViewport } from '../browser/cdp.mjs';
import { startEmulator, loadRules } from '../../apps/arena/tests-rules/emulator-harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const REQUIRE = process.env.SYNC_EMULATOR_REQUIRE === '1';
const PROJECT = 'shevato-site';           // firebase-config.js projectId: the namespace the pages use in the emulator
const AUTH_ADMIN = `http://127.0.0.1:9099/emulator/v1/projects/${PROJECT}/accounts`;
const FS_ADMIN = `http://127.0.0.1:8085/emulator/v1/projects/${PROJECT}/databases/(default)/documents`;
const FS_DOCS = `http://127.0.0.1:8085/v1/projects/${PROJECT}/databases/(default)/documents`;
const PORT_NEW = Number(process.env.SYNC_EMULATOR_PORT || 8193);   // devices A (127.0.0.1) and B (localhost)
const PORT_LEGACY = PORT_NEW + 1;                                   // device C: the engine from before PR #697
const PORT_FRESH = PORT_NEW + 2;                                    // device D: a fresh sign-in, i.e. what the server holds
const CDP = Number(process.env.SYNC_EMULATOR_CDP || 9351);

const RULES_NEW = readFileSync(path.join(REPO, 'firestore.rules'), 'utf8');
const RULES_BEFORE = readFileSync(path.join(HERE, 'fixtures', 'firestore-rules-before-pr697.rules'), 'utf8');
const ENGINE_BEFORE = gunzipSync(readFileSync(path.join(HERE, 'fixtures', 'storage-sync-robust-before-pr697.js.gz')));
// SYNC_EMULATOR_ENGINE=before serves the old engine to EVERY device: the
// suite run against the previous implementation, to show it fails there.
const ALL_OLD = process.env.SYNC_EMULATOR_ENGINE === 'before';

const LS_KEY = 'trip-planner:v1';
const FIX = path.join(REPO, 'apps', 'trip-planner', 'tests', 'fixtures');
const TRIP = JSON.parse(readFileSync(path.join(FIX, 'japan-thailand-2027.json'), 'utf8')).trip;
const KYOTO = readFileSync(path.join(FIX, 'acceptance', 'kyoto-2027-01-14-15.json'), 'utf8');        // 19 items
const FORTY = readFileSync(path.join(FIX, 'acceptance', 'japan-thailand-40-days.json'), 'utf8');     // 147 items
const BASE_COUNT = TRIP.items.length;
const SEED_DB = JSON.stringify({ version: 1, activeTripId: TRIP.id, trips: [TRIP] });
// Firebase's production endpoints. Fonts and the SDK's CDN are not on it: a refused
// font while a device is offline is not a production request.
const PROD_HOSTS = /identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com|firestore\.googleapis\.com|firebaseinstallations\.googleapis\.com|firebaseapp\.com|firebaseio\.com/i;

const results = [];
let failed = 0;
function check(name, pass, detail = '') {
  results.push({ name, pass: !!pass });
  if (!pass) failed++;
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail !== '' ? `  [${String(detail).slice(0, 400)}]` : ''}`);
}
class IsolationError extends Error {}

/* ------------------------------ infrastructure ------------------------------ */

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
// Set by a scenario to deploy the new engine on the legacy origin: the old
// copy's page then reloads onto it with its storage exactly as the old engine
// left it. closeAll() puts the old engine back for the next scenario.
let legacyUpgraded = false;
function serve(port, { oldEngine }) {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const headers = { 'Cache-Control': 'no-store' };
    if (oldEngine && !(port === PORT_LEGACY && legacyUpgraded) && p === '/sync-system/storage-sync-robust.js') {
      res.writeHead(200, { ...headers, 'Content-Type': 'text/javascript' });
      return res.end(ENGINE_BEFORE);
    }
    let file = path.join(REPO, p);
    if (!file.startsWith(REPO)) { res.writeHead(403); return res.end(); }
    try { if (existsSync(file) && readdirSync(file)) file = path.join(file, 'index.html'); } catch { /* a file, not a directory */ }
    if (!existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { ...headers, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  return new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => resolve(server)); });
}
const portFree = (port) => new Promise((resolve) => {
  const s = net.createServer(); s.once('error', () => resolve(false)); s.once('listening', () => s.close(() => resolve(true))); s.listen(port, '127.0.0.1');
});
async function until(fn, ms = 30000, every = 600) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch { /* page mid-reload */ } await sleep(every, 'poll'); }
  return false;
}

function emulatorToken(uid) {
  const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  return `${b64u({ alg: 'none', typ: 'JWT' })}.${b64u({ iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, iat: now, exp: now + 3600, auth_time: now, sub: uid, user_id: uid, firebase: { sign_in_provider: 'password', identities: {} } })}.`;
}
async function resetEmulator(rules) {
  const a = await fetch(FS_ADMIN, { method: 'DELETE' });
  const b = await fetch(AUTH_ADMIN, { method: 'DELETE' });
  if (!a.ok || !b.ok) throw new IsolationError(`could not reset the emulators (${a.status}/${b.status})`);
  await loadRules(rules, PROJECT);
}
// The emulator answering is the one this run configured: under the repo's
// rules a blind write (no writeRev) must be refused.
async function assertEmulatorIsOurs() {
  await resetEmulator(RULES_NEW);
  const res = await fetch(`${FS_DOCS}/users/probe/apps?documentId=probeNs`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${emulatorToken('probe')}` },
    body: JSON.stringify({ fields: { meta: { mapValue: { fields: { lastUpdated: { integerValue: '1' } } } } } }),
  });
  if (res.status !== 403) throw new IsolationError(`the Firestore emulator on 8085 did not apply this run's rules (blind write answered ${res.status})`);
}

/* --------------------------------- devices --------------------------------- */

const pages = [];
async function clearOrigin(origin) {
  const s = await newPage(CDP);
  await s.send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' });
  await closePage(CDP, s);
}
async function device(label, origin, { emulator = true } = {}) {
  const s = await newPage(CDP);
  s.label = label;
  s.consoleLines = [];
  s.on((m, p) => { if (m === 'Runtime.consoleAPICalled') s.consoleLines.push(`${p.type}: ` + (p.args || []).map((a) => (a.value !== undefined ? a.value : a.description)).join(' ')); });
  await s.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try { ${emulator ? "localStorage.setItem('shevato:firebase-emulators','1');" : ''} localStorage.setItem('trip-planner:assist:tier','copy'); } catch (e) {}`,
  });
  if (process.env.SYNC_EMULATOR_DEBUG) {
    await s.send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const orig = Storage.prototype.setItem; const log = JSON.parse(sessionStorage.getItem('__lsLog') || '[]');
      Storage.prototype.setItem = function (k, v) { if (k === ${JSON.stringify(LS_KEY)} && this === localStorage) { let n = -1; try { n = JSON.parse(v).trips.reduce((a, t) => a + t.items.length, 0); } catch (e) {} log.push([new Date().toISOString().slice(11, 23), n, (new Error().stack || '').split('\\n').slice(2, 7).map((l) => l.trim().replace(/https?:\\/\\/[^/]+/, '')).join(' < ')]); try { sessionStorage.setItem('__lsLog', JSON.stringify(log)); } catch (e) {} } return orig.apply(this, arguments); }; })();` });
  }
  await goto(s, `${origin}/apps/trip-planner/?r=${Date.now()}`, { settle: 1200 });
  await waitForExpr(s, '!!window.firebaseAuth && !!window.__TP_BUILD', { timeout: 20000 });
  pages.push(s);
  return s;
}
// Fail closed: the destination the page CHOSE, read before any credential is sent.
async function assertIsolated(s) {
  const marker = await evaluate(s, 'window.__shevatoFirebaseEmulators === true');
  const line = s.consoleLines.some((l) => /EMULATOR MODE/.test(l));
  if (marker !== true || !line) throw new IsolationError(`${s.label} is not connected to the emulators (marker ${marker}, console ${line}); refusing to sign in`);
}
// After the first sync of a sign-in the site reloads the page once
// (sync-modal-integration.js, "Sync Complete! Refreshing page..."). A device
// taken offline before that reload comes back with no SDK at all, so a
// sign-in is done only when the reloaded page has its engine running.
async function signIn(s, email, create) {
  await assertIsolated(s);
  await evaluate(s, '(window.__beforeSignIn = 1, 1)');
  const ok = await evalAsync(s, `(async () => { await window.firebaseAuth.ready(); try { return !!(await window.firebaseAuth.${create ? 'signUp' : 'signIn'}(${JSON.stringify(email)}, 'emulator-only-pass-1')); } catch (e) { return 'error: ' + (e && e.message); } })()`);
  if (ok !== true) throw new Error(`${s.label}: sign-in failed: ${ok}`);
  await until(async () => (await evaluate(s, 'window.__beforeSignIn')) === undefined, 10000, 300);
  await waitForExpr(s, '!!window.firebaseAuth && !!window.__TP_BUILD && !!window._debugSync && window.firebaseAuth.isSignedIn()', { timeout: 20000 });
  await assertIsolated(s);
}
const db = (s) => evaluate(s, `(() => { const d = JSON.parse(localStorage.getItem(${JSON.stringify(LS_KEY)}) || 'null'); if (d && window.TripLogic) window.TripLogic.unpackDetailsFromStorage(d); return d; })()`);
const titles = async (s) => { const d = await db(s); const t = d && d.trips.find((x) => x.id === TRIP.id); return t ? t.items.map((i) => i.title) : []; };
const count = async (s) => (await titles(s)).length;
const has = async (s, title) => (await titles(s)).includes(title);
const idle = (s) => evaluate(s, `(() => { const g = window.gymGetGlobalSyncStatus && window.gymGetGlobalSyncStatus(); return !!g && g.activeNamespaces > 0 && g.totalQueueSize === 0; })()`);
const copies = (s) => evaluate(s, `Object.keys(localStorage).filter((k) => k.startsWith('shevato:sync-conflict:') && k !== 'shevato:sync-conflicts').map((k) => localStorage.getItem(k))`);

// An import through the real paste box and the real Add button.
async function pasteImport(s, text) {
  await evaluate(s, `(() => { if (!document.querySelector('#assistPasteBox')) document.querySelector('#assistBtn').click(); return 1; })()`);
  await waitForExpr(s, `!!document.querySelector('#assistPasteBox')`, { timeout: 8000 });
  await evaluate(s, `(() => { const b = document.querySelector('#assistPasteBox'); b.value = ${JSON.stringify(text)}; b.dispatchEvent(new Event('input', { bubbles: true })); return 1; })()`);
  await sleep(500, 'preview');
  await evaluate(s, `(document.querySelector('#assistPasteParse').click(), 1)`);
  await sleep(500, 'import');
}
const note = (title) => JSON.stringify([{ type: 'note', title, startDate: '2027-01-14' }]);

// A account with the seeded trip on A, and B signed in to it with the trip received.
async function pair(tag, { legacyB = false, freshB = false } = {}) {
  const email = `sync-${tag}-${Date.now()}@emulator.test`;
  // The trip is written INTO A's live session, the way a person's edit
  // arrives: A signs up first, then the value is set through the engine's own
  // storage hook while the app's in-memory copy (its empty boot trip) is kept
  // from writing over it, and A reloads to read it back. Two earlier
  // approaches were wrong: writing under the running app raced the app's own
  // save of its boot trip, and writing from a blank page left a value with no
  // provenance, which the first-sign-in rules may treat as an app default.
  const A = await device('A', `http://127.0.0.1:${PORT_NEW}`);
  const leftover = await evaluate(A, `Object.keys(localStorage).filter((k) => /^shevato:sync-(revs|base|parked):/.test(k))`);
  if (!Array.isArray(leftover) || leftover.length) throw new Error(`A starts with another scenario's sync state: ${JSON.stringify(leftover)}`);
  await signIn(A, email, true);
  if (!(await until(() => idle(A)))) throw new Error('A never finished its first upload');
  const seeded = await evaluate(A, `(() => {
    const through = localStorage.setItem;
    localStorage.setItem = function (k, v) { if (k === ${JSON.stringify(LS_KEY)} && !window.__seeding) return; return through.apply(this, arguments); };
    window.__seeding = true;
    localStorage.setItem(${JSON.stringify(LS_KEY)}, ${JSON.stringify(SEED_DB)});
    window.__seeding = false;
    return localStorage.getItem(${JSON.stringify(LS_KEY)}).length;
  })()`);
  // evaluate() hands an exception back as a value: check it, never assume.
  if (seeded !== SEED_DB.length) throw new Error(`seeding A failed: ${JSON.stringify(seeded)}`);
  if (!(await until(() => idle(A)))) throw new Error('A never uploaded the seeded trip');
  await goto(A, `http://127.0.0.1:${PORT_NEW}/apps/trip-planner/?r=${Date.now()}`, { settle: 1200 });
  await waitForExpr(A, '!!window.firebaseAuth && !!window.__TP_BUILD && !!window._debugSync && window.firebaseAuth.isSignedIn()', { timeout: 20000 });
  await assertIsolated(A);
  if (!(await until(async () => (await count(A)) === BASE_COUNT && (await idle(A)), 20000))) {
    throw new Error(`A did not keep the seeded trip: ${JSON.stringify(((await db(A)) || { trips: [] }).trips.map((t) => [t.id, t.items.length]))}`);
  }
  const B = await device(legacyB ? 'C (before PR #697)' : 'B', legacyB ? `http://127.0.0.1:${PORT_LEGACY}` : freshB ? `http://127.0.0.1:${PORT_FRESH}` : `http://localhost:${PORT_NEW}`);
  await signIn(B, email, false);
  if (!(await until(async () => (await count(B)) === BASE_COUNT && (await idle(B))))) {
    const why = await evaluate(B, `JSON.stringify({ count: (JSON.parse(localStorage.getItem(${JSON.stringify(LS_KEY)}) || '{}').trips || []).map((t) => [t.id, (t.items || []).length]), g: window._debugSync && window._debugSync.status(), signedIn: window.firebaseAuth && window.firebaseAuth.isSignedIn(), modal: !!document.querySelector('.sync-loading-modal:not([hidden]), #syncLoadingModal') })`).catch((e) => e.message);
    const keys = await evaluate(B, `JSON.stringify(Object.keys(localStorage).sort().map((k) => [k, String(localStorage.getItem(k)).slice(0, 160)]))`).catch((e) => e.message);
    throw new Error(`${B.label} never received the trip: ${why}\nA holds ${JSON.stringify(((await db(A)) || { trips: [] }).trips.map((t) => [t.id, t.items.length]))} (seeded ${TRIP.id})\nB storage ${keys}\n${B.consoleLines.slice(-25).join('\n')}`);
  }
  return { A, B, email };
}
// What the server holds: a device that has never been signed in, signing in.
async function serverView(email) {
  const D = await device('D (fresh)', `http://127.0.0.1:${PORT_FRESH}`);
  await signIn(D, email, false);
  await until(async () => (await count(D)) > 0 && (await idle(D)), 30000);
  await sleep(1500, 'settle');
  return D;
}
async function closeAll() {
  while (pages.length) { const s = pages.pop(); try { await closePage(CDP, s); } catch { /* already gone */ } }
  // A closing page's last storage writes (the engine persists its revision
  // record on pagehide) can commit after an immediate clear, and the next
  // scenario then starts with another account's record: the engine rightly
  // parks local data it attributes to that account. Let them land first.
  await sleep(1500, 'pages closed');
  legacyUpgraded = false;
  for (const o of [`http://127.0.0.1:${PORT_NEW}`, `http://localhost:${PORT_NEW}`, `http://127.0.0.1:${PORT_LEGACY}`, `http://127.0.0.1:${PORT_FRESH}`]) await clearOrigin(o);
}

/* -------------------------------- scenarios -------------------------------- */

const scenarios = [];
const scenario = (name, rules, fn) => scenarios.push({ name, rules, fn });

scenario('isolation: a page that is not in emulator mode is refused before any sign-in', RULES_NEW, async () => {
  const P = await device('misconfigured', `http://127.0.0.1:${PORT_NEW}`, { emulator: false });
  let refused = null;
  try { await signIn(P, 'never@emulator.test', true); } catch (e) { refused = e; }
  check('the harness refuses to sign in on a page pointed at production', refused instanceof IsolationError, refused && refused.message);
  check('the page itself reports that it is NOT on the emulators', (await evaluate(P, 'window.__shevatoFirebaseEmulators')) === false);
  // Pointed at production on purpose, so the end-of-scenario "no production
  // request" check does not apply to it: newPage() refused whatever it sent.
  P.allowedProdAttempts = true;
});

scenario('THE DEFECT: a stale device reconnecting does not undo a 147-item import made meanwhile', RULES_NEW, async () => {
  const { A, B, email } = await pair('forty');
  await setOffline(B, true);
  await sleep(1200, 'offline');
  await pasteImport(B, note('Offline note from B'));
  check('B made its edit offline', await has(B, 'Offline note from B'));
  await pasteImport(A, FORTY);
  check('A imported all 147 items of the 40-day agenda', await until(async () => (await count(A)) === BASE_COUNT + 147, 15000), await count(A));
  check('A uploaded them', await until(() => idle(A)));
  await setOffline(B, false);
  let dipped = false;
  const watched = await until(async () => {
    if ((await count(A)) < BASE_COUNT + 147) dipped = true;
    return (await count(B)) === BASE_COUNT + 147 && (await idle(B));
  }, 40000);
  check('B came back and took the 147-item import', watched, await count(B));
  await sleep(4000, 'any late write-back');
  check('A never lost the import, at any point while B reconnected', !dipped && (await count(A)) === BASE_COUNT + 147, await count(A));
  const D = await serverView(email);
  check('the server holds the 147-item import (a fresh sign-in receives it)', (await count(D)) === BASE_COUNT + 147, await count(D));
  const saved = await copies(B);
  check('B\'s offline edit is not silently dropped: it is in a recovery copy on B', saved.some((c) => c.includes('Offline note from B')), saved.length);
  check('B is told, with a way to get it back', await evaluate(B, `(() => { const b = document.querySelector('.sync-banner[data-state="conflict"]'); const a = b && b.querySelector('.sync-banner__action'); return !!b && !b.hidden && !!a && a.textContent === 'Download the saved copy'; })()`));
  // The file the button hands over, captured as the page creates it: its
  // name and its bytes. Whether the browser then writes it to disk is the
  // browser's own behaviour (headless Chrome here raises no download at all).
  await evaluate(B, `(() => { window.__saved = []; const mk = URL.createObjectURL; URL.createObjectURL = function (b) { const u = mk.apply(URL, arguments); window.__saved.push({ url: u, blob: b }); return u; };
    const c = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { const hit = window.__saved.find((x) => x.url === this.href); if (hit) hit.name = this.download; return c.apply(this, arguments); }; return 1; })()`);
  await evaluate(B, `(document.querySelector('.sync-banner__action').click(), 1)`);
  const file = await evalAsync(B, `(async () => { const s = window.__saved.find((x) => x.name); return s ? { name: s.name, text: await s.blob.text() } : null; })()`);
  let body = null;
  try { body = file && JSON.parse(file.text); } catch { /* not JSON */ }
  check('Download the saved copy hands over a .json file of the Trip Planner data with B\'s offline edit in it',
    !!file && /^trip-planner-saved-copy-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(-\d+)?\.json$/.test(file.name) && !!body && Array.isArray(body.trips)
    && JSON.stringify(body).includes('Offline note from B'), file ? file.name : 'no file');
});

scenario('a long disconnection: the 19-item Kyoto import and a later edit both survive a stale reconnect', RULES_NEW, async () => {
  const { A, B, email } = await pair('kyoto');
  await setOffline(B, true);
  await sleep(1200, 'offline');
  await pasteImport(B, note('Offline note from B'));
  await pasteImport(A, KYOTO);
  check('A imported the 19 Kyoto items', await until(async () => (await count(A)) === BASE_COUNT + 19, 15000), await count(A));
  await until(() => idle(A));
  await pasteImport(A, note('Second edit on A'));
  check('A made a second, separate commit while B was still away', await until(async () => (await has(A, 'Second edit on A')) && (await idle(A))));
  await setOffline(B, false);
  check('B converged on A\'s state', await until(async () => (await count(B)) === BASE_COUNT + 20 && (await has(B, 'Second edit on A')) && (await idle(B)), 40000), await count(B));
  await sleep(4000, 'any late write-back');
  check('A still has both commits', (await count(A)) === BASE_COUNT + 20 && (await has(A, 'Second edit on A')), await count(A));
  const D = await serverView(email);
  check('the server holds the Kyoto import and the later edit', (await count(D)) === BASE_COUNT + 20 && (await has(D, 'Second edit on A')), await count(D));
  check('B\'s offline edit is in a recovery copy', (await copies(B)).some((c) => c.includes('Offline note from B')));
});

scenario('no false conflict: edits to different keys on the two devices both land', RULES_NEW, async () => {
  const { A, B, email } = await pair('keys');
  await setOffline(B, true);
  await sleep(1200, 'offline');
  await evaluate(B, `(localStorage.setItem('trip-planner:tempunit', 'F'), 1)`);
  await pasteImport(A, KYOTO);
  await until(() => idle(A));
  await setOffline(B, false);
  check('B received the import', await until(async () => (await count(B)) === BASE_COUNT + 19 && (await idle(B)), 40000));
  check('A received B\'s offline preference', await until(async () => (await evaluate(A, `localStorage.getItem('trip-planner:tempunit')`)) === 'F', 20000));
  check('no recovery copy and no conflict notice on either side', (await copies(A)).length === 0 && (await copies(B)).length === 0
    && !(await evaluate(B, `!!document.querySelector('.sync-banner[data-state="conflict"]:not([hidden])')`)));
  const D = await serverView(email);
  check('the server holds both', (await count(D)) === BASE_COUNT + 19 && (await evaluate(D, `localStorage.getItem('trip-planner:tempunit')`)) === 'F');
});

scenario('a copy of the app from BEFORE PR #697, rules deployed: its offline replay is refused and the import survives', RULES_NEW, async () => {
  const { A, B: C, email } = await pair('legacy-offline', { legacyB: true });
  await setOffline(C, true);
  await sleep(1200, 'offline');
  await pasteImport(C, note('Offline note from the old copy'));
  await pasteImport(A, KYOTO);
  await until(() => idle(A));
  await setOffline(C, false);
  await sleep(12000, 'the old copy replays its queue');
  const D = await serverView(email);
  check('the server still holds the 19-item import (the old copy\'s blind replay was refused)', (await count(D)) === BASE_COUNT + 19 && !(await has(D, 'Offline note from the old copy')), await count(D));
  check('A still has the import', (await count(A)) === BASE_COUNT + 19, await count(A));
  const kept = await has(C, 'Offline note from the old copy');
  const copied = (await copies(C)).some((c) => c.includes('Offline note from the old copy'));
  check('the old copy did not discard its own edit: still live there, or in its recovery copy', kept || copied, `live ${kept}, copy ${copied}`);
});

scenario('a copy of the app from BEFORE PR #697 whose offline edit the rules refused: after the new client is deployed and it reloads, neither its edit nor the import is lost', RULES_NEW, async () => {
  const { A, B: C, email } = await pair('legacy-reload', { legacyB: true });
  const NOTE = 'Refused note from the old copy';
  await setOffline(C, true);
  await sleep(1200, 'offline');
  await pasteImport(C, note(NOTE));
  await pasteImport(A, KYOTO);
  await until(() => idle(A));
  await setOffline(C, false);
  await sleep(12000, 'the old copy replays its queue and is refused');
  check('before the reload, the refused edit is not on A', !(await has(A, NOTE)) && (await count(A)) === BASE_COUNT + 19, await count(A));
  const imported = await titles(A);
  // The deploy: the old copy's own origin now serves the new engine, and the page reloads.
  legacyUpgraded = true;
  await goto(C, `http://127.0.0.1:${PORT_LEGACY}/apps/trip-planner/?r=${Date.now()}`, { settle: 1200 });
  await waitForExpr(C, '!!window.firebaseAuth && !!window.__TP_BUILD && !!window._debugSync && window.firebaseAuth.isSignedIn()', { timeout: 20000 });
  await assertIsolated(C);
  check('the reloaded page runs the new engine', (await evaluate(C, 'typeof window.__shevatoDownloadConflictCopies')) === 'function');
  await until(() => idle(C), 30000);
  await sleep(4000, 'the new engine resends what the old one left dirty');
  const D = await serverView(email);
  const onServer = await titles(D);
  const missing = imported.filter((t) => !onServer.includes(t));
  check('the server still holds every item A held after the 19-item import', imported.length === BASE_COUNT + 19 && missing.length === 0, `server ${onServer.length}, missing ${JSON.stringify(missing.slice(0, 5))}`);
  const live = await has(D, NOTE);
  const local = await has(C, NOTE);
  const copied = (await copies(C)).some((c) => c.includes(NOTE));
  check('the refused edit is not lost: on the server, or kept on that device as a recovery copy', live || copied, `server ${live}, live on C ${local}, recovery copy on C ${copied}`);
  check('the reloaded device holds the import', (await count(C)) >= BASE_COUNT + 19, await count(C));
  const offer = await evaluate(C, `[...document.querySelectorAll('.sync-banner__action')].map((b) => b.textContent)`);
  check('after the reload the page offers "Download the saved copy"', Array.isArray(offer) && offer.includes('Download the saved copy'), JSON.stringify(offer));
});

scenario('a copy of the app from BEFORE PR #697, rules deployed: its online writes are refused, nothing is overwritten', RULES_NEW, async () => {
  const { A, B: C, email } = await pair('legacy-online', { legacyB: true });
  await pasteImport(A, KYOTO);
  await until(() => idle(A));
  await until(async () => (await count(C)) === BASE_COUNT + 19, 20000);
  await pasteImport(C, note('Online note from the old copy'));
  await sleep(6000, 'the old copy tries to write');
  const D = await serverView(email);
  check('the server holds A\'s import and not the old copy\'s write', (await count(D)) === BASE_COUNT + 19 && !(await has(D, 'Online note from the old copy')), await count(D));
  check('the old copy keeps its edit locally', await has(C, 'Online note from the old copy'));
});

scenario('rules NOT yet deployed: an old copy writing online while a new device is offline - the new device does not overwrite it', RULES_BEFORE, async () => {
  const { A, B: C, email } = await pair('predeploy', { legacyB: true });
  await setOffline(A, true);
  await sleep(1200, 'offline');
  await pasteImport(A, note('Offline note from the new copy'));
  await pasteImport(C, KYOTO);
  check('the old copy imported and uploaded (the deployed rules still accept it)', await until(async () => (await count(C)) === BASE_COUNT + 19 && (await idle(C)), 20000));
  await setOffline(A, false);
  check('A took the old copy\'s import', await until(async () => (await count(A)) === BASE_COUNT + 19 && (await idle(A)), 40000), await count(A));
  await sleep(4000, 'any late write-back');
  const D = await serverView(email);
  check('the server holds the old copy\'s 19-item import', (await count(D)) === BASE_COUNT + 19, await count(D));
  check('A\'s offline edit is in a recovery copy, not dropped', (await copies(A)).some((c) => c.includes('Offline note from the new copy')));
  // Legacy data: the document now carries writes from a copy that knows no
  // writeRev. Deploy the new rules and the new client keeps working on it.
  await loadRules(RULES_NEW, PROJECT);
  await pasteImport(A, note('After the rules deploy'));
  check('after the rules are deployed the new client still commits to that document', await until(async () => (await idle(A)), 20000));
  const D2 = await serverView(email);
  check('and its edit reaches the server', await until(() => has(D2, 'After the rules deploy'), 20000));
});

/* ----------------------------------- run ----------------------------------- */

let emu, chrome, profile, servers = [];
/* ------------------------ two-step verification ------------------------ */
// The Auth emulator (firebase-tools 15.27.0) does not implement TOTP: its
// mfaEnrollment:start answers "Missing phoneEnrollmentInfo" to a TOTP request
// (measured 2026-12-03). It does implement SMS MFA, and an SMS second factor
// produces the same token claims the server-side enforcement reads
// (firebase.sign_in_second_factor, second_factor_identifier). So the account
// here enrolls an SMS factor through the emulator's REST API, and every token
// below is one the emulator issued, not one written by this file. What this
// cannot cover is the TOTP code check itself, which only production performs.
const API_KEY = 'emulator-accepts-any-key'; // the Auth emulator does not check the key
const AUTH_REST = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com';
async function authRest(pathAndQuery, body, headers = {}) {
  const res = await fetch(`${AUTH_REST}${pathAndQuery}${pathAndQuery.includes('?') ? '&' : '?'}key=${API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`${pathAndQuery}: ${res.status} ${JSON.stringify(json).slice(0, 300)}`);
  return json;
}
const claimsOf = (idToken) => JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8'));
const fsGet = (docPath, idToken) => fetch(`${FS_DOCS}/${docPath}`, { headers: { Authorization: `Bearer ${idToken}` } }).then((r) => r.status);
const fsCreate = (collection, id, fields, idToken) => fetch(`${FS_DOCS}/${collection}?documentId=${id}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` }, body: JSON.stringify({ fields }),
}).then((r) => r.status);

// Enroll an SMS second factor for the account and return a second-factor ID token.
async function enrollSecondFactor(email, password) {
  const signedIn = await authRest('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
  const project = claimsOf(signedIn.idToken).aud;
  const adminUpdate = await fetch(`${AUTH_REST}/v1/projects/${project}/accounts:update`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({ localId: signedIn.localId, emailVerified: true }),
  });
  if (!adminUpdate.ok) throw new Error(`could not verify the test email (${adminUpdate.status})`);
  const fresh = await authRest('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
  const start = await authRest('/v2/accounts/mfaEnrollment:start', { idToken: fresh.idToken, phoneEnrollmentInfo: { phoneNumber: '+15555550100' } });
  const codes = await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${project}/verificationCodes`).then((r) => r.json());
  const code = codes.verificationCodes[codes.verificationCodes.length - 1].code;
  const done = await authRest('/v2/accounts/mfaEnrollment:finalize', {
    idToken: fresh.idToken, phoneVerificationInfo: { sessionInfo: start.phoneSessionInfo.sessionInfo, code },
  });
  return { uid: signedIn.localId, secondFactorToken: done.idToken };
}

scenario('two-step verification: a pre-enrollment session is refused by the rules and signed out, a second-factor session works', RULES_NEW, async () => {
  const email = `mfa-${Date.now()}@emulator.test`;
  const password = 'emulator-only-pass-1';
  const A = await device('A', `http://127.0.0.1:${PORT_NEW}`);
  await signIn(A, email, true);
  if (!(await until(() => idle(A)))) throw new Error('A never finished its first upload');
  const uid = await evaluate(A, 'window.firebaseAuth.getCurrentUser().uid');
  const DATA = `users/${uid}/apps/tripPlannerApp`;

  // A REST session from before enrollment: the stolen-password / old-device case.
  const before = await authRest('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
  check('before enrollment: a password-only session reads the synced data', (await fsGet(DATA, before.idToken)) === 200);

  const { secondFactorToken } = await enrollSecondFactor(email, password);
  check('the emulator-issued second-factor token carries firebase.sign_in_second_factor',
    claimsOf(secondFactorToken).firebase.sign_in_second_factor === 'phone', JSON.stringify(claimsOf(secondFactorToken).firebase));
  const refreshed = await fetch(`http://127.0.0.1:9099/securetoken.googleapis.com/v1/token?key=${API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `grant_type=refresh_token&refresh_token=${before.refreshToken}`,
  }).then((r) => r.json());
  check('the pre-enrollment refresh token still works after enrollment (why the server must check)', !!refreshed.id_token && !claimsOf(refreshed.id_token).firebase.sign_in_second_factor);
  const MARKER = { requireSecondFactor: { booleanValue: true } };
  check('the second-factor session creates it', (await fsCreate('accountSecurity', uid, MARKER, secondFactorToken)) === 200);
  check('with the marker, the pre-enrollment session is refused', (await fsGet(DATA, refreshed.id_token)) === 403);
  check('with the marker, the second-factor session reads the data', (await fsGet(DATA, secondFactorToken)) === 200);
  const passwordAgain = await fetch(`${AUTH_REST}/v1/accounts:signInWithPassword?key=${API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, returnSecureToken: true }),
  }).then((r) => r.json());
  check('a new password sign-in gets no ID token, only a pending second-factor credential',
    !passwordAgain.idToken && !!passwordAgain.mfaPendingCredential, Object.keys(passwordAgain).join(','));

  // The page that has been signed in since before enrollment: reloading it
  // runs firebase-config.js's check, which signs it out and says why.
  await goto(A, `http://127.0.0.1:${PORT_NEW}/apps/trip-planner/?r=${Date.now()}`, { settle: 1200 });
  await assertIsolated(A);
  const signedOut = await until(async () => (await evaluate(A, 'window.firebaseAuth && window.firebaseAuth.isSignedIn()')) === false, 20000, 400);
  check('the pre-enrollment page is signed out', signedOut);
  check('and told to sign in with the code', await until(async () => /Two-step verification is on/.test(
    String(await evaluate(A, `(document.querySelector('#auth-message') || {}).textContent || ''`))), 10000, 400));

  // A password-only sign-in through the real form, real SDK: refused, no session.
  await evaluate(A, `(() => { document.querySelector('#signin-email').value = ${JSON.stringify(email)};
    document.querySelector('#signin-password').value = ${JSON.stringify(password)};
    document.querySelector('#auth-signin-form form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); return 1; })()`);
  await sleep(2500, 'sign-in attempt');
  check('the password alone does not sign in', (await evaluate(A, 'window.firebaseAuth.isSignedIn()')) === false);
  const shown = String(await evaluate(A, `document.querySelector('#auth-message').textContent`));
  check('the form says why in plain words (this SMS-only test account has no authenticator app)',
    /not available for this kind of account/.test(shown) && !/auth\//.test(shown), shown);
});

// Sign a page in with its SMS second factor through the REAL SDK the page
// loaded (same URL, so the same module instance and the same auth). The
// emulator accepts the fake app verifier once app verification is disabled.
async function signInWithSecondFactorInPage(s, email, password, project) {
  const sent = await evalAsync(s, `(async () => {
    const m = await import('https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js');
    const auth = m.getAuth();
    auth.settings.appVerificationDisabledForTesting = true;
    try { await m.signInWithEmailAndPassword(auth, ${JSON.stringify(email)}, ${JSON.stringify(password)}); return 'signed in without a factor'; }
    catch (e) {
      if (e.code !== 'auth/multi-factor-auth-required') return 'error: ' + e.code;
      const resolver = m.getMultiFactorResolver(auth, e);
      const box = document.createElement('div'); box.id = 'mfa-recaptcha-' + Date.now(); document.body.append(box);
      const verifier = new m.RecaptchaVerifier(auth, box.id, { size: 'invisible' });
      window.__mfaResolver = resolver;
      window.__mfaVerification = await new m.PhoneAuthProvider(auth).verifyPhoneNumber({ multiFactorHint: resolver.hints[0], session: resolver.session }, verifier);
      return 'code sent';
    }
  })()`);
  if (sent !== 'code sent') throw new Error(`${s.label}: second-factor sign-in did not start: ${sent}`);
  // The emulator's project, as enrollSecondFactor reads it: the token's aud.
  const codes = await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${project}/verificationCodes`).then((r) => r.json());
  const code = codes.verificationCodes[codes.verificationCodes.length - 1].code;
  const done = await evalAsync(s, `(async () => {
    const m = await import('https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js');
    try {
      const cred = m.PhoneAuthProvider.credential(window.__mfaVerification, ${JSON.stringify(code)});
      await window.__mfaResolver.resolveSignIn(m.PhoneMultiFactorGenerator.assertion(cred));
      return (await m.getAuth().currentUser.getIdTokenResult()).claims.firebase.sign_in_second_factor || 'no claim';
    } catch (e) { return 'error: ' + e.code; }
  })()`);
  if (done !== 'phone') throw new Error(`${s.label}: second-factor sign-in did not finish: ${done}`);
}

// Add an SMS factor to an account that may already have one, from a session
// token (a password sign-in no longer returns one once a factor is on).
async function addFactorWithToken(idToken, project, phoneNumber) {
  const start = await authRest('/v2/accounts/mfaEnrollment:start', { idToken, phoneEnrollmentInfo: { phoneNumber } });
  const codes = await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${project}/verificationCodes`).then((r) => r.json());
  const code = codes.verificationCodes[codes.verificationCodes.length - 1].code;
  const done = await authRest('/v2/accounts/mfaEnrollment:finalize', {
    idToken, phoneVerificationInfo: { sessionInfo: start.phoneSessionInfo.sessionInfo, code },
  });
  return done.idToken;
}
const factorsOf = async (project, uid) => ((await authRest(`/v1/projects/${project}/accounts:lookup`, { localId: [uid] }, { Authorization: 'Bearer owner' })).users[0].mfaInfo || []);
const fsWrite = (docPath, idToken) => fetch(`${FS_DOCS}/${docPath}?updateMask.fieldPaths=probe`, {
  method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
  body: JSON.stringify({ fields: { probe: { stringValue: 'x' } } }),
}).then((r) => r.status);
const fsDelete = (docPath, idToken) => fetch(`${FS_DOCS}/${docPath}`, { method: 'DELETE', headers: { Authorization: `Bearer ${idToken}` } }).then((r) => r.status);

scenario('two-step verification: every interrupted change fails closed, direct removal and concurrent changes are repaired, admin recovery keeps the data locked', RULES_NEW, async () => {
  const email = `mfa-repair-${Date.now()}@emulator.test`;
  const password = 'emulator-only-pass-1';
  const B = await device('B', `http://127.0.0.1:${PORT_NEW}`);
  await signIn(B, email, true);
  if (!(await until(() => idle(B)))) throw new Error('B never finished its first upload');
  const uid = await evaluate(B, 'window.firebaseAuth.getCurrentUser().uid');
  const DATA = `users/${uid}/apps/tripPlannerApp`;
  const PROFILE = `users/${uid}`;
  const MARKER_DOC = `accountSecurity/${uid}`;
  // Browser A: a password-only session from BEFORE any enrollment. The Auth
  // emulator never revokes it (Firebase documents that enrollment does), so
  // only the rules stand between it and the data: the worst case.
  const A = await authRest('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
  const project = claimsOf(A.idToken).aud;
  const tokenA = async () => (await fetch(`http://127.0.0.1:9099/securetoken.googleapis.com/v1/token?key=${API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `grant_type=refresh_token&refresh_token=${A.refreshToken}`,
  }).then((r) => r.json())).id_token;
  const aRefused = async (what) => {
    const t = await tokenA();
    const [read, write, del, profile] = [await fsGet(DATA, t), await fsWrite(DATA, t), await fsDelete(DATA, t), await fsGet(PROFILE, t)];
    check(`${what}: browser A's direct read, write, delete and profile read are all refused`,
      read === 403 && write === 403 && del === 403 && profile === 403, `${read} ${write} ${del} ${profile}`);
  };
  check('before anything: browser A reads the data (no two-step yet)', (await fsGet(DATA, await tokenA())) === 200);

  // 1. Enrollment through the REAL panel code in browser B, interrupted at
  // the enrollment step: the emulator has no TOTP, so Firebase refuses it,
  // exactly as when the tab dies between the marker and the factor.
  const enrollResult = await evalAsync(B, `(async () => {
    const m = await import('/assets/js/account-security.mjs');
    const auth = window.firebaseAuth.getCurrentUser();
    const secret = { codeLength: 6, _makeTotpVerificationInfo: (otp) => ({ sessionInfo: 'interrupted', verificationCode: otp }) };
    try { await m.finishEnrollment(auth, secret, '123456', 'Test'); return 'enrolled'; } catch (e) { return 'failed: ' + (e.code || e.name); }
  })()`);
  check('interrupted enrollment: the panel code did not finish', /^failed/.test(enrollResult), enrollResult);
  check('interrupted enrollment: no factor is on', (await factorsOf(project, uid)).length === 0);
  check('interrupted enrollment: the marker went on FIRST', (await fsGet(MARKER_DOC, A.idToken)) === 200);
  await aRefused('interrupted enrollment');
  await evalAsync(B, `(async () => { (await import('/assets/js/account-security.mjs')).openSecurityPanel(); return 1; })()`);
  check('the panel tells the user the data is locked until an authenticator is added', await until(async () => /stays locked/.test(
    String(await evaluate(B, `(document.querySelector('.security-modal') || {}).textContent || ''`))), 10000, 400));
  await evaluate(B, `(document.querySelector('.security-modal__close') || { click() {} }).click(), 1`);

  // 2. Setup finished later (SMS stands in for TOTP): the marker was already
  // there, the second-factor session reads, A stays refused.
  const first = await enrollSecondFactor(email, password);
  check('setup finished: the second-factor session reads the data', (await fsGet(DATA, first.secondFactorToken)) === 200);
  await aRefused('after setup');

  // 3. Removal interrupted after the factor went, before the marker did:
  // the order the panel now uses, so the gap is closed, not open.
  const [f1] = await factorsOf(project, uid);
  await authRest('/v2/accounts/mfaEnrollment:withdraw', { idToken: first.secondFactorToken, mfaEnrollmentId: f1.mfaEnrollmentId });
  check('interrupted removal: no factor left, the marker stays', (await factorsOf(project, uid)).length === 0 && (await fsGet(MARKER_DOC, A.idToken)) === 200);
  await aRefused('interrupted removal');
  const pw = await authRest('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
  check('interrupted removal: a new password sign-in works but cannot read or unlock', (await fsGet(DATA, pw.idToken)) === 403 && (await fsDelete(MARKER_DOC, pw.idToken)) === 403);

  // 4. The way out is self-service: add an authenticator again, then remove
  // it through the REAL panel code, which deletes the marker after the factor.
  const second = await enrollSecondFactor(email, password);
  check('unlock: a new authenticator opens the data', (await fsGet(DATA, second.secondFactorToken)) === 200);
  await goto(B, `http://127.0.0.1:${PORT_NEW}/apps/trip-planner/?r=${Date.now()}`, { settle: 1200 });
  await assertIsolated(B);
  await until(async () => (await evaluate(B, 'window.firebaseAuth && window.firebaseAuth.isSignedIn()')) === false, 20000, 400);
  await signInWithSecondFactorInPage(B, email, password, project);
  const removed = await evalAsync(B, `(async () => {
    const m = await import('/assets/js/account-security.mjs');
    const mfa = await import('https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js');
    const user = mfa.getAuth().currentUser;
    const [f] = mfa.multiFactor(user).enrolledFactors;
    return JSON.stringify(await m.removeFactor(user, f.uid));
  })()`);
  check('the panel removes the last authenticator and then the marker', /"stillLocked":false/.test(removed), removed);
  check('after a complete removal: no factor, no marker, browser A reads again (optional again)',
    (await factorsOf(project, uid)).length === 0 && (await fsGet(MARKER_DOC, A.idToken)) === 404 && (await fsGet(DATA, await tokenA())) === 200);

  // 5. The marker deleted directly while a factor stays on: only a session
  // that passed the second factor in the last five minutes can, which is the
  // account holder. The next page signed in with a code puts it back.
  const third = await enrollSecondFactor(email, password);
  await fsCreate('accountSecurity', uid, { requireSecondFactor: { booleanValue: true } }, third.secondFactorToken);
  check('direct removal: the holder\'s recent second-factor session may delete the marker', (await fsDelete(MARKER_DOC, third.secondFactorToken)) === 200);
  check('direct removal: until the next visit, browser A reads (the remaining gap, holder-made)', (await fsGet(DATA, await tokenA())) === 200);
  await goto(B, `http://127.0.0.1:${PORT_NEW}/apps/trip-planner/?r=${Date.now()}`, { settle: 1200 });
  await assertIsolated(B);
  await until(async () => (await evaluate(B, 'window.firebaseAuth && window.firebaseAuth.isSignedIn()')) === false, 20000, 400);
  await signInWithSecondFactorInPage(B, email, password, project);
  check('direct removal: a second-factor page load puts the marker back', await until(async () => (await fsGet(MARKER_DOC, A.idToken)) === 200, 15000, 500));
  await aRefused('after the repair');

  // 6. Concurrent changes in two tabs: tab 2 adds an authenticator (marker
  // already there, kept) while tab 1 removes the old one and then the
  // marker. The end state is a factor with no marker, the same gap as 5.
  const tab2 = await addFactorWithToken(third.secondFactorToken, project, '+15555550101');
  const old = (await factorsOf(project, uid)).find((f) => f.phoneInfo === '+15555550100');
  await authRest('/v2/accounts/mfaEnrollment:withdraw', { idToken: third.secondFactorToken, mfaEnrollmentId: old.mfaEnrollmentId });
  check('concurrent: tab 1\'s captured token deletes the marker after its withdraw', (await fsDelete(MARKER_DOC, third.secondFactorToken)) === 200);
  check('concurrent: one factor left (tab 2\'s), no marker', (await factorsOf(project, uid)).length === 1 && (await fsGet(MARKER_DOC, tab2)) === 404);
  await goto(B, `http://127.0.0.1:${PORT_NEW}/apps/trip-planner/?r=${Date.now()}`, { settle: 1200 });
  await assertIsolated(B);
  await until(async () => (await evaluate(B, 'window.firebaseAuth && window.firebaseAuth.isSignedIn()')) === false, 20000, 400);
  await signInWithSecondFactorInPage(B, email, password, project);
  check('concurrent: the next second-factor page load puts the marker back', await until(async () => (await fsGet(MARKER_DOC, A.idToken)) === 200, 15000, 500));
  await aRefused('after the concurrent repair');

  // 7. Owner-run recovery: every factor removed with the admin API.
  const admin = await fetch(`${AUTH_REST}/v1/projects/${project}/accounts:update`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify({ localId: uid, mfa: {} }),
  });
  check('admin recovery removes the factors', admin.ok && (await factorsOf(project, uid)).length === 0);
  const afterRecovery = await authRest('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
  check('after recovery the password signs in, the data stays locked, the record cannot be removed with it',
    !!afterRecovery.idToken && (await fsGet(DATA, afterRecovery.idToken)) === 403 && (await fsDelete(MARKER_DOC, afterRecovery.idToken)) === 403);
  await aRefused('after recovery');
  const again = await enrollSecondFactor(email, password);
  check('after a new authenticator, the data opens again', (await fsGet(DATA, again.secondFactorToken)) === 200);
});

// The Security panel as a dialog, with the real module and a real emulator
// account. On PR #710 the page behind it scrolled and took focus (no scroll
// lock, no inert, no focus trap), a failed step's message was wiped by the
// redraw, and "Add another authenticator" was offered although Identity
// Platform holds one TOTP factor per account: every check marked (710) fails
// on that version.
scenario('two-step verification: the Security panel is a real dialog, its errors stay visible, and it offers one authenticator', RULES_NEW, async () => {
  const email = `mfa-panel-${Date.now()}@emulator.test`;
  const password = 'emulator-only-pass-1';
  const B = await device('B', `http://127.0.0.1:${PORT_NEW}`);
  await signIn(B, email, true);
  const signedIn = await authRest('/v1/accounts:signInWithPassword', { email, password, returnSecureToken: true });
  const project = claimsOf(signedIn.idToken).aud;
  await fetch(`${AUTH_REST}/v1/projects/${project}/accounts:update`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({ localId: signedIn.localId, emailVerified: true }),
  });
  await setViewport(B, 1280, 800);
  await evaluate(B, `(() => {
    const spacer = document.createElement('div'); spacer.id = 'bg-spacer'; spacer.style.height = '4000px'; document.body.append(spacer);
    const btn = document.createElement('button'); btn.id = 'bg-opener'; btn.textContent = 'opener'; document.body.prepend(btn);
    window.scrollTo(0, 600); btn.focus({ preventScroll: true }); return 1; })()`);
  const y0 = await evaluate(B, 'Math.round(window.scrollY)');
  await evalAsync(B, `(async () => { (await import('/assets/js/account-security.mjs')).openSecurityPanel(); return 1; })()`);
  await until(async () => /Status:/.test(String(await evaluate(B, `(document.querySelector('.security-modal') || {}).textContent || ''`))), 10000, 300);

  const iso = await evaluate(B, `(() => {
    const root = document.querySelector('.security-modal');
    const others = [...document.body.children].filter((n) => n !== root);
    const opener = document.getElementById('bg-opener'); opener.focus();
    return { overflow: getComputedStyle(document.body).overflow, modal: root.getAttribute('aria-modal'), role: root.getAttribute('role'),
      inert: others.every((n) => n.hasAttribute('inert')), openerFocusable: document.activeElement === opener };
  })()`);
  check('(710) panel open: the page behind does not scroll (body overflow hidden), and is inert', iso.overflow === 'hidden' && iso.inert, JSON.stringify(iso));
  check('panel open: dialog semantics, and a background control cannot take focus', iso.modal === 'true' && iso.role === 'dialog' && !iso.openerFocusable, JSON.stringify(iso));
  await B.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 20, y: 400, deltaX: 0, deltaY: 800 });
  await sleep(400);
  check('(710) panel open: the wheel over the backdrop does not move the page', (await evaluate(B, 'Math.round(window.scrollY)')) === y0);

  const insideAfter = async (shift, presses) => {
    const seen = [];
    for (let i = 0; i < presses; i++) {
      await pressKey(B, 'Tab', 'Tab', 9, shift ? 8 : 0);
      seen.push(await evaluate(B, `(() => { const r = document.querySelector('.security-modal'); return !!r && r.contains(document.activeElement); })()`));
    }
    return seen;
  };
  const focusables = await evaluate(B, `[...document.querySelector('.security-modal').querySelectorAll('button, input, select')].filter((n) => !n.disabled && n.getClientRects().length).length`);
  const tabs = await insideAfter(false, focusables + 2);
  const backTabs = await insideAfter(true, focusables + 2);
  check('(710) Tab and Shift+Tab go round the panel and never leave it', focusables > 1 && tabs.every(Boolean) && backTabs.every(Boolean),
    `${focusables} controls; tab ${tabs.join('')}; shift ${backTabs.join('')}`);

  // One authenticator per account (Identity Platform). The emulator stands in
  // for TOTP with SMS for the factor itself.
  const before = String(await evaluate(B, `document.querySelector('.security-modal').textContent`));
  check('no authenticator yet: the setup button is there', /Set up an authenticator app/.test(before));

  // A step that fails keeps its message on screen. The emulator does not
  // implement TOTP, so starting the setup fails like any refused start would.
  await evaluate(B, `[...document.querySelectorAll('.security-modal button')].find((b) => b.textContent === 'Set up an authenticator app').click(), 1`);
  await waitForExpr(B, `!!document.getElementById('security-password')`, { timeout: 8000 });
  check('nested step (password): still isolated', await evaluate(B, `document.body.classList.contains('security-modal-open') && document.getElementById('bg-spacer').hasAttribute('inert')`));
  await evaluate(B, `(() => { const p = document.getElementById('security-password'); p.value = ${JSON.stringify(password)}; p.form.requestSubmit(); return 1; })()`);
  await until(async () => /Status:/.test(String(await evaluate(B, `(document.querySelector('.security-modal__body') || {}).textContent || ''`))), 15000, 300);
  await sleep(1500);
  const failed = await evaluate(B, `(() => { const st = document.querySelector('.security-modal__status'); return { text: st.textContent, cls: st.className }; })()`);
  check('(710) a failed setup step shows its reason in the panel, and it stays there', failed.text.length > 10 && /--error/.test(failed.cls), JSON.stringify(failed));

  // The panel's own content scrolls on a small screen, the page does not.
  await setViewport(B, 390, 600, true);
  await sleep(300);
  const inner = await evaluate(B, `(() => { const c = document.querySelector('.security-modal__content'); const before = c.scrollTop; c.scrollTop = 200;
    return { scrollable: c.scrollHeight > c.clientHeight, moved: c.scrollTop > before }; })()`);
  check('390 px: the panel scrolls inside itself', inner.scrollable && inner.moved, JSON.stringify(inner));
  await setViewport(B, 1280, 800);

  // Escape closes it; focus and scroll come back, and nothing is left inert.
  await pressKey(B, 'Escape', 'Escape', 27);
  await waitForExpr(B, `!document.querySelector('.security-modal')`, { timeout: 5000 });
  const after = await evaluate(B, `({ focus: document.activeElement && document.activeElement.id, y: Math.round(window.scrollY),
    inert: document.querySelectorAll('body > [inert]').length, cls: document.body.classList.contains('security-modal-open') })`);
  check('Escape closes the panel; focus returns to what opened it, the scroll position is kept, nothing stays inert',
    after.focus === 'bg-opener' && after.y === y0 && after.inert === 0 && !after.cls, JSON.stringify({ ...after, y0 }));

  // With a factor on, the panel no longer offers a second one.
  await enrollSecondFactor(email, password);
  await evalAsync(B, `(async () => { (await import('/assets/js/account-security.mjs')).openSecurityPanel(); return 1; })()`);
  await until(async () => /Status: ?On/.test(String(await evaluate(B, `(document.querySelector('.security-modal') || {}).textContent || ''`))), 10000, 300);
  const onText = String(await evaluate(B, `document.querySelector('.security-modal').textContent`));
  check('(710) with an authenticator on: no "Add another authenticator", and the panel says how to use it on a second device',
    !/Add another authenticator/.test(onText) && /SAME authenticator, not a second one/.test(onText) && /transfer, export or sync feature/.test(onText), onText.slice(0, 200));
  await pressKey(B, 'Escape', 'Escape', 27);
});

async function main() {
  for (const p of [PORT_NEW, PORT_LEGACY, PORT_FRESH, CDP]) {
    if (!(await portFree(p))) throw new IsolationError(`port ${p} is in use; this run would drive somebody else's server. Set SYNC_EMULATOR_PORT / SYNC_EMULATOR_CDP.`);
  }
  emu = await startEmulator({ repoRoot: REPO, only: ['firestore', 'auth'] });
  if (!emu.ok) {
    if (REQUIRE) throw new Error(`emulators unavailable: ${emu.reason}`);
    console.log(`SKIP sync emulator suite: ${emu.reason}`);
    return;
  }
  await assertEmulatorIsOurs();
  servers = [await serve(PORT_NEW, { oldEngine: ALL_OLD }), await serve(PORT_LEGACY, { oldEngine: true }), await serve(PORT_FRESH, { oldEngine: ALL_OLD })];
  profile = mkdtempSync(path.join(tmpdir(), 'sync-emulator-chrome-'));
  chrome = spawn(process.env.CHROME_BIN || 'chromium', ['--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run', '--mute-audio',
    `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  if (!(await until(() => fetch(`http://127.0.0.1:${CDP}/json/version`).then((r) => r.ok), 30000, 300))) throw new Error('headless Chrome did not start');
  const only = process.env.SYNC_EMULATOR_ONLY;
  for (const sc of scenarios) {
    if (only && !only.split(',').some((part) => sc.name.includes(part))) continue;
    console.log(`\n# ${sc.name}`);
    // SYNC_EMULATOR_RULES=before runs every scenario under the deployed ruleset:
    // with SYNC_EMULATOR_ENGINE=before, that is production as it was before PR #697.
    await resetEmulator(process.env.SYNC_EMULATOR_RULES === 'before' ? RULES_BEFORE : sc.rules);
    try { await sc.fn(); } catch (e) {
      if (e instanceof IsolationError) throw e;
      check(`${sc.name}: completed`, false, e.stack || e.message);
      console.log(String(e.message));
    }
    if (process.env.SYNC_EMULATOR_DEBUG) for (const s of pages) console.log(`--- ${s.label} console (last 40)\n${s.consoleLines.slice(-40).join('\n')}\n--- ${s.label} engine ${await evaluate(s, `JSON.stringify({ g: window._debugSync && window._debugSync.status(), online: navigator.onLine })`).catch((e) => e.message)}\n--- ${s.label} writes of ${LS_KEY}\n${((await evaluate(s, `JSON.parse(sessionStorage.getItem('__lsLog') || '[]')`).catch(() => [])) || []).map((r) => r.join(' | ')).join('\n')}`);
    for (const s of pages) {
      const prod = (s.blockedThirdParty || []).filter((u) => PROD_HOSTS.test(u));
      if (!s.allowedProdAttempts) check(`${s.label}: made no request to production Firebase`, prod.length === 0, prod.slice(0, 3).join(' '));
    }
    await closeAll();
  }
}
try {
  await main();
} catch (e) {
  failed++;
  console.error(`\n${e instanceof IsolationError ? 'ISOLATION FAILURE' : 'ERROR'}: ${e.message}`);
} finally {
  try { chrome && chrome.kill(); } catch { /* gone */ }
  for (const s of servers) s.close();
  if (emu && emu.ok) await emu.stop();
  await sleep(500, 'exit');
  if (profile) rmSync(profile, { recursive: true, force: true });
}
console.log(`\n${results.length} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
