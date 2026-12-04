// The pull-request pipeline's invariants (.github/workflows/ci.yml).
//
// Each assertion below is a property whose loss would not show up as a red
// run: it would show up as a green one that means less. A required check that
// silently stops being required, a job that skips and reads as passing, a
// step that fails quietly, a second workflow re-running the estate. None of
// them breaks a build, which is exactly why they are pinned here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const CI = readFileSync(join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');

// Top-level jobs as { id: block text }, from the two-space-indented keys under
// `jobs:`. No YAML dependency; the workflow is hand-written and regular.
function jobs(yaml) {
  const body = yaml.slice(yaml.indexOf('\njobs:\n') + '\njobs:\n'.length);
  const out = {};
  let id = null;
  for (const line of body.split('\n')) {
    const m = /^ {2}([a-z][a-z0-9-]*):\s*$/.exec(line);
    if (m) { id = m[1]; out[id] = ''; continue; }
    if (id) out[id] += `${line}\n`;
  }
  return out;
}
const J = jobs(CI);
const ifOf = (id) => {
  const m = /^ {4}if:\s*(.+)$/m.exec(J[id] || '');
  return m ? m[1].trim() : null;
};

// Branch protection's required contexts. These strings are the contract.
const REQUIRED = ['lint', 'test', 'browser', 'rules'];

test('every required status check is a job in ci.yml', () => {
  for (const id of REQUIRED) assert.ok(J[id] !== undefined, `job "${id}" is required by branch protection`);
});

test('the pipeline runs on every pull request and every push to master, unfiltered', () => {
  const on = CI.slice(CI.indexOf('\non:'), CI.indexOf('\njobs:'));
  assert.match(on, /^ {2}pull_request:\s*$/m);
  assert.match(on, /^ {2}push:\n {4}branches: \[master\]$/m);
  assert.doesNotMatch(on, /paths(-ignore)?:/,
    'a path filter makes a required check report nothing, which blocks every unrelated pull request forever');
});

test('a gated job is skipped only when plan positively decided the tree already passed', () => {
  // Skipped required checks read as PASSING, so a gate that skips on anything
  // other than a successful "already tested" answer would wave a pull request
  // through untested. The only skip path: a push, plan succeeded, run=false.
  const GATE = "${{ !cancelled() && (github.event_name != 'push' || needs.plan.result != 'success' || needs.plan.outputs.run == 'true') }}";
  for (const id of ['lint', 'test-shard', 'test-budgets', 'browser-shard', 'rules-shard']) {
    assert.equal(ifOf(id), GATE, `job "${id}" must use the fail-open gate`);
    assert.match(J[id], /^ {4}needs: plan$/m, `job "${id}" reads plan's answer`);
  }
  assert.equal(ifOf('plan'), "github.event_name == 'push'", 'plan only ever runs for a push');
});

test('each required verdict runs whatever happened to its shards', () => {
  for (const [verdict, shards] of [['test', 'test-shard'], ['browser', 'browser-shard'], ['rules', 'rules-shard']]) {
    assert.equal(ifOf(verdict), 'always()',
      `without always() a failed or cancelled ${shards} leaves the required check SKIPPED, which reads as passing`);
    assert.match(J[verdict], new RegExp(`SHARDS: \\$\\{\\{ needs\\.${shards}\\.result \\}\\}`));
    assert.match(J[verdict], /"\$SHARDS" != success/);
  }
});

test('nothing in the gate is allowed to fail quietly', () => {
  // The KEY, not the phrase: the workflow's comments explain why it is absent.
  const keys = CI.split('\n').filter((l) => /^\s*continue-on-error:/.test(l));
  assert.deepEqual(keys, [], 'a step whose failure is ignored changes what a green run means');
});

test('superseded pull-request runs are cancelled; master runs never are', () => {
  assert.match(CI, /^ {2}cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}$/m);
});

test('browser shards run in CI mode, where a precondition skip is a failure', () => {
  assert.match(J['browser-shard'], /BROWSER_TEST_CI: '1'/);
  assert.match(J['browser-shard'], /--shard=\$\{\{ matrix\.shard \}\}\/\$\{\{ strategy\.job-total \}\}/,
    'the shard total comes from the matrix itself, so it cannot drift from the shard list');
});

test('every job has a timeout shorter than GitHub\'s six-hour default', () => {
  for (const [id, block] of Object.entries(J)) {
    if (/^ {4}uses:/m.test(block)) continue; // a called workflow sets its own
    const m = /^ {4}timeout-minutes: (\d+)$/m.exec(block);
    assert.ok(m, `job "${id}" has no timeout-minutes`);
    assert.ok(Number(m[1]) <= 45, `job "${id}" timeout ${m[1]} is not a real bound`);
  }
});

test('the unit job reports each test file\'s cost against the per-file bound, on every outcome', () => {
  // --test-timeout bounds whole files. PR #542 took it for a per-test bound,
  // and nothing showed how close any file ran until the weekly coverage job
  // killed two (2026-09-14).
  assert.match(J['test-shard'], /--test-reporter=\.\/scripts\/test-file-times\.mjs --test-reporter-destination=unit-file-times\.md/);
  const summarize = J['test-shard'].slice(J['test-shard'].indexOf('- name: Summarize results'));
  assert.match(summarize, /^ {8}if: always\(\)$/m);
  assert.match(summarize, /unit-file-times\.md \| tee -a "\$GITHUB_STEP_SUMMARY"/);
});

