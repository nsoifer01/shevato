'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  renderShapeHub,
  renderGapHub,
  selectHubShows,
  selectGapHubShows,
  hubPath,
  SHAPE_SLUGS,
  HUB_SLUGS,
  HUB_LIMIT,
  GAP_HUB_SLUG,
  GAP_MIN_VOTES,
  GAP_MIN_EPISODE_VOTES,
} = require('../scripts/render-shape-hub.js');
const { SHAPE_DESCS } = require('../scripts/render-show-page.js');
const fs = require('node:fs');
const path = require('node:path');

// `episodeVotes` is per episode; the default puts the two-episode total above
// GAP_MIN_EPISODE_VOTES so a fixture only fails the episode-vote floor when a
// test deliberately lowers it.
function makeShow(seriesId, title, seriesVotes, shapes, avgRating = 8.0, seriesRating = null, episodeVotes = 10000) {
  return {
    seriesId,
    title,
    year: 2010,
    seriesVotes,
    seriesRating,
    seasons: [
      {
        season: 1,
        avgRating,
        shapes,
        episodes: [
          { episode: 1, rating: avgRating, votes: episodeVotes },
          { episode: 2, rating: avgRating, votes: episodeVotes },
        ],
      },
    ],
  };
}

// Season-average trajectories that produce a known dominant shape under the
// shared classifier (finder-lib's deriveShowShapes over match.js's
// detectShapes). Hub membership is decided by the WHOLE SHOW's dominant shape
// across its seasons, so a fixture needs real per-season averages; a single
// season has no trajectory and therefore no dominant shape at all.
//
// Every sequence below was verified against detectShapes AND shapeConfidence
// rather than assumed. Since 2026-09-11 the dominant shape is the best-fitting
// one, not the first one detectShapes emits, so a fixture that carries two
// shapes has to win on CONFIDENCE, not on emission order. The slow-burn
// sequence below was [7.5, 7.6, 7.5, 9.2] and had to change: a 1.7-point jump
// in the final season scores big-finale 0.85 against slow-burn 0.23, so under
// the old rule that show was filed under slow-burn only because slow-burn is
// emitted first. The replacement lifts in the second half without a finale
// spike, which is what slow-burn actually means.
const TRAJECTORIES = {
  // -> ['slow-burn', 'big-finale'], slow-burn 0.73 vs big-finale 0.10
  'slow-burn': [7.0, 6.8, 8.4, 8.5],
  // -> ['rising', 'slow-burn', 'big-finale'], rising 0.90 vs slow-burn 0.50 vs
  // big-finale 0.35: dominant rising, and it carries slow-burn as a SECONDARY
  // shape, which is what proves a secondary shape does not pull a show onto a
  // second hub.
  rising: [7.0, 7.6, 8.2, 8.8],
  // -> [] : peaks in the middle, matches no detector.
  none: [7.2, 8.8, 8.9, 7.3],
};

// Multi-season fixture whose seasons trace `trajectory`, for anything that
// goes through selectHubShows. makeShow above stays single-season and is still
// what the gap-hub tests use, since those care about the avgRating/seriesRating
// difference rather than about shape.
function makeShapedShow(seriesId, title, seriesVotes, trajectory, seriesRating = null) {
  const avgs = TRAJECTORIES[trajectory];
  if (!avgs) throw new Error(`no trajectory fixture for ${trajectory}`);
  return {
    seriesId,
    title,
    year: 2010,
    seriesVotes,
    seriesRating,
    seasons: avgs.map((avgRating, i) => ({
      season: i + 1,
      avgRating,
      // Per-season shapes now only matter for the categorical tags
      // (saved-best-for-last, shape-drift); the trajectory comes from the
      // season averages above.
      shapes: [],
      episodes: [
        { episode: 1, rating: avgRating, votes: 100 },
        { episode: 2, rating: avgRating, votes: 100 },
      ],
    })),
  };
}

