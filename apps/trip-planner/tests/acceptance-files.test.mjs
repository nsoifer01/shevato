// The owner's acceptance files (tests/fixtures/acceptance), validated by the
// importer the app ships, and the Copy for any AI prompt kept identical to
// what the REAL app copies. These are parser-compatibility fixtures written
// for the owner's trip, not replies captured from Claude, ChatGPT or Gemini,
// except owner-agenda-one-day-per-stop.json, the owner's own 2026-11-30 paste.
//
// To refresh the prompt file after a deliberate prompt change:
//   UPDATE_ACCEPTANCE=1 node --test apps/trip-planner/tests/acceptance-files.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { bootApp, makeStorage, target, LS_KEY } from './app-harness.mjs';

const TL = createRequire(import.meta.url)('../js/trip-logic.js');
const file = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const read = (name) => readFileSync(file(name), 'utf8');
const TRIP = JSON.parse(read('japan-thailand-2027.json')).trip;

const planOf = (text) => {
  const found = TL.findAgendaPayloads(text);
  assert.equal(found.parseError, '');
  const combined = TL.combineAgendaPayloads(found.payloads);
  assert.equal(combined.ok, true);
  return TL.planAgendaImport(TRIP, combined.entries);
};
const perDay = (plan) => plan.add.reduce((m, a) => ({ ...m, [a.raw.startDate]: (m[a.raw.startDate] || 0) + 1 }), {});

test('kyoto-2027-01-14-15.json: valid JSON, 19 items, 10 on Jan 14 and 9 on Jan 15, imports cleanly onto the trip', () => {
  const text = read('acceptance/kyoto-2027-01-14-15.json');
  assert.doesNotThrow(() => JSON.parse(text));
  assert.ok(text.split('\n').every(l => l.length <= 200), 'no line long enough to wrap in a terminal copy');
  const p = planOf(text);
  assert.equal(p.ready, true);
  assert.deepEqual(perDay(p), { '2027-01-14': 10, '2027-01-15': 9 });
  assert.equal(p.finalCount, 79);
});

test('kyoto-2027-01-14-15-reply.txt: the same JSON, byte for byte, inside AI-style commentary', () => {
  const json = read('acceptance/kyoto-2027-01-14-15.json');
  const reply = read('acceptance/kyoto-2027-01-14-15-reply.txt');
  assert.ok(reply.includes('```json\n' + json + '```'));
  assert.ok(reply.indexOf('```json') > 40 && reply.trimEnd().length - reply.lastIndexOf('```') > 40, 'prose before and after');
  assert.deepEqual(perDay(planOf(reply)), { '2027-01-14': 10, '2027-01-15': 9 });
});

test('japan-thailand-40-days.json: 147 items over all 40 days of the trip, none held for a decision', () => {
  const p = planOf(read('acceptance/japan-thailand-40-days.json'));
  assert.equal(p.ready, true);
  assert.equal(p.add.length, 147);
  assert.equal(p.days, 40);
  assert.equal(p.start, '2026-12-29');
  assert.equal(p.end, '2027-02-06');
  assert.deepEqual([p.duplicates.length, p.possible.length, p.conflicts.length, p.moves.length, p.outside.length, p.adjusted.length], [0, 0, 0, 0, 0, 0]);
  const days = perDay(p);
  assert.equal(days['2026-12-29'], 1);
  assert.equal(days['2027-01-14'], 4);
  assert.equal(days['2027-01-16'], 2, 'a flight morning: breakfast sight early, dinner after landing');
  assert.equal(days['2027-02-06'], 1);
});

test('copy-for-any-ai-prompt.txt is exactly what the app copies for Jan 14 on the Copy & paste tier', async () => {
  const storage = makeStorage({ [LS_KEY]: { version: 1, activeTripId: TRIP.id, trips: [TRIP] }, 'trip-planner:assist:tier': 'copy' });
  const app = bootApp({ storage });
  await app.dayAct('ask-day', '2027-01-14');
  await Promise.all(app.$('#assistPlanner').dispatch('click', { target: target({ matches: ['[data-plan-send]'] }) }));
  const copied = app.clipboard[app.clipboard.length - 1];
  assert.ok(copied && copied.includes('IMPORT FORMAT'), 'the app copied the package');
  if (process.env.UPDATE_ACCEPTANCE) writeFileSync(file('acceptance/copy-for-any-ai-prompt.txt'), copied + '\n');
  assert.equal(read('acceptance/copy-for-any-ai-prompt.txt'), copied + '\n');
  assert.match(copied, /Plan my day for 2027-01-14\./);
  assert.match(copied, /Give me one complete agenda: a single choice for every stop, no alternatives\./);
  assert.doesNotMatch(copied, /options for each one/);
  // nothing the package holds back reaches it: confirmation codes stay home
  assert.doesNotMatch(copied, /TESTCONF/);
});

// The owner's own 2026-11-30 agenda (captured, not hand-written). Every count
// is from the file and the 60-item copy, counted by hand: 6 items on Jan 5, 6
// on Jan 12, 7 on Jan 18, 6 on Jan 20, 1 on Jan 22, 6 on Jan 24, 5 on Jan 27,
// 6 on Jan 31; the copy already holds "Phra Nang Cave Beach" on Jan 24 at
// 09:30-12:00, which the agenda's 10:00-12:00 overlaps.
test('owner-agenda-one-day-per-stop.json: all 43 accounted for, the Bang Niang dinner added, one real possible duplicate held', () => {
  const p = planOf(read('acceptance/owner-agenda-one-day-per-stop.json'));
  assert.equal(p.detected, 43);
  assert.equal(p.days, 8);
  assert.equal(p.add.length, 42);
  assert.deepEqual(p.possible.map(x => x.index), [27], JSON.stringify(p.possible));
  assert.match(p.possible[0].reason, /"Phra Nang Cave Beach", already in the trip/);
  assert.deepEqual([p.duplicates.length, p.conflicts.length, p.moves.length, p.outside.length, p.invalid.length, p.shortened.length], [0, 0, 0, 0, 0, 0]);
  assert.deepEqual(perDay(p), { '2027-01-05': 6, '2027-01-12': 6, '2027-01-18': 7, '2027-01-20': 6, '2027-01-22': 1, '2027-01-24': 5, '2027-01-27': 5, '2027-01-31': 6 });
  const titles = p.add.map(a => a.raw.title);
  assert.ok(titles.includes('Bang Niang Market') && titles.includes('Bang Niang Market — street food'));
  // AI provenance: every cost stays an estimate, nothing is booked
  assert.ok(p.add.every(a => a.raw.status === 'to-book' && a.raw.cost == null && typeof a.raw.estCost === 'number'));
});
