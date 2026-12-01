// GOOGLE RATINGS ARE OPT-IN (owner, 2026-11-30). A rating is requested from
// Google only for a query that carries `ratings: true`, which the Trip Planner
// sends only for an explicit "Check rating" (or a confirmed "Load all Google
// ratings"). Every other lookup - a stay's position, the assistant's cards, the
// import's opening-hours check, discovery - asks Place Details for the same
// fields WITHOUT rating and userRatingCount.
//
// The oracle is the request itself: the X-Goog-FieldMask header that reaches
// the (faked) Google endpoint, and a fake that, like Google, leaves out of its
// answer every field the mask left out. Hiding a rating in the UI while still
// requesting it would pass a UI test and fail this one.
import { register } from 'node:module';
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

let hooksOk = true;
try {
  register('./tp-assist-blobs-hooks.mjs', import.meta.url);
} catch {
  hooksOk = false;
}
const opts = hooksOk ? {} : { skip: 'node:module register() unavailable; the handler needs the @netlify/blobs hook' };

const { default: handler, clampBody, DETAILS_FIELD_MASK, DETAILS_FIELD_MASK_NO_RATING, detailsMaskFor } = await import('../tp-places.mjs');
const STORE = 'trip-planner-places';

const PLACE = {
  displayName: { text: 'Raya Restaurant' },
  googleMapsUri: 'https://maps.google.com/?cid=4242',
  rating: 4.4, userRatingCount: 3120,
  location: { latitude: 7.8869, longitude: 98.3901 },
  formattedAddress: '48 Dibuk Rd, Talat Yai, Mueang Phuket District, Phuket, Thailand',
  addressComponents: [{ longText: 'Talat Yai' }, { longText: 'Phuket' }, { longText: 'Thailand' }],
  regularOpeningHours: { periods: [{ open: { day: 0, hour: 10, minute: 0 }, close: { day: 0, hour: 22, minute: 0 } }] },
};
const PHUKET = { city: 'Phuket', country: 'Thailand', lat: 7.8804, lon: 98.3923 };

let details;
let realFetch;
beforeEach(() => {
  details = [];
  const map = new Map();
  map.set('config', { data: { placesKeyV2: 'test-key' }, etag: 'e1' });
  globalThis.__tpAssistBlobStub = { stores: { [STORE]: map }, seq: 0 };
  realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url);
    if (href.includes('places:searchText')) return json({ places: [{ id: 'raya' }] });
    if (/\/v1\/places\//.test(href)) {
      const mask = ((init.headers || {})['X-Goog-FieldMask'] || '').split(',');
      details.push(mask);
      // like Google: a field the mask leaves out is not in the answer
      const out = {};
      for (const [k, v] of Object.entries(PLACE)) if (mask.includes(k)) out[k] = v;
      return json(out);
    }
    throw new Error('unexpected fetch ' + href);
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

const json = (o, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
const post = queries => handler(new Request('https://shevato.com/.netlify/functions/tp-places', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: 'https://shevato.com' },
  body: JSON.stringify({ clientId: 'c-optin', queries }),
}));

test('the two masks differ by exactly the two rating fields; hours are in both', () => {
  const full = DETAILS_FIELD_MASK.split(',');
  const free = DETAILS_FIELD_MASK_NO_RATING.split(',');
  assert.deepEqual(full.filter(f => !free.includes(f)).sort(), ['rating', 'userRatingCount']);
  assert.deepEqual(free.filter(f => !full.includes(f)), []);
  for (const f of ['regularOpeningHours', 'currentOpeningHours', 'location']) assert.ok(free.includes(f), f);
  assert.equal(detailsMaskFor(false), DETAILS_FIELD_MASK_NO_RATING);
  assert.equal(detailsMaskFor(true), DETAILS_FIELD_MASK);
});

test('only a literal `ratings: true` asks for a rating', () => {
  const q = r => clampBody({ clientId: 'c', queries: [{ q: 'Raya Restaurant', id: 'k', ...r }] }).queries[0];
  assert.equal(q({}).ratings, undefined);
  assert.equal(q({ ratings: 'true' }).ratings, undefined);
  assert.equal(q({ ratings: 1 }).ratings, undefined);
  assert.equal(q({ ratings: true }).ratings, true);
});

test('a lookup that did not ask: no rating field requested, none returned, identity and hours intact', opts, async () => {
  const body = await (await post([{ q: 'Raya Restaurant Phuket', id: 'k1', ...PHUKET }])).json();
  assert.equal(details.length, 1);
  assert.ok(!details[0].includes('rating') && !details[0].includes('userRatingCount'), details[0].join(','));
  const r = body.results[0];
  assert.equal(r.status, 'ok');
  assert.equal(r.rating, undefined);
  assert.equal(r.userRatingCount, undefined);
  assert.equal(r.ratingIncluded, false);
  assert.equal(r.placeId, 'raya');
  assert.ok(r.hours, 'the opening hours still arrive');
  assert.equal(r.lat, 7.8869);
});

test('a lookup that asked: the rating fields are requested and the rating comes back', opts, async () => {
  const body = await (await post([{ q: 'Raya Restaurant Phuket', id: 'k1', ...PHUKET, ratings: true }])).json();
  assert.ok(details[0].includes('rating') && details[0].includes('userRatingCount'));
  assert.equal(body.results[0].rating, 4.4);
  assert.equal(body.results[0].userRatingCount, 3120);
  assert.equal(body.results[0].ratingIncluded, true);
});

test('one place asked both ways in one batch: one billed call, with the rating, and the star only where it was asked for', opts, async () => {
  const body = await (await post([
    { q: 'Raya Restaurant Phuket', id: 'asked', ...PHUKET, ratings: true },
    { q: 'Raya Restaurant, Phuket Old Town', id: 'not-asked', ...PHUKET },
  ])).json();
  assert.equal(details.length, 1, 'the place is fetched once');
  const byId = Object.fromEntries(body.results.map(r => [r.id, r]));
  assert.equal(byId.asked.rating, 4.4);
  assert.equal(byId['not-asked'].rating, undefined, 'the query that did not ask gets no rating');
  assert.equal(byId['not-asked'].placeId, 'raya');
});
