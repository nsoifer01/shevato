'use strict';

// Export JSON / Import JSON through the live data layer (dataManager.js and
// backup.js): the file the export writes is fed back on a fresh device.
// Pinned: the standard filename (assets/js/json-file.js), that exporting no
// longer rewrites the auto-backup Restore depends on (or anything else), the
// round trip, and that another app's file is refused by name with nothing
// changed. Expected values are the literal fixture, never the app's output.

process.env.TZ = 'UTC';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { resolveObjectURL } = require('node:buffer');
const { makeContext, loadInto, evalIn, freezeDate, settle } = require('./harness');

const ESCAPE_HTML = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'assets', 'js', 'escape-html.js'), 'utf8');
const QUIET = { log() {}, info() {}, warn() {}, error() {} };

const RACES = [
  { id: 'mk-a', date: '2026-11-01', timestamp: '10:00:00 CDT', player1: 1, player2: 2, player3: 3, player4: null },
  { id: 'mk-b', date: '2026-11-02', timestamp: '11:00:00 CDT', player1: 2, player2: 1, player3: 3, player4: null },
];

function el(id) {
  return {
    id, value: '', innerHTML: '', style: {}, onclick: null, disabled: false, files: [],
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    insertAdjacentHTML() {}, appendChild() {}, focus() {}, setAttribute() {}, remove() {},
  };
}

function device({ stored = null, version = 'mk8d', icons: seedIcons = {} } = {}) {
  const elements = {};
  const messages = [];
  const downloads = [];
  const byId = (id) => { if (!elements[id]) elements[id] = el(id); return elements[id]; };
  const body = { children: [], appendChild(c) { this.children.push(c); }, removeChild() {} };
  const ctx = makeContext({
    console: QUIET, Date: freezeDate('2026-11-30T17:54:06.000Z'), Blob, URL,
    MIN_POSITIONS: 1, MAX_POSITIONS: 12, playerCount: 3,
    updateAchievements: () => {}, createAllBars: () => {}, clearAllVisualizationBars: () => {},
    history: { replaceState() {} }, location: { hash: '' },
    FileReader: class { readAsText(f) { this.onload({ target: { result: f.text } }); } },
    document: {
      getElementById: byId,
      querySelector: (sel) => (sel === '#history-table thead tr' ? byId('thead-row') : null),
      querySelectorAll: () => [],
      createElement: (tag) => {
        const a = el(tag);
        if (tag === 'a') a.click = () => downloads.push({ filename: a.download, href: a.href, attached: body.children.includes(a) });
        return a;
      },
      head: { appendChild() {} },
      body,
      addEventListener() {}, removeEventListener() {},
    },
  });
  ctx.window.MIN_POSITIONS = 1;
  ctx.window.MAX_POSITIONS = 12;
  ctx.window.addEventListener = () => {};
  ctx.window.location = ctx.location;
  vm.runInContext(ESCAPE_HTML, ctx);
  ctx.escapeHtml = ctx.window.escapeHtml;
  const names = { player1: 'Ana', player2: 'Ben', player3: 'Cy', player4: 'Player 4' };
  ctx.window.PlayerNameManager = { get: (k) => names[k], getAll: () => ({ ...names }), set() {}, setAll(n) { Object.assign(names, n); }, subscribe() {}, initialize() {} };
  // the real manager's contract (playerIconManager.js): a map of player key -> data URL
  const icons = {};
  ctx.window.PlayerIconManager = { getAllIcons: () => ({ ...icons }), clearAllIcons() { for (const k of Object.keys(icons)) delete icons[k]; }, setIcon(k, v) { icons[k] = v; } };
  ctx.window.getCurrentGameVersion = () => version;
  ctx.presentModal = ({ html }) => { elements.__modal = { html, open: true }; return { close() { elements.__modal.open = false; } }; };
  for (const f of ['utils.js', 'dataManager.js', 'undoRedo.js', 'playerManager.js', 'dateFilter.js', 'statistics.js', 'main.js', 'backup.js']) loadInto(ctx, f);
  evalIn(ctx, 'playerCount = 3; players = rosterForCount(playerCount)');
  const capture = (msg, isError) => messages.push({ msg, isError: Boolean(isError) });
  ctx.showMessage = capture;
  ctx.window.showMessage = capture;
  Object.assign(icons, seedIcons);
  if (stored) {
    ctx.localStorage.setItem('marioKartRaces', JSON.stringify(stored));
    ctx.loadSavedData();
  }
  const snapshot = () => JSON.stringify(['marioKartRaces', 'marioKartAutoBackup', 'marioKartPlayerNames'].map((k) => ctx.localStorage.getItem(k)));
  return {
    ctx, elements, messages, downloads, snapshot, names, icons,
    fileText: (i) => resolveObjectURL(downloads[i].href).text(),
    stored: () => JSON.parse(ctx.localStorage.getItem('marioKartRaces')),
    async pick(text) {
      const target = { files: [{ text }], value: 'x.json' };
      ctx.importData({ target });
      await settle();
      return target;
    },
    errors: () => messages.filter((m) => m.isError).map((m) => m.msg),
  };
}

