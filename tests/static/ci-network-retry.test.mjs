// A workflow command that reaches a service we do not control goes through
// scripts/retry.sh (2026-12-04). One dropped connection, timeout or 5xx from
// IMDb's dataset host, GitHub's git or release endpoints, or Playwright's
// browser download used to end the run red, and said nothing about our code.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RETRY = join(REPO_ROOT, 'scripts', 'retry.sh');
const WORKFLOWS = join(REPO_ROOT, '.github', 'workflows');

// Commands that are safe to repeat and reach the network.
const NETWORK = /\b(curl\s|git (fetch|push|pull|clone)\b|gh release upload\b|playwright install\b)/;
// The one deliberate exception: the production rebuild hook, a POST that
// starts a Netlify build, so a retry could start two. Its step is red on
// purpose whenever it runs (tmdb-age).
const EXCEPT = /curl -fsS -X POST -d '\{\}' "\$REBUILD_HOOK"/;

test('every network command in a workflow runs through scripts/retry.sh', () => {
  const bare = [];
  for (const file of readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f))) {
    readFileSync(join(WORKFLOWS, file), 'utf8').split('\n').forEach((line, i) => {
      if (/^\s*#/.test(line) || !NETWORK.test(line) || EXCEPT.test(line)) return;
      if (!/retry\.sh"?\s/.test(line)) bare.push(`${file}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(bare, []);
});

test('retry.sh repeats a failing command until it succeeds, then gives up with its exit code', () => {
  const dir = mkdtempSync(join(tmpdir(), 'retry-sh-'));
  try {
    const count = join(dir, 'count');
    const env = { ...process.env, RETRY_DELAYS: '0 0 0' };
    execFileSync(RETRY, ['bash', '-c', `echo x >> "${count}"; [ "$(wc -l < "${count}")" -ge 3 ]`], { env, stdio: 'pipe' });
    assert.equal(readFileSync(count, 'utf8').split('\n').filter(Boolean).length, 3, 'succeeded on the third attempt');
    rmSync(count);
    const out = spawnSync(RETRY, ['bash', '-c', `echo x >> "${count}"; exit 7`], { env, encoding: 'utf8' });
    assert.equal(out.status, 7, 'the last exit code, not a generic failure');
    assert.equal(readFileSync(count, 'utf8').split('\n').filter(Boolean).length, 4, 'one attempt plus one per delay');
    assert.match(out.stderr, /failed 4 times, last exit 7/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the refresh pull request is opened at most once, however often the attempt is retried', () => {
  const yml = readFileSync(join(WORKFLOWS, 'refresh-rising-shows.yml'), 'utf8');
  const fn = yml.slice(yml.indexOf('open_pr() {'), yml.indexOf('echo "Opened $PR"'));
  assert.ok(fn.indexOf('gh pr list --head "$BRANCH" --state open') < fn.indexOf('gh pr create'), 'asks for an open one first');
  assert.match(fn, /return "\$\{PIPESTATUS\[0\]\}"/, "gh's own exit status, not tail's");
});

test('the rules job downloads firebase-tools and the emulator jar up front, retried, at the harness pin', async () => {
  const { FIREBASE_TOOLS_VERSION } = await import('../../apps/arena/tests-rules/emulator-harness.mjs');
  const yml = readFileSync(join(WORKFLOWS, 'ci.yml'), 'utf8');
  assert.ok(yml.includes(`run: scripts/retry.sh npx -y firebase-tools@${FIREBASE_TOOLS_VERSION} setup:emulators:firestore`), 'the retried download step, at the pin');
  assert.ok(yml.includes(`key: arena-rules-firebase-tools-${FIREBASE_TOOLS_VERSION}`), 'the cache key names the same pin');
  assert.ok(yml.indexOf('- name: Fetch firebase-tools and the emulator jar') < yml.indexOf('- name: Run the rules suite against the emulator'), 'before the suite');
});
