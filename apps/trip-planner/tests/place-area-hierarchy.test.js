'use strict';

// OWNER REPORT, 2026-12-06. "Growth Club Ao Nang Krabi" on a row filed under
// "Ao Nang" was refused because Google returns that place's district and
// province in Thai script (even with languageCode=en), so the server could not
// tell "Krabi" was a place. The client's own geocoder (Nominatim, English,
// addressdetails=1) knows the chain; these tests pin that it is recorded and
// sent as `areaNames`, and that it never re-keys a lookup.

const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../js/trip-logic.js');

// Nominatim's answer for "Ao Nang", measured 2026-12-06.
const AO_NANG = { city: 'Ao Nang', county: 'Mueang Krabi District', province: 'Krabi Province', 'ISO3166-2-lvl4': 'TH-81', postcode: '81210', country: 'Thailand', country_code: 'th' };

test('the geocoder hierarchy is recorded without the place itself, the country or the postcode', () => {
  assert.deepEqual(L.geoAdminNames(AO_NANG, 'Ao Nang'), ['Mueang Krabi District', 'Krabi Province']);
  assert.deepEqual(L.geoAdminNames({ province: 'Tokyo', country: 'Japan' }, 'Tokyo'), []);
  assert.deepEqual(L.geoAdminNames(null, 'x'), []);
  assert.deepEqual(L.geoAdminNames({ state: 'A', province: 'a' }, 'x'), ['A'], 'case-folded duplicates collapse');
});

test('a lookup carries its area hierarchy on the wire, and the key does not move', () => {
  const item = { type: 'activity', title: 'growth club - ice bath & sauna', location: 'Ao Nang', mapsQuery: 'Growth Club Ao Nang Krabi' };
  const ctx = { city: 'Krabi', country: 'Thailand', resolvePoint: () => null };
  const plain = L.placeLookupFor(item, ctx);
  const named = L.placeLookupFor(item, { ...ctx, resolveAreaNames: () => ['Mueang Krabi District', 'Krabi Province', 'Krabi', 'ao nang'] });
  assert.equal(named.key, plain.key, 'hints are not identity');
  // The row's own city is dropped from its own hints; everything else is kept once.
  assert.deepEqual(named.area.names, ['Mueang Krabi District', 'Krabi Province', 'Krabi']);
  const req = L.placeLookupRequest(named);
  assert.deepEqual(req.areaNames, ['Mueang Krabi District', 'Krabi Province', 'Krabi']);
  assert.equal('areaNames' in L.placeLookupRequest(plain), false, 'no hierarchy, no field');
});

test('the hierarchy is bounded at eight names', () => {
  const many = Array.from({ length: 20 }, (_, i) => 'Area ' + i);
  const lookup = L.placeLookupFor(
    { type: 'activity', title: 'Growth Club', location: 'Ao Nang' },
    { city: 'Ao Nang', country: 'Thailand', resolvePoint: () => null, resolveAreaNames: () => many },
  );
  assert.equal(L.placeLookupRequest(lookup).areaNames.length, 8);
});