test('export: standard filename and payload, and the auto-backup and everything else stay untouched', async () => {
  const d = device({ stored: RACES });
  d.ctx.localStorage.setItem('marioKartAutoBackup', JSON.stringify({ races: [RACES[0]], backupDate: '2026-11-29T00:00:00.000Z' }));
  const before = d.snapshot();
  d.ctx.exportData();
  assert.equal(d.downloads.length, 1);
  assert.equal(d.downloads[0].filename, 'mario-kart-mk8-deluxe-2026-11-30_17-54-06.json');
  assert.ok(d.downloads[0].attached);
  const payload = JSON.parse(await d.fileText(0));
  assert.equal(payload.app, 'mario-kart');
  assert.equal(payload.version, '1.5');
  assert.deepEqual(payload.races.map((r) => r.id), ['mk-a', 'mk-b']);
  assert.deepEqual(payload.playerNames, { player1: 'Ana', player2: 'Ben', player3: 'Cy', player4: 'Player 4' });
  assert.equal(d.snapshot(), before, 'exporting writes nothing, so Restore still brings back the older snapshot');
  assert.match(d.messages.at(-1).msg, /Exported 2 races to mario-kart-mk8-deluxe-2026-11-30_17-54-06\.json/);
  assert.equal(payload.gameVersion, 'mk8d');
});

test('round trip: the export replaces the log on another device, races and ids intact, no duplicates', async () => {
  const from = device({ stored: RACES });
  from.ctx.exportData();
  const to = device({ stored: [{ id: 'mk-old', date: '2026-10-01', timestamp: '09:00:00 CDT', player1: 3, player2: 2, player3: 1, player4: null }] });
  const target = await to.pick(await from.fileText(0));
  assert.equal(target.value, '', 'the input is reset so the same file can be picked again');
  assert.ok(to.elements.__modal && /replace your <strong>1 race<\/strong> with <strong>2 races<\/strong>/.test(to.elements.__modal.html));
  to.elements['confirm-import'].onclick();
  const races = to.stored();
  assert.deepEqual(races.map((r) => [r.id, r.date, r.player1, r.player2, r.player3]), RACES.map((r) => [r.id, r.date, r.player1, r.player2, r.player3]));
});

for (const [label, text, expect] of [
  ['an empty file', '', /^Import failed: That file is empty\. Nothing was changed\.$/],
  ['a JSON array', '[1]', /holds JSON, but not an export/],
  ['a Football H2H export', JSON.stringify({ players: { player1: 'a', player2: 'b' }, games: [] }), /Football H2H export, not a Mario Kart one/],
  ['a Trip Planner backup', JSON.stringify({ app: 'trip-planner', version: 1, trips: [] }), /Trip Planner export/],
]) {
  test(`refused with nothing changed: ${label}`, async () => {
    const d = device({ stored: RACES });
    const before = d.snapshot();
    await d.pick(text);
    assert.match(d.errors().at(-1), expect);
    assert.equal(d.elements.__modal, undefined, 'no confirmation is raised');
    assert.equal(d.snapshot(), before);
  });
}

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('round trip: uploaded player pictures travel with the file (they used to be dropped)', async () => {
  const from = device({ stored: RACES, icons: { player1: PNG } });
  from.ctx.exportData();
  const payload = JSON.parse(await from.fileText(0));
  assert.deepEqual(payload.playerIcons, { player1: PNG });
  const to = device({ stored: RACES });
  await to.pick(JSON.stringify(payload));
  assert.match(to.elements.__modal.html, /The player names, symbols and pictures are replaced with the file's too\./);
  to.elements['confirm-import'].onclick();
  assert.deepEqual({ ...to.icons }, { player1: PNG });
});

test('imported pictures: only uploaded-image data URLs for player1..4 are accepted', async () => {
  const to = device({ stored: RACES });
  await to.pick(JSON.stringify({ races: RACES, playerIcons: { player1: PNG, player2: 'javascript:alert(1)', player3: 'https://x.test/a.png', player9: PNG, player4: 'data:text/html;base64,PHA+' } }));
  to.elements['confirm-import'].onclick();
  assert.deepEqual({ ...to.icons }, { player1: PNG });
});

test('a Mario Kart World file is refused while tracking MK8 Deluxe (and named by its game)', async () => {
  const from = device({ stored: RACES, version: 'mkworld' });
  from.ctx.exportData();
  assert.match(from.downloads[0].filename, /^mario-kart-world-2026-11-30_17-54-06\.json$/);
  const text = await from.fileText(0);
  const to = device({ stored: RACES.slice(0, 1) });
  const before = to.snapshot();
  await to.pick(text);
  assert.match(to.errors().at(-1), /that file holds Mario Kart World races and you are tracking Mario Kart 8 Deluxe\. Switch games first, then import it\. Nothing was changed\./);
  assert.equal(to.elements.__modal, undefined);
  assert.equal(to.snapshot(), before);
  // a file that names no game (every export before this change) goes into the game on screen
  const legacy = JSON.parse(text);
  delete legacy.gameVersion;
  await to.pick(JSON.stringify(legacy));
  assert.ok(to.elements.__modal, 'a legacy file is accepted');
});
