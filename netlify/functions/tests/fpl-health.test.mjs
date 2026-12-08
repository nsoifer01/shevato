// The FPL Planner health probe on Netlify's scheduler
// (netlify/functions/fpl-health.mjs, lib/fpl-health-run.mjs) and its status
// endpoint (fpl-health-status.mjs). Hermetic: a committed real payload
// stands in for production behind a fake proxy, the store is in memory, and
// GitHub's API is a recorder. The incident issue itself is the workflow's
// (apps/fpl-planner/tests/health-monitor.test.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  runScheduledProbe, statusOf, slotOf, slotFor, githubDispatchAlert, openStrongStore, HEALTH_STORE, STALE_AFTER_HOURS, UNFINISHED_AFTER_MS,
  healthEntryId, DEFAULT_HEALTH_ENTRY, refusalCheck, REFUSAL_ALERT_MINUTES, SLOW_RUN_MS, updateWindowFor,
} from '../lib/fpl-health-run.mjs';
import { DEADLINE_KEY, REFUSAL_KEY, serveFpl } from '../lib/fpl-cache.mjs';
import { ARCHIVE_STORE } from '../lib/fpl-archive-stage.mjs';
import { assess, readStatus, reconcile } from '../../../apps/fpl-planner/scripts/health-monitor.mjs';
import { handleStatus } from '../fpl-health-status.mjs';
import { config } from '../fpl-health.mjs';
import { deadlinePayload } from '../../../apps/fpl-planner/tests/helpers/xp-calibration-fixture.mjs';
import * as GW7 from '../../../apps/fpl-planner/tests/helpers/gw7-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, '..', '..', '..', 'apps', 'fpl-planner');
// The real 2026/27 gameweek 4 deadline payload (tests/fixtures/xp-calibration-2026),
// a healthy production state. The synthetic demo sample is NOT one: it carries
// last season's totals beside twelve finished gameweeks, which the probe
// rightly calls an in-season payload read as last season.
const SAMPLE = deadlinePayload(4);
const NOW = SAMPLE.fetchedAt;
// A real manager at that deadline (identity removed), and the season's chip
// catalogue the capture lacks: what the run reads through the proxy for
// FPL_HEALTH_ENTRY.
const REAL_ENTRY = JSON.parse(readFileSync(join(APP, 'tests', 'fixtures', 'real-entry-gw4.json'), 'utf8'));
SAMPLE.bootstrap.chips = REAL_ENTRY.chips;
const ENTRY_ID = String(REAL_ENTRY.entry.id);
// Every run in this file reads that manager, as production reads the owner's.
process.env.FPL_HEALTH_ENTRY = ENTRY_ID;
const entryBodies = (over = {}) => ({
  [`entry/${ENTRY_ID}`]: REAL_ENTRY.entry,
  [`entry/${ENTRY_ID}/history`]: REAL_ENTRY.history,
  [`entry/${ENTRY_ID}/transfers`]: REAL_ENTRY.transfers,
  [`entry/${ENTRY_ID}/event/3/picks`]: REAL_ENTRY.picks,
  ...over,
});

function memoryStore() {
  const map = new Map();
  const etags = new Map();
  let n = 0;
  return {
    map,
    async get(k) { return map.has(k) ? structuredClone(map.get(k)) : null; },
    async getWithMetadata(k) { return map.has(k) ? { data: structuredClone(map.get(k)), etag: etags.get(k) } : null; },
    async setJSON(k, v, opts = {}) {
      if (opts.onlyIfNew && map.has(k)) return { modified: false };
      if (opts.onlyIfMatch && etags.get(k) !== opts.onlyIfMatch) return { modified: false };
      map.set(k, structuredClone(v));
      etags.set(k, `e${++n}`);
      return { modified: true };
    },
  };
}

const healthyHeaders = { 'cache-control': 'no-store', 'x-fpl-stale': 'false', 'x-fpl-age-seconds': '30', 'content-type': 'application/json' };

// A fake production: the proxy serves the sample, the static site serves the
// shipped baseline, FPL itself answers `fplStatus`.
// `bootstrapHeaders` overrides the proxy's headers on bootstrap-static (a
// stale copy); `fplFetch` replaces FPL itself.
function production({ proxyStatus = 200, bootstrap = SAMPLE.bootstrap, fplStatus = 200, bootstrapHeaders = null, fplFetch = null, entries = entryBodies() } = {}) {
  const calls = [];
  const reads = {};
  const fetchImpl = async (url, init = {}) => {
    calls.push(url);
    if (url.includes('/.netlify/functions/fpl?path=')) {
      if (proxyStatus !== 200) return new Response('{}', { status: proxyStatus });
      const path = decodeURIComponent(url.split('path=')[1]);
      // A function answers each read of its path in turn: (n) => Response,
      // n counting from 0, for a proxy whose answer changes between reads.
      const n = (reads[path] = (reads[path] ?? -1) + 1);
      if (typeof entries[path] === 'function') return entries[path](n);
      if (path.startsWith('entry/')) {
        const body = entries[path];
        if (body === undefined) return new Response('{"error":"not_found"}', { status: 404 });
        if (body instanceof Response) return body;
        return new Response(JSON.stringify(body), { status: 200, headers: healthyHeaders });
      }
      const body = path === 'bootstrap-static' ? bootstrap : SAMPLE.fixtures;
      const headers = path === 'bootstrap-static' && bootstrapHeaders ? { ...healthyHeaders, ...bootstrapHeaders } : healthyHeaders;
      return new Response(JSON.stringify(body), { status: 200, headers });
    }
    if (url.endsWith('/apps/fpl-planner/data/opening-baseline.json')) {
      return new Response(readFileSync(join(APP, 'data', 'opening-baseline.json'), 'utf8'), { status: 200 });
    }
    if (url.startsWith('https://fantasy.premierleague.com/')) return fplFetch ? fplFetch(url, init) : new Response('{}', { status: fplStatus });
    throw new Error(`unexpected fetch ${url}`);
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

const req = (qs = '', method = 'GET') => new Request(`https://shevato.com/.netlify/functions/fpl-health-status${qs}`, { method });

test('a healthy run stores its result, its history and the reading change detection compares against', async () => {
  const store = memoryStore();
  const r = await runScheduledProbe({ store, fetchImpl: production(), now: () => NOW });
  assert.equal(r.ok, true, JSON.stringify(r.failed));
  assert.ok(r.checks.length >= 15, `${r.checks.length} checks`);
  assert.ok(r.checks.some((c) => /the proxy serves bootstrap-static fresh/.test(c.name)), 'the proxy promises are checked');
  assert.deepEqual(store.map.get('latest').ok, true);
  assert.equal(store.map.get('history').length, 1);
  assert.ok(store.map.get('last-reading').best11 > 0);
  const res = await handleStatus(req(), store, Date.parse(NOW) + 3600e3);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).ok, true);
});

test('a second invocation in the same six-hour slot does nothing and asks nobody for anything', async () => {
  const store = memoryStore();
  await runScheduledProbe({ store, fetchImpl: production(), now: () => NOW });
  const again = production();
  const r = await runScheduledProbe({ store, fetchImpl: again, now: () => new Date(Date.parse(NOW) + 60e3).toISOString() });
  assert.match(r.skipped, /already probed/);
  assert.deepEqual(again.calls, []);
  assert.equal(slotOf('2026-10-10T12:41:00Z'), '2026-10-10T12');
  assert.equal(slotOf('2026-10-10T17:59:00Z'), '2026-10-10T12');
  assert.equal(slotOf('2026-10-10T18:00:00Z'), '2026-10-10T18');
});

test('a proxy outage is a failure that says which side broke, and the status endpoint turns red', async () => {
  const store = memoryStore();
  const r = await runScheduledProbe({ store, fetchImpl: production({ proxyStatus: 503, fplStatus: 200 }), now: () => NOW });
  assert.equal(r.ok, false);
  assert.match(r.failed[0].saw, /proxy HTTP 503; FPL itself answered 200/);
  const res = await handleStatus(req(), store, Date.parse(NOW));
  assert.equal(res.status, 503);
  assert.equal(store.map.has('last-reading'), false, 'a failed run is never the baseline for the next');
});

