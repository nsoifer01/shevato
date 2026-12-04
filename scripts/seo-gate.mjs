#!/usr/bin/env node
// SEO gate: checks the BUILT site (`dist/`, the bytes Netlify publishes) and,
// with --live, the DEPLOYED one. The last step of `npm run build:site`, so a
// failure fails the Netlify build and the previous deploy stays live.
//
// Why: the defects that cost the most lived for weeks while every source-level
// test passed. `/` served noindex for 30 days (2026-05-04..06-03); robots.txt hid
// the site's only navigation for 123 days (05-04..09-04); generators put ~34.5k
// pages in front of Google (2026-05). FINDINGS.md, "Indexed fell from 3.54K to 1".
//
// THE INDEXING POLICY is POLICY below. Every HTML page the site serves must
// fall in one category, and the category decides whether it may be indexed
// and how many pages it may have. A count comes from the generator's own
// policy constant (SHOW_PAGE_LIMIT, HUB_SLUGS, the A-Z page size, the
// exercise taxonomy), never a number picked for SEO. Approval mechanism: a
// change to what is indexable, or a new category, is a change to this table
// in the task's PR, named in that PR's body; the gate fails until it is made.
//
// Enforced here: category membership, meta robots, X-Robots-Tag headers,
// canonicals, routing (status and redirect targets, by netlify.toml), sitemap
// = indexable pages, sitemap lastmod, robots.txt, reachability from /home over
// crawlable <a href>, published-file allow list, build-date "Last updated"
// text. NOT here: rendered/JS content and desktop vs mobile, which need a
// browser (tests/browser/suites/site.mjs); and content quality, which is a
// human judgement.
//
// Usage:
//   node scripts/seo-gate.mjs                     # dist/ (build step)
//   node scripts/seo-gate.mjs --live https://shevato.com

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { parseRobots, isDisallowed, parseRedirects, parseHeaders, headersFor, route } from './seo-rules.mjs';
import { isPublished, PUBLISH_DIR } from './build-publish-dir.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const SITE = 'https://shevato.com';

const { SHOW_PAGE_LIMIT } = require('../apps/rising-shows/scripts/show-pages.js');
const { HUB_SLUGS } = require('../apps/rising-shows/scripts/render-shape-hub.js');
const { PER_PAGE } = require('../apps/rising-shows/scripts/render-shows-index.js');
const { collectMuscleTaxonomy } = require('../apps/gym-tracker/scripts/build-exercise-pages.cjs');

// The legacy migration sitemap (PR #694): separate on purpose, hand-submitted,
// never in sitemap.xml or robots.txt. Its URLs are old ones that must 301.
const LEGACY_SITEMAP = '/apps/rising-shows/sitemap-legacy.xml';
const LEGACY_LASTMOD = '2026-07-04';

// Indexable pages with no inbound link from the main site, by design.
const ORPHANS_ALLOWED = new Map([
  ['/moadon-alef', 'separately branded Hebrew landing page, reached from its own links, not the Shevato nav'],
]);

const CORE = ['/home', '/apps', '/work', '/about', '/contact', '/privacy', '/moadon-alef'];

/**
 * The indexing policy. First matching category wins. `index`: true (must be
 * indexable), false (must carry noindex, by meta or header), null (not an
 * HTML page anyone should find: only its existence is allowed). `count` is
 * exact; `max` is an upper bound, both from ctx.
 */