const SERIES = [
  makeShapedShow('tt0001', 'Slow One', 5000, 'slow-burn'),
  makeShapedShow('tt0002', 'Slow Two', 90000, 'slow-burn'),
  makeShapedShow('tt0003', 'Riser', 40000, 'rising'),
  makeShapedShow('tt0004', 'Shapeless', 70000, 'none'),
  // A show belongs to the hub of its dominant (best-fitting) shape only, so
  // this one is on the rising hub and never on slow-burn, even though its
  // trajectory also carries slow-burn as a lower-confidence secondary shape.
  makeShapedShow('tt0005', 'Multi Shape', 60000, 'rising'),
];

test('SHAPE_SLUGS covers the 13 shapes exactly once', () => {
  assert.equal(SHAPE_SLUGS.length, 13);
  assert.equal(new Set(SHAPE_SLUGS).size, 13);
});

test('hubPath builds the /shows/shape/<slug>/ URL', () => {
  assert.equal(hubPath('slow-burn'), '/apps/rising-shows/shows/shape/slow-burn/');
});

test('selectHubShows keeps only shows whose dominant shape matches', () => {
  const picked = selectHubShows(SERIES, 'slow-burn');
  assert.deepEqual(picked.map((s) => s.seriesId), ['tt0002', 'tt0001']);
  // A secondary shape must not pull a show onto a second hub.
  assert.ok(!picked.some((s) => s.seriesId === 'tt0005'));
  assert.deepEqual(selectHubShows(SERIES, 'rising').map((s) => s.seriesId), ['tt0005', 'tt0003']);
});

test('selectHubShows orders by IMDb votes descending', () => {
  const votes = selectHubShows(SERIES, 'slow-burn').map((s) => s.seriesVotes);
  assert.deepEqual(votes, [...votes].sort((a, b) => b - a));
});

test('selectHubShows caps the list at 100 shows', () => {
  // Any shape with a fixture would do; slow-burn is the one TRAJECTORIES
  // provides a verified multi-shape sequence for.
  const many = Array.from({ length: 250 }, (_, i) => makeShapedShow(`tt9${i}`, `Show ${i}`, i, 'slow-burn'));
  const picked = selectHubShows(many, 'slow-burn');
  assert.equal(picked.length, HUB_LIMIT);
  assert.equal(picked.length, 100);
  assert.equal(picked[0].seriesVotes, 249);
});

test('renderShapeHub produces a valid HTML5 document', () => {
  const html = renderShapeHub('slow-burn', selectHubShows(SERIES, 'slow-burn'), '2026-05-18T00:00:00.000Z');
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(html.includes('<html lang="en">'));
  assert.ok(html.trim().endsWith('</html>'));
  // Title and heading are the phrasing people actually search, not the
  // internal shape label ("Best Slow burn TV shows"), and the count is the
  // one number a reader wants before clicking a ranked list.
  assert.ok(html.includes('<title>Slow-Burn TV Shows That Pay Off Later (2) - Rising Shows</title>'));
  assert.ok(html.includes('<h1>Slow-burn TV shows that pay off later</h1>'));
});

test('renderShapeHub sets exactly one canonical matching its own URL', () => {
  const html = renderShapeHub('slow-burn', selectHubShows(SERIES, 'slow-burn'), '2026-05-18T00:00:00.000Z');
  const canonicals = html.match(/<link rel="canonical"[^>]*>/g) || [];
  assert.equal(canonicals.length, 1);
  assert.equal(canonicals[0], '<link rel="canonical" href="https://shevato.com/apps/rising-shows/shows/shape/slow-burn/">');
});

test('renderShapeHub links every member show and nothing else', () => {
  const html = renderShapeHub('slow-burn', selectHubShows(SERIES, 'slow-burn'), '2026-05-18T00:00:00.000Z');
  const links = [...html.matchAll(/href="(\/apps\/rising-shows\/shows\/[a-z0-9-]+-tt\d+\/)"/g)].map((m) => m[1]);
  assert.deepEqual(links, [
    '/apps/rising-shows/shows/slow-two-tt0002/',
    '/apps/rising-shows/shows/slow-one-tt0001/',
  ]);
  assert.ok(html.includes('<span class="rank-num">1</span>'));
  assert.ok(html.includes('90,000 votes'));
});

