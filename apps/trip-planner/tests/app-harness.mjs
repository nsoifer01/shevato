// The shipped js/app.js, booted in a small fake browser for node:test.
//
// app.js is a 13,000-line browser IIFE with no exports, and for months the
// decisions that live only there (which trip a dialog writes to, what a sync
// delivery does to the trip on screen, what a shared view may do) could be
// pinned by the browser suite alone. This evaluates the REAL source, the way
// sync-system/tests/tab-sync.test.mjs evaluates tab-sync.js, and drives it
// through the same listeners a click would reach. Nothing here copies app logic.
//
// What the fake DOM is: every `$('#id')` is one stable element that remembers
// listeners, classes, values and innerHTML strings. It does not parse markup,
// so a test observes what the app WROTE (storage, the innerHTML it assigned,
// the toasts it appended), never layout. Timers never fire on their own
// (`runTimers()` runs them), fetch is recorded and refused, and the device is
// offline, so a run is deterministic and never touches the network. A test
// that passes `online: true` with its own `fetch` answers every request itself.
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const src = (name) => readFileSync(fileURLToPath(new URL(`../js/${name}`, import.meta.url)), 'utf8');
const LOGIC_SRC = src('trip-logic.js');
const APP_SRC = src('app.js');
// The shared JSON export/import helper index.html loads before app.js.
const JSON_FILE_SRC = readFileSync(fileURLToPath(new URL('../../../assets/js/json-file.js', import.meta.url)), 'utf8');

// Node has File and Blob but no FileReader; this one reads through Blob.text()
// and reports the way a browser's does (onload with `result`, or onerror).
class FakeFileReader {
  readAsText(blob) {
    Promise.resolve().then(() => blob.text()).then(
      (text) => { this.result = text; if (this.onload) this.onload({ target: this }); },
      (err) => { this.error = err; if (this.onerror) this.onerror({ target: this }); },
    );
  }
}

export const LS_KEY = 'trip-planner:v1';

/** One device's localStorage. Two tabs of one browser share one of these. */
export function makeStorage(init = {}) {
  const map = new Map(Object.entries(init).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return {
    map,
    get: (k) => (map.has(k) ? map.get(k) : null),
    json: (k) => JSON.parse(map.get(k) || 'null'),
  };
}

function classList() {
  const set = new Set();
  return {
    add: (...c) => c.forEach((x) => set.add(x)),
    remove: (...c) => c.forEach((x) => set.delete(x)),
    contains: (c) => set.has(c),
    toggle: (c, force) => {
      const on = force === undefined ? !set.has(c) : !!force;
      if (on) set.add(c); else set.delete(c);
      return on;
    },
  };
}

function event(type, el, init) {
  return { type, target: el, currentTarget: el, preventDefault() {}, stopPropagation() {}, key: '', ...init };
}

function makeElement(key = '') {
  const listeners = {};
  const kids = new Map();
  const attrs = {};
  const el = {
    key, id: key.startsWith('#') ? key.slice(1) : '',
    listeners, children: [], dataset: {}, style: {}, classList: classList(), options: [],
    value: '', textContent: '', innerHTML: '', className: '', title: '', hidden: false, disabled: false, checked: false,
    scrollTop: 0, scrollLeft: 0, offsetParent: null, files: [],
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    removeEventListener() {},
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return k in attrs ? attrs[k] : null; },
    removeAttribute(k) { delete attrs[k]; },
    hasAttribute(k) { return k in attrs; },
    querySelector(sel) { if (!kids.has(sel)) kids.set(sel, makeElement(sel)); return kids.get(sel); },
    querySelectorAll() { return []; },
    closest() { return null; },
    contains() { return false; },
    matches() { return false; },
    appendChild(c) { el.children.push(c); return c; },
    insertBefore(c) { el.children.push(c); return c; },
    append(...c) { el.children.push(...c); },
    prepend(...c) { el.children.unshift(...c); },
    insertAdjacentHTML() {},
    replaceChildren() { el.children.length = 0; },
    remove() {},
    focus() {}, blur() {}, select() {}, scrollIntoView() {}, scrollTo() {}, showPicker() {}, requestSubmit() {},
    getBoundingClientRect: () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    // A programmatic click on a disabled control does nothing, as in a browser.
    click() { if (!el.disabled) el.dispatch('click'); },
    dispatch(type, init) {
      const ev = event(type, el, init);
      return (listeners[type] || []).slice().map((fn) => fn(ev));
    },
    // what the app's own code dispatches (a combobox echoes `input` after a pick)
    dispatchEvent(ev) { el.dispatch(ev.type, ev); return true; },
  };
  return el;
}

/**
 * A button-like event target whose `closest(selector)` answers for the exact
 * selector strings the handler under test asks for.
 */
