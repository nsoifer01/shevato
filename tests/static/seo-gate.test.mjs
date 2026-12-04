// scripts/seo-gate.mjs, against a small synthetic built site in a temp dir.
// The clean site must pass; each test then seeds ONE defect of the kind the
// gate exists for (several of them shipped for weeks: a noindex on `/`, a
// robots.txt Disallow on loaded resources, generator page growth) and asserts
// the gate names it. The expected verdicts come from the policy as written in
// the test, not from the gate's own output.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { checkDist, checkLive, urlOf } from '../../scripts/seo-gate.mjs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { HUB_SLUGS } = require('../../apps/rising-shows/scripts/render-shape-hub.js');
const SITE = 'https://shevato.com';
const TODAY = '2026-11-28';

const TOML = `
[[redirects]]
  from = "/"
  to = "/home"
  status = 301
  force = true

[[redirects]]
  from = "/home.html"
  to = "/home"
  status = 301
  force = true

[[redirects]]
  from = "/apps/rising-shows/shows/*"
  to = "/apps/rising-shows/show-gone.html"
  status = 410

[[redirects]]
  from = "/apps/rising-seasons/*"
  to = "/apps/rising-shows/:splat"
  status = 301
  force = true

[[headers]]
  for = "/partials/*"
  [headers.values]
    X-Robots-Tag = "noindex"
`;

const CTX = { apps: ['arena'], seriesCount: 2, gymTaxonomy: 1 };
const SHOWS = ['alpha-tt9000001', 'beta-tt9000002'];

const page = (url, { robots = 'index, follow', links = [], extra = '' } = {}) => `<!doctype html><html><head>
<meta name="robots" content="${robots}"><link rel="canonical" href="${SITE}${url}">
<link rel="stylesheet" href="/assets/css/main.css"></head><body>${links.map((l) => `<a href="${l}">x</a>`).join('')}${extra}</body></html>`;

function site(mutate = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), 'seo-gate-'));
  const f = {};
  const put = (rel, body) => { f[rel] = body; };
  const core = ['home', 'apps', 'work', 'about', 'contact', 'privacy', 'moadon-alef'];
  const hubs = HUB_SLUGS.map((s) => `/apps/rising-shows/shows/shape/${s}/`);
  put('home.html', page('/home', { links: ['/apps', '/work', '/about', '/contact', '/privacy', '/apps/arena/', '/apps/rising-shows/shows/', '/apps/rising-shows/kometa/', '/apps/gym-tracker/exercises/'] }));
  for (const c of core.slice(1)) put(`${c}.html`, page(`/${c}`, { links: ['/home'] }));
  put('index.html', '<!doctype html><link rel="canonical" href="https://shevato.com/home">');
  put('404.html', page('/404', { robots: 'noindex, follow' }));
  put('partials/header.html', '<nav><a href="/home">Home</a></nav>');
  put('google10670283c9d04acd.html', 'google-site-verification');
  put('apps/arena/index.html', page('/apps/arena/'));
  put('apps/rising-shows/kometa/index.html', page('/apps/rising-shows/kometa/'));
  put('apps/rising-shows/shows/index.html', page('/apps/rising-shows/shows/', { links: ['/apps/rising-shows/shows/letter/a/', ...hubs] }));
  put('apps/rising-shows/shows/letter/a/index.html', page('/apps/rising-shows/shows/letter/a/', { links: SHOWS.map((s) => `/apps/rising-shows/shows/${s}/`) }));
  for (const h of hubs) put(`${h.slice(1)}index.html`, page(h));
  for (const s of SHOWS) put(`apps/rising-shows/shows/${s}/index.html`, page(`/apps/rising-shows/shows/${s}/`));
  put('apps/rising-shows/show-gone.html', page('/apps/rising-shows/show-gone', { robots: 'noindex' }));
  put('apps/gym-tracker/exercises/index.html', page('/apps/gym-tracker/exercises/', { links: ['/apps/gym-tracker/exercises/muscle/chest/'] }));
  put('apps/gym-tracker/exercises/muscle/chest/index.html', page('/apps/gym-tracker/exercises/muscle/chest/', { links: ['/apps/gym-tracker/exercises/bench-press/'] }));
  put('apps/gym-tracker/exercises/bench-press/index.html', page('/apps/gym-tracker/exercises/bench-press/', { robots: 'noindex, follow' }));
  put('apps/gym-tracker/offline/index.html', page('/apps/gym-tracker/offline/', { robots: 'noindex' }));
  put('assets/css/main.css', 'body{}');
  put('robots.txt', `User-agent: *\nAllow: /\nDisallow: /tests/\n\nSitemap: ${SITE}/sitemap.xml\n`);
  const urlset = (urls, lastmod = '2026-11-01') => `<?xml version="1.0"?><urlset>${urls.map((u) => `<url><loc>${SITE}${u}</loc><lastmod>${lastmod}</lastmod></url>`).join('')}</urlset>`;
  put('sitemap-pages.xml', urlset([...core.map((c) => `/${c}`), '/apps/arena/', '/apps/rising-shows/kometa/']));
  put('apps/rising-shows/sitemap-shows.xml', urlset(['/apps/rising-shows/shows/', '/apps/rising-shows/shows/letter/a/', ...hubs, ...SHOWS.map((s) => `/apps/rising-shows/shows/${s}/`)]));
  put('apps/gym-tracker/sitemap-exercises.xml', urlset(['/apps/gym-tracker/exercises/', '/apps/gym-tracker/exercises/muscle/chest/']));
  put('sitemap.xml', `<?xml version="1.0"?><sitemapindex>${['/sitemap-pages.xml', '/apps/rising-shows/sitemap-shows.xml', '/apps/gym-tracker/sitemap-exercises.xml'].map((p) => `<sitemap><loc>${SITE}${p}</loc></sitemap>`).join('')}</sitemapindex>`);
  put('apps/rising-shows/sitemap-legacy.xml', `<?xml version="1.0"?><urlset><url><loc>https://www.shevato.com/apps/rising-seasons/shows/alpha-tt9000001/</loc><lastmod>2026-07-04</lastmod></url></urlset>`);
  let toml = TOML;
  const api = { put, del: (rel) => { delete f[rel]; }, get: (rel) => f[rel], setToml: (t) => { toml = t; } };
  mutate(api);
  for (const [rel, body] of Object.entries(f)) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), body); }
  const result = checkDist(dir, CTX, { netlifyToml: toml, today: TODAY });
  rmSync(dir, { recursive: true, force: true });
  return result;
}

