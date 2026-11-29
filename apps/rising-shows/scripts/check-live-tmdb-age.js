#!/usr/bin/env node
'use strict';

// The weekly check that production's TMDB data stays inside TMDB's caching
// limit even when nothing deploys (scheduled.yml, job tmdb-age). Every build
// drops data past EXPIRE_AFTER_DAYS (enforce-tmdb-expiry.js) and records the
// oldest it kept in /apps/rising-shows/tmdb-age.json; data then keeps ageing in
// production until the next deploy. When the oldest served data has reached
// EXPIRE_AFTER_DAYS, this exits 3 and the job triggers a production rebuild,
// which drops it. A week later it can be at most 164 days old.
//
//   node apps/rising-shows/scripts/check-live-tmdb-age.js https://shevato.com
//   exit 0: inside the limit; 3: rebuild needed; 1: the file could not be read.

const { isPastExpiry, EXPIRE_AFTER_DAYS } = require('./tmdb-freshness.js');

async function check(origin, { fetchImpl = fetch, nowMs = Date.now() } = {}) {
  const url = new URL('/apps/rising-shows/tmdb-age.json', origin);
  let age;
  try {
    const res = await fetchImpl(url, { headers: { 'cache-control': 'no-cache' } });
    if (res.status !== 200) return { code: 1, message: `${url}: HTTP ${res.status}` };
    age = JSON.parse(await res.text());
  } catch (err) {
    return { code: 1, message: `${url}: ${err.message}` };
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

module.exports = { check };
