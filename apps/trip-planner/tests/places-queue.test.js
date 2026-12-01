'use strict';

// Regression cover for the Places lookup queue (trip-logic.js
// createPlacesQueue), which owns every billed rating request the app makes.
//
// Each of these pins a failure that cost the owner real money in production on
// 2026-08-17, or a rule that keeps the fix honest. The queue is pure - `send`,
// `now`, `schedule` and `random` are all injected - so every branch runs here
// with no browser, no network and no billed call.

const { test } = require('node:test');
const assert = require('node:assert/strict');

const L = require('../js/trip-logic.js');

// A controllable clock + scheduler. `schedule` collects timers instead of
// running them, so a test decides exactly when a pause expires; nothing here
// depends on wall-clock time.
function harness(overrides = {}) {
  let clock = 1780000000000;
  const timers = [];
  const sent = [];
  let reply = queries => ({ ok: true, results: queries.map(okResult) });

  const queue = L.createPlacesQueue({
    now: () => clock,
    schedule: (fn, ms) => timers.push({ fn, at: clock + ms }),
    random: () => 0.5,
    // The queue now puts WIRE REQUESTS on the network - { id, q, city?,
    // country?, lat?, lon? } - because a lookup's area is part of its identity
    // (see placeLookupFor). The harness records the batch verbatim and hands
    // the reply builders the query TEXT, so every assertion below still reads
    // in venue names rather than in wire shapes.
    send: async (reqs) => {
      sent.push(reqs.map(r => (typeof r === 'string' ? r : r.q)));
      return reply(reqs, sent.length);
    },
    ...overrides,
  });

  return {
    queue,
    sent,
    posts: () => sent.length,
    allQueries: () => sent.flat(),
    setReply(fn) { reply = fn; },
    advance(ms) {
      clock += ms;
      const due = timers.filter(t => t.at <= clock);
      for (const t of due) timers.splice(timers.indexOf(t), 1);
      for (const t of due) t.fn();
    },
    now: () => clock,
    pendingTimers: () => timers.length,
  };
}

// `req` is a wire request; the server echoes `id` so a response can never be
// re-keyed onto another card, and `query` stays for readability.
const reqText = r => (typeof r === 'string' ? r : r.q);
const reqId = r => (typeof r === 'string' ? r : r.id);
const okResult = (req) => ({
  id: reqId(req), query: reqText(req), status: 'ok', name: reqText(req),
  rating: 4.5, userRatingCount: 1481,
  mapsUri: 'https://maps.google.com/?cid=1',
  placeId: 'pid-' + reqId(req), verified: true, areaBasis: 'point', confidence: 1,
});

// A drained promise chain: the queue sends inside promise callbacks, so tests
// have to let the microtask queue run before reading what landed.
const settle = async (n = 6) => { for (let i = 0; i < n; i++) await Promise.resolve(); };

const venues = n => Array.from({ length: n }, (_, i) => `Venue Number ${i + 1} Tokyo`);

// ---------- coalescing: the measured duplicate-batch bug ----------

test('a key is reserved when it is PLANNED, so a second render cannot re-request it', async () => {
  // THE 2026-08-17 BUG. The old loop marked a batch in flight only when its
  // turn came, so batches 2..N were invisible to a planner running in between:
  // a Timeline -> Days switch mid-lookup measured 7 POSTs / 70 lookups for 41
  // venues, 29 of them duplicates. Every query must appear on the wire once.
  const h = harness();
  const list = venues(41);
  h.queue.request(list);          // first render
  h.queue.request(list);          // a re-render landing immediately after
  h.queue.request(list);          // and another
  await settle(40);

  const asked = h.allQueries();
  assert.equal(asked.length, 41, 'exactly one lookup per venue');
  assert.equal(new Set(asked.map(q => q.toLowerCase())).size, 41, 'no duplicates on the wire');
});

