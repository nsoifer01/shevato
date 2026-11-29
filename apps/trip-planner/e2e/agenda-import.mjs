// Trip Planner E2E: a whole pasted agenda through "Add the AI's reply".
//
// The real browser workflow, end to end: open the assistant from a day card,
// paste a reply into "Bring the reply back" (CDP Input.insertText, the same
// path a paste takes), read the summary, press "Add the AI's reply" ONCE, and
// read localStorage back. Seeded with the sanitized 60-item Japan + Thailand
// export, so "protected items unchanged" is a byte comparison of every stored
// item before and after. Counts come from the fixtures (10 Kyoto items on
// 2027-01-14, 9 on 2027-01-15), not from the app.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  recorder, openApp, readDb, tpErrors, closePage, evaluate, waitForExpr, clickSel,
  switchView, toastText, sleep,
} from './helpers.mjs';

const FIX = fileURLToPath(new URL('../tests/fixtures/', import.meta.url));
const EXPORT = JSON.parse(readFileSync(path.join(FIX, 'japan-thailand-2027.json'), 'utf8'));
const KYOTO = readFileSync(path.join(FIX, 'kyoto-2027-01-14-15-reply.txt'), 'utf8');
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

  /* ===== 1. Kyoto Jan 14-15 from a different day's card: one press, all items, nothing else touched ===== */
  await withPage('kyoto', { db: seedDb(), stores: { [TIER_KEY]: 'copy' } }, async (s) => {
    const before = await itemsOf(s);
    await t('kyoto: seeded with the 60-item export', before.length === 60, String(before.length), s);
    await openCopyTier(s, '2027-01-02');
    await paste(s, KYOTO);
    const sum = await summaryText(s);
    await t('kyoto: summary counts 19 items across 2 days, Jan 14 to Jan 15',
      /19 items in the JSON, across 2 days \(Jan 14, 2027 to Jan 15, 2027\)/.test(sum), sum.slice(0, 300), s);
    await t('kyoto: summary says 19 new, 0 duplicates, 0 conflicts, 0 invalid',
      /19 new items to add/.test(sum) && /0 duplicates skipped/.test(sum) && /0 conflicts/.test(sum) && /0 invalid/.test(sum), sum.slice(0, 400), s);
    await clickSel(s, '#assistPasteParse', { settle: 700 });
    const after = await itemsOf(s);
    await t('kyoto: one press stored all 19', after.length === 60 + KYOTO_COUNT, String(after.length), s);
    const was = new Map(before.map((it) => [it.id, JSON.stringify(it)]));
    const changed = before.filter((it) => JSON.stringify(after.find((x) => x.id === it.id)) !== was.get(it.id)).map((it) => it.title);
    await t('kyoto: every existing item (stays, flights, transport, confirmations) is byte-identical', changed.length === 0, changed.join(', '), s);
    const added = after.filter((it) => !was.has(it.id));
    const on14 = added.filter((it) => it.startDate === '2027-01-14').length;
    const on15 = added.filter((it) => it.startDate === '2027-01-15').length;
    await t('kyoto: 10 on Jan 14 and 9 on Jan 15, none on the day the panel was opened from',
      on14 === 10 && on15 === 9 && !added.some((it) => it.startDate === '2027-01-02'), `${on14}/${on15}`, s);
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
      const t=d=>(c(d)||{}).textContent||''; return {a:t('2027-01-14'), b:t('2027-01-15')}})()`);
    await t('kyoto: Days view shows Fushimi Inari on Jan 14 and Kinkaku-ji on Jan 15',
      /Fushimi Inari Taisha/.test(rows.a) && /Kinkaku-ji/.test(rows.b) && !/Kinkaku-ji/.test(rows.a), '', s);

    // undo is one step for the whole import, redo brings it all back
    await clickSel(s, '#undoBtn', { settle: 600 });
    const undone = await itemsOf(s);
    await t('kyoto: ONE undo removes all 19 and restores the exact original', JSON.stringify(undone) === JSON.stringify(before), String(undone.length), s);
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
    await t('kyoto: pasting it again reads as 19 duplicates, 0 new', /0 new items to add/.test(again) && /19 duplicates skipped/.test(again), again.slice(0, 300), s);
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

  /* ===== 2. Replace unbooked agenda: only eligible targeted items go ===== */
  const plans = [
    { id: 'old-1', type: 'activity', title: 'Old lunch idea', location: 'Kyoto', startDate: '2027-01-14', startTime: '12:00', endDate: '', endTime: '', status: 'to-book', cost: null, costNote: '', details: '', createdAt: '2026-11-01T00:00:00.000Z' },
    { id: 'old-2', type: 'note', title: 'Maybe rest', location: '', startDate: '2027-01-15', startTime: '', endDate: '', endTime: '', status: 'decide', cost: null, costNote: '', details: '', createdAt: '2026-11-01T00:00:00.000Z' },
    { id: 'show', type: 'activity', title: 'Booked kabuki seats', location: 'Kyoto', startDate: '2027-01-14', startTime: '20:00', endDate: '', endTime: '', status: 'booked', cost: 9000, costCurrency: 'JPY', confirmation: 'TESTCONF9', costNote: '', details: '', createdAt: '2026-11-01T00:00:00.000Z' },
  ];
  await withPage('replace', { db: seedDb(plans), stores: { [TIER_KEY]: 'copy' } }, async (s) => {
    const before = await itemsOf(s);
    await openCopyTier(s, null);
    await paste(s, KYOTO);
    await clickSel(s, '#assistPasteSummary input[name="agendaMode"][value="replace"]', { settle: 400 });
    const sum = await summaryText(s);
    await t('replace: summary names 2 unbooked plans replaced', /2 unbooked plans on those dates replaced/.test(sum), sum.slice(0, 400), s);
    await clickSel(s, '#assistPasteParse', { settle: 700 });
    const after = await itemsOf(s);
    const ids = new Set(after.map((it) => it.id));
    await t('replace: the two unbooked plans are gone', !ids.has('old-1') && !ids.has('old-2'), '', s);
    const kept = before.filter((it) => !['old-1', 'old-2'].includes(it.id));
    const drift = kept.filter((it) => JSON.stringify(after.find((x) => x.id === it.id)) !== JSON.stringify(it)).map((it) => it.title);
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
    const broken = KYOTO.replace('"startDate": "2027-01-15", "startTime": "14:15"', '"startDate": "2027-15-01", "startTime": "14:15"');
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

  return R;
}
