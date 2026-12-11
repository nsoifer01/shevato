// Rating consent is distinct from place resolution, even for a shared key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
const start = app.indexOf('  function rowRatingState(key) {');
const end = app.indexOf('  function paintRowRatingControl', start);
assert.ok(start >= 0 && end > start);
const source = app.slice(start, end);
function state({ asked = false, entry, pending = false, quota = false, paused = false, scope = '' } = {}) {
  const key = 'hotel';
  const set = value => new Set(value ? [key] : []);
  const read = vm.runInNewContext(source + '\n;rowRatingState;', {
    placesCache: { get: () => entry },
    rowRatingAsked: set(asked), rowRatingQuota: set(quota), rowRatingUnreached: set(false),
    placesQueue: { isPending: () => pending, status: () => ({ paused, scope }) },
    placeStateLabel: () => ({ text: 'No rating match' }),
  });
  return read(key).state;
}

test('unasked rating stays idle during location-only lookup and quota pause', () => {
  assert.equal(state({ pending: true }), 'idle');
  assert.equal(state({ pending: true, paused: true, scope: 'owner_month' }), 'idle');
  assert.equal(state({ entry: { status: 'no_match', reason: 'low_confidence' } }), 'idle');
  assert.equal(state({ entry: { status: 'ok', rating: 4.5 } }), 'idle');
});

test('explicit rating shows loading only while actually waiting, not behind quota', () => {
  assert.equal(state({ asked: true, pending: true }), 'loading');
  assert.equal(state({ asked: true, pending: true, paused: true, scope: 'owner_month' }), 'quota');
  assert.equal(state({ asked: true, pending: true, quota: true }), 'quota');
  assert.equal(state({ asked: true, entry: { status: 'ok', rating: 4.5 }, paused: true, scope: 'owner_month' }), 'loaded');
  assert.equal(state({ asked: true, entry: { status: 'no_match', reason: 'unrated' } }), 'settled');
});
