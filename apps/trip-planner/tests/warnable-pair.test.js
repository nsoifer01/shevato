'use strict';

// WHICH TWO POINTS MAY CARRY A WARNING (owner report, 2026-11-30): the agenda
// import printed "216 km from that night's stay" for stops in Khao Lak and
// "607 km" for stops on Phi Phi, measured from Nominatim's `low`-scored answers
// for the two names (a peak in Phatthalung, an islet in Trat). warnablePair is
// the one rule both warning paths (the import summary and the assistant cards'
// impossible-hop line) now go through.
//
// The oracle is written out here from geography and the rule's own definition,
// never from the engine: two Phi Phi points 1.6 km apart cannot be "hours"
// apart, and Bangkok really is ~650 km from Khao Lak.

const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../js/trip-logic.js');

const venue = (lat, lon, cityKey) => ({ lat, lon, precision: 'venue', cityKey });
const centroid = (lat, lon, cityKey, conf) => ({ lat, lon, precision: 'city', cityKey, conf, standin: true });

const Palmcove = venue(7.7391658, 98.7694487, 'c:ko phi phi');
const LONG_BEACH = venue(7.7290, 98.7790, 'c:ko phi phi'); // ~1.6 km from Tonsai
const TRAT_ISLET = centroid(11.8237522, 102.4463456, 'c:ko phi phi', 'low');
const Seabreeze = venue(8.6398511, 98.2481289, 'c:khao lak');
const PHATTHALUNG_PEAK = centroid(7.5027444, 99.8341053, 'c:khao lak', 'low');
const BANGKOK = centroid(13.7524938, 100.4935089, 'c:bangkok', 'confident');
const KHAO_LAK_OK = centroid(8.6125282, 98.2419172, 'c:khao lak', 'confident');

test('two venue points always qualify, wherever they are', () => {
  assert.equal(L.warnablePair(Palmcove, LONG_BEACH), true);
  assert.equal(L.warnablePair(Seabreeze, Palmcove), true);
});

test('a low-confidence centroid never qualifies, in either position, same city or not', () => {
  assert.equal(L.warnablePair(TRAT_ISLET, Palmcove), false);
  assert.equal(L.warnablePair(Palmcove, TRAT_ISLET), false);
  assert.equal(L.warnablePair(PHATTHALUNG_PEAK, Seabreeze), false);
  assert.equal(L.warnablePair(PHATTHALUNG_PEAK, BANGKOK), false, 'different cities do not rescue a low centroid');
});

test('a confident centroid qualifies against another city, never inside its own', () => {
  assert.equal(L.warnablePair(BANGKOK, Seabreeze), true);
  assert.equal(L.warnablePair(Seabreeze, BANGKOK), true);
  assert.equal(L.warnablePair(KHAO_LAK_OK, Seabreeze), false, 'inside one city a centroid resolves nothing');
  assert.equal(L.warnablePair(KHAO_LAK_OK, BANGKOK), true);
  assert.equal(L.warnablePair(centroid(1, 1, '', 'confident'), Seabreeze), false, 'no city key, no comparison');
});

test('points without a precision field (callers that predate it) are judged as before', () => {
  assert.equal(L.warnablePair({ lat: 1, lon: 1 }, { lat: 2, lon: 2 }), true);
  assert.equal(L.warnablePair(null, Seabreeze), false);
});

test('impossibleHops: the Phi Phi morning measured from the Trat islet is not a clash; the same morning between real points is judged on its real distance', () => {
  const stops = (a, b) => [{ ...a, time: '09:00', label: 'Breakfast' }, { ...b, time: '10:15', label: 'Long Beach' }];
  // the report: 1 hr 15 min after breakfast, "about 1 hr 24 min away"
  assert.deepEqual(L.impossibleHops(stops(Palmcove, TRAT_ISLET)), []);
  assert.deepEqual(L.impossibleHops(stops(Palmcove, LONG_BEACH)), [], '1.6 km in 75 minutes is easy');
});

test('impossibleHops still flags a genuinely impossible day: Khao Lak breakfast, Bangkok at 10:00', () => {
  const out = L.impossibleHops([
    { ...Seabreeze, time: '09:00', label: 'Breakfast' },
    { ...BANGKOK, time: '10:00', label: 'Wat Pho' },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].to, 'Wat Pho');
  assert.ok(out[0].needMin > 60, `needs more than the 60 min available, got ${out[0].needMin}`);
});
