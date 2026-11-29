'use strict';

// The TEMPORARY legacy sitemap (scripts/render-legacy-sitemap.js). Expected
// URLs are written out by hand from the fixture slugs. Whether each listed URL
// really reaches its page is checked separately, through netlify.toml's own
// rules, in tests/static/legacy-sitemaps-routing.test.mjs.

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  legacySitemapEntries, renderLegacySitemap, renameRulesFrom, MOVED_LASTMOD, isHeldOut,
} = require('../scripts/render-legacy-sitemap.js');
const HISTORICAL = JSON.parse(require('node:zlib').gunzipSync(require('node:fs').readFileSync(require('node:path').join(__dirname, '../scripts/legacy-show-urls.json.gz'))));

const locs = (xml) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

test('lists the old URL, per host Google held it on, of each show that still has a page', () => {
  const { entries } = legacySitemapEntries({
    curated: ['breaking-bad-tt0903747'],
    historical: { apex: ['breaking-bad-tt0903747', 'obscure-tt0000001'], www: ['breaking-bad-tt0903747'] },
  });
  assert.deepEqual(entries.map((e) => e.loc), [
    'https://shevato.com/apps/rising-seasons/shows/breaking-bad-tt0903747/',
    'https://www.shevato.com/apps/rising-seasons/shows/breaking-bad-tt0903747/',
  ]);
  assert.ok(entries.every((e) => e.target === '/apps/rising-shows/shows/breaking-bad-tt0903747/'));
});

test('a show without a page is never listed, and no old URL is invented for a host Google never showed', () => {
  const { entries } = legacySitemapEntries({
    curated: ['breaking-bad-tt0903747', 'only-new-tt0000009'],
    historical: { apex: ['obscure-tt0000001'], www: ['breaking-bad-tt0903747'] },
  });
  assert.deepEqual(entries.map((e) => e.loc), ['https://www.shevato.com/apps/rising-seasons/shows/breaking-bad-tt0903747/']);
});

test('a renamed curated show is listed only when a rule sends its old slug to the current page', () => {
  const args = { curated: ['mayfair-witches-tt15428778'], historical: { apex: ['anne-rice-s-mayfair-witches-tt15428778'], www: [] } };
  const without = legacySitemapEntries(args);
  assert.deepEqual(without.entries, []);
  assert.deepEqual(without.missingRules, ['anne-rice-s-mayfair-witches-tt15428778 -> mayfair-witches-tt15428778']);

  const stale = legacySitemapEntries({ ...args, renameRules: new Map([['anne-rice-s-mayfair-witches-tt15428778', 'mayfair-witches-old-tt15428778']]) });
  assert.deepEqual(stale.entries, [], 'a rule pointing at a slug that is not the current page does not count');

  const withRule = legacySitemapEntries({ ...args, renameRules: new Map([['anne-rice-s-mayfair-witches-tt15428778', 'mayfair-witches-tt15428778']]) });
  assert.deepEqual(withRule.missingRules, []);
  assert.deepEqual(withRule.entries, [{
    loc: 'https://shevato.com/apps/rising-seasons/shows/anne-rice-s-mayfair-witches-tt15428778/',
    target: '/apps/rising-shows/shows/mayfair-witches-tt15428778/',
  }], 'no lastmod: the day its response changed is unknown');
});

