// Opening hours judge scheduling changes only (2026-12-09).
//
// The owner's case, generically: a restaurant visit starts at 10:20, the
// place opens at 11:00, the notes say 10:20 is the queue, and an assistant
// update that changes ONLY the notes was refused as "Not open yet". The rule
// now: hours are asked about a change to what they judge (the venue, its kind,
// the date, the start), a change to the notes or the price never is, and a
// refused scheduling change on an existing item can be kept on purpose
// ("Keep this time"), recorded on the item for that date, time and venue.
//
// Every expected verdict below is written from the hours the fake server
// returns and the rule above, never read off the app. Synthetic venues only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { bootApp, makeStorage, target, LS_KEY, item, trip, dbOf } from './app-harness.mjs';

const TL = createRequire(import.meta.url)('../js/trip-logic.js');

const DAY = '2031-03-12';        // an ordinary day
const HOLIDAY = '2031-03-13';    // flagged by "Google" as a special day
const H = (h, m = 0) => h * 60 + m;
const everyDay = (open, close) => [0, 1, 2, 3, 4, 5, 6].map((day) => ({ open: { day, min: open }, close: { day, min: close } }));
const dated = (date, open, close) => ({ open: { date, min: open }, close: { date, min: close } });

// ---- trip-logic: the hours model -------------------------------------------

test('normalizeGoogleHours keeps Google\'s specialDays as the dates a holiday or event may change', () => {
  const g = (y, m, d) => ({ year: y, month: m, day: d });
  const h = TL.normalizeGoogleHours(
    { periods: [{ open: { day: 3, hour: 11, minute: 0 }, close: { day: 3, hour: 22, minute: 0 } }] },
    {
      periods: [{ open: { day: 3, hour: 11, minute: 0, date: g(2031, 3, 12) }, close: { day: 3, hour: 22, minute: 0, date: g(2031, 3, 12) } }],
      specialDays: [{ date: g(2031, 3, 13) }, { date: g(2031, 3, 13) }, { date: { year: 'x' } }],
    },
  );
  assert.deepEqual(h.exceptional, [HOLIDAY], 'one valid date, deduplicated; junk dropped');
  assert.equal(TL.sanitizeHours({ periods: everyDay(H(9), H(17)), special: [], exceptional: ['nope', 7] }).exceptional, undefined);
});

test('ordinary weekly hours: a 10:20 start at an 11:00 opening is "not open yet" by the regular hours, not by special ones', () => {
  const hours = TL.sanitizeHours({ periods: everyDay(H(11), H(22)), special: [] });
  const v = TL.hoursVerdict(hours, DAY, '10:20', 45);
  assert.equal(v.status, 'beforeOpen');
  assert.equal(v.opensMin, H(11));
  assert.notEqual(v.special, true);
});

test('holiday override closed: a flagged date with no dated opening is closed all day, whatever the weekly pattern says', () => {
  // weekly: open 11-22 every day. Dated table: the ordinary day only.
  const hours = TL.sanitizeHours({ periods: everyDay(H(11), H(22)), special: [dated(DAY, H(11), H(22))], exceptional: [HOLIDAY] });
  const v = TL.hoursVerdict(hours, HOLIDAY, '13:00', 45);
  assert.equal(v.status, 'closed');
  assert.equal(v.special, true);
  const day = TL.hoursIntervalsForDate(hours, HOLIDAY);
  assert.equal(day.known, true);
  assert.equal(day.special, true);
  assert.deepEqual(day.intervals, []);
  // the ordinary day next to it is untouched
  assert.equal(TL.hoursVerdict(hours, DAY, '13:00', 45).status, 'open');
});

test('unknown holiday hours: a flagged date with no dated hours at all is UNKNOWN, never closed and never the weekly pattern', () => {
  // weekly says closed at 23:30; Google flags the date but gives no dated hours
  const hours = TL.sanitizeHours({ periods: everyDay(H(11), H(22)), special: [], exceptional: [HOLIDAY] });
  const v = TL.hoursVerdict(hours, HOLIDAY, '23:30', 45);
  assert.equal(v.status, 'unknown');
  assert.equal(v.special, true);
  assert.equal(TL.hoursIntervalsForDate(hours, HOLIDAY).known, false);
});

