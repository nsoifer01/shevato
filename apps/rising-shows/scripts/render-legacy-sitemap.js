'use strict';

// TEMPORARY legacy sitemap: the old /apps/rising-seasons/shows/ URLs that
// Google demonstrably held (each earned a Search Console impression,
// legacy-show-urls.json.gz) and whose show still has a page. Every one answers
// a 301 to that page. Written by build-show-pages.js as sitemap-legacy.xml in
// the app root, never named by /sitemap.xml or robots.txt; the owner submits
// it by hand in Search Console (domain property) and removes it on the rules in
// FINDINGS.md "Legacy sitemap".
//
// Why only these: Google's site-move guide has the old-URL sitemap submitted
// during a URL change ("Search Console may show warnings ... about the URLs
// redirecting; this is normal"). Its crawling guide says the opposite for
// removed URLs ("If a removed URL is still listed in a sitemap, remove it from
// the sitemap"), so a show without a page is never listed, and an old URL
// Google never showed is not invented.
//
// Renamed shows: an old slug whose series is curated under a new slug only
// lands on its page through a netlify.toml rule naming that old slug. Without
// one it answers 410, so it is left out and reported, never listed as moved.

const SITE = 'https://shevato.com';
const WWW = 'https://www.shevato.com';
const OLD = '/apps/rising-seasons/shows/';
const NEW = '/apps/rising-shows/shows/';

// The day the old URLs started answering 301 (the rebrand, f7a434cf). Not
// written for a renamed show's old slug: its response changed again on a day
// the build cannot know.
const MOVED_LASTMOD = '2026-07-04';

// Google's limit per sitemap file. The list is ~2,100 today; the build fails
// rather than split, because a split needs an index this file does not have.
const MAX_URLS = 50000;

const FILE = 'sitemap-legacy.xml';

// CONTROL GROUP. Old URLs whose IMDb id number is a multiple of 7 are held out
// of the sitemap, so the monthly read can compare recrawl of submitted vs
// held-out URLs drawn from the same population. Without it, a recrawl could
// not be told apart from Google returning on its own. Measured on the
// 2026-11-28 curated set: 279 of 2,000 shows (14%), median 37k IMDb votes vs
// 35k for the rest, mean id 7.27M vs 7.48M. (The id's LAST DIGIT was rejected:
// IMDb ids end in an even digit about 3x as often, and ids ending in 0 skew
// newer, mean 8.38M.)
const isHeldOut = (slug) => { const id = idOf(slug); return Boolean(id) && Number(id.slice(2)) % 7 === 0; };

const idOf = (slug) => (slug.match(/-(tt\d+)$/) || [])[1];

/**
 * `curated`: slugs with a page in this build. `historical`: {apex, www} old
 * slugs (legacy-show-urls.json.gz). `renameRules`: Map old slug -> new slug of the
 * netlify.toml 301s. Returns the sitemap entries, the held-out control URLs
 * and the renamed old slugs no rule covers yet.
 */
function legacySitemapEntries({ curated, historical, renameRules = new Map() }) {
  const slugById = new Map(curated.map((s) => [idOf(s), s]));
  const entries = [];
  const heldOut = [];
  const missingRules = new Set();
  for (const [host, origin] of [['apex', SITE], ['www', WWW]]) {
    for (const old of historical[host] || []) {
      const current = slugById.get(idOf(old));
      if (!current) continue;
      const loc = `${origin}${OLD}${old}/`;
      if (current === old) {
        // Renamed shows are never held out: too few to measure, and their
        // redirect is the fix this sitemap exists to surface.
        if (isHeldOut(old)) { heldOut.push(loc); continue; }
        entries.push({ loc, target: `${NEW}${current}/`, lastmod: MOVED_LASTMOD });
      } else if (renameRules.get(old) === current) {
        entries.push({ loc, target: `${NEW}${current}/` });
      } else {
        missingRules.add(`${old} -> ${current}`);
      }
    }
  }
  return { entries, heldOut, missingRules: [...missingRules].sort() };
}

// Slugs are [a-z0-9-] only (slugify.js), so a loc never needs XML escaping;
// anything else is refused rather than escaped silently.
function renderLegacySitemap(entries) {
  if (entries.length > MAX_URLS) throw new Error(`legacy sitemap: ${entries.length} URLs exceeds ${MAX_URLS}`);
  const body = entries.map(({ loc, lastmod }) => {
    if (!/^https:\/\/(www\.)?shevato\.com\/apps\/rising-seasons\/shows\/[a-z0-9-]+-tt\d+\/$/.test(loc)) {
      throw new Error(`legacy sitemap: unexpected URL ${loc}`);
    }
    return `  <url>\n    <loc>${loc}</loc>${lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : ''}\n  </url>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<!-- TEMPORARY. Old show URLs Google held, each a 301 to the show's page.
     Submitted by hand in Search Console, never from sitemap.xml or robots.txt.
     apps/rising-shows/FINDINGS.md, "Legacy sitemap", says when it goes. -->
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${body.join('\n')}
</urlset>
`;
}

/** Old slug -> new slug for every forced netlify.toml 301 between two show pages. */
function renameRulesFrom(netlifyToml) {
  const rules = new Map();
  for (const section of netlifyToml.split(/^(?=\[)/m)) {
    if (!section.startsWith('[[redirects]]')) continue;
    const from = (section.match(/^\s*from\s*=\s*"\/apps\/rising-shows\/shows\/([a-z0-9-]+-tt\d+)\/"/m) || [])[1];
    const to = (section.match(/^\s*to\s*=\s*"\/apps\/rising-shows\/shows\/([a-z0-9-]+-tt\d+)\/"/m) || [])[1];
    if (from && to && idOf(from) === idOf(to)) rules.set(from, to);
  }
  return rules;
}

module.exports = {
  legacySitemapEntries, renderLegacySitemap, renameRulesFrom,
  FILE, MOVED_LASTMOD, MAX_URLS, isHeldOut,
};
