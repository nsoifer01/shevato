// JSON export / import with REAL downloads and REAL file selection, in
// Chromium, Firefox and WebKit, on a desktop and a phone-sized viewport.
//
//   npm run test:cross-browser
//
// The CDP harness (tests/browser/suites/json-transfer.mjs) captures a file at
// the anchor's click, so it cannot see whether an engine actually saves it.
// Here Playwright's `download` event hands back the file the engine wrote, and
// its name and bytes are checked; imports go through the engine's own file
// chooser (`filechooser` + setFiles), including a cancelled one. For each app:
// export twice (both files valid, distinct names, storage untouched), wipe,
// import the file, accept the app's confirmation, RELOAD, and compare storage
// with the seed. Last, the sync engine's "Download the saved copy" is pressed
// with a real click on FPL Planner, a page that loads the shared helper only
// on demand, so the download starts after an asynchronous import.
//
// Third-party requests are answered from the CDP harness's mirror
// (tests/browser/vendor/third-party/), so the sync engine and Firebase SDK
// load exactly as they do there, and nothing reaches a real service.
// Engine availability follows smoke.test.mjs: a missing Firefox or WebKit is a
// skip on a developer machine and a failure under CROSS_BROWSER_REQUIRE=1 (CI);
// Chromium is optional everywhere.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { thirdPartyResponse } from '../browser/third-party.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
// smoke.test.mjs uses 8215; this file gets its own so both can run at once.
const PORT = Number(process.env.CROSS_BROWSER_JSON_PORT || 8216);
// CROSS_BROWSER_JSON_BASE runs the same checks against a deployed copy (a PR's
// DEV draft) instead of a local server.
const REMOTE = process.env.CROSS_BROWSER_JSON_BASE ? process.env.CROSS_BROWSER_JSON_BASE.replace(/\/$/, '') : '';
const BASE = REMOTE || `http://127.0.0.1:${PORT}`;
const REQUIRE_ENGINES = process.env.CROSS_BROWSER_REQUIRE === '1';

const NAME = (app, data = '') => new RegExp(`^${app}${data ? `-${data}` : ''}-\\d{4}-\\d{2}-\\d{2}_\\d{2}-\\d{2}-\\d{2}(-\\d+)?\\.json$`);
const day = (n) => `2026-11-${String(n).padStart(2, '0')}`;

