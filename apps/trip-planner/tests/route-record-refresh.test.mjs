// The rendered Days card can precede a confirmed lookup. Route attributes
// must follow the current canonical records without a redraw or a network call.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const app = readFileSync(new URL('../js/app.js', import.meta.url), 'utf8');
const start = app.indexOf('  function refreshRouteRecord(');
const end = app.indexOf('  function dayCardChain(', start);
assert.ok(start >= 0 && end > start);
const refresh = vm.runInNewContext(app.slice(start, end) + '\n;refreshDayRouteRecords;', {
  placeFor: item => ({ key: item.key }),
  canonicalPlaceId: item => item.place?.id || '',
  canonicalPointFor: item => item.point || null,
  validCoord: (lat, lon) => Number.isFinite(lat) && Number.isFinite(lon),
  placeCoordsExpired: place => !!place?.expired,
});
const el = dataset => ({ dataset });
test('late explicit resolution updates every route occurrence, including the return leg', () => {
  const hotel = { id: 'h', key: 'hotel' };
  const cafe = { id: 'c', key: 'cafe' };
  const trip = { items: [hotel, cafe] };
  const card = el({ anchorId: 'h', anchorKey: 'hotel', retId: 'h', retKey: 'hotel' });
  const back = el({ distItem: 'h', distKey: 'hotel' });
  const out = el({ distItem: 'c', distKey: 'cafe', fromId: 'h', fromKey: 'hotel' });
  refresh(card, [back, out], trip);
  assert.equal(card.dataset.anchorPlat, undefined);
  hotel.place = { id: 'PID_HOTEL' };
  hotel.point = { lat: 7.8, lon: 98.3 };
  cafe.place = { id: 'PID_CAFE' };
  cafe.point = { lat: 7.81, lon: 98.31 };
  refresh(card, [back, out], trip);
  for (const [node, kind] of [[card, 'anchor'], [card, 'ret'], [back, 'dist'], [out, 'from']]) {
    assert.equal(node.dataset[kind + 'Place'], 'PID_HOTEL');
    assert.equal(node.dataset[kind + 'Plat'], '7.8');
    assert.equal(node.dataset[kind + 'Plon'], '98.3');
  }
  assert.equal(out.dataset.distPlace, 'PID_CAFE');
  assert.equal(out.dataset.distPlat, '7.81');
});
test('expiry clears old coordinates, and a changed lookup key never overwrites another row', () => {
  const hotel = { id: 'h', key: 'hotel', place: { id: 'PID_HOTEL', expired: true } };
  const trip = { items: [hotel] };
  const card = el({ anchorId: 'h', anchorKey: 'hotel', anchorPlace: 'PID_HOTEL', anchorPlat: '7.8', anchorPlon: '98.3' });
  const row = el({ distItem: 'h', distKey: 'hotel', distPlat: '7.8', distPlon: '98.3' });
  const other = el({ distItem: 'h', distKey: 'other', distPlace: 'PID_OTHER', distPlat: '1' });
  refresh(card, [row, other], trip);
  assert.equal(card.dataset.anchorPlace, 'PID_HOTEL');
  assert.equal(card.dataset.anchorPlat, undefined);
  assert.equal(row.dataset.distPlat, undefined);
  assert.equal(row.dataset.distExpired, '1');
  assert.equal(other.dataset.distPlace, 'PID_OTHER');
  assert.equal(other.dataset.distPlat, '1');
  hotel.place.expired = false;
  hotel.point = { lat: 7.9, lon: 98.4 };
  refresh(card, [row, other], trip);
  assert.equal(row.dataset.distExpired, undefined);
  assert.equal(row.dataset.distPlat, '7.9');
});