test('renderShapeHub describes the shape and its count', () => {
  const html = renderShapeHub('slow-burn', selectHubShows(SERIES, 'slow-burn'), '2026-05-18T00:00:00.000Z');
  assert.ok(html.includes('later seasons lift off'));
  assert.ok(html.includes('These are the 2 most-voted shows'));
  assert.ok(/<meta name="description" content="2 TV shows ranked by IMDb votes: later seasons lift off/.test(html));
});

// Regression: hub membership has been the show's WHOLE-RUN dominant shape since
// 2026-08-08, but the lede kept describing the pre-2026-08-08 rule ("whose
// highest-rated season carries that shape") and the blurb kept describing the
// shape at the EPISODE level. A reader comparing the page to the app's chips
// saw two different definitions of the same word.
test('renderShapeHub ledes describe whole-run membership, not a single season', () => {
  for (const slug of SHAPE_SLUGS) {
    const html = renderShapeHub(slug, selectHubShows(SERIES, slug), '2026-05-18T00:00:00.000Z');
    const lede = html.match(/<p class="lede">([\s\S]*?)<\/p>/)[1];
    assert.ok(!/highest-rated season/.test(lede), `${slug}: ${lede}`);
    assert.ok(lede.includes('run as a whole is best described by that shape'), `${slug}: ${lede}`);
  }
});

// The hubs are the only consumer of SHAPE_DESCS, and they list shows by their
// whole-run shape, so the blurb must be the app's whole-show wording
// (FINDER_SHAPE_DESCS) rather than its per-episode wording (SHAPE_DESCS). Any
// blurb talking about individual episodes is the wrong copy on this page.
test('SHAPE_DESCS carries whole-show wording for every hub shape', () => {
  for (const slug of SHAPE_SLUGS) {
    const desc = SHAPE_DESCS[slug];
    assert.ok(desc, `no description for ${slug}`);
    assert.ok(!/\bepisode\b/i.test(desc), `${slug} blurb describes episodes: ${desc}`);
  }
});

test('renderShapeHub JSON-LD blocks all parse', () => {
  const html = renderShapeHub('slow-burn', selectHubShows(SERIES, 'slow-burn'), '2026-05-18T00:00:00.000Z');
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(blocks.length, 2);
  const parsed = blocks.map((m) => JSON.parse(m[1]));
  assert.equal(parsed[0]['@type'], 'BreadcrumbList');
  assert.equal(parsed[0].itemListElement.at(-1).name, 'Slow burn');
  assert.equal(parsed[1]['@type'], 'CollectionPage');
  assert.equal(parsed[1].mainEntity.itemListElement.length, 2);
  assert.equal(parsed[1].mainEntity.itemListElement[0].url, 'https://shevato.com/apps/rising-shows/shows/slow-two-tt0002/');
});

test('renderShapeHub caps the JSON-LD ItemList at 25 while listing all 100', () => {
  const many = Array.from({ length: 250 }, (_, i) => makeShapedShow(`tt9${i}`, `Show ${i}`, i, 'slow-burn'));
  const shows = selectHubShows(many, 'slow-burn');
  const html = renderShapeHub('slow-burn', shows, '2026-05-18T00:00:00.000Z');
  const collection = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)[1]
    .replace(/<\/?script[^>]*>/g, ''));
  assert.equal(collection.mainEntity.numberOfItems, 100);
  assert.equal(collection.mainEntity.itemListElement.length, 25);
  assert.equal((html.match(/class="rank-row"/g) || []).length, 100);
});

test('renderShapeHub navigates to the other 12 hubs, the gap hub and the A-Z index', () => {
  const html = renderShapeHub('slow-burn', selectHubShows(SERIES, 'slow-burn'), '2026-05-18T00:00:00.000Z');
  const hubLinks = new Set([...html.matchAll(/href="(\/apps\/rising-shows\/shows\/shape\/[a-z-]+\/)"/g)].map((m) => m[1]));
  assert.equal(hubLinks.size, 13);
  assert.ok(!hubLinks.has('/apps/rising-shows/shows/shape/slow-burn/'));
  assert.ok(hubLinks.has(hubPath(GAP_HUB_SLUG)));
  assert.ok(html.includes('<a class="shape-nav-all" href="/apps/rising-shows/shows/">'));
  // The explorer CTA stays on the app's conversion path.
  assert.ok(html.includes('href="/apps/rising-shows/#shape=slow-burn"'));
});

