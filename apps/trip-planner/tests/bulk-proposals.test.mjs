// Bulk approval of assistant proposals (2026-12-09). A reply that edits a
// hundred items used to mean a hundred presses of "Apply change", with cards
// that showed the item's name, date and time and not what the change did.
//
// Two layers here. The pure half (trip-logic: proposalAttention,
// planProposalBatch, proposalBase, itemFieldChanges, wordDiff, diffExcerpt)
// is checked against rules written out in this file: which items an AI may
// touch in a batch is the agenda import's own rule (unbooked activities,
// local legs and notes with no confirmation code), so the expected answer for
// every fixture is derived from that rule here, never from the function. The
// app half drives the shipped app.js through app-harness: the card's field
// diff, a refused save on one card, and an item edited after its card was
// drawn. The bar itself (checkboxes, Apply all, one undo for the batch) needs
// a real DOM and is pinned by e2e/bulk-proposals.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { bootApp, makeStorage, target, LS_KEY, item, trip, dbOf } from './app-harness.mjs';

const TL = createRequire(import.meta.url)('../js/trip-logic.js');

// ---- the rule, written out independently of the code under test -----------
const MAY_TOUCH_TYPES = ['activity', 'local', 'note'];
const MAY_TOUCH_STATUS = ['to-book', 'decide'];
const hasPayment = (it) => (it.cost != null && it.cost !== '') || !!it.payment || !!it.paidBy
  || (it.splitAmounts && Object.keys(it.splitAmounts).length > 0);
function expectEligible(op, target, fields) {
  if (!MAY_TOUCH_TYPES.includes(target.type)) return false;
  if (!MAY_TOUCH_STATUS.includes(target.status)) return false;
  if (target.confirmation) return false;
  if (op === 'update' && fields && fields.type && !MAY_TOUCH_TYPES.includes(fields.type)) return false;
  if (op === 'remove' && hasPayment(target)) return false;
  return true;
}

const DAY = '2027-06-12';
// Every neighbouring state of the protected facts: each type, each status,
// a confirmation code, a price, payment facts.
function matrix() {
  const out = [];
  for (const type of ['activity', 'local', 'note', 'flight', 'stay', 'transport']) {
    for (const status of ['to-book', 'decide', 'booked', 'cancelled']) {
      const base = { type, status, title: `${type} ${status}`, location: 'Lisbon', startDate: DAY, endDate: type === 'stay' ? '2027-06-14' : '' };
      out.push(item({ id: `${type}-${status}`, ...base }));
      out.push(item({ id: `${type}-${status}-conf`, ...base, title: base.title + ' conf', confirmation: 'QX12' }));
      out.push(item({ id: `${type}-${status}-cost`, ...base, title: base.title + ' cost', cost: 40, costCurrency: 'EUR' }));
      out.push(item({ id: `${type}-${status}-paid`, ...base, title: base.title + ' paid', paidBy: 'Ana' }));
    }
  }
  return out;
}

test('proposalAttention: an update or removal may join a batch exactly when the agenda import may replace its item, and a removal also needs no price', () => {
  const items = matrix();
  const t = trip('T', 'Lisbon', items);
  let checked = 0;
  for (const target of items) {
    for (const op of ['update', 'remove']) {
      const action = op === 'update'
        ? { op, match: { id: target.id }, set: { details: 'New notes' } }
        : { op, match: { id: target.id } };
      const res = TL.validateTripAction(action, t);
      assert.ok(res.ok, `${op} ${target.id} validates`);
      const why = TL.proposalAttention(res.proposal, t);
      assert.equal(why === '', expectEligible(op, target), `${op} ${target.id}: ${why || 'eligible'}`);
      checked++;
    }
  }
  assert.equal(checked, items.length * 2);
});

test('proposalAttention: an update that turns an item into a flight, stay or transport leg is left for its own card', () => {
  const t = trip('T', 'Lisbon', [item({ id: 'x', title: 'Walk', startDate: DAY })]);
  for (const type of ['flight', 'stay', 'transport']) {
    const res = TL.validateTripAction({ op: 'update', match: { id: 'x' }, set: { type } }, t);
    assert.notEqual(TL.proposalAttention(res.proposal, t), '', type);
  }
  for (const type of MAY_TOUCH_TYPES) {
    const res = TL.validateTripAction({ op: 'update', match: { id: 'x' }, set: { type } }, t);
    assert.equal(TL.proposalAttention(res.proposal, t), '', type);
  }
});

