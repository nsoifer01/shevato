// Trip Planner E2E: bulk approval of the assistant's proposals (2026-12-09).
//
// A reply that edits a hundred items used to be a hundred presses of "Apply
// change". This suite drives the real panel: a reply pasted on the Copy &
// paste tier (the same extract -> validate -> renderProposals path a live
// model reply takes), the bulk bar's checkboxes and buttons clicked by
// coordinate, the confirmation dialog, and localStorage read back after each
// step. Every expected value is derived here from the seed (which items an AI
// may touch, what each one's notes should become), never read off the app.
//
// Screenshots: set TP_BULK_SHOTS=<dir> to save the desktop and phone views of
// the bar; without it, nothing is written unless a check fails.
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import {
  recorder, freshIds, dbOf, trip, item, iso, openApp, openTab, readDb, tpErrors, closePage,
  evaluate, evalAsync, clickSel, setValue, waitForExpr, menuAct, toastText, screenshot, sleep, switchView,
} from './helpers.mjs';
import { EXTERNAL_HOSTS } from '../../../tests/browser/cdp.mjs';

const TIER_KEY = 'trip-planner:assist:tier';
const D = (n) => iso(40 + n);
const REF = / ?\[R-\d+\]/;

function bulkTrip(name = 'Bulk E2E', n = 6) {
  return trip({
    name,
    items: [
      item({ type: 'flight', title: 'Lisbon (LIS) to Porto (OPO)', startDate: D(0), startTime: '07:00', endDate: D(0), endTime: '08:00', status: 'booked', cost: 120, costCurrency: 'USD', details: 'Seat 12A [R-80] by the window.' }),
      item({ type: 'stay', title: 'Hotel Ribeira', location: 'Porto', startDate: D(0), endDate: D(6), status: 'booked', cost: 600, costCurrency: 'USD', confirmation: 'HR778', details: 'Late check-in [R-81] after ten.' }),
      item({ type: 'transport', title: 'Train to Coimbra', location: 'Coimbra', startDate: D(5), startTime: '09:00', status: 'to-book' }),
      item({ type: 'activity', title: 'Port cellar tour', location: 'Porto', startDate: D(1), startTime: '15:00', status: 'booked', details: 'Booked tour [R-90] meet at the door.' }),
      item({ type: 'activity', title: 'Lello bookshop', location: 'Porto', startDate: D(1), startTime: '09:30', status: 'to-book', confirmation: 'LL1', details: 'Timed entry [R-91] at nine.' }),
      item({ type: 'activity', title: 'Tram museum', location: 'Porto', startDate: D(2), startTime: '16:00', status: 'to-book', cost: 8, costCurrency: 'USD', details: 'Small museum [R-92] near the river.' }),
      item({ type: 'activity', title: 'Old town walk', location: 'Porto', startDate: D(3), startTime: '10:00', status: 'cancelled' }),
      ...Array.from({ length: n }, (_, i) => item({
        type: 'activity', title: `Viewpoint ${i + 1}`, location: 'Porto', startDate: D(1 + (i % 4)),
        startTime: `${String(10 + (i % 8)).padStart(2, '0')}:${String((i * 7) % 60).padStart(2, '0')}`, status: i % 2 ? 'decide' : 'to-book',
        details: `Go before sunset for the light. [R-${i + 1}] Bring water and a jacket.`,
      })),
    ],
  });
}
const byTitle = (t, title) => t.items.find((x) => x.title === title);
const strip = (it) => ({ op: 'update', match: { id: it.id }, set: { details: it.details.replace(REF, '') } });
const reply = (actions) => `Here are the changes.\n\n\`\`\`json\n${JSON.stringify({ tripActions: actions })}\n\`\`\``;

async function openPanel(s) {
  await evaluate(s, `(document.getElementById('assistBtn').click(), 1)`);
  await waitForExpr(s, `!document.getElementById('assistPanel').hidden`, { timeout: 6000 });
  await evaluate(s, `(()=>{const r=document.querySelector('#assistTierGroup input[value="copy"]'); if (r && !r.checked) r.click(); return 1})()`);
  await waitForExpr(s, `!!document.querySelector('#assistPasteBox')`, { timeout: 6000 });
}
async function pasteCards(s, actions, cards) {
  await setValue(s, '#assistPasteBox', reply(actions));
  await clickSel(s, '#assistPasteReview', { settle: 300 });
  return waitForExpr(s, `document.querySelectorAll('#assistMessages .assist-proposal').length === ${cards}`, { timeout: 15000 });
}
const BAR = '#assistMessages .ap-bulk';
const barText = (s, root = BAR) => evaluate(s, `(document.querySelector(${JSON.stringify(root)} + ' .apb-counts')||{}).textContent||''`);
const btnState = (s, act, root = BAR) => evaluate(s, `(()=>{const b=document.querySelector(${JSON.stringify(root)} + ' [data-bulk="${act}"]'); return b ? {text:b.textContent, disabled:b.disabled} : null})()`);
const confirmState = (s) => evaluate(s, `({open: document.getElementById('confirmOverlay').classList.contains('open'),
  title: document.getElementById('confirmTitle').textContent, text: document.getElementById('confirmText').textContent,
  danger: document.getElementById('confirmYes').classList.contains('danger')})`);
const summaryText = (s, root = '#assistMessages') => evaluate(s, `(document.querySelector(${JSON.stringify(root)} + ' .apb-summary .apb-done')||{}).textContent||''`);
const pendingTitles = (s) => evaluate(s, `[...document.querySelectorAll('#assistMessages .assist-proposal')]
  .filter(c => getComputedStyle(c).display !== 'none' && !c.classList.contains('done') && !c.classList.contains('stale'))
  .map(c => (c.querySelector('.ap-title')||{}).textContent || (c.querySelector('.ap-reason')||{}).textContent || '')`);
const cardIndex = (s, title) => evaluate(s, `[...document.querySelectorAll('#assistMessages .assist-proposal')].findIndex(c => (c.querySelector('.ap-title')||{}).textContent === ${JSON.stringify(title)})`);
async function tick(s, title, nth = 0) {
  const idx = await evaluate(s, `[...document.querySelectorAll('#assistMessages .assist-proposal')].map((c,i)=>[i,c]).filter(([i,c]) => (c.querySelector('.ap-title')||{}).textContent === ${JSON.stringify(title)}).map(([i])=>i)[${nth}]`);
  if (idx == null || idx < 0) return false;
  return clickSel(s, `#assistMessages .assist-proposal:nth-child(${idx + 3}) .ap-sel-box`, { settle: 150 });
}
async function pressYes(s) {
  await waitForExpr(s, `document.getElementById('confirmOverlay').classList.contains('open')`, { timeout: 4000 });
  await clickSel(s, '#confirmYes', { settle: 200 });
}
const itemsOf = async (s, id) => { const db = await readDb(s); return (db.trips.find((t) => t.id === id) || { items: [] }).items; };
// Every item compared field by field: what changed, on which item.
function fieldChanges(before, after) {
  const out = [];
  const a = new Map(after.map((x) => [x.id, x]));
  for (const b of before) {
    const x = a.get(b.id);
    if (!x) { out.push({ id: b.id, gone: true }); continue; }
    const keys = new Set([...Object.keys(b), ...Object.keys(x)]);
    for (const k of keys) if (JSON.stringify(b[k]) !== JSON.stringify(x[k])) out.push({ id: b.id, field: k });
  }
  for (const x of after) if (!before.some((b) => b.id === x.id)) out.push({ id: x.id, added: true });
  return out;
}

