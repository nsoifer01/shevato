'use strict';

// scripts/render-analysis.js: what the show page and the hub rows print from
// season-analysis.js. The analysis numbers are checked in
// season-analysis.test.js; here, that each finding reaches the page in words,
// that thin cases print nothing, and that no episode TITLE is ever printed.

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyseShow } = require('../scripts/season-analysis.js');
const { renderAnalysisSection, renderSeasonChart, renderSparkline, trajectoryText } = require('../scripts/render-analysis.js');

const season = (n, ratings, extra = {}) => ({
  season: n,
  episodes: ratings.map((rating, i) => ({ episode: i + 1, rating, votes: extra.votes || 500, name: `Secret Twist ${n}.${i + 1}` })),
  ...extra,
});
const RISING = [
  season(1, [7.0, 7.2, 7.4, 7.6, 7.8, 8.0], { avgRating: 7.5 }),
  season(2, [7.8, 7.8, 7.8, 7.8, 7.8, 7.8], { avgRating: 7.8 }),
  season(3, [8.1, 8.1, 8.1, 8.1, 8.1, 9.9], { avgRating: 8.4 }),
];
const corpus = [...Array(20).fill(0), ...Array(5).fill(1)];

test('a multi-season show gets the season chart and every finding in words', () => {
  const html = renderAnalysisSection(analyseShow(RISING, corpus));
  assert.match(html, /<h2 id="analysis-heading">Season by season<\/h2>/);
  assert.match(html, /<figure class="season-chart" tabindex="0">/);
  assert.match(html, /aria-label="Average episode rating by season: season 1 7\.5, season 2 7\.8, season 3 8\.4"/);
  assert.match(html, /Best season:<\/strong> S3 \(8\.4\)\. <strong>Weakest:<\/strong> S1 \(7\.5\)/);
  assert.match(html, /Biggest change:<\/strong> S2 to S3, \+0\.6/);
  assert.match(html, /S1 7\.5 to S3 8\.4 \(\+0\.9\), a bigger rise than 80% of the 25 shows/);
  assert.match(html, /Standout episodes:<\/strong> S3 E6 \(9\.9, \+1\.5 vs its season\)/);
  assert.match(html, /How these are calculated/);
});

test('no episode title is ever printed: standouts are named by number', () => {
  const html = renderAnalysisSection(analyseShow(RISING, corpus));
  assert.doesNotMatch(html, /Secret Twist/);
});

test('a single season gets its arc, finale and consistency, and no season chart', () => {
  const html = renderAnalysisSection(analyseShow([season(1, [7, 7, 7, 7.5, 7.5, 7.5, 8, 8, 8.6], { avgRating: 7.57 })]));
  assert.match(html, /How the season plays out/);
  assert.match(html, /Gets better as it goes:<\/strong> the last third of the episodes averages 8\.2, the first third 7\.0 \(\+1\.2\)/);
  assert.match(html, /Finale \(E9\):<\/strong> 8\.6, \+1\.0 against the season average of 7\.6/);
  assert.match(html, /Consistency:<\/strong> episodes typically within ±0\.5/);
  assert.doesNotMatch(html, /season-chart/);
  const level = renderAnalysisSection(analyseShow([season(1, [8, 8, 8, 8], { avgRating: 8 })]));
  assert.match(level, /Finale \(E4\):<\/strong> 8\.0, level with the season average of 8\.0/);
});

test('airing seasons and thin votes are stated as caveats', () => {
  const html = renderAnalysisSection(analyseShow([
    season(1, [7, 7, 7, 7], { avgRating: 7, votes: 40 }),
    season(2, [8, 8, 8, 8], { avgRating: 8, votes: 40 }),
    season(3, [9, 9, 9, 9], { avgRating: 9, votes: 40, inProgress: true }),
  ]));
  assert.match(html, /Season 3 is still airing, so it is shown but not ranked/);
  assert.match(html, /Few votes per episode/);
  assert.match(html, /sc-dot--airing/);
});

test('nothing to say means no section at all', () => {
  assert.equal(renderAnalysisSection(null), '');
  assert.equal(renderSeasonChart([{ season: 1, avg: 8 }]), '', 'one point is not a chart');
});

test('a hub row gets a decorative sparkline and its first-to-last words', () => {
  const a = analyseShow(RISING);
  assert.match(renderSparkline(a.seasons), /^<svg class="rank-spark"[^>]*aria-hidden="true"/);
  assert.equal(trajectoryText(a), 'S1 7.5 → S3 8.4');
  assert.equal(renderSparkline([{ season: 1, avg: 8 }]), '');
  assert.equal(trajectoryText(null), null);
});

test('tied best seasons are named together in the sentence', () => {
  const html = renderAnalysisSection(analyseShow([
    season(1, [9.26, 9.26, 9.26, 9.26], { avgRating: 9.26 }),
    season(2, [8.0, 8.0, 8.0, 8.0], { avgRating: 8.0 }),
    season(3, [9.31, 9.31, 9.31, 9.31], { avgRating: 9.31 }),
  ]));
  assert.match(html, /Best seasons:<\/strong> S1 and S3 \(9\.3\)\. <strong>Weakest:<\/strong> S2 \(8\.0\)/);
});

