// The pure half of the coverage runner: reading Node's LCOV coverage report
// (every module instance of a file merged into one row), reading the TAP
// pass/fail summary, and judging each area against its floor. Split out of
// run.mjs so node:test can feed it canned output
// (tests/static/coverage-floors.test.mjs) without running the whole unit
// estate under coverage.
import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Area -> path prefix used to bucket per-file rows.
export const AREAS = [
  ['arena', 'apps/arena/'],
  ['football-h2h', 'apps/football-h2h/'],
  ['fpl-planner', 'apps/fpl-planner/'],
  ['gym-tracker', 'apps/gym-tracker/'],
  ['maptap-rivals', 'apps/maptap-rivals/'],
  ['mario-kart', 'apps/mario-kart/'],
  ['rising-shows', 'apps/rising-shows/'],
  ['trip-planner', 'apps/trip-planner/'],
  ['netlify-functions', 'netlify/'],
  ['sync-system', 'sync-system/'],
  ['site-shared', 'assets/'],
];

/**
 * The top-level test counts from the TAP stream. The last value printed wins:
 * the run's own summary comes after every subtest.
 */
export function parseTapSummary(out) {
  const summary = {};
  for (const line of out.split('\n')) {
    const m = /^# (tests|pass|fail|skipped|todo) (\d+)/.exec(line);
    if (m) summary[m[1]] = Number(m[2]);
  }
  return summary;
}

/**
 * Every failing test in the TAP stream, as { name, error, location }.
 *
 * The runner used to print only a COUNT: the scheduled run of 2026-09-14
 * reported "FAIL: 2 test(s) failed under coverage" and nothing else, so the two
 * tests could not even be named without re-running the estate. `not ok` lines
 * with a TODO directive are known-defect quarantines, not failures.
 */
export function parseTapFailures(out) {
  const lines = String(out).split('\n');
  const failures = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)not ok \d+ - (.*)$/.exec(lines[i]);
    if (!m || /#\s*TODO\b/i.test(m[2])) continue;
    let error = '';
    let location = '';
    for (let j = i + 1; j < lines.length && j < i + 60; j++) {
      const l = lines[j];
      if (/^\s*(not )?ok \d+ - /.test(l) || /^\s*# Subtest: /.test(l)) break;
      const loc = /^\s*location: '(.*)'\s*$/.exec(l);
      if (loc && !location) location = loc[1];
      const err = /^\s*error: (.*)$/.exec(l);
      if (err && !error) {
        error = err[1].trim();
        // A multi-line YAML scalar (`|-`) carries the message on the next line.
        if (/^[|>][-+]?$/.test(error)) error = String(lines[j + 1] || '').trim();
        error = error.replace(/^'(.*)'$/, '$1');
      }
      if (/^\s*\.\.\.\s*$/.test(l)) break;
    }
    failures.push({ name: m[2].trim(), error, location });
  }
  return failures;
}

const addHits = (map, key, hits) => map.set(key, (map.get(key) ?? 0) + (hits > 0 ? hits : 0));

// Percentage of keys hit at least once. An empty set is 100%, the way Node's
// own coverage summary reports a file with no functions or no branches.
function percentHit(map) {
  let hit = 0;
  for (const v of map.values()) if (v > 0) hit++;
  return map.size === 0 ? 100 : (hit / map.size) * 100;
}

