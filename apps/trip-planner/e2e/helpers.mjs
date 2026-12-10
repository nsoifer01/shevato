// Shared fixtures and drivers for the trip-planner E2E suites.
//
// Everything here follows the app's own architecture (see FINDINGS.md):
//   - App state is closure-scoped and read at boot, so tests SEED
//     `trip-planner:v1` in localStorage and reload; they never poke internal
//     JS state from outside.
//   - All external providers are blocked by default (interceptNetwork), so a
//     suite is deterministic and never depends on photon/open-meteo/frankfurter
//     being up. A test that needs a canned response passes its own rules.
//   - Assertions read what a user can read: the DOM, localStorage, toasts.
//
// Failure artifacts: recorder() captures a screenshot of the failing page into
// .screenshots/e2e-trip-planner/ (gitignored). Successful runs write nothing.
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  newPage, closePage, goto, evaluate, evalAsync, waitForExpr, clickSel,
  setValue, pressKey, setViewport, screenshot, sleep, cleanErrors,
  interceptNetwork, EXTERNAL_HOSTS,
} from '../../../tests/browser/cdp.mjs';

export const APP = '/apps/trip-planner/';
export const LS_KEY = 'trip-planner:v1';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const ART_DIR = path.join(REPO, '.screenshots', 'e2e-trip-planner');

// ---------------------------------------------------------------------------
// Result recording with screenshot-on-failure.
export function recorder(R) {
  return async (name, pass, detail = '', s = null) => {
    R.push({ name, pass: !!pass, detail: detail ? String(detail).slice(0, 400) : '' });
    if (!pass && s) {
      try {
        await mkdir(ART_DIR, { recursive: true });
        const file = path.join(ART_DIR, name.replace(/[^a-z0-9_-]+/gi, '_').slice(0, 80) + '.png');
        await screenshot(s, file);
        const last = R[R.length - 1];
        last.detail = (last.detail ? last.detail + ' ' : '') + `[shot: ${path.relative(REPO, file)}]`;
      } catch { /* a failed artifact never masks the failure itself */ }
    }
  };
}

// ---------------------------------------------------------------------------
// Deterministic fixture data. Dates are relative to today so warnings that
// depend on past/future keep meaning the same thing on every run.
let uidN = 0;
export const freshIds = () => { uidN = 0; };
const uid = () => `e2e-${String(++uidN).padStart(3, '0')}`;

