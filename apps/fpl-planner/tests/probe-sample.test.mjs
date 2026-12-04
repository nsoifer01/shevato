// The pre-gameweek readiness gate: `evidence-probe.mjs --direct --sample N`
// reads N REAL managers and runs every real-entry check on each (2026-10-16).
// One monitored manager exercised one path through the engine, and many of
// the live season's defects lived on paths his state never took, so the gate
// is only worth having if it (a) reads different managers each slot but the
// same ones within a slot, (b) says whether a failure is the planner's
// (APPLICATION, exit 1) or FPL's (UPSTREAM, exit 2), and (c) never says OK
// about a check it was asked for and could not run.
//
// The CLI runs as itself, in a child process, with the global fetch replaced
// by a preload that answers from the GW7 fixture (tests/fixtures/gw7-2026):
// its managers are the sample, any entry id the run draws at random is served
// as one of them, and the overall league's standings list them.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BOOTSTRAP, FIXTURES, ENTRIES, FETCHED_AT } from './helpers/gw7-fixture.mjs';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..');
const PROBE = join(APP, 'scripts', 'evidence-probe.mjs');
const CURRENT = BOOTSTRAP.events.find((e) => e.is_current).id;
// The sample's pages span the RANKED list (the latest ranked_count), not every
// entry: total_players also counts managers the standings do not list yet.
const RANKED = BOOTSTRAP.events.filter((e) => e.ranked_count > 0).sort((a, b) => b.id - a.id)[0].ranked_count;
const LAST_PAGE = Math.floor(RANKED / 50);

// A manager's payloads by the path suffix the CLI asks for.
const served = (label) => {
  const e = ENTRIES[label];
  const out = {
    '': { body: e.entry }, '/history': { body: e.history }, '/transfers': { body: e.transfers },
    [`/event/${CURRENT}/picks`]: { body: e.picks },
  };
  if (e.revertPicks) out[`/event/${CURRENT - 1}/picks`] = { body: e.revertPicks };
  return out;
};
const standingsOf = (labels) => ({
  body: { standings: { has_next: true, results: labels.map((l, i) => ({ entry: ENTRIES[l].entry.id, rank: 100 * (i + 1), entry_name: l })) } },
});

const PRELOAD = `data:text/javascript,${encodeURIComponent(`
  import { readFileSync, appendFileSync } from 'node:fs';
  const cfg = JSON.parse(readFileSync(process.env.FAKE_FPL, 'utf8'));
  const hits = {};
  // A wall clock that steps on every reading, when asked (CLOCK_STEP_MS): the
  // way a machine whose clock is corrected in steps behaves, exaggerated.
  const step = Number(process.env.CLOCK_STEP_MS || 0);
  if (step) { const real = Date.now.bind(Date); let off = 0; Date.now = () => { off += step; return real() + off; }; }
  globalThis.fetch = async (url) => {
    // When each request was SENT, on the monotonic clock: the wall clock can
    // step (the owner's WSL machine steps it back ~964 ms every 32 s), and a
    // gap timed on it was read as 280 ms on 2026-10-25 when it was 1.2 s.
    appendFileSync(process.env.FAKE_FPL + '.calls', (performance.timeOrigin + performance.now()) + ' ' + url + '\\n');
    if (cfg.network) throw new TypeError('fetch failed');
    const path = String(url).replace('https://fantasy.premierleague.com/api/', '').replace(/\\/$/, '');
    let r = cfg.routes[path];
    // \`cfg.ranked\`: the overall league as FPL serves it, that many ranked
    // managers in pages of 50 (ids clear of every random id), then pages past
    // the end answered 200, empty, has_next false (measured 2026-11-22).
    if (!r && path.startsWith('leagues-classic/') && cfg.ranked != null) {
      const page = Number(/page_standings=(\\d+)/.exec(path)[1]);
      const first = (page - 1) * 50;
      const n = Math.max(0, Math.min(50, cfg.ranked - first));
      const results = Array.from({ length: n }, (_, k) => ({ entry: 90000000 + first + k + 1, rank: first + k + 1, entry_name: 'ranked' }));
      r = { body: { standings: { has_next: first + n < cfg.ranked, page, results } } };
    }
    if (!r && path.startsWith('leagues-classic/')) r = cfg.standings;
    const m = /^entry\\/(\\d+)(\\/.*)?$/.exec(path);
    if (!r && m) {
      const own = cfg.entries[m[1]];
      const suffix = m[2] || '';
      r = own ? own[suffix] : cfg.fallback ? ((cfg.fallbackFail || {})[suffix] || cfg.fallback[suffix]) : null;
    }
    if (!r) return new Response('{"detail":"Not found."}', { status: 404 });
    if (r.failFirst) {
      hits[path] = (hits[path] || 0) + 1;
      if (hits[path] <= r.failFirst) return new Response(r.failBody ?? 'The game is being updated.', { status: r.failStatus ?? 503 });
    }
    if (r.timeout) throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
    return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body), { status: r.status || 200 });
  };