/**
 * Per-file coverage rows `{ file, line, branch, funcs }` (percentages) from an
 * LCOV report, with every record for the same file MERGED.
 *
 * WHY LCOV AND NOT THE TAP TABLE (2026-09-14). Node's per-file coverage table
 * credits ONE module instance per file path. A test that loads a fresh copy of
 * a module through a query string, the way
 * sync-system/tests/sync-account-boundary.test.mjs gives every test its own
 * engine with `import(`${ENGINE}?page=${n}`)`, creates a second instance of
 * the same file, and every line that ran only through that instance was
 * reported as uncovered: storage-sync-robust.js read 59.61% and failed the
 * sync-system floor for lines its tests do run. The LCOV reporter writes one
 * SF record PER INSTANCE (same path each time, the query is dropped), each
 * with its own hits, so the truth is their union:
 *
 * - lines: covered if ANY instance hit it; the total is the union of DA line
 *   numbers (not the sum of LF, which would count a line once per instance).
 * - functions: merged by (name, line), hit if any instance called it. V8
 *   lists a different set of functions per instance (an inner function
 *   appears only once its parent was compiled), and Node names an unnamed
 *   function `anonymous_<index into that instance's list>`, so one anonymous
 *   function carries a different name in each instance. Measured on
 *   storage-sync-robust.js (2026-09-14): 49 instances, 163 to 182 FN records
 *   each, 307 distinct name@line keys over 186 distinct lines. Unnamed
 *   functions are therefore keyed by (line, ordinal among the unnamed
 *   functions on that line), which is approximate when two share a line.
 * - branches: APPROXIMATE across instances. Node's reporter numbers a BRDA
 *   block with a running index over that instance's own branch list (the
 *   branch field is always 0), so the literal key names different branches in
 *   different instances. They are merged by (line, ordinal within that line)
 *   instead, which lines up whenever instances report the same ranges on a
 *   line; but V8 lists only the ranges an instance produced (BRF ran from 216
 *   to 775 across storage-sync-robust.js's instances), so two instances can
 *   disagree about what a line holds.
 *
 * Floors are enforced on LINE % only (evaluateAreas), never on branch or
 * function %, so neither approximation can move a floor verdict.
 *
 * SF paths are relative to the runner's cwd and can climb with `../`; they are
 * resolved against `repoRoot` and keyed repo-relative with forward slashes
 * (`sync-system/storage-sync-robust.js`), which is what AREAS, isTestFile and
 * the unmeasured-file inventory compare against.
 */
export function parseLcov(text, repoRoot) {
  const merged = new Map();   // file -> { lines, funcs, branches }: key -> summed hits
  let rec = null;             // the SF record being read
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('SF:')) {
      const file = path.relative(repoRoot, path.resolve(repoRoot, line.slice(3))).split(path.sep).join('/');
      if (!merged.has(file)) merged.set(file, { lines: new Map(), funcs: new Map(), branches: new Map() });
      rec = { m: merged.get(file), fnKeys: new Map(), anonymousOnLine: new Map(), branchesOnLine: new Map() };
      continue;
    }
    if (!rec) continue;
    if (line === 'end_of_record') { rec = null; continue; }
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const tag = line.slice(0, colon);
    const body = line.slice(colon + 1);
    if (tag === 'DA') {
      const [n, hits] = body.split(',');
      addHits(rec.m.lines, Number(n), Number(hits));
    } else if (tag === 'FN') {
      // FN:<line>,<name>. Node writes every FN before the FNDA lines, in the
      // same order, so a name that occurs twice in a record pairs by order.
      const comma = body.indexOf(',');
      const fnLine = body.slice(0, comma);
      const name = body.slice(comma + 1);
      let key = `${name}@${fnLine}`;
      if (/^anonymous_\d+$/.test(name)) {
        const ordinal = rec.anonymousOnLine.get(fnLine) ?? 0;
        rec.anonymousOnLine.set(fnLine, ordinal + 1);
        key = `(anonymous)@${fnLine}#${ordinal}`;
      }
      if (!rec.fnKeys.has(name)) rec.fnKeys.set(name, []);
      rec.fnKeys.get(name).push(key);
      addHits(rec.m.funcs, key, 0);
    } else if (tag === 'FNDA') {
      // FNDA:<hits>,<name>
      const comma = body.indexOf(',');
      const key = rec.fnKeys.get(body.slice(comma + 1))?.shift();
      if (key != null) addHits(rec.m.funcs, key, Number(body.slice(0, comma)));
    } else if (tag === 'BRDA') {
      // BRDA:<line>,<block>,<branch>,<taken>; <taken> is '-' when never evaluated.
      const [brLine, , , taken] = body.split(',');
      const ordinal = rec.branchesOnLine.get(brLine) ?? 0;
      rec.branchesOnLine.set(brLine, ordinal + 1);
      addHits(rec.m.branches, `${brLine}#${ordinal}`, taken === '-' ? 0 : Number(taken));
    }
  }
  return [...merged].map(([file, m]) => ({
    file, line: percentHit(m.lines), branch: percentHit(m.branches), funcs: percentHit(m.funcs),
  }));
}

