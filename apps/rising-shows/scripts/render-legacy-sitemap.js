'use strict';

// TEMPORARY legacy sitemaps: the old show URLs Google still holds, listed so
// it recrawls them and records what they answer today. Generated at build by
// build-show-pages.js into the app root as sitemap-legacy.xml (an index) plus
// its children. NOT referenced from /sitemap.xml or robots.txt: the owner
// submits sitemap-legacy.xml in Search Console by hand and removes it when
// the read in FINDINGS.md ("Legacy sitemaps") says the recrawl is done.
//
// Why (Search Console, 2026-11-27): 64,901 URLs "Crawled - currently not
// indexed" and Indexed 1. Every show URL that ever earned an impression is an
// old /apps/rising-seasons/shows/ URL (6,939 apex + 6,944 www), and sampled
// ones were last crawled 2026-05-19..07-17, so Google never saw the
// 2026-07-04 rename (301) or the 2026-10-06 tail removal (410).
//
// Two kinds of entry, in separate files so the Sitemaps report reads each:
//   moved    the old URLs of the curated shows. Each answers 301 to a live
//            page. Google's site-move guide has the old-URL sitemap submitted
//            during a move and says its redirect warnings are normal.
//   removed  every old URL of a show without a page. Each answers 410, or a
//            301 to a 410. lastmod is the day that started, so it postdates
//            Google's last crawl.
// Nothing tied to a live page is ever "removed": the selection is by series
// id, so a renamed show that is still curated stays out.

const SITE = 'https://shevato.com';
const WWW = 'https://www.shevato.com';
const OLD = '/apps/rising-seasons/shows/';
const NEW = '/apps/rising-shows/shows/';

// The days the old URLs changed: the rebrand's 301 (f7a434cf) and the tail's
// 410 (#582, 5ecf3435).
const MOVED_LASTMOD = '2026-07-04';
const REMOVED_LASTMOD = '2026-10-06';

// Google's limit is 50,000 URLs or 50 MB uncompressed per file.
const MAX_URLS_PER_FILE = 50000;
const MAX_BYTES_PER_FILE = 50 * 1024 * 1024;

const INDEX_FILE = 'sitemap-legacy.xml';

const idOf = (slug) => (slug.match(/-(tt\d+)$/) || [])[1];

/**
 * The two URL lists. `curated` / `tail` are the slugs of shows with and
 * without a page in this build, `historical` the old slugs the data no
 * longer produces (legacy-show-slugs.js).
 *   moved:   old apex + www URL of every curated show (301 to its page).
 *   removed: old apex + www URL and the current URL of every tail or
 *            historical slug whose series has no page (410).
 */
function legacySitemapUrls({ curated, tail, historical = [] }) {
  const curatedIds = new Set(curated.map(idOf));
  const moved = [];
  for (const slug of curated) {
    moved.push(`${SITE}${OLD}${slug}/`, `${WWW}${OLD}${slug}/`);
  }
  const removedSlugs = [...new Set([...tail, ...historical])]
    .filter((slug) => !curatedIds.has(idOf(slug)));
  const removed = [];
  for (const slug of removedSlugs) {
    removed.push(`${SITE}${OLD}${slug}/`, `${WWW}${OLD}${slug}/`, `${SITE}${NEW}${slug}/`);
  }
  return { moved, removed };
}

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// Slugs are [a-z0-9-] only (slugify.js), so a loc never needs XML escaping;
// renderUrlset refuses anything else rather than escaping it silently.
function renderUrlset(urls, lastmod) {
  const body = urls.map((loc) => {
    if (!/^https:\/\/(www\.)?shevato\.com\/[a-z0-9/-]+\/$/.test(loc)) {
      throw new Error(`legacy sitemap: unexpected URL ${loc}`);
    }
    return `  <url>\n    <loc>${loc}</loc>\n    <lastmod>${lastmod}</lastmod>\n  </url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${body.join('\n')}
</urlset>
`;
}

// No <lastmod> on the index entries: there it would mean "this child file
// changed", and the only date the build has for that is the build itself.
function renderIndex(names) {
  const body = names.map((name) => `  <sitemap>
    <loc>${SITE}/apps/rising-shows/${name}</loc>
  </sitemap>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- TEMPORARY. Submitted by hand in Search Console, never from sitemap.xml or
     robots.txt. Lists old show URLs (301 or 410) so Google recrawls them.
     apps/rising-shows/FINDINGS.md, "Legacy sitemaps", says when it goes. -->
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${body.join('\n')}
</sitemapindex>
`;
}

/** {name: xml} for the index and every child file. */
function renderLegacySitemaps(sets) {
  const files = {};
  const add = (kind, urls, lastmod) => {
    chunk(urls, MAX_URLS_PER_FILE).forEach((part, i) => {
      const name = `sitemap-legacy-${kind}-${i + 1}.xml`;
      const xml = renderUrlset(part, lastmod);
      if (Buffer.byteLength(xml) > MAX_BYTES_PER_FILE) throw new Error(`${name} exceeds 50 MB`);
      files[name] = xml;
    });
  };
  add('moved', sets.moved, MOVED_LASTMOD);
  add('removed', sets.removed, REMOVED_LASTMOD);
  files[INDEX_FILE] = renderIndex(Object.keys(files));
  return files;
}

module.exports = {
  legacySitemapUrls, renderLegacySitemaps, INDEX_FILE,
  MOVED_LASTMOD, REMOVED_LASTMOD, MAX_URLS_PER_FILE,
};