test('special event outside normal hours: a flagged date\'s dated evening opening is open and says it is special; the same evening on a regular day is closed', () => {
  const hours = TL.sanitizeHours({
    periods: everyDay(H(10), H(18)),
    special: [dated(DAY, H(10), H(18)), dated(HOLIDAY, H(18), H(23, 30))],
    exceptional: [HOLIDAY],
  });
  const ev = TL.hoursVerdict(hours, HOLIDAY, '21:00', 60);
  assert.equal(ev.status, 'open');
  assert.equal(ev.special, true);
  assert.equal(ev.closesMin, H(23, 30));
  const after = TL.hoursVerdict(hours, HOLIDAY, '23:45', 60);
  assert.equal(after.status, 'closed');
  assert.equal(after.special, true);
  const regular = TL.hoursVerdict(hours, DAY, '21:00', 60);
  assert.equal(regular.status, 'closed');
  assert.notEqual(regular.special, true);
});

test('stale hours: a session entry whose hours are over a day old reads as unknown (no hours, hoursStale), a fresh one keeps them', async () => {
  let clock = Date.UTC(2031, 2, 1, 9);
  const q = TL.createPlacesQueue({
    now: () => clock,
    send: async (wire) => ({
      ok: true,
      results: wire.map((w) => ({ id: w.id || w, query: w.q || w, status: 'ok', name: 'Synthetic Noodle Bar', rating: 4.4, userRatingCount: 50,
        mapsUri: 'https://maps.google.com/?cid=1', placeId: 'pid-noodle', verified: true, areaBasis: 'point', confidence: 1,
        hours: { periods: everyDay(H(11), H(22)), special: [] } })),
    }),
  });
  q.request(['Synthetic Noodle Bar'], { priority: 'urgent' });
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  const key = TL.planPlacesLookup(['Synthetic Noodle Bar'], { has: () => false }).misses[0].key;
  assert.ok(q.get(key).hours, 'fresh hours are served');
  clock += TL.HOURS_FRESH_MS - 60000;
  assert.ok(q.get(key).hours, 'still inside the freshness window');
  clock += 120000;
  const old = q.get(key);
  assert.equal(old.hours, undefined, 'over a day old: no hours');
  assert.equal(old.hoursStale, true);
  assert.equal(old.placeId, 'pid-noodle', 'the identity is untouched');
});

test('hoursSchedulingChanged: the venue, its kind, the date and the start are scheduling; notes, price, cost note and the end time are not', () => {
  const base = { type: 'activity', meal: 'lunch', title: 'Synthetic Noodle Bar', mapsQuery: 'Synthetic Noodle Bar Lisbon', location: 'Lisbon',
    startDate: DAY, startTime: '10:20', endTime: '12:00', details: 'Queue from 10:20.', costNote: '', estCost: 20 };
  for (const [k, v] of [['details', 'Other notes'], ['costNote', 'cash only'], ['estCost', 25], ['endTime', '12:30']]) {
    assert.equal(TL.hoursSchedulingChanged(base, { ...base, [k]: v }), false, k);
  }
  for (const [k, v] of [['type', 'note'], ['meal', 'dinner'], ['title', 'Other Bar'], ['mapsQuery', 'Other Bar Lisbon'],
    ['location', 'Porto'], ['startDate', HOLIDAY], ['startTime', '10:25']]) {
    assert.equal(TL.hoursSchedulingChanged(base, { ...base, [k]: v }), true, k);
  }
  assert.equal(TL.hoursSchedulingChanged(base, { ...base, title: ' Synthetic Noodle Bar ' }), false, 'surrounding spaces are not a new venue');
});

