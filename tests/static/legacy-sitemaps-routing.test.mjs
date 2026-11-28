// Every URL in the TEMPORARY legacy sitemap ends on its own built page (200):
// it is an old URL whose show still has a page, reached by 301.
//
// The oracle is netlify.toml itself, read with Netlify's documented routing
// rules and nothing from the generator: rules are tried in file order, the
// first whose `from` matches wins, and an UNFORCED rule is skipped when a file
// exists at the path (shadowing). www.shevato.com answers a 301 to the apex
// (the domain alias), which is how the old www URLs reach these rules. The
// file tree is a real fixture build, so a sitemap entry that pointed at a
// show without a page, a renamed show whose rule is missing or wrong, or a 410
// rule that started catching built pages, fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(import.meta.url);
const { main } = require('../../apps/rising-shows/scripts/build-show-pages.js');

// Rules in file order (the same minimal reading as netlify-redirects.test.mjs,
// which owns the inventory; only from/to/status/force matter for routing).
const RULES = readFileSync(join(ROOT, 'netlify.toml'), 'utf8').split(/^(?=\[)/m)
  .filter((s) => s.startsWith('[[redirects]]'))
  .map((s) => {
    const f = (k) => { const m = s.match(new RegExp(`^\\s*${k}\\s*=\\s*("([^"]*)"|\\S+)`, 'm')); return m ? (m[2] ?? m[1]) : undefined; };
    return { from: f('from'), to: f('to'), status: Number(f('status') ?? 301), force: f('force') === 'true' };
  });

function match(from, path) {
  const names = [];
  const re = new RegExp('^' + from.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/:([A-Za-z_]+)/g, (_, n) => { names.push(n); return '([^/]+)'; })
    .replace(/\*/g, () => { names.push('splat'); return '(.*)'; }) + '$');
  const m = path.match(re);
  if (!m) return null;
  return Object.fromEntries(names.map((n, i) => [n, m[i + 1]]));
}

// The fixture app root stands in for /apps/rising-shows/; nothing is served
// under /apps/rising-seasons/ at all.
function fileExists(appRoot, path) {
  const p = path.match(/^\/apps\/rising-shows\/(.*)$/);
  if (!p) return false;
  const rel = p[1].endsWith('/') || p[1] === '' ? join(p[1], 'index.html') : p[1];
  return existsSync(join(appRoot, rel));
}

function route(appRoot, url) {
  const hops = [];
  let u = new URL(url);
  for (let i = 0; i < 10; i++) {
    if (u.hostname === 'www.shevato.com') { u = new URL(u.pathname, 'https://shevato.com'); hops.push(301); continue; }
    const exists = fileExists(appRoot, u.pathname);
    const rule = RULES.find((r) => match(r.from, u.pathname) && (r.force || !exists));
    if (!rule) return { status: exists ? 200 : 404, path: u.pathname, hops };
    if (rule.status !== 301) return { status: rule.status, path: u.pathname, hops };
    const params = match(rule.from, u.pathname);
    const to = rule.to.replace(/:([A-Za-z_]+)/g, (_, n) => params[n]);
    u = new URL(to, 'https://shevato.com');
    hops.push(301);
  }
  throw new Error(`redirect loop from ${url}`);
}

const season = (seriesId, title, votes) => ({
  seriesId, title, year: 2015, seasonYear: 2015, type: 'tvSeries', genres: ['Drama'], season: 1,
  episodes: [7.1, 7.6, 8.2].map((rating, k) => ({ episode: k + 1, rating, votes: 1200 })),
  firstRating: 7.1, lastRating: 8.2, avgRating: 7.6, minVotes: 1200, shapes: ['rising'],
  confidence: { rising: 0.8 }, avgRuntime: 45, seriesRating: 8, seriesVotes: votes,
  poster: null, overview: 'x', language: 'en', providers: [],
});

