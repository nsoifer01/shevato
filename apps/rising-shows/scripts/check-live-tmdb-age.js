#!/usr/bin/env node
'use strict';

// The weekly check that production's TMDB data stays inside TMDB's caching
// limit even when nothing deploys (scheduled.yml, job tmdb-age). Every build
// drops data past EXPIRE_AFTER_DAYS (enforce-tmdb-expiry.js) and records the
// oldest it kept in /apps/rising-shows/tmdb-age.json; data then keeps ageing in
// production until the next deploy. When the oldest served data has reached
// EXPIRE_AFTER_DAYS, this exits 3 and the job triggers a production rebuild,
// which drops it. A week later it can be at most 164 days old. Data already
// expired 8 days ago exits 1: last week's triggered rebuild never landed.
//
//   node apps/rising-shows/scripts/check-live-tmdb-age.js https://shevato.com
//   exit 0: inside the limit; 3: rebuild needed; 1: the file could not be read,
//   or the rebuild triggered a week ago did not land.

const { isPastExpiry, EXPIRE_AFTER_DAYS } = require('./tmdb-freshness.js');

// A dropped connection, a timeout or a 5xx is asked again after each of these
// waits before the run is red: one blip used to fail the weekly job.
const RETRY_DELAYS_MS = [5000, 15000, 30000];
const TRIGGER_LANDED_WITHIN_MS = 8 * 86400e3;

async function check(origin, { fetchImpl = fetch, nowMs = Date.now(), retryDelaysMs = RETRY_DELAYS_MS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const url = new URL('/apps/rising-shows/tmdb-age.json', origin);
  let age;
  for (const delay of [...retryDelaysMs, null]) {
    try {
      const res = await fetchImpl(url, { headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(30000) });
      if (res.status >= 500 && delay !== null) { await sleep(delay); continue; }
      if (res.status !== 200) return { code: 1, message: `${url}: HTTP ${res.status}` };
      age = JSON.parse(await res.text());
      break;
    } catch (err) {
      if (err instanceof SyntaxError || delay === null) return { code: 1, message: `${url}: ${err.message}` };
      await sleep(delay);
    }
  }
  // Every build drops data past the limit, so data already past it a week and
  // a day ago proves no build since: last week's run should have triggered one
  // and it never landed. That is red, never another quiet trigger.
  if (isPastExpiry(age.oldestFetchedAt, nowMs - TRIGGER_LANDED_WITHIN_MS)) {
    return { code: 1, message: `production serves TMDB data fetched ${age.oldestFetchedAt}, already ${EXPIRE_AFTER_DAYS}+ days old 8 days ago (build ${age.checkedAt}): the rebuild last week's run triggered did not land` };
  }
  if (isPastExpiry(age.oldestFetchedAt, nowMs)) {
    return { code: 3, message: `production serves TMDB data fetched ${age.oldestFetchedAt}, ${EXPIRE_AFTER_DAYS}+ days ago (build ${age.checkedAt}): rebuild needed` };
  }
  return { code: 0, message: `oldest TMDB data served: ${age.oldestFetchedAt || 'none'} (build ${age.checkedAt})` };
}

if (require.main === module) {
  const origin = process.argv[2];
  if (!/^https?:\/\//.test(origin || '')) { console.error('usage: check-live-tmdb-age.js <origin>'); process.exit(2); }
  check(origin).then(({ code, message }) => {
    (code ? console.error : console.log)(`[tmdb-age] ${message}`);
    process.exit(code);
  });
}

module.exports = { check, RETRY_DELAYS_MS };