test('hoursOverride: matches only the same date, start and venue it was kept for; junk is refused', () => {
  const it = { type: 'activity', title: 'Synthetic Noodle Bar', mapsQuery: 'Synthetic Noodle Bar Lisbon', location: 'Lisbon', startDate: DAY, startTime: '10:20' };
  const kept = { ...it, hoursOverride: TL.hoursOverrideFor(it) };
  assert.deepEqual(Object.keys(kept.hoursOverride), ['date', 'time', 'venue']);
  assert.equal(TL.hoursOverrideMatches(kept), true);
  assert.equal(TL.hoursOverrideMatches({ ...kept, details: 'new notes', meal: 'brunch' }), true, 'notes and kind do not move the visit');
  assert.equal(TL.hoursOverrideMatches({ ...kept, startTime: '10:10' }), false);
  assert.equal(TL.hoursOverrideMatches({ ...kept, startDate: HOLIDAY }), false);
  assert.equal(TL.hoursOverrideMatches({ ...kept, title: 'Other Bar' }), false);
  assert.equal(TL.hoursOverrideMatches({ ...kept, location: 'Porto' }), false);
  for (const bad of [null, [], 'x', { date: DAY, time: '10:20' }, { date: 'x', time: '10:20', venue: '0123abcd' }, { date: DAY, time: '9:5', venue: '0123abcd' }]) {
    assert.equal(TL.normalizeHoursOverride(bad), null, JSON.stringify(bad));
  }
  assert.ok(TL.CANONICAL_ITEM_FIELDS.indexOf('hoursOverride') === TL.CANONICAL_ITEM_FIELDS.indexOf('place') + 1);
});

// ---- app.js: the single card through the harness ---------------------------

const NOODLE = 'Synthetic Noodle Bar';
const SERVER_HOURS = {
  // 11:00-22:00 every day; the flagged date has no dated opening (closed)
  [NOODLE]: { periods: everyDay(H(11), H(22)), special: [dated(DAY, H(11), H(22))], exceptional: [HOLIDAY] },
  // weekly 10-18, flagged date has no dated hours at all (unknown)
  'Synthetic Tea Room': { periods: everyDay(H(10), H(18)), special: [], exceptional: [HOLIDAY] },
  // weekly 10-18, flagged date carries an 18:00-23:30 event
  'Synthetic Gallery': { periods: everyDay(H(10), H(18)), special: [dated(DAY, H(10), H(18)), dated(HOLIDAY, H(18), H(23, 30))], exceptional: [HOLIDAY] },
};

