'use strict';

// The static-page build itself (scripts/build-show-pages.js main), run end to
// end against a fixture catalogue in a temporary app root. Every renderer it
// calls has its own tests; what had none until 2026-10-17 is the build that
// wires them together: which shows get a page, that the tail gets none (its
// URLs answer 410, netlify.toml), that the A-Z lists every show exactly once,
// that the hubs and the sitemap are written, and that --only touches nothing
// but the one page. That orchestration had grown (#582, #609) with no test,
// which is what took the Rising Shows area under its coverage floor.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { main } = require('../scripts/build-show-pages.js');
const { showPath } = require('../scripts/slugify.js');
const { SHAPE_SLUGS, GAP_HUB_SLUG } = require('../scripts/render-shape-hub.js');

// Three shows in the real per-season shape (as tests/browser/suites/perf.mjs
// builds its fixture). seriesVotes decides which are curated.
function season(seriesId, title, votes, i, eps) {
  return {
    seriesId, title, year: 2015 + i, seasonYear: 2015 + i, type: 'tvSeries',
    genres: ['Drama'], season: i + 1,
    episodes: eps.map((rating, k) => ({ episode: k + 1, rating, votes: 1200 + k })),
    firstRating: eps[0], lastRating: eps[eps.length - 1],
    avgRating: eps.reduce((a, b) => a + b, 0) / eps.length,
    minVotes: 1200, shapes: i === 0 ? ['rising'] : ['big-finale'],
    confidence: i === 0 ? { rising: 0.8 } : { 'big-finale': 0.6 },
    avgRuntime: 45, seriesRating: 8.4, seriesVotes: votes,
    poster: null, overview: `${title} season ${i + 1}.`, language: 'en', providers: ['Netflix'],
  };
}
const SHOWS = [
  ['tt9000001', 'Fixture Alpha', 90000],
  ['tt9000002', 'Fixture Beta', 70000],
  ['tt9000003', 'Fixture Gamma', 10000],
];
const MATCHES = SHOWS.flatMap(([id, title, votes]) => [
  season(id, title, votes, 0, [7.1, 7.4, 7.8, 8.2]),
  season(id, title, votes, 1, [8.0, 8.1, 9.4]),
]);

