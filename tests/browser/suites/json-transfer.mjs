// JSON export -> import round trip in every app that has one, in a real
// browser, on a desktop (1280) and a phone (390) viewport.
//
// For each app: seed real data, press the app's own Export JSON control,
// capture the file the page hands the browser (name and bytes), wipe the app's
// data, press the app's own Import JSON control with that file, accept the
// app's confirmation, and read storage back against the SEED (never against
// the app's own output). Then import the same file a second time and check
// nothing is duplicated. The file picker is the one thing replaced: a file
// input's click() is answered with the captured file and a `change` event,
// which is what the browser does after a person picks one. Downloads are
// captured at the anchor's click and never reach the disk.
//
// Shared convention under test (assets/js/json-file.js):
//   <app>[-<data>]-YYYY-MM-DD_HH-mm-ss.json, an `app` field in the payload,
//   and exporting changes nothing in storage.
import {
  newPage, closePage, goto, evaluate, evalAsync, waitForExpr, clickSel, setViewport, sleep, cleanErrors,
} from '../cdp.mjs';

const NAME = (app, data = '') => new RegExp(`^${app}${data ? `-${data}` : ''}-\\d{4}-\\d{2}-\\d{2}_\\d{2}-\\d{2}-\\d{2}(-\\d+)?\\.json$`);

const CAPTURE = `(()=>{ if (window.__jt) return 1; window.__jt = { files: [], blobs: {}, alerts: [], next: null };
  const mk = URL.createObjectURL; URL.createObjectURL = function (b) { const u = mk.apply(URL, arguments); window.__jt.blobs[u] = b; return u; };
  const ac = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download) { window.__jt.files.push({ name: this.download, url: this.href, attached: document.contains(this) }); return; }
    return ac.apply(this, arguments); };
  const ic = HTMLInputElement.prototype.click;
  HTMLInputElement.prototype.click = function () {
    if (this.type === 'file' && window.__jt.next) { const dt = new DataTransfer(); dt.items.add(window.__jt.next); window.__jt.next = null;
      this.files = dt.files; this.dispatchEvent(new Event('change', { bubbles: true })); return; }
    return ic.apply(this, arguments); };
  window.confirm = () => true; window.alert = (m) => { window.__jt.alerts.push(String(m)); };
  return 1; })()`;

// Each app: storage seed, how to reach its controls, how to accept its import
// confirmation, and what must come back.
const day = (n) => `2026-11-${String(n).padStart(2, '0')}`;
const GYM_SESSION = (id, date) => ({
  id, programId: 900001, workoutDayName: 'JT Push', date, startTime: `${date}T10:00:00.000Z`, endTime: `${date}T10:30:00.000Z`,
  completed: true, sessionUnit: 'kg', unitsCanonical: true, timestamp: `${date}T10:00:00.000Z`,
  exercises: [{ exerciseId: 3, exerciseName: 'Barbell Bench Press', targetSets: 1, targetReps: 8, sets: [{ weight: 70, reps: 8, completed: true, slot: 0, duration: 0 }], completed: true }],
});
const MT_RIVAL = (id, name) => ({ id, name, color: '#e74c3c', icon: '🦊', createdAt: 1700000000000, maptapUsername: '' });
const MT_GAME = (rivalId, date) => ({ id: `g${rivalId}${date}`, rivalId, date, note: '', myScores: [50, 60, 70, 80, 90], theirScores: [40, 50, 60, 70, 80], myScore: 760, theirScore: 660, createdAt: 1700000000000 });
const TP_ITEM = (id, title, date) => ({ id, type: 'activity', title, location: 'Lisbon', startDate: date, endDate: '', startTime: '10:00', endTime: '', status: 'to-book', cost: null, costNote: '', details: '', createdAt: '2026-11-01T00:00:00.000Z' });

