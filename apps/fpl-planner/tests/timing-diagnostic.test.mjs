import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyDelayed, packageExecutionDeadline } from '../scripts/lib/timing-diagnostic.mjs';

const packageMoves = { transfersIn: [21], transfersOut: [1] };
const forced = { plan: { ...packageMoves, objective: 42, hits: 0 } };

test('a larger package can execute the delayed move, except when rented on Free Hit', () => {
  const chosen = { transfersIn: [21, 22], transfersOut: [1, 2], transferCount: 2, objective: 43 };
  assert.equal(classifyDelayed({ forced, chosen, packageMoves }).outcome, 'executed');
  assert.equal(classifyDelayed({ forced, chosen: { ...chosen, chip: 'freehit' }, packageMoves }).outcome, 'displaced');
});

test('infeasibility, displacement and an unforced roll remain distinct', () => {
  const chosen = { transfersIn: [22], transfersOut: [1], transferCount: 1, objective: 43 };
  const roll = { transfersIn: [], transfersOut: [], transferCount: 0, objective: 42 };
  assert.equal(classifyDelayed({ forced: { reason: 'unaffordable' }, chosen, packageMoves }).outcome, 'unaffordable');
  assert.equal(classifyDelayed({ forced: { reason: 'illegal' }, chosen, packageMoves }).outcome, 'illegal');
  assert.equal(classifyDelayed({ forced: { plan: { hits: 1 } }, chosen, packageMoves }).outcome, 'would-require-hit');
  assert.equal(classifyDelayed({ forced, chosen, packageMoves }).outcome, 'displaced');
  const abandoned = classifyDelayed({ forced, chosen: roll, packageMoves });
  assert.equal(abandoned.outcome, 'abandoned');
  assert.equal(abandoned.betterOnDeadlineObjective, false);
});

test('later execution is counted only when the entire package settles at a single deadline', () => {
  const row = (gw, chip, transfersIn, transfersOut) => ({ gw, chip, decision: { transfersIn, transfersOut } });
  const moves = { transfersIn: [21, 22], transfersOut: [1, 2] };
  const rows = [row(5, 'freehit', [21, 22], [1, 2]), row(6, null, [21], [1]), row(7, null, [22], [2])];
  assert.equal(packageExecutionDeadline(rows, moves), null);
  assert.equal(packageExecutionDeadline([...rows, row(8, null, [21, 22, 23], [1, 2, 3])], moves), 8);
});
