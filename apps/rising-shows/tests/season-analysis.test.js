'use strict';

// scripts/season-analysis.js against hand-worked cases. Every expected value is
// computed in the comment beside it from the fixture ratings, not taken from
// the module.

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyseShow, firstToLastChange } = require('../scripts/season-analysis.js');

const eps = (ratings, votes = 500) => ratings.map((rating, i) => ({ episode: i + 1, rating, votes }));
const season = (n, ratings, extra = {}) => ({ season: n, episodes: eps(ratings, extra.votes), ...extra });

// S1 mean 7.5, sd sqrt(0.70/6) = 0.342. S2 mean 7.8, sd 0. S3 mean
// (5 x 8.1 + 9.9) / 6 = 8.4, sd sqrt((5 x 0.09 + 2.25) / 6) = 0.671.
const RISING = [
  season(1, [7.0, 7.2, 7.4, 7.6, 7.8, 8.0], { avgRating: 7.5 }),
  season(2, [7.8, 7.8, 7.8, 7.8, 7.8, 7.8], { avgRating: 7.8 }),
  season(3, [8.1, 8.1, 8.1, 8.1, 8.1, 9.9], { avgRating: 8.4 }),
];

test('a rising three-season show: ranking, best and worst, turning point, first to last', () => {
  const a = analyseShow(RISING);
  assert.deepEqual(a.ranking.map((s) => s.season), [3, 2, 1]);
  assert.deepEqual(a.best, { seasons: [3], avg: 8.4 });
  assert.deepEqual(a.worst, { seasons: [1], avg: 7.5 });
  assert.equal(a.range, 0.9); // 8.4 - 7.5
  // S1->S2 is +0.3, S2->S3 is +0.6: the larger one is the turning point.
  assert.deepEqual(a.turningPoint, { from: 2, to: 3, change: 0.6 });
  assert.deepEqual(a.firstToLast, { from: 1, to: 3, fromAvg: 7.5, toAvg: 8.4, change: 0.9 });
});

test('consistency names the steadiest and the most uneven season by standard deviation', () => {
  const a = analyseShow(RISING);
  assert.equal(a.steadiest.season, 2); // sd 0
  assert.equal(a.mostUneven.season, 3); // sd 0.67 -> 0.7
  assert.equal(a.mostUneven.spread, 0.7);
  assert.deepEqual(a.consistency.map((c) => c.spread), [0.3, 0, 0.7]);
});

test('a standout must clear 0.7 AND two standard deviations of its own season', () => {
  // S3 E6: 9.9 - 8.4 = 1.5 >= max(0.7, 2 x 0.671 = 1.342). S1's 8.0 is only
  // 0.5 above its mean. Named by number, never title.
  const a = analyseShow(RISING);
  assert.deepEqual(a.standouts.highs, [{ season: 3, episode: 6, rating: 9.9, diff: 1.5 }]);
  assert.deepEqual(a.standouts.lows, []);
  // A volatile season: 2 x sd lifts the bar above every swing, so nothing is flagged.
  const wild = analyseShow([season(1, [6, 9, 6, 9, 6, 9], { avgRating: 7.5 })]);
  assert.deepEqual(wild.standouts.highs, []); // diff 1.5 < 2 x 1.5
});

test('the percentile compares the first-to-last change with comparable shows', () => {
  const corpus = [...Array(20).fill(0), ...Array(5).fill(1)];
  const a = analyseShow(RISING, corpus);
  assert.equal(a.firstToLast.percentile, 80); // 20 of 25 changed less than +0.9
  assert.equal(a.firstToLast.corpusSize, 25);
  assert.equal(analyseShow(RISING, corpus.slice(0, 10)).firstToLast.percentile, undefined, 'under 20 comparables: no percentile');
});

test('a gap that rounds up to 0.2 is still "about the same": no percentile claim', () => {
  // 9.27 - 9.09 = 0.18: prints as +0.2 but is under the 0.2 bar.
  const corpus = [...Array(20).fill(0), ...Array(5).fill(1)];
  const a = analyseShow([season(1, [9.09, 9.09, 9.09, 9.09], { avgRating: 9.09 }), season(2, [9.27, 9.27, 9.27, 9.27], { avgRating: 9.27 })], corpus);
  assert.equal(a.firstToLast.change, 0.2);
  assert.equal(a.firstToLast.percentile, undefined);
  assert.equal(a.best, null);
});