test('a malformed payload fails as itself, not as an exception three functions deep', async () => {
  const store = memoryStore();
  const r = await runScheduledProbe({ store, fetchImpl: production({ bootstrap: { error: 'The game is being updated.' } }), now: () => NOW });
  assert.equal(r.ok, false);
  assert.equal(r.failed[0].name, 'the payloads have the shape the app reads');
});

test('a scheduler that stops is a failure: the status endpoint goes red once the last run is stale', () => {
  const latest = { at: NOW, ok: true, failed: [] };
  assert.equal(statusOf(latest, Date.parse(NOW) + (STALE_AFTER_HOURS - 0.5) * 3600e3).status, 200);
  const stale = statusOf(latest, Date.parse(NOW) + (STALE_AFTER_HOURS + 0.5) * 3600e3);
  assert.equal(stale.status, 503);
  assert.match(stale.body.reason, /missed a slot/);
  assert.equal(statusOf(null).status, 503);
});

// A GitHub that records each call and answers `status` for the dispatch.
function github({ dispatchStatus = 204, checkStatus = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ method: init.method || 'GET', path: url.replace('https://api.github.com/repos/o/r/actions/workflows/fpl-health.yml', ''), body: init.body ? JSON.parse(init.body) : null, auth: init.headers.Authorization });
    if (url.endsWith('/dispatches')) return new Response(null, { status: dispatchStatus });
    return new Response('{}', { status: checkStatus });
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

test('with a token, a failure starts the incident workflow at once; a healthy steady state only checks the token', async () => {
  const gh = github();
  const alert = githubDispatchAlert({ token: 't', repo: 'o/r', fetchImpl: gh });
  const green = { at: NOW, slot: 's1', ok: true, failed: [] };
  const red = { ...green, ok: false, failed: [{ name: 'x', saw: 'a', expected: 'b' }] };

  assert.deepEqual(await alert({ latest: red, before: green }), { ok: true, dispatched: 'failure' });
  assert.deepEqual(gh.calls[0], { method: 'POST', path: '/dispatches', body: { ref: 'master', inputs: { mode: 'monitor', expect_at: NOW } }, auth: 'Bearer t' });

  // Recovery: the run before failed, so the workflow is started to close the issue.
  assert.deepEqual(await alert({ latest: green, before: red }), { ok: true, dispatched: 'recovery-check' });
  // And after a gap (the issue the backstop opened for staleness), and after an alert that failed.
  const old = { ...green, at: new Date(Date.parse(NOW) - (STALE_AFTER_HOURS + 1) * 3600e3).toISOString() };
  assert.equal((await alert({ latest: green, before: old })).dispatched, 'recovery-check');
  assert.equal((await alert({ latest: green, before: { ...green, alert: { ok: false, error: 'HTTP 401' } } })).dispatched, 'recovery-check');
  assert.equal((await alert({ latest: green, before: null })).dispatched, 'recovery-check');

  // Healthy after healthy: no workflow run, one read that proves the token still works.
  const n = gh.calls.length;
  assert.deepEqual(await alert({ latest: green, before: green }), { ok: true, dispatched: null });
  assert.deepEqual(gh.calls.slice(n).map((c) => `${c.method} ${c.path}`), ['GET ']);

  assert.equal(githubDispatchAlert({ token: '' }), null, 'inert without a token');
});

test('an expired token is recorded on the run, where the backstop reads it, and never fails the probe', async () => {
  const store = memoryStore();
  const r = await runScheduledProbe({
    store, fetchImpl: production(), now: () => NOW,
    alert: githubDispatchAlert({ token: 't', repo: 'o/r', fetchImpl: github({ checkStatus: 401, dispatchStatus: 401 }) }),
  });
  assert.equal(r.ok, true, 'the probe result is the probe\'s');
  assert.deepEqual(store.map.get('latest').alert, { ok: false, error: 'workflow dispatch: HTTP 401' });
  assert.equal(store.map.get('latest').ok, true);
});

test('a run killed before it stored anything turns the status red within minutes, and the next run reports it', async () => {
  const store = memoryStore();
  await runScheduledProbe({ store, fetchImpl: production(), now: () => NOW });
  // The next slot's run claims its slot and dies (Netlify's 30-second limit).
  const nextSlotAt = new Date(Date.parse(NOW) + 6 * 3600e3).toISOString();
  const killed = { ...store, setJSON: async (k, v, o) => { if (k !== 'slot') throw new Error('killed'); return store.setJSON(k, v, o); } };
  await assert.rejects(runScheduledProbe({ store: killed, fetchImpl: production(), now: () => nextSlotAt }));
  const claim = store.map.get('slot');
  assert.equal(claim.slot, slotOf(nextSlotAt));

  assert.equal(statusOf(store.map.get('latest'), Date.parse(nextSlotAt) + 60e3, claim).status, 200, 'a run still inside its time is not dead');
  const dead = statusOf(store.map.get('latest'), Date.parse(nextSlotAt) + UNFINISHED_AFTER_MS + 1, claim);
  assert.equal(dead.status, 503);
  assert.match(dead.body.reason, /never recorded a result/);
  const res = await handleStatus(req(), store, Date.parse(nextSlotAt) + UNFINISHED_AFTER_MS + 1);
  assert.equal(res.status, 503);

  // The run after that one fails on it, so the incident is raised even if nobody reads the status.
  const third = await runScheduledProbe({ store, fetchImpl: production(), now: () => new Date(Date.parse(nextSlotAt) + 6 * 3600e3).toISOString() });
  assert.equal(third.ok, false);
  // (Twelve hours on, the fixture's own deadline has passed too, which the probe rightly reports.)
  const lost = third.failed.find((f) => f.name === 'the previous scheduled run recorded its result');
  assert.ok(lost, JSON.stringify(third.failed));
  assert.match(lost.saw, new RegExp(`slot ${slotOf(nextSlotAt)}`));
});

test('a run whose alert fails still stores its result', async () => {
  const store = memoryStore();
  const r = await runScheduledProbe({
    store, fetchImpl: production({ proxyStatus: 500 }), now: () => NOW,
    alert: async () => { throw new Error('GitHub down'); },
  });
  assert.equal(r.ok, false);
  assert.equal(store.map.get('latest').ok, false);
  assert.deepEqual(store.map.get('latest').alert, { ok: false, error: 'GitHub down' });
});

test('it is invoked hourly on Netlify\'s scheduler (probing every six hours, hourly only while red), and the status endpoint is read-only', async () => {
  assert.equal(config.schedule, '41 * * * *');
  assert.equal((await handleStatus(req('', 'POST'), memoryStore())).status, 405);
});

// The deadline archive's own scheduled function alerts nobody when it fails,
// and a deadline it misses is lost for good, so the probe (which alerts) also
// checks that the staged captures due by now exist. The fixture clock is an
// hour before the GW4 deadline, so a pre capture for GW4 is due.
test('a missing pre-deadline capture in the staged archive fails the run; a present one passes', async () => {
  const empty = memoryStore();
  const missed = await runScheduledProbe({ store: memoryStore(), fetchImpl: production(), now: () => NOW, archiveStore: empty });
  assert.equal(missed.ok, false);
  const f = missed.failed.find((x) => x.name === 'the deadline archive holds the captures due by now');
  assert.ok(f, JSON.stringify(missed.failed));
  assert.match(f.saw, /no pre-deadline capture for GW4, 1\.0h before its deadline/);

  const staged = memoryStore();
  await staged.setJSON('2026-27/manifest.json', { entries: [{ phase: 'pre', gw: 4, endpoint: 'bootstrap', capturedAt: '2026-09-12T09:07:00Z' }] });
  const kept = await runScheduledProbe({ store: memoryStore(), fetchImpl: production(), now: () => NOW, archiveStore: staged });
  assert.equal(kept.ok, true, JSON.stringify(kept.failed));
  assert.ok(kept.checks.some((c) => c.name === 'the deadline archive holds the captures due by now' && c.ok));
});

test('an unreadable staged archive fails the archive check rather than passing it', async () => {
  const broken = { async getWithMetadata() { throw new Error('blobs unavailable'); } };
  const r = await runScheduledProbe({ store: memoryStore(), fetchImpl: production(), now: () => NOW, archiveStore: broken });
  const f = r.failed.find((x) => x.name === 'the deadline archive holds the captures due by now');
  assert.ok(f && /could not read the staged archive: blobs unavailable/.test(f.saw), JSON.stringify(r.failed));
});

