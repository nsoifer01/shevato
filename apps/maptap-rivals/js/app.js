/* MapTap Rivals — daily MapTap.gg head-to-head tracker.
 *
 * Data model (all JSON-stringified into localStorage so the storage-sync
 * module mirrors it to Firestore the same way the other apps do):
 *
 *   maptapRivalsRivals  : Rival[] = { id, name, color, icon, createdAt }
 *   maptapRivalsGames   : Game[]  = {
 *     id, rivalId, date (YYYY-MM-DD), note, createdAt,
 *     myScores:    number[5]  // raw 0-100 per location (new games)
 *     theirScores: number[5]  // raw 0-100 per location (new games)
 *     myScore, theirScore     // weighted totals; for old games these are
 *                             // the only scores present (myScores absent).
 *   }
 *   maptapRivalsMe      : string (display name for "you")
 *   maptapRivalsSettings: { lastRivalId?: string }
 *   maptapRivalsSelectedRivalId : string (currently focused rival)
 *
 * Scoring: each location is 0-100 raw. Round weights are [1, 1, 2, 3, 3]
 * so the daily total is 0-1000. Helpers compute totals on demand and treat
 * older games (no myScores array) as totals-only — they're included in
 * total/streak metrics but skipped from per-location breakdowns.
 */

(function () {
  'use strict';

  /**
   * Analytics shim. Resolves window.shevatoAnalytics at call time (the shared
   * helper is deferred, this IIFE can run first) and never throws.
   * Rival names are user-entered and never leave the app.
   */
  function track(method, ...args) {
    try {
      const a = typeof window !== 'undefined' ? window.shevatoAnalytics : null;
      if (a && typeof a[method] === 'function') a[method](...args);
    } catch (e) {
      /* analytics must never break the app */
    }
  }

  // ---------- storage helpers ----------
  const KEY = {
    RIVALS: 'maptapRivalsRivals',
    GAMES: 'maptapRivalsGames',
    ME: 'maptapRivalsMe',
    MY_MAPTAP: 'maptapRivalsMyMapTap',
    MY_ICON: 'maptapRivalsMyIcon',
    MY_PROFILE: 'maptapRivalsMyProfile',
    SETTINGS: 'maptapRivalsSettings',
    SELECTED: 'maptapRivalsSelectedRivalId',
    MATRIX_SEL: 'maptapRivalsMatrixSelection',
    MATRIX_SORT: 'maptapRivalsMatrixSort',
    // Rival-network runtime cache: { joined, uid, handle, links, directory,
    // materialized, notices, updatedAt }. Deliberately NOT in the
    // sync-system key list (like the matrix selection): it mirrors Firestore
    // docs that are already per-account, so syncing it across devices would
    // just fight the refresh. Every network UI state renders from this cache.
    NETWORK: 'maptapRivalsNetwork',
    // Day-global puzzle geography, normalised out of the game log:
    // { 'YYYY-MM-DD': City[5] }.
    //
    // MapTap plays the same 5 cities for everybody on a given day, so a
    // game's `cities` array is a property of the DATE, never of the
    // (date, rival) pair its row keys on. The log holds one row per rival
    // per day, so storing the array inline repeated it once per rival: at
    // 9 rivals it was 57% of everything this app persisted, and it grew as
    // days x rivals. That is what pushed the synced document past the sync
    // layer's flush ceiling on 2026-08-31 (see FINDINGS.md).
    //
    // Grow-only and keyed by an immutable fact, which is what makes it
    // safe as a second synced key: per-key last-write-wins can drop an
    // update, and a dropped day here only costs the continent breakdown
    // until the next MapTap sync writes it back.
    DAYS: 'maptapRivalsDays',
    // Per-ISO-date cache of the day's 5 puzzle lat/lng pairs. Values are
    // stored under `KEY.DAILY_CITIES_PREFIX + isoDate`. Only coordinates
    // are persisted — never names or trivia from the daily file.
    DAILY_CITIES_PREFIX: 'maptapRivalsDailyCities/',
    // Pre-game prediction snapshots: { '<date>@<takenAt>': Snapshot }, see
    // buildPredictionSnapshot in stats.js. Written only before the day can
    // have started anywhere, never edited, never back-filled.
    SNAPSHOTS: 'maptapRivalsPredictionSnapshots',
    // Device-local, never synced: a hash of the roster this device last
    // registered for scheduled snapshots, so it is sent only when it changes.
    SNAPSHOT_ROSTER_SENT: 'maptapRivalsSnapshotRosterSent',
  };

  // Public MapTap Cloud Function — returns gameHistory keyed by YYYY-MM-DD.
  // CORS allows https://shevato.com so we can call this directly from the
  // browser without a proxy.
  const MAPTAP_PROFILE_URL =
    'https://us-central1-jjexperiment-12af6.cloudfunctions.net/getPublicProfile';

  // Daily puzzle locations. MapTap publishes each day's content as a static
  // JS file at `data/this_day_in_history/<MonthDay>.js`. The file is CORS-
  // open and contains the same 5 cities every player will play that day
  // (it lists more for editorial flexibility, but MapTap only plays the
  // first N_LOCS in file order — verified empirically across 5+ days).
  //
  // We fetch the text and pull only lat/lng for the predictor — those are
  // the only fields ever persisted (KEY.DAILY_CITIES_PREFIX cache holds
  // coordinates, never names). City names ARE parsed, but only lazily: they
  // are fetched on demand the first time an eligible user opts to reveal a
  // round, kept in a module-level in-memory map (dailyNames), and rendered
  // strictly behind the "user has played this day" gate. Names never reach
  // localStorage and never render before the gate is satisfied, so the
  // puzzle answer can't leak to a player who hasn't finished.
  const MAPTAP_DAILY_URL_BASE = 'https://maptap.gg/data/this_day_in_history/';

  const COLORS = [
    '#6366f1', '#22d3ee', '#4ade80', '#f97316', '#f43f5e',
    '#a855f7', '#facc15', '#10b981', '#ec4899', '#0ea5e9',
  ];
  const ICONS = ['🦊','🐺','🐻','🦁','🐯','🐲','🦅','🐙','🦈','🚀','⚡','🔥','🎯','🗺️','💀'];

  // Inline stroke SVGs for compact icon buttons. Single visual weight,
  // currentColor for theming, no platform-specific emoji rendering quirks.
  const ICON_SYNC =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
    '<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/>' +
    '<path d="M21 3v5h-5"/>' +
    '<path d="M21 12a9 9 0 0 1-15 6.7L3 16"/>' +
    '<path d="M3 21v-5h5"/>' +
    '</svg>';
  const ICON_EXTERNAL =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
    '<path d="M14 4h6v6"/>' +
    '<path d="M20 4l-9 9"/>' +
    '<path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>' +
    '</svg>';
  const ICON_EDIT =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
    '<path d="M12 20h9"/>' +
    '<path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>' +
    '</svg>';
  const ICON_TRASH =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
    '<path d="M4 7h16"/>' +
    '<path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>' +
    '<path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12"/>' +
    '<path d="M10 11v6"/>' +
    '<path d="M14 11v6"/>' +
    '</svg>';
  const ICON_SYNC_BADGE =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
    '<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/>' +
    '<path d="M21 3v5h-5"/>' +
    '<path d="M21 12a9 9 0 0 1-15 6.7L3 16"/>' +
    '<path d="M3 21v-5h5"/>' +
    '</svg>';
  const ICON_SHARE =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
    '<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/>' +
    '<polyline points="16 6 12 2 8 6"/>' +
    '<line x1="12" y1="2" x2="12" y2="15"/>' +
    '</svg>';

  // Render the Note cell. "synced from MapTap" — which would otherwise repeat
  // on most rows — collapses to a tiny sync icon with a tooltip. Manual
  // notes render as quiet muted text.
  function noteCell(g) {
    if (g.note === SYNC_NOTE) {
      return el('td', { class: 'row-note-cell' }, [
        el('span', {
          class: 'row-note-pill',
          role: 'img',
          title: 'Synced from MapTap',
          'aria-label': 'Synced from MapTap',
          html: ICON_SYNC_BADGE,
        }),
      ]);
    }
    if (g.note) return el('td', { class: 'row-note-cell row-note' }, g.note);
    return el('td', { class: 'row-note-cell' }, '');
  }

  function deleteCell(g) {
    return el('td', { class: 'row-action-cell' }, [
      el('button', {
        type: 'button',
        class: 'icon-btn icon-btn-danger',
        title: 'Delete game',
        'aria-label': 'Delete game',
        html: ICON_TRASH,
        onclick: () => deleteGame(g.id),
      }),
    ]);
  }

  // MapTap scoring: 5 locations × 0-100 raw, multipliers [1,1,2,3,3] → 0-1000 daily total.
  //
  // The pure scoring / stats core (weighted totals, side-presence, paste parser,
  // results, streaks, averages, trend, rivalry score) lives in js/stats.js
  // (loaded before this file) so it can be unit-tested in node. Bind the names
  // here so every call site below keeps using them unchanged.
  const {
    N_LOCS, WEIGHTS, MAX_RAW,
    weightedTotal, predTotalFromScores, hasLocs, iPlayed, theyPlayed, bothPlayed,
    getMyTotal, getTheirTotal, parseMapTapScore, mapTapHistoryToRounds,
    SYNC_NOTE, mergeMapTapSync,
    resultOf, resultLoc, stdDev, average, streaks, linearTrend, projectNext,
    rivalryScoreFromGames,
    isoWeekId, monthId, periodRecords, runningRivalPeriodRecords, periodTallyText,
    accumulateRankAccuracy,
    buildPredictionSnapshot, snapshotId, sanitizeSnapshots, isPreGameInstant, mergeSnapshotMaps, fnv1a,
    encodeRoundsHistory,
    // The predictor and the daily-file parser live in stats.js so the
    // scheduled snapshot function runs the same code (moved 2026-11-17).
    predictRoundsForPlayer, flattenRoundsForPrediction, PREDICTION_MODEL_VERSION,
    parseDailyCitiesText, dailyFileIsFor, dailyCitiesSection,
    accumulateFinishPositions, avgPositionColor, avgPositionColors,
    roundRanksForDay, podiumTier,
    coordNum, validLatLng, allCitiesLocated, myAvgByContinent, myAvgByRound,
    compareNamesCI, compareWinPctDesc,
    // Local calendar dates (see stats.js "local calendar dates"): every day
    // the app shows is the user's local day, and ISO-string arithmetic is
    // timezone-free. app.js has no date math of its own any more.
    parseDateISO, todayISO, addDaysISO, daysBetweenISO, dayOfWeekISO,
    localDateISO, localDateFromISO, formatDate, countNoun,
    // The single definition of a countable H2H game, shared with Records.
    eligibleH2HGames, overallRecord, parityOutlook,
    sanitizeBackup, collapseDuplicateDays,
  } = window.MapTapStats;

  // WhatsApp export parsing (js/whatsapp.js, pure, unit-tested).
  const {
    parseWhatsAppText, detectDateOrder, applyDateOrder, dayBucketDate,
    parseMapTapShareStrict: parseShareStrict,
  } = window.MapTapWhatsApp;

  // Same deal for the rival-network core (js/network.js, also loaded before
  // this file): doc-id shaping, the published payload, the auto-add merge and
  // the discovery list are pure and unit-tested in node.
  const {
    handleKey, pairKey,
    buildNetworkDoc, mergeIncomingLinks, buildDiscoveryList,
  } = window.MapTapNetwork;

  // Presentation-only labels stay here (not needed by the stats module).
  const LOC_LABELS = ['R1', 'R2', 'R3', 'R4', 'R5'];
  const LOC_NAMES = ['Round 1', 'Round 2', 'Round 3', 'Round 4', 'Round 5'];

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function load(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw == null) return fallback;
      return JSON.parse(raw);
    } catch (_) {
      return fallback;
    }
  }

  function save(key, value) {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  }

  function loadString(key, fallback) {
    const raw = localStorage.getItem(key);
    if (raw == null) return fallback;
    try {
      const parsed = JSON.parse(raw);
      return typeof parsed === 'string' ? parsed : raw;
    } catch (_) {
      return raw;
    }
  }

  function saveString(key, value) {
    if (!value) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  }

  // ---------- state ----------
  // Boot goes through the same sanitiser as backup import, so a corrupted
  // stored array (an object, null entries, junk scores) falls back to what
  // survives instead of crashing every renderer; init() reports any drop.
  function sanitizeStored(rivalsRaw, gamesRaw) {
    return sanitizeBackup(
      { rivals: Array.isArray(rivalsRaw) ? rivalsRaw : [], games: Array.isArray(gamesRaw) ? gamesRaw : [] },
      { makeId: uid, defaultColor: COLORS[0], defaultIcon: ICONS[0] },
    );
  }
  // ---------- day-global puzzle geography ----------
  // In-memory games always carry `cities`; only the PERSISTED form is
  // normalised. splitGameCities / joinGameCities are the whole boundary,
  // so every reader, renderer and exporter keeps seeing the shape it
  // always saw.

  // Read the stored day map into a Map. Dates arrive verbatim from a synced
  // payload, and reading `obj['__proto__']` back off a plain object hands
  // out Object.prototype instead of the day. Same reasoning as
  // mapTapHistoryToRounds in stats.js.
  function storedDayCities(raw) {
    const out = new Map();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const [date, cities] of Object.entries(raw)) {
      if (Array.isArray(cities) && cities.length === N_LOCS) out.set(date, cities);
    }
    return out;
  }

  // Compared as they will be STORED, not as they sit in memory: the iOS
  // 4.04 payload shape carries NaN coordinates (it has city names but no
  // lat/lng), JSON.stringify writes those as null, and NaN !== NaN would
  // otherwise report two identical days as different and leave every row
  // after the first with its own inline copy.
  const storedCoord = (v) => (Number.isFinite(v) ? v : null);
  function sameCities(a, b) {
    for (let i = 0; i < N_LOCS; i++) {
      const x = a[i] || {}, y = b[i] || {};
      if (storedCoord(x.lat) !== storedCoord(y.lat)) return false;
      if (storedCoord(x.lng) !== storedCoord(y.lng)) return false;
      if ((x.name || '') !== (y.name || '')) return false;
    }
    return true;
  }

  // Persisted split: rows without `cities`, plus one entry per date.
  //
  // A row whose geography disagrees with the day already recorded keeps its
  // own copy inline. Nothing in the app produces that today (both sides of
  // a sync read the same puzzle file), but normalising over a disagreement
  // would silently rewrite one of the two, and this fix must not lose a
  // byte of anyone's history.
  function splitGameCities(games) {
    const list = Array.isArray(games) ? games : [];
    // The day's entry is its first LOCATED copy when one exists, else its
    // first copy: a name-only copy that happened to come first must not
    // become the day's geography while a located one sits on another row.
    const days = new Map();
    for (const g of list) {
      if (!g || typeof g !== 'object' || !Array.isArray(g.cities) || g.cities.length !== N_LOCS) continue;
      const known = days.get(g.date);
      if (!known || (!allCitiesLocated(known) && allCitiesLocated(g.cities))) days.set(g.date, g.cities);
    }
    const rows = [];
    for (const g of list) {
      if (!g || typeof g !== 'object') continue;
      const cities = Array.isArray(g.cities) && g.cities.length === N_LOCS ? g.cities : null;
      if (!cities) { rows.push(g); continue; }
      if (!sameCities(days.get(g.date), cities)) { rows.push(g); continue; }
      const row = {};
      for (const k of Object.keys(g)) if (k !== 'cities') row[k] = g[k];
      rows.push(row);
    }
    return { rows, days: Object.fromEntries(days) };
  }

  // Re-attach the day's geography to every row that does not carry its own.
  //
  // The array is SHARED by reference across the rows of one day: `cities`
  // is read-only everywhere in this app (mergeMapTapSync reassigns with a
  // fresh slice rather than mutating in place), and one array per day
  // instead of one per row is also what keeps a long log cheap in memory.
  function joinGameCities(rows, dayMap) {
    if (!Array.isArray(rows) || !dayMap || dayMap.size === 0) return rows;
    for (const g of rows) {
      if (!g || typeof g !== 'object') continue;
      const cities = dayMap.get(g.date);
      const own = Array.isArray(g.cities) && g.cities.length === N_LOCS;
      // A row's own copy wins, except one with a missing or invalid
      // coordinate when the day's entry is fully located: four synced rows
      // kept { lat: null, lng: null } inline while their day had the real
      // cities. Persisting then normalises the row (splitGameCities sees the
      // same cities as the day), and the merge never trades located cities
      // for unlocated ones, so a later sync cannot put the nulls back.
      if (own && (allCitiesLocated(g.cities) || !cities || !allCitiesLocated(cities))) continue;
      if (cities) g.cities = cities;
    }
    return rows;
  }

  // Games and their day geography are two synced keys, and the sync layer
  // delivers each on its own revision, so either can land first. Rebuilding
  // from both whenever either changes is what keeps them consistent.
  function loadGamesFromStorage() {
    return sanitizeStored([], joinGameCities(load(KEY.GAMES, []), storedDayCities(load(KEY.DAYS, null))))
      .data.games;
  }

  // True while STORED rows still carry the day's geography inline, i.e. this
  // device (or the Firestore document it just received) is on the format
  // that predates KEY.DAYS. Read off storage rather than off `state.games`,
  // because hydration gives every row a `cities` property either way.
  function storedGamesAreInline() {
    const raw = load(KEY.GAMES, []);
    return Array.isArray(raw)
      && raw.some(g => g && Array.isArray(g.cities) && g.cities.length === N_LOCS);
  }

  // True while the STORED log holds a (rival, day) more than once: what two
  // devices logging the same day leave behind, because the sync layer's
  // record merge keys rows by id and each device minted its own (see
  // collapseDuplicateDays in stats.js). Hydration already shows one row
  // either way; this says whether storage, and so the cloud copy, still
  // carries the doubled form.
  function storedGamesHaveDuplicateDays() {
    return sanitizeStored([], load(KEY.GAMES, [])).mergedDays > 0;
  }

  // Rewrite the stored log into its normalised form whenever it is not:
  // rows still carrying the day's geography inline (the format that predates
  // KEY.DAYS), or a (rival, day) stored twice. Called at boot and again on
  // every remote delivery, because the pre-migration Firestore document wins
  // the first snapshot of a session (remote wins on a fresh local revision
  // map), a device still running the old code can push it back at any time,
  // and a sync merge can deliver the same day from two devices. Writing the
  // collapse back is what lets the cloud copy converge: both devices collapse
  // the same merged log to the same rows, so the next exchange settles.
  //
  // Idempotent: afterwards no stored row carries `cities` and no day repeats,
  // so the checks are false and nothing is written; and even a redundant
  // rewrite is dropped by the sync layer's hash comparison. Returns whether
  // it did anything.
  function normalizeStoredGames() {
    if (!storedGamesAreInline() && !storedGamesHaveDuplicateDays()) return false;
    persistGames();
    return true;
  }

  const booted = sanitizeStored(
    load(KEY.RIVALS, []),
    joinGameCities(load(KEY.GAMES, []), storedDayCities(load(KEY.DAYS, null))),
  );
  const state = {
    // Setup cards (profile, network) collapse to one line once they are
    // settled so a returning user reaches today's rivalry first; the
    // chevron on each card expands it again. In-memory only.
    profileExpanded: false,
    networkExpanded: false,
    rivals: booted.data.rivals,
    games: booted.data.games,
    loadNotice: booted.rejected.length
      ? `Skipped ${booted.rejected.length} unreadable stored entr${booted.rejected.length === 1 ? 'y' : 'ies'} (${booted.rejected[0]}). Import a backup to restore them.`
      : null,
    me: loadString(KEY.ME, 'Me'),
    myMapTap: loadString(KEY.MY_MAPTAP, ''),
    myIcon: loadString(KEY.MY_ICON, '🧍'),
    myProfile: load(KEY.MY_PROFILE, null),
    profileEditMode: false,        // true → username input is shown
    profileVerifying: false,
    profileError: null,
    syncAllInFlight: false,
    // "Sync all rivals" run state, in-memory only. `syncAllProgress` is
    // { done, total, name } while a run is walking the rivals; once it
    // finishes `syncAllSummary` holds the { kind, msg } line the profile
    // card shows until the next run.
    syncAllProgress: null,
    syncAllSummary: null,
    settings: load(KEY.SETTINGS, {}),
    selectedRivalId: loadString(KEY.SELECTED, null),
    view: 'dashboard',
    // Rival network. `network` is the persisted cache every network UI reads
    // from; `networkStatus` / `networkBusy` are in-memory only (a status line
    // and an in-flight marker, never worth persisting).
    network: normalizeNetworkCache(load(KEY.NETWORK, null)),
    networkStatus: null,           // { kind: 'ok'|'err'|'info', msg }
    networkBusy: null,             // 'join' | 'leave' | 'refresh'
    matrixSelection: load(KEY.MATRIX_SEL, null), // string[] of rivalIds, or null = "all"
    matrixSort: loadString(KEY.MATRIX_SORT, 'name'), // 'name' | 'win' | 'avg' row order
    matrixTab: 'record',           // overridden by URL hash on first paint
    recordsUnit: 'week',           // Records view bucket: 'week' | 'month'
    recordsSort: 'winpct',         // per-rival split order: 'winpct' | 'name'
    recordsPage: 1,                // Records period-card page (in-memory only)
    lbSort: 'rival',               // sortable column key, e.g. 'winpct' | 'rivalry'
    lbDir: 1,                      // 1 = column's natural order, -1 = reversed (toggled by re-clicking the header)
    // `days` narrows history to a set of ISO dates. Set only by clicking a
    // position row in the predictions card's finish distribution; carries the
    // human label of where it came from ("🦊 Alice · 2nd") for the dismiss
    // chip. In-memory only, like the other history filters.
    historyFilters: { rival: 'all', result: 'all', days: null },
    historyPage: 1,
    historyPageSize: 25,
    rivalGamesPage: 1,
    rivalGamesPageSize: 25,
    lastRenderedRivalId: null,
    editingRivalId: null,
    pickedColor: COLORS[0],
    pickedIcon: ICONS[0],
    charts: { trend: null, wins: null, diff: null, radar: null, locWinrate: null },
    syncing: new Set(),       // rivalIds currently fetching from MapTap
    syncStatus: new Map(),    // rivalId -> { kind: 'ok'|'flat'|'err', msg }
    // Rolling 7-day puzzle window starting at today. Each entry holds:
    //   { iso, cities: [{lat,lng}…] | null, status: 'idle'|'fetching'|'ok'|'error' }
    // Reseeded when the local date crosses midnight mid-session.
    predictWindow: [],
    predictWindowAnchorISO: null,
    // ISO date of the day currently shown in the dashboard predictions card.
    predictSelectedISO: null,
    // Per-selected-day set of round indices whose location name is revealed.
    // Reset whenever the selected day changes. Only ever populated while the
    // user has played the selected day (the reveal strip is gated on that).
    predictRevealedRounds: new Set(),
    // Player keys (rival id / '@me') whose finish-position distribution is
    // expanded in the predictions card. In-memory only, and deliberately NOT
    // reset when the selected day changes: the distribution is a property of
    // the player's whole history, not of the day being viewed.
    predictExpandedKeys: new Set(),
  };

  function persistRivals() { save(KEY.RIVALS, state.rivals); }
  // The day map is written FIRST so a peer that sees only one of the two
  // keys sees the geography without the games rather than games whose
  // geography has not arrived. In practice both land in one debounced
  // flush, so the peer sees them together.
  function persistGames() {
    const { rows, days } = splitGameCities(state.games);
    save(KEY.DAYS, days);
    save(KEY.GAMES, rows);
  }
  function persistMe() { saveString(KEY.ME, state.me); }
  function persistMyIcon() { saveString(KEY.MY_ICON, state.myIcon); }
  function persistMyMapTap() { saveString(KEY.MY_MAPTAP, state.myMapTap); }
  function persistMyProfile() { save(KEY.MY_PROFILE, state.myProfile); }
  function persistSelected() { saveString(KEY.SELECTED, state.selectedRivalId); }
  function persistNetwork() { save(KEY.NETWORK, state.network); }
  function persistMatrixSelection() { save(KEY.MATRIX_SEL, state.matrixSelection); }
  function persistMatrixSort() { saveString(KEY.MATRIX_SORT, state.matrixSort); }

  // ---------- date utils ----------
  // All three formatters go through formatDate (stats.js), which accepts a
  // 'YYYY-MM-DD' day OR a full ISO datetime (the profile card's verifiedAt,
  // MapTap's joinDate) and returns '' for anything it cannot read. The
  // date-only forms keep their legacy em-dash placeholder for the tables.
  function fmtDateShort(iso) { return formatDate(iso, 'short') || '—'; }
  function fmtDateLong(iso) { return formatDate(iso, 'long') || '—'; }
  function shortDate(value) { return formatDate(value, 'medium'); }

  // Shared `<MonthName><Day>` token used by both the maptap.gg history
  // deep link and the daily-puzzle data URL. English month names are
  // hardcoded since the URLs are owned by maptap.gg and must not vary
  // with the user's locale; the day is not zero-padded.
  const ENGLISH_MONTHS = ['January','February','March','April','May','June',
                          'July','August','September','October','November','December'];
  function maptapMonthDay(iso) {
    const p = parseDateISO(iso);
    if (!p) return null;
    return `${ENGLISH_MONTHS[p.month - 1]}${p.day}`;
  }
  function mapTapHistoryUrl(iso) {
    const tok = maptapMonthDay(iso);
    return tok ? `https://maptap.gg/history/${tok}` : null;
  }
  // The one place a maptap.gg profile URL is built. Takes whatever is
  // stored or typed (a bare handle, "@handle", or a pasted profile URL),
  // normalizes it, and returns null for anything that cannot be a single
  // profile path segment (a foreign URL, whitespace inside, "." / "..") so
  // a stored value can never steer the link off maptap.gg/u/.
  function mapTapProfileUrl(username) {
    const u = normalizeMapTapUsername(username);
    if (!u || /[\s/\\?#]/.test(u) || /^\.+$/.test(u)) return null;
    return `https://maptap.gg/u/${encodeURIComponent(u)}`;
  }
  // Outbound "open on maptap.gg" link for a rival (or null when they have no
  // usable username, so callers never render a dead link). `content` is the
  // visible label; icon-only callers pass `html` and rely on aria-label. The
  // click never bubbles, so a link inside a clickable card or row opens the
  // profile without also navigating to the rival page.
  function mapTapProfileLink(username, name, attrs) {
    const url = mapTapProfileUrl(username);
    if (!url) return null;
    const a = Object.assign({
      href: url,
      target: '_blank',
      rel: 'noopener noreferrer',
      title: `View ${name} on MapTap`,
      'aria-label': `View ${name} on MapTap (opens in a new tab)`,
      onclick: (e) => e.stopPropagation(),
    }, attrs || {});
    const content = a.content;
    delete a.content;
    return el('a', a, content);
  }
  // Score <td> for the games/history tables. When the player has a known
  // maptap.gg username the score number links to their profile. maptap.gg
  // has no per-day profile anchor (its router only reads the nickname), so
  // the profile top is the closest target; the date column's day link
  // already covers that day's puzzle.
  function scoreCell(played, total, roundsTitle, username, ownerPossessive) {
    if (!played) {
      return el('td', { style: 'font-weight:600', title: roundsTitle }, '—');
    }
    const url = mapTapProfileUrl(username);
    if (!url) {
      return el('td', { style: 'font-weight:600', title: roundsTitle }, String(total));
    }
    const linkTitle = (roundsTitle ? roundsTitle + ' · ' : '') +
      `Open ${ownerPossessive} maptap.gg profile`;
    return el('td', { style: 'font-weight:600' }, [
      el('a', {
        href: url,
        target: '_blank',
        rel: 'noopener noreferrer',
        class: 'score-profile-link',
        title: linkTitle,
      }, String(total)),
    ]);
  }
  function mapTapDailyDataUrl(iso) {
    const tok = maptapMonthDay(iso);
    return tok ? `${MAPTAP_DAILY_URL_BASE}${tok}.js` : null;
  }

  // todayISO / addDaysISO / localDateISO come from stats.js: today is the
  // user's LOCAL calendar day (MapTap's day rolls over at local midnight too,
  // verified from observed gameHistory keys) and the window arithmetic is
  // timezone-free, so a UTC+ user's window starts today, not yesterday.
  // `localISO` is the same function under the name the heatmap walk uses.
  const localISO = localDateISO;

  // True only for a real calendar date in "YYYY-MM-DD" form: "2026-02-30"
  // parses in JS (it rolls to March 2) but is not a date anyone logged.
  // parseDateISO (stats.js) is the one date validator; this is its boolean.
  const isValidISODate = (iso) => parseDateISO(iso) != null;

  // Games whose rival is still on the list. Every cross-rival aggregate
  // (dashboard summary, history, predictions accuracy) reads through this, so
  // a game left behind by a deleted rival (reachable via per-key sync) counts
  // nowhere; Records already filtered through liveRivalIds().
  function liveGames(games, rivals) {
    const live = new Set(rivals.map(r => r.id));
    return games.filter(g => live.has(g.rivalId));
  }
  function orphanGames(games, rivals) {
    const live = new Set(rivals.map(r => r.id));
    return games.filter(g => !live.has(g.rivalId));
  }
  // Moves the games with the given ids onto `rivalId`. Orphans usually exist
  // because a rival was deleted on one device and re-added (a new id) and
  // synced on another, so the target already owns the same dates: the result
  // goes through the same one-row-per-(rival, day) collapse as every loaded
  // log, or the reassigned days would count twice.
  function reassignGames(games, ids, rivalId) {
    for (const g of games) if (ids.has(g.id)) g.rivalId = rivalId;
    return collapseDuplicateDays(games).games;
  }

  const PREDICT_WINDOW_DAYS = 7;
  // Days before today in the window: 3 back, today 4th, 3 ahead.
  const PREDICT_PAST_DAYS = 3;

  // v3 entries are written only after dailyFileIsFor accepted the file. v2
  // was written for any parsed file, so one is trusted only when it was
  // cached on its own day; anything older is not (it may be another year's).
  const DAILY_CITIES_CACHE_V = 3;
  // Every city must be what parseDailyCitiesText stores: finite lat/lng in range.
  // A damaged entry is no puzzle at all, fresh or expired (it rendered nonsense
  // predictions, or threw on a null city), so it is ignored and re-downloaded.
  const isPuzzleCity = (c) => !!c && Number.isFinite(c.lat) && Number.isFinite(c.lng) &&
    c.lat >= -90 && c.lat <= 90 && c.lng >= -180 && c.lng <= 180;
  function cachedDailyCities(cached, iso) {
    if (!cached || !Array.isArray(cached.cities) || cached.cities.length !== N_LOCS ||
        !cached.cities.every(isPuzzleCity)) return null;
    if (cached.v === DAILY_CITIES_CACHE_V) return cached.cities;
    return cached.v === 2 && localDateISO(cached.cachedAt) === iso ? cached.cities : null;
  }


  // Fetch + cache the day's 5 puzzle coordinates. Cache is keyed by ISO
  // date and holds only a file accepted as that date's puzzle
  // (dailyFileIsFor), so a past day's entry is valid forever. For today /
  // future dates we still re-fetch after 6h in case MapTap revises the file
  // before play. A file not provably for `iso` is neither cached nor used.
  // Resolves to { status, cities }: 'ok' with the cities; 'pending' when the
  // file downloaded and parsed but is not provably `iso`'s (it may be last
  // year's, or this year's without dated ids), so a later check can still
  // accept it; 'error' when the download, the HTTP status or the parse failed.
  // A refresh of an expired entry replaces it only with a newly verified file:
  // when the refresh fails or is not verifiable, the entry (already proof for
  // this exact date) is returned as 'ok' with `stale: true`, so the caller
  // can try the refresh again later.
  async function fetchDailyCities(iso) {
    const url = mapTapDailyDataUrl(iso);
    if (!url) return { status: 'error', cities: null };
    const cacheKey = KEY.DAILY_CITIES_PREFIX + iso;
    let verified = null;
    try {
      const cached = JSON.parse(localStorage.getItem(cacheKey) || 'null');
      verified = cachedDailyCities(cached, iso);
      if (verified) {
        const isPast = iso < todayISO();
        const fresh = isPast || (Date.now() - (cached.cachedAt || 0)) < 6 * 3600 * 1000;
        if (fresh) return { status: 'ok', cities: verified };
      }
    } catch (_) { /* cache corrupted — fall through to fetch */ }
    const unrefreshed = (status) => verified
      ? { status: 'ok', cities: verified, stale: true }
      : { status, cities: null };
    try {
      const fetchedOn = todayISO();
      const res = await fetch(url, { credentials: 'omit', cache: 'no-cache' });
      if (!res.ok) return unrefreshed('error');
      const text = await res.text();
      const cities = parseDailyCitiesText(text);
      if (!cities) return unrefreshed('error');
      if (!dailyFileIsFor(text, iso, fetchedOn)) return unrefreshed('pending');
      try {
        localStorage.setItem(cacheKey, JSON.stringify({ v: DAILY_CITIES_CACHE_V, cities, cachedAt: Date.now() }));
      } catch (_) { /* quota — ignore, prediction still works for this session */ }
      return { status: 'ok', cities };
    } catch (_) {
      return unrefreshed('error');
    }
  }
  // ---------- daily location names (in-memory only, behind played gate) ----------
  // Names are never persisted. They live in this module-level map keyed by
  // ISO date once an eligible user opts to reveal a round; the value is the
  // first N_LOCS names in file order, paired to rounds the same way
  // parseDailyCitiesText pairs lat/lng. Cleared implicitly on reload.
  const dailyNames = new Map();        // iso -> string[N_LOCS]
  const dailyNamesStatus = new Map();  // iso -> 'fetching' | 'ok' | 'error'

  // Match `name: "City, Country"` only when `name` is not preceded by a
  // letter (so keys merely ending in "name", e.g. `cityname:`, can't match),
  // mirroring the letter-boundary guard used for lat/lng.
  const DAILY_NAME_RE = /(?<![A-Za-z])name\s*:\s*"([^"]*)"/g;
  function parseDailyNamesText(src) {
    if (typeof src !== 'string' || !src.length) return null;
    src = dailyCitiesSection(src);
    DAILY_NAME_RE.lastIndex = 0;
    const out = [];
    let m;
    while ((m = DAILY_NAME_RE.exec(src)) !== null) {
      const name = m[1].trim();
      if (name) out.push(name);
      if (out.length >= N_LOCS) break;
    }
    return out.length === N_LOCS ? out : null;
  }

  // Fetch + parse the day's location names into the in-memory map. Resolves
  // to true on success, false on any failure (network, parse, wrong count).
  // Idempotent: a second call while one is in flight or after success is a
  // no-op that resolves immediately.
  async function fetchDailyNames(iso) {
    if (dailyNames.has(iso)) return true;
    if (dailyNamesStatus.get(iso) === 'fetching') return false;
    const url = mapTapDailyDataUrl(iso);
    if (!url) { dailyNamesStatus.set(iso, 'error'); return false; }
    dailyNamesStatus.set(iso, 'fetching');
    try {
      const fetchedOn = todayISO();
      const res = await fetch(url, { credentials: 'omit', cache: 'no-cache' });
      if (!res.ok) { dailyNamesStatus.set(iso, 'error'); return false; }
      const text = await res.text();
      const names = parseDailyNamesText(text);
      if (!names || !dailyFileIsFor(text, iso, fetchedOn)) { dailyNamesStatus.set(iso, 'error'); return false; }
      dailyNames.set(iso, names);
      dailyNamesStatus.set(iso, 'ok');
      return true;
    } catch (_) {
      dailyNamesStatus.set(iso, 'error');
      return false;
    }
  }

  // ---------- analytics ----------
  function gamesFor(rivalId) {
    return state.games
      .filter(g => g.rivalId === rivalId)
      .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  }

  // Composite rivalry score for a rival — blends win rate, volume confidence,
  // recency, and average margin. The math lives in rivalryScoreFromGames
  // (js/stats.js); rival-only days carry no W/L signal and are filtered there.
  // Positive = you are winning the rivalry; negative = they are.
  function rivalryScore(rivalId) {
    return rivalryScoreFromGames(gamesFor(rivalId));
  }

  function lastNDaysGames(games, n) {
    const cutoffISO = addDaysISO(todayISO(), -(n - 1));
    return games.filter(g => g.date >= cutoffISO);
  }

  // Per-location aggregates over a set of games (only those with location data).
  function locationStats(games, locIdx) {
    const withLocs = games.filter(hasLocs);
    if (!withLocs.length) return null;
    let myWins = 0, theirWins = 0, ties = 0;
    let myBest = -Infinity, myWorst = Infinity;
    let theirBest = -Infinity, theirWorst = Infinity;
    let myPerfects = 0, theirPerfects = 0;
    let myZeros = 0, theirZeros = 0;
    let biggestGap = 0;
    const myRaws = [];
    const theirRaws = [];
    for (const g of withLocs) {
      const m = g.myScores[locIdx] || 0;
      const t = g.theirScores[locIdx] || 0;
      myRaws.push(m);
      theirRaws.push(t);
      const r = resultLoc(m, t);
      if (r === 'W') myWins++; else if (r === 'L') theirWins++; else ties++;
      if (m > myBest) myBest = m;
      if (m < myWorst) myWorst = m;
      if (t > theirBest) theirBest = t;
      if (t < theirWorst) theirWorst = t;
      if (m === MAX_RAW) myPerfects++;
      if (t === MAX_RAW) theirPerfects++;
      if (m === 0) myZeros++;
      if (t === 0) theirZeros++;
      const gap = Math.abs(m - t);
      if (gap > biggestGap) biggestGap = gap;
    }
    const total = withLocs.length;
    return {
      total,
      locIdx,
      label: LOC_LABELS[locIdx],
      name: LOC_NAMES[locIdx],
      weight: WEIGHTS[locIdx],
      myAvg: average(myRaws),
      theirAvg: average(theirRaws),
      avgDiff: average(myRaws) - average(theirRaws),
      myWins, theirWins, ties,
      winPct: total ? myWins / total : 0,
      myBest, myWorst,
      theirBest, theirWorst,
      myConsistency: stdDev(myRaws),
      theirConsistency: stdDev(theirRaws),
      myPerfects, theirPerfects,
      myZeros, theirZeros,
      biggestGap,
      // Recent trend slope on my raw scores at this round (last 10 instances)
      trendSlope: linearTrend(myRaws.slice(-10)),
    };
  }

  // "Carry" / "Choke" analysis: for each game, find which location contributed
  // the largest weighted differential (mine − theirs). Aggregate counts of how
  // often each location was the carry (in wins) and the choke (in losses).
  function carryChoke(games) {
    const counts = {
      carryInWins: Array(N_LOCS).fill(0),
      chokeInLosses: Array(N_LOCS).fill(0),
      decisive: Array(N_LOCS).fill(0), // largest |weighted diff| per game, any result
    };
    for (const g of games.filter(hasLocs)) {
      let bestPos = -Infinity, bestPosIdx = -1;
      let bestNeg = Infinity, bestNegIdx = -1;
      let bestAbs = -Infinity, bestAbsIdx = -1;
      for (let i = 0; i < N_LOCS; i++) {
        const wd = ((g.myScores[i] || 0) - (g.theirScores[i] || 0)) * WEIGHTS[i];
        if (wd > bestPos) { bestPos = wd; bestPosIdx = i; }
        if (wd < bestNeg) { bestNeg = wd; bestNegIdx = i; }
        if (Math.abs(wd) > bestAbs) { bestAbs = Math.abs(wd); bestAbsIdx = i; }
      }
      const r = resultOf(g);
      if (r === 'W' && bestPosIdx >= 0) counts.carryInWins[bestPosIdx]++;
      if (r === 'L' && bestNegIdx >= 0) counts.chokeInLosses[bestNegIdx]++;
      if (bestAbsIdx >= 0) counts.decisive[bestAbsIdx]++;
    }
    return counts;
  }

  function rivalSummary(rival) {
    // Stats below all describe H2H performance — running them over rival-only
    // days (no `myScores`/`myScore`) would inject a stream of phantom 0–X
    // losses and trash every avg/streak/best/worst. `allGames` is kept for
    // callers that want to render *every* day this rival appears in.
    const allGames = gamesFor(rival.id);
    const games = allGames.filter(bothPlayed);
    const total = games.length;
    const rivalOnlyGames = allGames.filter(g => theyPlayed(g) && !iPlayed(g));
    let wins = 0, losses = 0, ties = 0;
    let myCum = 0, theirCum = 0;
    let bestMine = -Infinity, worstMine = Infinity;
    let bestTheirs = -Infinity, worstTheirs = Infinity;
    let bestMineGame = null, worstMineGame = null;
    let bestTheirsGame = null, worstTheirsGame = null;
    let biggestWinMargin = 0, biggestLossMargin = 0;
    let biggestWinGame = null, biggestLossGame = null;

    for (const g of games) {
      const r = resultOf(g);
      const myT = getMyTotal(g);
      const theirT = getTheirTotal(g);
      if (r === 'W') wins++;
      else if (r === 'L') losses++;
      else ties++;
      myCum += myT;
      theirCum += theirT;
      if (myT > bestMine)   { bestMine   = myT;   bestMineGame   = g; }
      if (myT < worstMine)  { worstMine  = myT;   worstMineGame  = g; }
      if (theirT > bestTheirs)  { bestTheirs  = theirT; bestTheirsGame  = g; }
      if (theirT < worstTheirs) { worstTheirs = theirT; worstTheirsGame = g; }
      const diff = myT - theirT;
      if (diff > biggestWinMargin) { biggestWinMargin = diff; biggestWinGame = g; }
      if (diff < biggestLossMargin) { biggestLossMargin = diff; biggestLossGame = g; }
    }

    const last7 = lastNDaysGames(games, 7);
    const last30 = lastNDaysGames(games, 30);
    const recent5 = games.slice(-5);

    const s = streaks(games);
    const myTotals = games.map(getMyTotal);
    const theirTotals = games.map(getTheirTotal);

    // Per-location aggregates
    const gamesWithLocs = games.filter(hasLocs);
    const locStats = gamesWithLocs.length
      ? Array.from({ length: N_LOCS }, (_, i) => locationStats(games, i))
      : null;
    const cc = gamesWithLocs.length ? carryChoke(games) : null;

    let strongest = null, weakest = null;
    let bestRoundWinPct = null, worstRoundWinPct = null;
    let mostVolatile = null;
    let mostPerfects = null;
    let myTotalPerfects = 0, theirTotalPerfects = 0;
    if (locStats) {
      strongest = locStats.slice().sort((a, b) => b.myAvg - a.myAvg)[0];
      weakest = locStats.slice().sort((a, b) => a.myAvg - b.myAvg)[0];
      bestRoundWinPct = locStats.slice().sort((a, b) => b.winPct - a.winPct)[0];
      worstRoundWinPct = locStats.slice().sort((a, b) => a.winPct - b.winPct)[0];
      mostVolatile = locStats.slice().sort((a, b) => b.myConsistency - a.myConsistency)[0];
      mostPerfects = locStats.slice().sort((a, b) => b.myPerfects - a.myPerfects)[0];
      myTotalPerfects = locStats.reduce((a, l) => a + l.myPerfects, 0);
      theirTotalPerfects = locStats.reduce((a, l) => a + l.theirPerfects, 0);
    }

    return {
      rival,
      games,
      allGames,
      rivalOnlyGames,
      total,
      wins, losses, ties,
      winPct: total ? wins / total : 0,
      myAvgAll: average(myTotals),
      theirAvgAll: average(theirTotals),
      myAvg7: average(last7.map(getMyTotal)),
      theirAvg7: average(last7.map(getTheirTotal)),
      myAvg30: average(last30.map(getMyTotal)),
      theirAvg30: average(last30.map(getTheirTotal)),
      cumDiff: myCum - theirCum,
      bestMine: total ? bestMine : 0,
      worstMine: total ? worstMine : 0,
      bestTheirs: total ? bestTheirs : 0,
      worstTheirs: total ? worstTheirs : 0,
      bestMineGame: total ? bestMineGame : null,
      worstMineGame: total ? worstMineGame : null,
      bestTheirsGame: total ? bestTheirsGame : null,
      worstTheirsGame: total ? worstTheirsGame : null,
      biggestWinMargin,
      biggestLossMargin: Math.abs(biggestLossMargin),
      biggestWinGame,
      biggestLossGame,
      consistencyMine: stdDev(myTotals),
      consistencyTheirs: stdDev(theirTotals),
      streak: s,
      hot: s.curMine >= 3,
      onColdStreak: s.curTheirs >= 3,
      recent5,
      recentForm: recent5.map(resultOf),
      trendSlope: linearTrend(myTotals.slice(-10)),
      projection: projectNext(myTotals.slice(-10)),
      // Location breakdown
      gamesWithLocsCount: gamesWithLocs.length,
      locStats,
      strongest, weakest,
      bestRoundWinPct, worstRoundWinPct,
      mostVolatile, mostPerfects,
      myTotalPerfects, theirTotalPerfects,
      carryChoke: cc,
    };
  }

  // ---------- DOM helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') node.className = v;
      else if (k === 'style') node.style.cssText = v;
      else if (k === 'html') node.innerHTML = v;
      else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) node.setAttribute(k, v);
    }
    for (const c of [].concat(children)) {
      if (c == null || c === false) continue;
      node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return node;
  }

  // ---------- view switching ----------
  function setView(view) {
    const changed = state.view !== view;
    state.view = view;
    // Reported unconditionally; trackView drops repeats itself, so the
    // `changed` flag below stays purely about rendering.
    track('trackView', view);
    $$('.view-tab').forEach(tab => {
      const active = tab.dataset.view === view;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    $$('.view').forEach(panel => {
      const active = panel.dataset.viewPanel === view;
      panel.classList.toggle('is-active', active);
      panel.hidden = !active;
    });
    // The long intro belongs to the landing view; under every other tab it
    // only repeats what the visitor has already scrolled past.
    const about = document.getElementById('app-about');
    if (about) about.hidden = view !== 'dashboard';

    if (view === 'dashboard') renderDashboard();
    else if (view === 'rival') renderRival();
    else if (view === 'leaderboard') renderLeaderboard();
    else if (view === 'matrix') renderMatrix();
    else if (view === 'records') renderRecords();
    else if (view === 'history') renderHistory();

    syncUrlHash();
    // Reset scroll when the view changes so a deep-scrolled dashboard
    // doesn't leave the rival detail mid-page after a card click.
    // Skip on no-op re-renders so a renderRival mid-scroll stays put.
    if (changed) window.scrollTo(0, 0);
  }

  // ---------- URL routing ----------
  // Shareable URLs use the hash fragment:
  //   #dashboard | #leaderboard | #history
  //   #rival/<id>            (rival detail)
  //   #matrix | #matrix/<subtab>
  // We use replaceState so the URL updates silently without polluting the
  // back/forward history; hashchange handles users pasting or editing the URL.
  const KNOWN_VIEWS = new Set(['dashboard', 'rival', 'leaderboard', 'matrix', 'records', 'history']);

  function viewHash() {
    if (state.view === 'matrix') {
      return state.matrixTab && state.matrixTab !== 'record'
        ? `#matrix/${state.matrixTab}`
        : '#matrix';
    }
    if (state.view === 'rival' && state.selectedRivalId) {
      return `#rival/${state.selectedRivalId}`;
    }
    return `#${state.view}`;
  }

  // Mirror current in-memory view → location.hash. Bail if already in sync
  // so re-renders don't churn the URL bar mid-typing.
  function syncUrlHash() {
    const want = viewHash();
    if (location.hash === want) return;
    try {
      history.replaceState(null, '', want);
    } catch (_) {
      // Older browsers / file:// — fall back to direct hash assignment.
      location.hash = want.slice(1);
    }
  }

  // Drive view state from location.hash. Used at init and on hashchange
  // (browser back/forward or user-edited URL).
  function applyUrlHash() {
    closeAllModals();
    const raw = (location.hash || '').replace(/^#/, '').trim();
    if (!raw) { setView('dashboard'); return; }
    const slash = raw.indexOf('/');
    const view = slash === -1 ? raw : raw.slice(0, slash);
    const arg = slash === -1 ? '' : raw.slice(slash + 1);

    if (view === 'matrix') {
      state.matrixTab = isValidMatrixTab(arg) ? arg : 'record';
      setView('matrix');
      return;
    }
    if (view === 'rival') {
      if (arg && state.rivals.some(r => r.id === arg)) {
        state.selectedRivalId = arg;
        persistSelected();
        setView('rival');
        return;
      }
      // Unknown rival — fall through to dashboard so a stale link isn't fatal.
      setView('dashboard');
      return;
    }
    // Seasons became the automatic Records view; keep old links working.
    if (view === 'seasons') { setView('records'); return; }
    if (KNOWN_VIEWS.has(view)) { setView(view); return; }
    setView('dashboard');
  }

  // ---------- modals ----------
  // One open/close pair for every dialog: remembers the element that had
  // focus, moves focus inside, keeps Tab cycling within the panel, and hands
  // focus back on close. Until 2026-08-22 only the delete/clear confirms
  // restored focus and no dialog trapped it (Tab from the rival modal's Save
  // landed on the page's skip link).
  const modalStack = [];
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  function modalFocusables(modal) {
    return $$(FOCUSABLE, modal).filter(n => !n.hidden && n.getBoundingClientRect().height > 0);
  }

  function openModal(id, initialFocusSel) {
    const modal = document.getElementById(id);
    if (!modal) return;
    if (!modalStack.some(m => m.id === id)) {
      modalStack.push({ id, lastFocus: document.activeElement });
    }
    modal.hidden = false;
    setTimeout(() => {
      const target = (initialFocusSel && modal.querySelector(initialFocusSel)) || modalFocusables(modal)[0];
      if (target) target.focus();
    }, 30);
  }

  function closeModal(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    modal.hidden = true;
    const idx = modalStack.findIndex(m => m.id === id);
    const entry = idx === -1 ? null : modalStack.splice(idx, 1)[0];
    const prev = entry && entry.lastFocus;
    if (prev && document.body.contains(prev) && typeof prev.focus === 'function') {
      setTimeout(() => prev.focus(), 0);
    }
  }

  function topModalId() {
    return modalStack.length ? modalStack[modalStack.length - 1].id : null;
  }

  // Close every open dialog, innermost first. Called when the route changes:
  // a hash navigation (browser Back/Forward, an edited URL, a restored tab)
  // re-renders the page UNDER any open dialog, which would leave e.g. the
  // rival editor showing Bex's name and colour on top of Ari's page - and
  // Save would then write to Bex, the rival the user is no longer looking at.
  // Found 2026-08-23: before dialogs were raised above the site header this
  // was invisible, because a stale dialog did not block the page beneath it.
  function closeAllModals() {
    for (const id of modalStack.map(m => m.id).reverse()) modalCloser(id)();
  }

  // Each dialog's own closer does more than hide it (clears editing state,
  // resets the WhatsApp draft, drops the pending delete), so route away
  // through those rather than through bare closeModal. A function, not a
  // lookup object, so it never depends on declaration order.
  function modalCloser(id) {
    if (id === 'rival-modal') return closeRivalModal;
    if (id === 'delete-rival-modal') return closeDeleteRivalModal;
    if (id === 'delete-game-modal') return closeDeleteGameModal;
    if (id === 'clear-games-modal') return closeClearGamesModal;
    if (id === 'wa-modal') return closeWhatsAppModal;
    return () => closeModal(id);
  }

  // Tab / Shift+Tab stay inside the open dialog.
  function trapModalTab(e) {
    if (e.key !== 'Tab') return;
    const id = topModalId();
    if (!id) return;
    const modal = document.getElementById(id);
    if (!modal || modal.hidden) return;
    const items = modalFocusables(modal);
    if (!items.length) { e.preventDefault(); return; }
    const first = items[0], last = items[items.length - 1];
    const active = document.activeElement;
    if (!modal.contains(active)) { e.preventDefault(); first.focus(); return; }
    if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
  }

  // ---------- rival modal ----------
  function openRivalModal(rivalId) {
    state.editingRivalId = rivalId || null;
    const modal = $('#rival-modal');
    const title = $('#rival-modal-title');
    const nameInput = $('#rival-name');
    const deleteBtn = $('#rival-delete-btn');

    let rival = null;
    if (rivalId) rival = state.rivals.find(r => r.id === rivalId);

    title.textContent = rival ? 'Edit rival' : 'Add rival';
    nameInput.value = rival ? rival.name : '';
    $('#rival-maptap-username').value = rival ? (rival.maptapUsername || '') : '';
    refreshRivalProfileLink();
    state.pickedColor = rival ? rival.color : COLORS[state.rivals.length % COLORS.length];
    state.pickedIcon = rival ? rival.icon : ICONS[state.rivals.length % ICONS.length];
    deleteBtn.hidden = !rival;
    setRivalNameFeedback('', '');

    renderColorSwatches();
    renderIconSwatches();

    refreshRivalNameHint();
    openModal('rival-modal', '#rival-name');
  }

  // Live "View <name> on MapTap" link under the username field. Built from
  // what is typed right now (so a pasted profile URL or "@handle" resolves
  // the same way Save will store it) and hidden whenever that is not a
  // usable username, so the modal never shows a dead link.
  function refreshRivalProfileLink() {
    const host = $('#rival-maptap-profile');
    if (!host) return;
    const typed = $('#rival-maptap-username').value;
    const name = $('#rival-name').value.trim() || 'this rival';
    const link = mapTapProfileLink(typed, name, {
      class: 'rival-maptap-profile-link',
      content: `↗ View ${name} on MapTap`,
    });
    host.replaceChildren(...(link ? [link] : []));
    host.hidden = !link;
  }

  function closeRivalModal() {
    closeModal('rival-modal');
    state.editingRivalId = null;
  }

  // Non-blocking name hints: two rivals with the same name, or a rival named
  // like me, keep their own ids and stay correct, but the UI then shows two
  // identical rows, so say so before the save.
  function rivalNameHint(name, editingId) {
    const n = (name || '').trim().toLowerCase();
    if (!n) return '';
    if (n === (state.me || '').trim().toLowerCase()) return `"${name.trim()}" is also your own name; predictions and the matrix will show two rows called that.`;
    const dup = state.rivals.find(r => r.id !== editingId && r.name.trim().toLowerCase() === n);
    if (dup) return `You already have a rival named "${dup.name}". Saving will keep both.`;
    return '';
  }
  function refreshRivalNameHint() {
    const input = $('#rival-name');
    let hint = $('#rival-name-hint');
    if (!input) return;
    if (!hint) {
      hint = el('span', { id: 'rival-name-hint', class: 'modal-field-hint modal-field-warn', role: 'status', 'aria-live': 'polite' });
      input.insertAdjacentElement('afterend', hint);
    }
    hint.textContent = rivalNameHint(input.value, state.editingRivalId);
    hint.hidden = !hint.textContent;
  }

  // Inline feedback under the name field: an error blocks saving, a hint
  // (a name another rival already has) only warns.
  function setRivalNameFeedback(error, hint) {
    const input = $('#rival-name');
    const errEl = $('#rival-name-error');
    const hintEl = $('#rival-name-hint');
    if (errEl) { errEl.textContent = error || ''; errEl.hidden = !error; }
    if (hintEl) { hintEl.textContent = hint || ''; hintEl.hidden = !hint; }
    if (input) input.setAttribute('aria-invalid', error ? 'true' : 'false');
  }

  // Another rival with the same name, ignoring case and surrounding spaces.
  function rivalNameClash(name, excludeId) {
    const key = String(name || '').trim().toLowerCase();
    if (!key) return null;
    return state.rivals.find(r => r.id !== excludeId && String(r.name || '').trim().toLowerCase() === key) || null;
  }

  function refreshRivalNameHint() {
    const input = $('#rival-name');
    if (!input) return;
    // Delegates to rivalNameHint(), which covers BOTH cases: a duplicate
    // rival name and a name identical to your own. This function is defined
    // after an earlier one of the same name (the 2026-08-23 merge brought
    // together two rounds that each added one), so it is the definition that
    // wins, and the clash-only version it replaced had quietly dropped the
    // "that is also your own name" hint.
    setRivalNameFeedback('', rivalNameHint(input.value, state.editingRivalId));
  }

  function renderColorSwatches() {
    const wrap = $('#color-swatches');
    wrap.innerHTML = '';
    COLORS.forEach(c => {
      const sw = el('button', {
        type: 'button',
        class: 'color-swatch' + (c === state.pickedColor ? ' is-selected' : ''),
        style: `background:${c}`,
        'aria-label': `Color ${c}`,
        onclick: () => { state.pickedColor = c; renderColorSwatches(); },
      });
      wrap.appendChild(sw);
    });
  }

  function renderIconSwatches() {
    const wrap = $('#icon-swatches');
    wrap.innerHTML = '';
    ICONS.forEach(ic => {
      const sw = el('button', {
        type: 'button',
        class: 'icon-swatch' + (ic === state.pickedIcon ? ' is-selected' : ''),
        onclick: () => { state.pickedIcon = ic; renderIconSwatches(); },
      }, ic);
      wrap.appendChild(sw);
    });
  }

  function saveRivalFromModal() {
    const name = $('#rival-name').value.trim();
    if (!name) {
      setRivalNameFeedback('Enter a name for this rival.', '');
      $('#rival-name').focus();
      return;
    }
    const maptapUsername = normalizeMapTapUsername($('#rival-maptap-username').value);
    let saved = null;
    const isNewRival = !state.editingRivalId;
    if (state.editingRivalId) {
      const r = state.rivals.find(x => x.id === state.editingRivalId);
      if (r) {
        r.name = name;
        r.color = state.pickedColor;
        r.icon = state.pickedIcon;
        r.maptapUsername = maptapUsername;
        saved = r;
      }
    } else {
      saved = {
        id: uid(),
        name,
        color: state.pickedColor,
        icon: state.pickedIcon,
        maptapUsername,
        createdAt: Date.now(),
      };
      state.rivals.push(saved);
    }
    persistRivals();
    // Funnel start: pairs with games_logged to show how many added rivals
    // ever get a game logged against them. No params: just that one exists.
    if (isNewRival && saved) track('trackAction', 'rival_added');
    // Network side-effects are fire-and-forget: the rival is already saved
    // locally, and both calls no-op when we are not on the network.
    netFire(publishNetworkDoc());
    if (saved) netFire(tryLinkRival(saved));
    closeRivalModal();
    refreshRivalSelects();
    if (state.view === 'dashboard') renderDashboard();
    else if (state.view === 'rival') renderRival();
    else if (state.view === 'leaderboard') renderLeaderboard();
    else if (state.view === 'matrix') renderMatrix();
  }

  // Styled confirmation (same pattern as delete-game / clear-games), then an
  // Undo toast: the rival and their games are kept in memory for the life of
  // the toast so an accidental delete is one tap from restored.
  function deleteRivalFromModal() {
    if (!state.editingRivalId) return;
    const r = state.rivals.find(x => x.id === state.editingRivalId);
    if (!r) return;
    const gameCount = state.games.filter(g => g.rivalId === r.id).length;
    $('#delete-rival-body').textContent = gameCount
      ? `Delete ${r.name} and all ${countNoun(gameCount, 'game')} logged against them? You can undo this for a few seconds afterwards.`
      : `Delete ${r.name}? You can undo this for a few seconds afterwards.`;
    state.pendingDeleteRivalId = r.id;
    openModal('delete-rival-modal', '#delete-rival-cancel');
  }

  function closeDeleteRivalModal() {
    closeModal('delete-rival-modal');
    state.pendingDeleteRivalId = null;
  }

  function confirmDeleteRival() {
    const id = state.pendingDeleteRivalId;
    closeDeleteRivalModal();
    if (!id) return;
    const r = state.rivals.find(x => x.id === id);
    if (!r) return;
    // Grab the pair doc before the rival leaves state.rivals; tearing the
    // link down is best effort and must never block the local delete.
    const linkedPairKey = networkLinkState().linkedRivalIds.get(r.id) || null;
    state.lastDeletedRival = {
      rival: r,
      games: state.games.filter(g => g.rivalId === r.id),
      index: state.rivals.findIndex(x => x.id === r.id),
    };
    state.rivals = state.rivals.filter(x => x.id !== r.id);
    state.games = state.games.filter(g => g.rivalId !== r.id);
    if (state.selectedRivalId === r.id) {
      state.selectedRivalId = null;
      persistSelected();
    }
    if (Array.isArray(state.matrixSelection) && state.matrixSelection.includes(r.id)) {
      state.matrixSelection = state.matrixSelection.filter(id => id !== r.id);
      persistMatrixSelection();
    }
    persistRivals();
    persistGames();
    if (linkedPairKey) {
      // Drop the stale link from the cache so the chip disappears now rather
      // than at the next refresh.
      state.network.links = state.network.links.filter(l => l.pairKey !== linkedPairKey);
      persistNetwork();
      netFire(deleteLinkDoc(linkedPairKey));
    }
    netFire(publishNetworkDoc());
    closeRivalModal();
    refreshRivalSelects();
    if (state.view === 'rival') setView('dashboard');
    else renderCurrentView();
    const n = state.lastDeletedRival.games.length;
    showToast(`Deleted ${r.name}${n ? ` and ${countNoun(n, 'game')}` : ''}.`, {
      action: { label: 'Undo', onClick: undoDeleteRival },
      duration: 8000,
    });
  }

  function undoDeleteRival() {
    const snap = state.lastDeletedRival;
    if (!snap) return;
    state.lastDeletedRival = null;
    if (state.rivals.some(x => x.id === snap.rival.id)) return;
    const at = Math.min(Math.max(0, snap.index), state.rivals.length);
    state.rivals.splice(at, 0, snap.rival);
    state.games = state.games.concat(snap.games);
    persistRivals();
    persistGames();
    refreshRivalSelects();
    renderCurrentView();
    netFire(publishNetworkDoc());
    netFire(tryLinkRival(snap.rival));
    showToast(`Restored ${snap.rival.name}.`);
  }

  // Re-render whichever view is on screen.
  function renderCurrentView() {
    if (state.view === 'dashboard') renderDashboard();
    else if (state.view === 'rival') renderRival();
    else if (state.view === 'leaderboard') renderLeaderboard();
    else if (state.view === 'matrix') renderMatrix();
    else if (state.view === 'records') renderRecords();
    else if (state.view === 'history') renderHistory();
  }

  // Refresh dependent dropdowns/selectors when the rival list changes.
  function refreshRivalSelects() {
    const opts = state.rivals
      .slice()
      .sort((a, b) => compareNamesCI(a.name, b.name))
      .map(r => `<option value="${r.id}">${escapeHtml(r.name)}</option>`)
      .join('');

    const hf = $('#history-rival-filter');
    if (hf) {
      const prevH = hf.value;
      hf.innerHTML = '<option value="all">All rivals</option>' + opts;
      hf.value = state.rivals.some(r => r.id === prevH) ? prevH : 'all';
    }
  }

  function deleteGame(id) {
    const g = state.games.find(x => x.id === id);
    if (!g) return;
    openDeleteGameModal(g);
  }

  function openDeleteGameModal(g) {
    const body = $('#delete-game-body');

    const myLabel = iPlayed(g) ? String(getMyTotal(g)) : '-';
    const theirLabel = theyPlayed(g) ? String(getTheirTotal(g)) : '-';
    const rival = state.rivals.find(r => r.id === g.rivalId);
    const rivalPart = rival ? ` vs ${rival.name}` : '';
    body.textContent = `${shortDate(g.date)}${rivalPart}: ${myLabel} to ${theirLabel}. This cannot be undone.`;

    state.pendingDeleteGameId = g.id;
    openModal('delete-game-modal', '#delete-game-cancel');
  }

  function closeDeleteGameModal() {
    closeModal('delete-game-modal');
    state.pendingDeleteGameId = null;
  }

  function confirmDeleteGame() {
    const id = state.pendingDeleteGameId;
    closeDeleteGameModal();
    if (!id) return;
    if (!state.games.some(x => x.id === id)) return;
    state.games = state.games.filter(x => x.id !== id);
    persistGames();
    if (state.view === 'dashboard') renderDashboard();
    else if (state.view === 'rival') renderRival();
    else if (state.view === 'leaderboard') renderLeaderboard();
    else if (state.view === 'matrix') renderMatrix();
    else if (state.view === 'records') renderRecords();
    else if (state.view === 'history') renderHistory();
  }

  // ---------- share / result card ----------

  // Build the streak line for the share text. Uses games for the rival
  // *up to and including* the game being shared so the streak reflects
  // the state right after that result, not the current live streak.
  function streakUpTo(game) {
    // Build the streak over H2H games only — rival-only days don't have a
    // winner so they can't extend or break a streak. Use the full list to
    // locate the anchor game (it might be the one being shared) then
    // restrict the prefix to bothPlayed before counting.
    const all = gamesFor(game.rivalId);
    const idx = all.findIndex(g => g.id === game.id);
    if (idx < 0) return null;
    const slice = all.slice(0, idx + 1).filter(bothPlayed);
    const s = streaks(slice);
    if (s.curMine >= 2) return { kind: 'W', len: s.curMine };
    if (s.curTheirs >= 2) return { kind: 'L', len: s.curTheirs };
    return null;
  }

  function buildShareText(g, rival) {
    const myT = getMyTotal(g);
    const theirT = getTheirTotal(g);
    const diff = myT - theirT;
    const meName = state.me || 'Me';
    const rivalName = rival ? rival.name : 'Rival';

    const winnerScore = diff >= 0 ? myT : theirT;
    const loserScore  = diff >= 0 ? theirT : myT;
    const margin = Math.abs(diff);
    const result = diff > 0 ? 'you won' : diff < 0 ? 'they won' : 'tie';

    const winnerSquare = '🟩'; // green
    const loserSquare  = '⬜';       // white
    const tieSquare    = '⬛';       // black (tie)

    let lines = [];
    lines.push(`MapTap Rivals: ${meName} vs ${rivalName}`);
    lines.push(formatDate(g.date, 'long') || g.date);
    lines.push('');

    if (diff > 0) {
      lines.push(`${winnerSquare} ${winnerScore} - ${loserScore} ${loserSquare}  (${result} by ${margin})`);
    } else if (diff < 0) {
      lines.push(`${loserSquare} ${loserScore} - ${winnerScore} ${winnerSquare}  (${result} by ${margin})`);
    } else {
      lines.push(`${tieSquare} ${myT} - ${theirT} ${tieSquare}  (tie)`);
    }

    if (hasLocs(g)) {
      lines.push('Round scores:');
      const myRound    = g.myScores.map((m, i) => resultLoc(m, g.theirScores[i]));
      const theirRound = g.theirScores.map((t, i) => resultLoc(t, g.myScores[i]));
      const toEmoji = r => r === 'W' ? winnerSquare : r === 'L' ? loserSquare : tieSquare;
      lines.push(myRound.map(toEmoji).join('') + '  ' + meName);
      lines.push(theirRound.map(toEmoji).join('') + '  ' + rivalName);
    }

    const sk = streakUpTo(g);
    if (sk) {
      const streakEmoji = sk.kind === 'W' ? '🔥' : '❄️';
      const who = sk.kind === 'W' ? 'win' : 'loss';
      lines.push('');
      lines.push(`${streakEmoji} ${sk.len}-game ${who} streak`);
    }

    lines.push('shevato.com/apps/maptap-rivals');
    return lines.join('\n');
  }

  // Floating, body-level confirmation that doesn't reflow the table the
  // share button lives in. Replaces any prior toast so rapid clicks don't
  // stack up multiple pills.
  function showShareToast(_anchorEl, msg) { showToast(msg); }

  // Body-level toast. `action` ({ label, onClick }) adds a button (used by
  // the rival-delete Undo); the toast then stays longer and is focusable.
  let toastTimer = null;
  function showToast(msg, options) {
    const o = options || {};
    const existing = document.querySelector('.share-toast');
    if (existing) existing.remove();
    clearTimeout(toastTimer);
    const toast = el('div', { class: 'share-toast' + (o.action ? ' has-action' : ''), role: 'status', 'aria-live': 'polite' }, [
      el('span', { class: 'share-toast-text' }, msg),
      o.action ? el('button', {
        type: 'button',
        class: 'share-toast-action',
        onclick: () => { toast.remove(); o.action.onClick(); },
      }, o.action.label) : null,
    ]);
    document.body.appendChild(toast);
    toastTimer = setTimeout(() => { if (toast.parentNode) toast.remove(); }, o.duration || (o.action ? 8000 : 2000));
    return toast;
  }

  async function shareGame(g, rival, btn) {
    const text = buildShareText(g, rival);
    try {
      await navigator.clipboard.writeText(text);
      showShareToast(btn, 'Copied to clipboard');
    } catch (_) {
      showShareToast(btn, 'Copy failed');
    }
  }

  function shareCell(g, rival) {
    // No useful share text for one-sided days — keep the cell as a spacer
    // so the column widths still align.
    if (!bothPlayed(g)) return el('td', { class: 'row-action-cell' }, '');
    return el('td', { class: 'row-action-cell' }, [
      el('button', {
        type: 'button',
        class: 'icon-btn icon-btn-share',
        title: 'Share result',
        'aria-label': 'Share result',
        html: ICON_SHARE,
        onclick: function () { shareGame(g, rival, this); },
      }),
    ]);
  }

  // ---------- weekly / monthly records ----------
  // Records are derived, never authored: periodRecords buckets the game log
  // into ISO weeks (Monday to Sunday) or calendar months. Only head-to-head
  // days carry a result, so rival-only and solo days sit these out exactly
  // the way resultOf treats them everywhere else.

  // The rival ids that still exist. Every view that walks the game log reads
  // it through the rival list, so a game whose rival is gone counts nowhere;
  // records passes this set to periodRecords so it agrees with the rest of
  // the app instead of inventing an "Unknown rival".
  function liveRivalIds() {
    return new Set(state.rivals.map(r => r.id));
  }

  function rivalLabel(rivalId) {
    if (!rivalId) return 'All rivals';
    const r = state.rivals.find(x => x.id === rivalId);
    return r ? r.name : 'Unknown rival';
  }

  function currentPeriodId(unit) {
    return unit === 'month' ? monthId(todayISO()) : isoWeekId(todayISO());
  }

  // One human line per period, year included: "Aug 3 to Aug 9, 2026" or
  // "August 2026". A week straddling New Year carries both years so the jump
  // is obvious ("Dec 28, 2025 to Jan 3, 2026").
  function periodTitle(rec) {
    if (rec.unit === 'month') return formatDate(rec.start, 'month');
    const startYear = rec.start.slice(0, 4);
    const endYear = rec.end.slice(0, 4);
    return startYear === endYear
      ? `${fmtDateShort(rec.start)} to ${fmtDateShort(rec.end)}, ${endYear}`
      : `${fmtDateShort(rec.start)}, ${startYear} to ${fmtDateShort(rec.end)}, ${endYear}`;
  }

  // The ISO week number, read straight off the period id ('2026-W32' -> '#32')
  // rather than recomputed, so the label can never drift from the bucket the
  // card was built from. Monthly ids carry no week, so they get nothing.
  function weekNumber(rec) {
    const m = rec.unit === 'week' && /-W(\d{2})$/.exec(rec.id);
    return m ? Number(m[1]) : null;
  }

  // "3W · 2L", plus the ties only when there were any. Same rule as the
  // running per-rival tally, so a card never carries a column of zeroes.
  function wltText(rec) {
    const base = `${rec.wins}W · ${rec.losses}L`;
    return rec.ties ? `${base} · ${rec.ties}T` : base;
  }

  function winPctText(rec) {
    return rec.decided > 0 ? `${rec.winPct.toFixed(0)}% win` : 'no decided games';
  }

  // Verdict for a period: ahead, behind, or level. Empty when nothing was
  // decided, so a week of pure ties stays neutral.
  function recordTone(rec) {
    if (!rec || !rec.decided) return '';
    if (rec.wins > rec.losses) return 'good';
    if (rec.wins < rec.losses) return 'bad';
    return 'even';
  }

  // Green above 50%, red below, neutral at exactly 50 or with nothing
  // decided. `wins > losses` is the same statement as `winPct > 50`, so the
  // percentage and the card's verdict edge can never disagree.
  function pctToneClass(rec) {
    const tone = recordTone(rec);
    return tone === 'good' ? ' is-good' : tone === 'bad' ? ' is-bad' : '';
  }

  // Running record against one rival, as it stood at the end of this period.
  function periodTallyTitle(rec, name, tally) {
    const unit = rec.unit === 'month' ? 'month' : 'week';
    const won = `${tally.won} ${unit}${tally.won === 1 ? '' : 's'}`;
    return `${name}: ${won} won, ${tally.lost} lost` +
      (tally.tied ? `, ${tally.tied} tied` : '') +
      `, counting every ${unit} you played them up to and including this one`;
  }

  function makeRecordCard(rec, isCurrent, running) {
    const tone = recordTone(rec);
    const week = weekNumber(rec);
    const card = el('article', {
      class: 'record-card' + (tone ? ' record-card-' + tone : '') +
             (isCurrent ? ' is-current' : ''),
    });

    card.appendChild(el('div', { class: 'record-card-head' }, [
      el('div', { class: 'record-card-title' }, [
        el('span', { class: 'record-card-name' }, periodTitle(rec)),
        week
          ? el('span', {
              class: 'record-week-num',
              title: `ISO week ${week} of ${rec.id.slice(0, 4)}`,
            }, `#${week}`)
          : null,
        isCurrent
          ? el('span', { class: 'record-current-pill' },
              rec.unit === 'month' ? 'This month' : 'This week')
          : null,
      ]),
      el('div', { class: 'record-card-head-right' }, [
        el('span', { class: 'record-card-wlt' }, wltText(rec)),
        el('span', { class: 'record-card-stats' }, [
          el('span', { class: 'record-stat-num' }, String(rec.games)),
          el('span', { class: 'record-stat-label' }, ' game' + (rec.games === 1 ? '' : 's')),
          el('span', { class: 'record-stat-sep' }, '·'),
          el('span', { class: 'record-stat-pct' + pctToneClass(rec) }, winPctText(rec)),
        ]),
      ]),
    ]));

    // Per-rival split. Best win % first by default so the period's strongest
    // and weakest matchups read straight off the card; the toolbar control
    // switches every card to plain ABC, which also breaks win-% ties.
    const byName = (a, b) => compareNamesCI(rivalLabel(a.rivalId), rivalLabel(b.rivalId));
    const order = state.recordsSort === 'name'
      ? byName
      : (a, b) => compareWinPctDesc(a, b) || byName(a, b);
    const rivals = el('ul', { class: 'record-rivals' });
    rec.byRival
      .slice()
      .sort(order)
      .forEach(r => {
        const name = rivalLabel(r.rivalId);
        const tally = running ? running[r.rivalId] : null;
        rivals.appendChild(el('li', { class: 'record-rival' }, [
          el('span', { class: 'record-rival-name' }, [
            el('span', { class: 'record-rival-label' }, name),
            tally
              ? el('span', {
                  class: 'record-rival-run',
                  title: periodTallyTitle(rec, name, tally),
                }, `(${periodTallyText(tally)})`)
              : null,
          ]),
          el('span', { class: 'record-rival-wlt' }, wltText(r)),
          el('span', { class: 'record-rival-pct' + pctToneClass(r) },
            r.decided > 0 ? `${r.winPct.toFixed(0)}%` : '-'),
        ]));
      });
    card.appendChild(rivals);

    return card;
  }

  // Six period cards a page. Switching bucket or rival order rewrites what
  // every card says, so both send the reader back to the newest page.
  const RECORDS_PAGE_SIZE = 6;

  function setRecordsUnit(unit) {
    if (state.recordsUnit === unit) return;
    state.recordsUnit = unit;
    state.recordsPage = 1;
    renderRecords();
  }

  function setRecordsSort(sort) {
    if (state.recordsSort === sort) return;
    state.recordsSort = sort;
    state.recordsPage = 1;
    renderRecords();
  }

  function renderRecords() {
    const body = $('#records-body');
    if (!body) return;
    body.innerHTML = '';

    const unit = state.recordsUnit;
    $$('.records-toggle-btn').forEach(btn => {
      const active = btn.dataset.recordsUnit === unit;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    const sortSelect = $('#records-sort-select');
    if (sortSelect) sortSelect.value = state.recordsSort;

    const records = periodRecords(state.games, unit, liveRivalIds());
    if (!records.length) {
      body.appendChild(el('div', { class: 'empty-state records-empty' }, [
        el('p', {}, `No head-to-head games yet. Log a day against a rival and your ${unit === 'month' ? 'monthly' : 'weekly'} record shows up here on its own.`),
      ]));
      renderRecordsPagination(1);
      return;
    }

    const totalPages = Math.max(1, Math.ceil(records.length / RECORDS_PAGE_SIZE));
    if (state.recordsPage > totalPages) state.recordsPage = totalPages;
    if (state.recordsPage < 1) state.recordsPage = 1;
    const startIdx = (state.recordsPage - 1) * RECORDS_PAGE_SIZE;

    // Every card needs the running per-rival tally as it stood at the end of
    // its own period, so the replay runs over the full history once, not per
    // visible page.
    const running = runningRivalPeriodRecords(records);
    const currentId = currentPeriodId(unit);
    records
      .slice(startIdx, startIdx + RECORDS_PAGE_SIZE)
      .forEach(rec => body.appendChild(
        makeRecordCard(rec, rec.id === currentId, running[rec.id])));

    renderRecordsPagination(totalPages);
  }

  // Prev / Next plus "Page X of Y", built from the same .pagination shell and
  // colour-pinned .page-btn styling the history footer uses. One page of
  // periods needs no controls at all, so the whole nav goes away.
  function renderRecordsPagination(totalPages) {
    const nav = $('#records-pagination');
    if (!nav) return;
    if (totalPages <= 1) { nav.hidden = true; return; }
    nav.hidden = false;
    $('#records-pagination-meta').textContent = `Page ${state.recordsPage} of ${totalPages}`;

    const pager = $('#records-pager');
    pager.innerHTML = '';
    pager.hidden = false;
    const go = (n) => { state.recordsPage = n; renderRecords(); };
    pager.appendChild(pageButton('Prev', state.recordsPage - 1, state.recordsPage <= 1, go));
    pager.appendChild(pageButton('Next', state.recordsPage + 1, state.recordsPage >= totalPages, go));
  }

  // Dashboard current-form banner: this week's and this month's overall record,
  // and a way into the full Records view.
  function makeBannerLine(label, rec) {
    const tone = recordTone(rec);
    return el('span', { class: 'record-dash-banner-line' }, [
      el('span', { class: 'record-dash-banner-period' }, label),
      el('span', { class: 'record-dash-banner-figures' }, [
        rec
          ? el('span', { class: 'record-dash-banner-wlt' + (tone ? ' is-' + tone : '') },
              wltText(rec))
          : el('span', { class: 'record-dash-banner-empty' }, 'No games yet'),
        rec && rec.decided > 0
          ? el('span', { class: 'record-dash-banner-pct' + pctToneClass(rec) },
              `${rec.winPct.toFixed(0)}%`)
          : null,
      ]),
    ]);
  }

  function renderRecordBanner() {
    const wrap = $('#dash-record-banner');
    if (!wrap) return;
    wrap.innerHTML = '';

    const live = liveRivalIds();
    const weeks = periodRecords(state.games, 'week', live);
    if (!weeks.length) { wrap.hidden = true; return; }

    const today = todayISO();
    const week = weeks.find(w => w.id === isoWeekId(today));
    const month = periodRecords(state.games, 'month', live).find(m => m.id === monthId(today));

    wrap.hidden = false;
    wrap.appendChild(el('button', {
      type: 'button',
      class: 'record-dash-banner',
      'aria-label': 'Open the Records view',
      onclick: () => setView('records'),
    }, [
      el('span', { class: 'record-dash-banner-left' }, [
        el('span', { class: 'record-dash-banner-label' }, 'Current form'),
        el('span', { class: 'record-dash-banner-lines' }, [
          makeBannerLine('This week', week),
          makeBannerLine('This month', month),
        ]),
      ]),
      el('span', { class: 'record-dash-banner-cta' }, [
        el('span', { class: 'record-dash-banner-cta-text' }, 'All records'),
        el('span', { class: 'record-dash-banner-arrow', 'aria-hidden': 'true' }, '→'),
      ]),
    ]));
  }

  // ---------- dashboard view ----------
  function renderDashboard() {
    renderProfileCard();
    renderNetworkNotices();
    renderNetworkCard();
    renderPasteSection();
    renderRecordBanner();
    renderDashSummary();
    renderTodaysPredictions();
    renderRivalGrid();
    $('#dash-empty').hidden = state.rivals.length > 0;
  }

  // ---------- predictions card (rolling 7-day window) ----------
  // Three days back, today, three days ahead. Anchor the window at today
  // and keep the existing entries' selected state intact across re-renders.
  // Each entry is fetched once ('idle' -> 'fetching' -> 'ok' | 'pending' |
  // 'error'). A 'pending' or 'error' day is checked again on any render at
  // least PREDICT_RECHECK_MS after its last check (selecting a tab renders),
  // keeping its status while the recheck is in flight, so a file MapTap
  // rewrites with dated ids during the day is picked up without waiting for
  // midnight. 5 minutes is the file's own `max-age=300`. An 'ok' day served
  // from an expired cache because its refresh failed (`stale`) is refreshed
  // on the same schedule until a refresh verifies a file.
  const PREDICT_RECHECK_MS = 5 * 60 * 1000;
  function ensureSevenDayWindowLoaded() {
    const today = todayISO();
    if (state.predictWindowAnchorISO !== today) {
      state.predictWindowAnchorISO = today;
      state.predictWindow = Array.from({ length: PREDICT_WINDOW_DAYS }, (_, i) => ({
        iso: addDaysISO(today, i - PREDICT_PAST_DAYS),
        cities: null,
        status: 'idle',
      }));
      // Keep the user's selection when possible; otherwise jump to today.
      if (!state.predictSelectedISO ||
          !state.predictWindow.some(w => w.iso === state.predictSelectedISO)) {
        state.predictSelectedISO = today;
      }
    }
    const now = Date.now();
    for (const entry of state.predictWindow) {
      // A past day showing the puzzle stored on its synced games never reads the file.
      // A `stale` day shows its verified cached puzzle while its refresh keeps failing.
      const recheck = (entry.status === 'pending' || entry.status === 'error' || entry.stale) &&
        !entry.inFlight && now - (entry.checkedAt || 0) >= PREDICT_RECHECK_MS &&
        !(entry.iso < today && allCitiesLocated(storedPuzzleCities(entry.iso)));
      if (entry.status !== 'idle' && !recheck) continue;
      if (entry.status === 'idle') entry.status = 'fetching';
      entry.inFlight = true;
      const settle = (result) => {
        if (state.predictWindowAnchorISO !== today) return; // stale window
        entry.inFlight = false;
        entry.checkedAt = Date.now();
        entry.status = result.status;
        entry.cities = result.status === 'ok' ? result.cities : null;
        entry.stale = !!result.stale;
        if (state.view === 'dashboard') renderTodaysPredictions();
      };
      fetchDailyCities(entry.iso).then(settle, () => settle({ status: 'error', cities: null }));
    }
  }

  // A selected day that is pending or failed is checked again on its own once
  // PREDICT_RECHECK_MS has passed, so its predictions appear without a click.
  let predictRecheckTimer = null;
  function schedulePredictRecheck(entry) {
    clearTimeout(predictRecheckTimer);
    predictRecheckTimer = null;
    // An in-flight recheck re-renders when it settles, which schedules again.
    if (!entry || entry.inFlight || (entry.status !== 'pending' && entry.status !== 'error')) return;
    const wait = Math.max(0, (entry.checkedAt || 0) + PREDICT_RECHECK_MS - Date.now());
    predictRecheckTimer = setTimeout(() => {
      predictRecheckTimer = null;
      if (state.view === 'dashboard' && state.predictSelectedISO === entry.iso) renderTodaysPredictions();
    }, wait + 50);
  }

  // A past day's puzzle as recorded on the synced games for that day: the
  // same source, first, that the Spot-on accuracy uses (citiesForPastDay), so
  // a past tab and the accuracy badge predict that day from the same cities.
  function storedPuzzleCities(iso) {
    const g = liveGames(state.games, state.rivals).find(x =>
      x && x.date === iso && Array.isArray(x.cities) && x.cities.length === N_LOCS);
    return g ? g.cities : null;
  }

  // Look up actuals for a given day. For "you" the source is any of that
  // day's paired games (myScores is duplicated across rivals by design,
  // so the first match is fine). For a rival it's the matching game's
  // theirScores. Returns nulls when the game wasn't logged.
  function actualScoresForDay(iso) {
    const live = liveRivalIds();
    const mineGame = state.games.find(g => g && g.date === iso && Array.isArray(g.myScores) && live.has(g.rivalId));
    return {
      mineScores:  mineGame ? mineGame.myScores  : null,
      mineTotal:   mineGame ? getMyTotal(mineGame) : null,
    };
  }
  function actualScoresForRivalDay(rivalId, iso) {
    const g = state.games.find(x => x.rivalId === rivalId && x.date === iso);
    if (!g) return { scores: null, total: null };
    return {
      scores: Array.isArray(g.theirScores) ? g.theirScores : null,
      total:  Array.isArray(g.theirScores) ? getTheirTotal(g) : null,
    };
  }

  // ---------- predicted-position accuracy ----------
  // How often the predictor put a player in the position they actually
  // finished in, as "hits / eligible days". Back-testing re-runs the
  // predictor for each past day with asOfISO set to that day, so a day's
  // prediction only ever sees rounds older than itself.
  //
  // A day is eligible for a player when its 5 puzzle cities are known, the
  // player has enough pre-cutoff history to be predicted, and the player
  // actually played. Paste-imported days carry no cities and are eligible
  // for nobody, which is why a player can have a prediction today and still
  // show no badge.
  //
  // The whole pass is O(days x players x history) haversine work, so it is
  // memoized twice: per (player, date) inside a pass, and per game-log
  // fingerprint across renders. The day cap keeps the cost linear as the
  // history grows instead of quadratic.
  const POSITION_HIT_MAX_DAYS = 180;
  const MY_PLAYER_KEY = '@me';
  const positionHitCache = { signature: null, records: null, preds: new Map() };

  // Fingerprint of everything the back-test reads. MapTap syncs backfill
  // existing games in place, so counting the score arrays matters as much
  // as the game count; todayISO keeps the window honest past midnight.
  function predictionHistorySignature() {
    let games = 0, withCities = 0, withMine = 0, withTheirs = 0, latest = '';
    for (const g of state.games) {
      games++;
      if (Array.isArray(g.cities)) withCities++;
      if (Array.isArray(g.myScores)) withMine++;
      if (Array.isArray(g.theirScores)) withTheirs++;
      if (g.date > latest) latest = g.date;
    }
    return [games, withCities, withMine, withTheirs, latest,
            state.rivals.map(r => r.id).join(','), todayISO()].join('|');
  }

  // A past day's 5 puzzle cities: synced games carry them inline, and the
  // daily-cities cache covers days whose games were logged without them.
  // Only located cities can be predicted from, so a day whose stored cities
  // lack coordinates falls through to the verified cached file.
  function citiesForPastDay(iso, fromGames) {
    const inline = fromGames.get(iso);
    if (inline && allCitiesLocated(inline)) return inline;
    try {
      const cached = JSON.parse(localStorage.getItem(KEY.DAILY_CITIES_PREFIX + iso) || 'null');
      const cities = cachedDailyCities(cached, iso);
      if (cities) return cities;
    } catch (_) { /* corrupted cache entry: treat the day as unknown */ }
    return null;
  }

  function memoPredictedTotal(playerKey, iso, rounds, cities) {
    const cacheKey = playerKey + '|' + iso;
    if (positionHitCache.preds.has(cacheKey)) return positionHitCache.preds.get(cacheKey);
    const pred = predictRoundsForPlayer(rounds, cities, iso);
    const total = pred ? predTotalFromScores(pred.scores) : null;
    positionHitCache.preds.set(cacheKey, total);
    return total;
  }

  function computePositionHitRecords() {
    const today = todayISO();
    const citiesByDate = new Map();
    const dates = new Set();
    for (const g of liveGames(state.games, state.rivals)) {
      if (!g.date || g.date >= today) continue;
      dates.add(g.date);
      if (!citiesByDate.has(g.date) &&
          Array.isArray(g.cities) && g.cities.length === N_LOCS) {
        citiesByDate.set(g.date, g.cities);
      }
    }

    const players = [{
      key: MY_PLAYER_KEY,
      name: state.me || 'You',
      rounds: myProfileRounds(),
      actualTotal: iso => actualScoresForDay(iso).mineTotal,
    }];
    state.rivals.forEach(r => players.push({
      key: r.id,
      name: r.name,
      rounds: rivalRounds(r.id),
      actualTotal: iso => actualScoresForRivalDay(r.id, iso).total,
    }));

    const days = [];
    for (const iso of Array.from(dates).sort().slice(-POSITION_HIT_MAX_DAYS)) {
      const cities = citiesForPastDay(iso, citiesByDate);
      if (!cities) continue;
      const entries = [];
      for (const player of players) {
        const predictedTotal = memoPredictedTotal(player.key, iso, player.rounds, cities);
        if (predictedTotal == null) continue;
        entries.push({
          key: player.key,
          name: player.name,
          predictedTotal,
          actualTotal: player.actualTotal(iso),
        });
      }
      if (entries.length) days.push(entries);
    }
    return accumulateRankAccuracy(days);
  }

  // Save today's-window predictions for every day that cannot have started
  // anywhere yet (isPreGameInstant), once per day per device. A day's puzzle
  // must be verified for that date (status 'ok' from fetchDailyCities) and
  // fully located. The first capture of a date stays its canonical snapshot
  // (canonicalSnapshots); nothing here edits or removes an entry, and
  // entries this code cannot read are left in storage untouched.
  // Every player the app predicts, the user first, with the rounds the card
  // reads: the input to both capture paths.
  function predictionPlayers() {
    return [{ key: MY_PLAYER_KEY, rounds: myProfileRounds() }]
      .concat(state.rivals.map(r => ({ key: r.id, rounds: rivalRounds(r.id) })));
  }

  function capturePreGameSnapshots() {
    const now = Date.now();
    const due = (state.predictWindow || []).filter(e =>
      e.status === 'ok' && allCitiesLocated(e.cities) && isPreGameInstant(e.iso, now));
    if (!due.length) return;
    const raw = load(KEY.SNAPSHOTS, null);
    const stored = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const have = new Set(Object.values(sanitizeSnapshots(stored)).map(snap => snap.date));
    const players = predictionPlayers();
    let changed = false;
    for (const entry of due) {
      if (have.has(entry.iso)) continue;
      let through = null;
      for (const p of players) for (const r of p.rounds) {
        if (r.date < entry.iso && (!through || r.date > through)) through = r.date;
      }
      const snap = buildPredictionSnapshot({
        date: entry.iso,
        takenAtMs: now,
        model: PREDICTION_MODEL_VERSION,
        // The device only ever captures a puzzle verified for its date, from
        // the very log the card reads, so it is complete by construction.
        source: 'device',
        puzzleDated: true,
        through,
        cities: entry.cities,
        roster: players.length,
        unread: [],
        historyAt: null,
        players: players.map(p => {
          const pred = predictRoundsForPlayer(p.rounds, entry.cities, entry.iso);
          return { key: p.key, scores: pred ? pred.scores : null };
        }),
      });
      if (!snap) continue;
      stored[snapshotId(snap)] = snap;
      have.add(entry.iso);
      changed = true;
    }
    if (changed) save(KEY.SNAPSHOTS, stored);
  }

  // Scheduled snapshots (netlify/functions/lib/maptap-snapshots.mjs) are taken
  // on the server whether or not the app is open, for accounts the site has
  // enabled. Once per page load, for a signed-in account: read what the
  // server holds and add it to the synced snapshot map (never replacing an
  // entry); then, unless the account turned capture off, register what the
  // server needs to predict exactly as the card does: every player by id
  // (with a MapTap username where there is one, so newer days can be read
  // from MapTap) and the round history the card reads (encodeRoundsHistory),
  // sent only when it changed since this device last sent it. An account that
  // is not enabled gets a 403 on the read and nothing else is sent. A tab never
  // registers an account that is being deleted (the sync layer's latch).
  const SNAPSHOT_ENDPOINT = '/.netlify/functions/maptap-snapshots';
  let scheduledSnapshotsStarted = false;
  const deletionLatched = (u) => typeof window.__shevatoAccountDeletionLatched === 'function' &&
    !!window.__shevatoAccountDeletionLatched(u.uid);
  function scheduledRegistration() {
    const players = predictionPlayers();
    const rounds = {};
    for (const p of players) rounds[p.key] = p.rounds;
    return {
      me: state.myMapTap || null,
      rivals: state.rivals.map(r => ({ id: r.id, username: r.maptapUsername || null })),
      history: encodeRoundsHistory(rounds),
    };
  }
  async function putRegistration(u, auth, optIn) {
    if (deletionLatched(u)) return null;
    const body = scheduledRegistration();
    const sig = fnv1a(u.uid + '|' + JSON.stringify(body));
    if (!optIn && localStorage.getItem(KEY.SNAPSHOT_ROSTER_SENT) === sig) return 'unchanged';
    const put = await fetch(SNAPSHOT_ENDPOINT, {
      method: 'PUT', headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify(optIn ? { ...body, optIn: true } : body),
    });
    if (put.ok) localStorage.setItem(KEY.SNAPSHOT_ROSTER_SENT, sig);
    return put.ok ? 'sent' : put.status;
  }
  async function syncScheduledSnapshots() {
    if (scheduledSnapshotsStarted) return null;
    const u = authUser();
    if (!isRegisteredUser(u) || typeof u.getIdToken !== 'function' || deletionLatched(u)) return null;
    scheduledSnapshotsStarted = true;
    try {
      const auth = { Authorization: 'Bearer ' + await u.getIdToken() };
      const res = await fetch(SNAPSHOT_ENDPOINT, { headers: auth, cache: 'no-store' });
      if (!res.ok) return { status: res.status };
      const body = await res.json();
      const merge = mergeSnapshotMaps(load(KEY.SNAPSHOTS, null), body && body.snapshots);
      if (merge.added) save(KEY.SNAPSHOTS, merge.merged);
      state.scheduledCapture = { optedOut: !!body.optedOut, lastRun: body.lastRun || null };
      const registered = body.optedOut ? null : await putRegistration(u, auth, false);
      if (state.view === 'dashboard') renderProfileCard();
      return { status: res.status, added: merge.added, registered };
    } catch (_) {
      return null;  // offline or the function is down: the next page load retries
    }
  }

  // The account's on/off switch for scheduled capture (the profile card).
  // Off deletes everything the function holds for the account and leaves an
  // opt-out marker that refuses any device's roster until it is turned on
  // here again; on re-registers immediately.
  async function setScheduledCapture(on) {
    const u = authUser();
    if (!isRegisteredUser(u) || typeof u.getIdToken !== 'function' || deletionLatched(u)) return false;
    try {
      const auth = { Authorization: 'Bearer ' + await u.getIdToken() };
      if (!on) {
        const res = await fetch(SNAPSHOT_ENDPOINT, { method: 'DELETE', headers: auth, cache: 'no-store' });
        if (!res.ok) return false;
        localStorage.removeItem(KEY.SNAPSHOT_ROSTER_SENT);
        state.scheduledCapture = { optedOut: true, lastRun: null };
      } else {
        if ((await putRegistration(u, auth, true)) !== 'sent') return false;
        state.scheduledCapture = { optedOut: false, lastRun: null };
      }
      if (state.view === 'dashboard') renderProfileCard();
      return true;
    } catch (_) {
      return false;
    }
  }

  function positionHitRecords() {
    const signature = predictionHistorySignature();
    if (positionHitCache.signature !== signature) {
      positionHitCache.signature = signature;
      positionHitCache.preds.clear();
      positionHitCache.records = computePositionHitRecords();
    }
    return positionHitCache.records;
  }

  // Compact accuracy badges for a prediction row: Spot-on (exact place) and
  // Order (head-to-head order), both over the same back-tested days. A player
  // with no eligible day gets no badge at all rather than a meaningless "0%".
  // The chips show the rates because those compare across players with
  // different amounts of history; the raw counts, the random-order baseline
  // for the same days and the tie rule live in the tooltips.
  // A predicted tie earns a share of a hit (or of a pair), so counts can be
  // fractional: shown to one decimal only when they are.
  const fmtCount = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(1));
  function makeHitBadge(record) {
    if (!record || !record.eligible) return null;
    const pct = Math.round((record.hits / record.eligible) * 100);
    const chance = Math.round((record.chance / record.eligible) * 100);
    const title = `Finished in the predicted place on ${fmtCount(record.hits)} of ` +
      `${countNoun(record.eligible, 'past day')} with a prediction (${pct}%). ` +
      `A random order would get about ${chance}% on the same days. ` +
      'Tied places count as shared, predicted or actual.';
    const hot = record.hits * 2 >= record.eligible;
    return el('span', {
      class: 'pred-hit-badge' + (hot ? ' is-hot' : ''),
      title,
      'aria-label': title,
    }, [
      el('span', { class: 'pred-hit-label' }, 'Spot-on'),
      el('span', { class: 'pred-hit-num' }, `${pct}%`),
    ]);
  }
  function makeOrderBadge(record) {
    if (!record || !record.pairs) return null;
    const pct = Math.round((record.pairsRight / record.pairs) * 100);
    const title = `Predicted order right in ${fmtCount(record.pairsRight)} of ` +
      `${countNoun(record.pairs, 'head-to-head')} on the same days (${pct}%). ` +
      'A coin flip gets 50%. Tied finishes are left out; a pair predicted level counts half.';
    return el('span', { class: 'pred-hit-badge', title, 'aria-label': title }, [
      el('span', { class: 'pred-hit-label' }, 'Order'),
      el('span', { class: 'pred-hit-num' }, `${pct}%`),
    ]);
  }

  // ---------- average finishing position ----------
  // Where a player usually lands on a day, by actual daily total, across every
  // past day at least two tracked players logged a score. Solo days award no
  // position, and this needs nothing but totals, so paste-imported days count
  // exactly like synced ones (unlike the Spot-on record above, which needs the
  // day's cities). Cheap enough to recompute per game-log fingerprint.
  const finishPositionCache = { signature: null, records: null };

  function computeFinishPositionRecords() {
    const today = todayISO();
    const byDate = new Map();
    for (const g of liveGames(state.games, state.rivals)) {
      if (!g.date || g.date >= today) continue;
      let day = byDate.get(g.date);
      if (!day) { day = new Map(); byDate.set(g.date, day); }
      // Your own scores repeat across every rival you played that day, so the
      // first game carrying them settles your total for the day.
      if (iPlayed(g) && !day.has(MY_PLAYER_KEY)) day.set(MY_PLAYER_KEY, getMyTotal(g));
      if (theyPlayed(g)) day.set(g.rivalId, getTheirTotal(g));
    }

    const days = [];
    const dayISOs = [];
    byDate.forEach((day, iso) => {
      const entries = [];
      day.forEach((total, key) => entries.push({ key, total }));
      days.push(entries);
      dayISOs.push(iso);
    });
    return accumulateFinishPositions(days, dayISOs);
  }

  function finishPositionRecords() {
    const signature = predictionHistorySignature();
    if (finishPositionCache.signature !== signature) {
      finishPositionCache.signature = signature;
      finishPositionCache.records = computeFinishPositionRecords();
    }
    return finishPositionCache.records;
  }

  // Share of the field a player beats on an average day, beside their name.
  // Plain text with a tooltip, never a control. A percentage rather than the
  // raw position because a position is only readable next to the field size
  // it came from; the raw average finish stays in the tooltip. A player with
  // no qualifying day gets nothing. `color` ranks the number against the other
  // rows on screen (green highest, red lowest) and is null when there is
  // nothing to rank it against.
  function makeAvgPosition(record, color) {
    if (!record || !record.days) return null;
    const pct = Math.round(record.share * 100);
    const title = `Beats ${pct}% of the field on an average day. ` +
      `Average finish ${record.avg.toFixed(1)} across ${record.days} ` +
      `day${record.days === 1 ? '' : 's'}.`;
    return el('span', { class: 'pred-avg-pos', title, 'aria-label': title }, [
      el('span', { class: 'pred-avg-label' }, 'avg'),
      el('span', {
        class: 'pred-avg-num',
        style: color ? `color:${color};` : null,
      }, `${pct}%`),
    ]);
  }

  // SVG icon helpers — tiny stroke glyphs used as score-cell adornments
  // and as the prediction → actual chevron. Each returns a fresh node so
  // they're safe to call once per row/chip.
  function svgIcon(pathD, opts) {
    const o = opts || {};
    const wrap = el('span', { class: 'pred-ic' + (o.cls ? ' ' + o.cls : ''), 'aria-hidden': 'true' });
    wrap.innerHTML =
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" ' +
      'stroke-width="' + (o.sw || 1.6) + '" stroke-linecap="round" stroke-linejoin="round">' +
      pathD + '</svg>';
    return wrap;
  }
  const ICON_TARGET = '<circle cx="8" cy="8" r="6"/><circle cx="8" cy="8" r="3"/><circle cx="8" cy="8" r="0.6" fill="currentColor"/>';
  const ICON_CHECK  = '<path d="M3.5 8.5l3 3 6-6"/>';
  const ICON_UP     = '<path d="M8 13V4"/><path d="M4 8l4-4 4 4"/>';
  const ICON_DOWN   = '<path d="M8 3v9"/><path d="M4 8l4 4 4-4"/>';
  const ICON_DASH   = '<path d="M4 8h8"/>';
  const ICON_CHEV   = '<path d="M4 4l4 4-4 4"/>';

  function makeDeltaBadge(delta) {
    if (delta == null) {
      return el('span', { class: 'pred-delta-badge is-na' }, '—');
    }
    const sign = delta > 0 ? 'is-pos' : delta < 0 ? 'is-neg' : 'is-zero';
    const ic = delta > 0 ? ICON_UP : delta < 0 ? ICON_DOWN : ICON_DASH;
    return el('span', { class: 'pred-delta-badge ' + sign }, [
      svgIcon(ic, { sw: 2 }),
      el('span', { class: 'pred-delta-num' }, (delta > 0 ? '+' : '') + delta),
    ]);
  }

  // One round chip: shows weighted slot, predicted (and actual when known),
  // and a top accent line keyed to Δ. `predicted` may be null when the
  // predictor lacked enough history but we have a synced actual — in that
  // case we render an actual-only chip so the rival's round score is still
  // visible on the dashboard.
  // `rank` is this player's leaderboard standing after the round
  // ({ rank, field, move } from roundRanksForDay), or null when the round
  // cannot be ranked; it renders as a small pill under the scores.
  function makeRoundChip(slot, predicted, actual, rank) {
    const hasPred = predicted != null && Number.isFinite(predicted);
    const hasActual = actual != null && Number.isFinite(actual);
    const predRound = hasPred ? Math.round(predicted) : null;
    const actualRound = hasActual ? Math.round(actual) : null;
    const delta = (hasPred && hasActual) ? actualRound - predRound : null;
    const cls = ['prc'];
    if (delta != null) cls.push(delta > 0 ? 'prc-pos' : delta < 0 ? 'prc-neg' : 'prc-zero');
    if (!hasPred && hasActual) cls.push('prc-actual-only');
    const w = WEIGHTS[slot];
    let title =
      hasPred && hasActual ? `Round ${slot + 1} (×${w}): predicted ${predRound}, actual ${actualRound}` :
      hasPred              ? `Round ${slot + 1} (×${w}): predicted ${predRound}` :
      hasActual            ? `Round ${slot + 1} (×${w}): actual ${actualRound}` :
                             `Round ${slot + 1} (×${w})`;
    let rankPill = null;
    if (rank) {
      const m = rank.move;
      const moveText = m == null ? '' : m > 0 ? `, up ${m}` : m < 0 ? `, down ${-m}` : ', no change';
      title += `. ${rank.tied ? 'Tied ' : ''}${ordinalName(rank.rank)} of ${rank.field} after round ${slot + 1}${moveText}`;
      const tier = podiumTier(rank.rank);
      rankPill = el('div', { class: 'prc-rank' + (tier ? ' is-' + tier : '') }, [
        el('span', { class: 'prc-rank-pos' }, `${rank.tied ? 'T' : ''}#${rank.rank}`),
        m == null ? null : el('span', {
          class: 'prc-rank-move ' + (m > 0 ? 'is-up' : m < 0 ? 'is-down' : 'is-same'),
        }, m > 0 ? `↑${m}` : m < 0 ? `↓${-m}` : '='),
      ]);
    }
    return el('div', { class: cls.join(' '), title }, [
      el('div', { class: 'prc-head' }, [
        el('span', { class: 'prc-slot' }, `R${slot + 1}`),
      ]),
      w > 1 ? el('span', { class: 'prc-weight' }, `×${w}`) : null,
      el('div', { class: 'prc-nums' }, [
        hasPred ? el('span', { class: 'prc-pred' }, String(predRound)) : null,
        (hasPred && hasActual) ? svgIcon(ICON_CHEV, { cls: 'prc-arrow', sw: 1.8 }) : null,
        hasActual ? el('span', { class: 'prc-actual' }, String(actualRound)) : null,
      ]),
      rankPill,
    ]);
  }

  // Ordinal for a finishing position: 1st, 2nd, 3rd, 21st… Positions are
  // small integers, but the teen-exception logic is cheap enough to be right.
  function ordinalName(n) {
    const tens = n % 100;
    if (tens >= 11 && tens <= 13) return n + 'th';
    const suffix = { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th';
    return n + suffix;
  }

  // Expanded per-player breakdown behind the avg chip: how often the player
  // actually finished 1st, 2nd, … across the same qualifying days the average
  // is computed over. Rows run 1..(biggest field they competed in) with
  // zero-count rows kept - "never finished 3rd" is information. Ties bucket at
  // the top of the span they tie across (competition ranking), which is how a
  // leaderboard reads a tie; the avg above keeps the fairer fractional rank,
  // so the two can legitimately disagree on a tie-heavy history.
  //
  // Each bar is tinted by position quality on the shared green→red ramp
  // (1st green, last red) so "mostly 1st" and "mostly last" read apart at a
  // glance without parsing the labels. Rows with at least one day are
  // buttons: activating one jumps to History filtered to exactly those days,
  // which is also what makes the per-day detail reachable on touch, where
  // the title tooltip does not exist. `playerLabel` feeds the filter chip.
  function makeFinishDistribution(record, playerLabel) {
    const rows = [];
    const maxPos = Math.max(record.maxField,
      ...Object.keys(record.counts).map(Number));
    for (let pos = 1; pos <= maxPos; pos++) {
      const count = record.counts[pos] || 0;
      const share = count / record.days;
      const ord = ordinalName(pos);
      const tone = avgPositionColor(maxPos > 1 ? (pos - 1) / (maxPos - 1) : 0);
      let title = `Finished ${ord} on ${count} of ${record.days} ` +
        `day${record.days === 1 ? '' : 's'}`;
      // A sparse bucket is a handful of concrete memories, not a statistic:
      // name the exact days so "finished 3rd twice" is checkable against the
      // history table. Five or more and the list stops being readable in a
      // tooltip, so the count alone stands.
      const posDates = ((record.dates && record.dates[pos]) || []).slice().sort();
      if (count > 0 && count < 5 && posDates.length === count) {
        title += ': ' + posDates.map(fmtDateShort).join(', ');
      }
      const cells = [
        el('span', {
          class: 'pred-pos-rank',
          style: count ? `color:${tone};` : null,
        }, ord),
        el('div', { class: 'pred-pos-bar' }, [
          el('div', {
            class: 'pred-pos-fill',
            style: `width:${share * 100}%;background:${tone};`,
          }),
        ]),
        el('span', { class: 'pred-pos-pct' }, `${Math.round(share * 100)}%`),
        el('span', { class: 'pred-pos-count' }, `×${count}`),
      ];
      // Dates back every counted day (they come from the same accumulation
      // pass), so count > 0 implies a non-empty list; the length guard just
      // keeps a malformed record from producing a dead-end filter.
      if (count > 0 && posDates.length) {
        rows.push(el('button', {
          type: 'button',
          class: 'pred-pos-row pred-pos-row-btn',
          title: title + '. Shows those games in History.',
          onclick: () => {
            state.historyFilters.days = {
              isoDates: posDates,
              label: `${playerLabel} · ${ord}`,
            };
            state.historyPage = 1;
            setView('history');
          },
        }, cells));
      } else {
        rows.push(el('div', { class: 'pred-pos-row is-zero', title }, cells));
      }
    }
    return el('div', { class: 'pred-pos-dist' }, [
      el('div', { class: 'pred-pos-dist-head' },
        `Daily finishes · ${record.days} day${record.days === 1 ? '' : 's'}`),
      ...rows,
    ]);
  }

  function makePredictionRow({ key, label, predictedScores, actualScores, predictedTotal, actualTotal, isYou, accentColor, hitRecord, avgPosition, avgColor, roundRanks }) {
    const cls = ['pred-row'];
    if (isYou) cls.push('pred-row-you');
    // The name doubles as the distribution toggle whenever there is a finish
    // history to show. The avg chip stays outside the button on purpose - it
    // is plain text with its own tooltip, never a control.
    const expandable = !!(key && avgPosition && avgPosition.days);
    const expanded = expandable && state.predictExpandedKeys.has(key);
    const nameNode = !expandable
      ? el('span', { class: 'pred-label-name' }, label)
      : el('button', {
          type: 'button',
          class: 'pred-label-toggle' + (expanded ? ' is-open' : ''),
          'aria-expanded': expanded ? 'true' : 'false',
          title: expanded
            ? 'Hide the daily finish breakdown'
            : 'Show how often this player finished in each position',
          onclick: () => {
            if (state.predictExpandedKeys.has(key)) state.predictExpandedKeys.delete(key);
            else state.predictExpandedKeys.add(key);
            renderTodaysPredictions();
          },
        }, [
          el('span', { class: 'pred-label-name' }, label),
          svgIcon(ICON_CHEV, { cls: 'pred-label-chev', sw: 2 }),
        ]);
    const cells = [el('div', { class: 'pred-label' }, [
      el('span', { class: 'pred-label-line' }, [
        nameNode,
        makeAvgPosition(avgPosition, avgColor),
      ]),
      hitRecord && hitRecord.eligible
        ? el('span', { class: 'pred-acc-badges' }, [makeHitBadge(hitRecord), makeOrderBadge(hitRecord)])
        : null,
    ])];
    cells.push(el('div', { class: 'pred-cell pred-predicted' },
      predictedTotal != null ? String(predictedTotal) : '—'));
    cells.push(el('div', { class: 'pred-cell pred-actual' },
      actualTotal != null ? String(actualTotal) : '—'));
    let delta = null;
    if (predictedTotal != null && actualTotal != null) delta = actualTotal - predictedTotal;
    cells.push(el('div', { class: 'pred-cell pred-delta-cell' }, [makeDeltaBadge(delta)]));
    const head = el('div', { class: cls.join(' ') }, cells);
    const accentStyle = accentColor ? `--row-accent:${accentColor};` : '';
    // Render the per-round strip whenever we have either predicted scores OR
    // synced actual scores — the rival-only case (rival played today, user
    // hasn't, predictor lacks history) still gets per-round chips so the
    // user can see their rival's round shape.
    const hasPredArr = Array.isArray(predictedScores) && predictedScores.length === N_LOCS;
    const hasActualArr = Array.isArray(actualScores) && actualScores.length === N_LOCS;
    if (!hasPredArr && !hasActualArr && !expanded) {
      if (accentStyle) head.setAttribute('style', accentStyle);
      return head;
    }
    const children = [head];
    if (hasPredArr || hasActualArr) {
      children.push(el('div', { class: 'pred-round-strip' },
        Array.from({ length: N_LOCS }, (_, i) => makeRoundChip(
          i,
          hasPredArr ? predictedScores[i] : null,
          hasActualArr ? actualScores[i] : null,
          roundRanks ? roundRanks[i] : null,
        ))));
    }
    if (expanded) children.push(makeFinishDistribution(avgPosition, label));
    return el('div', {
      class: 'pred-row-wrap' + (isYou ? ' pred-row-wrap-you' : ''),
      style: accentStyle || null,
    }, children);
  }

  // Day-level location reveal strip. Rendered only when the user has played
  // the selected day (gate enforced by the caller). One button per round;
  // each independently toggles its location name. Names are fetched lazily on
  // the first reveal click and held in memory only — never persisted.
  function makeLocationRevealStrip(iso) {
    const status = dailyNamesStatus.get(iso);
    const names = dailyNames.get(iso) || null;
    const wrap = el('div', { class: 'pred-loc' }, [
      el('div', { class: 'pred-loc-head' }, 'Locations'),
    ]);
    const strip = el('div', { class: 'pred-loc-strip' });
    for (let i = 0; i < N_LOCS; i++) {
      const revealed = state.predictRevealedRounds.has(i);
      const name = revealed && names ? names[i] : null;
      const failed = revealed && status === 'error';
      const loading = revealed && status === 'fetching';
      const label = name ? name
                  : failed ? 'Location unavailable'
                  : loading ? 'Loading…'
                  : 'Reveal';
      const btnCls = ['pred-loc-btn'];
      if (revealed) btnCls.push('is-revealed');
      if (failed) btnCls.push('is-error');
      if (loading) btnCls.push('is-loading');
      const aria = name
        ? `Round ${i + 1} location: ${name}. Activate to hide.`
        : `Reveal round ${i + 1} location`;
      strip.appendChild(el('button', {
        type: 'button',
        class: btnCls.join(' '),
        'aria-pressed': revealed ? 'true' : 'false',
        'aria-label': aria,
        onclick: () => {
          if (state.predictRevealedRounds.has(i)) {
            state.predictRevealedRounds.delete(i);
            renderTodaysPredictions();
            return;
          }
          state.predictRevealedRounds.add(i);
          if (!dailyNames.has(iso) && dailyNamesStatus.get(iso) !== 'fetching') {
            fetchDailyNames(iso).then(() => {
              if (state.view === 'dashboard' &&
                  state.predictSelectedISO === iso) renderTodaysPredictions();
            });
          }
          renderTodaysPredictions();
        },
      }, [
        el('span', { class: 'pred-loc-slot' }, `R${i + 1}`),
        el('span', { class: 'pred-loc-name' }, label),
      ]));
    }
    wrap.appendChild(strip);
    return wrap;
  }

  // Day-tab pill. Shows weekday + day-of-month. Today is labelled "Today".
  function makeDayTab(entry, todayIso) {
    const dt = localDateFromISO(entry.iso) || new Date();
    const isToday = entry.iso === todayIso;
    const dayNames = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    const cls = ['pred-day-tab'];
    if (entry.iso === state.predictSelectedISO) cls.push('is-active');
    if (isToday) cls.push('is-today');
    // A past day whose puzzle is stored on its games does not wait on the fetch.
    const hasStored = entry.iso < todayIso && !!storedPuzzleCities(entry.iso);
    if (!hasStored && entry.status === 'fetching') cls.push('is-loading');
    if (!hasStored && entry.status === 'pending')  cls.push('is-pending');
    if (!hasStored && entry.status === 'error')    cls.push('is-error');
    const title = hasStored ? null
      : entry.status === 'pending' ? 'Puzzle not yet verified for this year'
      : entry.status === 'error' ? 'Couldn’t load this day’s puzzle'
      : null;
    return el('button', {
      type: 'button',
      class: cls.join(' '),
      title,
      'aria-pressed': entry.iso === state.predictSelectedISO ? 'true' : 'false',
      onclick: () => {
        if (state.predictSelectedISO === entry.iso) return;
        state.predictSelectedISO = entry.iso;
        state.predictRevealedRounds = new Set();
        renderTodaysPredictions();
      },
    }, [
      el('span', { class: 'pred-day-tab-name' }, isToday ? 'Today' : dayNames[dt.getDay()]),
      el('span', { class: 'pred-day-tab-num' }, String(dt.getDate())),
    ]);
  }

  function renderTodaysPredictions() {
    ensureSevenDayWindowLoaded();
    // Never let bookkeeping break the card.
    try { capturePreGameSnapshots(); } catch (_) { /* storage full or blocked */ }
    syncScheduledSnapshots();
    const card = $('#todays-card');
    if (!card) return;
    const body = $('#todays-card-body');
    const sub = $('#todays-card-sub');
    const status = $('#todays-card-status');
    body.innerHTML = '';

    if (!state.rivals.length) { card.hidden = true; return; }
    card.hidden = false;

    const today = todayISO();
    const selectedISO = state.predictSelectedISO || today;
    const selected = state.predictWindow.find(w => w.iso === selectedISO) ||
                     state.predictWindow[0];

    sub.textContent = fmtDateLong(selectedISO);

    // Day-tab strip (always visible — the headline UI for the 7-day view).
    // A row of toggle buttons (aria-pressed), not ARIA tabs: the buttons do
    // not control separate panels, so role=tablist was an axe critical.
    const tabs = el('div', { class: 'pred-day-tabs', role: 'group',
                             'aria-label': 'Prediction days' },
      state.predictWindow.map(entry => makeDayTab(entry, today)));
    body.appendChild(tabs);

    // Selected-day state branches. A past day uses the puzzle stored on its
    // synced games when there is one, and the fetched puzzle otherwise.
    const isPast = selectedISO < today;
    const stored = isPast ? storedPuzzleCities(selectedISO) : null;
    // Predictions need every city located. A past day whose stored cities
    // have names but no coordinates (MapTap's iOS history shape) still shows
    // its results from them, and predicts only from a verified file.
    const storedLocated = !!stored && allCitiesLocated(stored);
    const fetched = selected && selected.status === 'ok' ? selected.cities : null;
    const dayCities = (storedLocated ? stored : fetched) || stored || null;
    const unlocated = !!dayCities && !allCitiesLocated(dayCities);
    schedulePredictRecheck(storedLocated ? null : selected);
    if (!storedLocated && !stored && (!selected || selected.status === 'fetching')) {
      status.textContent = 'Loading…';
      status.className = 'todays-card-status is-loading';
      body.appendChild(el('p', { class: 'pred-empty' },
        'Fetching this day’s puzzle from maptap.gg…'));
      return;
    }
    if (!dayCities && selected && selected.status === 'pending') {
      status.textContent = 'Not yet verified';
      status.className = 'todays-card-status is-muted';
      body.appendChild(el('p', { class: 'pred-empty' }, isPast
        ? 'Puzzle not verified for this year: the maptap.gg file for this date doesn’t show it is this year’s puzzle, so there are no predictions or results to show.'
        : 'Puzzle not yet verified for this year: the maptap.gg file for this date doesn’t show it is this year’s puzzle yet. Predictions will appear once it does.'));
      return;
    }
    if (!dayCities) {
      status.textContent = 'Puzzle unavailable';
      status.className = 'todays-card-status is-warn';
      body.appendChild(el('p', { class: 'pred-empty' }, isPast
        ? 'No puzzle data for this day, so there are no predictions or results to show.'
        : 'Couldn’t load this day’s puzzle from maptap.gg. Predictions will appear once it’s available.'));
      return;
    }

    // Per-player rows. Column headers carry tiny status glyphs so the
    // PREDICTED / ACTUAL split is scannable even from the chart strip
    // below it.
    const header = el('div', { class: 'pred-row pred-row-head' }, [
      el('div', { class: 'pred-label' }, 'Player'),
      el('div', { class: 'pred-cell' }, [
        svgIcon(ICON_TARGET, { cls: 'pred-col-ic' }),
        el('span', {}, 'Predicted'),
      ]),
      el('div', { class: 'pred-cell' }, [
        svgIcon(ICON_CHECK, { cls: 'pred-col-ic' }),
        el('span', {}, 'Actual'),
      ]),
      el('div', { class: 'pred-cell' }, 'Δ'),
    ]);
    body.appendChild(header);

    const isPastOrToday = selectedISO <= today;
    const myRounds = myProfileRounds();
    const myPred = predictRoundsForPlayer(myRounds, dayCities, selectedISO);
    const myActuals = isPastOrToday ? actualScoresForDay(selectedISO) : { mineScores: null, mineTotal: null };

    // Collect every player's row first, then order the leaderboard:
    // players who already played rank first by actual score, everyone
    // else follows by predicted score (actual is the #1 sort key,
    // predicted the #2). Name is the final tie-break.
    const hitRecords = positionHitRecords();
    const avgPositions = finishPositionRecords();
    const rows = [];
    rows.push({
      key: MY_PLAYER_KEY,
      label: `${state.myIcon || '🧍'} ${state.me || 'You'}`,
      sortName: state.me || 'You',
      predictedScores: myPred ? myPred.scores : null,
      actualScores:    myActuals.mineScores,
      predictedTotal:  myPred ? predTotalFromScores(myPred.scores) : null,
      actualTotal:     myActuals.mineTotal,
      isYou: true,
      accentColor: 'var(--accent-2)',
      hitRecord: hitRecords[MY_PLAYER_KEY] || null,
      avgPosition: avgPositions[MY_PLAYER_KEY] || null,
    });

    let predictedCount = myPred ? 1 : 0;
    state.rivals.forEach(r => {
      const rounds = rivalRounds(r.id);
      const pred = predictRoundsForPlayer(rounds, dayCities, selectedISO);
      if (pred) predictedCount++;
      const act = isPastOrToday ? actualScoresForRivalDay(r.id, selectedISO) : { scores: null, total: null };
      rows.push({
        key: r.id,
        label: `${r.icon || '🎯'} ${r.name}`,
        sortName: r.name,
        predictedScores: pred ? pred.scores : null,
        actualScores:    act.scores,
        predictedTotal:  pred ? predTotalFromScores(pred.scores) : null,
        actualTotal:     act.total,
        isYou: false,
        accentColor: r.color,
        hitRecord: hitRecords[r.id] || null,
        avgPosition: avgPositions[r.id] || null,
      });
    });

    // Rank the field-share percentages against each other. The ramp anchors
    // green at its lowest input, so the shares go in negated: the biggest
    // share becomes the smallest number and takes the green end. Scoped to the
    // rows on screen, so it recomputes whenever the day or roster changes.
    const avgColors = avgPositionColors(
      rows.map(r => (r.avgPosition ? -r.avgPosition.share : null)));
    rows.forEach((r, i) => { r.avgColor = avgColors[i]; });

    // Leaderboard position after each round, from the same actual arrays the
    // chips and the Actual column show, so round 5 is the final standing.
    const roundRanks = roundRanksForDay(
      rows.map(r => ({ key: r.key, scores: r.actualScores })));
    rows.forEach(r => {
      r.roundRanks = Object.prototype.hasOwnProperty.call(roundRanks, r.key) ? roundRanks[r.key] : null;
    });
    // One line of explanation for the pills, under the column headers and
    // only when at least one pill is on screen.
    if (rows.some(r => r.roundRanks && r.roundRanks[0])) {
      body.appendChild(el('p', { class: 'pred-rank-note' },
        'Rank after each round · Based on cumulative actual scores'));
    }
    if (unlocated) {
      body.appendChild(el('p', { class: 'pred-rank-note' },
        'No map coordinates for this puzzle, so there are no predictions'));
    }

    rows.sort((a, b) => {
      const aPlayed = a.actualTotal != null, bPlayed = b.actualTotal != null;
      if (aPlayed !== bPlayed) return aPlayed ? -1 : 1;
      if (aPlayed) return (b.actualTotal - a.actualTotal) ||
                          ((b.predictedTotal ?? -1) - (a.predictedTotal ?? -1)) ||
                          compareNamesCI(a.sortName, b.sortName);
      return ((b.predictedTotal ?? -1) - (a.predictedTotal ?? -1)) ||
             compareNamesCI(a.sortName, b.sortName);
    });
    rows.forEach(r => body.appendChild(makePredictionRow(r)));

    // Location reveal strip — gated strictly on the user having logged their
    // own game for the selected day. No affordance (and no name in the DOM)
    // exists for unplayed days; names are fetched lazily on first reveal.
    if (myActuals.mineTotal != null) {
      body.appendChild(makeLocationRevealStrip(selectedISO));
    }

    if (predictedCount === 0 && !(unlocated && myActuals.mineTotal != null)) {
      status.textContent = unlocated ? 'No coordinates' : 'Need more games';
      status.className = 'todays-card-status is-muted';
    } else if (selectedISO > today) {
      status.textContent = 'Upcoming';
      status.className = 'todays-card-status is-accent';
    } else if (myActuals.mineTotal != null) {
      status.textContent = 'Game played ✓';
      status.className = 'todays-card-status is-good';
    } else {
      status.textContent = selectedISO === today ? 'Pre-game' : 'Not logged';
      status.className = 'todays-card-status is-accent';
    }
  }

  // ---------- paste-mode entry on dashboard ----------
  // State holding raw text + parsed result for me and per rival. Survives
  // dashboard re-renders so an in-progress paste isn't lost when, e.g., a
  // game gets saved.
  const pasteState = {
    meText: '',
    me: null,                       // ParseResult | null
    byRivalIdText: new Map(),       // rivalId -> raw text
    byRivalId: new Map(),           // rivalId -> ParseResult | null
  };

  function renderPasteSection() {
    const wrap = $('#paste-rivals');
    wrap.innerHTML = '';
    $('#paste-empty').hidden = state.rivals.length > 0;

    // Drop entries for rivals that no longer exist (after a delete)
    const liveIds = new Set(state.rivals.map(r => r.id));
    for (const id of Array.from(pasteState.byRivalId.keys())) {
      if (!liveIds.has(id)) {
        pasteState.byRivalId.delete(id);
        pasteState.byRivalIdText.delete(id);
      }
    }

    if (!state.rivals.length) return;

    state.rivals
      .slice()
      .sort((a, b) => compareNamesCI(a.name, b.name))
      .forEach(r => wrap.appendChild(makePasteRivalRow(r)));

    // Restore "mine" textarea from preserved state
    const mineInput = $('#paste-mine-input');
    if (mineInput && pasteState.meText && mineInput.value !== pasteState.meText) {
      mineInput.value = pasteState.meText;
    }
    refreshPasteMineUI();
    refreshAllPasteResults();
  }

  function makePasteRivalRow(rival) {
    const row = el('article', {
      class: 'paste-rival-row',
      style: `--rival-color:${rival.color}`,
      'data-rival-id': rival.id,
    });

    const info = el('div', { class: 'paste-rival-info' }, [
      el('span', { class: 'pri-icon tinted' }, rival.icon),
      el('div', {}, [
        el('div', { class: 'pri-name' }, rival.name),
        el('div', { class: 'pri-meta', 'data-pri-meta': '' }, ''),
      ]),
    ]);
    row.appendChild(info);

    const textarea = el('textarea', {
      class: 'paste-rival-textarea',
      rows: '2',
      spellcheck: 'false',
      autocomplete: 'off',
      placeholder: `Paste ${rival.name}'s MapTap result…`,
      'aria-label': `Paste ${rival.name}'s score`,
    });
    // Restore preserved text after a re-render
    const preservedText = pasteState.byRivalIdText.get(rival.id);
    if (preservedText) textarea.value = preservedText;
    textarea.addEventListener('input', () => {
      pasteState.byRivalIdText.set(rival.id, textarea.value);
      pasteState.byRivalId.set(rival.id, parseMapTapScore(textarea.value));
      refreshPasteRivalRow(rival.id);
      // The save bar reads every rival's parse, so it has to recompute here
      // too; otherwise it only ever reflects the state as of the last time my
      // own textarea fired an input event.
      refreshPasteSaveBar();
    });
    row.appendChild(textarea);

    const side = el('div', { class: 'paste-rival-side' });
    const result = el('div', { class: 'paste-rival-result', 'data-result': '' }, '—');
    side.appendChild(result);
    row.appendChild(side);

    // Round-by-round chips appear when both sides parse
    row.appendChild(el('div', { class: 'paste-rival-rounds', 'data-rounds-strip': '', hidden: 'hidden' }));

    return row;
  }

  function refreshAllPasteResults() {
    state.rivals.forEach(r => refreshPasteRivalRow(r.id));
    refreshPasteSaveBar();
  }

  // Update the single bottom Save-day button + summary line based on what's
  // currently parsed. Disabled if my score is missing or no rival is parsed.
  function refreshPasteSaveBar() {
    const bar = $('#paste-actions');
    const summary = $('#paste-summary');
    const btn = $('#paste-save-all');
    if (!bar || !summary || !btn) return;

    bar.hidden = state.rivals.length === 0;
    summary.classList.remove('is-ready', 'is-success', 'is-error');

    const mine = pasteState.me;
    const parsedRivals = state.rivals.filter(r => pasteState.byRivalId.get(r.id));
    const typedNotParsed = state.rivals.filter(r => {
      const text = pasteState.byRivalIdText.get(r.id);
      return text && text.trim() && !pasteState.byRivalId.get(r.id);
    });

    if (!mine) {
      btn.disabled = true;
      btn.innerHTML = "Save day's games";
      summary.textContent = parsedRivals.length
        ? `Paste your score above to log ${parsedRivals.length} game${parsedRivals.length === 1 ? '' : 's'}.`
        : "Paste your daily score, then your rivals'.";
      return;
    }

    if (!parsedRivals.length) {
      btn.disabled = true;
      btn.innerHTML = "Save day's games";
      summary.textContent = typedNotParsed.length
        ? `Couldn't parse ${typedNotParsed.length} rival paste${typedNotParsed.length === 1 ? '' : 's'}.`
        : 'Paste at least one rival’s score to save.';
      return;
    }

    btn.disabled = false;
    btn.innerHTML = `Save day's games <span class="pill-count">${parsedRivals.length}</span>`;
    summary.classList.add('is-ready');
    const pasteDate = $('#paste-date') ? $('#paste-date').value : '';
    const futureNote = pasteDate && pasteDate > todayISO() ? ` · Warning: ${pasteDate} is in the future` : '';

    let w = 0, l = 0, t = 0;
    for (const r of parsedRivals) {
      const theirs = pasteState.byRivalId.get(r.id);
      const diff = mine.computedTotal - theirs.computedTotal;
      if (diff > 0) w++; else if (diff < 0) l++; else t++;
    }
    const parts = [];
    parts.push(`Will save ${parsedRivals.length} game${parsedRivals.length === 1 ? '' : 's'}`);
    const wlt = [];
    if (w) wlt.push(`${w}W`);
    if (l) wlt.push(`${l}L`);
    if (t) wlt.push(`${t}T`);
    if (wlt.length) parts.push(wlt.join(' · '));
    if (typedNotParsed.length) parts.push(`(${typedNotParsed.length} skipped, can't parse)`);
    summary.textContent = parts.join(' · ') + futureNote;
  }

  function refreshPasteRivalRow(rivalId) {
    const row = document.querySelector(`.paste-rival-row[data-rival-id="${rivalId}"]`);
    if (!row) return;
    const result = row.querySelector('.paste-rival-result');
    const meta = row.querySelector('[data-pri-meta]');
    const textarea = row.querySelector('.paste-rival-textarea');
    const roundsStrip = row.querySelector('[data-rounds-strip]');

    const theirs = pasteState.byRivalId.get(rivalId) || null;
    const mine = pasteState.me;

    // Style the textarea border
    textarea.classList.remove('is-parsed', 'is-error');
    if (textarea.value.trim() && !theirs) textarea.classList.add('is-error');
    else if (theirs) textarea.classList.add('is-parsed');

    // Meta line: their parsed total
    if (theirs) {
      const noteParts = [`R1 ${theirs.rounds[0]} · R2 ${theirs.rounds[1]} · R3 ${theirs.rounds[2]} · R4 ${theirs.rounds[3]} · R5 ${theirs.rounds[4]}`];
      noteParts.push(`= ${theirs.computedTotal}`);
      if (theirs.totalMismatch) noteParts.push(`(shared total ${theirs.finalScore})`);
      meta.textContent = noteParts.join(' ');
    } else if (textarea.value.trim()) {
      meta.textContent = "Couldn't find 5 round scores in that paste.";
    } else {
      meta.textContent = '';
    }

    // Result chip
    result.classList.remove('W', 'L', 'T', 'error');
    if (mine && theirs) {
      const diff = mine.computedTotal - theirs.computedTotal;
      const r = diff > 0 ? 'W' : diff < 0 ? 'L' : 'T';
      result.classList.add(r);
      const sign = diff > 0 ? '+' : diff < 0 ? '−' : '±';
      result.textContent = `${r} ${sign}${Math.abs(diff)}`;
    } else if (mine && textarea.value.trim() && !theirs) {
      result.classList.add('error');
      result.textContent = "can't parse";
    } else if (!mine && theirs) {
      result.textContent = 'paste yours ↑';
    } else {
      result.textContent = '—';
    }

    // Per-round W/L chips when both sides are parsed
    if (mine && theirs) {
      roundsStrip.innerHTML = '';
      for (let i = 0; i < N_LOCS; i++) {
        const m = mine.rounds[i], t = theirs.rounds[i];
        const r = resultLoc(m, t);
        roundsStrip.appendChild(el('span', {
          class: 'prr-chip ' + r,
          title: `${LOC_LABELS[i]} (×${WEIGHTS[i]}): ${m} vs ${t}`,
        }, `${LOC_LABELS[i]} ${m}–${t}`));
      }
      roundsStrip.hidden = false;
    } else {
      roundsStrip.hidden = true;
      roundsStrip.innerHTML = '';
    }
  }

  function refreshPasteMineUI() {
    const textarea = $('#paste-mine-input');
    if (!textarea) return;
    const status = $('#paste-mine-status');
    const roundsBox = $('#paste-mine-rounds');
    const text = textarea.value;
    const parsed = parseMapTapScore(text);
    pasteState.meText = text;
    pasteState.me = parsed;

    textarea.classList.remove('is-parsed', 'is-error');
    if (text.trim() && !parsed) textarea.classList.add('is-error');
    else if (parsed) textarea.classList.add('is-parsed');

    // Status line
    status.classList.remove('is-success', 'is-error', 'is-warn');
    if (!text.trim()) {
      status.textContent = 'Paste your MapTap result anywhere on the page';
      roundsBox.hidden = true;
      roundsBox.innerHTML = '';
    } else if (!parsed) {
      status.classList.add('is-error');
      status.textContent = "Couldn't find 5 round scores in that paste.";
      roundsBox.hidden = true;
      roundsBox.innerHTML = '';
    } else {
      const parts = [`Parsed total ${parsed.computedTotal}`];
      if (parsed.totalMismatch) parts.push(`shared said ${parsed.finalScore}`);
      status.classList.add(parsed.totalMismatch ? 'is-warn' : 'is-success');
      status.textContent = parts.join(' · ');

      // Round chip preview
      roundsBox.innerHTML = '';
      for (let i = 0; i < N_LOCS; i++) {
        const v = parsed.rounds[i];
        const cls = ['paste-round-chip'];
        if (v === MAX_RAW) cls.push('is-perfect');
        if (v === 0) cls.push('is-zero');
        roundsBox.appendChild(el('div', { class: cls.join(' '), title: `${LOC_NAMES[i]} (×${WEIGHTS[i]})` }, [
          el('span', { class: 'pc-label' }, `${LOC_LABELS[i]}·×${WEIGHTS[i]}`),
          el('span', { class: 'pc-val' }, String(v)),
        ]));
      }
      roundsBox.appendChild(el('div', { class: 'paste-total-chip' }, [
        el('span', { class: 'pc-label' }, 'Total'),
        el('span', { class: 'pc-val' }, String(parsed.computedTotal)),
      ]));
      roundsBox.hidden = false;

      // Auto-fill date if the paste contained one
      if (parsed.date) $('#paste-date').value = parsed.date;
    }

    refreshPasteDateHint();
    refreshAllPasteResults();
  }

  // The date the day's games will be saved under, spelled out whenever it is
  // not today: "Logging for Aug 21 (yesterday)" / "... is in the future".
  // Historical and future dates stay allowed; they just cannot slip by
  // unnoticed. The field resets to today after every save (it used to keep
  // the last pasted date, so a dateless paste the next day landed on it).
  function refreshPasteDateHint() {
    const input = $('#paste-date');
    const hint = $('#paste-date-hint');
    if (!input || !hint) return;
    const text = pasteDateHintText(input.value, todayISO());
    hint.textContent = text;
    hint.hidden = !text;
    hint.classList.toggle('is-warn', /future|invalid/.test(text));
  }

  function pasteDateHintText(value, today) {
    if (!value) return 'No date set: games will be saved under today.';
    if (!parseDateISO(value)) return 'That date is invalid.';
    const diff = daysBetweenISO(today, value);
    if (diff === 0) return '';
    if (diff > 0) return `Logging for ${formatDate(value, 'long')}, which is in the future.`;
    if (diff === -1) return `Logging for ${formatDate(value, 'long')} (yesterday).`;
    return `Logging for ${formatDate(value, 'long')} (${-diff} days ago).`;
  }

  // One record per (rival, date): every pasted day funnels through here so a
  // repeat paste UPDATES the existing record instead of appending a duplicate
  // that would double-count W/L records, streaks, averages and the rivalry
  // score. That matches how a user reads the panel ("this is that day's
  // result"), so re-pasting corrects a day rather than double-logging it.
  // The other two writer paths already dedupe on their own (profile sync
  // indexes existing games by date per rival; the WhatsApp importer skips
  // existing (rival, date) pairs in its preview), which makes this the
  // paste path's counterpart of the same guard.
  //
  // On update, only the four score fields and the note change: id, createdAt
  // and any synced `cities` stay, so geo data survives a correcting paste.
  // The note is reset to the incoming (manual) one on purpose: profile sync
  // only refreshes scores on games whose note is 'synced from MapTap', so a
  // hand-pasted correction must shed that marker or the next sync would
  // silently clobber it back.
  function upsertPastedGame(games, incoming) {
    const existing = (Array.isArray(games) ? games : [])
      .find(g => g && g.rivalId === incoming.rivalId && g.date === incoming.date);
    if (!existing) {
      games.push(incoming);
      return { game: incoming, updated: false };
    }
    existing.myScores = incoming.myScores;
    existing.theirScores = incoming.theirScores;
    existing.myScore = incoming.myScore;
    existing.theirScore = incoming.theirScore;
    existing.note = incoming.note;
    return { game: existing, updated: true };
  }

  function saveDay() {
    const mine = pasteState.me;
    if (!mine) return;
    const date = $('#paste-date').value || todayISO();

    const targets = state.rivals
      .map(r => ({ rival: r, theirs: pasteState.byRivalId.get(r.id) }))
      .filter(x => x.theirs);
    if (!targets.length) return;

    let w = 0, l = 0, t = 0;
    let added = 0, updated = 0;
    const now = Date.now();
    const savedGames = [];
    const savedDateLabel = formatDate(date, 'short');
    for (const { rival, theirs } of targets) {
      const myT = mine.computedTotal;
      const theirT = theirs.computedTotal;
      const diff = myT - theirT;
      if (diff > 0) w++; else if (diff < 0) l++; else t++;

      const res = upsertPastedGame(state.games, {
        id: uid(),
        rivalId: rival.id,
        date,
        myScores: mine.rounds.slice(),
        theirScores: theirs.rounds.slice(),
        myScore: myT,
        theirScore: theirT,
        note: '',
        createdAt: now,
      });
      if (res.updated) updated++; else added++;
      savedGames.push({ game: res.game, rival });
    }
    persistGames();

    // One event per save action carrying a count, not one per game: a paste
    // can create a dozen games at once and that would be a dozen events for
    // a single user gesture. Only NEW games count as logged; an update
    // corrects a day that was already counted (matches the sync path).
    if (added) {
      track('trackAction', 'games_logged', {
        entry_method: 'paste',
        game_count: added,
      });
    }

    // Briefly highlight the rows that just saved before we clear them.
    const savedIds = new Set(targets.map(x => x.rival.id));
    document.querySelectorAll('.paste-rival-row').forEach(row => {
      if (savedIds.has(row.dataset.rivalId)) {
        row.classList.add('is-saved-flash');
        setTimeout(() => row.classList.remove('is-saved-flash'), 600);
      }
    });

    // Clear all paste state — fresh slate for tomorrow.
    pasteState.me = null;
    pasteState.meText = '';
    pasteState.byRivalId.clear();
    pasteState.byRivalIdText.clear();
    const mineInput = $('#paste-mine-input');
    if (mineInput) mineInput.value = '';
    document.querySelectorAll('.paste-rival-textarea').forEach(ta => {
      ta.value = '';
      ta.classList.remove('is-parsed', 'is-error');
    });
    const dateInput = $('#paste-date');
    if (dateInput) dateInput.value = todayISO();
    refreshPasteMineUI();
    refreshAllPasteResults();

    // Confirmation summary on the bottom bar + share buttons (one per rival).
    const summary = $('#paste-summary');
    const pasteActions = $('#paste-actions');
    if (summary) {
      summary.classList.remove('is-ready', 'is-error');
      summary.classList.add('is-success');
      const wlt = [];
      if (w) wlt.push(`${w}W`);
      if (l) wlt.push(`${l}L`);
      if (t) wlt.push(`${t}T`);
      // Honest wording: a day that already had a record for that rival was
      // UPDATED in place (see upsertPastedGame), not saved as a new game.
      const parts = [];
      if (added) parts.push(`Saved ${countNoun(added, 'game')}`);
      if (updated) parts.push(`Updated ${countNoun(updated, 'game')}`);
      summary.textContent = `${parts.join(' · ')} for ${savedDateLabel} · ${wlt.join(' · ') || 'no result'}`;
    }
    if (pasteActions) {
      pasteActions.querySelectorAll('.paste-share-btn').forEach(b => b.remove());
      savedGames.forEach(({ game, rival }) => {
        const shareBtn = el('button', {
          type: 'button',
          class: 'btn btn-ghost paste-share-btn',
          title: `Share result vs ${rival.name}`,
        }, [
          el('span', { html: ICON_SHARE, class: 'paste-share-icon' }),
          `Share vs ${rival.name}`,
        ]);
        shareBtn.addEventListener('click', function () { shareGame(game, rival, this); });
        pasteActions.appendChild(shareBtn);
      });
    }

    // Refresh the dashboard tiles + summary so saved games land immediately.
    // The current-form banner counts these games too. Without this it showed
    // a stale record until the next full dashboard render.
    renderDashSummary();
    renderRivalGrid();
    renderRecordBanner();
  }

  function renderDashSummary() {
    const wrap = $('#dash-summary');
    if (!state.rivals.length) {
      wrap.innerHTML = '';
      renderDashContinents();
      renderDashRounds();
      return;
    }

    // The one eligibility rule (eligibleH2HGames): both sides played AND
    // the rival still exists. Rival-only days carry no W/L, and a game left
    // behind by a deleted rival counts nowhere, exactly as in the Records
    // view and the form banner above this strip; until 2026-08-22 this strip
    // skipped the rival check and could disagree with the banner.
    const live = liveRivalIds();
    const overall = overallRecord(state.games, live);
    const h2hGames = eligibleH2HGames(state.games, live);
    const totalGames = overall.games;
    const { wins, losses, ties, winPct, myAvg } = overall;

    // best rival = highest win % with at least 1 game
    let bestRival = null, worstRival = null;
    state.rivals.forEach(r => {
      const s = rivalSummary(r);
      if (!s.total) return;
      if (!bestRival || s.winPct > bestRival.winPct) bestRival = s;
      if (!worstRival || s.winPct < worstRival.winPct) worstRival = s;
    });

    const todayGames = h2hGames.filter(g => g.date === todayISO()).length;

    wrap.innerHTML = '';
    // "Total games" (a raw logged-game count) was dropped as a headline —
    // owner request. The record itself is the useful part, so it leads now.
    wrap.appendChild(makeSummaryCard('Record', `${wins}W · ${losses}L · ${ties}T`,
      `across ${state.rivals.length} rival${state.rivals.length === 1 ? '' : 's'}`));
    wrap.appendChild(makeSummaryCard('Overall win %', `${winPct.toFixed(0)}%`, totalGames ? `over ${totalGames} games` : '—'));
    wrap.appendChild(makeSummaryCard('Avg score', Number.isFinite(myAvg) && myAvg ? myAvg.toFixed(0) : '—', 'all-time'));
    wrap.appendChild(makeSummaryCard('Today', todayGames, todayGames === 1 ? 'game logged' : 'games logged'));
    if (bestRival) wrap.appendChild(makeSummaryCard('Best matchup', bestRival.rival.name, `${(bestRival.winPct * 100).toFixed(0)}% win rate`));
    if (worstRival && worstRival !== bestRival) wrap.appendChild(makeSummaryCard('Toughest rival', worstRival.rival.name, `${(worstRival.winPct * 100).toFixed(0)}% win rate`));

    renderDashContinents();
    renderDashRounds();
  }

  // "My average by continent": my own raw 0-100 round average per continent
  // across every rival at once, on the same 0-100 scale (and the same
  // .toFixed(1) formatting) as the per-rival continent cards. Only synced
  // games carry coordinates, so the whole band stays hidden until one exists.
  function renderDashContinents() {
    const wrap = $('#dash-continents');
    if (!wrap) return;
    wrap.innerHTML = '';
    const { rows, totalRounds, days } = state.rivals.length
      ? myAvgByContinent(state.games, classifyContinent)
      : { rows: [], totalRounds: 0, days: 0 };
    if (!rows.length) {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;

    wrap.appendChild(el('div', { class: 'dash-continents-head' }, [
      el('h3', { class: 'dash-continents-title' }, 'My average by continent'),
      el('span', { class: 'dash-continents-sub' },
        `${totalRounds} round${totalRounds === 1 ? '' : 's'} over ${days} day${days === 1 ? '' : 's'}`),
    ]));

    const chips = el('div', { class: 'dash-continent-chips' });
    for (const r of rows) {
      const meta = CONTINENT_META[r.continent] || CONTINENT_META['Other'];
      chips.appendChild(el('div', {
        class: 'dash-continent-chip',
        style: `--cont-color:${meta.color}`,
        title: `${r.continent}: ${r.myAvg.toFixed(1)} avg over ${r.rounds} round${r.rounds === 1 ? '' : 's'}`,
      }, [
        el('span', { class: 'dash-continent-icon', 'aria-hidden': 'true' }, meta.icon),
        el('span', { class: 'dash-continent-body' }, [
          el('span', { class: 'dash-continent-name' }, r.continent),
          el('span', { class: 'dash-continent-rounds' },
            `${r.rounds} ${r.rounds === 1 ? 'round' : 'rounds'}`),
        ]),
        el('span', { class: 'dash-continent-avg' }, r.myAvg.toFixed(1)),
      ]));
    }
    wrap.appendChild(chips);
  }

  // "My average by round vs my rivals": my raw 0-100 average on each round
  // next to my rivals' on the same days (myAvgByRound in stats.js), and the
  // round that costs me the most daily points once MapTap's round weights
  // are applied. Needs per-round scores on both sides, so it stays hidden
  // until one such head-to-head day exists.
  function signedText(v, digits) {
    const r = Number(v.toFixed(digits));
    if (r === 0) return (0).toFixed(digits);
    return (r > 0 ? '+' : '−') + Math.abs(r).toFixed(digits);
  }
  // The gap as the reader can check it: the difference of the two averages
  // AS SHOWN (one decimal each). Subtracting first and rounding after can
  // print "96.9 vs 94.7, +2.3", which reads as an arithmetic slip.
  function shownGap(row) {
    return Number((Number(row.myAvg.toFixed(1)) - Number(row.rivalsAvg.toFixed(1))).toFixed(1));
  }
  function roundGapClass(gap) {
    return gap > 0 ? 'good' : gap < 0 ? 'bad' : 'tie';
  }

  // Daily points for the insight line, worked from the gap AS SHOWN so the
  // sentence checks out for the reader: "3.2 behind a round at ×3" reads as
  // about 10 points, even when the raw gap times 3 is -9.4999... (9).
  function shownPoints(row) {
    return Math.round(Math.abs(shownGap(row)) * row.weight);
  }

  function renderDashRounds() {
    const wrap = $('#dash-rounds');
    if (!wrap) return;
    wrap.innerHTML = '';
    const res = state.rivals.length
      ? myAvgByRound(state.games, liveRivalIds())
      : { rows: [], days: 0 };
    if (!res.rows.length) {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;

    wrap.appendChild(el('div', { class: 'dash-continents-head' }, [
      el('h3', { class: 'dash-continents-title' }, 'My average by round vs my rivals'),
      el('span', { class: 'dash-continents-sub' },
        `${countNoun(res.days, 'day')} · rivals averaged on the same days`),
    ]));

    const chips = el('div', { class: 'dash-round-chips' });
    for (const r of res.rows) {
      const gap = shownGap(r);
      const cls = roundGapClass(gap);
      chips.appendChild(el('div', {
        class: 'dash-round-chip ' + cls,
        title: `Round ${r.round} (×${r.weight}): you ${r.myAvg.toFixed(1)}, rivals ${r.rivalsAvg.toFixed(1)}, ` +
          `${signedText(r.points, 0)} points a day`,
      }, [
        el('span', { class: 'dash-round-label' }, [
          el('span', { class: 'dash-round-name' }, LOC_LABELS[r.round - 1]),
          el('span', { class: 'dash-round-weight' }, `×${r.weight}`),
        ]),
        el('span', { class: 'dash-round-mine' }, r.myAvg.toFixed(1)),
        el('span', { class: 'dash-round-rivals' }, `Rivals ${r.rivalsAvg.toFixed(1)}`),
        el('span', { class: 'dash-round-diff' }, signedText(gap, 1)),
      ]));
    }
    wrap.appendChild(chips);

    const lines = [];
    // A raw gap that rounds to 0.0 on screen is not worth a sentence.
    const weak = res.weakest !== null && shownGap(res.rows[res.weakest]) < 0 ? res.rows[res.weakest] : null;
    const strong = res.strongest !== null && shownGap(res.rows[res.strongest]) > 0 ? res.rows[res.strongest] : null;
    if (weak) {
      const w = weak;
      lines.push(`Biggest gap: ${LOC_NAMES[w.round - 1]}, ${Math.abs(shownGap(w)).toFixed(1)} behind a round, ` +
        `about ${shownPoints(w)} points a day at ×${w.weight}.`);
    } else {
      lines.push('You are level with or ahead of your rivals on every round.');
    }
    if (strong) {
      const s = strong;
      lines.push(`Biggest edge: ${LOC_NAMES[s.round - 1]}, ${shownGap(s).toFixed(1)} ahead, ` +
        `about ${shownPoints(s)} points a day.`);
    }
    lines.push(`Net: ${signedText(res.netPoints, 0)} points a day against your rivals' average.`);
    wrap.appendChild(el('p', { class: 'dash-round-insight' }, lines.join(' ')));
  }

  function makeSummaryCard(label, value, sub) {
    return el('div', { class: 'dash-summary-card' }, [
      el('div', { class: 'label' }, label),
      el('div', { class: 'value' }, String(value)),
      sub ? el('div', { class: 'sub' }, sub) : null,
    ]);
  }

  // Returns {kind, text} for a one-line drama callout on the dashboard rival
  // card, or null if no drama applies. Priority order matches the spec.
  // kind: 'win' | 'loss' | 'comeback'
  function streakDrama(rivalId) {
    const today = todayISO();
    // Drama is "resolved" only when the user has actually played today vs.
    // this rival — a rival-only entry for today means they played but the
    // user hasn't, which is exactly when we *want* the prompt to show.
    if (state.games.some(g => g.rivalId === rivalId && g.date === today && bothPlayed(g))) return null;

    // Streaks only make sense over H2H games.
    const games = gamesFor(rivalId).filter(bothPlayed);
    if (games.length < 2) return null;

    const rival = state.rivals.find(r => r.id === rivalId);
    const rivalName = rival ? rival.name : 'rival';

    const s = streaks(games);
    const curW = s.curMine;
    const curL = s.curTheirs;

    // Compute the previous all-time best win streak (excluding the current
    // ongoing run) so conditions 1 and 2 compare against the historical record.
    let prevLongestW = 0;
    let run = 0;
    for (let i = 0; i < games.length - curW; i++) {
      const r = resultOf(games[i]);
      if (r === 'W') { run++; if (run > prevLongestW) prevLongestW = run; }
      else run = 0;
    }

    // 1. Level with the personal-best win streak: the next win BREAKS it.
    if (curW >= 2 && curW === prevLongestW) {
      return { kind: 'win', text: `🔥 On a ${curW}-game win streak, level with your record: win today to break it` };
    }
    // 2. About to extend personal best win streak (already surpassed old record)
    if (curW >= 2 && curW > prevLongestW) {
      return { kind: 'win', text: `🔥 New record! ${curW}-game win streak vs ${rivalName}` };
    }
    // 3. About to extend any winning streak
    if (curW >= 3) {
      return { kind: 'win', text: `🔥 ${curW}-game win streak vs ${rivalName}` };
    }
    // 4. About to end a losing streak
    if (curL >= 3) {
      return { kind: 'loss', text: `❄️ ${curL}-game losing streak, turn it around today` };
    }
    // 5. Comeback potential
    if (games.length >= 3) {
      const last5 = games[games.length - 1];
      const diff5 = getMyTotal(last5) - getTheirTotal(last5);
      if (diff5 < 0 && Math.abs(diff5) < 100) {
        return { kind: 'comeback', text: `⚡ Close one last time (${Math.abs(diff5)}-pt loss), get even today` };
      }
    }

    // Mirror of prevLongestW for losing streaks, used by scenarios 6 and 7.
    let prevLongestL = 0;
    {
      let lRun = 0;
      for (let i = 0; i < games.length - curL; i++) {
        if (resultOf(games[i]) === 'L') { lRun++; if (lRun > prevLongestL) prevLongestL = lRun; }
        else lRun = 0;
      }
    }
    // 6. Level with the all-time longest losing streak: one more sets a new worst.
    if (curL >= 2 && curL === prevLongestL) {
      return { kind: 'loss', text: `❄️ Level with your worst slump vs ${rivalName} (${curL} losses), stop it here` };
    }
    // 7. About to set a new worst losing-streak record
    if (curL >= 2 && curL > prevLongestL) {
      return { kind: 'loss', text: `❄️ Worst-ever slump vs ${rivalName}, snap it today` };
    }

    // 8. Rival posted today, user hasn't — urgent prompt
    const rivalPlayedToday = state.games.some(g =>
      g.rivalId === rivalId && g.date === today && theyPlayed(g) && !iPlayed(g)
    );
    if (rivalPlayedToday) {
      return { kind: 'urgent', text: `⏰ ${rivalName} already posted today, your move` };
    }

    // Shared references for scenarios below.
    const last = games[games.length - 1];
    const lastMy = getMyTotal(last);
    const lastTheir = getTheirTotal(last);
    const lastMargin = lastMy - lastTheir;
    const wins = games.filter(g => resultOf(g) === 'W').length;
    const losses = games.filter(g => resultOf(g) === 'L').length;
    const allMy = games.map(getMyTotal);
    const allTheir = games.map(getTheirTotal);
    const allMargins = games.map(g => getMyTotal(g) - getTheirTotal(g));
    const bestMy = Math.max(...allMy);
    const worstMy = Math.min(...allMy);
    const bestTheir = Math.max(...allTheir);
    const biggestWinMargin = Math.max(...allMargins);
    const biggestLossMargin = Math.min(...allMargins);

    // 9. 100th H2H game next
    if (games.length === 99) {
      return { kind: 'milestone', text: `👑 Game #100 vs ${rivalName} up next, legendary rivalry` };
    }
    // 10. 50th H2H game next
    if (games.length === 49) {
      return { kind: 'milestone', text: `💎 50 H2H games with ${rivalName} on deck` };
    }
    // 11. 25th H2H game next
    if (games.length === 24) {
      return { kind: 'milestone', text: `🏅 25 H2H games with ${rivalName} on deck` };
    }
    // 12. 10th H2H game next
    if (games.length === 9) {
      return { kind: 'milestone', text: `🎉 10 H2H games with ${rivalName}, double digits` };
    }

    // 13. Personal best score in last game
    if (games.length >= 4 && lastMy > 0 && lastMy === bestMy) {
      return { kind: 'win', text: `💯 Personal best vs ${rivalName} last time (${lastMy}), back it up` };
    }
    // 14. Personal worst score in last game
    if (games.length >= 4 && lastMy === worstMy) {
      return { kind: 'loss', text: `📉 Personal worst vs ${rivalName} last time (${lastMy}), find your range` };
    }
    // 15. Biggest-ever winning margin in last game
    if (games.length >= 4 && lastMargin > 0 && lastMargin === biggestWinMargin) {
      return { kind: 'win', text: `💪 Biggest win ever vs ${rivalName} (+${lastMargin}), keep stomping` };
    }
    // 16. Biggest-ever losing margin in last game
    if (games.length >= 4 && lastMargin < 0 && lastMargin === biggestLossMargin) {
      return { kind: 'loss', text: `💀 Worst loss ever vs ${rivalName} (${lastMargin}), bounce back hard` };
    }
    // 17. Rival's personal best in last game
    if (games.length >= 4 && lastTheir > 0 && lastTheir === bestTheir) {
      return { kind: 'loss', text: `⚠️ ${rivalName} dropped a personal best (${lastTheir}), answer back` };
    }

    // 18. Blowout loss last time (>= 150-pt margin)
    if (lastMargin <= -150) {
      return { kind: 'loss', text: `💥 ${Math.abs(lastMargin)}-pt blowout loss last time, get back in it` };
    }
    // 19. Blowout win last time (>= 150-pt margin)
    if (lastMargin >= 150) {
      return { kind: 'win', text: `💪 ${lastMargin}-pt blowout win last time, no mercy today` };
    }

    // 20. Just snapped a losing streak (won last after 2+ losses)
    if (curW === 1 && games.length >= 3) {
      let priorL = 0;
      for (let i = games.length - 2; i >= 0; i--) {
        if (resultOf(games[i]) === 'L') priorL++; else break;
      }
      if (priorL >= 2) {
        return { kind: 'comeback', text: `🌅 Snapped a ${priorL}-game losing streak, keep the run going` };
      }
    }
    // 21. Just snapped a winning streak (lost last after 2+ wins)
    if (curL === 1 && games.length >= 3) {
      let priorW = 0;
      for (let i = games.length - 2; i >= 0; i--) {
        if (resultOf(games[i]) === 'W') priorW++; else break;
      }
      if (priorW >= 2) {
        return { kind: 'loss', text: `🛑 ${priorW}-game win streak snapped last time, start a new one` };
      }
    }

    // 22. Series tied
    if (wins === losses && wins >= 3) {
      return { kind: 'tie', text: `⚖️ Series tied ${wins}-${losses} vs ${rivalName}, break the deadlock` };
    }
    // 23. No wins yet, ≥3 losses
    if (wins === 0 && losses >= 3) {
      return { kind: 'comeback', text: `🏆 No wins yet vs ${rivalName} (0-${losses}), get on the board` };
    }
    // 24. Still undefeated
    if (losses === 0 && wins >= 3) {
      return { kind: 'win', text: `🛡️ Undefeated vs ${rivalName} (${wins}-0), keep it spotless` };
    }
    // 25. Down 1 in the series (a win evens it)
    if (losses - wins === 1 && wins >= 2) {
      return { kind: 'comeback', text: `🎯 Down ${wins}-${losses} vs ${rivalName}, a win evens the series` };
    }
    // 26. Up 1 in the series (defend the lead)
    if (wins - losses === 1 && losses >= 2) {
      return { kind: 'win', text: `🛡️ Holding a ${wins}-${losses} edge, defend the lead today` };
    }

    // 27. Photo-finish loss (≤ 10-pt margin)
    if (lastMargin < 0 && lastMargin >= -10) {
      const m = Math.abs(lastMargin);
      return { kind: 'comeback', text: `📸 Photo finish, lost by ${m} pt${m === 1 ? '' : 's'} last time` };
    }
    // 28. Photo-finish win (≤ 10-pt margin)
    if (lastMargin > 0 && lastMargin <= 10) {
      return { kind: 'win', text: `🍀 Squeaked by, won by ${lastMargin} pt${lastMargin === 1 ? '' : 's'} last time` };
    }
    // 29. Exact tie last game
    if (lastMargin === 0) {
      return { kind: 'tie', text: `🤝 Exact tie last time (${lastMy}-${lastTheir}), settle it today` };
    }

    // 30. Tie streak of 3+
    {
      let tStreak = 0;
      for (let i = games.length - 1; i >= 0; i--) {
        if (resultOf(games[i]) === 'T') tStreak++; else break;
      }
      if (tStreak >= 3) {
        return { kind: 'tie', text: `🤝 ${tStreak} ties in a row vs ${rivalName}, somebody has to win` };
      }
    }

    // 31-32. Hot/cold form across the last 4 games
    if (games.length >= 4) {
      const lastFour = games.slice(-4);
      const wL4 = lastFour.filter(g => resultOf(g) === 'W').length;
      const lL4 = lastFour.filter(g => resultOf(g) === 'L').length;
      if (wL4 >= 3 && curW < 3) {
        return { kind: 'win', text: `🔥 Won ${wL4} of last 4 vs ${rivalName}, hot hand` };
      }
      if (lL4 >= 3 && curL < 3) {
        return { kind: 'loss', text: `🥶 Lost ${lL4} of last 4 vs ${rivalName}, find a spark` };
      }
    }

    // 33-34. Score-trend over last 5 own scores
    if (games.length >= 5) {
      const slope = linearTrend(games.slice(-5).map(getMyTotal));
      if (slope >= 10) {
        return { kind: 'win', text: `📈 Scores trending up vs ${rivalName}, momentum's with you` };
      }
      if (slope <= -10) {
        return { kind: 'loss', text: `📉 Scores trending down vs ${rivalName}, reset today` };
      }
    }

    // 35. Long gap since the last H2H game
    {
      const days = daysBetweenISO(last.date, today);
      if (Number.isFinite(days)) {
        if (days >= 21) {
          return { kind: 'milestone', text: `🌙 ${days} days since you last played ${rivalName}, welcome back` };
        }
      }
    }

    return null;
  }

  function renderRivalGrid() {
    const grid = $('#rival-grid');
    grid.innerHTML = '';
    // Alphabetical, case-insensitive: every rival list outside the Records
    // view reads ABC, so a card sits in the same place whatever the week did.
    const sorted = state.rivals.slice().sort((a, b) => compareNamesCI(a.name, b.name));

    const linked = networkLinkState().linkedRivalIds;
    sorted.forEach(r => grid.appendChild(makeRivalCard(rivalSummary(r), linked)));

    // Re-apply any in-flight sync/spinner state after the grid is rebuilt
    sorted.forEach(r => refreshRivalCardSyncUI(r.id));
  }

  function makeRivalCard(s, linkedRivalIds) {
    const r = s.rival;
    const card = el('article', {
      class: 'rival-card',
      style: `--rival-color:${r.color}`,
      'data-rival-id': r.id,
      onclick: (e) => {
        if (e.target.closest('.rival-card-edit')) return;
        if (e.target.closest('.rival-card-sync')) return;
        state.selectedRivalId = r.id;
        persistSelected();
        setView('rival');
      },
    });

    const actions = el('div', { class: 'rival-card-actions' }, [
      el('button', {
        type: 'button',
        class: 'rival-card-sync',
        title: r.maptapUsername
          ? `Sync games from maptap.gg/u/${r.maptapUsername}`
          : 'Add a MapTap username for this rival to sync',
        'aria-label': `Sync ${r.name} from MapTap`,
        html: ICON_SYNC,
        onclick: (e) => { e.stopPropagation(); syncMapTapForRival(r.id); },
      }),
      mapTapProfileLink(r.maptapUsername, r.name, {
        class: 'rival-card-maptap',
        html: ICON_EXTERNAL,
      }),
      el('button', {
        type: 'button',
        class: 'rival-card-edit',
        title: 'Edit rival',
        'aria-label': `Edit ${r.name}`,
        html: ICON_EDIT,
        onclick: (e) => { e.stopPropagation(); openRivalModal(r.id); },
      }),
    ]);

    const connected = !!(linkedRivalIds && linkedRivalIds.has(r.id));
    const head = el('div', { class: 'rival-card-head' }, [
      el('div', { class: 'rival-icon', style: `background:${r.color}33` }, r.icon),
      el('div', { class: 'rival-card-ident' }, [
        el('div', { class: 'rival-card-name' }, [
          // A real link: keyboard users reach the rival page through it, and
          // the whole card stays clickable for everyone else.
          el('a', {
            href: `#rival/${encodeURIComponent(r.id)}`,
            class: 'rival-card-link',
            'aria-label': `Open ${r.name}'s rivalry page`,
            onclick: (e) => { e.preventDefault(); e.stopPropagation(); state.selectedRivalId = r.id; persistSelected(); setView('rival'); },
          }, r.name),
          connected
            ? el('span', {
                class: 'connected-chip',
                title: `${r.name} is connected to you on the rival network`,
              }, '🔗 Connected')
            : null,
        ]),
        el('div', { class: 'rival-card-meta' },
          s.total ? `${s.total} game${s.total === 1 ? '' : 's'} played` : 'No games yet'
        ),
      ]),
      actions,
    ]);
    card.appendChild(head);

    if (s.total === 0) {
      card.appendChild(el('p', { class: 'rival-card-meta', style: 'margin-top:.4rem' },
        'Log your first game to see stats.'));
      return card;
    }

    card.appendChild(el('div', { class: 'rival-card-stats' }, [
      el('div', { class: 'rival-stat win' }, [
        el('div', { class: 'v' }, String(s.wins)),
        el('div', { class: 'k' }, 'Wins'),
      ]),
      el('div', { class: 'rival-stat loss' }, [
        el('div', { class: 'v' }, String(s.losses)),
        el('div', { class: 'k' }, 'Losses'),
      ]),
      el('div', { class: 'rival-stat tie' }, [
        el('div', { class: 'v' }, String(s.ties)),
        el('div', { class: 'k' }, 'Ties'),
      ]),
    ]));

    const pctBar = el('div', { class: 'win-pct-bar' }, [
      el('span', { style: `width:${(s.winPct * 100).toFixed(1)}%` }),
    ]);
    card.appendChild(pctBar);

    const drama = streakDrama(r.id);
    if (drama) {
      card.appendChild(el('div', { class: 'drama-callout drama-callout-' + drama.kind }, drama.text));
    }

    const foot = el('div', { class: 'rival-card-foot' });
    const formPills = el('div', { class: 'form-pills', title: 'Last 5 games (oldest → newest)' });
    s.recentForm.forEach(r => {
      formPills.appendChild(el('span', { class: 'form-pill ' + r }, r));
    });
    foot.appendChild(formPills);

    if (s.hot) {
      foot.appendChild(el('span', { class: 'streak-tag hot', title: 'Hot streak: 3+ wins in a row' },
        `🔥 ${s.streak.curMine} W streak`));
    } else if (s.streak.curMine > 0) {
      foot.appendChild(el('span', { class: 'streak-tag win' }, `+${s.streak.curMine} W`));
    } else if (s.streak.curTheirs >= 2) {
      foot.appendChild(el('span', { class: 'streak-tag loss' }, `${s.streak.curTheirs} L streak`));
    } else {
      foot.appendChild(el('span', { class: 'streak-tag', style: 'color:var(--muted)' },
        `${(s.winPct * 100).toFixed(0)}% win`));
    }
    card.appendChild(foot);

    const note = rivalryStatLine(s);
    if (note) {
      card.appendChild(el('div', { class: 'rival-card-note' }, [
        el('span', { class: 'rival-card-note-emoji', 'aria-hidden': 'true' }, note.emoji),
        el('span', { class: 'rival-card-note-text' }, note.text),
      ]));
    }

    return card;
  }

  // One quiet "fun stat" line at the foot of every rivalry card with at
  // least one H2H game. We gather EVERY candidate whose condition genuinely
  // holds for this rivalry's data, then pick one deterministically by hashing
  // (rivalId + today's ISO date) so the stat varies day-to-day and rival-to-
  // rival yet never flickers within a single day or re-render. Active win/loss
  // streaks are deliberately excluded: the foot streak-tag already states the
  // current streak, so we never repeat it here. Honesty rule: a candidate is
  // only ever in the pool when its numbers are real, so nothing shown is faked.
  function strHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function rivalryStatLine(s) {
    if (!s.total) return null;
    const games = s.games;                 // H2H games, oldest -> newest
    const cands = [];
    const add = (emoji, text) => cands.push({ emoji, text });

    // ----- shared derived values -----
    const myAvg = s.myAvgAll, theirAvg = s.theirAvgAll;
    const avgGap = Math.abs(myAvg - theirAvg);
    const last = games[games.length - 1];
    const lastDiff = last ? getMyTotal(last) - getTheirTotal(last) : 0;
    const first = games[0];
    const firstISO = first ? first.date : null;
    const daysSinceFirst = firstISO ? (daysBetweenISO(firstISO, todayISO()) || 0) : 0;

    // Per-game margins (mine - theirs) with dates.
    const margins = games.map(g => ({
      diff: getMyTotal(g) - getTheirTotal(g),
      date: g.date,
      my: getMyTotal(g),
      their: getTheirTotal(g),
    }));
    const wins = margins.filter(m => m.diff > 0);
    const losses = margins.filter(m => m.diff < 0);
    const ties = margins.filter(m => m.diff === 0);

    // Weekend vs weekday split (Sat/Sun = weekend).
    const isWeekend = (iso) => {
      const d = dayOfWeekISO(iso);
      return d === 0 || d === 6;
    };
    const weekendGames = margins.filter(m => isWeekend(m.date));
    const weekdayGames = margins.filter(m => !isWeekend(m.date));
    const weekendWins = weekendGames.filter(m => m.diff > 0).length;
    const weekdayWins = weekdayGames.filter(m => m.diff > 0).length;

    // Longest gap (in days) between consecutive meetings.
    let longestGap = 0, gapDate = null;
    for (let i = 1; i < games.length; i++) {
      const g = daysBetweenISO(games[i - 1].date, games[i].date) || 0;
      if (g > longestGap) { longestGap = g; gapDate = games[i].date; }
    }

    // Comebacks: a win that immediately follows at least two straight losses.
    let comebacks = 0;
    let lossRun = 0;
    for (const m of margins) {
      if (m.diff < 0) lossRun++;
      else { if (m.diff > 0 && lossRun >= 2) comebacks++; lossRun = 0; }
    }

    // Recent form over last 5 (newest-inclusive).
    const recentForm = s.recentForm;       // ['W','L','T',...] oldest->newest of last5
    const recentWins = recentForm.filter(r => r === 'W').length;
    const recentLosses = recentForm.filter(r => r === 'L').length;

    // Score-range spread of my totals.
    const myTotals = games.map(getMyTotal);
    const myMax = Math.max(...myTotals), myMin = Math.min(...myTotals);
    const myRange = myMax - myMin;

    // Both-high / both-low days; identical totals.
    const bothOver900 = margins.filter(m => m.my >= 900 && m.their >= 900).length;
    const bothUnder400 = margins.filter(m => m.my <= 400 && m.their <= 400).length;
    const identical = margins.filter(m => m.diff === 0 && m.my === m.their).length;
    const blowouts = margins.filter(m => Math.abs(m.diff) >= 200).length;

    // Narrowest win (smallest positive margin).
    const narrowWin = wins.length
      ? wins.reduce((a, b) => (b.diff < a.diff ? b : a))
      : null;

    // Round-tracked extras (only when geo/round data exists).
    const loc = s.locStats;                // null when no round data
    const cc = s.carryChoke;

    // ===================================================================
    //  CANDIDATE POOL (~50). Each guarded so it only enters when true.
    // ===================================================================

    // -- Result / record shape --
    if (s.wins > 0 && s.losses === 0 && s.ties === 0 && s.total >= 3)
      add('\u{1F451}', `Flawless · ${s.wins}-0 all-time vs them`);
    if (s.losses > 0 && s.wins === 0 && s.ties === 0 && s.total >= 3)
      add('\u{1F9F1}', `They own you · 0-${s.losses} all-time`);
    if (s.total >= 5 && s.winPct >= 0.7)
      add('\u{1F4AA}', `You win ${Math.round(s.winPct * 100)}% of these`);
    if (s.total >= 5 && s.winPct <= 0.3)
      add('\u{1F62C}', `You only win ${Math.round(s.winPct * 100)}% of these`);
    if (s.total >= 4 && s.wins === s.losses)
      add('⚖️', `Dead even · ${s.wins}-${s.losses} all-time`);
    if (s.ties >= 1)
      add('🤝', `${s.ties} dead-heat ${s.ties === 1 ? 'day' : 'days'} between you`);
    if (s.total >= 10)
      add('📓', `${s.total} games deep · a real rivalry now`);
    if (s.total >= 20)
      add('🏟️', `Veterans · ${s.total} head-to-heads logged`);

    // -- Margins / standout games --
    if (s.biggestWinMargin >= 150 && s.biggestWinGame)
      add('💥', `Biggest win · +${s.biggestWinMargin} on ${fmtDateShort(s.biggestWinGame.date)}`);
    if (s.biggestLossMargin >= 150 && s.biggestLossGame)
      add('🪓', `Worst loss · -${s.biggestLossMargin} on ${fmtDateShort(s.biggestLossGame.date)}`);
    if (narrowWin && narrowWin.diff <= 15)
      add('😮‍💨', `Squeaker · won by just ${narrowWin.diff} on ${fmtDateShort(narrowWin.date)}`);
    if (blowouts >= 2)
      add('💣', `${blowouts} blowout days (200+ margin)`);
    if (s.bestMine >= 850 && s.bestMineGame)
      add('🚀', `You once hit ${s.bestMine} vs them on ${fmtDateShort(s.bestMineGame.date)}`);
    if (s.worstMine <= 200 && s.worstMineGame && s.total >= 2)
      add('😵', `Your low was ${s.worstMine} on ${fmtDateShort(s.worstMineGame.date)}`);
    if (s.bestTheirs >= 850 && s.bestTheirsGame)
      add('🔥', `Their best was ${s.bestTheirs} on ${fmtDateShort(s.bestTheirsGame.date)}`);

    // -- Averages / who leads --
    if (s.total >= 4 && avgGap <= 25)
      add('🪢', `Razor thin · avg gap only ${avgGap.toFixed(1)} pts`);
    if (s.total >= 2 && avgGap >= 30) {
      const ahead = myAvg >= theirAvg;
      add('📊', ahead
        ? `You lead by ${avgGap.toFixed(1)} pts avg`
        : `Behind by ${avgGap.toFixed(1)} pts avg`);
    }
    if (s.total >= 5 && myAvg >= 800)
      add('🎯', `You average ${Math.round(myAvg)} against them`);
    if (s.total >= 5 && theirAvg >= 800)
      add('👀', `They average ${Math.round(theirAvg)} · tough out`);

    // -- Streaks (longest, historical, not the current one) --
    if (s.streak.longestMine >= 3)
      add('🌊', `Your best run · ${s.streak.longestMine} wins straight`);
    if (s.streak.longestTheirs >= 3)
      add('❄️', `Their best run · ${s.streak.longestTheirs} straight over you`);
    if (comebacks >= 1)
      add('🔄', `${comebacks} comeback win${comebacks === 1 ? '' : 's'} after losing streaks`);

    // -- Recent form --
    if (recentForm.length >= 4 && recentWins >= 3)
      add('📈', `Hot lately · ${recentWins} of last ${recentForm.length}`);
    if (recentForm.length >= 4 && recentLosses >= 3)
      add('📉', `Cold lately · lost ${recentLosses} of last ${recentForm.length}`);

    // -- Consistency --
    if (s.total >= 5 && s.consistencyMine > 0 && s.consistencyMine <= 80)
      add('📐', `Metronome · your scores swing only ±${Math.round(s.consistencyMine)}`);
    if (s.total >= 5 && s.consistencyMine >= 180)
      add('🎢', `Wild ride · your scores swing ±${Math.round(s.consistencyMine)}`);
    if (s.total >= 5 && s.consistencyTheirs >= 180)
      add('🌪️', `They're streaky · swing ±${Math.round(s.consistencyTheirs)}`);
    if (myRange >= 400 && s.total >= 3)
      add('📈', `Your range vs them: ${myMin} to ${myMax}`);

    // -- Calendar / cadence --
    if (firstISO)
      add('📅', `First clash · ${fmtDateShort(firstISO)}`);
    if (daysSinceFirst >= 30)
      add('⏳', `${daysSinceFirst} days of rivalry and counting`);
    if (daysSinceFirst >= 365)
      add('🎂', `Over a year of head-to-heads`);
    if (longestGap >= 14 && gapDate)
      add('🕳️', `Longest break · ${longestGap} days before ${fmtDateShort(gapDate)}`);
    if (s.total >= 4 && daysSinceFirst >= 7) {
      const perWeek = (s.total / (daysSinceFirst / 7));
      if (perWeek >= 1)
        add('⚡', `Pace · about ${perWeek.toFixed(1)} games a week`);
    }
    if (weekendGames.length >= 3 && weekendWins / weekendGames.length >= 0.6)
      add('🌞', `Weekend warrior · ${weekendWins}/${weekendGames.length} on weekends`);
    if (weekdayGames.length >= 3 && weekdayWins / weekdayGames.length >= 0.6)
      add('💼', `Weekday wins · ${weekdayWins}/${weekdayGames.length} Mon-Fri`);
    if (weekendGames.length >= 2 && weekdayGames.length >= 2) {
      const wWin = weekendWins / weekendGames.length;
      const dWin = weekdayWins / weekdayGames.length;
      if (Math.abs(wWin - dWin) >= 0.3)
        add('🗓️', wWin > dWin
          ? "You're better against them on weekends"
          : "You're better against them on weekdays");
    }

    // -- Same / mirror days --
    if (identical >= 1)
      add('🪞', `${identical} day${identical === 1 ? '' : 's'} you tied to the point`);
    if (bothOver900 >= 1)
      add('🌟', `${bothOver900} day${bothOver900 === 1 ? '' : 's'} you both broke 900`);
    if (bothUnder400 >= 1)
      add('💤', `${bothUnder400} rough day${bothUnder400 === 1 ? '' : 's'} you both sank under 400`);

    // -- Round-tracked extras (geo data present) --
    if (loc) {
      const myPerfRounds = loc.reduce((a, l) => a + l.myPerfects, 0);
      const theirPerfRounds = loc.reduce((a, l) => a + l.theirPerfects, 0);
      const mySubs = games.filter(hasLocs).reduce((a, g) =>
        a + g.myScores.filter(x => x < 20).length, 0);
      if (myPerfRounds >= 1)
        add('💯', `${myPerfRounds} perfect-100 round${myPerfRounds === 1 ? '' : 's'} vs them`);
      if (theirPerfRounds >= 1)
        add('🎯', `They've nailed ${theirPerfRounds} perfect-100 round${theirPerfRounds === 1 ? '' : 's'}`);
      if (mySubs >= 2)
        add('🕳️', `${mySubs} rounds you scored under 20`);

      // Per-round dominance / clutch / choke.
      const best = loc.slice().filter(l => l.total >= 3).sort((a, b) => b.winPct - a.winPct)[0];
      const worst = loc.slice().filter(l => l.total >= 3).sort((a, b) => a.winPct - b.winPct)[0];
      if (best && best.winPct >= 0.7)
        add('📍', `You dominate ${best.label} · ${Math.round(best.winPct * 100)}% won`);
      if (worst && worst.winPct <= 0.3)
        add('🚧', `${worst.label} is your weak spot vs them`);
      const strongAvg = loc.slice().sort((a, b) => b.myAvg - a.myAvg)[0];
      if (strongAvg && strongAvg.myAvg >= 70 && s.gamesWithLocsCount >= 3)
        add('🧭', `Your best round vs them is ${strongAvg.label} (${Math.round(strongAvg.myAvg)} avg)`);
      if (cc) {
        const carryIdx = cc.carryInWins.indexOf(Math.max(...cc.carryInWins));
        const chokeIdx = cc.chokeInLosses.indexOf(Math.max(...cc.chokeInLosses));
        if (cc.carryInWins[carryIdx] >= 2)
          add('🦸', `${LOC_LABELS[carryIdx]} carries most of your wins`);
        if (cc.chokeInLosses[chokeIdx] >= 2)
          add('🙅', `${LOC_LABELS[chokeIdx]} sinks most of your losses`);
      }
    }

    // -- Always-on (sparse-data safety net): these fire from a single game so
    //    even a brand-new rivalry shows a few honest, distinct candidates. --
    if (lastDiff > 0)
      add('🕑', `Last game · won by ${lastDiff} on ${fmtDateShort(last.date)}`);
    else if (lastDiff < 0)
      add('🕑', `Last game · lost by ${Math.abs(lastDiff)} on ${fmtDateShort(last.date)}`);
    else if (last)
      add('🕑', `Last game · tied ${getMyTotal(last)}-${getMyTotal(last)} on ${fmtDateShort(last.date)}`);
    if (last)
      add('🧾', `Latest scoreline · ${getMyTotal(last)}-${getMyTotal(last) - lastDiff} on ${fmtDateShort(last.date)}`);
    if (s.biggestWinGame && s.biggestWinMargin > 0 && s.biggestWinMargin < 150)
      add('💢', `Best win so far · +${s.biggestWinMargin} on ${fmtDateShort(s.biggestWinGame.date)}`);
    if (s.biggestLossGame && s.biggestLossMargin > 0 && s.biggestLossMargin < 150)
      add('😵‍💫', `Worst loss so far · -${s.biggestLossMargin} on ${fmtDateShort(s.biggestLossGame.date)}`);

    if (!cands.length) return null;

    // Deterministic rotation: index = strHash(rivalId + todayISO) % poolSize.
    // Same rival + same calendar day -> same pick (no flicker on re-render);
    // a new day or a different rival rotates to a different candidate.
    const key = (s.rival && s.rival.id ? s.rival.id : '') + '|' + todayISO();
    const idx = strHash(key) % cands.length;
    return cands[idx];
  }

  // ---------- rival detail view ----------
  function renderRival() {
    const headerHost = $('#rival-header');
    const cardsHost = $('#rival-stat-cards');
    const calloutsHost = $('#rival-callouts');
    const tableBody = $('#rival-games-table tbody');

    let rival = state.rivals.find(r => r.id === state.selectedRivalId);
    if (!rival && state.rivals.length) {
      rival = state.rivals[0];
      state.selectedRivalId = rival.id;
      persistSelected();
    }
    if (!rival) {
      headerHost.innerHTML = '';
      const emptyWrap = el('div', { class: 'empty-state', style: 'margin:0' }, [
        el('p', {}, 'Add a rival to see detailed stats.'),
        el('button', { type: 'button', class: 'btn btn-primary', style: 'margin-top:.75rem', onclick: () => openRivalModal(null) }, '+ Add rival'),
      ]);
      headerHost.appendChild(emptyWrap);
      cardsHost.innerHTML = '';
      calloutsHost.innerHTML = '';
      tableBody.innerHTML = '';
      $('#loc-section').hidden = true;
      $('#continent-section').hidden = true;
      $('#discovery-section').hidden = true;
      destroyAllCharts();
      return;
    }

    // Switching rivals should rewind the games table to page 1 — otherwise
    // a rival with fewer games leaves you on an empty out-of-range page.
    if (state.lastRenderedRivalId !== rival.id) {
      state.rivalGamesPage = 1;
      state.lastRenderedRivalId = rival.id;
    }

    const s = rivalSummary(rival);

    // header
    headerHost.innerHTML = '';
    headerHost.style.setProperty('--rival-color', rival.color);
    headerHost.appendChild(el('div', { class: 'rival-icon', style: `background:${rival.color}33` }, rival.icon));
    headerHost.appendChild(el('div', {}, [
      el('h2', {}, rival.name),
      el('div', { class: 'meta' },
        s.total
          ? `${s.total} games · ${s.wins}W ${s.losses}L ${s.ties}T · ${(s.winPct * 100).toFixed(1)}% win rate`
          + (s.rivalOnlyGames && s.rivalOnlyGames.length
              ? ` · +${s.rivalOnlyGames.length} day${s.rivalOnlyGames.length === 1 ? '' : 's'} they played without you`
              : '')
          : (s.rivalOnlyGames && s.rivalOnlyGames.length
              ? `No head-to-head games yet. ${rival.name} has played ${s.rivalOnlyGames.length} day${s.rivalOnlyGames.length === 1 ? '' : 's'} on their own.`
              : 'No games yet. Log your first one above.')
      ),
    ]));
    const actions = el('div', { class: 'rival-header-actions' });
    if (state.rivals.length > 1) {
      const switcher = el('select', {
        'aria-label': 'Switch rival',
        style: 'height:var(--ctrl-h);padding:0 .65rem;border:1px solid var(--border);border-radius:var(--ctrl-radius);background:var(--surface-2);color:var(--text);font-size:.9rem;',
        onchange: (e) => {
          state.selectedRivalId = e.target.value;
          persistSelected();
          renderRival();
        },
      });
      state.rivals
        .slice()
        .sort((a, b) => compareNamesCI(a.name, b.name))
        .forEach(r => {
          switcher.appendChild(el('option', { value: r.id, selected: r.id === rival.id || undefined }, r.name));
        });
      actions.appendChild(switcher);
    }
    const syncBtn = el('button', {
      type: 'button',
      class: 'btn btn-ghost rival-detail-sync',
      'data-rival-id': rival.id,
      title: rival.maptapUsername
        ? `Sync games from maptap.gg/u/${rival.maptapUsername}`
        : 'Add a MapTap username for this rival to sync',
      onclick: () => syncMapTapForRival(rival.id),
    }, '🔄 Sync');
    actions.appendChild(syncBtn);
    actions.appendChild(el('button', {
      type: 'button', class: 'btn btn-ghost',
      onclick: () => openRivalModal(rival.id),
    }, '✎ Edit'));
    const profileLink = mapTapProfileLink(rival.maptapUsername, rival.name, {
      class: 'btn rival-maptap-profile',
      content: '↗ MapTap',
    });
    if (profileLink) actions.appendChild(profileLink);
    headerHost.appendChild(actions);

    // Reflect any in-flight sync state on the freshly rendered button.
    refreshRivalCardSyncUI(rival.id);

    // Rival discovery sits above the stats: it is about the person, and it
    // has to render before the no-games early-returns below so a freshly
    // auto-added rival still shows their network.
    renderDiscoverySection(rival, networkLinkState().linkedRivalIds);

    // stat cards
    cardsHost.innerHTML = '';
    calloutsHost.innerHTML = '';
    if (!s.total) {
      // No head-to-head games — stat cards/charts/callouts would all be
      // empty or zeroed. Skip them and the round-by-round breakdown, but
      // still render the games table below so rival-only days (rival
      // played, user didn't) are visible.
      destroyAllCharts();
      $('#loc-section').hidden = true;
      $('#continent-section').hidden = true;
      if (!s.allGames.length) {
        tableBody.innerHTML = '';
        $('#rival-games-pagination').hidden = true;
        return;
      }
    }
    if (s.total) {

    // Cards are grouped into three clusters so the takeaway reads before the
    // raw numbers: Performance (where the rivalry stands), Momentum (which way
    // it's trending), and Key Insights (the standout swing factors). Each card
    // leads with a plain-language value; supporting figures sit in the sub.
    const perf = [];
    const momentum = [];
    const insights = [];

    // --- Performance ---
    const winPct100 = s.winPct * 100;
    const winTakeaway =
      s.winPct > 0.5 ? `Winning ${winPct100.toFixed(0)}% of meetings`
      : s.winPct < 0.5 ? `Won only ${winPct100.toFixed(1)}% of meetings`
      : 'Dead even, 50% of meetings';
    perf.push(makeStatCard('Head-to-head', winTakeaway,
      `${s.wins}W · ${s.losses}L · ${s.ties}T over ${s.total} game${s.total === 1 ? '' : 's'}`,
      s.winPct >= 0.5 ? 'is-good' : 'is-bad'));

    // Per-game point gap rather than cumulative, comparable across rivals
    // you've played different counts of games against.
    const avgDiffAll = s.total ? (s.cumDiff / s.total) : 0;
    const gapMag = Math.abs(avgDiffAll).toFixed(0);
    const gapTakeaway =
      avgDiffAll > 0.5 ? `Beating them by ${gapMag} pts per game`
      : avgDiffAll < -0.5 ? `Losing by ${gapMag} pts per game`
      : 'Scores are within a point';
    // "Scoring edge" card removed (owner request): avg margin per game and
    // the avg-score gap are the same number with opposite sign, so one card
    // covers it — the sub line carries both players' averages.
    perf.push(makeStatCard('Average margin', gapTakeaway,
      `you ${s.myAvgAll.toFixed(0)} avg · ${rival.name} ${s.theirAvgAll.toFixed(0)} avg`,
      avgDiffAll >= 0 ? 'is-good' : 'is-bad'));

    // --- Momentum ---
    const streakTakeaway =
      s.streak.curMine > 0 ? `On a ${s.streak.curMine}-game win streak`
      : s.streak.curTheirs > 0 ? `On a ${s.streak.curTheirs}-game losing streak`
      : 'No active streak';
    momentum.push(makeStatCard('Current form', streakTakeaway,
      `Longest run: ${s.streak.longestMine}W / ${s.streak.longestTheirs}L`,
      s.streak.curMine > 0 ? 'is-good' : s.streak.curTheirs > 0 ? 'is-bad' : ''));

    // Recent vs all-time average swing tells the trend story.
    const recentAvg = s.myAvg7 || s.myAvg30;
    let trendTakeaway = 'Not enough recent games yet';
    let trendMod = '';
    if (recentAvg != null) {
      const delta = recentAvg - s.myAvgAll;
      trendTakeaway =
        delta > 3 ? `Trending up, +${delta.toFixed(0)} vs your average`
        : delta < -3 ? `Trending down, ${delta.toFixed(0)} vs your average`
        : 'Holding steady near your average';
      trendMod = delta > 3 ? 'is-good' : delta < -3 ? 'is-bad' : '';
    }
    momentum.push(makeStatCard('Recent trend', trendTakeaway,
      `7d ${s.myAvg7 ? s.myAvg7.toFixed(0) : '—'} · 30d ${s.myAvg30 ? s.myAvg30.toFixed(0) : '—'} · all ${s.myAvgAll.toFixed(0)}`,
      trendMod));

    momentum.push(makeStatCard('Consistency', consistencyLabel(s.consistencyMine),
      `σ ${s.consistencyMine.toFixed(1)} of your daily total (lower is steadier)`));

    // --- Key Insights ---
    // Where the record stands against parity. The number is how many more
    // games you must WIN from here for wins to equal losses; see
    // parityOutlook in stats.js for why the old "flipped results" figure was
    // both half the real distance and not something a player can act on.
    const parity = parityOutlook(s);
    insights.push(makeStatCard(parity.title, parity.headline, parity.sub, parity.tone));

    // Main swing round: the round whose result most often decides games.
    if (s.carryChoke) {
      const swingIdx = argmax(s.carryChoke.decisive);
      if (swingIdx >= 0 && s.carryChoke.decisive[swingIdx] > 0) {
        const swingLoc = s.locStats ? s.locStats[swingIdx] : null;
        const decided = s.carryChoke.decisive[swingIdx];
        insights.push(makeStatCard('Main swing round',
          `${LOC_LABELS[swingIdx]} is the main swing round`,
          swingLoc
            ? `decided ${decided} game${decided === 1 ? '' : 's'} · ${(swingLoc.winPct * 100).toFixed(0)}% win rate there`
            : `decided ${decided} game${decided === 1 ? '' : 's'}`,
          'is-accent'));
      }
    }

    // Biggest swings combined into one insight card.
    if (s.biggestWinGame || s.biggestLossGame) {
      const swingSub = [];
      // Totals via the canonical helpers: a game may carry only round arrays
      // (no scalar myScore), which used to render "undefined–undefined".
      swingLines(s).forEach(line => swingSub.push(el('span', { class: 'sub-line' }, line)));
      const spread = (s.biggestWinGame ? s.biggestWinMargin : 0) + (s.biggestLossGame ? s.biggestLossMargin : 0);
      insights.push(makeStatCard('Biggest swings',
        `${spread}-point spread, best to worst`,
        swingSub));
    }

    // "What might have been": replay the H2H with the round multipliers
    // removed (plain sum of the 5 raw scores). Only games with both round
    // arrays can be recomputed; totals-only games are excluded.
    {
      const tracked = s.games.filter(hasLocs);
      if (tracked.length) {
        let aw = 0, al = 0, at = 0, flips = 0;
        for (const g of tracked) {
          const myRaw = g.myScores.reduce((a, v) => a + (v || 0), 0);
          const theirRaw = g.theirScores.reduce((a, v) => a + (v || 0), 0);
          const altR = myRaw > theirRaw ? 'W' : myRaw < theirRaw ? 'L' : 'T';
          if (altR === 'W') aw++; else if (altR === 'L') al++; else at++;
          if (altR !== resultOf(g)) flips++;
        }
        // Two-line sub: the real record right under the alternate one for
        // direct comparison, then the share of recomputable games whose
        // outcome differs, with the new-vs-real win rates alongside.
        const diffPct = Math.round((flips / tracked.length) * 100);
        const altRate = Math.round((aw / tracked.length) * 100);
        const realRate = Math.round(s.winPct * 100);
        const sub = [
          el('span', { class: 'sub-line' }, `(actual: ${s.wins}W · ${s.losses}L · ${s.ties}T)`),
          el('span', { class: 'sub-line' },
            `${diffPct}% of results would differ (win rate ${altRate}% vs ${realRate}% real)`),
        ];
        // Net result vs the real H2H decides the tint: more wins than the
        // real record is good for the user, fewer is bad, equal is neutral.
        const altDiff = (aw - al) - (s.wins - s.losses);
        const mod = altDiff > 0 ? 'is-good' : altDiff < 0 ? 'is-bad' : '';
        insights.push(makeStatCard('No-multiplier H2H', `${aw}W · ${al}L · ${at}T`, sub, mod));
      }
    }

    appendStatGroup(cardsHost, 'Performance', perf);
    appendStatGroup(cardsHost, 'Momentum', momentum);
    appendStatGroup(cardsHost, 'Key Insights', insights);

    // callouts
    const rivalNameSafe = escapeHtml(rival.name);
    if (s.hot) calloutsHost.appendChild(callout('good', '🔥', `Hot streak: <strong>${s.streak.curMine} wins in a row</strong> against ${rivalNameSafe}.`));
    if (s.onColdStreak) calloutsHost.appendChild(callout('bad', '❄️', `${rivalNameSafe} has won the last <strong>${s.streak.curTheirs} games</strong>. Time to bounce back.`));
    if (s.total >= 3) {
      const pb = s.games.find(g => getMyTotal(g) === s.bestMine);
      if (pb) calloutsHost.appendChild(callout('good', '⭐', `Personal best <strong>${s.bestMine}</strong> set vs ${rivalNameSafe} on ${shortDate(pb.date)}.`));
    }
    } // end if (s.total)
    // games table (most recent first), paginated. Use the unfiltered list
    // so rival-only days show up here even though they're excluded from
    // the W/L stats above — the user wants to see their rival's activity
    // even when they didn't play themselves.
    tableBody.innerHTML = '';
    const allGames = s.allGames.slice().reverse();
    const total = allGames.length;
    const size = state.rivalGamesPageSize;
    const totalPages = size === 0 ? 1 : Math.max(1, Math.ceil(total / size));
    if (state.rivalGamesPage > totalPages) state.rivalGamesPage = totalPages;
    if (state.rivalGamesPage < 1) state.rivalGamesPage = 1;
    const startIdx = size === 0 ? 0 : (state.rivalGamesPage - 1) * size;
    const endIdx = size === 0 ? total : Math.min(total, startIdx + size);
    const pageGames = allGames.slice(startIdx, endIdx);

    renderRivalGamesPagination(total, totalPages, startIdx, endIdx);

    pageGames.forEach(g => {
      const r = resultOf(g);
      const meHere = iPlayed(g);
      const themHere = theyPlayed(g);
      const myT = meHere ? getMyTotal(g) : null;
      const theirT = themHere ? getTheirTotal(g) : null;
      const diff = (meHere && themHere) ? (myT - theirT) : null;
      tableBody.appendChild(el('tr', { class: r ? '' : 'row-one-sided' }, [
        el('td', {}, shortDate(g.date)),
        scoreCell(meHere, myT,
          Array.isArray(g.myScores) ? `Rounds: ${g.myScores.join(' / ')}` : (meHere ? '' : 'You didn\'t play this day'),
          state.myMapTap, 'your'),
        scoreCell(themHere, theirT,
          Array.isArray(g.theirScores) ? `Rounds: ${g.theirScores.join(' / ')}` : '',
          rival.maptapUsername, `${rival.name}'s`),
        diff === null
          ? el('td', { class: 'delta-zero', title: 'Only one side played' }, '—')
          : el('td', { class: diff > 0 ? 'delta-pos' : diff < 0 ? 'delta-neg' : 'delta-zero' },
              (diff > 0 ? '+' : '') + diff),
        el('td', { class: 'rounds-cell' }, [makeRoundDots(g)]),
        el('td', {}, [el('span', {
          class: 'result-badge ' + (r || 'NA'),
          title: r ? '' : 'Only one side played',
        }, r || '—')]),
        noteCell(g),
        shareCell(g, rival),
        deleteCell(g),
      ]));
    });

    if (s.total) {
      // charts (defer one tick to ensure canvases are visible)
      requestAnimationFrame(() => renderCharts(s));

      // Per-location section (handles its own visibility based on data presence)
      renderLocationSection(s);
      renderContinentSection(s);
      renderCalendarHeatmap(s);
    } else {
      destroyAllCharts();
      $('#loc-section').hidden = true;
      $('#continent-section').hidden = true;
    }
  }

  // ---------- calendar heatmap ----------
  // Shows every day from the relationship start (or 18 months back, whichever
  // is more recent) to today. Cells are coloured by game result:
  //   Win  → --good    Loss → --bad    Tie → --tie    No game → --surface-2
  // When multiple games fall on the same day the net result is used:
  //   more wins than losses → W, more losses than wins → L, otherwise T.
  // Skipped entirely when the rival has fewer than 5 games (too sparse to read).
  const HEATMAP_MOBILE_WEEKS = 26;

  // Pure week walk for the calendar heatmap: from the Sunday on or before
  // max(firstGameISO, ~18 months before today) up to today, as arrays of
  // local ISO dates, one per week column. Every date goes through localISO
  // so UTC+ timezones neither gain a blank leading week nor lose today.
  function buildHeatmapWeeks(firstGameISO, today) {
    const maxStartISO = addDaysISO(today, -(18 * 30 + 15)); // ~18 months back
    const startCandidateISO = firstGameISO > maxStartISO ? firstGameISO : maxStartISO;
    // Snap back to Sunday with the timezone-free helper. This used to build a
    // local Date and walk it with setDate(), which breaks in every zone whose
    // DST change happens AT midnight (America/Santiago, America/Havana,
    // Asia/Beirut, Atlantic/Azores, Africa/Cairo): the cursor lands on 01:00
    // on the spring-forward day and stays an hour ahead for the rest of the
    // year, so `cur <= end` is false on the last day and TODAY never gets a
    // cell. The existing timezone tests all pin zones whose DST changes at
    // 02:00 or 03:00, which is why they pass.
    const startISO = addDaysISO(startCandidateISO, -dayOfWeekISO(startCandidateISO));

    const weeks = [];
    let week = [];
    let iso = startISO;
    while (iso <= today) {
      if (dayOfWeekISO(iso) === 0 && week.length > 0) { weeks.push(week); week = []; }
      week.push(iso);
      iso = addDaysISO(iso, 1);
    }
    if (week.length > 0) weeks.push(week);
    return { weeks, startISO };
  }

  function renderCalendarHeatmap(s) {
    const section = $('#heatmap-section');
    const gridEl = $('#heatmap-grid');
    const monthEl = $('#heatmap-month-labels');
    const subEl = $('#heatmap-section-sub');
    const legendEl = $('#heatmap-legend');

    if (s.total < 5) {
      section.hidden = true;
      gridEl.innerHTML = '';
      monthEl.innerHTML = '';
      legendEl.innerHTML = '';
      return;
    }
    // Reveal the section now (instead of at the end) so we can measure the
    // wrap's real clientWidth below. Hidden elements report clientWidth = 0,
    // which would force the cell-size computation back to the minimum.
    section.hidden = false;

    const today = todayISO();
    // Dates are validated at load and import, but a record written by an
    // older build can still carry one that does not parse: skip those here
    // rather than throw inside toISOString and lose the rest of renderRival.
    const datedGames = s.games.filter(g => isValidISODate(g.date));
    if (!datedGames.length) {
      section.hidden = true;
      gridEl.innerHTML = '';
      monthEl.innerHTML = '';
      legendEl.innerHTML = '';
      return;
    }

    // Build a map: date → net result. Null prototype: dates come verbatim
    // from storage, so a '__proto__' date must land as a key, not as the
    // object's prototype.
    const dayMap = Object.create(null);
    for (const g of datedGames) {
      const r = resultOf(g);
      if (!dayMap[g.date]) dayMap[g.date] = { W: 0, L: 0, T: 0 };
      dayMap[g.date][r]++;
    }
    function netResult(counts) {
      if (counts.W > counts.L) return 'W';
      if (counts.L > counts.W) return 'L';
      return 'T';
    }
    function tooltipText(iso, counts) {
      const r = netResult(counts);
      const label = r === 'W' ? 'Win' : r === 'L' ? 'Loss' : 'Tie';
      const gamesOnDay = datedGames.filter(g => g.date === iso);
      if (gamesOnDay.length === 1) {
        const g = gamesOnDay[0];
        return `${iso}: ${label} ${getMyTotal(g)}–${getTheirTotal(g)}`;
      }
      const totals = gamesOnDay.map(g => `${getMyTotal(g)}–${getTheirTotal(g)}`).join(', ');
      return `${iso}: ${label} (${gamesOnDay.length} games: ${totals})`;
    }

    // Phones get the last 26 weeks so a cell stays at least ~10 px; wider
    // screens get the full span (18 months, or from the first game).
    const scrollWrap = gridEl.parentElement;
    const wrapWidth = (scrollWrap && scrollWrap.clientWidth) || 0;
    const narrow = wrapWidth > 0 && wrapWidth < 520;
    let { weeks, startISO } = buildHeatmapWeeks(datedGames[0].date, today);
    if (narrow && weeks.length > HEATMAP_MOBILE_WEEKS) {
      weeks = weeks.slice(-HEATMAP_MOBILE_WEEKS);
      startISO = weeks[0][0];
    }

    // Compute column widths for month label placement.
    // For each week col, record the ISO of the first day so we can detect
    // month changes and place labels above the right column.
    const monthLabelItems = []; // { colIdx, label }
    let lastMonth = -1;
    for (let wi = 0; wi < weeks.length; wi++) {
      const firstDay = parseDateISO(weeks[wi][0]);
      if (firstDay.month !== lastMonth) {
        lastMonth = firstDay.month;
        const mo = formatDate(weeks[wi][0], 'short').replace(/\s.*$/, '');
        monthLabelItems.push({ colIdx: wi, label: mo });
      }
    }

    // Grid sizing strategy: let CSS do it. Columns are `1fr` so the grid
    // stretches to fill its container's width, and cells use `aspect-ratio: 1`
    // (see styles.css `#heatmap-grid .heatmap-cell`) so they stay square at
    // whatever width the column gives them. Row heights flow from the cell
    // heights — no JS measurement required.
    const GAP = 2; // px

    // Month labels row — same column template as the grid below so labels
    // align with their week columns.
    monthEl.innerHTML = '';
    monthEl.style.cssText =
      `display:grid;grid-template-columns:repeat(${weeks.length},1fr);` +
      `gap:0 ${GAP}px;margin-bottom:2px;height:16px;position:relative;`;
    for (const { colIdx, label } of monthLabelItems) {
      const span = el('span', {
        class: 'heatmap-month-lbl',
        style: `grid-column:${colIdx + 1};font-size:0.65rem;color:var(--muted-2);` +
               `white-space:nowrap;line-height:16px;`,
      }, label);
      monthEl.appendChild(span);
    }

    // Build the grid: 7 rows × N week-cols. CSS grid row = day-of-week
    // (row 1=Sun, row 7=Sat). Columns are 1fr so the grid fills the wrap
    // width; cell aspect-ratio: 1 (from CSS) keeps the squares square.
    gridEl.innerHTML = '';
    gridEl.style.cssText =
      `display:grid;` +
      `grid-template-columns:repeat(${weeks.length},1fr);` +
      `gap:${GAP}px;` +
      `width:100%;`;
    // One tab stop for the whole calendar, not one per day: this grid is up to
    // 80 weeks wide on a desktop (about 560 cells), and putting every cell in
    // the tab order would make crossing the widget a few hundred key presses.
    // Arrow keys move within it, which is the roving-tabindex pattern.
    gridEl.setAttribute('role', 'group');
    gridEl.setAttribute('aria-label', 'Daily results calendar. Use the arrow keys to move between days.');
    // (col,row) -> cell, so an arrow key can find its neighbour without
    // depending on DOM order, which is week-major and has padding cells in it.
    const cellAt = new Map();
    const cellKey = (col, row) => `${col}:${row}`;

    // The live region under the grid already exists for taps (hover tooltips do
    // not exist on a touch screen). Keyboard activation writes to the same
    // node rather than inventing a second announcement channel.
    const announceDay = (text) => {
      let tip = $('#heatmap-tap-tip');
      if (!tip) {
        tip = el('div', { id: 'heatmap-tap-tip', class: 'heatmap-tap-tip', role: 'status', 'aria-live': 'polite' });
        gridEl.parentElement.appendChild(tip);
      }
      tip.textContent = text;
    };

    for (let wi = 0; wi < weeks.length; wi++) {
      const days = weeks[wi]; // array of ISO strings (1–7 items)
      // First week may start after Sunday if snap didn't land on one
      // (it always should, but guard anyway).
      const firstDow = dayOfWeekISO(days[0]);
      // Insert empty filler cells for missing leading days.
      for (let pad = 0; pad < firstDow; pad++) {
        const empty = el('span', {
          class: 'heatmap-cell heatmap-empty',
          // Padding before the first Sunday: no day, nothing to announce.
          'aria-hidden': 'true',
          style: `grid-column:${wi + 1};grid-row:${pad + 1};`,
        });
        gridEl.appendChild(empty);
      }
      for (let di = 0; di < days.length; di++) {
        const iso = days[di];
        const dow = dayOfWeekISO(iso);
        const counts = dayMap[iso];
        const cls = counts ? 'heatmap-cell heatmap-' + netResult(counts) : 'heatmap-cell heatmap-none';
        const title = counts ? tooltipText(iso, counts) : iso;
        const cell = el('span', {
          class: cls,
          title,
          // The same sentence the tooltip and the tap tip use. Without it a
          // screen reader reaches a coloured span with no text at all: `title`
          // is not reliably announced, and the colour is not text.
          'aria-label': title,
          role: 'button',
          tabindex: '-1',
          'data-col': String(wi + 1),
          'data-row': String(dow + 1),
          style: `grid-column:${wi + 1};grid-row:${dow + 1};`,
          // Hover tooltips do not exist on touch screens: a tap writes the
          // same text into the live region under the grid. Enter and Space do
          // the same thing for a keyboard, through the same helper.
          onclick: () => announceDay(title),
          onkeydown: (ev) => {
            if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Spacebar') {
              ev.preventDefault();
              announceDay(title);
            }
          },
        });
        cellAt.set(cellKey(wi + 1, dow + 1), cell);
        gridEl.appendChild(cell);
      }
    }

    // Roving tabindex: exactly one cell is tabbable at a time. Seed it on the
    // most recent day, which is the one a reader almost always wants first.
    const focusables = [...cellAt.values()];
    let roving = focusables[focusables.length - 1] || null;
    if (roving) roving.setAttribute('tabindex', '0');

    const moveTo = (cell) => {
      if (!cell || cell === roving) return;
      if (roving) roving.setAttribute('tabindex', '-1');
      roving = cell;
      roving.setAttribute('tabindex', '0');
      roving.focus();
    };

    gridEl.onkeydown = (ev) => {
      const from = ev.target;
      if (!from || !from.getAttribute || from.getAttribute('role') !== 'button') return;
      const col = Number(from.getAttribute('data-col'));
      const row = Number(from.getAttribute('data-row'));
      // Left/Right walk the calendar a week at a time (a column is a week);
      // Up/Down walk within the week. Home/End jump to the ends of the run.
      const step = {
        ArrowLeft: [col - 1, row], ArrowRight: [col + 1, row],
        ArrowUp: [col, row - 1], ArrowDown: [col, row + 1],
      }[ev.key];
      if (step) {
        const next = cellAt.get(cellKey(step[0], step[1]));
        if (next) { ev.preventDefault(); moveTo(next); }
        return;
      }
      if (ev.key === 'Home') { ev.preventDefault(); moveTo(focusables[0]); }
      if (ev.key === 'End') { ev.preventDefault(); moveTo(focusables[focusables.length - 1]); }
    };

    // Clicking a day makes it the tabbable one, so Tab then arrows continue
    // from where the pointer left off rather than jumping back to the end.
    gridEl.onfocusin = (ev) => {
      const t = ev.target;
      if (t && t.getAttribute && t.getAttribute('role') === 'button' && t !== roving) {
        if (roving) roving.setAttribute('tabindex', '-1');
        roving = t;
        roving.setAttribute('tabindex', '0');
      }
    };

    // Total days spanned (for the sub label)
    const totalDays = daysBetweenISO(startISO, today) + 1;
    const gameDays = Object.keys(dayMap).length;
    subEl.textContent = `${s.total} game${s.total === 1 ? '' : 's'} on ${gameDays} day${gameDays === 1 ? '' : 's'}`;

    // Legend
    legendEl.innerHTML = '';
    const legendItems = [
      { cls: 'heatmap-W', label: 'Win' },
      { cls: 'heatmap-L', label: 'Loss' },
      { cls: 'heatmap-T', label: 'Tie' },
      { cls: 'heatmap-none', label: 'No game' },
    ];
    for (const { cls, label } of legendItems) {
      legendEl.appendChild(el('span', { class: 'heatmap-legend-item' }, [
        el('span', { class: 'heatmap-cell ' + cls, 'aria-hidden': 'true' }),
        el('span', { class: 'heatmap-legend-lbl' }, label),
      ]));
    }
  }

  function renderContinentSection(s) {
    const section = $('#continent-section');
    const grid = $('#continent-grid');
    const insightWrap = $('#continent-insight-groups');
    const sub = $('#continent-section-sub');
    const { rows, totalRounds } = continentBreakdown(s.games);

    if (!rows.length) {
      section.hidden = true;
      grid.innerHTML = '';
      if (insightWrap) insightWrap.innerHTML = '';
      return;
    }
    section.hidden = false;
    const gamesWithGeo = s.games.filter(g => Array.isArray(g.cities) && g.cities.length === N_LOCS).length;
    const total = s.games.length;
    const missing = total - gamesWithGeo;
    sub.textContent = continentSubText(totalRounds, rows.length, missing);

    renderContinentInsights(rows);

    grid.innerHTML = '';
    for (const r of rows) {
      const meta = CONTINENT_META[r.continent] || CONTINENT_META['Other'];
      const winPctLabel = (r.winPct * 100).toFixed(0) + '%';
      const winPctClass = r.winPct > 0.5 ? 'good' : r.winPct < 0.5 ? 'bad' : '';
      grid.appendChild(el('article', {
        class: 'continent-card',
        style: `--cont-color:${meta.color}`,
        title: `${r.continent}: ${r.rounds} rounds`,
      }, [
        el('header', { class: 'continent-head' }, [
          el('span', { class: 'continent-icon' }, meta.icon),
          el('span', { class: 'continent-name' }, r.continent),
          el('span', { class: 'continent-rounds' }, `${r.rounds} ${r.rounds === 1 ? 'round' : 'rounds'}`),
        ]),
        el('div', { class: 'continent-scores' }, [
          // Winner's avg renders green, loser's red; a tie leaves both
          // neutral. Compared per continent, not overall.
          el('div', { class: 'col me' }, [
            el('div', { class: 'k' }, 'You avg'),
            el('div', {
              class: 'v' + (r.myAvg > r.theirAvg ? ' is-win' : r.myAvg < r.theirAvg ? ' is-lose' : ''),
            }, r.myAvg.toFixed(1)),
          ]),
          el('div', { class: 'col them' }, [
            el('div', { class: 'k', title: `${s.rival.name} avg` }, `${s.rival.name} avg`),
            el('div', {
              class: 'v' + (r.theirAvg > r.myAvg ? ' is-win' : r.theirAvg < r.myAvg ? ' is-lose' : ''),
            }, r.theirAvg.toFixed(1)),
          ]),
        ]),
        el('div', { class: 'continent-record' }, [
          el('span', { class: 'gw' }, `${r.myWins}W`),
          ' · ',
          el('span', { class: 'gl' }, `${r.theirWins}L`),
          ' · ',
          el('span', { class: 'gt' }, `${r.ties}T`),
          `  ·  Δ ${r.avgDiff >= 0 ? '+' : ''}${r.avgDiff.toFixed(1)} per round  ·  best ${r.myBest}`,
        ]),
        el('div', { class: 'continent-winbar' }, [
          el('span', { style: `width:${(r.winPct * 100).toFixed(1)}%` }),
        ]),
        el('span', { class: 'continent-winpct ' + winPctClass }, `Round win rate ${winPctLabel}`),
      ]));
    }
  }

  // "15 rounds across 6 continents · 1 game without geo data (re-sync to
  // backfill)". Written around the count so no verb has to agree with it.
  function continentSubText(totalRounds, continents, missing) {
    return `${countNoun(totalRounds, 'round')} across ${countNoun(continents, 'continent')}` +
      (missing > 0 ? ` · ${countNoun(missing, 'game')} without geo data (re-sync to backfill)` : '');
  }

  // Story-first headlines above the continent cards. Surfaces the standout
  // narratives (fortress, trouble spot, biggest gap, most-contested) so users
  // grasp the geographic story before scanning the per-continent stats below.
  // Reuses the insightGroup() pattern for visual consistency with the
  // round-by-round redesign. Continents with too few rounds are excluded from
  // the "best/worst win rate" picks so a single lucky round can't headline.
  function renderContinentInsights(rows) {
    const wrap = $('#continent-insight-groups');
    if (!wrap) return;
    wrap.innerHTML = '';
    const groups = [];
    const MIN_ROUNDS = 5;
    const eligible = rows.filter(r => r.rounds >= MIN_ROUNDS);

    if (eligible.length) {
      // Fortress: best win rate among continents with enough rounds.
      const fortress = eligible.slice().sort((a, b) => b.winPct - a.winPct)[0];
      if (fortress.winPct > 0.5) {
        groups.push(insightGroup('good', 'Fortress',
          `<strong>${fortress.continent}</strong> is your fortress · <strong>${(fortress.winPct * 100).toFixed(0)}%</strong> of rounds won`,
          [
            `${fortress.myWins}/${fortress.rounds} rounds`,
            `Avg ${fortress.myAvg.toFixed(0)} vs ${fortress.theirAvg.toFixed(0)}`,
          ]));
      }

      // Trouble: worst win rate (skip if it's the same continent as fortress).
      const trouble = eligible.slice().sort((a, b) => a.winPct - b.winPct)[0];
      if (trouble.winPct < 0.5 && trouble.continent !== fortress.continent) {
        groups.push(insightGroup('bad', 'Trouble spot',
          `<strong>${trouble.continent}</strong> is where you struggle · <strong>${(trouble.winPct * 100).toFixed(0)}%</strong> of rounds won`,
          [
            `${trouble.myWins}/${trouble.rounds} rounds`,
            `Avg ${trouble.myAvg.toFixed(0)} vs ${trouble.theirAvg.toFixed(0)}`,
          ]));
      }
    }

    // Biggest gap: largest absolute average margin per round, any round count,
    // so even a sparse-but-lopsided continent gets a mention.
    const byGap = rows.slice().sort((a, b) => Math.abs(b.avgDiff) - Math.abs(a.avgDiff))[0];
    if (byGap && Math.abs(byGap.avgDiff) >= 3) {
      const ahead = byGap.avgDiff > 0;
      groups.push(insightGroup(ahead ? 'good' : 'bad', 'Biggest gap',
        ahead
          ? `You outscore them by <strong>${byGap.avgDiff.toFixed(0)}</strong> per round in <strong>${byGap.continent}</strong>`
          : `They outscore you by <strong>${(-byGap.avgDiff).toFixed(0)}</strong> per round in <strong>${byGap.continent}</strong>`,
        [`${byGap.rounds} rounds`, `Avg ${byGap.myAvg.toFixed(0)} vs ${byGap.theirAvg.toFixed(0)}`]));
    }

    // Most-contested: most rounds played, framed as the battleground.
    const contested = rows.slice().sort((a, b) => b.rounds - a.rounds)[0];
    if (contested && rows.length > 1) {
      groups.push(insightGroup('warn', 'Most contested',
        `<strong>${contested.continent}</strong> is your busiest battleground · <strong>${contested.rounds}</strong> rounds`,
        [
          `${contested.myWins}W · ${contested.theirWins}L · ${contested.ties}T`,
          `${(contested.winPct * 100).toFixed(0)}% win rate`,
        ]));
    }

    // Keep it scannable: at most three headlines, prioritized as built.
    const built = groups.filter(Boolean).slice(0, 3);
    built.forEach(g => wrap.appendChild(g));
    wrap.hidden = built.length === 0;
  }

  // σ of the DAILY TOTAL (0-1000): the old 10/20 cut-offs were round-score
  // numbers, so every real history read "Streaky". Across the owner's data
  // a typical rivalry sits around σ 70; these bands put it in the middle.
  function consistencyLabel(sigma) {
    if (!Number.isFinite(sigma)) return 'Not enough games yet';
    if (sigma < 60) return 'Very steady scorer';
    if (sigma < 110) return 'Fairly consistent scorer';
    return 'Streaky, high-variance scorer';
  }

  // The two "Biggest swings" lines, or fewer when a side is missing.
  function swingLines(s) {
    const out = [];
    if (s.biggestWinGame) {
      const g = s.biggestWinGame;
      out.push(`Best win +${s.biggestWinMargin} (${getMyTotal(g)}–${getTheirTotal(g)} on ${shortDate(g.date)})`);
    }
    if (s.biggestLossGame) {
      const g = s.biggestLossGame;
      out.push(`Worst loss −${s.biggestLossMargin} (${getMyTotal(g)}–${getTheirTotal(g)} on ${shortDate(g.date)})`);
    }
    return out;
  }

  function makeStatCard(label, value, sub, mod) {
    return el('div', { class: 'stat-card ' + (mod || '') }, [
      el('div', { class: 'label' }, label),
      el('div', { class: 'value' }, String(value)),
      sub ? el('div', { class: 'sub' }, sub) : null,
    ]);
  }

  // Appends a titled cluster of stat cards (Performance / Momentum / Key
  // Insights). The cards keep the .stat-cards grid mechanics; the group adds a
  // small header above them. Empty groups render nothing.
  function appendStatGroup(host, title, cards) {
    if (!cards.length) return;
    host.appendChild(el('div', { class: 'stat-card-group' }, [
      el('div', { class: 'stat-card-group-title' }, title),
      el('div', { class: 'stat-cards' }, cards),
    ]));
  }

  function callout(kind, icon, html) {
    return el('div', { class: 'callout ' + kind }, [
      el('span', { class: 'ic' }, icon),
      el('span', { class: 'txt', html }),
    ]);
  }

  function makeRoundDots(g) {
    const wrap = el('span', { class: 'round-dots' });
    if (!hasLocs(g)) {
      // Either an older totals-only import or a one-sided sync (only the
      // rival or only the user played). Use the dot row purely as a
      // placeholder — we can't render a comparison without both sides.
      const tip = iPlayed(g) && !theyPlayed(g) ? 'They didn\'t play this day'
                : theyPlayed(g) && !iPlayed(g) ? 'You didn\'t play this day'
                : 'No round data';
      for (let i = 0; i < N_LOCS; i++) {
        wrap.appendChild(el('span', { class: 'round-dot empty', title: tip }));
      }
      return wrap;
    }
    for (let i = 0; i < N_LOCS; i++) {
      const m = g.myScores[i] || 0;
      const t = g.theirScores[i] || 0;
      const r = resultLoc(m, t);
      wrap.appendChild(el('span', {
        class: 'round-dot ' + r,
        title: `${LOC_LABELS[i]} (×${WEIGHTS[i]}): you ${m}, them ${t}`,
      }));
    }
    return wrap;
  }

  // ---------- location breakdown ----------

  function renderLocationSection(s) {
    const section = $('#loc-section');
    if (!s.locStats || !s.gamesWithLocsCount) {
      section.hidden = true;
      destroyChart('locWinrate');
      return;
    }
    section.hidden = false;
    $('#loc-section-sub').textContent =
      `${s.gamesWithLocsCount}/${s.total} games have round-by-round data` +
      (s.gamesWithLocsCount === s.total ? '' : ' (older games skipped)');

    renderInsightGroups(s);
    renderLocationCards(s);
    renderHeatmap(s);
    requestAnimationFrame(() => renderLocationCharts(s));
  }

  // Builds one insight group: a category title, a lead headline (plain
  // language, big), and a row of smaller supporting stat chips. Returns null
  // when there's no headline to show so the caller can skip the whole group.
  function insightGroup(kind, title, headline, supports) {
    if (!headline) return null;
    const chips = (supports || []).filter(Boolean).map(t =>
      el('span', { class: 'lig-stat' }, [el('span', { html: t })]));
    return el('div', { class: 'loc-insight-group ' + kind }, [
      el('div', { class: 'lig-title' }, title),
      el('div', { class: 'lig-headline', html: headline }),
      chips.length ? el('div', { class: 'lig-stats' }, chips) : null,
    ]);
  }

  function renderInsightGroups(s) {
    const wrap = $('#loc-insight-groups');
    wrap.innerHTML = '';
    const groups = [];

    // Strengths — best round by win rate, anchored to the avg-best round.
    if (s.bestRoundWinPct && s.bestRoundWinPct.total >= 2) {
      const b = s.bestRoundWinPct;
      groups.push(insightGroup('good', 'Strengths',
        `<strong>${b.label}</strong> is your power round · <strong>${(b.winPct * 100).toFixed(0)}%</strong> win rate`,
        [
          `Won ${b.myWins}/${b.total}`,
          `Avg ${b.myAvg.toFixed(1)} vs ${b.theirAvg.toFixed(1)}`,
          s.strongest && s.strongest.locIdx !== b.locIdx
            ? `Highest avg: ${s.strongest.label} (${s.strongest.myAvg.toFixed(1)})` : null,
          (s.myTotalPerfects > 0) ? `${s.myTotalPerfects} perfect 100s` : null,
        ]));
    }

    // Weaknesses — lowest win-rate round (skip if it's the same as strongest).
    if (s.worstRoundWinPct && s.worstRoundWinPct.total >= 2 &&
        s.worstRoundWinPct !== s.bestRoundWinPct) {
      const w = s.worstRoundWinPct;
      groups.push(insightGroup('bad', 'Weaknesses',
        `<strong>${w.label}</strong> is your weak spot · <strong>${(w.winPct * 100).toFixed(0)}%</strong> win rate`,
        [
          `Won ${w.myWins}/${w.total}`,
          `Avg ${w.myAvg.toFixed(1)} vs ${w.theirAvg.toFixed(1)}`,
          s.weakest && s.weakest.locIdx !== w.locIdx
            ? `Lowest avg: ${s.weakest.label} (${s.weakest.myAvg.toFixed(1)})` : null,
        ]));
    }

    // Volatility — steadiest vs swingiest round by my σ.
    if (s.locStats && s.locStats.length) {
      const byVol = s.locStats.filter(l => l.total >= 3)
        .slice().sort((a, b) => b.myConsistency - a.myConsistency);
      if (byVol.length >= 2) {
        const swing = byVol[0];
        const steady = byVol[byVol.length - 1];
        groups.push(insightGroup('warn', 'Volatility',
          `<strong>${swing.label}</strong> is your swingiest round · σ <strong>${swing.myConsistency.toFixed(1)}</strong>`,
          [
            `Steadiest: ${steady.label} (σ ${steady.myConsistency.toFixed(1)})`,
            `${swing.label} range ${swing.myWorst}–${swing.myBest}`,
          ]));
      }
    }

    // Clutch / choke — which round carries wins vs sinks losses.
    if (s.carryChoke) {
      const carryIdx = argmax(s.carryChoke.carryInWins);
      const chokeIdx = argmax(s.carryChoke.chokeInLosses);
      const decisiveIdx = argmax(s.carryChoke.decisive);
      const carryN = carryIdx >= 0 ? s.carryChoke.carryInWins[carryIdx] : 0;
      const chokeN = chokeIdx >= 0 ? s.carryChoke.chokeInLosses[chokeIdx] : 0;
      let headline = null;
      if (carryN >= 2) {
        headline = `<strong>${LOC_LABELS[carryIdx]}</strong> is your clutch round · carried <strong>${carryN}</strong> wins`;
      } else if (chokeN >= 2) {
        headline = `<strong>${LOC_LABELS[chokeIdx]}</strong> is your choke round · sank <strong>${chokeN}</strong> losses`;
      }
      groups.push(insightGroup('', 'Clutch / choke', headline, [
        chokeN >= 1 && chokeIdx >= 0
          ? `Choke: ${LOC_LABELS[chokeIdx]} sank ${chokeN} losses` : null,
        decisiveIdx >= 0
          ? `Most decisive: ${LOC_LABELS[decisiveIdx]} (${s.carryChoke.decisive[decisiveIdx]} games)` : null,
      ]));
    }

    const built = groups.filter(Boolean);
    built.forEach(g => wrap.appendChild(g));
    wrap.hidden = built.length === 0;
  }

  function argmax(arr) {
    let best = -Infinity, idx = -1;
    for (let i = 0; i < arr.length; i++) if (arr[i] > best) { best = arr[i]; idx = i; }
    return idx;
  }

  // Soft accent palette per round (visual anchor across radar / cards / dots)
  const LOC_COLORS = ['#60a5fa', '#22d3ee', '#a855f7', '#f97316', '#f43f5e'];

  function renderLocationCards(s) {
    const grid = $('#loc-card-grid');
    grid.innerHTML = '';
    // Subtle per-card background tint keyed to win rate: the round with the
    // highest rate trends green, the lowest red, linearly interpolated
    // between this rival's extremes (same red/green endpoints as heatColor,
    // at low alpha). Skipped when all five rates are equal — no signal.
    const pcts = s.locStats.map(l => l.winPct);
    const minP = Math.min(...pcts);
    const span = Math.max(...pcts) - minP;
    s.locStats.forEach(loc => {
      let tint = '';
      if (span > 0.001) {
        const t = (loc.winPct - minP) / span;
        const r = Math.round(248 + (74 - 248) * t);
        const g = Math.round(113 + (222 - 113) * t);
        const b = Math.round(113 + (128 - 113) * t);
        tint = `--loc-tint:rgba(${r},${g},${b},0.1);`;
      }
      const card = el('div', {
        class: 'loc-card',
        style: `--loc-color:${LOC_COLORS[loc.locIdx]};${tint}`,
        title: `${loc.name} · ×${loc.weight} weight`,
      }, [
        el('div', { class: 'lc-label' }, `${loc.label} · ×${loc.weight}`),
        el('div', { class: 'lc-avg', title: 'Your average raw score' }, loc.myAvg.toFixed(1)),
        el('div', { class: 'lc-avg-them', title: `${s.rival.name}'s average raw score` },
          `vs ${loc.theirAvg.toFixed(1)}`),
        el('div', { class: 'lc-rate' }, [
          'Win rate',
          el('strong', {}, `${(loc.winPct * 100).toFixed(0)}%`),
          el('div', { class: 'lc-pct-bar' }, [el('span', { style: `width:${(loc.winPct * 100).toFixed(1)}%` })]),
        ]),
        el('div', { class: 'lc-record' },
          `Best ${loc.myBest} · σ ${loc.myConsistency.toFixed(1)}`),
        el('div', { class: 'lc-record' },
          `${loc.myWins}W · ${loc.theirWins}L · ${loc.ties}T`),
      ]);
      grid.appendChild(card);
    });
  }

  function renderHeatmap(s) {
    const wrap = $('#loc-heatmap');
    wrap.innerHTML = '';
    const recent = s.games.slice(-10).filter(hasLocs);
    if (!recent.length) {
      wrap.innerHTML = '<p style="color:var(--muted);font-size:.85rem;text-align:center;padding:.6rem 0;">No round-by-round games yet.</p>';
      return;
    }

    // header row
    const header = el('div', { class: 'heatmap-row is-header' }, [
      el('span', { class: 'heatmap-rowlabel' }, 'Game'),
      ...LOC_LABELS.map(l => el('span', {}, l)),
      el('span', { class: 'heatmap-totalcol', style: 'background:transparent;padding:0' }, 'Total'),
    ]);
    wrap.appendChild(header);

    // newest at top
    recent.slice().reverse().forEach(g => {
      const row = el('div', { class: 'heatmap-row' });
      // Date links out to that day's puzzle on maptap.gg — same pattern as
      // the history table's date column.
      const dayUrl = mapTapHistoryUrl(g.date);
      row.appendChild(el('span', { class: 'heatmap-rowlabel' },
        dayUrl
          ? [el('a', {
              href: dayUrl,
              target: '_blank',
              rel: 'noopener noreferrer',
              class: 'maptap-day-link',
              title: 'Open this day on maptap.gg',
            }, fmtDateShort(g.date))]
          : fmtDateShort(g.date)));
      for (let i = 0; i < N_LOCS; i++) {
        const m = g.myScores[i] || 0;
        const t = g.theirScores[i] || 0;
        const r = resultLoc(m, t);
        const cell = el('span', {
          class: 'heatmap-cell ' + (r === 'L' ? 'lost' : r === 'T' ? 'tied' : ''),
          style: `background:${heatColor(m)}`,
          title: `${LOC_LABELS[i]}: you ${m}, ${s.rival.name} ${t} (${r})`,
        }, String(m));
        row.appendChild(cell);
      }
      const tr = resultOf(g);
      const total = getMyTotal(g);
      const theirTotal = getTheirTotal(g);
      // Color = did you win this game (green) or lose (red). The total number
      // itself can be high and still be red — what matters is whether the rival
      // scored higher. The "W/L/T" letter makes that explicit so the color
      // isn't read as "is my score high?".
      row.appendChild(el('span', {
        class: 'heatmap-totalcol ' + (tr === 'W' ? 'win' : tr === 'L' ? 'loss' : 'tie'),
        title: `You ${total} vs ${s.rival.name} ${theirTotal}: ${tr === 'W' ? 'Win' : tr === 'L' ? 'Loss' : 'Tie'}`,
      }, [
        el('span', { class: 'heatmap-total-num' }, String(total)),
        el('span', { class: 'heatmap-total-result' }, tr),
      ]));
      wrap.appendChild(row);
    });
  }

  function heatColor(v) {
    // 0 → red, 50 → yellow, 100 → green
    const t = Math.max(0, Math.min(100, v)) / 100;
    let r, g, b;
    if (t < 0.5) {
      const k = t / 0.5;
      r = Math.round(248 + (250 - 248) * k);
      g = Math.round(113 + (204 - 113) * k);
      b = Math.round(113 + (21 - 113) * k);
    } else {
      const k = (t - 0.5) / 0.5;
      r = Math.round(250 + (74 - 250) * k);
      g = Math.round(204 + (222 - 204) * k);
      b = Math.round(21 + (128 - 21) * k);
    }
    return `rgb(${r},${g},${b})`;
  }

  function renderLocationCharts(s) {
    if (!window.Chart || !s.locStats) return;
    const labels = s.locStats.map((l, i) => `${l.label} (×${WEIGHTS[i]})`);

    destroyChart('locWinrate');
    const winrates = s.locStats.map(l => +(l.winPct * 100).toFixed(1));
    const locWinrateConfig = {
      type: 'bar',
      data: {
        labels,
        datasets: [{
          label: 'Win rate %',
          data: winrates,
          backgroundColor: winrates.map(w => w >= 50 ? 'rgba(74,222,128,0.7)' : 'rgba(248,113,113,0.7)'),
          borderColor: winrates.map(w => w >= 50 ? '#4ade80' : '#f87171'),
          borderWidth: 1,
        }],
      },
      options: chartCommon({
        indexAxis: 'y',
        scales: {
          x: { min: 0, max: 100, ticks: { color: '#9aa3b2', callback: v => v + '%' }, grid: { color: '#252938' } },
          y: { ticks: { color: '#9aa3b2' }, grid: { color: '#1f232f' } },
        },
        plugins: { legend: { display: false } },
      }),
    };
    if (window.Chart) state.charts.locWinrate = new Chart($('#chart-loc-winrate'), locWinrateConfig);
    describeChart('#chart-loc-winrate', locWinrateConfig, { title: 'Win rate per round', axis: 'Round' });
  }

  // ---------- charts ----------
  // The "You" series is pinned to a fixed green across charts. If the
  // rival's chosen color sits too close to that green in RGB space the
  // two lines become indistinguishable, so swap to a contrasting orange.
  const USER_CHART_COLOR = '#4ade80';
  const RIVAL_FALLBACK_COLOR = '#f97316';
  function chartRivalColor(rivalColor) {
    if (!rivalColor || typeof rivalColor !== 'string' || rivalColor[0] !== '#' || rivalColor.length !== 7) {
      return RIVAL_FALLBACK_COLOR;
    }
    const u = parseInt(USER_CHART_COLOR.slice(1), 16);
    const r = parseInt(rivalColor.slice(1), 16);
    const dr = ((u >> 16) & 0xff) - ((r >> 16) & 0xff);
    const dg = ((u >> 8)  & 0xff) - ((r >> 8)  & 0xff);
    const db =  (u        & 0xff) -  (r        & 0xff);
    return (dr * dr + dg * dg + db * db) < 6400 ? RIVAL_FALLBACK_COLOR : rivalColor;
  }

  function destroyChart(name) {
    if (state.charts[name]) {
      state.charts[name].destroy();
      state.charts[name] = null;
    }
  }
  function destroyAllCharts() {
    destroyChart('trend');
    destroyChart('wins');
    destroyChart('diff');
    destroyChart('radar');
    destroyChart('locWinrate');
  }

  function renderCharts(s) {
    // Chart.js is a plain script tag (served from /assets/js since 2026-09-13;
    // it came from cdnjs before, and a stalled cdnjs held the whole page). When
    // it does not arrive - a failed request, an offline load - the canvases stay blank, and the
    // ACCESSIBLE table below each one becomes the only place the numbers
    // exist. So the descriptions are attached whether or not the library
    // loaded: `describeChart` reads the config object, not the chart.
    const canDraw = !!window.Chart;
    const last30 = s.games.slice(-30);

    // Trend line: my score vs theirs
    destroyChart('trend');
    const myTotals = last30.map(getMyTotal);
    const theirTotals = last30.map(getTheirTotal);
    const trendScores = myTotals.concat(theirTotals).filter(Number.isFinite);
    // Floor the axis at 0: a 0-1000 score never goes negative, and a short
    // history used to start the axis at -50.
    const trendYMin = trendScores.length ? Math.max(0, Math.min(...trendScores) - 50) : 0;
    const trendConfig = {
      type: 'line',
      data: {
        labels: last30.map(g => fmtDateShort(g.date)),
        datasets: [
          {
            label: 'You',
            data: myTotals,
            borderColor: '#4ade80',
            backgroundColor: 'rgba(74,222,128,0.12)',
            tension: 0.3,
            fill: true,
            pointRadius: 3,
          },
          (() => {
            const rc = chartRivalColor(s.rival.color);
            return {
              label: s.rival.name,
              data: theirTotals,
              borderColor: rc,
              backgroundColor: hexToRgba(rc, 0.12),
              tension: 0.3,
              fill: true,
              pointRadius: 3,
            };
          })(),
        ],
      },
      options: chartCommon({
        scales: {
          y: { beginAtZero: false, min: trendYMin, ticks: { color: '#9aa3b2' }, grid: { color: '#252938' } },
          x: { ticks: { color: '#9aa3b2', maxRotation: 0, autoSkip: true }, grid: { color: '#1f232f' } },
        },
      }),
    };
    if (canDraw) state.charts.trend = new Chart($('#chart-trend'), trendConfig);
    describeChart('#chart-trend', trendConfig, { title: 'Score over time', axis: 'Date' });

    // Win pie
    destroyChart('wins');
    const winsConfig = {
      type: 'doughnut',
      data: {
        labels: ['Wins', 'Losses', 'Ties'],
        datasets: [{
          label: 'Games',
          data: [s.wins, s.losses, s.ties],
          backgroundColor: ['#4ade80', '#f87171', '#9aa3b2'],
          borderColor: '#161922',
          borderWidth: 2,
        }],
      },
      options: chartCommon({ cutout: '60%' }),
    };
    if (canDraw) state.charts.wins = new Chart($('#chart-wins'), winsConfig);
    describeChart('#chart-wins', winsConfig, { title: 'Win distribution', axis: 'Result' });

    // Differential bars
    destroyChart('diff');
    const diffs = last30.map(g => getMyTotal(g) - getTheirTotal(g));
    // Trailing 5-game rolling average of the differential, overlaid as a line
    // so the trend (improving / worsening / flat) reads at a glance instead of
    // having to mentally average the bars. A trailing window (not cumulative)
    // keeps the line responsive to recent reversals rather than smoothing them
    // away. For the first few games the window is whatever's available, so the
    // line is always computable even with < 5 games.
    const ROLL = 5;
    const rolling = diffs.map((_, i) => {
      const start = Math.max(0, i - ROLL + 1);
      const window = diffs.slice(start, i + 1);
      return window.reduce((a, v) => a + v, 0) / window.length;
    });
    const diffConfig = {
      data: {
        labels: last30.map(g => fmtDateShort(g.date)),
        datasets: [
          {
            type: 'bar',
            label: 'Score Δ',
            data: diffs,
            backgroundColor: diffs.map(d => d > 0 ? 'rgba(74,222,128,0.7)' : d < 0 ? 'rgba(248,113,113,0.7)' : 'rgba(154,163,178,0.7)'),
            borderColor: diffs.map(d => d > 0 ? '#4ade80' : d < 0 ? '#f87171' : '#9aa3b2'),
            borderWidth: 1,
            order: 2,
          },
          {
            type: 'line',
            label: '5-game avg',
            data: rolling,
            borderColor: '#9aa3b2',
            backgroundColor: 'rgba(154,163,178,0.08)',
            borderWidth: 2,
            tension: 0.3,
            pointRadius: 0,
            pointHoverRadius: 3,
            fill: false,
            order: 1,
          },
        ],
      },
      options: chartCommon({
        scales: {
          y: { ticks: { color: '#9aa3b2' }, grid: { color: '#252938' } },
          x: { ticks: { color: '#9aa3b2', maxRotation: 0, autoSkip: true }, grid: { color: '#1f232f' } },
        },
        plugins: {
          legend: { labels: { color: '#e7e9ee', font: { size: 11 } } },
          tooltip: {
            backgroundColor: '#1f232f', borderColor: '#353a4b', borderWidth: 1,
            titleColor: '#e7e9ee', bodyColor: '#e7e9ee',
            callbacks: {
              label: (ctx) => {
                const v = ctx.parsed.y;
                const sign = v > 0 ? '+' : '';
                return ctx.dataset.label === '5-game avg'
                  ? `5-game avg: ${sign}${v.toFixed(1)}`
                  : `Score Δ: ${sign}${v}`;
              },
            },
          },
        },
      }),
    };
    if (canDraw) state.charts.diff = new Chart($('#chart-diff'), diffConfig);
    describeChart('#chart-diff', diffConfig, { title: 'Score differential per game', axis: 'Date' });
  }

  /**
   * The accessible half of a chart (2026-09-05 audit F16).
   *
   * A <canvas> is a picture: the labels, datasets and tooltip callbacks handed
   * to Chart.js are drawn, not exposed, so the only route to a plotted value
   * was hovering a point with a mouse. An axe pass over this page was clean
   * the whole time, because axe checks the markup that IS there.
   *
   * Called with the SAME config object the chart was built from, in the same
   * place, so a filter change updates the picture and the table together -
   * there is no second copy of the numbers to drift.
   */
  function describeChart(selector, config, meta) {
    try {
      if (window.ChartA11y) window.ChartA11y.attach($(selector), config, meta);
    } catch (_) { /* an accessible extra must never break the chart */ }
  }

  function chartCommon(extra) {
    const base = {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { labels: { color: '#e7e9ee', font: { size: 11 } } },
        tooltip: { backgroundColor: '#1f232f', borderColor: '#353a4b', borderWidth: 1, titleColor: '#e7e9ee', bodyColor: '#e7e9ee' },
      },
    };
    return Object.assign(base, extra || {});
  }

  function hexToRgba(hex, a) {
    const h = hex.replace('#', '');
    const bigint = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
    const r = (bigint >> 16) & 255;
    const g = (bigint >> 8) & 255;
    const b = bigint & 255;
    return `rgba(${r},${g},${b},${a})`;
  }

  // ---------- leaderboard ----------
  function renderLeaderboard() {
    const tbody = $('#leaderboard-table tbody');
    tbody.innerHTML = '';
    const summaries = state.rivals.map(rivalSummary).filter(s => s.total > 0);
    if (!summaries.length) {
      $('#leaderboard-empty').hidden = false;
      return;
    }
    $('#leaderboard-empty').hidden = true;

    // Annotate each summary with its rivalry score so we compute it once.
    summaries.forEach(s => { s._rivalryScore = rivalryScore(s.rival.id); });

    // Comparator per sortable column. Numeric columns sort descending;
    // "rival" sorts A→Z. Ties fall back to games played, then name.
    const LB_SORTS = {
      rival:   (a, b) => compareNamesCI(a.rival.name, b.rival.name),
      games:   (a, b) => b.total - a.total,
      wins:    (a, b) => b.wins - a.wins,
      losses:  (a, b) => b.losses - a.losses,
      ties:    (a, b) => b.ties - a.ties,
      winpct:  (a, b) => b.winPct - a.winPct,
      rivalry: (a, b) => b._rivalryScore - a._rivalryScore,
      avgdiff: (a, b) => (b.total ? b.cumDiff / b.total : 0) - (a.total ? a.cumDiff / a.total : 0),
      // Streak: active win streaks (positive) first, then ties at 0, then
      // active loss streaks (negative, longest = lowest).
      streak:  (a, b) => (b.streak.curMine - b.streak.curTheirs) - (a.streak.curMine - a.streak.curTheirs),
    };
    // Each comparator above encodes the column's *natural* order (numeric
    // columns descending, "rival" A→Z). Re-clicking the active header flips
    // state.lbDir to -1, which reverses just the primary key; the games/name
    // tie-breakers stay stable so equal rows keep a predictable order.
    const dir = state.lbDir === -1 ? -1 : 1;
    const cmp = LB_SORTS[state.lbSort] || LB_SORTS.rival;
    summaries.sort((a, b) =>
      dir * cmp(a, b) || b.total - a.total || compareNamesCI(a.rival.name, b.rival.name));

    // Update sort-active state on the column headers. aria-sort reflects the
    // actual direction (the ::after caret follows aria-sort in CSS), so the
    // "rival" column reads ascending by default and the numeric ones descending.
    for (const key of Object.keys(LB_SORTS)) {
      const th = $('#lb-th-' + key);
      if (!th) continue;
      const active = state.lbSort === key;
      th.classList.toggle('lb-th-sorted', active);
      if (active) {
        const naturalAscending = key === 'rival';
        const ascending = dir === 1 ? naturalAscending : !naturalAscending;
        th.setAttribute('aria-sort', ascending ? 'ascending' : 'descending');
      } else {
        th.setAttribute('aria-sort', 'none');
      }
    }

    summaries.forEach((s, i) => {
      const avgDiff = s.total ? (s.cumDiff / s.total) : 0;
      const streakHtml =
        s.streak.curMine > 0 ? `<span class="streak-tag ${s.hot ? 'hot' : 'win'}">${s.hot ? '🔥 ' : '+'}${s.streak.curMine} W</span>`
        : s.streak.curTheirs > 0 ? `<span class="streak-tag loss">${s.streak.curTheirs} L</span>`
        : '<span style="color:var(--muted)">—</span>';

      const tr = el('tr', {
        style: 'cursor:pointer',
        onclick: () => {
          state.selectedRivalId = s.rival.id;
          persistSelected();
          setView('rival');
        },
      });
      tr.appendChild(el('td', { style: 'font-weight:700;color:var(--muted)' }, '#' + (i + 1)));
      tr.appendChild(el('td', {}, [
        el('span', { style: `display:inline-block;width:.6rem;height:.6rem;border-radius:50%;background:${s.rival.color};margin-right:.45rem;vertical-align:middle` }),
        el('a', {
          href: `#rival/${encodeURIComponent(s.rival.id)}`,
          class: 'lb-rival-link',
          onclick: (e) => { e.preventDefault(); e.stopPropagation(); state.selectedRivalId = s.rival.id; persistSelected(); setView('rival'); },
        }, s.rival.icon + ' ' + s.rival.name),
        mapTapProfileLink(s.rival.maptapUsername, s.rival.name, {
          class: 'lb-maptap-link',
          html: ICON_EXTERNAL,
        }),
      ]));
      tr.appendChild(el('td', {}, String(s.total)));
      tr.appendChild(el('td', { style: 'color:var(--good);font-weight:600' }, String(s.wins)));
      tr.appendChild(el('td', { style: 'color:var(--bad);font-weight:600' }, String(s.losses)));
      tr.appendChild(el('td', { style: 'color:var(--tie)' }, String(s.ties)));
      tr.appendChild(el('td', { style: 'font-weight:600' }, `${(s.winPct * 100).toFixed(1)}%`));

      const rs = s._rivalryScore;
      const rsFormatted = Number.isFinite(rs) ? (rs > 0 ? '+' : '') + rs.toFixed(1) : '—';
      tr.appendChild(el('td', {
        class: 'lb-rivalry-score ' + (rs > 0 ? 'delta-pos' : rs < 0 ? 'delta-neg' : 'delta-zero'),
      }, rsFormatted));

      tr.appendChild(el('td', { class: avgDiff > 0 ? 'delta-pos' : avgDiff < 0 ? 'delta-neg' : 'delta-zero' },
        Number.isFinite(avgDiff) ? (avgDiff > 0 ? '+' : '') + avgDiff.toFixed(1) : '—'));
      const streakCell = el('td', {});
      streakCell.innerHTML = streakHtml;
      tr.appendChild(streakCell);

      const formCell = el('td', {});
      const formWrap = el('div', { class: 'leaderboard-form' });
      const FORM_SLOTS = 5;
      const padCount = FORM_SLOTS - s.recent5.length;
      for (let p = 0; p < padCount; p++) {
        formWrap.appendChild(el('span', { class: 'lb-form-pill lb-form-empty' }));
      }
      s.recent5.forEach(g => {
        const r = resultOf(g);
        const myT = getMyTotal(g);
        const theirT = getTheirTotal(g);
        const label = r === 'W' ? 'Win' : r === 'L' ? 'Loss' : 'Tie';
        formWrap.appendChild(el('span', {
          class: 'lb-form-pill lb-form-' + r,
          title: `${label} ${myT}–${theirT} (${g.date})`,
        }, r));
      });
      formCell.appendChild(formWrap);
      tr.appendChild(formCell);

      tbody.appendChild(tr);
    });
  }

  // ---------- matrix view ----------
  // Confusion-style H2H grid for you + any selected rivals. The user always
  // anchors the matrix. Rival ↔ rival cells are *derived* from days where
  // both rivals appear in state.games: on each such day, the user has one
  // daily MapTap score, so the two rivals' scores can be compared head to
  // head against each other. We pick the latest game per rival per date in
  // case duplicates exist.
  const MATRIX_TABS = [
    { id: 'record', label: 'Record',    icon: '🏆' },
    { id: 'margin', label: 'Margin',    icon: '📐' },
    { id: 'form',   label: 'Last 5',    icon: '⚡' },
  ];
  function isValidMatrixTab(id) { return MATRIX_TABS.some(t => t.id === id); }

  function selectedMatrixRivals() {
    // null selection = include all rivals; otherwise filter to remembered ids
    // (dropping any that no longer exist).
    if (!Array.isArray(state.matrixSelection)) return state.rivals.slice();
    const wanted = new Set(state.matrixSelection);
    return state.rivals.filter(r => wanted.has(r.id));
  }

  function isMatrixRivalSelected(rivalId) {
    if (!Array.isArray(state.matrixSelection)) return true;
    return state.matrixSelection.includes(rivalId);
  }

  function toggleMatrixRival(rivalId) {
    const current = Array.isArray(state.matrixSelection)
      ? state.matrixSelection.slice()
      : state.rivals.map(r => r.id);
    const i = current.indexOf(rivalId);
    if (i >= 0) current.splice(i, 1);
    else current.push(rivalId);
    state.matrixSelection = current;
    persistMatrixSelection();
    renderMatrix();
  }

  // Build a map: rivalId -> Map<date, { mine, theirs }> using the latest
  // game on each date (in createdAt order) so duplicate logs collapse.
  function buildRivalDateIndex(rivalIds) {
    const want = new Set(rivalIds);
    const byRival = new Map();
    rivalIds.forEach(id => byRival.set(id, new Map()));
    state.games.forEach(g => {
      if (!want.has(g.rivalId)) return;
      // Matrix cells compare row vs. column scores head-to-head — a missing
      // my-side would silently render as 0 and skew margins/averages.
      if (!bothPlayed(g)) return;
      const mine = getMyTotal(g);
      const theirs = getTheirTotal(g);
      const slot = byRival.get(g.rivalId);
      const prev = slot.get(g.date);
      if (!prev || (g.createdAt || 0) >= (prev.createdAt || 0)) {
        slot.set(g.date, { mine, theirs, createdAt: g.createdAt || 0 });
      }
    });
    return byRival;
  }

  // H2H from the row's perspective vs the column. Returns aggregate counts
  // plus a chronological list of meetings, so the per-tab renderers can
  // pull margins, recency, and form without re-querying state.games.
  function computeMatrixCell(rowKind, colKind, byRival) {
    // rowKind/colKind: { type: 'you' } | { type: 'rival', id }
    if (rowKind.type === 'you' && colKind.type === 'you') return null;

    const meetings = []; // { date, rowScore, colScore }
    if (rowKind.type === 'you' || colKind.type === 'you') {
      const rivalId = rowKind.type === 'rival' ? rowKind.id : colKind.id;
      const youIsRow = rowKind.type === 'you';
      const dateMap = byRival.get(rivalId);
      if (dateMap) {
        dateMap.forEach(({ mine, theirs }, date) => {
          meetings.push({
            date,
            rowScore: youIsRow ? mine : theirs,
            colScore: youIsRow ? theirs : mine,
          });
        });
      }
    } else {
      const rowMap = byRival.get(rowKind.id);
      const colMap = byRival.get(colKind.id);
      if (rowMap && colMap) {
        rowMap.forEach(({ theirs: rowScore }, date) => {
          const colEntry = colMap.get(date);
          if (!colEntry) return;
          meetings.push({ date, rowScore, colScore: colEntry.theirs });
        });
      }
    }
    meetings.sort((a, b) => a.date.localeCompare(b.date));

    let wins = 0, losses = 0, ties = 0, rowTotal = 0, colTotal = 0;
    let bestMargin = null, worstMargin = null;
    meetings.forEach(({ rowScore, colScore }) => {
      rowTotal += rowScore;
      colTotal += colScore;
      const m = rowScore - colScore;
      if (bestMargin === null || m > bestMargin) bestMargin = m;
      if (worstMargin === null || m < worstMargin) worstMargin = m;
      if (rowScore > colScore) wins++;
      else if (rowScore < colScore) losses++;
      else ties++;
    });
    return {
      games: meetings.length,
      wins, losses, ties,
      rowTotal, colTotal,
      bestMargin, worstMargin,
      meetings,
    };
  }

  // Merge several H2H cells into one aggregate with the same shape, so the
  // per-tab renderer can draw a row's "Overall" total across every opponent.
  // Meetings are concatenated and re-sorted by date so Last-5 form reflects a
  // player's most recent results regardless of which opponent they came from.
  function mergeMatrixCells(cells) {
    const merged = {
      games: 0, wins: 0, losses: 0, ties: 0,
      rowTotal: 0, colTotal: 0,
      bestMargin: null, worstMargin: null,
      meetings: [],
    };
    cells.forEach(c => {
      if (!c) return;
      merged.games += c.games;
      merged.wins += c.wins;
      merged.losses += c.losses;
      merged.ties += c.ties;
      merged.rowTotal += c.rowTotal;
      merged.colTotal += c.colTotal;
      if (c.bestMargin != null) {
        merged.bestMargin = merged.bestMargin == null ? c.bestMargin : Math.max(merged.bestMargin, c.bestMargin);
      }
      if (c.worstMargin != null) {
        merged.worstMargin = merged.worstMargin == null ? c.worstMargin : Math.min(merged.worstMargin, c.worstMargin);
      }
      merged.meetings.push(...c.meetings);
    });
    merged.meetings.sort((a, b) => a.date.localeCompare(b.date));
    return merged;
  }

  // Build the visible content for one matrix cell based on the active sub-tab.
  // Returns { tone, title, content } where tone drives the W/L/T tint and
  // content is the array of child nodes for the <td>.
  function matrixCellViewModel(cell, subtab, row, col) {
    const gamesLabel = `${cell.games} game${cell.games === 1 ? '' : 's'}`;
    const fmtSigned = m => (m > 0 ? '+' : '') + Math.round(m);

    if (subtab === 'margin') {
      const avg = (cell.rowTotal - cell.colTotal) / cell.games;
      // Any nonzero average margin colors the cell (the old ±5 dead zone hid
      // real leads, e.g. +4/-4 over 20 games rendered gray on both sides).
      const tone = avg > 0 ? 'win' : avg < 0 ? 'loss' : 'tie';
      const best = cell.bestMargin;
      return {
        tone,
        title: `${row.label} vs ${col.label}: avg ${fmtSigned(avg)} per game, best ${fmtSigned(best)}, worst ${fmtSigned(cell.worstMargin)} (${gamesLabel})`,
        content: [
          el('div', { class: 'matrix-record' }, fmtSigned(avg)),
          el('div', { class: 'matrix-margin' }, `best ${fmtSigned(best)}`),
        ],
      };
    }

    if (subtab === 'form') {
      const last5 = cell.meetings.slice(-5);
      const dots = el('div', { class: 'matrix-form-dots' });
      last5.forEach(m => {
        const cls = m.rowScore > m.colScore ? 'win'
          : m.rowScore < m.colScore ? 'loss'
          : 'tie';
        dots.appendChild(el('span', {
          class: `matrix-form-dot is-${cls}`,
          title: `${shortDate(m.date)} · ${m.rowScore} vs ${m.colScore}`,
        }));
      });
      // Current streak: walk backward from the latest meeting.
      let streakKind = null, streakLen = 0;
      for (let i = cell.meetings.length - 1; i >= 0; i--) {
        const m = cell.meetings[i];
        const kind = m.rowScore > m.colScore ? 'W'
          : m.rowScore < m.colScore ? 'L'
          : 'T';
        if (streakKind === null) { streakKind = kind; streakLen = 1; }
        else if (kind === streakKind) streakLen++;
        else break;
      }
      // Longest win/loss streaks across the full meeting history.
      let longW = 0, longL = 0, run = 0, runKind = null;
      for (const m of cell.meetings) {
        const kind = m.rowScore > m.colScore ? 'W'
          : m.rowScore < m.colScore ? 'L'
          : 'T';
        if (kind === runKind) run++;
        else { runKind = kind; run = 1; }
        if (kind === 'W') longW = Math.max(longW, run);
        else if (kind === 'L') longL = Math.max(longL, run);
      }
      // Label slot: a CURRENT streak only when it exceeds 5 games (a live run
      // worth shouting about); otherwise the matchup's longest-ever WIN streak
      // as a quieter "best W<n>" (floor of 2 — a single win is not a streak).
      // Loss streaks never label a row's own cell: the mirrored cell shows
      // them as the opponent's win streak. When a 6+ live streak takes the
      // slot, the all-time best still shows on a smaller line beneath it —
      // unless the live streak IS the best (no redundant repeat).
      let streakLabel = null;
      let bestLine = null;
      if (streakLen > 5 && (streakKind === 'W' || streakKind === 'L')) {
        streakLabel = `${streakKind}${streakLen}`;
        const liveIsBestW = streakKind === 'W' && streakLen >= longW;
        if (longW >= 2 && !liveIsBestW) bestLine = `best W${longW}`;
      } else if (longW >= 2) {
        streakLabel = `best W${longW}`;
      }
      // No background tone on Last 5 cells (owner request): the W/L tint
      // would only re-encode the majority of the dots already on display,
      // so the cell stays neutral and the dots carry all the signal.
      const currentLabel = streakLen > 0 ? `${streakKind}${streakLen}` : 'none';
      // No games-count meta line here — the dots already say how many recent
      // meetings there are, and the count crowded the cell (owner request).
      return {
        tone: 'plain',
        title: `Last ${last5.length} (oldest → newest) · current streak ${currentLabel} · longest W${longW} / L${longL}`,
        content: [
          dots,
          streakLabel ? el('div', { class: 'matrix-margin' }, streakLabel) : null,
          bestLine ? el('div', { class: 'matrix-meta' }, bestLine) : null,
        ],
      };
    }

    // 'record' (default)
    const winPct = (cell.wins + 0.5 * cell.ties) / cell.games;
    const winPctStr = (winPct * 100).toFixed(1) + '%';
    // Any lead colors the cell; neutral gray is reserved for a dead-even
    // record. The old 45-55% dead zone hid real leads (e.g. 9-11 = 45.0%
    // rendered gray instead of red).
    const tone = winPct > 0.5 ? 'win' : winPct < 0.5 ? 'loss' : 'tie';
    return {
      tone,
      title: `${row.label} vs ${col.label}: ${gamesLabel}, ${winPctStr} win rate`,
      content: [
        el('div', { class: 'matrix-record' },
          `${cell.wins}-${cell.losses}` + (cell.ties ? `-${cell.ties}` : '')),
        el('div', { class: 'matrix-margin' }, winPctStr),
      ],
    };
  }

  function renderMatrixSubtabs() {
    const wrap = $('#matrix-subtabs');
    wrap.innerHTML = '';
    MATRIX_TABS.forEach(t => {
      const active = state.matrixTab === t.id;
      const btn = el('button', {
        type: 'button',
        class: 'matrix-subtab' + (active ? ' is-active' : ''),
        role: 'tab',
        'aria-selected': active ? 'true' : 'false',
        onclick: () => {
          if (state.matrixTab === t.id) return;
          state.matrixTab = t.id;
          renderMatrix();
          syncUrlHash();
        },
      }, [
        el('span', { 'aria-hidden': 'true' }, t.icon),
        ' ',
        t.label,
      ]);
      wrap.appendChild(btn);
    });
  }

  function renderMatrixChips() {
    const wrap = $('#matrix-chip-row');
    wrap.innerHTML = '';
    if (!state.rivals.length) return;
    state.rivals
      .slice()
      .sort((a, b) => compareNamesCI(a.name, b.name))
      .forEach(r => {
        const selected = isMatrixRivalSelected(r.id);
        const chip = el('button', {
          type: 'button',
          class: 'matrix-chip' + (selected ? ' is-on' : ''),
          style: selected
            ? `border-color:${r.color};background:${r.color}22`
            : '',
          'aria-pressed': selected ? 'true' : 'false',
          title: r.name,
          onclick: () => toggleMatrixRival(r.id),
        }, [el('span', { class: 'matrix-chip-text' }, r.icon + ' ' + r.name)]);
        wrap.appendChild(chip);
      });
  }

  function matrixLegendText(subtab) {
    const overall = ' The Overall column combines each row across all opponents; a player\'s own cell shows their average daily score and games logged.';
    if (subtab === 'margin') return 'Avg point margin per game from the row\'s perspective; the small line shows the row\'s best single result vs that column.' + overall;
    if (subtab === 'form')   return 'Dots = last 5 meetings (oldest left → newest right) from the row\'s perspective; cell color follows the dots\' majority. The label shows a live streak only when longer than 5 games, otherwise the row\'s longest win streak ("best W4").' + overall;
    return 'Wins-losses(-ties) and the row\'s win %. Ties count as half a win. The number under each name is that player\'s average daily score.' + overall;
  }

  function renderMatrixSort() {
    const sel = $('#matrix-sort-select');
    if (!sel) return;
    sel.value = state.matrixSort || 'name';
    sel.onchange = () => {
      state.matrixSort = sel.value;
      persistMatrixSort();
      renderMatrix();
    };
  }

  function renderMatrix() {
    if (!isValidMatrixTab(state.matrixTab)) state.matrixTab = 'record';
    renderMatrixChips();
    renderMatrixSubtabs();
    renderMatrixSort();

    const wrap = $('#matrix-wrap');
    wrap.innerHTML = '';
    const emptyMsg = $('#matrix-empty');

    if (!state.rivals.length || !state.games.length) {
      emptyMsg.hidden = false;
      return;
    }
    emptyMsg.hidden = true;

    const rivals = selectedMatrixRivals();
    if (!rivals.length) {
      wrap.appendChild(el('p', { class: 'matrix-hint' },
        'Pick at least one rival above to build the matrix.'));
      return;
    }

    const byRival = buildRivalDateIndex(rivals.map(r => r.id));

    // Per-participant average daily score (replaces the old "Avg score"
    // subtab). Yours dedupes by date — the same daily score repeats across
    // every rival you played that day.
    const myByDate = new Map();
    const rivalAvgById = new Map();
    byRival.forEach((dates, rid) => {
      let sum = 0, n = 0;
      dates.forEach((v, date) => {
        sum += v.theirs; n++;
        if (!myByDate.has(date)) myByDate.set(date, v.mine);
      });
      rivalAvgById.set(rid, n ? sum / n : null);
    });
    let mySum = 0;
    myByDate.forEach(v => { mySum += v; });
    const myAvg = myByDate.size ? mySum / myByDate.size : null;
    const avgFor = p => (p.type === 'you' ? myAvg : rivalAvgById.get(p.id));
    const gamesFor = p => (p.type === 'you' ? myByDate.size : (byRival.get(p.id) ? byRival.get(p.id).size : 0));

    // You is always the anchor (first row + column); rivals fill the rest.
    const you = { type: 'you', label: state.me || 'You', icon: state.myIcon || '🧍', color: 'var(--accent-2)' };
    const rivalParts = rivals.map(r => ({ type: 'rival', id: r.id, label: r.name, icon: r.icon, color: r.color }));
    const allParts = [you, ...rivalParts];
    const pkey = p => (p.type === 'you' ? 'you' : 'r:' + p.id);

    // Precompute every ordered-pair cell once, then derive each row's Overall
    // aggregate from its cells. Sorting reorders both axes so the diagonal
    // stays aligned; the "avg"/"win" keys read from these aggregates.
    const cellByPair = new Map();
    allParts.forEach(rp => allParts.forEach(cp => {
      if (rp === cp) return;
      cellByPair.set(pkey(rp) + '|' + pkey(cp), computeMatrixCell(rp, cp, byRival));
    }));
    const aggByKey = new Map();
    allParts.forEach(p => {
      const cells = allParts.filter(o => o !== p).map(o => cellByPair.get(pkey(p) + '|' + pkey(o)));
      aggByKey.set(pkey(p), mergeMatrixCells(cells));
    });
    const winRateOf = p => {
      const a = aggByKey.get(pkey(p));
      return a.games ? (a.wins + 0.5 * a.ties) / a.games : -1;
    };

    const sortKey = state.matrixSort || 'name';
    const sortedRivalParts = rivalParts.slice().sort((a, b) => {
      if (sortKey === 'win') return winRateOf(b) - winRateOf(a) || compareNamesCI(a.label, b.label);
      if (sortKey === 'avg') {
        const av = avgFor(a), bv = avgFor(b);
        return (bv == null ? -Infinity : bv) - (av == null ? -Infinity : av) || compareNamesCI(a.label, b.label);
      }
      return compareNamesCI(a.label, b.label);
    });
    const participants = [you, ...sortedRivalParts];

    const headChip = (p, withAvg) => {
      const avg = withAvg ? avgFor(p) : null;
      // Name and avg stack in a text column beside the icon so the score sits
      // directly under the name. The cell is already two lines tall (data cells
      // carry a value + a sub-line), so this adds no height.
      return el('span', { class: 'matrix-head-chip', style: `--p-color:${p.color}` }, [
        el('span', { class: 'matrix-head-icon' }, p.icon),
        el('span', { class: 'matrix-head-text' }, [
          el('span', { class: 'matrix-head-name' }, p.label),
          avg != null ? el('span', { class: 'matrix-head-avg' }, `${Math.round(avg)}`) : null,
        ]),
      ]);
    };

    const table = el('table', { class: 'matrix-table' });
    // Each column keeps a readable width; the wrap scrolls instead of the
    // fixed-layout table squeezing cells until their text overlaps (phones).
    table.style.minWidth = `${participants.length * 7.5 + 7.5}rem`;
    const thead = el('thead');
    const headRow = el('tr');
    headRow.appendChild(el('th', { class: 'matrix-corner', scope: 'col' }, ''));
    participants.forEach(p => {
      headRow.appendChild(el('th', { class: 'matrix-col-head', scope: 'col', title: p.label }, [headChip(p, false)]));
    });
    // Overall (totals) column header.
    headRow.appendChild(el('th', { class: 'matrix-col-head matrix-total-head', scope: 'col' },
      [el('span', { class: 'matrix-total-label' }, 'Overall')]));
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = el('tbody');
    participants.forEach(row => {
      const tr = el('tr');
      tr.appendChild(el('th', { class: 'matrix-row-head', scope: 'row' }, [headChip(row, true)]));
      participants.forEach(col => {
        if (row === col) {
          // Self-cell: the player can't play themselves, so show an identity
          // stat (their average daily score + games logged) rather than a hole.
          const avg = avgFor(row);
          const g = gamesFor(row);
          const gLabel = `${g} game${g === 1 ? '' : 's'}`;
          tr.appendChild(el('td', {
            class: 'matrix-cell matrix-diag matrix-diag-self',
            'aria-label': 'self',
            title: avg == null ? `${row.label}: no games logged`
              : `${row.label}: ${Math.round(avg)} avg over ${gLabel}`,
          }, avg == null ? '—' : [
            el('div', { class: 'matrix-record matrix-diag-avg' }, `${Math.round(avg)}`),
            el('div', { class: 'matrix-meta' }, gLabel),
          ]));
          return;
        }
        const cell = cellByPair.get(pkey(row) + '|' + pkey(col));
        if (!cell || cell.games === 0) {
          tr.appendChild(el('td', { class: 'matrix-cell matrix-empty matrix-cell-empty' }, [
            el('span', {}, 'no games'),
          ]));
          return;
        }
        const vm = matrixCellViewModel(cell, state.matrixTab, row, col);
        tr.appendChild(el('td', {
          class: `matrix-cell matrix-${vm.tone}`,
          title: vm.title,
        }, vm.content));
      });
      // Overall (totals) cell: the row aggregated across all opponents.
      const agg = aggByKey.get(pkey(row));
      if (!agg || agg.games === 0) {
        tr.appendChild(el('td', { class: 'matrix-cell matrix-total matrix-empty matrix-cell-empty' }, [
          el('span', {}, '—'),
        ]));
      } else {
        const tvm = matrixCellViewModel(agg, state.matrixTab, row, { label: 'all opponents' });
        tr.appendChild(el('td', {
          class: `matrix-cell matrix-total matrix-${tvm.tone}`,
          title: `${row.label} vs all opponents: ${tvm.title}`,
        }, tvm.content));
      }
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);

    wrap.appendChild(table);

    wrap.appendChild(el('p', { class: 'matrix-legend' }, matrixLegendText(state.matrixTab)));
  }

  function renderRivalGamesPagination(total, totalPages, startIdx, endIdx) {
    const nav = $('#rival-games-pagination');
    nav.hidden = false;
    const size = state.rivalGamesPageSize;

    $('#rival-games-pagination-meta').textContent =
      size === 0
        ? `Showing all ${total} game${total === 1 ? '' : 's'}`
        : `Showing ${startIdx + 1}–${endIdx} of ${total}`;

    renderPager($('#rival-games-pager'), state.rivalGamesPage, totalPages, size, (n) => {
      state.rivalGamesPage = n;
      renderRival();
    });
  }

  // Numbered pager in the rising-shows style: Prev, page numbers with
  // ellipsis gaps, Next. The current page is marked aria-current; disabled
  // ends are non-interactive. Hidden when there's only one page (or the
  // page-size is "All"), matching the other apps' behavior.
  function renderPager(host, current, totalPages, size, onGo) {
    host.innerHTML = '';
    if (size === 0 || totalPages <= 1) {
      host.hidden = true;
      return;
    }
    host.hidden = false;
    host.appendChild(pageButton('Prev', current - 1, current <= 1, onGo));
    for (const n of pageNumbers(current, totalPages)) {
      if (n === '…') {
        host.appendChild(el('span', { class: 'page-ellipsis', 'aria-hidden': 'true' }, '…'));
      } else {
        const btn = pageButton(String(n), n, false, onGo);
        btn.setAttribute('aria-label', `Page ${n}`);
        if (n === current) btn.setAttribute('aria-current', 'page');
        host.appendChild(btn);
      }
    }
    host.appendChild(pageButton('Next', current + 1, current >= totalPages, onGo));
  }

  function pageButton(label, target, disabled, onGo) {
    const btn = el('button', { type: 'button', class: 'page-btn' }, label);
    if (disabled) {
      btn.disabled = true;
      btn.setAttribute('aria-disabled', 'true');
    } else {
      btn.addEventListener('click', () => onGo(target));
    }
    return btn;
  }

  // Always include the first/last page and the window around the current one,
  // collapsing the rest into ellipsis markers. Small ranges show every page.
  function pageNumbers(current, total) {
    const set = new Set([1, total]);
    for (let i = current - 1; i <= current + 1; i++) {
      if (i >= 1 && i <= total) set.add(i);
    }
    if (total <= 7) {
      for (let i = 1; i <= total; i++) set.add(i);
    }
    const sorted = [...set].sort((a, b) => a - b);
    const out = [];
    let prev = 0;
    for (const n of sorted) {
      if (n - prev > 1) out.push('…');
      out.push(n);
      prev = n;
    }
    return out;
  }

  // ---------- history ----------
  // Dismissible chip naming the active days filter ("🦊 Alice · 2nd,
  // 2 days"). Lives next to the rival/result selects; the filter has no
  // select of its own because its only source is a click in the predictions
  // card, so a chip with a clear button is the whole UI.
  function renderHistoryDaysChip() {
    const holder = $('#history-days-filter');
    if (!holder) return;
    holder.innerHTML = '';
    const days = state.historyFilters.days;
    if (!days) { holder.hidden = true; return; }
    holder.hidden = false;
    const n = days.isoDates.length;
    holder.appendChild(el('span', {
      class: 'history-days-chip',
      title: 'Days: ' + days.isoDates.map(fmtDateShort).join(', '),
    }, [
      el('span', { class: 'history-days-chip-label' },
        `${days.label} · ${n} day${n === 1 ? '' : 's'}`),
      el('button', {
        type: 'button',
        class: 'history-days-chip-clear',
        'aria-label': 'Clear the days filter',
        title: 'Clear the days filter',
        onclick: () => {
          state.historyFilters.days = null;
          state.historyPage = 1;
          renderHistory();
        },
      }, '×'),
    ]));
  }

  function renderHistory() {
    const tbody = $('#history-table tbody');
    tbody.innerHTML = '';
    const rivalById = Object.fromEntries(state.rivals.map(r => [r.id, r]));
    renderHistoryDaysChip();
    renderHistoryOrphans();

    let games = liveGames(state.games, state.rivals).slice().sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
    if (state.historyFilters.rival !== 'all') {
      games = games.filter(g => g.rivalId === state.historyFilters.rival);
    }
    if (state.historyFilters.result !== 'all') {
      const want = state.historyFilters.result === 'win' ? 'W' : state.historyFilters.result === 'loss' ? 'L' : 'T';
      games = games.filter(g => resultOf(g) === want);
    }
    if (state.historyFilters.days) {
      const wanted = new Set(state.historyFilters.days.isoDates);
      games = games.filter(g => wanted.has(g.date));
    }

    if (!games.length) {
      $('#history-empty').hidden = false;
      $('#history-pagination').hidden = true;
      return;
    }
    $('#history-empty').hidden = true;

    // Pagination — pageSize 0 means "All"
    const total = games.length;
    const size = state.historyPageSize;
    const totalPages = size === 0 ? 1 : Math.max(1, Math.ceil(total / size));
    if (state.historyPage > totalPages) state.historyPage = totalPages;
    if (state.historyPage < 1) state.historyPage = 1;
    const startIdx = size === 0 ? 0 : (state.historyPage - 1) * size;
    const endIdx = size === 0 ? total : Math.min(total, startIdx + size);
    const pageGames = games.slice(startIdx, endIdx);

    renderHistoryPagination(total, totalPages, startIdx, endIdx);

    // Group the current page's games by day so the history reads
    // day-by-day instead of as a continuous rival-by-rival mix. Each
    // group gets a full-width header row (carrying the maptap.gg day
    // link); individual rows drop their repeated date. A day split
    // across a page boundary just shows as two partial groups.
    const HISTORY_COLSPAN = 10;
    let lastDate = null;
    pageGames.forEach(g => {
      if (g.date !== lastDate) {
        lastDate = g.date;
        const dayUrl = mapTapHistoryUrl(g.date);
        const dayLabel = dayUrl
          ? el('a', {
              href: dayUrl,
              target: '_blank',
              rel: 'noopener noreferrer',
              class: 'maptap-day-link history-day-link',
              title: 'Open this day on maptap.gg',
            }, shortDate(g.date))
          : el('span', { class: 'history-day-label' }, shortDate(g.date));
        tbody.appendChild(el('tr', { class: 'history-day-header' }, [
          el('td', { colspan: String(HISTORY_COLSPAN) }, [
            el('span', { class: 'history-day-head-inner' }, [
              dayLabel,
            ]),
          ]),
        ]));
      }
      const rival = rivalById[g.rivalId];
      const r = resultOf(g);
      const meHere = iPlayed(g);
      const themHere = theyPlayed(g);
      const myT = meHere ? getMyTotal(g) : null;
      const theirT = themHere ? getTheirTotal(g) : null;
      const diff = (meHere && themHere) ? (myT - theirT) : null;
      const dateCell = el('td', { class: 'history-row-date' }, '');
      tbody.appendChild(el('tr', { class: 'history-day-row' + (r ? '' : ' row-one-sided') }, [
        dateCell,
        el('td', {}, rival ? `${rival.icon} ${rival.name}` : '—'),
        scoreCell(meHere, myT,
          Array.isArray(g.myScores) ? `Rounds: ${g.myScores.join(' / ')}` : (meHere ? '' : 'You didn\'t play this day'),
          state.myMapTap, 'your'),
        scoreCell(themHere, theirT,
          Array.isArray(g.theirScores) ? `Rounds: ${g.theirScores.join(' / ')}` : '',
          rival ? rival.maptapUsername : null,
          rival ? `${rival.name}'s` : 'their'),
        diff === null
          ? el('td', { class: 'delta-zero', title: 'Only one side played' }, '—')
          : el('td', { class: diff > 0 ? 'delta-pos' : diff < 0 ? 'delta-neg' : 'delta-zero' },
              (diff > 0 ? '+' : '') + diff),
        el('td', { class: 'rounds-cell' }, [makeRoundDots(g)]),
        el('td', {}, [el('span', {
          class: 'result-badge ' + (r || 'NA'),
          title: r ? '' : 'Only one side played',
        }, r || '—')]),
        noteCell(g),
        shareCell(g, rival || null),
        deleteCell(g),
      ]));
    });
  }

  // Games whose rival no longer exists (left behind by a per-key sync race)
  // are excluded from every count; History is where the user can see them
  // and either reassign them to a rival or delete them.
  function renderHistoryOrphans() {
    const controls = $('.history-controls');
    if (!controls) return;
    let box = $('#history-orphans');
    const orphans = orphanGames(state.games, state.rivals);
    if (!orphans.length) { if (box) box.remove(); return; }
    if (!box) {
      box = el('div', { id: 'history-orphans', class: 'history-orphans', role: 'region', 'aria-label': 'Games without a rival' });
      controls.insertAdjacentElement('afterend', box);
    }
    box.innerHTML = '';
    const n = orphans.length;
    box.appendChild(el('p', { class: 'history-orphans-text' },
      `${n} game${n === 1 ? '' : 's'} without a rival (the rival was deleted on another device). ` +
      `${n === 1 ? 'It is' : 'They are'} not counted anywhere until you reassign or delete ${n === 1 ? 'it' : 'them'}.`));
    const actions = el('div', { class: 'history-orphans-actions' });
    if (state.rivals.length) {
      const sel = el('select', { id: 'history-orphans-rival', 'aria-label': 'Rival to reassign the games to' });
      state.rivals.slice().sort((a, b) => compareNamesCI(a.name, b.name))
        .forEach(r => sel.appendChild(el('option', { value: r.id }, r.name)));
      actions.appendChild(sel);
      actions.appendChild(el('button', {
        type: 'button', class: 'btn btn-ghost', id: 'history-orphans-reassign',
        onclick: () => {
          const target = sel.value;
          if (!state.rivals.some(r => r.id === target)) return;
          state.games = reassignGames(state.games, new Set(orphans.map(g => g.id)), target);
          persistGames();
          renderHistory();
        },
      }, 'Reassign'));
    }
    actions.appendChild(el('button', {
      type: 'button', class: 'btn btn-danger', id: 'history-orphans-delete',
      onclick: () => {
        if (!confirm(`Delete ${n} game${n === 1 ? '' : 's'} without a rival? This cannot be undone.`)) return;
        const ids = new Set(orphans.map(g => g.id));
        state.games = state.games.filter(g => !ids.has(g.id));
        persistGames();
        renderHistory();
      },
    }, 'Delete'));
    box.appendChild(actions);
  }

  function renderHistoryPagination(total, totalPages, startIdx, endIdx) {
    const nav = $('#history-pagination');
    nav.hidden = false;
    const size = state.historyPageSize;

    $('#history-pagination-meta').textContent =
      size === 0
        ? `Showing all ${total} game${total === 1 ? '' : 's'}`
        : `Showing ${startIdx + 1}–${endIdx} of ${total}`;

    renderPager($('#history-pager'), state.historyPage, totalPages, size, (n) => {
      state.historyPage = n;
      renderHistory();
    });
  }

  // ---------- MapTap profile sync ----------
  // Accept the full URL ("https://maptap.gg/u/susmabit") or just the
  // username, and normalize to the username segment.
  function normalizeMapTapUsername(raw) {
    if (!raw) return '';
    const s = String(raw).trim();
    if (!s) return '';
    const m = s.match(/maptap\.gg\/u\/([^/?#\s]+)/i);
    return (m ? m[1] : s).replace(/^@/, '').trim();
  }

  async function fetchMapTapProfile(nickname) {
    const res = await fetch(MAPTAP_PROFILE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: { nickname } }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const result = json.result || json;
    if (!result || !result.success) {
      throw new Error((result && result.error) || 'profile not found');
    }
    return result.user;
  }

  // Summarize a fetched profile down to a small, JSON-stringifiable
  // snapshot the card displays. Keeps localStorage payload tiny vs
  // storing the whole gameHistory tree.
  //
  // Counts every entry with a finite finalScore — same view MapTap's own
  // profile page uses. (Note: the per-game sync still requires a clean
  // 5-round breakdown; those are different concerns.)
  //
  // `verifiedAt` is "when we last checked this against maptap.gg", and its
  // granularity is one CHECK, not one rival. Stamping `new Date()` inside
  // here meant a five-rival "Sync all rivals" run produced five different
  // snapshots of the same profile, five localStorage writes and five
  // Firestore revisions of a key nothing had actually changed. The run now
  // passes one timestamp for the whole run; a single verification still
  // gets its own, because a single verification IS the check.
  function summarizeMapTapProfile(user, verifiedAt) {
    const gh = user.gameHistory || {};
    const dates = Object.keys(gh);
    let total = 0, sum = 0, best = -Infinity, worst = Infinity;
    let mostRecent = null;
    for (const d of dates) {
      const entry = gh[d];
      if (!entry) continue;
      if (mostRecent === null || d > mostRecent) mostRecent = d;
      const finalScore = Number(entry.finalScore);
      if (!Number.isFinite(finalScore)) continue;
      total++;
      sum += finalScore;
      if (finalScore > best) best = finalScore;
      if (finalScore < worst) worst = finalScore;
    }
    return {
      userId: user.userId || null,
      nickname: user.nickname || null,
      joinDate: user.joinDate || null,
      totalGames: total,
      avgScore: total > 0 ? sum / total : 0,
      bestScore: total > 0 ? best : 0,
      worstScore: total > 0 ? worst : 0,
      mostRecentDate: mostRecent,
      verifiedAt: verifiedAt || new Date().toISOString(),
    };
  }

  async function verifyMyProfile() {
    const username = normalizeMapTapUsername(state.myMapTap);
    if (!username) {
      state.profileError = 'Enter your MapTap username first.';
      renderProfileCard();
      return;
    }
    state.profileVerifying = true;
    state.profileError = null;
    renderProfileCard();
    try {
      const user = await fetchMapTapProfile(username);
      // Snap the username to whatever the server returned (case-correct)
      state.myMapTap = username;
      persistMyMapTap();
      state.myProfile = summarizeMapTapProfile(user);
      persistMyProfile();
      state.profileEditMode = false;
    } catch (err) {
      state.profileError = err.message || 'Could not look up that profile';
    } finally {
      state.profileVerifying = false;
      renderProfileCard();
    }
  }

  // One-line outcome for a finished "Sync all rivals" run, rendered on the
  // profile card. The per-rival pills below can only ever speak for one
  // rivalry and clear themselves after a few seconds, so a run over five
  // rivals had nothing that said what it did as a whole. It names both
  // halves on purpose: how many rivals came back with something new, and
  // how many were already up to date, because otherwise "nothing was stale" and
  // "nothing happened" look identical.
  //
  // `results` are the values syncMapTapForRival resolved to, in run order.
  // Rivals that were skipped (already mid-sync from their own button) are
  // not counted at all: nothing was attempted for them.
  function syncAllSummary(results) {
    const list = (Array.isArray(results) ? results : [])
      .filter(r => r && !r.skipped);
    if (!list.length) return null;
    const ok = list.filter(r => r.ok);
    const failed = list.length - ok.length;
    const changed = ok.filter(r => r.added || r.updated || r.backfilled).length;
    const upToDate = ok.length - changed;
    const newGames = ok.reduce((n, r) => n + (r.added || 0), 0);
    const updated = ok.reduce((n, r) => n + (r.updated || 0), 0);
    const backfilled = ok.reduce((n, r) => n + (r.backfilled || 0), 0);

    // Counted on what actually synced, not on what was attempted: "2 rivals
    // synced · 2 rivals failed" over a run where nothing synced is a lie the
    // user can catch.
    const parts = [];
    if (ok.length) parts.push(`${countNoun(ok.length, 'rival')} synced`);
    if (newGames)    parts.push(countNoun(newGames, 'new game'));
    if (updated)     parts.push(`${countNoun(updated, 'game')} updated`);
    if (backfilled)  parts.push(`${backfilled} backfilled`);
    if (upToDate && upToDate === ok.length && !failed) {
      parts.push(ok.length === 1 ? 'already up to date' : 'all already up to date');
    } else if (upToDate) {
      parts.push(`${upToDate} already up to date`);
    }
    if (failed) parts.push(`${countNoun(failed, 'rival')} failed`);
    return {
      kind: !failed ? 'ok' : (ok.length ? 'warn' : 'err'),
      msg: parts.join(' · '),
    };
  }

  async function syncAllRivals() {
    if (state.syncAllInFlight) return;
    const targets = state.rivals.filter(r => r.maptapUsername && r.maptapUsername.trim());
    if (!targets.length) {
      alert('No rivals have a MapTap username yet. Edit a rival to add one.');
      return;
    }
    if (!state.myMapTap) {
      focusProfileUsername();
      return;
    }
    state.syncAllInFlight = true;
    state.syncAllSummary = null;
    state.syncAllProgress = { done: 0, total: targets.length, name: targets[0].name };
    renderProfileCard();
    const results = [];
    // ONE logical save for the whole run. A run is a single user gesture
    // that checks N rivals against the same two profile endpoints; treating
    // it as N saves rewrote the profile snapshot N times (each with its own
    // `verifiedAt`, so every one of them was a genuine change the sync layer
    // had to ship) and re-uploaded the entire game log N times. The run
    // shares one verification timestamp and persists once, in the finally,
    // so a run that fails half way still saves everything it did get.
    const run = { verifiedAt: new Date().toISOString(), gamesChanged: false, profileFetched: false };
    try {
      // Sequential so we never see partial double-pulls of "me" data. The
      // progress counter is repainted between rivals rather than inside the
      // fetch, so it always reads "how many are finished", never "how many
      // have been started".
      for (const r of targets) {
        state.syncAllProgress.name = r.name;
        renderProfileCard();
        // eslint-disable-next-line no-await-in-loop
        results.push(await syncMapTapForRival(r.id, run));
        state.syncAllProgress.done++;
        renderProfileCard();
      }
    } finally {
      // Order matters only in that both happen: the day map goes out ahead
      // of the log inside persistGames() for its own reasons.
      if (run.gamesChanged) persistGames();
      // A run that came back with nothing NEW still verified the profile,
      // and that is exactly what `verifiedAt` records, so this is not gated
      // on anything having changed. It is gated on the profile actually
      // having been fetched: a run where every rival failed verified
      // nothing and must not restamp the timestamp.
      if (run.profileFetched) persistMyProfile();
      state.syncAllInFlight = false;
      state.syncAllProgress = null;
      // Stays up until the next run rather than self-clearing: it is the
      // only place the run's totals are reported, and a per-rival pill has
      // already faded by the time a long run finishes.
      state.syncAllSummary = syncAllSummary(results);
      renderProfileCard();
    }
  }

  function renderProfileCard() {
    const card = $('#profile-card');
    const actions = $('#profile-card-actions');
    const body = $('#profile-card-body');
    if (!card || !actions || !body) return;
    actions.innerHTML = '';
    body.innerHTML = '';

    const hasUsername = !!state.myMapTap;
    const hasProfile = !!state.myProfile;
    const editing = state.profileEditMode || !hasUsername;
    card.classList.toggle('is-unverified', !hasProfile);
    // Settled (verified, not editing) and not expanded: one line + Sync all.
    const compact = hasProfile && !editing && !state.profileExpanded;
    card.classList.toggle('is-compact', compact);

    // ---- Actions area ----
    if (editing) {
      actions.appendChild(el('button', {
        type: 'button',
        class: 'btn btn-primary',
        disabled: state.profileVerifying ? 'disabled' : null,
        onclick: () => {
          // Pull the current value from the input before verifying
          const inp = $('#profile-username-input');
          if (inp) {
            state.myMapTap = normalizeMapTapUsername(inp.value);
            persistMyMapTap();
          }
          verifyMyProfile();
        },
      }, state.profileVerifying ? 'Looking up…' : 'Look up profile'));
      if (hasProfile) {
        actions.appendChild(el('button', {
          type: 'button', class: 'btn btn-ghost',
          onclick: () => { state.profileEditMode = false; renderProfileCard(); },
        }, 'Cancel'));
      }
    } else {
      const targets = state.rivals.filter(r => r.maptapUsername && r.maptapUsername.trim());
      const syncAllBtn = el('button', {
        type: 'button',
        class: 'btn btn-primary',
        disabled: state.syncAllInFlight || targets.length === 0 ? 'disabled' : null,
        title: targets.length === 0
          ? 'No rivals with a MapTap username yet'
          : `Sync ${targets.length} rival${targets.length === 1 ? '' : 's'}: ${targets.map(r=>r.name).join(', ')}`,
        onclick: syncAllRivals,
      }, state.syncAllInFlight
        ? (state.syncAllProgress
            ? `Syncing ${state.syncAllProgress.done}/${state.syncAllProgress.total}…`
            : 'Syncing all…')
        : `🔄 Sync all rivals${targets.length ? ` (${targets.length})` : ''}`);
      actions.appendChild(syncAllBtn);
      actions.appendChild(el('button', {
        type: 'button', class: 'btn btn-ghost',
        title: 'Re-verify or change username',
        onclick: () => { state.profileEditMode = true; state.profileExpanded = true; renderProfileCard(); setTimeout(()=>{const i=$('#profile-username-input'); if(i)i.focus();},30); },
      }, '⋯ Change'));
      if (hasProfile) actions.appendChild(makeCardToggle('profile', state.profileExpanded, () => {
        state.profileExpanded = !state.profileExpanded;
        renderProfileCard();
      }));
    }

    // ---- Body ----
    if (editing) {
      const prompt = el('div', { class: 'profile-prompt' });
      prompt.appendChild(el('label', {
        class: 'profile-prompt-label',
        for: 'profile-username-input',
      }, 'Username or profile URL:'));
      const inp = el('input', {
        type: 'text',
        id: 'profile-username-input',
        maxlength: '128',
        placeholder: 'susmabit or https://maptap.gg/u/susmabit',
        autocomplete: 'off',
        spellcheck: 'false',
        value: state.myMapTap || '',
      });
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          state.myMapTap = normalizeMapTapUsername(inp.value);
          persistMyMapTap();
          verifyMyProfile();
        }
      });
      prompt.appendChild(inp);
      body.appendChild(prompt);
    }

    // Status / verified info
    if (state.profileError) {
      body.appendChild(el('div', { class: 'profile-status-line' }, [
        el('span', { class: 'tag err' }, '✗ Verification failed'),
        el('span', { style: 'color:var(--muted)' }, state.profileError),
      ]));
    }
    if (state.profileVerifying) {
      body.appendChild(el('div', { class: 'profile-status-line' }, [
        el('span', { class: 'syncing-spinner' }, '⟳'),
        el('span', { style: 'color:var(--muted)' }, `Fetching profile for "${state.myMapTap}"…`),
      ]));
    }

    // "Sync all rivals" progress, then its totals. This line lives on the
    // profile card because that is where the button is, and it survives the
    // compact layout (only .profile-info / .profile-hint / .profile-meta-line
    // are hidden there) so a collapsed card still reports the run.
    if (state.syncAllProgress) {
      const p = state.syncAllProgress;
      body.appendChild(el('div', { class: 'profile-status-line' }, [
        el('span', { class: 'syncing-spinner' }, '⟳'),
        el('span', { style: 'color:var(--muted)' },
          `Synced ${p.done} of ${countNoun(p.total, 'rival')}` +
          (p.name ? ` · now ${p.name}` : '') + '…'),
      ]));
    } else if (state.syncAllSummary) {
      const sum = state.syncAllSummary;
      const tag = sum.kind === 'ok' ? '✓ Synced all'
                : sum.kind === 'warn' ? '⚠ Synced all'
                : '✗ Sync all failed';
      body.appendChild(el('div', { class: 'profile-status-line' }, [
        el('span', { class: 'tag ' + sum.kind }, tag),
        el('span', { style: 'color:var(--muted)' }, sum.msg),
      ]));
    }

    if (hasProfile && !editing) {
      const p = state.myProfile;
      const verifiedLine = el('div', { class: 'profile-status-line' }, [
        // NOT "Verified" (2026-09-07 audit F03). Looking a handle up on
        // maptap.gg proves the account EXISTS; it proves nothing about who
        // is holding this browser. Establishing ownership would need a
        // server that can challenge maptap.gg, and this app has none - so
        // the label says what actually happened instead of implying a check
        // that never ran.
        el('span', { class: 'tag ok' }, '✓ Linked'),
        el('span', {}, 'Profile: '),
        el('a', {
          class: 'username',
          href: mapTapProfileUrl(state.myMapTap) || undefined,
          target: '_blank',
          rel: 'noopener noreferrer',
        }, p.nickname || state.myMapTap),
      ]);
      body.appendChild(verifiedLine);

      const info = el('div', { class: 'profile-info' });
      info.appendChild(infoCell('Total games on MapTap', Number.isFinite(p.totalGames) ? String(p.totalGames) : '—',
        p.joinDate ? `joined ${shortDate(p.joinDate)}` : ''));
      info.appendChild(infoCell('MapTap avg score', Number.isFinite(p.avgScore) ? p.avgScore.toFixed(0) : '—',
        p.totalGames ? `best ${p.bestScore} · worst ${p.worstScore}` : ''));
      // App-side stats for direct comparison. Same eligibility as the
      // dashboard strip and Records (eligibleH2HGames): both sides played,
      // rival still on the list. The average is per DAY (a day logged
      // against three rivals is one day of my scoring), which is the figure
      // MapTap's own profile average is comparable with.
      const overall = overallRecord(state.games, liveRivalIds());
      const tracked = overall.games;
      const myAppAvg = overall.myAvgByDay;
      info.appendChild(infoCell('Tracked H2H games', String(tracked),
        tracked ? `${countNoun(overall.days, 'day')} where both players played` : 'log a game to compare'));
      info.appendChild(infoCell('Your H2H avg', tracked ? myAppAvg.toFixed(0) : '—',
        tracked ? 'across tracked days only' : ''));
      body.appendChild(info);

      // Explain the gap up-front so it doesn't look like a bug
      const diff = Math.round(Math.abs((myAppAvg || 0) - (p.avgScore || 0)));
      if (tracked > 0 && diff >= 5) {
        body.appendChild(el('div', { class: 'profile-hint' }, [
          el('strong', {}, 'Different averages by design. '),
          `MapTap (${(p.avgScore || 0).toFixed(0)}) averages every daily game you've ever played. The app's H2H avg (${myAppAvg.toFixed(0)}) only includes the ${countNoun(overall.days, 'day')} a tracked rival also played; solo days aren't counted here. The gap (~${diff}) is usually because some of your best/worst days had no rival paired.`,
        ]));
      }

      // Sub-line: when last verified
      if (p.verifiedAt) {
        body.appendChild(el('div', { class: 'profile-meta-line' },
          `Last checked ${shortDate(p.verifiedAt) || 'unknown'}${p.mostRecentDate ? ` · most recent MapTap game ${shortDate(p.mostRecentDate)}` : ''}`));
      }
      const capture = makeScheduledCaptureLine();
      if (capture) body.appendChild(capture);
    } else if (!editing && hasUsername) {
      body.appendChild(el('div', { class: 'profile-status-line' }, [
        el('span', { class: 'tag warn' }, '⚠ Not linked yet'),
        el('span', { style: 'color:var(--muted)' }, `Username "${state.myMapTap}" hasn't been checked against maptap.gg.`),
      ]));
    } else if (editing && !hasUsername) {
      body.appendChild(el('div', { class: 'profile-hint' }, [
        el('strong', {}, 'Why this matters: '),
        'your username is the key the app uses to pull your daily MapTap games so it can pair them against each rival. It is looked up on maptap.gg to confirm the account exists - that is not a check of who owns it, and nothing here treats it as one. Once it resolves, click ',
        el('strong', {}, 'Sync all rivals'),
        ' to update every rivalry in one shot.',
      ]));
    }
  }

  // One quiet line, only for an account the site enabled for scheduled
  // capture (the server answered the read): whether it is on, how the last
  // run went, and the switch.
  function makeScheduledCaptureLine() {
    const sc = state.scheduledCapture;
    if (!sc) return null;
    const run = sc.lastRun;
    let text;
    if (sc.optedOut) text = 'Scheduled predictions: off';
    else if (!run) text = 'Scheduled predictions: on';
    else if (run.status === 'captured' || run.status === 'exists') {
      text = `Scheduled predictions: on · ${shortDate(run.target)} saved${run.complete === false ? ' (some players not refreshed)' : ''}`;
    } else text = `Scheduled predictions: on · last run ${shortDate(String(run.at).slice(0, 10))}: ${String(run.status).replace(/-/g, ' ')}`;
    return el('div', { class: 'profile-meta-line' }, [
      text + ' · ',
      el('button', {
        type: 'button',
        class: 'link-btn',
        onclick: () => setScheduledCapture(!!sc.optedOut),
      }, sc.optedOut ? 'Turn on' : 'Turn off'),
    ]);
  }

  // Put the profile card into edit mode and focus its username input,
  // scrolling it into view. Used by every "you need a username first" path.
  function focusProfileUsername() {
    if (state.view !== 'dashboard') setView('dashboard');
    state.profileEditMode = true;
    state.profileCollapsed = false;
    renderProfileCard();
    const card = $('#profile-card');
    if (card && typeof card.scrollIntoView === 'function') card.scrollIntoView({ block: 'start', behavior: 'smooth' });
    setTimeout(() => { const i = $('#profile-username-input'); if (i) i.focus(); }, 60);
  }

  // Chevron button that expands / collapses a settled setup card.
  function makeCardToggle(which, expanded, onToggle) {
    return el('button', {
      type: 'button',
      class: 'btn btn-ghost card-toggle' + (expanded ? ' is-open' : ''),
      'aria-expanded': expanded ? 'true' : 'false',
      'aria-controls': which + '-card-body',
      title: expanded ? 'Show less' : 'Show details',
      'aria-label': expanded ? `Collapse the ${which} card` : `Expand the ${which} card`,
      onclick: onToggle,
    }, [el('span', { class: 'card-toggle-chev', 'aria-hidden': 'true' }, '▾')]);
  }

  function infoCell(k, v, s) {
    return el('div', { class: 'profile-info-cell' }, [
      el('div', { class: 'k' }, k),
      el('div', { class: 'v' }, v),
      s ? el('div', { class: 's' }, s) : null,
    ]);
  }

  // ---------- rival network ----------
  // Opt-in, account-backed layer on top of the local rival list. Three
  // Firestore collections (see firestore.rules):
  //
  //   maptapRivalsHandles/{handleLower}  claim + handle -> uid directory
  //   maptapRivalsNetwork/{uid}          published profile + rival handles
  //   maptapRivalsLinks/{pairKey}        one doc per connected pair
  //
  // Two hard rules here. (1) Everything the UI draws comes from the local
  // cache (KEY.NETWORK), never straight from a Firestore promise, so the app
  // renders the same offline and so states are seedable. (2) Every network
  // call is best-effort: the rules ship in this repo but are deployed by
  // hand, so until that happens every read/write returns permission-denied.
  // A failure may show a status line and must never throw, block a local
  // action, or touch local rival data.
  const NET_HANDLES = 'maptapRivalsHandles';
  const NET_PROFILES = 'maptapRivalsNetwork';
  const NET_LINKS = 'maptapRivalsLinks';

  // All Firestore access flows through firebase-firestore.js (the single
  // Firestore init point; the invariant test in sync-system/tests forbids importing the SDK
  // anywhere else). Resolve it against this script's own URL so the dynamic
  // import works from a classic script whatever the page's base URL is.
  const FIRESTORE_MODULE_URL = (function () {
    const src = document.currentScript && document.currentScript.src;
    return new URL('../../../firebase-firestore.js', src || document.baseURI).href;
  })();

  let firebaseBitsPromise = null;
  function firebaseBits() {
    if (!firebaseBitsPromise) {
      firebaseBitsPromise = import(FIRESTORE_MODULE_URL)
        .then(m => ({ db: m.db, fs: m.firestore }));
      // Own the rejection here too so a failed import can never surface as an
      // unhandled promise rejection; every caller awaits inside try/catch.
      firebaseBitsPromise.catch(() => {});
    }
    return firebaseBitsPromise;
  }

  function authUser() {
    const fa = window.firebaseAuth;
    if (!fa || typeof fa.getCurrentUser !== 'function') return null;
    try { return fa.getCurrentUser(); } catch (_) { return null; }
  }

  // "Registered" mirrors the rules' isRegistered(): a real account, not the
  // anonymous guest sign-in Arena uses.
  function isRegisteredUser(u) {
    return !!u && !!u.uid && u.isAnonymous !== true;
  }

  function netStringMap(raw) {
    // Null prototype: keys come from an untrusted doc / hand-seeded cache,
    // so a '__proto__' key must not hit the Object.prototype setter.
    const out = Object.create(null);
    if (!raw || typeof raw !== 'object') return out;
    for (const [k, v] of Object.entries(raw)) {
      if (typeof k === 'string' && typeof v === 'string') out[k] = v.slice(0, 128);
    }
    return out;
  }

  // Boundary validation for a link doc (from Firestore or from a hand-seeded
  // cache): a link is only usable when it names exactly two uids.
  //
  // ACCEPTANCE (2026-09-07 audit F03). A link used to be a connection the
  // moment it existed, and either side could create it alone - so a stranger
  // could grant themselves a read of somebody's published rival list simply
  // by writing the document that authorised it. A link now records who has
  // accepted it, and only a mutually accepted one is a connection.
  //
  // `acceptedBy` absent means a link written before consent existed. Those
  // are honoured (breaking every existing connection would cost real people
  // their network for a hole that is already closed for new links), which is
  // the same call firestore.rules makes.
  function sanitizeLink(raw, id) {
    if (!raw || typeof raw !== 'object') return null;
    const uids = (Array.isArray(raw.uids) ? raw.uids : [])
      .filter(u => typeof u === 'string' && u);
    if (uids.length !== 2) return null;
    const key = (typeof raw.pairKey === 'string' && raw.pairKey)
      ? raw.pairKey
      : (id || pairKey(uids[0], uids[1]));
    if (!key) return null;
    const legacy = raw.acceptedBy === undefined || raw.acceptedBy === null;
    const acceptedBy = legacy
      ? null
      : (Array.isArray(raw.acceptedBy) ? raw.acceptedBy : [])
        .filter(u => typeof u === 'string' && uids.includes(u));
    return {
      pairKey: key,
      uids,
      acceptedBy,
      accepted: legacy || acceptedBy.length >= 2,
      handles: netStringMap(raw.handles),
      names: netStringMap(raw.names),
    };
  }

  /** Has this account accepted the link? A legacy link counts as accepted. */
  function linkAcceptedByMe(link, myUid) {
    if (!link) return false;
    if (!link.acceptedBy) return true;
    return link.acceptedBy.includes(myUid);
  }

  function normalizeNetworkCache(raw) {
    const c = (raw && typeof raw === 'object') ? raw : {};
    const links = [];
    for (const l of (Array.isArray(c.links) ? c.links : [])) {
      const clean = sanitizeLink(l, l && l.pairKey);
      if (clean) links.push(clean);
    }
    const directory = Object.create(null); // uid keys are untrusted, see netStringMap
    const rawDir = (c.directory && typeof c.directory === 'object') ? c.directory : {};
    for (const [uid_, entry] of Object.entries(rawDir)) {
      const clean = buildNetworkDoc(entry);
      if (clean) directory[uid_] = clean;
    }
    return {
      joined: c.joined === true,
      uid: typeof c.uid === 'string' ? c.uid : '',
      handle: typeof c.handle === 'string' ? c.handle : '',
      links,
      directory,
      // pairKeys already turned into a local rival once. Keeps a rival the
      // user deliberately deleted from coming back on the next refresh.
      materialized: (Array.isArray(c.materialized) ? c.materialized : [])
        .filter(k => typeof k === 'string' && k),
      notices: (Array.isArray(c.notices) ? c.notices : [])
        .filter(n => n && typeof n === 'object'),
      updatedAt: Number.isFinite(c.updatedAt) ? c.updatedAt : 0,
    };
  }

  function emptyNetworkCache() { return normalizeNetworkCache(null); }

  function myNetworkHandle() {
    return state.network.handle || normalizeMapTapUsername(state.myMapTap);
  }

  // Single source for "which of my rivals are connected" and "which link
  // peers still need a local rival". Skipped entirely when not joined, which
  // is what makes every link path a no-op for signed-out users (AC2.5).
  function networkLinkState() {
    const c = state.network;
    if (!c.joined || !c.uid) return { toAdd: [], linkedRivalIds: new Map() };
    // PENDING LINKS ARE NOT CONNECTIONS. Passing them through here would let
    // a stranger's unaccepted invitation materialise a rival row in someone
    // else's app, which is the spam half of the same hole.
    return mergeIncomingLinks(state.rivals, c.links.filter(l => l.accepted), c.uid, c.directory, {
      skipPairKeys: c.materialized,
    });
  }

  /**
   * Invitations waiting on THIS account: links where the other side has
   * accepted and we have not. `tryLinkRival` clears these automatically for
   * anyone already in the rival list (adding someone as a rival IS the
   * consent); what is left are requests from people the user has not named,
   * and those are shown for an explicit answer.
   */
  function pendingIncomingLinks() {
    const c = state.network;
    if (!c.joined || !c.uid) return [];
    return c.links.filter(l => !l.accepted && !linkAcceptedByMe(l, c.uid));
  }

  /** Peer uid on a link, or '' when the shape is wrong. */
  function linkPeerUid(link, myUid) {
    return (link && link.uids.find(u => u !== myUid)) || '';
  }

  /** Accept a pending invitation: the one update firestore.rules permits. */
  async function acceptLink(pk) {
    const c = state.network;
    const link = c.links.find(l => l.pairKey === pk);
    if (!link || !c.uid || linkAcceptedByMe(link, c.uid)) return;
    try {
      const { db, fs } = await firebaseBits();
      await fs.updateDoc(fs.doc(db, NET_LINKS, pk), {
        acceptedBy: [...(link.acceptedBy || []), c.uid],
        acceptedAt: fs.serverTimestamp(),
      });
      await refreshNetwork();
    } catch (err) {
      setNetworkStatus('err', networkErrorText(err));
      renderNetworkCard();
    }
  }

  /** Decline: the same delete either side already uses to disconnect. */
  async function declineLink(pk) {
    state.network.links = state.network.links.filter(l => l.pairKey !== pk);
    persistNetwork();
    renderNetworkSurfaces();
    await deleteLinkDoc(pk);
  }

  function networkErrorText(err) {
    const code = String((err && (err.code || err.message)) || '');
    if (/permission-denied|insufficient permissions/i.test(code)) {
      return 'Permission denied. The handle may be claimed by another account, or the network rules are not deployed yet.';
    }
    if (/unavailable|offline|failed to fetch|network/i.test(code)) {
      return 'Could not reach the network right now. Your local data is untouched.';
    }
    return 'Network request failed. Your local data is untouched.';
  }

  function setNetworkStatus(kind, msg) {
    state.networkStatus = msg ? { kind, msg } : null;
  }

  // Fire-and-forget wrapper. Every network side effect is optional by
  // definition, so none of them may surface as an unhandled rejection.
  function netFire(p) {
    if (p && typeof p.catch === 'function') p.catch(() => {});
  }

  // ---- writes (all best-effort) ----

  function networkDocPayload(handle) {
    return buildNetworkDoc({
      handle,
      name: state.me,
      icon: state.myIcon,
      rivals: state.rivals.map(r => ({
        handle: r.maptapUsername,
        name: r.name,
        icon: r.icon,
      })),
    });
  }

  async function publishNetworkDoc() {
    const c = state.network;
    if (!c.joined || !c.uid) return;
    const user = authUser();
    if (!isRegisteredUser(user) || user.uid !== c.uid) return;
    const payload = networkDocPayload(myNetworkHandle());
    if (!payload) return;
    try {
      const { db, fs } = await firebaseBits();
      await fs.setDoc(fs.doc(db, NET_PROFILES, c.uid), {
        ...payload,
        updatedAt: fs.serverTimestamp(),
      });
    } catch (_) {
      // Silent: republishing is housekeeping, not something the user asked
      // for. The next successful join/refresh puts the doc right.
    }
  }

  let publishTimer = null;
  function schedulePublishNetworkDoc() {
    if (!state.network.joined) return;
    clearTimeout(publishTimer);
    publishTimer = setTimeout(() => netFire(publishNetworkDoc()), 1200);
  }

  async function joinNetwork() {
    const user = authUser();
    const handle = normalizeMapTapUsername(state.myMapTap);
    if (!isRegisteredUser(user) || !handle || !state.myProfile) return;
    const key = handleKey(handle);
    if (!key) return;

    state.networkBusy = 'join';
    setNetworkStatus(null, null);
    renderNetworkCard();
    try {
      const { db, fs } = await firebaseBits();
      await fs.setDoc(fs.doc(db, NET_HANDLES, key), {
        uid: user.uid,
        nickname: handle,
        updatedAt: fs.serverTimestamp(),
      });
      const payload = networkDocPayload(handle);
      await fs.setDoc(fs.doc(db, NET_PROFILES, user.uid), {
        ...payload,
        updatedAt: fs.serverTimestamp(),
      });
      state.network.joined = true;
      state.network.uid = user.uid;
      state.network.handle = handle;
      state.network.updatedAt = Date.now();
      persistNetwork();
      setNetworkStatus('ok', 'You are on the network as ' + handle + '.');
      state.networkBusy = null;
      renderNetworkCard();
      await refreshNetwork();
      // Any rival that already has a handle may be a member; connect them.
      for (const r of state.rivals.slice()) await tryLinkRival(r);
    } catch (err) {
      setNetworkStatus('err', networkErrorText(err));
    } finally {
      state.networkBusy = null;
      renderNetworkCard();
    }
  }

  async function leaveNetwork() {
    const c = state.network;
    const user = authUser();
    state.networkBusy = 'leave';
    setNetworkStatus(null, null);
    renderNetworkCard();
    try {
      if (isRegisteredUser(user) && user.uid === c.uid) {
        const { db, fs } = await firebaseBits();
        const key = handleKey(myNetworkHandle());
        let failed = false;
        if (key) {
          try { await fs.deleteDoc(fs.doc(db, NET_HANDLES, key)); } catch (_) { failed = true; }
        }
        try { await fs.deleteDoc(fs.doc(db, NET_PROFILES, c.uid)); } catch (_) { failed = true; }
        // AND THE PAIR LINKS (2026-09-07 audit F18). Leaving used to delete
        // the handle claim and the published profile and leave every pair
        // document behind: an invisible connection that no surface listed,
        // that the peer's client still counted, and that would silently
        // reconnect the moment the user rejoined. The links are read from
        // Firestore rather than from the local cache so a device that has
        // been offline still sweeps the ones it never saw.
        let links = c.links.slice();
        try {
          const snap = await fs.getDocs(fs.query(
            fs.collection(db, NET_LINKS),
            fs.where('uids', 'array-contains', c.uid)
          ));
          links = [];
          snap.forEach(d => { links.push({ pairKey: d.id }); });
        } catch (_) {
          // Fall back to the cache: a partial sweep beats none, and the
          // retry below covers what it misses.
        }
        let linksLeft = 0;
        for (const l of links) {
          try { await fs.deleteDoc(fs.doc(db, NET_LINKS, l.pairKey)); }
          catch (_) { linksLeft++; }
        }
        if (linksLeft) failed = true;
        setNetworkStatus(failed ? 'warn' : 'ok', leaveNetworkMessage(true, failed));
      } else {
        // Signed out (or on another account): the published docs cannot be
        // touched from here, so say exactly that instead of claiming a
        // deletion that did not happen.
        setNetworkStatus('warn', leaveNetworkMessage(false, false));
      }
    } catch (err) {
      setNetworkStatus('err', networkErrorText(err));
    } finally {
      // The local cache always clears: leaving must never strand the card in
      // a joined state because a delete failed.
      state.network = emptyNetworkCache();
      persistNetwork();
      state.networkBusy = null;
      renderNetworkSurfaces();
    }
  }

  // What "Leave network" actually achieved. `registered` = we could reach
  // Firestore as the joining account; `failed` = a delete was refused.
  function leaveNetworkMessage(registered, failed) {
    if (!registered) {
      return 'Cleared the network data on this device only. Sign in with the account you joined on and leave again to remove your published profile and handle claim.';
    }
    if (failed) {
      return 'Left the network on this device, but removing some of your published data failed (permission or connection). Sign in and leave again to retry - leaving is safe to repeat.';
    }
    return 'You left the rival network: your published profile, handle claim and connections are removed. Your rivals and games are untouched.';
  }

  // Look the rival's handle up in the claim directory and, when it belongs to
  // another member, create the pair doc. Missing claim = not a member, which
  // is a normal outcome and stays silent (AC2.2).
  async function tryLinkRival(rival) {
    const c = state.network;
    if (!c.joined || !c.uid || !rival) return;
    const user = authUser();
    if (!isRegisteredUser(user) || user.uid !== c.uid) return;
    const key = handleKey(rival.maptapUsername);
    if (!key || key === handleKey(myNetworkHandle())) return;
    try {
      const { db, fs } = await firebaseBits();
      const claim = await fs.getDoc(fs.doc(db, NET_HANDLES, key));
      if (!claim.exists()) return;
      const peerUid = claim.data().uid;
      const pk = pairKey(c.uid, peerUid);
      if (!pk) return;
      const ref = fs.doc(db, NET_LINKS, pk);
      const existing = await fs.getDoc(ref);
      if (!existing.exists()) {
        // An INVITATION. It grants the other side nothing until they accept;
        // firestore.rules refuses a create that pre-names both acceptors.
        await fs.setDoc(ref, {
          uids: [c.uid, peerUid].sort(),
          acceptedBy: [c.uid],
          handles: { [c.uid]: myNetworkHandle(), [peerUid]: claim.data().nickname || key },
          names: { [c.uid]: state.me },
          createdBy: c.uid,
          createdAt: fs.serverTimestamp(),
        });
      } else {
        // They invited us first. Reaching this line means the user has just
        // added THIS person as a rival by their MapTap handle - naming
        // somebody is the consent, so the invitation is accepted here rather
        // than queued for a second confirmation of the same decision.
        // Invitations from people the user has NOT named stay pending and
        // are answered in the network card.
        const link = sanitizeLink(existing.data(), existing.id);
        if (link && !linkAcceptedByMe(link, c.uid)) {
          await fs.updateDoc(ref, {
            acceptedBy: [...(link.acceptedBy || []), c.uid],
            acceptedAt: fs.serverTimestamp(),
          });
        }
      }
      await refreshNetwork();
    } catch (_) {
      // Soft-fail: the rival is already saved locally either way.
    }
  }

  async function deleteLinkDoc(pk) {
    if (!pk || !state.network.joined) return;
    try {
      const { db, fs } = await firebaseBits();
      await fs.deleteDoc(fs.doc(db, NET_LINKS, pk));
    } catch (_) {
      // Best effort by design: the local rival is already gone (AC2.4).
    }
  }

  // ---- read + reconcile ----

  async function refreshNetwork(opts) {
    const manual = !!(opts && opts.manual);
    const c = state.network;
    const user = authUser();
    if (!c.joined || !c.uid) return;
    if (!isRegisteredUser(user) || user.uid !== c.uid) {
      if (manual) {
        // A precondition, not a failure: nothing is broken, the user just
        // isn't signed in on the account that joined. Red would read as
        // "the network is down", so this stays a warn.
        setNetworkStatus('warn', 'Sign in with the account you joined on to refresh.');
        renderNetworkCard();
      }
      return;
    }
    if (state.networkBusy === 'refresh') return;
    state.networkBusy = 'refresh';
    if (manual) renderNetworkCard();
    try {
      const { db, fs } = await firebaseBits();
      const snap = await fs.getDocs(fs.query(
        fs.collection(db, NET_LINKS),
        fs.where('uids', 'array-contains', c.uid)
      ));
      const links = [];
      snap.forEach(d => {
        const clean = sanitizeLink(d.data(), d.id);
        if (clean) links.push(clean);
      });

      const peers = new Set();
      for (const l of links) for (const u of l.uids) if (u !== c.uid) peers.add(u);
      const directory = Object.create(null); // uid keys are untrusted, see netStringMap
      for (const p of peers) {
        try {
          const d = await fs.getDoc(fs.doc(db, NET_PROFILES, p));
          const clean = d.exists() ? buildNetworkDoc(d.data()) : null;
          if (clean) directory[p] = clean;
        } catch (_) {
          // One unreadable peer must not sink the whole refresh.
        }
      }

      c.links = links;
      c.directory = directory;
      c.updatedAt = Date.now();
      persistNetwork();
      applyIncomingLinks();
      if (manual) setNetworkStatus('ok', 'Network up to date.');
    } catch (err) {
      if (manual) setNetworkStatus('err', networkErrorText(err));
    } finally {
      state.networkBusy = null;
      renderNetworkSurfaces();
    }
  }

  // Materialize link peers that have no local rival yet. Idempotent twice
  // over: the merge matches by handle, and every materialized pairKey is
  // remembered so a rival the user then deletes never comes back (AC2.3).
  function applyIncomingLinks() {
    const c = state.network;
    const { toAdd } = networkLinkState();
    if (!toAdd.length) return;
    const notices = c.notices.slice();
    toAdd.forEach(draft => {
      state.rivals.push({
        id: uid(),
        name: draft.name,
        color: COLORS[state.rivals.length % COLORS.length],
        icon: draft.icon || ICONS[state.rivals.length % ICONS.length],
        maptapUsername: draft.handle,
        createdAt: Date.now(),
      });
      c.materialized.push(draft.pairKey);
      notices.push({
        pairKey: draft.pairKey,
        name: draft.name,
        icon: draft.icon || '🤝',
        at: Date.now(),
      });
    });
    c.notices = notices;
    persistRivals();
    persistNetwork();
    refreshRivalSelects();
  }

  function dismissNetworkNotice(pk) {
    state.network.notices = state.network.notices.filter(n => n.pairKey !== pk);
    persistNetwork();
    renderNetworkNotices();
  }

  // One-tap add from the discovery list: same shape as a modal-created rival,
  // then an immediate link attempt because a discovered person is very likely
  // a member themselves.
  function addRivalFromDiscovery(entry) {
    const key = handleKey(entry.handle);
    if (!key) return;
    if (state.rivals.some(r => handleKey(r.maptapUsername) === key)) return;
    const rival = {
      id: uid(),
      name: entry.name || entry.handle,
      color: COLORS[state.rivals.length % COLORS.length],
      icon: entry.icon || ICONS[state.rivals.length % ICONS.length],
      maptapUsername: entry.handle,
      createdAt: Date.now(),
    };
    state.rivals.push(rival);
    persistRivals();
    refreshRivalSelects();
    renderRival();
    netFire(publishNetworkDoc());
    netFire(tryLinkRival(rival));
  }

  // ---- rendering (cache-driven) ----

  // Repaint every surface the network touches, wherever the user is standing:
  // card and notices live on the dashboard, connected chips on the rival
  // grid, the discovery section on the rival detail view.
  function renderNetworkSurfaces() {
    renderNetworkCard();
    renderNetworkNotices();
    if (state.view === 'dashboard') renderRivalGrid();
    else if (state.view === 'rival') renderRival();
  }

  function renderNetworkCard() {
    const card = $('#network-card');
    const actions = $('#network-card-actions');
    const body = $('#network-card-body');
    if (!card || !actions || !body) return;
    actions.innerHTML = '';
    body.innerHTML = '';

    const c = state.network;
    const joined = c.joined && !!c.uid;
    const user = authUser();
    const registered = isRegisteredUser(user);
    const handle = normalizeMapTapUsername(state.myMapTap);
    const verified = !!state.myProfile && !!handle;
    const busy = state.networkBusy;
    card.classList.toggle('is-joined', joined);
    // Compact once joined (or while joining is impossible because the user
    // is signed out / unverified): the hint text waits behind the chevron.
    const compact = !state.networkExpanded && !state.networkStatus && (joined || !registered || !verified);
    card.classList.toggle('is-compact', compact);

    if (joined) {
      actions.appendChild(el('button', {
        type: 'button',
        class: 'btn btn-ghost network-btn network-refresh-btn',
        disabled: busy ? 'disabled' : null,
        title: 'Check for new connections',
        onclick: () => netFire(refreshNetwork({ manual: true })),
      }, busy === 'refresh' ? 'Refreshing…' : '🔄 Refresh'));
      actions.appendChild(el('button', {
        type: 'button',
        class: 'btn btn-ghost network-btn network-leave-btn',
        disabled: busy ? 'disabled' : null,
        title: 'Remove your published profile and handle claim',
        onclick: () => netFire(leaveNetwork()),
      }, busy === 'leave' ? 'Leaving…' : 'Leave network'));
    } else {
      // Signed out: the button stays live and opens the shared sign-in
      // modal (or says what is missing) instead of sitting disabled and
      // silent. Unverified: same, with the hint as a status line.
      actions.appendChild(el('button', {
        type: 'button',
        class: 'btn btn-primary network-btn network-join-btn',
        disabled: busy ? 'disabled' : null,
        title: !registered
          ? 'Sign in to join the rival network'
          : !verified
            ? 'Look up your MapTap profile first'
            : 'Publish your handle so your rivals can connect with you',
        onclick: () => {
          if (!registered) {
            const ui = window.authUI;
            if (ui && typeof ui.showAuthModal === 'function') { ui.showAuthModal(); return; }
            setNetworkStatus('info', 'Sign in with the button at the top of the page to join the rival network.');
            renderNetworkCard();
            return;
          }
          if (!verified) {
            setNetworkStatus('info', 'Look up your MapTap profile (the card above) before joining.');
            renderNetworkCard();
            return;
          }
          netFire(joinNetwork());
        },
      }, busy === 'join' ? 'Joining…' : 'Join rival network'));
    }
    actions.appendChild(makeCardToggle('network', state.networkExpanded, () => {
      state.networkExpanded = !state.networkExpanded;
      renderNetworkCard();
    }));

    if (joined) {
      const linked = networkLinkState().linkedRivalIds;
      body.appendChild(el('div', { class: 'network-status-line' }, [
        el('span', { class: 'tag ok' }, '✓ On the network'),
        el('span', {}, 'Published as '),
        el('span', { class: 'network-handle' }, c.handle || handle || 'your handle'),
      ]));
      const pending = pendingIncomingLinks();
      body.appendChild(el('div', { class: 'network-meta' },
        `${linked.size} connected rival${linked.size === 1 ? '' : 's'}`
        + ` · ${c.links.length} pair link${c.links.length === 1 ? '' : 's'}`
        + (pending.length ? ` · ${pending.length} awaiting your answer` : '')
        + (c.updatedAt ? ` · checked ${new Date(c.updatedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : '')));
      // CONNECTION REQUESTS. A request grants nothing on its own: until it
      // is accepted here the other side cannot read this account's published
      // rival list. Adding somebody as a rival by their handle accepts their
      // request automatically (naming them is the consent), so what reaches
      // this list is people the user has not named.
      if (pending.length) {
        const box = el('div', { class: 'network-requests', role: 'group', 'aria-label': 'Connection requests' });
        box.appendChild(el('div', { class: 'network-requests-title' },
          `Connection request${pending.length === 1 ? '' : 's'}`));
        pending.forEach(l => {
          const peerUid = linkPeerUid(l, c.uid);
          const who = (l.names && l.names[peerUid])
            || (l.handles && l.handles[peerUid])
            || 'A MapTap member';
          box.appendChild(el('div', { class: 'network-request' }, [
            el('span', { class: 'network-request-who' },
              `${who} wants to connect. They can read your published rival list only if you accept.`),
            el('button', {
              type: 'button',
              class: 'btn btn-primary network-btn',
              onclick: () => netFire(acceptLink(l.pairKey)),
            }, 'Accept'),
            el('button', {
              type: 'button',
              class: 'btn btn-ghost network-btn',
              onclick: () => netFire(declineLink(l.pairKey)),
            }, 'Decline'),
          ]));
        });
        body.appendChild(box);
      }
      if (!registered) {
        body.appendChild(el('div', { class: 'network-hint' },
          'Signed out on this device. The list below is your last synced state; sign back in to check for new connections.'));
      }
    } else if (!registered) {
      body.appendChild(el('div', { class: 'network-hint' }, [
        el('strong', {}, 'Sign in to join the rival network. '),
        'Members can find each other by MapTap handle: add someone as a rival and, if they are on the network too, you are both connected automatically.',
      ]));
    } else if (!verified) {
      body.appendChild(el('div', { class: 'network-hint' }, [
        el('strong', {}, 'Look up your MapTap profile first. '),
        'Your handle is your name on the network, so it is checked against maptap.gg to confirm the account exists. Use the "Look up profile" button in the profile card above. First claim wins: nobody can take a handle you have already claimed, and deleting your claim releases it.',
      ]));
    } else {
      body.appendChild(el('div', { class: 'network-hint' }, [
        el('strong', {}, 'Joining publishes '),
        `your handle (${handle}), your display name, your icon, and the handles of the rivals you track. Only rivals whose connection you have ACCEPTED can read that list, and it is what lets them discover each other. Anyone else asking to connect appears here as a request first. Scores, games and notes are never published. Leaving deletes all of it, connections included.`,
      ]));
    }

    if (state.networkStatus) {
      const kind = state.networkStatus.kind === 'err' ? 'err'
        : state.networkStatus.kind === 'ok' ? 'ok' : 'warn';
      body.appendChild(el('div', { class: 'network-status-line' }, [
        el('span', { class: 'tag ' + kind },
          kind === 'err' ? '✗ Network' : kind === 'ok' ? '✓ Network' : '· Network'),
        el('span', { class: 'network-status-text' }, state.networkStatus.msg),
      ]));
    }
  }

  function renderNetworkNotices() {
    const host = $('#network-notices');
    if (!host) return;
    host.innerHTML = '';
    const notices = state.network.notices;
    if (!notices.length) { host.hidden = true; return; }
    host.hidden = false;
    notices.forEach(n => {
      host.appendChild(el('div', { class: 'network-notice' }, [
        el('span', { class: 'network-notice-icon', 'aria-hidden': 'true' }, n.icon || '🤝'),
        el('span', { class: 'network-notice-text' },
          `${n.name || 'Someone'} added you as a rival, you are now connected.`),
        el('button', {
          type: 'button',
          class: 'network-notice-dismiss',
          'aria-label': `Dismiss the notice about ${n.name || 'a new connection'}`,
          title: 'Dismiss',
          onclick: () => dismissNetworkNotice(n.pairKey),
        }, '×'),
      ]));
    });
  }

  // "Their rivals" for the currently viewed rival. Only ever drawn for a
  // connected rival whose peer profile we actually hold (AC3.4).
  function renderDiscoverySection(rival, linkedRivalIds) {
    const section = $('#discovery-section');
    const list = $('#discovery-list');
    const sub = $('#discovery-sub');
    if (!section || !list) return;
    list.innerHTML = '';
    if (sub) sub.textContent = '';

    const c = state.network;
    const pk = rival ? linkedRivalIds.get(rival.id) : null;
    if (!c.joined || !pk) { section.hidden = true; return; }
    const link = c.links.find(l => l.pairKey === pk);
    const peerUid = link ? link.uids.find(u => u !== c.uid) : null;
    const peer = peerUid ? c.directory[peerUid] : null;
    if (!peer) { section.hidden = true; return; }

    section.hidden = false;
    const theirs = peer.rivals || [];
    const suggestions = buildDiscoveryList(theirs, myNetworkHandle(), state.rivals);
    const mineKeys = new Set(state.rivals.map(r => handleKey(r.maptapUsername)).filter(Boolean));
    const myKey = handleKey(myNetworkHandle());
    const already = theirs.filter(p => {
      const k = handleKey(p.handle);
      return k && k !== myKey && mineKeys.has(k);
    });

    if (sub) {
      sub.textContent = `${rival.name} tracks ${theirs.length} rival${theirs.length === 1 ? '' : 's'} with a MapTap handle`;
    }

    if (!suggestions.length) {
      list.appendChild(el('p', { class: 'discovery-empty' },
        already.length
          ? 'You already track everyone they do.'
          : 'Nobody new to discover here yet.'));
    }

    suggestions.forEach(p => {
      list.appendChild(el('div', { class: 'discovery-row' }, [
        el('span', { class: 'discovery-icon', 'aria-hidden': 'true' }, p.icon || '🎯'),
        el('span', { class: 'discovery-name' }, p.name),
        el('a', {
          class: 'discovery-handle',
          href: mapTapProfileUrl(p.handle) || undefined,
          target: '_blank',
          rel: 'noopener noreferrer',
          title: 'Open their maptap.gg profile',
        }, '@' + p.handle),
        el('button', {
          type: 'button',
          class: 'discovery-add-btn',
          title: `Add ${p.name} as a rival`,
          'aria-label': `Add ${p.name} as a rival`,
          onclick: () => addRivalFromDiscovery(p),
        }, '+ Add'),
      ]));
    });

    if (already.length) {
      list.appendChild(el('p', { class: 'discovery-already' },
        'Already in your list: ' + already.map(p => `${p.icon || ''} ${p.name}`.trim()).join(', ')));
    }
  }

  // ---- auth wiring ----
  // firebase-config.js is a deferred ES module, so `window.firebaseAuth` may
  // not exist yet when this classic script runs its init. Hook the adapter if
  // it is there, otherwise wait for the `firebaseAuthReady` event the module
  // dispatches (same pattern as sync-modal-integration.js).
  let networkAuthWired = false;
  function initNetworkAuth() {
    if (networkAuthWired) return;
    const fa = window.firebaseAuth;
    if (!fa || typeof fa.onAuthStateChange !== 'function') {
      window.addEventListener('firebaseAuthReady', initNetworkAuth, { once: true });
      return;
    }
    networkAuthWired = true;
    fa.onAuthStateChange(() => {
      // Signing in or out only changes what the card offers; the data on
      // screen keeps coming from the cache either way.
      renderNetworkCard();
      // Only a joined member has anything to fetch. Everyone else (signed
      // out, guest, never joined) stays entirely off Firestore.
      netFire(refreshNetwork());
    });
  }

  // mapTapHistoryToRounds lives in stats.js (bound at the top of this IIFE) so
  // the profile-history → per-day-rounds conversion can be unit-tested in node.

  // Geographic continent from (lat, lng). The first matching rule wins, so a
  // narrow carve-out must come before any wider rule that also covers it.
  // The Americas, Oceania and the Pacific are boxes. Africa and Europe are
  // polygons, because the lines separating them from each other and from
  // Asia run through seas and straits no rectangle can follow: until
  // 2026-09-13 an Africa box tested before Europe and Asia filed Israel, the
  // Gulf, Iran, Athens, Malta and Gibraltar under Africa, and a flat 7N line
  // put Venezuela's coast in North America. In the Old World, whatever lies
  // outside both polygons is Asia.
  //
  // The boundaries are the conventional ones: Europe/Africa through the
  // Strait of Gibraltar and the middle of the Mediterranean (Malta and Sicily
  // Europe, Tunisia and Libya Africa); Africa/Asia along the Suez Canal, the
  // Gulf of Suez, the Red Sea and the Gulf of Aden (Sinai Asia); Europe/Asia
  // along the Aegean (the Greek islands Europe, the Turkish coast Asia), the
  // Dardanelles, the Sea of Marmara and the Bosporus, the Black Sea, the
  // Greater Caucasus ridge that Russia's southern border follows, the
  // Caspian, the Ural River and the Ural Mountains (Cyprus, the South
  // Caucasus and Kazakhstan's Caspian coast Asia); the Caribbean islands
  // North America and the mainland from Colombia to Guyana South America;
  // Asia/Oceania at Indonesia's borders (New Guinea splits at 141E, Timor is
  // Asia and Darwin Oceania, Palau, Guam and Micronesia Oceania). The lines
  // are traced to within about 20 km: every city lands on the right side, a
  // cape or islet sitting on a strait may not. tests/app-helpers.test.js pins
  // real cities on every boundary (CONTINENT_CITIES); check a change there.
  //
  // There is deliberately no Antarctica bucket (owner call, 2026-08-15): a
  // polar round or two is noise next to the real continents, so everything
  // below 60°S falls through to 'Other'. No remaining rule reaches that far
  // south (the lowest floor is South America at -56°).

  // [lat, lng] vertices, west to east. Africa's northern edge and Europe's
  // southern edge share them, so no point in the Mediterranean belongs to
  // both polygons or to neither.
  const MEDITERRANEAN_LINE = [
    [35.95, -26],                   // Atlantic, north of Madeira and the Canaries
    [35.95, -2],                    // Strait of Gibraltar, Alboran Sea
    [37.3, 1], [38, 8.5],           // Algeria's coast / the Balearics, Sardinia
    [37.35, 11], [36.3, 11.6],      // Cap Bon / Pantelleria
    [35.3, 12.3], [34, 13.5],       // Tunisia's east coast / Lampedusa, Malta
    [34, 23],                       // Libya / Crete
  ];
  const AFRICA_POLYGON = MEDITERRANEAN_LINE.concat([
    [31.6, 32.35], [30.6, 32.35], [29.9, 32.6],   // Port Said, the Suez Canal, Suez
    [28.3, 33.3], [27.75, 33.95],                  // Gulf of Suez, Sinai to the east
    [27, 34.5], [24, 36.3], [20, 38.5], [15.5, 41], [12.9, 43.2],   // Red Sea
    [12.5, 43.45], [12.1, 45], [11.95, 51.6],     // Bab-el-Mandeb, Gulf of Aden
    [11, 53], [0, 58], [-18, 64.5],               // Indian Ocean: Seychelles, Mauritius
    [-35, 64.5], [-35, -26],                      // Southern Ocean; Atlantic, Cape Verde
  ]);
  const EUROPE_POLYGON = [[35.95, -32]].concat(MEDITERRANEAN_LINE, [
    [35, 29], [36.5, 28.4], [36.64, 27.95],         // east of Crete and Rhodes
    [36.64, 27.45], [36.75, 27.4], [36.96, 27.35],  // Symi, Kos / Datca, Bodrum
    [37, 27.15], [37.3, 27], [37.75, 27.1],         // Kalymnos, Leros, Samos
    [38, 26.75], [38.3, 26.22], [38.6, 26.25],      // Chios / Cesme, Karaburun
    [39.2, 26.72], [39.42, 26.5], [39.42, 25.9],    // Lesbos
    [39.9, 25.9], [40, 26.19],                      // Lemnos / Bozcaada
    [40.15, 26.39], [40.4, 26.69],                  // Dardanelles
    [40.7, 27.2], [40.85, 28.5], [40.99, 29],       // Sea of Marmara
    [41.05, 29.02], [41.22, 29.12],                 // Bosporus
    [42.3, 30], [43.1, 34], [43.3, 38.5], [43.39, 40],             // Black Sea, to the Psou
    [43.55, 40.6], [43.2, 42.5], [42.9, 43.8], [42.72, 44.63],     // Greater Caucasus ridge
    [42.5, 45.7], [41.95, 46.3], [41.2, 47.2], [41.25, 47.9], [41.87, 48.58],
    [42.3, 50], [45, 50], [46.9, 51.95],            // Caspian, to the Ural's mouth
    [48.5, 51.75], [49.1, 51.9], [50.2, 51.2],      // Ural River
    [51.2, 51.35], [51.5, 53.3], [51.72, 55.1], [51.2, 58.6],
    [53.4, 59], [55, 59.9], [56.8, 60.05], [58, 59.3],             // Ural Mountains
    [60, 59.4], [62, 59.3], [64, 59.6], [65.5, 60.5],
    [66.5, 63], [67.5, 65.2], [68.5, 66.2],                        // Polar Urals
    [70, 64.5], [73.5, 63.5], [77, 69.5], [82, 69.5],              // Kara Sea, Novaya Zemlya
    [82, -10], [60, -10], [60, -32],                // Arctic; Iceland and Greenland are ruled first
  ]);

  // Even-odd ray casting over [lat, lng] vertices. Neither polygon crosses
  // the antimeridian, so plain longitudes compare correctly.
  function inPolygon(lat, lng, polygon) {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const [latI, lngI] = polygon[i];
      const [latJ, lngJ] = polygon[j];
      if ((latI > lat) !== (latJ > lat)
        && lng < lngI + ((lat - latI) * (lngJ - lngI)) / (latJ - latI)) {
        inside = !inside;
      }
    }
    return inside;
  }

  function classifyContinent(lat, lng) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return 'Unknown';
    // Northern Pacific islands (Hawaii): strict lng cutoff so Mexican
    // Baja (e.g. Cabo at -110) stays in North America below.
    if (lat >= 0 && lat < 30 && lng < -140) return 'Oceania';
    // Southern Pacific islands (Easter Island at -109, French Polynesia,
    // Pitcairn, Cook Islands): no mainland this far south so safe.
    if (lat > -30 && lat < 0 && lng < -100) return 'Oceania';
    // Iceland must be tested BEFORE Greenland: its box (63..67, -25..-13)
    // sits entirely inside Greenland's (>60, -75..-10), so with the old
    // order the Iceland rule was dead code and Reykjavik came out North
    // America (found by tests/app-helpers.test.js, fixed 2026-08-15). The
    // only other land in Iceland's box is open sea; East Greenland's coast
    // is west of -25 and stays in the Greenland rule.
    if (lat > 63 && lat < 67 && lng > -25 && lng < -13) return 'Europe'; // Iceland
    if (lat > 60 && lng > -75 && lng < -10) return 'North America'; // Greenland
    // South America's Caribbean coast (Colombia east of the Panama border,
    // Venezuela, the Guianas), carved out of the North America box below:
    // south of 12N, leaving Aruba, Curacao and Bonaire in the Caribbean, and
    // east of 62W south of 10N, leaving Trinidad and Tobago there too.
    if (lat >= 7 && lat < (lng > -62 ? 10 : 12) && lng > -77.4 && lng < -52) return 'South America';
    if (lat >= 7 && lat <= 84 && lng >= -170 && lng <= -52) return 'North America';
    // South America, widened west to include Galápagos (-91°)
    if (lat >= -56 && lat <= 13 && lng >= -92 && lng <= -34) return 'South America';
    // Australia; its line with Indonesia runs through the Timor and Arafura seas at 11S
    if (lat >= -50 && lat <= -11 && lng >= 110 && lng <= 180) return 'Oceania';
    if (lat >= -47 && lat <= -34 && lng >= 165 && lng <= 180) return 'Oceania';   // NZ
    // New Guinea east of the Indonesian border (141E), Melanesia, Fiji
    if (lat >= -25 && lat <= 5 && lng >= 141 && lng <= 180) return 'Oceania';
    // Palau, Guam, the Marianas, Micronesia, the Marshalls: north of
    // Indonesia, east of the Philippines, south of Japan's Bonin Islands.
    if (lat >= 0 && lat < 24.5 && lng >= 129 && lng <= 180) return 'Oceania';
    if (inPolygon(lat, lng, AFRICA_POLYGON)) return 'Africa';
    if (inPolygon(lat, lng, EUROPE_POLYGON)) return 'Europe';
    if (lat >= -11 && lat <= 80 && lng >= 25 && lng <= 180) return 'Asia';
    return 'Other';
  }

  // Visual tokens per continent — used by the rival-detail breakdown.
  const CONTINENT_META = {
    'Africa':        { icon: '🌍', color: '#f59e0b' },
    'Europe':        { icon: '🇪🇺', color: '#3b82f6' },
    'Asia':          { icon: '🌏', color: '#ef4444' },
    'Oceania':       { icon: '🦘', color: '#10b981' },
    'North America': { icon: '🌎', color: '#8b5cf6' },
    'South America': { icon: '🏔️', color: '#06b6d4' },
    'Other':         { icon: '🌐', color: '#6b7280' },
    'Unknown':       { icon: '❓', color: '#6b7280' },
  };

  // Continent-level aggregates over a rival's games. Only games that have
  // a `cities` array (i.e. synced from MapTap) contribute; manually-paste
  // games are silently skipped, with the calling UI explaining the gap.
  // Rounds without a finite numeric lat AND lng are excluded outright (same
  // coordNum contract as myAvgByContinent in stats.js): Number(null) is 0,
  // so without the guard a coordinate-less round would reach the classifier
  // as the valid point (0, 0) and be bucketed as Africa.
  function continentBreakdown(games) {
    const buckets = new Map();
    let totalRounds = 0;
    for (const g of games) {
      if (!Array.isArray(g.cities) || g.cities.length !== N_LOCS) continue;
      if (!Array.isArray(g.myScores) || !Array.isArray(g.theirScores)) continue;
      for (let i = 0; i < N_LOCS; i++) {
        const c = g.cities[i] || {};
        const lat = coordNum(c.lat);
        const lng = coordNum(c.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const continent = classifyContinent(lat, lng);
        if (!buckets.has(continent)) {
          buckets.set(continent, {
            continent, rounds: 0,
            mySum: 0, theirSum: 0,
            myWins: 0, theirWins: 0, ties: 0,
            myBest: -Infinity, myWorst: Infinity,
          });
        }
        const b = buckets.get(continent);
        const my = Number(g.myScores[i]) || 0;
        const them = Number(g.theirScores[i]) || 0;
        b.rounds++;
        totalRounds++;
        b.mySum += my;
        b.theirSum += them;
        if (my > them) b.myWins++;
        else if (my < them) b.theirWins++;
        else b.ties++;
        if (my > b.myBest) b.myBest = my;
        if (my < b.myWorst) b.myWorst = my;
      }
    }
    const out = Array.from(buckets.values()).map(b => ({
      continent: b.continent,
      rounds: b.rounds,
      myAvg: b.mySum / b.rounds,
      theirAvg: b.theirSum / b.rounds,
      avgDiff: (b.mySum - b.theirSum) / b.rounds,
      myWins: b.myWins,
      theirWins: b.theirWins,
      ties: b.ties,
      winPct: b.myWins / b.rounds,
      myBest: b.myBest,
      myWorst: b.myWorst,
    }));
    out.sort((a, b) => b.rounds - a.rounds);
    return { rows: out, totalRounds };
  }

  // Your own per-round history derived from `state.games`. `state.myProfile`
  // intentionally drops `gameHistory` to keep the localStorage payload
  // small (see summarizeMapTapProfile), so the paired Game records are
  // the authoritative source. The same day appears once per rival you
  // played with, so dedupe by date — your scores are identical across
  // those duplicates by construction. `date` is preserved so the
  // predictor's recency decay and same-day cutoff can use it.
  function myProfileRounds() {
    const byDate = new Map();
    for (const g of state.games) {
      if (byDate.has(g.date)) continue;
      if (!Array.isArray(g.cities) || g.cities.length !== N_LOCS) continue;
      if (!Array.isArray(g.myScores) || g.myScores.length !== N_LOCS) continue;
      // Coordinates are validated where they are read
      // (flattenRoundsForPrediction), so the cities go through untouched.
      const cities = g.cities;
      const scores = g.myScores.map(Number);
      if (!scores.every(s => Number.isFinite(s))) continue;
      byDate.set(g.date, { date: g.date, cities, scores });
    }
    return Array.from(byDate.values());
  }

  // Per-rival rounds from `state.games`, restricted to entries that
  // carry city geometry (i.e. the user had their profile linked when the
  // game was synced). Returns rounds keyed to the rival's `theirScores`.
  function rivalRounds(rivalId) {
    return gamesFor(rivalId)
      .filter(g => Array.isArray(g.cities) && g.cities.length === N_LOCS &&
                   Array.isArray(g.theirScores))
      .map(g => ({ date: g.date, cities: g.cities, scores: g.theirScores }));
  }



  // Resolves to the run's outcome so "Sync all rivals" can total the pulls
  // up: { ok, added, updated, backfilled } on success, { ok: false, error }
  // when it could not run, { skipped: true } when this rival was already
  // mid-sync (its own button was clicked first) and nothing was attempted.
  /**
   * Pull one rival's MapTap history and merge it into the game log.
   *
   * `run` is the batching context "Sync all rivals" passes in, and it is the
   * whole difference between a run being one logical save and being one save
   * per rival. Given one, this function updates `state` (so every card
   * repaints with fresh numbers as the run walks the list) but leaves the
   * writing to the caller, which does it once at the end. Called without one
   * - the per-rival sync button - nothing changes: it persists immediately.
   *
   * @param {string} rivalId
   * @param {{verifiedAt: string, gamesChanged: boolean}} [run] run-scoped
   *        batching context, mutated in place.
   */
  async function syncMapTapForRival(rivalId, run) {
    const rival = state.rivals.find(r => r.id === rivalId);
    if (!rival) return { ok: false, error: 'rival not found' };

    if (!state.myMapTap) {
      // The username lives in the profile card at the top of the dashboard
      // (the old Settings-strip field is long gone): open it for editing and
      // take the user there.
      setRivalSyncStatus(rivalId, 'err', 'link your MapTap profile first (top of the dashboard)');
      focusProfileUsername();
      return { ok: false, error: 'no MapTap profile linked' };
    }
    if (!rival.maptapUsername) {
      setRivalSyncStatus(rivalId, 'err', 'add their MapTap username');
      openRivalModal(rival.id);
      setTimeout(() => $('#rival-maptap-username').focus(), 60);
      return { ok: false, error: 'no MapTap username' };
    }
    if (state.syncing.has(rivalId)) return { skipped: true };

    state.syncing.add(rivalId);
    setRivalSyncStatus(rivalId, 'loading');
    refreshRivalCardSyncUI(rivalId);

    try {
      const [mineProfile, theirsProfile] = await Promise.all([
        fetchMapTapProfile(state.myMapTap),
        fetchMapTapProfile(rival.maptapUsername),
      ]);
      // Keep the cached "Your profile" card snapshot fresh on every sync —
      // no need to wait for the user to click Verify again. Inside a run the
      // in-memory update still happens per rival (the card's totals stay
      // live), but every rival shares the run's one verification timestamp,
      // so the value only actually changes when the profile did, and the
      // write is the caller's to make once at the end.
      state.myProfile = summarizeMapTapProfile(mineProfile, run && run.verifiedAt);
      if (run) run.profileFetched = true;
      else persistMyProfile();
      const mineByDate = mapTapHistoryToRounds(mineProfile.gameHistory);
      const theirsByDate = mapTapHistoryToRounds(theirsProfile.gameHistory);

      // The walk itself is pure and unit-tested in js/stats.js: it covers
      // every day EITHER side played, so a day only one of you showed up for
      // still lands in the log (rival-only or me-only) and upgrades to a
      // full head-to-head the moment the other side's history catches up.
      const { newGames, added, updated, backfilled } = mergeMapTapSync({
        rivalId: rival.id,
        mineByDate,
        theirsByDate,
        existingGames: state.games,
        makeId: uid,
        now: Date.now(),
      });
      for (const g of newGames) state.games.push(g);
      // persistGames() re-serialises the WHOLE log (and its day-geography
      // map) every time, so doing it per rival made a five-rival run write
      // and upload the entire history five times over to add a handful of
      // rows. Inside a run the change is recorded and written once, after
      // the last rival; on its own it still writes immediately.
      if (added || backfilled || updated) {
        if (run) run.gamesChanged = true;
        else persistGames();
      }
      if (added) {
        track('trackAction', 'games_logged', { entry_method: 'maptap_sync', game_count: added });
      }

      const parts = [];
      if (added)      parts.push(`${added} new`);
      if (updated)    parts.push(`${updated} updated`);
      if (backfilled) parts.push(`${backfilled} backfilled`);
      const statusMsg = parts.length ? parts.join(' · ') : 'Already up to date';
      const status = parts.length
        ? { kind: 'ok', msg: statusMsg }
        : { kind: 'flat', msg: statusMsg };
      setRivalSyncStatus(rivalId, status.kind, status.msg);

      // Refresh whichever view we're on so the new games show up
      if (state.view === 'dashboard') renderDashboard();
      else if (state.view === 'rival') renderRival();
      else if (state.view === 'leaderboard') renderLeaderboard();
      else if (state.view === 'matrix') renderMatrix();
      else if (state.view === 'records') renderRecords();
      else if (state.view === 'history') renderHistory();
      return { ok: true, added, updated, backfilled };
    } catch (err) {
      setRivalSyncStatus(rivalId, 'err', err.message || 'sync failed');
      return { ok: false, error: err.message || 'sync failed' };
    } finally {
      state.syncing.delete(rivalId);
      refreshRivalCardSyncUI(rivalId);
    }
  }

  function setRivalSyncStatus(rivalId, kind, msg) {
    if (kind === 'loading') {
      state.syncStatus.set(rivalId, { kind: 'loading' });
    } else {
      state.syncStatus.set(rivalId, { kind, msg });
      // Clear non-error status after a few seconds so it doesn't linger
      if (kind !== 'err') {
        setTimeout(() => {
          const cur = state.syncStatus.get(rivalId);
          if (cur && cur.kind === kind) {
            state.syncStatus.delete(rivalId);
            refreshRivalCardSyncUI(rivalId);
          }
        }, 5000);
      }
    }
    refreshRivalCardSyncUI(rivalId);
  }

  // Targeted DOM refresh so we don't repaint the whole dashboard on every
  // sync tick. Updates the sync button + status pill on the matching card
  // (and the rival detail header button if we're on that view).
  function refreshRivalCardSyncUI(rivalId) {
    const cards = document.querySelectorAll(`.rival-card[data-rival-id="${rivalId}"]`);
    cards.forEach(card => updateSyncSpinner(card.querySelector('.rival-card-sync'), rivalId));
    cards.forEach(card => updateSyncStatusPill(card, rivalId));
    document.querySelectorAll(`.rival-detail-sync[data-rival-id="${rivalId}"]`).forEach(btn => {
      updateSyncSpinner(btn, rivalId);
    });
  }

  function updateSyncSpinner(btn, rivalId) {
    if (!btn) return;
    const loading = state.syncing.has(rivalId);
    btn.classList.toggle('is-loading', loading);
    // The .is-loading CSS class rotates the SVG via @keyframes spin, so we
    // don't swap textContent (which would clobber the inline SVG icon).
    btn.disabled = loading;
  }

  function updateSyncStatusPill(card, rivalId) {
    if (!card) return;
    const existing = card.querySelector('.rival-sync-status');
    const st = state.syncStatus.get(rivalId);
    if (!st || st.kind === 'loading') {
      if (existing) existing.remove();
      return;
    }
    const pill = existing || el('span', { class: 'rival-sync-status' });
    pill.className = 'rival-sync-status ' + st.kind;
    pill.textContent = st.msg;
    if (!existing) {
      const foot = card.querySelector('.rival-card-foot');
      if (foot) foot.appendChild(pill);
      else card.appendChild(pill);
    }
  }

  // ---------- WhatsApp chat import ----------
  // Parsing lives in js/whatsapp.js (pure, unit-tested): header shapes for
  // Android and iOS exports, 12/24-hour clocks, seconds, every separator,
  // and day/month-order detection from evidence across the file. This file
  // only maps senders to rivals, pairs same-day shares and writes games.
  //
  // A share's calendar day is decided by dayBucketDate: the body's own
  // "Aug 10" line wins over the header (a 1am share still belongs to
  // yesterday's puzzle) with the year taken from the header, stepped across
  // New Year when needed. A body day the year does not have (Feb 29 in a
  // common year) is NOT rolled over; that share is counted as "undated" and
  // reported in the modal rather than silently misfiled.
  function shareDateParts(body) {
    const parsed = parseShareStrict(body, parseMapTapScore);
    return parsed && parsed.dateParts ? parsed.dateParts : null;
  }


  // Module-level state for the open import modal session.
  const waImport = {
    rawMessages: [],        // as parsed, before the date order is applied
    messages: [],           // with year/monthIdx/day/dateISO resolved
    senders: [],            // [{ name, count, hasShares }]
    mapping: new Map(),     // sender -> 'me' | 'skip' | 'rival:<id>' | 'new:<sender>'
    fileName: '',
    format: null,           // { style, hour12, dateOrder, dateOrderCertain, skippedLeadingLines }
  };

  function applyWADateOrder(order) {
    waImport.messages = applyDateOrder(waImport.rawMessages, order);
    if (waImport.format) waImport.format.dateOrder = order;
  }

  function openWhatsAppImport(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = String(reader.result || '');
        const { messages, skippedLeadingLines } = parseWhatsAppText(text);
        if (!messages.length) {
          alert('No WhatsApp messages found in that file. Make sure it is a chat export (.txt) from WhatsApp on Android or iPhone: every message should start with a date and time, for example "8/10/26, 21:05 - Name:" or "[8/10/26, 9:05:12 PM] Name:".');
          return;
        }
        const detected = detectDateOrder(messages, shareDateParts);
        waImport.rawMessages = messages;
        waImport.format = {
          style: messages[0].style,
          hour12: messages.some(m => m.hour12),
          dateOrder: detected.order,
          dateOrderCertain: detected.certain,
          skippedLeadingLines,
        };
        applyWADateOrder(detected.order);
        // Tally senders + flag the ones with at least one MapTap-shaped body
        const counts = new Map();
        const hasShares = new Map();
        for (const m of waImport.messages) {
          counts.set(m.sender, (counts.get(m.sender) || 0) + 1);
          if (parseShareStrict(m.body, parseMapTapScore)) hasShares.set(m.sender, true);
        }
        waImport.fileName = file.name;
        waImport.senders = Array.from(counts.entries())
          .map(([name, count]) => ({ name, count, hasShares: !!hasShares.get(name) }))
          .sort((a, b) => Number(b.hasShares) - Number(a.hasShares) || b.count - a.count);
        waImport.mapping = new Map();

        // Pre-fill obvious mappings: if a sender's name matches an existing
        // rival exactly (case-insensitive), suggest that rival.
        for (const s of waImport.senders) {
          const r = state.rivals.find(r => r.name.toLowerCase() === s.name.toLowerCase());
          if (r) waImport.mapping.set(s.name, 'rival:' + r.id);
        }

        renderWhatsAppModal();
        openModal('wa-modal', '#wa-sender-list select');
      } catch (e) {
        alert('Could not read the file: ' + e.message);
      }
    };
    reader.readAsText(file);
  }

  function closeWhatsAppModal() {
    closeModal('wa-modal');
    waImport.rawMessages = [];
    waImport.messages = [];
    waImport.senders = [];
    waImport.mapping.clear();
    waImport.fileName = '';
    waImport.format = null;
  }

  function renderWhatsAppModal() {
    const overview = $('#wa-overview');
    const list = $('#wa-sender-list');

    let totalShares = 0;
    for (const m of waImport.messages) if (parseShareStrict(m.body, parseMapTapScore)) totalShares++;

    overview.textContent = `${waImport.fileName || 'WhatsApp export'} · ${waImport.messages.length.toLocaleString()} messages · ${countNoun(waImport.senders.length, 'sender')} · ${countNoun(totalShares, 'MapTap share')} detected`;
    renderWAFormatLine();

    list.innerHTML = '';
    waImport.senders.forEach(s => {
      const row = el('div', { class: 'wa-sender-row', 'data-sender': s.name });
      const left = el('span', { class: 'wa-sender-name', title: s.name }, s.name);
      const msgs = el('span', { class: 'wa-sender-msgs' }, [
        `${s.count.toLocaleString()} msg`,
        s.hasShares ? el('span', { class: 'pill' }, 'shares') : null,
      ]);
      const sel = el('select', {
        class: 'wa-sender-map',
        'aria-label': `Map sender ${s.name}`,
        onchange: (e) => {
          if (e.target.value === 'skip') waImport.mapping.delete(s.name);
          else waImport.mapping.set(s.name, e.target.value);
          updateWASenderRowStyle(row, e.target.value);
          refreshWAPreview();
        },
      });
      sel.appendChild(el('option', { value: 'skip' }, 'Skip'));
      sel.appendChild(el('option', { value: 'me' }, 'Me'));
      // existing rivals
      state.rivals.slice().sort((a, b) => compareNamesCI(a.name, b.name)).forEach(r => {
        sel.appendChild(el('option', { value: 'rival:' + r.id }, `Rival: ${r.name}`));
      });
      // new rival from sender's name
      sel.appendChild(el('option', { value: 'new:' + s.name }, `+ Create new rival "${s.name}"`));

      const current = waImport.mapping.get(s.name) || 'skip';
      sel.value = current;
      updateWASenderRowStyle(row, current);

      row.appendChild(left);
      row.appendChild(msgs);
      row.appendChild(sel);
      list.appendChild(row);
    });

    refreshWAPreview();
  }

  // "Android export · 24-hour clock · dates read as month/day/year". When the
  // file holds no evidence for the day/month order, a select lets the user
  // say which it is instead of the importer guessing.
  function renderWAFormatLine() {
    const host = $('#wa-format');
    if (!host) return;
    host.innerHTML = '';
    const f = waImport.format;
    if (!f) { host.hidden = true; return; }
    host.hidden = false;
    const parts = [
      f.style === 'ios' ? 'iPhone export' : 'Android export',
      f.hour12 ? '12-hour clock' : '24-hour clock',
    ];
    host.appendChild(el('span', { class: 'wa-format-text' }, parts.join(' · ') + ' · dates read as '));
    const sel = el('select', {
      class: 'wa-date-order',
      id: 'wa-date-order',
      'aria-label': 'Day and month order of the dates in this export',
      onchange: (e) => {
        applyWADateOrder(e.target.value);
        waImport.format.dateOrderCertain = true;
        renderWhatsAppModal();
      },
    });
    for (const [v, label] of [['MDY', 'month/day/year'], ['DMY', 'day/month/year'], ['YMD', 'year-month-day']]) {
      sel.appendChild(el('option', { value: v, selected: f.dateOrder === v || undefined }, label));
    }
    host.appendChild(sel);
    if (!f.dateOrderCertain) {
      host.appendChild(el('span', { class: 'wa-format-warn', role: 'status' },
        'Could not tell day from month in this file. Check the order above before importing.'));
    }
    if (f.skippedLeadingLines) {
      host.appendChild(el('span', { class: 'wa-format-note' },
        `${countNoun(f.skippedLeadingLines, 'line')} before the first message ignored.`));
    }
    const undated = waImport.messages.filter(m => m.invalidDate).length;
    if (undated) {
      host.appendChild(el('span', { class: 'wa-format-warn' },
        `${countNoun(undated, 'message')} carry a date that does not exist in this order (for example 31/4); they are ignored.`));
    }
  }

  function updateWASenderRowStyle(row, mappingValue) {
    row.classList.remove('is-me', 'is-rival');
    if (mappingValue === 'me') row.classList.add('is-me');
    else if (mappingValue && mappingValue !== 'skip') row.classList.add('is-rival');
  }

  // Resolve the current mapping into actual {meSenderSet, rivalIdBySender, newRivalNames}.
  function resolveWAMapping() {
    const meSenders = new Set();
    const senderToRivalKey = new Map(); // sender -> 'rival:id' | 'new:name'
    for (const s of waImport.senders) {
      const v = waImport.mapping.get(s.name);
      if (v === 'me') meSenders.add(s.name);
      else if (v && v !== 'skip') senderToRivalKey.set(s.name, v);
    }
    return { meSenders, senderToRivalKey };
  }

  // Compute the set of (rivalKey -> games) that would be imported with the
  // current mapping. rivalKey is either 'rival:<id>' or 'new:<name>'. Same-day
  // strict pairing only.
  function computeWAImport() {
    const { meSenders, senderToRivalKey } = resolveWAMapping();
    if (!meSenders.size || !senderToRivalKey.size) {
      return { perRival: new Map(), totalNew: 0, totalDup: 0, undated: 0 };
    }

    // Collect parsed shares per (rivalKey, dateISO) and per (me, dateISO)
    const myByDate = new Map();         // dateISO -> parsed
    const theirByKeyDate = new Map();   // rivalKey -> Map(dateISO -> parsed)
    let undated = 0;

    for (const m of waImport.messages) {
      const parsed = parseShareStrict(m.body, parseMapTapScore);
      if (!parsed) continue;
      const dateISO = dayBucketDate(m, parsed);
      if (!dateISO) {
        if (meSenders.has(m.sender) || senderToRivalKey.has(m.sender)) undated++;
        continue;
      }
      if (meSenders.has(m.sender)) {
        if (!myByDate.has(dateISO)) myByDate.set(dateISO, parsed);
      } else if (senderToRivalKey.has(m.sender)) {
        const key = senderToRivalKey.get(m.sender);
        if (!theirByKeyDate.has(key)) theirByKeyDate.set(key, new Map());
        const inner = theirByKeyDate.get(key);
        if (!inner.has(dateISO)) inner.set(dateISO, parsed);
      }
    }

    // For each rival key, pair each (their, dateISO) with my same-date share.
    // Detect duplicates against existing state.games (same rival id + date).
    const existingByRivalDate = new Set();
    for (const g of state.games) existingByRivalDate.add(g.rivalId + '|' + g.date);

    const perRival = new Map(); // rivalKey -> { rivalLabel, add: [game], dup: [{date}] }
    let totalNew = 0, totalDup = 0;
    for (const [key, inner] of theirByKeyDate) {
      const label = waLabelForKey(key);
      const add = [];
      const dup = [];
      for (const [dateISO, theirParsed] of inner) {
        const mine = myByDate.get(dateISO);
        if (!mine) continue;
        // Dedupe only against EXISTING rivals; new-rival keys can't have dups yet.
        if (key.startsWith('rival:')) {
          const rivalId = key.slice('rival:'.length);
          if (existingByRivalDate.has(rivalId + '|' + dateISO)) { dup.push({ date: dateISO }); continue; }
        }
        const myT = weightedTotal(mine.rounds);
        const theirT = weightedTotal(theirParsed.rounds);
        add.push({
          date: dateISO,
          myScores: mine.rounds.slice(),
          theirScores: theirParsed.rounds.slice(),
          myScore: myT,
          theirScore: theirT,
        });
      }
      perRival.set(key, { rivalLabel: label, add, dup });
      totalNew += add.length;
      totalDup += dup.length;
    }
    return { perRival, totalNew, totalDup, undated };
  }

  function waLabelForKey(key) {
    if (key.startsWith('rival:')) {
      const r = state.rivals.find(r => r.id === key.slice('rival:'.length));
      return r ? r.name : 'Rival';
    }
    if (key.startsWith('new:')) return key.slice('new:'.length) + ' (new rival)';
    return key;
  }

  function refreshWAPreview() {
    const wrap = $('#wa-preview');
    const btn = $('#wa-commit-btn');
    const { perRival, totalNew, totalDup, undated } = computeWAImport();

    if (!totalNew && !totalDup) {
      wrap.innerHTML = '<p class="wa-preview-empty">Map at least one sender as <em>Me</em> and one as a rival to see games. Strict same-day pairing only.</p>';
      btn.disabled = true;
      btn.textContent = 'Import 0 games';
      return;
    }

    wrap.innerHTML = '';
    if (undated) {
      wrap.appendChild(el('p', { class: 'wa-preview-warn', role: 'status' },
        `${countNoun(undated, 'share')} skipped: the date in the message (for example "Feb 29") does not exist in that year.`));
    }
    const sortedKeys = Array.from(perRival.keys()).sort((a, b) =>
      perRival.get(b).add.length - perRival.get(a).add.length
    );
    for (const key of sortedKeys) {
      const entry = perRival.get(key);
      if (!entry.add.length && !entry.dup.length) continue;
      const head = el('div', { class: 'wa-preview-rival' }, [
        entry.rivalLabel,
        entry.add.length ? el('span', { class: 'ct add' }, `+${entry.add.length} new`) : null,
        entry.dup.length ? el('span', { class: 'ct dup' }, `${entry.dup.length} skipped (already logged)`) : null,
      ]);
      wrap.appendChild(head);

      // Show up to 12 sample games per rival; collapse the rest into a "+N more"
      const addList = entry.add.slice().sort((a, b) => a.date.localeCompare(b.date));
      const samples = addList.slice(0, 12);
      const list = el('div', { class: 'wa-preview-list' });
      for (const g of samples) {
        const diff = g.myScore - g.theirScore;
        const r = diff > 0 ? 'gw' : diff < 0 ? 'gl' : 'gt';
        list.appendChild(el('div', {}, [
          `${shortDate(g.date)}: `,
          el('span', { class: r }, `${g.myScore} vs ${g.theirScore}`),
          ` (Δ${diff > 0 ? '+' : ''}${diff})`,
        ]));
      }
      if (addList.length > samples.length) {
        list.appendChild(el('div', { style: 'color:var(--muted-2)' }, `…and ${addList.length - samples.length} more`));
      }
      wrap.appendChild(list);
    }

    btn.disabled = totalNew === 0;
    const label = totalNew === 1 ? '1 game' : `${totalNew} games`;
    btn.textContent = totalDup
      ? `Import ${label} (skip ${totalDup} duplicate${totalDup === 1 ? '' : 's'})`
      : `Import ${label}`;
  }

  function commitWAImport() {
    const { perRival, totalNew } = computeWAImport();
    if (!totalNew) return;

    // Materialize new rivals first (so we have IDs to reference)
    const colorPool = ['#6366f1', '#22d3ee', '#4ade80', '#f97316', '#f43f5e', '#a855f7', '#facc15', '#10b981', '#ec4899', '#0ea5e9'];
    const iconPool = ['🦊','🐺','🐻','🦁','🐯','🐲','🦅','🐙','🦈','🚀','⚡','🔥','🎯','🗺️','💀'];
    const keyToRivalId = new Map();
    for (const [key, entry] of perRival) {
      if (!entry.add.length) continue;
      if (key.startsWith('rival:')) {
        keyToRivalId.set(key, key.slice('rival:'.length));
      } else if (key.startsWith('new:')) {
        const name = key.slice('new:'.length);
        const idx = state.rivals.length;
        const newRival = {
          id: uid(),
          name,
          color: colorPool[idx % colorPool.length],
          icon: iconPool[idx % iconPool.length],
          createdAt: Date.now(),
        };
        state.rivals.push(newRival);
        keyToRivalId.set(key, newRival.id);
      }
    }

    // Then push games (merge — preserve existing).
    const now = Date.now();
    let pushed = 0;
    for (const [key, entry] of perRival) {
      const rivalId = keyToRivalId.get(key);
      if (!rivalId) continue;
      for (const g of entry.add) {
        state.games.push({
          id: uid(),
          rivalId,
          date: g.date,
          myScores: g.myScores,
          theirScores: g.theirScores,
          myScore: g.myScore,
          theirScore: g.theirScore,
          note: 'imported from WhatsApp',
          createdAt: now + pushed,
        });
        pushed++;
      }
    }

    if (pushed) {
      track('trackAction', 'games_logged', { entry_method: 'whatsapp_import', game_count: pushed });
    }

    persistRivals();
    persistGames();
    closeWhatsAppModal();

    showToast(`Imported ${countNoun(pushed, 'game')} from WhatsApp.`);

    // Refresh whichever view we're on
    refreshRivalSelects();
    if (state.view === 'dashboard') renderDashboard();
    else if (state.view === 'rival') renderRival();
    else if (state.view === 'leaderboard') renderLeaderboard();
    else if (state.view === 'matrix') renderMatrix();
    else if (state.view === 'records') renderRecords();
    else if (state.view === 'history') renderHistory();
  }

  function clearAllGames() {
    const n = state.games.length;
    if (n === 0) {
      alert('No games to clear.');
      return;
    }
    openClearGamesModal(n);
  }

  // Clear-all-games confirmation modal — same pattern as the delete-game
  // modal: Cancel gets initial focus, backdrop/X/Escape close without
  // clearing, focus returns to the trigger after close.
  function openClearGamesModal(n) {
    $('#clear-games-body').textContent =
      `Delete all ${n} game${n === 1 ? '' : 's'}? Your rivals and their ` +
      `MapTap usernames are kept, so you can re-sync fresh. This cannot be undone.`;
    openModal('clear-games-modal', '#clear-games-cancel');
  }

  function closeClearGamesModal() {
    closeModal('clear-games-modal');
  }

  function confirmClearGames() {
    closeClearGamesModal();
    if (!state.games.length) return;
    state.games = [];
    persistGames();
    if (state.view === 'dashboard') renderDashboard();
    else if (state.view === 'rival') renderRival();
    else if (state.view === 'leaderboard') renderLeaderboard();
    else if (state.view === 'matrix') renderMatrix();
    else if (state.view === 'records') renderRecords();
    else if (state.view === 'history') renderHistory();
  }

  // ---------- export / import ----------
  // The backup file. Pre-game snapshots travel with it because they cannot
  // be rebuilt afterwards; only entries the app can read are written.
  function backupPayload() {
    return {
      app: 'maptap-rivals',
      version: 1,
      exportedAt: new Date().toISOString(),
      me: state.me,
      myIcon: state.myIcon,
      rivals: state.rivals,
      games: state.games,
      snapshots: sanitizeSnapshots(load(KEY.SNAPSHOTS, null)),
    };
  }

  // Add a backup's snapshots to the stored ones. Unlike rivals and games,
  // which an import replaces, snapshots are only ever added: an id already
  // stored keeps its stored entry (a repeated import adds nothing), nothing
  // stored is removed, and an older backup without the field changes nothing.
  function importSnapshotsFrom(parsed) {
    const incoming = parsed && typeof parsed === 'object' ? parsed.snapshots : undefined;
    const merge = mergeSnapshotMaps(load(KEY.SNAPSHOTS, null), incoming);
    if (merge.added) save(KEY.SNAPSHOTS, merge.merged);
    return { added: merge.added, already: merge.already, invalid: merge.invalid };
  }

  // Named and downloaded by the shared helper (assets/js/json-file.js).
  // Exporting reads state and changes none of it.
  function exportData() {
    const jsonFile = window.ShevatoJsonFile;
    const filename = jsonFile.downloadJson(jsonFile.exportFilename('maptap-rivals'), backupPayload());
    showToast(`Exported to ${filename}`, { duration: 4000 });
  }

  // Every row is validated and rebuilt by sanitizeBackup (stats.js) BEFORE
  // anything is replaced: unreadable rows are dropped and counted, and a file
  // that is not a backup at all leaves the current data untouched. Until
  // 2026-08-22 a null row or a dateless game was persisted as-is and threw on
  // the next render of five of the six views.
  function importData(file) {
    window.ShevatoJsonFile.readJsonFile(file).then((read) => {
      if (!read.ok) {
        if (read.reason !== 'cancelled') alert(`Could not import that file. ${read.message}`);
        return;
      }
      const parsed = read.data;
      try {
        const wrongApp = window.ShevatoJsonFile.wrongAppMessage(parsed, 'maptap-rivals');
        if (wrongApp) {
          alert(wrongApp);
          return;
        }
        const clean = sanitizeBackup(parsed, { makeId: uid, defaultColor: COLORS[0], defaultIcon: ICONS[0] });
        if (!clean.ok) {
          alert(`${clean.error} Nothing was changed.`);
          return;
        }
        const dropped = clean.dropped.rivals + clean.dropped.games;
        const droppedNote = dropped
          ? `\n\n${countNoun(clean.dropped.rivals, 'rival')} and ${countNoun(clean.dropped.games, 'game')} in the file could not be read and will be skipped.`
          : '';
        if (!confirm(`Replace current data with ${countNoun(clean.rivals.length, 'rival')} and ${countNoun(clean.games.length, 'game')}?${droppedNote}`)) return;
        // All or nothing: a write that throws part-way (storage full) puts
        // every key and the in-memory state back as they were, so "Nothing
        // was changed" stays true.
        const touched = [KEY.RIVALS, KEY.DAYS, KEY.GAMES, KEY.ME, KEY.MY_ICON, KEY.SNAPSHOTS];
        const storedBefore = touched.map((k) => [k, localStorage.getItem(k)]);
        const stateBefore = { rivals: state.rivals, games: state.games, me: state.me, myIcon: state.myIcon };
        let snaps;
        try {
          state.rivals = clean.rivals;
          state.games = clean.games;
          if (clean.me) state.me = clean.me;
          if (clean.myIcon) state.myIcon = clean.myIcon;
          persistRivals();
          persistGames();
          persistMe();
          persistMyIcon();
          snaps = importSnapshotsFrom(parsed);
        } catch (e) {
          console.error('maptap-rivals: import could not be stored', e);
          for (const [k, v] of storedBefore) {
            // untouched keys are left alone: a write here is a sync write
            try { if (localStorage.getItem(k) === v) continue; if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* best effort */ }
          }
          Object.assign(state, stateBefore);
          alert('Could not save the import: this device may be out of storage space. Nothing was changed.');
          return;
        }
        $('#my-name').value = state.me;
        const cur = $('#my-icon-current'); if (cur) cur.textContent = state.myIcon || '🧍';
        refreshRivalSelects();
        // The data is already persisted at this point, so a render fault is
        // not an import failure and must not be reported as one.
        try {
          if (state.view === 'dashboard') renderDashboard();
          else if (state.view === 'rival') renderRival();
          else if (state.view === 'leaderboard') renderLeaderboard();
          else if (state.view === 'matrix') renderMatrix();
          else if (state.view === 'records') renderRecords();
          else if (state.view === 'history') renderHistory();
        } catch (e) {
          console.error('maptap-rivals: render after import failed', e);
        }
        // One honest report of what happened, naming the first few reasons:
        // "5 rows skipped" without saying why sends the user back to a file
        // they cannot see anything wrong with.
        const { rejected, repaired } = clean;
        let msg = `Imported ${countNoun(clean.rivals.length, 'rival')}, ${countNoun(clean.games.length, 'game')}.`;
        if (snaps.added || snaps.already) msg += ` Added ${countNoun(snaps.added, 'saved prediction')}${snaps.already ? ` (${snaps.already} already here)` : ''}.`;
        if (snaps.invalid) msg += ` Skipped ${countNoun(snaps.invalid, 'unreadable saved prediction')}.`;
        if (rejected.length) msg += ` Skipped ${rejected.length} invalid entr${rejected.length === 1 ? 'y' : 'ies'}: ${rejected.slice(0, 3).join('; ')}${rejected.length > 3 ? '; ...' : ''}.`;
        if (repaired.length) msg += ` Repaired ${repaired.length}: ${repaired.slice(0, 2).join('; ')}${repaired.length > 2 ? '; ...' : ''}.`;
        alert(msg);
      } catch (e) {
        console.error('maptap-rivals: import failed', e);
        alert('Could not import that backup. Nothing was changed.');
      }
    });
  }

  // ---------- misc ----------
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  // Refresh dashboard / current view when storage changes from sync (other device)
  function onExternalStorage(e) {
    if (!e.key) return;
    if (e.key === KEY.RIVALS) state.rivals = sanitizeStored(load(KEY.RIVALS, []), []).data.rivals;
    else if (e.key === KEY.GAMES || e.key === KEY.DAYS) {
      state.games = loadGamesFromStorage();
      // A device still on the old format, or the Firestore document as it
      // stood before this migration, pushes rows with the geography inline,
      // and a sync merge can deliver one day from two devices as two rows.
      // Normalise on arrival so neither form is what gets synced onward.
      // Only on this page's own sync delivery: the event bridged from
      // `localStorageSync` below is synthetic, so untrusted. A genuine
      // cross-tab event is another tab's write, which that tab normalises
      // itself. Rewriting it here re-persists THIS tab's view of storage, and
      // a hidden or busy tab can still be handling an event older than a
      // write it would then overwrite.
      if (e.isTrusted === false) normalizeStoredGames();
    }
    else if (e.key === KEY.ME) {
      state.me = loadString(KEY.ME, 'Me');
      const me = $('#my-name'); if (me) me.value = state.me;
    }
    else if (e.key === KEY.MY_MAPTAP) {
      state.myMapTap = loadString(KEY.MY_MAPTAP, '');
    }
    else if (e.key === KEY.MY_ICON) {
      state.myIcon = loadString(KEY.MY_ICON, '🧍');
      const cur = $('#my-icon-current'); if (cur) cur.textContent = state.myIcon;
    }
    else if (e.key === KEY.MY_PROFILE) {
      state.myProfile = load(KEY.MY_PROFILE, null);
    }
    else if (e.key === KEY.SETTINGS) state.settings = load(KEY.SETTINGS, {});
    else return;

    refreshRivalSelects();
    if (state.view === 'dashboard') renderDashboard();
    else if (state.view === 'rival') renderRival();
    else if (state.view === 'leaderboard') renderLeaderboard();
    else if (state.view === 'matrix') renderMatrix();
    else if (state.view === 'records') renderRecords();
    else if (state.view === 'history') renderHistory();
  }

  // ---------- scroll-edge affordance ----------
  // Horizontal scrollers (the view tabs, the prediction day tabs, the
  // matrix, the wide tables) get data-scroll="none|start|middle|end" so CSS
  // can fade the edge that has more content. Scrollbars are hidden on phones,
  // which is what left Matrix / Records / History undiscoverable at 390px.
  const SCROLLERS = '.view-tabs, .pred-day-tabs, .matrix-wrap, .games-table-wrap, .leaderboard-wrap';
  function updateScrollEdges(elm) {
    const max = elm.scrollWidth - elm.clientWidth;
    let v = 'none';
    if (max > 2) v = elm.scrollLeft <= 2 ? 'start' : elm.scrollLeft >= max - 2 ? 'end' : 'middle';
    if (elm.dataset.scroll !== v) elm.dataset.scroll = v;
  }
  function watchScrollEdges() {
    $$(SCROLLERS).forEach(elm => {
      if (!elm.dataset.scrollWatched) {
        elm.dataset.scrollWatched = '1';
        elm.addEventListener('scroll', () => updateScrollEdges(elm), { passive: true });
      }
      updateScrollEdges(elm);
    });
  }

  // ---------- init ----------
  function init() {
    // Rewrite into the normalised storage format if this device still holds
    // the old one or a day stored twice, so the synced document is fixed now
    // rather than at the next game logged. Purely a storage-shape change -
    // hydration already gave every renderer, export and backup the
    // normalised log.
    normalizeStoredGames();

    // wire view tabs
    $$('.view-tab').forEach(tab => {
      tab.addEventListener('click', () => setView(tab.dataset.view));
    });

    refreshRivalSelects();

    // Paste-mode entry (the one entry method)
    $('#paste-date').value = todayISO();
    $('#paste-date').addEventListener('input', refreshPasteSaveBar);
    $('#paste-date').addEventListener('input', refreshPasteDateHint);
    $('#paste-date').addEventListener('change', refreshPasteDateHint);
    refreshPasteDateHint();
    $('#paste-mine-input').addEventListener('input', refreshPasteMineUI);
    $('#paste-save-all').addEventListener('click', saveDay);

    // add rival
    $('#add-rival-btn').addEventListener('click', () => openRivalModal(null));
    $('#dash-empty-add-btn').addEventListener('click', () => openRivalModal(null));

    // Records period toggle + per-rival sort
    $$('.records-toggle-btn').forEach(btn => {
      btn.addEventListener('click', () => setRecordsUnit(btn.dataset.recordsUnit));
    });
    const recordsSortSelect = $('#records-sort-select');
    if (recordsSortSelect) {
      recordsSortSelect.value = state.recordsSort;
      recordsSortSelect.addEventListener('change', (e) => setRecordsSort(e.target.value));
    }

    // Rival modal close — scoped to #rival-modal so it doesn't also fire
    // for clicks on the WhatsApp import modal.
    $('#rival-modal').querySelectorAll('[data-close="modal"]').forEach(node => {
      node.addEventListener('click', closeRivalModal);
    });
    $('#rival-save-btn').addEventListener('click', saveRivalFromModal);
    $('#rival-delete-btn').addEventListener('click', deleteRivalFromModal);
    $('#rival-name').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); saveRivalFromModal(); }
    });
    $('#rival-name').addEventListener('input', refreshRivalNameHint);
    // The profile link's label names the rival, so it follows both fields.
    $('#rival-name').addEventListener('input', refreshRivalProfileLink);
    $('#rival-maptap-username').addEventListener('input', refreshRivalProfileLink);
    // Delete-rival confirmation modal
    $('#delete-rival-modal').querySelectorAll('[data-close="delete-rival-modal"]').forEach(node => {
      node.addEventListener('click', closeDeleteRivalModal);
    });
    $('#delete-rival-confirm').addEventListener('click', confirmDeleteRival);
    document.addEventListener('keydown', trapModalTab);
    // Delete-game confirmation modal
    $('#delete-game-modal').querySelectorAll('[data-close="delete-game-modal"]').forEach(node => {
      node.addEventListener('click', closeDeleteGameModal);
    });
    $('#delete-game-confirm').addEventListener('click', confirmDeleteGame);
    // Clear-all-games confirmation modal
    $('#clear-games-modal').querySelectorAll('[data-close="clear-games-modal"]').forEach(node => {
      node.addEventListener('click', closeClearGamesModal);
    });
    $('#clear-games-confirm').addEventListener('click', confirmClearGames);

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const top = topModalId();
      if (top === 'wa-modal') closeWhatsAppModal();
      else if (top === 'delete-game-modal') closeDeleteGameModal();
      else if (top === 'delete-rival-modal') closeDeleteRivalModal();
      else if (top === 'clear-games-modal') closeClearGamesModal();
      else if (top === 'rival-modal') closeRivalModal();
    });
    $('#rival-name').addEventListener('input', refreshRivalNameHint);

    // settings strip
    const meInput = $('#my-name');
    meInput.value = state.me;
    const meHint = el('span', { id: 'my-name-hint', class: 'settings-hint', role: 'status', 'aria-live': 'polite', hidden: true });
    meInput.insertAdjacentElement('afterend', meHint);
    const refreshMeHint = () => {
      const n = (state.me || '').trim().toLowerCase();
      const clash = state.rivals.find(r => r.name.trim().toLowerCase() === n);
      meHint.textContent = clash ? `A rival is also called "${clash.name}"; both will show under that name.` : '';
      meHint.hidden = !meHint.textContent;
    };
    refreshMeHint();
    meInput.addEventListener('input', () => {
      state.me = meInput.value.trim() || 'Me';
      persistMe();
      refreshMeHint();
      // Debounced so a republish doesn't fire on every keystroke.
      schedulePublishNetworkDoc();
    });

    // A stored array that could not be read in full (see `booted`).
    if (state.loadNotice) setTimeout(() => showShareToast(null, state.loadNotice), 400);

    // Phone tab strip: the right-edge fade (CSS) tells the user there are
    // more tabs; drop it once the strip is scrolled to its end.
    const tabStrip = $('.view-tabs');
    const refreshTabFade = () => {
      const atEnd = tabStrip.scrollLeft + tabStrip.clientWidth >= tabStrip.scrollWidth - 2;
      tabStrip.classList.toggle('is-scroll-end', atEnd);
      tabStrip.classList.toggle('is-scrollable', tabStrip.scrollWidth > tabStrip.clientWidth + 2);
    };
    tabStrip.addEventListener('scroll', refreshTabFade, { passive: true });
    window.addEventListener('resize', refreshTabFade);
    refreshTabFade();

    // User icon picker — flyout with the same ICONS palette as rivals,
    // plus 🧍 as a neutral "no animal" choice for users who don't want
    // an animal avatar. Closes on outside click or Escape.
    const myIconBtn     = $('#my-icon-btn');
    const myIconCurrent = $('#my-icon-current');
    const myIconFlyout  = $('#my-icon-flyout');
    const MY_ICONS = ['🧍', ...ICONS];
    function renderMyIconCurrent() {
      myIconCurrent.textContent = state.myIcon || '🧍';
    }
    function renderMyIconFlyout() {
      myIconFlyout.innerHTML = '';
      MY_ICONS.forEach(ic => {
        myIconFlyout.appendChild(el('button', {
          type: 'button',
          class: 'my-icon-swatch' + (ic === state.myIcon ? ' is-selected' : ''),
          role: 'menuitemradio',
          'aria-checked': ic === state.myIcon ? 'true' : 'false',
          'aria-label': `Choose icon ${ic}`,
          onclick: () => {
            state.myIcon = ic;
            persistMyIcon();
            renderMyIconCurrent();
            closeMyIconFlyout();
            netFire(publishNetworkDoc());
            // Refresh anywhere the icon is on screen
            if (state.view === 'dashboard') renderDashboard();
            else if (state.view === 'matrix') renderMatrix();
          },
        }, ic));
      });
    }
    function openMyIconFlyout() {
      renderMyIconFlyout();
      myIconFlyout.hidden = false;
      myIconBtn.setAttribute('aria-expanded', 'true');
    }
    function closeMyIconFlyout() {
      const hadFocus = myIconFlyout.contains(document.activeElement);
      myIconFlyout.hidden = true;
      myIconBtn.setAttribute('aria-expanded', 'false');
      // Escape or a swatch pick must not drop keyboard focus on <body>.
      if (hadFocus) myIconBtn.focus();
    }
    renderMyIconCurrent();
    myIconBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (myIconFlyout.hidden) openMyIconFlyout();
      else closeMyIconFlyout();
    });
    document.addEventListener('click', (e) => {
      if (myIconFlyout.hidden) return;
      if (myIconFlyout.contains(e.target) || myIconBtn.contains(e.target)) return;
      closeMyIconFlyout();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !myIconFlyout.hidden) closeMyIconFlyout();
    });

    $('#clear-games-btn').addEventListener('click', clearAllGames);

    $('#export-btn').addEventListener('click', exportData);
    $('#import-btn').addEventListener('click', () => $('#import-file').click());
    $('#import-file').addEventListener('change', (e) => {
      const f = e.target.files[0];
      if (f) importData(f);
      e.target.value = '';
    });

    // WhatsApp chat import
    $('#wa-import-btn').addEventListener('click', () => $('#wa-import-file').click());
    $('#wa-import-file').addEventListener('change', (e) => {
      const f = e.target.files[0];
      if (f) openWhatsAppImport(f);
      e.target.value = '';
    });
    $('#wa-commit-btn').addEventListener('click', commitWAImport);
    $('#wa-modal').querySelectorAll('[data-close="modal"]').forEach(node => {
      node.addEventListener('click', closeWhatsAppModal);
    });

    // history filters — changing a filter rewinds to page 1 so users don't
    // land on an empty page when the result set shrinks.
    $('#history-rival-filter').addEventListener('change', (e) => {
      state.historyFilters.rival = e.target.value;
      state.historyPage = 1;
      renderHistory();
    });
    $('#history-result-filter').addEventListener('change', (e) => {
      state.historyFilters.result = e.target.value;
      state.historyPage = 1;
      renderHistory();
    });

    // history pagination — page navigation is delegated to the numbered
    // pager rendered by renderPager; only the page-size select is wired here.
    $('#history-page-size').value = String(state.historyPageSize);
    $('#history-page-size').addEventListener('change', (e) => {
      state.historyPageSize = Number(e.target.value);
      state.historyPage = 1;
      renderHistory();
    });

    // rival-detail games pagination — see note above re: numbered pager.
    $('#rival-games-page-size').value = String(state.rivalGamesPageSize);
    $('#rival-games-page-size').addEventListener('change', (e) => {
      state.rivalGamesPageSize = Number(e.target.value);
      state.rivalGamesPage = 1;
      renderRival();
    });

    // leaderboard sort headers
    function makeLbSortHandler(sortKey) {
      return function () {
        if (state.lbSort === sortKey) {
          // Re-clicking the active column rotates the direction.
          state.lbDir = state.lbDir === -1 ? 1 : -1;
        } else {
          // A new column starts in its natural order.
          state.lbSort = sortKey;
          state.lbDir = 1;
        }
        if (state.view === 'leaderboard') renderLeaderboard();
      };
    }
    // The <th> keeps aria-sort (valid on a column header); the control is a
    // real <button> inside it, so keyboard and screen-reader semantics come
    // for free (aria-sort on a role=button was an axe critical).
    ['rival', 'games', 'wins', 'losses', 'ties', 'winpct', 'rivalry', 'avgdiff', 'streak']
      .forEach(key => {
        const btn = $('#lb-th-' + key + ' .lb-sort-btn');
        if (!btn) return;
        btn.addEventListener('click', makeLbSortHandler(key));
      });

    // Rival network. Auth may settle after this classic script runs (
    // firebase-config.js is a deferred module), so hook the adapter when it
    // exists and wait for `firebaseAuthReady` otherwise, the same way
    // sync-modal-integration.js does.
    initNetworkAuth();

    // cross-tab / sync changes
    window.addEventListener('storage', onExternalStorage);

    // Shareable-link routing — react to back/forward and pasted URLs.
    window.addEventListener('hashchange', applyUrlHash);

    // first paint — honor the hash so deep links work on cold load.
    applyUrlHash();
    watchScrollEdges();
    window.addEventListener('resize', watchScrollEdges);
    // Re-measure after any render (renders rebuild the day tabs / matrix).
    const mo = new MutationObserver(() => { if (!watchScrollEdges.queued) { watchScrollEdges.queued = true; requestAnimationFrame(() => { watchScrollEdges.queued = false; watchScrollEdges(); }); } });
    mo.observe(document.querySelector('main.page') || document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // Live remote-update channel: bridge the storage-sync layer's
  // `localStorageSync` event into a synthetic `'storage'` event so
  // the existing `onExternalStorage` handler (wired above for the
  // cross-tab `'storage'` event) re-renders the active view when
  // another device pushes a change.
  window.addEventListener('localStorageSync', (e) => {
    const key = e.detail?.key;
    if (typeof key !== 'string' || !key.startsWith('maptapRivals')) return;
    if (e.detail?.source !== 'remote') return;
    window.dispatchEvent(new StorageEvent('storage', { key }));
  });

  // Expose pure helpers for unit tests (node:vm loads this file into a
  // sandbox that provides a `window` stub; same pattern as rising-shows'
  // _rsTestExports). Not part of any app contract - nothing in the app or
  // the sync system reads this.
  if (typeof window !== 'undefined') {
    window._testExports = {
      parseDailyCitiesText,
      parseDailyNamesText,
      dailyFileIsFor,
      fetchDailyCities,
      ensureSevenDayWindowLoaded,
      renderTodaysPredictions,
      PREDICT_RECHECK_MS,
      maptapMonthDay,
      fetchDailyNames,
      dailyNames,
      citiesForPastDay,
      storedPuzzleCities,
      swingLines,
      consistencyLabel,
      continentSubText,
      pasteDateHintText,
      leaveNetworkMessage,
      sanitizeLink,
      linkAcceptedByMe,
      streakDrama,
      syncAllSummary,
      rivalNameClash,
      classifyContinent,
      continentBreakdown,
      computeMatrixCell,
      mergeMatrixCells,
      matrixCellViewModel,
      rivalSummary,
      upsertPastedGame,
      sanitizeBackup,
      detectDateOrder,
      applyDateOrder,
      liveGames,
      orphanGames,
      storedDayCities,
      splitGameCities,
      joinGameCities,
      // The storage round trip itself: persistGames writes the normalised
      // pair, loadGamesFromStorage reads it back the way a reload does.
      persistGames,
      loadGamesFromStorage,
      storedGamesAreInline,
      normalizeStoredGames,
      onExternalStorage,
      reassignGames,
      isValidISODate,
      localISO,
      addDaysISO,
      buildHeatmapWeeks,
      parseWhatsAppText,
      dayBucketDate,
      rivalNameHint,
      normalizeMapTapUsername,
      mapTapProfileUrl,
      // The MapTap sync run, and the live state it writes through, so a test
      // can count what one "Sync all rivals" press actually persists. A run
      // used to be N saves for N rivals, each of them restamping the same
      // profile snapshot and re-serialising the whole game log.
      state,
      summarizeMapTapProfile,
      syncMapTapForRival,
      syncAllRivals,
      // The predictor and its accuracy back-test, and the pre-game snapshot
      // capture, driven through the real code on seeded storage.
      predictRoundsForPlayer,
      flattenRoundsForPrediction,
      myProfileRounds,
      rivalRounds,
      positionHitRecords,
      capturePreGameSnapshots,
      syncScheduledSnapshots,
      setScheduledCapture,
      scheduledRegistration,
      backupPayload,
      importSnapshotsFrom,
      PREDICTION_MODEL_VERSION,
      KEY,
    };
  }
})();