test('renderShapeHub links the homepage as /home, never bare /', () => {
  const html = renderShapeHub('slow-burn', selectHubShows(SERIES, 'slow-burn'), '2026-05-18T00:00:00.000Z');
  assert.ok(html.includes('<a href="/home">Shevato</a>'));
  assert.equal((html.match(/href="\/"/g) || []).length, 0);
});

test('renderShapeHub stamps the build date and uses no em dashes', () => {
  const html = renderShapeHub('slow-burn', selectHubShows(SERIES, 'slow-burn'), '2026-05-18T12:34:56.000Z');
  assert.ok(html.includes('Refreshed 2026-05-18'));
  assert.equal(html.includes('—'), false);
});

// --- Gap hub (/shows/shape/outshines-reputation/) ---

const OVER_FLOOR = GAP_MIN_VOTES * 2;

// avgRating, then seriesRating: the gap is the difference between them.
const GAP_SERIES = [
  makeShow('tt1001', 'Modest Gap', OVER_FLOOR, ['rising'], 8.6, 7.9),
  makeShow('tt1002', 'Wide Gap', GAP_MIN_VOTES, ['rebound'], 9.0, 6.0),
  // Would top the ranking on gap alone, but nobody voted on it.
  makeShow('tt1003', 'Vote Noise', 451, ['rising'], 9.9, 1.3),
  makeShow('tt1004', 'Overrated', OVER_FLOOR, ['declining'], 7.0, 7.5),
  makeShow('tt1005', 'Dead Even', OVER_FLOOR, ['consistent'], 8.0, 8.0),
  makeShow('tt1006', 'No Series Rating', OVER_FLOOR, ['rising'], 9.5, null),
];

test('selectGapHubShows keeps only positive gaps above the vote floor', () => {
  const picked = selectGapHubShows(GAP_SERIES);
  assert.deepEqual(picked.map((s) => s.seriesId), ['tt1002', 'tt1001']);
  // A 451-vote show with a 8.6 gap must not be able to win the page.
  assert.ok(!picked.some((s) => s.seriesId === 'tt1003'));
  // Shows rated at or above their episodes have nothing to say here.
  assert.ok(!picked.some((s) => s.seriesId === 'tt1004' || s.seriesId === 'tt1005'));
  // No series rating means no gap to compute.
  assert.ok(!picked.some((s) => s.seriesId === 'tt1006'));
});

// Regression: the gap subtracts two ratings, and only one of them used to
// carry a floor. Kaamraj led the live hub with an IMDb 3.6 from 19,239 series
// votes against a 7.1 episode average built on 358 episode votes across 12
// episodes - exactly the thin-sample case the floor exists to keep off the
// page. The episode side now carries the same floor.
test('selectGapHubShows drops shows whose episode average rests on too few votes', () => {
  const brigaded = makeShow('tt6001', 'Review Bombed', OVER_FLOOR, ['rising'], 7.1, 3.6, 179);
  const solid = makeShow('tt6002', 'Well Sampled', OVER_FLOOR, ['rising'], 8.6, 7.9);
  const picked = selectGapHubShows([brigaded, solid]);
  // The brigaded show has by far the bigger gap and still must not rank.
  assert.equal(Math.round((7.1 - 3.6) * 10) / 10, 3.5);
  assert.deepEqual(picked.map((s) => s.seriesId), ['tt6002']);
});

test('selectGapHubShows honours a caller-supplied episode-vote floor', () => {
  const thin = makeShow('tt6101', 'Thin', OVER_FLOOR, ['rising'], 9.0, 6.0, 179);
  assert.equal(selectGapHubShows([thin]).length, 0);
  assert.equal(selectGapHubShows([thin], 100, GAP_MIN_VOTES, 300)[0].seriesId, 'tt6101');
});

