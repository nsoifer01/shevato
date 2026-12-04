'use strict';

// scripts/enforce-tmdb-expiry.js (run by every build after fetch-data.js) and
// scripts/check-live-tmdb-age.js (the weekly production check). What is
// stripped is tested in tmdb-freshness.test.js; here, that the build step
// rewrites the files and records the age, and that the live check reads it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { enforce } = require('../scripts/enforce-tmdb-expiry.js');
const { check } = require('../scripts/check-live-tmdb-age.js');

function appDir(t, data, extras) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-expiry-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'data.json'), JSON.stringify(data));
  if (extras) fs.writeFileSync(path.join(dir, 'data', 'show-modal-extras.json'), JSON.stringify(extras));
  fs.writeFileSync(path.join(dir, 'data-release.json'), JSON.stringify({ releaseId: 'r42', assets: {} }));
  return dir;
}
const read = (dir, rel) => JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8'));
const data = (dates) => ({
  builtAt: '2026-11-29T00:00:00Z', contentHash: 'aaaaaaaaaaaaaaaa', tmdbOldestFetchedAt: null,
  matches: [{ seriesId: 'tt1', season: 1, overview: 'x', language: 'en' }, { seriesId: 'tt2', season: 1, overview: 'y', language: 'fr' }],
  languages: [], providers: [], tmdbFetchedAt: dates,
});

test('the build step drops expired shows from both files, changes the hash, and records the oldest kept', (t) => {
  const dir = appDir(t, data({ tt1: '2026-01-01T00:00:00Z', tt2: '2026-11-01T00:00:00Z' }), { tt1: { cast: [{ name: 'A' }], seasons: { 1: { ov: 'old', eps: {} } } } });
  const age = enforce({ appDir: dir, nowMs: Date.parse('2026-12-01T00:00:00Z') });
  assert.deepEqual(age, { checkedAt: '2026-12-01T00:00:00.000Z', releaseId: 'r42', oldestFetchedAt: '2026-11-01T00:00:00Z', expiredShows: 1, seasonOverviews: 1 });
  assert.deepEqual(read(dir, 'tmdb-age.json'), age);
  const out = read(dir, 'data.json');
  assert.equal('overview' in out.matches[0], false);
  assert.equal(out.matches[1].overview, 'y');
  assert.notEqual(out.contentHash, 'aaaaaaaaaaaaaaaa');
  assert.equal(read(dir, 'data/show-modal-extras.json').tt1.cast, null);
});

test('with nothing expired the data hash is unchanged, and no data.json means nothing to do', (t) => {
  const dir = appDir(t, data({ tt1: '2026-11-01T00:00:00Z', tt2: '2026-11-01T00:00:00Z' }), null);
  enforce({ appDir: dir, nowMs: Date.parse('2026-12-01T00:00:00Z') });
  assert.equal(read(dir, 'data.json').contentHash, 'aaaaaaaaaaaaaaaa');
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-expiry-'));
  t.after(() => fs.rmSync(empty, { recursive: true, force: true }));
  assert.equal(enforce({ appDir: empty }), null);
});

test('the live check: inside the limit 0, at 157 days 3 (rebuild), unreadable 1', async () => {
  const served = (status, body) => async () => ({ status, text: async () => body });
  const age = (oldestFetchedAt) => JSON.stringify({ checkedAt: '2026-11-01T00:00:00Z', oldestFetchedAt });
  // 2026-10-01 + 157 days = 2027-03-07.
  assert.equal((await check('https://shevato.com', { fetchImpl: served(200, age('2026-10-01T00:00:00Z')), nowMs: Date.parse('2027-03-06T23:59:59Z') })).code, 0);
  const due = await check('https://shevato.com', { fetchImpl: served(200, age('2026-10-01T00:00:00Z')), nowMs: Date.parse('2027-03-07T00:00:00Z') });
  assert.equal(due.code, 3);
  assert.match(due.message, /rebuild needed/);
  assert.equal((await check('https://shevato.com', { fetchImpl: served(200, age(null)) })).code, 0, 'no TMDB data served');
  assert.equal((await check('https://shevato.com', { fetchImpl: served(404, '') })).code, 1);
  assert.equal((await check('https://shevato.com', { fetchImpl: served(200, 'not json') })).code, 1);
  assert.equal((await check('https://shevato.com', { fetchImpl: async () => { throw new Error('ENOTFOUND'); }, sleep: async () => {} })).code, 1);
});

