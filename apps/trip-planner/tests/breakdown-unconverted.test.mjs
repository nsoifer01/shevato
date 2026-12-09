// A BREAKDOWN ROW WITH NOTHING CONVERTED SAYS SO, NOT "$0.00" (2026-12-09 audit).
// With the exchange rates unavailable (the harness is offline, so no rate is
// ever fetched), "Cost by type" and "Spend over time" printed "$0.00 + 1 not
// converted" for a 287,000 JPY hotel, which reads as "cost nothing". They now
// follow the Days card's rule (daySpendHtml): the note alone. A row with a
// converted part keeps its amount. Driven through the shipped app.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bootApp, makeStorage, LS_KEY, item, trip, dbOf } from './app-harness.mjs';

const items = [
  item({ id: 'f1', type: 'flight', title: 'Out', startDate: '2027-03-01', startTime: '10:00', status: 'booked', cost: 900, costCurrency: 'USD' }),
  item({ id: 'f2', type: 'flight', title: 'Domestic', startDate: '2027-03-02', startTime: '10:00', status: 'booked', cost: 15000, costCurrency: 'JPY' }),
  item({ id: 's1', type: 'stay', title: 'Hotel', location: 'Harbourtown', startDate: '2027-03-01', endDate: '2027-03-12', status: 'booked', cost: 287000, costCurrency: 'JPY' }),
  item({ id: 'a1', type: 'activity', title: 'Museum', startDate: '2027-03-10', startTime: '10:00', status: 'booked', cost: 2000, costCurrency: 'JPY' }),
];

function rows(html, cardClass, attr) {
  const card = html.slice(html.indexOf(`class="traveler-totals ${cardClass}"`));
  const out = {};
  for (const m of card.matchAll(new RegExp(`<div class="tt-row[^"]*" ${attr}="([^"]+)">(.*?)<span class="tt-bar"`, 'g'))) {
    out[m[1]] = m[2].replace(/.*<span class="tt-val">/, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  }
  return out;
}

test('rates down: rows with nothing converted carry the note alone; rows with a converted part keep it', async () => {
  const app = bootApp({ storage: makeStorage({ [LS_KEY]: dbOf([trip('t1', 'Syn', items)]) }) });
  await app.settle();
  assert.deepEqual(app.errors, []);
  const html = String(app.$('#board').innerHTML);
  const byType = rows(html, 'type-totals', 'data-type');
  assert.equal(byType.stay, '+ 1 not converted');
  assert.equal(byType.activity, '+ 1 not converted');
  assert.match(byType.flight, /^\$900\.00 \+ 1 not converted$/);
  const byWeek = rows(html, 'spend-time', 'data-week');
  assert.deepEqual(Object.values(byWeek).filter(v => /\$0\.00/.test(v)), [], JSON.stringify(byWeek));
  assert.ok(Object.values(byWeek).includes('+ 1 not converted'), JSON.stringify(byWeek));
});