test('a corrupt staged manifest fails the archive check rather than reading as healthy', async () => {
  const corrupt = { async getWithMetadata() { return { data: { archive: 'x' }, etag: 'e1' }; } };
  const r = await runScheduledProbe({ store: memoryStore(), fetchImpl: production(), now: () => NOW, archiveStore: corrupt });
  const f = r.failed.find((x) => x.name === 'the deadline archive holds the captures due by now');
  assert.ok(f && /the staged manifest is malformed: it has no entries list/.test(f.saw), JSON.stringify(r.failed));
});

// Netlify Blobs as it behaves (its README: edge reads drift up to 60 seconds).
// A strong store reads what was last written; the default (eventual) store
// reads what had propagated when `propagate()` was last called.
function laggingBlobs() {
  const primary = memoryStore();
  let seen = new Map();
  const opened = [];
  const eventual = {
    async get(k) { return seen.has(k) ? structuredClone(seen.get(k)) : null; },
    async getWithMetadata(k) { return seen.has(k) ? { data: structuredClone(seen.get(k)), etag: 'stale' } : null; },
    setJSON: (...a) => primary.setJSON(...a),
  };
  const getStore = (opts) => {
    opened.push(opts);
    return opts && typeof opts === 'object' && opts.consistency === 'strong' ? primary : eventual;
  };
  return { getStore, opened, propagate() { seen = new Map(primary.map); } };
}

// Earlier slots: the fixture's clock is an hour before the GW4 deadline, so a
// run after NOW would rightly fail "the next deadline is in the future".
const slotsBefore = (n) => new Date(Date.parse(NOW) - n * 6 * 3600e3).toISOString();
const staleBootstrap = { 'x-fpl-stale': 'true', 'x-fpl-age-seconds': '21603' };

test('14 October, reproduced: an eventually consistent read serves the old failure after the recovery is stored; the strong store does not', async () => {
  const blobs = laggingBlobs();
  const writer = openStrongStore(blobs.getStore, HEALTH_STORE);
  // 06:41: the proxy serves a six-hour-old stale bootstrap; the run fails.
  const failedAt = slotsBefore(1);
  const failed = await runScheduledProbe({ store: writer, fetchImpl: production({ bootstrapHeaders: staleBootstrap }), now: () => failedAt });
  assert.equal(failed.ok, false);
  blobs.propagate();
  // 12:41: healthy, stored, and the recovery check reads 12 seconds later.
  const recoveredAt = NOW;
  const recovered = await runScheduledProbe({ store: writer, fetchImpl: production(), now: () => recoveredAt });
  assert.equal(recovered.ok, true, JSON.stringify(recovered.failed));
  const readAt = Date.parse(recoveredAt) + 27e3;

  const eventual = await handleStatus(req(), blobs.getStore(HEALTH_STORE), readAt);
  const before = await eventual.json();
  assert.equal(eventual.status, 503, 'the old bug: the default store still shows the failure');
  assert.equal(before.latest.at, failedAt);

  const strong = await handleStatus(req(), openStrongStore(blobs.getStore, HEALTH_STORE), readAt);
  assert.equal(strong.status, 200);
  assert.equal((await strong.json()).latest.at, recoveredAt);
});

test('every Netlify entry point of the health probe opens its stores with strong consistency', () => {
  const opened = [];
  openStrongStore((o) => { opened.push(o); return {}; }, HEALTH_STORE);
  assert.deepEqual(opened, [{ name: HEALTH_STORE, consistency: 'strong' }]);
  // The entry points import @netlify/blobs themselves, so their wiring is read
  // from source: no store is opened any other way.
  for (const [file, stores] of [['fpl-health-status.mjs', ['HEALTH_STORE']], ['fpl-health.mjs', ['HEALTH_STORE', 'ARCHIVE_STORE', 'STORE_NAME']]]) {
    const src = readFileSync(join(HERE, '..', file), 'utf8');
    assert.equal((src.match(/getStore\(/g) || []).length, 0, `${file} calls getStore directly`);
    for (const name of stores) assert.ok(src.includes(`openStrongStore(getStore, ${name})`), `${file} opens ${name} strongly`);
  }
  assert.equal(ARCHIVE_STORE, 'fpl-archive');
});

test('a stale proxy answer asks FPL once and puts what FPL said on the failed check; a healthy run asks FPL nothing', async () => {
  const healthy = production();
  await runScheduledProbe({ store: memoryStore(), fetchImpl: healthy, now: () => NOW });
  assert.equal(healthy.calls.filter((u) => u.startsWith('https://fantasy.premierleague.com/')).length, 0);

  const signals = [];
  const stale = production({ bootstrapHeaders: staleBootstrap, fplFetch: (url, init) => { signals.push(init.signal); return new Response('<html>The game is being updated.</html>', { status: 503 }); } });
  const r = await runScheduledProbe({ store: memoryStore(), fetchImpl: stale, now: () => NOW });
  assert.equal(stale.calls.filter((u) => u.startsWith('https://fantasy.premierleague.com/')).length, 1);
  assert.ok(signals[0] instanceof AbortSignal, 'the direct question is bounded by a timeout');
  const f = r.failed.find((x) => x.name === 'the proxy serves bootstrap-static fresh and uncached by browsers');
  // A refusal names the edge that answered and what it said (2026-10-16).
  assert.match(f.saw, /stale true, age 21603s; FPL itself answered 503 in \d+ ms, saying "<html>The game is being updated\.<\/html>"$/);
  assert.ok(r.lines.some((l) => /^upstream +FPL itself answered 503 in \d+ ms, saying ".+" \(asked directly after the proxy served bootstrap-static stale\)$/.test(l)), r.lines.join('\n'));

  const hung = production({ bootstrapHeaders: staleBootstrap, fplFetch: async () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); } });
  const t = await runScheduledProbe({ store: memoryStore(), fetchImpl: hung, now: () => NOW });
  assert.match(t.failed.find((x) => x.name.startsWith('the proxy serves bootstrap-static')).saw, /FPL itself is unreachable after \d+ ms \(The operation was aborted due to timeout\)$/);
});

// The whole chain on fakes: Netlify probe -> stored status -> dispatch (with
// expect_at) -> the monitor reading the status endpoint -> the incident issue.
test('the chain end to end: a failure opens one incident, the recovery check closes it, and an endpoint still behind never closes it or repeats the old failure', async () => {
  const blobs = laggingBlobs();
  const writer = openStrongStore(blobs.getStore, HEALTH_STORE);
  const dispatched = [];
  const alert = githubDispatchAlert({ token: 't', repo: 'o/r', fetchImpl: async (url, init = {}) => {
    if (url.endsWith('/dispatches')) { dispatched.push(JSON.parse(init.body).inputs); return new Response(null, { status: 204 }); }
    return new Response('{}', { status: 200 });
  } });
  const issues = [];
  const api = async (path, init = {}) => {
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : null;
    const res = (status, b) => new Response(b === undefined ? null : JSON.stringify(b), { status });
    if (path.startsWith('/issues?state=open')) return res(200, issues.filter((i) => i.state === 'open'));
    if (path === '/issues' && method === 'POST') { const i = { number: issues.length + 1, title: body.title, body: body.body, state: 'open', comments: [] }; issues.push(i); return res(201, i); }
    const m = path.match(/^\/issues\/(\d+)(\/comments)?/);
    const issue = issues.find((i) => i.number === Number(m[1]));
    if (m[2]) { if (method === 'POST') { issue.comments.push({ body: body.body }); return res(201, {}); } return res(200, issue.comments); }
    Object.assign(issue, body); return res(200, issue);
  };
  // The monitor as the workflow runs it, against an endpoint opened `opener`'s way.
  const monitor = async (expectAt, nowMs, opener) => {
    const statusFetch = async () => handleStatus(req(), opener(), nowMs);
    const reading = await readStatus('https://shevato.com/.netlify/functions/fpl-health-status', statusFetch, { expectAt, sleep: async () => {} });
    const { problems, latest } = assess({ ...reading, nowMs, expectAt });
    return { problems, ...(await reconcile({ problems, latest, api, nowIso: new Date(nowMs).toISOString() })) };
  };
  const strong = () => openStrongStore(blobs.getStore, HEALTH_STORE);
  const eventual = () => blobs.getStore(HEALTH_STORE);

  // A healthy baseline, then a genuine failure: opened at once.
  await runScheduledProbe({ store: writer, fetchImpl: production(), now: () => slotsBefore(3), alert });
  const failAt = slotsBefore(2);
  await runScheduledProbe({ store: writer, fetchImpl: production({ bootstrapHeaders: staleBootstrap, fplStatus: 503 }), now: () => failAt, alert });
  assert.deepEqual(dispatched.at(-1), { mode: 'monitor', expect_at: failAt });
  const opened = await monitor(dispatched.at(-1).expect_at, Date.parse(failAt) + 30e3, strong);
  assert.equal(opened.action, 'opened');
  assert.match(issues[0].body, /FPL itself answered 503/);
  blobs.propagate();

  // The recovery is stored and dispatches a recovery check.
  const okAt = slotsBefore(1);
  await runScheduledProbe({ store: writer, fetchImpl: production(), now: () => okAt, alert });
  assert.deepEqual(dispatched.at(-1), { mode: 'monitor', expect_at: okAt });

  // An endpoint that is still behind (the 14 October read): red, the incident
  // stays open, and it is not told the old failure is still happening.
  const behind = await monitor(okAt, Date.parse(okAt) + 30e3, eventual);
  assert.deepEqual(behind.problems.map((p) => p.key), ['status-behind']);
  assert.equal(issues[0].state, 'open');

  // The strong endpoint shows the recovery: closed.
  const closed = await monitor(okAt, Date.parse(okAt) + 30e3, strong);
  assert.equal(closed.action, 'closed');
  assert.equal(issues[0].state, 'closed');
  assert.equal(issues.length, 1, 'one incident, never a duplicate');

  // A recovery check never hides a failure that is still current.
  const againAt = NOW;
  await runScheduledProbe({ store: writer, fetchImpl: production({ proxyStatus: 503 }), now: () => againAt, alert });
  const reopened = await monitor(dispatched.at(-1).expect_at, Date.parse(againAt) + 30e3, strong);
  assert.equal(reopened.action, 'opened');
  assert.equal(issues.filter((i) => i.state === 'open').length, 1);
});

