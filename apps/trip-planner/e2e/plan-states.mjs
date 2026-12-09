// Trip Planner E2E: PLANNING STATE IS NOT BOOKING STATUS (2026-12-09).
//
// An invented island day: a hotel, two ALTERNATIVE boat trips at 10:00 (one
// chosen), a CONDITIONAL beach club (if the weather holds), an OPTIONAL
// evening bar, a booked optional bar (paid, so it counts in the money), and a
// walk-in old-town stroll marked "No booking needed". Each surface is driven
// through real clicks at real coordinates and read back from the page and from
// storage: the Days route, its Google Maps day route, the Timeline tags and
// buttons, the money tiles and chips, the issues panel, the item form, the
// bulk status, and a share link's read-only view.
//
// Expected values are written here from the fixture by the rule (planned,
// activated or chosen is on the route and in Full plan; booked is always in
// Confirmed and Full plan), never read back from the app.
//
// TP_PLAN_SHOTS=<dir> also writes Days, Timeline, form and budget screenshots
// at 1280 and 390.
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import {
  recorder, freshIds, item, trip, dbOf, iso,
  openApp, tpErrors, closePage, evaluate, waitForExpr, clickSel,
  switchView, setValue, expandTimeline, saveItem, readDb, buildShareHash, screenshot,
} from './helpers.mjs';

const D = iso(40);
const HOTEL = { lat: 43.1720, lon: 16.4410 };
const CAVES = { lat: 43.1650, lon: 16.4300 };
const CAT = { lat: 43.1800, lon: 16.4600 };
const CLUB = { lat: 43.1690, lon: 16.4520 };
const BAR = { lat: 43.1725, lon: 16.4430 };
const OLD = { lat: 43.1730, lon: 16.4400 };
const place = (id, p) => ({ id, lat: p.lat, lon: p.lon, city: 'Vela', at: Date.now() });

function fixture() {
  freshIds();
  return trip({
    name: 'Island summer',
    items: [
      item({ id: 'stay', type: 'stay', title: 'Harbour Guesthouse', location: 'Vela', startDate: iso(39), endDate: iso(42), status: 'booked', cost: 300, costCurrency: 'USD', place: place('PID_HOTEL', HOTEL) }),
      item({ id: 'boatA', title: 'Sea caves boat trip', location: 'Vela', startDate: D, startTime: '10:00', status: 'to-book', cost: 80, costCurrency: 'USD', mapsQuery: 'Sea caves pier Vela', place: place('PID_CAVES', CAVES), plan: 'alternative', planGroup: 'Boat day', planActive: true }),
      item({ id: 'boatB', title: 'Snorkel catamaran', location: 'Vela', startDate: D, startTime: '10:00', status: 'to-book', cost: 120, costCurrency: 'USD', mapsQuery: 'Catamaran quay Vela', place: place('PID_CAT', CAT), plan: 'alternative', planGroup: 'Boat day' }),
      item({ id: 'club', title: 'Beach club afternoon', location: 'Vela', startDate: D, startTime: '15:00', status: 'to-book', cost: 40, costCurrency: 'USD', mapsQuery: 'Beach club Vela', place: place('PID_CLUB', CLUB), plan: 'conditional' }),
      item({ id: 'walk', title: 'Old town stroll', location: 'Vela', startDate: D, startTime: '18:00', status: 'to-book', noBooking: true, mapsQuery: 'Old town Vela', place: place('PID_OLD', OLD) }),
      item({ id: 'bar1', title: 'Harbour wine bar', location: 'Vela', startDate: D, startTime: '21:00', status: 'booked', cost: 30, costCurrency: 'USD', mapsQuery: 'Harbour wine bar Vela', place: place('PID_BAR1', BAR), plan: 'optional' }),
      item({ id: 'bar2', title: 'Rooftop cocktail bar', location: 'Vela', startDate: D, startTime: '22:00', status: 'to-book', cost: 50, costCurrency: 'USD', mapsQuery: 'Rooftop bar Vela', place: place('PID_BAR2', BAR), plan: 'optional', bookBy: iso(2) }),
    ],
  });
}

