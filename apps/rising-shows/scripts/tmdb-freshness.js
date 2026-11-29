'use strict';

// How long TMDB data may be kept and served. TMDB's API terms (2023-10-20,
// read 2026-11-28) forbid caching "for longer than 6 months, any information
// obtained through or from TMDB or the TMDB APIs". The shortest 6 months is
// 181 days. Every show's TMDB data carries the date it was fetched, and:
//   - from REFRESH_AFTER_DAYS it is refetched, oldest first, within a daily
//     budget (enrich-tmdb.js);
//   - at EXPIRE_AFTER_DAYS it is dropped: purged from the cache (enrich-tmdb.js),
//     left out of data.json (build-data.js), and stripped from the data of
//     every build (enforce-tmdb-expiry.js), whatever the refresh did;
//   - the weekly production check (check-live-tmdb-age.js) rebuilds production
//     when anything it serves has reached EXPIRE_AFTER_DAYS, so nothing is
//     served past EXPIRE_AFTER_DAYS + 7 = 164 days, 17 inside the limit.
// Pure: every function takes `nowMs`, so tests pin the clock.

const DAY_MS = 86400000;
const REFRESH_AFTER_DAYS = 120;
const EXPIRE_AFTER_DAYS = 157;

// Entries written before `fetchedAt` existed. The cache was rebuilt from empty
// on 2026-10-01: run 36928708099 logged "Cache not found" and "35,027 need
// fetching (0 are retries of prior misses)" at 21:27:44 UTC, after a 16-day gap
// had let GitHub evict the Actions cache. Nothing in today's cache can be older,
// so an entry without the field is dated then: the earliest it can be.
const LEGACY_FETCHED_AT = '2026-10-01T21:27:44Z';

// Every field TMDB supplies, where build-data.js puts it. Episode titles,
// runtimes and IMDb ids in the extras' `eps` are IMDb's and are not listed.
const TMDB_MATCH_FIELDS = ['poster', 'overview', 'tmdbId', 'tvdbId', 'seasonTvdbId', 'language', 'providers', 'cast', 'seasonOverview'];

const fetchedAtOf = (entry) => (entry && typeof entry.fetchedAt === 'string' ? entry.fetchedAt : LEGACY_FETCHED_AT);
const ageDays = (entry, nowMs) => (nowMs - Date.parse(fetchedAtOf(entry))) / DAY_MS;

/** An entry that holds TMDB content (a matched show), not a miss marker. */
const holdsContent = (entry) => Boolean(entry && entry.id && !entry.notFound && !entry.error);

const isExpired = (entry, nowMs) => holdsContent(entry) && ageDays(entry, nowMs) >= EXPIRE_AFTER_DAYS;
const needsRefresh = (entry, nowMs) => holdsContent(entry) && ageDays(entry, nowMs) >= REFRESH_AFTER_DAYS;

/** True when an ISO date is at or past the expiry age at `nowMs` (null: nothing to judge). */
const isPastExpiry = (iso, nowMs) => iso != null && (nowMs - Date.parse(iso)) / DAY_MS >= EXPIRE_AFTER_DAYS;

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

/** The oldest of a { seriesId: iso } map's dates, or null. */
function oldestOf(dates) {
  let oldest = null;
  for (const at of Object.values(dates || {})) {
    if (oldest === null || Date.parse(at) < Date.parse(oldest)) oldest = at;
  }
  return oldest;
}

/** Languages and providers counted once per series, most common first (the filter chips). */
function languageAndProviderCounts(matches) {
  const languageCounts = new Map();
  const providerCounts = new Map();
  const seen = new Set();
  for (const m of matches) {
    if (seen.has(m.seriesId)) continue;
    seen.add(m.seriesId);
    if (m.language) languageCounts.set(m.language, (languageCounts.get(m.language) || 0) + 1);
    for (const p of m.providers || []) providerCounts.set(p, (providerCounts.get(p) || 0) + 1);
  }
  return {
    languages: [...languageCounts.entries()].sort((a, b) => b[1] - a[1]).map(([code, count]) => ({ code, count })),
    providers: [...providerCounts.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
  };
}

/**
 * Removes every expired show's TMDB data from a built data.json and its
 * show-modal-extras.json, in place, and returns what it did. Dates come from
 * data.tmdbFetchedAt ({ seriesId: iso }, written by build-data.js). Data built
 * before that map existed:
 *   - built after LEGACY_FETCHED_AT: every show is dated LEGACY_FETCHED_AT, and
 *     every season overview goes, because some came from the 2026-05-22
 *     season-overviews.json snapshot and nothing records which;
 *   - built earlier, or with no builtAt: its TMDB data cannot be dated, so all
 *     of it goes.
 * A show with TMDB data but no date is treated as undated, and stripped.
 */
function stripExpired(data, extras, nowMs) {
  const dated = Boolean(data.tmdbFetchedAt && typeof data.tmdbFetchedAt === 'object');
  const postRebuild = !dated && Date.parse(data.builtAt) >= Date.parse(LEGACY_FETCHED_AT);
  const dates = dated ? data.tmdbFetchedAt : {};
  const hasTmdb = (m) => TMDB_MATCH_FIELDS.some((f) => m[f] != null) || Boolean(extras && extras[m.seriesId] && extras[m.seriesId].cast);
  const expired = new Set();
  for (const m of data.matches) {
    if (!dated && postRebuild && hasTmdb(m)) dates[m.seriesId] = LEGACY_FETCHED_AT;
    const at = dates[m.seriesId];
    if (hasTmdb(m) && (at == null || isPastExpiry(at, nowMs))) expired.add(m.seriesId);
  }
  for (const m of data.matches) {
    if (expired.has(m.seriesId)) for (const f of TMDB_MATCH_FIELDS) delete m[f];
  }
  let seasonOverviews = 0;
  for (const [sid, e] of Object.entries(extras || {})) {
    if (expired.has(sid)) e.cast = null;
    for (const s of Object.values(e.seasons || {})) {
      if ((expired.has(sid) || !dated) && s.ov != null) { s.ov = null; seasonOverviews++; }
    }
  }
  for (const sid of expired) delete dates[sid];
  data.tmdbFetchedAt = dates;
  Object.assign(data, languageAndProviderCounts(data.matches));
  data.tmdbOldestFetchedAt = oldestOf(dates);
  return { expiredShows: expired.size, seasonOverviews, oldest: data.tmdbOldestFetchedAt };
}

module.exports = {
  REFRESH_AFTER_DAYS, EXPIRE_AFTER_DAYS, LEGACY_FETCHED_AT, DAY_MS, TMDB_MATCH_FIELDS,
  fetchedAtOf, ageDays, holdsContent, isExpired, needsRefresh, isPastExpiry,
  purgeExpired, refreshQueue, oldestOf, languageAndProviderCounts, stripExpired,
};
