import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchConfidence, hasCompetingDiscriminator, normalizeArea, addressTextOf } from '../lib/tp-places-match.mjs';
import {
  resolveQueries, idCacheKey, rejectionSignature,
} from '../lib/tp-places-lookup.mjs';

// OWNER REPORT, 2026-12-05. A Trip Agenda row "growth club - ice bath & sauna"
// in Krabi read "Not found on Google" while its Maps link, a search for
// "Growth Club Ao Nang Krabi", opened the right business. Measured on
// production the same day: that query answered `no_match / low_confidence`,
// and the same place spelled with Google's display name resolved to
// ChIJ9S9RKbOVUTARYZ3foplW4Cs. The name gate refused it twice over:
//   - "ao nang" (in the query) and "ice bath sauna" (in the name) read as
//     competing discriminators, although "Ao Nang" is the place's own address;
//   - scored over the whole name, the query covers 2 of 5 words (0.4).
// The candidate below is Google's own Place Details answer (languageCode=en),
// read on 2026-12-06 through a temporary diagnostic deploy: the district and
// province come back in THAI script even in English, which the owner's Maps
// page ("Mueang Krabi District, Krabi 81000") does not show.

const GROWTH = {
  name: 'growth club - ice bath & sauna',
  address: '1380 Village No. 2, Ao Nang Subdistrict, 1380, Subdistrict, ตำบล อ่าวนาง อำเภอเมืองกระบี่ กระบี่ 81000, Thailand',
  addressComponents: [
    { longText: '1380 Village No. 2, Ao Nang Subdistrict' },
    { longText: '1380', shortText: '1380', types: ['subpremise'] },
    { longText: 'Subdistrict', shortText: 'Subdistrict', types: ['point_of_interest', 'establishment'] },
    { longText: 'ตำบล อ่าวนาง', shortText: 'ตำบล อ่าวนาง', types: ['locality', 'political'] },
    { longText: 'อำเภอเมืองกระบี่', shortText: 'อำเภอเมืองกระบี่', types: ['administrative_area_level_2', 'political'] },
    { longText: 'กระบี่', shortText: 'จ.กระบี่', types: ['administrative_area_level_1', 'political'] },
    { longText: 'Thailand', shortText: 'TH', types: ['country', 'political'] },
    { longText: '81000', shortText: '81000', types: ['postal_code'] },
  ],
  lat: 8.0471803,
  lon: 98.8475054,
};
const GROWTH_ADDR = addressTextOf(GROWTH);
const QUERY = 'Growth Club Ao Nang Krabi';
// What Nominatim (addressdetails=1, accept-language=en) answers for "Ao Nang",
// measured 2026-12-06: the hierarchy the client sends as areaNames.
const AO_NANG_NAMES = ['Mueang Krabi District', 'Krabi Province'];

test('the reported row: Google\'s own top hit is accepted, whatever city the row names', () => {
  for (const [city, areaNames] of [['Krabi'], ['Ao Nang', AO_NANG_NAMES], ['Ao Nang, Krabi']]) {
    const area = normalizeArea({ city, country: 'Thailand', areaNames });
    const m = matchConfidence(QUERY, GROWTH.name, area, GROWTH_ADDR);
    assert.equal(m.confident, true, `city "${city}": ${JSON.stringify(m)}`);
  }
  // With no area at all, nothing says "Krabi" is a place (Google's address has
  // it only in Thai), so the unknown word is refused: the safe direction. Every
  // itinerary row sends its city; only context-free one-off lookups send none.
  assert.equal(matchConfidence(QUERY, GROWTH.name, null, GROWTH_ADDR).confident, false);
});

test('every spaced separator marks a descriptor tail', () => {
  for (const sep of [' - ', ' – ', ' — ', ' | ', ' · ', ': ']) {
    const name = `growth club${sep}ice bath & sauna`;
    const area = normalizeArea({ city: 'Krabi', country: 'Thailand' });
    assert.equal(matchConfidence(QUERY, name, area, GROWTH_ADDR).confident, true, JSON.stringify(sep));
  }
});