test('selectGapHubShows reports the episode-vote sample it filtered on', () => {
  const picked = selectGapHubShows(GAP_SERIES);
  assert.ok(picked.length > 0);
  for (const s of picked) {
    assert.equal(s.episodeVotes, 20000);
    assert.ok(s.episodeVotes >= GAP_MIN_EPISODE_VOTES);
  }
});

test('selectGapHubShows honours a caller-supplied vote floor', () => {
  const picked = selectGapHubShows(GAP_SERIES, 100, 400);
  assert.equal(picked[0].seriesId, 'tt1003');
  assert.equal(picked[0].gap, 8.6);
});

test('selectGapHubShows ranks strictly by descending gap and caps at 100', () => {
  // Gaps run 0.1 to 5.0 in input order, so a list that came back in input
  // order (or reversed) would fail the ordering assertion.
  const many = Array.from({ length: 150 }, (_, i) => makeShow(
    `tt2${i}`,
    `Show ${i}`,
    OVER_FLOOR,
    ['rising'],
    9.0,
    Math.round((9.0 - ((i % 50) + 1) / 10) * 10) / 10,
  ));
  const picked = selectGapHubShows(many);
  assert.equal(picked.length, HUB_LIMIT);
  const gaps = picked.map((s) => s.gap);
  assert.deepEqual(gaps, [...gaps].sort((a, b) => b - a));
  assert.equal(gaps[0], 5);
  // The cap drops the narrowest gaps, never a wider one.
  const keptIds = new Set(picked.map((s) => s.seriesId));
  const minKept = Math.min(...gaps);
  for (const s of many.filter((x) => !keptIds.has(x.seriesId))) {
    assert.ok(Math.round((9.0 - s.seriesRating) * 10) / 10 <= minKept, s.seriesId);
  }
});

test('selectGapHubShows breaks gap ties by votes then title', () => {
  const tied = [
    makeShow('tt3001', 'Zeta', 20000, ['rising'], 8.5, 8.0),
    makeShow('tt3002', 'Alpha', 20000, ['rising'], 8.5, 8.0),
    makeShow('tt3003', 'Popular', 90000, ['rising'], 8.5, 8.0),
  ];
  assert.deepEqual(selectGapHubShows(tied).map((s) => s.title), ['Popular', 'Alpha', 'Zeta']);
});

test('selectGapHubShows does not mutate the input series', () => {
  const input = [makeShow('tt4001', 'Once', OVER_FLOOR, ['rising'], 8.5, 8.0)];
  selectGapHubShows(input);
  assert.equal('gap' in input[0], false);
  assert.equal('avgEpisode' in input[0], false);
});

test('renderGapHub prints the gap itself in every rank-stats cell', () => {
  const html = renderGapHub(selectGapHubShows(GAP_SERIES), '2026-05-18T00:00:00.000Z');
  assert.ok(html.includes('<span class="rank-stats">avg episode 8.6 · IMDb 7.9 · +0.7 above IMDb</span>'));
  assert.ok(html.includes('<span class="rank-stats">avg episode 9.0 · IMDb 6.0 · +3.0 above IMDb</span>'));
  // The printed gap is the number that ranked the row, so it never disagrees
  // with the two ratings printed beside it.
  for (const m of html.matchAll(/avg episode ([\d.]+) · IMDb ([\d.]+) · \+([\d.]+) above IMDb/g)) {
    assert.equal((Number(m[1]) - Number(m[2])).toFixed(1), Number(m[3]).toFixed(1));
  }
});

test('renderGapHub states both vote floors in its own lede', () => {
  const html = renderGapHub(selectGapHubShows(GAP_SERIES), '2026-05-18T00:00:00.000Z');
  const lede = html.match(/<p class="lede">([\s\S]*?)<\/p>/)[1];
  // The lede claims the ranking reflects real audiences; it may only claim that
  // for the halves of the gap that actually carry a floor, so both are named.
  assert.ok(lede.includes('at least 15,000 votes on the show itself'), lede);
  assert.ok(lede.includes('15,000 across its episodes'), lede);
  assert.ok(lede.includes('The 2 biggest gaps'), lede);
});

