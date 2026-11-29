#!/usr/bin/env node
'use strict';

// Generate static per-show HTML pages, an A-Z browse index, and a
// sitemap from apps/rising-shows/data.json. Runs at Netlify build
// time, so the generated files don't live in git; they're a pure
// derivation of the committed data.json.

const fs = require('fs');
const path = require('path');

const { showPath } = require('./slugify.js');
const { buildShowAgg } = require('./finder-lib.js');
const { renderShowPage, computeDominantShape } = require('./render-show-page.js');
const {
  renderShowsIndex, renderShowsLetterPage, groupByLetter, letterPages,
} = require('./render-shows-index.js');
const {
  renderShapeHub,
  renderGapHub,
  selectHubShows,
  selectGapHubShows,
  SHAPE_SLUGS,
  HUB_SLUGS,
  GAP_HUB_SLUG,
} = require('./render-shape-hub.js');
const {
  renderShowsSitemap, selectSitemapSeries, selectShowPageIds, SHOW_PAGE_LIMIT,
} = require('./render-sitemap.js');
const {
  legacySitemapEntries, renderLegacySitemap, renameRulesFrom, FILE: LEGACY_SITEMAP_FILE,
} = require('./render-legacy-sitemap.js');
// Every old show URL Search Console showed (6,939 apex, 6,944 www), gzipped:
// a historical record that never changes and that Search Console drops after
// 16 months. Kept whole so a show that joins the curated set later still gets
// its old URL listed, and a renamed one still trips the warning below.
const LEGACY_SHOW_URLS = JSON.parse(require('zlib').gunzipSync(fs.readFileSync(path.join(__dirname, 'legacy-show-urls.json.gz'))));
const { analyseShow, firstToLastChange } = require('./season-analysis.js');
// The site's own redirect rules: a renamed show's old URL is only "moved" if
// one of them sends it to the page (render-legacy-sitemap.js).
const NETLIFY_TOML = path.join(__dirname, '..', '..', '..', 'netlify.toml');

const ROOT = path.join(__dirname, '..');

// Every file the build reads or writes, under one app root. `root` is
// injectable so tests/build-show-pages.test.js runs the whole build against a
// fixture catalogue in a temporary directory (2026-10-17): the orchestration
// below had no unit test at all, and its growth (#582's 410 tail, #609) took
// the Rising Shows area under its coverage floor.
const pathsFor = (root) => ({
  DATA_FILE: path.join(root, 'data.json'),
  EXTRAS_FILE: path.join(root, 'data', 'show-modal-extras.json'),
  SHOWS_DIR: path.join(root, 'shows'),
  SITEMAP_FILE: path.join(root, 'sitemap-shows.xml'),
});

