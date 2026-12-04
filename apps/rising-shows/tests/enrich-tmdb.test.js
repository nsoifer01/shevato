'use strict';

// The daily refresh retries every posterless or not-found TMDB row. Each retry
// used to replace the cached row outright, discarding the providers and season
// fields later passes had added, so those were re-fetched every single run.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mergeResolvedRow } = require('../scripts/enrich-tmdb.js');

const prev = {
  id: 42, poster_path: null, overview: 'old', original_language: 'en',
  providers: [{ id: 8 }], seasonTvdbIds: { 1: 7 }, seasonOverviews: { 1: 's1' },
};

test('a retry that lands on the same TMDB show keeps the fields later passes added', () => {
  const row = mergeResolvedRow(prev, { id: 42, poster_path: '/p.jpg', overview: 'new', cast: [] });
  assert.equal(row.poster_path, '/p.jpg');
  assert.equal(row.overview, 'new');
  assert.deepEqual(row.providers, [{ id: 8 }]);
  assert.deepEqual(row.seasonTvdbIds, { 1: 7 });
  assert.deepEqual(row.seasonOverviews, { 1: 's1' });
});

test('a retry that lands on a different show starts clean', () => {
  const row = mergeResolvedRow(prev, { id: 99, poster_path: '/q.jpg' });
  assert.deepEqual(row, { id: 99, poster_path: '/q.jpg' });
});

test('a failed lookup keeps a matched row and records the error otherwise', () => {
  assert.equal(mergeResolvedRow(prev, null, new Error('TMDB 500')), prev);
  assert.deepEqual(mergeResolvedRow({ notFound: true }, null, new Error('TMDB 500')), { error: 'TMDB 500' });
  assert.deepEqual(mergeResolvedRow(undefined, null, new Error('x')), { error: 'x' });
});

test('a not-found result still replaces whatever was there', () => {
  assert.deepEqual(mergeResolvedRow({ notFound: true }, { notFound: true }), { notFound: true });
  assert.deepEqual(mergeResolvedRow(undefined, { id: 1 }), { id: 1 });
});

// --- the 6-month TMDB caching limit and retries (2026-11-28) ------------------

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { tmdbFetch } = require('../scripts/enrich-tmdb.js');

const res = (status, body = {}, headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
});

test('tmdbFetch retries a 429 after Retry-After, and 5xx and dropped connections with backoff', async () => {
  const waits = [];
  const replies = [res(429, {}, { 'retry-after': '3' }), res(503), Promise.reject(new Error('ECONNRESET')), res(200, { ok: 1 })];
  let calls = 0;
  const body = await tmdbFetch('u', { fetchImpl: () => replies[calls++], sleepImpl: async (ms) => { waits.push(ms); } });
  assert.deepEqual(body, { ok: 1 });
  assert.equal(calls, 4);
  assert.deepEqual(waits, [3000, 2000, 4000]);
});

test('tmdbFetch gives up after its attempts, and never retries a 404 or 401', async () => {
  let calls = 0;
  await assert.rejects(tmdbFetch('u', { fetchImpl: async () => { calls++; return res(500); }, sleepImpl: async () => {} }), /TMDB 500/);
  assert.equal(calls, 4);
  for (const status of [401, 404]) {
    calls = 0;
    await assert.rejects(tmdbFetch('u', { fetchImpl: async () => { calls++; return res(status); }, sleepImpl: async () => {} }), new RegExp(`TMDB ${status}`));
    assert.equal(calls, 1, `${status} is an answer, not an outage`);
  }
  // Retry-After is capped, so a hostile or broken header cannot stall the run.
  const waits = [];
  const replies = [res(429, {}, { 'retry-after': '86400' }), res(200, {})];
  let n = 0;
  await tmdbFetch('u', { fetchImpl: async () => replies[n++], sleepImpl: async (ms) => { waits.push(ms); } });
  assert.deepEqual(waits, [30000]);
});

