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