const APPS = [
  {
    app: 'football-h2h', path: '/apps/football-h2h/', ready: 'Array.isArray(window.games)',
    seed: {
      footballH2HGames: [
        { id: 1, gameNumber: 1, player1Goals: 3, player2Goals: 1, penaltyWinner: null, dateTime: '2026-11-01T10:00:00.000Z' },
        { id: 2, gameNumber: 2, player1Goals: 2, player2Goals: 2, penaltyWinner: 2, dateTime: '2026-11-02T10:00:00.000Z' },
      ],
      footballH2HPlayers: { player1: 'Alex', player2: 'Sam' },
      footballH2HPlayerIcons: { player1: '🦁', player2: '🐺' },
    },
    dataKeys: ['footballH2HGames', 'footballH2HPlayers', 'footballH2HPlayerIcons'],
    open: async (s) => { await clickSel(s, '.sidebar-toggle', { settle: 900 }); },
    exportSel: '#sidebar-action-buttons .export-btn', importSel: '#sidebar-action-buttons .import-btn',
    accept: async (s) => (await waitForExpr(s, "!!document.querySelector('#confirm-btn')", { timeout: 5000 })) && clickSel(s, '#confirm-btn', { settle: 700 }),
    check: (st, seed) => JSON.stringify(st.footballH2HGames.map((g) => [g.id, g.player1Goals, g.player2Goals, g.penaltyWinner]))
      === JSON.stringify(seed.footballH2HGames.map((g) => [g.id, g.player1Goals, g.player2Goals, g.penaltyWinner]))
      && JSON.stringify(st.footballH2HPlayers) === JSON.stringify(seed.footballH2HPlayers)
      && JSON.stringify(st.footballH2HPlayerIcons) === JSON.stringify(seed.footballH2HPlayerIcons),
    count: (st) => st.footballH2HGames.length,
  },
  {
    app: 'gym-tracker', path: '/apps/gym-tracker/', ready: "!!window.gymApp && /^#\\w/.test(location.hash)",
    seed: {
      gymTrackerOnboardingSeen: 'true',
      gymTrackerPrograms: [{ id: 900001, name: 'JT Push', description: '', exercises: [{ exerciseId: 3, exerciseName: 'Barbell Bench Press', sets: [{ repsMin: 8, repsMax: 10 }], restSeconds: 60, restAfterSeconds: 60, notes: '', order: 0, groupId: null }], restMode: 'custom', uniformRestSeconds: 60, scheduleDays: [], createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-01T10:00:00.000Z' }],
      gymTrackerSessions: [GYM_SESSION(900101, day(1)), GYM_SESSION(900102, day(2))],
    },
    dataKeys: ['gymTrackerPrograms', 'gymTrackerSessions'],
    open: async (s, mobile) => {
      if (mobile) { await clickSel(s, '.bottom-nav [data-view="more"]', { settle: 700 }); await clickSel(s, '#more-view [data-view="settings"]', { settle: 900 }); }
      else await clickSel(s, '.nav-links .nav-link[data-view="settings"]', { settle: 900 });
    },
    exportSel: '#export-data-btn', importSel: '#import-data-btn',
    accept: async (s) => (await waitForExpr(s, "!!document.querySelector('#import-mode-modal.active #import-mode-merge')", { timeout: 5000 })) && clickSel(s, '#import-mode-merge', { settle: 900 }),
    check: (st, seed) => JSON.stringify(st.gymTrackerPrograms.map((p) => [p.id, p.name])) === JSON.stringify(seed.gymTrackerPrograms.map((p) => [p.id, p.name]))
      && JSON.stringify(st.gymTrackerSessions.map((x) => [x.id, x.date, x.exercises[0].sets[0].weight]).sort())
        === JSON.stringify(seed.gymTrackerSessions.map((x) => [x.id, x.date, x.exercises[0].sets[0].weight]).sort()),
    count: (st) => st.gymTrackerSessions.length + st.gymTrackerPrograms.length,
  },
  {
    app: 'maptap-rivals', path: '/apps/maptap-rivals/', ready: "!!document.querySelector('#export-btn')",
    seed: {
      maptapRivalsMe: 'JT Me',
      maptapRivalsRivals: [MT_RIVAL('r1', 'Bob'), MT_RIVAL('r2', 'Carol')],
      maptapRivalsGames: [MT_GAME('r1', day(1)), MT_GAME('r2', day(2))],
    },
    dataKeys: ['maptapRivalsRivals', 'maptapRivalsGames', 'maptapRivalsMe', 'maptapRivalsDays'],
    open: async () => {},
    exportSel: '#export-btn', importSel: '#import-btn',
    accept: async () => true, // window.confirm is answered yes by CAPTURE
    check: (st, seed) => JSON.stringify(st.maptapRivalsRivals.map((r) => [r.id, r.name])) === JSON.stringify(seed.maptapRivalsRivals.map((r) => [r.id, r.name]))
      && JSON.stringify(st.maptapRivalsGames.map((g) => [g.rivalId, g.date, JSON.stringify(g.myScores)]).sort())
        === JSON.stringify(seed.maptapRivalsGames.map((g) => [g.rivalId, g.date, JSON.stringify(g.myScores)]).sort())
      && /JT Me/.test(String(st.maptapRivalsMe)),
    count: (st) => st.maptapRivalsGames.length + st.maptapRivalsRivals.length,
  },
  {
    app: 'mario-kart', path: '/apps/mario-kart/', ready: "typeof window.getStorageKey === 'function'", data: 'mk8-deluxe',
    seed: {
      marioKartRaces: [
        { id: 'mk-jt-1', date: day(1), timestamp: '10:00:00 CDT', player1: 1, player2: 2, player3: 3, player4: null },
        { id: 'mk-jt-2', date: day(2), timestamp: '11:00:00 CDT', player1: 2, player2: 1, player3: 3, player4: null },
      ],
    },
    dataKeys: ['marioKartRaces'],
    open: async (s) => { await clickSel(s, '.sidebar-toggle', { settle: 900 }); },
    exportSel: '#sidebar-action-buttons .export-btn', importSel: '#sidebar-action-buttons .import-btn',
    accept: async (s) => (await waitForExpr(s, "!!document.querySelector('#confirm-import')", { timeout: 5000 })) && clickSel(s, '#confirm-import', { settle: 700 }),
    check: (st, seed) => JSON.stringify(st.marioKartRaces.map((r) => [r.id, r.date, r.player1, r.player2, r.player3]))
      === JSON.stringify(seed.marioKartRaces.map((r) => [r.id, r.date, r.player1, r.player2, r.player3])),
    count: (st) => st.marioKartRaces.length,
  },
  {
    app: 'trip-planner', path: '/apps/trip-planner/', ready: "!!document.querySelector('#tripMenuBtn')", data: 'lisbon-weekend',
    seed: {
      'trip-planner:v1': { version: 1, activeTripId: 'jt-trip', trips: [{ id: 'jt-trip', name: 'Lisbon weekend', currency: 'EUR', items: [TP_ITEM('jt-1', 'Tram 28', '2027-03-05'), TP_ITEM('jt-2', 'Belem', '2027-03-06')] }] },
    },
    dataKeys: ['trip-planner:v1'],
    open: async () => {},
    menu: async (s, act) => { await clickSel(s, '#tripMenuBtn', { settle: 500 }); return clickSel(s, `#tripMenu [data-act="${act}"]`, { settle: 700 }); },
    accept: async () => true,
    check: (st) => {
      const lis = (st['trip-planner:v1'].trips || []).filter((t) => t.name === 'Lisbon weekend');
      return lis.length === 1 && JSON.stringify(lis[0].items.map((i) => [i.title, i.startDate])) === JSON.stringify([['Tram 28', '2027-03-05'], ['Belem', '2027-03-06']]);
    },
    count: (st) => (st['trip-planner:v1'].trips || []).filter((t) => t.name === 'Lisbon weekend').length,
  },
];

export async function run({ base, cdpPort }) {
  const R = [];
  const t = (name, pass, detail = '') => R.push({ name, pass: !!pass, detail: String(detail).slice(0, 220) });

  const readKeys = (s, keys) => evaluate(s, `(()=>{ const o = {}; for (const k of ${JSON.stringify(keys)}) { const v = localStorage.getItem(k);
    try { o[k] = v === null ? null : JSON.parse(v); } catch (e) { o[k] = v; } } return o; })()`);

  for (const A of APPS) {
    for (const [vp, w, h, mobile] of [['desktop', 1280, 900, false], ['mobile', 390, 844, true]]) {
      const L = `${A.app} ${vp}`;
      let s = null;
      try {
        s = await newPage(cdpPort);
        await setViewport(s, w, h, mobile);
        await goto(s, base + A.path, { settle: 600 });
        await evaluate(s, `(()=>{ for (const k of Object.keys(localStorage)) localStorage.removeItem(k);
          const seed = ${JSON.stringify(A.seed)}; for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); return 1 })()`);
        const boot = async () => {
          await goto(s, base + A.path, { settle: 900 });
          await waitForExpr(s, A.ready, { timeout: 15000 });
          await evaluate(s, CAPTURE);
        };
        await boot();

        // ---- export
        const stored0 = JSON.stringify(await readKeys(s, A.dataKeys));
        await A.open(s, mobile);
        const pressedExport = A.menu ? await A.menu(s, 'export-trip') : await clickSel(s, A.exportSel, { settle: 700 });
        const gotFile = pressedExport && await waitForExpr(s, 'window.__jt.files.length === 1', { timeout: 5000 });
        const file = gotFile ? await evalAsync(s, `(async () => { const f = window.__jt.files[0]; return { name: f.name, attached: f.attached, text: await window.__jt.blobs[f.url].text() }; })()`) : null;
        t(`${L}: Export JSON hands over one file`, !!file, `pressed=${pressedExport}`);
        if (!file) continue;
        t(`${L}: export filename follows the convention`, NAME(A.app, A.data).test(file.name), file.name);
        t(`${L}: export anchor is attached when clicked`, file.attached);
        let payload = null;
        try { payload = JSON.parse(file.text); } catch { /* checked below */ }
        t(`${L}: export payload is JSON marked with its app`, !!payload && payload.app === A.app, payload ? payload.app : 'unparseable');
        t(`${L}: exporting changed nothing in storage`, JSON.stringify(await readKeys(s, A.dataKeys)) === stored0);

        // ---- wipe, then import the file on the "new device"
        await evaluate(s, `(()=>{ for (const k of ${JSON.stringify(A.dataKeys)}) localStorage.removeItem(k); return 1 })()`);
        await boot();
        const importOnce = async () => {
          await evaluate(s, `(window.__jt.next = new File([${JSON.stringify(file.text)}], ${JSON.stringify(file.name)}, { type: 'application/json' }), 1)`);
          await A.open(s, mobile);
          const pressed = A.menu ? await A.menu(s, 'import') : await clickSel(s, A.importSel, { settle: 700 });
          const accepted = pressed && await A.accept(s);
          await sleep(900, 'import settles');
          return { pressed, accepted };
        };
        const first = await importOnce();
        const after1 = await readKeys(s, A.dataKeys);
        t(`${L}: Import JSON restores the exported data`, first.pressed && first.accepted && A.check(after1, A.seed),
          `pressed=${first.pressed} accepted=${first.accepted} ${JSON.stringify(after1).slice(0, 160)}`);

        // ---- the same file again: nothing duplicated
        await boot();
        const second = await importOnce();
        const after2 = await readKeys(s, A.dataKeys);
        t(`${L}: importing the same file again duplicates nothing`, second.pressed && A.count(after2) === A.count(after1) && A.check(after2, A.seed),
          `${A.count(after1)} -> ${A.count(after2)}`);

        const errs = cleanErrors(s);
        t(`${L}: no JS errors`, errs.length === 0, errs.slice(0, 2).join(' | '));
      } catch (e) {
        t(`${L}: block ran`, false, String(e && e.message).slice(0, 200));
      } finally {
        if (s) try { await closePage(cdpPort, s); } catch { /* gone */ }
      }
    }
  }
  // The sync engine's "Download the saved copy" on a page that does NOT load
  // the helper as a script (FPL Planner): the engine imports it at the click.
  {
    let s = null;
    try {
      s = await newPage(cdpPort);
      await setViewport(s, 1280, 900, false);
      await goto(s, base + '/apps/fpl-planner/', { settle: 600 });
      const helperTag = await evaluate(s, "!!document.querySelector('script[src*=\"json-file.js\"]')");
      await evaluate(s, `(localStorage.setItem('shevato:sync-conflict:jt-1', JSON.stringify({ key: 'fplPlannerSettings', value: { horizon: 5 }, reason: 'test', at: '2026-11-30T00:00:00.000Z' })), 1)`);
      const hooked = await waitForExpr(s, "typeof window.__shevatoDownloadConflictCopies === 'function'", { timeout: 15000 });
      await evaluate(s, CAPTURE);
      const offered = hooked && await evaluate(s, "window.__shevatoDownloadConflictCopies(['shevato:sync-conflict:jt-1'])");
      const got = offered && await waitForExpr(s, 'window.__jt.files.length === 1', { timeout: 8000 });
      const f = got ? await evalAsync(s, `(async () => { const f = window.__jt.files[0]; return { name: f.name, text: await window.__jt.blobs[f.url].text() }; })()`) : null;
      t('fpl-planner: "Download the saved copy" loads the helper on demand and names the file by the app',
        !helperTag && !!f && NAME('fpl-planner', 'saved-copy').test(f.name) && /fplPlannerSettings/.test(f.text),
        `tag=${helperTag} hooked=${hooked} offered=${offered} ${f ? f.name : 'no file'}`);
      const errs = cleanErrors(s);
      t('fpl-planner: saved-copy download raised no JS errors', errs.length === 0, errs.slice(0, 2).join(' | '));
    } catch (e) {
      t('fpl-planner: saved-copy block ran', false, String(e && e.message).slice(0, 200));
    } finally {
      if (s) try { await closePage(cdpPort, s); } catch { /* gone */ }
    }
  }
  return R;
}