export function iso(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function item(over = {}) {
  return {
    id: uid(), type: 'activity', title: 'Untitled', location: '', startDate: iso(30),
    endDate: '', startTime: '', endTime: '', status: 'booked', cost: null,
    costNote: '', confirmation: '', bookBy: '', details: '',
    createdAt: '2026-01-01T00:00:00.000Z',
    ...over,
  };
}

export function trip(over = {}) {
  return { id: uid(), name: 'E2E trip', currency: 'USD', items: [], ...over };
}

export function dbOf(trips, activeId) {
  return { version: 1, activeTripId: activeId || (trips[0] && trips[0].id) || null, trips };
}

// The standard rich trip most suites seed: two cities, both stay styles, an
// overnight flight, timed + untimed + cancelled items, full night coverage
// (warning-free by construction; the warnings suite builds its own broken one).
export function standardTrip(base = 30, over = {}) {
  return trip({
    name: 'Japan E2E',
    items: [
      item({ type: 'flight', title: 'Omaha (OMA) to Tokyo (HND)', startDate: iso(base), startTime: '08:00', endDate: iso(base + 1), endTime: '14:25', status: 'booked', cost: 900, costCurrency: 'USD', confirmation: 'XJ7K2Q' }),
      item({ type: 'stay', title: 'Tokyo Grand Hotel', location: 'Tokyo', startDate: iso(base + 1), endDate: iso(base + 4), status: 'booked', cost: 450, costCurrency: 'USD' }),
      item({ type: 'local', title: 'Airport Limousine Bus', location: 'Tokyo', startDate: iso(base + 1), startTime: '16:30', status: 'to-book' }),
      item({ type: 'activity', title: 'Sushi making class', location: 'Tokyo', startDate: iso(base + 2), startTime: '11:00', status: 'to-book', cost: 60, costCurrency: 'USD' }),
      item({ type: 'note', title: 'Buy JR Pass', startDate: iso(base + 3) }),
      item({ type: 'transport', title: 'Tokyo to Kyoto', location: 'Kyoto', startDate: iso(base + 4), startTime: '09:15', status: 'booked', cost: 110, costCurrency: 'USD' }),
      item({ type: 'stay', title: 'Kyoto Ryokan', location: 'Kyoto', startDate: iso(base + 4), endDate: iso(base + 6), status: 'to-book', cost: 320, costCurrency: 'USD' }),
      item({ type: 'activity', title: 'Golden Pavilion', location: 'Kyoto', startDate: iso(base + 5), startTime: '10:00', status: 'cancelled' }),
    ],
    ...over,
  });
}

// ---------------------------------------------------------------------------
// Page lifecycle.
//
// Default network rule: refuse every external provider, let the local static
// server through. Pass net: null to disable interception, or a function
// (url, request) => verdict for canned responses (see cdp.mjs interceptNetwork).
const defaultNet = (url) => (EXTERNAL_HOSTS.test(url) ? 'fail' : null);

async function clearTpStorage(s) {
  await evaluate(s, `(()=>{ try{
    for (const k of Object.keys(localStorage)) if (k.startsWith('trip-planner:')) localStorage.removeItem(k);
    sessionStorage.clear();
  } catch(e){} return 1 })()`);
}

// The day strips once the free OpenStreetMap lookup has finished its pass:
// while it runs a strip says "Locating ...", and a read in that window sees
// neither the located nor the missing state. Waits, never fails on its own.
export async function routesSettled(s, timeout = 15000) {
  return waitForExpr(s, `!/Locating/.test((document.querySelector('#daysList') || {}).textContent || '')`, { timeout }).catch(() => false);
}

export async function waitReady(s, timeout = 12000) {
  return waitForExpr(s, `window.__TP_BUILD && !!document.querySelector('#board')`, { timeout });
}

// A navigation that ALWAYS re-boots the app. Page.navigate from the app to the
// same URL with a different fragment is treated as a hash change, so boot-time
// paths (share links, deep-linked views) silently do not run; bouncing through
// about:blank forces a real load.
export async function gotoHard(s, url, { settle = 1000 } = {}) {
  await goto(s, 'about:blank', { settle: 150 });
  await goto(s, url, { settle });
  return waitReady(s);
}

// The seed has to be written on the app's own origin, so a page is already
// running the app while we clear and re-seed under it - and that instance can
// still write. `ensureTrip` is the one that bites: seeing no trip where the
// clear just removed one, it creates an empty default and saves it, landing
// AFTER our setItem and replacing the fixture with a trip that has no items.
// A test whose first assertion needs an item then fails; one that only counts
// rendered cards passes, which is what made this intermittent and confusing.
//
// So the seed is verified against what the REBOOTED app actually holds, and
// re-applied if it was clobbered. Verifying is not optional politeness here:
// re-reading the key we just wrote proves nothing, because the clobber lands
// between the write and the reload.
// Two halves, and BOTH matter. The localStorage half catches an ensureTrip
// clobber. The rendered half (#tripSelect showing the fixture's name) catches
// the sneakier failure: a same-URL navigation that never re-booted the app,
// which leaves the fixture perfectly intact in localStorage while the RUNNING
// instance still holds pre-seed closure state (empty venue/geo caches, the
// default trip). Re-reading localStorage cannot detect that one - the page
// itself has to prove it rendered the seed.
const seedCountExpr = (want, name) => `(() => {
  try {
    const db = JSON.parse(localStorage.getItem(${JSON.stringify(LS_KEY)}) || 'null');
    if (!db || !Array.isArray(db.trips)) return ${want} === -1;
    const t = db.trips.find(x => x.id === db.activeTripId) || db.trips[0];
    if (!t || t.items.length !== ${want}) return false;
    const sel = document.getElementById('tripSelect');
    // the option text carries OPTION_PAD after the name, so compare trimmed
    const shown = sel && sel.selectedIndex >= 0
      ? sel.options[sel.selectedIndex].textContent.replace(/[\\s\\u00a0]+$/, '') : '';
    return shown === ${JSON.stringify(name)};
  } catch (e) { return false; }
})()`;

// Everything the app reads at boot, written in one go. `stores` is any other
// trip-planner:* key the fixture needs warm - the geocode and venue caches, for
// instance, which are read into closure state exactly once and cannot be warmed
// afterwards without another full reload.
async function writeSeed(s, db, stores) {
  const payload = { ...(stores || {}) };
  if (db) payload[LS_KEY] = db;
  await evaluate(s, `(() => {
    const p = ${JSON.stringify(JSON.stringify(payload))};
    for (const [k, v] of Object.entries(JSON.parse(p))) localStorage.setItem(k, JSON.stringify(v));
    return 1;
  })()`);
}

// Fresh page on the app with storage reset to exactly `db` (or empty). The
// double navigation matters: storage can only be touched on the app's origin,
// and app state is read at boot, so seed THEN reload.
export async function openApp(cdpPort, base, { db = null, stores = null, hash = '', viewport = [1280, 900], net = defaultNet, settle = 900 } = {}) {
  const s = await newPage(cdpPort);
  await setViewport(s, viewport[0], viewport[1], viewport[0] < 700);
  if (net) await interceptNetwork(s, net);
  await goto(s, base + APP, { settle: 600 });
  await clearTpStorage(s);
  if (db || stores) await writeSeed(s, db, stores);
  // HARD navigation, not a plain goto: Page.navigate from the app to its own
  // URL is exactly the case chromium may treat as not-a-real-load, and
  // waitReady cannot tell the difference (the pre-seed instance also has
  // __TP_BUILD). A boot that silently did not happen leaves the app holding
  // EMPTY closure caches over a perfectly warm localStorage.
  await gotoHard(s, base + APP + hash, { settle });
  if (!db) return s;

  const active = db.trips.find((t) => t.id === db.activeTripId) || db.trips[0];
  const want = active ? active.items.length : 0;
  // Nothing to protect when the fixture is an empty trip anyway: an empty trip
  // is exactly what a clobber would leave behind, so the check cannot tell them
  // apart and re-seeding would loop for nothing.
  if (!want) return s;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (await evaluate(s, seedCountExpr(want, active.name))) return s;
    await writeSeed(s, db, stores);
    await gotoHard(s, base + APP + hash, { settle });
  }
  throw new Error(`openApp: the seeded trip did not survive boot (wanted ${want} items)`);
}

