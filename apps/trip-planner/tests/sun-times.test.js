'use strict';

// Sunrise and sunset on the day banner (trip-logic.js sunTimes, validTimeZone).
//
// The oracle is NOT this code: every expected time below is the U.S. Naval
// Observatory's published answer for that date and position, from its public
// "Sun and Moon Data for One Day" service (aa.usno.navy.mil/api/rstt/oneday,
// queried 2026-12-09), written here as plain numbers. USNO gives the time to
// the minute and this code rounds to the nearest minute; NOAA's equations,
// which sunTimes implements, are stated as accurate to about a minute at
// these latitudes. A two-minute tolerance covers both roundings plus that
// minute, and is still far tighter than any mistake that matters (a wrong
// zone is an hour, a wrong day about a minute a day only near the solstices
// but whole hours at the wrong longitude sign).

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

const L = require('../js/trip-logic.js');

const TOL_MIN = 2;
const minutes = hm => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
const near = (got, want, label) => {
  assert.ok(got, `${label}: no time`);
  const d = Math.abs(minutes(got.hm) - minutes(want));
  assert.ok(Math.min(d, 1440 - d) <= TOL_MIN, `${label}: ${got.hm} vs USNO ${want}`);
};

// [label, date, lat, lon, IANA zone, USNO rise, USNO set, set's day shift]
const USNO = [
  ['Kyoto, winter', '2027-01-14', 35.0116, 135.7681, 'Asia/Tokyo', '07:05', '17:07', 0],
  ['Tokyo, winter', '2027-01-05', 35.6762, 139.6503, 'Asia/Tokyo', '06:52', '16:42', 0],
  ['Bangkok, no DST', '2027-01-23', 13.7563, 100.5018, 'Asia/Bangkok', '06:46', '18:14', 0],
  ['Quito, equator, equinox', '2027-03-20', -0.1807, -78.4678, 'America/Guayaquil', '06:18', '18:25', 0],
  ['London, midsummer (BST)', '2027-06-21', 51.5074, -0.1278, 'Europe/London', '04:43', '21:21', 0],
  // USNO applies DST by US rules only, so for Sydney it answered in standard
  // time (04:58 / 19:09 AEST); January is AEDT there, one hour later
  ['Sydney, southern summer (AEDT)', '2027-01-14', -33.8688, 151.2093, 'Australia/Sydney', '05:58', '20:09', 0],
  // the US clocks go forward at 02:00 on 2027-03-14: the day before is EST
  ['New York, the day before DST starts', '2027-03-13', 40.7128, -74.006, 'America/New_York', '06:11', '18:00', 0],
  ['New York, the day DST starts', '2027-03-14', 40.7128, -74.006, 'America/New_York', '07:10', '19:02', 0],
  // the sun sets after midnight: that evening's sunset is the next calendar day
  ['Reykjavik, midsummer, sunset after midnight', '2027-06-21', 64.1466, -21.9426, 'Atlantic/Reykjavik', '02:55', '00:04', 1],
];

for (const [label, date, lat, lon, tz, rise, set, setShift] of USNO) {
  test(`sunTimes matches USNO: ${label}`, () => {
    const t = L.sunTimes(date, lat, lon, tz);
    assert.equal(t.polar, null);
    near(t.rise, rise, `${label} sunrise`);
    near(t.set, set, `${label} sunset`);
    assert.equal(t.rise.shift, 0, 'sunrise is on the itinerary date');
    assert.equal(t.set.shift, setShift, 'sunset day shift');
    assert.ok(t.rise.ms < t.set.ms, 'rise before set');
  });
}

test('polar night and midnight sun say so and carry no times (USNO lists no rise and no set)', () => {
  assert.deepEqual(L.sunTimes('2027-12-21', 69.6492, 18.9553, 'Europe/Oslo'), { polar: 'night', rise: null, set: null });
  assert.deepEqual(L.sunTimes('2027-06-21', 69.6492, 18.9553, 'Europe/Oslo'), { polar: 'day', rise: null, set: null });
});

