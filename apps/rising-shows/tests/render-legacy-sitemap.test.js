'use strict';

// The TEMPORARY legacy sitemaps (scripts/render-legacy-sitemap.js). Expected
// URLs are written out by hand from the fixture slugs, not derived from the
// module, and the routing of every URL is checked separately against
// netlify.toml in tests/static/legacy-sitemaps-routing.test.mjs.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  legacySitemapUrls, renderLegacySitemaps, INDEX_FILE, MAX_URLS_PER_FILE,
} = require('../scripts/render-legacy-sitemap.js');

const locs = (xml) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

test('moved lists the old apex and www URL of each curated show, nothing else', () => {
  const { moved } = legacySitemapUrls({ curated: ['breaking-bad-tt0903747'], tail: ['obscure-tt0000001'] });
  assert.deepEqual(moved, [
    'https://shevato.com/apps/rising-seasons/shows/breaking-bad-tt0903747/',
    'https://www.shevato.com/apps/rising-seasons/shows/breaking-bad-tt0903747/',
  ]);
});

test('removed lists the two old URLs and the current URL of each tail show', () => {
  const { removed } = legacySitemapUrls({ curated: ['breaking-bad-tt0903747'], tail: ['obscure-tt0000001'] });
  assert.deepEqual(removed, [
    'https://shevato.com/apps/rising-seasons/shows/obscure-tt0000001/',
    'https://www.shevato.com/apps/rising-seasons/shows/obscure-tt0000001/',
    'https://shevato.com/apps/rising-shows/shows/obscure-tt0000001/',
  ]);
  assert.ok(!removed.some((u) => u.includes('tt0903747')), 'a curated show is never removed');
});

test('a historical slug joins the removed set once, unless its series is curated under a new name', () => {
  const { moved, removed } = legacySitemapUrls({
    curated: ['mayfair-witches-tt15428778'],
    tail: ['obscure-tt0000001'],
    historical: ['anne-rice-s-mayfair-witches-tt15428778', 'gone-show-tt0000002', 'obscure-tt0000001'],
  });
  assert.equal(removed.length, 6, 'obscure (deduplicated) and gone-show, three URLs each');
  assert.ok(removed.some((u) => u.endsWith('/gone-show-tt0000002/')));
  assert.ok(!removed.some((u) => u.includes('tt15428778')), 'the renamed curated show is left out');
  assert.ok(!moved.some((u) => u.includes('anne-rice')), 'and its old slug is not claimed as moved either');
});

test('each kind carries the day its old URLs changed, and the index lists every child with no lastmod', () => {
  const files = renderLegacySitemaps(legacySitemapUrls({ curated: ['a-tt1'], tail: ['b-tt2'] }));
  assert.deepEqual(Object.keys(files).sort(), [INDEX_FILE, 'sitemap-legacy-moved-1.xml', 'sitemap-legacy-removed-1.xml'].sort());
  assert.deepEqual([...new Set(files['sitemap-legacy-moved-1.xml'].match(/<lastmod>[^<]+/g))], ['<lastmod>2026-07-04']);
  assert.deepEqual([...new Set(files['sitemap-legacy-removed-1.xml'].match(/<lastmod>[^<]+/g))], ['<lastmod>2026-10-06']);
  const index = files[INDEX_FILE];
  assert.match(index, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(index, /<sitemapindex xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.deepEqual(locs(index), [
    'https://shevato.com/apps/rising-shows/sitemap-legacy-moved-1.xml',
    'https://shevato.com/apps/rising-shows/sitemap-legacy-removed-1.xml',
  ]);
  assert.doesNotMatch(index, /<lastmod>/);
  for (const name of Object.keys(files).filter((n) => n !== INDEX_FILE)) {
    assert.match(files[name], /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
    assert.equal((files[name].match(/<url>/g) || []).length, (files[name].match(/<\/url>/g) || []).length);
  }
});

test('Google\'s 50,000-URL limit splits the list and loses nothing', () => {
  // 16,667 tail shows -> 50,001 removed URLs: one over the limit.
  const tail = Array.from({ length: 16667 }, (_, i) => `show-tt${i + 10}`);
  const files = renderLegacySitemaps(legacySitemapUrls({ curated: [], tail }));
  const parts = ['sitemap-legacy-removed-1.xml', 'sitemap-legacy-removed-2.xml'];
  assert.equal(MAX_URLS_PER_FILE, 50000);
  assert.equal(locs(files[parts[0]]).length, 50000);
  assert.equal(locs(files[parts[1]]).length, 1);
  assert.equal(new Set(parts.flatMap((p) => locs(files[p]))).size, 50001);
  assert.deepEqual(locs(files[INDEX_FILE]).map((u) => u.split('/').pop()), parts, 'no curated shows, so no moved file');
});

test('a URL that would need escaping or leaves the site is refused, not written', () => {
  assert.throws(() => renderLegacySitemaps({ moved: [], removed: ['https://shevato.com/apps/rising-shows/shows/a&b-tt1/'] }), /unexpected URL/);
  assert.throws(() => renderLegacySitemaps({ moved: ['https://example.com/apps/x/'], removed: [] }), /unexpected URL/);
});