test('the retired per-suite workflows stay retired', () => {
  // Four workflows used to gate a pull request, each with its own broken
  // "already tested?" guard. A second copy of any of them would run the same
  // suites twice and could disagree with this one.
  for (const f of ['test.yml', 'lint.yml', 'browser-tests.yml', 'arena-rules.yml', 'cross-browser.yml']) {
    assert.equal(existsSync(join(REPO_ROOT, '.github/workflows', f)), false, `${f} was folded into ci.yml / scheduled.yml`);
  }
});

// 2026-10-17: the unit estate runs as two cost-packed halves of `npm test`
// (scripts/test-shard.mjs), with the share total taken from the matrix, as the
// browser shards do, so adding a half can never leave files no half runs.
test('the unit halves run scripts/test-shard.mjs with the total from the matrix', () => {
  assert.match(J['test-shard'], /^ {8}shard: \[1, 2\]$/m);
  assert.match(J['test-shard'], /^ {8}run: node scripts\/test-shard\.mjs \$\{\{ matrix\.shard \}\}\/\$\{\{ strategy\.job-total \}\}$/m);
  assert.doesNotMatch(J['test-shard'], /--test-shard=/, 'node\'s positional shard put the three heaviest files in one half');
  assert.match(J['test-shard'], /name: unit-tests-junit-\$\{\{ matrix\.shard \}\}/, 'one artifact per half, or the second upload collides');
});

// 2026-10-17: every job in every workflow runs on a named image, never a
// moving label, so an image migration (ubuntu-latest to Ubuntu 26 from
// 2026-10-19) is a pull request, not a surprise.
test('every workflow job runs on a pinned image, never ubuntu-latest', () => {
  for (const f of readdirSync(join(REPO_ROOT, '.github/workflows')).filter((n) => n.endsWith('.yml'))) {
    const y = readFileSync(join(REPO_ROOT, '.github/workflows', f), 'utf8');
    assert.doesNotMatch(y, /runs-on:\s*ubuntu-latest/, f);
    for (const m of y.matchAll(/runs-on:\s*(\S+)/g)) assert.match(m[1], /^ubuntu-\d{2}\.\d{2}$/, `${f}: ${m[1]}`);
  }
});


test('the CPU budgets run alone on a runner, and the required test verdict depends on them', () => {
  assert.match(J['test-budgets'], /^ {8}run: node scripts\/test-shard\.mjs budgets$/m);
  assert.match(J.test, /^ {4}needs: \[plan, test-shard, test-budgets, future-clock-shard\]$/m);
  assert.match(J.test, /BUDGETS: \$\{\{ needs\.test-budgets\.result \}\}/);
  assert.match(J.test, /\[ "\$BUDGETS" != success \]/, 'a failed budget job fails the required check');
});

test('every pull request runs the estate on the next weekly run\'s clock, and the required test verdict depends on it', () => {
  // The weekly future-clock job found clock-dependent tests only after they
  // merged (FPL ledger 45, 2026-11-30, 2026-12-04).
  const job = J['future-clock-shard'];
  assert.ok(job, 'ci.yml has a future-clock-shard job');
  assert.match(job, /date -u -d '\+8 days'/);
  assert.match(job, /--import \$GITHUB_WORKSPACE\/apps\/fpl-planner\/tests\/helpers\/shift-clock\.mjs/);
  assert.match(job, /node scripts\/test-shard\.mjs \$\{\{ matrix\.shard \}\}\/\$\{\{ strategy\.job-total \}\}/);
  assert.match(job, /uses: \.\/\.github\/actions\/rising-shows-dataset/);
  assert.match(J.test, /FUTURE: \$\{\{ needs\.future-clock-shard\.result \}\}/);
  assert.match(J.test, /\[ "\$FUTURE" != success \]/, 'a failed clock-shifted half fails the required check');
});

test('the weekly run tries the estate at future dates and at both ends of the time zones', () => {
  const yml = readFileSync(join(REPO_ROOT, '.github/workflows/scheduled.yml'), 'utf8');
  const job = yml.slice(yml.indexOf('\n  future-clock:'), yml.indexOf('\n  fpl-archive:'));
  for (const shift of ['+8 days', '+35 days', '+180 days']) assert.ok(job.includes(`shift: '${shift}'`), shift);
  for (const tz of ['Pacific/Kiritimati', 'Etc/GMT+12']) assert.ok(job.includes(`tz: ${tz}`), tz);
  assert.match(job, /shift-clock\.mjs/, 'the clock moves by the preload the frozen-fixture guard uses');
  assert.match(job, /node scripts\/test-shard\.mjs 1\/1/, 'the whole estate, without the budget files');
  assert.ok(existsSync(join(REPO_ROOT, 'apps/fpl-planner/tests/helpers/shift-clock.mjs')));
});
