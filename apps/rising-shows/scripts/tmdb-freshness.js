'use strict';

// How long TMDB data may be kept, and what to refresh. TMDB's API terms
// (2023-10-20, read 2026-11-28) forbid caching "for longer than 6 months, any
// information obtained through or from TMDB or the TMDB APIs". Every entry of
// data/tmdb-cache.json therefore carries `fetchedAt`, and:
//   - from REFRESH_AFTER_DAYS it is refetched, oldest first, within a daily
//     budget (enrich-tmdb.js), so the refresh is spread over weeks;
//   - at EXPIRE_AFTER_DAYS it is purged from the cache and never published
//     (build-data.js), 16 days inside the shortest 6 months (181 days);
//   - data.json and the release pin carry the oldest `fetchedAt` they hold, so
//     a deploy (fetch-data.js) and the weekly production check
//     (scripts/seo-gate.mjs --live) refuse data past the limit.
// Pure: every function takes `nowMs`, so tests pin the clock.

const DAY_MS = 86400000;
const REFRESH_AFTER_DAYS = 120;
const EXPIRE_AFTER_DAYS = 165;

// Entries written before `fetchedAt` existed. The cache was rebuilt from empty
// on 2026-10-01: run 36928708099 logged "Cache not found" and "35,027 need
// fetching (0 are retries of prior misses)" at 21:27:44 UTC, after a 16-day gap
// had let GitHub evict the Actions cache. Nothing in today's cache can be older,
// so an entry without the field is dated then: the earliest it can be.
const LEGACY_FETCHED_AT = '2026-10-01T21:27:44Z';

const fetchedAtOf = (entry) => (entry && typeof entry.fetchedAt === 'string' ? entry.fetchedAt : LEGACY_FETCHED_AT);
const ageDays = (entry, nowMs) => (nowMs - Date.parse(fetchedAtOf(entry))) / DAY_MS;

/** An entry that holds TMDB content (a matched show), not a miss marker. */
const holdsContent = (entry) => Boolean(entry && entry.id && !entry.notFound && !entry.error);

const isExpired = (entry, nowMs) => holdsContent(entry) && ageDays(entry, nowMs) >= EXPIRE_AFTER_DAYS;
const needsRefresh = (entry, nowMs) => holdsContent(entry) && ageDays(entry, nowMs) >= REFRESH_AFTER_DAYS;

/** Removes expired entries in place; returns how many. They refetch as new shows. */
function purgeExpired(cache, nowMs) {
  let purged = 0;
  for (const id of Object.keys(cache)) {
    if (isExpired(cache[id], nowMs)) { delete cache[id]; purged++; }
  }
  return purged;
}

/** The ids due a refresh, oldest first (then by id), at most `budget` of them. */
function refreshQueue(ids, cache, nowMs, budget) {
  return ids
    .filter((id) => needsRefresh(cache[id], nowMs))
    .sort((a, b) => Date.parse(fetchedAtOf(cache[a])) - Date.parse(fetchedAtOf(cache[b])) || (a < b ? -1 : a > b ? 1 : 0))
    .slice(0, Math.max(0, budget));
}

/** The oldest `fetchedAt` among the content entries for `ids`, or null. */
function oldestFetchedAt(cache, ids) {
  let oldest = null;
  for (const id of ids) {
    const e = cache[id];
    if (!holdsContent(e)) continue;
    const at = fetchedAtOf(e);
    if (oldest === null || Date.parse(at) < Date.parse(oldest)) oldest = at;
  }
  return oldest;
}

/** True when an ISO date is past the expiry age at `nowMs` (null: nothing to judge). */
const isPastExpiry = (iso, nowMs) => iso != null && (nowMs - Date.parse(iso)) / DAY_MS >= EXPIRE_AFTER_DAYS;

module.exports = {
  REFRESH_AFTER_DAYS, EXPIRE_AFTER_DAYS, LEGACY_FETCHED_AT, DAY_MS,
  fetchedAtOf, ageDays, holdsContent, isExpired, needsRefresh,
  purgeExpired, refreshQueue, oldestFetchedAt, isPastExpiry,
};