// `only` (a series id) renders exactly one show page, byte-identical to what
// the full build writes for it, and touches nothing else: no wipe of shows/,
// no index, hubs or sitemap. CI uses it for the single built page the Rising
// Shows browser suite visits, which the full ~34k-page build would otherwise
// have to produce on every browser shard.
function main({ only = null, root = ROOT, showPageLimit = SHOW_PAGE_LIMIT, legacyShowUrls = LEGACY_SHOW_URLS } = {}) {
  const { DATA_FILE, EXTRAS_FILE, SHOWS_DIR, SITEMAP_FILE } = pathsFor(root);
  if (!fs.existsSync(DATA_FILE)) {
    throw new Error(`data.json not found at ${DATA_FILE}. Run \`npm run build:rising-shows\` first.`);
  }
  const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  if (!Array.isArray(data.matches)) {
    throw new Error('data.json has no `matches` array: bad input.');
  }
  const series = groupBySeries(data.matches);
  console.log(`[build-show-pages] ${series.length} unique series · ${data.matches.length} seasons · builtAt=${data.builtAt}`);

  // Cast and per-episode titles live in show-modal-extras.json
  // (build-data.js strips them out of data.json's matches), keyed by
  // seriesId. Load it so each show page can render the same top-billed
  // cast strip the in-app modal shows, plus episode names in the
  // per-season tables. Missing file is non-fatal: pages just render
  // without cast and with blank episode-title cells.
  const extras = fs.existsSync(EXTRAS_FILE) ? JSON.parse(fs.readFileSync(EXTRAS_FILE, 'utf8')) : {};
  let castCount = 0;

  // Build shape → series lookup for recommendations panel.
  const shapeIndex = buildShapeIndex(series);

  // The curated set is decided BEFORE rendering, and since 2026-10 it is the
  // only set that gets a page at all. The May 2026 full-catalogue launch put
  // ~34k templated pages in front of Google, which crawled the lot and then
  // declined to index nearly all of it (GSC "Crawled - currently not indexed"
  // ~60k by August, 61k in October), dragging sitewide quality signals down
  // with it. Two months of `noindex, follow` on the tail reprocessed about 3%
  // of it, so the tail is no longer written: its URLs answer 410 Gone
  // (netlify.toml) and every link to a tail show points into the app.
  // `hasPage` is what the renderers read to decide where a link goes.
  const pageIds = selectShowPageIds(data.matches, showPageLimit);
  // Whether the app's Finder lists the show at all, so a show without a page
  // links to a deep link that opens something (showHref). Same function the
  // browser builds its grid with; shapes do not affect membership.
  const inAppIds = new Set(buildShowAgg(data.matches, null).map((s) => s.seriesId));
  for (const s of series) {
    s.hasPage = pageIds.has(s.seriesId);
    s.inApp = inAppIds.has(s.seriesId);
  }
  const sitemapSeries = selectSitemapSeries(series.filter((s) => s.hasPage), showPageLimit);

  // Decided before rendering too: only the shows that make the gap hub link
  // out to it from their recommendations block.
  const gapHubShows = selectGapHubShows(series);
  const gapHubIds = new Set(gapHubShows.map((s) => s.seriesId));

  // The comparison set for "a bigger rise than N% of the shows here": every
  // show with a page and two or more finished, analysable seasons. Computed
  // before --only, so a one-page build stays byte-identical to the full one.
  const corpusChanges = series.filter((s) => s.hasPage).map((s) => firstToLastChange(s.seasons))
    .filter((c) => c != null).sort((a, b) => a - b);

  const pagedSeries = series.filter((x) => x.hasPage);

  const writeShowPage = (s) => {
    const dir = path.join(SHOWS_DIR, showPath(s.title, s.seriesId));
    fs.mkdirSync(dir, { recursive: true });
    const { dominantShape, dominantShapeSlug } = computeDominantShape(s);
    const relatedShows = computeRelatedShows(s, dominantShape, shapeIndex, 4, pagedSeries);
    const ex = extras[s.seriesId];
    const cast = ex && ex.cast ? ex.cast : null;
    if (cast) castCount++;
    // Merge per-episode titles back onto the season episode rows.
    // Guarded with `!ep.name` so a pre-split data.json (inline names)
    // keeps working while the daily refresh flips the format.
    if (ex && ex.seasons) {
      for (const season of s.seasons) {
        const sRec = ex.seasons[String(season.season)];
        if (!sRec || !sRec.eps || !Array.isArray(season.episodes)) continue;
        for (const ep of season.episodes) {
          const rec = sRec.eps[String(ep.episode)];
          if (rec && rec.n && !ep.name) ep.name = rec.n;
        }
      }
    }
    const html = renderShowPage({ ...s, cast, builtAt: data.builtAt, dominantShape, dominantShapeSlug, relatedShows, inSitemap: s.hasPage, inGapHub: gapHubIds.has(s.seriesId), analysis: analyseShow(s.seasons, corpusChanges) });
    fs.writeFileSync(path.join(dir, 'index.html'), html);
    return dir;
  };

  if (only) {
    const one = series.find((s) => s.seriesId === only);
    if (!one) throw new Error(`--only=${only}: data.json has no series with that id`);
    const dir = writeShowPage(one);
    console.log(`[build-show-pages] --only: wrote ${path.relative(root, dir)}/index.html and nothing else`);
    return;
  }

  fs.rmSync(SHOWS_DIR, { recursive: true, force: true });
  fs.mkdirSync(SHOWS_DIR, { recursive: true });

  let pageCount = 0;
  const start = Date.now();
  for (const s of series) {
    if (!s.hasPage) continue;
    writeShowPage(s);
    pageCount++;
    if (pageCount % 1000 === 0) {
      console.log(`[build-show-pages] ${pageCount}/${pageIds.size}…`);
    }
  }

  // The browse index: a small /shows/ hub plus paginated per-letter pages.
  // Every show appears on exactly one letter page: a curated one links to its
  // page, any other show to its app deep link (showHref).
  const indexEntries = series.map(toIndexEntry);
  fs.writeFileSync(
    path.join(SHOWS_DIR, 'index.html'),
    renderShowsIndex(indexEntries, data.builtAt),
  );

  const letterGroups = groupByLetter(indexEntries);
  const browsePages = letterPages(letterGroups);
  let listedShows = 0;
  for (const page of browsePages) {
    // page.path is site-absolute (/apps/rising-shows/shows/letter/s/2/); the
    // segments below SHOWS_DIR are what gets created on disk.
    const rel = page.path.replace('/apps/rising-shows/shows/', '').replace(/\/$/, '');
    const dir = path.join(SHOWS_DIR, ...rel.split('/'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'index.html'),
      renderShowsLetterPage({ ...page, groups: letterGroups, builtAt: data.builtAt }),
    );
    listedShows += page.items.length;
  }
  // Guard the property that matters: a split that silently drops shows would
  // hide them from the A-Z, and nothing else here would notice.
  if (listedShows !== indexEntries.length) {
    throw new Error(`browse pages list ${listedShows} shows but there are ${indexEntries.length}; every show must stay reachable`);
  }
  console.log(`[build-show-pages] browse index · ${letterGroups.size} letters · ${browsePages.length} pages · ${listedShows} shows listed`);

  // Per-shape topic hubs. Safe to nest inside SHOWS_DIR: show directories
  // always end in -tt<digits>, so "shape" can never collide with one.
  for (const slug of SHAPE_SLUGS) {
    const dir = path.join(SHOWS_DIR, 'shape', slug);
    fs.mkdirSync(dir, { recursive: true });
    const hubShows = selectHubShows(series, slug);
    fs.writeFileSync(path.join(dir, 'index.html'), renderShapeHub(slug, hubShows, data.builtAt));
    console.log(`[build-show-pages] shape hub /${slug}/ · ${hubShows.length} shows`);
  }

  // The gap hub: same shell, ranked by avg episode rating minus the show's
  // own IMDb rating rather than by shape membership.
  const gapDir = path.join(SHOWS_DIR, 'shape', GAP_HUB_SLUG);
  fs.mkdirSync(gapDir, { recursive: true });
  fs.writeFileSync(path.join(gapDir, 'index.html'), renderGapHub(gapHubShows, data.builtAt));
  console.log(`[build-show-pages] gap hub /${GAP_HUB_SLUG}/ · ${gapHubShows.length} shows · gap ${gapHubShows[0] ? gapHubShows[0].gap : 0} down to ${gapHubShows.length ? gapHubShows.at(-1).gap : 0}`);

  fs.writeFileSync(SITEMAP_FILE, renderShowsSitemap(
    sitemapSeries.map(toIndexEntry), data.builtAt, HUB_SLUGS,
    browsePages.map((p) => p.path),
  ));
  console.log(`[build-show-pages] pages + sitemap curated to top ${sitemapSeries.length} of ${series.length} series by votes; the rest have no page (410) and link into the app`);

  // TEMPORARY legacy sitemap (render-legacy-sitemap.js): the old URLs Google
  // held whose show has a page, for a hand submission in Search Console. Older
  // sitemap-legacy*.xml files (the first version wrote several) go first.
  for (const f of fs.readdirSync(root)) {
    if (/^sitemap-legacy.*\.xml$/.test(f)) fs.rmSync(path.join(root, f));
  }
  const legacy = legacySitemapEntries({
    curated: series.filter((s) => s.hasPage).map((s) => showPath(s.title, s.seriesId)),
    historical: legacyShowUrls,
    // Absent outside the repo (a copied-scripts test): no rules, so renamed
    // shows are left out and named in the warning below, the safe direction.
    renameRules: renameRulesFrom(fs.existsSync(NETLIFY_TOML) ? fs.readFileSync(NETLIFY_TOML, 'utf8') : ''),
  });
  fs.writeFileSync(path.join(root, LEGACY_SITEMAP_FILE), renderLegacySitemap(legacy.entries));
  console.log(`[build-show-pages] ${LEGACY_SITEMAP_FILE}: ${legacy.entries.length} old URLs that 301 to a page (${legacy.heldOut.length} more held out as the control group)`);
  // A curated show renamed since Google saw it: its old URL answers 410 until
  // netlify.toml gains a 301 for it, so it is left out. Not fatal: the data
  // refresh must still deploy.
  if (legacy.missingRules.length) {
    console.warn(`[build-show-pages] WARNING renamed curated shows with no netlify.toml 301 (old URL answers 410): ${legacy.missingRules.join(', ')}`);
  }

  const elapsed = ((Date.now() - start) / 1000).toFixed(1);
  console.log(`[build-show-pages] wrote ${pageCount} show pages (${castCount} with cast) + index + sitemap in ${elapsed}s`);
}