// ------------------------------------------------- the real entry (2026-10-16)

const entryChecks = (r) => r.checks.filter((c) => c.name.startsWith(`entry ${ENTRY_ID}:`) || c.name === `the proxy serves entry ${ENTRY_ID}`);

test('every run reads a real manager through the proxy and checks his squad state against FPL', async () => {
  const fetchImpl = production();
  const r = await runScheduledProbe({ store: memoryStore(), fetchImpl, now: () => NOW });
  assert.equal(r.ok, true, JSON.stringify(r.failed));
  assert.deepEqual(entryChecks(r).map((c) => [c.name.replace(`entry ${ENTRY_ID}: `, ''), c.ok]), [
    ['the free-transfer replay reproduces every hit FPL charged', true],
    ['the chips offered are the ones left in their half', true],
    ['the squad, bank and value read agree with FPL', true],
  ]);
  assert.deepEqual(r.reading.entry, { id: ENTRY_ID, gw: 4, freeTransfers: 2 });
  // Read exactly as the app reads him: these four, through the proxy.
  for (const path of ['', '/history', '/transfers', '/event/3/picks']) {
    assert.ok(fetchImpl.calls.some((u) => decodeURIComponent(u).endsWith(`path=entry/${ENTRY_ID}${path}`)), `read entry${path}`);
  }
  assert.ok(r.checks.some((c) => c.name === `the proxy serves entry/${ENTRY_ID}/history fresh and uncached by browsers` && c.ok));
  // His plan is the GitHub workflow's: Netlify's 30 seconds cannot carry it.
  assert.ok(!r.checks.some((c) => /plan agrees with its own numbers/.test(c.name)));
  assert.ok(r.checks.some((c) => c.name === 'the plan for a built squad passes validatePlan'));
});

test('a free-transfer count FPL contradicts turns the run red, naming the gameweek', async () => {
  // GW2 opens with one free transfer. Two transfers there that FPL charged
  // nothing for mean the count FPL held is not the one replayed (a top-up, a
  // rule change, a replay bug), and the run must say so.
  const history = structuredClone(REAL_ENTRY.history);
  Object.assign(history.current.find((row) => row.event === 2), { event_transfers: 2, event_transfers_cost: 0 });
  const r = await runScheduledProbe({ store: memoryStore(), fetchImpl: production({ entries: entryBodies({ [`entry/${ENTRY_ID}/history`]: history }) }), now: () => NOW });
  assert.equal(r.ok, false);
  const witness = r.failed.find((f) => /free-transfer replay/.test(f.name));
  assert.ok(witness, JSON.stringify(r.failed));
  assert.match(witness.saw, /^GW2: 2 transfers on 1 free should cost 4, FPL charged 0/);
});

test('an entry the proxy cannot serve is its own failed check, and the rest of the run still judges', async () => {
  const r = await runScheduledProbe({
    store: memoryStore(),
    fetchImpl: production({ entries: entryBodies({ [`entry/${ENTRY_ID}/history`]: new Response('{}', { status: 502 }) }) }),
    now: () => NOW,
  });
  assert.equal(r.ok, false);
  assert.deepEqual(r.failed.map((f) => f.name), [`the proxy serves entry ${ENTRY_ID}`]);
  assert.match(r.failed[0].saw, /history: proxy HTTP 502/);
  assert.ok(r.checks.length >= 15, 'the payload invariants still ran');
});

test('before the first deadline (picks 404) the entry has no squad, which is not a failure', async () => {
  const pre = entryBodies();
  delete pre[`entry/${ENTRY_ID}/event/3/picks`];
  const r = await runScheduledProbe({ store: memoryStore(), fetchImpl: production({ entries: pre }), now: () => NOW });
  assert.equal(r.ok, true, JSON.stringify(r.failed));
  assert.deepEqual(entryChecks(r), []);
});

test('the pinned entry is the owner\'s by default, overridable, and "none" turns it off', async () => {
  assert.equal(healthEntryId({}), DEFAULT_HEALTH_ENTRY);
  assert.equal(healthEntryId({ FPL_HEALTH_ENTRY: ' 42 ' }), '42');
  assert.equal(healthEntryId({ FPL_HEALTH_ENTRY: 'none' }), null);
  const fetchImpl = production();
  const r = await runScheduledProbe({ store: memoryStore(), fetchImpl, now: () => NOW, entryId: null });
  assert.equal(r.ok, true);
  assert.deepEqual(entryChecks(r), []);
  assert.ok(!fetchImpl.calls.some((u) => u.includes('path=entry')), 'no entry is read');
});

