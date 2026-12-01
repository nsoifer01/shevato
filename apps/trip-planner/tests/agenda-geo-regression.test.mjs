// The owner's 2026-11-30 report: pasting a one-day-per-stop agenda into "Add
// the AI's reply" listed "Khao Lak-Lam Ru National Park ... is about 216 km from
// that night's stay, Seabreeze Khaolak Resort" (and the resort's own pool, and Bang
// Niang Market), and every Phi Phi activity about 607 km from Palmcove Phi Phi
// Hotel And Resort, plus two impossible-travel warnings built on the same
// numbers.
//
// The state is reproduced, not idealised. The two stays carry the canonical
// position a Places lookup persists (item.place), and the geocode cache holds
// what Nominatim REALLY answers for the two names (captured 2026-11-30):
//   "Khao Lak"   -> a peak in Phatthalung Province, scored `low`
//   "Ko Phi Phi" -> Ko Phi, an islet in Trat Province, scored `low`
// Measured from those, the new items land 215.6 km and 607.1 km away - the
// exact figures on the owner's screen. The independent oracle is geography:
// every one of these stops is within a few km of its stay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bootApp, makeStorage, target, LS_KEY } from './app-harness.mjs';

const fixture = (name) => readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)), 'utf8');
const EXPORT = JSON.parse(fixture('synthetic-40-day-trip.json'));
const AGENDA = fixture('acceptance/owner-agenda-one-day-per-stop.json');

// Nominatim's top answer for each name, as the app stores it (pumpGeo).
const NOMINATIM_LOW = {
  'khao lak': { lat: 7.5027444, lon: 99.8341053, name: 'Khao Lak', cc: 'TH', country: 'Thailand', conf: 'low', kind: 'peak' },
  'ko phi phi': { lat: 11.8237522, lon: 102.4463456, name: 'Ko Phi', cc: 'TH', country: 'Thailand', conf: 'low', kind: 'islet' },
};
// Where the two stays really are (Nominatim captures of the Khao Lak beach
// strip and of Tonsai, Phi Phi Don, 2026-11-30), as a resolved place record.
const STAY_PLACES = {
  'Seabreeze Khaolak Resort': { id: 'fixture-x10-khaolak', lat: 8.6398511, lon: 98.2481289, city: 'Khao Lak' },
  'Palm Cove Phi Phi Hotel And Resort': { id: 'fixture-Palmcove', lat: 7.7391658, lon: 98.7694487, city: 'Ko Phi Phi' },
};

function seeded({ geo = NOMINATIM_LOW, places = STAY_PLACES } = {}) {
  const trip = structuredClone(EXPORT.trip);
  const at = Date.now();
  for (const it of trip.items) {
    const p = places[it.title];
    if (p) it.place = { ...p, at };
  }
  return makeStorage({
    [LS_KEY]: { version: 1, activeTripId: trip.id, trips: [trip] },
    'trip-planner:assist:tier': 'copy',
    'trip-planner:geo:v3': geo,
  });
}

async function preview(app, text) {
  app.$('#assistPasteBox').value = text;
  await Promise.all(app.$('#assistTierBody').dispatch('input', { target: app.$('#assistPasteBox') }));
  app.runTimers();
  await app.settle();
  return String(app.$('#assistPasteSummary').innerHTML);
}

test('owner report: no stop on Khao Lak or Phi Phi is measured from a low-confidence centroid', async () => {
  const app = bootApp({ storage: seeded() });
  const html = await preview(app, AGENDA);
  assert.match(html, /43 items/);
  assert.doesNotMatch(html, /21\d km from that night/, 'the 216 km Khao Lak warning is gone');
  assert.doesNotMatch(html, /60\d km from that night/, 'the 607 km Phi Phi warning is gone');
  assert.doesNotMatch(html, /Small Sandy Beach&quot; is about .* away but is scheduled/, 'no impossible hop from the wrong centroid');
  assert.doesNotMatch(html, /Long Beach \(Hat Yao\)&quot; is about .* away but is scheduled/, 'no impossible hop from the wrong centroid');
  // and it says what it could not measure, instead of measuring it wrongly
  assert.match(html, /travel time and distance for \d+ items? with no exact location/);
  assert.deepEqual(app.errors, []);
});

test('the same agenda with the SAME wrong centroids but no stay positions still raises no distance warning', async () => {
  const app = bootApp({ storage: seeded({ places: {} }) });
  const html = await preview(app, AGENDA);
  assert.doesNotMatch(html, /km from that night/);
  assert.doesNotMatch(html, /away but is scheduled/);
});

test('a CONFIDENT centroid of another city still raises the legitimate far-from-stay and impossible-hop warnings', async () => {
  // Wat Pho placed on the Khao Lak day: Bangkok is genuinely ~650 km away and
  // the app's classifier vouches for the "Bangkok" centroid.
  const geo = { ...NOMINATIM_LOW, bangkok: { lat: 13.7524938, lon: 100.4935089, name: 'Bangkok', cc: 'TH', country: 'Thailand', conf: 'confident', kind: 'city' } };
  const app = bootApp({ storage: seeded({ geo }) });
  const html = await preview(app, JSON.stringify([
    { type: 'activity', title: 'Seabreeze Khaolak Resort \u2014 breakfast', location: 'Khao Lak', startDate: '2027-01-20', startTime: '09:00', endTime: '09:45', mapsQuery: 'Seabreeze Khaolak Resort Khao Lak' },
    { type: 'activity', title: 'Wat Pho', location: 'Bangkok', startDate: '2027-01-20', startTime: '10:00', endTime: '11:00', mapsQuery: 'Wat Pho Bangkok' },
  ]));
  assert.match(html, /&quot;Wat Pho&quot; on Jan 20, 2027 is about 6\d\d km from that night&#39;s stay, &quot;Seabreeze Khaolak Resort&quot;/);
  assert.deepEqual(app.errors, []);
});

test('an ACTIVITY whose title is a geocoded name does not borrow that point as its doorstep (only a stay may)', async () => {
  // The import used to pass every item's title to placePoint's hotel-picker
  // rung. "Ko Phi Phi" is in the geocode cache (the Trat islet), so a day
  // trip titled "Ko Phi Phi" on the Phuket day read that islet back stamped
  // as a VENUE point - which no centroid rule then questioned.
  const places = { ...STAY_PLACES, 'Coral Lagoon Hotel - SEASIDE - Kata Beach': { id: 'fixture-sugar-marina', lat: 7.8197, lon: 98.2988, city: 'Phuket' } };
  const app = bootApp({ storage: seeded({ places }) });
  const html = await preview(app, JSON.stringify([
    { type: 'activity', title: 'Ko Phi Phi', location: 'Phuket', startDate: '2027-02-01', startTime: '08:00', endTime: '17:00' },
  ]));
  assert.doesNotMatch(html, /km from that night/);
  assert.match(html, /travel time and distance for 1 item\b/);
});

export { seeded, preview, AGENDA, NOMINATIM_LOW, STAY_PLACES, target };
