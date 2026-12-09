// Trip Planner E2E: a whole pasted agenda through "Add the AI's reply".
//
// The real browser workflow, end to end: open the assistant from a day card,
// paste a reply into "Bring the reply back" (CDP Input.insertText, the same
// path a paste takes), read the summary, press "Add the AI's reply" ONCE, and
// read localStorage back. Seeded with the synthetic 60-item Japan + Thailand
// trip, so "protected items unchanged" is a byte comparison of every stored
// item before and after. Counts come from the fixtures (10 Kyoto items on
// 2027-10-21, 9 on 2027-10-22), not from the app.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  recorder, openApp, readDb, tpErrors, closePage, evaluate, evalAsync, waitForExpr, clickSel,
  switchView, toastText, sleep,
} from './helpers.mjs';
import { EXTERNAL_HOSTS } from '../../../tests/browser/cdp.mjs';
import { createRequire } from 'node:module';

// Every save stores the canonical key order (README, "Canonical JSON order"),
// so an untouched item is byte-identical to the CANONICAL form of the original.
const TL = createRequire(import.meta.url)('../js/trip-logic.js');
const canon = (it) => JSON.stringify(TL.canonicalItem(it));

const FIX = fileURLToPath(new URL('../tests/fixtures/', import.meta.url));
const EXPORT = JSON.parse(readFileSync(path.join(FIX, 'synthetic-40-day-trip.json'), 'utf8'));
const KYOTO = readFileSync(path.join(FIX, 'acceptance', 'kyoto-2027-10-21-22-reply.txt'), 'utf8');
const KYOTO_COUNT = 19;
const TIER_KEY = 'trip-planner:assist:tier';

const seedDb = (extra = []) => {
  const trip = structuredClone(EXPORT.trip);
  trip.items.push(...extra);
  return { version: 1, activeTripId: trip.id, trips: [trip] };
};

async function openCopyTier(s, fromDay) {
  if (fromDay) {
    await switchView(s, 'days');
    await clickSel(s, `#daysList .day-card[data-date="${fromDay}"] [data-act="ask-day"]`, { settle: 600 });
  } else {
    await clickSel(s, '#assistBtn', { settle: 600 });
  }
  await waitForExpr(s, `!!document.querySelector('#assistTierGroup')`, { timeout: 8000 });
  await evaluate(s, `(()=>{const r=document.querySelector('#assistTierGroup input[value="copy"]');
    if (r && !r.checked) r.click(); return 1})()`);
  await waitForExpr(s, `!!document.querySelector('#assistPasteBox')`, { timeout: 8000 });
}

// A real paste: focus the box and insert the text the way the clipboard does.
async function paste(s, text) {
  // empty the box first and wait for the summary to clear, so the one read
  // below can only be the summary of THIS paste
  await evaluate(s, `(()=>{const b=document.querySelector('#assistPasteBox'); b.value='';
    b.dispatchEvent(new Event('input',{bubbles:true})); b.focus(); return 1})()`);
  await waitForExpr(s, `document.querySelector('#assistPasteSummary').hidden`, { timeout: 5000 });
  await s.send('Input.insertText', { text });
  await waitForExpr(s, `!document.querySelector('#assistPasteSummary').hidden`, { timeout: 5000 });
}

const summaryText = (s) => evaluate(s, `(document.querySelector('#assistPasteSummary')||{}).textContent||''`);
const itemsOf = async (s) => ((await readDb(s)) || { trips: [{ items: [] }] }).trips[0].items;