// data.json's `matches` is a flat list of seasons. Group them by series
// so each output page covers every season of that show. Within a series,
// sort seasons numerically.
function groupBySeries(matches) {
  const map = new Map();
  for (const m of matches) {
    if (!map.has(m.seriesId)) {
      map.set(m.seriesId, {
        seriesId: m.seriesId,
        title: m.title,
        year: m.year,
        type: m.type,
        genres: m.genres,
        seriesRating: m.seriesRating,
        seriesVotes: m.seriesVotes,
        poster: m.poster,
        overview: m.overview,
        language: m.language,
        providers: m.providers,
        tmdbId: m.tmdbId,
        seasons: [],
      });
    }
    const s = map.get(m.seriesId);
    s.seasons.push({
      season: m.season,
      seasonYear: m.seasonYear,
      episodes: m.episodes,
      firstRating: m.firstRating,
      lastRating: m.lastRating,
      avgRating: m.avgRating,
      avgRuntime: m.avgRuntime,
      shapes: m.shapes,
      // Present (and true) only while the season is still airing; the page's
      // dominant-shape derivation must not read a finale off it.
      inProgress: m.inProgress,
      // Rating coverage (match.js seasonCoverage): the season's listed length
      // where IMDb lists more than it rates, and whether it is too sparse to
      // carry a shape. Without these the page printed "11 episodes" for a
      // season of 161 and never explained the missing shape.
      listedEpisodes: m.listedEpisodes,
      sparse: m.sparse,
    });
    // Series-level fields may be present on any season's record; fill
    // any holes from later seasons so we don't lose data if season 1
    // happened to be enriched but season 2 wasn't, or vice versa.
    fillIfEmpty(s, m, ['poster', 'overview', 'language', 'providers', 'tmdbId', 'seriesRating', 'seriesVotes', 'genres']);
  }
  for (const s of map.values()) {
    s.seasons.sort((a, b) => a.season - b.season);
  }
  return [...map.values()].sort((a, b) => a.title.localeCompare(b.title));
}

