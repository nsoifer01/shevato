import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchConfidence, normalizeArea, addressTextOf } from '../lib/tp-places-match.mjs';
import { resolveQueries, idCacheKey, rejectionSignature } from '../lib/tp-places-lookup.mjs';
import { clampBody } from '../tp-places.mjs';

// OWNER REPORT, 2026-12-06, after #714. Three rows still read as not found,
// each from production evidence (the ID cache in the Blobs store, and Google's
// Place Details answer read through a temporary diagnostic deploy):
//   - "Gold's Gym Hamamatsucho Tokyo": Google names it "Gold's Gym
//     Hamamatsu-cho, Tokyo" (same place ID, ChIJ_z_pc8yLGGARjn10Uo-dH0Q). One
//     word split by a hyphen became two words that match nothing.
//   - "Growth Club Ao Nang Krabi" on a row filed under "Ao Nang": Google
//     returns the district and province in Thai script even with
//     languageCode=en, so "Krabi" was read as a second business name.
//   - "InterContinental Tokyo Shinagawa": refused on 2026-12-01 under j1, when
//     the hotel still carried its former name (the trip's own cache keys say
//     "ex the strings"). Its address names "Shinagawa East One Tower".

const near = (lat, lon) => ({ lat, lon });

test('a word split by a hyphen or a space is the same word', () => {
  const area = normalizeArea({ city: 'Tokyo', country: 'Japan' });
  const addr = '1-2-3 Kaigan, Minato City, Tokyo 105-0022, Japan';
  for (const q of ["Gold's Gym Hamamatsucho Tokyo", "Gold's Gym Hamamatsucho", "GOLD'S GYM HAMAMATSUCHO TOKYO"]) {
    const m = matchConfidence(q, "Gold's Gym Hamamatsu-cho, Tokyo", area, addr);
    assert.equal(m.confident, true, `${q}: ${JSON.stringify(m)}`);
  }
  // The other way round: the query splits what Google writes as one word.
  const m = matchConfidence("Gold's Gym Hamamatsu-cho", "Gold's Gym Hamamatsucho Tokyo", area, addr);
  assert.equal(m.confident, true, JSON.stringify(m));
  // And through a descriptor tail, where whole-name containment cannot help.
  const t = matchConfidence('Shin-Okubo Fitness', 'Shinokubo Fitness - 24h gym & sauna', area, addr);
  assert.equal(t.confident, true, JSON.stringify(t));
});

test('joining words never invents a match: a different branch is still refused', () => {
  const area = normalizeArea({ city: 'Tokyo', country: 'Japan' });
  // The two branch names share no spelling, joined or not.
  const m = matchConfidence("Gold's Gym Hamamatsucho Tokyo", "Gold's Gym Harajuku Tokyo", area,
    '6-31-17 Jingumae, Shibuya, Tokyo 150-0001, Japan');
  assert.equal(m.confident, false, JSON.stringify(m));
  const s = matchConfidence('Sugar Marina Hotel -FASHION- Kata Beach', 'Sugar Marina Hotel -POP- Kata Beach',
    normalizeArea({ city: 'Phuket', country: 'Thailand' }), 'Kata, Karon, Mueang Phuket District, Phuket 83100, Thailand');
  assert.equal(s.confident, false, JSON.stringify(s));
});

test('the area\'s hierarchy names are search hints, not business names', () => {
  const growth = {
    name: 'growth club - ice bath & sauna',
    address: '1380 Village No. 2, Ao Nang Subdistrict, 1380, Subdistrict, ตำบล อ่าวนาง อำเภอเมืองกระบี่ กระบี่ 81000, Thailand',
  };
  const without = normalizeArea({ city: 'Ao Nang', country: 'Thailand' });
  const withNames = normalizeArea({ city: 'Ao Nang', country: 'Thailand', areaNames: ['Mueang Krabi District', 'Krabi Province'] });
  // Without the hierarchy the gate cannot know "Krabi" is a place: that is the
  // defect, kept visible here so the dependency on the client's names is pinned.
  assert.equal(matchConfidence('Growth Club Ao Nang Krabi', growth.name, without, addressTextOf(growth)).confident, false);
  assert.equal(matchConfidence('Growth Club Ao Nang Krabi', growth.name, withNames, addressTextOf(growth)).confident, true);
});