`)}`;

const base = () => ({ routes: { 'bootstrap-static': { body: BOOTSTRAP }, fixtures: { body: FIXTURES } }, entries: {}, standings: null, fallback: null });

function runCli(dir, name, cfg, args, { gapMs = '0', pollMs = '0', clockStepMs = '0' } = {}) {
  const file = join(dir, `${name}.json`);
  writeFileSync(file, JSON.stringify(cfg));
  const env = { ...process.env, FAKE_FPL: file, FPL_PROBE_UPDATE_POLL_MS: pollMs, FPL_PROBE_TRANSIENT_RETRY_MS: '0', CLOCK_STEP_MS: clockStepMs };
  if (gapMs === null) delete env.FPL_PROBE_REQUEST_GAP_MS; else env.FPL_PROBE_REQUEST_GAP_MS = gapMs;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--import', PRELOAD, PROBE, '--direct', ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => {
      let calls = [];
      try {
        calls = readFileSync(`${file}.calls`, 'utf8').trim().split('\n').filter(Boolean)
          .map((l) => { const [at, url] = l.split(' '); return { at: Number(at), url }; });
      } catch { /* nothing fetched */ }
      resolve({ code, out, calls });
    });
  });
}
const isOk = (out) => /^OK/m.test(out);
const failed = (out) => out.split('\n').filter((l) => /^ {2}- \[/.test(l));
const sampleReads = (calls) => calls.map((c) => c.url).filter((u) => /leagues-classic|\/entry\//.test(u));

test('the sample rotates with the six-hour slot, is fixed within it, and spans top and deep ranks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fpl-sample-rot-'));
  try {
    // Every entry is missing, so nothing is planned: the reads are the point.
    const cfg = { ...base(), standings: standingsOf(['owner', 'bench-boost', 'deep-search', 'free-hit', 'triple-captain-tie']) };
    const later = new Date(Date.parse(FETCHED_AT) + 90 * 60e3).toISOString();
    const nextSlot = new Date(Date.parse(FETCHED_AT) + 6 * 3600e3).toISOString();
    const [a, again, b] = await Promise.all([
      runCli(dir, 'a', cfg, ['--now', FETCHED_AT, '--sample', '12']),
      runCli(dir, 'again', cfg, ['--now', later, '--sample', '12']),
      runCli(dir, 'b', cfg, ['--now', nextSlot, '--sample', '12']),
    ]);
    assert.deepEqual(sampleReads(again.calls), sampleReads(a.calls), 'the same slot reads the same managers');
    assert.notDeepEqual(sampleReads(b.calls), sampleReads(a.calls), 'the next slot reads others');

    const pagesOf = (r) => r.calls.map((c) => /page_standings=(\d+)/.exec(c.url)).filter(Boolean).map((m) => Number(m[1]));
    for (const r of [a, b]) {
      const pages = pagesOf(r);
      assert.equal(pages.length, 3, r.out);
      assert.ok(pages[0] <= 20, `a top-thousand page: ${pages}`);
      assert.ok(pages[2] >= Math.floor(LAST_PAGE / 10) && pages[2] <= LAST_PAGE, `a deep page: ${pages}`);
      // 12 asked: 3 random ids (one from the newest), 2 spares, 9 from the pages.
      const ids = sampleReads(r.calls).filter((u) => /\/entry\/\d+\/$/.test(u)).map((u) => Number(/entry\/(\d+)/.exec(u)[1]));
      assert.ok(ids.some((id) => id >= Math.floor(BOOTSTRAP.total_players * 0.97)), 'one id from the newest 3%: a late joiner');
      assert.ok(r.calls.length <= 2 + 3 + (12 + 2) * 5, 'the requests stay within their printed bound');
      assert.match(r.out, /requests {8}\d+ to FPL for the sample, \d+ in all \(bounded at 76 for the sample\)/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('each upstream kind is UPSTREAM (exit 2), an invariant broken on a real manager is APPLICATION (exit 1), a clean sample exits 0', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fpl-sample-cls-'));
  try {
    // The five GW7 managers: four from the standings, one as the random id.
    const clean = { ...base(), standings: standingsOf(['bench-boost', 'deep-search', 'free-hit', 'triple-captain-tie']), fallback: served('owner') };
    for (const l of ['bench-boost', 'deep-search', 'free-hit', 'triple-captain-tie']) clean.entries[ENTRIES[l].entry.id] = served(l);

    // `--sample 1` reads the pages but picks only the random id, served as
    // the owner fixture; each upstream case breaks one of his reads.
    const one = (fail) => ({ ...base(), standings: standingsOf(['owner']), fallback: served('owner'), fallbackFail: fail });

    // The application case: a week FPL charged more than the replay allows.
    // Alongside it the standings answer 503, so the run has both classes and
    // must still say APPLICATION.
    const tampered = structuredClone(served('owner'));
    const week = tampered['/history'].body.current.find((w) => w.event_transfers > 0) || tampered['/history'].body.current[1];
    week.event_transfers_cost = (week.event_transfers_cost || 0) + 12;
    const app = { ...base(), standings: { status: 503, body: 'down' }, fallback: tampered };

    const save = join(dir, 'saved');
    const summaryFile = join(dir, 'summary.md');
    const cases = {
      clean: [clean, ['--sample', '5']],
      server: [one({ '/history': { status: 503, body: '<html>' } }), ['--sample', '1']],
      timeout: [one({ '/transfers': { timeout: true } }), ['--sample', '1']],
      malformed: [one({ '': { body: '<html>not json</html>' } }), ['--sample', '1']],
      refused: [one({ '/history': { status: 403, body: 'Access Denied' } }), ['--sample', '1']],
      network: [{ ...base(), network: true }, ['--sample', '1']],
      shape: [{ ...base(), routes: { 'bootstrap-static': { body: { detail: 'maintenance' } }, fixtures: { body: FIXTURES } } }, ['--sample', '1']],
      application: [app, ['--sample', '1', '--summary', summaryFile, '--save-failures', save]],
    };
    const runs = Object.fromEntries(await Promise.all(Object.entries(cases)
      .map(async ([name, [cfg, args]]) => [name, await runCli(dir, name, cfg, ['--now', FETCHED_AT, ...args])])));

    assert.equal(runs.clean.code, 0, runs.clean.out);
    assert.match(runs.clean.out, /OK: all 5 sampled managers hold every check\./);
    assert.match(runs.clean.out, /failures {8}application 0 {3}upstream 0/);
    // Paths are visible: the Free Hit manager reads as a revert after playing it.
    assert.match(runs.clean.out, /ok {4}#\d+ +page \d+ .*just played freehit, Free Hit revert/);
    assert.match(runs.clean.out, /coverage {8}free transfers held .* \| just played a chip freehit:1 \| Free Hit revert 1 \|/);

    for (const name of ['server', 'timeout', 'malformed', 'refused', 'network', 'shape']) {
      const r = runs[name];
      assert.equal(r.code, 2, `${name}: ${r.out}`);
      assert.ok(!isOk(r.out), `${name} never says OK`);
      assert.match(r.out, /PROBLEM \(UPSTREAM/, name);
      assert.doesNotMatch(r.out, /\[APPLICATION\]/, name);
    }
    assert.match(runs.server.out, /\[UPSTREAM\] sampled manager \(newest ids, rank \?\) is served: saw entry\/\d+\/history: HTTP 503/);
    assert.match(runs.timeout.out, /\[UPSTREAM\] .*transfers: no answer in 20s/);
    assert.match(runs.malformed.out, /\[UPSTREAM\] .*the body is not JSON/);
    // A refusal ends the sample: nothing is asked after the 403.
    assert.match(runs.refused.out, /\[UPSTREAM\] the sample reads 1 real managers: saw 0 read \(FPL refused entry\/\d+\/history with HTTP 403\)/);
    const at403 = runs.refused.calls.findIndex((c) => /\/history\/$/.test(c.url));
    assert.ok(at403 >= 0 && runs.refused.calls.length <= at403 + 3, 'only reads already in flight with it may follow');
    assert.match(runs.network.out, /fetch failed/);
    assert.match(runs.shape.out, /PROBLEM \(UPSTREAM\): the payloads have the shape the app reads/);
    assert.match(runs.shape.out, /the sample of 1 managers did not run/);

    assert.equal(runs.application.code, 1, runs.application.out);
    assert.match(runs.application.out, /failures {8}application 1 {3}upstream \d+/);
    assert.ok(failed(runs.application.out).some((l) => /\[APPLICATION\] sampled manager #1 .*free-transfer replay reproduces every hit FPL charged/.test(l)));
    assert.ok(failed(runs.application.out).some((l) => /\[UPSTREAM\] the overall league's standings page \d+ is served/.test(l)));
    // What the failure email and the lead get: the class table, and the
    // payloads to replay offline.
    const md = readFileSync(summaryFile, 'utf8');
    assert.match(md, /^### FPL health probe: PROBLEM \(APPLICATION\)/m);
    assert.match(md, /\| APPLICATION \| sampled manager #1 .*free-transfer replay/);
    assert.match(md, /\| 1 \| newest ids \| .* \| FAIL \(team \d+\) \|/);
    const id = /FAIL \(team (\d+)\)/.exec(md)[1];
    assert.ok(existsSync(join(save, 'bootstrap.json')) && existsSync(join(save, id, 'history.json')), 'the failing payloads are saved');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('asked for and not run is never OK: no entries, a missing squad, a refusal', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fpl-sample-unrun-'));
  try {
    const noPicks = { ...base() };
    noPicks.entries['111'] = Object.fromEntries(Object.entries(served('owner')).filter(([k]) => !k.includes('/picks')));
    const [empty, missingSquad, polite] = await Promise.all([
      // Every page answers, every manager is gone.
      runCli(dir, 'empty', { ...base(), standings: standingsOf(['owner']) }, ['--now', FETCHED_AT, '--sample', '3']),
      // The monitored entry, in a live season, with no current picks.
      runCli(dir, 'missingSquad', noPicks, ['--now', FETCHED_AT, '--entry', '111']),
      // FPL refuses the first standings page; the real gap is kept here.
      runCli(dir, 'polite', { ...base(), standings: { status: 429, body: 'slow down' } }, ['--now', FETCHED_AT, '--sample', '3'], { gapMs: null }),
    ]);
    assert.equal(empty.code, 2, empty.out);
    assert.ok(!isOk(empty.out));
    assert.match(empty.out, /\[UPSTREAM\] the sample reads 3 real managers: saw 0 read/);
    assert.match(empty.out, /skip {2}.*: no such entry/);

    assert.equal(missingSquad.code, 2, missingSquad.out);
    assert.ok(!isOk(missingSquad.out));
    assert.match(missingSquad.out, new RegExp(`\\[UPSTREAM\\] entry 111 has a squad for GW${CURRENT}`));

    assert.equal(polite.code, 2, polite.out);
    assert.ok(!isOk(polite.out));
    assert.match(polite.out, /FPL refused leagues-classic\/314\/standings\/\?page_standings=\d+ with HTTP 429/);
    const urls = polite.calls.map((c) => c.url);
    assert.equal(urls.filter((u) => u.includes('leagues-classic')).length, 1, 'nothing more is asked after a 429');
    assert.ok(!urls.some((u) => u.includes('/entry/')));
    for (let i = 1; i < polite.calls.length; i++) {
      assert.ok(polite.calls[i].at - polite.calls[i - 1].at >= 950, `requests at least a second apart: ${polite.calls.map((c) => c.at)}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// FPL's update after a deadline (2026-10-23): GitHub started the run five
// seconds after the GW8 deadline and every manager read came back 503, so
// the run was red and measured nothing. Inside the hour after the most recent
// deadline a 5xx or FPL's update notice is asked again until FPL answers;
// outside it, and for any other failure, nothing changes. The fixture's
// current gameweek (GW6) is given a deadline `ago` ms before the run's clock.
test("FPL's update after a deadline is waited out inside its window, and only there", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fpl-sample-update-'));
  try {
    const OWNER = String(ENTRIES.owner.entry.id);
    const D = Date.parse(FETCHED_AT);
    const withDeadline = (ago) => {
      const b = structuredClone(BOOTSTRAP);
      b.events.find((e) => e.is_current).deadline_time = new Date(D - ago).toISOString().replace('.000Z', 'Z');
      return b;
    };
    // The owner's four reads, each failing its first `n` asks with `fail`.
    const owner = (ago, n, fail = {}) => {
      const cfg = { ...base(), routes: { 'bootstrap-static': { body: withDeadline(ago) }, fixtures: { body: FIXTURES } } };
      cfg.entries[OWNER] = Object.fromEntries(Object.entries(served('owner')).map(([k, v]) => [k, { ...v, failFirst: n, ...fail }]));
      return cfg;
    };
    const ownerReads = (r) => r.calls.filter((c) => new RegExp(`/entry/${OWNER}/`).test(c.url)).length;
    const MIN = 60e3;
    const args = ['--now', FETCHED_AT, '--entry', OWNER];
    const plain503 = { failBody: '<html>503 Service Unavailable</html>' };
    const cases = {
      // The incident: five seconds in, the notice twice on every read.
      fiveSeconds: [owner(5000, 2), args, {}],
      // A plain 503 with no notice, in the window's last minute, is FPL's too.
      lastMinute: [owner(59 * MIN, 1, plain503), args, {}],
      // Through the window's close: still failing then fails as before, and says why.
      outlasted: [owner(60 * MIN - 400, 1000, plain503), args, { pollMs: '50' }],
      // The window has closed, or the deadline is still to come: not waited.
      closed: [owner(60 * MIN, 1000, plain503), args, {}],
      beforeDeadline: [owner(-MIN, 1000, plain503), args, {}],
      // Inside it, a refusal is a refusal.
      refused: [owner(5000, 1000, { failStatus: 403, failBody: 'Access Denied' }), args, {}],
      // FPL's own notice, at HTTP 200 on the bootstrap, before any deadline is known.
      noticeFirst: [{ ...base(), routes: { 'bootstrap-static': { body: BOOTSTRAP, failFirst: 2, failStatus: 200 }, fixtures: { body: FIXTURES } } }, ['--now', FETCHED_AT], {}],
      // The scheduled shape: the owner and a sample, one read at a time.
      sampled: [{ ...owner(5000, 1), standings: standingsOf(['bench-boost']), fallback: served('free-hit') }, [...args, '--sample', '1'], {}],
    };
    const runs = Object.fromEntries(await Promise.all(Object.entries(cases)
      .map(async ([name, [cfg, a, o]]) => [name, await runCli(dir, name, cfg, a, o)])));

    for (const name of ['fiveSeconds', 'lastMinute', 'noticeFirst', 'sampled']) {
      const r = runs[name];
      assert.equal(r.code, 0, `${name}: ${r.out}`);
      assert.ok(isOk(r.out), name);
      assert.match(r.out, /^update {10}FPL was updating /m, name);
    }
    assert.match(runs.fiveSeconds.out, new RegExp(`update {10}FPL was updating after the GW${CURRENT} deadline \\(\\d{4}-[^)]+\\): 4 reads asked again 8 times over [\\d.]+ min; 4 of 4 answered once it ended$`, 'm'));
    assert.equal(ownerReads(runs.fiveSeconds), 4 * 3, 'each read: two notices, then the payload');
    assert.match(runs.lastMinute.out, /4 reads asked again 4 times .*; 4 of 4 answered once it ended$/m);
    assert.match(runs.noticeFirst.out, /update {10}FPL was updating \(it said so at [^)]+\): 1 read asked again 2 times/);
    assert.match(runs.sampled.out, /OK: all 1 sampled managers hold every check\./);
    assert.match(runs.sampled.out, /requests {8}.*, 4 of them asked again while FPL updated$/m);

    const o = runs.outlasted;
    assert.equal(o.code, 2, o.out);
    assert.ok(!isOk(o.out));
    assert.match(o.out, new RegExp(`\\[UPSTREAM\\] the proxy serves entry ${OWNER}: saw entry/${OWNER}[^:]*: HTTP 503; still failing when FPL's update window closed at [^,]+, so this outlasted its routine update`));
    assert.match(o.out, /update {10}.*; 0 of 4 answered once it ended, 4 still failing when its window closed at /);
    assert.ok(ownerReads(o) > 4, 'it did wait');

    for (const name of ['closed', 'beforeDeadline', 'refused']) {
      const r = runs[name];
      assert.equal(r.code, 2, `${name}: ${r.out}`);
      assert.ok(!isOk(r.out), name);
      assert.match(r.out, new RegExp(`\\[UPSTREAM\\] the proxy serves entry ${OWNER}: saw entry/${OWNER}`), name);
      assert.doesNotMatch(r.out, /^update /m, `${name} waited for nothing`);
      // A 503 outside the window is a blip until it has failed three times
      // (TRANSIENT_RETRY_DELAYS_MS); a refusal is never asked again.
      assert.equal(ownerReads(r), name === 'refused' ? 4 : 4 * 3, `${name}: each read asked ${name === 'refused' ? 'once' : 'three times'}`);
    }
    assert.match(runs.refused.out, /HTTP 403/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Request pacing is measured on the monotonic clock, so a wall clock that
// steps cannot shorten it (2026-10-25). Pacing on Date.now(), a clock stepping
// FORWARD between two requests made the probe send them 21 ms apart; stepping
// BACK it stayed polite but looked impolite to a wall-clock measurement (the
// intermittent 280 ms seen on the owner's machine). Exaggerated here: the wall
// clock moves on every reading, forward 1 s or back 0.3 s.
test('requests stay at least a second apart however the wall clock steps', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fpl-sample-clock-'));
  try {
    // Bootstrap, fixtures, then a refused standings page: three paced requests.
    const cfg = { ...base(), standings: { status: 429, body: 'slow down' } };
    const runs = await Promise.all([['steady', '0'], ['forward', '1000'], ['back', '-300']].map(async ([label, step]) =>
      [label, await runCli(dir, label, cfg, ['--now', FETCHED_AT, '--sample', '3'], { gapMs: null, clockStepMs: step })]));
    for (const [label, r] of runs) {
      assert.equal(r.code, 2, `${label}: ${r.out}`);
      assert.equal(r.calls.length, 3, `${label}: bootstrap, fixtures and the refused standings page`);
      for (let i = 1; i < r.calls.length; i++) {
        const gap = r.calls[i].at - r.calls[i - 1].at;
        assert.ok(gap >= 950, `${label}: request ${i + 1} came ${Math.round(gap)} ms after the one before`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------------------- standings that end before total_players (2026-11-22) */

// The 07:32 UTC GitHub probe of 2026-11-22 read 11 managers of 12 and went red
// as UPSTREAM: its deep page, 225810, was drawn up to floor(total_players / 50)
// and FPL's standings ended at page 225,236, so the page answered 200 with no
// rows and has_next false, and its three managers were never candidates.
const pagesOf = (r) => r.calls.map((c) => /page_standings=(\d+)/.exec(c.url)).filter(Boolean).map((m) => Number(m[1]));
const entryIdsOf = (r) => r.calls.map((c) => /\/entry\/(\d+)\/$/.exec(c.url)).filter(Boolean).map((m) => Number(m[1]));
const PAGE_REDRAWS = 3;
// The fixture's league with FPL's counts set: `total` entries, `rankedCount`
// on the latest ranked gameweek, and `listed` managers actually in the
// standings. Every manager is served as the owner fixture.
function league({ total = BOOTSTRAP.total_players, rankedCount = RANKED, listed = rankedCount } = {}) {
  const boot = structuredClone(BOOTSTRAP);
  boot.total_players = total;
  boot.events.filter((e) => e.ranked_count > 0).sort((a, b) => b.id - a.id)[0].ranked_count = rankedCount;
  return { ...base(), routes: { 'bootstrap-static': { body: boot }, fixtures: { body: FIXTURES } }, ranked: listed, fallback: served('owner') };
}

test('2026-11-22 reproduced: total_players past the ranked list no longer costs the sample a page', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fpl-sample-1122-'));
  try {
    // That slot, the total that draws pages 19, 3486 and 225810 (11,316,150 to
    // 11,316,199 do), GW11's ranked_count and the standings' measured end.
    const listed = 11261791;
    const r = await runCli(dir, 'nov22', league({ total: 11316150, rankedCount: 11262007, listed }), ['--now', '2026-11-22T07:31:40.000Z', '--sample', '12']);
    const pages = pagesOf(r);
    assert.ok(pages.every((p) => p <= Math.ceil(listed / 50)), `every page read is a listed page: ${pages}\n${r.out}`);
    assert.match(r.out, /^sample .* 12 asked .* 12 checked$/m, r.out);
    assert.doesNotMatch(r.out, /the sample reads 12 real managers/);
    assert.doesNotMatch(r.out, /\[UPSTREAM\] the overall league's standings page/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a page past the end of the standings is drawn again below it, boundedly, and the sample still says when it falls short', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fpl-sample-end-'));
  try {
    const args = ['--now', FETCHED_AT, '--sample', '12'];
    const full = await runCli(dir, 'full', league(), args);
    assert.equal(full.code, 0, full.out);
    assert.match(full.out, /^sample .* 12 checked$/m);
    const [top, middle, deep] = pagesOf(full);
    assert.equal(pagesOf(full).length, 3);
    const tenth = Math.floor(LAST_PAGE / 10);
    // Where the standings end: just before the deep page (one empty page),
    // halfway down its band (empty pages in a row are likely), and at the
    // band's floor (every redraw lands past the end).
    const ends = { justBefore: deep - 1, halfway: Math.floor((tenth + deep) / 2), floor: tenth };
    const runs = Object.fromEntries(await Promise.all(Object.entries(ends).map(async ([name, end]) => [name, await runCli(dir, name, league({ listed: end * 50 }), args)])));
    const again = await runCli(dir, 'again', league({ listed: ends.halfway * 50 }), args);
    assert.deepEqual(again.calls.map((c) => c.url), runs.halfway.calls.map((c) => c.url), 'the same slot and the same answers read the same pages and managers');

    const outcomes = new Set();
    for (const [name, end] of Object.entries(ends)) {
      const r = runs[name];
      const pages = pagesOf(r);
      const at = `${name}: pages ${pages}\n${r.out}`;
      assert.deepEqual(pages.slice(0, 2), [top, middle], at);
      const tries = pages.slice(2);
      assert.equal(tries[0], deep, at);
      assert.ok(tries.length <= 1 + PAGE_REDRAWS, `at most ${PAGE_REDRAWS} redraws: ${at}`);
      assert.equal(new Set(pages).size, pages.length, `no page is read twice: ${at}`);
      tries.slice(1).forEach((p, k) => assert.ok(p < tries[k] && p >= tenth && p > middle, `each redraw is below the page before it and inside the deep band: ${at}`));
      tries.slice(0, -1).forEach((p) => assert.ok(p > end, `only a page past the end is drawn again: ${at}`));
      const ids = entryIdsOf(r);
      assert.equal(new Set(ids).size, ids.length, `no manager is read twice: ${at}`);
      assert.equal((r.out.match(/past the end of the ranked list/g) || []).length, tries.length - (tries.at(-1) <= end ? 1 : 0), at);
      assert.doesNotMatch(r.out, /\[UPSTREAM\] the overall league's standings page/, `an empty last page is no fault of FPL's: ${at}`);
      if (tries.at(-1) <= end) {
        outcomes.add('recovered');
        assert.equal(r.code, 0, at);
        assert.match(r.out, /^sample .* 12 checked$/m, at);
        assert.match(r.out, new RegExp(`standings page ${tries.at(-2)}: past the end of the ranked list, read page ${tries.at(-1)} instead`), at);
      } else {
        outcomes.add('exhausted');
        assert.equal(r.code, 2, at);
        assert.ok(!isOk(r.out), at);
        assert.match(r.out, /no redraw left/, at);
        assert.match(r.out, /\[UPSTREAM\] the sample reads 12 real managers: saw 11 read \(0 empty, 0 unreadable, 1 standings page past the end with no redraw left\)/, at);
      }
    }
    assert.ok(runs.justBefore.code === 0 && pagesOf(runs.justBefore).length === 4, `one empty page, one redraw, a full sample: ${runs.justBefore.out}`);
    assert.deepEqual([...outcomes].sort(), ['exhausted', 'recovered'], 'both endings are exercised');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('one dropped connection, timeout or 5xx outside the update window is asked again, and the run passes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fpl-sample-blip-'));
  try {
    const blip = (fail) => ({ ...base(), routes: { 'bootstrap-static': { body: BOOTSTRAP, failFirst: 1, ...fail }, fixtures: { body: FIXTURES } } });
    const runs = {
      server: await runCli(dir, 'server', blip({ failStatus: 502, failBody: '<html>502 Bad Gateway</html>' }), ['--now', FETCHED_AT, '--entry', 'none']),
      twice: await runCli(dir, 'twice', { ...base(), routes: { 'bootstrap-static': { body: BOOTSTRAP, failFirst: 2, failStatus: 503, failBody: 'down' }, fixtures: { body: FIXTURES } } }, ['--now', FETCHED_AT, '--entry', 'none']),
    };
    for (const [name, r] of Object.entries(runs)) {
      assert.equal(r.code, 0, `${name}: ${r.out}`);
      assert.match(r.out, /transient: bootstrap-static: HTTP 50\d; asked again/, name);
    }
    assert.equal(runs.twice.calls.filter((c) => /bootstrap-static/.test(c.url)).length, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an empty page that says more follow, a page with no results and a refused page stay UPSTREAM failures, never redrawn', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'fpl-sample-bad-page-'));
  try {
    const cases = {
      moreFollow: { body: { standings: { has_next: true, results: [] } } },
      noNext: { body: { standings: { results: [] } } },
      noResults: { body: { standings: { has_next: false } } },
      down: { status: 503, body: 'down' },
    };
    const runs = Object.fromEntries(await Promise.all(Object.entries(cases).map(async ([name, standings]) => [name,
      await runCli(dir, name, { ...base(), standings, fallback: served('owner') }, ['--now', FETCHED_AT, '--sample', '1'])])));
    for (const [name, r] of Object.entries(runs)) {
      assert.equal(r.code, 2, `${name}: ${r.out}`);
      assert.ok(!isOk(r.out), name);
      assert.equal(pagesOf(r).length, name === 'down' ? 3 * 3 : 3, `${name}: each page read ${name === 'down' ? 'three times, a 503 being a blip until then' : 'once'}, none drawn again`);
      assert.doesNotMatch(r.out, /past the end/, name);
      assert.equal(failed(r.out).filter((l) => /\[UPSTREAM\] the overall league's standings page \d+ is served/.test(l)).length, 3, `${name}: ${r.out}`);
    }
    assert.match(runs.moreFollow.out, /standings page \d+ is served: saw an empty page that says more pages follow/);
    assert.match(runs.noNext.out, /standings page \d+ is served: saw an empty page that says more pages follow/);
    assert.match(runs.noResults.out, /standings page \d+ is served: saw no standings\.results array/);
    assert.match(runs.down.out, /standings page \d+ is served: saw .*503/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