const readDay = (s) => evaluate(s, `(() => {
  const card = document.querySelector('#daysList .day-card[data-date="${D}"]');
  if (!card) return null;
  const rows = [...card.querySelectorAll('.dc-event[data-id], .dc-event')];
  const title = r => { const el = r.querySelector('.dc-title'); return el ? [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim() : ''; };
  const gm = card.querySelector('.dc-route-gm');
  return {
    stops: [...card.querySelectorAll('.dc-event[data-dist-label]')].map(r => r.dataset.distLabel),
    off: [...card.querySelectorAll('.dc-event.is-offplan')].map(title),
    tags: [...card.querySelectorAll('.plan-tag')].map(t => t.textContent.trim()),
    buttons: [...card.querySelectorAll('button.plan-toggle')].map(b => b.textContent.trim() + '|' + b.dataset.id),
    gm: gm ? gm.getAttribute('href') : '',
    rows: rows.length,
  };
})()`);
const gmStops = (href) => {
  if (!href) return [];
  const u = new URL(href);
  const via = u.searchParams.get('waypoints');
  return [u.searchParams.get('origin'), ...(via ? via.split('|') : []), u.searchParams.get('destination')];
};
const tile = (s, key) => evaluate(s, `(() => {
  const t = [...document.querySelectorAll('#board .totals .t')].find(x => (x.querySelector('.k') || {}).textContent === ${JSON.stringify(key)});
  return t ? t.querySelector('.v').textContent.trim() : null;
})()`);
const chip = (s, key) => evaluate(s, `(() => {
  const c = [...document.querySelectorAll('#summary .chip')].find(x => (x.querySelector('.k') || {}).textContent === ${JSON.stringify(key)});
  return c ? c.querySelector('.v').textContent.trim() : null;
})()`);
const stored = async (s) => (await readDb(s)).trips[0];
const itemOf = async (s, id) => (await stored(s)).items.find(i => i.id === id);

