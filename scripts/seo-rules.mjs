// How Google and Netlify treat a URL, written once for every check that needs
// it: tests/static/robots-references.test.mjs, the legacy-sitemap routing test
// and scripts/seo-gate.mjs. Dependency-free, so it runs in the Netlify build.

// -- robots.txt (moved from robots-references.test.mjs) -----------------------

/**
 * The Allow/Disallow rules of one user-agent group.
 *
 * Grouping follows the spec: consecutive `User-agent` lines share the rules
 * that follow them, and a group ends at the next User-agent line after at
 * least one rule. Blank lines and `#` comments are ignored. Only the agents
 * asked for are returned, so a `Sitemap:` line outside any group is skipped.
 */
export function parseRobots(text, agent = '*') {
  const rules = [];
  let agents = [];
  let collecting = false;
  let seenRule = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();

    if (field === 'user-agent') {
      if (seenRule) { agents = []; seenRule = false; }
      agents.push(value.toLowerCase());
      collecting = agents.includes(agent.toLowerCase());
      continue;
    }
    if (field !== 'allow' && field !== 'disallow') continue;
    seenRule = true;
    if (collecting && value) rules.push({ type: field, pattern: value });
  }
  return rules;
}

/**
 * True when `path` is blocked for a group, by Google's documented matching:
 * `*` matches any run of characters, a trailing `$` anchors the end, the
 * LONGEST matching pattern wins, and Allow beats Disallow on an exact tie.
 * An empty Disallow value means "nothing is disallowed" and never matches.
 */
export function isDisallowed(path, rules) {
  let best = null;
  for (const rule of rules) {
    if (!patternMatches(rule.pattern, path)) continue;
    const weight = rule.pattern.replace(/\*/g, '').length;
    if (best === null || weight > best.weight ||
        (weight === best.weight && rule.type === 'allow')) {
      best = { weight, type: rule.type };
    }
  }
  return best !== null && best.type === 'disallow';
}

function patternMatches(pattern, path) {
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const source = body.split('*').map(escapeRegExp).join('[\\s\\S]*');
  return new RegExp('^' + source + (anchored ? '$' : '')).test(path);
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// -- netlify.toml --------------------------------------------------------------

const tables = (toml, name) => toml.split(/^(?=\[)/m).filter((s) => s.startsWith(`[[${name}]]`));
const field = (section, key) => {
  const m = section.match(new RegExp(`^\\s*${key}\\s*=\\s*("([^"]*)"|\\S+)`, 'm'));
  return m ? (m[2] ?? m[1]) : undefined;
};

/** The [[redirects]] rules in file order: {from, to, status, force}. */
export function parseRedirects(toml) {
  return tables(toml, 'redirects').map((s) => ({
    from: field(s, 'from'),
    to: field(s, 'to'),
    status: Number(field(s, 'status') ?? 301),
    force: field(s, 'force') === 'true',
  }));
}

/** The [[headers]] blocks: {for, values}. */
export function parseHeaders(toml) {
  return tables(toml, 'headers').map((s) => {
    const values = {};
    const body = s.split(/^\s*\[headers\.values\]\s*$/m)[1] || '';
    for (const m of body.matchAll(/^\s*([A-Za-z0-9-]+)\s*=\s*"((?:[^"\\]|\\.)*)"/gm)) values[m[1]] = m[2];
    return { for: field(s, 'for'), values };
  });
}

/**
 * Match a Netlify `from`/`for` pattern against a path. `:name` takes one
 * segment and `*` the rest. Netlify matches "regardless of whether or not
 * they contain a trailing slash" (docs.netlify.com, Redirect options), so
 * both forms are tried. Returns the captured params, or null.
 */
export function matchPattern(pattern, path) {
  const names = [];
  const re = new RegExp('^' + pattern.replace(/\/$/, '').replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/:([A-Za-z_]+)/g, (_, n) => { names.push(n); return '([^/]+)'; })
    .replace(/\*/g, () => { names.push('splat'); return '(.*)'; }) + '/?$');
  const m = path.match(re);
  return m ? Object.fromEntries(names.map((n, i) => [n, m[i + 1]])) : null;
}

/** Every header value Netlify would send for a path (later blocks win). */
export function headersFor(path, headerBlocks) {
  const out = {};
  for (const h of headerBlocks) if (h.for && matchPattern(h.for, path)) Object.assign(out, h.values);
  return out;
}

/**
 * Where a request ends, by Netlify's documented routing: rules in file order,
 * the first match wins, an UNFORCED rule is skipped when a file exists at the
 * path (shadowing), and www.shevato.com 301s to the apex (the domain alias).
 * `fileExists(path)` answers for the site being routed.
 * Returns {status, path, hops}.
 */
export function route(url, { rules, fileExists }) {
  const hops = [];
  let u = new URL(url, 'https://shevato.com');
  for (let i = 0; i < 10; i++) {
    if (u.hostname === 'www.shevato.com') { u = new URL(u.pathname, 'https://shevato.com'); hops.push(301); continue; }
    const exists = fileExists(u.pathname);
    const rule = rules.find((r) => matchPattern(r.from, u.pathname) && (r.force || !exists));
    if (!rule) return { status: exists ? 200 : 404, path: u.pathname, hops };
    if (rule.status !== 301 && rule.status !== 302) return { status: rule.status, path: u.pathname, hops };
    const params = matchPattern(rule.from, u.pathname);
    u = new URL(rule.to.replace(/:([A-Za-z_]+)/g, (_, n) => params[n] ?? ''), 'https://shevato.com');
    hops.push(rule.status);
  }
  throw new Error(`redirect loop from ${url}`);
}