test('the times are the DESTINATION\'s wall clock: the same instant in another zone reads differently', () => {
  const tokyo = L.sunTimes('2027-01-14', 35.0116, 135.7681, 'Asia/Tokyo');
  const seoul = L.sunTimes('2027-01-14', 35.0116, 135.7681, 'Asia/Seoul'); // also UTC+9
  assert.equal(tokyo.rise.hm, seoul.rise.hm);
  const shanghai = L.sunTimes('2027-01-14', 35.0116, 135.7681, 'Asia/Shanghai'); // UTC+8
  assert.equal(minutes(tokyo.rise.hm) - minutes(shanghai.rise.hm), 60);
  assert.equal(tokyo.rise.ms, shanghai.rise.ms, 'the same instant');
});

test('the browser\'s own zone changes nothing (run under three TZ settings)', () => {
  const script = `const L = require(${JSON.stringify(require.resolve('../js/trip-logic.js'))});
    process.stdout.write(JSON.stringify(['2027-01-14', '2027-06-21', '2027-03-14'].map(d => L.sunTimes(d, 35.0116, 135.7681, 'Asia/Tokyo'))));`;
  const outs = ['UTC', 'America/Los_Angeles', 'Pacific/Kiritimati'].map(TZ => {
    const r = spawnSync(process.execPath, ['-e', script], { env: { ...process.env, TZ }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  });
  assert.equal(outs[1], outs[0]);
  assert.equal(outs[2], outs[0]);
});

test('nothing is guessed: a missing or unusable date, position or zone gives null', () => {
  assert.equal(L.sunTimes('2027-01-14', 35, 135.7, ''), null);
  assert.equal(L.sunTimes('2027-01-14', 35, 135.7, 'Not/AZone'), null);
  assert.equal(L.sunTimes('2027-01-14', 35, 135.7, 'Etc/GMT-9'), null, 'a nautical zone is not a place\'s civil time');
  assert.equal(L.sunTimes('2027-01-14', null, 135.7, 'Asia/Tokyo'), null);
  assert.equal(L.sunTimes('2027-01-14', 95, 135.7, 'Asia/Tokyo'), null);
  assert.equal(L.sunTimes('2027-02-30', 35, 135.7, 'Asia/Tokyo'), null);
  assert.equal(L.sunTimes('', 35, 135.7, 'Asia/Tokyo'), null);
});

test('validTimeZone: Area/City zones only', () => {
  for (const z of ['Asia/Tokyo', 'America/Argentina/Buenos_Aires', 'Europe/London', 'America/Port-au-Prince']) assert.equal(L.validTimeZone(z), true, z);
  for (const z of ['GMT', 'UTC', 'Etc/GMT+2', 'Etc/UTC', '', null, 42, 'Asia/Nowhere', 'Asia/Tokyo; x']) assert.equal(L.validTimeZone(z), false, String(z));
});

test('every day of a year at mid-latitudes yields one rise before one set, a day length that changes smoothly', () => {
  let prev = null;
  for (let d = 0; d < 365; d++) {
    const date = new Date(Date.UTC(2027, 0, 1 + d)).toISOString().slice(0, 10);
    const t = L.sunTimes(date, 35.0116, 135.7681, 'Asia/Tokyo');
    assert.equal(t.polar, null, date);
    assert.equal(t.rise.shift, 0, date);
    assert.equal(t.set.shift, 0, date);
    const len = (t.set.ms - t.rise.ms) / 60000;
    if (prev != null) assert.ok(Math.abs(len - prev) < 3, `${date}: day length jumped ${prev} -> ${len}`);
    prev = len;
  }
});

// ---------- the zone, without any weather answer (2026-12-10) ----------
// countryZone is the IANA database's own country table: checked here against
// the zone.tab this machine's tzdata ships (an independent copy of the same
// source), so a hand-edited or stale entry fails. Skipped only where the file
// does not exist.
test('countryZone: every single-zone country of zone.tab, and no country with several', (t) => {
  const fs = require('node:fs');
  const file = '/usr/share/zoneinfo/zone.tab';
  if (!fs.existsSync(file)) { t.skip('no system zone.tab'); return; }
  const byCc = new Map();
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const [cc, , zone] = line.split('\t');
    byCc.set(cc, [...(byCc.get(cc) || []), zone]);
  }
  let checked = 0;
  for (const [cc, zones] of byCc) {
    if (zones.length === 1) {
      // a zone this tzdata has and the table lacks is a newer release, not an error
      const z = L.countryZone(cc);
      if (z) { assert.equal(z, zones[0], cc); checked++; }
    } else {
      assert.equal(L.countryZone(cc), '', `${cc} has ${zones.length} zones and must not be guessed`);
    }
  }
  assert.ok(checked >= 200, `checked ${checked}`);
  assert.equal(L.countryZone('jp'), 'Asia/Tokyo');
  assert.equal(L.countryZone('TH'), 'Asia/Bangkok');
  assert.equal(L.countryZone(''), '');
  assert.equal(L.countryZone('XX'), '');
});

test('with the country zone, Kyoto and Bangkok times need no weather answer (USNO 2027-01-14 and 2027-01-23)', () => {
  const kyoto = L.sunTimes('2027-01-14', 35.0116, 135.7681, L.countryZone('JP'));
  assert.deepEqual([kyoto.rise.hm, kyoto.set.hm], ['07:05', '17:07']);
  const bkk = L.sunTimes('2027-01-23', 13.7563, 100.5018, L.countryZone('TH'));
  assert.deepEqual([bkk.rise.hm, bkk.set.hm], ['06:46', '18:14']);
});

// Where the sun is calculated (2026-12-10): the city's geocode only when
// trusted; else a place located that day in that city; else nothing.
test('sunPointFor: a trusted city point is used; an untrusted one never is', () => {
  const city = { lat: 35.0116, lon: 135.7681 };
  assert.deepEqual(L.sunPointFor(city, true, [], 'Asia/Tokyo', '2027-01-14'), { lat: 35.0116, lon: 135.7681, from: '' });
  // a namesake islet 600 km away, low confidence, and nothing located that day
  assert.equal(L.sunPointFor({ lat: 11.82, lon: 102.45 }, false, [], 'Asia/Bangkok', '2027-01-25'), null);
});

test('sunPointFor: with an untrusted city, the day\'s located place stands in, and its name is given', () => {
  const day = [{ lat: 7.74, lon: 98.77, name: 'Harbour Lodge' }, { lat: 7.75, lon: 98.78, name: 'Pier Cafe' }];
  const p = L.sunPointFor({ lat: 11.82, lon: 102.45 }, false, day, 'Asia/Bangkok', '2027-01-25');
  assert.deepEqual(p, { lat: 7.74, lon: 98.77, from: 'Harbour Lodge' });
  // and the times are that place's, not the namesake's (independent: USNO-style
  // check that they differ by the 600 km, sunset about 20 minutes later)
  const at = L.sunTimes('2027-01-25', p.lat, p.lon, 'Asia/Bangkok'), wrong = L.sunTimes('2027-01-25', 11.82, 102.45, 'Asia/Bangkok');
  const min = hm => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));
  assert.ok(min(at.set.hm) - min(wrong.set.hm) >= 15, `${at.set.hm} vs ${wrong.set.hm}`);
});

test('sunPointFor: a zone that cannot be the place\'s clock refuses the stand-in', () => {
  // a point in Thailand read against New York's zone: 12 hours from its longitude
  assert.equal(L.sunPointFor(null, false, [{ lat: 7.74, lon: 98.77, name: 'X' }], 'America/New_York', '2027-01-25'), null);
  // no zone, no times
  assert.equal(L.sunPointFor(null, false, [{ lat: 7.74, lon: 98.77, name: 'X' }], '', '2027-01-25'), null);
  // points that are not points are skipped
  assert.deepEqual(L.sunPointFor(null, false, [{ lat: 'x', lon: 1 }, { lat: 7.74, lon: 98.77, name: 'Y' }], 'Asia/Bangkok', '2027-01-25').from, 'Y');
});