test('every legacy sitemap URL routes to its own page in at most 3 redirects', () => {
  const appRoot = mkdtempSync(join(tmpdir(), 'rs-legacy-route-'));
  const log = console.log;
  const warn = console.warn;
  try {
    // Alpha and the real renamed Mayfair Witches have pages; Gamma does not.
    writeFileSync(join(appRoot, 'data.json'), JSON.stringify({
      builtAt: '2026-01-01T00:00:00.000Z',
      matches: [season('tt9000001', 'Alpha', 90000), season('tt15428778', 'Mayfair Witches', 70000), season('tt9000003', 'Gamma', 10)],
    }));
    console.log = () => {};
    console.warn = () => {};
    main({
      root: appRoot,
      showPageLimit: 2,
      legacyShowUrls: { apex: ['alpha-tt9000001', 'anne-rice-s-mayfair-witches-tt15428778', 'gamma-tt9000003'], www: ['alpha-tt9000001', 'anne-rice-s-mayfair-witches-tt15428778'] },
    });
    console.log = log;
    console.warn = warn;

    const urls = [...readFileSync(join(appRoot, 'sitemap-legacy.xml'), 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    assert.deepEqual(urls.sort(), [
      'https://shevato.com/apps/rising-seasons/shows/alpha-tt9000001/',
      'https://shevato.com/apps/rising-seasons/shows/anne-rice-s-mayfair-witches-tt15428778/',
      'https://www.shevato.com/apps/rising-seasons/shows/alpha-tt9000001/',
      'https://www.shevato.com/apps/rising-seasons/shows/anne-rice-s-mayfair-witches-tt15428778/',
    ]);
    for (const url of urls) {
      const r = route(appRoot, url);
      assert.equal(r.status, 200, `${url} must end on a page, got ${r.status} at ${r.path}`);
      assert.equal(r.path.match(/-(tt\d+)\/$/)[1], url.match(/-(tt\d+)\/$/)[1], `${url} must end on ITS show's page`);
      assert.ok(r.hops.length <= 3, `${url}: ${r.hops.length} redirects (Google's guide: ideally no more than 3)`);
    }
    // The renamed show's old URL on the CURRENT prefix (what links and the
    // 2026-07..10 pages used) reaches the page in one hop, not the 410.
    assert.deepEqual(route(appRoot, 'https://shevato.com/apps/rising-shows/shows/anne-rice-s-mayfair-witches-tt15428778/'),
      { status: 200, path: '/apps/rising-shows/shows/mayfair-witches-tt15428778/', hops: [301] });
    assert.equal(route(appRoot, 'https://shevato.com/apps/rising-seasons/shows/gamma-tt9000003/').status, 410, 'control: a show without a page still answers 410');
  } finally {
    console.log = log;
    console.warn = warn;
    rmSync(appRoot, { recursive: true, force: true });
  }
});

test('every renamed-show 301 stays within one series, on a show path, and never overrides a real page', () => {
  const renames = RULES.filter((r) => /^\/apps\/rising-s[a-z]+\/shows\/[a-z0-9-]+-tt\d+\/$/.test(r.from));
  assert.ok(renames.length >= 6);
  for (const r of renames) {
    assert.equal(r.status, 301, r.from);
    assert.equal(r.force, false, `${r.from}: unforced, so a page at that path (a show renamed back) is served instead`);
    assert.match(r.to, /^\/apps\/rising-shows\/shows\/[a-z0-9-]+-tt\d+\/$/, r.from);
    assert.equal(r.from.match(/-(tt\d+)\/$/)[1], r.to.match(/-(tt\d+)\/$/)[1], `${r.from} must point at the same series`);
    assert.notEqual(r.from.split('/').at(-2), r.to.split('/').at(-2), `${r.from} is a rename, so the slug differs`);
  }
});

test('the legacy sitemap is submitted by hand only: never named by sitemap.xml or robots.txt', () => {
  for (const f of ['sitemap.xml', 'sitemap-pages.xml', 'robots.txt']) {
    assert.doesNotMatch(readFileSync(join(ROOT, f), 'utf8'), /sitemap-legacy/, f);
  }
});

test('the generated legacy sitemap is never committed', () => {
  const ignore = readFileSync(join(ROOT, '.gitignore'), 'utf8');
  assert.match(ignore, /^apps\/rising-shows\/sitemap-legacy\*\.xml$/m);
  const tracked = execFileSync('git', ['ls-files', 'apps/rising-shows'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n').filter((f) => /\/sitemap-legacy[^/]*\.xml$/.test(f));
  assert.deepEqual(tracked, []);
});