test('identical simultaneous requests for one venue coalesce to a single lookup', async () => {
  const h = harness();
  h.queue.request(['Ichiran Shibuya Tokyo']);
  h.queue.request(['ichiran   SHIBUYA tokyo']);   // same venue, drifting spelling
  h.queue.request(['Ichiran Shibuya Tokyo']);
  await settle(20);
  assert.equal(h.allQueries().length, 1);
});

test('different venues are never collapsed into one another', async () => {
  const h = harness();
  h.queue.request(['Nabezo Shinjuku', 'Nabezo Shibuya', 'Narisawa Tokyo']);
  await settle(20);
  assert.deepEqual(h.allQueries().sort(), ['Nabezo Shibuya', 'Nabezo Shinjuku', 'Narisawa Tokyo']);
});

test('a resolved venue is never asked for again, however many times it re-renders', async () => {
  const h = harness();
  h.queue.request(['Ichiran Shibuya Tokyo']);
  await settle(20);
  assert.equal(h.posts(), 1);

  for (let i = 0; i < 20; i++) h.queue.request(['Ichiran Shibuya Tokyo']);
  await settle(20);
  assert.equal(h.posts(), 1, 'the session cache answers every repaint for free');
  assert.equal(h.queue.get('ichiran shibuya tokyo').rating, 4.5);
});

// ---------- batching and concurrency ----------

test('50 venues go out as bounded batches at bounded concurrency, not a burst', async () => {
  const h = harness();
  h.queue.request(venues(50));
  await settle(60);

  assert.equal(h.allQueries().length, 50);
  for (const batch of h.sent) {
    assert.ok(batch.length <= L.PLACES_BATCH_MAX, 'no batch exceeds the server cap of 12');
  }
  assert.equal(h.posts(), Math.ceil(50 / L.PLACES_BATCH_MAX));
});