function fillIfEmpty(target, src, keys) {
  for (const k of keys) {
    if (target[k] == null || (Array.isArray(target[k]) && target[k].length === 0)) {
      if (src[k] != null) target[k] = src[k];
    }
  }
}

function toIndexEntry(s) {
  return { seriesId: s.seriesId, title: s.title, year: s.year, hasPage: s.hasPage, inApp: s.inApp };
}

// Build an inverted index: shape slug → array of series objects sorted by
// seriesVotes descending so top-voted shows come first in recommendations.
function buildShapeIndex(series) {
  const index = new Map();
  for (const s of series) {
    const shapes = new Set();
    for (const season of s.seasons) {
      for (const sh of (season.shapes || [])) shapes.add(sh);
    }
    for (const sh of shapes) {
      if (!index.has(sh)) index.set(sh, []);
      index.get(sh).push(s);
    }
  }
  for (const list of index.values()) {
    list.sort((a, b) => (b.seriesVotes || 0) - (a.seriesVotes || 0));
  }
  return index;
}

// Return up to `limit` other shows that share the dominant shape, ranked by
// how alike they are (below), the closest in IMDb votes breaking ties, so a
// show is recommended alongside shows of its kind and standing, and every
// page is recommended by its neighbours instead of the most-voted shows
// taking every link (until 2026-11-28 the top-voted four won every time and
// 1,281 of 2,000 pages had one inbound link). Shows sharing no genre are
// never offered. Pages only: the cards are page-to-page links.
// A show with no dominant shape (about half the pages, most of them one-season
// shows) has no shape to match, so it is matched on genre alone among the
// shows with a page (`allShows`): those sharing the most genres, then the
// closest in votes. Before 2026-11-28 those pages had no recommendations.
function computeRelatedShows(show, dominantShape, shapeIndex, limit, allShows = []) {
  const genres = new Set(show.genres || []);
  const logVotes = (s) => Math.log10((s.seriesVotes || 0) + 1);
  const mine = logVotes(show);
  const pool = dominantShape ? (shapeIndex.get(dominantShape) || []) : allShows;
  // The same original language first (a reader of an English sitcom is not
  // well served by a Turkish one with the same genre tags), then the closest
  // genre SET (Jaccard overlap: one shared "Drama" is weak, the same three
  // genres strong), then the same kind of title (series or mini-series), then
  // the closest in votes.
  // Until the 2026-11-28 review a single shared genre was enough, and Friends
  // was recommended a Hindi web series and a farming reality show.
  const candidates = pool
    .filter((s) => s.seriesId !== show.seriesId && s.hasPage !== false)
    .map((s) => {
      const theirs = s.genres || [];
      const shared = theirs.filter((g) => genres.has(g)).length;
      const union = new Set([...genres, ...theirs]).size;
      return {
        s,
        overlap: union ? shared / union : 0,
        otherLanguage: (s.language || null) !== (show.language || null) ? 1 : 0,
        otherType: (s.type || null) !== (show.type || null) ? 1 : 0,
        distance: Math.abs(logVotes(s) - mine),
      };
    })
    .filter((x) => x.overlap > 0)
    .sort((a, b) => a.otherLanguage - b.otherLanguage || b.overlap - a.overlap || a.otherType - b.otherType
      || a.distance - b.distance || a.s.title.localeCompare(b.s.title) || (a.s.seriesId < b.s.seriesId ? -1 : 1))
    .map((x) => x.s);
  const result = [];
  for (const s of candidates) {
    const { dominantShape: rShape, dominantShapeSlug: rSlug } = computeDominantShape(s);
    result.push({
      seriesId: s.seriesId,
      title: s.title,
      year: s.year,
      poster: s.poster,
      genres: s.genres,
      dominantShape: rShape,
      dominantShapeSlug: rSlug,
      slug: showPath(s.title, s.seriesId),
    });
    if (result.length >= limit) break;
  }
  return result;
}