test('renderGapHub is a valid HTML5 document with one canonical', () => {
  const html = renderGapHub(selectGapHubShows(GAP_SERIES), '2026-05-18T00:00:00.000Z');
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(html.trim().endsWith('</html>'));
  assert.ok(html.includes('<h1>TV shows that outshine their reputation</h1>'));
  const canonicals = html.match(/<link rel="canonical"[^>]*>/g) || [];
  assert.equal(canonicals.length, 1);
  assert.equal(canonicals[0], `<link rel="canonical" href="https://shevato.com${hubPath(GAP_HUB_SLUG)}">`);
  assert.ok(html.includes('Refreshed 2026-05-18'));
  assert.equal(html.includes('—'), false);
});

test('renderGapHub JSON-LD matches the shape hubs block for block', () => {
  const html = renderGapHub(selectGapHubShows(GAP_SERIES), '2026-05-18T00:00:00.000Z');
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  assert.equal(blocks.length, 2);
  const [crumbs, collection] = blocks.map((m) => JSON.parse(m[1]));
  assert.equal(crumbs['@type'], 'BreadcrumbList');
  assert.equal(crumbs.itemListElement.length, 5);
  assert.equal(crumbs.itemListElement.at(-1).name, 'Outshines its reputation');
  assert.equal(crumbs.itemListElement.at(-1).item, `https://shevato.com${hubPath(GAP_HUB_SLUG)}`);
  assert.equal(collection['@type'], 'CollectionPage');
  assert.equal(collection.name, 'TV shows that outshine their reputation');
  assert.equal(collection.mainEntity['@type'], 'ItemList');
  assert.equal(collection.mainEntity.numberOfItems, 2);
  assert.equal(collection.mainEntity.itemListElement[0].url, 'https://shevato.com/apps/rising-shows/shows/wide-gap-tt1002/');
});

test('renderGapHub keeps the JSON-LD ItemList at 25 while listing all 100', () => {
  const many = Array.from({ length: 150 }, (_, i) => makeShow(`tt5${i}`, `Show ${i}`, OVER_FLOOR, ['rising'], 9.0, 8.0));
  const shows = selectGapHubShows(many);
  const html = renderGapHub(shows, '2026-05-18T00:00:00.000Z');
  const collection = JSON.parse([...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)][1][1]);
  assert.equal(collection.mainEntity.numberOfItems, 100);
  assert.equal(collection.mainEntity.itemListElement.length, 25);
  assert.equal((html.match(/class="rank-row"/g) || []).length, 100);
});

test('renderGapHub cross-links the 13 shape hubs and the A-Z index', () => {
  const html = renderGapHub(selectGapHubShows(GAP_SERIES), '2026-05-18T00:00:00.000Z');
  const hubLinks = new Set([...html.matchAll(/href="(\/apps\/rising-shows\/shows\/shape\/[a-z-]+\/)"/g)].map((m) => m[1]));
  assert.equal(hubLinks.size, SHAPE_SLUGS.length);
  assert.ok(!hubLinks.has(hubPath(GAP_HUB_SLUG)));
  assert.ok(html.includes('<span class="shape-nav-current" aria-current="page">Outshines its reputation</span>'));
  assert.ok(html.includes('<a class="shape-nav-all" href="/apps/rising-shows/shows/">'));
  // The explorer CTA reproduces the same ranking in the app.
  assert.ok(html.includes('href="/apps/rising-shows/#sort=gap&amp;gapDir=up&amp;minVotes=15000"'));
});

test('HUB_SLUGS is the 13 shapes plus the gap hub', () => {
  assert.equal(HUB_SLUGS.length, SHAPE_SLUGS.length + 1);
  assert.deepEqual(HUB_SLUGS.slice(0, SHAPE_SLUGS.length), SHAPE_SLUGS);
  assert.equal(HUB_SLUGS.at(-1), GAP_HUB_SLUG);
  assert.equal(GAP_HUB_SLUG, 'outshines-reputation');
});