export async function run({ base, cdpPort }) {
  const R = [];
  const t = recorder(R);
  const shots = process.env.TP_PLAN_SHOTS || '';
  if (shots) await mkdir(shots, { recursive: true });
  const shot = async (s, name) => { if (shots) await screenshot(s, path.join(shots, name)); };
  const withPage = async (label, opts, fn) => {
    let s = null;
    try {
      s = await openApp(cdpPort, base, opts);
      await fn(s);
      await t(`${label}: no page errors`, tpErrors(s).length === 0, tpErrors(s).slice(0, 2).join(' | '), s);
    } catch (e) {
      await t(`${label}: block ran`, false, String(e && e.message).slice(0, 160), s);
    } finally {
      if (s) try { await closePage(cdpPort, s); } catch { /* gone */ }
    }
  };

  /* A. Days: the route, the Google Maps day route, and the one-click toggles */
  for (const [w, h] of [[1280, 900], [390, 844]]) {
    const L = `tp-plan A (${w})`;
    await withPage(L, { db: dbOf([fixture()]), viewport: [w, h] }, async (s) => {
      await switchView(s, 'days');
      await waitForExpr(s, `!!document.querySelector('#daysList .day-card[data-date="${D}"] .dc-route-gm')`, { timeout: 8000 }).catch(() => false);
      let day = await readDay(s);
      await t(`${L}: every item is drawn on its day, off-plan ones included`, day && day.rows >= 6, JSON.stringify(day && day.rows), s);
      await t(`${L}: off-plan rows are marked as such`,
        day && JSON.stringify(day.off.sort()) === JSON.stringify(['Beach club afternoon', 'Harbour wine bar', 'Rooftop cocktail bar', 'Snorkel catamaran']), JSON.stringify(day && day.off), s);
      await t(`${L}: each tag says what it is`,
        day && ['Alternative (Boat day): chosen', 'Alternative (Boat day): not chosen', 'Conditional: not on the plan', 'Optional: not on the plan'].every(x => day.tags.includes(x)), JSON.stringify(day && day.tags), s);
      const onRoute = ['Sea caves boat trip', 'Old town stroll'];
      await t(`${L}: only planned and chosen items are route stops`,
        day && onRoute.every(x => day.stops.some(st => st.includes(x))) && !day.stops.some(st => /catamaran|club|bar/i.test(st)), JSON.stringify(day && day.stops), s);
      const gm = gmStops(day && day.gm);
      await t(`${L}: the Google Maps day route leaves the off-plan places out`,
        gm.some(x => /Sea caves/.test(x)) && !gm.some(x => /Catamaran|Beach club|Rooftop|wine bar/i.test(x)), JSON.stringify(gm), s);
      await evaluate(s, `(document.querySelector('#daysList .day-card[data-date="${D}"] .dc-event[data-id="boatA"], #daysList .day-card[data-date="${D}"]').scrollIntoView({block:'start'}), window.scrollBy(0, -70), 1)`);
      if (w === 1280) await shot(s, 'days-1280.png'); else await shot(s, 'days-390.png');

      const pressed = await clickSel(s, `#daysList button.plan-toggle[data-id="bar2"]`, { settle: 700 });
      day = await readDay(s);
      await t(`${L}: "Add to plan" puts the bar on the route and the Google Maps route`,
        pressed && day.stops.some(x => /Rooftop/.test(x)) && gmStops(day.gm).some(x => /Rooftop/.test(x)), JSON.stringify(day.stops), s);
      await t(`${L}: and stores it`, (await itemOf(s, 'bar2')).planActive === true, '', s);

      await clickSel(s, `#daysList button.plan-toggle[data-id="boatB"]`, { settle: 700 });
      day = await readDay(s);
      await t(`${L}: choosing the catamaran takes the sea caves off the route in the same click`,
        day.stops.some(x => /catamaran/i.test(x)) && !day.stops.some(x => /Sea caves/.test(x)), JSON.stringify(day.stops), s);
      const a = await itemOf(s, 'boatA'), b = await itemOf(s, 'boatB');
      await t(`${L}: storage holds exactly one chosen alternative`, b.planActive === true && !('planActive' in a), JSON.stringify([a.planActive, b.planActive]), s);
      await clickSel(s, `#daysList button.plan-toggle[data-id="bar2"]`, { settle: 700 });
      day = await readDay(s);
      await t(`${L}: "Take off plan" takes it off again`, !day.stops.some(x => /Rooftop/.test(x)) && !('planActive' in await itemOf(s, 'bar2')), JSON.stringify(day.stops), s);
    });
  }

  /* B. Timeline: tags, buttons, the money tiles and chips, the issues panel */
  for (const [w, h] of [[1280, 900], [390, 844]]) {
    const L = `tp-plan B (${w})`;
    await withPage(L, { db: dbOf([fixture()]), viewport: [w, h] }, async (s) => {
      await expandTimeline(s);
      // by hand: Confirmed = hotel 300 + booked optional bar 30; Full plan adds
      // the chosen boat 80 (walk-in, club, bar2 and boat B carry no counted cost)
      await t(`${L}: Confirmed counts the booked optional bar`, (await tile(s, 'Confirmed bookings')) === '$330.00' && (await chip(s, 'Confirmed')) === '$330.00', await tile(s, 'Confirmed bookings'), s);
      await t(`${L}: Full plan counts the chosen boat only`, (await tile(s, 'Full plan')) === '$410.00' && (await chip(s, 'Full plan')) === '$410.00', await tile(s, 'Full plan'), s);
      const status = await evaluate(s, `document.querySelector('#board select[data-status-for="walk"]').value`);
      await t(`${L}: the walk-in reads "No booking needed"`, status === 'none', status, s);
      const issues = await evaluate(s, `document.getElementById('issuesList').textContent`);
      await t(`${L}: two alternatives at 10:00 raise no "Same time" warning`, !/Same time/.test(issues), issues.slice(0, 200), s);
      await t(`${L}: an off-plan bar raises no Book-by reminder`, !/Rooftop cocktail bar: book by/.test(issues), issues.slice(0, 200), s);
      await evaluate(s, `(document.querySelector('#board .tp-row[data-id="boatA"]').scrollIntoView({block:'start'}), window.scrollBy(0, -70), 1)`);
      if (w === 1280) await shot(s, 'timeline-1280.png'); else await shot(s, 'timeline-390.png');
      await evaluate(s, `(document.querySelector('#board .totals').scrollIntoView({block:'center'}), 1)`);
      if (w === 1280) await shot(s, 'budget-1280.png'); else await shot(s, 'budget-390.png');

      const pressedClub = await clickSel(s, `#board button.plan-toggle[data-id="club"]`, { settle: 700 });
      await t(`${L}: activating the beach club adds its $40 to Full plan`, pressedClub && (await tile(s, 'Full plan')) === '$450.00', await tile(s, 'Full plan'), s);
      await clickSel(s, `#board button.plan-toggle[data-id="bar2"]`, { settle: 700 });
      const issues2 = await evaluate(s, `document.getElementById('issuesList').textContent`);
      await t(`${L}: on the plan, the bar's Book-by reminder comes back`, /Rooftop cocktail bar: book by/.test(issues2), issues2.slice(0, 200), s);
      const css = await evaluate(s, `(() => { const b = document.querySelector('#board button.plan-toggle'); const cs = getComputedStyle(b); return [cs.color, cs.backgroundColor, b.getBoundingClientRect().height]; })()`);
      await t(`${L}: the toggle is not main.css grey (#555) and is tall enough to press`, css[0] !== 'rgb(85, 85, 85)' && css[2] >= 24, JSON.stringify(css), s);
    });
  }

  /* C. The item form: Plan section, group, chosen, type switch, No booking needed */
  for (const [w, h] of [[1280, 900], [390, 844]]) {
    const L = `tp-plan C (${w})`;
    await withPage(L, { db: dbOf([fixture()]), viewport: [w, h] }, async (s) => {
      await expandTimeline(s);
      await clickSel(s, `#board .tp-row[data-id="boatB"] button[data-act="edit"]`, { settle: 600 });
      const vis = () => evaluate(s, `['fPlan','fPlanGroup','fPlanActive'].map(id => getComputedStyle(document.getElementById(id)).display !== 'none')`);
      const v1 = await vis();
      const vals = await evaluate(s, `[document.getElementById('inPlan').value, document.getElementById('inPlanGroup').value, document.getElementById('inPlanActive').checked]`);
      await t(`${L}: an alternative opens with its group and its choice`, JSON.stringify(v1) === '[true,true,true]' && JSON.stringify(vals) === '["alternative","Boat day",false]', JSON.stringify([v1, vals]), s);
      await evaluate(s, `(document.getElementById('fPlan').scrollIntoView({block:'center'}), 1)`);
      const box = await evaluate(s, `(() => { const e = document.getElementById('inPlanActive'); const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return [r.width, r.height, cs.opacity, cs.visibility, hit === e]; })()`);
      await t(`${L}: the "Chosen" checkbox is drawn and is what a tap there hits`, box[0] >= 16 && box[1] >= 16 && box[2] === '1' && box[3] === 'visible' && box[4] === true, JSON.stringify(box), s);
      if (w === 1280) await shot(s, 'form-1280.png'); else await shot(s, 'form-390.png');
      await clickSel(s, '#inPlanActive', { settle: 200 });
      await setValue(s, '#inStatus', 'none');
      await saveItem(s);
      const a = await itemOf(s, 'boatA'), b = await itemOf(s, 'boatB');
      await t(`${L}: saving it chosen un-chooses the other in the same save`, b.planActive === true && !('planActive' in a), JSON.stringify([a.planActive, b.planActive]), s);
      await t(`${L}: "No booking needed" is stored as To book + noBooking`, b.status === 'to-book' && b.noBooking === true, JSON.stringify([b.status, b.noBooking]), s);

      await clickSel(s, '#addBtn', { settle: 400 });
      await clickSel(s, '#typePicker [data-type="stay"]', { settle: 250 });
      const v2 = await vis();
      await t(`${L}: a stay has no Plan section`, v2[0] === false, JSON.stringify(v2), s);
      await clickSel(s, '#typePicker [data-type="food"]', { settle: 250 });
      const v3 = await vis();
      await t(`${L}: Food & Drink has one, with group and choice hidden while Planned`, JSON.stringify(v3) === '[true,false,false]', JSON.stringify(v3), s);
    });
  }

  /* D. Bulk status "No booking needed" */
  await withPage('tp-plan D', { db: dbOf([fixture()]) }, async (s) => {
    await expandTimeline(s);
    await clickSel(s, '#selectBtn', { settle: 400 });
    await clickSel(s, `#board input[data-sel-id="club"]`, { settle: 150 });
    await clickSel(s, `#board input[data-sel-id="bar2"]`, { settle: 150 });
    await setValue(s, '#bulkStatus', 'none');
    await waitForExpr(s, `(JSON.parse(localStorage.getItem('trip-planner:v1')).trips[0].items.find(i => i.id === 'club') || {}).noBooking === true`, { timeout: 3000 }).catch(() => false);
    const club = await itemOf(s, 'club'), bar2 = await itemOf(s, 'bar2');
    await t('tp-plan D: bulk "No booking needed" sets To book + noBooking on both', [club, bar2].every(i => i.status === 'to-book' && i.noBooking === true), JSON.stringify([club, bar2].map(i => [i.status, i.noBooking])), s);
    await t('tp-plan D: and leaves their plan state alone', club.plan === 'conditional' && bar2.plan === 'optional', '', s);
  });

  /* E. A share link: the states read, nothing to press, and Import keeps them */
  await withPage('tp-plan E', { db: dbOf([trip({ name: 'Mine', items: [] })]) }, async (s) => {
    const hash = await buildShareHash(s, fixture());
    await evaluate(s, `(location.href = ${JSON.stringify(base + '/apps/trip-planner/')} + ${JSON.stringify(hash)}, 1)`);
    await evaluate(s, `(location.reload(), 1)`);
    await waitForExpr(s, `document.body.classList.contains('tp-shared') && !!document.querySelector('#board .plan-tag')`, { timeout: 10000 }).catch(() => false);
    await expandTimeline(s);
    const view = await evaluate(s, `[document.querySelectorAll('#board .plan-tag').length, document.querySelectorAll('#board button.plan-toggle').length]`);
    await t('tp-plan E: the shared view shows the five tags and no toggle', view[0] === 5 && view[1] === 0, JSON.stringify(view), s);
    await clickSel(s, '#sharedImport', { settle: 900 });
    const db = await readDb(s);
    const imp = db && db.trips.find(x => x.name === 'Island summer');
    const got = imp ? imp.items.map(i => [i.title, i.plan || '', i.planActive === true, i.noBooking === true]) : null;
    await t('tp-plan E: "Import as my trip" keeps every state',
      !!imp && JSON.stringify(got.filter(r => r[1] || r[3])) === JSON.stringify([
        ['Sea caves boat trip', 'alternative', true, false], ['Snorkel catamaran', 'alternative', false, false],
        ['Beach club afternoon', 'conditional', false, false], ['Old town stroll', '', false, true],
        ['Harbour wine bar', 'optional', false, false], ['Rooftop cocktail bar', 'optional', false, false]]), JSON.stringify(got), s);
  });

  return R;
}