test('proposalAttention: adds of flights, stays and transport, duplicates, held-back clashes and transcribed booking facts each need their own card', () => {
  const t = trip('T', 'Lisbon', [
    item({ id: 's', type: 'stay', title: 'Hotel Sol', location: 'Lisbon', startDate: '2027-06-10', endDate: '2027-06-15', status: 'booked' }),
    item({ id: 'a', title: 'Fado night', location: 'Lisbon', startDate: DAY, startTime: '21:00' }),
  ]);
  const add = (it, extra = {}) => TL.proposalAttention(TL.validateTripAction({ op: 'add', item: it, ...extra }, t).proposal, t);
  const plain = { type: 'activity', title: 'Tile museum', location: 'Lisbon', startDate: DAY, startTime: '10:00' };
  assert.equal(add(plain), '');
  assert.equal(add({ ...plain, type: 'local', title: 'Tram' }), '');
  assert.equal(add({ ...plain, type: 'note', title: 'Bring cash' }), '');
  assert.notEqual(add({ ...plain, type: 'flight', title: 'LIS to OPO' }), '');
  assert.notEqual(add({ ...plain, type: 'transport', title: 'Train to Porto' }), '');
  assert.notEqual(add({ ...plain, type: 'stay', title: 'Hotel Mar', startDate: '2027-06-12', endDate: '2027-06-13' }), '');
  assert.match(add({ ...plain, title: 'Fado night', startTime: '21:00' }), /already on your plan/);
  // outside the trip's dates: the agenda import holds this back
  assert.match(add({ ...plain, startDate: '2027-08-01' }), /^it /);
  // a document's own facts
  assert.equal(add(plain, { source: 'document' }), '');
  assert.notEqual(add({ ...plain, status: 'booked' }, { source: 'document' }), '');
  assert.notEqual(add({ ...plain, confirmation: 'AB12' }, { source: 'document' }), '');
  assert.notEqual(add({ ...plain, cost: 12 }, { source: 'document' }), '');
});

test('proposalBase: covers exactly the fields a change writes, so an edit elsewhere on the item is not a conflict', () => {
  const it = item({ id: 'x', title: 'Walk', details: 'Old', startTime: '10:00' });
  const p = TL.validateTripAction({ op: 'update', match: { id: 'x' }, set: { details: 'New' } }, trip('T', 'T', [it])).proposal;
  const base = TL.proposalBase(it, p);
  assert.equal(TL.proposalBase({ ...it, startTime: '11:00', location: 'Elsewhere' }, p), base, 'time and place are not what it writes');
  assert.notEqual(TL.proposalBase({ ...it, details: 'Newer' }, p), base, 'the notes are');
  const rm = TL.validateTripAction({ op: 'remove', match: { id: 'x' } }, trip('T', 'T', [it])).proposal;
  const rmBase = TL.proposalBase(it, rm);
  for (const [k, v] of [['title', 'Walk 2'], ['startTime', '11:00'], ['details', 'x'], ['status', 'booked'], ['confirmation', 'Q'], ['cost', 5]]) {
    assert.notEqual(TL.proposalBase({ ...it, [k]: v }, rm), rmBase, `removal notices ${k}`);
  }
  assert.equal(TL.proposalBase(it, TL.validateTripAction({ op: 'add', item: { type: 'note', title: 'n', startDate: DAY } }, trip('T', 'T', [it])).proposal), '');
});

// 128 unbooked activities, each update removing a reference from its notes:
// the owner's report, with synthetic names and text.
function researchTrip(n) {
  const items = [];
  for (let i = 0; i < n; i++) {
    items.push(item({
      id: `act-${i}`, title: `Stop ${i}`, location: 'Lisbon', status: i % 2 ? 'decide' : 'to-book',
      startDate: `2027-06-${String(10 + (i % 15)).padStart(2, '0')}`, startTime: `${String(8 + (i % 12)).padStart(2, '0')}:00`,
      details: `Arrive early, the queue builds by ten. Source note [ref-${i}] for later. Cash only at the kiosk.`,
    }));
  }
  return trip('T', 'Lisbon', items);
}
const stripRef = (i) => 'Arrive early, the queue builds by ten. Source note for later. Cash only at the kiosk.';

test('planProposalBatch: 128 description-only updates all go in one batch, each writing nothing but its notes', () => {
  const t = researchTrip(128);
  const entries = t.items.map((it, i) => ({ id: `p${i}`, action: { op: 'update', match: { id: it.id }, set: { details: stripRef(i) } } }));
  const plan = TL.planProposalBatch(entries, t);
  assert.equal(plan.apply.length, 128);
  assert.deepEqual([plan.stale.length, plan.conflicts.length, plan.attention.length], [0, 0, 0]);
  for (const a of plan.apply) {
    assert.deepEqual(Object.keys(a.proposal.fields), ['details'], 'nothing but the notes is written');
    assert.equal(a.proposal.status, t.items.find((x) => x.id === a.proposal.targetId).status, 'status untouched');
  }
});