test('renderShapeHub renders every shape slug with real labels', () => {
  for (const slug of SHAPE_SLUGS) {
    const html = renderShapeHub(slug, [makeShow('tt1', 'Only One', 10, [slug])], null);
    assert.ok(html.includes(`href="/apps/rising-shows/#shape=${slug}"`), slug);
    // Every shape must carry search-facing copy from HUB_SEO. A slug with no
    // entry falls back to the old "Best <label> TV shows" template, which is
    // the wording this round replaced - so seeing it means a shape was added
    // to SHAPE_SLUGS without copy, not that the page is broken.
    assert.ok(!/<h1>Best .* TV shows<\/h1>/.test(html),
      `${slug} has no HUB_SEO entry and fell back to the internal label`);
    // A missing label would leak the raw slug into the heading.
    assert.ok(!new RegExp(`<h1>[^<]*\\b${slug}\\b`).test(html), slug);
    assert.ok(/<h1>TV [Ss]hows|<h1>Slow-burn TV shows/.test(html), slug);
  }
});

// The hub blurbs are claimed to be "kept verbatim in sync" with the app's
// whole-show chip descriptions, and nothing enforced it: the shape-drift entry
// had already drifted apart ("Rating pattern or quality changed significantly
// late in the run" here vs the app's wording). js/app.js is a browser classic
// script, so this reads its source and parses the one object literal rather
// than loading it.
test('SHAPE_DESCS is verbatim identical to FINDER_SHAPE_DESCS in js/app.js', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
  const block = src.match(/const FINDER_SHAPE_DESCS = \{([\s\S]*?)\n\};/);
  assert.ok(block, 'FINDER_SHAPE_DESCS not found in js/app.js');
  const appDescs = {};
  for (const line of block[1].split('\n')) {
    const m = line.match(/^\s*'?([a-z-]+)'?:\s*'((?:[^'\\]|\\.)*)',?\s*$/);
    if (m) appDescs[m[1]] = m[2].replace(/\\'/g, "'").replace(/\\\\/g, '\\');
  }
  assert.ok(Object.keys(appDescs).length >= 13, `parsed only ${Object.keys(appDescs).length} entries`);
  assert.deepEqual(SHAPE_DESCS, appDescs);
});

// ---------------------------------------------------------------------------
// Hub membership follows the strongest-fit shape.
//
// selectHubShows files a show by computeDominantShape, which used to read the
// first shape detectShapes emitted rather than the best-fitting one. The
// visible cost was on the highest-search-intent page here: Game of Thrones and
// The Boys both score bad-finale far above front-loaded, both were emitted as
// front-loaded first, and both were therefore absent from
// /shows/shape/bad-finale/ - the page titled "TV Shows With a Bad Final
// Season" - while sitting on /shows/shape/front-loaded/ instead.
// ---------------------------------------------------------------------------

const { shapeConfidence: hubShapeConfidence } = require('../scripts/match.js');

// Real season averages, so this test fails the moment the classifier or the
// ordering stops agreeing with the catalogue it ships against.
const COLLAPSE_TRAJECTORIES = {
  // Game of Thrones: bad-finale 1.00, front-loaded 0.18.
  got: [8.98, 8.80, 8.93, 9.25, 8.70, 8.98, 9.00, 6.40],
  // The Boys: bad-finale 0.34, front-loaded 0.33 - a narrow win, kept because
  // a rule that only survives on blowouts is not a rule.
  boys: [8.55, 8.54, 8.63, 7.88, 7.33],
};

function collapseShow(seriesId, title, seriesVotes, key) {
  const avgs = COLLAPSE_TRAJECTORIES[key];
  return {
    seriesId,
    title,
    year: 2011,
    seriesVotes,
    seriesRating: 9.2,
    seasons: avgs.map((avgRating, i) => ({
      season: i + 1,
      avgRating,
      shapes: [],
      episodes: [{ episode: 1, rating: avgRating, votes: 5000 }, { episode: 2, rating: avgRating, votes: 5000 }],
    })),
  };
}