export async function run({ base, cdpPort }) {
  const R = [];
  const t = recorder(R);

  const withPage = async (label, opts, fn) => {
    let s = null;
    try {
      s = await openApp(cdpPort, base, opts);
      await fn(s);
      await t(`${label}: no page errors`, tpErrors(s).length === 0, tpErrors(s).slice(0, 2).join(' | '), s);
    } catch (e) {
      await t(`${label}: block ran`, false, String(e && e.message).slice(0, 200), s);
    } finally {
      if (s) try { await closePage(cdpPort, s); } catch { /* gone */ }
    }
  };

  /* ===== 1. Kyoto Oct 21-22 from a different day's card: one press, all items, nothing else touched ===== */
  await withPage('kyoto', { db: seedDb(), stores: { [TIER_KEY]: 'copy' } }, async (s) => {
    const before = await itemsOf(s);
    await t('kyoto: seeded with the 60-item export', before.length === 60, String(before.length), s);
    await openCopyTier(s, '2027-10-09');
    await paste(s, KYOTO);
    const sum = await summaryText(s);
    await t('kyoto: summary counts 19 items across 2 days, Oct 21 to Oct 22',
      /19 items in the JSON, across 2 days \(Oct 21, 2027 to Oct 22, 2027\)/.test(sum), sum.slice(0, 300), s);
    await t('kyoto: summary says 19 new, 0 duplicates, 0 conflicts, 0 invalid, and predicts 79 items',
      /19 new items to add/.test(sum) && /0 exact duplicates skipped/.test(sum) && /0 conflicts/.test(sum) && /0 invalid/.test(sum) && /the trip goes from 60 items to 79 items/.test(sum), sum.slice(0, 400), s);
    await clickSel(s, '#assistPasteParse', { settle: 700 });
    const after = await itemsOf(s);
    await t('kyoto: one press stored all 19', after.length === 60 + KYOTO_COUNT, String(after.length), s);
    const was = new Map(before.map((it) => [it.id, canon(it)]));
    const changed = before.filter((it) => JSON.stringify(after.find((x) => x.id === it.id)) !== was.get(it.id)).map((it) => it.title);
    await t('kyoto: every existing item (stays, flights, transport, confirmations) is byte-identical', changed.length === 0, changed.join(', '), s);
    const added = after.filter((it) => !was.has(it.id));
    const on14 = added.filter((it) => it.startDate === '2027-10-21').length;
    const on15 = added.filter((it) => it.startDate === '2027-10-22').length;
    await t('kyoto: 10 on Oct 21 and 9 on Oct 22, none on the day the panel was opened from',
      on14 === 10 && on15 === 9 && !added.some((it) => it.startDate === '2027-10-09'), `${on14}/${on15}`, s);
    const db = await readDb(s);
    await t('kyoto: trip name, currency, budget and visa list unchanged',
      db.trips[0].name === EXPORT.trip.name && db.trips[0].currency === EXPORT.trip.currency
      && db.trips[0].budget === EXPORT.trip.budget && JSON.stringify(db.trips[0].visaExtras) === JSON.stringify(EXPORT.trip.visaExtras), '', s);
    const toast = await toastText(s);
    await t('kyoto: the toast reports what was added', /Added 19 items across 2 days/.test(toast), toast, s);

    // the Days view draws them on their own dates
    await evaluate(s, `document.querySelector('#assistCloseBtn').click(), 1`);
    await switchView(s, 'days');
    const rows = await evaluate(s, `(()=>{const c=d=>document.querySelector('#daysList .day-card[data-date="'+d+'"]');
      const t=d=>(c(d)||{}).textContent||''; return {a:t('2027-10-21'), b:t('2027-10-22')}})()`);
    await t('kyoto: Days view shows Fushimi Inari on Oct 21 and Kinkaku-ji on Oct 22',
      /Fushimi Inari Taisha/.test(rows.a) && /Kinkaku-ji/.test(rows.b) && !/Kinkaku-ji/.test(rows.a), '', s);

    // undo is one step for the whole import, redo brings it all back
    await clickSel(s, '#undoBtn', { settle: 600 });
    const undone = await itemsOf(s);
    await t('kyoto: ONE undo removes all 19 and restores the exact original', JSON.stringify(undone) === JSON.stringify(before.map(TL.canonicalItem)), String(undone.length), s);
    await clickSel(s, '#redoBtn', { settle: 600 });
    await t('kyoto: redo brings all 19 back', (await itemsOf(s)).length === 79, '', s);

    // persistence across a real reload
    await evaluate(s, 'location.reload(), 1');
    await sleep(1500, 'reload');
    await waitForExpr(s, `!!window.__TP_BUILD`, { timeout: 10000 });
    await t('kyoto: after a reload all 79 items are still stored', (await itemsOf(s)).length === 79, '', s);

    // the same reply again adds nothing
    await openCopyTier(s, null);
    await paste(s, KYOTO);
    const again = await summaryText(s);
    await t('kyoto: pasting it again reads as 19 duplicates, 0 new', /0 new items to add/.test(again) && /19 exact duplicates skipped/.test(again), again.slice(0, 300), s);
    await clickSel(s, '#assistPasteParse', { settle: 600 });
    await t('kyoto: and pressing Add changes nothing', (await itemsOf(s)).length === 79, '', s);

  });

  /* ===== 1b. "Review one by one" is still the old card flow ===== */
  await withPage('review', { db: seedDb(), stores: { [TIER_KEY]: 'copy' } }, async (s) => {
    const before = JSON.stringify(await readDb(s));
    await openCopyTier(s, null);
    await paste(s, KYOTO);
    await clickSel(s, '#assistPasteReview', { settle: 800 });
    const cards = await evaluate(s, `document.querySelectorAll('#assistMessages .assist-proposal').length`);
    await t('review: the reply opens as review cards', cards > 0, String(cards), s);
    await t('review: nothing is stored until a card is accepted', JSON.stringify(await readDb(s)) === before, '', s);
  });

  /* ===== 1c. A card keeps an over-long title and place whole, as the bulk import does (real-trip audit g2 D2) ===== */
  const LONG_TITLE = 'Long afternoon walking tour through the old merchant quarter, the canal side storehouses and all of the covered market halls';
  const LONG_PLACE = 'Old merchant quarter, north bank of the canal, near the second covered market hall';
  await withPage('review long', { db: seedDb(), stores: { [TIER_KEY]: 'copy' } }, async (s) => {
    const before = await itemsOf(s);
    await openCopyTier(s, null);
    await paste(s, '```json\n' + JSON.stringify({ tripActions: [{ op: 'add', item: {
      type: 'activity', title: LONG_TITLE, location: LONG_PLACE, startDate: '2027-10-21', startTime: '15:00' } }] }) + '\n```');
    await clickSel(s, '#assistPasteReview', { settle: 800 });
    await clickSel(s, '#assistMessages .assist-proposal [data-act="accept-proposal"]', { settle: 700 });
    const added = (await itemsOf(s)).filter((it) => !before.some((b) => b.id === it.id));
    const it = added[0] || {};
    await t('review long: the card added one item', added.length === 1, String(added.length), s);
    await t('review long: the title keeps a 120-character shortened copy ending in an ellipsis',
      LONG_TITLE.length > 120 && it.title && it.title.length <= 120 && it.title.endsWith('…') && LONG_TITLE.startsWith(it.title.slice(0, -1)),
      JSON.stringify(it.title), s);
    await t('review long: the place keeps an 80-character shortened copy ending in an ellipsis',
      LONG_PLACE.length > 80 && it.location && it.location.length <= 80 && it.location.endsWith('…'), JSON.stringify(it.location), s);
    await t('review long: both whole texts are in the details',
      (it.details || '').includes(`Title in full: ${LONG_TITLE}`) && (it.details || '').includes(`Place in full: ${LONG_PLACE}`),
      JSON.stringify(it.details), s);
  });

  /* ===== 1d. A card names what the bulk import holds back and asks before adding it (real-trip audit g2 U2) ===== */
  const heldItem = (o) => ({ location: 'Harbourtown', endDate: '', startTime: '', endTime: '', status: 'booked', cost: null, costNote: '', details: '', createdAt: '2026-11-01T00:00:00.000Z', ...o });
  const heldDb = { version: 1, activeTripId: 'h', trips: [{ id: 'h', name: 'Held', currency: 'USD', items: [
    heldItem({ id: 'h-f', type: 'flight', title: 'OMA to HND', startDate: '2027-03-01', startTime: '10:00' }),
    heldItem({ id: 'h-s', type: 'stay', title: 'Harbour Hotel', startDate: '2027-03-01', endDate: '2027-03-05' }),
    heldItem({ id: 'h-a', type: 'activity', title: 'Museum', startDate: '2027-03-03', startTime: '11:00' }),
  ] }] };
  const HELD = {
    'Garden Inn': 'overlaps the nights of "Harbour Hotel" (2027-03-01 to 2027-03-05)',
    'Second flight': 'may be the same leg as "OMA to HND" on 2027-03-01',
    'Far away walk': 'is on 2027-03-20, outside the trip\'s dates',
  };
  await withPage('review held', { db: heldDb, stores: { [TIER_KEY]: 'copy' } }, async (s) => {
    await openCopyTier(s, null);
    await paste(s, JSON.stringify({ tripActions: [
      { op: 'add', item: { type: 'stay', title: 'Garden Inn', location: 'Harbourtown', startDate: '2027-03-03', endDate: '2027-03-05' } },
      { op: 'add', item: { type: 'flight', title: 'Second flight', location: 'Harbourtown', startDate: '2027-03-01', startTime: '10:00' } },
      { op: 'add', item: { type: 'activity', title: 'Far away walk', location: 'Harbourtown', startDate: '2027-03-20', startTime: '09:00' } },
      { op: 'add', item: { type: 'activity', title: 'Fine lunch', location: 'Harbourtown', startDate: '2027-03-03', startTime: '13:00' } },
    ] }));
    const bulk = await summaryText(s);
    await t('review held: the bulk summary holds back the same three, for these reasons',
      Object.values(HELD).every((r) => bulk.includes(r)), bulk.slice(0, 300), s);
    await clickSel(s, '#assistPasteReview', { settle: 800 });
    const cardOf = (title) => `[...document.querySelectorAll('#assistMessages .assist-proposal')].find(c=>(c.querySelector('.ap-title')||{}).textContent===${JSON.stringify(title)})`;
    const faces = await evaluate(s, `Object.fromEntries(${JSON.stringify(['Fine lunch', ...Object.keys(HELD)])}.map(n=>{const c=${cardOf('__N__').replace('"__N__"', 'n')}; return [n, c ? c.innerText : null]}))`);
    await t('review held: each held card states the bulk import\'s reason, the fine one none',
      Object.entries(HELD).every(([n, r]) => (faces[n] || '').includes(`This ${r}.`)) && faces['Fine lunch'] !== null && !/^This /m.test(faces['Fine lunch']),
      JSON.stringify(faces).slice(0, 400), s);
    const count0 = (await itemsOf(s)).length;
    const press = (title) => evaluate(s, `(()=>{const c=${cardOf(title)}; c.querySelector('[data-act="accept-proposal"]').click(); return 1})()`);
    const confirmOpen = () => evaluate(s, `document.getElementById('confirmOverlay').classList.contains('open')`);
    for (const title of Object.keys(HELD)) {
      await press(title);
      await sleep(400);
      const asked = await confirmOpen();
      const text = await evaluate(s, `document.getElementById('confirmText').textContent`);
      await t(`review held: "${title}" asks first, naming the reason, and adds nothing yet`,
        asked && text.includes(HELD[title]) && (await itemsOf(s)).length === count0, `${asked} ${text}`, s);
      await clickSel(s, '#confirmOverlay [data-close]', { settle: 400 });
      await t(`review held: "${title}" cancelled stays out`, (await itemsOf(s)).length === count0, '', s);
    }
    await press('Garden Inn');
    await sleep(400);
    await clickSel(s, '#confirmYes', { settle: 700 });
    const afterYes = await itemsOf(s);
    await t('review held: confirming adds it', afterYes.length === count0 + 1 && afterYes.some((it) => it.title === 'Garden Inn'), String(afterYes.length), s);
    await press('Fine lunch');
    await sleep(600);
    await t('review held: a card with nothing held back adds at once',
      !(await confirmOpen()) && (await itemsOf(s)).some((it) => it.title === 'Fine lunch'), '', s);
  });

  /* ===== 2. Replace unbooked agenda: only eligible targeted items go ===== */
  const plans = [
    { id: 'old-1', type: 'activity', title: 'Old lunch idea', location: 'Kyoto', startDate: '2027-10-21', startTime: '12:00', endDate: '', endTime: '', status: 'to-book', cost: null, costNote: '', details: '', createdAt: '2026-11-01T00:00:00.000Z' },
    { id: 'old-2', type: 'note', title: 'Maybe rest', location: '', startDate: '2027-10-22', startTime: '', endDate: '', endTime: '', status: 'decide', cost: null, costNote: '', details: '', createdAt: '2026-11-01T00:00:00.000Z' },
    { id: 'show', type: 'activity', title: 'Booked kabuki seats', location: 'Kyoto', startDate: '2027-10-21', startTime: '20:00', endDate: '', endTime: '', status: 'booked', cost: 9000, costCurrency: 'JPY', confirmation: 'TESTCONF9', costNote: '', details: '', createdAt: '2026-11-01T00:00:00.000Z' },
  ];
  await withPage('replace', { db: seedDb(plans), stores: { [TIER_KEY]: 'copy' } }, async (s) => {
    const before = await itemsOf(s);
    await openCopyTier(s, null);
    await paste(s, KYOTO);
    await clickSel(s, '#assistPasteSummary input[name="agendaMode"][value="replace"]', { settle: 400 });
    const sum = await summaryText(s);
    await t('replace: summary names 2 unbooked plans replaced', /2 unbooked plans removed and replaced/.test(sum), sum.slice(0, 400), s);
    await clickSel(s, '#assistPasteParse', { settle: 700 });
    const after = await itemsOf(s);
    const ids = new Set(after.map((it) => it.id));
    await t('replace: the two unbooked plans are gone', !ids.has('old-1') && !ids.has('old-2'), '', s);
    const kept = before.filter((it) => !['old-1', 'old-2'].includes(it.id));
    const drift = kept.filter((it) => JSON.stringify(after.find((x) => x.id === it.id)) !== canon(it)).map((it) => it.title);
    await t('replace: the booked show and all 60 export items are byte-identical', drift.length === 0, drift.join(', '), s);
    await t('replace: 19 added', after.length === before.length - 2 + KYOTO_COUNT, String(after.length), s);
  });

  /* ===== 3. Invalid and partly invalid pastes change nothing and say why ===== */
  await withPage('invalid', { db: seedDb(), stores: { [TIER_KEY]: 'copy' } }, async (s) => {
    const before = JSON.stringify(await readDb(s));
    await openCopyTier(s, null);
    await paste(s, '```json\n{"tripActions":[{"op":"add","item":{"type":"activity",}}]}\n```');
    const e1 = await summaryText(s);
    await t('invalid: broken JSON names the line and column', /could not be read: .*line 1, column \d+/.test(e1), e1, s);
    await clickSel(s, '#assistPasteParse', { settle: 500 });
    await t('invalid: nothing stored', JSON.stringify(await readDb(s)) === before, '', s);
    const broken = KYOTO.replace(/("title": "Kinkaku-ji",\s*"location": "Kyoto",\s*"startDate": )"2027-10-22"/, '$1"2027-15-01"');
    await paste(s, broken);
    const e2 = await summaryText(s);
    await t('invalid: the bad item is named by number, title and field', /Item 15 "Kinkaku-ji": startDate/.test(e2) && /nothing was added/.test(e2), e2.slice(0, 300), s);
    await clickSel(s, '#assistPasteParse', { settle: 500 });
    await t('invalid: not one of the 18 good items was added', JSON.stringify(await readDb(s)) === before, '', s);
    await t('invalid: the pasted text stays in the box to fix', (await evaluate(s, `document.querySelector('#assistPasteBox').value.length`)) > 100, '', s);
  });

  /* ===== 4. 500 items over 40 days, minified, wrapped in commentary, with a hostile title ===== */
  await withPage('large', { db: { version: 1, activeTripId: 'big', trips: [{ id: 'big', name: 'Big', currency: 'USD', items: [] }] }, stores: { [TIER_KEY]: 'copy' } }, async (s) => {
    const items = [];
    for (let i = 0; i < 500; i++) {
      const d = new Date(Date.UTC(2027, 0, 1 + (i % 40)));
      items.push({ type: 'activity', title: i === 0 ? '<img src=x onerror="window.__xss=1">' : `Stop ${i + 1}`, location: 'Kyoto',
        startDate: d.toISOString().slice(0, 10), startTime: `${String(6 + Math.floor(i / 40)).padStart(2, '0')}:00`,
        estCost: 10, estCostCurrency: 'JPY', details: 'd'.repeat(200) });
    }
    const text = 'Here is the full trip.\n' + JSON.stringify({ tripActions: items.map((item) => ({ op: 'add', item })) }) + '\nEnjoy!';
    await t('large: the payload is over 100 KB', text.length > 100 * 1024, String(text.length), s);
    await openCopyTier(s, null);
    await paste(s, text);
    const sum = await summaryText(s);
    await t('large: summary reads 500 items across 40 days', /500 items in the JSON, across 40 days/.test(sum), sum.slice(0, 200), s);
    const t0 = Date.now();
    await clickSel(s, '#assistPasteParse', { settle: 300 });
    await waitForExpr(s, `JSON.parse(localStorage.getItem('trip-planner:v1')).trips[0].items.length === 500`, { timeout: 10000 });
    const ms = Date.now() - t0;
    await t('large: all 500 stored in one press', true, `${ms} ms`, s);
    const stored = await itemsOf(s);
    await t('large: no detail truncated', stored.every((it) => it.details.length === 200), '', s);
    await t('large: the hostile title is stored as text and never runs',
      (await evaluate(s, `window.__xss === undefined && !document.querySelector('#board img[src="x"]')`)) === true, '', s);
  });

  /* ===== 5. A mixed payload: refused without approval, exact result with it ===== */
  const MIXED = JSON.stringify([
    { type: 'activity', title: "Philosopher's Path", location: 'Kyoto', startDate: '2027-10-21', startTime: '10:00' },
    { type: 'activity', title: 'Kinkaku-ji', location: 'Kyoto', startDate: '2027-10-22', startTime: '14:15', endTime: '15:15' },
    { type: 'stay', title: 'Second Kyoto hotel', location: 'Kyoto', startDate: '2027-10-21', endDate: '2027-10-22' },
    { type: 'flight', title: 'Flight to Bangkok', startDate: '2027-10-23', startTime: '11:00' },
    { type: 'activity', title: 'Far later', startDate: '2027-03-01' },
  ]);
  await withPage('mixed', { db: seedDb(), stores: { [TIER_KEY]: 'copy' } }, async (s) => {
    const before = JSON.stringify(await readDb(s));
    await openCopyTier(s, null);
    await paste(s, MIXED);
    const sum = await summaryText(s);
    await t('mixed: the summary names all three held-back items and predicts 62 items',
      /Second Kyoto hotel/.test(sum) && /Flight to Bangkok/.test(sum) && /Far later/.test(sum) && /the trip goes from 60 items to 62 items/.test(sum), sum.slice(0, 500), s);
    await clickSel(s, '#assistPasteParse', { settle: 600 });
    await t('mixed: without approval nothing is stored', JSON.stringify(await readDb(s)) === before, '', s);
    await t('mixed: and no undo step exists', (await evaluate(s, `document.querySelector('#undoBtn').disabled`)) === true, '', s);
    const why = await evaluate(s, `(()=>{const n=document.querySelector('#agendaRefused'); return { text: n ? n.textContent : '', focus: document.activeElement && document.activeElement.id, toasts: document.querySelectorAll('#toasts .toast').length }})()`);
    await t('mixed: the refusal says why beside the approval box, focuses it, and covers nothing',
      /Nothing was added: 3 items are left out/.test(why.text) && why.focus === 'agendaApprove' && why.toasts === 0, JSON.stringify(why), s);
    await clickSel(s, '#agendaApprove', { settle: 400 });
    await clickSel(s, '#assistPasteParse', { settle: 700 });
    const db = await readDb(s);
    const items = db.trips[0].items;
    await t('mixed: with approval exactly the 2 valid items are stored (62)', items.length === 62
      && items.some(i => i.title === "Philosopher's Path") && items.some(i => i.title === 'Kinkaku-ji'), String(items.length), s);
    const orig = JSON.parse(before).trips[0];
    const drift = orig.items.filter(it => JSON.stringify(items.find(x => x.id === it.id)) !== canon(it)).map(i => i.title);
    await t('mixed: every original item (hotels, flights, confirmations) is byte-identical', drift.length === 0, drift.join(', '), s);
    const meta = ['name', 'currency', 'budget', 'visaExtras', 'id'].every(k => JSON.stringify(db.trips[0][k]) === JSON.stringify(orig[k]));
    await t('mixed: trip metadata is unchanged', meta, '', s);
  });

  /* ===== 6. Trusted restore of the traveller's own export ===== */
  await withPage('trusted', { db: { version: 1, activeTripId: 'e', trips: [{ id: 'e', name: 'Empty', currency: 'USD', items: [] }] }, stores: { [TIER_KEY]: 'copy' } }, async (s) => {
    await openCopyTier(s, null);
    await paste(s, JSON.stringify(EXPORT));
    const sum = await summaryText(s);
    await t('trusted: an export is read as an AI agenda until the traveller says otherwise', /Read as an AI agenda/.test(sum), sum.slice(0, 300), s);
    await clickSel(s, '#agendaTrusted', { settle: 400 });
    const sum2 = await summaryText(s);
    await t('trusted: ticking it reads the export as their own data', /Read as your own Trip Planner data/.test(sum2), sum2.slice(0, 300), s);
    await clickSel(s, '#assistPasteParse', { settle: 900 });
    const items = await itemsOf(s);
    const booked = items.filter(i => i.status === 'booked').length;
    const want = EXPORT.trip.items.filter(i => i.status === 'booked').length;
    const codes = items.filter(i => i.confirmation).length;
    await t('trusted: all 60 restored with their booked status and confirmation codes', items.length === 60 && booked === want && codes === 2, `${items.length} ${booked}/${want} ${codes}`, s);
  });

  /* ===== 7. Claude-, ChatGPT- and Gemini-style replies (hand-written fixtures, not live AI output) ===== */
  for (const [file, n] of [['claude-kyoto.txt', 9], ['chatgpt-kyoto.txt', 8], ['gemini-kyoto.txt', 6]]) {
    const text = readFileSync(path.join(FIX, 'ai-replies', file), 'utf8');
    await withPage(`style ${file}`, { db: seedDb(), stores: { [TIER_KEY]: 'copy' } }, async (s) => {
      await openCopyTier(s, null);
      await paste(s, text);
      await clickSel(s, '#assistPasteParse', { settle: 700 });
      const items = await itemsOf(s);
      await t(`style ${file}: one press stores all ${n}`, items.length === 60 + n, String(items.length), s);
    });
  }

  /* ===== 8. The documented maximum: 2,000 items in one paste ===== */
  await withPage('max', { db: { version: 1, activeTripId: 'big', trips: [{ id: 'big', name: 'Big', currency: 'USD', items: [] }] }, stores: { [TIER_KEY]: 'copy' } }, async (s) => {
    const items = [];
    for (let i = 0; i < 2000; i++) {
      const d = new Date(Date.UTC(2027, 0, 1 + (i % 40)));
      items.push({ type: 'activity', title: `Stop ${i + 1}`, location: 'Kyoto', startDate: d.toISOString().slice(0, 10),
        startTime: `${String(Math.floor(i / 40) % 24).padStart(2, '0')}:${i % 2 ? '30' : '00'}`, details: 'd'.repeat(300) });
    }
    await openCopyTier(s, null);
    await paste(s, JSON.stringify(items));
    const t0 = Date.now();
    await clickSel(s, '#assistPasteParse', { settle: 200 });
    await waitForExpr(s, `JSON.parse(localStorage.getItem('trip-planner:v1')).trips[0].items.length === 2000`, { timeout: 30000 });
    const ms = Date.now() - t0;
    await t('max: all 2,000 stored in one press', true, `${ms} ms`, s);
    const one = await evalAsync(s, `(async()=>{const t=performance.now(); await new Promise(r=>setTimeout(r,0)); return performance.now()-t})()`);
    await t('max: the page answers again right after', typeof one === 'number' && one < 1000, String(one), s);
    const over = JSON.stringify([...items, { type: 'activity', title: 'One too many', startDate: '2027-10-09' }]);
    await paste(s, over);
    const sum = await summaryText(s);
    await t('max: 2,001 items is refused in words', /2001 items, more than the 2000/.test(sum), sum.slice(0, 200), s);
  });

  /* ===== 9. A phone: everything in the summary is reachable and nothing overflows ===== */
  await withPage('phone', { db: seedDb(), stores: { [TIER_KEY]: 'copy' }, viewport: [390, 844] }, async (s) => {
    await openCopyTier(s, '2027-10-21');
    await paste(s, MIXED);
    const geo = await evaluate(s, `(()=>{const r=e=>e.getBoundingClientRect();
      const sum=document.querySelector('#assistPasteSummary'), ap=document.querySelector('#agendaApprove'),
        add=document.querySelector('#assistPasteParse'), rev=document.querySelector('#assistPasteReview');
      return { over: document.documentElement.scrollWidth > innerWidth, sumRight: r(sum).right, vw: innerWidth,
        ap: [r(ap).width, r(ap).height], add: r(add).right <= innerWidth, rev: r(rev).right <= innerWidth }})()`);
    await t('phone: no horizontal overflow, summary and both buttons inside 390px',
      geo && !geo.over && geo.sumRight <= geo.vw && geo.add && geo.rev, JSON.stringify(geo), s);
    await clickSel(s, '#agendaApprove', { settle: 300 });
    await clickSel(s, '#assistPasteParse', { settle: 700 });
    await t('phone: the approval checkbox and the button work by tap', (await itemsOf(s)).length === 62, '', s);
  });

  /* ===== 10. One possible duplicate resolved on its own, by its own box ===== */
  const fushimi = { id: 'mine-f', type: 'activity', title: 'Fushimi Inari', location: 'Kyoto', startDate: '2027-10-21', startTime: '08:00', endDate: '', endTime: '', status: 'to-book', cost: null, costNote: '', details: '', createdAt: '2026-11-01T00:00:00.000Z' };
  await withPage('possible', { db: seedDb([fushimi]), stores: { [TIER_KEY]: 'copy' } }, async (s) => {
    await openCopyTier(s, null);
    await paste(s, JSON.stringify([
      { type: 'activity', title: 'Fushimi Inari Taisha', location: 'Kyoto', startDate: '2027-10-21', startTime: '08:10' },
      { type: 'activity', title: 'Gion walk', location: 'Kyoto', startDate: '2027-10-21', startTime: '19:00' },
    ]));
    const sum = await summaryText(s);
    await t('possible: the near-duplicate is named and offered on its own', /may be "Fushimi Inari", already in the trip/.test(sum)
      && (await evaluate(s, `!!document.querySelector('#assistPasteSummary input[data-agenda-possible="0"]')`)), sum.slice(0, 400), s);
    await clickSel(s, '#assistPasteSummary input[data-agenda-possible="0"]', { settle: 400 });
    const sum2 = await summaryText(s);
    await t('possible: ticking it makes it a new item and needs no other approval',
      /2 new items to add/.test(sum2) && !(await evaluate(s, `!!document.querySelector('#agendaApprove')`)), sum2.slice(0, 400), s);
    await clickSel(s, '#assistPasteParse', { settle: 700 });
    const items = await itemsOf(s);
    await t('possible: both stored under their own names, the existing one untouched',
      items.length === 63 && items.some(i => i.title === 'Fushimi Inari Taisha') && JSON.stringify(items.find(i => i.id === 'mine-f')) === canon(fushimi), String(items.length), s);
  });

  /* ===== 11. A long summary at four widths: the box and the button are really reachable ===== */
  const LONG = JSON.stringify([
    ...JSON.parse(MIXED),
    ...Array.from({ length: 30 }, (_, i) => ({ type: 'activity', title: `After the trip ${i + 1}`, startDate: '2027-03-01', startTime: `${String(8 + (i % 12)).padStart(2, '0')}:00` })),
    { type: 'activity', title: 'Long notes', location: 'Kyoto', startDate: '2027-10-21', startTime: '16:00', details: 'Detail. '.repeat(700) },
  ]);
  for (const [w, h] of [[390, 844], [768, 1024], [1280, 900], [1440, 900]]) {
    await withPage(`width ${w}`, { db: seedDb(), stores: { [TIER_KEY]: 'copy' }, viewport: [w, h] }, async (s) => {
      await openCopyTier(s, w < 900 ? '2027-10-21' : null);
      await paste(s, LONG);
      const hit = sel => evaluate(s, `(()=>{const el=document.querySelector(${JSON.stringify(sel)}); if(!el) return 'missing';
        el.scrollIntoView({block:'center'}); const r=el.getBoundingClientRect(); const x=r.left+r.width/2, y=r.top+r.height/2;
        const top=document.elementFromPoint(x,y); return top===el||el.contains(top)||(top&&top.closest&&top.closest('label')&&top.closest('label').contains(el)) ? 'ok' : (top ? (top.id||top.className||top.tagName) : 'none')})()`);
      const end = await evaluate(s, `(()=>{const sc=document.querySelector('.tp-assist-scroll'); sc.scrollTop=sc.scrollHeight; return 1})()`);
      await sleep(400, 'scroll');
      const lastBtn = await evaluate(s, `(()=>{const b=document.querySelector('#assistPasteReview'); const r=b.getBoundingClientRect(); const top=document.elementFromPoint(r.left+r.width/2, r.top+r.height/2); return top===b ? 'ok' : (top ? (top.id||top.className||top.tagName) : 'none')})()`);
      const approve = await hit('#agendaApprove');
      const add = await hit('#assistPasteParse');
      const over = await evaluate(s, `document.documentElement.scrollWidth > innerWidth`);
      await t(`width ${w}: approval box, Add and Review are on top where they are, nothing overflows`,
        end === 1 && approve === 'ok' && add === 'ok' && lastBtn === 'ok' && over === false, JSON.stringify({ approve, add, lastBtn, over }), s);
      await clickSel(s, '#agendaApprove', { settle: 300 });
      await clickSel(s, '#assistPasteParse', { settle: 800 });
      await t(`width ${w}: the approved import stored exactly the 3 valid items`, (await itemsOf(s)).length === 63, '', s);
    });
  }

  /* ===== 12. The owner's 2026-11-30 agenda, in the state that produced 216 km and 607 km =====
     The stays carry their resolved Google position and the geocode cache holds
     Nominatim's real low-confidence answers for "Khao Lak" (a peak in
     Phatthalung) and "Ko Phi Phi" (an islet in Trat). Every tp-places request
     is recorded: the paste must ask for no rating, the summary must make no
     distance claim from those centroids, and the explicit hours check must
     ask for hours only. At a desktop and a phone width. */
  const OWNER = readFileSync(path.join(FIX, 'acceptance', 'owner-agenda-one-day-per-stop.json'), 'utf8');
  const STAY_PLACES = {
    'Z42 Khaolak Resort': { id: 'fixture-z42-khaolak', lat: 8.6398511, lon: 98.2481289, city: 'Khao Lak' },
    'Talayon Phi Phi Hotel And Resort': { id: 'fixture-talayon', lat: 7.7391658, lon: 98.7694487, city: 'Ko Phi Phi' },
  };
  const NOMINATIM_LOW = {
    'khao lak': { lat: 7.5027444, lon: 99.8341053, name: 'Khao Lak', cc: 'TH', country: 'Thailand', conf: 'low', kind: 'peak' },
    'ko phi phi': { lat: 11.8237522, lon: 102.4463456, name: 'Ko Phi', cc: 'TH', country: 'Thailand', conf: 'low', kind: 'islet' },
  };
  const ownerDb = () => {
    const db = seedDb();
    for (const it of db.trips[0].items) if (STAY_PLACES[it.title]) it.place = { ...STAY_PLACES[it.title], at: Date.now() };
    return db;
  };
  const allDay = { periods: [0, 1, 2, 3, 4, 5, 6].map(day => ({ open: { day, min: 6 * 60 }, close: { day, min: 23 * 60 + 59 } })), special: [] };
  for (const [w, h] of [[1280, 900], [390, 844]]) {
    const sent = [];
    const net = (url, request) => {
      if (!url.includes('tp-places')) return EXTERNAL_HOSTS.test(url) ? 'fail' : null;
      let body = {};
      try { body = JSON.parse(request.postData || '{}'); } catch { /* recorded empty */ }
      if (body.budget === true) return { status: 200, body: { left: 500, scope: 'free_month', resetAt: 0 } };
      const qs = Array.isArray(body.queries) ? body.queries : [];
      sent.push(...qs);
      return { status: 200, body: { results: qs.map(q => ({
        id: q.id, query: q.q, status: 'ok', name: q.q, mapsUri: 'https://maps.google.com/?cid=7',
        placeId: 'pid-' + q.id, verified: true, areaBasis: 'point', confidence: 1, hours: allDay,
        ...(q.ratings === true ? { rating: 4.5, userRatingCount: 100, ratingIncluded: true } : { ratingIncluded: false }),
      })) } };
    };
    await withPage(`owner ${w}`, { db: ownerDb(), stores: { [TIER_KEY]: 'copy', 'trip-planner:geo:v3': NOMINATIM_LOW }, net, viewport: [w, h] }, async (s) => {
      await openCopyTier(s, w < 900 ? '2027-10-27' : null);
      await paste(s, OWNER);
      const sum = await summaryText(s);
      await t(`owner ${w}: 43 items read, no distance claim from a low-confidence centroid`,
        /43 items in the JSON/.test(sum) && !/km from that night/.test(sum) && !/away but is scheduled/.test(sum), sum.slice(0, 600), s);
      await t(`owner ${w}: the Bang Niang dinner after the market is not held as a duplicate`,
        !/Bang Niang Market — street food.{0,40}may be/.test(sum), sum.slice(0, 600), s);
      await t(`owner ${w}: what was not measured is said`, /travel time and distance for \d+ items? with no exact location/.test(sum), '', s);
      await t(`owner ${w}: nothing so far asked Google for a rating`, sent.every(q => q.ratings !== true), JSON.stringify(sent.filter(q => q.ratings)), s);
      const hit = await evaluate(s, `(()=>{const el=document.querySelector('#agendaCheckHours'); if(!el) return 'missing';
        el.scrollIntoView({block:'center'}); const r=el.getBoundingClientRect(); const top=document.elementFromPoint(r.left+r.width/2, r.top+r.height/2);
        return top===el ? 'ok' : (top ? (top.id||top.className||top.tagName) : 'none')})()`);
      await t(`owner ${w}: "Check opening hours on Google" is offered and on top`, hit === 'ok', hit, s);
      const before = sent.length;
      await clickSel(s, '#agendaCheckHours', { settle: 400 });
      await t(`owner ${w}: nothing is looked up before the dialog is confirmed`, sent.length === before, `${before} -> ${sent.length}`, s);
      await clickSel(s, '#confirmYes', { settle: 400 });
      await waitForExpr(s, `/Open at the planned time/.test((document.querySelector('#assistPasteSummary')||{}).textContent||'')`, { timeout: 15000 });
      const checked = sent.slice(before);
      const after = await summaryText(s);
      await t(`owner ${w}: the hours check looked places up once each, with no rating`,
        checked.length > 0 && checked.every(q => q.ratings !== true) && new Set(checked.map(q => q.id)).size === checked.length,
        `${checked.length} lookups`, s);
      await t(`owner ${w}: the summary shows no rating anywhere`, !/★|⭐|out of 5/.test(after), '', s);
      const over = await evaluate(s, `document.documentElement.scrollWidth > innerWidth`);
      await t(`owner ${w}: nothing overflows the page`, over === false, '', s);
    });
  }

  return R;
}
