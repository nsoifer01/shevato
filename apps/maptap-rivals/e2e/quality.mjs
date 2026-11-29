// MapTap Rivals browser regression: the behaviours the 2026-08-22 audit found
// broken or unprotected, checked against a SEEDED app (rivals, games with and
// without geo data, a rival-only day, an orphaned game, a very long rival
// name) rather than the empty first-run state the shared suites see.
//
// Runs inside tests/browser/run.mjs:
//   npm run test:maptap-rivals:e2e        (equivalent to --only=maptap-rivals)
//
// What it pins, by audit finding:
//   #1/#2  dashboard strip and profile card exclude orphaned / rival-only rows
//   #3     datetime-shaped values (profile verifiedAt) render a date
//   #5     a malformed backup never replaces good state; app still renders
//   #6     12-hour and iPhone WhatsApp exports open the import modal
//   #12    zero serious/critical axe violations on RENDERED views, 1280 + 390
//   #13    keyboard: rival links, sortable headers, modal focus trap + return
//   #14    390px: no page-level horizontal scroll on any view, the tab strip
//          announces its overflow, the day tabs all fit, matrix cells do not
//          overlap, a 57-character rival name stays inside its cards
//   UX     delete-rival modal + Undo, inline name validation, paste date reset
//   stack  every dialog type covers the shared #header (z-index 10001): the
//          header strip is hit-tested, not screenshotted, so an ancestor
//          stacking context swallowing the raise would still fail
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import {
  newPage, closePage, goto, evaluate, evalAsync, waitForExpr, clickSel, clickAt,
  setViewport, pressKey, sleep, interceptNetwork, cleanErrors,
} from '../../../tests/browser/cdp.mjs';

const APP = '/apps/maptap-rivals/index.html';
const AXE_PATH = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', '..', 'tests', 'browser', 'vendor', 'axe.min.js');
const BLOCK = /firestore\.googleapis\.com|firebaseio\.com|identitytoolkit\.googleapis\.com|securetoken\.googleapis\.com|googletagmanager|google-analytics|cloudfunctions\.net/i;

// Daily puzzle stand-in (5 coordinates) so the predictions card renders rows.
const DAILY = 'const cities = [' + [
  [-12.0464, -77.0428, 'Lima'], [30.0444, 31.2357, 'Cairo'], [28.6139, 77.209, 'Delhi'], [21.3099, -157.8581, 'Honolulu'], [64.1466, -21.9426, 'Reykjavik'],
].map(([lat, lng, name]) => `{ name: "${name}", lat: ${lat}, lng: ${lng}, labelLat: ${lat + 1}, labelLng: ${lng + 1} }`).join(',') + '];';

function todayISO() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function addDays(iso, n) { const [y, m, d] = iso.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d) + n * 86400000); return t.toISOString().slice(0, 10); }

function fixture() {
  const T = todayISO();
  const geo = [{ lat: 48.8566, lng: 2.3522 }, { lat: 52.52, lng: 13.405 }, { lat: 35.6762, lng: 139.6503 }, { lat: 40.7128, lng: -74.006 }, { lat: -33.9249, lng: 18.4241 }];
  const geo2 = [{ lat: -33.8688, lng: 151.2093 }, { lat: -23.5505, lng: -46.6333 }, { lat: 40.4168, lng: -3.7038 }, { lat: 41.9028, lng: 12.4964 }, { lat: 51.5074, lng: -0.1278 }];
  const rivals = [
    { id: 'r-ari', name: 'Ari', color: '#f59e0b', icon: '🦊', maptapUsername: 'ari_mt', createdAt: 1 },
    { id: 'r-bex', name: 'Bex', color: '#3b82f6', icon: '🐧', maptapUsername: 'bexplays', createdAt: 1 },
    { id: 'r-cy', name: 'Cy', color: '#10b981', icon: '🐢', maptapUsername: '', createdAt: 1 },
    { id: 'r-long', name: 'Bartholomew Montgomery-Fitzgerald III of Westchestershire', color: '#a855f7', icon: '🐲', maptapUsername: 'longname', createdAt: 1 },
  ];
  let n = 0;
  const G = (o) => Object.assign({ id: 'g' + (++n), note: '', createdAt: n }, o);
  const games = [];
  // 12 synced days vs Ari (geo), alternating results, plus some vs Bex / long.
  for (let i = 14; i >= 3; i--) {
    const d = addDays(T, -i);
    const mine = [70 + (i % 3) * 10, 65, 80, 75, 60 + i];
    const theirs = i % 2 ? [60, 60, 60, 60, 60] : [90, 90, 90, 90, 90];
    games.push(G({ rivalId: 'r-ari', date: d, myScores: mine, theirScores: theirs, myScore: 0, theirScore: 0, cities: i % 2 ? geo : geo2, note: 'synced from MapTap' }));
    if (i % 3 === 0) games.push(G({ rivalId: 'r-bex', date: d, myScores: mine, theirScores: [70, 70, 70, 70, 70], cities: geo, note: 'synced from MapTap' }));
    if (i % 4 === 0) games.push(G({ rivalId: 'r-long', date: d, myScores: mine, theirScores: [75, 75, 75, 75, 75], cities: geo2, note: 'synced from MapTap' }));
  }
  for (const g of games) { g.myScore = g.myScores.reduce((a, v, i) => a + v * [1, 1, 2, 3, 3][i], 0); g.theirScore = g.theirScores.reduce((a, v, i) => a + v * [1, 1, 2, 3, 3][i], 0); }
  games.push(G({ rivalId: 'r-cy', date: addDays(T, -2), myScores: [80, 80, 80, 80, 80], theirScores: [80, 80, 80, 80, 80], myScore: 800, theirScore: 800 })); // tie, manual
  games.push(G({ rivalId: 'r-ari', date: addDays(T, -1), myScore: 500, theirScore: 650 }));                                     // legacy totals-only loss
  games.push(G({ rivalId: 'r-bex', date: addDays(T, -1), theirScores: [40, 40, 40, 40, 40], theirScore: 400, cities: geo, note: 'synced from MapTap' })); // rival-only
  games.push(G({ rivalId: 'r-gone', date: addDays(T, -1), myScores: [10, 10, 10, 10, 10], theirScores: [90, 90, 90, 90, 90], myScore: 100, theirScore: 900 })); // orphan
  games.push(G({ rivalId: 'r-ari', date: T, myScores: [77, 77, 77, 77, 77], theirScores: [70, 70, 70, 70, 70], myScore: 770, theirScore: 700, cities: geo, note: 'synced from MapTap' }));
  return { rivals, games };
}

// Fixtures for the "Sync all rivals" section. Three rivals, all with a MapTap
// username so all three are sync targets, and a day in MapTap's web/roundData
// shape (the one that carries city coordinates).
const SYNC_RIVALS = [
  { id: 'r-ari', name: 'Ari', color: '#f59e0b', icon: '🦊', maptapUsername: 'ari_mt', createdAt: 1 },
  { id: 'r-bex', name: 'Bex', color: '#3b82f6', icon: '🐧', maptapUsername: 'bex_mt', createdAt: 2 },
  { id: 'r-cy',  name: 'Cy',  color: '#10b981', icon: '🐢', maptapUsername: 'cy_mt',  createdAt: 3 },
];
const SYNC_DAY = (scores) => ({
  finalScore: 0,
  roundData: scores.map((score, i) => ({ round: i + 1, score, cityLat: 40 + i, cityLng: 10 + i, cityName: `City${i}` })),
});
// The same day with its roundData entries out of order. MapTap scores an entry
// by its `round` field, not its position, so a correct sync stores exactly
// what SYNC_DAY stores; the position-based parser stored them shuffled.
const SYNC_DAY_SHUFFLED = (scores) => {
  const d = SYNC_DAY(scores);
  return { ...d, roundData: [2, 4, 0, 3, 1].map((i) => d.roundData[i]) };
};

const SEED_KV = (f) => ({
  maptapRivalsMe: JSON.stringify('Nikita'),
  maptapRivalsMyIcon: JSON.stringify('🧭'),
  maptapRivalsMyMapTap: JSON.stringify('nikita_mt'),
  maptapRivalsMyProfile: JSON.stringify({ userId: 'u1', nickname: 'Nikita_MT', joinDate: '2025-03-02T10:00:00.000Z', totalGames: 40, avgScore: 700, bestScore: 900, worstScore: 400, mostRecentDate: '2026-08-19', verifiedAt: '2026-08-20T15:30:00.000Z' }),
  maptapRivalsRivals: JSON.stringify(f.rivals),
  maptapRivalsGames: JSON.stringify(f.games),
});

