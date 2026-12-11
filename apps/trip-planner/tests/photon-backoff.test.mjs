// Exercise the actual background Photon queue with a deterministic clock and
// provider. The picker and the rest of the app need no network for these tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
const start = app.indexOf('  const VENUE_CONCURRENCY = ');
const end = app.indexOf('  // ---------- OpenStreetMap locations for the trip\'s places ----------', start);
assert.ok(start >= 0 && end > start);
const queueSource = app.slice(start, end);
const jobs = Array.from({ length: 6 }, (_, i) => ({ key: 'v' + i, query: 'Venue ' + i, city: 'Kyoto' }));
const empty = { features: [] };
const point = { lat: 35.01, lon: 135.77 };

function setup() {
  let now = 1000000, timerId = 0;
  const timers = new Map(), calls = [], cache = new Map(), pending = new Set();
  const navigator = { onLine: true };
  const context = {
    Date: { now: () => now }, navigator, AbortController, HOTEL_API: 'https://example.invalid/api/',
    setTimeout(fn, ms) { const id = ++timerId; timers.set(id, { fn, at: now + ms }); return id; },
    clearTimeout(id) { timers.delete(id); },
    venueRec: key => cache.get(key),
    placeCacheKey: q => q, placesQueue: { isPending: key => pending.has(key) },
    cityAnchor: () => point, pickVenueFeature: (_, json) => json.features[0] || null,
    plausiblePlacePoint: () => true, placesLog() {},
    rememberVenuePoint: (key, hit) => cache.set(key, hit),
    saveVenueCache() {}, scheduleDistanceRepaint() {},
    fetch(url, { signal }) {
      return new Promise((resolve, reject) => {
        calls.push({ url, resolve, reject });
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
    },
  };
  const queue = vm.runInNewContext(queueSource + '\n;queueVenueLookups;', context);
  async function settle() { for (let i = 0; i < 20; i++) await Promise.resolve(); }
  async function advance(ms) {
    const until = now + ms;
    for (;;) {
      const next = [...timers.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      now = next[1].at;
      timers.delete(next[0]);
      next[1].fn();
      await settle();
    }
    now = until;
    await settle();
  }
  const answer = (i, json = empty) => calls[i].resolve({ ok: true, json: async () => json });
  return { queue, calls, cache, pending, navigator, advance, settle, answer };
}

test('timeouts stop queued requests and repaints; failed single probes back off', async () => {
  const h = setup();
  h.queue(jobs);
  await h.advance(1499);
  assert.equal(h.calls.length, 0);
  await h.advance(1);
  assert.equal(h.calls.length, 2);
  await h.advance(7000);
  assert.equal(h.calls.length, 2, 'no third request after the first timeout');
  for (let i = 0; i < 5; i++) { h.queue(jobs); await h.advance(1000); }
  assert.equal(h.calls.length, 2, 'repaints cannot bypass cooldown');
  await h.advance(54999);
  h.queue(jobs);
  await h.advance(1);
  assert.equal(h.calls.length, 2, 'still blocked until a new demand');
  h.queue(jobs);
  await h.advance(1500);
  assert.equal(h.calls.length, 3, 'only one recovery probe');
  h.calls[2].reject(new Error('network'));
  await h.settle();
  await h.advance(119999);
  h.queue(jobs);
  await h.advance(1);
  assert.equal(h.calls.length, 3);
  h.queue(jobs);
  await h.advance(1500);
  assert.equal(h.calls.length, 4);
});

test('an older successful response can be cached but cannot reopen a failed queue; a valid no-match probe can', async () => {
  const h = setup();
  h.queue(jobs);
  await h.advance(1500);
  h.calls[0].resolve({ ok: false, status: 503 });
  await h.settle();
  h.answer(1, { features: [point] });
  await h.settle();
  assert.equal(h.cache.get('v1'), point);
  h.queue(jobs);
  await h.advance(59999);
  assert.equal(h.calls.length, 2);
  await h.advance(1);
  h.queue(jobs);
  await h.advance(1500);
  assert.equal(h.calls.length, 3);
  h.answer(2);
  await h.settle();
  assert.equal(h.calls.length, 5, 'normal concurrency restored');
  assert.ok(h.calls[3].url.includes('Venue%202'), 'cached venue skipped');
  h.answer(3);
  h.answer(4);
  await h.settle();
  assert.equal(h.calls.length, 7);
  h.answer(5);
  h.answer(6);
  await h.settle();
  h.queue(jobs);
  await h.advance(1500);
  assert.equal(h.calls.length, 7, 'valid misses and cached results not retried');
});

test('malformed response opens the circuit; pending Google lookup and offline state prevent queued starts', async () => {
  const h = setup();
  h.queue(jobs);
  h.pending.add('v0');
  h.cache.set('v1', point);
  await h.advance(1500);
  assert.equal(h.calls.length, 2);
  assert.ok(h.calls[0].url.includes('Venue%202'));
  h.answer(0, {});
  await h.settle();
  h.answer(1);
  await h.settle();
  assert.equal(h.calls.length, 2);
  await h.advance(60000);
  h.queue(jobs);
  h.navigator.onLine = false;
  await h.advance(1500);
  assert.equal(h.calls.length, 2);
  h.navigator.onLine = true;
  h.queue(jobs);
  await h.advance(1500);
  assert.equal(h.calls.length, 3, 'discarded keys can be queued again');
});