const APPS = [
  {
    app: 'football-h2h', path: '/apps/football-h2h/', ready: () => Array.isArray(window.games),
    seed: {
      footballH2HGames: [
        { id: 1, gameNumber: 1, player1Goals: 3, player2Goals: 1, penaltyWinner: null, dateTime: '2026-11-01T10:00:00.000Z' },
        { id: 2, gameNumber: 2, player1Goals: 2, player2Goals: 2, penaltyWinner: 2, dateTime: '2026-11-02T10:00:00.000Z' },
      ],
      footballH2HPlayers: { player1: 'Alex', player2: 'Sam' },
      footballH2HPlayerIcons: { player1: '🦁', player2: '🐺' },
    },
    dataKeys: ['footballH2HGames', 'footballH2HPlayers', 'footballH2HPlayerIcons'],
    open: (p) => p.click('#sidebar-toggle'),
    exportSel: '#sidebar-action-buttons .export-btn', importSel: '#sidebar-action-buttons .import-btn',
    // the "Export Complete" modal names the file; OK closes it, as a person would
    afterExport: (p) => p.click('#ok-btn'),
    accept: (p) => p.click('#confirm-btn'),
    same: (st, seed) => JSON.stringify(st.footballH2HGames.map((g) => [g.id, g.player1Goals, g.player2Goals, g.penaltyWinner]))
      === JSON.stringify(seed.footballH2HGames.map((g) => [g.id, g.player1Goals, g.player2Goals, g.penaltyWinner]))
      && JSON.stringify(st.footballH2HPlayers) === JSON.stringify(seed.footballH2HPlayers)
      && JSON.stringify(st.footballH2HPlayerIcons) === JSON.stringify(seed.footballH2HPlayerIcons),
  },
  {
    // gymApp exists a moment before the app's own first route (#home); a click
    // into Settings inside that window is undone by it, so wait for the route
    app: 'gym-tracker', path: '/apps/gym-tracker/', ready: () => !!window.gymApp && /^#\w/.test(window.location.hash),
    seed: {
      gymTrackerOnboardingSeen: 'true',
      gymTrackerPrograms: [{ id: 900001, name: 'XB Push', description: '', exercises: [{ exerciseId: 3, exerciseName: 'Barbell Bench Press', sets: [{ repsMin: 8, repsMax: 10 }], restSeconds: 60, restAfterSeconds: 60, notes: '', order: 0, groupId: null }], restMode: 'custom', uniformRestSeconds: 60, scheduleDays: [], createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-01T10:00:00.000Z' }],
      gymTrackerSessions: [{ id: 900101, programId: 900001, workoutDayName: 'XB Push', date: day(1), startTime: `${day(1)}T10:00:00.000Z`, endTime: `${day(1)}T10:30:00.000Z`, completed: true, sessionUnit: 'kg', unitsCanonical: true, timestamp: `${day(1)}T10:00:00.000Z`, exercises: [{ exerciseId: 3, exerciseName: 'Barbell Bench Press', targetSets: 1, targetReps: 8, sets: [{ weight: 70, reps: 8, completed: true, slot: 0, duration: 0 }], completed: true }] }],
    },
    dataKeys: ['gymTrackerPrograms', 'gymTrackerSessions'],
    open: async (p, mobile) => {
      if (mobile) { await p.click('.bottom-nav [data-view="more"]'); await p.click('#more-view [data-view="settings"]'); }
      else await p.click('.nav-links .nav-link[data-view="settings"]');
    },
    exportSel: '#export-data-btn', importSel: '#import-data-btn',
    accept: (p) => p.click('#import-mode-merge'),
    same: (st, seed) => JSON.stringify(st.gymTrackerPrograms.map((x) => [x.id, x.name])) === JSON.stringify(seed.gymTrackerPrograms.map((x) => [x.id, x.name]))
      && JSON.stringify(st.gymTrackerSessions.map((x) => [x.id, x.date, x.exercises[0].sets[0].weight])) === JSON.stringify([[900101, day(1), 70]]),
  },
  {
    app: 'maptap-rivals', path: '/apps/maptap-rivals/', ready: () => !!document.querySelector('#export-btn'),
    seed: {
      maptapRivalsMe: 'XB Me',
      maptapRivalsRivals: [{ id: 'r1', name: 'Bob', color: '#e74c3c', icon: '🦊', createdAt: 1700000000000, maptapUsername: '' }],
      maptapRivalsGames: [{ id: 'gr1', rivalId: 'r1', date: day(1), note: '', myScores: [50, 60, 70, 80, 90], theirScores: [40, 50, 60, 70, 80], myScore: 760, theirScore: 660, createdAt: 1700000000000 }],
    },
    dataKeys: ['maptapRivalsRivals', 'maptapRivalsGames', 'maptapRivalsMe', 'maptapRivalsDays'],
    open: async () => {},
    exportSel: '#export-btn', importSel: '#import-btn',
    accept: async () => {}, // its confirm() is a native dialog, accepted by the page's dialog handler
    same: (st, seed) => JSON.stringify(st.maptapRivalsRivals.map((r) => [r.id, r.name])) === JSON.stringify(seed.maptapRivalsRivals.map((r) => [r.id, r.name]))
      && JSON.stringify(st.maptapRivalsGames.map((g) => [g.rivalId, g.date, JSON.stringify(g.myScores)])) === JSON.stringify([['r1', day(1), '[50,60,70,80,90]']])
      && /XB Me/.test(String(st.maptapRivalsMe)),
  },
  {
    app: 'mario-kart', path: '/apps/mario-kart/', ready: () => typeof window.getStorageKey === 'function', data: 'mk8-deluxe',
    seed: { marioKartRaces: [{ id: 'mk-xb-1', date: day(1), timestamp: '10:00:00 CDT', player1: 1, player2: 2, player3: 3, player4: null }] },
    dataKeys: ['marioKartRaces'],
    open: (p) => p.click('#sidebar-toggle'),
    exportSel: '#sidebar-action-buttons .export-btn', importSel: '#sidebar-action-buttons .import-btn',
    accept: (p) => p.click('#confirm-import'),
    same: (st) => JSON.stringify(st.marioKartRaces.map((r) => [r.id, r.date, r.player1, r.player2, r.player3])) === JSON.stringify([['mk-xb-1', day(1), 1, 2, 3]]),
  },
  {
    app: 'trip-planner', path: '/apps/trip-planner/', ready: () => !!document.querySelector('#tripMenuBtn'), data: 'porto-weekend',
    seed: {
      'trip-planner:v1': { version: 1, activeTripId: 'xb-trip', trips: [{ id: 'xb-trip', name: 'Porto weekend', currency: 'EUR', items: [{ id: 'xb-1', type: 'activity', title: 'Ribeira walk', location: 'Porto', startDate: '2027-03-05', endDate: '', startTime: '10:00', endTime: '', status: 'to-book', cost: null, costNote: '', details: '', createdAt: '2026-11-01T00:00:00.000Z' }] }] },
    },
    dataKeys: ['trip-planner:v1'],
    menu: async (p, act) => { await p.click('#tripMenuBtn'); await p.click(`#tripMenu [data-act="${act}"]`); },
    open: async () => {},
    accept: async () => {},
    same: (st) => {
      const t = (st['trip-planner:v1'].trips || []).filter((x) => x.name === 'Porto weekend');
      return t.length === 1 && JSON.stringify(t[0].items.map((i) => [i.title, i.startDate])) === JSON.stringify([['Ribeira walk', '2027-03-05']]);
    },
  },
];

let server;
const httpOk = (url) => new Promise((resolve) => {
  const req = http.get(url, (res) => { res.resume(); resolve((res.statusCode || 0) < 500); });
  req.on('error', () => resolve(false));
  req.setTimeout(1500, () => { req.destroy(); resolve(false); });
});

before(async () => {
  if (REMOTE) return;
  server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: REPO, stdio: 'ignore' });
  const start = Date.now();
  while (!(await httpOk(`${BASE}/home.html`))) {
    if (Date.now() - start > 20000) throw new Error('static server never came up');
    await new Promise((r) => setTimeout(r, 250));
  }
});
after(() => { try { server && server.kill(); } catch { /* already gone */ } });