export async function run({ base, cdpPort }) {
  const R = [];
  const t = (name, pass, detail = '') => R.push({ name, pass: !!pass, detail: String(detail).slice(0, 220) });
  const axeSource = await readFile(AXE_PATH, 'utf8');
  const txt = (s, sel) => evaluate(s, `((document.querySelector(${JSON.stringify(sel)})||{}).textContent||'').replace(/\\s+/g,' ').trim()`);
  const OVERFLOW = `(()=>{const de=document.documentElement; return {scrollW:de.scrollWidth, clientW:de.clientWidth}})()`;

  // Same-document navigation, the way a user's click or Back button does it.
  // NOT goto(): Page.navigate to a URL that differs only in the fragment is a
  // same-document navigation, so Page.loadEventFired never arrives and the
  // driver waits out its full 20s guard EVERY time. With ~50 view changes in
  // this suite that is ~17 minutes of dead wait, and a session that long
  // starts timing out its own Runtime.evaluate calls. Setting location.hash
  // in-page also exercises the real hashchange route, which is the path the
  // dialog-closing fix hangs off.
  async function hashTo(page, hash, settle = 900) {
    page.errors.length = 0;
    await evaluate(page, `(()=>{ location.hash = ${JSON.stringify(hash)}; return 1 })()`);
    await sleep(settle);
  }

  // When set, the daily-puzzle file whose URL ends in this token fails, so a
  // day can be made to have no puzzle data.
  let failDailyToken = null;
  async function open() {
    const s = await newPage(cdpPort);
    await interceptNetwork(s, (url) => {
      if (BLOCK.test(url)) return 'fail';
      if (failDailyToken && url.endsWith('/' + failDailyToken)) return 'fail';
      if (/this_day_in_history/.test(url)) return { status: 200, contentType: 'application/javascript', body: DAILY };
      if (/maptap\.gg/.test(url)) return 'fail';
      return null;
    });
    return s;
  }
  // A page whose MapTap profile endpoint ANSWERS, for the sync-all section.
  // `syncProfiles` maps nickname -> gameHistory and is filled in just before
  // the run. Everything else stays blackholed exactly as in open().
  let syncProfiles = {};
  async function open2() {
    const s = await newPage(cdpPort);
    await interceptNetwork(s, (url, req) => {
      if (/getPublicProfile/.test(url)) {
        // The app POSTs application/json, so the browser preflights. A stub
        // that answers only the POST fails CORS on the OPTIONS and every
        // rival reports a failure that is purely the harness's.
        const headers = { 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
        if (req.method === 'OPTIONS') return { status: 204, body: '', headers };
        let nickname = '';
        try { nickname = JSON.parse(req.postData || '{}').data.nickname; } catch { nickname = ''; }
        const gameHistory = syncProfiles[nickname];
        return gameHistory
          ? { body: { result: { success: true, user: { userId: nickname, nickname, joinDate: '2026-01-01', gameHistory } } }, headers }
          : { body: { result: { success: false, error: 'profile not found' } }, headers };
      }
      if (BLOCK.test(url)) return 'fail';
      if (/this_day_in_history/.test(url)) return { status: 200, contentType: 'application/javascript', body: DAILY };
      if (/maptap\.gg/.test(url)) return 'fail';
      return null;
    });
    return s;
  }
  async function seed(s, hash = '#dashboard', extra = {}) {
    await goto(s, `${base}/apps/maptap-rivals/css/styles.css`, { settle: 150 });
    const kv = { ...SEED_KV(fixture()), ...extra };
    await evaluate(s, `(()=>{ for (const k of Object.keys(localStorage)) localStorage.removeItem(k); const kv=${JSON.stringify(kv)}; for (const [k,v] of Object.entries(kv)) localStorage.setItem(k, v); return 1 })()`);
    await goto(s, `${base}${APP}${hash}`, { settle: 1500 });
  }
  // Injecting ~500KB of axe and scanning a seeded, data-heavy view is the
  // slowest thing this suite does. On a loaded machine (several Chromium
  // instances from other checkouts) a single scan can exceed the driver's 45s
  // send timeout. Contain that to the one check: a throw here used to unwind
  // to the outer catch and silently drop every remaining check in the suite,
  // turning one slow scan into a 19-of-71 run. The scan still reports FAIL,
  // so nothing is hidden - the rest of the suite just gets to run.
  async function axe(s, label) {
    const name = `a11y ${label}: no serious/critical axe violations on rendered content`;
    try {
      if (!(await evaluate(s, "typeof window.axe === 'object' && typeof window.axe.run === 'function'"))) {
        await s.send('Runtime.evaluate', { expression: axeSource, returnByValue: false });
      }
      const v = await evalAsync(s, `window.axe.run(document.querySelector('main.page') || document, { runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21aa'] }, resultTypes: ['violations'] }).then(r => r.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => v.id + ' [' + v.impact + '] x' + v.nodes.length + ' @ ' + (v.nodes[0].target||[]).join(' ')))`);
      t(name, Array.isArray(v) && v.length === 0, Array.isArray(v) ? v.join(' | ') : JSON.stringify(v));
    } catch (e) {
      t(name, false, `scan did not complete: ${String(e && e.message || e)}`);
    }
  }

  let s = null;
  let step = 'startup';
  const mark = (label) => { step = label; };
  try {
    s = await open();
    await setViewport(s, 1280, 900);
    mark('seed');
    await seed(s);
    t('seeded dashboard renders rival cards and prediction rows', await waitForExpr(s, "document.querySelectorAll('.rival-card').length===4 && document.querySelectorAll('#todays-card .pred-row:not(.pred-row-head)').length>=4"));

    // Accuracy badges (2026-11-16): every row with a Spot-on chip carries an
    // Order chip beside it, and each chip's number is the one its own tooltip
    // counts (hits of days, pairs right of pairs), with the random-order
    // baseline, the tie rule and the 50% coin flip spelled out.
    const ACC = `JSON.stringify([...document.querySelectorAll('#todays-card .pred-acc-badges')].map(w => [...w.querySelectorAll('.pred-hit-badge')].map(b => ({ label: b.querySelector('.pred-hit-label').textContent, num: b.querySelector('.pred-hit-num').textContent, title: b.title }))))`;
    const acc = JSON.parse(await evaluate(s, ACC));
    const accOk = acc.length >= 2 && acc.every(([spot, order]) => {
      if (!spot || !order || spot.label !== 'Spot-on' || order.label !== 'Order') return false;
      const sm = /on (\d+(?:\.\d)?) of (\d+) past days? with a prediction \((\d+)%\)\. A random order would get about (\d+)% on the same days\. Tied places count as shared, predicted or actual\./.exec(spot.title);
      const om = /right in (\d+(?:\.\d)?) of (\d+) head-to-heads? on the same days \((\d+)%\)\. A coin flip gets 50%\. Tied finishes are left out; a pair predicted level counts half\./.exec(order.title);
      // Counts are shown to one decimal when a predicted tie made them
      // fractional, so the rate they imply may round one point either way.
      const near = (m, num) => Math.abs(Math.round(100 * Number(m[1]) / Number(m[2])) - parseInt(num, 10)) <= 1;
      return sm && om && near(sm, spot.num) && sm[3] + '%' === spot.num &&
        near(om, order.num) && om[3] + '%' === order.num;
    });
    t('predictions card: Spot-on and Order chips agree with their own tooltip counts, baselines named', accOk, JSON.stringify(acc).slice(0, 400));

    // ---- #1 / #2 / #3 data honesty ----
    const strip = await txt(s, '#dash-summary');
    t('#1 dashboard strip excludes the orphaned game (banner and strip agree)', /over 22 games/.test(strip) && !/over 23 games/.test(strip), strip);
    const profile = await txt(s, '#profile-card');
    t('#2 profile card counts eligible H2H games only (22, not 24)', /Tracked H2H games22/.test(profile), profile);
    // "Last checked", not "Last verified" (2026-09-05 audit F03): looking a
    // handle up on maptap.gg proves the ACCOUNT EXISTS and nothing about who
    // is holding this browser, and the copy no longer implies otherwise.
    t('#3 "Last checked" and "joined" render dates for datetime values', /Last checked Aug 20, 2026/.test(profile) && /joined Mar 2, 2025/.test(profile), profile);
    t('the profile card claims a lookup, never an ownership check',
      /✓ Linked/.test(profile) && !/Verified/.test(profile), profile);
    t('profile card collapses to one line once linked (expand control present)', (await evaluate(s, "document.getElementById('profile-card').classList.contains('is-compact') && !!document.querySelector('#profile-card .card-toggle')")));
    await clickSel(s, '#profile-card .card-toggle', { settle: 300 });
    t('profile card expands on demand and shows its stats', !(await evaluate(s, "document.getElementById('profile-card').classList.contains('is-compact')")) && (await evaluate(s, "document.querySelectorAll('#profile-card .profile-info-cell').length")) === 4);

    // ---- #12 axe on rendered views (1280) ----
    await evaluate(s, "(()=>{document.querySelector('details.paste-collapse').open = true; return 1})()");
    await clickSel(s, '.pred-label-toggle', { nth: 0, settle: 300 });
    mark('axe dashboard @1280');
    await axe(s, 'dashboard @1280 (paste open, finishes expanded)');
    for (const v of ['rival/r-ari', 'leaderboard', 'matrix', 'records', 'history']) {
      mark(`axe ${v} @1280`);
      await hashTo(s, `#${v}`, 1200);
      await axe(s, `${v} @1280`);
    }
    await hashTo(s, '#dashboard', 1000);
    await clickSel(s, '#add-rival-btn', { settle: 300 });
    await axe(s, 'rival modal');
    await pressKey(s, 'Escape', 'Escape', 27); await sleep(200);

    // ---- #13 keyboard ----
    t('rival cards expose a real link to the rival page', (await evaluate(s, "document.querySelectorAll('.rival-card .rival-card-link[href^=\"#rival/\"]').length")) === 4);
    await evaluate(s, "document.querySelector('.rival-card-link').focus()");
    await pressKey(s, 'Enter', 'Enter', 13); await sleep(600);
    t('Enter on a rival card link opens that rival page', (await evaluate(s, 'location.hash')) === '#rival/r-ari' && (await txt(s, '#rival-header h2')) === 'Ari', await evaluate(s, 'location.hash'));
    await hashTo(s, '#leaderboard', 1000);
    t('leaderboard rows carry a link and headers are real buttons with aria-sort on the th', (await evaluate(s, "document.querySelectorAll('.lb-rival-link').length")) >= 3 && (await evaluate(s, "document.querySelectorAll('th[aria-sort] > .lb-sort-btn').length")) === 9);
    await evaluate(s, "document.querySelector('#lb-th-games .lb-sort-btn').focus()");
    await pressKey(s, 'Enter', 'Enter', 13, 0, '\r'); await sleep(300);
    t('Enter on a focused sort button sorts (aria-sort=descending)', (await evaluate(s, "document.getElementById('lb-th-games').getAttribute('aria-sort')")) === 'descending');
    const focusStyles = await evaluate(s, `(()=>{const out={}; for (const sel of ['#my-name','#my-icon-btn','.view-tab','.lb-sort-btn']) { const e=document.querySelector(sel); e.focus(); const cs=getComputedStyle(e); out[sel]=cs.outlineStyle+' '+cs.outlineWidth; } return out})()`);
    t('settings-strip controls and tabs show a visible focus outline', Object.values(focusStyles).every(v => /solid|auto/.test(v) && !/0px/.test(v)), JSON.stringify(focusStyles));

    // ---- modal focus trap + return ----
    await hashTo(s, '#dashboard', 1000);
    await clickSel(s, '#add-rival-btn', { settle: 300 });
    t('rival modal opens with focus on the name field', (await evaluate(s, 'document.activeElement.id')) === 'rival-name');
    await evaluate(s, "document.getElementById('rival-save-btn').focus()");
    await pressKey(s, 'Tab', 'Tab', 9); await sleep(100);
    t('Tab from the last control stays inside the dialog', await evaluate(s, "document.getElementById('rival-modal').contains(document.activeElement)"), await evaluate(s, 'document.activeElement.id||document.activeElement.className'));
    await clickSel(s, '#rival-save-btn', { settle: 200 });
    t('saving an empty name shows inline validation', (await txt(s, '#rival-name-error')) === 'Enter a name for this rival.' && (await evaluate(s, "document.getElementById('rival-name').getAttribute('aria-invalid')")) === 'true');
    await evaluate(s, "(()=>{const i=document.getElementById('rival-name'); i.value='ari'; i.dispatchEvent(new Event('input',{bubbles:true})); return 1})()");
    t('typing an existing name shows the duplicate hint', /already have a rival named "Ari"/.test(await txt(s, '#rival-name-hint')));
    await pressKey(s, 'Escape', 'Escape', 27); await sleep(250);
    t('Escape closes the modal and returns focus to "+ Add rival"', (await evaluate(s, "document.getElementById('rival-modal').hidden")) && (await evaluate(s, 'document.activeElement.id')) === 'add-rival-btn', await evaluate(s, 'document.activeElement.id'));

    // ---- delete rival: styled modal + undo ----
    await clickSel(s, '.rival-card[data-rival-id="r-cy"] .rival-card-edit', { settle: 300 });
    await clickSel(s, '#rival-delete-btn', { settle: 300 });
    t('delete rival uses the styled confirmation (no native confirm)', !(await evaluate(s, "document.getElementById('delete-rival-modal').hidden")) && /Delete Cy and all 1 game logged/.test(await txt(s, '#delete-rival-body')), await txt(s, '#delete-rival-body'));
    await clickSel(s, '#delete-rival-confirm', { settle: 600 });
    t('rival deleted, Undo toast offered', (await evaluate(s, "JSON.parse(localStorage.getItem('maptapRivalsRivals')).length")) === 3 && !!(await evaluate(s, "document.querySelector('.share-toast-action')")));
    const undoBox = await evaluate(s, "(()=>{const b=document.querySelector('.share-toast-action'); const r=b.getBoundingClientRect(); const hit=document.elementFromPoint(r.left+r.width/2, r.top+r.height/2); return {x:r.left+r.width/2, y:r.top+r.height/2, onTop: hit===b}})()");
    t('Undo button is on top of the page (hit-testable)', undoBox.onTop, JSON.stringify(undoBox));
    await clickAt(s, undoBox.x, undoBox.y); await sleep(500);
    t('Undo restores the rival and their game', (await evaluate(s, "JSON.parse(localStorage.getItem('maptapRivalsRivals')).length")) === 4 && (await evaluate(s, "JSON.parse(localStorage.getItem('maptapRivalsGames')).some(g=>g.rivalId==='r-cy')")));

    // ---- MapTap profile links (2026-09-25) ----
    // Every outbound profile link is built by mapTapProfileUrl() from the
    // stored username. A window capture listener cancels the new-tab
    // navigation (the suite never reaches the internet) without stopping
    // propagation, so the checks see exactly what a real click would reach.
    await hashTo(s, '#dashboard', 900);
    const PROFILE = 'https://maptap.gg/u/';
    const linkFacts = (sel) => `(()=>{const a=document.querySelector(${JSON.stringify(sel)}); return a ? {href:a.href, target:a.target, rel:a.rel, label:a.getAttribute('aria-label')||'', text:a.textContent.trim(), hidden:!a.offsetParent} : null})()`;
    const cardLink = await evaluate(s, linkFacts('.rival-card[data-rival-id="r-ari"] a.rival-card-maptap'));
    t('profile links: a dashboard card links the rival\'s MapTap profile in a new tab, safely, with a name',
      cardLink && cardLink.href === PROFILE + 'ari_mt' && cardLink.target === '_blank' && cardLink.rel === 'noopener noreferrer' && /View Ari on MapTap/.test(cardLink.label) && !cardLink.hidden, JSON.stringify(cardLink));
    t('profile links: a rival with no MapTap username gets no card link',
      (await evaluate(s, "document.querySelectorAll('.rival-card[data-rival-id=\"r-cy\"] a.rival-card-maptap').length")) === 0);
    const armClickLog = `(()=>{window.__extClicks=[]; if(!window.__extArmed){window.__extArmed=1; window.addEventListener('click',e=>{const a=e.target.closest&&e.target.closest('a[target=_blank]'); if(a){window.__extClicks.push(a.href); e.preventDefault();}},true);} return 1})()`;
    await evaluate(s, armClickLog);
    const cardIcon = await evaluate(s, "(()=>{const a=document.querySelector('.rival-card[data-rival-id=\"r-ari\"] a.rival-card-maptap'); a.scrollIntoView({block:'center'}); const r=a.getBoundingClientRect(); const x=r.left+r.width/2, y=r.top+r.height/2; const h=document.elementFromPoint(x,y); return {x, y, onTop: !!h && a.contains(h)}})()");
    await clickAt(s, cardIcon.x, cardIcon.y); await sleep(400);
    t('profile links: clicking the card icon opens only the profile (the card does not also navigate)',
      cardIcon.onTop && (await evaluate(s, 'location.hash')) === '#dashboard' && JSON.stringify(await evaluate(s, 'window.__extClicks')) === JSON.stringify([PROFILE + 'ari_mt']),
      JSON.stringify({ cardIcon, hash: await evaluate(s, 'location.hash'), clicks: await evaluate(s, 'window.__extClicks') }));

    await hashTo(s, '#rival/r-ari', 1000);
    const headLink = await evaluate(s, linkFacts('#rival-header a.rival-maptap-profile'));
    t('profile links: the rival page header carries "↗ MapTap" beside Sync / Edit',
      headLink && headLink.href === PROFILE + 'ari_mt' && headLink.target === '_blank' && headLink.rel === 'noopener noreferrer' && headLink.text === '↗ MapTap'
        && (await evaluate(s, "document.querySelector('#rival-header a.rival-maptap-profile').parentElement.classList.contains('rival-header-actions')")), JSON.stringify(headLink));
    await hashTo(s, '#rival/r-cy', 1000);
    t('profile links: the rival page header has no profile link for a rival without a username',
      (await evaluate(s, "document.querySelectorAll('#rival-header a.rival-maptap-profile').length")) === 0 && (await txt(s, '#rival-header h2')) === 'Cy');

    await hashTo(s, '#leaderboard', 1000);
    await evaluate(s, armClickLog);
    t('profile links: leaderboard names carry an icon link only for rivals with a username (3 of 4)',
      (await evaluate(s, "document.querySelectorAll('#leaderboard-table a.lb-maptap-link, .lb-maptap-link').length")) === 3);
    const lbIcon = await evaluate(s, "(()=>{const a=[...document.querySelectorAll('.lb-maptap-link')].find(x=>/ari_mt$/.test(x.href)); a.scrollIntoView({block:'center'}); const r=a.getBoundingClientRect(); const x=r.left+r.width/2, y=r.top+r.height/2; const h=document.elementFromPoint(x,y); return {x, y, onTop: !!h && a.contains(h)}})()");
    await clickAt(s, lbIcon.x, lbIcon.y); await sleep(400);
    t('profile links: clicking the leaderboard icon does not also open the rival page',
      lbIcon.onTop && (await evaluate(s, 'location.hash')) === '#leaderboard' && JSON.stringify(await evaluate(s, 'window.__extClicks')) === JSON.stringify([PROFILE + 'ari_mt']),
      JSON.stringify({ lbIcon, hash: await evaluate(s, 'location.hash'), clicks: await evaluate(s, 'window.__extClicks') }));

    // Edit modal: the link follows the field live, for every accepted form.
    await hashTo(s, '#dashboard', 900);
    await clickSel(s, '.rival-card[data-rival-id="r-ari"] .rival-card-edit', { settle: 300 });
    const modalLink = await evaluate(s, linkFacts('#rival-maptap-profile a'));
    t('profile links: the edit modal shows a live "View Ari on MapTap" link for the stored username',
      modalLink && modalLink.href === PROFILE + 'ari_mt' && modalLink.text === '↗ View Ari on MapTap' && modalLink.rel === 'noopener noreferrer' && !modalLink.hidden, JSON.stringify(modalLink));
    const typed = await evaluate(s, `(()=>{const i=document.getElementById('rival-maptap-username'); const out={}; for (const v of ['gghali04','@gghali04',' https://maptap.gg/u/gghali04 ','https://maptap.gg/u/gghali04','maptap.gg/u/gghali04','','   ','https://evil.example/x']) { i.value=v; i.dispatchEvent(new Event('input',{bubbles:true})); const a=document.querySelector('#rival-maptap-profile a'); out[JSON.stringify(v)] = document.getElementById('rival-maptap-profile').hidden || !a ? null : a.href; } return out})()`);
    const want = PROFILE + 'gghali04';
    t('profile links: the modal link updates as you type and resolves every accepted form to maptap.gg/u/gghali04',
      ['"gghali04"', '"@gghali04"', '" https://maptap.gg/u/gghali04 "', '"https://maptap.gg/u/gghali04"', '"maptap.gg/u/gghali04"'].every(k => typed[k] === want), JSON.stringify(typed));
    t('profile links: a blank, whitespace-only or foreign value hides the modal link (no dead link)',
      typed['""'] === null && typed['"   "'] === null && typed['"https://evil.example/x"'] === null, JSON.stringify(typed));
    await pressKey(s, 'Escape', 'Escape', 27); await sleep(250);
    t('profile links: cancelling the modal leaves the stored username alone',
      (await evaluate(s, "JSON.parse(localStorage.getItem('maptapRivalsRivals')).find(r=>r.id==='r-ari').maptapUsername")) === 'ari_mt');

    // Saving a pasted URL stores the bare username and every link follows.
    await clickSel(s, '.rival-card[data-rival-id="r-cy"] .rival-card-edit', { settle: 300 });
    await evaluate(s, "(()=>{const i=document.getElementById('rival-maptap-username'); i.value=' https://maptap.gg/u/gghali04 '; i.dispatchEvent(new Event('input',{bubbles:true})); return 1})()");
    await clickSel(s, '#rival-save-btn', { settle: 500 });
    t('profile links: saving a pasted profile URL stores "gghali04" and the card links exactly maptap.gg/u/gghali04',
      (await evaluate(s, "JSON.parse(localStorage.getItem('maptapRivalsRivals')).find(r=>r.id==='r-cy').maptapUsername")) === 'gghali04'
        && (await evaluate(s, "(document.querySelector('.rival-card[data-rival-id=\"r-cy\"] a.rival-card-maptap')||{}).href")) === want);
    await clickSel(s, '.rival-card[data-rival-id="r-cy"] .rival-card-edit', { settle: 300 });
    await evaluate(s, "(()=>{const i=document.getElementById('rival-maptap-username'); i.value=''; i.dispatchEvent(new Event('input',{bubbles:true})); return 1})()");
    await clickSel(s, '#rival-save-btn', { settle: 500 });
    t('profile links: clearing the username removes the card link again',
      (await evaluate(s, "document.querySelectorAll('.rival-card[data-rival-id=\"r-cy\"] a.rival-card-maptap').length")) === 0
        && (await evaluate(s, "JSON.parse(localStorage.getItem('maptapRivalsRivals')).find(r=>r.id==='r-cy').maptapUsername")) === '');
    t('profile links: no JS errors while driving the links', cleanErrors(s).length === 0, cleanErrors(s).join(' | '));

    // ---- paste date resets after a save ----
    await evaluate(s, "document.querySelectorAll('.share-toast').forEach(t => t.remove())");
    // Chromium restores a <details> open state across same-document navigations,
    // so set it rather than toggling it.
    await evaluate(s, "(()=>{document.querySelector('details.paste-collapse').open = true; return 1})()"); await sleep(200);
    await evaluate(s, `(()=>{const m=document.getElementById('paste-mine-input'); m.value='Aug 1\\n50 50 50 50 50'; m.dispatchEvent(new Event('input',{bubbles:true})); const r=document.querySelector('.paste-rival-row[data-rival-id="r-cy"] textarea'); r.value='Aug 1\\n40 40 40 40 40'; r.dispatchEvent(new Event('input',{bubbles:true})); return 1})()`);
    t('paste date hint names a non-today date', /Logging for .*Aug 1, /.test(await txt(s, '#paste-date-hint')), await txt(s, '#paste-date-hint'));
    const saveHit = await evaluate(s, "(()=>{const b=document.getElementById('paste-save-all'); b.scrollIntoView({block:'center'}); const r=b.getBoundingClientRect(); const h=document.elementFromPoint(r.left+r.width/2, r.top+r.height/2); return {disabled:b.disabled, hit: h && (h.id||h.className||h.tagName), onTop: h===b || (h && b.contains(h))}})()");
    t('paste save button is enabled and on top (hit-testable)', !saveHit.disabled && saveHit.onTop, JSON.stringify(saveHit));
    await clickSel(s, '#paste-save-all', { settle: 600 });
    t('paste date resets to today after saving and the summary names the saved day', (await evaluate(s, "document.getElementById('paste-date').value")) === todayISO() && /for Aug 1 /.test(await txt(s, '#paste-summary')), await txt(s, '#paste-summary'));

    // ---- #5 malformed import leaves state intact ----
    // Under the repo (gitignored .screenshots/): snap-packaged Chromium cannot
    // read files from /tmp, so a tmpdir() path would make the file input a no-op.
    const dir = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', '..', '.screenshots', 'maptap-e2e-tmp');
    await mkdir(dir, { recursive: true });
    const bad = path.join(dir, 'malformed.json');
    await writeFile(bad, JSON.stringify({ rivals: [{ id: 'm1', name: 'Mal' }, null, 'junk'], games: [{ id: 'q', rivalId: 'm1', myScores: [1, 2, 3, 4, 5], theirScores: [1, 2, 3, 4, 5] }, null, 42] }));
    const notJson = path.join(dir, 'bad.json');
    await writeFile(notJson, 'not json {');
    const dialogs = [];
    s.on((m, p) => { if (m === 'Page.javascriptDialogOpening') { dialogs.push(p.type + ': ' + p.message); s.send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {}); } });
    const gamesBefore = await evaluate(s, "localStorage.getItem('maptapRivalsGames')");
    async function setFile(sel, file) {
      const doc = await s.send('DOM.getDocument', { depth: 1 });
      const { nodeId } = await s.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: sel });
      await s.send('DOM.setFileInputFiles', { nodeId, files: [file] });
      await sleep(700);
    }
    await setFile('#import-file', notJson);
    t('import: invalid JSON is refused with a clear message and nothing changes', dialogs.some(d => /not valid JSON. Nothing was changed/.test(d)) && (await evaluate(s, "localStorage.getItem('maptapRivalsGames')")) === gamesBefore, dialogs.join(' | '));
    await setFile('#import-file', bad);
    t('import: malformed rows are counted in the confirm; declining keeps current data', dialogs.some(d => /2 rivals and 3 games in the file could not be read/.test(d)) && (await evaluate(s, "localStorage.getItem('maptapRivalsGames')")) === gamesBefore, dialogs.join(' | '));
    s.errors.length = 0;
    for (const v of ['leaderboard', 'matrix', 'records', 'history']) await clickSel(s, `.view-tab[data-view="${v}"]`, { settle: 300 });
    t('every view still renders after the refused imports (no JS errors)', cleanErrors(s).length === 0, cleanErrors(s).join(' | '));

    // ---- #6 WhatsApp formats ----
    const wa12 = path.join(dir, 'wa12.txt');
    await writeFile(wa12, '8/10/26, 9:05 PM - Nikita: MapTap\nAug 10\n95 89 91 9 64\nFinal score: 585\n8/10/26, 9:07 PM - Ari: MapTap Aug 10\n70 80 60 50 40');
    const waIos = path.join(dir, 'wa-ios.txt');
    await writeFile(waIos, '[10/08/2026, 21:05:12] Nikita: MapTap\nAug 10\n95 89 91 9 64\n[10/08/2026, 21:07:00] Ari: MapTap Aug 10\n70 80 60 50 40');
    await hashTo(s, '#dashboard', 1000);
    await setFile('#wa-import-file', wa12);
    t('WhatsApp: 12-hour Android export opens the importer with the detected format', !(await evaluate(s, "document.getElementById('wa-modal').hidden")) && /2 messages/.test(await txt(s, '#wa-overview')) && /12-hour clock/.test(await txt(s, '#wa-format')), await txt(s, '#wa-overview') + ' ' + await txt(s, '#wa-format'));
    await pressKey(s, 'Escape', 'Escape', 27); await sleep(200);
    await setFile('#wa-import-file', waIos);
    t('WhatsApp: iPhone bracketed export with day-first dates is read as day/month/year', !(await evaluate(s, "document.getElementById('wa-modal').hidden")) && /iPhone export/.test(await txt(s, '#wa-format')) && (await evaluate(s, "document.getElementById('wa-date-order').value")) === 'DMY', await txt(s, '#wa-format'));
    await pressKey(s, 'Escape', 'Escape', 27); await sleep(200);

    // ---- modal layer vs the shared site header (fixed 2026-08-23) ----
    // The shared chrome pins #header at z-index 10001; .modal used to sit at
    // 100, so the header stayed lit above the backdrop and a click at the top
    // of the screen hit the site logo and navigated away with the dialog open.
    // Asserted by hit-testing, not by screenshot: computed z-index alone would
    // not catch an ancestor stacking context swallowing the raise.
    const STACK = (modalId) => `(()=>{
      const modal = document.getElementById(${JSON.stringify(modalId)});
      const header = document.getElementById('header');
      if (!header) return { error: 'no shared #header on the page' };
      if (!modal || modal.hidden) return { error: 'modal ' + ${JSON.stringify(modalId)} + ' is not open' };
      const hr = header.getBoundingClientRect();
      const inside = (node) => !!node && (node === modal || modal.contains(node));
      // A point over the header strip, and the logo's own centre.
      const hx = Math.min(Math.max(hr.left + 6, 2), innerWidth - 2);
      const hy = Math.min(Math.max(hr.top + hr.height / 2, 2), innerHeight - 2);
      const logo = header.querySelector('a.logo');
      const lr = logo ? logo.getBoundingClientRect() : hr;
      const lx = Math.min(Math.max(lr.left + lr.width / 2, 2), innerWidth - 2);
      const ly = Math.min(Math.max(lr.top + lr.height / 2, 2), innerHeight - 2);
      const atHeader = document.elementFromPoint(hx, hy);
      const atLogo = document.elementFromPoint(lx, ly);
      // Panel must win over its own backdrop.
      const panel = modal.querySelector('.modal-panel');
      const pr = panel.getBoundingClientRect();
      const atPanel = document.elementFromPoint(pr.left + pr.width / 2, pr.top + 8);
      return {
        headerZ: parseInt(getComputedStyle(header).zIndex, 10),
        modalZ: parseInt(getComputedStyle(modal).zIndex, 10),
        headerCovered: inside(atHeader),
        logoCovered: inside(atLogo),
        logoReachable: !!(atLogo && atLogo.closest && atLogo.closest('#header')),
        panelOverBackdrop: !!(atPanel && panel.contains(atPanel)),
        atHeader: atHeader ? (atHeader.id || atHeader.className || atHeader.tagName) : null,
        logoPoint: [Math.round(lx), Math.round(ly)],
      };
    })()`;
    async function stackCheck(label, modalId) {
      const r = await evaluate(s, STACK(modalId));
      t(`stacking: ${label} covers the shared site header`,
        !r.error && r.modalZ > r.headerZ && r.headerCovered && r.logoCovered && !r.logoReachable && r.panelOverBackdrop,
        JSON.stringify(r));
      return r;
    }

    await setViewport(s, 1280, 900);
    await hashTo(s, '#dashboard', 1200);
    t('shared site header is present in this harness (the stacking checks are not vacuous)',
      (await evaluate(s, "!!document.getElementById('header') && !!document.querySelector('#header a.logo')")));

    mark('stacking rival-modal');
    await clickSel(s, '#add-rival-btn', { settle: 350 });
    const rivalStack = await stackCheck('add-rival dialog', 'rival-modal');
    // A REAL coordinate click where the logo sits must not navigate away.
    const hashBefore = await evaluate(s, 'location.hash');
    await clickAt(s, rivalStack.logoPoint[0], rivalStack.logoPoint[1]); await sleep(500);
    t('stacking: clicking over the logo with a dialog open does not leave the app',
      (await evaluate(s, 'location.pathname')).endsWith('/apps/maptap-rivals/index.html') && (await evaluate(s, 'location.hash')) === hashBefore,
      await evaluate(s, 'location.pathname + location.hash'));
    t('stacking: that click landed on the backdrop and closed the dialog (normal backdrop behaviour)',
      await evaluate(s, "document.getElementById('rival-modal').hidden"));

    mark('stacking delete-rival-modal');
    await clickSel(s, '.rival-card[data-rival-id="r-cy"] .rival-card-edit', { settle: 350 });
    await clickSel(s, '#rival-delete-btn', { settle: 350 });
    await stackCheck('delete-rival confirmation', 'delete-rival-modal');
    t('stacking: the confirmation sits above the edit dialog it was opened from',
      await evaluate(s, "(()=>{const a=document.getElementById('delete-rival-modal'), b=document.getElementById('rival-modal'); if (b.hidden) return true; return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_PRECEDING})()"));
    await pressKey(s, 'Escape', 'Escape', 27); await sleep(250);
    t('stacking: Escape closes only the top dialog, the edit dialog stays open',
      (await evaluate(s, "document.getElementById('delete-rival-modal').hidden")) && !(await evaluate(s, "document.getElementById('rival-modal').hidden")));
    await pressKey(s, 'Escape', 'Escape', 27); await sleep(250);
    t('stacking: a second Escape closes the edit dialog too', await evaluate(s, "document.getElementById('rival-modal').hidden"));

    mark('stacking clear-games-modal');
    await clickSel(s, '#clear-games-btn', { settle: 350 });
    await stackCheck('clear-games confirmation', 'clear-games-modal');
    await pressKey(s, 'Escape', 'Escape', 27); await sleep(250);

    mark('stacking wa-modal');
    await setFile('#wa-import-file', wa12);
    await stackCheck('WhatsApp importer', 'wa-modal');
    await pressKey(s, 'Escape', 'Escape', 27); await sleep(250);

    mark('stacking delete-game-modal');
    await hashTo(s, '#history', 1000);
    await clickSel(s, '#history-table button[aria-label="Delete game"]', { nth: 0, settle: 350 });
    await stackCheck('delete-game confirmation', 'delete-game-modal');
    await pressKey(s, 'Escape', 'Escape', 27); await sleep(250);

    // The toast is the app's last word on an action: it has to clear the
    // header and an open dialog, and stay under the shared offline banner.
    const layers = await evaluate(s, `(()=>{
      const probe = document.createElement('div');
      probe.className = 'share-toast';
      document.body.appendChild(probe);
      const z = getComputedStyle(probe).zIndex;
      probe.remove();
      const modal = document.getElementById('rival-modal');
      return { toast: parseInt(z, 10), modal: parseInt(getComputedStyle(modal).zIndex, 10), header: parseInt(getComputedStyle(document.getElementById('header')).zIndex, 10) };
    })()`);
    t('stacking: toast > dialog > header, and the toast stays below the shared offline banner (10100)',
      layers.toast > layers.modal && layers.modal > layers.header && layers.toast < 10100, JSON.stringify(layers));

    // A route change must close open dialogs: the view under them is swapped,
    // so an editor left open would show one rival's data over another's page
    // and Save would write to the rival the user is no longer looking at.
    mark('stacking route change closes dialogs');
    await hashTo(s, '#rival/r-bex', 1000);
    await clickSel(s, '.rival-header-actions .btn-ghost', { nth: 1, settle: 350 });
    t('editing a rival from its own page opens the dialog with that rival loaded',
      !(await evaluate(s, "document.getElementById('rival-modal').hidden")) && (await evaluate(s, "document.getElementById('rival-name').value")) === 'Bex',
      await evaluate(s, "document.getElementById('rival-name').value"));
    await hashTo(s, '#rival/r-ari', 900);
    t('navigating to another rival closes the open editor instead of leaving it over the new page',
      await evaluate(s, "document.getElementById('rival-modal').hidden"));
    t('after that navigation the page beneath is reachable again (no orphaned backdrop)',
      await evaluate(s, "(()=>{const b=document.getElementById('add-rival-btn')||document.querySelector('.rival-header-actions .btn-ghost'); const r=b.getBoundingClientRect(); const hit=document.elementFromPoint(r.left+r.width/2, r.top+r.height/2); return !!hit && !hit.closest('.modal')})()"));

    mark('stacking @390');
    await setViewport(s, 390, 844, true);
    await hashTo(s, '#dashboard', 1200);
    await clickSel(s, '#add-rival-btn', { settle: 350 });
    await stackCheck('add-rival dialog @390', 'rival-modal');
    t('390px: an open dialog still traps Tab inside the panel',
      await evaluate(s, "(()=>{const m=document.getElementById('rival-modal'); return m.contains(document.activeElement)})()"));
    await pressKey(s, 'Escape', 'Escape', 27); await sleep(250);
    t('390px: Escape closes the dialog and focus returns to the trigger',
      (await evaluate(s, "document.getElementById('rival-modal').hidden")) && (await evaluate(s, 'document.activeElement.id')) === 'add-rival-btn',
      await evaluate(s, 'document.activeElement.id'));

    // ---- #14 responsive containment ----
    // Every breakpoint the layout actually switches at, not just the two ends:
    // 480 (type floor), 768 (touch-target rules), 1024, and 1159/1160 - the
    // pair that bracket the continent band's three-tier grid, where the
    // 2026-08-22 audit found long names pushing the page sideways.
    for (const [w, h, mobile] of [[390, 844, true], [480, 900, true], [768, 1024, true], [1024, 900, false], [1159, 900, false], [1160, 900, false], [1280, 900, false]]) {
      await setViewport(s, w, h, mobile);
      for (const v of ['dashboard', 'rival/r-long', 'leaderboard', 'matrix', 'records', 'history']) {
        mark(`overflow ${w}px ${v}`);
        await hashTo(s, `#${v}`, 900);
        if (v === 'dashboard') { await clickSel(s, '.pred-label-toggle', { nth: 0, settle: 200 }); }
        const ov = await evaluate(s, OVERFLOW);
        t(`${w}px ${v}: no page-level horizontal scroll`, ov.scrollW <= ov.clientW + 1, JSON.stringify(ov));
      }
    }
    await setViewport(s, 390, 844, true);
    await hashTo(s, '#dashboard', 1200);
    // The strip's overflow state is written by an observer AFTER layout
    // settles at the new width, so reading it on a fixed settle is a race the
    // test loses under load: on a 4-way parallel run this reported
    // {scroll:"none", mask:false, scrollable:true} - the element was already
    // overflowing while the app had not yet said so. Wait for the state the
    // assertion is about. A timeout here is not silent: waitForExpr returns
    // false, the read below still happens, and the check fails with whatever
    // the strip actually shows.
    await waitForExpr(s, "(()=>{const n=document.querySelector('.view-tabs'); return !!n && n.scrollWidth > n.clientWidth && n.dataset.scroll === 'start'})()", { timeout: 5000 });
    const tabs = await evaluate(s, "(()=>{const n=document.querySelector('.view-tabs'); return {scroll:n.dataset.scroll, mask: getComputedStyle(n).maskImage !== 'none' || getComputedStyle(n).webkitMaskImage !== 'none', scrollable: n.scrollWidth > n.clientWidth}})()");
    t('390px: the tab strip is scrollable and fades its overflowing edge', tabs.scrollable && tabs.scroll === 'start' && tabs.mask, JSON.stringify(tabs));
    const days = await evaluate(s, "(()=>{const n=document.querySelector('.pred-day-tabs'); const r=n.getBoundingClientRect(); return {tabs:n.children.length, fit: n.scrollWidth <= n.clientWidth + 1, minFont: Math.min(...[...n.querySelectorAll('.pred-day-tab-name')].map(e=>parseFloat(getComputedStyle(e).fontSize)))}})()");
    t('390px: all 7 prediction day tabs fit without scrolling, text >= 10px', days.tabs === 7 && days.fit && days.minFont >= 10, JSON.stringify(days));
    const smallest = await evaluate(s, "(()=>{let min=99; for (const e of document.querySelectorAll('#todays-card *')) { if (!e.textContent.trim() || e.children.length) continue; min=Math.min(min, parseFloat(getComputedStyle(e).fontSize)); } return min})()");
    t('390px: no prediction-card text under 10px', smallest >= 10, String(smallest));
    const accFit = await evaluate(s, "(()=>{const out=[]; for (const w of document.querySelectorAll('#todays-card .pred-acc-badges')) { const col=w.closest('.pred-label').getBoundingClientRect(); for (const b of w.children) { const r=b.getBoundingClientRect(); if (r.left < col.left - 1 || r.right > col.right + 1) out.push(b.textContent); } } return {groups: document.querySelectorAll('#todays-card .pred-acc-badges').length, outside: out}})()");
    t('390px: the Spot-on and Order chips stay inside the player column', accFit.groups >= 2 && accFit.outside.length === 0, JSON.stringify(accFit));
    mark('axe dashboard @390');
    await axe(s, 'dashboard @390');
    await hashTo(s, '#matrix', 1000);
    const mx = await evaluate(s, "(()=>{const cells=[...document.querySelectorAll('.matrix-cell')]; const over=cells.filter(c=>{const r=c.querySelector('.matrix-record'); return r && r.scrollWidth>c.clientWidth+1}).length; const heads=[...document.querySelectorAll('.matrix-row-head')].filter(h=>h.scrollWidth>h.clientWidth+1).length; const wrap=document.getElementById('matrix-wrap'); const chip=[...document.querySelectorAll('.matrix-chip')].find(c=>/Bartholomew/.test(c.textContent)); return {over, heads, wrapScrolls: wrap.scrollWidth>wrap.clientWidth, chipInside: chip.getBoundingClientRect().right <= document.querySelector('.matrix-controls').getBoundingClientRect().right + 1}})()");
    t('390px matrix: scrolls inside its wrap, no cell or row-head overflow, long chip contained', mx.over === 0 && mx.heads === 0 && mx.wrapScrolls && mx.chipInside, JSON.stringify(mx));
    mark('axe matrix @390');
    await axe(s, 'matrix @390');
    await hashTo(s, '#rival/r-long', 1000);
    const longName = await evaluate(s, "(()=>{const h=document.querySelector('#rival-header h2'); const r=h.getBoundingClientRect(); return {right: Math.round(r.right), vw: innerWidth, overflow: h.scrollWidth > h.clientWidth + 1}})()");
    t('390px: a 57-character rival name wraps inside the header', longName.right <= longName.vw && !longName.overflow, JSON.stringify(longName));
    await setViewport(s, 1280, 900);
    await hashTo(s, '#dashboard', 1000);
    const longCard = await evaluate(s, "(()=>{const c=[...document.querySelectorAll('.dash-summary-card')].find(c=>/Bartholomew/.test(c.textContent)); if(!c) return {none:true}; const v=c.querySelector('.value'); return {overflow: v.scrollWidth > v.clientWidth + 1, cardRight: Math.round(c.getBoundingClientRect().right), stripRight: Math.round(document.getElementById('dash-summary').getBoundingClientRect().right)}})()");
    t('1280px: a long name in a summary card wraps instead of overflowing', longCard.none || (!longCard.overflow && longCard.cardRight <= longCard.stripRight + 1), JSON.stringify(longCard));

    // ---- "My average by round vs my rivals" band ----
    // Worked by hand from fixture(): 14 head-to-head days with round arrays
    // (the 12 synced days, Cy's manual tie, today); the totals-only loss,
    // Bex's rival-only day and the orphan are excluded. The rivals average
    // per day first (day -12 is Ari 90 / Bex 70 / long 75 = 78.33), then
    // over the days: 73.1 on every round. Mine: R1 79.8, R2 66.9, R3 79.8,
    // R4 75.5, R5 69.9. So R2 and R5 are behind, R5 costs the most points
    // (-3.2 x3 = -9.5, shown as "about 10"), R3 earns the most (+6.7 x2).
    mark('round band @1280');
    await seed(s, '#dashboard');
    const rb = await evaluate(s, `(()=>{const w=document.getElementById('dash-rounds'); if(!w) return {missing:true};
      const chips=[...w.querySelectorAll('.dash-round-chip')];
      return {hidden:w.hidden, sub:(w.querySelector('.dash-continents-sub')||{}).textContent,
        chips:chips.map(c=>({cls:c.className.replace('dash-round-chip','').trim(), mine:c.querySelector('.dash-round-mine').textContent,
          rivals:c.querySelector('.dash-round-rivals').textContent, diff:c.querySelector('.dash-round-diff').textContent})),
        insight:(w.querySelector('.dash-round-insight')||{}).textContent,
        afterContinents: document.getElementById('dash-continents').nextElementSibling === w}})()`);
    t('round band: visible under the continent band with 14 days counted', rb && !rb.hidden && rb.afterContinents && /^14 days/.test(rb.sub || ''), JSON.stringify(rb).slice(0, 220));
    t('round band: my averages and the rivals\' same-day averages per round',
      rb.chips && rb.chips.map(c => c.mine).join() === '79.8,66.9,79.8,75.5,69.9' && rb.chips.every(c => c.rivals === 'Rivals 73.1'),
      JSON.stringify(rb.chips));
    t('round band: R2 and R5 marked behind, R1/R3/R4 ahead',
      rb.chips && rb.chips.map(c => c.cls).join() === 'good,bad,good,good,bad', rb.chips && rb.chips.map(c => c.cls + ' ' + c.diff).join(' | '));
    t('round band: names Round 5 as the biggest gap and Round 3 as the biggest edge',
      /Biggest gap: Round 5, 3\.2 behind a round, about 10 points a day at ×3\./.test(rb.insight || '') &&
      /Biggest edge: Round 3, 6\.7 ahead, about 13 points a day\./.test(rb.insight || '') && /Net: \+12 points a day/.test(rb.insight || ''),
      rb.insight);
    const rbColor = await evaluate(s, `(()=>{const css=getComputedStyle(document.documentElement);
      const bad=document.querySelector('#dash-rounds .dash-round-chip.bad .dash-round-diff'); const good=document.querySelector('#dash-rounds .dash-round-chip.good .dash-round-diff');
      const probe=(v)=>{const e=document.createElement('span'); e.style.color=v; document.body.appendChild(e); const c=getComputedStyle(e).color; e.remove(); return c};
      return {bad:getComputedStyle(bad).color, badTok:probe(css.getPropertyValue('--bad').trim()), good:getComputedStyle(good).color, goodTok:probe(css.getPropertyValue('--good').trim()),
        mine:getComputedStyle(document.querySelector('#dash-rounds .dash-round-mine')).color, textTok:probe(css.getPropertyValue('--text').trim())}})()`);
    t('round band: gap badges compute to the --good / --bad tokens, averages to --text', rbColor.bad === rbColor.badTok && rbColor.good === rbColor.goodTok && rbColor.mine === rbColor.textTok, JSON.stringify(rbColor));
    for (const [w, h, mobile] of [[390, 844, true], [1280, 900, false]]) {
      await setViewport(s, w, h, mobile);
      await hashTo(s, '#dashboard', 1000);
      const fit = await evaluate(s, `(()=>{const w=document.getElementById('dash-rounds'); const wr=w.getBoundingClientRect();
        const chips=[...w.querySelectorAll('.dash-round-chip')]; const tops=[...new Set(chips.map(c=>Math.round(c.getBoundingClientRect().top)))];
        const over=chips.filter(c=>c.scrollWidth>c.clientWidth+1 || c.getBoundingClientRect().right>wr.right+1).length;
        const minFont=Math.min(...[...w.querySelectorAll('.dash-round-chip *')].filter(e=>!e.children.length).map(e=>parseFloat(getComputedStyle(e).fontSize)));
        return {rows:tops.length, over, minFont}})()`);
      t(`${w}px round band: chips contained, ${w === 390 ? 'wrapping onto two rows' : 'one row of five'}, text >= 10px`,
        fit.over === 0 && fit.rows === (w === 390 ? 2 : 1) && fit.minFont >= 10, JSON.stringify(fit));
    }

    // ---- leaderboard position after each round (predictions card) ----
    // Today's games replaced by a four-player day, worked by hand at weights
    // 1,1,2,3,3. Cumulative: me 70/135/295/520/709, Bex 70/140/280/490/700,
    // Ari 60/120/240/420/600, Cy 90/140/220/400/550; the long-named rival has
    // not played. R1: Cy 1, me+Bex tie 2, Ari 4. R2: Bex+Cy tie 1, me 3, Ari 4.
    // R3 onward: me 1, Bex 2, Ari 3, Cy 4. A shared place reads T#2.
    mark('round ranks @1280');
    {
      const base = fixture();
      const T = todayISO();
      const mine = [70, 65, 80, 75, 63];
      const rankGames = base.games.filter(g => g.date !== T);
      for (const [rivalId, theirs] of [['r-ari', [60, 60, 60, 60, 60]], ['r-bex', [70, 70, 70, 70, 70]], ['r-cy', [90, 50, 40, 60, 50]]]) {
        rankGames.push({ id: 'rk-' + rivalId, rivalId, date: T, note: '', createdAt: 999, myScores: mine, theirScores: theirs,
          myScore: mine.reduce((a, v, i) => a + v * [1, 1, 2, 3, 3][i], 0), theirScore: theirs.reduce((a, v, i) => a + v * [1, 1, 2, 3, 3][i], 0) });
      }
      await seed(s, '#dashboard', { maptapRivalsGames: JSON.stringify(rankGames) });
      await waitForExpr(s, "document.querySelectorAll('#todays-card .prc-rank').length>0");
      const READ = `JSON.stringify([...document.querySelectorAll('#todays-card-body .pred-row-wrap, #todays-card-body > .pred-row:not(.pred-row-head)')].map(w => {
        const name = ((w.querySelector('.pred-label-name')||{}).textContent||'').trim();
        return [name.split(' ').slice(1).join(' ').slice(0, 11), [...w.querySelectorAll('.prc')].map(c => { const p = c.querySelector('.prc-rank'); return p ? p.textContent : ''; }).join(' ')];
      }))`;
      const ranks = JSON.parse(await evaluate(s, READ));
      t('round ranks: every played player shows their position and movement after each round, in final-standing order',
        JSON.stringify(ranks) === JSON.stringify([
          ['Nikita', 'T#2 #3↓1 #1↑2 #1= #1='],
          ['Bex', 'T#2 T#1↑1 #2↓1 #2= #2='],
          ['Ari', '#4 #4= #3↑1 #3= #3='],
          ['Cy', '#1 T#1= #4↓3 #4= #4='],
          ['Bartholomew', '    '],
        ]), JSON.stringify(ranks));
      const rkColor = await evaluate(s, `(()=>{const css=getComputedStyle(document.documentElement);
        const probe=(v)=>{const e=document.createElement('span'); e.style.color=v; document.body.appendChild(e); const c=getComputedStyle(e).color; e.remove(); return c};
        const tok=(n)=>probe(css.getPropertyValue(n).trim());
        const pills=[...document.querySelectorAll('#todays-card .prc-rank')];
        const tierOk=pills.every(p=>{const r=Number(p.querySelector('.prc-rank-pos').textContent.replace(/^T?#/,''));
          const want=r===1?'is-gold':r===2?'is-silver':r===3?'is-bronze':null;
          const has=['is-gold','is-silver','is-bronze'].filter(c=>p.classList.contains(c));
          return want ? has.length===1&&has[0]===want : has.length===0;});
        const posColor=(cls)=>{const p=document.querySelector('#todays-card .prc-rank'+cls+' .prc-rank-pos'); return p&&getComputedStyle(p).color;};
        const goldUp=pills.find(p=>p.classList.contains('is-gold')&&p.querySelector('.prc-rank-move.is-up'));
        return {n:pills.length, tierOk,
          gold:posColor('.is-gold')===tok('--rank-gold'), silver:posColor('.is-silver')===tok('--rank-silver'),
          bronze:posColor('.is-bronze')===tok('--rank-bronze'), neutral:posColor(':not(.is-gold):not(.is-silver):not(.is-bronze)')===tok('--muted'),
          goldUpMove:!!goldUp&&getComputedStyle(goldUp.querySelector('.prc-rank-move')).color===tok('--good'),
          down:getComputedStyle(document.querySelector('#todays-card .prc-rank-move.is-down')).color===tok('--bad'),
          same:getComputedStyle(document.querySelector('#todays-card .prc-rank-move.is-same')).color===tok('--muted')}})()`);
      t('round ranks: #1/#2/#3 (ties included) take gold/silver/bronze and #4 stays neutral, while movement keeps --good / --bad / --muted independently',
        rkColor.n === 20 && Object.entries(rkColor).every(([k, v]) => k === 'n' || v === true), JSON.stringify(rkColor));
      const NOTE = "((document.querySelector('#todays-card .pred-rank-note')||{}).textContent||'')";
      const noteToday = await evaluate(s, NOTE);
      // Today is the 4th of 7 tabs (3 back, today, 3 ahead), so tomorrow is index 4.
      await evaluate(s, "(()=>{ document.querySelectorAll('#todays-card .pred-day-tab')[4].click(); return 1 })()");
      await sleep(400);
      const tomorrow = await evaluate(s, "document.querySelectorAll('#todays-card .prc-rank').length + document.querySelectorAll('#todays-card .pred-rank-note').length");
      await evaluate(s, "(()=>{ document.querySelectorAll('#todays-card .pred-day-tab')[3].click(); return 1 })()");
      await sleep(400);
      const back = JSON.parse(await evaluate(s, READ));
      const noteBack = await evaluate(s, NOTE);
      t('round ranks: the explanation line shows on a played day, an unplayed day shows neither it nor pills, and switching back restores both',
        noteToday === 'Rank after each round · Based on cumulative actual scores' && noteBack === noteToday &&
        tomorrow === 0 && JSON.stringify(back) === JSON.stringify(ranks), `note=${noteToday} tomorrow=${tomorrow} back=${JSON.stringify(back).slice(0, 120)}`);
      for (const [w, h, mobile] of [[390, 844, true], [1280, 900, false]]) {
        await setViewport(s, w, h, mobile);
        await hashTo(s, '#dashboard', 1000);
        const fit = await evaluate(s, `(()=>{const chips=[...document.querySelectorAll('#todays-card .prc')].filter(c=>c.querySelector('.prc-rank'));
          const out=chips.filter(c=>{const r=c.getBoundingClientRect(), p=c.querySelector('.prc-rank').getBoundingClientRect(); return p.left<r.left-0.5||p.right>r.right+0.5||p.bottom>r.bottom+0.5||c.scrollWidth>c.clientWidth+1}).length;
          const minFont=Math.min(...[...document.querySelectorAll('#todays-card .prc-rank *')].map(e=>parseFloat(getComputedStyle(e).fontSize)));
          return {chips:chips.length, out, minFont}})()`);
        t(`${w}px round ranks: every pill sits inside its chip, text >= 10px`, fit.chips === 20 && fit.out === 0 && fit.minFont >= 10, JSON.stringify(fit));
      }
      t('round ranks: no first-party JS errors', cleanErrors(s).length === 0, cleanErrors(s).join(' | '));
    }

    // ---- prediction day window: 3 days back, Today 4th, 3 days ahead ----
    // Expected labels come from Date.UTC arithmetic here, not from the app's
    // addDaysISO. Past-day actuals come from the fixture's own rows, and the
    // no-leak check proves a past day's prediction ignores rounds played after
    // it while the same new rounds DO move today's (so the check is not vacuous).
    mark('prediction day window');
    {
      const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
      const expectTabs = (iso) => {
        const [y, m, d] = iso.split('-').map(Number);
        return [-3, -2, -1, 0, 1, 2, 3].map(k => {
          const t2 = new Date(Date.UTC(y, m - 1, d + k));
          return k === 0 ? `Today${t2.getUTCDate()}` : `${DOW[t2.getUTCDay()]}${t2.getUTCDate()}`;
        });
      };
      const TABS = "JSON.stringify([...document.querySelectorAll('#todays-card .pred-day-tab')].map(e => ({ text: e.textContent.replace(/\\s+/g, ''), active: e.classList.contains('is-active'), pressed: e.getAttribute('aria-pressed') })))";
      const ROWS = `JSON.stringify([...document.querySelectorAll('#todays-card-body .pred-row-wrap, #todays-card-body > .pred-row:not(.pred-row-head)')].map(w => {
        const r = w.matches('.pred-row') ? w : w.querySelector('.pred-row');
        const name = ((w.querySelector('.pred-label-name')||{}).textContent||'').trim().split(' ').slice(1).join(' ').slice(0, 11);
        return [name, r.querySelector('.pred-predicted').textContent.trim(), r.querySelector('.pred-actual').textContent.trim(), w.querySelectorAll('.prc-rank').length];
      }))`;
      const STATUS = "(document.getElementById('todays-card-status')||{}).textContent";
      const clickTab = (i) => evaluate(s, `(()=>{ document.querySelectorAll('#todays-card .pred-day-tab')[${i}].click(); return 1 })()`);

      const T = todayISO();
      await seed(s, '#dashboard');
      await waitForExpr(s, "document.querySelectorAll('#todays-card .pred-row-wrap').length>0");
      const tabs = JSON.parse(await evaluate(s, TABS));
      t('day window: 7 tabs run 3 days back to 3 days ahead with Today 4th and selected by default',
        JSON.stringify(tabs.map(x => x.text)) === JSON.stringify(expectTabs(T)) &&
        tabs.every((x, i) => x.active === (i === 3) && x.pressed === String(i === 3)), JSON.stringify(tabs));

      // T-3 is a synced day in the fixture: Ari [60]x5 = 600, Bex [70]x5 = 700,
      // mine [70,65,80,75,63] = 70+65+160+225+189 = 709. Cy and the long name
      // did not play it.
      await clickTab(0);
      await sleep(400);
      const past = JSON.parse(await evaluate(s, ROWS));
      const pastActual = Object.fromEntries(past.map(r => [r[0], r[2]]));
      t('day window: a past day shows that day\'s logged actual totals and per-round ranks, and reads Game played',
        pastActual.Nikita === '709' && pastActual.Bex === '700' && pastActual.Ari === '600' &&
        past.filter(r => ['Nikita', 'Bex', 'Ari'].includes(r[0])).every(r => r[3] === 5) &&
        /Game played/.test(await evaluate(s, STATUS)),
        JSON.stringify(past));
      await clickTab(3);
      await sleep(400);
      const todayBefore = JSON.parse(await evaluate(s, ROWS));

      // Add a synced day AFTER T-3 (on T-1) with extreme scores on the same
      // cities, then compare: T-3's predictions must not move, today's must.
      const f = fixture();
      const geoT3 = f.games.find(g => g.date === addDays(T, -3) && g.rivalId === 'r-ari').cities;
      f.games.push({ id: 'leak', rivalId: 'r-ari', date: addDays(T, -1), note: 'synced from MapTap', createdAt: 9e12,
        cities: geoT3, myScores: [0, 0, 0, 0, 0], theirScores: [100, 100, 100, 100, 100], myScore: 0, theirScore: 1000 });
      f.games = f.games.filter(g => !(g.rivalId === 'r-ari' && g.date === addDays(T, -1) && g.id !== 'leak'));
      await seed(s, '#dashboard', { maptapRivalsGames: JSON.stringify(f.games) });
      await waitForExpr(s, "document.querySelectorAll('#todays-card .pred-row-wrap').length>0");
      const todayAfter = JSON.parse(await evaluate(s, ROWS));
      await clickTab(0);
      await sleep(400);
      const pastAfter = JSON.parse(await evaluate(s, ROWS));
      const pred = (rows) => JSON.stringify(rows.map(r => [r[0], r[1]]).sort());
      t('day window: rounds played after a past day never change that day\'s predictions, while they do change today\'s',
        pred(pastAfter) === pred(past) && pred(todayAfter) !== pred(todayBefore),
        `past ${pred(past)} -> ${pred(pastAfter)} | today ${pred(todayBefore)} -> ${pred(todayAfter)}`);

      // T-2 carries no stored puzzle (only Cy's hand-entered tie), so with the
      // puzzle fetch failing for that day there is nothing to show.
      const t2 = addDays(T, -2);
      failDailyToken = `${MONTHS[Number(t2.slice(5, 7)) - 1]}${Number(t2.slice(8))}.js`;
      await seed(s, '#dashboard');
      await waitForExpr(s, "document.querySelectorAll('#todays-card .pred-day-tab').length===7 && !document.querySelector('#todays-card .pred-day-tab.is-loading')");
      await clickTab(1);
      await sleep(400);
      const empty = await evaluate(s, "JSON.stringify({ status: document.getElementById('todays-card-status').textContent, text: ((document.querySelector('#todays-card-body .pred-empty')||{}).textContent||''), rows: document.querySelectorAll('#todays-card-body .pred-row-wrap').length, tabs: document.querySelectorAll('#todays-card .pred-day-tab').length })");
      // Same page: T-2's download failed (a genuine error) while T+1..T+3 got the
      // undated fixture before their day (downloaded, parsed, not provably this
      // year's: pending). Orange belongs to the error alone; Today keeps its accent.
      const tabLook = JSON.parse(await evaluate(s, `(()=>{
        const probe = (v) => { const e = document.createElement('span'); e.style.color = 'var(' + v + ')'; document.body.appendChild(e); const c = getComputedStyle(e).color; e.remove(); return c; };
        const tabs = [...document.querySelectorAll('#todays-card .pred-day-tab')];
        const look = (e) => ({ cls: e.className, num: getComputedStyle(e.querySelector('.pred-day-tab-num')).color, border: getComputedStyle(e).borderTopStyle, title: e.getAttribute('title') });
        return JSON.stringify({ warn: probe('--warn'), muted2: probe('--muted-2'), accent2: probe('--accent-2'), tabs: tabs.map(look) });
      })()`));
      failDailyToken = null;
      const em = JSON.parse(empty);
      t('day window: a past day with no puzzle data shows an empty state and no rows, and the tab strip stays',
        em.status === 'Puzzle unavailable' && /No puzzle data for this day/.test(em.text) && em.rows === 0 && em.tabs === 7, empty);
      {
        const [, err, , today, ...ahead] = tabLook.tabs;
        t('day tabs: a genuine download error is orange, an unverified future day is neutral (dashed, muted, never orange), and Today keeps its accent',
          /\bis-error\b/.test(err.cls) && err.num === tabLook.warn &&
          ahead.every(a => /\bis-pending\b/.test(a.cls) && !/\bis-error\b/.test(a.cls) && a.num === tabLook.muted2 && a.num !== tabLook.warn &&
            a.border === 'dashed' && a.title === 'Puzzle not yet verified for this year') &&
          /\bis-today\b/.test(today.cls) && !/\bis-(pending|error)\b/.test(today.cls) && today.num === tabLook.accent2,
          JSON.stringify(tabLook));
      }
      await clickTab(5);
      await sleep(300);
      const pend = JSON.parse(await evaluate(s, "JSON.stringify({ status: document.getElementById('todays-card-status').textContent, cls: document.getElementById('todays-card-status').className, text: ((document.querySelector('#todays-card-body .pred-empty')||{}).textContent||''), rows: document.querySelectorAll('#todays-card-body .pred-row-wrap').length })"));
      t('day window: an unverified future day says so, never "unpublished" or a load failure, and shows no rows',
        pend.status === 'Not yet verified' && /\bis-muted\b/.test(pend.cls) && /^Puzzle not yet verified for this year/.test(pend.text) &&
          !/published|couldn.t load/i.test(pend.text) && pend.rows === 0, JSON.stringify(pend));

      // Month, year and leap-day boundaries, on a page whose clock is moved.
      for (const [y, mo, d] of [[2027, 1, 2], [2028, 3, 1]]) {
        const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const cp = await open();
        try {
          await cp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{const R=Date;const off=new R(${y},${mo - 1},${d},12).getTime()-R.now();
            class D extends R{constructor(...a){if(a.length)super(...a);else super(R.now()+off);} static now(){return R.now()+off;}} window.Date=D;})()` });
          await setViewport(cp, 1280, 900);
          await seed(cp, '#dashboard');
          await waitForExpr(cp, "document.querySelectorAll('#todays-card .pred-day-tab').length===7");
          const got = JSON.parse(await evaluate(cp, TABS)).map(x => x.text);
          t(`day window: on ${iso} the tabs cross the boundary correctly`, JSON.stringify(got) === JSON.stringify(expectTabs(iso)),
            `${JSON.stringify(got)} vs ${JSON.stringify(expectTabs(iso))}`);
        } finally {
          await closePage(cdpPort, cp);
        }
      }

      // The puzzle file is named by month and day only and maptap.gg rewrites
      // it each year. On 2027-01-01 the December files carry 2026-12-xx ids
      // (that year's puzzles: shown), January 2-4 still carry LAST January's
      // ids (shown before the fix as if they were 2027's: now unavailable),
      // and January 1 is undated but fetched on the day (shown).
      {
        const dated = (idDate) => DAILY.replace(/\{ name: "([^"]+)"/g, (_, n) => `{ id: "${idDate}-${n.toLowerCase()}", name: "${n}"`);
        const files = { December29: dated('2026-12-29'), December30: dated('2026-12-30'), December31: dated('2026-12-31'),
          January1: DAILY, January2: dated('2026-01-02'), January3: dated('2026-01-03'), January4: dated('2026-01-04') };
        const yp = await newPage(cdpPort);
        try {
          await interceptNetwork(yp, (url) => {
            const m = /this_day_in_history\/([A-Za-z]+\d+)\.js$/.exec(url);
            if (m) return files[m[1]] ? { status: 200, contentType: 'application/javascript', body: files[m[1]] } : 'fail';
            if (BLOCK.test(url) || /maptap\.gg/.test(url)) return 'fail';
            return null;
          });
          await yp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{const R=Date;const off=new R(2027,0,1,12).getTime()-R.now();
            class D extends R{constructor(...a){if(a.length)super(...a);else super(R.now()+off);} static now(){return R.now()+off;}} window.Date=D;})()` });
          await setViewport(yp, 1280, 900);
          await seed(yp, '#dashboard');
          await waitForExpr(yp, "document.querySelectorAll('#todays-card .pred-day-tab').length===7 && !document.querySelector('#todays-card .pred-day-tab.is-loading')");
          const perTab = [];
          for (let i = 0; i < 7; i++) {
            await evaluate(yp, `(()=>{ document.querySelectorAll('#todays-card .pred-day-tab')[${i}].click(); return 1 })()`);
            await sleep(250);
            perTab.push(await evaluate(yp, "document.querySelectorAll('#todays-card-body .pred-row-wrap').length > 0 ? 'rows' : document.getElementById('todays-card-status').textContent"));
          }
          t('day window: across New Year only puzzles provably from the selected year show; last year\'s same-date files read Not yet verified',
            JSON.stringify(perTab) === JSON.stringify(['rows', 'rows', 'rows', 'rows', 'Not yet verified', 'Not yet verified', 'Not yet verified']),
            JSON.stringify(perTab));
        } finally {
          await closePage(cdpPort, yp);
        }
      }

      // Recovery: a future day pending on an undated file becomes available once
      // maptap.gg serves it with that day's ids, on the next selection after the
      // recheck interval (5 minutes, moved forward on the page clock), without a reload.
      {
        const T1 = addDays(T, 1);
        const token1 = `${MONTHS[Number(T1.slice(5, 7)) - 1]}${Number(T1.slice(8))}.js`;
        const datedT1 = DAILY.replace(/\{ name: "([^"]+)"/g, (_, n) => `{ id: "${T1}-${n.toLowerCase()}", name: "${n}"`);
        let publishedT1 = false;
        const rp = await newPage(cdpPort);
        try {
          await interceptNetwork(rp, (url) => {
            if (BLOCK.test(url)) return 'fail';
            if (url.endsWith('/' + token1)) return { status: 200, contentType: 'application/javascript', body: publishedT1 ? datedT1 : DAILY };
            if (/this_day_in_history/.test(url)) return { status: 200, contentType: 'application/javascript', body: DAILY };
            if (/maptap\.gg/.test(url)) return 'fail';
            return null;
          });
          // The page clock starts at NOON of T, as the moved-clock checks above do,
          // so moving it 6 minutes cannot cross midnight. On the real clock it did:
          // at 23:58 the move landed on the next day, Today shifted, and tab 5 was
          // no longer T1 (CI, 2026-11-28 23:58 UTC).
          const [ty, tm, td] = T.split('-').map(Number);
          await rp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{const R=Date;const base=new R(${ty},${tm - 1},${td},12).getTime()-R.now();
            class D extends R{constructor(...a){if(a.length)super(...a);else super(R.now()+base+(window.__off||0));} static now(){return R.now()+base+(window.__off||0);}} window.Date=D;})()` });
          await setViewport(rp, 1280, 900);
          await seed(rp, '#dashboard');
          await waitForExpr(rp, "document.querySelectorAll('#todays-card .pred-day-tab').length===7 && !document.querySelector('#todays-card .pred-day-tab.is-loading')");
          const tabAt = (i) => evaluate(rp, `(()=>{ document.querySelectorAll('#todays-card .pred-day-tab')[${i}].click(); return 1 })()`);
          await tabAt(4);
          await sleep(300);
          const before = await evaluate(rp, STATUS);
          publishedT1 = true;
          await tabAt(5);
          await tabAt(4);
          await sleep(500);
          const early = await evaluate(rp, STATUS);
          await evaluate(rp, '(()=>{ window.__off = 6 * 60 * 1000; return 1 })()');
          await tabAt(5);
          await tabAt(4);
          let after = '';
          try {
            await waitForExpr(rp, "document.querySelectorAll('#todays-card-body .pred-row-wrap').length>0", { timeout: 5000 });
          } catch { /* reported below */ }
          after = await evaluate(rp, `JSON.stringify({ status: ${STATUS}, rows: document.querySelectorAll('#todays-card-body .pred-row-wrap').length, tab: document.querySelectorAll('#todays-card .pred-day-tab')[4].className })`);
          const a = JSON.parse(after);
          t('day window: a pending future day is not refetched inside the recheck interval, and shows its predictions once maptap.gg serves it dated',
            before === 'Not yet verified' && early === 'Not yet verified' && a.rows > 0 && !/\bis-(pending|error)\b/.test(a.tab),
            `${before} | ${early} | ${after}`);
        } finally {
          await closePage(cdpPort, rp);
        }
      }
      // Issue #674: today's puzzle, verified and cached 7 hours ago, must still
      // show when its refresh fails, and the saved proof must be left as it was.
      {
        const tokT = `${MONTHS[Number(T.slice(5, 7)) - 1]}${Number(T.slice(8))}.js`;
        const key = 'maptapRivalsDailyCities/' + T;
        const saved = JSON.stringify({ v: 3, cachedAt: Date.now() - 7 * 3600 * 1000,
          cities: [[51.5074, -0.1278], [35.6762, 139.6503], [-33.8688, 151.2093], [40.7128, -74.006], [-1.2921, 36.8219]].map(([lat, lng]) => ({ lat, lng })) });
        failDailyToken = tokT;
        await seed(s, '#dashboard', { [key]: saved });
        await waitForExpr(s, "document.querySelectorAll('#todays-card .pred-day-tab').length===7 && !document.querySelector('#todays-card .pred-day-tab.is-loading')");
        const got = JSON.parse(await evaluate(s, `JSON.stringify({ status: ${STATUS}, rows: document.querySelectorAll('#todays-card-body .pred-row-wrap').length,
          today: document.querySelector('#todays-card .pred-day-tab.is-today').className, kept: localStorage.getItem(${JSON.stringify(key)}) === ${JSON.stringify(saved)} })`));
        failDailyToken = null;
        t('day window: a verified puzzle cached 7 hours ago still shows when its refresh fails, and the saved copy is kept (#674)',
          got.rows > 0 && got.status !== 'Puzzle unavailable' && !/\bis-(error|pending)\b/.test(got.today) && got.kept, JSON.stringify(got));
      }
      t('day window: no first-party JS errors', cleanErrors(s).length === 0, cleanErrors(s).join(' | '));
    }

    // ---- a stale rival id in the persisted matrix selection is harmless ----
    // Deleting a rival prunes it from state.matrixSelection, but only on the
    // device that did the delete: the rival list and the selection sync under
    // separate keys, so another device can boot with a selection naming a
    // rival that is gone. matrixRivals() filters the selection THROUGH
    // state.rivals rather than trusting it, which is the same rule that keeps
    // orphaned games out of the aggregates. Pinned because the alternative
    // (auto-pruning the selection on load) would let one device's delete
    // quietly rewrite another's saved view.
    mark('stale matrix selection');
    await seed(s, '#matrix', { maptapRivalsMatrixSelection: JSON.stringify(['r-ari', 'r-gone-forever', 'r-bex']) });
    await waitForExpr(s, "!!document.querySelector('.matrix-table')");
    const mxSel = await evaluate(s, "(()=>{const heads=[...document.querySelectorAll('.matrix-row-head .matrix-head-name')].map(e=>e.textContent.trim()); return {heads, stored: localStorage.getItem('maptapRivalsMatrixSelection')}})()");
    t('matrix ignores a selected rival that no longer exists and renders the real ones',
      mxSel.heads.length > 0 && !mxSel.heads.some(h => /gone/i.test(h)), JSON.stringify(mxSel.heads));
    t('the stale id is left in storage rather than silently rewritten',
      /r-gone-forever/.test(String(mxSel.stored)), String(mxSel.stored));
    t('no first-party JS errors rendering the matrix from a stale selection',
      cleanErrors(s).length === 0, cleanErrors(s).join(' | '));

    // ---- Path to parity reports FUTURE wins, at both widths ----
    // The reported case: 26W/128L/1T used to read "Need 51 flipped results to
    // reach parity", which is ceil(102/2) - how many PAST losses would have to
    // be rewritten - and reads as "win 51 more", which is false.
    mark('parity card');
    const parityGames = [];
    let pg = 0;
    const PDAY = (i) => addDays(todayISO(), -(i + 2));
    for (let i = 0; i < 26; i++) parityGames.push({ id: 'pw' + (++pg), rivalId: 'r-ari', date: PDAY(pg), myScores: [90, 90, 90, 90, 90], theirScores: [10, 10, 10, 10, 10], myScore: 900, theirScore: 100, note: '', createdAt: pg });
    for (let i = 0; i < 128; i++) parityGames.push({ id: 'pl' + (++pg), rivalId: 'r-ari', date: PDAY(pg), myScores: [10, 10, 10, 10, 10], theirScores: [90, 90, 90, 90, 90], myScore: 100, theirScore: 900, note: '', createdAt: pg });
    parityGames.push({ id: 'pt' + (++pg), rivalId: 'r-ari', date: PDAY(pg), myScores: [50, 50, 50, 50, 50], theirScores: [50, 50, 50, 50, 50], myScore: 500, theirScore: 500, note: '', createdAt: pg });
    const parityCard = `(()=>{const c=[...document.querySelectorAll('#rival-stat-cards .stat-card')].find(c=>/Path to parity|Record balance/.test(c.querySelector('.label').textContent));
      if (!c) return {none:true};
      const r=c.getBoundingClientRect(), v=c.querySelector('.value'), sb=c.querySelector('.sub');
      return { label:c.querySelector('.label').textContent.trim(), value:v.textContent.trim(), sub:sb?sb.textContent.trim():'',
               cls:c.className, overflow: v.scrollWidth > v.clientWidth + 1 || (sb && sb.scrollWidth > sb.clientWidth + 1),
               right: Math.round(r.right), vw: innerWidth };})()`;
    for (const [w, h, mobile] of [[1280, 900, false], [390, 844, true]]) {
      await setViewport(s, w, h, mobile);
      await seed(s, '#rival/r-ari', { maptapRivalsGames: JSON.stringify(parityGames) });
      await waitForExpr(s, "document.querySelectorAll('#rival-stat-cards .stat-card').length > 0");
      const pc = await evaluate(s, parityCard);
      t(`${w}px parity: 26W/128L/1T asks for the 102 FUTURE wins, never the halved 51`,
        !pc.none && pc.value === 'Need 102 more wins to even the record' && !/flipped|51/.test(pc.value), JSON.stringify(pc));
      t(`${w}px parity: the sub-line states the record it was computed from`,
        !pc.none && pc.sub === 'Current record: 26W · 128L · 1T', pc.sub);
      t(`${w}px parity: the card fits its column without clipping or widening the page`,
        !pc.none && !pc.overflow && pc.right <= pc.vw, JSON.stringify(pc));
    }
    // Even and ahead render sensibly instead of a negative or a stale ask.
    const evenGames = parityGames.filter(g => /^pt/.test(g.id) || Number(g.id.slice(2)) <= 26 || (/^pl/.test(g.id) && Number(g.id.slice(2)) <= 52));
    await setViewport(s, 1280, 900);
    await seed(s, '#rival/r-ari', { maptapRivalsGames: JSON.stringify(evenGames) });
    await waitForExpr(s, "document.querySelectorAll('#rival-stat-cards .stat-card').length > 0");
    const evenCard = await evaluate(s, parityCard);
    t('parity: an even record says so instead of asking for wins',
      evenCard.label === 'Record balance' && evenCard.value === 'The record is even' && !/is-bad/.test(evenCard.cls), JSON.stringify(evenCard));
    await seed(s, '#rival/r-ari', { maptapRivalsGames: JSON.stringify(parityGames.filter(g => /^pw/.test(g.id) || (/^pl/.test(g.id) && Number(g.id.slice(2)) <= 36))) });
    await waitForExpr(s, "document.querySelectorAll('#rival-stat-cards .stat-card').length > 0");
    const aheadCard = await evaluate(s, parityCard);
    t('parity: ahead reports the lead, with no negative number anywhere',
      aheadCard.label === 'Record balance' && /^Ahead by \d+ wins?$/.test(aheadCard.value) && !/-\d/.test(aheadCard.value + aheadCard.sub), JSON.stringify(aheadCard));
    await setViewport(s, 1280, 900);

    // ---- #4 local calendar days, in a RENDERED page under UTC+12 ----
    // tests/stats.test.js proves the helpers across four zones in child
    // processes; this proves the views built on them. The zone comes from
    // CDP's Emulation.setTimezoneOverride, not the TZ env var: snap-confined
    // Chromium ignores TZ, which is why the audit's Berlin probe silently ran
    // in the host zone and only its own precondition check noticed.
    mark('UTC+12 rendered day');
    const tzPage = await open();
    try {
      await setViewport(tzPage, 1280, 900);
      await tzPage.send('Emulation.setTimezoneOverride', { timezoneId: 'Pacific/Auckland' });
      await goto(tzPage, `${base}/apps/maptap-rivals/css/styles.css`, { settle: 150 });
      const zone = await evaluate(tzPage, "Intl.DateTimeFormat().resolvedOptions().timeZone");
      // The browser's OWN local day, which is what every view must agree with.
      const bToday = await evaluate(tzPage, "(()=>{const d=new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')})()");
      const legacy = await evaluate(tzPage, "new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()).toISOString().slice(0,10)");
      t('UTC+12: the browser really is in Pacific/Auckland and the legacy UTC expression drifts off today',
        zone === 'Pacific/Auckland' && legacy !== bToday, `${zone}: legacy ${legacy} vs local ${bToday}`);
      const f = fixture();
      f.games.push({ id: 'tz-today', rivalId: 'r-ari', date: bToday, myScores: [70, 70, 70, 70, 70], theirScores: [60, 60, 60, 60, 60], myScore: 700, theirScore: 600, note: '', createdAt: 9e12 });
      const kv = { ...SEED_KV(f) };
      await evaluate(tzPage, `(()=>{ for (const k of Object.keys(localStorage)) localStorage.removeItem(k); const kv=${JSON.stringify(kv)}; for (const [k,v] of Object.entries(kv)) localStorage.setItem(k, v); return 1 })()`);
      await goto(tzPage, `${base}${APP}#dashboard`, { settle: 1800 });
      await waitForExpr(tzPage, "document.querySelectorAll('.rival-card').length===4");
      const dayTabs = await evaluate(tzPage, "[...document.querySelectorAll('.pred-day-tab')].map(e=>(e.textContent||'').replace(/\\s+/g,' ').trim())");
      t('UTC+12: the 4th prediction day tab is the local Today and the 1st is three local days earlier',
        /Today/.test(String(dayTabs[3] || '')) && String(dayTabs[0] || '').endsWith(String(Number(addDays(bToday, -3).slice(8)))),
        JSON.stringify(dayTabs));
      const tzSummary = await evaluate(tzPage, "((document.querySelector('#dash-summary')||{}).textContent||'').replace(/\\s+/g,'')");
      // The expected count is DERIVED from the seed, not hardcoded. The fixture
      // dates some games relative to the host clock, so whenever the host's day
      // is also Auckland's (a UTC host before 12:00) its synced Ari game lands
      // on the same day as tz-today. One rival has one game per day (audit R-1),
      // so those two rows are ONE game and the summary reads 1, as it does when
      // the days differ. The rule being asserted is that the summary counts the
      // rival-days whose LOCAL day is today, whatever that number is.
      const tzExpected = new Set(f.games.filter((g) => g.date === bToday).map((g) => g.rivalId)).size;
      const tzWord = tzExpected === 1 ? 'game' : 'games';
      t('UTC+12: the summary counts the games logged today',
        new RegExp(`Today${tzExpected}${tzWord}logged`).test(tzSummary),
        `expected Today ${tzExpected} ${tzWord} :: ${tzSummary.slice(0, 200)}`);
      // The heatmap lives on a rival page; cells carry their ISO day in `title`.
      await hashTo(tzPage, '#rival/r-ari', 1500);
      const heat = await evaluate(tzPage, "(()=>{const cells=[...document.querySelectorAll('#heatmap-grid .heatmap-cell:not(.heatmap-empty)')]; const last=cells[cells.length-1]; return {last: last && last.title.slice(0,10), cells: cells.length}})()");
      t('UTC+12: the calendar heatmap ends on the browser local today, not yesterday',
        heat.last === bToday, `${heat.last} vs ${bToday} (${heat.cells} cells)`);
      t('UTC+12: no first-party JS errors under an overridden timezone', cleanErrors(tzPage).length === 0, cleanErrors(tzPage).join(' | '));
    } finally {
      await closePage(cdpPort, tzPage);
    }

    // ---- "Sync all rivals": progress, totals, and days only I played ----
    // Its own page with its own interceptor: the shared open() blackholes
    // cloudfunctions.net, and this is the one section that needs the MapTap
    // profile endpoint to actually answer (preflight included: the app posts
    // JSON, so a stub without Access-Control-Allow-Headers fails CORS and
    // every rival "fails" for a reason that has nothing to do with the app).
    mark('sync all rivals');
    const syncPage = await open2();
    try {
      await setViewport(syncPage, 1280, 900);
      await goto(syncPage, `${base}/apps/maptap-rivals/css/styles.css`, { settle: 150 });
      const bToday = await evaluate(syncPage, "(()=>{const d=new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')})()");
      const back = (n) => { const [y, m, d] = bToday.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d) - n * 86400000).toISOString().slice(0, 10); };
      const kv = {
        maptapRivalsMe: JSON.stringify('Nikita'),
        maptapRivalsMyIcon: JSON.stringify('🧭'),
        maptapRivalsMyMapTap: JSON.stringify('me_mt'),
        maptapRivalsMyProfile: JSON.stringify({ userId: 'u0', nickname: 'me_mt', joinDate: '2026-01-01', totalGames: 6, avgScore: 820, bestScore: 900, worstScore: 700, mostRecentDate: bToday, verifiedAt: '2026-08-20T15:30:00.000Z' }),
        maptapRivalsRivals: JSON.stringify(SYNC_RIVALS),
        maptapRivalsGames: JSON.stringify([]),
      };
      await evaluate(syncPage, `(()=>{ for (const k of Object.keys(localStorage)) localStorage.removeItem(k); const kv=${JSON.stringify(kv)}; for (const [k,v] of Object.entries(kv)) localStorage.setItem(k, v); return 1 })()`);
      // I played today and the four days before it; Ari played three of those
      // days, Bex one, Cy four, and NONE of them played today. Today is
      // therefore a day only I played, the case that used to leave the log
      // empty and every view reading as though I had not played at all.
      // Every rival has a profile here on purpose: a missing one would fail
      // its sync, and the run summary the checks below read would then be
      // reporting the fixture rather than the app.
      const mine = {}; for (let i = 0; i <= 4; i++) mine[back(i)] = SYNC_DAY([80, 82, 84, 86, 88]);
      const ari = {}; for (const i of [1, 2, 3]) ari[back(i)] = SYNC_DAY_SHUFFLED([70, 72, 74, 76, 78]);
      const bex = {}; bex[back(2)] = SYNC_DAY([60, 62, 64, 66, 68]);
      const cy = {}; for (const i of [1, 2, 3, 4]) cy[back(i)] = SYNC_DAY([90, 90, 90, 90, 90]);
      syncProfiles = { me_mt: mine, ari_mt: ari, bex_mt: bex, cy_mt: cy };
      await goto(syncPage, `${base}${APP}#dashboard`, { settle: 1500 });
      await waitForExpr(syncPage, "!!document.querySelector('#profile-card-actions button')");

      // Slow every fetch so the intermediate states are observable at all:
      // fulfilled-from-the-interceptor responses land in a millisecond, and a
      // progress counter nobody can catch is a progress counter nobody can
      // check. A MutationObserver records the label sequence, so the check
      // does not depend on sampling at the right moment either.
      await evaluate(syncPage, `(()=>{
        const orig = window.fetch;
        window.fetch = (...a) => new Promise(r => setTimeout(() => r(orig(...a)), 250));
        window.__seen = [];
        const read = () => {
          const b = document.querySelector('#profile-card-actions button');
          const l = document.querySelector('#profile-card-body .profile-status-line');
          const line = (b ? b.textContent : '') + ' || ' + (l ? l.textContent : '');
          if (window.__seen[window.__seen.length - 1] !== line) window.__seen.push(line);
        };
        new MutationObserver(read).observe(document.querySelector('#profile-card'), { childList: true, subtree: true, characterData: true });
        read();
        return 1;
      })()`);

      await evaluate(syncPage, `(()=>{ document.querySelector('#profile-card-actions button').click(); return 1 })()`);
      await waitForExpr(syncPage, "!document.querySelector('#profile-card-actions button').textContent.includes('Syncing')", { timeout: 20000 });
      await sleep(300);
      const seen = await evaluate(syncPage, "JSON.stringify(window.__seen)");
      t('sync all: the button and status line count the rivals off as they finish',
        /Syncing 0\/3…/.test(seen) && /Syncing 2\/3…/.test(seen) && /Synced 1 of 3 rivals/.test(seen),
        seen.slice(0, 220));

      const summary1 = await txt(syncPage, '#profile-card-body .profile-status-line');
      t('sync all: the finished run reports how many rivals and how many new games',
        /Synced all/.test(summary1) && /3 rivals synced/.test(summary1) && /\d+ new games/.test(summary1), summary1);

      const meOnly = await evaluate(syncPage, `(()=>{
        const g = JSON.parse(localStorage.getItem('maptapRivalsGames') || '[]');
        const today = g.filter(x => x.date === ${JSON.stringify(bToday)});
        return JSON.stringify({
          rivals: today.map(x => x.rivalId).sort(),
          mine: today.every(x => Array.isArray(x.myScores)),
          theirs: today.some(x => Array.isArray(x.theirScores)),
        });
      })()`);
      const ariRounds = await evaluate(syncPage, `JSON.stringify(JSON.parse(localStorage.getItem('maptapRivalsGames') || '[]')
        .filter(x => x.rivalId === 'r-ari' && Array.isArray(x.theirScores)).map(x => [x.theirScores, x.theirScore]))`);
      // Scores and the weighted total only: on these days I played too, so
      // the row's cities come from my in-order profile (the cities moving with
      // a re-ordered side is pinned in tests/stats.test.js).
      t('sync all: a rival day whose rounds arrive out of order is stored by round number, with its weighted total',
        ariRounds === JSON.stringify([0, 1, 2].map(() => [[70, 72, 74, 76, 78], 70 + 72 + 74 * 2 + 76 * 3 + 78 * 3])), ariRounds);

      t('sync all: a day only I played is stored against every rival, with no rival side invented',
        /"rivals":\["r-ari","r-bex","r-cy"\]/.test(meOnly) && /"mine":true/.test(meOnly) && /"theirs":false/.test(meOnly), meOnly);

      const myRow = await evaluate(syncPage, `(()=>{
        const row = [...document.querySelectorAll('#todays-card-body .pred-row:not(.pred-row-head)')]
          .find(r => /Nikita/.test(r.textContent || ''));
        const cells = row ? [...row.querySelectorAll('.pred-cell')].map(c => (c.textContent||'').replace(/\\s+/g,' ').trim()) : [];
        return JSON.stringify({ badge: ((document.querySelector('#todays-card-status')||{}).textContent||'').trim(), cells: cells.slice(0, 3) });
      })()`);
      t('sync all: my own actual score for a day only I played reaches the predictions card',
        /GAME PLAYED/i.test(myRow) && /"852"/.test(myRow), myRow);

      // Second run over the same data: nothing is new, and the line has to say
      // that rather than going quiet, which is indistinguishable from a no-op.
      await evaluate(syncPage, `(()=>{ document.querySelector('#profile-card-actions button').click(); return 1 })()`);
      await waitForExpr(syncPage, "!document.querySelector('#profile-card-actions button').textContent.includes('Syncing')", { timeout: 20000 });
      await sleep(300);
      const summary2 = await txt(syncPage, '#profile-card-body .profile-status-line');
      t('sync all: a second run says every rival was already up to date',
        /3 rivals synced/.test(summary2) && /all already up to date/.test(summary2) && !/new game/.test(summary2), summary2);

      t('sync all: no first-party JS errors across the run', cleanErrors(syncPage).length === 0, cleanErrors(syncPage).join(' | '));
    } finally {
      await closePage(cdpPort, syncPage);
    }

    t('no first-party JS errors across the suite', cleanErrors(s).length === 0, cleanErrors(s).join(' | '));
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  } catch (e) {
    // Name the last check that started, so a driver-level abort (the CDP
    // send timeout) points at the step that hung instead of just "timeout".
    t('maptap-rivals quality suite completed', false, `${String(e && e.message || e)} (last step: ${step})`);
  } finally {
    if (s) await closePage(cdpPort, s);
  }
  return R;
}
