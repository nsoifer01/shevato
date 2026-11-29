'use strict';

// scripts/tmdb-freshness.js: TMDB's API terms forbid caching its data "for
// longer than 6 months". Expected ages are computed here from calendar dates,
// not from the module's constants, so a change to the policy fails loudly.

const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../scripts/tmdb-freshness.js');

const at = (iso) => Date.parse(iso);
const show = (fetchedAt, extra = {}) => ({ id: 1, poster_path: '/p.jpg', ...(fetchedAt ? { fetchedAt } : {}), ...extra });

test('refresh from day 120, expiry at day 165, both inside 6 months (at least 181 days)', () => {
  const t0 = '2026-12-01T00:00:00Z';
  // 2026-12-01 + 120 days = 2027-03-31; + 165 days = 2027-05-15.
  assert.equal(F.needsRefresh(show(t0), at('2027-03-30T23:59:59Z')), false);
  assert.equal(F.needsRefresh(show(t0), at('2027-03-31T00:00:00Z')), true);
  assert.equal(F.isExpired(show(t0), at('2027-05-14T23:59:59Z')), false);
  assert.equal(F.isExpired(show(t0), at('2027-05-15T00:00:00Z')), true);
  // The shortest 6 months is 181 days (Feb to Jul); expiry must come first.
  assert.ok(F.EXPIRE_AFTER_DAYS < 181);
});

test('an entry from before fetchedAt existed is dated at the 2026-10-01 cache rebuild', () => {
  // 2026-10-01T21:27:44Z + 165 days = 2027-03-15T21:27:44Z.
  assert.equal(F.isExpired(show(null), at('2027-03-15T21:27:43Z')), false);
  assert.equal(F.isExpired(show(null), at('2027-03-15T21:27:44Z')), true);
});

test('miss markers hold no TMDB content: never expired, refreshed or dated', () => {
  const late = at('2030-01-01T00:00:00Z');
  for (const e of [{ notFound: true }, { error: 'TMDB 500' }, null, undefined]) {
    assert.equal(F.isExpired(e, late), false);
    assert.equal(F.needsRefresh(e, late), false);
  }
  assert.equal(F.oldestFetchedAt({ a: { notFound: true } }, ['a', 'missing']), null);
});

test('purgeExpired removes only expired content entries, in place', () => {
  const cache = {
    old: show('2026-01-01T00:00:00Z'),
    fresh: show('2026-11-01T00:00:00Z'),
    miss: { notFound: true },
  };
  assert.equal(F.purgeExpired(cache, at('2026-11-28T00:00:00Z')), 1);
  assert.deepEqual(Object.keys(cache).sort(), ['fresh', 'miss']);
});

test('refreshQueue takes the oldest first, ties by id, within the budget', () => {
  const cache = {
    b: show('2026-01-02T00:00:00Z'),
    a: show('2026-01-02T00:00:00Z'),
    c: show('2026-01-01T00:00:00Z'),
    young: show('2026-11-01T00:00:00Z'),
    miss: { notFound: true },
  };
  const now = at('2026-06-01T00:00:00Z');
  assert.deepEqual(F.refreshQueue(Object.keys(cache), cache, now, 10), ['c', 'a', 'b']);
  assert.deepEqual(F.refreshQueue(Object.keys(cache), cache, now, 2), ['c', 'a']);
  assert.deepEqual(F.refreshQueue(Object.keys(cache), cache, now, 0), []);
});

test('oldestFetchedAt looks only at the ids asked for', () => {
  const cache = { a: show('2026-11-02T00:00:00Z'), b: show('2026-11-01T00:00:00Z'), gone: show('2026-01-01T00:00:00Z') };
  assert.equal(F.oldestFetchedAt(cache, ['a', 'b']), '2026-11-01T00:00:00Z');
  assert.equal(F.oldestFetchedAt({ a: show(null) }, ['a']), F.LEGACY_FETCHED_AT);
});

test('isPastExpiry judges a date, and null is nothing to judge', () => {
  assert.equal(F.isPastExpiry(null, at('2030-01-01T00:00:00Z')), false);
  assert.equal(F.isPastExpiry('2026-12-01T00:00:00Z', at('2027-05-15T00:00:00Z')), true);
  assert.equal(F.isPastExpiry('2026-12-01T00:00:00Z', at('2027-05-14T00:00:00Z')), false);
});