test('the production check asks again after a dropped connection or a 5xx, and fails one that lasts', async () => {
  const body = JSON.stringify({ checkedAt: '2026-11-01T00:00:00Z', oldestFetchedAt: '2026-10-01T00:00:00Z' });
  let calls = 0;
  const waits = [];
  const blips = async () => {
    calls++;
    if (calls === 1) throw new TypeError('fetch failed');
    if (calls === 2) return { status: 502, text: async () => '' };
    return { status: 200, text: async () => body };
  };
  const ok = await check('https://shevato.com', { fetchImpl: blips, nowMs: Date.parse('2026-11-02T00:00:00Z'), sleep: async (ms) => { waits.push(ms); } });
  assert.equal(ok.code, 0, ok.message);
  assert.deepEqual(waits, [5000, 15000]);
  calls = 0;
  const down = await check('https://shevato.com', { fetchImpl: async () => { calls++; return { status: 503, text: async () => '' }; }, sleep: async () => {} });
  assert.equal(down.code, 1);
  assert.match(down.message, /HTTP 503/);
  assert.equal(calls, 4, 'one attempt plus one per delay');
});

// What the step does with each exit code is run, not matched, in
// tests/static/ci-network-retry.test.mjs.
test('the weekly job runs the check and posts the rebuild hook only on exit 3', () => {
  const yml = fs.readFileSync(path.join(__dirname, '..', '..', '..', '.github', 'workflows', 'scheduled.yml'), 'utf8');
  const job = yml.slice(yml.indexOf('\n  tmdb-age:'));
  assert.match(job, /node apps\/rising-shows\/scripts\/check-live-tmdb-age\.js https:\/\/shevato\.com/);
  assert.match(job, /if \[ "\$code" = 3 \]; then[\s\S]*curl -fsS -X POST -d '\{\}' "\$REBUILD_HOOK"[\s\S]*\n          fi\n          exit "\$code"/);
});

test('every build runs the expiry step right after fetching the data', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'package.json'), 'utf8'));
  assert.match(pkg.scripts['build:site'], /^node apps\/rising-shows\/scripts\/fetch-data\.js && node --max-old-space-size=4096 apps\/rising-shows\/scripts\/enforce-tmdb-expiry\.js && node apps\/rising-shows\/scripts\/build-show-pages\.js/);
});

test('data expired for a week and a day means last week\'s rebuild never landed: 1, not another quiet 3', async () => {
  const served = (oldestFetchedAt) => async () => ({ status: 200, text: async () => JSON.stringify({ checkedAt: '2026-11-01T00:00:00Z', oldestFetchedAt }) });
  // 2026-10-01 + 157 days = 2027-03-07; eight days on is 2027-03-15.
  const at = (iso) => check('https://shevato.com', { fetchImpl: served('2026-10-01T00:00:00Z'), nowMs: Date.parse(iso) });
  assert.equal((await at('2027-03-14T23:59:59Z')).code, 3, 'expired under 8 days ago: last week\'s run had nothing to trigger yet');
  const stuck = await at('2027-03-15T00:00:00Z');
  assert.equal(stuck.code, 1);
  assert.match(stuck.message, /did not land/);
  // A build 10 days ago with data that expired only today is the normal case.
  assert.equal((await check('https://shevato.com', {
    fetchImpl: async () => ({ status: 200, text: async () => JSON.stringify({ checkedAt: '2027-02-25T00:00:00Z', oldestFetchedAt: '2026-10-01T00:00:00Z' }) }),
    nowMs: Date.parse('2027-03-07T00:00:00Z'),
  })).code, 3);
});