// `--help` (and any unknown argument) prints usage and exits BEFORE main()
// deletes and regenerates shows/. It used to start the full 34k-page build on
// `--help` (2026-08-22 audit, D6).
const USAGE = `Usage: node build-show-pages.js [--only=<seriesId>]

Deletes and regenerates ../shows/ (one page per curated show, A-Z index, shape hubs)
and ../sitemap-shows.xml from ../data.json.
Run via \`npm run build:rising-shows:pages\`.

  --only=tt0903747   write that one show's page and nothing else (no wipe,
                     no index, hubs or sitemap)
`;

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write(USAGE);
    process.exit(0);
  }
  let only = null;
  const rest = [];
  for (const a of args) {
    if (a.startsWith('--only=')) only = a.slice('--only='.length);
    else rest.push(a);
  }
  if (rest.length) {
    process.stderr.write(`Unknown argument: ${rest[0]}\n${USAGE}`);
    process.exit(2);
  }
  if (only !== null && !/^tt\d+$/.test(only)) {
    process.stderr.write(`--only needs an IMDb series id like tt0903747, got "${only}"\n${USAGE}`);
    process.exit(2);
  }
  try {
    main({ only });
  } catch (e) {
    console.error('[build-show-pages] FAILED:', e.message);
    process.exit(1);
  }
}

module.exports = { main, groupBySeries, computeDominantShape, buildShapeIndex, computeRelatedShows };