// 2026-10-16: FPL refused the proxy for up to two hours between two green runs.
test('a long refusal by FPL since the last run fails the run with what FPL said; a blip is only reported', async () => {
  const at = (min) => new Date(Date.parse(NOW) - min * 60e3).toISOString();
  const record = (firstMin, lastMin, extra = {}) => ({
    firstAt: at(firstMin), at: at(lastMin), until: at(lastMin - 2), count: 14, path: 'bootstrap-static', status: 403,
    headers: { 'x-served-by': 'cache-iad-kiad7000001-IAD' }, bodyHead: 'Access denied', ...extra,
  });
  const proxy = (rec) => { const s = memoryStore(); if (rec) s.map.set(REFUSAL_KEY, rec); return s; };
  const name = 'FPL has not refused the proxy for long since the last run';

  const long = await runScheduledProbe({ store: memoryStore(), fetchImpl: production(), now: () => NOW, proxyStore: proxy(record(170, 60)) });
  const f = long.failed.find((x) => x.name === name);
  assert.ok(f, JSON.stringify(long.failed));
  assert.match(f.saw, /^FPL answered 403 to 14 proxy fetch\(es\) from .+ \(110 min; last bootstrap-static, served by cache-iad-kiad7000001-IAD, saying "Access denied"\)$/);
  assert.ok(long.lines.some((l) => l.startsWith('refused ')));

  const blip = await runScheduledProbe({ store: memoryStore(), fetchImpl: production(), now: () => NOW, proxyStore: proxy(record(70, 60)) });
  assert.ok(blip.ok, JSON.stringify(blip.failed));
  assert.ok(blip.checks.some((c) => c.name === name && c.ok));
  assert.ok(blip.lines.some((l) => /^refused .+\(10 min;/.test(l)));

  const none = await runScheduledProbe({ store: memoryStore(), fetchImpl: production(), now: () => NOW, proxyStore: proxy(null) });
  assert.ok(none.ok);
  assert.ok(!none.lines.some((l) => l.startsWith('refused ')));

  // An episode still backing off counts up to now; one the previous run already saw is not reported twice.
  assert.equal(refusalCheck(record(40, 1, { until: new Date(Date.parse(NOW) + 60e3).toISOString() }), at(360), NOW).ok, false);
  assert.deepEqual(refusalCheck(record(170, 60), at(30), NOW), { ok: true, line: null });
  // The public report never carries a visitor's team id.
  const visitor = refusalCheck(record(170, 60, { path: 'entry/7654321/history' }), at(360), NOW);
  assert.doesNotMatch(visitor.saw, /7654321/);
  assert.match(visitor.saw, /last a manager's data/);
  assert.equal(REFUSAL_ALERT_MINUTES, 30);
});

// 2026-12-08: a 60-minute refusal episode ended one second into the 07:41
// run, drawn by that run's own fetch. The run reported it, and the 08:41 run
// reported it again because it judged from the 07:41 run's start, keeping a
// recovered probe red for another hour.
test('a refusal the previous run already judged is not reported again, a later one still is', async () => {
  const name = 'FPL has not refused the proxy for long since the last run';
  const plus = (ms) => new Date(Date.parse(NOW) + ms).toISOString();
  const episode = (lastMs) => ({
    firstAt: plus(-60 * 60e3), at: plus(lastMs), until: plus(lastMs + 120e3), count: 4, path: 'fixtures', status: 403,
  });
  const refusalOf = (r) => r.checks.find((c) => c.name === name);
  // Two runs an hour apart over one store; the proxy's record holds `second` during the later run.
  const twoRuns = async (first, second, beforeSecond = (s) => s) => {
    const store = memoryStore();
    const proxyStore = memoryStore();
    proxyStore.map.set(REFUSAL_KEY, first);
    const one = await runScheduledProbe({ store, fetchImpl: production(), now: () => NOW, proxyStore });
    beforeSecond(store);
    if (second) proxyStore.map.set(REFUSAL_KEY, second);
    const two = await runScheduledProbe({ store, fetchImpl: production(), now: () => plus(3600e3), proxyStore });
    return { one, two };
  };

  // The incident: the last refusal is stamped a second after the first run started.
  const drawn = await twoRuns(episode(1000));
  assert.equal(refusalOf(drawn.one).ok, false, 'the first run reports the 60-minute episode');
  assert.equal(refusalOf(drawn.two).ok, true, 'the second run does not report it again');
  assert.ok(!drawn.two.lines.some((l) => l.startsWith('refused ')));
  assert.equal(drawn.one.refusalSeen, plus(1000));

  // The same episode refused again after the first run: still an incident.
  const continued = await twoRuns(episode(1000), episode(30 * 60e3));
  assert.equal(refusalOf(continued.two).ok, false);

  // A result stored before refusalSeen existed falls back to the run's start.
  const legacy = await twoRuns(episode(-1000), episode(1000), (store) => {
    const latest = store.map.get('latest');
    delete latest.refusalSeen;
    store.map.set('latest', latest);
  });
  assert.equal(refusalOf(legacy.two).ok, false, 'a refusal after the legacy run\'s start is still judged');

  // No record: nothing to remember.
  const none = await twoRuns(null);
  assert.equal(none.one.refusalSeen, null);
  assert.equal(refusalOf(none.two).ok, true);
});

test('a run near Netlify\'s 30-second kill fails while it can still say so', async () => {
  assert.equal(SLOW_RUN_MS, 24e3);
  const name = 'the run finishes well inside Netlify\'s 30-second limit';
  // A clock that says how long the run took, so the verdict is about the rule
  // and not about how busy the machine is: a real planning run here is
  // seconds of CPU, and under `npm test` it crossed 24 s on 2026-11-09.
  const lasting = (ms) => { const times = [0, ms]; return () => (times.length > 1 ? times.shift() : times[0]); };
  const run = (ms) => runScheduledProbe({ store: memoryStore(), fetchImpl: production(), now: () => NOW, clockMs: lasting(ms) });
  assert.ok((await run(24e3)).checks.some((c) => c.name === name && c.ok), 'at the line it still passes');
  const slow = await run(24001);
  assert.equal(slow.failed.find((f) => f.name === name).saw, '24.0 s');
});

// The plan's wall and CPU time (probe.mjs timePlan), stored for the next slow
// run (2026-11-22: 22.7 s of plan at 06:41, 13.0 s at 07:41, identical work,
// and nothing to say whether the process waited or worked). Diagnostic only.
// The run is timed on the monotonic clock, like the plan inside it. On the
// wall clock a time-sync step during the run stored a run shorter than its
// own plan (reproduced 4 in 50 locally, and under coverage on 2026-11-28).
// Here the wall clock steps back a minute after the run's first read of it:
// the stored duration must not move.
test('a wall-clock step during the run does not change the run time it stores', async (t) => {
  const realNow = Date.now;
  let reads = 0;
  t.mock.method(Date, 'now', () => realNow() - (reads++ > 0 ? 60_000 : 0));
  const store = memoryStore();
  await runScheduledProbe({ store, fetchImpl: production(), now: () => NOW });
  const latest = store.map.get('latest');
  assert.ok(Number.isInteger(latest.durationMs) && latest.durationMs >= 0, String(latest.durationMs));
  assert.ok(latest.plan.wallMs <= latest.durationMs, `plan ${latest.plan.wallMs} inside run ${latest.durationMs}`);
});

test('a run stores the plan\'s wall and CPU time in its result and its history, and an older history is kept as it was', async () => {
  const store = memoryStore();
  const older = { at: '2026-11-21T18:41:06.831Z', slot: '2026-11-21T18', ok: true, failed: [], durationMs: 15813, transient: 0, waived: 0 };
  await store.setJSON('history', [older]);
  await runScheduledProbe({ store, fetchImpl: production(), now: () => NOW });
  const latest = store.map.get('latest');
  assert.ok(Number.isInteger(latest.plan.wallMs) && latest.plan.wallMs > 0 && Number.isInteger(latest.plan.cpuMs) && latest.plan.cpuMs > 0, JSON.stringify(latest.plan));
  assert.ok(latest.plan.wallMs <= latest.durationMs, 'the plan is inside the run');
  const history = store.map.get('history');
  assert.deepEqual(history[0], older, 'an entry from before the field is untouched');
  assert.deepEqual(history[1].plan, latest.plan);
  const served = await (await handleStatus(req('?history'), store, Date.parse(NOW) + 60e3)).json();
  assert.deepEqual(served.history.map((h) => h.plan ?? null), [null, latest.plan]);
});

test('a run that built no plan stores no plan timing', async () => {
  const store = memoryStore();
  await runScheduledProbe({ store, fetchImpl: production({ proxyStatus: 502 }), now: () => NOW });
  assert.equal(store.map.get('latest').plan, null);
  assert.equal(store.map.get('history')[0].plan, null);
});

test('the plan timing never decides a verdict: any CPU reading leaves the same checks and the same result', async () => {
  const verdict = async () => {
    const r = await runScheduledProbe({ store: memoryStore(), fetchImpl: production(), now: () => NOW });
    return { ok: r.ok, failed: r.failed, checks: r.checks.map(({ name, ok }) => ({ name, ok })) };
  };
  const real = process.cpuUsage;
  const base = await verdict();
  try {
    for (const fake of [() => ({ user: 0, system: 0 }), (prev) => (prev ? { user: 1e12, system: 1e12 } : { user: 0, system: 0 })]) {
      process.cpuUsage = fake;
      assert.deepEqual(await verdict(), base);
    }
  } finally {
    process.cpuUsage = real;
  }
  assert.equal(base.ok, true, JSON.stringify(base.failed));
});

/* ------------------------------------------- 2026-10-16 follow-up audit */

// The real "free-hit" manager of the GW7 fixture behind the REAL proxy
// pipeline (serveFpl over an in-memory store): his GW6 picks are a Free Hit,
// so every run reads the squad it reverts to, entry/<id>/event/5/picks, a
// finished gameweek the proxy keeps for a day. The first run of the week
// fetched it; the second, six hours on, was served the same correct copy six
// hours old and failed "under an hour old".
test('the week after a Free Hit, the second run passes: finished picks are judged by their own day, not the hour', async () => {
  const ID = '111';
  const e = GW7.ENTRIES['free-hit'];
  const bodies = {
    'bootstrap-static': GW7.BOOTSTRAP, fixtures: GW7.FIXTURES,
    [`entry/${ID}`]: { ...e.entry, id: Number(ID) }, [`entry/${ID}/history`]: e.history, [`entry/${ID}/transfers`]: e.transfers,
    [`entry/${ID}/event/6/picks`]: e.picks, [`entry/${ID}/event/5/picks`]: e.revertPicks,
  };
  const proxyStore = memoryStore();
  const fetchUpstream = async (url) => new Response(JSON.stringify(bodies[url.replace('https://fantasy.premierleague.com/api/', '').replace(/\/$/, '')]), { status: 200 });
  const proxyAt = (nowMs) => async (url) => {
    if (url.includes('/.netlify/functions/fpl?path=')) {
      const r = await serveFpl({ path: decodeURIComponent(url.split('path=')[1]), store: proxyStore, fetchUpstream, now: nowMs });
      return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'cache-control': 'no-store', 'x-fpl-stale': String(r.stale), 'x-fpl-age-seconds': String(r.ageSeconds) } });
    }
    if (url.endsWith('opening-baseline.json')) return new Response(readFileSync(join(APP, 'data', 'opening-baseline.json'), 'utf8'), { status: 200 });
    throw new Error(`unexpected fetch ${url}`);
  };
  const T0 = Date.parse(GW7.FETCHED_AT);
  const store = memoryStore();
  const freshness = (r) => r.checks.filter((c) => /^the proxy serves .+ fresh/.test(c.name));
  const first = await runScheduledProbe({ store, fetchImpl: proxyAt(T0), now: () => new Date(T0).toISOString(), entryId: ID });
  assert.ok(first.checks.some((c) => c.name === `the proxy serves entry/${ID}/event/5/picks fresh and uncached by browsers`), 'the revert squad is read');
  assert.deepEqual(first.failed, []);
  const T1 = T0 + 6 * 3600e3;
  const second = await runScheduledProbe({ store, fetchImpl: proxyAt(T1), now: () => new Date(T1).toISOString(), entryId: ID });
  assert.deepEqual(second.failed, [], 'the same correct copy, six hours old, is not a failure');
  assert.equal(freshness(second).length, 7);
});

