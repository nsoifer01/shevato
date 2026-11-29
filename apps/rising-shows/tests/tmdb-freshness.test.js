'use strict';

// scripts/tmdb-freshness.js: TMDB's API terms forbid caching its data "for
// longer than 6 months". Expected ages are computed here from calendar dates,
// not from the module's constants, so a change to the policy fails loudly.

const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../scripts/tmdb-freshness.js');

const at = (iso) => Date.parse(iso);
const show = (fetchedAt, extra = {}) => ({ id: 1, poster_path: '/p.jpg', ...(fetchedAt ? { fetchedAt } : {}), ...extra });

test('refresh from day 120, expiry at day 157, and a week of serving still inside 6 months', () => {
  const t0 = '2026-12-01T00:00:00Z';
  // 2026-12-01 + 120 days = 2027-03-31; + 157 days = 2027-05-07.
  assert.equal(F.needsRefresh(show(t0), at('2027-03-30T23:59:59Z')), false);
  assert.equal(F.needsRefresh(show(t0), at('2027-03-31T00:00:00Z')), true);
  assert.equal(F.isExpired(show(t0), at('2027-05-06T23:59:59Z')), false);
  assert.equal(F.isExpired(show(t0), at('2027-05-07T00:00:00Z')), true);
  // The weekly check can let data age 7 more days before it rebuilds; the
  // shortest 6 months is 181 days (Aug 31 to Feb 28).
  assert.ok(F.EXPIRE_AFTER_DAYS + 7 < 181);
});

test('an entry from before fetchedAt existed is dated at the 2026-10-01 cache rebuild', () => {
  // 2026-10-01T21:27:44Z + 157 days = 2027-03-07T21:27:44Z.
  assert.equal(F.isExpired(show(null), at('2027-03-07T21:27:43Z')), false);
  assert.equal(F.isExpired(show(null), at('2027-03-07T21:27:44Z')), true);
});