// Not measured: test code (including the rules harness under
// apps/arena/tests-rules/, which `tests?/` alone did not match) and vendored
// third-party code, the same trees run.mjs's INVENTORY_SKIP leaves out of the
// unmeasured inventory. Both used to be counted into their area's floor.
export const isTestFile = (f) =>
  /(^|\/)tests?(-rules)?\//.test(f) || /\.test\.(js|cjs|mjs)$/.test(f) || /(^|\/)e2e\//.test(f)
  || /tests\/(helpers|fixtures)\//.test(f) || /(^|\/)vendor\//.test(f);

export function aggregate(list) {
  const w = list.reduce((a, r) => a + r.lines, 0) || 1;
  const wavg = (k) => list.reduce((a, r) => a + r[k] * r.lines, 0) / w;
  return { files: list.length, line: wavg('line'), branch: wavg('branch'), funcs: wavg('funcs') };
}

/**
 * Judge every area against its floor. `srcRows` are source-file rows that
 * already carry `lines` (on-disk line count, the weighting).
 *
 * Returns one entry per area that has a report row (`stats` is null for a
 * floored area that measured nothing), plus `failures`: a human-readable
 * reason for every floor that is not met. The floor is compared with the LINE
 * percentage only.
 *
 * An area with a floor and NO measured rows is a failure, not a skip
 * (2026-09-12 audit C-3). Skipping it is how a parser or output-format change
 * would turn the floors job green while it enforced nothing. Only an area
 * with no floor at all (mario-kart, see run.mjs) may measure nothing.
 */
export function evaluateAreas(srcRows, floors, areas = AREAS) {
  const results = [];
  const failures = [];
  if (!srcRows.length) {
    failures.push('the LCOV coverage report parsed to zero source rows: nothing was measured, so no floor was enforced');
  }
  for (const [area, prefix] of areas) {
    const list = srcRows.filter((r) => r.file.startsWith(prefix));
    const floor = floors[area];
    if (!list.length) {
      if (floor == null) continue;
      failures.push(`${area}: no measured source files, so its floor of ${floor} was not checked `
        + '(a broken parse or a changed coverage format looks exactly like this)');
      results.push({ area, stats: null, floor, ok: false });
      continue;
    }
    const stats = aggregate(list);
    const ok = floor == null || stats.line >= floor;
    if (!ok) failures.push(`${area}: line coverage ${stats.line.toFixed(2)} is below its floor of ${floor}`);
    results.push({ area, stats, floor, ok });
  }
  return { results, failures };
}

const SUMMARY_FIELDS = ['tests', 'pass', 'fail', 'skipped', 'todo'];

/**
 * Everything that makes a set of shard manifests incomplete. Any entry means
 * no coverage verdict can be given: a missing shard is less coverage, and
 * would read as a lower or even passing number. `total` comes from the caller
 * and not from the manifests, so a lost artifact cannot shrink what is expected.
 */