test('a hyphen inside a name is not a separator (the chain-sibling case still refuses)', () => {
  const area = normalizeArea({ city: 'Phuket', country: 'Thailand' });
  const addr = 'Kata, Karon, Mueang Phuket District, Phuket 83100, Thailand';
  const m = matchConfidence('Sugar Marina Hotel -FASHION- Kata Beach', 'Sugar Marina Hotel -POP- Kata Beach', area, addr);
  assert.equal(m.confident, false);
});

test('the head must be fully named by the query', () => {
  // Only one of the head's two words is in the query: a different business.
  const m = matchConfidence('Growth Fitness Ao Nang Krabi', 'growth club - ice bath & sauna', null, GROWTH_ADDR);
  assert.equal(m.confident, false, JSON.stringify(m));
});

test('a tail naming a different branch is still refused', () => {
  const area = normalizeArea({ city: 'Phuket', country: 'Thailand' });
  const patong = '199 Rat-U-Thit 200 Pi Rd, Patong, Kathu District, Phuket 83150, Thailand';
  const m = matchConfidence('Starbucks Kata Beach Phuket', 'Starbucks - Patong', area, patong);
  assert.equal(m.confident, false, JSON.stringify(m));
});

test('a query locality the candidate\'s address does NOT contain still competes', () => {
  // Same name, but the branch Google answered with is in Phuket, not Ao Nang.
  const area = normalizeArea({ city: 'Krabi', country: 'Thailand' });
  const phuket = '12 Thepkasattri Rd, Talat Yai, Mueang Phuket District, Phuket 83000, Thailand';
  assert.equal(hasCompetingDiscriminator(QUERY, GROWTH.name, area, phuket), true);
  assert.equal(matchConfidence(QUERY, GROWTH.name, area, phuket).confident, false);
});

test('a single shared head word does not carry a different business', () => {
  // "bay" is the query's own word and is in no address: the names compete.
  const area = normalizeArea({ city: 'Ko Phi Phi', country: 'Thailand' });
  const m = matchConfidence('Maya Bay Ko Phi Phi', 'Maya - Thai Restaurant', area, 'Ton Sai Village, Ko Phi Phi, Krabi 81000, Thailand');
  assert.equal(m.confident, false, JSON.stringify(m));
});

test('address words are stripped from the QUERY side only', () => {
  // If the place side were stripped too, "Patong" (in its own address) would
  // vanish from the name and the branch conflict above would disappear.
  const patong = 'Patong, Kathu District, Phuket 83150, Thailand';
  assert.equal(hasCompetingDiscriminator('Starbucks Kata', 'Starbucks Patong', null, patong), true);
});

test('through the pipeline: the reported query resolves to the place, and a j1 refusal is not replayed', async () => {
  const raw = { q: QUERY, id: 'row', city: 'Krabi', country: 'Thailand' };
  const area = normalizeArea(raw);
  const key = idCacheKey(QUERY, area);
  const NOW = Date.UTC(2026, 11, 5, 12);
  // What production held before this fix: the place ID with a j1 refusal.
  const oldSig = rejectionSignature(area, '').replace(/^[^|]+/, 'j1');
  assert.notEqual(oldSig, rejectionSignature(area, ''));
  const map = new Map([[key, { placeId: 'ChIJ9S9RKbOVUTARYZ3foplW4Cs', at: NOW - 1000, rejected: [{ reason: 'low_confidence', sig: oldSig, at: NOW - 1000 }] }]]);
  const cache = { async get(k) { return map.get(k) || null; }, async set(k, v) { map.set(k, v); } };
  const details = [];
  const { results } = await resolveQueries({
    queries: [raw], cache, now: NOW, budget: 5,
    findPlaceId: async () => 'ChIJ9S9RKbOVUTARYZ3foplW4Cs',
    fetchDetails: async pid => { details.push(pid); return { ...GROWTH }; },
  });
  assert.equal(results[0].status, 'ok', JSON.stringify(results[0]));
  assert.equal(results[0].placeId, 'ChIJ9S9RKbOVUTARYZ3foplW4Cs');
  assert.deepEqual(details, ['ChIJ9S9RKbOVUTARYZ3foplW4Cs'], 'the old verdict was re-judged, not replayed');
});
