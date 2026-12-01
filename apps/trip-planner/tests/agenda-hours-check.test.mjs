// The import summary's opening-hours check (owner, 2026-11-30: "41 timed
// places unchecked"). Pasting makes no Google request at all; one confirmed
// press of "Check opening hours on Google" looks the unchecked places up
// WITHOUT ratings, and the summary then gives each place a verdict from its
// listed hours, with the same minimum-visit window the assistant's cards use.
//
// The oracle is written from the hours the fake server returns (Thursday
// 2027-01-14): a 09:00-17:00 temple is open at 10:00 and shut at 18:00; a
// 17:00-22:00 restaurant leaves 30 minutes at 21:30, under the 60-minute
// dinner window (RECOMMEND_HOURS_WINDOWS.dinner), so it closes too soon.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootApp, makeStorage, target, LS_KEY } from './app-harness.mjs';

const weekly = (open, close) => ({ periods: [0, 1, 2, 3, 4, 5, 6].map(day => ({ open: { day, min: open }, close: { day, min: close } })), special: [] });
const HOURS = {
  'Kinkaku-ji': weekly(9 * 60, 17 * 60),
  'Kyoto National Museum': weekly(9 * 60, 17 * 60),
  'Gion Kappa': weekly(17 * 60, 22 * 60),
};

