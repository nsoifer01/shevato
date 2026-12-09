// AN END TIME THE FORM DOES NOT SHOW MOVES WITH THE START (2026-12-09 audit).
// An activity, a meal or a note keeps an imported end time, but its form has no
// end field, so an edit carried it untouched: moving a 18:00-18:30 gym slot to
// 19:00 saved "7:00 PM -> 6:30 PM" with no warning. Driven through the shipped
// app.js form; every expected end is worked out here from the rule (same
// length, start moved), never read back from the app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootApp, makeStorage, target, LS_KEY, item, trip, dbOf } from './app-harness.mjs';

async function editAndSave(seed, fields) {
  const storage = makeStorage({ [LS_KEY]: dbOf([trip('t1', 'Syn', [seed])]) });
  const app = bootApp({ storage });
  await app.settle();
  await Promise.all(app.$('#daysList').dispatch('click', { target: target({ dataset: { act: 'edit', id: seed.id }, matches: ['button[data-act]'] }) }));
  for (const [sel, v] of Object.entries(fields)) app.$(sel).value = v;
  await app.fire('#itemForm', 'submit');
  assert.deepEqual(app.errors, []);
  const saved = storage.json(LS_KEY).trips[0].items.find(it => it.id === seed.id);
  return { endDate: saved.endDate, endTime: saved.endTime, startTime: saved.startTime, startDate: saved.startDate };
}

const gym = (over = {}) => item({ id: 'a1', type: 'activity', title: 'Gym', location: 'Harbourtown', startDate: '2027-03-02', startTime: '18:00', endTime: '18:30', ...over });

test('moving the start later keeps the 30-minute length', async () => {
  const r = await editAndSave(gym(), { '#inTime': '19:00' });
  assert.deepEqual([r.startTime, r.endTime, r.endDate], ['19:00', '19:30', '']);
});

test('moving the start earlier moves the end earlier too', async () => {
  const r = await editAndSave(gym(), { '#inTime': '07:15' });
  assert.deepEqual([r.startTime, r.endTime, r.endDate], ['07:15', '07:45', '']);
});

test('a move that pushes the end past midnight gives it the next day', async () => {
  const r = await editAndSave(gym({ endTime: '20:00' }), { '#inTime': '23:00' });
  assert.deepEqual([r.endTime, r.endDate], ['01:00', '2027-03-03']);
});

test('moving the date keeps an end date the same number of days after it', async () => {
  const r = await editAndSave(gym({ endDate: '2027-03-03', endTime: '02:00' }), { '#inStart': '2027-03-05' });
  assert.deepEqual([r.startDate, r.endDate, r.endTime], ['2027-03-05', '2027-03-06', '02:00']);
});

test('an untouched start keeps the end exactly as stored', async () => {
  const r = await editAndSave(gym({ endDate: '2027-03-02' }), { '#inDetails': 'bring a towel' });
  assert.deepEqual([r.endTime, r.endDate], ['18:30', '2027-03-02']);
});

test('with no start time to measure from, an end that would now precede the start is dropped, a later one kept', async () => {
  const before = await editAndSave(gym({ startTime: '', endTime: '18:30' }), { '#inTime': '19:00' });
  assert.deepEqual([before.startTime, before.endTime], ['19:00', '']);
  const after = await editAndSave(gym({ startTime: '', endTime: '21:00' }), { '#inTime': '19:00' });
  assert.deepEqual([after.startTime, after.endTime], ['19:00', '21:00']);
});

test('a meal and a note follow the same rule', async () => {
  for (const type of ['food', 'note']) {
    const r = await editAndSave(gym({ id: 'x-' + type, type: type === 'food' ? 'activity' : 'note', meal: type === 'food' ? 'dinner' : undefined }), { '#inTime': '20:00' });
    assert.deepEqual([type, r.startTime, r.endTime], [type, '20:00', '20:30']);
  }
});