// Firefox and WebKit are what the weekly job installs and requires. Chromium
// runs where it is installed (a developer machine) and is never required: the
// CDP suite covers it on every PR.
const OPTIONAL_ENGINES = new Set(['chromium']);

async function launch(t, engine) {
  let pw;
  try { pw = await import('playwright'); } catch { throw new Error('playwright is not installed. Run: npm install && npx playwright install'); }
  try { return await pw[engine].launch({ headless: true }); } catch (e) {
    const why = String(e.message).split('\n')[0];
    if (REQUIRE_ENGINES && !OPTIONAL_ENGINES.has(engine)) throw new Error(`${engine} is REQUIRED here and could not launch: ${why}`);
    t.skip(`${engine} cannot launch here: ${why}`);
    return null;
  }
}

async function context(browser, engine, mobile) {
  const ctx = await browser.newContext({
    acceptDownloads: true,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
    // Firefox has no mobile emulation; it gets the phone-sized viewport alone.
    ...(mobile && engine !== 'firefox' ? { isMobile: true, hasTouch: true } : {}),
  });
  await ctx.route('**/*', (route) => {
    if (route.request().url().startsWith(BASE)) return route.continue();
    const r = thirdPartyResponse(route.request().url());
    if (r === null) return route.continue();
    if (r === 'fail') return route.abort();
    return route.fulfill({ status: r.status, contentType: r.contentType, body: r.body, headers: { ...(r.headers || {}), 'Access-Control-Allow-Origin': '*' } });
  });
  return ctx;
}

const readKeys = (page, keys) => page.evaluate((ks) => {
  const o = {};
  for (const k of ks) { const v = localStorage.getItem(k); try { o[k] = v === null ? null : JSON.parse(v); } catch { o[k] = v; } }
  return o;
}, keys);

async function boot(page, A) {
  await page.goto(BASE + A.path, { waitUntil: 'load' });
  await page.waitForFunction(A.ready, null, { timeout: 20000 });
}

// One real download: the engine's file on disk, its suggested name and text.
async function download(page, press) {
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), press()]);
  const file = await dl.path();
  return { name: dl.suggestedFilename(), file, text: await readFile(file, 'utf8') };
}