export function policy(ctx) {
  const apps = new Set(ctx.apps.map((s) => `/apps/${s}/`));
  return [
    { category: 'core', test: (u) => CORE.includes(u), index: true, count: () => CORE.length },
    { category: 'app', test: (u) => apps.has(u), index: true, count: () => apps.size },
    { category: 'rs-kometa', test: (u) => u === '/apps/rising-shows/kometa/', index: true, count: () => 1 },
    { category: 'rs-index', test: (u) => u === '/apps/rising-shows/shows/', index: true, count: () => 1 },
    // A-Z pages, PER_PAGE shows each: per letter bucket ceil(n/PER_PAGE), so in
    // total at most seriesCount/PER_PAGE plus one partial page per bucket.
    { category: 'rs-letter', test: (u) => /^\/apps\/rising-shows\/shows\/letter\/[a-z0-9-]+\/(\d+\/)?$/.test(u), index: true,
      max: (c) => (c.seriesCount == null ? null : Math.floor(c.seriesCount / PER_PAGE) + c.letterBuckets) },
    { category: 'rs-hub', test: (u) => /^\/apps\/rising-shows\/shows\/shape\/[a-z0-9-]+\/$/.test(u), index: true, count: () => HUB_SLUGS.length },
    // The curated set: SHOW_PAGE_LIMIT pages (fewer only if the catalogue is smaller).
    { category: 'rs-show', test: (u) => /^\/apps\/rising-shows\/shows\/[a-z0-9-]+-tt\d+\/$/.test(u), index: true,
      count: (c) => (c.seriesCount == null ? null : Math.min(SHOW_PAGE_LIMIT, c.seriesCount)) },
    { category: 'gym-index', test: (u) => u === '/apps/gym-tracker/exercises/', index: true, count: () => 1 },
    // One page per muscle group (or category) and per equipment type.
    { category: 'gym-taxonomy', test: (u) => /^\/apps\/gym-tracker\/exercises\/(muscle|equipment)\/[a-z0-9-]+\/$/.test(u), index: true,
      count: (c) => c.gymTaxonomy },
    // Thin template pages, noindexed since 2026-08-08 (apps/gym-tracker/FINDINGS.md).
    { category: 'gym-exercise', test: (u) => /^\/apps\/gym-tracker\/exercises\/[a-z0-9-]+\/$/.test(u), index: false },
    { category: 'utility', test: (u) => ['/404', '/apps/rising-shows/show-gone', '/apps/gym-tracker/offline/'].includes(u), index: false },
    { category: 'fragment', test: (u) => u.startsWith('/partials/'), index: false },
    { category: 'verification', test: (u) => /^\/google[0-9a-f]+$/.test(u), index: null },
  ];
}

// -- reading the built site ----------------------------------------------------

function walk(dir, base = dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, base, out); else out.push(relative(base, p).split('\\').join('/'));
  }
  return out;
}

/** The URL Netlify serves a published file at (Pretty URLs). */
export function urlOf(rel) {
  if (rel === 'index.html') return '/';
  if (rel.endsWith('/index.html')) return `/${rel.slice(0, -'index.html'.length)}`;
  if (rel.endsWith('.html')) return `/${rel.slice(0, -5)}`;
  return `/${rel}`;
}