// Second tab onto the SAME storage: no clearing, no seeding.
export async function openTab(cdpPort, base, { hash = '', viewport = [1280, 900], net = defaultNet, settle = 900 } = {}) {
  const s = await newPage(cdpPort);
  await setViewport(s, viewport[0], viewport[1], viewport[0] < 700);
  if (net) await interceptNetwork(s, net);
  await goto(s, base + APP + hash, { settle });
  await waitReady(s);
  return s;
}

// ---------------------------------------------------------------------------
// Reading state back.
export const readDb = (s) => evaluate(s, `JSON.parse(localStorage.getItem(${JSON.stringify(LS_KEY)}) || 'null')`);
// The trip THIS PAGE has open. Which trip is open is navigation kept on the
// device (2026-09-12 audit, T-2): the synced value's activeTripId no longer
// follows a switch, so "which trip is on screen" is read off the picker.
export const openTripIdOf = (s) => evaluate(s, `document.getElementById('tripSelect').value`);
export async function activeTripOf(s) {
  const db = await readDb(s);
  if (!db || !Array.isArray(db.trips)) return null;
  const id = await openTripIdOf(s);
  return db.trips.find((t) => t.id === id) || null;
}
export const rowCount = (s) => evaluate(s, `document.querySelectorAll('#board .tp-row').length`);
export const overlayOpenId = (s) => evaluate(s, `(()=>{const o=[...document.querySelectorAll('.overlay.open')]; return o.length? o[o.length-1].id : null})()`);
export const toastText = (s) => evaluate(s, `[...document.querySelectorAll('#toasts .toast')].map(t=>t.textContent).join(' | ')`);
export const tpErrors = cleanErrors;

// ---------------------------------------------------------------------------
// UI drivers.
export async function openMenu(s) {
  if (await evaluate(s, `document.getElementById('tripMenu').classList.contains('open')`)) return true;
  await clickSel(s, '#tripMenuBtn', { settle: 350 });
  return evaluate(s, `document.getElementById('tripMenu').classList.contains('open')`);
}
export async function menuAct(s, act, settle = 600) {
  await openMenu(s);
  return clickSel(s, `.tp-menu-panel [data-act="${act}"]`, { settle });
}
export const menuState = (s) => evaluate(s, `Object.fromEntries([...document.querySelectorAll('.tp-menu-panel [data-act]')].map(b=>[b.dataset.act, b.disabled]))`);