test('hierarchy names do not let a different branch through', () => {
  // A row in Kata whose hierarchy names the province: the Patong branch is
  // still a contradiction, because "Kata" is neither a hint nor in its address.
  const area = normalizeArea({ city: 'Kata', country: 'Thailand', areaNames: ['Karon', 'Mueang Phuket District', 'Phuket Province'] });
  const patong = '199 Rat-U-Thit 200 Pi Rd, Patong, Kathu District, Phuket 83150, Thailand';
  const m = matchConfidence('Starbucks Kata Beach Phuket', 'Starbucks - Patong', area, patong);
  assert.equal(m.confident, false, JSON.stringify(m));
});

test('a renamed hotel: the former name with the locality in its address still matches', () => {
  const area = normalizeArea({ city: 'Tokyo', country: 'Japan' });
  const addr = 'Shinagawa East One Tower 26F, 32F, 2-chōme-16-1 Kōnan, Minato City, Tokyo 108-8282, Japan';
  for (const name of ['The Strings by InterContinental Tokyo', 'InterContinental Tokyo Shinagawa by IHG']) {
    const m = matchConfidence('InterContinental Tokyo Shinagawa', name, area, addr);
    assert.equal(m.confident, true, `${name}: ${JSON.stringify(m)}`);
  }
});

test('areaNames reach the gate through the request clamp, bounded', () => {
  const names = Array.from({ length: 12 }, (_, i) => `Name ${i} ${'x'.repeat(100)}`);
  const body = clampBody({ clientId: 'c', queries: [{ q: 'Growth Club', id: 'a', city: 'Ao Nang', areaNames: [...names, 7, null, ''] }] });
  const sent = body.queries[0].areaNames;
  assert.equal(sent.length, 8);
  assert.ok(sent.every(n => typeof n === 'string' && n.length <= 80));
  const area = normalizeArea(body.queries[0]);
  assert.equal(area.names.length, 8);
  assert.equal(normalizeArea({ city: 'Ao Nang' }).names, undefined, 'no names, no field');
});

test('a refusal reached without the hierarchy is not replayed once it is sent', async () => {
  const raw = { q: 'Growth Club Ao Nang Krabi', id: 'row', city: 'Ao Nang', country: 'Thailand', lat: 8.0363, lon: 98.8169 };
  const withNames = { ...raw, areaNames: ['Mueang Krabi District', 'Krabi Province'] };
  const before = normalizeArea(raw), after = normalizeArea(withNames);
  assert.notEqual(rejectionSignature(before, ''), rejectionSignature(after, ''));
  assert.equal(idCacheKey(raw.q, before), idCacheKey(raw.q, after), 'the names are not part of the cache key');

  const NOW = Date.UTC(2026, 11, 6, 3);
  const key = idCacheKey(raw.q, before);
  const pid = 'ChIJ9S9RKbOVUTARYZ3foplW4Cs';
  // What production held: the place ID and a j2 refusal for this signature.
  const j2 = rejectionSignature(before, '').replace(/^[^|]+/, 'j2');
  const map = new Map([[key, { placeId: pid, at: NOW - 1000, rejected: [{ reason: 'low_confidence', sig: j2, at: NOW - 1000 }] }]]);
  const cache = { async get(k) { return map.get(k) || null; }, async set(k, v) { map.set(k, v); } };
  const place = {
    name: 'growth club - ice bath & sauna',
    address: '1380 Village No. 2, Ao Nang Subdistrict, 1380, Subdistrict, ตำบล อ่าวนาง อำเภอเมืองกระบี่ กระบี่ 81000, Thailand',
    ...near(8.0471803, 98.8475054),
  };
  const details = [];
  const { results } = await resolveQueries({
    queries: [withNames], cache, now: NOW, budget: 5,
    findPlaceId: async () => pid,
    fetchDetails: async id => { details.push(id); return { ...place }; },
  });
  assert.equal(results[0].status, 'ok', JSON.stringify(results[0]));
  assert.equal(results[0].placeId, pid);
  assert.equal(results[0].verified, true);
  assert.deepEqual(details, [pid], 'the stored refusal was re-judged, not replayed');
});