test('concurrency never exceeds the configured ceiling', async () => {
  let inFlight = 0, peak = 0;
  const h = harness({
    send: async (queries) => {
      inFlight += 1; peak = Math.max(peak, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return { ok: true, results: queries.map(okResult) };
    },
  });
  h.queue.request(venues(96));
  await settle(200);
  assert.ok(peak <= L.PLACES_CONCURRENCY, `peak concurrency ${peak} is within ${L.PLACES_CONCURRENCY}`);
  assert.ok(peak > 0);
});

// ---------- priority ----------

test('an urgent comparison is served before ambient itinerary rows', async () => {
  // A traveller reading a candidate set must not wait behind a screen of rows
  // that merely scrolled into view: a row without a rating is a plain link,
  // but a half-resolved candidate set makes its winner badges wrong.
  // A batch already on the wire cannot be un-sent, so the claim is about the
  // queue that is still WAITING: 24 rows means one batch leaves at once and
  // twelve rows queue behind it, and the urgent venue must overtake those.
  const h = harness({ concurrency: 1 });
  h.queue.request(venues(24).map(v => 'ROW ' + v), { priority: 'normal' });
  await settle(4);
  h.queue.request(['Urgent Candidate Tokyo'], { priority: 'urgent' });
  await settle(60);
  assert.equal(h.sent[1][0], 'Urgent Candidate Tokyo',
    'the urgent venue led the next batch instead of waiting for the rows: ' + JSON.stringify(h.sent[1].slice(0, 3)));
});

test('a venue an itinerary row already queued is promoted, not requested twice', async () => {
  const h = harness({
    send: async () => new Promise(() => {}),   // never resolves: keep the queue busy
  });
  h.queue.request(venues(40), { priority: 'normal' });
  const moved = h.queue.promote(['Venue Number 39 Tokyo']);
  assert.equal(moved, 1, 'the queued entry was promoted');
  const again = h.queue.promote(['Venue Number 39 Tokyo']);
  assert.equal(again, 0, 'promoting twice does not duplicate it');
  // and asking for it urgently now adds nothing new
  assert.equal(h.queue.request(['Venue Number 39 Tokyo'], { priority: 'urgent' }), 0);
});

// ---------- drop: withdrawing places the traveller asked for ----------

test('drop withdraws exactly the named unsent lookups and nothing else', async () => {
  // A place clicked on the itinerary must not go out on its own after a quota
  // pause (2026-09-28): the app drops what IT asked for. Everything else in
  // the queue - an assistant candidate, a stay anchor, another row - stays.
  const pending = [];
  const wire = [];
  const h = harness({
    concurrency: 1,
    send: (queries) => {
      wire.push(...queries.map(reqText));
      return new Promise(r => pending.push(() => r({ ok: true, results: queries.map(okResult) })));
    },
  });
  h.queue.request(venues(20).map(v => 'ROW ' + v), { priority: 'normal' });
  h.queue.request(['Urgent Candidate Tokyo'], { priority: 'urgent' });
  await settle(10);
  assert.equal(pending.length, 1, 'one batch on the wire, the rest queued');
  const onWire = [...wire];

  assert.equal(onWire.length, L.PLACES_BATCH_MAX);
  assert.ok(!onWire.includes('Urgent Candidate Tokyo'), 'the candidate is still queued');

  const dropped = h.queue.drop(['row venue number 19 tokyo', 'row venue number 20 tokyo']);
  assert.equal(dropped, 2, 'the two queued rows are dropped');
  assert.equal(h.queue.drop(onWire.map(q => q.toLowerCase())), 0, 'a batch on the wire cannot be dropped');

  while (pending.length) { pending.shift()(); await settle(20); }
  assert.ok(!wire.includes('ROW Venue Number 19 Tokyo') && !wire.includes('ROW Venue Number 20 Tokyo'),
    'nothing dropped was ever sent');
  assert.ok(wire.includes('Urgent Candidate Tokyo'), 'the assistant candidate was still served');
  assert.ok(wire.includes('ROW Venue Number 18 Tokyo'), 'and so was the rest of the queue');
});

test('a dropped place is not known any more, so asking again plans it exactly once', async () => {
  const h = harness({ send: () => new Promise(() => {}), concurrency: 1 });
  h.queue.request(venues(20), { priority: 'normal' });
  await settle(6);
  const queued = venues(20).slice(L.PLACES_BATCH_MAX);
  assert.equal(h.queue.drop(queued.map(v => ({ query: v }))), queued.length, 'lookups are accepted as well as keys');
  assert.equal(h.queue.status().queued, 0);
  assert.equal(h.queue.request(queued, { priority: 'urgent' }), queued.length);
  assert.equal(h.queue.request(queued, { priority: 'urgent' }), 0, 'and a double click adds nothing');
});

test('drop of nothing, of junk, or of unknown keys is a no-op', () => {
  const h = harness();
  assert.equal(h.queue.drop([]), 0);
  assert.equal(h.queue.drop(undefined), 0);
  assert.equal(h.queue.drop(['never asked', null, 42]), 0);
});

// ---------- 429 handling ----------

test('a 429 parks the batch and puts it back, rather than losing the rest of the trip', async () => {
  // The old client abandoned every remaining batch on the first 429 AND
  // switched the feature off for a flat hour, so a partial set of ratings
  // looked permanent for the session.
  let calls = 0;
  const h = harness({
    send: async (queries) => {
      calls += 1;
      if (calls === 1) return { ok: false, status: 429, scope: 'client_hour' };
      return { ok: true, results: queries.map(okResult) };
    },
  });
  h.queue.request(venues(5));
  await settle(20);
  assert.equal(calls, 1, 'the queue stops asking while it is parked');
  assert.equal(h.queue.status().paused, true);

  // The hour bucket rolls over; the SAME venues are served, not dropped.
  h.advance(L.placesRetryDelay('client_hour', h.now()) + 1);
  await settle(30);
  assert.equal(calls, 2);
  assert.equal(h.queue.status().cached, 5, 'every venue the 429 interrupted was still served');
});

test('a quota 429 does not become a retry loop', async () => {
  let calls = 0;
  const h = harness({ send: async () => { calls += 1; return { ok: false, status: 429, scope: 'client_day' }; } });
  h.queue.request(venues(3));
  await settle(20);

  // Push the clock forward well past several short backoffs. Nothing should
  // fire until the DAY bucket rolls over, and even then the retry is bounded.
  for (let i = 0; i < 20; i++) { h.advance(60000); await settle(10); }
  assert.equal(calls, 1, 'a day-scoped rejection is not re-asked minute by minute');
});

test('retries are bounded: a venue that keeps failing stops being asked', async () => {
  let calls = 0;
  const h = harness({ send: async () => { calls += 1; return { ok: false, status: 429, scope: 'contention' }; } });
  h.queue.request(['Ichiran Shibuya Tokyo']);
  await settle(20);
  for (let i = 0; i < 12; i++) { h.advance(60000); await settle(10); }
  assert.ok(calls <= L.PLACES_MAX_ATTEMPTS, `at most ${L.PLACES_MAX_ATTEMPTS} attempts, saw ${calls}`);
  assert.ok(calls >= 2, 'a transient rejection IS retried at least once');
});

test('the retry delay matches the bucket that actually refills', () => {
  // 10:59:00 UTC. The old client waited a flat hour from here, wasting 59
  // minutes of the 11:00 bucket.
  const t = Date.UTC(2026, 7, 17, 10, 59, 0);
  assert.equal(L.placesRetryDelay('client_hour', t), 60000, 'waits for the next hour bucket, not a full hour');
  assert.equal(L.placesRetryDelay('client_day', t), 86400000 - (t % 86400000));
  assert.equal(L.placesRetryDelay('global_day', t), L.placesRetryDelay('client_day', t));
  // The month scopes park until the BILLING month turns, which is 08:00Z on
  // the 1st rather than UTC midnight: the server never resets its free-usage
  // budget earlier than Google does, and the client must not retry sooner.
  assert.equal(new Date(t + L.placesRetryDelay('global_month', t)).toISOString(), '2026-09-01T08:00:00.000Z');
  assert.equal(new Date(t + L.placesRetryDelay('free_month', t)).toISOString(), '2026-09-01T08:00:00.000Z');

  // The owner tier names its own pools (see poolKeys in tp-places-quota.mjs).
  // An unrecognised scope falls through to the 15-minute default, which on a
  // day pool would re-ask 95 times before the bucket actually rolled.
  assert.equal(L.placesRetryDelay('owner_day', t), L.placesRetryDelay('global_day', t));
  assert.equal(new Date(t + L.placesRetryDelay('owner_month', t)).toISOString(), '2026-09-01T08:00:00.000Z');
  // Contention is the one genuinely transient scope: seconds, with jitter.
  const c = L.placesRetryDelay('contention', t, 1, () => 0.5);
  assert.ok(c >= 500 && c <= 1000, `contention backs off in seconds, got ${c}`);
  assert.ok(L.placesRetryDelay('contention', t, 3, () => 1) > L.placesRetryDelay('contention', t, 1, () => 1),
    'later attempts back off further');
});

test('a Retry-After from the server wins over the local guess', async () => {
  const h = harness({ send: async () => ({ ok: false, status: 429, scope: 'client_hour', retryAfterMs: 5000 }) });
  h.queue.request(['Ichiran Shibuya Tokyo']);
  await settle(20);
  assert.equal(h.queue.status().pausedUntil, h.now() + 5000);
});

// ---------- transient failures ----------

test('a partial response paints what it got and does not lose what it did not', async () => {
  const h = harness({
    send: async (queries) => ({
      ok: true,
      results: queries.map((q, i) => (i < 2 ? okResult(q) : { id: reqId(q), query: reqText(q), status: 'unavailable', reason: 'quota' })),
    }),
  });
  h.queue.request(venues(5));
  await settle(20);
  assert.equal(h.queue.status().cached, 2, 'the venues that resolved are usable');
  assert.equal(h.queue.status().deferred, 3, 'the rest are parked, not cached and not lost');
});

test('an unavailable venue is not re-asked by the very next repaint, but is not permanent', async () => {
  let calls = 0;
  const h = harness({
    send: async (queries) => {
      calls += 1;
      return { ok: true, results: queries.map(q => ({ id: reqId(q), query: reqText(q), status: 'unavailable', reason: 'quota' })) };
    },
  });
  h.queue.request(['Ichiran Shibuya Tokyo']);
  await settle(20);
  assert.equal(calls, 1);

  for (let i = 0; i < 30; i++) h.queue.request(['Ichiran Shibuya Tokyo']);   // 30 repaints
  await settle(20);
  assert.equal(calls, 1, 'a repaint storm cannot re-bill a venue that just failed');

  h.advance(L.PLACES_DEFER_MS + 1);
  h.queue.request(['Ichiran Shibuya Tokyo']);
  await settle(20);
  assert.equal(calls, 2, 'once the defer window passes a legitimate attempt is allowed again');
});

test('a network failure is transient, and the venues survive it', async () => {
  let calls = 0;
  const h = harness({
    send: async (queries) => {
      calls += 1;
      if (calls === 1) throw new Error('offline');
      return { ok: true, results: queries.map(okResult) };
    },
  });
  h.queue.request(venues(3));
  await settle(20);
  assert.equal(h.queue.status().cached, 0);
  h.advance(20000);
  await settle(30);
  assert.equal(h.queue.status().cached, 3, 'the batch was retried after the connection came back');
});

test('a not-configured endpoint switches the feature off for the session, silently and once', async () => {
  let calls = 0;
  const h = harness({ send: async () => { calls += 1; return { ok: false, off: true }; } });
  h.queue.request(venues(30));
  await settle(30);
  // At most the batches already on the wire when the first 503 landed; the
  // three remaining pages of a 30-venue trip are dropped, not sent.
  assert.ok(calls <= L.PLACES_CONCURRENCY, `stopped after ${calls} batches, not all 3`);
  const afterOff = calls;
  h.queue.request(venues(30));
  await settle(30);
  assert.equal(calls, afterOff, 'and later renders ask for nothing at all');
  assert.equal(h.queue.status().off, true);
});

// ---------- generations / trip switching ----------

test('switching trips retires queued work but keeps what is already paid for', async () => {
  // Every batch hangs, so whatever concurrency allows is on the wire and the
  // rest of trip A is unambiguously still queued.
  const pending = [];
  const h = harness({
    send: (queries) => new Promise(r => pending.push(() => r({ ok: true, results: queries.map(okResult) }))),
  });

  h.queue.setGeneration(1);
  h.queue.request(venues(40));          // trip A: some batches on the wire, rest queued
  await settle(10);
  const onWire = pending.length;
  assert.ok(onWire > 0 && onWire <= L.PLACES_CONCURRENCY);
  assert.ok(h.queue.status().queued > 0, 'trip A left work queued behind the wire');

  h.queue.setGeneration(2);             // the traveller switches to trip B
  assert.equal(h.queue.status().queued, 0, 'trip A\'s unsent lookups are dropped, not billed');

  // The in-flight batches were already paid for, so they still land and are usable.
  for (const r of pending) r();
  await settle(30);
  assert.equal(pending.length, onWire, 'and no further batch was sent for the retired trip');
  assert.equal(h.queue.status().cached, onWire * L.PLACES_BATCH_MAX);
});

test('a result landing after a trip switch can only ever describe the venue it names', async () => {
  // The queue is keyed by VENUE, never by trip, which is what makes a late
  // result safe: it can populate the same venue on the new trip and can never
  // attach itself to a different card.
  const h = harness();
  h.queue.setGeneration(1);
  h.queue.request(['Ichiran Shibuya Tokyo']);
  await settle(20);
  h.queue.setGeneration(2);
  assert.equal(h.queue.get('ichiran shibuya tokyo').name, 'Ichiran Shibuya Tokyo');
  assert.equal(h.queue.get('some other venue'), undefined);
});

// ---------- what must never be stored ----------

test('the queue keeps no persistent record of anything Google returned', async () => {
  // Google Maps Platform ToS 3.2.3(b) plus Service Specific Terms 14.3: place
  // IDs and lat/lon may be kept, ratings and names may not. The queue holds
  // results in memory for the life of the page and offers no way to serialize
  // them; this asserts the SHAPE that keeps that true.
  const h = harness();
  h.queue.request(['Ichiran Shibuya Tokyo']);
  await settle(20);
  const api = Object.keys(h.queue).sort();
  assert.ok(!api.some(k => /save|persist|serialize|toJSON|export/i.test(k)),
    'the queue exposes no persistence hook: ' + api.join(', '));
  assert.equal(typeof h.queue.get('ichiran shibuya tokyo'), 'object');
});

test('a no_match is a session tombstone, so a category is asked about exactly once', async () => {
  let calls = 0;
  const h = harness({
    send: async (queries) => {
      calls += 1;
      return { ok: true, results: queries.map(q => ({ id: reqId(q), query: reqText(q), status: 'no_match', reason: 'generic_query' })) };
    },
  });
  h.queue.request(['local ramen restaurant']);
  await settle(20);
  for (let i = 0; i < 10; i++) h.queue.request(['local ramen restaurant']);
  await settle(20);
  assert.equal(calls, 1);
});

// ---------- status reporting ----------

test('status reports the scope the server named, which is what the UI explains', async () => {
  const h = harness({ send: async () => ({ ok: false, status: 429, scope: 'global_month' }) });
  h.queue.request(['Ichiran Shibuya Tokyo']);
  await settle(20);
  const st = h.queue.status();
  assert.equal(st.scope, 'global_month');
  assert.equal(st.paused, true);
  assert.equal(st.off, false, 'a quota pause is not the same as an unconfigured endpoint');
});

// F12 (2026-09-05 audit): the server gained a NETWORK dimension alongside the
// per-browser caps, because clientId is minted by the caller and rotating it
// walked through the whole shared allowance. The client has to understand the
// two new scopes, or a rejection it does not recognise falls to the default
// 15-minute guess and the traveller is told the wrong thing about why.
test('network_* rejections park on the same bucket edges as client_*', () => {
  const t = Date.parse('2026-09-07T13:37:11Z');
  assert.equal(L.placesRetryDelay('network_hour', t), L.placesRetryDelay('client_hour', t));
  assert.equal(L.placesRetryDelay('network_day', t), L.placesRetryDelay('client_day', t));
  assert.notEqual(L.placesRetryDelay('network_hour', t), L.placesRetryDelay('', t),
    'and are NOT falling through to the default guess');
});

// ---------- the pause toast's wording ----------

// The toast is all the traveller is told, and it is read to decide whether to
// wait an hour, a day or a month. On 2026-09-15 the owner tier's own monthly
// share ran out with 89 of the shared 850 lookups still unspent, and the toast
// said the month's free allowance was gone, because owner_month fell through
// to a default that claimed exactly that.
test('the pause toast names the allowance the server refused, never a bigger one', () => {
  for (const s of ['client_hour', 'network_hour']) {
    assert.match(L.placesPauseReason(s), /hourly/);
  }
  for (const s of ['client_day', 'network_day', 'global_day', 'owner_day']) {
    assert.match(L.placesPauseReason(s), /daily|today/);
    assert.doesNotMatch(L.placesPauseReason(s), /month/);
  }
  assert.match(L.placesPauseReason('client_day'), /browser/);
  assert.match(L.placesPauseReason('network_day'), /connection/);
  assert.match(L.placesPauseReason('free_month'), /free lookup allowance for this month/);
  assert.match(L.placesPauseReason('global_month'), /free lookup allowance for this month/);
  assert.match(L.placesPauseReason('owner_month'), /owner share of this month/);
  assert.doesNotMatch(L.placesPauseReason('owner_month'), /free/, 'the shared free budget is not what refused');
});

test('a pause with no quota scope does not blame a quota', () => {
  for (const s of ['', 'network', 'contention', undefined, 'some_future_scope']) {
    assert.doesNotMatch(L.placesPauseReason(s), /allowance|used up/, String(s));
  }
});

// ---- ratings are opt-in (owner, 2026-11-30) ------------------------------
// A rating is asked of Google only for a lookup the traveller explicitly asked
// a rating of. The oracle is the wire request the queue sends (the `ratings`
// flag) and how many it sends, written out from that rule.
const ratedReply = r => ({ ...okResult(r), ratingIncluded: true });
const freeReply = r => {
  const out = { ...okResult(r), ratingIncluded: false };
  delete out.rating;
  delete out.userRatingCount;
  return out;
};
function ratingsQueue(opts = {}) {
  const wire = [];
  const queue = L.createPlacesQueue({
    now: () => 1780000000000, schedule: () => {}, random: () => 0.5,
    send: async (reqs) => {
      wire.push(reqs.map(r => `${r.q}:${r.ratings === true}`));
      return { ok: true, results: reqs.map(r => (r.ratings === true ? ratedReply(r) : freeReply(r))) };
    },
    ...opts,
  });
  return { queue, wire };
}
const RAYA = L.placeCacheKey('Raya Restaurant');

test('ratings opt-in: an ordinary lookup asks for no rating, and its rating-free answer is kept (no re-ask on repaint)', async () => {
  const { queue, wire } = ratingsQueue();
  queue.request(['Raya Restaurant']);
  await settle(20);
  assert.deepEqual(wire, [['Raya Restaurant:false']]);
  const e = queue.get(RAYA);
  assert.equal(e.status, 'ok');
  assert.equal(e.rated, false);
  assert.equal(e.rating, undefined);
  assert.equal(e.placeId, 'pid-' + RAYA);
  queue.request(['Raya Restaurant']);
  await settle(20);
  assert.equal(wire.length, 1, 'a repaint asks for nothing');
});

test('ratings opt-in: an explicit request for a place resolved without one sends ONE rated lookup; a second click sends nothing', async () => {
  const { queue, wire } = ratingsQueue();
  queue.request(['Raya Restaurant']);
  await settle(20);
  queue.request(['Raya Restaurant'], { ratings: true, priority: 'urgent' });
  await settle(20);
  assert.deepEqual(wire, [['Raya Restaurant:false'], ['Raya Restaurant:true']]);
  assert.equal(queue.get(RAYA).rating, 4.5);
  queue.request(['Raya Restaurant'], { ratings: true });
  queue.request(['Raya Restaurant']);
  await settle(20);
  assert.equal(wire.length, 2, 'answered from the cache both ways');
  assert.equal(queue.get(RAYA).rated, true);
});

test('ratings opt-in: a rating asked for while the same place is on the wire without one is sent once that lands', async () => {
  let release;
  const wire = [];
  const queue = L.createPlacesQueue({
    now: () => 1780000000000, schedule: () => {}, random: () => 0.5,
    send: (reqs) => {
      wire.push(reqs.map(r => r.ratings === true));
      const answer = { ok: true, results: reqs.map(r => (r.ratings === true ? ratedReply(r) : freeReply(r))) };
      return wire.length === 1 ? new Promise(res => { release = () => res(answer); }) : answer;
    },
  });
  queue.request(['Raya Restaurant']);
  await settle(10);
  queue.request(['Raya Restaurant'], { ratings: true });
  await settle(10);
  assert.deepEqual(wire, [[false]], 'nothing extra while the first is in flight');
  release();
  await settle(40);
  assert.deepEqual(wire, [[false], [true]]);
  assert.equal(queue.get(RAYA).rating, 4.5);
});

test('ratings opt-in: an unsent lookup upgraded by an explicit request goes out ONCE, with the rating', async () => {
  const { queue, wire } = ratingsQueue({ concurrency: 1, batchMax: 1 });
  queue.request(['Busy A']);            // takes the one slot
  queue.request(['Raya Restaurant']);   // waits, unsent
  queue.request(['Raya Restaurant'], { ratings: true });
  await settle(60);
  assert.deepEqual(wire.flat().filter(w => w.startsWith('Raya')), ['Raya Restaurant:true']);
});