export function target({ dataset = {}, matches = [], closest = {} } = {}) {
  const el = makeElement();
  Object.assign(el.dataset, dataset);
  el.closest = (sel) => (sel in closest ? closest[sel] : (matches.includes(sel) ? el : null));
  return el;
}

/**
 * Boot app.js against `storage` (a makeStorage()). Returns drivers and probes.
 * `hash` boots a share link or a view; call `until()` for the async share boot.
 */
/**
 * The PREVIOUS production build (88, origin/master ccf3c16d), stored gzipped
 * under fixtures/legacy so a test can boot the code a device still running
 * the old copy really runs, against the same storage as the new one.
 */
export function legacySources() {
  const gz = (name) => gunzipSync(readFileSync(fileURLToPath(new URL(`./fixtures/legacy/${name}`, import.meta.url)))).toString('utf8');
  return { logic: gz('trip-logic-build88.js.gz'), app: gz('app-build88.js.gz') };
}

export function bootApp({ storage = makeStorage(), hash = '', sources = null, fetch: fetchImpl = null, online = false, clock = null } = {}) {
  const elements = new Map();
  const $ = (sel) => { if (!elements.has(sel)) elements.set(sel, makeElement(sel)); return elements.get(sel); };
  // index.html ships the panel hidden; the fake has no markup to read it from
  $('#assistPanel').hidden = true;

  const writes = [];
  const localStorage = {
    getItem: (k) => storage.get(k),
    setItem: (k, v) => { storage.map.set(k, String(v)); writes.push(k); },
    removeItem: (k) => { storage.map.delete(k); writes.push(k); },
    key: (i) => [...storage.map.keys()][i] ?? null,
    get length() { return storage.map.size; },
  };

  const clipboard = []; // every text the app copied, in order
  // Every file the app handed to the browser: the anchor's download name and
  // its object URL (read back with downloadText()).
  const downloads = [];
  const timers = [];
  const fetches = [];
  const errors = [];
  const winListeners = {};
  const body = makeElement('body');
  const document = {
    body, head: makeElement('head'), activeElement: null, baseURI: 'http://localhost/apps/trip-planner/',
    querySelector: $,
    getElementById: (id) => $('#' + id),
    querySelectorAll: (sel) => (sel === '.overlay.open'
      ? [...elements.values()].filter((e) => /Overlay$/.test(e.key) && e.classList.contains('open'))
      : []),
    createElement: (tag) => {
      const el = makeElement();
      if (String(tag).toLowerCase() === 'a') el.click = () => { downloads.push({ filename: el.download, href: el.href, attached: body.children.includes(el) }); };
      return el;
    },
    createTextNode: (t) => ({ textContent: t }),
    addEventListener() {},
    contains: () => false,
    elementFromPoint: () => null,
  };
  const window = {
    innerWidth: 1280, innerHeight: 900, scrollY: 0,
    addEventListener(type, fn) { (winListeners[type] ||= []).push(fn); },
    removeEventListener() {},
    dispatchEvent() {},
    scrollTo() {},
    prompt() {},
  };
  const globals = {
    window, document, localStorage,
    navigator: { onLine: online, clipboard: { writeText: async (t) => { clipboard.push(String(t)); } } },
    location: { hash, search: '', pathname: '/apps/trip-planner/', href: 'http://localhost/apps/trip-planner/' + hash, hostname: 'localhost', reload() {} },
    history: { replaceState() {} },
    performance: { now: () => 0 },
    CSS: { escape: (s) => String(s) },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: () => 0,
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    clearTimeout() {},
    setInterval: () => 0,
    clearInterval() {},
    queueMicrotask,
    console: { log() {}, info() {}, debug() {}, warn() {}, error: (...a) => errors.push(a.map(String).join(' ')) },
    // `fetchImpl`, when a test passes one, answers instead (and sees the body);
    // every URL is recorded either way
    fetch: (url, init) => { fetches.push(String(url)); return fetchImpl ? fetchImpl(String(url), init) : Promise.reject(new Error('offline in tests')); },
    getComputedStyle: () => ({}),
    crypto: globalThis.crypto, Intl, URL, URLSearchParams, TextEncoder, TextDecoder, AbortController,
    Blob, Response, atob, btoa, structuredClone, CompressionStream, DecompressionStream,
    File, FileReader: FakeFileReader, Event,
  };
  // `clock` ({ now }): the page's Date reads it, so a test can keep a page open
  // for days without waiting for them
  if (clock) {
    globals.Date = class extends Date {
      constructor(...a) { if (a.length) super(...a); else super(clock.now); }
      static now() { return clock.now; }
    };
  }
  Object.assign(window, globals);
  const ctx = vm.createContext(globals);
  vm.runInContext(JSON_FILE_SRC, ctx, { filename: 'json-file.js' });
  window.ShevatoJsonFile = ctx.ShevatoJsonFile;
  vm.runInContext(sources ? sources.logic : LOGIC_SRC, ctx, { filename: 'trip-logic.js' });
  vm.runInContext(sources ? sources.app : APP_SRC, ctx, { filename: 'app.js' });

  const fireWindow = (type, init) => (winListeners[type] || []).slice().map((fn) => fn({ type, ...init }));

  return {
    $, storage, writes, fetches, errors, clipboard, downloads,
    /** The text of a file the app downloaded (by index into `downloads`). */
    async downloadText(i) {
      const { resolveObjectURL } = await import('node:buffer');
      return resolveObjectURL(downloads[i].href).text();
    },
    /** Pick `file` in the Import JSON file input, as the change event delivers it. */
    async pickImportFile(file) {
      const input = { files: file ? [file] : [], value: 'C:\\fakepath\\x.json' };
      await Promise.all($('#importFile').dispatch('change', { target: input }));
      return input;
    },
    /** Dispatch `type` on `$(sel)` and wait for any async listener. */
    async fire(sel, type, init) { await Promise.all($(sel).dispatch(type, init)); },
    /** A trip-menu row, as a click on the menu panel reaches it. */
    async menu(act) {
      const btn = target({ dataset: { act }, matches: ['button[data-act]'] });
      await Promise.all($('#tripMenu').querySelector('.tp-menu-panel').dispatch('click', { target: btn }));
    },
    /** A button inside a Days-view day card. */
    async dayAct(act, date) {
      const btn = target({ dataset: { act, date }, matches: ['button[data-act]'] });
      await Promise.all($('#daysList').dispatch('click', { target: btn }));
    },
    /** A row of the phone "More" menu, which proxies a click to the real control. */
    async moreRow(proxy) {
      const row = target({ dataset: { proxy }, matches: ['button'] });
      await Promise.all($('#tbMoreMenu').dispatch('click', { target: row }));
    },
    /** This device's sync layer delivering a value another device wrote. */
    deliverRemote(key, value) {
      storage.map.set(key, typeof value === 'string' ? value : JSON.stringify(value));
      fireWindow('localStorageSync', { detail: { key, source: 'remote' } });
    },
    /** The native cross-tab `storage` event, for a key another tab wrote. */
    storageEvent(key) { fireWindow('storage', { key, newValue: storage.get(key) }); },
    /** The trip the picker shows as selected on this page. */
    openTripId() {
      const m = /<option value="([^"]*)" selected>/.exec($('#tripSelect').innerHTML);
      return m ? m[1] : null;
    },
    overlayOpen: (sel) => $(sel).classList.contains('open'),
    bodyHas: (cls) => body.classList.contains(cls),
    toasts: () => $('#toasts').children.map((t) => String(t.innerHTML).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()),
    /** Proposal cards the app appended anywhere under `$(sel)`, in order. */
    proposalCards(sel) {
      const out = [];
      const walk = (el) => {
        for (const c of el.children || []) {
          if (/(^|\s)assist-proposal(\s|$)/.test(c.className || '')) out.push(c);
          walk(c);
        }
      };
      walk($(sel));
      return out;
    },
    runTimers() { while (timers.length) timers.shift()(); },
    /** Let promise chains already started run out (a bounded number of turns, no clock). */
    async settle(turns = 50) { for (let i = 0; i < turns; i++) await new Promise((r) => setImmediate(r)); },
    /**
     * Resolve once `pred()` holds, turning the event loop; never a fixed sleep.
     * Bounded by wall time, not by turns: a share link boots through
     * DecompressionStream, which runs on libuv's thread pool, and 500 turns
     * came to about 13 ms, so a loaded machine gave up while the inflate was
     * still queued (19 of 40 concurrent runs failed).
     */
    async until(pred, what = 'condition', timeoutMs = 10000) {
      const deadline = performance.now() + timeoutMs;
      while (performance.now() < deadline) {
        if (pred()) return;
        await new Promise((r) => setImmediate(r));
      }
      if (pred()) return;
      throw new Error(`timed out waiting for ${what}`);
    },
  };
}

// ---- fixtures ------------------------------------------------------------

export function item(over = {}) {
  return {
    id: over.id || `i-${Math.random().toString(36).slice(2, 9)}`,
    type: 'activity', title: 'Untitled', location: '', startDate: '2027-06-10', endDate: '',
    startTime: '', endTime: '', status: 'to-book', cost: null, costNote: '', details: '',
    createdAt: '2027-01-01T00:00:00.000Z',
    ...over,
  };
}

export function trip(id, name, items = []) {
  return { id, name, currency: 'USD', items };
}

export function dbOf(trips, activeTripId = trips[0] && trips[0].id) {
  return { version: 1, activeTripId, trips };
}