test('miss markers hold no TMDB content: never expired, refreshed or dated', () => {
  const late = at('2030-01-01T00:00:00Z');
  for (const e of [{ notFound: true }, { error: 'TMDB 500' }, null, undefined]) {
    assert.equal(F.isExpired(e, late), false);
    assert.equal(F.needsRefresh(e, late), false);
  }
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

test('isPastExpiry judges a date, and null is nothing to judge', () => {
  assert.equal(F.isPastExpiry(null, at('2030-01-01T00:00:00Z')), false);
  assert.equal(F.isPastExpiry('2026-12-01T00:00:00Z', at('2027-05-07T00:00:00Z')), true);
  assert.equal(F.isPastExpiry('2026-12-01T00:00:00Z', at('2027-05-06T23:59:59Z')), false);
});

// --- stripExpired: what every build drops (enforce-tmdb-expiry.js) ----------

const NOW = at('2026-12-01T00:00:00Z');
const OLD = '2026-06-01T00:00:00Z'; // 183 days before NOW
const NEW = '2026-11-01T00:00:00Z'; // 30 days before NOW
const season = (seriesId, n, extra = {}) => ({ seriesId, season: n, episodes: [{ episode: 1, rating: 8, votes: 900 }], avgRating: 8, ...extra });
const tmdbFields = (lang, providers) => ({ poster: '/p.jpg', overview: 'An overview', tmdbId: 5, tvdbId: 6, seasonTvdbId: 7, language: lang, providers });
const extrasFor = (ids) => Object.fromEntries(ids.map((id) => [id, {
  cast: [{ name: 'Ada' }],
  seasons: { 1: { ov: `season text of ${id}`, eps: { 1: { t: 'Pilot', id: 'tt1001' } } } },
}]));
const built = (extra) => ({
  builtAt: '2026-11-29T00:00:00Z',
  matches: [
    season('ttOld', 1, tmdbFields('ko', ['Netflix'])),
    season('ttOld', 2, tmdbFields('ko', ['Netflix'])),
    season('ttNew', 1, tmdbFields('en', ['Netflix', 'Max'])),
    season('ttNone', 1),
  ],
  languages: [], providers: [],
  ...extra,
});

test('a dated build drops each expired show whole, keeps every fresh one, and recounts the filters', () => {
  const data = built({ tmdbFetchedAt: { ttOld: OLD, ttNew: NEW } });
  const extras = extrasFor(['ttOld', 'ttNew']);
  const r = F.stripExpired(data, extras, NOW);
  assert.deepEqual(r, { expiredShows: 1, seasonOverviews: 1, oldest: NEW });
  for (const m of data.matches.filter((x) => x.seriesId === 'ttOld')) {
    for (const f of F.TMDB_MATCH_FIELDS) assert.equal(f in m, false, f);
    assert.equal(m.avgRating, 8, 'IMDb data stays');
  }
  assert.equal(data.matches.find((x) => x.seriesId === 'ttNew').overview, 'An overview');
  assert.equal(extras.ttOld.cast, null);
  assert.equal(extras.ttOld.seasons[1].ov, null);
  assert.deepEqual(extras.ttOld.seasons[1].eps, { 1: { t: 'Pilot', id: 'tt1001' } }, 'episode titles are IMDb data and stay');
  assert.equal(extras.ttNew.seasons[1].ov, 'season text of ttNew');
  assert.deepEqual(data.languages, [{ code: 'en', count: 1 }]);
  assert.deepEqual(data.providers, [{ name: 'Netflix', count: 1 }, { name: 'Max', count: 1 }]);
  assert.deepEqual(data.tmdbFetchedAt, { ttNew: NEW });
  assert.equal(data.tmdbOldestFetchedAt, NEW);
  assert.deepEqual(F.stripExpired(data, extras, NOW), { expiredShows: 0, seasonOverviews: 0, oldest: NEW }, 'running it twice changes nothing');
});

test('a show with TMDB data and no date in a dated build is stripped as undated', () => {
  const data = built({ tmdbFetchedAt: { ttNew: NEW } });
  const r = F.stripExpired(data, extrasFor(['ttOld', 'ttNew']), NOW);
  assert.equal(r.expiredShows, 1);
  assert.equal('overview' in data.matches[0], false);
});

test('an undated build from after the 2026-10-01 rebuild keeps its TMDB data but drops every season overview', () => {
  // Pins published before build-data.js dated its shows: their cache rows date
  // from the rebuild, but some season overviews came from the 2026-05-22 snapshot.
  const data = built();
  const extras = extrasFor(['ttOld', 'ttNew']);
  const r = F.stripExpired(data, extras, NOW);
  assert.deepEqual(r, { expiredShows: 0, seasonOverviews: 2, oldest: F.LEGACY_FETCHED_AT });
  assert.equal(data.matches[0].overview, 'An overview');
  assert.deepEqual(extras.ttOld.cast, [{ name: 'Ada' }]);
  assert.deepEqual(data.tmdbFetchedAt, { ttOld: F.LEGACY_FETCHED_AT, ttNew: F.LEGACY_FETCHED_AT });
  // 157 days after the rebuild the same data has expired whole.
  const later = built();
  assert.equal(F.stripExpired(later, extrasFor(['ttOld', 'ttNew']), at('2027-03-07T21:27:44Z')).expiredShows, 2);
});

test('an undated build from before the rebuild, or with no builtAt, loses all of its TMDB data', () => {
  for (const builtAt of ['2026-09-30T00:00:00Z', undefined]) {
    const data = built({ builtAt });
    const extras = extrasFor(['ttOld', 'ttNew']);
    const r = F.stripExpired(data, extras, NOW);
    assert.equal(r.expiredShows, 2, String(builtAt));
    assert.equal(r.oldest, null);
    assert.deepEqual(data.languages, []);
    assert.equal(extras.ttNew.cast, null);
  }
});