test('the control group: ids that are a multiple of 7 are held out on every host, and only from eligible URLs', () => {
  const { entries, heldOut } = legacySitemapEntries({
    curated: ['held-tt0000007', 'kept-tt0903741'],
    historical: { apex: ['held-tt0000007', 'kept-tt0903741', 'gone-tt0000014'], www: ['held-tt0000007'] },
  });
  assert.deepEqual(entries.map((e) => e.loc), ['https://shevato.com/apps/rising-seasons/shows/kept-tt0903741/']);
  assert.deepEqual(heldOut, [
    'https://shevato.com/apps/rising-seasons/shows/held-tt0000007/',
    'https://www.shevato.com/apps/rising-seasons/shows/held-tt0000007/',
  ], 'a show without a page is not a control either');
  assert.equal(isHeldOut('x-tt0000700'), true, 'leading zeros do not matter: 700 = 7 x 100');
  assert.equal(isHeldOut('x-tt0903741'), false);
  assert.equal(isHeldOut('no-id'), false);
  // Berlin's id is a multiple of 7, and its renamed old URL is still listed.
  const renamed = legacySitemapEntries({
    curated: ['berlin-and-the-jewels-of-paris-tt16288804'],
    historical: { apex: ['berlin-tt16288804'], www: [] },
    renameRules: new Map([['berlin-tt16288804', 'berlin-and-the-jewels-of-paris-tt16288804']]),
  });
  assert.equal(isHeldOut('berlin-tt16288804'), true);
  assert.deepEqual(renamed.entries.map((e) => e.loc), ['https://shevato.com/apps/rising-seasons/shows/berlin-tt16288804/']);
  assert.deepEqual(renamed.heldOut, [], 'a renamed show is never held out');
});

test('the 301 lastmod is the rebrand day, and the file is a plain urlset', () => {
  assert.equal(MOVED_LASTMOD, '2026-07-04');
  const xml = renderLegacySitemap(legacySitemapEntries({ curated: ['a-tt1'], historical: { apex: ['a-tt1'], www: [] } }).entries);
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.deepEqual(locs(xml), ['https://shevato.com/apps/rising-seasons/shows/a-tt1/']);
  assert.match(xml, /<lastmod>2026-07-04<\/lastmod>/);
  assert.doesNotMatch(xml, /sitemapindex|<priority>|<changefreq>/);
});

test('a URL that is not an old show URL, or that would need escaping, is refused, not written', () => {
  assert.throws(() => renderLegacySitemap([{ loc: 'https://shevato.com/apps/rising-shows/shows/a-tt1/' }]), /unexpected URL/);
  assert.throws(() => renderLegacySitemap([{ loc: 'https://shevato.com/apps/rising-seasons/shows/a&b-tt1/' }]), /unexpected URL/);
  assert.throws(() => renderLegacySitemap([{ loc: 'https://example.com/apps/rising-seasons/shows/a-tt1/' }]), /unexpected URL/);
});

test('more than Google\'s 50,000 URLs fails the build rather than writing an invalid file', () => {
  const many = Array.from({ length: 50001 }, (_, i) => ({ loc: `https://shevato.com/apps/rising-seasons/shows/s-tt${i}/` }));
  assert.throws(() => renderLegacySitemap(many), /exceeds 50000/);
});

test('renameRulesFrom reads only show-to-show 301s for the same series', () => {
  const toml = `
[[redirects]]
  from = "/apps/rising-shows/shows/old-name-tt1/"
  to = "/apps/rising-shows/shows/new-name-tt1/"
  status = 301
  force = true

[[redirects]]
  from = "/apps/rising-shows/shows/a-tt1/"
  to = "/apps/rising-shows/shows/b-tt2/"

[[redirects]]
  from = "/apps/rising-seasons/*"
  to = "/apps/rising-shows/:splat"
`;
  assert.deepEqual([...renameRulesFrom(toml)], [['old-name-tt1', 'new-name-tt1']]);
});

test('the historical list is complete, old show slugs only, per host, sorted and unique', () => {
  // The whole record (Search Console, 2026-05-14..2026-11-27), not only the
  // shows curated on one day: a show that joins the curated set later, or a
  // renamed one, must still be found here.
  assert.equal(HISTORICAL.apex.length, 6939);
  assert.equal(HISTORICAL.www.length, 6944);
  for (const host of ['apex', 'www']) {
    const list = HISTORICAL[host];
    assert.ok(list.every((s) => /^[a-z0-9-]+-tt\d+$/.test(s)), `${host}: slug format`);
    assert.equal(new Set(list).size, list.length, `${host}: unique`);
    assert.deepEqual(list, [...list].sort(), `${host}: sorted`);
  }
});