test('planProposalBatch: two changes to one item, or the same add twice, apply NEITHER; every entry is accounted for exactly once', () => {
  const t = researchTrip(6);
  const entries = [
    { id: 'u1', action: { op: 'update', match: { id: 'act-0' }, set: { details: 'A' } } },
    { id: 'u2', action: { op: 'update', match: { id: 'act-0' }, set: { title: 'B' } } },
    { id: 'u3', action: { op: 'update', match: { id: 'act-1' }, set: { details: 'C' } } },
    { id: 'r1', action: { op: 'remove', match: { id: 'act-1' } } },
    { id: 'a1', action: { op: 'add', item: { type: 'activity', title: 'Tile Museum', startDate: '2027-06-12', startTime: '15:00' } } },
    { id: 'a2', action: { op: 'add', item: { type: 'activity', title: ' tile museum ', startDate: '2027-06-12', startTime: '15:00' } } },
    { id: 'a3', action: { op: 'add', item: { type: 'activity', title: 'Tile Museum', startDate: '2027-06-13', startTime: '15:00' } } },
    { id: 'ok', action: { op: 'update', match: { id: 'act-2' }, set: { details: 'D' } } },
    { id: 'rm', action: { op: 'remove', match: { id: 'act-3' } } },
    { id: 'gone', action: { op: 'update', match: { id: 'nope' }, set: { details: 'E' } } },
  ];
  const plan = TL.planProposalBatch(entries, t);
  const ids = (l) => l.map((x) => x.id).sort();
  assert.deepEqual(ids(plan.conflicts), ['a1', 'a2', 'r1', 'u1', 'u2', 'u3']);
  assert.deepEqual(ids(plan.apply), ['a3', 'ok', 'rm']);
  assert.deepEqual(ids(plan.stale), ['gone']);
  const all = [...plan.apply, ...plan.stale, ...plan.conflicts, ...plan.attention].map((x) => x.id).sort();
  assert.deepEqual(all, entries.map((e) => e.id).sort(), 'a total partition');
});

test('planProposalBatch: an item changed after its card was drawn is stale, and an untouched one still applies', () => {
  const t = researchTrip(2);
  const actions = t.items.map((it) => ({ op: 'update', match: { id: it.id }, set: { details: 'Rewritten' } }));
  const bases = actions.map((a) => TL.proposalBase(t.items.find((x) => x.id === a.match.id), TL.validateTripAction(a, t).proposal));
  t.items[0] = { ...t.items[0], details: 'The traveller typed this later' };
  const plan = TL.planProposalBatch(actions.map((a, i) => ({ id: `p${i}`, action: a, base: bases[i] })), t);
  assert.deepEqual(plan.stale.map((s) => s.id), ['p0']);
  assert.deepEqual(plan.apply.map((s) => s.id), ['p1']);
});

test('planProposalBatch: protected targets land in attention with their reason, never in apply', () => {
  const t = trip('T', 'Lisbon', matrix());
  const entries = t.items.map((it) => ({ id: it.id, action: { op: 'remove', match: { id: it.id } } }));
  const plan = TL.planProposalBatch(entries, t);
  const expected = t.items.filter((it) => expectEligible('remove', it)).map((it) => it.id).sort();
  assert.deepEqual(plan.apply.map((a) => a.id).sort(), expected);
  assert.equal(plan.attention.length, t.items.length - expected.length);
  assert.ok(plan.attention.every((a) => a.reason));
});

test('planProposalBatch: 320 proposals are sorted well inside a second', () => {
  const t = researchTrip(320);
  const entries = t.items.map((it, i) => ({ id: `p${i}`, action: { op: 'update', match: { id: it.id }, set: { details: stripRef(i) } } }));
  const t0 = performance.now();
  const plan = TL.planProposalBatch(entries, t);
  const ms = performance.now() - t0;
  assert.equal(plan.apply.length, 320);
  assert.ok(ms < 1000, `${ms.toFixed(0)} ms`);
});

test('itemFieldChanges: lists the fields that differ and nothing else', () => {
  const a = item({ title: 'Walk', details: 'x', startTime: '10:00', location: 'Lisbon' });
  assert.deepEqual(TL.itemFieldChanges(a, { ...a }), []);
  const c = TL.itemFieldChanges(a, { ...a, details: 'y', startTime: '11:00' });
  assert.deepEqual(c.map((x) => x.field).sort(), ['details', 'startTime']);
  assert.deepEqual(c.find((x) => x.field === 'details'), { field: 'details', before: 'x', after: 'y' });
  // a status or a confirmation is not something an update can write, so the
  // card never offers it as a change
  assert.deepEqual(TL.itemFieldChanges(a, { ...a, status: 'booked', confirmation: 'Q' }), []);
});