export async function openAddItem(s) {
  await clickSel(s, '#addBtn', { settle: 400 });
  return evaluate(s, `document.getElementById('itemOverlay').classList.contains('open')`);
}

// Fills the item form. Only the fields passed are touched.
export async function fillItem(s, f) {
  if (f.type) await clickSel(s, `#typePicker [data-type="${f.type}"]`, { settle: 250 });
  const map = {
    title: '#inTitle', place: '#inLocation', start: '#inStart', end: '#inEnd',
    time: '#inTime', arrDate: '#inArrDate', arrTime: '#inArrTime', status: '#inStatus',
    cost: '#inCost', currency: '#inCostCurrency', costNote: '#inCostNote',
    confirmation: '#inConfirmation', bookBy: '#inBookBy', details: '#inDetails',
  };
  for (const [k, sel] of Object.entries(map)) {
    if (f[k] !== undefined) await setValue(s, sel, String(f[k]));
  }
}

export async function saveItem(s, settle = 700) {
  await clickSel(s, '#itemSaveBtn', { settle });
  return !(await evaluate(s, `document.getElementById('itemOverlay').classList.contains('open')`));
}

export async function addItemViaUi(s, f) {
  if (!(await openAddItem(s))) return false;
  await fillItem(s, f);
  return saveItem(s);
}

// The timeline folds items into collapsible stay/day groups; a nested row is
// unreachable until its group is open. Clicks re-render the board, so the
// toggle list is re-queried every pass (stale coordinates are the classic
// probe trap here).
export async function expandTimeline(s) {
  for (let i = 0; i < 15; i++) {
    const clicked = await clickSel(s, '.tl-toggle[aria-expanded="false"]', { settle: 350 });
    if (!clicked) return true;
  }
  return !(await evaluate(s, `!!document.querySelector('.tl-toggle[aria-expanded="false"]')`));
}

export async function switchView(s, view, settle = 900) {
  const id = { timeline: '#viewTimeline', days: '#viewDays', map: '#viewMap' }[view];
  await clickSel(s, id, { settle });
  return evaluate(s, `document.querySelector(${JSON.stringify(id)}).classList.contains('on')`);
}

// Google ratings on the Timeline/Days rows are on demand (2026-09-28): a row
// is looked up only when its "Check rating" is pressed, or when the toolbar's
// "Load all Google ratings" is pressed and its quota warning confirmed. A
// block that tests what a resolved row paints (a rating, hours, a stay's
// location check, Places-grade distances) does the bulk load for the view
// showing, exactly as a traveller would. One-shot, not a mode: a row drawn
// later (another view, a new item) needs it again. Returns the number the
// warning offered, 0 when there was nothing left to load.
export async function loadAllRatings(s, settle = 400) {
  await clickSel(s, '#ratingsLoadAll', { settle: 250 });
  const offered = await evaluate(s, `(() => {
    const o = document.getElementById('confirmOverlay');
    if (!o || !o.classList.contains('open')) return 0;
    const m = /\\((\\d+)\\)/.exec(document.getElementById('confirmYes').textContent || '');
    return m ? Number(m[1]) : -1;
  })()`);
  if (offered) await clickSel(s, '#confirmYes', { settle });
  return offered;
}

export const escape = (s) => pressKey(s, 'Escape', 'Escape', 27);
export const ctrlKey = (s, key, keyCode) => pressKey(s, key, 'Key' + key.toUpperCase(), keyCode, 2);

// ---------------------------------------------------------------------------
// Share links: built with the app's own primitives (TripLogic is on window),
// so the payload is byte-compatible with what shareTrip() produces without
// touching the clipboard, which headless Chrome cannot grant.
export async function buildShareHash(s, tripObj) {
  const b64 = await evalAsync(s, `(async () => {
    const json = JSON.stringify({ version: 1, trip: TripLogic.slimTripForShare(${JSON.stringify(tripObj)}) });
    const cs = new CompressionStream('deflate');
    const w = cs.writable.getWriter(); w.write(new TextEncoder().encode(json)); w.close();
    const ab = await new Response(cs.readable).arrayBuffer();
    return TripLogic.bytesToBase64url(new Uint8Array(ab));
  })()`);
  return (b64 && !b64.__evalError) ? '#share=' + b64 : null;
}

export { closePage, goto, evaluate, evalAsync, waitForExpr, clickSel, setValue, pressKey, setViewport, screenshot, sleep };