test('a show whose finale collapses lands on the bad-finale hub, not front-loaded', () => {
  const shows = [
    collapseShow('tt0944947', 'Collapsing Finale', 2658794, 'got'),
    collapseShow('tt1190634', 'Narrow Collapse', 1024359, 'boys'),
  ];
  // The fixture is a genuine contest in both directions, asserted from the
  // classifier rather than assumed.
  for (const [key, avgs] of Object.entries(COLLAPSE_TRAJECTORIES)) {
    const conf = hubShapeConfidence(avgs.map((r) => ({ rating: r })));
    assert.ok(conf['bad-finale'] > conf['front-loaded'],
      `${key}: fixture must score bad-finale above front-loaded (${JSON.stringify(conf)})`);
  }

  const badFinale = selectHubShows(shows, 'bad-finale');
  assert.deepEqual(badFinale.map((s) => s.seriesId), ['tt0944947', 'tt1190634']);
  assert.deepEqual(selectHubShows(shows, 'front-loaded').map((s) => s.seriesId), []);

  // And the page actually lists them, rather than the selection being right
  // while the render drops them.
  const html = renderShapeHub('bad-finale', badFinale, '2026-09-11T00:00:00.000Z');
  assert.ok(html.includes('Collapsing Finale'));
  assert.ok(html.includes('Narrow Collapse'));
  assert.ok(html.includes('(2)'), 'the hub states its own count');
});

// Since 2026-10 only the curated shows have a page; any other show URL is a
// 410. A hub row for such a show opens it in the app, and the ItemList (a
// claim that a document lives at each url) leaves it out.
test('renderShapeHub links a show without a page into the app and keeps it out of the ItemList', () => {
  const shows = selectHubShows(SERIES, 'slow-burn').map((s) => ({ ...s, hasPage: s.seriesId !== 'tt0001' }));
  const html = renderShapeHub('slow-burn', shows, '2026-05-18T00:00:00.000Z');
  assert.ok(html.includes('href="/apps/rising-shows/#show=tt0001"'));
  assert.ok(!html.includes('/apps/rising-shows/shows/slow-one-tt0001/'), 'no link or ListItem may point at a 410 URL');
  assert.ok(html.includes('href="/apps/rising-shows/shows/slow-two-tt0002/"'));
  const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map((m) => JSON.parse(m[1])).find((j) => j['@type'] === 'CollectionPage');
  assert.deepEqual(ld.mainEntity.itemListElement.map((i) => i.url),
    ['https://shevato.com/apps/rising-shows/shows/slow-two-tt0002/']);
  assert.equal(ld.mainEntity.itemListElement[0].position, 1);
});

test('computeRelatedShows never recommends a show without a page', () => {
  const { computeRelatedShows, buildShapeIndex } = require('../scripts/build-show-pages.js');
  // Genres as every curated show has them (0 of 2,000 lack one, 2026-11-28):
  // recommendations match on a shared genre, so a genre-less fixture would
  // test nothing about pages.
  const series = [
    { ...makeShow('tt0101', 'Anchor', 500, ['slow-burn']), genres: ['Drama'] },
    { ...makeShow('tt0102', 'Big But Unpaged', 400, ['slow-burn']), genres: ['Drama'], hasPage: false },
    { ...makeShow('tt0103', 'Paged', 300, ['slow-burn']), genres: ['Drama'], hasPage: true },
  ];
  const related = computeRelatedShows(series[0], 'slow-burn', buildShapeIndex(series), 4);
  assert.deepEqual(related.map((s) => s.seriesId), ['tt0103']);
});

test('hub rows show the evidence for their place: a season line and first to last season', () => {
  const { renderShapeHub } = require('../scripts/render-shape-hub.js');
  const show = {
    seriesId: 'tt7000001', title: 'Climber', year: 2010, seriesVotes: 50000,
    seasons: [1, 2, 3].map((n) => ({ season: n, avgRating: 7 + n * 0.5, shapes: [],
      episodes: [1, 2, 3, 4].map((e) => ({ episode: e, rating: 7 + n * 0.5, votes: 900 })) })),
  };
  const html = renderShapeHub('rising', [show], null);
  assert.match(html, /<svg class="rank-spark"[^>]*aria-hidden="true"/);
  assert.match(html, /S1 7\.5 → S3 8\.5 · 8\.0 avg episode · 50,000 votes/);
});