test('wordDiff: the runs always rebuild both texts exactly (generated pairs)', () => {
  const words = ['the', 'queue', 'opens', 'at', 'ten', '[ref-1]', 'cash', 'only', '\n', 'and', 'tea'];
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const text = (n) => Array.from({ length: n }, () => words[rnd(words.length)]).join(rnd(3) ? ' ' : '  ');
  for (let k = 0; k < 300; k++) {
    const a = text(rnd(30)), b = rnd(2) ? text(rnd(30)) : a.replace(/\S+/, 'changed');
    const ops = TL.wordDiff(a, b);
    assert.equal(ops.filter((o) => o.op !== 'ins').map((o) => o.text).join(''), a, `a #${k}`);
    assert.equal(ops.filter((o) => o.op !== 'del').map((o) => o.text).join(''), b, `b #${k}`);
  }
});

test('wordDiff + diffExcerpt: a reference removed from a long note is the deleted run, with a few words either side and the rest elided', () => {
  const head = 'Lorem '.repeat(60), tail = ' ipsum'.repeat(60);
  const a = `${head}See [ref-42] before booking.${tail}`;
  const b = `${head}See before booking.${tail}`;
  const ops = TL.wordDiff(a, b);
  const del = ops.filter((o) => o.op === 'del').map((o) => o.text).join('');
  assert.equal(del.trim(), '[ref-42]');
  assert.equal(ops.filter((o) => o.op === 'ins').length, 0);
  const shown = TL.diffExcerpt(ops, 8);
  const visible = shown.map((o) => o.text).join('');
  assert.ok(visible.includes('[ref-42]'));
  assert.ok(visible.length < 200, `excerpt stays short: ${visible.length}`);
  assert.ok(visible.startsWith('…') && visible.trimEnd().endsWith('…'));
});

test('wordDiff: punctuation stuck to a word stays unchanged; only the removed characters are marked', () => {
  const ops = TL.wordDiff('Grab a taxi, 25-35 min (REF-07). Then walk.', 'Grab a taxi, 25-35 min. Then walk.');
  assert.deepEqual(ops.filter((o) => o.op !== 'same'), [{ op: 'del', text: ' (REF-07)' }]);
  // two emoji sharing their high surrogate: the shared half is not split off
  const emoji = TL.wordDiff('Tea \u{1F375}.', 'Tea \u{1F376}.');
  assert.equal(emoji.filter((o) => o.op !== 'ins').map((o) => o.text).join(''), 'Tea \u{1F375}.');
  assert.deepEqual(emoji.filter((o) => o.op !== 'same').map((o) => o.text), ['\u{1F375}', '\u{1F376}']);
  assert.ok(emoji.every((o) => !/^[\udc00-\udfff]/.test(o.text)), 'never splits a surrogate pair');
});

test('wordDiff: a fully rewritten 5,000-character note is bounded, not a 25-million-cell table', () => {
  const a = Array.from({ length: 900 }, (_, i) => `a${i}`).join(' ');
  const b = Array.from({ length: 900 }, (_, i) => `b${i}`).join(' ');
  const t0 = performance.now();
  const ops = TL.wordDiff(a, b);
  assert.ok(performance.now() - t0 < 200);
  assert.equal(ops.filter((o) => o.op !== 'ins').map((o) => o.text).join(''), a);
});

// ---- app.js, one card at a time ------------------------------------------
const reply = (actions) => 'Done.\n```json\n' + JSON.stringify({ tripActions: actions }) + '\n```';
async function paste(app, actions) {
  app.$('#assistPasteBox').value = reply(actions);
  await Promise.all(app.$('#assistTierBody').dispatch('click', { target: target({ closest: { '#assistPasteReview': {} } }) }));
  return app.proposalCards('#assistMessages');
}
async function press(app, card, act = 'accept-proposal') {
  const btn = target({ dataset: { act }, matches: ['button[data-act]'], closest: { '.assist-proposal': card } });
  await Promise.all(app.$('#assistMessages').dispatch('click', { target: btn }));
}
const storedItem = (storage, id) => storage.json(LS_KEY).trips[0].items.find((x) => x.id === id);
function lisbon() {
  return trip('A', 'Lisbon', [
    item({ id: 'a1', title: 'Tram 28', location: 'Lisbon', startDate: DAY, startTime: '10:00', details: 'Board at Martim Moniz [ref-7] to get a seat.' }),
    item({ id: 'b1', title: 'Fado dinner', location: 'Lisbon', startDate: DAY, startTime: '20:00', status: 'booked', confirmation: 'FD99' }),
  ]);
}