// Runs the real script against a fake TMDB (a --require preload replaces fetch
// and pins Date.now), in a scratch copy of the app so the real cache is never
// touched. Returns the cache it wrote and every URL it asked for.
function runEnrich({ cache, seriesIds, now, env = {} }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-enrich-test-'));
  const appDir = path.join(dir, 'app');
  fs.mkdirSync(path.join(appDir, 'data'), { recursive: true });
  fs.cpSync(path.join(__dirname, '..', 'scripts'), path.join(appDir, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(appDir, 'data.json'), JSON.stringify({
    matches: seriesIds.map((id) => ({ seriesId: id, season: 1, title: `Show ${id}`, year: 2020 })),
  }));
  fs.writeFileSync(path.join(appDir, 'data', 'tmdb-cache.json'), JSON.stringify(cache));
  const log = path.join(dir, 'requests.log');
  const preload = path.join(dir, 'fake-tmdb.js');
  fs.writeFileSync(preload, `
    const fs = require('fs');
    const NOW = ${JSON.stringify(Date.parse(now))};
    Date.now = () => NOW;
    const json = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => '', headers: { get: () => null } });
    globalThis.fetch = async (url) => {
      fs.appendFileSync(${JSON.stringify(log)}, url + '\\n');
      const u = new URL(url);
      let m;
      if ((m = u.pathname.match(/\\/find\\/(tt\\d+)/))) {
        const n = Number(m[1].slice(2));
        return json({ tv_results: [{ id: n, poster_path: '/new-' + n + '.jpg', overview: 'fresh ' + n, original_language: 'en', name: 'Show' }] });
      }
      if (/external_ids$/.test(u.pathname)) return json({ tvdb_id: 7 });
      if (/credits$/.test(u.pathname)) return json({ cast: [{ id: 1, name: 'Ada' }] });
      if (/\\/season\\//.test(u.pathname)) return json({ overview: 'fresh season', external_ids: { tvdb_id: 8 } });
      return json({});
    };
  `);
  execFileSync(process.execPath, ['--require', preload, path.join(appDir, 'scripts', 'enrich-tmdb.js')], {
    // NODE_OPTIONS cleared: the scheduled future-clock job loads a clock shift
    // through it, which would replace the Date the preload pins (2026-11-30).
    env: { ...process.env, NODE_OPTIONS: '', TMDB_TOKEN: 'test', TMDB_INTERVAL_MS: '1', ...env },
    encoding: 'utf8',
  });
  const out = {
    cache: JSON.parse(fs.readFileSync(path.join(appDir, 'data', 'tmdb-cache.json'), 'utf8')),
    requests: fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [],
  };
  fs.rmSync(dir, { recursive: true, force: true });
  return out;
}

const complete = (n, fetchedAt) => ({
  id: n, poster_path: `/old-${n}.jpg`, overview: `old ${n}`, original_language: 'en', tvdbId: 7,
  cast: [{ id: 1, name: 'Ada' }], seasonTvdbIds: { 1: 8 }, seasonOverviews: { 1: 'old season' },
  providers: [{ name: 'Netflix' }], ...(fetchedAt ? { fetchedAt } : {}),
});

test('a complete, fresh row costs no request at all', () => {
  const { cache, requests } = runEnrich({
    cache: { tt1: complete(1, '2026-11-01T00:00:00.000Z') }, seriesIds: ['tt1'], now: '2026-11-28T00:00:00Z',
  });
  assert.deepEqual(requests, []);
  assert.equal(cache.tt1.overview, 'old 1');
});

test('a row past 120 days is refetched whole, seasons included, and re-dated', () => {
  const now = '2027-02-01T00:00:00.000Z';
  // No fetchedAt: dated at the 2026-10-01 rebuild, 123 days before `now`.
  const { cache, requests } = runEnrich({ cache: { tt2: complete(2, null) }, seriesIds: ['tt2'], now });
  assert.equal(cache.tt2.fetchedAt, now);
  assert.equal(cache.tt2.overview, 'fresh 2');
  assert.equal(cache.tt2.poster_path, '/new-2.jpg');
  assert.deepEqual(cache.tt2.seasonOverviews, { 1: 'fresh season' });
  assert.equal('providers' in cache.tt2, false, 'cleared, so enrich-providers.js fetches it again');
  assert.equal(requests.filter((u) => /\/season\/1/.test(u)).length, 1);
});

test('the refresh budget caps a run, oldest first', () => {
  const { cache } = runEnrich({
    cache: { tt3: complete(3, '2026-07-02T00:00:00.000Z'), tt4: complete(4, '2026-07-01T00:00:00.000Z') },
    seriesIds: ['tt3', 'tt4'], now: '2026-11-28T00:00:00.000Z', env: { TMDB_REFRESH_BUDGET: '1' },
  });
  assert.equal(cache.tt4.overview, 'fresh 4', 'the older row went first');
  assert.equal(cache.tt3.overview, 'old 3', 'the budget held the other back');
});

test('a row past 157 days is purged before anything else, then fetched again as new', () => {
  const now = '2026-11-28T00:00:00.000Z';
  // 2026-06-01 is 180 days before `now`, past 157; tt9 is no longer in the data at all.
  const { cache } = runEnrich({
    cache: { tt5: complete(5, '2026-06-01T00:00:00.000Z'), tt9: complete(9, '2026-06-01T00:00:00.000Z') },
    seriesIds: ['tt5'], now, env: { TMDB_REFRESH_BUDGET: '0' },
  });
  assert.equal(cache.tt5.overview, 'fresh 5');
  assert.equal(cache.tt5.fetchedAt, now);
  assert.equal('tt9' in cache, false, 'expired data of a show no longer listed is dropped, not kept');
});