export async function run({ base, cdpPort }) {
  const R = [];
  const t = recorder(R);
  const shots = process.env.TP_BULK_SHOTS || '';
  if (shots) await mkdir(shots, { recursive: true });
  const shot = async (s, name) => { if (shots) await screenshot(s, path.join(shots, name)); };
  const withPage = async (label, opts, fn) => {
    let s = null;
    try {
      s = await openApp(cdpPort, base, opts);
      await fn(s);
      await t(`${label}: no page errors`, tpErrors(s).length === 0, tpErrors(s).slice(0, 2).join(' | '), s);
    } catch (e) {
      await t(`${label}: block ran`, false, String(e && e.stack || e).slice(0, 300), s);
    } finally {
      if (s) try { await closePage(cdpPort, s); } catch { /* gone */ }
    }
  };

  /* ===== A. updates only: protected items stay cards, Apply all is ONE save and ONE undo, the result exports and re-imports ===== */
  freshIds();
  const A = bulkTrip();
  await withPage('updates', { db: dbOf([A]), stores: { [TIER_KEY]: 'copy' } }, async (s) => {
    const before = await itemsOf(s, A.id);
    await openPanel(s);
    const views = A.items.filter((x) => /^Viewpoint/.test(x.title));
    const eligible = [...views, byTitle(A, 'Tram museum')];
    const protectedOnes = ['Port cellar tour', 'Lello bookshop', 'Lisbon (LIS) to Porto (OPO)', 'Hotel Ribeira'].map((n) => byTitle(A, n));
    await t('updates: 11 cards render', await pasteCards(s, [...eligible, ...protectedOnes].map(strip), 11), '', s);
    const counts = await barText(s);
    await t('updates: the bar counts 11 suggestions, all updates, 4 needing review, none selected',
      counts === '11 suggestions: 11 to update · 4 need your review · 0 selected', counts, s);
    await t('updates: Apply all offers the 7 a batch may apply', (await btnState(s, 'apply-all')).text === 'Apply all (7)', JSON.stringify(await btnState(s, 'apply-all')), s);
    await t('updates: Apply selected starts disabled at 0', JSON.stringify(await btnState(s, 'apply-selected')) === JSON.stringify({ text: 'Apply selected (0)', disabled: true }), '', s);
    const boxes = await evaluate(s, `document.querySelectorAll('#assistMessages .ap-sel-box').length`);
    await t('updates: one labelled checkbox per eligible card', boxes === 7
      && await evaluate(s, `[...document.querySelectorAll('#assistMessages .ap-sel-box')].every(b => /^Select: Update: /.test(b.getAttribute('aria-label')))`), String(boxes), s);
    const notes = await evaluate(s, `[...document.querySelectorAll('#assistMessages .ap-bulk-note')].map(n => n.textContent)`);
    await t('updates: the four protected cards say why they are not in Apply all',
      notes.length === 4 && notes.some((n) => /booked/.test(n)) && notes.some((n) => /confirmation number/.test(n))
      && notes.some((n) => /a flight/.test(n)) && notes.some((n) => /a stay/.test(n)), JSON.stringify(notes), s);
    const diffs = await evaluate(s, `[...document.querySelectorAll('#assistMessages .assist-proposal')].map(c => ({
      t: (c.querySelector('.ap-title')||{}).textContent, del: [...c.querySelectorAll('.ap-wdiff del')].map(d => d.textContent),
      rows: [...c.querySelectorAll('.ap-diff dt')].map(d => d.textContent) }))`);
    await t('updates: every card shows a Details row whose deleted words are its reference, and no other field',
      diffs.every((d) => d.rows.join() === 'Details' && d.del.length === 1 && /^removed: \[R-\d+\]\s*$/.test(d.del[0])), JSON.stringify(diffs.slice(0, 3)), s);
    if (shots) {
      await evaluate(s, `document.querySelector('${BAR}').closest('.ap-bulk-host').scrollIntoView({ block: 'start' })`);
      await shot(s, 'bulk-desktop-1280-pending.png');
    }

    // the bar stays in reach at the bottom of a long reply
    const sticky = await evaluate(s, `(()=>{const sc=document.querySelector('.tp-assist-scroll'); sc.scrollTop = sc.scrollHeight;
      const b=document.querySelector('${BAR}').getBoundingClientRect(), r=sc.getBoundingClientRect();
      return {bar:b.top, top:r.top, bottom:r.bottom}})()`);
    await t('updates: scrolled to the end of the reply, the bar is still on screen at the top of the panel',
      sticky.bar >= sticky.top - 1 && sticky.bar < sticky.top + 40, JSON.stringify(sticky), s);
    await shot(s, 'bulk-desktop-1280-scrolled.png');

    await clickSel(s, `${BAR} [data-bulk="apply-all"]`, { settle: 250 });
    const c = await confirmState(s);
    await t('updates: Apply all asks first, with the batch summarised',
      c.open && c.title === 'Apply 7 changes?' && /7 changes to "Bulk E2E": 7 to update\./.test(c.text) && /One Undo takes the whole batch back/.test(c.text) && !c.danger,
      JSON.stringify(c), s);
    await shot(s, 'bulk-desktop-1280-confirm.png');
    await pressYes(s);
    await waitForExpr(s, `/applied/.test((document.querySelector('#assistMessages .apb-done')||{}).textContent||'')`, { timeout: 8000 });
    const after = await itemsOf(s, A.id);
    const ch = fieldChanges(before, after);
    const want = eligible.map((x) => x.id).sort();
    await t('updates: exactly the 7 eligible items changed, each in `details` only',
      ch.every((x) => x.field === 'details') && JSON.stringify(ch.map((x) => x.id).sort()) === JSON.stringify(want), JSON.stringify(ch), s);
    await t('updates: each new note is the old one with its reference removed',
      eligible.every((x) => after.find((y) => y.id === x.id).details === x.details.replace(REF, '')), '', s);
    await t('updates: the summary line says 7 changes applied', (await summaryText(s)) === '✓ 7 changes applied', await summaryText(s), s);
    await t('updates: one toast reports the batch', /Applied 7 changes/.test(await toastText(s)), await toastText(s), s);
    await t('updates: the applied cards are folded away; the 4 protected ones stay',
      JSON.stringify((await pendingTitles(s)).sort()) === JSON.stringify(protectedOnes.map((x) => x.title).sort()), JSON.stringify(await pendingTitles(s)), s);
    await clickSel(s, '#assistMessages .apb-summary [data-bulk="details"]', { settle: 200 });
    const list = await evaluate(s, `[...document.querySelectorAll('#assistMessages .apb-list li')].map(l => l.textContent)`);
    await t('updates: View details lists the 7 changes', list.length === 7 && list.every((l) => /^Update: /.test(l)), JSON.stringify(list), s);
    await shot(s, 'bulk-desktop-1280-done.png');

    await clickSel(s, '#assistMessages .apb-summary [data-bulk="undo"]', { settle: 500 });
    const undone = await itemsOf(s, A.id);
    await t('updates: ONE Undo restores every item exactly', JSON.stringify(undone) === JSON.stringify(before), '', s);
    await t('updates: and that was the only history step the batch made', await evaluate(s, `document.getElementById('undoBtn').disabled`), '', s);
    await t('updates: the cards are back, pending', (await pendingTitles(s)).length === 11 && (await btnState(s, 'apply-all')).text === 'Apply all (7)', JSON.stringify(await pendingTitles(s)), s);

    // again, then export the result and import it on a clean device
    await clickSel(s, `${BAR} [data-bulk="apply-all"]`, { settle: 250 });
    await pressYes(s);
    await waitForExpr(s, `/applied/.test((document.querySelector('#assistMessages .apb-done')||{}).textContent||'')`, { timeout: 8000 });
    const applied = await itemsOf(s, A.id);
    await evaluate(s, `(window.ShevatoJsonFile.downloadText = (name, text) => { window.__exported = text; return name; }, 1)`);
    await evaluate(s, `(document.getElementById('assistCloseBtn') && document.getElementById('assistCloseBtn').click(), 1)`);
    await menuAct(s, 'export-trip');
    const exported = await evaluate(s, `window.__exported || ''`);
    await t('updates: the export carries the applied notes',
      !!exported && JSON.parse(exported).trip.items.filter((x) => /^Viewpoint/.test(x.title)).every((x) => !REF.test(x.details)), '', s);
    let s2 = null;
    try {
      s2 = await openApp(cdpPort, base, { db: null });
      await evaluate(s2, `(()=>{const dt=new DataTransfer(); dt.items.add(new File([${JSON.stringify(exported)}], 'bulk.json', {type:'application/json'}));
        const i=document.getElementById('importFile'); i.files=dt.files; i.dispatchEvent(new Event('change',{bubbles:true})); return 1})()`);
      await waitForExpr(s2, `(JSON.parse(localStorage.getItem('trip-planner:v1')||'{"trips":[]}').trips||[]).some(t => t.name === 'Bulk E2E')`, { timeout: 8000 });
      const imported = (await readDb(s2)).trips.find((x) => x.name === 'Bulk E2E').items;
      const key = (x) => `${x.title}|${x.startDate}`;
      const strip2 = (x) => { const o = { ...x }; delete o.id; delete o.createdAt; return o; };
      const same = applied.every((x) => {
        const y = imported.find((z) => key(z) === key(x));
        return y && JSON.stringify(Object.entries(strip2(x)).sort()) === JSON.stringify(Object.entries(strip2(y)).filter(([k]) => k in strip2(x)).sort());
      });
      await t('updates: re-imported on a clean device, every item matches the applied result', same && imported.length === applied.length, `${imported.length}/${applied.length}`, s2);
    } finally { if (s2) try { await closePage(cdpPort, s2); } catch { /* gone */ } }
  });

  /* ===== B. mixed: adds, removes, updates; selected; conflicts; dismiss one, several, all ===== */
  freshIds();
  const B = bulkTrip('Mixed E2E', 4);
  await withPage('mixed', { db: dbOf([B]), stores: { [TIER_KEY]: 'copy' } }, async (s) => {
    const before = await itemsOf(s, B.id);
    await openPanel(s);
    const v = (i) => byTitle(B, `Viewpoint ${i}`);
    const picnic = { op: 'add', item: { type: 'activity', title: 'Picnic in the park', location: 'Porto', startDate: D(2), startTime: '12:30', details: 'Bread and cheese.' } };
    const cruise = { op: 'add', item: { type: 'activity', title: 'Sunset cruise', location: 'Porto', startDate: D(3), startTime: '18:00' } };
    const actions = [
      picnic,
      { op: 'add', item: { type: 'transport', title: 'Night bus to Lisbon', location: 'Lisbon', startDate: D(4), startTime: '23:00' } },
      { op: 'remove', match: { id: v(1).id } },
      { op: 'remove', match: { id: byTitle(B, 'Tram museum').id } },
      { op: 'update', match: { id: v(2).id }, set: { details: 'First rewrite.' } },
      { op: 'update', match: { id: v(2).id }, set: { title: 'Viewpoint two' } },
      cruise, cruise,
      { op: 'update', match: { id: 'no-such-item' }, set: { details: 'x' } },
      strip(v(3)),
    ];
    await t('mixed: 10 cards render', await pasteCards(s, actions, 10), '', s);
    const counts = await barText(s);
    await t('mixed: counts adds, updates, removes, the invalid card and the two needing review',
      counts === '10 suggestions: 4 to add, 3 to update, 2 to remove · 1 cannot apply · 2 need your review · 0 selected', counts, s);
    await tick(s, 'Picnic in the park');
    await tick(s, 'Viewpoint 1');
    await t('mixed: ticking two cards selects two', (await btnState(s, 'apply-selected')).text === 'Apply selected (2)' && /2 selected$/.test(await barText(s)), await barText(s), s);
    await clickSel(s, `${BAR} [data-bulk="apply-selected"]`, { settle: 250 });
    const c = await confirmState(s);
    await t('mixed: a batch with a removal names it and asks with the destructive button',
      c.open && c.title === 'Apply 2 changes?' && /1 to add, 1 to remove/.test(c.text) && /This removes "Viewpoint 1"\./.test(c.text) && c.danger, JSON.stringify(c), s);
    await pressYes(s);
    await waitForExpr(s, `/2 changes applied/.test((document.querySelector('#assistMessages .apb-done')||{}).textContent||'')`, { timeout: 8000 });
    let now = await itemsOf(s, B.id);
    let ch = fieldChanges(before, now);
    await t('mixed: only the two selected changes were applied',
      ch.length === 2 && ch.some((x) => x.id === v(1).id && x.gone) && ch.some((x) => x.added && now.find((y) => y.id === x.id).title === 'Picnic in the park'), JSON.stringify(ch), s);

    // conflicting operations in one batch: neither side is applied
    await clickSel(s, `${BAR} [data-bulk="apply-all"]`, { settle: 250 });
    const c2 = await confirmState(s);
    await t('mixed: Apply all says one change goes and four need review',
      c2.open && c2.title === 'Apply 1 change?' && /4 suggestions need your review/.test(c2.text), JSON.stringify(c2), s);
    await pressYes(s);
    await waitForExpr(s, `/3 changes applied/.test((document.querySelector('#assistMessages .apb-done')||{}).textContent||'')`, { timeout: 8000 });
    now = await itemsOf(s, B.id);
    await t('mixed: the item with two changes is untouched, and the cruise was not added at all',
      JSON.stringify(now.find((x) => x.id === v(2).id)) === JSON.stringify(before.find((x) => x.id === v(2).id))
      && !now.some((x) => x.title === 'Sunset cruise') && now.find((x) => x.id === v(3).id).details === v(3).details.replace(REF, ''), '', s);
    const notes = await evaluate(s, `[...document.querySelectorAll('#assistMessages .ap-bulk-note')].map(n => n.textContent)`);
    await t('mixed: the four left behind say why',
      notes.filter((n) => /another change in this batch/.test(n)).length === 2 && notes.filter((n) => /more than once/.test(n)).length === 2, JSON.stringify(notes), s);

    // dismiss one by its own button, one by selection: the conflict is gone
    const idx = await cardIndex(s, 'Sunset cruise');
    await clickSel(s, `#assistMessages .assist-proposal:nth-child(${idx + 3}) [data-act="reject-proposal"]`, { settle: 200 });
    await tick(s, 'Viewpoint two');
    await clickSel(s, `${BAR} [data-bulk="dismiss-selected"]`, { settle: 250 });
    await t('mixed: the individual and the selected dismissals both removed their card',
      !(await pendingTitles(s)).includes('Viewpoint two') && (await pendingTitles(s)).filter((x) => x === 'Sunset cruise').length === 1, JSON.stringify(await pendingTitles(s)), s);
    await t('mixed: dismissing wrote nothing', JSON.stringify(await itemsOf(s, B.id)) === JSON.stringify(now), '', s);
    await clickSel(s, `${BAR} [data-bulk="apply-all"]`, { settle: 250 });
    await pressYes(s);
    await waitForExpr(s, `/5 changes applied/.test((document.querySelector('#assistMessages .apb-done')||{}).textContent||'')`, { timeout: 8000 });
    now = await itemsOf(s, B.id);
    await t('mixed: once alone, the remaining update and the single cruise apply',
      now.find((x) => x.id === v(2).id).details === 'First rewrite.' && now.filter((x) => x.title === 'Sunset cruise').length === 1, '', s);
    const kept = JSON.stringify(now);
    await clickSel(s, `${BAR} [data-bulk="dismiss-all"]`, { settle: 250 });
    const c3 = await confirmState(s);
    await t('mixed: Dismiss all asks, naming what is at stake', c3.open && c3.title === 'Dismiss 3 suggestions?' && /Nothing in your trip changes/.test(c3.text), JSON.stringify(c3), s);
    await pressYes(s);
    await waitForExpr(s, `document.querySelector('${BAR}').hidden`, { timeout: 4000 });
    await t('mixed: every pending card is gone, the summary stays, the trip is untouched',
      (await pendingTitles(s)).length === 0 && (await summaryText(s)) === '✓ 5 changes applied' && JSON.stringify(await itemsOf(s, B.id)) === kept, await summaryText(s), s);
    await t('mixed: protected items never changed',
      ['Lisbon (LIS) to Porto (OPO)', 'Hotel Ribeira', 'Train to Coimbra', 'Port cellar tour', 'Lello bookshop', 'Tram museum', 'Old town walk']
        .every((n) => JSON.stringify(now.find((x) => x.title === n)) === JSON.stringify(before.find((x) => x.title === n))), '', s);
  });

  /* ===== C. stale and missing targets: another tab edits one item and deletes another before Apply all ===== */
  freshIds();
  const C = bulkTrip('Stale E2E', 4);
  await withPage('stale', { db: dbOf([C]), stores: { [TIER_KEY]: 'copy' } }, async (s) => {
    await openPanel(s);
    const v = (i) => byTitle(C, `Viewpoint ${i}`);
    await pasteCards(s, [1, 2, 3, 4].map((i) => strip(v(i))), 4);
    let tab = null;
    try {
      tab = await openTab(cdpPort, base);
      await evaluate(tab, `(()=>{const db=JSON.parse(localStorage.getItem('trip-planner:v1')); const t=db.trips[0];
        t.items.find(x=>x.id===${JSON.stringify(v(1).id)}).details='Typed later in another tab.';
        t.items=t.items.filter(x=>x.id!==${JSON.stringify(v(2).id)}); localStorage.setItem('trip-planner:v1', JSON.stringify(db)); return 1})()`);
    } finally { if (tab) try { await closePage(cdpPort, tab); } catch { /* gone */ } }
    await sleep(600, 'the storage event reaches the first tab');
    await clickSel(s, `${BAR} [data-bulk="apply-all"]`, { settle: 250 });
    const c = await confirmState(s);
    await t('stale: the dialog counts 2 to apply and 2 that no longer match', c.open && c.title === 'Apply 2 changes?' && /2 no longer match the trip/.test(c.text), JSON.stringify(c), s);
    await pressYes(s);
    await waitForExpr(s, `/applied/.test((document.querySelector('#assistMessages .apb-done')||{}).textContent||'')`, { timeout: 8000 });
    const now = await itemsOf(s, C.id);
    await t('stale: the newer text survives, the deleted item stays deleted, the others are applied',
      now.find((x) => x.id === v(1).id).details === 'Typed later in another tab.' && !now.some((x) => x.id === v(2).id)
      && [3, 4].every((i) => now.find((x) => x.id === v(i).id).details === v(i).details.replace(REF, '')), '', s);
    await t('stale: the summary says what happened', (await summaryText(s)) === '✓ 2 changes applied · 2 could not be applied', await summaryText(s), s);
  });

  /* ===== D. storage full: nothing applied, nothing claimed, cards ready to try again ===== */
  freshIds();
  const Dt = bulkTrip('Quota E2E', 4);
  await withPage('quota', { db: dbOf([Dt]), stores: { [TIER_KEY]: 'copy' } }, async (s) => {
    const before = await itemsOf(s, Dt.id);
    await openPanel(s);
    const v = (i) => byTitle(Dt, `Viewpoint ${i}`);
    await pasteCards(s, [1, 2, 3, 4].map((i) => strip(v(i))), 4);
    // on the instance, the way the site's sync layer wraps it (a prototype
    // patch is never reached through that wrapper)
    await evaluate(s, `(()=>{ window.__full = true; const orig = localStorage.setItem;
      localStorage.setItem = function (k, v) { if (window.__full && k === 'trip-planner:v1') throw new DOMException('full', 'QuotaExceededError'); return orig.call(this, k, v); }; return 1 })()`);
    await clickSel(s, `${BAR} [data-bulk="apply-all"]`, { settle: 250 });
    await pressYes(s);
    await waitForExpr(s, `/none of the 4 changes was applied/.test((document.querySelector('${BAR} .apb-status')||{}).textContent||'')`, { timeout: 8000 });
    await t('quota: the failure is said, in a toast and on the bar', /none of the 4 changes was applied/.test(await toastText(s)), await toastText(s), s);
    await t('quota: no card claims success and all four are still pending', (await pendingTitles(s)).length === 4 && (await summaryText(s)) === '', '', s);
    await t('quota: storage is unchanged', JSON.stringify(await itemsOf(s, Dt.id)) === JSON.stringify(before), '', s);
    // one card's own button under the same failure
    const idx = await cardIndex(s, 'Viewpoint 1');
    await clickSel(s, `#assistMessages .assist-proposal:nth-child(${idx + 3}) [data-act="accept-proposal"]`, { settle: 300 });
    await t('quota: a single card is not marked done either', (await pendingTitles(s)).length === 4, '', s);
    // room again: the memory was never touched, so one card applies alone
    await evaluate(s, `(window.__full = false, 1)`);
    await clickSel(s, `#assistMessages .assist-proposal:nth-child(${idx + 3}) [data-act="accept-proposal"]`, { settle: 400 });
    const ch = fieldChanges(before, await itemsOf(s, Dt.id));
    await t('quota: after room frees, one press stores that one change and nothing from the refused batch',
      ch.length === 1 && ch[0].id === v(1).id && ch[0].field === 'details', JSON.stringify(ch), s);
  });

  /* ===== E. repeated presses: the bar locks while applying, and the batch is ONE history step ===== */
  freshIds();
  const E = bulkTrip('Repeat E2E', 3);
  await withPage('repeat', { db: dbOf([E]), stores: { [TIER_KEY]: 'copy' } }, async (s) => {
    const before = await itemsOf(s, E.id);
    await openPanel(s);
    await pasteCards(s, [1, 2, 3].map((i) => strip(byTitle(E, `Viewpoint ${i}`))), 3);
    await clickSel(s, `${BAR} [data-bulk="apply-all"]`, { settle: 250 });
    await waitForExpr(s, `document.getElementById('confirmOverlay').classList.contains('open')`, { timeout: 4000 });
    const locked = await evaluate(s, `(()=>{ const y=document.getElementById('confirmYes'); y.click(); y.click();
      const a=document.querySelector('${BAR} [data-bulk="apply-all"]'); const was=a.disabled; a.click();
      return { disabled: was, dialog: document.getElementById('confirmOverlay').classList.contains('open') } })()`);
    await t('repeat: while it applies, Apply all is disabled and a press opens nothing', locked.disabled && !locked.dialog, JSON.stringify(locked), s);
    await waitForExpr(s, `/3 changes applied/.test((document.querySelector('#assistMessages .apb-done')||{}).textContent||'')`, { timeout: 8000 });
    await clickSel(s, '#undoBtn', { settle: 500 });
    await t('repeat: one Undo restores everything, and there is no second step', JSON.stringify(await itemsOf(s, E.id)) === JSON.stringify(before)
      && await evaluate(s, `document.getElementById('undoBtn').disabled`), '', s);
  });

  /* ===== F. switching trips before applying: the cards go with the trip, nothing is written anywhere ===== */
  freshIds();
  const F1 = bulkTrip('Trip one', 3);
  const F2 = bulkTrip('Trip two', 3);
  await withPage('switch', { db: dbOf([F1, F2], F1.id), stores: { [TIER_KEY]: 'copy' } }, async (s) => {
    const before = JSON.stringify((await readDb(s)).trips);
    await openPanel(s);
    await pasteCards(s, [1, 2, 3].map((i) => strip(byTitle(F1, `Viewpoint ${i}`))), 3);
    await evaluate(s, `(()=>{const sel=document.getElementById('tripSelect'); sel.value=${JSON.stringify(F2.id)}; sel.dispatchEvent(new Event('change',{bubbles:true})); return 1})()`);
    await waitForExpr(s, `document.getElementById('tripSelect').value === ${JSON.stringify(F2.id)}`, { timeout: 4000 });
    await t('switch: the other trip\'s cards and bar are gone', await evaluate(s, `!document.querySelector('#assistMessages .assist-proposal') && !document.querySelector('${BAR}')`), '', s);
    await t('switch: neither trip changed', JSON.stringify((await readDb(s)).trips) === before, '', s);
  });

  /* ===== G. the booking reader: a calendar's events get the same bar; a trip deleted meanwhile writes nothing ===== */
  freshIds();
  const G = bulkTrip('Calendar E2E', 2);
  const G2 = bulkTrip('Bystander', 2);
  const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0',
    ...[['Wine tasting', 1, '1700'], ['Cooking class', 2, '1100'], ['Fado show', 3, '2100']].flatMap(([name, d, hm]) => [
      'BEGIN:VEVENT', `UID:${name}`, `DTSTART:${D(d).replace(/-/g, '')}T${hm}00`, `SUMMARY:${name}`, 'END:VEVENT']),
    'END:VCALENDAR'].join('\r\n');
  await withPage('calendar', { db: dbOf([G, G2], G.id) }, async (s) => {
    await menuAct(s, 'import-booking');
    await setValue(s, '#importBookingPaste', ics);
    const IBAR = '#importBookingResult .ap-bulk';
    await waitForExpr(s, `!!document.querySelector('${IBAR}')`, { timeout: 10000 });
    await t('calendar: three events get the bulk bar in the booking dialog', (await barText(s, IBAR)) === '3 suggestions: 3 to add · 0 selected', await barText(s, IBAR), s);
    await clickSel(s, `${IBAR} [data-bulk="apply-all"]`, { settle: 250 });
    await pressYes(s);
    await waitForExpr(s, `JSON.parse(localStorage.getItem('trip-planner:v1')).trips.find(t=>t.id===${JSON.stringify(G.id)}).items.length === ${G.items.length + 3}`, { timeout: 8000 });
    const now = await itemsOf(s, G.id);
    await t('calendar: all three were added to the trip the dialog was opened on',
      ['Wine tasting', 'Cooking class', 'Fado show'].every((n) => now.filter((x) => x.title === n).length === 1), '', s);

    // the trip disappears under an open dialog (another device deleted it)
    await menuAct(s, 'import-booking');
    await setValue(s, '#importBookingPaste', ics.replace(/Wine tasting/g, 'Port tasting').replace(/Cooking class/g, 'Tile class').replace(/Fado show/g, 'Jazz night'));
    await waitForExpr(s, `document.querySelectorAll('#importBookingResult .ap-bulk').length === 1 && /Port tasting/.test(document.getElementById('importBookingResult').textContent)`, { timeout: 10000 });
    const bystander = JSON.stringify((await readDb(s)).trips.find((x) => x.id === G2.id));
    let tab = null;
    try {
      tab = await openTab(cdpPort, base);
      await evaluate(tab, `(()=>{const db=JSON.parse(localStorage.getItem('trip-planner:v1')); db.trips=db.trips.filter(t=>t.id!==${JSON.stringify(G.id)});
        db.activeTripId=${JSON.stringify(G2.id)}; localStorage.setItem('trip-planner:v1', JSON.stringify(db)); return 1})()`);
    } finally { if (tab) try { await closePage(cdpPort, tab); } catch { /* gone */ } }
    await sleep(600, 'the storage event reaches the first tab');
    await clickSel(s, `${IBAR} [data-bulk="apply-all"]`, { settle: 300 });
    const db = await readDb(s);
    await t('calendar: with its trip gone, Apply all writes nothing and says so',
      !db.trips.some((x) => x.id === G.id) && JSON.stringify(db.trips.find((x) => x.id === G2.id)) === bystander
      && /no longer here/.test(await toastText(s)), await toastText(s), s);
  });

  /* ===== H. hundreds: 320 updates on a phone, timed, sticky, one undo ===== */
  freshIds();
  const H = bulkTrip('Large E2E', 320);
  await withPage('large', { db: dbOf([H]), stores: { [TIER_KEY]: 'copy' }, viewport: [390, 844] }, async (s) => {
    const before = await itemsOf(s, H.id);
    await openPanel(s);
    const targets = H.items.filter((x) => /^Viewpoint/.test(x.title));
    await setValue(s, '#assistPasteBox', reply(targets.map(strip)));
    const rendered = await evalAsync(s, `new Promise(res => { const t0 = performance.now(); document.getElementById('assistPasteReview').click();
      const poll = () => document.querySelector('${BAR}') ? res(Math.round(performance.now() - t0)) : setTimeout(poll, 5); poll(); })`);
    await t('large: 320 cards and their bar render', await evaluate(s, `document.querySelectorAll('#assistMessages .assist-proposal').length`) === 320, `render ${rendered} ms`, s);
    const geo = await evaluate(s, `(()=>{ const b=document.querySelector('${BAR}'); const btns=[...b.querySelectorAll('button')].map(x=>x.getBoundingClientRect());
      return { over: b.scrollWidth - b.clientWidth, vw: innerWidth, right: Math.max(...btns.map(r=>r.right)), minH: Math.min(...btns.map(r=>r.height)) } })()`);
    await t('large: at 390 px the bar fits, and every button is a 44 px target', geo.over <= 0 && geo.right <= geo.vw && geo.minH >= 44, JSON.stringify(geo), s);
    await evaluate(s, `(()=>{const sc=document.querySelector('.tp-assist-scroll'); sc.scrollTop = sc.scrollHeight / 2; return 1})()`);
    await sleep(150, 'scroll paints');
    const sticky = await evaluate(s, `(()=>{const b=document.querySelector('${BAR}').getBoundingClientRect(), r=document.querySelector('.tp-assist-scroll').getBoundingClientRect(); return {bar:b.top, top:r.top}})()`);
    await t('large: halfway down 320 cards the bar is still at the top of the panel', Math.abs(sticky.bar - sticky.top) < 40, JSON.stringify(sticky), s);
    await shot(s, 'bulk-mobile-390-scrolled.png');
    await clickSel(s, `${BAR} [data-bulk="apply-all"]`, { settle: 250 });
    await waitForExpr(s, `document.getElementById('confirmOverlay').classList.contains('open')`, { timeout: 4000 });
    await shot(s, 'bulk-mobile-390-confirm.png');
    const applied = await evalAsync(s, `new Promise(res => { const t0 = performance.now(); document.getElementById('confirmYes').click();
      const poll = () => /applied/.test((document.querySelector('#assistMessages .apb-done')||{}).textContent||'') ? res(Math.round(performance.now() - t0)) : setTimeout(poll, 5); poll(); })`);
    const after = await itemsOf(s, H.id);
    const ch = fieldChanges(before, after);
    await t('large: all 320 applied, notes only', ch.length === 320 && ch.every((x) => x.field === 'details'), `apply ${applied} ms; ${ch.length} changes`, s);
    await t('large: render and apply each finish inside 5 s', rendered < 5000 && applied < 5000, `render ${rendered} ms, apply ${applied} ms`, s);
    await evaluate(s, `(document.querySelector('#assistMessages .apb-summary').scrollIntoView({ block: 'start' }), 1)`);
    await shot(s, 'bulk-mobile-390-done.png');
    await clickSel(s, '#assistMessages .apb-summary [data-bulk="undo"]', { settle: 800 });
    await t('large: one Undo restores all 320', JSON.stringify(await itemsOf(s, H.id)) === JSON.stringify(before), '', s);
  });

  /* ===== I. opening hours in a batch (2026-12-09): a notes-only change applies past a warning the item already had,
     a change that moves a visit into closed hours waits on its own card with the reason, and every count the
     traveller reads equals what was stored. Places is mocked; hours are 11:00-22:00 (09:00-18:00 for the tea garden). ===== */
  const WEEK = (open, close) => ({ periods: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ open: { day, min: open }, close: { day, min: close } })), special: [] });
  const VENUE_HOURS = { 'Noodle Counter': WEEK(660, 1320), 'Dumpling House': WEEK(660, 1320), 'Tea Garden': WEEK(540, 1080), 'Lantern Walk': WEEK(0, 1439), 'River Steps': WEEK(0, 1439) };
  const hoursNet = (log, mode = 'ok') => (url, request) => {
    if (!url.includes('tp-places')) return EXTERNAL_HOSTS.test(url) ? 'fail' : null;
    let body = {};
    try { body = JSON.parse(request.postData || '{}'); } catch { /* recorded as empty */ }
    if (body.budget === true) return { status: 200, body: { left: 500, scope: 'free_month', resetAt: 0 } };
    const qs = Array.isArray(body.queries) ? body.queries : [];
    log.push(...qs.map((q) => (q && q.q) || String(q)));
    if (mode === 'fail') return { status: 502, body: { error: 'upstream' } };
    return { status: 200, body: { attribution: { text: 'Google Maps', url: 'https://www.google.com/maps' }, results: qs.map((q) => {
      const text = (q && q.q) || String(q), id = (q && q.id) || text;
      const name = Object.keys(VENUE_HOURS).find((n) => text.includes(n));
      return name
        ? { id, query: text, status: 'ok', name: text, mapsUri: 'https://maps.google.com/?cid=9', placeId: 'pid-' + name.replace(/\W/g, ''),
          verified: true, areaBasis: 'point', confidence: 1, lat: 41.15, lon: -8.61, ratingIncluded: false, hours: VENUE_HOURS[name] }
        : { id, query: text, status: 'no_match', reason: 'not_found' };
    }) } };
  };
  const venue = (title, startTime, details) => item({ type: 'activity', title, location: 'Porto', mapsQuery: `${title} Porto`, startDate: D(1),
    startTime, endTime: '', status: 'to-book', details });
  const hoursTrip = (name) => trip({ name, items: [
    venue('Noodle Counter', '10:20', 'We queue from 10:20 [R-1]; the doors open at 11:00.'),
    venue('Dumpling House', '12:00', 'Lunch [R-2] by the river.'),
    venue('Tea Garden', '15:00', 'Afternoon tea [R-3].'),
    venue('Lantern Walk', '20:00', 'Evening walk [R-4].'),
    venue('River Steps', '09:00', 'Morning steps, no reference here.'),
  ] });
  const echoAct = (it, set) => ({ op: 'update', match: { id: it.id }, set: { type: it.type, title: it.title, location: it.location,
    mapsQuery: it.mapsQuery, startDate: it.startDate, startTime: it.startTime, details: it.details, ...set } });
  const mixedActions = (T) => [
    echoAct(byTitle(T, 'Noodle Counter'), { details: byTitle(T, 'Noodle Counter').details.replace(REF, '') }),   // notes only, item opens later
    echoAct(byTitle(T, 'Tea Garden'), { details: byTitle(T, 'Tea Garden').details.replace(REF, '') }),           // notes only
    echoAct(byTitle(T, 'Dumpling House'), { startTime: '23:30' }),                                               // moves into closed hours
    echoAct(byTitle(T, 'Lantern Walk'), { details: byTitle(T, 'Lantern Walk').details.replace(REF, '') }),       // goes stale below
    echoAct(byTitle(T, 'River Steps'), {}),                                                                      // changes nothing
    { op: 'update', match: { id: 'no-such-item' }, set: { details: 'x' } },                                      // invalid
  ];
  const changedIds = (before, after) => [...new Set(fieldChanges(before, after).map((x) => x.id))].sort();
  const appliedNumber = (text) => { const m = /Applied (\d+) change/.exec(text || ''); return m ? Number(m[1]) : 0; };
  const editInOtherTab = async (T) => {
    let tab = null;
    try {
      tab = await openTab(cdpPort, base);
      await evaluate(tab, `(()=>{const db=JSON.parse(localStorage.getItem('trip-planner:v1'));
        db.trips[0].items.find(x=>x.id===${JSON.stringify(byTitle(T, 'Lantern Walk').id)}).details='Typed later in another tab.';
        localStorage.setItem('trip-planner:v1', JSON.stringify(db)); return 1})()`);
    } finally { if (tab) try { await closePage(cdpPort, tab); } catch { /* gone */ } }
    await sleep(600, 'the storage event reaches the first tab');
  };
  for (const [w, h] of [[1280, 900], [390, 844]]) {
    freshIds();
    const I = hoursTrip(`Hours E2E ${w}`);
    const hlog = [];
    await withPage(`hours ${w}`, { db: dbOf([I]), stores: { [TIER_KEY]: 'copy' }, viewport: [w, h], net: hoursNet(hlog) }, async (s) => {
      await openPanel(s);
      await t(`hours ${w}: 6 cards render`, await pasteCards(s, mixedActions(I), 6), '', s);
      // the move's own card judges the time it moves to, from the hours that just landed
      const judged = await waitForExpr(s, `!!document.querySelector('#assistMessages .assist-proposal .tp-hours[data-verdict="closed"]')`, { timeout: 10000 });
      const lines = await evaluate(s, `[...document.querySelectorAll('#assistMessages .assist-proposal')].map(c => ({
        t: (c.querySelector('.ap-title')||{}).textContent || '', hours: (c.querySelector('.tp-hours')||{}).textContent || '' }))`);
      await t(`hours ${w}: only the card that moves a visit carries an hours line, and it says closed at 11:30 PM`,
        judged && lines.filter((l) => l.hours).length === 1 && /^Closed at 11:30 PM/.test(lines.find((l) => l.t === 'Dumpling House').hours),
        JSON.stringify(lines), s);
      await t(`hours ${w}: the venues were looked up (mocked Places)`, ['Noodle Counter', 'Dumpling House', 'Tea Garden'].every((n) => hlog.some((q) => q.includes(n))), JSON.stringify(hlog), s);
      await editInOtherTab(I);
      const before = await itemsOf(s, I.id);
      await clickSel(s, `${BAR} [data-bulk="apply-all"]`, { settle: 250 });
      const c = await confirmState(s);
      // derived from the rule: 2 notes-only changes apply; the move into closed hours and the no-op wait; the edited one is stale
      await t(`hours ${w}: the dialog counts 2 to apply, 2 for review and 1 that no longer matches`,
        c.open && c.title === 'Apply 2 changes?' && /2 suggestions need your review/.test(c.text) && /1 no longer matches the trip/.test(c.text), JSON.stringify(c), s);
      await pressYes(s);
      await waitForExpr(s, `/applied/.test((document.querySelector('#assistMessages .apb-done')||{}).textContent||'')`, { timeout: 8000 });
      const after = await itemsOf(s, I.id);
      const status = await evaluate(s, `(document.querySelector('${BAR} .apb-status')||{}).textContent||''`);
      const changed = changedIds(before, after);
      await t(`hours ${w}: the number the bar reports applied equals the items that changed in storage`,
        appliedNumber(status) === changed.length && changed.length === 2 && appliedNumber(await toastText(s)) === changed.length, `${status} | ${JSON.stringify(changed)}`, s);
      await t(`hours ${w}: the two notes-only changes are stored, notes only; the early queue time is untouched`,
        JSON.stringify(changed) === JSON.stringify([byTitle(I, 'Noodle Counter').id, byTitle(I, 'Tea Garden').id].sort())
        && fieldChanges(before, after).every((x) => x.field === 'details')
        && after.find((x) => x.title === 'Noodle Counter').startTime === '10:20', JSON.stringify(fieldChanges(before, after)), s);
      await t(`hours ${w}: the summary line says the same numbers`,
        (await summaryText(s)) === '✓ 2 changes applied · 1 could not be applied · 2 left for your review', await summaryText(s), s);
      const notes = await evaluate(s, `[...document.querySelectorAll('#assistMessages .assist-proposal')].map(c => ({
        t: (c.querySelector('.ap-title')||{}).textContent || '', note: (c.querySelector('.ap-bulk-note')||{}).textContent || '' })).filter(x => x.note)`);
      await t(`hours ${w}: the held move says why, in its own words, and the no-op says it changes nothing`,
        notes.some((n) => n.t === 'Dumpling House' && /closed at 11:30 PM \(its regular hours\)/.test(n.note))
        && notes.some((n) => n.t === 'River Steps' && /changes nothing/.test(n.note)), JSON.stringify(notes), s);
      await evaluate(s, `(document.querySelector('#assistMessages .apb-summary').scrollIntoView({ block: 'start' }), 1)`);
      if (shots) await shot(s, `hours-mixed-batch-${w}.png`);

      // the held move, from its own card: the explicit override
      const idx = await cardIndex(s, 'Dumpling House');
      await clickSel(s, `#assistMessages .assist-proposal:nth-child(${idx + 3}) [data-act="accept-proposal"]`, { settle: 300 });
      const k = await evaluate(s, `({ open: document.getElementById('confirmOverlay').classList.contains('open'), title: document.getElementById('confirmTitle').textContent,
        text: document.getElementById('confirmText').textContent, yes: document.getElementById('confirmYes').textContent,
        alt: document.getElementById('confirmAlt').hidden ? '' : document.getElementById('confirmAlt').textContent })`);
      await t(`hours ${w}: its own button asks, offering "Keep this time" and "Edit the item"`,
        k.open && k.title === 'Closed at that time' && k.yes === 'Keep this time' && k.alt === 'Edit the item' && /closed at 11:30 PM/.test(k.text), JSON.stringify(k), s);
      const foot = await evaluate(s, `(()=>{ const r=[...document.querySelectorAll('#confirmOverlay .modal-foot button')].filter(b=>!b.hidden).map(b=>b.getBoundingClientRect());
        return { right: Math.max(...r.map(x=>x.right)), vw: innerWidth, minH: Math.min(...r.map(x=>x.height)), n: r.length } })()`);
      await t(`hours ${w}: the three dialog buttons fit the screen`, foot.n === 3 && foot.right <= foot.vw && foot.minH >= 36, JSON.stringify(foot), s);
      if (shots) await shot(s, `hours-keep-this-time-${w}.png`);
      await pressYes(s);
      await sleep(400, 'the kept change is written');
      const kept = (await itemsOf(s, I.id)).find((x) => x.title === 'Dumpling House');
      await t(`hours ${w}: "Keep this time" stores the move and the exception, for that date, time and venue`,
        kept.startTime === '23:30' && !!kept.hoursOverride && kept.hoursOverride.date === D(1) && kept.hoursOverride.time === '23:30' && /^[0-9a-f]{8}$/.test(kept.hoursOverride.venue),
        JSON.stringify(kept), s);
      const all = await itemsOf(s, I.id);
      await t(`hours ${w}: the summary now counts 3 applied, which is exactly what changed since the reply`,
        (await summaryText(s)) === '✓ 3 changes applied · 1 could not be applied · 1 left for your review' && changedIds(before, all).length === 3, await summaryText(s), s);

      // the warnings stay where they show: the Days view still says both, the kept one says it was kept
      await evaluate(s, `(document.getElementById('assistCloseBtn') && document.getElementById('assistCloseBtn').click(), 1)`);
      await switchView(s, 'days');
      await waitForExpr(s, `[...document.querySelectorAll('.dc-hours')].filter(e => e.textContent).length >= 2`, { timeout: 6000 });
      const days = await evaluate(s, `[...document.querySelectorAll('.dc-hours')].map(e => e.textContent).filter(Boolean)`);
      await t(`hours ${w}: Days still warns that the queue starts before opening, and marks the kept late visit as kept`,
        days.some((x) => /^Opens at 11:00 AM/.test(x) && !/kept/.test(x)) && days.some((x) => /^Closed at 11:30 PM/.test(x) && /kept by you$/.test(x)), JSON.stringify(days), s);
      await evaluate(s, `([...document.querySelectorAll('.dc-hours')].find(e => /kept by you/.test(e.textContent)).scrollIntoView({ block: 'center' }), 1)`);
      if (shots) await shot(s, `hours-days-kept-${w}.png`);
    });
  }

  /* ===== J. the same batch with storage full, and with Places failing: counts still equal what was stored ===== */
  freshIds();
  const J = hoursTrip('Hours quota E2E');
  await withPage('hours quota', { db: dbOf([J]), stores: { [TIER_KEY]: 'copy' }, net: hoursNet([]) }, async (s) => {
    await openPanel(s);
    await pasteCards(s, mixedActions(J), 6);
    await waitForExpr(s, `!!document.querySelector('#assistMessages .tp-hours[data-verdict="closed"]')`, { timeout: 10000 });
    const before = await itemsOf(s, J.id);
    await evaluate(s, `(()=>{ const orig = localStorage.setItem;
      localStorage.setItem = function (k, v) { if (k === 'trip-planner:v1') throw new DOMException('full', 'QuotaExceededError'); return orig.call(this, k, v); }; return 1 })()`);
    await clickSel(s, `${BAR} [data-bulk="apply-all"]`, { settle: 250 });
    await pressYes(s);
    await waitForExpr(s, `/none of the/.test((document.querySelector('${BAR} .apb-status')||{}).textContent||'')`, { timeout: 8000 });
    const status = await evaluate(s, `(document.querySelector('${BAR} .apb-status')||{}).textContent||''`);
    await t('hours quota: a failed save reports none applied, stores nothing, and no card says done',
      /none of the 3 changes was applied/.test(status) && changedIds(before, await itemsOf(s, J.id)).length === 0
      && (await summaryText(s)) === '' && appliedNumber(await toastText(s)) === 0, status, s);
  });
  freshIds();
  const K = hoursTrip('Hours offline E2E');
  const klog = [];
  await withPage('hours provider down', { db: dbOf([K]), stores: { [TIER_KEY]: 'copy' }, net: hoursNet(klog, 'fail') }, async (s) => {
    await openPanel(s);
    await pasteCards(s, mixedActions(K).filter((a) => a.match.id !== byTitle(K, 'Lantern Walk').id), 5);
    for (let i = 0; i < 40 && !klog.some((q) => q.includes('Dumpling House')); i++) await sleep(100, 'the lookup is attempted');
    await sleep(800, 'the failed lookup settles');
    await t('hours provider down: the lookup was attempted', klog.some((q) => q.includes('Dumpling House')), JSON.stringify(klog), s);
    const before = await itemsOf(s, K.id);
    await clickSel(s, `${BAR} [data-bulk="apply-all"]`, { settle: 250 });
    await pressYes(s);
    await waitForExpr(s, `/applied/.test((document.querySelector('#assistMessages .apb-done')||{}).textContent||'')`, { timeout: 8000 });
    const after = await itemsOf(s, K.id);
    const status = await evaluate(s, `(document.querySelector('${BAR} .apb-status')||{}).textContent||''`);
    await t('hours provider down: with no hours to check nothing is refused for hours; the move applies, unverified, and the count matches storage',
      appliedNumber(status) === changedIds(before, after).length && changedIds(before, after).length === 3
      && after.find((x) => x.title === 'Dumpling House').startTime === '23:30' && !after.find((x) => x.title === 'Dumpling House').hoursOverride,
      `${status} | ${JSON.stringify(fieldChanges(before, after))}`, s);
  });

  /* ===== L. a REALLY full origin (2026-12-09): Chromium's own quota, not a fake throw. 40 updates with long notes and
     Photon stalled. The trip write gives up derivable caches (this app's, and the FPL Planner's declared-derivable
     cache) and never another app's data; with nothing left to give up the batch is refused whole, the cards stay,
     and Apply all after room frees stores exactly the batch. ===== */
  freshIds();
  const Lt = bulkTrip('Full origin E2E', 40);
  const photon = [];
  const fullNet = (url) => {
    if (/photon\.komoot\.io/.test(url)) { photon.push(url); return 'hold'; }
    return EXTERNAL_HOSTS.test(url) ? 'fail' : null;
  };
  // Long notes, all different, under DETAILS_MAX (5000): 40 x ~4.6k chars is ~185k more to store.
  // The app trims notes, so none may end on a space. The second batch is 300 characters longer per item, so it needs room.
  const longNotes = (i, tag, len) => (`${tag} ${i}: ` + Array.from({ length: 140 }, (_, k) => `step ${k + 1} for stop ${i}, allow time and carry water;`).join(' ')).slice(0, len).trim();
  const longBatch = (tag, len) => Lt.items.filter((x) => /^Viewpoint/.test(x.title))
    .map((x, i) => ({ op: 'update', match: { id: x.id }, set: { details: longNotes(i + 1, tag, len), ...(i < 3 ? { mapsQuery: `Harbour Gymnasium ${i + 1} Porto` } : {}) } }));
  // Notes over 500 characters are stored split (packDetailsForStorage); compare the whole text, as the app reads it.
  const fullItems = (s, id) => evaluate(s, `(()=>{ const db = JSON.parse(localStorage.getItem('trip-planner:v1'));
    window.TripLogic.unpackDetailsFromStorage(db); return (db.trips.find(t => t.id === ${JSON.stringify(id)}) || { items: [] }).items })()`);
  // Every key here is seeded by this block and removed in its finally: openApp clears only trip-planner:* keys.
  const OTHER_DATA = ['maptapRivalsGames', 'gymTrackerSessions', 'marioKartWorldRaces', 'shevato:sync-conflict:e2e-full', 'shevato:sync-base:tripPlannerApp'];
  const DERIVABLE = ['trip-planner:visa:v1', 'fpl-planner:cache:event/1/live', 'fpl-planner:cache:fixtures'];
  await withPage('full origin', { db: dbOf([Lt]), stores: { [TIER_KEY]: 'copy' }, net: fullNet }, async (s) => {
    try {
      // other apps' data and the sync engine's keys, then derivable caches, then a filler (other-app DATA) that takes
      // the origin to within 2,000 characters of Chromium's real limit
      const filled = await evaluate(s, `(()=>{
        const put = (k, n, ch) => localStorage.setItem(k, ch.repeat(n));
        put('maptapRivalsGames', 300000, 'm'); put('shevato:sync-conflict:e2e-full', 50000, 'c'); put('shevato:sync-base:tripPlannerApp', 400, 'b');
        put('trip-planner:visa:v1', 300000, 'v'); put('fpl-planner:cache:event/1/live', 600000, 'f'); put('fpl-planner:cache:fixtures', 200000, 'x');
        let lo = 0, hi = 6000000;
        while (hi - lo > 1000) { const mid = (lo + hi) >> 1; try { put('gymTrackerSessions', mid, 'g'); lo = mid; } catch (e) { if (e.name !== 'QuotaExceededError') return 'seed: ' + e.name; hi = mid; } }
        put('gymTrackerSessions', lo, 'g');
        let refused = '';
        try { localStorage.setItem('e2e-probe', 'p'.repeat(5000)); localStorage.removeItem('e2e-probe'); } catch (e) { refused = e.name; }
        return refused;
      })()`);
      await t('full origin: the seeded origin really is full (a 5,000-character write is refused by Chromium)', filled === 'QuotaExceededError', filled, s);
      // a length and FNV-1a digest per key, computed in the page: the values
      // themselves are megabytes on a full origin, and shipping them through
      // CDP outlasted the driver's 45 s send timeout on a local Chromium 158
      const snapOthers = `(() => { const h = v => { if (v === null) return null; let x = 2166136261; for (let i = 0; i < v.length; i++) { x ^= v.charCodeAt(i); x = Math.imul(x, 16777619); } return v.length + ':' + (x >>> 0); };
        return Object.fromEntries(${JSON.stringify(OTHER_DATA)}.map(k => [k, h(localStorage.getItem(k))])); })()`;
      const differs = (a, b) => OTHER_DATA.filter((k) => a[k] !== b[k]);
      const othersBefore = await evaluate(s, snapOthers);
      const before = await fullItems(s, Lt.id);
      // the Days view looks each venue up on Photon; every one of those requests is held, never answered
      await switchView(s, 'days', 600);
      for (let i = 0; i < 50 && !photon.length; i++) await sleep(100, 'the venue lookups start');
      await openPanel(s);
      const batch1 = longBatch('Plan', 4600);
      await pasteCards(s, batch1, 40);
      await clickSel(s, `${BAR} [data-bulk="apply-all"]`, { settle: 250 });
      await pressYes(s);
      await waitForExpr(s, `/^Applied 40 changes/.test((document.querySelector('${BAR} .apb-status')||{}).textContent||'')`, { timeout: 15000 });
      const after1 = await fullItems(s, Lt.id);
      const want1 = new Map(batch1.map((a) => [a.match.id, a.set]));
      await t('full origin: all 40 long notes are stored, with the place searches, and nothing else changed',
        fieldChanges(before, after1).every((c) => want1.has(c.id) && (c.field === 'details' || c.field === 'mapsQuery'))
        && [...want1].every(([id, set]) => { const x = after1.find((y) => y.id === id); return x.details === set.details && (!set.mapsQuery || x.mapsQuery === set.mapsQuery); }),
        JSON.stringify(fieldChanges(before, after1).slice(0, 4)), s);
      const d1 = differs(othersBefore, await evaluate(s, snapOthers));
      await t('full origin: other apps\' data and the sync engine\'s keys are byte-identical', d1.length === 0, JSON.stringify(d1), s);
      const left = await evaluate(s, `${JSON.stringify(DERIVABLE)}.filter(k => localStorage.getItem(k) !== null)`);
      await t('full origin: room came from derivable caches only (at least one was given up)', left.length < DERIVABLE.length, JSON.stringify(left), s);
      await t('full origin: Photon lookups were in flight, never answered, and the save did not wait for them', photon.length > 0, `${photon.length} held`, s);

      // nothing derivable left, and the origin full again: the next batch is refused whole
      await evaluate(s, `(()=>{ ${JSON.stringify(DERIVABLE)}.forEach(k => localStorage.removeItem(k));
        let lo = 0, hi = 6000000;
        while (hi - lo > 1000) { const mid = (lo + hi) >> 1; try { localStorage.setItem('marioKartWorldRaces', 'k'.repeat(mid)); lo = mid; } catch { hi = mid; } }
        localStorage.setItem('marioKartWorldRaces', 'k'.repeat(lo)); return 1 })()`);
      const othersFull = await evaluate(s, snapOthers);
      const batch2 = longBatch('Revised plan', 4900);
      await pasteCards(s, batch2, 80);
      await evaluate(s, `([...document.querySelectorAll('#assistMessages .assist-proposals.ap-bulk-host')].at(-1).dataset.e2e = 'second', 1)`);
      const bar2 = '#assistMessages [data-e2e="second"] > .ap-bulk';
      await clickSel(s, `${bar2} [data-bulk="apply-all"]`, { settle: 250 });
      await pressYes(s);
      await waitForExpr(s, `/none of the 40 changes was applied/.test((document.querySelector('${bar2} .apb-status')||{}).textContent||'')`, { timeout: 15000 });
      const status2 = await evaluate(s, `(document.querySelector('${bar2} .apb-status')||{}).textContent||''`);
      await t('full origin: the refusal names the real cause and says the suggestions are kept',
        /storage for shevato\.com is full/.test(status2) && /suggestions are still here/.test(status2), status2, s);
      await t('full origin: the refused batch stored nothing and every other key is unchanged',
        JSON.stringify(await fullItems(s, Lt.id)) === JSON.stringify(after1) && differs(othersFull, await evaluate(s, snapOthers)).length === 0,
        JSON.stringify(differs(othersFull, await evaluate(s, snapOthers))), s);
      await t('full origin: all 40 refused cards are still pending', (await pendingTitles(s)).length === 40, String((await pendingTitles(s)).length), s);

      // the traveller frees room (here: the filler goes), then presses Apply all again
      await evaluate(s, `(localStorage.removeItem('marioKartWorldRaces'), 1)`);
      await clickSel(s, `${bar2} [data-bulk="apply-all"]`, { settle: 250 });
      await pressYes(s);
      await waitForExpr(s, `/^Applied 40 changes/.test((document.querySelector('${bar2} .apb-status')||{}).textContent||'')`, { timeout: 15000 });
      const after2 = await fullItems(s, Lt.id);
      const want2 = new Map(batch2.map((a) => [a.match.id, a.set.details]));
      await t('full origin: the retry stores exactly the second batch',
        fieldChanges(after1, after2).every((c) => want2.has(c.id) && c.field === 'details')
        && [...want2].every(([id, d]) => after2.find((y) => y.id === id).details === d), JSON.stringify(fieldChanges(after1, after2).slice(0, 4)), s);
    } finally {
      await evaluate(s, `(${JSON.stringify([...OTHER_DATA, ...DERIVABLE, 'e2e-probe'])}.forEach(k => localStorage.removeItem(k)), 1)`);
    }
  });

  return R;
}
