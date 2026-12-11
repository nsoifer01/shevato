// Private trip data stays out of this public repository.
//
// Trip Planner test fixtures used to be built from a real trip export, so the
// repository carried a real itinerary: hotels, dates, a home airport and
// booking references. They are synthetic now. This guard keeps them that way
// without holding any private value itself:
//   1. no tracked file is a Trip Planner export (trip-planner-*.json, the name
//      assets/js/json-file.js exportFilename() gives every download) or sits
//      in a .private/ folder, the local place for real trip files;
//   2. every acceptance fixture says "synthetic", and so does the trip
//      fixture they import onto, so a real export dropped in their place
//      fails here instead of being committed.
// The values themselves (hotel names, booking codes) live in a denylist
// outside the repository, checked by the optional pre-commit hook
// scripts/hooks/private-data-guard.sh (root README, "Private data").

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FIX = join(ROOT, 'apps/trip-planner/tests/fixtures');

function trackedFiles() {
  try {
    return execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
  } catch {
    return null;
  }
}

test('no tracked file is a Trip Planner export or lives in a .private/ folder', (t) => {
  const files = trackedFiles();
  if (!files) { t.diagnostic('git unavailable: tracked-file check skipped'); return; }
  const exports = files.filter(f => /(^|\/)trip-planner-[^/]*\.json$/.test(f));
  const privateDir = files.filter(f => /(^|\/)\.private\//.test(f));
  assert.deepEqual(exports, [], 'Trip Planner exports are personal data: keep them in a .private/ folder');
  assert.deepEqual(privateDir, [], '.private/ holds real trip files and is never committed');
});

test('every acceptance fixture is marked synthetic', () => {
  const dir = join(FIX, 'acceptance');
  const names = readdirSync(dir).filter(n => !n.startsWith('.'));
  assert.ok(names.length >= 5, `expected the acceptance fixtures, found ${names.length}`);
  for (const name of names) {
    assert.match(readFileSync(join(dir, name), 'utf8'), /synthetic/i, `${name} carries no "synthetic" marker`);
  }
});

test('the trip the acceptance fixtures import onto is marked synthetic', () => {
  const trip = JSON.parse(readFileSync(join(FIX, 'synthetic-40-day-trip.json'), 'utf8'));
  assert.match(trip._fixture, /^Synthetic\b/);
  assert.match(trip.trip.name, /synthetic/i);
});

// The CI half (--range) in a throwaway repository with an invented denylist.
// A range git cannot read (a base that is not fetched, or ids that a history
// rewrite replaced) used to print "nothing ... matches" and pass, having
// checked nothing; it must fail instead.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';

function guardRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'pdg-'));
  const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  writeFileSync(join(dir, 'a.txt'), 'hello\n');
  git('add', '.'); git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  const deny = join(mkdtempSync(join(tmpdir(), 'pdg-list-')), 'deny.txt');
  writeFileSync(deny, 'Zebra Lagoon Inn\n');
  const run = (range, env = {}) => spawnSync('sh', [join(ROOT, 'scripts/hooks/private-data-guard.sh'), '--range', range],
    { cwd: dir, encoding: 'utf8', env: { ...process.env, SHEVATO_PRIVATE_DENYLIST: deny, ...env } });
  return { dir, git, base, run };
}

test('guard --range: a clean range passes and a denylisted addition fails', () => {
  const { dir, git, base, run } = guardRepo();
  writeFileSync(join(dir, 'b.txt'), 'nothing private\n');
  git('add', '.'); git('commit', '-q', '-m', 'clean');
  assert.equal(run(`${base}...${git('rev-parse', 'HEAD')}`).status, 0);
  writeFileSync(join(dir, 'c.txt'), 'stay at the zebra lagoon inn\n');
  git('add', '.'); git('commit', '-q', '-m', 'leak');
  const r = run(`${base}...${git('rev-parse', 'HEAD')}`);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /c\.txt adds 1 line/);
  assert.doesNotMatch(r.stdout + r.stderr, /zebra lagoon/i, 'the matched value is never printed');
});

test('guard --range: a range git cannot read fails instead of passing unchecked', () => {
  const { git, base, run } = guardRepo();
  const missing = 'f'.repeat(40);
  for (const range of [`${missing}...${git('rev-parse', 'HEAD')}`, `${base}...${missing}`, 'not-a-range']) {
    const r = run(range);
    assert.notEqual(r.status, 0, `${range} must not pass`);
    assert.doesNotMatch(r.stdout, /nothing in .* matches/, `${range} must not claim it checked anything`);
  }
});