const attr = (tag, name) => (tag.match(new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i')) || [])[1];
function metaRobots(html) {
  for (const t of html.match(/<meta\b[^>]*>/gi) || []) if (/name\s*=\s*"robots"/i.test(t)) return attr(t, 'content') || '';
  return '';
}
function canonicalOf(html) {
  for (const t of html.match(/<link\b[^>]*>/gi) || []) if (/rel\s*=\s*"canonical"/i.test(t)) return attr(t, 'href') || '';
  return '';
}
const noindex = (v) => /\b(noindex|none)\b/i.test(v || '');

/** Same-origin paths a page links to (<a href>) and loads (src / link href). */
function refsOf(html, pageUrl) {
  const links = [];
  const loads = [];
  const toPath = (ref) => {
    if (!ref || /^(mailto:|tel:|javascript:|data:|#)/i.test(ref)) return null;
    let u;
    try { u = new URL(ref, SITE + pageUrl); } catch { return null; }
    if (u.origin !== SITE && u.hostname !== 'www.shevato.com') return null;
    return u.pathname;
  };
  const body = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (s) => s.slice(0, s.indexOf('>') + 1));
  for (const t of body.match(/<a\b[^>]*>/gi) || []) { const p = toPath(attr(t, 'href')); if (p) links.push(p); }
  for (const t of body.match(/<(script|img|source|iframe)\b[^>]*>/gi) || []) { const p = toPath(attr(t, 'src')); if (p) loads.push(p); }
  for (const t of body.match(/<link\b[^>]*>/gi) || []) {
    if (/rel\s*=\s*"(stylesheet|preload|modulepreload|icon|manifest)"/i.test(t)) { const p = toPath(attr(t, 'href')); if (p) loads.push(p); }
  }
  return { links, loads };
}

const locsOf = (xml) => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
const lastmodsOf = (xml) => [...xml.matchAll(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/g)].map((m) => m[1]);

/** Counts the policy derives from source data, read where the build has it. */
export function contextFromRepo(root = ROOT) {
  const apps = JSON.parse(readFileSync(join(root, 'assets/apps-manifest.json'), 'utf8')).apps.map((a) => a.slug);
  let seriesCount = null;
  const data = join(root, 'apps/rising-shows/data.json');
  if (existsSync(data)) seriesCount = new Set(JSON.parse(readFileSync(data, 'utf8')).matches.map((m) => m.seriesId)).size;
  const db = JSON.parse(readFileSync(join(root, 'apps/gym-tracker/data/exercises-db.json'), 'utf8'));
  const exercises = Array.isArray(db) ? db : db.exercises;
  const gymTaxonomy = collectMuscleTaxonomy(exercises).size + new Set(exercises.map((e) => e.equipment).filter(Boolean)).size;
  return { apps, seriesCount, gymTaxonomy };
}

/**
 * Check a built site. Returns {errors, warnings, summary}. `today` is the UTC
 * day (YYYY-MM-DD) lastmod values may not exceed.
 */
export function checkDist(distDir, ctx, { netlifyToml, today = new Date().toISOString().slice(0, 10) } = {}) {
  const errors = [];
  const warnings = [];
  const files = walk(distDir);
  const fileSet = new Set(files);
  const rules = parseRedirects(netlifyToml);
  const headerBlocks = parseHeaders(netlifyToml);
  const fileExists = (p) => {
    const rel = p.replace(/^\//, '');
    if (rel === '' ) return fileSet.has('index.html');
    if (p.endsWith('/')) return fileSet.has(`${rel}index.html`);
    return fileSet.has(rel) || fileSet.has(`${rel}.html`) || fileSet.has(`${rel}/index.html`);
  };
  const routeOf = (url) => route(url, { rules, fileExists });

  for (const f of files) if (!isPublished(f)) errors.push(`published file outside the allow list: ${f}`);

  // Every HTML page the site serves at its own URL, with its category.
  const pages = new Map();
  const ctxFull = { ...ctx, letterBuckets: new Set(files.filter((f) => f.startsWith('apps/rising-shows/shows/letter/')).map((f) => f.split('/')[4])).size };
  const POLICY = policy(ctxFull);
  for (const f of files.filter((x) => x.endsWith('.html'))) {
    const url = urlOf(f);
    const r = routeOf(url);
    if (r.status !== 200 || r.path !== url) continue; // a shell redirected away (/, /home.html ...)
    const html = readFileSync(join(distDir, f), 'utf8');
    const cat = POLICY.find((p) => p.test(url));
    if (!cat) { errors.push(`served page fits no category in the indexing policy: ${url} (${f})`); continue; }
    const header = headersFor(url, headerBlocks)['X-Robots-Tag'] || '';
    pages.set(url, { url, file: f, html, cat, robots: metaRobots(html), header, canonical: canonicalOf(html) });
  }

  const indexable = new Set();
  for (const p of pages.values()) {
    const blocked = noindex(p.robots) || noindex(p.header);
    if (p.cat.index === true) {
      if (blocked) errors.push(`${p.url} (${p.cat.category}) must be indexable but says noindex (meta "${p.robots}", header "${p.header}")`);
      else indexable.add(p.url);
      if (p.canonical !== SITE + p.url) errors.push(`${p.url} canonical is "${p.canonical}", expected "${SITE}${p.url}"`);
      const m = p.html.match(/Last updated\s*([0-9]{4}-[0-9]{2}-[0-9]{2})/i);
      if (m && m[1] === today) errors.push(`${p.url} prints the build date as "Last updated ${m[1]}"`);
    } else if (p.cat.index === false && !blocked) {
      errors.push(`${p.url} (${p.cat.category}) must not be indexable but has no noindex (meta or X-Robots-Tag)`);
    }
  }

  // Counts per category, from the policy.
  const byCat = new Map();
  for (const p of pages.values()) byCat.set(p.cat.category, (byCat.get(p.cat.category) || 0) + 1);
  for (const c of POLICY) {
    const n = byCat.get(c.category) || 0;
    const exact = c.count ? c.count(ctxFull) : null;
    const max = c.max ? c.max(ctxFull) : null;
    if (exact != null && n !== exact) errors.push(`${c.category}: ${n} pages, the policy expects exactly ${exact}`);
    if (max != null && n > max) errors.push(`${c.category}: ${n} pages, the policy allows at most ${max}`);
    if ((c.count || c.max) && exact == null && max == null) warnings.push(`${c.category}: count not checked (source data absent)`);
  }

  // Sitemaps: the index's children list exactly the indexable pages.
  const readXml = (p) => readFileSync(join(distDir, p.replace(/^\//, '')), 'utf8');
  const index = fileSet.has('sitemap.xml') ? readXml('/sitemap.xml') : '';
  if (!index) errors.push('dist/sitemap.xml is missing');
  const inSitemap = new Set();
  for (const child of locsOf(index)) {
    const path = new URL(child).pathname;
    if (path === LEGACY_SITEMAP) { errors.push('sitemap.xml names the legacy migration sitemap; it is hand-submitted only'); continue; }
    if (!fileSet.has(path.slice(1))) { errors.push(`sitemap.xml names ${child}, which is not published`); continue; }
    const xml = readXml(path);
    for (const d of lastmodsOf(xml)) if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || d > today) errors.push(`${path}: lastmod "${d}" is not a past YYYY-MM-DD`);
    for (const loc of locsOf(xml)) {
      const u = new URL(loc);
      if (u.origin !== SITE) { errors.push(`${path} lists ${loc}, not on ${SITE}`); continue; }
      if (inSitemap.has(u.pathname)) errors.push(`${path}: ${u.pathname} listed twice`);
      inSitemap.add(u.pathname);
      if (!indexable.has(u.pathname)) errors.push(`${path} lists ${u.pathname}, which is not an indexable page (${routeOf(u.pathname).status})`);
    }
  }
  for (const u of indexable) if (!inSitemap.has(u)) errors.push(`indexable page ${u} is in no sitemap`);

  // The legacy sitemap: old URLs, each a 301 to a built show page of the same series.
  if (fileSet.has(LEGACY_SITEMAP.slice(1))) {
    const xml = readXml(LEGACY_SITEMAP);
    for (const d of lastmodsOf(xml)) if (d !== LEGACY_LASTMOD) errors.push(`legacy sitemap lastmod "${d}", expected ${LEGACY_LASTMOD} (the rebrand's 301)`);
    for (const loc of locsOf(xml)) {
      const r = routeOf(loc);
      const id = (s) => (s.match(/-(tt\d+)\/$/) || [])[1];
      if (r.status !== 200 || !indexable.has(r.path) || id(r.path) !== id(new URL(loc).pathname) || r.hops.length === 0 || r.hops.length > 3) {
        errors.push(`legacy sitemap ${loc} ends ${r.status} at ${r.path} after ${r.hops.length} redirects`);
      }
    }
  }

  // robots.txt: never blocks an indexable page or anything one loads.
  const robotsTxt = fileSet.has('robots.txt') ? readFileSync(join(distDir, 'robots.txt'), 'utf8') : '';
  if (!robotsTxt) errors.push('dist/robots.txt is missing');
  const sitemapLines = robotsTxt.split(/\r?\n/).filter((l) => /^\s*sitemap\s*:/i.test(l)).map((l) => l.split(/:(.+)/)[1].trim());
  if (sitemapLines.length !== 1 || sitemapLines[0] !== `${SITE}/sitemap.xml`) errors.push(`robots.txt Sitemap lines are ${JSON.stringify(sitemapLines)}, expected exactly ${SITE}/sitemap.xml`);
  const robotRules = parseRobots(robotsTxt, '*');
  const loads = new Set();
  const graph = new Map();
  for (const p of pages.values()) {
    const { links, loads: l } = refsOf(p.html, p.url);
    graph.set(p.url, links);
    if (indexable.has(p.url)) for (const x of l) loads.add(x);
  }
  for (const u of indexable) if (isDisallowed(u, robotRules)) errors.push(`robots.txt disallows indexable page ${u}`);
  for (const x of loads) if (isDisallowed(x, robotRules)) errors.push(`robots.txt disallows ${x}, which an indexable page loads`);

  // Reachability from /home over crawlable links, following redirects.
  const depth = new Map([['/home', 0]]);
  const queue = ['/home'];
  while (queue.length) {
    const u = queue.shift();
    for (const href of graph.get(u) || []) {
      const r = routeOf(href);
      if (r.status !== 200 || depth.has(r.path) || !pages.has(r.path)) continue;
      depth.set(r.path, depth.get(u) + 1);
      queue.push(r.path);
    }
  }
  const unreached = [...indexable].filter((u) => !depth.has(u) && !ORPHANS_ALLOWED.has(u));
  for (const u of unreached) errors.push(`indexable page ${u} is not reachable from /home by crawlable links`);

  // Redirect rules with a fixed target must land on a page. A show target is
  // data-dependent (a renamed show can leave the curated set), so it warns.
  for (const r of rules) {
    if (r.status !== 301 || /[:*]/.test(r.to)) continue;
    const end = routeOf(r.to);
    if (end.status === 200) continue;
    const msg = `redirect ${r.from} -> ${r.to} ends ${end.status} at ${end.path}`;
    if (/^\/apps\/rising-shows\/shows\/[a-z0-9-]+-tt\d+\/$/.test(r.to)) warnings.push(msg); else errors.push(msg);
  }

  const summary = POLICY.map((c) => {
    const urls = [...pages.values()].filter((p) => p.cat === c).map((p) => p.url);
    const ds = urls.map((u) => depth.get(u)).filter((d) => d != null);
    return {
      category: c.category, pages: urls.length, indexable: urls.filter((u) => indexable.has(u)).length,
      inSitemap: urls.filter((u) => inSitemap.has(u)).length,
      reachable: ds.length, maxDepth: ds.length ? Math.max(...ds) : null,
    };
  });
  return { errors, warnings, summary };
}

// -- the deployed site ---------------------------------------------------------

/**
 * Check a deployed origin: status, redirects, headers and directives as Netlify
 * actually serves them, for one page of every category plus known redirects.
 * `fetchImpl` is injectable for tests.
 */
// A dropped connection, a timeout or a 5xx is asked again after each of these
// waits before it counts: the weekly seo-live job was red on one blip of
// about 40 requests, which said nothing about the indexing policy.
export const LIVE_RETRY_DELAYS_MS = [5000, 15000, 30000];
export const LIVE_TIMEOUT_MS = 30000;

export async function checkLive(origin, { fetchImpl = fetch, sample = {}, retryDelaysMs = LIVE_RETRY_DELAYS_MS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const errors = [];
  const once = async (path, opts) => {
    const res = await fetchImpl(new URL(path, origin), { redirect: 'manual', signal: AbortSignal.timeout(LIVE_TIMEOUT_MS), ...opts });
    return { status: res.status, location: res.headers.get('location'), xrobots: res.headers.get('x-robots-tag') || '', body: opts.method === 'HEAD' ? '' : await res.text() };
  };
  const get = async (path, opts = {}) => {
    for (const delay of [...retryDelaysMs, null]) {
      let out;
      try { out = await once(path, opts); } catch (err) { if (delay === null) throw err; }
      if (out && (out.status < 500 || delay === null)) return out;
      await sleep(delay);
    }
  };
  const robots = await get('/robots.txt');
  if (robots.status !== 200 || !/Sitemap:\s*https:\/\/shevato\.com\/sitemap\.xml/i.test(robots.body)) errors.push(`/robots.txt: ${robots.status}, or no Sitemap line`);
  const index = await get('/sitemap.xml');
  if (index.status !== 200) errors.push(`/sitemap.xml: ${index.status}`);
  const children = locsOf(index.body);
  if (children.some((c) => c.includes('sitemap-legacy'))) errors.push('sitemap.xml names the legacy sitemap');
  const locs = [];
  for (const c of children) { const x = await get(new URL(c).pathname); if (x.status !== 200) errors.push(`${c}: ${x.status}`); locs.push(...locsOf(x.body)); }
  const pick = (re, n) => locs.filter((l) => re.test(new URL(l).pathname)).slice(0, n);
  const indexables = [
    ...CORE.map((p) => SITE + p),
    ...pick(/^\/apps\/[a-z0-9-]+\/$/, 20),
    ...pick(/\/shows\/shape\//, 2), ...pick(/\/shows\/letter\//, 2), ...pick(/-tt\d+\/$/, 3),
    ...pick(/\/exercises\/(muscle|equipment)\//, 2),
  ];
  for (const loc of indexables) {
    const path = new URL(loc).pathname;
    const x = await get(path);
    const robotsMeta = metaRobots(x.body);
    if (x.status !== 200) errors.push(`${path}: ${x.status}${x.location ? ` -> ${x.location}` : ''}`);
    else {
      if (noindex(x.xrobots) || noindex(robotsMeta)) errors.push(`${path}: noindex (header "${x.xrobots}", meta "${robotsMeta}")`);
      if (canonicalOf(x.body) !== SITE + path) errors.push(`${path}: canonical "${canonicalOf(x.body)}"`);
    }
  }
  const expect = async (path, check, what) => { const x = await get(path); if (!check(x)) errors.push(`${path}: expected ${what}, got ${x.status} ${x.location || ''} ${x.xrobots}`.trim()); };
  await expect('/partials/header.html', (x) => x.status === 200 && noindex(x.xrobots), '200 with X-Robots-Tag noindex');
  await expect('/home.html', (x) => x.status === 301 && x.location && new URL(x.location, origin).pathname === '/home', '301 to /home');
  await expect('/', (x) => x.status === 301 && x.location && new URL(x.location, origin).pathname === '/home', '301 to /home');
  await expect('/apps/rising-seasons/', (x) => x.status === 301 && x.location && new URL(x.location, origin).pathname === '/apps/rising-shows/', '301 to /apps/rising-shows/');
  await expect('/this-page-does-not-exist-seo-gate', (x) => x.status === 404, '404');
  if (sample.goneShow) await expect(sample.goneShow, (x) => x.status === 410, '410');
  if (sample.exercise) await expect(sample.exercise, (x) => x.status === 200 && noindex(metaRobots(x.body)), '200 with meta noindex');
  const legacy = await get(LEGACY_SITEMAP);
  if (legacy.status === 200) {
    for (const loc of locsOf(legacy.body).slice(0, 3)) {
      const x = await get(new URL(loc).pathname);
      if (x.status !== 301) errors.push(`legacy ${loc}: ${x.status}, expected 301`);
    }
  }
  return { errors, checked: indexables.length };
}

// -- CLI ------------------------------------------------------------------------

async function cli() {
  const args = process.argv.slice(2);
  const live = args.indexOf('--live');
  if (live !== -1) {
    const origin = args[live + 1];
    if (!/^https?:\/\//.test(origin || '')) { console.error('usage: seo-gate.mjs --live <origin>'); process.exit(2); }
    const { errors, checked } = await checkLive(origin, {
      sample: { goneShow: '/apps/rising-shows/shows/seo-gate-probe-tt0000001/', exercise: '/apps/gym-tracker/exercises/barbell-squat/' },
    });
    for (const e of errors) console.error(`  ERROR ${e}`);
    console.log(`[seo-gate] live ${origin}: ${checked} indexable pages and the redirect/header probes, ${errors.length} errors`);
    process.exit(errors.length ? 1 : 0);
  }
  const dist = join(ROOT, PUBLISH_DIR);
  if (!existsSync(dist) || !statSync(dist).isDirectory()) { console.error(`[seo-gate] ${dist} not found: run npm run build:site`); process.exit(2); }
  const t0 = Date.now();
  const { errors, warnings, summary } = checkDist(dist, contextFromRepo(), { netlifyToml: readFileSync(join(ROOT, 'netlify.toml'), 'utf8') });
  console.log('[seo-gate] category       pages indexable sitemap reachable maxDepth');
  for (const s of summary) console.log(`[seo-gate] ${s.category.padEnd(14)} ${String(s.pages).padStart(5)} ${String(s.indexable).padStart(9)} ${String(s.inSitemap).padStart(7)} ${String(s.reachable).padStart(9)} ${String(s.maxDepth ?? '-').padStart(8)}`);
  for (const w of warnings) console.warn(`[seo-gate] WARNING ${w}`);
  for (const e of errors.slice(0, 200)) console.error(`[seo-gate] ERROR ${e}`);
  if (errors.length > 200) console.error(`[seo-gate] ... and ${errors.length - 200} more`);
  console.log(`[seo-gate] ${errors.length} errors, ${warnings.length} warnings in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  process.exit(errors.length ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  cli().catch((err) => { console.error(`[seo-gate] ${err && err.stack ? err.stack : err}`); process.exit(1); });
}