test('nothing FPL says on an error reaches the public report with a team id in it', async () => {
  const echo = '<HTML><BODY>You don\'t have permission to access "http://fantasy.premierleague.com/api/entry/7654321/history/" on this server.<P>Reference #18.abc</BODY></HTML>';
  // The direct question to FPL after a proxy failure.
  const r = await runScheduledProbe({
    store: memoryStore(), now: () => NOW,
    fetchImpl: production({ proxyStatus: 503, fplFetch: async () => new Response(echo, { status: 403, headers: { 'x-served-by': 'cache-iad-kiad7000001-IAD' } }) }),
  });
  assert.equal(r.ok, false);
  assert.match(r.failed[0].saw, /FPL itself answered 403 .*served by cache-iad-kiad7000001-IAD, saying ".*entry\/<id>\/history.*Reference #18\.abc/);
  assert.doesNotMatch(JSON.stringify(r), /7654321/);
  // And a refusal record stored before the proxy scrubbed its bodies.
  const legacy = { firstAt: NOW, at: NOW, until: NOW, count: 1, path: 'entry', status: 403, bodyHead: echo };
  const c = refusalCheck(legacy, null, NOW);
  assert.doesNotMatch(c.saw, /7654321/);
  assert.match(c.saw, /entry\/<id>/);
});

test('a throw anywhere between the claim and the result is stored as a failed run, never as ok', async () => {
  const store = memoryStore();
  const broken = { ...store, get: async (k, o) => { if (k === 'last-reading') throw new Error('blobs read failed'); return store.get(k, o); } };
  const r = await runScheduledProbe({ store: broken, fetchImpl: production(), now: () => NOW });
  assert.equal(r.ok, false);
  assert.equal(store.map.get('latest').ok, false);
  assert.deepEqual(store.map.get('latest').failed.map((f) => f.name), ['the probe runs to completion']);
  assert.match(store.map.get('latest').failed[0].saw, /threw: blobs read failed/);

  // A probe that throws outright is the same failed check.
  const thrown = await runScheduledProbe({ store: memoryStore(), fetchImpl: async () => { throw new TypeError('fetch failed'); }, now: () => NOW });
  assert.equal(thrown.ok, false);

  // And bookkeeping that fails after the verdict is stored never costs the alert.
  const gh = github();
  const store2 = memoryStore();
  const noHistory = { ...store2, get: async (k, o) => { if (k === 'history') throw new Error('blobs read failed'); return store2.get(k, o); } };
  const red = await runScheduledProbe({
    store: noHistory, fetchImpl: production({ proxyStatus: 503 }), now: () => NOW,
    alert: githubDispatchAlert({ token: 't', repo: 'o/r', fetchImpl: gh }),
  });
  assert.equal(red.ok, false);
  assert.equal(store2.map.get('latest').ok, false);
  assert.deepEqual(store2.map.get('latest').alert, { ok: true, dispatched: 'failure' });
});

// ------------------------------------------------- 2026-10-17, issue #616 ---
// FPL refused ONE proxy read at 12:41. The run failed, #616 was opened and
// stayed open six hours, and the GitHub backstop re-reported it at 15:58,
// while the proxy had been answering fresh since a minute after the refusal.
// The app retries such a read once (js/data/api.js); the run now reads as the
// app reads, and while red it re-checks every hour instead of every six.

const degraded = (cause, { status = 200, body = REAL_ENTRY.transfers } = {}) => new Response(JSON.stringify(status === 200 ? body : { error: 'upstream_unavailable' }), {
  status, headers: { ...healthyHeaders, ...(status === 200 ? { 'x-fpl-stale': 'true', 'x-fpl-age-seconds': '21600' } : {}), 'x-fpl-upstream': cause },
});
const fresh = (body) => new Response(JSON.stringify(body), { status: 200, headers: healthyHeaders });
const TRANSFERS = `entry/${ENTRY_ID}/transfers`;
const PICKS = `entry/${ENTRY_ID}/event/3/picks`;

test('an answer FPL degraded once is read again, as the app retries it, and the run passes saying so', async () => {
  const store = memoryStore();
  const entries = entryBodies({
    [TRANSFERS]: (n) => (n === 0 ? degraded('refused') : fresh(REAL_ENTRY.transfers)),
    [PICKS]: (n) => (n === 0 ? degraded('backoff', { status: 503 }) : fresh(REAL_ENTRY.picks)),
  });
  const r = await runScheduledProbe({ store, fetchImpl: production({ entries }), now: () => NOW, rereadDelayMs: 0 });
  assert.equal(r.ok, true, JSON.stringify(r.failed));
  assert.equal(r.transient, 2);
  assert.ok(r.lines.some((l) => l === `transient       ${TRANSFERS}: a stale copy (refused), re-read 0 s later: fresh`), r.lines.join('\n'));
  assert.ok(r.lines.some((l) => l === `transient       ${PICKS}: HTTP 503 (backoff), re-read 0 s later: fresh`), r.lines.join('\n'));
  assert.equal(store.map.get('history').at(-1).transient, 2, 'the history keeps how often FPL blipped');
});

test('a second degraded answer fails the check exactly as one did before, with both reads reported', async () => {
  for (const [label, first, again] of [
    ['a block that lasts', () => degraded('backoff', { status: 503 }), () => degraded('backoff', { status: 503 })],
    ['an FPL outage over a copy', () => degraded('error'), () => degraded('error')],
  ]) {
    const entries = entryBodies({ [PICKS]: (n) => (n === 0 ? first() : again()), [TRANSFERS]: (n) => (n === 0 ? first() : again()) });
    const r = await runScheduledProbe({ store: memoryStore(), fetchImpl: production({ entries }), now: () => NOW, rereadDelayMs: 0 });
    assert.equal(r.ok, false, label);
    assert.ok(r.failed.some((f) => f.name === `the proxy serves entry ${ENTRY_ID}` || /fresh and uncached/.test(f.name)), `${label}: ${JSON.stringify(r.failed)}`);
    assert.ok(r.lines.some((l) => l.startsWith('transient ') && !l.endsWith(': fresh')), `${label}: ${r.lines.join('\n')}`);
  }
});

test('the 2026-11-09 shape: FPL refuses part of a run and answers the rest, so the run says so and passes', async () => {
  const fetchedFresh = (body) => new Response(JSON.stringify(body), { status: 200, headers: { ...healthyHeaders, 'x-fpl-cache': 'miss' } });
  const entries = entryBodies({ [TRANSFERS]: () => degraded('refused'), [PICKS]: () => fetchedFresh(REAL_ENTRY.picks) });
  const r = await runScheduledProbe({ store: memoryStore(), fetchImpl: production({ entries }), now: () => NOW, rereadDelayMs: 0 });
  assert.equal(r.ok, true, JSON.stringify(r.failed));
  assert.equal(r.transient, 1);
  assert.ok(r.lines.some((l) => l === `transient       ${TRANSFERS}: a stale copy (refused), re-read 0 s later: a stale copy again`), r.lines.join('\n'));
  assert.equal(r.waived, 1);
});

test('a partial refusal is excused once: the next run still refused fails, and a waived run is no baseline', async () => {
  const fetchedFresh = (body) => new Response(JSON.stringify(body), { status: 200, headers: { ...healthyHeaders, 'x-fpl-cache': 'miss' } });
  const entries = () => entryBodies({ [TRANSFERS]: () => degraded('refused'), [PICKS]: () => fetchedFresh(REAL_ENTRY.picks) });
  const store = memoryStore();
  const first = await runScheduledProbe({ store, fetchImpl: production({ entries: entries() }), now: () => NOW, rereadDelayMs: 0 });
  assert.equal(first.ok, true, JSON.stringify(first.failed));
  assert.equal(store.map.has('last-reading'), false, 'part of a waived run is a stale copy');
  const anHourOn = new Date(Date.parse(NOW) + 3600e3).toISOString();
  const second = await runScheduledProbe({ store, fetchImpl: production({ entries: entries() }), now: () => anHourOn, rereadDelayMs: 0 });
  assert.equal(second.ok, false);
  assert.ok(second.failed.some((f) => f.name === `the proxy serves ${TRANSFERS} fresh and uncached by browsers`), JSON.stringify(second.failed));
});

test('the 2026-12-04 shape: refused reads beside cache hits pass when FPL answers the run directly, and fail when it does not', async () => {
  // #708 (00:41 UTC): bootstrap and the picks refused, then backing off; every
  // other read a fresh cache HIT, so no fresh miss proved FPL was answering;
  // FPL answered the run's own direct request 200 in 64 ms.
  const stale = (cause) => new Response(JSON.stringify(SAMPLE.bootstrap), { status: 200, headers: { ...healthyHeaders, 'x-fpl-stale': 'true', 'x-fpl-age-seconds': '1445', 'x-fpl-upstream': cause } });
  const entries = () => entryBodies({ [PICKS]: (n) => (n === 0 ? degraded('refused', { body: REAL_ENTRY.picks }) : degraded('backoff', { body: REAL_ENTRY.picks })) });
  const run = (fplStatus) => {
    const proxy = production({ entries: entries(), fplStatus });
    let reads = 0;
    return async (url, init) => (url.includes('path=bootstrap-static') ? stale(reads++ === 0 ? 'refused' : 'backoff') : proxy(url, init));
  };
  const answered = await runScheduledProbe({ store: memoryStore(), fetchImpl: run(200), now: () => NOW, rereadDelayMs: 0 });
  assert.equal(answered.ok, true, JSON.stringify(answered.failed));
  assert.equal(answered.waived, 2);
  assert.ok(answered.lines.some((l) => /^upstream +FPL itself answered 200 in \d+ ms/.test(l)), answered.lines.join('\n'));
  const refusedToo = await runScheduledProbe({ store: memoryStore(), fetchImpl: run(403), now: () => NOW, rereadDelayMs: 0 });
  assert.equal(refusedToo.ok, false, 'FPL refusing the direct request too is a block, red at once');
  assert.ok(refusedToo.failed.some((f) => f.name === 'the proxy serves bootstrap-static fresh and uncached by browsers' && /FPL itself answered 403/.test(f.saw)), JSON.stringify(refusedToo.failed));
});

test('an answer degraded for our own reasons is never re-read: no cause, our quota, or a status FPL did not cause', async () => {
  for (const [label, answer] of [
    ['stale with no cause', () => new Response(JSON.stringify(REAL_ENTRY.transfers), { status: 200, headers: { ...healthyHeaders, 'x-fpl-stale': 'true', 'x-fpl-age-seconds': '21600' } })],
    ['our quota', () => degraded('quota')],
    ['a 500 that names FPL', () => degraded('error', { status: 500 })],
  ]) {
    const entries = entryBodies({ [TRANSFERS]: (n) => (n === 0 ? answer() : fresh(REAL_ENTRY.transfers)) });
    const proxy = production({ entries });
    const r = await runScheduledProbe({ store: memoryStore(), fetchImpl: proxy, now: () => NOW, rereadDelayMs: 0 });
    assert.equal(r.ok, false, label);
    assert.equal(proxy.calls.filter((u) => u.includes(encodeURIComponent(TRANSFERS))).length, 1, `${label}: read once`);
    assert.equal(r.transient, 0, label);
  }
});

test('while the last result is red the run re-checks every hour; while green it waits for the next six-hour slot', () => {
  const red = { ok: false };
  const green = { ok: true };
  // The six-hour slot not yet probed: an ordinary run, whatever came before.
  assert.deepEqual(slotFor('2026-10-17T12:41:00Z', '2026-10-17T06', green), { slot: '2026-10-17T12', recheck: false });
  assert.deepEqual(slotFor('2026-10-17T12:41:00Z', null, null), { slot: '2026-10-17T12', recheck: false });
  // Inside a probed slot: only while red, on the hour's own id.
  assert.equal(slotFor('2026-10-17T13:41:00Z', '2026-10-17T12', green), null);
  assert.deepEqual(slotFor('2026-10-17T13:41:00Z', '2026-10-17T12', red), { slot: '2026-10-17T13', recheck: true });
  assert.deepEqual(slotFor('2026-10-17T17:41:00Z', '2026-10-17T16', red), { slot: '2026-10-17T17', recheck: true });
  // A recheck never stands in for the next slot, across midnight too.
  assert.deepEqual(slotFor('2026-10-17T18:41:00Z', '2026-10-17T17', red), { slot: '2026-10-17T18', recheck: false });
  assert.deepEqual(slotFor('2026-10-18T00:41:00Z', '2026-10-17T23', red), { slot: '2026-10-18T00', recheck: false });
  // A six-hour run the scheduler skipped is made up an hour later.
  assert.deepEqual(slotFor('2026-10-17T07:41:00Z', '2026-10-17T00', green), { slot: '2026-10-17T06', recheck: false });
});

test('the hour after a failure, a recovered proxy closes the incident: the recheck passes and starts the recovery check', async () => {
  const store = memoryStore();
  const gh = github();
  const alert = githubDispatchAlert({ token: 't', repo: 'o/r', fetchImpl: gh });
  const failed = await runScheduledProbe({ store, fetchImpl: production({ proxyStatus: 503 }), now: () => NOW, alert, rereadDelayMs: 0 });
  assert.equal(failed.ok, false);
  const hourLater = new Date(Date.parse(NOW) + 3600e3).toISOString();
  const recheck = await runScheduledProbe({ store, fetchImpl: production(), now: () => hourLater, alert, rereadDelayMs: 0 });
  assert.equal(recheck.ok, true, JSON.stringify(recheck.failed));
  assert.equal(recheck.slot, slotOf(hourLater, 1));
  assert.equal(recheck.alert.dispatched, 'recovery-check');
  assert.equal((await handleStatus(req(), store, Date.parse(hourLater) + 60e3)).status, 200);
  // Green again: the hour after asks nobody anything.
  const idle = production();
  const quiet = await runScheduledProbe({ store, fetchImpl: idle, now: () => new Date(Date.parse(NOW) + 2 * 3600e3).toISOString(), alert });
  assert.match(quiet.skipped, /already probed, and the last result passed/);
  assert.deepEqual(idle.calls, []);
});

test('an hourly recheck that fails exactly as before starts no workflow run, so an incident is not an email an hour', async () => {
  const gh = github();
  const alert = githubDispatchAlert({ token: 't', repo: 'o/r', fetchImpl: gh });
  const at = (h) => new Date(Date.parse(NOW) + h * 3600e3).toISOString();
  const red = (h, names, extra = {}) => ({ at: at(h), slot: `s${h}`, ok: false, failed: names.map((name) => ({ name, saw: 'a', expected: 'b' })), ...extra });
  const first = red(0, ['x', 'y']);
  assert.equal((await alert({ latest: first, before: { at: at(-6), ok: true, failed: [] } })).dispatched, 'failure');
  const n = gh.calls.length;
  // Same failures, in any order: only the token check.
  assert.deepEqual(await alert({ latest: red(1, ['y', 'x']), before: { ...first, alert: { ok: true } } }), { ok: true, dispatched: null });
  assert.deepEqual(gh.calls.slice(n).map((c) => c.method), ['GET']);
  // Something else broke, or the last alert did not go through: dispatched.
  assert.equal((await alert({ latest: red(2, ['x', 'z']), before: { ...red(1, ['x', 'y']), alert: { ok: true } } })).dispatched, 'failure');
  assert.equal((await alert({ latest: red(2, ['x', 'y']), before: { ...red(1, ['x', 'y']), alert: { ok: false, error: 'HTTP 401' } } })).dispatched, 'failure');
  // Recovery always is.
  assert.equal((await alert({ latest: { at: at(3), slot: 's3', ok: true, failed: [] }, before: red(2, ['x', 'y']) })).dispatched, 'recovery-check');
});


// FPL's update after a deadline (2026-10-24). For about half an hour after
// every deadline FPL 503s manager reads; a run in that hour fails on FPL's
// routine maintenance (the GitHub probe did, 2026-10-23 at GW8's deadline),
// and the 18:41 run lands 11 minutes after an 18:30 deadline. The run cannot
// wait inside 30 seconds, so it leaves the slot to the next hourly invocation.
// The deadlines are the ones the proxy stored; NOW is 11:30 UTC.
test('a run inside FPL\'s update after a deadline defers its slot to the next hour, and only there', async () => {
  const min = (m) => new Date(Date.parse(NOW) + m * 60e3).toISOString();
  const proxy = (meta) => { const s = memoryStore(); if (meta !== undefined) s.map.set(DEADLINE_KEY, meta); return s; };
  // The meta as the proxy leaves it after a deadline: the passed deadline is still `nextDeadline`.
  const after = (deadline) => ({ nextDeadline: deadline, lastDeadline: min(-7 * 24 * 60), currentEvent: 3 });

  // 11 minutes in: deferred, nothing fetched, nothing claimed.
  const store = memoryStore();
  const fetchImpl = production();
  const r = await runScheduledProbe({ store, fetchImpl, now: () => min(-59), proxyStore: proxy(after(min(-70))) });
  assert.match(r.skipped, /^slot 2026-09-12T06 deferred: FPL is updating after the .+ deadline until .+; the next hourly run probes it$/);
  assert.equal(fetchImpl.calls.length, 0, 'FPL and the proxy are asked nothing');
  assert.equal(store.map.get('slot'), undefined, 'the slot is left for the next invocation');
  assert.deepEqual(store.map.get('deferred'), { at: min(-59), slot: '2026-09-12T06', deadline: min(-70), until: min(-10) });
  // The next hourly invocation is past the window, and probes the same slot.
  const next = await runScheduledProbe({ store, fetchImpl: production(), now: () => min(1), proxyStore: proxy(after(min(-70))) });
  assert.equal(next.slot, '2026-09-12T06');
  assert.ok(next.ok, JSON.stringify(next.failed));

  // The neighbours: the window's first and last moments defer; the moment it
  // closes, a deadline still to come, no meta, an unreadable meta and no
  // proxy store all probe as before.
  for (const [label, meta, defers] of [
    ['at the deadline', after(NOW), true],
    ['in its last second', after(min(-59.99)), true],
    ['a meta rewritten after the deadline', { nextDeadline: min(6 * 24 * 60), lastDeadline: min(-5), currentEvent: 4 }, true],
    ['the hour has passed', after(min(-60)), false],
    ['before the deadline', { nextDeadline: min(1), lastDeadline: min(-7 * 24 * 60), currentEvent: 3 }, false],
    ['no meta', undefined, false],
    ['junk meta', { nextDeadline: 'soon', lastDeadline: null }, false],
  ]) {
    const w = await updateWindowFor(proxy(meta), NOW);
    assert.equal(Boolean(w), defers, label);
  }
  const broken = { async get() { throw new Error('blobs down'); } };
  assert.equal(await updateWindowFor(broken, NOW), null, 'an unreadable meta probes as before');
  assert.equal(await updateWindowFor(null, NOW), null);
  const plain = await runScheduledProbe({ store: memoryStore(), fetchImpl: production(), now: () => NOW, proxyStore: proxy(after(min(-60))) });
  assert.ok(plain.ok && !plain.skipped, 'a closed window probes');

  // A slot already probed is skipped as before, without a deferral.
  const done = memoryStore();
  await runScheduledProbe({ store: done, fetchImpl: production(), now: () => min(-120) });
  const again = await runScheduledProbe({ store: done, fetchImpl: production(), now: () => min(-59), proxyStore: proxy(after(min(-70))) });
  assert.match(again.skipped, /already probed/);
  assert.equal(done.map.get('deferred'), undefined);
});

test('a deferral keeps a red result red, and counts as the scheduler running for the status and the monitor', async () => {
  const min = (m) => new Date(Date.parse(NOW) + m * 60e3).toISOString();
  const proxy = memoryStore();
  proxy.map.set(DEADLINE_KEY, { nextDeadline: min(-70), lastDeadline: null, currentEvent: 3 });
  const store = memoryStore();
  const red = await runScheduledProbe({ store, fetchImpl: production({ proxyStatus: 503 }), now: () => min(-6 * 60) });
  assert.equal(red.ok, false);
  const d = await runScheduledProbe({ store, fetchImpl: production(), now: () => min(-59), proxyStore: proxy });
  assert.match(d.skipped, /deferred/);
  const res = await handleStatus(req(), store, Date.parse(min(-58)));
  const body = await res.json();
  assert.equal(res.status, 503, 'still red: nothing was measured that says otherwise');
  assert.equal(body.ok, false);
  assert.equal(body.deferred.at, min(-59));
  assert.equal(assess({ http: res.status, body, nowMs: Date.parse(min(-58)) }).problems.some((p) => p.key.startsWith('check:')), true);

  // Staleness: the deferral is the scheduler's last sign of life.
  const latest = { at: min(0), slot: '2026-09-12T06', ok: true, failed: [], checks: [] };
  const deferred = { at: min(6 * 60 + 41), slot: '2026-09-12T12' };
  const late = Date.parse(min(7 * 60 + 20));
  assert.equal(statusOf(latest, late).status, 503, 'without the deferral this is a stopped scheduler');
  const kept = statusOf(latest, late, null, deferred);
  assert.equal(kept.status, 200);
  assert.deepEqual(kept.body.deferred, deferred);
  const stopped = statusOf(latest, Date.parse(deferred.at) + (STALE_AFTER_HOURS * 3600e3) + 1, null, deferred);
  assert.equal(stopped.status, 503, 'a scheduler that stops after a deferral is still caught');
  assert.match(stopped.body.reason, /the scheduler has missed a slot/);
  // A deferral older than the result is history, and not shown.
  const old = statusOf(latest, Date.parse(min(60)), null, { at: min(-60), slot: '2026-09-12T06' });
  assert.equal(old.status, 200);
  assert.equal(old.body.deferred, undefined);

  // The monitor judges the same clock by itself.
  const fresh = assess({ http: 200, body: kept.body, nowMs: late });
  assert.deepEqual(fresh.problems, []);
  const noDeferral = assess({ http: 200, body: { ok: true, latest }, nowMs: late });
  assert.deepEqual(noDeferral.problems.map((p) => p.key), ['stale']);
  const after = assess({ http: 200, body: kept.body, nowMs: Date.parse(deferred.at) + STALE_AFTER_HOURS * 3600e3 + 1 });
  assert.deepEqual(after.problems.map((p) => p.key), ['stale']);
  assert.match(after.problems[0].text, /\(deferred at .+, last probed at .+\)/);
});