function server(log) {
  return async (url, init) => {
    if (!url.includes('tp-places')) throw new Error('offline');
    const body = JSON.parse(init.body);
    // the bulk dialog's "how many are left?" question spends nothing
    if (body.budget === true) return new Response(JSON.stringify({ left: 500, scope: 'free_month', resetAt: 0 }), { status: 200 });
    log.push(body);
    const results = (body.queries || []).map(q => {
      const name = Object.keys(HOURS).find(n => q.q.includes(n));
      if (!name) return { id: q.id, query: q.q, status: 'no_match', reason: 'not_found' };
      const r = { id: q.id, query: q.q, status: 'ok', name, mapsUri: 'https://maps.google.com/?cid=' + name.length,
        placeId: 'pid-' + name, verified: true, areaBasis: 'point', confidence: 1, hours: HOURS[name] };
      if (q.ratings === true) Object.assign(r, { rating: 4.5, userRatingCount: 100, ratingIncluded: true });
      else r.ratingIncluded = false;
      return r;
    });
    return new Response(JSON.stringify({ results }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
}

const AGENDA = JSON.stringify([
  { type: 'activity', title: 'Kinkaku-ji', location: 'Kyoto', startDate: '2027-01-14', startTime: '10:00', endTime: '11:00', mapsQuery: 'Kinkaku-ji Kyoto' },
  { type: 'activity', title: 'Kyoto National Museum', location: 'Kyoto', startDate: '2027-01-14', startTime: '18:00', endTime: '19:00', mapsQuery: 'Kyoto National Museum Kyoto' },
  { type: 'activity', title: 'Gion Kappa', meal: 'dinner', location: 'Kyoto', startDate: '2027-01-14', startTime: '21:30', endTime: '22:30', mapsQuery: 'Gion Kappa Kyoto' },
]);

function boot(log) {
  const storage = makeStorage({
    [LS_KEY]: { version: 1, activeTripId: 'T', trips: [{ id: 'T', name: 'Kyoto', currency: 'USD', items: [
      // a stay with a saved position, so the boot anchor has nothing to ask
      { id: 's', type: 'stay', title: 'Garden Hotel Kyoto', location: 'Kyoto', startDate: '2027-01-10', endDate: '2027-01-16', status: 'booked',
        place: { id: 'pid-cross', lat: 35.0037, lon: 135.7693, city: 'Kyoto', at: Date.now() } },
    ] }] },
    'trip-planner:assist:tier': 'copy',
  });
  return bootApp({ storage, fetch: server(log) });
}

async function summary(app) {
  app.runTimers();
  await app.settle(80);
  return String(app.$('#assistPasteSummary').innerHTML);
}

test('pasting asks Google for nothing; the summary offers one explicit hours check for the unchecked places', async () => {
  const log = [];
  const app = boot(log);
  await app.settle(40);
  const before = log.length;
  app.$('#assistPasteBox').value = AGENDA;
  await Promise.all(app.$('#assistTierBody').dispatch('input', { target: app.$('#assistPasteBox') }));
  const html = await summary(app);
  assert.equal(log.length, before, 'the paste and its summary made no Places request');
  assert.match(html, /Check opening hours on Google \(3 places\)/);
  assert.match(html, /opening hours, weekly closing days and holidays for 3 timed places \(not looked up on Google yet\)/);
});

test('one confirmed press looks the places up WITHOUT ratings and the summary judges each one', async () => {
  const log = [];
  const app = boot(log);
  await app.settle(40);
  app.$('#assistPasteBox').value = AGENDA;
  await Promise.all(app.$('#assistTierBody').dispatch('input', { target: app.$('#assistPasteBox') }));
  await summary(app);
  const before = log.length;
  await Promise.all(app.$('#assistTierBody').dispatch('click', { target: target({ matches: ['#agendaCheckHours'] }) }));
  assert.equal(log.length, before, 'nothing is sent before the traveller confirms');
  assert.ok(app.overlayOpen('#confirmOverlay'), 'the count is shown first');
  await app.fire('#confirmYes', 'click');
  const html = await summary(app);
  const sent = log.slice(before).flatMap(b => b.queries || []);
  assert.equal(sent.length, 3, JSON.stringify(sent));
  assert.ok(sent.every(q => q.ratings !== true), 'no rating is requested');
  assert.match(html, /&quot;Kyoto National Museum&quot; on Jan 14, 2027 at 6:00 PM: closed/);
  assert.match(html, /&quot;Gion Kappa&quot; on Jan 14, 2027 at 9:30 PM: closes too soon/);
  assert.match(html, /Open at the planned time by Google('|&#39;)s listed hours: 1 place\./);
  assert.match(html, /holiday or seasonal closure on a later date is not known/);
  assert.doesNotMatch(html, /Check opening hours on Google/, 'nothing left to look up');
  assert.doesNotMatch(html, /★|⭐|out of 5/, 'no rating anywhere in the summary');
  assert.deepEqual(app.errors, []);
});

// Final review, 2026-11-30: the button offered places that a press could not
// send (already on the wire, or parked after Google did not answer), and a
// place Google had answered "no match" for read "not looked up on Google yet".
// Each state, with the reason the summary must give and what a press sends.
async function pasteAgenda(app, text = AGENDA) {
  await app.settle(40);
  app.$('#assistPasteBox').value = text;
  await Promise.all(app.$('#assistTierBody').dispatch('input', { target: app.$('#assistPasteBox') }));
  return summary(app);
}
async function pressAndConfirm(app) {
  await Promise.all(app.$('#assistTierBody').dispatch('click', { target: target({ matches: ['#agendaCheckHours'] }) }));
  await app.fire('#confirmYes', 'click');
}

test('while the lookups are on the wire the button is gone and the places read "being looked up"', async () => {
  const log = [];
  let release;
  const held = server(log);
  const app = bootApp({ storage: boot([]).storage, fetch: (url, init) => {
    const body = JSON.parse(init.body);
    if (body.budget === true || !(body.queries || []).length) return held(url, init);
    return new Promise(res => { release = () => res(held(url, init)); });
  } });
  await pasteAgenda(app);
  await pressAndConfirm(app);
  const during = await summary(app);
  assert.doesNotMatch(during, /Check opening hours on Google/, 'nothing left a press could send');
  assert.match(during, /opening hours for 3 places being looked up on Google now/);
  release();
  const after = await summary(app);
  assert.match(after, /: closed/);
});

test('when Google does not answer, the places say so and are not offered again until the queue retries', async () => {
  const log = [];
  const app = bootApp({ storage: boot([]).storage, fetch: async (url, init) => {
    const body = JSON.parse(init.body);
    if (body.budget === true) return new Response(JSON.stringify({ left: 500, scope: 'free_month', resetAt: 0 }), { status: 200 });
    log.push(body);
    return new Response(JSON.stringify({ results: (body.queries || []).map(q => ({ id: q.id, query: q.q, status: 'unavailable', reason: 'upstream' })) }), { status: 200 });
  } });
  await pasteAgenda(app);
  await pressAndConfirm(app);
  const html = await summary(app);
  assert.equal(log.flatMap(b => b.queries).length, 3);
  assert.match(html, /opening hours for 3 places Google did not answer for \(try again in a few minutes\)/);
  assert.doesNotMatch(html, /Check opening hours on Google/, 'a press would send nothing, so it is not offered');
  assert.doesNotMatch(html, /not looked up on Google yet/);
});

test('a place Google found no confident match for says so, never "not looked up yet"', async () => {
  const log = [];
  const app = boot(log);
  const html0 = await pasteAgenda(app, JSON.stringify([
    ...JSON.parse(AGENDA),
    { type: 'activity', title: 'Nowhere Cafe', location: 'Kyoto', startDate: '2027-01-14', startTime: '12:00', mapsQuery: 'Nowhere Cafe Kyoto' },
  ]));
  assert.match(html0, /Check opening hours on Google \(4 places\)/);
  await pressAndConfirm(app);
  const html = await summary(app);
  assert.match(html, /opening hours for 1 place with no confident Google match/);
  assert.doesNotMatch(html, /not looked up on Google yet/);
});