function fixtureRoot({ extras = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-build-pages-'));
  fs.writeFileSync(path.join(root, 'data.json'), JSON.stringify({ builtAt: '2026-01-01T00:00:00.000Z', matches: MATCHES }));
  if (extras) {
    fs.mkdirSync(path.join(root, 'data'));
    fs.writeFileSync(path.join(root, 'data', 'show-modal-extras.json'), JSON.stringify({
      tt9000001: { cast: [{ name: 'Fixture Actor', character: 'Lead' }], seasons: { 1: { eps: { 1: { n: 'Pilot' } } } } },
    }));
  }
  return root;
}
const page = (root, id, title) => path.join(root, 'shows', showPath(title, id), 'index.html');
const quiet = (fn) => {
  const log = console.log;
  console.log = () => {};
  try { return fn(); } finally { console.log = log; }
};

test('a full build writes a page for each curated show and none for the tail', () => {
  const root = fixtureRoot();
  try {
    quiet(() => main({ root, showPageLimit: 2 }));
    assert.ok(fs.existsSync(page(root, 'tt9000001', 'Fixture Alpha')), 'most-voted show has a page');
    assert.ok(fs.existsSync(page(root, 'tt9000002', 'Fixture Beta')));
    assert.equal(fs.existsSync(page(root, 'tt9000003', 'Fixture Gamma')), false, 'the tail is not written (410)');

    const alpha = fs.readFileSync(page(root, 'tt9000001', 'Fixture Alpha'), 'utf8');
    assert.match(alpha, /Fixture Actor/, 'cast is merged from the extras file');
    assert.match(alpha, /Pilot/, 'episode names are merged back onto the season rows');

    // The A-Z lists every show, curated or not (the build throws otherwise).
    const letters = fs.readdirSync(path.join(root, 'shows', 'letter'), { recursive: true }).filter((f) => f.endsWith('index.html'));
    const listed = letters.map((f) => fs.readFileSync(path.join(root, 'shows', 'letter', f), 'utf8')).join('\n');
    for (const [, title] of SHOWS) assert.match(listed, new RegExp(title), `${title} is reachable from the A-Z`);
    assert.ok(fs.existsSync(path.join(root, 'shows', 'index.html')));

    for (const slug of [...SHAPE_SLUGS, GAP_HUB_SLUG]) {
      assert.ok(fs.existsSync(path.join(root, 'shows', 'shape', slug, 'index.html')), `hub ${slug}`);
    }
    const sitemap = fs.readFileSync(path.join(root, 'sitemap-shows.xml'), 'utf8');
    assert.match(sitemap, /fixture-alpha-tt9000001/);
    assert.doesNotMatch(sitemap, /tt9000003/, 'a show with no page is never in the sitemap');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a rebuild replaces the shows directory, so a show that left the curated set loses its page', () => {
  const root = fixtureRoot();
  try {
    quiet(() => main({ root, showPageLimit: 3 }));
    assert.ok(fs.existsSync(page(root, 'tt9000003', 'Fixture Gamma')));
    quiet(() => main({ root, showPageLimit: 2 }));
    assert.equal(fs.existsSync(page(root, 'tt9000003', 'Fixture Gamma')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// The TEMPORARY legacy sitemap follows the same curated set as the pages: an
// old URL is listed exactly when its show has a page.
test('the build writes the legacy sitemap from the same curated set as the pages', () => {
  const root = fixtureRoot();
  try {
    fs.writeFileSync(path.join(root, 'sitemap-legacy-removed-1.xml'), 'stale');
    const alpha = showPath('Fixture Alpha', 'tt9000001');
    const gamma = showPath('Fixture Gamma', 'tt9000003');
    const warn = console.warn;
    const warnings = [];
    console.warn = (m) => warnings.push(m);
    try {
      quiet(() => main({
        root,
        showPageLimit: 2,
        legacyShowUrls: { apex: [alpha, gamma, 'fixture-alpha-old-name-tt9000001'], www: [alpha] },
      }));
    } finally { console.warn = warn; }
    assert.deepEqual(fs.readdirSync(root).filter((f) => f.startsWith('sitemap-legacy')), ['sitemap-legacy.xml'],
      'one file, and the earlier version\'s chunk files are deleted');
    const xml = fs.readFileSync(path.join(root, 'sitemap-legacy.xml'), 'utf8');
    assert.deepEqual([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]), [
      `https://shevato.com/apps/rising-seasons/shows/${alpha}/`,
      `https://www.shevato.com/apps/rising-seasons/shows/${alpha}/`,
    ], 'Gamma has no page, and Alpha\'s old name has no 301');
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /fixture-alpha-old-name-tt9000001 -> fixture-alpha-tt9000001/);
    const primary = fs.readFileSync(path.join(root, 'sitemap-shows.xml'), 'utf8');
    assert.doesNotMatch(primary, /rising-seasons/, 'the primary sitemap never names an old URL');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('--only writes that one page, byte-identical to the full build, and nothing else', () => {
  const full = fixtureRoot();
  const one = fixtureRoot();
  try {
    quiet(() => main({ root: full, showPageLimit: 2 }));
    quiet(() => main({ root: one, only: 'tt9000001', showPageLimit: 2 }));
    assert.equal(fs.readFileSync(page(one, 'tt9000001', 'Fixture Alpha'), 'utf8'),
      fs.readFileSync(page(full, 'tt9000001', 'Fixture Alpha'), 'utf8'));
    assert.deepEqual(fs.readdirSync(path.join(one, 'shows')), [showPath('Fixture Alpha', 'tt9000001')]);
    assert.equal(fs.existsSync(path.join(one, 'sitemap-shows.xml')), false);
    assert.equal(fs.existsSync(path.join(one, 'sitemap-legacy.xml')), false);
    assert.throws(() => quiet(() => main({ root: one, only: 'tt0000000' })), /no series with that id/);
  } finally {
    fs.rmSync(full, { recursive: true, force: true });
    fs.rmSync(one, { recursive: true, force: true });
  }
});

test('a missing or shapeless data.json fails loudly, and a missing extras file is not fatal', () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-build-pages-'));
  const bare = fixtureRoot({ extras: false });
  try {
    assert.throws(() => main({ root: empty }), /data\.json not found/);
    fs.writeFileSync(path.join(empty, 'data.json'), JSON.stringify({ builtAt: 'x' }));
    assert.throws(() => main({ root: empty }), /no `matches` array/);
    quiet(() => main({ root: bare, showPageLimit: 1 }));
    assert.doesNotMatch(fs.readFileSync(page(bare, 'tt9000001', 'Fixture Alpha'), 'utf8'), /Fixture Actor/);
  } finally {
    fs.rmSync(empty, { recursive: true, force: true });
    fs.rmSync(bare, { recursive: true, force: true });
  }
});

// "Shows like this": same shape, a shared genre first, then the closest in
// IMDb votes. Until 2026-11-28 it took the four most-voted shows of the shape,
// so the same few shows took every link and most pages got none.
test('related shows prefer a shared genre, then the closest popularity, not the most-voted', () => {
  const { computeRelatedShows } = require('../scripts/build-show-pages.js');
  const mk = (id, votes, genres, hasPage = true) => ({ seriesId: id, title: id, seriesVotes: votes, genres, hasPage, seasons: [] });
  const me = mk('tt1', 20000, ['Drama']);
  const pool = [
    mk('tt-huge', 2000000, ['Drama']), // most-voted: the old rule's first pick
    mk('tt-near', 25000, ['Drama']), // same genre, closest votes
    mk('tt-mid', 100000, ['Drama']),
    mk('tt-other-genre', 20000, ['Comedy']), // closest votes, but no shared genre
    mk('tt-nopage', 21000, ['Drama'], false),
    me,
  ];
  const ids = computeRelatedShows(me, 'rising', new Map([['rising', pool]]), 3).map((s) => s.seriesId);
  // |log10 votes| distances from 20000: near 0.10, mid 0.70, huge 2.0.
  assert.deepEqual(ids, ['tt-near', 'tt-mid', 'tt-huge']);
  assert.ok(!ids.includes('tt-nopage') && !ids.includes('tt1'));
  const four = computeRelatedShows(me, 'rising', new Map([['rising', pool]]), 4).map((s) => s.seriesId);
  assert.deepEqual(four, ['tt-near', 'tt-mid', 'tt-huge'], 'a show sharing no genre is never offered');
});

test('related shows rank the same language first, then the closest genre set, the same type, then votes', () => {
  const { computeRelatedShows } = require('../scripts/build-show-pages.js');
  const mk = (id, votes, genres, language = 'en', type = 'tvSeries') => ({ seriesId: id, title: id, seriesVotes: votes, genres, language, type, hasPage: true, seasons: [] });
  const me = mk('tt1', 100000, ['Comedy', 'Romance']);
  const pool = [
    mk('tt-comedy-near', 100000, ['Comedy']), // Jaccard 1/2, closest votes
    mk('tt-both-far', 5000, ['Comedy', 'Romance']), // Jaccard 1, far in votes: still first
    mk('tt-both-hindi', 100000, ['Comedy', 'Romance'], 'hi'), // Jaccard 1, other language
    mk('tt-both-mini', 100000, ['Comedy', 'Romance'], 'en', 'tvMiniSeries'), // Jaccard 1, other type
    mk('tt-drama', 100000, ['Drama']), // no shared genre
    me,
  ];
  const ids = computeRelatedShows(me, 'rising', new Map([['rising', pool]]), 5).map((s) => s.seriesId);
  assert.deepEqual(ids, ['tt-both-far', 'tt-both-mini', 'tt-comedy-near', 'tt-both-hindi']);
});

// A show with no dominant shape (most one-season shows) is matched on genre
// alone: the most shared genres first, then the closest votes. A show sharing
// no genre is never offered as "like this".
test('a shapeless show gets genre-matched recommendations among shows with a page', () => {
  const { computeRelatedShows } = require('../scripts/build-show-pages.js');
  const mk = (id, votes, genres, hasPage = true) => ({ seriesId: id, title: id, seriesVotes: votes, genres, hasPage, seasons: [] });
  const me = mk('tt1', 20000, ['Drama', 'Crime']);
  const all = [
    mk('tt-both', 900000, ['Crime', 'Drama']), // two shared genres, far in votes
    mk('tt-one-near', 21000, ['Drama']), // one shared genre, closest
    mk('tt-none', 20000, ['Comedy']), // no shared genre
    mk('tt-nopage', 20000, ['Drama', 'Crime'], false),
    me,
  ];
  const ids = computeRelatedShows(me, null, new Map(), 4, all).map((s) => s.seriesId);
  assert.deepEqual(ids, ['tt-both', 'tt-one-near']);
  assert.deepEqual(computeRelatedShows(me, null, new Map(), 4).map((s) => s.seriesId), [], 'no pool given: none');
});