const fails = (r, re) => assert.ok(r.errors.some((e) => re.test(e)), `expected an error matching ${re}, got:\n${r.errors.join('\n') || '(none)'}`);

test('urlOf maps published files to the URLs Netlify serves them at', () => {
  assert.equal(urlOf('index.html'), '/');
  assert.equal(urlOf('about.html'), '/about');
  assert.equal(urlOf('apps/arena/index.html'), '/apps/arena/');
  assert.equal(urlOf('robots.txt'), '/robots.txt');
});

test('the clean synthetic site passes, with every category counted', () => {
  const r = site();
  assert.deepEqual(r.errors, []);
  const by = Object.fromEntries(r.summary.map((s) => [s.category, s]));
  assert.equal(by.core.indexable, 7);
  assert.equal(by['rs-show'].indexable, 2);
  assert.equal(by['rs-hub'].indexable, HUB_SLUGS.length);
  assert.equal(by['gym-exercise'].indexable, 0);
  assert.equal(by['rs-show'].maxDepth, 3, 'home -> shows index -> letter -> show');
});

test('a noindex on a core page fails (the 2026-05 root noindex)', () => {
  fails(site((s) => s.put('home.html', s.get('home.html').replace('index, follow', 'noindex, follow'))), /\/home \(core\) must be indexable/);
});

test('an X-Robots-Tag noindex header on an indexable page fails', () => {
  fails(site((s) => s.setToml(TOML + '\n[[headers]]\n  for = "/apps/arena/*"\n  [headers.values]\n    X-Robots-Tag = "noindex"\n')), /\/apps\/arena\/ \(app\) must be indexable/);
});