export function shardProblems(manifests, expectedFiles, total) {
  const problems = [];
  const seen = new Set();
  for (const m of manifests) {
    if (m.total !== total) problems.push(`shard ${m.shard}: it was run as one of ${m.total}, expected ${total}`);
    if (seen.has(m.shard)) problems.push(`shard ${m.shard}: reported twice`);
    seen.add(m.shard);
    if (!m.sha) problems.push(`shard ${m.shard}: its manifest names no commit`);
    if (!Number.isInteger(m.rawFiles) || m.rawFiles < 1 || m.foundRawFiles !== m.rawFiles) {
      problems.push(`shard ${m.shard}: its raw coverage is missing or incomplete (${m.foundRawFiles ?? 0} of ${m.rawFiles ?? '?'} files)`);
    }
    for (const k of SUMMARY_FIELDS) {
      if (!Number.isInteger(m.summary && m.summary[k])) problems.push(`shard ${m.shard}: its test summary has no ${k} count`);
    }
  }
  for (let i = 1; i <= total; i++) if (!seen.has(i)) problems.push(`shard ${i}: no result (its artifact is missing)`);
  const shas = new Set(manifests.map((m) => m.sha));
  if (shas.size > 1) problems.push(`the shards ran on different commits: ${[...shas].join(', ')}`);
  const expected = new Set(expectedFiles);
  const ranIn = new Map();
  for (const m of manifests) {
    for (const f of m.files || []) {
      if (!expected.has(f)) problems.push(`shard ${m.shard}: ran ${f}, which is not in the test estate`);
      if (ranIn.has(f)) problems.push(`${f}: ran in shards ${ranIn.get(f)} and ${m.shard}`);
      ranIn.set(f, m.shard);
    }
  }
  for (const f of expectedFiles) if (!ranIn.has(f)) problems.push(`${f}: ran in no shard`);
  return problems;
}

/**
 * One result from complete shards, without the coverage: counts add up,
 * failures are kept, and any shard that failed fails the merge. The coverage
 * comes from replayRawCoverage.
 */
export function mergeShards(manifests) {
  const ordered = [...manifests].sort((a, b) => a.shard - b.shard);
  const summary = Object.fromEntries(SUMMARY_FIELDS.map((k) => [k, ordered.reduce((n, m) => n + m.summary[k], 0)]));
  return {
    summary,
    failures: ordered.flatMap((m) => m.failures || []),
    code: ordered.some((m) => m.code !== 0) ? 1 : 0,
    fileTimes: ordered.map((m) => `#### Shard ${m.shard} of ${m.total}\n\n${String(m.fileTimes || '').trim()}`).join('\n\n'),
  };
}

/** Raw V8 files keep only this repo's modules: the rest is Node's own code and temp copies. */
export async function keepRepoCoverage(dir, root) {
  const prefix = `file://${root}/`;
  const names = (await readdir(dir)).filter((n) => n.startsWith('coverage-') && n.endsWith('.json'));
  for (const name of names) {
    const file = path.join(dir, name);
    const raw = JSON.parse(await readFile(file, 'utf8'));
    raw.result = raw.result.filter((r) => r.url.startsWith(prefix));
    await writeFile(file, JSON.stringify(raw));
  }
  return names.length;
}

const REPLAY_ENTRY = fileURLToPath(new URL('./replay-entry.mjs', import.meta.url));

/** The LCOV Node writes for the raw coverage of every shard, merged by Node itself. */
export async function replayRawCoverage(rawDirs, expectedFiles, cwd, workDir) {
  await mkdir(workDir, { recursive: true });
  const out = path.join(workDir, 'merged.lcov');
  await rm(out, { force: true });
  const code = await new Promise((resolve) => {
    const child = spawn(process.execPath, ['--test', '--experimental-test-coverage', '--test-reporter=lcov', `--test-reporter-destination=${out}`, REPLAY_ENTRY], {
      cwd,
      stdio: 'inherit',
      env: { ...process.env, NODE_OPTIONS: '', NODE_V8_COVERAGE: undefined, NODE_TEST_CONTEXT: undefined, COVERAGE_REPLAY_SOURCES: JSON.stringify(rawDirs), COVERAGE_REPLAY_EXPECT: String(expectedFiles) },
    });
    child.on('close', resolve);
  });
  if (code !== 0) throw new Error(`replaying the raw coverage failed (exit ${code})`);
  return readFile(out, 'utf8');
}