function server(log, mode = 'ok') {
  return async (url, init) => {
    if (!url.includes('tp-places')) throw new Error('offline');
    const body = JSON.parse(init.body);
    if (body.budget === true) return new Response(JSON.stringify({ left: 500, scope: 'free_month', resetAt: 0 }), { status: 200 });
    log.push(body);
    if (mode === 'fail') return new Response('upstream error', { status: 502 });
    const results = (body.queries || []).map((q) => {
      const name = Object.keys(SERVER_HOURS).find((n) => q.q.includes(n));
      if (!name) return { id: q.id, query: q.q, status: 'no_match', reason: 'not_found' };
      return { id: q.id, query: q.q, status: 'ok', name, mapsUri: 'https://maps.google.com/?cid=7', placeId: 'pid-' + name.length,
        verified: true, areaBasis: 'point', confidence: 1, ratingIncluded: false, hours: SERVER_HOURS[name] };
    });
    return new Response(JSON.stringify({ results }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
}

const visit = (id, title, over = {}) => item({
  id, type: 'activity', title, location: 'Lisbon', mapsQuery: `${title} Lisbon`, startDate: DAY, startTime: '10:20', endTime: '11:45',
  status: 'to-book', details: 'We queue from 10:20; the doors open at 11:00.', ...over,
});
// What a planning agent sends: the whole item echoed, one field changed.
const echo = (it, set) => ({ op: 'update', match: { id: it.id }, set: {
  type: it.type, title: it.title, location: it.location, mapsQuery: it.mapsQuery, startDate: it.startDate, startTime: it.startTime,
  endTime: it.endTime, details: it.details, ...set } });
// A bare change, for a second card in the same reply: an echo would carry
// the first card's fields too and go stale the moment the first one applies.
const only = (it, set) => ({ op: 'update', match: { id: it.id }, set });
const reply = (actions) => 'Done.\n```json\n' + JSON.stringify({ tripActions: actions }) + '\n```';

async function boot(items, mode = 'ok') {
  const log = [];
  const storage = makeStorage({ [LS_KEY]: dbOf([trip('T', 'Lisbon hours', items)]), 'trip-planner:assist:tier': 'copy' });
  const app = bootApp({ storage, fetch: server(log, mode) });
  await app.settle(40);
  return { app, storage, log };
}
async function paste(app, actions) {
  app.$('#assistPasteBox').value = reply(actions);
  await Promise.all(app.$('#assistTierBody').dispatch('click', { target: target({ closest: { '#assistPasteReview': {} } }) }));
  app.runTimers();
  await app.settle(80);
  const cards = app.proposalCards('#assistMessages');
  const fresh = cards.slice(-actions.length);
  if (fresh[0] && fresh[0].innerHTML.includes('class="ap-rating"')) await lookUp(app, fresh[0]);
  return fresh;
}
// The harness parses no markup, so the eager rating pass sees no slot. The
// card's own "Check rating" asks for the same lookup the card and the accept
// gate share (proposalPlaceLookup / placeFor on the echoed item).
const unesc = (v) => v.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
async function lookUp(app, card) {
  const m = /<div class="ap-rating" data-place-key="([^"]*)" data-place-query="([^"]*)"(?: data-place-area="([^"]*)")?/.exec(card.innerHTML);
  assert.ok(m, 'the card carries a rating slot');
  const slot = target({ dataset: { placeKey: unesc(m[1]), placeQuery: unesc(m[2]), ...(m[3] ? { placeArea: unesc(m[3]) } : {}) } });
  const btn = target({ dataset: { act: 'check-rating' }, matches: ['button[data-act]'], closest: { '.assist-proposal': card, '.ap-rating': slot } });
  await Promise.all(app.$('#assistMessages').dispatch('click', { target: btn }));
  app.runTimers();
  await app.settle(80);
}
async function press(app, card) {
  const btn = target({ dataset: { act: 'accept-proposal' }, matches: ['button[data-act]'], closest: { '.assist-proposal': card } });
  await Promise.all(app.$('#assistMessages').dispatch('click', { target: btn }));
  await app.settle(20);
}
const stored = (storage, id) => storage.json(LS_KEY).trips[0].items.find((x) => x.id === id);
const confirmOpen = (app) => app.overlayOpen('#confirmOverlay');
const dialog = (app) => ({ title: app.$('#confirmTitle').textContent, text: app.$('#confirmText').textContent,
  yes: app.$('#confirmYes').textContent, alt: app.$('#confirmAlt').hidden ? '' : app.$('#confirmAlt').textContent });
const looked = (log, name) => log.some((b) => (b.queries || []).some((q) => q.q.includes(name)));

test('a notes-only update of a visit that starts before opening applies with no question; moving its time is still asked about', async () => {
  const noodle = visit('n1', NOODLE);
  const { app, storage, log } = await boot([noodle]);
  const [notes, move] = await paste(app, [
    echo(noodle, { details: 'Queue from 10:20 (the line forms early). Cash only.' }),
    only(noodle, { startTime: '10:25' }),
  ]);
  assert.ok(looked(log, NOODLE), 'the venue\'s hours were fetched before any press');
  await press(app, notes);
  assert.equal(confirmOpen(app), false, 'no refusal for a change to the notes');
  assert.equal(notes.classList.contains('done'), true);
  assert.equal(stored(storage, 'n1').details, 'Queue from 10:20 (the line forms early). Cash only.');
  assert.equal(stored(storage, 'n1').startTime, '10:20');
  assert.equal(stored(storage, 'n1').hoursOverride, undefined, 'nothing was overridden: nothing was asked');
  await press(app, move);
  assert.equal(confirmOpen(app), true, 'a new start time before opening is asked about');
  const d = dialog(app);
  assert.equal(d.title, 'Not open yet');
  assert.match(d.text, /opening at 11:00 AM/);
  assert.match(d.text, /verified hours that day/);
  assert.doesNotMatch(d.text, /special hours/);
  assert.equal(stored(storage, 'n1').startTime, '10:20', 'nothing written while the question is open');
});

test('early queue arrival: "Keep this time" applies the move and records the exception; the same visit is not asked again, a new time is', async () => {
  const noodle = visit('n1', NOODLE);
  const { app, storage } = await boot([noodle]);
  const [move] = await paste(app, [echo(noodle, { startTime: '10:10' })]);
  await press(app, move);
  const d = dialog(app);
  assert.equal(d.title, 'Not open yet');
  assert.equal(d.yes, 'Keep this time');
  assert.equal(d.alt, 'Edit the item');
  assert.match(d.text, /queue before it opens/);
  await Promise.all(app.$('#confirmYes').dispatch('click'));
  await app.settle(20);
  const after = stored(storage, 'n1');
  assert.equal(after.startTime, '10:10');
  assert.deepEqual(after.hoursOverride, TL.hoursOverrideFor({ ...noodle, startTime: '10:10' }));
  assert.equal(move.classList.contains('done'), true);
  // a later change of kind at the same date, start and venue: kept, not asked
  const kept = { ...noodle, startTime: '10:10' };
  const [kind, earlier] = await paste(app, [echo(kept, { title: `Lunch: ${NOODLE}` }), only(kept, { startTime: '10:00' })]);
  await press(app, kind);
  assert.equal(confirmOpen(app), false, 'the kept visit is not asked about again');
  assert.equal(stored(storage, 'n1').meal, 'lunch');
  await press(app, earlier);
  assert.equal(confirmOpen(app), true, 'a different start is a different visit');
  assert.equal(dialog(app).title, 'Not open yet');
});

test('"Keep this time" survives an export and re-import; junk in storage or in a file is dropped', async () => {
  const noodle = visit('n1', NOODLE, { startTime: '10:10' });
  noodle.hoursOverride = TL.hoursOverrideFor(noodle);
  const junk = visit('n2', 'Synthetic Tea Room', { hoursOverride: { date: 'soon', time: 'x', venue: 1 } });
  const { app, storage } = await boot([noodle, junk]);
  assert.equal(stored(storage, 'n2').hoursOverride, undefined, 'the boot repair drops a malformed record');
  await app.menu('export-trip');
  const file = JSON.parse(await app.downloadText(0));
  assert.deepEqual(file.trip.items.find((x) => x.title === NOODLE).hoursOverride, noodle.hoursOverride);
  file.trip.items.find((x) => x.title === 'Synthetic Tea Room').hoursOverride = { date: DAY, time: '25:99', venue: 'zz' };
  const to = bootApp();
  await to.pickImportFile(new File([JSON.stringify(file)], 'trip.json', { type: 'application/json' }));
  await to.settle();
  const imported = to.storage.json(LS_KEY).trips.find((t) => t.name === 'Lisbon hours').items;
  assert.deepEqual(imported.find((x) => x.title === NOODLE).hoursOverride, noodle.hoursOverride);
  assert.equal(imported.find((x) => x.title === 'Synthetic Tea Room').hoursOverride, undefined);
});

test('an echoed field is not a change: the saved place and the Food & Drink kind survive a notes-only update', async () => {
  // 12:00 is inside the listed hours, so no hours question is involved at all
  const noodle = visit('n1', NOODLE, { startTime: '12:00', meal: 'lunch', place: { id: 'pid-saved', city: 'Lisbon', lat: 38.71, lon: -9.14, verified: true, at: Date.now() } });
  const { app, storage } = await boot([noodle]);
  const [notes] = await paste(app, [echo(noodle, { details: 'Bring cash.' })]);
  await press(app, notes);
  const after = stored(storage, 'n1');
  assert.equal(after.details, 'Bring cash.');
  assert.equal(after.meal, 'lunch');
  assert.equal(after.place && after.place.id, 'pid-saved');
});

test('holiday override closed: moving a visit onto the flagged date is refused as closed all day, worded as special hours', async () => {
  const noodle = visit('n1', NOODLE, { startTime: '13:00' });
  const { app, storage } = await boot([noodle]);
  const [move] = await paste(app, [echo(noodle, { startDate: HOLIDAY })]);
  await press(app, move);
  assert.equal(confirmOpen(app), true);
  const d = dialog(app);
  assert.equal(d.title, 'Closed at that time');
  assert.match(d.text, /closed all day/);
  assert.match(d.text, /special hours: a holiday or event/);
  assert.equal(stored(storage, 'n1').startDate, DAY);
});

test('unknown holiday hours: a move onto a flagged date with no dated hours is unverified and applies, even where the weekly pattern says closed', async () => {
  const tea = visit('t1', 'Synthetic Tea Room', { startTime: '15:00' });
  const { app, storage, log } = await boot([tea]);
  const [move] = await paste(app, [echo(tea, { startDate: HOLIDAY, startTime: '19:00' })]);
  assert.ok(looked(log, 'Synthetic Tea Room'));
  await press(app, move);
  assert.equal(confirmOpen(app), false);
  assert.equal(stored(storage, 't1').startDate, HOLIDAY);
  assert.equal(stored(storage, 't1').startTime, '19:00');
});

test('special event outside normal hours: 21:00 on the event date applies; 23:45, after the event, is refused and names the special hours', async () => {
  const gallery = visit('g1', 'Synthetic Gallery', { startTime: '15:00' });
  const { app, storage } = await boot([gallery]);
  const [during] = await paste(app, [echo(gallery, { startDate: HOLIDAY, startTime: '21:00' })]);
  await press(app, during);
  assert.equal(confirmOpen(app), false);
  assert.equal(stored(storage, 'g1').startTime, '21:00');
  const moved = { ...gallery, startDate: HOLIDAY, startTime: '21:00' };
  const [late] = await paste(app, [echo(moved, { startTime: '23:45' })]);
  await press(app, late);
  assert.equal(confirmOpen(app), true);
  const d = dialog(app);
  assert.equal(d.title, 'Closed at that time');
  assert.match(d.text, /special hours: a holiday or event/);
  assert.match(d.text, /holiday or event hours that day: 6:00 PM/);
});

test('failed provider request: with no hours to check, neither a notes change nor a time change is refused (unverified, never closed)', async () => {
  const noodle = visit('n1', NOODLE);
  const { app, storage, log } = await boot([noodle], 'fail');
  const [notes, move] = await paste(app, [echo(noodle, { details: 'Bring cash.' }), only(noodle, { startTime: '10:05' })]);
  assert.ok(looked(log, NOODLE), 'the lookup was attempted and failed');
  await press(app, notes);
  await press(app, move);
  assert.equal(confirmOpen(app), false);
  assert.equal(stored(storage, 'n1').details, 'Bring cash.');
  assert.equal(stored(storage, 'n1').startTime, '10:05');
});

test('an assistant ADD at a closed time is still refused with no way to keep it (the protection for recommendations is unchanged)', async () => {
  const { app, storage } = await boot([visit('x', 'Synthetic Gallery', { startTime: '12:00' })]);
  const [add] = await paste(app, [{ op: 'add', item: { type: 'activity', title: `Lunch: ${NOODLE}`, location: 'Lisbon', mapsQuery: `${NOODLE} Lisbon`, startDate: DAY, startTime: '10:00' } }]);
  await press(app, add);
  const d = dialog(app);
  assert.equal(d.title, 'Not open yet');
  assert.equal(d.yes, 'Edit time & add myself');
  assert.equal(d.alt, '');
  assert.match(d.text, /cannot add it at this time/);
  assert.equal(storage.json(LS_KEY).trips[0].items.length, 1);
});