test('a page in no policy category fails, so a new generator cannot add pages silently', () => {
  fails(site((s) => s.put('apps/arena/rooms/abc/index.html', page('/apps/arena/rooms/abc/'))), /fits no category.*\/apps\/arena\/rooms\/abc\//);
});

test('more pages in a category than its policy allows fails', () => {
  fails(site((s) => s.put('apps/rising-shows/shows/gamma-tt9000003/index.html', page('/apps/rising-shows/shows/gamma-tt9000003/'))), /rs-show: 3 pages, the policy expects exactly 2/);
});

test('a canonical that is not the page itself fails', () => {
  fails(site((s) => s.put('work.html', s.get('work.html').replace(`${SITE}/work`, `${SITE}/home`))), /\/work canonical/);
});

test('a non-indexable category that lost its noindex fails', () => {
  fails(site((s) => s.put('apps/gym-tracker/exercises/bench-press/index.html', page('/apps/gym-tracker/exercises/bench-press/'))), /bench-press\/ \(gym-exercise\) must not be indexable/);
  fails(site((s) => s.setToml(TOML.replace(/\[\[headers\]\][\s\S]*$/, ''))), /\/partials\/header \(fragment\) must not be indexable/);
});

test('sitemap and indexable pages must agree both ways', () => {
  fails(site((s) => s.put('sitemap-pages.xml', s.get('sitemap-pages.xml').replace(`<url><loc>${SITE}/about</loc><lastmod>2026-11-01</lastmod></url>`, ''))), /indexable page \/about is in no sitemap/);
  fails(site((s) => s.put('sitemap-pages.xml', s.get('sitemap-pages.xml').replace('</urlset>', `<url><loc>${SITE}/apps/gym-tracker/exercises/bench-press/</loc></url></urlset>`))), /lists \/apps\/gym-tracker\/exercises\/bench-press\/, which is not an indexable page/);
});

test('a future or malformed sitemap lastmod fails', () => {
  fails(site((s) => s.put('sitemap-pages.xml', s.get('sitemap-pages.xml').replace('2026-11-01', '2026-12-25'))), /lastmod "2026-12-25"/);
});

test('the legacy migration sitemap must stay out of sitemap.xml, and its URLs must 301 to a page of the same show', () => {
  fails(site((s) => s.put('sitemap.xml', s.get('sitemap.xml').replace('</sitemapindex>', `<sitemap><loc>${SITE}/apps/rising-shows/sitemap-legacy.xml</loc></sitemap></sitemapindex>`))), /names the legacy migration sitemap/);
  fails(site((s) => s.put('apps/rising-shows/sitemap-legacy.xml', s.get('apps/rising-shows/sitemap-legacy.xml').replace('alpha-tt9000001', 'gone-tt9000009'))), /legacy sitemap .*gone-tt9000009.* ends 410/);
  fails(site((s) => s.put('apps/rising-shows/sitemap-legacy.xml', s.get('apps/rising-shows/sitemap-legacy.xml').replace('2026-07-04', '2026-11-28'))), /legacy sitemap lastmod "2026-11-28"/);
});

test('robots.txt may not block an indexable page or a resource one loads (the 2026-05..09 /partials/ block)', () => {
  fails(site((s) => s.put('robots.txt', s.get('robots.txt').replace('Disallow: /tests/', 'Disallow: /assets/'))), /robots\.txt disallows \/assets\/css\/main\.css/);
  fails(site((s) => s.put('robots.txt', s.get('robots.txt').replace('Disallow: /tests/', 'Disallow: /work'))), /robots\.txt disallows indexable page \/work/);
  fails(site((s) => s.put('robots.txt', s.get('robots.txt') + `Sitemap: ${SITE}/apps/rising-shows/sitemap-legacy.xml\n`)), /robots\.txt Sitemap lines/);
});

test('an indexable page no crawlable link reaches fails, unless allowed by design', () => {
  fails(site((s) => s.put('apps/rising-shows/shows/letter/a/index.html', page('/apps/rising-shows/shows/letter/a/', { links: ['/apps/rising-shows/shows/alpha-tt9000001/'] }))), /beta-tt9000002\/ is not reachable/);
  assert.deepEqual(site().errors.filter((e) => /moadon-alef/.test(e)), [], '/moadon-alef is an allowed orphan');
});

test('a fixed redirect target that is not a page fails', () => {
  fails(site((s) => s.setToml(`${TOML}\n[[redirects]]\n  from = "/old-about"\n  to = "/about-us"\n  status = 301\n  force = true\n`)), /redirect \/old-about -> \/about-us ends 404/);
});

test('a build date printed as "Last updated" on an indexable page fails', () => {
  fails(site((s) => s.put('apps/gym-tracker/exercises/index.html', page('/apps/gym-tracker/exercises/', { links: ['/apps/gym-tracker/exercises/muscle/chest/'], extra: `<p>Last updated ${TODAY}.</p>` }))), /prints the build date/);
});

test('a published file outside the allow list fails', () => {
  fails(site((s) => s.put('apps/arena/README.md', '# notes')), /outside the allow list: apps\/arena\/README\.md/);
});

test('live mode reads status, headers and directives as served, and names each failure', async () => {
  const pages = {
    '/robots.txt': [200, `Sitemap: ${SITE}/sitemap.xml`],
    '/sitemap.xml': [200, `<sitemapindex><sitemap><loc>${SITE}/s.xml</loc></sitemap></sitemapindex>`],
    '/s.xml': [200, `<urlset><url><loc>${SITE}/apps/arena/</loc></url></urlset>`],
    '/partials/header.html': [200, '', { 'x-robots-tag': 'noindex' }],
    '/home.html': [301, '', { location: '/home' }],
    '/': [301, '', { location: '/home' }],
    '/apps/rising-seasons/': [301, '', { location: '/apps/rising-shows/' }],
  };
  for (const p of ['/home', '/apps', '/work', '/about', '/contact', '/privacy', '/moadon-alef', '/apps/arena/']) pages[p] = [200, page(p)];
  const fake = (served) => async (url) => {
    const [status, body, headers = {}] = served[new URL(url).pathname] || [404, ''];
    return { status, text: async () => body, headers: { get: (k) => headers[k.toLowerCase()] ?? null } };
  };
  assert.deepEqual((await checkLive(SITE, { fetchImpl: fake(pages) })).errors, []);
  const broken = { ...pages, '/about': [200, page('/about', { robots: 'noindex' })], '/partials/header.html': [200, ''] };
  const { errors } = await checkLive(SITE, { fetchImpl: fake(broken) });
  assert.ok(errors.some((e) => /^\/about: noindex/.test(e)), errors.join('\n'));
  assert.ok(errors.some((e) => /partials\/header\.html: expected 200 with X-Robots-Tag noindex/.test(e)), errors.join('\n'));
});

test('live mode asks again after a dropped connection or a 5xx, and reports one that lasts', async () => {
  const pages = {
    '/robots.txt': [200, `Sitemap: ${SITE}/sitemap.xml`],
    '/sitemap.xml': [200, '<sitemapindex></sitemapindex>'],
    '/partials/header.html': [200, '', { 'x-robots-tag': 'noindex' }],
    '/home.html': [301, '', { location: '/home' }],
    '/': [301, '', { location: '/home' }],
    '/apps/rising-seasons/': [301, '', { location: '/apps/rising-shows/' }],
  };
  for (const p of ['/home', '/apps', '/work', '/about', '/contact', '/privacy', '/moadon-alef']) pages[p] = [200, page(p)];
  const seen = {};
  const flaky = (failures) => async (url) => {
    const path = new URL(url).pathname;
    seen[path] = (seen[path] || 0) + 1;
    if (path === '/about' && seen[path] <= failures) {
      if (seen[path] === 1) throw new TypeError('fetch failed');
      return { status: 503, text: async () => '', headers: { get: () => null } };
    }
    const [status, body, headers = {}] = pages[path] || [404, ''];
    return { status, text: async () => body, headers: { get: (k) => headers[k.toLowerCase()] ?? null } };
  };
  const waits = [];
  const sleep = async (ms) => { waits.push(ms); };
  assert.deepEqual((await checkLive(SITE, { fetchImpl: flaky(2), sleep })).errors, []);
  assert.deepEqual(waits, [5000, 15000]);
  for (const k of Object.keys(seen)) delete seen[k];
  const { errors } = await checkLive(SITE, { fetchImpl: flaky(9), sleep: async () => {} });
  assert.ok(errors.some((e) => /^\/about: .*503/.test(e)), errors.join('\n'));
  assert.equal(seen['/about'], 4, 'one attempt plus one per delay');
});

test('the real netlify.toml keeps the /partials/* noindex header', () => {
  const toml = readFileSync(new URL('../../netlify.toml', import.meta.url), 'utf8');
  assert.match(toml, /for = "\/partials\/\*"\s*\n\s*\[headers\.values\]\s*\n\s*X-Robots-Tag = "noindex"/);
});
