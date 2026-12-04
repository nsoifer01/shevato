// A precached script is only usable offline if every same-origin module it
// imports (transitively) is precached too: a module whose import cannot be
// fetched does not run at all. The app tests check what index.html links;
// nothing checked what those scripts import. Found 2026-12-04, when
// firebase-config.js gained an import of assets/js/account-security-core.mjs:
// Trip Planner's worker precached firebase-config.js without it, and without
// three older imports (cross-tab-channel, firebase-emulator-flag,
// sync-helpers), so a first visit followed by an offline load lost auth and
// sync.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const WORKERS = ['apps/trip-planner/sw.js', 'apps/gym-tracker/sw.js'];
const IMPORT = /(?:^|\n)\s*(?:import|export)\s[^;]*?from\s*['"](\.{1,2}\/[^'"]+)['"]|(?:^|\n)\s*import\s*['"](\.{1,2}\/[^'"]+)['"]/g;

export function missingImports(workerPath) {
  const dir = dirname(join(REPO, workerPath));
  const src = readFileSync(join(REPO, workerPath), 'utf8');
  const precached = new Set([...src.matchAll(/['"](\.{1,2}\/[^'"\s]+)['"]/g)].map((m) => normalize(join(dir, m[1].split('?')[0]))));
  const todo = [...precached].filter((p) => /\.m?js$/.test(p));
  const seen = new Set();
  const missing = [];
  while (todo.length) {
    const file = todo.pop();
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    for (const m of readFileSync(file, 'utf8').matchAll(IMPORT)) {
      const target = normalize(join(dirname(file), (m[1] || m[2]).split('?')[0]));
      if (!precached.has(target)) missing.push(`${relative(REPO, target)} (imported by ${relative(REPO, file)})`);
      todo.push(target);
    }
  }
  return [...new Set(missing)].sort();
}

for (const worker of WORKERS) {
  test(`${worker}: every module a precached script imports is precached too`, () => {
    assert.deepEqual(missingImports(worker), []);
  });
}

test('the scan follows imports: it finds a module only reachable through another one', () => {
  // storage-sync-robust.js is precached by Trip Planner and imports
  // sync-helpers.mjs; the scan must reach it (a scan that matched nothing
  // would pass vacuously).
  const src = readFileSync(join(REPO, 'sync-system/storage-sync-robust.js'), 'utf8');
  assert.ok([...src.matchAll(IMPORT)].some((m) => (m[1] || m[2]) === './sync-helpers.mjs'));
});