test('seasons within 0.2 of each other are about the same, never ranked best or worst', () => {
  const a = analyseShow([season(1, [8, 8, 8, 8], { avgRating: 8.0 }), season(2, [8.1, 8.1, 8.1, 8.1], { avgRating: 8.1 })]);
  assert.equal(a.best, null);
  assert.equal(a.worst, null);
  assert.equal(a.turningPoint, null); // 0.1 < 0.3
  assert.equal(a.range, 0.1);
});

test('a season still airing is shown but never ranked or judged on its finale', () => {
  const a = analyseShow([season(1, [7, 7, 7, 7], { avgRating: 7 }), season(2, [9, 9, 9, 9], { avgRating: 9, inProgress: true })]);
  assert.deepEqual(a.airing, [2]);
  assert.equal(a.ranking, undefined, 'one finished season: nothing to rank');
  assert.equal(firstToLastChange([season(1, [7, 7, 7, 7], { avgRating: 7 }), season(2, [9, 9, 9, 9], { avgRating: 9, inProgress: true })]), null);
  const one = analyseShow([season(1, [7, 7, 7, 8, 8, 8], { avgRating: 7.5, inProgress: true })]);
  assert.equal(one.finale, null, 'no finale claim before the finale airs');
});

test('a single season: early vs late thirds, and the finale against the season average', () => {
  // 9 episodes, thirds of 3: early 7.0, late (8 + 8 + 8.6) / 3 = 8.2, so +1.2.
  // Finale 8.6 - 7.57 = 1.03 -> 1.0.
  const a = analyseShow([season(1, [7, 7, 7, 7.5, 7.5, 7.5, 8, 8, 8.6], { avgRating: 7.57 })]);
  assert.deepEqual(a.arc, { early: 7, late: 8.2, delta: 1.2, direction: 'builds' });
  assert.deepEqual(a.finale, { episode: 9, rating: 8.6, diff: 1 });
  const fades = analyseShow([season(1, [8.5, 8.5, 8, 8, 7.5, 7.5], { avgRating: 8 })]).arc;
  assert.equal(fades.direction, 'fades'); // late 7.5 - early 8.5 = -1.0
  const short = analyseShow([season(1, [8, 8, 8, 9], { avgRating: 8.25 })]);
  assert.equal(short.arc, null, 'under 6 episodes: no early/late arc');
  assert.deepEqual(short.finale, { episode: 4, rating: 9, diff: 0.8 }, 'but the finale is still compared (9 - 8.25 = 0.75 -> 0.8)');
});

test('thin data is left out or flagged, never reported as a finding', () => {
  assert.equal(analyseShow([season(1, [8, 9, 7])]), null, '3 rated episodes is under the minimum');
  assert.equal(analyseShow([season(1, [8, 9, 7, 8, 8], { sparse: true })]), null, 'a sparse season does not count');
  assert.equal(analyseShow([]), null);
  const few = analyseShow([season(1, [8, 8, 8, 8], { avgRating: 8, votes: 40 })]);
  assert.equal(few.lowVotes, true); // median 40 votes < 100
  assert.equal(analyseShow([season(1, [8, 8, 8, 8], { avgRating: 8 })]).lowVotes, false);
});

test('seasons that print the same average are tied and named together', () => {
  // S1 9.26 and S3 9.31 both print 9.3: "best season S3" alone would mislead.
  const a = analyseShow([
    season(1, [9.26, 9.26, 9.26, 9.26], { avgRating: 9.26 }),
    season(2, [8.0, 8.0, 8.0, 8.0], { avgRating: 8.0 }),
    season(3, [9.31, 9.31, 9.31, 9.31], { avgRating: 9.31 }),
  ]);
  assert.deepEqual(a.best, { seasons: [1, 3], avg: 9.31 });
  assert.deepEqual(a.worst, { seasons: [2], avg: 8 });
});

test('no finale claim when the season\'s last listed episode has no rating', () => {
  // 10 of 12 listed episodes rated: E10 is the last RATED, not the finale.
  const a = analyseShow([season(1, [8, 8, 8, 8, 8, 8, 8, 8, 8, 9], { avgRating: 8.1, listedEpisodes: 12 })]);
  assert.equal(a.finale, null);
  assert.ok(a.arc, 'the early/late arc of the rated episodes still stands');
  assert.deepEqual(analyseShow([season(1, [8, 8, 8, 9], { avgRating: 8.25, listedEpisodes: 4 })]).finale, { episode: 4, rating: 9, diff: 0.8 });
});