test('an update card shows each changed field with its old and new value, the removed words marked, and unchanged fields left out', async () => {
  const app = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([lisbon()]) }) });
  const [card] = await paste(app, [{ op: 'update', match: { id: 'a1' }, set: { details: 'Board at Martim Moniz to get a seat.', startTime: '09:30' } }]);
  const html = card.innerHTML;
  assert.match(html, /<dl class="ap-diff">/);
  assert.match(html, /<dt>Details<\/dt>/);
  assert.match(html, /<del><span class="ap-sr">removed: <\/span>\[ref-7\] <\/del>/);
  assert.match(html, /<dt>Time<\/dt><dd><span class="ap-was"><span class="ap-sr">was <\/span>10:00 AM<\/span>/);
  assert.match(html, /<span class="ap-now"><span class="ap-sr">, now <\/span>9:30 AM<\/span>/);
  assert.doesNotMatch(html, /<dt>(Title|Place|Date)<\/dt>/, 'unchanged fields are not listed');
});

test('a card says whether a batch may apply it: an unbooked activity may, a booked one with a confirmation needs its own press', async () => {
  const app = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([lisbon()]) }) });
  const cards = await paste(app, [
    { op: 'update', match: { id: 'a1' }, set: { details: 'x' } },
    { op: 'update', match: { id: 'b1' }, set: { details: 'y' } },
  ]);
  assert.equal(cards[0].dataset.attn, '');
  assert.match(cards[1].dataset.attn, /booked/);
});

test('storage full on one "Apply change": nothing changes, in storage OR in memory, the card is not marked done, and a later press applies it', async () => {
  const storage = makeStorage({ [LS_KEY]: dbOf([lisbon()]) });
  const app = bootApp({ storage });
  const [card] = await paste(app, [{ op: 'update', match: { id: 'a1' }, set: { details: 'Rewritten notes' } }]);
  let full = true;
  const set = storage.map.set.bind(storage.map);
  storage.map.set = (k, v) => { if (full && k === LS_KEY) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); return set(k, v); };
  await press(app, card);
  await app.settle();
  assert.equal(card.classList.contains('done'), false, 'no "Updated" for a change that was not stored');
  assert.ok(app.toasts().some((t) => /nothing was changed/.test(t)), app.toasts().join(' | '));
  full = false;
  // the export reads the trip in MEMORY: the refused change is not there
  await app.menu('export-trip');
  const exported = JSON.parse(await app.downloadText(0)).trip.items.find((x) => x.id === 'a1');
  assert.equal(exported.details, 'Board at Martim Moniz [ref-7] to get a seat.');
  await press(app, card);
  assert.equal(card.classList.contains('done'), true);
  assert.equal(storedItem(storage, 'a1').details, 'Rewritten notes');
});

test('an item edited after its card was drawn is not overwritten: the press is refused and the newer text stays', async () => {
  const storage = makeStorage({ [LS_KEY]: dbOf([lisbon()]) });
  const app = bootApp({ storage });
  const [card] = await paste(app, [{ op: 'update', match: { id: 'a1' }, set: { details: 'Model text' } }]);
  const db = storage.json(LS_KEY);
  db.trips[0].items[0].details = 'The traveller typed this in another tab';
  storage.map.set(LS_KEY, JSON.stringify(db));
  app.storageEvent(LS_KEY);
  await press(app, card);
  assert.equal(storedItem(storage, 'a1').details, 'The traveller typed this in another tab');
  assert.equal(card.classList.contains('stale'), true);
  assert.equal(card.classList.contains('done'), false);
});

test('an edit to a field the change does not write leaves the card applicable', async () => {
  const storage = makeStorage({ [LS_KEY]: dbOf([lisbon()]) });
  const app = bootApp({ storage });
  const [card] = await paste(app, [{ op: 'update', match: { id: 'a1' }, set: { details: 'Model text' } }]);
  const db = storage.json(LS_KEY);
  db.trips[0].items[0].startTime = '11:15';
  storage.map.set(LS_KEY, JSON.stringify(db));
  app.storageEvent(LS_KEY);
  await press(app, card);
  assert.equal(storedItem(storage, 'a1').details, 'Model text');
  assert.equal(storedItem(storage, 'a1').startTime, '11:15', 'the other edit is kept');
});