async function roundTrip(browser, engine, mobile, A) {
  const ctx = await context(browser, engine, mobile);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  try {
    await page.goto(BASE + A.path, { waitUntil: 'load' });
    await page.evaluate((seed) => {
      for (const k of Object.keys(localStorage)) localStorage.removeItem(k);
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
    }, A.seed);
    await boot(page, A);
    const before = JSON.stringify(await readKeys(page, A.dataKeys));

    // export, twice: first use and a repeat
    await A.open(page, mobile);
    const press = () => (A.menu ? A.menu(page, 'export-trip') : page.click(A.exportSel));
    const first = await download(page, press);
    if (A.afterExport) await A.afterExport(page);
    const second = await download(page, press);
    for (const f of [first, second]) {
      assert.match(f.name, NAME(A.app, A.data), `${engine} ${A.app}: ${f.name}`);
      assert.equal(JSON.parse(f.text).app, A.app, `${engine} ${A.app}: the saved file is JSON marked with its app`);
    }
    assert.notEqual(first.name, second.name, `${engine} ${A.app}: two exports never share a name`);
    assert.equal(first.text.length > 20, true);
    assert.equal(JSON.stringify(await readKeys(page, A.dataKeys)), before, `${engine} ${A.app}: exporting changed nothing`);

    // wipe, then a cancelled pick changes nothing
    await page.evaluate((ks) => { for (const k of ks) localStorage.removeItem(k); }, A.dataKeys);
    await boot(page, A);
    const wiped = JSON.stringify(await readKeys(page, A.dataKeys));
    await A.open(page, mobile);
    const pick = () => (A.menu ? A.menu(page, 'import') : page.click(A.importSel));
    let [chooser] = await Promise.all([page.waitForEvent('filechooser'), pick()]);
    await chooser.setFiles([]);
    await page.waitForTimeout(500);
    assert.equal(JSON.stringify(await readKeys(page, A.dataKeys)), wiped, `${engine} ${A.app}: a cancelled pick changes nothing`);

    // the real file, through the engine's chooser
    await boot(page, A);
    await A.open(page, mobile);
    [chooser] = await Promise.all([page.waitForEvent('filechooser'), pick()]);
    await chooser.setFiles(first.file);
    await A.accept(page);
    await page.waitForTimeout(800);

    // persisted: read back after a reload
    await boot(page, A);
    const after = await readKeys(page, A.dataKeys);
    assert.ok(A.same(after, A.seed), `${engine} ${A.app}: restored after reload: ${JSON.stringify(after).slice(0, 200)}`);
    assert.deepEqual(errors.filter((e) => !/firebase|firestore|NetworkError|Failed to fetch|Load failed/i.test(e)), [], `${engine} ${A.app}: page errors`);
  } finally {
    await ctx.close();
  }
}

async function savedCopy(browser, engine) {
  const ctx = await context(browser, engine, false);
  const page = await ctx.newPage();
  try {
    await page.goto(BASE + '/apps/fpl-planner/', { waitUntil: 'load' });
    assert.equal(await page.locator('script[src*="json-file.js"]').count(), 0, 'FPL Planner does not load the helper as a script');
    await page.evaluate(() => localStorage.setItem('shevato:sync-conflict:xb-1', JSON.stringify({ key: 'fplPlannerSettings', value: { horizon: 5 }, reason: 'test', at: '2026-11-30T00:00:00.000Z' })));
    await page.waitForFunction(() => typeof window.__shevatoDownloadConflictCopies === 'function', null, { timeout: 20000 });
    // the conflict notice, as the engine raises it, then a real click on its button
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('syncConflict', { detail: { key: 'fplPlannerSettings', resolution: 'remote-wins', copies: [{ id: 'shevato:sync-conflict:xb-1', key: 'fplPlannerSettings' }] } })));
    const button = page.locator('.sync-banner__action', { hasText: 'Download the saved copy' });
    await button.waitFor({ state: 'visible', timeout: 5000 });
    const uncached = await download(page, () => button.click());
    assert.match(uncached.name, NAME('fpl-planner', 'saved-copy'), `${engine}: ${uncached.name}`);
    assert.equal(JSON.parse(uncached.text)[0].key, 'fplPlannerSettings');
    // second press: the helper is already loaded
    const cached = await download(page, () => button.click());
    assert.match(cached.name, NAME('fpl-planner', 'saved-copy'));
    assert.notEqual(cached.name, uncached.name);
  } finally {
    await ctx.close();
  }
}

for (const engine of ['chromium', 'firefox', 'webkit']) {
  test(`${engine}: JSON export saves real files, import reads them through the file chooser`, { timeout: 600000 }, async (t) => {
    const browser = await launch(t, engine);
    if (!browser) return;
    try {
      for (const mobile of [false, true]) {
        for (const A of APPS) await t.test(`${A.app} ${mobile ? 'phone' : 'desktop'}`, () => roundTrip(browser, engine, mobile, A));
      }
      await t.test('sync "Download the saved copy" after an on-demand helper load', () => savedCopy(browser, engine));
    } finally {
      await browser.close();
    }
  });
}
