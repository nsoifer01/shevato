// Trip Planner E2E: WHAT IS A STOP ON A ROUTE (owner report, 2026-12-08).
//
// Jan 23 2027, Railay. The day footer read "Gym: Railay Tidewater Resort & Spa not
// located". That item is a NOTE: a ranked list of gyms with Maps and
// directions links, not a place anyone goes to. Every Days-view row except a
// check-out row was stamped as a stop, so the note joined the day's route
// chain through its Location field ("Railay"). With "railay" missing from
// the geocode cache it was reported as an unlocated stop. With it cached the
// note became a city-centroid stop: an extra leg in the chips and the total,
// an extra stop at the end of the Google Maps route and the Day route map, and
// a separate stop on the trip Map view and in the GPX export whenever its
// spelling differed from the place before it. A CANCELLED item went the same
// way on the Days view.
//
// The rule now lives in one place, TripLogic.isRouteStop, and every surface
// below asks it. This suite drives each surface with a cold and a populated
// geocode cache, with a note whose city matches the stop before it and one
// whose city does not, and checks the legitimate rows (stays, activities, a
// return-to-hotel leg, between-city transport, an activity that genuinely
// cannot be located) still behave as before. Block C covers the assistant's
// cards (a suggested note is not a stop either), and block D the one list that
// is NOT a route and must keep counting a note's Location: visa destinations.
//
// Block G: a day's places are located from OpenStreetMap by name and city,
// with no rating lookup, and the strip names only what the map does not have
// (owner report, 2026-12-09).
//
// Block E checks where a day starts and ends (the bed slept in, tonight's
// bed), and block F flight days: a flight is a break between two ground
// segments, never a leg, with its airports placed only from the bundled
// airports table (data/airports.json, read here directly).
//
// The expected values are not read from the app: leg counts, labels and route
// stops follow from the fixture by the rule, and distances are computed here
// with the haversine formula from the fixture's own coordinates.
import {
  APP, recorder, freshIds, item, trip, dbOf, iso, gotoHard,
  openApp, tpErrors, closePage, evaluate, waitForExpr, clickSel,
  switchView, menuAct, escape, pressKey, setValue, expandTimeline, saveItem, readDb, routesSettled,
} from './helpers.mjs';
import { EXTERNAL_HOSTS } from '../../../tests/browser/cdp.mjs';
import TripLogic from '../js/trip-logic.js';
import { readFileSync } from 'node:fs';

const EARTH_KM = 6371;
const rad = d => (d * Math.PI) / 180;
function km(a, b) {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(s)));
}
const MI = 1.609344;

// Geography of the fixture (Railay and Phi Phi, as on the owner's trip).
const HOTEL_A = { lat: 8.0094, lon: 98.8409 };   // Cliffside Resort, Railay Beach
const CAFE = { lat: 8.0130, lon: 98.8380 };      // ~0.5 km from the hotel
const LAGOON = { lat: 8.0050, lon: 98.8390 };    // ~0.5 km from the hotel
const KAYAK = { lat: 8.0300, lon: 98.8200 };     // the CANCELLED plan, ~3 km away
const HOTEL_B = { lat: 7.7386, lon: 98.7770 };   // Tonsai Bay Hotel, Ko Phi Phi
const REGGAE = { lat: 7.7399, lon: 98.7735 };    // ~0.4 km from hotel B
const VIEW = { lat: 8.0180, lon: 98.8350 };      // a suggested viewpoint, ~0.7 km from the cafe
const VIEW_Q = 'Railay Viewpoint Railay Beach';

// Block E: where a day starts and ends. Every stay and activity carries its
// own canonical point, so the expected legs follow from these coordinates and
// the rule alone, whatever the geocode cache holds.
const E = { P: { lat: 7.8840, lon: 98.3900 }, Q: { lat: 7.9500, lon: 98.3300 }, MARKET: { lat: 7.9550, lon: 98.3350 },
  R: { lat: 7.9600, lon: 98.3400 }, S: { lat: 7.9700, lon: 98.3500 }, SUNSET: { lat: 7.9750, lon: 98.3450 },
  CAFE: { lat: 7.9720, lon: 98.3550 }, T: { lat: 13.7500, lon: 100.5000 } };
const E0 = iso(60), E1 = iso(61), E2 = iso(62), E3 = iso(63), E4 = iso(64), E5 = iso(65), E6 = iso(66), E7 = iso(67);
function returnsFixture() {
  freshIds();
  const at = n => `2026-01-01T00:00:0${n}.000Z`;
  return trip({
    name: 'Day ends',
    items: [
      item({ type: 'stay', title: 'Old Town Hotel', location: 'Old Town', startDate: E0, endDate: E2, status: 'booked', place: place('PID_P', E.P, 'Old Town') }),
      // E1: a quiet day inside one stay. E2: hotel change, an evening out after check-in.
      item({ type: 'transport', title: 'Old Town to Bay Town', location: '', startDate: E2, startTime: '10:00', endTime: '11:00', status: 'to-book' }),
      item({ type: 'stay', title: 'Bay Hotel', location: 'Bay Town', startDate: E2, endDate: E3, status: 'booked', place: place('PID_Q', E.Q, 'Bay Town') }),
      item({ type: 'activity', title: 'Night Market', location: 'Bay Town', startDate: E2, startTime: '19:00', mapsQuery: 'Night Market Bay Town', place: place('PID_MKT', E.MARKET, 'Bay Town') }),
      // E3: two check-ins; the later one in card order is where the night is spent
      item({ type: 'stay', title: 'Harbour Inn', location: 'Bay Town', startDate: E3, endDate: E4, status: 'booked', createdAt: at(1), place: place('PID_R', E.R, 'Bay Town') }),
      item({ type: 'stay', title: 'Cliff Lodge', location: 'Bay Town', startDate: E3, endDate: E5, status: 'booked', createdAt: at(2), place: place('PID_S', E.S, 'Bay Town') }),
      item({ type: 'activity', title: 'Sunset Point', location: 'Bay Town', startDate: E3, startTime: '18:00', mapsQuery: 'Sunset Point Bay Town', place: place('PID_SUN', E.SUNSET, 'Bay Town') }),
      // E4: nothing but a check-out row. E5: check out, lunch, then a night bus.
      item({ type: 'activity', title: 'Beach Cafe', location: 'Bay Town', startDate: E5, startTime: '12:00', mapsQuery: 'Beach Cafe Bay Town', place: place('PID_CAFE2', E.CAFE, 'Bay Town') }),
      item({ type: 'transport', title: 'Bay Town to Capital', location: '', startDate: E5, startTime: '21:00', endDate: E6, endTime: '07:00', status: 'to-book' }),
      item({ type: 'note', title: 'Gym: Cliff Lodge', location: 'Harbour', startDate: E5, startTime: '23:00', status: 'to-book', details: 'Rooftop gym.' }),
      item({ type: 'stay', title: 'Capital Hotel', location: 'Capital', startDate: E6, endDate: E7, status: 'booked', place: place('PID_T', E.T, 'Capital') }),
    ],
  });
}
const RETURNS = {
  // the transport between the towns has no mode: its leg is a transfer on its
  // own row, and the Google Maps route starts after it
  [E2]: { why: 'hotel change, activity after check-in: old hotel to new, out, and back to the new one',
    legs: [[E.P, E.Q], [E.Q, E.MARKET], [E.MARKET, E.Q]], chips: ['Old Town to Bay Town', 'Night Market'],
    stops: ['Bay Hotel Bay Town', 'Night Market Bay Town', 'Bay Hotel Bay Town'],
    pins: ['Old Town Hotel', 'Bay Hotel', 'Night Market', 'Bay Hotel'] },
  // tonight's bed (Cliff Lodge) has no check-in time, so it is reached at the
  // END of the day, not at the assumed 15:00 between two visits (owner
  // report, 2026-12-09); the other check-in (Harbour Inn) is a visit where it sorts
  [E3]: { why: 'two check-ins: the day ends at the later one',
    legs: [[E.Q, E.R], [E.R, E.SUNSET], [E.SUNSET, E.S]], chips: ['Harbour Inn', 'Sunset Point'],
    stops: ['Bay Hotel Bay Town', 'Harbour Inn Bay Town', 'Sunset Point Bay Town', 'Cliff Lodge Bay Town'],
    pins: ['Bay Hotel', 'Harbour Inn', 'Sunset Point', 'Cliff Lodge'] },
  [E5]: { why: 'a night bus and no bed tonight: no way back is invented, and the late note plays no part',
    legs: [[E.S, E.CAFE]], chips: ['Beach Cafe'],
    stops: ['Cliff Lodge Bay Town', 'Beach Cafe Bay Town'],
    pins: ['Cliff Lodge', 'Beach Cafe'] },
};
// City centroids for the populated cache. Each note city sits a few hundred
// metres from its neighbour's, so a leg to it is a real number, not a
// same-spot leg the chain would drop on its own.
const C = (lat, lon, name) => ({ lat, lon, name, cc: 'TH', country: 'Thailand', conf: 'confident', kind: 'city', admin: [] });
const GEO = {
  'railay beach': C(8.0110, 98.8378, 'Railay Beach'),
  railay: C(8.0140, 98.8330, 'Railay'),
  'ko phi phi': C(7.7400, 98.7760, 'Ko Phi Phi'),
  'phi phi': C(7.7440, 98.7790, 'Phi Phi'),
};

// ---------- F: flight days ----------
const AIRPORT_ROWS = JSON.parse(readFileSync(new URL('../data/airports.json', import.meta.url), 'utf8')).rows;
const AP = code => { const r = AIRPORT_ROWS.find(x => x[0] === code); return { lat: r[4], lon: r[5], q: `${r[1]} Airport (${code})` }; };
const F = { INN: { lat: 35.0060, lon: 135.7690 }, TEMPLE: { lat: 34.9949, lon: 135.7850 }, RIVER: { lat: 13.7300, lon: 100.5150 },
  ROOF: { lat: 13.7240, lon: 100.5170 }, MARKET: { lat: 13.7450, lon: 100.5340 }, SHIBUYA: { lat: 35.6580, lon: 139.7016 },
  TAIPEI: { lat: 25.0330, lon: 121.5654 }, HARBOUR: { lat: 25.1000, lon: 121.4500 }, FLAT: { lat: 38.7110, lon: -9.1390 },
  PORTO: { lat: 41.1496, lon: -8.6110 }, GUEST: { lat: 41.1450, lon: -8.6150 }, CELLAR: { lat: 41.1370, lon: -8.6130 },
  LUNCH: { lat: 38.7100, lon: -9.1360 }, LODGE: { lat: 41.1920, lon: -7.5460 } };
const F1 = iso(80), F3 = iso(82), F4 = iso(83), F5 = iso(84), F6 = iso(85), F7 = iso(86), F8 = iso(87), F9 = iso(89), F10 = iso(92), F11 = iso(93), F12 = iso(94);
function flightsFixture() {
  freshIds();
  return trip({
    name: 'Flight days',
    items: [
      item({ type: 'stay', title: 'Kyoto Inn', location: 'Kyoto', startDate: iso(79), endDate: F1, status: 'booked', place: place('PID_INN', F.INN, 'Kyoto') }),
      // F1: hotel, temple, a code-less transfer, the flight, the new hotel, a bar, and back
      item({ type: 'activity', title: 'Old Temple', location: 'Kyoto', startDate: F1, startTime: '07:00', mapsQuery: 'Old Temple Kyoto', place: place('PID_TMP', F.TEMPLE, 'Kyoto') }),
      item({ type: 'transport', title: 'Kyoto to Kansai Airport', location: '', startDate: F1, startTime: '08:00', endTime: '09:30', status: 'to-book' }),
      item({ type: 'flight', title: 'Osaka (KIX) to Bangkok (BKK)', startDate: F1, startTime: '16:00', endTime: '20:00', status: 'booked' }),
      item({ type: 'stay', title: 'River Hotel', location: 'Bangkok', startDate: F1, endDate: F3, status: 'booked', place: place('PID_RIV', F.RIVER, 'Bangkok') }),
      item({ type: 'activity', title: 'Rooftop Bar', location: 'Bangkok', startDate: F1, startTime: '21:30', mapsQuery: 'Rooftop Bar Bangkok', place: place('PID_ROOF', F.ROOF, 'Bangkok') }),
      // no time: which side of the flight it is on is unknown, so it is named, not routed
      item({ type: 'activity', title: 'Souvenir Shop', location: 'Bangkok', startDate: F1, mapsQuery: 'Souvenir Shop Bangkok', place: place('PID_SOUV', F.MARKET, 'Bangkok') }),
      item({ type: 'note', title: 'Gym: River Hotel', location: 'Bangkok', startDate: F1, startTime: '22:00', status: 'to-book', details: 'Hotel gym.' }),
      // F3: check out, a market, then a flight that lands tomorrow
      item({ type: 'activity', title: 'Night Market', location: 'Bangkok', startDate: F3, startTime: '18:00', mapsQuery: 'Night Market Bangkok', place: place('PID_MKT2', F.MARKET, 'Bangkok') }),
      item({ type: 'flight', title: 'Bangkok (BKK) to Tokyo (HND)', startDate: F3, startTime: '23:00', endDate: F4, endTime: '07:00', status: 'booked' }),
      item({ type: 'stay', title: 'Shibuya Hotel', location: 'Tokyo', startDate: F4, endDate: F5, status: 'booked', place: place('PID_SHB', F.SHIBUYA, 'Tokyo') }),
      // F5: two flights connecting across two Seoul airports
      item({ type: 'flight', title: 'Tokyo (HND) to Seoul (GMP)', startDate: F5, startTime: '08:00', endTime: '10:30', status: 'booked' }),
      item({ type: 'flight', title: 'Seoul (ICN) to Taipei (TPE)', startDate: F5, startTime: '14:00', endTime: '16:00', status: 'booked' }),
      item({ type: 'stay', title: 'Taipei Hotel', location: 'Taipei', startDate: F5, endDate: F6, status: 'booked', place: place('PID_TPH', F.TAIPEI, 'Taipei') }),
      // F6: no bed tonight, and the flight lands at a code the table does not list
      item({ type: 'flight', title: 'Taipei (TPE) to Atlantis (ZZQ)', startDate: F6, startTime: '10:00', endTime: '13:00', status: 'booked' }),
      item({ type: 'activity', title: 'Harbour Walk', location: 'Atlantis', startDate: F6, startTime: '16:00', mapsQuery: 'Harbour Walk Atlantis', place: place('PID_HBW', F.HARBOUR, 'Atlantis') }),
      // F7: no bed last night, and a flight whose title names no airport at all
      item({ type: 'flight', title: 'Flight to Lisbon', startDate: F7, startTime: '09:00', endTime: '12:00', status: 'booked' }),
      item({ type: 'stay', title: 'Lisbon Flat', location: 'Lisbon', startDate: F7, endDate: iso(88), status: 'booked', place: place('PID_FLAT', F.FLAT, 'Lisbon') }),
      // F8: a flight with no time: nothing on the day can be ordered around it
      item({ type: 'flight', title: 'Lisbon (LIS) to Porto (OPO)', startDate: F8, status: 'booked' }),
      // a timed flight beside it must not be chained to it by a ground leg
      item({ type: 'flight', title: 'Porto (OPO) to Madrid (MAD)', startDate: F8, startTime: '20:00', endTime: '21:15', status: 'booked' }),
      // F9: two overlapping flights left live as alternatives: no ground leg joins them
      item({ type: 'flight', title: 'Lisbon (LIS) to Paris (CDG)', startDate: F9, startTime: '10:00', endTime: '13:00', status: 'booked' }),
      item({ type: 'flight', title: 'Lisbon (LIS) to Paris (ORY)', startDate: F9, startTime: '10:30', endTime: '13:30', status: 'booked' }),
      item({ type: 'activity', title: 'Porto Cafe', location: 'Porto', startDate: F8, startTime: '19:00', mapsQuery: 'Porto Cafe', place: place('PID_PCF', F.PORTO, 'Porto') }),
      item({ type: 'stay', title: 'Porto Guesthouse', location: 'Porto', startDate: iso(91), endDate: iso(94), status: 'booked', place: place('PID_GST', F.GUEST, 'Porto') }),
      // F10: the booking contradicts the flight (tonight's bed is in Porto, the
      // only flight ends in Madrid): no way back is invented, and it is said
      item({ type: 'flight', title: 'Porto (OPO) to Madrid (MAD)', startDate: F10, startTime: '09:00', endTime: '11:15', status: 'booked' }),
      // F11: a same-day round trip by air whose way home has an arrival time
      // only: from its landing on the order is known, before it nothing is
      item({ type: 'flight', title: 'Porto (OPO) to Lisbon (LIS)', startDate: F11, startTime: '07:00', endTime: '08:00', status: 'booked' }),
      item({ type: 'activity', title: 'Lisbon Lunch', location: 'Lisbon', startDate: F11, startTime: '12:00', mapsQuery: 'Lisbon Lunch', place: place('PID_LNC', F.LUNCH, 'Lisbon') }),
      item({ type: 'flight', title: 'Lisbon (LIS) to Porto (OPO)', startDate: F11, endTime: '18:00', status: 'booked' }),
      item({ type: 'activity', title: 'Port Cellar', location: 'Porto', startDate: F11, startTime: '19:00', mapsQuery: 'Port Cellar Porto', place: place('PID_CEL', F.CELLAR, 'Porto') }),
      // F12: a hotel change by a transfer with no time and no mode (the owner's
      // Jan 23 longtail boat): the move is a distance, never a drive
      item({ type: 'transport', title: 'Porto to Pinhao', location: '', startDate: F12, status: 'to-book' }),
      item({ type: 'stay', title: 'Douro Lodge', location: 'Pinhao', startDate: F12, endDate: iso(95), status: 'booked', place: place('PID_LDG', F.LODGE, 'Pinhao') }),
    ],
  });
}
const KIX = AP('KIX'), BKK = AP('BKK'), HND = AP('HND'), GMP = AP('GMP'), ICN = AP('ICN'), TPE = AP('TPE'), OPO = AP('OPO');
const FLIGHTS = {
  [F1]: { why: 'hotel, temple, flight, new hotel, a bar and back',
    legs: [[F.INN, F.TEMPLE], [F.TEMPLE, KIX], [BKK, F.RIVER], [F.RIVER, F.ROOF], [F.ROOF, F.RIVER]],
    // card order: the check-in sorts at an assumed 15:00, before the 16:00
    // flight. The temple-to-airport leg crosses "Kyoto to Kansai Airport", a
    // transport with no mode, so it is a transfer on that row: not driven,
    // not on the flight row, and not in the Google Maps route
    chips: ['Old Temple', 'Kyoto to Kansai Airport', 'River Hotel', 'Rooftop Bar'],
    airportChip: '', transferChip: 'Kyoto to Kansai Airport', flightsShown: ['✈ KIX → BKK'],
    gm: [['Kyoto Inn', 'Old Temple Kyoto'], [BKK.q, 'River Hotel Bangkok', 'Rooftop Bar Bangkok', 'River Hotel Bangkok']],
    list: ['Kyoto Inn', 'Old Temple', 'Osaka (KIX)', '✈', 'Bangkok (BKK)', 'River Hotel', 'Rooftop Bar', 'River Hotel'],
    marks: ['1', '2', '3', '4', '5·7', '6'], flightLines: 1, unlocated: '', unordered: 'No time set: Souvenir Shop not on the route' },
  [F3]: { why: 'an overnight flight: ground route to the airport, no way back',
    legs: [[F.RIVER, F.MARKET], [F.MARKET, BKK]], chips: ['Night Market', 'Bangkok (BKK) to Tokyo (HND)'],
    airportChip: 'to BKK', flightsShown: ['✈ BKK → HND'],
    gm: [['River Hotel Bangkok', 'Night Market Bangkok', BKK.q]],
    list: ['River Hotel', 'Night Market', 'Bangkok (BKK)', '✈'], marks: ['1', '2', '3'], flightLines: 0, unlocated: '' },
  [F5]: { why: 'connecting flights across two Seoul airports',
    legs: [[F.SHIBUYA, HND], [GMP, ICN], [TPE, F.TAIPEI]], chips: ['Tokyo (HND) to Seoul (GMP)', 'Seoul (ICN) to Taipei (TPE)', 'Taipei Hotel'],
    airportChip: 'to HND', flightsShown: ['✈ HND → GMP', '✈ ICN → TPE'],
    gm: [['Shibuya Hotel Tokyo', HND.q], [GMP.q, ICN.q], [TPE.q, 'Taipei Hotel']],
    list: ['Shibuya Hotel', 'Tokyo (HND)', '✈', 'Seoul (GMP)', 'Seoul (ICN)', '✈', 'Taipei (TPE)', 'Taipei Hotel'],
    marks: ['1', '2', '3', '4', '5', '6'], flightLines: 2, unlocated: '' },
  [F6]: { why: 'an arrival airport the table does not list, and no bed tonight',
    legs: [[F.TAIPEI, TPE]], chips: ['Taipei (TPE) to Atlantis (ZZQ)'],
    airportChip: 'to TPE', flightsShown: ['✈ TPE → ZZQ'],
    gm: [['Taipei Hotel', TPE.q]],
    list: ['Taipei Hotel', 'Taipei (TPE)', '✈', 'Harbour Walk'], marks: ['1', '2', '3'], flightLines: 0, unlocated: 'Atlantis (ZZQ) not located' },
};

const D0 = iso(40), D1 = iso(41), D2 = iso(42), D3 = iso(43), D5 = iso(45);
const place = (id, p, city) => ({ id, lat: p.lat, lon: p.lon, city, at: Date.now() });

const NOTE_DETAILS = '#1 HARBOUR GYM\n\nGoogle rating: 4.5/5\nGoogle Maps: https://www.google.com/maps/search/?api=1&query=Harbour+Gym+Railay\nDirections: https://www.google.com/maps/dir/?api=1&origin=Cliffside+Resort&destination=Harbour+Gym+Railay&travelmode=walking';

function fixture() {
  freshIds();
  return trip({
    name: 'Route stops',
    items: [
      item({ type: 'stay', title: 'Cliffside Resort', location: 'Railay Beach', startDate: D0, endDate: D3, status: 'booked', place: place('PID_HOTEL_A', HOTEL_A, 'Railay Beach') }),
      // D1: a differing-city note after a real day
      item({ type: 'activity', title: 'Sunrise Cafe', location: 'Railay Beach', startDate: D1, startTime: '10:00', mapsQuery: 'Sunrise Cafe Railay Beach', place: place('PID_CAFE', CAFE, 'Railay Beach') }),
      item({ type: 'local', title: 'Return to hotel', location: 'Railay Beach', startDate: D1, startTime: '20:00', mapsQuery: 'Cliffside Resort' }),
      item({ type: 'note', title: 'Gym: Cliffside Resort', location: 'Railay', startDate: D1, status: 'to-book', details: NOTE_DETAILS }),
      // D2: a matching-city note, a cancelled plan, and an activity that
      // genuinely cannot be located (its warning must survive)
      item({ type: 'activity', title: 'Princess Lagoon Hike', location: 'Railay Beach', startDate: D2, startTime: '09:00', mapsQuery: 'Princess Lagoon Hike Railay Beach', place: place('PID_LAGOON', LAGOON, 'Railay Beach') }),
      item({ type: 'activity', title: 'Old Kayak Tour', location: 'Railay Beach', startDate: D2, startTime: '15:00', status: 'cancelled', mapsQuery: 'Old Kayak Tour Railay Beach', place: place('PID_KAYAK', KAYAK, 'Railay Beach') }),
      item({ type: 'activity', title: 'Unmapped Noodle Bar', location: 'Railay Beach', startDate: D2, startTime: '19:00', status: 'to-book', mapsQuery: 'Unmapped Noodle Bar Railay Beach' }),
      item({ type: 'note', title: 'Gym ideas', location: 'Railay Beach', startDate: D2, status: 'to-book', details: 'Bring a band.' }),
      // D3: check out, between-city transport, check in, differing-city note
      item({ type: 'transport', title: 'Railay Beach to Ko Phi Phi', location: '', startDate: D3, endDate: D3, startTime: '09:15', endTime: '11:30', status: 'to-book' }),
      item({ type: 'stay', title: 'Tonsai Bay Hotel', location: 'Ko Phi Phi', startDate: D3, endDate: D5, status: 'booked', place: place('PID_HOTEL_B', HOTEL_B, 'Ko Phi Phi') }),
      item({ type: 'activity', title: 'Reggae Bar', location: 'Ko Phi Phi', startDate: D3, startTime: '20:00', mapsQuery: 'Reggae Bar Ko Phi Phi', place: place('PID_REGGAE', REGGAE, 'Ko Phi Phi') }),
      item({ type: 'note', title: 'Gym: Tonsai Bay Hotel', location: 'Phi Phi', startDate: D3, status: 'to-book', details: 'Nordic Gym, 5 min walk.' }),
    ],
  });
}

// What the rule says each day should contain. `legs` lists [from, to] points
// in chain order; `stops` is the Google Maps route, origin first. D3 opens
// with an ARRIVAL (the boat lands at 11:30), so its anchor is the arrival
// city: located only when the cache holds it, which is why D3 has one
// expectation per cache.
const expectFor = cache => ({
  // D1 already ends at the hotel ("Return to hotel"), so the derived way back
  // adds nothing: no duplicate stop, no extra leg.
  [D1]: {
    legs: [[HOTEL_A, CAFE], [CAFE, HOTEL_A]],
    chips: ['Sunrise Cafe', 'Return to hotel'],
    stops: ['Cliffside Resort Railay Beach', 'Sunrise Cafe Railay Beach', 'Cliffside Resort Railay Beach'],
    pins: ['Cliffside Resort', 'Sunrise Cafe', 'Return to hotel'],
  },
  // A hotel-change day starts where the traveller WOKE UP (hotel A) and ends
  // at tonight's bed (hotel B): the way back from the bar is derived from the
  // stays, never stored, and the late note plays no part. The boat has no
  // Location and no mode, so the leg across it (hotel A to hotel B, where it
  // lands) is a TRANSFER on the boat's own row: a distance, never walked or
  // driven, and never in the Google Maps route, which starts on the island.
  [D3]: {
    legs: [[HOTEL_A, HOTEL_B], [HOTEL_B, REGGAE], [REGGAE, HOTEL_B]],
    chips: ['Railay Beach to Ko Phi Phi', 'Reggae Bar'],
    stops: ['Tonsai Bay Hotel Ko Phi Phi', 'Reggae Bar Ko Phi Phi', 'Tonsai Bay Hotel Ko Phi Phi'],
    transfer: [HOTEL_A, HOTEL_B],
    pins: ['Cliffside Resort', 'Tonsai Bay Hotel', 'Reggae Bar', 'Tonsai Bay Hotel'],
  },
});
const NOTE_TITLES = ['Gym: Cliffside Resort', 'Gym ideas', 'Gym: Tonsai Bay Hotel'];

const readDay = async (s, date) => (await routesSettled(s), readDayNow(s, date));
const readDayNow = (s, date) => evaluate(s, `(() => {
  const card = document.querySelector('#daysList .day-card[data-date="${date}"]');
  if (!card) return null;
  const stops = [...card.querySelectorAll('.dc-event[data-dist-label]')].map(r => r.dataset.distLabel);
  const own = r => { const el = r.querySelector('.dc-title'); return el ? [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim() : ''; };
  const chips = [...card.querySelectorAll('.dc-event')].filter(r => r.querySelector('.dc-dist')).map(own);
  const tot = card.querySelector('.dc-route-tot');
  const gm = [...card.querySelectorAll('.dc-route-gm')].map(a => a.getAttribute('href'));
  const notes = [...card.querySelectorAll('.dc-event')].filter(r => /^Gym/.test(own(r)))
    .map(r => ({ title: own(r), loc: ((r.querySelector('.dc-loc') || {}).textContent || '').trim(),
      links: [...r.querySelectorAll('.dc-details a')].map(a => a.getAttribute('href')) }));
  return { stops, chips, tot: tot ? tot.textContent.replace(/\\s+/g, ' ').trim() : '', legTitle: tot ? tot.title : '', gm, notes };
})()`);

// "origin|waypoint|...|destination" from a Google Maps directions URL.
function routeStops(href) {
  if (!href) return [];
  const u = new URL(href);
  const via = u.searchParams.get('waypoints');
  return [u.searchParams.get('origin'), ...(via ? via.split('|') : []), u.searchParams.get('destination')];
}
// The footer's figures, in miles (the default unit): "📏 21 mi · ⇄ 19 mi transfer".
const footerMiles = tot => [...String(tot).matchAll(/([\d.]+) mi/g)].reduce((a, m) => a + Number(m[1]), 0);

// Nominatim, answering the four names this fixture uses, for the cold cache.
function nominatimNet(log) {
  return (url) => {
    if (/nominatim/.test(url)) {
      const q = (new URL(url).searchParams.get('q') || '').trim().toLowerCase();
      log.push(q);
      const g = GEO[q];
      if (!g) return { body: '[]', contentType: 'application/json' };
      return { body: JSON.stringify([{ lat: String(g.lat), lon: String(g.lon), display_name: g.name + ', Krabi, Thailand', importance: 0.6, addresstype: 'town', address: { country_code: 'th', country: 'Thailand' } }]), contentType: 'application/json' };
    }
    if (/tile\.openstreetmap|unpkg|leaflet/.test(url)) return null;
    return EXTERNAL_HOSTS.test(url) ? 'fail' : null;
  };
}

export async function run({ base, cdpPort }) {
  const R = [];
  const t = recorder(R);
  const withPage = async (label, opts, fn) => {
    let s = null;
    try {
      s = await openApp(cdpPort, base, opts);
      await fn(s);
      await t(`${label}: no page errors`, tpErrors(s).length === 0, tpErrors(s).slice(0, 2).join(' | '), s);
    } catch (e) {
      await t(`${label}: block ran`, false, String(e && e.message).slice(0, 140), s);
    } finally {
      if (s) try { await closePage(cdpPort, s); } catch { /* gone */ }
    }
  };

  /* =====================================================================
     A. Days view: chips, totals, warnings, Google Maps route, Day route map.
     Same assertions with a cold and a populated geocode cache.
     ===================================================================== */
  for (const [cache, stores] of [['cold', null], ['populated', { 'trip-planner:geo:v3': GEO }]]) {
    const L = `tp-route A (${cache} cache)`;
    await withPage(L, { db: dbOf([fixture()]), stores }, async (s) => {
      await switchView(s, 'days');
      await waitForExpr(s, `!!document.querySelector('#daysList .day-card[data-date="${D1}"] .dc-route')`, { timeout: 8000 }).catch(() => false);

      const EXPECT = expectFor(cache);
      for (const date of [D1, D3]) {
        const exp = EXPECT[date];
        const day = await readDay(s, date);
        const tag = `${L} ${date === D1 ? 'D1 differing-city note' : 'D3 travel day, differing-city note'}`;
        await t(`${tag}: no note is a stop on the chain`,
          day && !day.stops.some(l => NOTE_TITLES.includes(l)), JSON.stringify(day && day.stops), s);
        await t(`${tag}: distance chips sit on exactly the real stops`,
          day && JSON.stringify(day.chips) === JSON.stringify(exp.chips), JSON.stringify(day && day.chips), s);
        await t(`${tag}: the total sums exactly ${exp.legs.length} leg(s)`,
          day && new RegExp(`over today's ${exp.legs.length} leg${exp.legs.length === 1 ? '' : 's'}\\b`).test(day.legTitle), day && day.legTitle, s);
        const wantMi = exp.legs.reduce((a, [p, q]) => a + km(p, q), 0) / MI;
        const gotMi = day ? footerMiles(day.tot) : NaN;
        await t(`${tag}: the total is the haversine sum of those legs (${wantMi.toFixed(2)} mi)`,
          Math.abs(gotMi - wantMi) <= Math.max(0.06, wantMi * 0.05), `footer "${day && day.tot}"`, s);
        await t(`${tag}: nothing is reported as not located`,
          day && !/not located/.test(day.tot), day && day.tot, s);
        if (exp.transfer) {
          const want = km(...exp.transfer) / MI;
          const got = Number((day.tot.match(/⇄ ([\d.]+) mi transfer/) || [])[1]);
          await t(`${tag}: the boat is a transfer of ${want.toFixed(1)} mi, not a walk or a ride`,
            Math.abs(got - want) <= Math.max(0.06, want * 0.05) && !day.tot.includes(`📏 ${(want).toFixed(0)} mi`), day.tot, s);
        }
        await t(`${tag}: the Google Maps route is exactly the real stops`,
          day && day.gm.length === 1 && JSON.stringify(routeStops(day.gm[0])) === JSON.stringify(exp.stops),
          JSON.stringify(day && day.gm.map(routeStops)), s);

        await clickSel(s, `#daysList .day-card[data-date="${date}"] [data-act="day-route"]`, { settle: 900 });
        const pins = await evaluate(s, `[...document.querySelectorAll('#dayRouteStops .drs-label')].map(e => e.textContent.trim())`);
        await t(`${tag}: the Day route map pins exactly the real stops`,
          JSON.stringify(pins) === JSON.stringify(exp.pins), JSON.stringify(pins), s);
        await escape(s);
      }

      // D2: the matching-city note and the cancelled plan stay off the route,
      // and the activity that really cannot be found is still named.
      const d2 = await readDay(s, D2);
      const tag = `${L} D2 matching-city note + cancelled plan`;
      await t(`${tag}: neither the note nor the cancelled plan is a stop`,
        d2 && !d2.stops.includes('Gym ideas') && !d2.stops.includes('Old Kayak Tour'), JSON.stringify(d2 && d2.stops), s);
      await t(`${tag}: the cancelled plan gets no distance chip`,
        d2 && !d2.chips.includes('Old Kayak Tour'), JSON.stringify(d2 && d2.chips), s);
      // The unlocatable bar measures nothing (cold: no point; populated: a
      // Railay Beach centroid stand-in, and a leg from a same-city stand-in is
      // never measured), but it is still a stop of the day: the Google Maps
      // route passes it by NAME, in its place, and ends back at the hotel
      // (owner report, 2026-12-09: the route used to drop every unrated venue).
      const d2Route = ['Cliffside Resort Railay Beach', 'Princess Lagoon Hike Railay Beach', 'Unmapped Noodle Bar Railay Beach', 'Cliffside Resort Railay Beach'];
      await t(`${tag}: the route is hotel, lagoon, the unlocated bar by name, back to the hotel, and nowhere else`,
        d2 && d2.gm.length === 1 && JSON.stringify(routeStops(d2.gm[0])) === JSON.stringify(d2Route),
        JSON.stringify(d2 && d2.gm.map(routeStops)), s);
      // nothing is looked up until the traveller asks (Place locations), so
      // cold (no point) and populated (a centroid stand-in, never measured)
      // say the same thing: the bar is named as not located, with no leg
      await t(`${tag}: an activity nobody located is STILL named, and only it, with no leg`,
        d2 && /· Unmapped Noodle Bar not located$/.test(d2.tot) && !d2.chips.includes('Unmapped Noodle Bar'), `${d2 && d2.tot} ${JSON.stringify(d2 && d2.chips)}`, s);

      // The note itself is unchanged on the card: its place label, its text
      // and its links.
      const notes = [D1, D2, D3].map(async d => (await readDay(s, d)).notes);
      const all = (await Promise.all(notes)).flat();
      const gym = all.find(n => n.title === 'Gym: Cliffside Resort');
      await t(`${L}: a note keeps its place label and its embedded links`,
        gym && gym.loc === 'Railay' && gym.links.some(h => /maps\/search/.test(h)) && gym.links.some(h => /maps\/dir/.test(h)),
        JSON.stringify(gym), s);
    });
  }

  /* =====================================================================
     B. Trip Map view and GPX export, cold and populated cache.
     ===================================================================== */
  for (const [cache, stores] of [['cold', null], ['populated', { 'trip-planner:geo:v3': GEO }]]) {
    const L = `tp-route B (${cache} cache)`;
    const log = [];
    await withPage(L, { db: dbOf([fixture()]), stores, net: nominatimNet(log) }, async (s) => {
      await switchView(s, 'map');
      const drew = await waitForExpr(s, `/stops? on the route/.test(document.getElementById('mapStatus').textContent)`, { timeout: 25000 }).catch(() => false);
      const status = await evaluate(s, `document.getElementById('mapStatus').textContent`);
      await t(`${L}: the map draws two stops, Railay Beach then Ko Phi Phi`,
        drew !== false && /^2 stops on the route\.$/.test(status), status, s);
      const popups = [];
      const n = await evaluate(s, `document.querySelectorAll('.leaflet-marker-icon').length`);
      for (let i = 0; i < n; i++) {
        // Leaflet ignores element.click(); a marker is keyboard-focusable and
        // Enter opens its popup, which is how a keyboard user reads it too.
        await evaluate(s, `(()=>{const m=document.querySelectorAll('.leaflet-marker-icon')[${i}]; m.scrollIntoView({ block: 'center' }); m.focus(); return 1})()`);
        await pressKey(s, 'Enter', 'Enter', 13, 0, '\r');
        await waitForExpr(s, `/^${i + 1}\\. /.test((document.querySelector('.leaflet-popup-content') || {}).textContent || '')`, { timeout: 3000 }).catch(() => false);
        popups.push(await evaluate(s, `((document.querySelector('.leaflet-popup-content') || {}).textContent || '')`));
      }
      await t(`${L}: the pins are Railay Beach and Ko Phi Phi`,
        popups.length === 2 && /^1\. Railay Beach/.test(popups[0]) && /^2\. Ko Phi Phi/.test(popups[1]), JSON.stringify(popups.map(p => p.slice(0, 40))), s);
      await t(`${L}: no note and no cancelled plan is listed on a pin`,
        popups.every(p => !NOTE_TITLES.some(n => p.includes(n)) && !p.includes('Old Kayak Tour')), JSON.stringify(popups), s);
      await t(`${L}: the real items are still on their pins`,
        popups.length === 2 && ['Cliffside Resort', 'Sunrise Cafe', 'Princess Lagoon Hike', 'Unmapped Noodle Bar'].every(x => popups[0].includes(x)) && ['Tonsai Bay Hotel', 'Reggae Bar'].every(x => popups[1].includes(x)),
        JSON.stringify(popups), s);
      // Only a cold cache can show this: a populated one answers without asking.
      if (cache === 'cold') {
        await t(`${L}: no note city is ever geocoded for the route`,
          !log.includes('railay') && !log.includes('phi phi'), JSON.stringify(log), s);
      }

      await evaluate(s, `(()=>{ window.__gpx = null; const orig = URL.createObjectURL;
        URL.createObjectURL = (b) => { b.text().then(x => { window.__gpx = x; }); return orig.call(URL, b); }; return 1 })()`);
      await menuAct(s, 'export-gpx', 300);
      const got = await waitForExpr(s, `typeof window.__gpx === 'string'`, { timeout: 25000 }).catch(() => false);
      const gpx = got === false ? '' : await evaluate(s, 'window.__gpx');
      const names = [...gpx.matchAll(/<name>([^<]*)<\/name>/g)].map(m => m[1]);
      await t(`${L}: the GPX export holds exactly Railay Beach then Ko Phi Phi`,
        JSON.stringify(names) === JSON.stringify(['Railay Beach', 'Ko Phi Phi']), JSON.stringify(names), s);
    });
  }

  /* =====================================================================
     E. Where a day starts and ends: tonight's bed, derived from the stays.
     ===================================================================== */
  {
    const L = 'tp-route E (day ends)';
    const db = dbOf([returnsFixture()]);
    const before = JSON.stringify(db);
    await withPage(L, { db }, async (s) => {
      await switchView(s, 'days');
      await waitForExpr(s, `!!document.querySelector('#daysList .day-card[data-date="${E3}"] .dc-route')`, { timeout: 8000 }).catch(() => false);
      for (const [date, exp] of Object.entries(RETURNS)) {
        const day = await readDay(s, date);
        const tag = `${L} ${exp.why}`;
        await t(`${tag}: chips`, day && JSON.stringify(day.chips) === JSON.stringify(exp.chips), JSON.stringify(day && day.chips), s);
        await t(`${tag}: ${exp.legs.length} leg(s) in the total`,
          day && new RegExp(`over today's ${exp.legs.length} leg${exp.legs.length === 1 ? '' : 's'}\\b`).test(day.legTitle), day && day.legTitle, s);
        const wantMi = exp.legs.reduce((a, [p, q]) => a + km(p, q), 0) / MI;
        await t(`${tag}: total is the haversine sum (${wantMi.toFixed(2)} mi)`,
          day && Math.abs(footerMiles(day.tot) - wantMi) <= Math.max(0.06, wantMi * 0.05), `footer "${day && day.tot}"`, s);
        await t(`${tag}: Google Maps route`,
          day && day.gm.length === 1 && JSON.stringify(routeStops(day.gm[0])) === JSON.stringify(exp.stops), JSON.stringify(day && day.gm.map(routeStops)), s);
        await clickSel(s, `#daysList .day-card[data-date="${date}"] [data-act="day-route"]`, { settle: 900 });
        const list = await evaluate(s, `[...document.querySelectorAll('#dayRouteStops li')].map(li => ({
          label: li.querySelector('.drs-label').textContent.trim(), leg: ((li.querySelector('.drs-leg') || {}).textContent || '').trim() }))`);
        await t(`${tag}: Day route pins`, JSON.stringify(list.map(x => x.label)) === JSON.stringify(exp.pins), JSON.stringify(list), s);
        // the stop list's last entry carries its own leg: distance and time estimate
        const last = list[list.length - 1] || {};
        const lastKm = km(...exp.legs[exp.legs.length - 1]);
        // a hotel visited twice is ONE marker carrying both numbers, so the way
        // back never hides the pin it returns to
        await waitForExpr(s, `document.querySelectorAll('#dayRouteCanvas .stop-pin').length > 0`, { timeout: 8000 }).catch(() => false);
        const marks = await evaluate(s, `[...document.querySelectorAll('#dayRouteCanvas .stop-pin')].map(e => e.textContent.trim()).sort()`);
        const wantMarks = [];
        exp.pins.forEach((label, i) => {
          const at = exp.pins.indexOf(label);
          if (at === i) wantMarks.push([i + 1]); else wantMarks[wantMarks.findIndex(m => m[0] === at + 1)].push(i + 1);
        });
        await t(`${tag}: one map marker per place`,
          JSON.stringify(marks) === JSON.stringify(wantMarks.map(m => m.join('·')).sort()), JSON.stringify(marks), s);
        await t(`${tag}: the last stop lists its leg with a time estimate`,
          /~[\d.]+ mi/.test(last.leg) && (lastKm > 2 || /min walk/.test(last.leg)), JSON.stringify(last), s);
        await escape(s);
      }
      // E1 (a quiet day) and E4 (only a check-out row) start and end at the
      // same hotel: no leg, so no strip, and certainly no 0.0 mi trip.
      for (const [date, why] of [[E1, 'a day with no activities'], [E4, 'a day with only a check-out row']]) {
        const day = await readDay(s, date);
        await t(`${L} ${why}: no route strip and no chip`, day && day.tot === '' && day.chips.length === 0, JSON.stringify(day), s);
      }
      const stored = await evaluate(s, `localStorage.getItem('trip-planner:v1')`);
      const items = JSON.parse(stored).trips[0].items;
      await t(`${L}: no item was added or changed to draw the way back`,
        items.length === JSON.parse(before).trips[0].items.length && !items.some(i => /return/i.test(i.title)), String(items.length), s);
    });
  }

  /* =====================================================================
     F. Flight days: a flight splits the day's ground route in two.
     ===================================================================== */
  {
    const L = 'tp-route F (flight days)';
    const db = dbOf([flightsFixture()]);
    const before = JSON.stringify(db);
    await withPage(L, { db }, async (s) => {
      await switchView(s, 'days');
      // the airports table loads lazily and repaints the chain when it lands
      await waitForExpr(s, `/KIX/.test((document.querySelector('#daysList .day-card[data-date="${F1}"] .dc-route-tot') || {}).textContent || '')
        && document.querySelectorAll('#daysList .day-card[data-date="${F1}"] .dc-route-gm').length === 2`, { timeout: 10000 }).catch(() => false);
      for (const [date, exp] of Object.entries(FLIGHTS)) {
        const day = await readDay(s, date);
        const tag = `${L} ${exp.why}`;
        await t(`${tag}: chips`, day && JSON.stringify(day.chips) === JSON.stringify(exp.chips), JSON.stringify(day && day.chips), s);
        const airportChip = await evaluate(s, `(() => { const r = [...document.querySelectorAll('#daysList .day-card[data-date="${date}"] .dc-event[data-flight]')].find(r => r.querySelector('.dc-dist'));
          return r ? r.querySelector('.dc-dist').textContent.trim() : ''; })()`);
        await t(`${tag}: the flight row's chip is the ground trip to its airport`,
          exp.airportChip ? new RegExp(`^~[\\d.,]+ mi ${exp.airportChip}$`).test(airportChip) : airportChip === '', airportChip, s);
        if (exp.transferChip) {
          const chip = await evaluate(s, `(() => { const r = [...document.querySelectorAll('#daysList .day-card[data-date="${date}"] .dc-event[data-dist-transfer]')].find(r => r.querySelector('.dc-dist'));
            return r ? r.querySelector('.dc-dist').textContent.trim() : ''; })()`);
          await t(`${tag}: the transfer row's chip is a distance, not a walk or a ride`, /^~[\d.,]+ mi transfer$/.test(chip), chip, s);
        }
        await t(`${tag}: ${exp.legs.length} ground leg(s) in the total`,
          day && new RegExp(`over today's ${exp.legs.length} leg${exp.legs.length === 1 ? '' : 's'}\\b`).test(day.legTitle), day && day.legTitle, s);
        const wantMi = exp.legs.reduce((a, [p, q]) => a + km(p, q), 0) / MI;
        await t(`${tag}: the total is ground travel only, both sides of the flight (${wantMi.toFixed(2)} mi)`,
          day && Math.abs(footerMiles(day.tot.replace(/✈.*$/, '')) - wantMi) <= Math.max(0.06, wantMi * 0.05), `footer "${day && day.tot}"`, s);
        await t(`${tag}: the strip names the flight(s) apart from ground travel`,
          day && exp.flightsShown.every(f => day.tot.includes(f)), day && day.tot, s);
        await t(`${tag}: not-located wording`,
          day && (exp.unlocated ? day.tot.includes(exp.unlocated) : !/not located/.test(day.tot)), day && day.tot, s);
        await t(`${tag}: rows with no time are named, not routed`,
          day && (exp.unordered ? day.tot.includes(exp.unordered) : !/No time set/.test(day.tot)), day && day.tot, s);
        await t(`${tag}: one Google Maps route per ground segment`,
          day && JSON.stringify(day.gm.map(routeStops)) === JSON.stringify(exp.gm), JSON.stringify(day && day.gm.map(routeStops)), s);
        await clickSel(s, `#daysList .day-card[data-date="${date}"] [data-act="day-route"]`, { settle: 900 });
        const list = await evaluate(s, `[...document.querySelectorAll('#dayRouteStops li')].map(li => li.classList.contains('drs-flight') ? '✈' : li.querySelector('.drs-label').textContent.trim())`);
        await t(`${tag}: Day route stop list, flights in their place`, JSON.stringify(list) === JSON.stringify(exp.list), JSON.stringify(list), s);
        await waitForExpr(s, `document.querySelectorAll('#dayRouteCanvas .stop-pin').length > 0`, { timeout: 8000 }).catch(() => false);
        const marks = await evaluate(s, `[...document.querySelectorAll('#dayRouteCanvas .stop-pin')].map(e => e.textContent.trim()).sort()`);
        await t(`${tag}: map markers`, JSON.stringify(marks) === JSON.stringify(exp.marks), JSON.stringify(marks), s);
        const lines = await evaluate(s, `[...document.querySelectorAll('#dayRouteCanvas path.leaflet-interactive')].map(p => p.getAttribute('stroke'))`);
        await t(`${tag}: ${exp.flightLines} flight line(s), drawn apart from the ground lines`,
          lines.filter(c => c === '#f5a524').length === exp.flightLines, JSON.stringify(lines), s);
        await escape(s);
      }
      // F7: no bed last night and a flight naming no airport: nothing is
      // measured, the flight is still shown, and its airports are said unknown
      const f7 = await readDay(s, F7);
      await t(`${L} a flight naming no airport: no leg, and it says so`,
        f7 && f7.chips.length === 0 && f7.gm.length === 0 && /✈ Flight to Lisbon/.test(f7.tot) && /the airports of Flight to Lisbon not located/.test(f7.tot),
        JSON.stringify(f7), s);
      // F8: a flight with no time: no ground leg at all, and the strip says why
      const f8 = await readDay(s, F8);
      await t(`${L} a flight with no time: no ground leg, and it says so`,
        f8 && f8.chips.length === 0 && f8.gm.length === 0 && /✈ LIS → OPO/.test(f8.tot) && /✈ OPO → MAD/.test(f8.tot)
          && !/mi\b/.test(f8.tot) && /Set the flight time to see the ground route/.test(f8.tot),
        JSON.stringify(f8), s);
      const f9 = await readDay(s, F9);
      await t(`${L} overlapping alternative flights: no ground leg between them`,
        f9 && f9.chips.length === 0 && f9.gm.length === 0 && /✈ LIS → CDG/.test(f9.tot) && /✈ LIS → ORY/.test(f9.tot) && !/mi\b/.test(f9.tot),
        JSON.stringify(f9), s);
      // F10: tonight's bed is in Porto, the day's only flight ends in Madrid
      const f10 = await readDay(s, F10);
      await t(`${L} a bed the flights contradict: no way back across the flight, and it says so`,
        f10 && JSON.stringify(f10.gm.map(routeStops)) === JSON.stringify([['Porto Guesthouse', OPO.q]])
          && /Tonight's stay Porto Guesthouse is not where today's flights end/.test(f10.tot),
        JSON.stringify(f10), s);
      // F11: the way home has only an arrival time: the route runs from that
      // landing, the lunch before it is named, and the round trip comes home
      const f11 = await readDay(s, F11);
      await t(`${L} a flight with only an arrival time: the ground route from its landing, home again`,
        f11 && JSON.stringify(f11.gm.map(routeStops)) === JSON.stringify([[OPO.q, 'Port Cellar Porto', 'Porto Guesthouse']])
          && /Before the flight lands: Lisbon Lunch not on the route/.test(f11.tot) && !/Set the flight time/.test(f11.tot)
          && !/not where today's flights end/.test(f11.tot),
        JSON.stringify(f11), s);
      // F12: no time on the transfer, so no leg of the day is a walk or a drive
      const f12 = await readDay(s, F12);
      const lodgeMi = km(F.GUEST, F.LODGE) / MI;
      await t(`${L} a transfer with no time: the day's legs are distances only, with no Google Maps route`,
        f12 && f12.gm.length === 0 && !/📏/.test(f12.tot)
          && Math.abs(Number((f12.tot.match(/⇄ ([\d.]+) mi transfer/) || [])[1]) - lodgeMi) <= lodgeMi * 0.05
          && /No time set: Porto to Pinhao, so today's legs are distances only/.test(f12.tot),
        JSON.stringify(f12), s);
      // F4: the morning after an overnight flight still opens at the airport it landed at
      const f4 = await readDay(s, F4);
      await t(`${L} the day an overnight flight lands opens at its arrival airport`,
        f4 && f4.gm.length === 1 && JSON.stringify(routeStops(f4.gm[0])) === JSON.stringify([HND.q, 'Shibuya Hotel Tokyo']), JSON.stringify(f4), s);
      const stored = await evaluate(s, `localStorage.getItem('trip-planner:v1')`);
      const was = JSON.parse(before).trips[0].items;
      const now = JSON.parse(stored).trips[0].items;
      const changed = now.length !== was.length ? ['count'] : was.flatMap(w => { const n = now.find(x => x.id === w.id) || {};
        // a place record is normalised on load (its own fields); its point is what must not move
        const same = k => k === 'place' ? !!n.place && n.place.lat === w.place.lat && n.place.lon === w.place.lon && n.place.id === w.place.id
          : JSON.stringify(w[k]) === JSON.stringify(n[k]);
        return Object.keys(w).filter(k => !same(k)).map(k => `${w.title}.${k}`); });
      await t(`${L}: the trip data is untouched`, changed.length === 0, changed.slice(0, 6).join(', '), s);
    });
  }

  /* =====================================================================
     C. Assistant cards: a suggested note is not a stop either. Populated
     cache, so the note's city HAS a point it could wrongly offer: no chip on
     the note's card, and the next card measures from the itinerary's own
     10:00 stop (Sunrise Cafe), not from the note.
     ===================================================================== */
  {
    const L = 'tp-route C (assistant cards)';
    const stores = {
      'trip-planner:geo:v3': GEO,
      'trip-planner:venuegeo:v2': { [TripLogic.placeCacheKey(VIEW_Q, { city: 'Railay Beach' })]: { lat: VIEW.lat, lon: VIEW.lon, at: Date.now() } },
    };
    const reply = 'Two ideas.\n\n```json\n' + JSON.stringify({ tripActions: [
      { op: 'add', item: { type: 'note', title: 'Gym: Rock Gym', location: 'Railay', startDate: D1, startTime: '12:00', details: 'Open 7-21.' } },
      { op: 'add', item: { type: 'activity', title: 'Railay Viewpoint', location: 'Railay Beach', startDate: D1, startTime: '14:00', mapsQuery: VIEW_Q } },
    ] }) + '\n```';
    await withPage(L, { db: dbOf([fixture()]), stores }, async (s) => {
      await clickSel(s, '#assistBtn', { settle: 700 });
      await evaluate(s, `(()=>{const r=document.querySelector('#assistTierGroup input[value="copy"]'); if (r && !r.checked) r.click(); return 1})()`);
      if (!await waitForExpr(s, `!!document.querySelector('#assistPasteBox')`, { timeout: 6000 })) {
        throw new Error('Copy tier paste box did not render');
      }
      if (await setValue(s, '#assistPasteBox', reply) !== true) throw new Error('Could not paste assistant reply');
      // The input schedules a debounced agenda preview ABOVE the Review
      // button. Clicking before it lands races the coordinate click against
      // the moving button. The failed CI screenshot still showed the entire
      // reply in the box, with its preview and no cards: the press was missed.
      // Wait for THIS paste's summary, not a fixed delay or a second click.
      if (!await waitForExpr(s, `(() => {
        const p = document.querySelector('#assistPasteSummary');
        return !!(p && !p.hidden && p.querySelector('.afs-head') && /2 items in the JSON/.test(p.textContent));
      })()`, { timeout: 8000 })) throw new Error('Two-item agenda preview did not render');
      if (!await waitForExpr(s, `(() => {
        const b = document.querySelector('#assistPasteReview');
        if (!b || b.disabled) return false;
        b.scrollIntoView({block:'center',inline:'center'});
        const r = b.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2);
        return !!(hit && b.contains(hit));
      })()`, { timeout: 8000 })) throw new Error('Review button is not reachable after preview');
      if (!await clickSel(s, '#assistPasteReview', { settle: 400 })) throw new Error('Could not click Review');
      if (!await waitForExpr(s, `document.querySelector('#assistPasteBox').value === ''`, { timeout: 8000 })) {
        throw new Error('Review did not consume the pasted reply');
      }
      if (!await waitForExpr(s, `document.querySelectorAll('#assistMessages .assist-proposal').length === 2`, { timeout: 8000 })) {
        throw new Error('Review did not render exactly two proposal cards');
      }
      if (!await waitForExpr(s, `!!document.querySelector('#assistMessages .assist-proposal[data-type="note"]') &&
        !!document.querySelector('#assistMessages .assist-proposal[data-type="activity"] .ap-dist') &&
        !!document.querySelector('#assistMessages .assist-proposal[data-type="activity"] .ap-dist').textContent.trim()`, { timeout: 8000 })) {
        throw new Error('Expected note and activity cards with a painted activity distance');
      }
      const cards = await evaluate(s, `[...document.querySelectorAll('#assistMessages .assist-proposal')].map(c => {
        const d = c.querySelector('.ap-dist') || {};
        return { type: c.dataset.type, text: (d.textContent || '').trim(), title: d.title || '', stop: !!(d.dataset && d.dataset.distLabel) };
      })`);
      const note = cards.find(c => c.type === 'note') || {};
      const act = cards.find(c => c.type === 'activity') || {};
      await t(`${L}: the suggested note carries no distance and is not a stop`,
        cards.length === 2 && note.text === '' && note.stop === false, JSON.stringify(note), s);
      const want = km(CAFE, VIEW) / MI;
      const shown = Number(((act.text || '').match(/~([\d.]+) mi\b/) || [])[1]);
      await t(`${L}: the activity measures from Sunrise Cafe, the straight line to it`,
        /from Sunrise Cafe/.test(act.text) && !/Gym/.test(act.text + act.title) && Math.abs(shown - want) < 0.06,
        `${JSON.stringify(act)} want ~${want.toFixed(2)} mi`, s);
    });
  }

  /* =====================================================================
     D. The visa destinations are NOT the route: a note's Location still
     names a country there, as it always has (a visa reminder note names its
     country on purpose). A note-only Location in Japan must still list Japan.
     ===================================================================== */
  {
    const L = 'tp-route D (visa destinations)';
    const t2 = fixture();
    t2.items.push(item({ type: 'note', title: 'Tokyo layover ideas', location: 'Tokyo', startDate: D5, status: 'to-book' }));
    const stores = {
      'trip-planner:geo:v3': { ...GEO, tokyo: { lat: 35.68, lon: 139.69, name: 'Tokyo', cc: 'JP', country: 'Japan', conf: 'confident', kind: 'city', admin: [] } },
      'trip-planner:visa:v1': { at: Date.now(), csv: 'Passport,JP,TH\nUS,90,60\n' },
    };
    await withPage(L, { db: dbOf([t2]), stores }, async (s) => {
      await clickSel(s, '#visaBtn', { settle: 600 });
      const ok = await waitForExpr(s, `/Japan/.test(document.getElementById('visaResults').textContent) && /Thailand/.test(document.getElementById('visaResults').textContent)`, { timeout: 8000 }).catch(() => false);
      const txt = await evaluate(s, `document.getElementById('visaResults').textContent.replace(/\\s+/g, ' ').slice(0, 300)`);
      await t(`${L}: the note's Tokyo still lists Japan beside Thailand`, ok !== false, txt, s);
    });
  }

  /* =====================================================================
     H. A hotel-change day with bags dropped in the morning (owner audit,
     2026-12-09, Jan 8). The untimed check-in is tonight's bed, reached at the
     end of the day, not a stop at the assumed 15:00; the 09:00 leg titled
     "Sakura Lodge to Bayview Grand Hotel" lands AT the new hotel, so the
     10:00 stop is measured from there; a stop nobody has located is still
     handed to Google Maps by name and named on the strip; every Directions
     link starts at the stop before it; "Locate this day's places" looks
     up this card's places only, after a confirmation with the count.
     ===================================================================== */
  {
    const L = 'tp-route H (bag-drop day)';
    const H = { LODGE: { lat: 35.6467, lon: 139.7101 }, BAY: { lat: 35.6286, lon: 139.7387 }, AQUA: { lat: 35.6283, lon: 139.7352 },
      RAMEN: { lat: 35.6795, lon: 139.7649 }, DINNER: { lat: 35.6229, lon: 139.7472 } };
    const H0 = iso(100), H1 = iso(101), H3 = iso(103);
    freshIds();
    const fx = trip({ name: 'Bag drop', items: [
      item({ type: 'stay', title: 'Sakura Lodge', location: 'Harbourtown', startDate: H0, endDate: H1, status: 'booked', place: place('PID_LODGE', H.LODGE, 'Harbourtown') }),
      item({ type: 'local', title: 'Sakura Lodge to Bayview Grand Hotel', location: '', startDate: H1, startTime: '09:00', status: 'to-book' }),
      item({ type: 'stay', title: 'Bayview Grand Hotel', location: 'Harbourtown', startDate: H1, endDate: H3, status: 'booked', place: place('PID_BAY', H.BAY, 'Harbourtown') }),
      item({ type: 'activity', title: 'Aqua Park', location: 'Harbourtown', startDate: H1, startTime: '10:00', mapsQuery: 'Aqua Park Harbourtown', place: place('PID_AQUA', H.AQUA, 'Harbourtown') }),
      item({ type: 'activity', title: 'Ramen Counter', location: 'Harbourtown', startDate: H1, startTime: '12:00', mapsQuery: 'Ramen Counter Harbourtown', place: place('PID_RAMEN', H.RAMEN, 'Harbourtown') }),
      item({ type: 'activity', title: 'Unmapped Gallery', location: 'Harbourtown', startDate: H1, startTime: '15:00', mapsQuery: 'Unmapped Gallery Harbourtown' }),
      item({ type: 'activity', title: 'Harbour Dinner', location: 'Harbourtown', startDate: H1, startTime: '19:00', mapsQuery: 'Harbour Dinner Harbourtown', place: place('PID_DIN', H.DINNER, 'Harbourtown') }),
    ] });
    const lookups = [];
    const net = (url, request) => {
      if (url.includes('tp-places')) {
        let body = {};
        try { body = JSON.parse(request.postData || '{}'); } catch { /* empty */ }
        if (body.budget === true) return { status: 200, body: { left: 500, scope: 'free_month', resetAt: Date.now() + 86400000 } };
        const qs = Array.isArray(body.queries) ? body.queries : [];
        lookups.push(...qs.map(q => (typeof q === 'string' ? q : q.q)));
        return { status: 200, body: { attribution: { text: 'Google Maps', url: 'https://www.google.com/maps' }, results: qs.map((q, i) => ({
          id: q.id || q, query: q.q || q, status: 'ok', name: q.q || q, rating: 4.2, userRatingCount: 100 + i, ratingIncluded: true,
          mapsUri: 'https://maps.google.com/?cid=1', confidence: 1, placeId: 'pid-' + i, verified: true, areaBasis: 'point' })) } };
      }
      return EXTERNAL_HOSTS.test(url) ? 'fail' : null;
    };
    await withPage(L, { db: dbOf([fx]), net }, async (s) => {
      await switchView(s, 'days');
      const sel = `#daysList .day-card[data-date="${H1}"]`;
      await waitForExpr(s, `!!document.querySelector('${sel} .dc-route')`, { timeout: 8000 }).catch(() => false);
      const day = await readDay(s, H1);
      const rows = await evaluate(s, `[...document.querySelectorAll('${sel} .dc-event')].map(r => {
        const own = (() => { const el = r.querySelector('.dc-title'); return el ? [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim() : ''; })();
        const d = r.querySelector('.dc-dist'); const dir = r.querySelector('a.dc-dir, a[data-dir]') || [...r.querySelectorAll('a')].find(a => /Directions|From my location/.test(a.textContent));
        return { title: own, chip: d ? d.textContent.trim() : '', dir: dir ? dir.getAttribute('href') : '', dirText: dir ? dir.textContent.trim() : '' };
      })`);
      const row = t => rows.find(r => r.title === t) || {};
      // the 10:00 stop is measured from the hotel the 09:00 leg lands at
      const aquaMi = km(H.BAY, H.AQUA) / MI;
      const aquaShown = Number((row('Aqua Park').chip.match(/~([\d.]+) mi/) || [])[1]);
      await t(`${L}: the 10:00 stop is measured from the hotel the morning leg lands at (${aquaMi.toFixed(2)} mi)`,
        Math.abs(aquaShown - aquaMi) <= 0.06, JSON.stringify(row('Aqua Park')), s);
      await t(`${L}: the untimed check-in is not a mid-day stop (no leg of its own)`,
        !row('Bayview Grand Hotel').chip, JSON.stringify(row('Bayview Grand Hotel')), s);
      // the check-in row is LISTED where the route reaches the hotel (2026-12-09):
      // right after the 09:00 leg that arrives there, with no note undoing its
      // position, and no time printed; the check-out row sits above that leg
      const rowExtra = await evaluate(s, `(() => { const rs = [...document.querySelectorAll('${sel} .dc-event')];
        const titleOf = r => { const el = r.querySelector('.dc-title'); return el ? [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim() : ''; };
        const ci = rs.filter(r => titleOf(r) === 'Bayview Grand Hotel').find(r => /Check in/.test(r.textContent));
        return { note: ci && ci.querySelector('.dc-defer') ? 'dc-defer' : '', when: ci && ci.querySelector('.dc-when') ? ci.querySelector('.dc-when').textContent : '',
          order: rs.map(titleOf), at: rs.indexOf(ci) }; })()`);
      await t(`${L}: the check-in row is listed right after the leg that arrives at the hotel, with no time and no correcting note`,
        rowExtra.at > 0 && rowExtra.order[rowExtra.at - 1] === 'Sakura Lodge to Bayview Grand Hotel' && !rowExtra.note && !rowExtra.when,
        JSON.stringify(rowExtra), s);
      const ciDir = await evaluate(s, `(() => { const r = [...document.querySelectorAll('${sel} .dc-event')].find(r => /Check in/.test(r.textContent));
        const a = r && r.querySelector('.tp-dir-link'); return a ? a.getAttribute('href') : '' })()`);
      await t(`${L}: its Directions start where the arriving leg starts (the old hotel), not at the end of the day`,
        /Sakura Lodge/.test(new URL(ciDir || 'https://x.invalid/').searchParams.get('origin') || ''), ciDir, s);
      await t(`${L}: the check-out row sits above the morning leg that leaves that hotel`,
        rowExtra.order.indexOf('Sakura Lodge') >= 0 && rowExtra.order.indexOf('Sakura Lodge') < rowExtra.order.indexOf('Sakura Lodge to Bayview Grand Hotel'),
        JSON.stringify(rowExtra.order), s);
      // the day's legs, by the rule: lodge -> bay (the morning leg), bay -> aqua,
      // aqua -> ramen, then NOTHING across the unlocated gallery (ramen ->
      // dinner is not a leg anyone travels, 2026-12-10), and dinner -> bay
      const legs = [[H.LODGE, H.BAY], [H.BAY, H.AQUA], [H.AQUA, H.RAMEN], [H.DINNER, H.BAY]];
      const wantMi = legs.reduce((a, [p, q]) => a + km(p, q), 0) / MI;
      await t(`${L}: the total is the straight-line sum of those four legs (${wantMi.toFixed(2)} mi), marked partial`,
        Math.abs(footerMiles(day.tot) - wantMi) <= Math.max(0.06, wantMi * 0.05) && /partial, straight-line/.test(day.tot), day.tot, s);
      // which rows carry a leg: the morning leg itself, then each located stop
      // with a located stop before it (the dinner follows the gap: no chip)
      await t(`${L}: the legs are the morning leg and the located stops after a located stop, never the check-in`,
        JSON.stringify(day.chips) === JSON.stringify(['Sakura Lodge to Bayview Grand Hotel', 'Aqua Park', 'Ramen Counter']), JSON.stringify(day.chips), s);
      const strip = await evaluate(s, `(document.querySelector('${sel} .dc-route') || {}).textContent || ''`);
      await t(`${L}: the strip says what the figures are, and names the stop it could not place`,
        /straight-line/.test(strip) && /ends at tonight's stay/.test(strip) && /Unmapped Gallery/.test(strip) && /not located|not found on the map/.test(strip), strip.replace(/\s+/g, ' '), s);
      const stops = day.gm.length === 1 ? routeStops(day.gm[0]) : [];
      await t(`${L}: Google Maps gets every stop in order, the unlocated one by name, ending at tonight's hotel`,
        stops.length === 7 && /Sakura Lodge/.test(stops[0]) && /Bayview Grand Hotel/.test(stops[1]) && /Aqua Park/.test(stops[2])
          && /Ramen Counter/.test(stops[3]) && stops[4] === 'Unmapped Gallery Harbourtown' && /Harbour Dinner/.test(stops[5]) && /Bayview Grand Hotel/.test(stops[6]),
        JSON.stringify(day.gm.map(routeStops)), s);
      const dirOrigin = href => { try { return new URL(href).searchParams.get('origin') || ''; } catch { return ''; } };
      await t(`${L}: Directions to the 10:00 stop start at the hotel the morning leg lands at`,
        /Bayview Grand Hotel/.test(dirOrigin(row('Aqua Park').dir)) && /Directions/.test(row('Aqua Park').dirText), JSON.stringify(row('Aqua Park')), s);
      await t(`${L}: Directions after the unlocated stop start at it, by name`,
        dirOrigin(row('Harbour Dinner').dir) === 'Unmapped Gallery Harbourtown', JSON.stringify(row('Harbour Dinner')), s);

      // ---- Locate this day's places ----
      await clickSel(s, `${sel} [data-act="day-menu"]`, { settle: 250 });
      await clickSel(s, `${sel} [data-act="day-places"]`, { settle: 400 });
      const dlg = await evaluate(s, `(() => { const o = document.getElementById('confirmOverlay'); return o && o.classList.contains('open')
        ? { title: (document.getElementById('confirmTitle') || {}).textContent || '', body: (document.getElementById('confirmText') || {}).textContent || '', yes: document.getElementById('confirmYes').textContent } : null })()`);
      // the card's own places: four activities and tonight's check-in. The
      // check-out marker carries no Maps link, the morning leg is travel.
      await t(`${L}: the day action asks first, with this card's count`,
        !!dlg && dlg.yes === 'Look up 5 places' && /exact location/.test(dlg.body) && lookups.length === 0, JSON.stringify(dlg), s);
      const offered = Number(((dlg && dlg.yes) || '').match(/Look up (\d+)/)?.[1] || 0);
      await clickSel(s, '#confirmYes', { settle: 300 });
      await waitForExpr(s, `[...document.querySelectorAll('#toasts .toast')].some(t => /found with a rating/.test(t.textContent))`, { timeout: 8000 }).catch(() => false);
      const toastText = await evaluate(s, `[...document.querySelectorAll('#toasts .toast')].map(t => t.textContent).join(' | ')`);
      await t(`${L}: exactly the offered places were looked up, all from this day`,
        lookups.length === offered && ['Bayview Grand Hotel', 'Aqua Park', 'Ramen Counter', 'Unmapped Gallery', 'Harbour Dinner']
          .every(n => lookups.filter(q => q.includes(n)).length === 1), JSON.stringify(lookups), s);
      await t(`${L}: one toast reports what came back`, new RegExp(`${offered} places found with a rating`).test(toastText), toastText, s);
    });
  }

  /* =====================================================================
     I. The day action under load, expired locations, the mode and phones
     (owner review, 2026-12-09). Two days looked up at once each get their
     own summary, whatever order they finish in; a second press while a day
     is still being looked up says so instead of "already looked up"; a saved
     position past Google's 29 days is named as expired and the Google Maps
     link still opens that exact place by its ID; a day of long hops sends
     Google no travel mode; and a touch device gets at most three waypoints
     per link.
     ===================================================================== */
  {
    const L = 'tp-route I (batches, expiry, mode, phones)';
    const P = { HOTEL: { lat: 35.6300, lon: 139.7400 }, FAR: { lat: 35.7100, lon: 139.8100 },
      A: { lat: 35.6400, lon: 139.7500 }, B: { lat: 35.6500, lon: 139.7600 }, C: { lat: 35.6600, lon: 139.7700 },
      D: { lat: 35.6700, lon: 139.7800 }, E: { lat: 35.6800, lon: 139.7900 } };
    const I0 = iso(110), I1 = iso(111), I2 = iso(112), I3 = iso(113), I4 = iso(114), I5 = iso(115);
    const old = Date.now() - 31 * 86400000;
    freshIds();
    const act = (title, date, time, extra = {}) => item({ type: 'activity', title, location: 'Riverton', startDate: date, startTime: time, mapsQuery: `${title} Riverton`, ...extra });
    const fx = trip({ name: 'Batches', items: [
      item({ type: 'stay', title: 'Riverton Inn', location: 'Riverton', startDate: I0, endDate: I5, status: 'booked', place: place('ChIJriverInn0001', P.HOTEL, 'Riverton') }),
      act('Alpha Hall', I1, '10:00'), act('Beta Bridge', I1, '14:00'),
      act('Gamma Garden', I2, '10:00'), act('Delta Deli', I2, '13:00'),
      act('Expired Museum', I3, '11:00', { place: { id: 'ChIJexpiredMuseum1', lat: P.FAR.lat, lon: P.FAR.lon, city: 'Riverton', at: old } }),
      ...['A', 'B', 'C', 'D', 'E'].map((k, i) => act(`Stop ${k}`, I4, `${10 + i}:00`, { place: place(`ChIJstop${k}000001`, P[k], 'Riverton') })),
    ] });
    let holding = true;
    const held = [];
    const lookups = [];
    const answer = (qs) => ({ attribution: { text: 'Google Maps', url: 'https://www.google.com/maps' }, results: qs.map((q, i) => ({
      id: q.id || q, query: q.q || q, status: 'ok', name: q.q || q, rating: 4.1, userRatingCount: 50 + i, ratingIncluded: true,
      mapsUri: 'https://maps.google.com/?cid=1', confidence: 1, placeId: 'pid-' + (q.id || i), verified: true, areaBasis: 'point' })) });
    const parse = request => { try { return JSON.parse(request.postData || '{}'); } catch { return {}; } };
    const net = (url, request) => {
      if (url.includes('tp-places')) {
        const body = parse(request);
        if (body.budget === true) return { status: 200, body: { left: 500, scope: 'free_month', resetAt: Date.now() + 86400000 } };
        const qs = Array.isArray(body.queries) ? body.queries : [];
        lookups.push(...qs.map(q => (typeof q === 'string' ? q : q.q)));
        if (holding) return 'hold';
        return { status: 200, body: answer(qs) };
      }
      return EXTERNAL_HOSTS.test(url) ? 'fail' : null;
    };
    await withPage(L, { db: dbOf([fx]), net }, async (s) => {
      s.on((method, p) => { if (method === 'Fetch.requestPaused' && holding && p.request.url.includes('tp-places') && !parse(p.request).budget) held.push(p); });
      await switchView(s, 'days');
      const card = d => `#daysList .day-card[data-date="${d}"]`;
      await waitForExpr(s, `!!document.querySelector('${card(I4)} .dc-route')`, { timeout: 8000 }).catch(() => false);
      const press = async (d) => {
        await clickSel(s, `${card(d)} [data-act="day-menu"]`, { settle: 200 });
        await clickSel(s, `${card(d)} [data-act="day-places"]`, { settle: 300 });
        return evaluate(s, `(() => { const o = document.getElementById('confirmOverlay'); return !!(o && o.classList.contains('open')) })()`);
      };
      const toasts = () => evaluate(s, `[...document.querySelectorAll('#toasts .toast')].map(t => t.textContent)`);
      // day 1: confirmed, its lookups held at the network
      const open1 = await press(I1);
      if (open1) await clickSel(s, '#confirmYes', { settle: 600 });
      await waitForExpr(s, `true`, { timeout: 100 });
      const heldCount = held.length;
      // a second press on the same day while it is still being looked up
      const reopen = await press(I1);
      const busyToast = (await toasts()).join(' | ');
      await t(`${L}: a second press while the day is being looked up says so, with no dialog`,
        open1 && heldCount > 0 && reopen === false && /2 places on .* are still being looked up/.test(busyToast), `${heldCount} held; ${busyToast}`, s);
      // day 2, answered at once, finishes first
      holding = false;
      const open2 = await press(I2);
      if (open2) await clickSel(s, '#confirmYes', { settle: 300 });
      await waitForExpr(s, `[...document.querySelectorAll('#toasts .toast')].some(t => /found with a rating/.test(t.textContent))`, { timeout: 8000 }).catch(() => false);
      let found = (await toasts()).filter(x => /found with a rating/.test(x));
      await t(`${L}: the day that finished first gets its own summary, and only that one`,
        found.length === 1 && /^.*2 places found with a rating\.?$/.test(found[0]), JSON.stringify(found), s);
      // release day 1: its batch was not overwritten by day 2
      for (const p of held) {
        const qs = (parse(p.request).queries) || [];
        await s.send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200,
          responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
          body: Buffer.from(JSON.stringify(answer(qs))).toString('base64') }).catch(() => {});
      }
      await waitForExpr(s, `[...document.querySelectorAll('#toasts .toast')].filter(t => /found with a rating/.test(t.textContent)).length >= 2`, { timeout: 8000 }).catch(() => false);
      found = (await toasts()).filter(x => /found with a rating/.test(x));
      await t(`${L}: the day started first still gets its summary when it finishes last`,
        found.length === 2 && found.every(x => /2 places found with a rating/.test(x)) && found[0] !== found[1], JSON.stringify(found), s);
      await t(`${L}: exactly the four places of the two days were looked up, once each`,
        ['Alpha Hall', 'Beta Bridge', 'Gamma Garden', 'Delta Deli'].every(n => lookups.filter(q => q.includes(n)).length === 1)
          && !lookups.some(q => /Expired|Stop /.test(q)), JSON.stringify(lookups), s);

      // expired saved position: named as expired, and Maps still opens it by ID
      const d3 = await readDay(s, I3);
      await t(`${L}: a saved position past 29 days is named as expired, not as never found`,
        /Expired Museum: saved location expired/.test(d3.tot) && !/Expired Museum not located/.test(d3.tot), d3.tot, s);
      const gm3 = d3.gm[0] || '';
      await t(`${L}: the Google Maps link still carries the expired place's ID and no travel mode`,
        /waypoint_place_ids=ChIJexpiredMuseum1/.test(gm3) && /origin_place_id=ChIJriverInn0001/.test(gm3) && !/travelmode/.test(gm3), gm3, s);

      // phones: at most three waypoints per link
      const d4 = await readDay(s, I4);
      await evaluate(s, `(() => { const real = window.matchMedia.bind(window); window.matchMedia = q => /coarse/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {} } : real(q); return 1 })()`);
      await switchView(s, 'timeline');
      await switchView(s, 'days');
      await waitForExpr(s, `!!document.querySelector('${card(I4)} .dc-route-gm')`, { timeout: 8000 }).catch(() => false);
      const d4m = await readDay(s, I4);
      const stopsOf = list => list.map(routeStops);
      const flat = list => stopsOf(list).flatMap((st, i) => (i ? st.slice(1) : st));
      await t(`${L}: a desktop link carries the whole day; a touch device gets parts of at most three waypoints, no stop lost`,
        d4.gm.length === 1 && routeStops(d4.gm[0]).length === 7 && d4m.gm.length === 2
          && stopsOf(d4m.gm).every(st => st.length <= 5) && JSON.stringify(flat(d4m.gm)) === JSON.stringify(routeStops(d4.gm[0])),
        JSON.stringify({ desktop: stopsOf(d4.gm), touch: stopsOf(d4m.gm) }), s);
    });
  }

  /* =====================================================================
     J. A leg that names its hotel by id (2026-12-09). "Morning transfer"
     names no hotel in its title, and the stay it arrives at has been renamed
     since, so no title match can find it: `toStay` holds the stay's id. The
     10:00 stop is measured from that stay. Clearing "Arrives at stay" in the
     real item form falls back to the title, which names nothing, so the day
     is measured from the hotel slept in. An activity's form has no such
     fields.
     ===================================================================== */
  {
    const L = 'tp-route J (leg endpoints by id)';
    const J = { LODGE: { lat: 35.6467, lon: 139.7101 }, PLAZA: { lat: 35.6286, lon: 139.7387 }, AQUA: { lat: 35.6283, lon: 139.7352 } };
    const J0 = iso(120), J1 = iso(121), J3 = iso(123), J5 = iso(125), J6 = iso(126);
    freshIds();
    const lodge = item({ type: 'stay', title: 'Sakura Lodge', location: 'Harbourtown', startDate: J0, endDate: J1, status: 'booked', place: place('PID_JLODGE', J.LODGE, 'Harbourtown') });
    const plaza = item({ type: 'stay', title: 'Seafront Plaza', location: 'Harbourtown', startDate: J1, endDate: J3, status: 'booked', place: place('PID_JPLAZA', J.PLAZA, 'Harbourtown') });
    const later = item({ type: 'stay', title: 'Far Hills Inn', location: 'Hillcrest', startDate: J5, endDate: J6, status: 'booked' });
    const legRow = item({ type: 'local', title: 'Morning transfer', location: '', startDate: J1, startTime: '09:00', status: 'to-book', toStay: plaza.id });
    const aqua = item({ type: 'activity', title: 'Aqua Park', location: 'Harbourtown', startDate: J1, startTime: '10:00', mapsQuery: 'Aqua Park Harbourtown', place: place('PID_JAQUA', J.AQUA, 'Harbourtown') });
    const fx = trip({ name: 'Endpoints', items: [lodge, legRow, plaza, aqua, later] });
    await withPage(L, { db: dbOf([fx]) }, async (s) => {
      const sel = `#daysList .day-card[data-date="${J1}"]`;
      const aquaChip = async () => {
        await switchView(s, 'days');
        await waitForExpr(s, `!!document.querySelector('${sel} .dc-route')`, { timeout: 8000 }).catch(() => false);
        const chip = await evaluate(s, `(() => { const r = [...document.querySelectorAll('${sel} .dc-event')].find(r => /Aqua Park/.test((r.querySelector('.dc-title') || {}).textContent || ''));
          const d = r && r.querySelector('.dc-dist'); return d ? d.textContent.trim() : '' })()`);
        return Number((chip.match(/~([\d.]+) mi/) || [])[1]);
      };
      const fromPlaza = km(J.PLAZA, J.AQUA) / MI;
      const linked = await aquaChip();
      await t(`${L}: the 10:00 stop is measured from the stay the leg names by id (${fromPlaza.toFixed(2)} mi)`,
        Math.abs(linked - fromPlaza) <= 0.06, String(linked), s);

      await switchView(s, 'timeline');
      await expandTimeline(s);
      await clickSel(s, `.tp-row[data-id="${legRow.id}"] [data-act="edit"]`, { settle: 500 });
      const form = await evaluate(s, `(() => { const f = document.getElementById('fLegStays'), to = document.getElementById('inToStay'), from = document.getElementById('inFromStay');
        return { shown: !!f.offsetParent, to: to.value, from: from.value, opts: [...to.options].map(o => [o.value, o.textContent]) } })()`);
      await t(`${L}: the leg's form shows both selects, "Arrives at stay" preselected`,
        form.shown && form.to === plaza.id && form.from === '' && form.opts[0][0] === '' && form.opts[0][1] === 'Not a hotel / read from the title'
          && form.opts.length === 4 && form.opts[3][0] === later.id && /^Seafront Plaza \(/.test((form.opts.find(o => o[0] === plaza.id) || [])[1] || ''),
        JSON.stringify(form), s);
      await setValue(s, '#inToStay', '');
      await saveItem(s);
      const saved = (await readDb(s)).trips[0].items.find(x => x.id === legRow.id);
      await t(`${L}: saving an empty "Arrives at stay" deletes the field`,
        saved && !('toStay' in saved) && !('fromStay' in saved), JSON.stringify(saved), s);

      // with the link gone the title names no hotel, so the 09:00 leg ends
      // somewhere unknown: the 10:00 stop is not measured across it from the
      // hotel slept in (that leg would skip a stop, 2026-12-10)
      const fallback = await aquaChip();
      await t(`${L}: with the link gone the leg ends nowhere known, and nothing is measured across it`,
        Number.isNaN(fallback), String(fallback), s);

      await switchView(s, 'timeline');
      await expandTimeline(s);
      await clickSel(s, `.tp-row[data-id="${aqua.id}"] [data-act="edit"]`, { settle: 500 });
      const hidden = await evaluate(s, `!document.getElementById('fLegStays').offsetParent && getComputedStyle(document.getElementById('fLegStays')).display === 'none'`);
      await t(`${L}: an activity's form has no stay selects`, hidden === true, String(hidden), s);
      await escape(s);
    });
  }

  /* =====================================================================
     K. Untimed stops and hotel visits (owner spec, 2026-12-09, sections 4
     and 5). K1: a hotel change with daytime sights in the old town that have
     no time and a timed dinner in the new one; the sights are listed under
     "No time set", are NOT on the route (no leg back to the old town after
     dinner) and are named on the strip; the check-in is listed last, where
     the route reaches it. K2: a time of day places a sight in its window;
     one whose window a transfer leaves in is named, not routed. K3: a
     planned departure and a planned arrival are timed stops, printed at
     their times. K4: on a flight day a leg that arrives at the hotel by id
     is followed by its check-in. Distances are haversines from the fixture.
     ===================================================================== */
  {
    const L = 'tp-route K (untimed stops, hotel visits)';
    const P = {
      W: { lat: 35.0000, lon: 139.0000 }, CASTLE: { lat: 35.0050, lon: 139.0040 }, MILL: { lat: 35.0080, lon: 138.9960 },
      E: { lat: 35.0000, lon: 139.3300 }, DINNER: { lat: 35.0030, lon: 139.3340 },
      TEMPLE: { lat: 35.0040, lon: 139.3260 }, GALLERY: { lat: 35.0060, lon: 139.3380 },
      N: { lat: 35.2300, lon: 139.3300 }, NDIN: { lat: 35.2320, lon: 139.3350 }, BAR: { lat: 35.2340, lon: 139.3310 },
      CAFE: { lat: 35.2360, lon: 139.3400 }, S: { lat: 35.0500, lon: 139.3300 }, MARKET: { lat: 35.0520, lon: 139.3350 },
      RIVER: { lat: 13.7300, lon: 100.5150 },
    };
    const K0 = iso(140), K1 = iso(141), K2 = iso(142), K3 = iso(143), K4 = iso(144), K5 = iso(146);
    freshIds();
    const W = item({ type: 'stay', title: 'Westbury Lodge', location: 'Westbury', startDate: K0, endDate: K1, place: place('PID_KW', P.W, 'Westbury') });
    const E = item({ type: 'stay', title: 'Eastport Inn', location: 'Eastport', startDate: K1, endDate: K2, place: place('PID_KE', P.E, 'Eastport') });
    const N = item({ type: 'stay', title: 'Northgate Rooms', location: 'Northgate', startDate: K2, endDate: K3, leaveTime: '10:30', place: place('PID_KN', P.N, 'Northgate') });
    const S = item({ type: 'stay', title: 'Southmoor House', location: 'Southmoor', startDate: K3, endDate: K4, arriveTime: '16:00', place: place('PID_KS', P.S, 'Southmoor') });
    const R = item({ type: 'stay', title: 'Riverside Bangkok', location: 'Bangkok', startDate: K4, endDate: K5, place: place('PID_KR', P.RIVER, 'Bangkok') });
    const act = (title, city, date, p, extra = {}) => item({ type: 'activity', title, location: city, startDate: date, mapsQuery: `${title} ${city}`, status: 'to-book', place: place('PID_' + title.replace(/\W/g, ''), p, city), ...extra });
    const fx = trip({ name: 'Untimed', items: [W, E, N, S, R,
      // K1: no time on the two sights, a timed dinner in the new town
      act('Castle Walk', 'Westbury', K1, P.CASTLE),
      act('Old Mill', 'Westbury', K1, P.MILL),
      item({ type: 'transport', title: 'Westbury to Eastport', location: '', startDate: K1, startTime: '16:00', endTime: '17:00', status: 'booked' }),
      act('Harbour Dinner', 'Eastport', K1, P.DINNER, { startTime: '19:30' }),
      // K2: a morning sight, an afternoon one a 14:00 train leaves inside, an evening bar
      act('Hill Temple', 'Eastport', K2, P.TEMPLE, { daypart: 'morning' }),
      act('Glass Gallery', 'Eastport', K2, P.GALLERY, { daypart: 'afternoon' }),
      item({ type: 'transport', title: 'Eastport to Northgate', location: '', startDate: K2, startTime: '14:00', endTime: '15:00', status: 'booked' }),
      act('Northgate Grill', 'Northgate', K2, P.NDIN, { startTime: '19:00' }),
      act('Lantern Bar', 'Northgate', K2, P.BAR, { daypart: 'evening' }),
      // K3: breakfast out, back to the hotel for the planned 10:30 departure,
      // a transfer, the planned 16:00 arrival, then a market
      act('Corner Cafe', 'Northgate', K3, P.CAFE, { startTime: '08:00' }),
      item({ type: 'transport', title: 'Northgate to Southmoor', location: '', startDate: K3, startTime: '11:00', endTime: '12:30', status: 'booked' }),
      act('Night Market', 'Southmoor', K3, P.MARKET, { startTime: '18:00' }),
      // K4: a flight, then a cab that arrives at the hotel by id
      // (after the assumed 15:00 a check-in used to be listed at)
      item({ type: 'flight', title: 'Osaka (KIX) to Bangkok (BKK)', startDate: K4, startTime: '12:00', endTime: '16:00', status: 'booked' }),
      item({ type: 'local', title: 'Airport cab', location: '', startDate: K4, startTime: '16:45', status: 'to-book', toStay: R.id }),
    ] });
    await withPage(L, { db: dbOf([fx]) }, async (s) => {
      await switchView(s, 'days');
      await waitForExpr(s, `!!document.querySelector('#daysList .day-card[data-date="${K3}"] .dc-route')`, { timeout: 8000 }).catch(() => false);
      const look = date => evaluate(s, `(() => {
        const card = document.querySelector('#daysList .day-card[data-date="${date}"]');
        const own = r => { const el = r.querySelector('.dc-title'); return el ? [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim() : ''; };
        const rows = [...card.querySelectorAll('.dc-event')].map(r => ({ title: own(r), tag: [...r.querySelectorAll('.dc-tag')].map(x => x.textContent).join(','),
          when: (r.querySelector('.dc-when') || {}).textContent || '', chip: (r.querySelector('.dc-dist') || {}).textContent || '',
          untimed: !!r.closest('.dc-untimed') }));
        const tot = card.querySelector('.dc-route-tot');
        return { rows, tot: tot ? tot.textContent.replace(/\\s+/g, ' ').trim() : '', gm: [...card.querySelectorAll('.dc-route-gm')].map(a => ({ href: a.getAttribute('href'), title: a.title })),
          label: (card.querySelector('.dc-untimed-label') || {}).textContent || '' };
      })()`);
      const sumMi = legs => legs.reduce((a, [p, q]) => a + km(p, q), 0) / MI;
      const near = (got, want) => Math.abs(got - want) <= Math.max(0.06, want * 0.03);
      // the strip's two figures apart: "📏 2.0 mi" and "⇄ 12 mi transfer" (whole miles from 10)
      const groundMi = tot => Number((String(tot).match(/📏 ([\d.]+) mi/) || [])[1] || 0);
      const transferMi = tot => Number((String(tot).match(/⇄ ([\d.]+) mi transfer/) || [])[1] || 0);
      const nearRounded = (got, want) => Math.abs(got - want) <= (want >= 10 ? 0.5 : 0.06);

      // ---- K1 ----
      const d1 = await look(K1);
      await t(`${L}: K1 the sights with no time stay visible under "No time set"`,
        d1.label === 'No time set' && d1.rows.filter(r => r.untimed).map(r => r.title).join('|') === 'Castle Walk|Old Mill', JSON.stringify(d1.rows), s);
      await t(`${L}: K1 they carry no leg, and the strip names them as not on the route`,
        d1.rows.filter(r => r.untimed).every(r => !r.chip) && /No time set: Castle Walk and Old Mill not on the route/.test(d1.tot), d1.tot, s);
      // the route: the old hotel, across the 16:00 transfer to dinner, then
      // tonight's bed (no leg arrives at it, so it is reached last)
      const k1Legs = [[P.W, P.DINNER], [P.DINNER, P.E]];
      await t(`${L}: K1 nothing goes back to the old town after dinner (${sumMi(k1Legs).toFixed(1)} mi in all)`,
        near(groundMi(d1.tot), sumMi([k1Legs[1]])) && nearRounded(transferMi(d1.tot), sumMi([k1Legs[0]])), d1.tot, s);
      const k1Stops = d1.gm.map(g => routeStops(g.href));
      await t(`${L}: K1 Google Maps is handed dinner and the new hotel only, and says what is left out`,
        k1Stops.length === 1 && k1Stops[0].length === 2 && /Harbour Dinner/.test(k1Stops[0][0]) && /Eastport Inn/.test(k1Stops[0][1])
          && /2 stops are not in this route/.test(d1.gm[0].title),
        JSON.stringify(d1.gm), s);
      await t(`${L}: K1 the check-in is listed last, where the route reaches the hotel, with no time printed`,
        d1.rows.filter(r => !r.untimed).map(r => r.title).pop() === 'Eastport Inn' && d1.rows.find(r => /Check in/.test(r.tag)).when === '',
        JSON.stringify(d1.rows.map(r => r.title)), s);

      // ---- K2 ----
      const d2 = await look(K2);
      const tagOf = n => (d2.rows.find(r => r.title === n) || {}).tag || '';
      await t(`${L}: K2 a time of day is printed in words, never as a clock`,
        /Morning/.test(tagOf('Hill Temple')) && /Afternoon/.test(tagOf('Glass Gallery')) && /Evening/.test(tagOf('Lantern Bar'))
          && d2.rows.filter(r => /Morning|Afternoon|Evening/.test(r.tag)).every(r => !r.when && !r.untimed), JSON.stringify(d2.rows), s);
      await t(`${L}: K2 rows in window order: morning sight, train, check-in after the train, dinner, evening bar`,
        d2.rows.map(r => r.title).join('|') === 'Eastport Inn|Hill Temple|Eastport to Northgate|Northgate Rooms|Glass Gallery|Northgate Grill|Lantern Bar',
        JSON.stringify(d2.rows.map(r => r.title)), s);
      await t(`${L}: K2 the afternoon sight the 14:00 train leaves inside is named, not routed`,
        /Time of day only: Glass Gallery not on the route/.test(d2.tot) && !(d2.rows.find(r => r.title === 'Glass Gallery') || {}).chip, d2.tot, s);
      // E hotel -> temple -> (train, a transfer) -> N hotel -> grill -> bar -> N hotel
      const k2Ground = [[P.E, P.TEMPLE], [P.N, P.NDIN], [P.NDIN, P.BAR], [P.BAR, P.N]];
      const k2Transfer = [[P.TEMPLE, P.N]];
      await t(`${L}: K2 the morning and evening sights are on the route (${sumMi(k2Ground).toFixed(2)} mi + ${sumMi(k2Transfer).toFixed(1)} mi transfer)`,
        near(groundMi(d2.tot), sumMi(k2Ground)) && nearRounded(transferMi(d2.tot), sumMi(k2Transfer)), d2.tot, s);

      // ---- K3 ----
      const d3 = await look(K3);
      const r3 = n => d3.rows.filter(r => r.title === n);
      await t(`${L}: K3 the planned departure and arrival are printed at their times`,
        /10:30/.test((r3('Northgate Rooms')[0] || {}).when) && /4:00/.test((r3('Southmoor House')[0] || {}).when),
        JSON.stringify(d3.rows), s);
      await t(`${L}: K3 the rows are in time order: cafe, departure, transfer, arrival, market`,
        d3.rows.map(r => r.title).join('|') === 'Corner Cafe|Northgate Rooms|Northgate to Southmoor|Southmoor House|Night Market', JSON.stringify(d3.rows.map(r => r.title)), s);
      // N -> cafe -> N (back for the 10:30 departure) -> (transfer) S -> market -> S
      const k3Ground = [[P.N, P.CAFE], [P.CAFE, P.N], [P.S, P.MARKET], [P.MARKET, P.S]];
      const k3Transfer = [[P.N, P.S]];
      await t(`${L}: K3 the route goes back to the hotel for the departure and reaches the new one at the planned arrival`,
        near(groundMi(d3.tot), sumMi(k3Ground)) && nearRounded(transferMi(d3.tot), sumMi(k3Transfer)) && !!(r3('Northgate Rooms')[0] || {}).chip && !!(r3('Night Market')[0] || {}).chip,
        `${d3.tot} ${JSON.stringify(d3.rows)}`, s);

      // ---- K4 ----
      const d4 = await look(K4);
      const ord4 = d4.rows.map(r => r.title);
      await t(`${L}: K4 on a flight day the check-in follows the cab that arrives at the hotel by id, and has no leg of its own`,
        ord4.indexOf('Riverside Bangkok') === ord4.indexOf('Airport cab') + 1 && !(d4.rows.find(r => /Check in/.test(r.tag)) || {}).chip,
        JSON.stringify(d4.rows), s);
      const stored = (await readDb(s)).trips[0].items;
      await t(`${L}: nothing was written`, JSON.stringify(stored.map(x => x.id)) === JSON.stringify(fx.items.map(x => x.id))
        && stored.find(x => x.id === S.id).arriveTime === '16:00', '', s);
    });
  }

  /* =====================================================================
     G. Place locations (owner report 2026-12-09, review 2026-12-10): the day
     read "X and N more not located · Distances need located stops" until
     each row's rating was fetched. Now nothing is searched until the
     traveller asks: "Fix locations" on the day opens Place locations, its
     lookup button searches OpenStreetMap by NAME (never by street address),
     and a point typed by hand locates what the map does not have. A stub
     Nominatim answers the city and two of three venues; the functions host
     is refused, so any rating lookup would show up as a failure, not a
     point. The day has no stay, so it starts at the city's centre (the
     stub's city row): every expected total is a haversine sum of the stub's
     own rows and the typed point.
     ===================================================================== */
  {
    const L = 'tp-route G';
    const DG = '2027-06-10';
    const CENTRE = { lat: 48.8566, lon: 2.3522 }, LOUVRE = { lat: 48.8606, lon: 2.3376 }, ORSAY = { lat: 48.8600, lon: 2.3266 };
    const NOODLE = { lat: 48.8530, lon: 2.3470 };
    const asked = [], fnCalls = [];
    const venue = (p, name, area) => [{ lat: String(p.lat), lon: String(p.lon), class: 'tourism', type: 'museum', addresstype: 'tourism', name, importance: 0.6,
      display_name: `${name}, ${area}, Paris, Ile-de-France, France` }];
    const net = (url) => {
      if (/\/\.netlify\/functions\//.test(url)) { fnCalls.push(url); return 'fail'; }
      if (/nominatim/.test(url)) {
        const q = (new URL(url).searchParams.get('q') || '').trim().toLowerCase();
        asked.push(q);
        const rows = q === 'paris' ? [{ lat: String(CENTRE.lat), lon: String(CENTRE.lon), class: 'place', type: 'city', addresstype: 'city', name: 'Paris', importance: 0.9,
          display_name: 'Paris, Ile-de-France, France', address: { city: 'Paris', country: 'France', country_code: 'fr' } }]
          : /^louvre museum(, paris)?$/.test(q) ? venue(LOUVRE, 'Louvre Museum', 'Rue de Rivoli')
            : /^musee d'orsay(, paris)?$/.test(q) ? venue(ORSAY, "Musee d'Orsay", "Rue de la Legion d'Honneur") : [];
        return { body: JSON.stringify(rows), contentType: 'application/json' };
      }
      return EXTERNAL_HOSTS.test(url) ? 'fail' : null;
    };
    const t1 = trip({ name: 'Paris day', items: [
      // the title names two places; the Maps query is a full street address
      item({ title: 'Louvre + Tuileries', location: 'Paris', startDate: DG, startTime: '09:00', mapsQuery: 'Louvre Museum, Rue de Rivoli, 75001 Paris' }),
      item({ title: "Musee d'Orsay (tickets booked)", location: 'Paris', startDate: DG, startTime: '13:00' }),
      item({ title: 'Imaginary Noodle Counter', location: 'Paris', startDate: DG, startTime: '19:00' }),
    ] });
    const card = `#daysList .day-card[data-date="${DG}"]`;
    await withPage(L, { db: dbOf([t1]), net }, async (s) => {
      await switchView(s, 'days');
      await waitForExpr(s, `!!document.querySelector('${card} .dc-route')`, { timeout: 8000 }).catch(() => false);
      const cold = await readDay(s, DG);
      await t(`${L}: before anyone asks, no venue is searched and the day says what is missing`,
        asked.every(q => q === 'paris') && cold && /not located/.test(cold.tot), `${JSON.stringify(asked)} ${cold && cold.tot}`, s);

      await clickSel(s, `${card} [data-act="fix-places"]`, { settle: 500 });
      const opened = await evaluate(s, `document.getElementById('placesOverlay').classList.contains('open')`);
      const rows0 = await evaluate(s, `document.querySelectorAll('#placesList .pl-row').length`);
      await t(`${L}: Fix locations opens Place locations with the three places`, opened && rows0 === 3, `${opened} ${rows0}`, s);
      // the place name readable (main.css paints b #555) and each row's lines
      // full width (the Plan my day picker's global .pl-row centres items)
      const look = await evaluate(s, `(() => { const r = document.querySelector('#placesList .pl-row'), b = r.querySelector('.pl-head b'), h = r.querySelector('.pl-head');
        return { b: getComputedStyle(b).color, wide: Math.round(h.getBoundingClientRect().width) >= Math.round(r.clientWidth - 2 * parseFloat(getComputedStyle(r).paddingLeft)) - 1 }; })()`);
      await t(`${L}: each place's name is in the text colour, not main.css's #555, and its lines are full width`,
        look && look.b !== 'rgb(85, 85, 85)' && look.wide, JSON.stringify(look), s);
      await clickSel(s, '#placesJob [data-pl="job"]', { settle: 300 });
      await waitForExpr(s, `!document.querySelector('#placesJob [data-pl="stop"]') && /Looked up/.test(document.getElementById('placesJob').textContent)`, { timeout: 30000 }).catch(() => false);
      const msg = await evaluate(s, `document.getElementById('placesJob').textContent.replace(/\\s+/g, ' ').trim()`);
      await t(`${L}: the lookup reports two found and one not found`, /2 found, 0 need a choice, 1 not found/.test(msg), msg, s);

      const day = await readDay(s, DG);
      const wantMi = (km(CENTRE, LOUVRE) + km(LOUVRE, ORSAY)) / MI;
      await t(`${L}: the two museums are measured without any rating lookup (${wantMi.toFixed(2)} mi), and the total says it is partial`,
        day && Math.abs(footerMiles(day.tot) - wantMi) <= Math.max(0.03, wantMi * 0.05) && /partial, straight-line/.test(day.tot) && day.chips.includes("Musee d'Orsay (tickets booked)"), day && `${day.tot} ${JSON.stringify(day.chips)}`, s);
      await t(`${L}: only the place the map does not have is named, and says why`,
        day && /· Imaginary Noodle Counter not found on the map$/.test(day.tot) && !/Louvre|Orsay|Distances need located stops/.test(day.tot), day && day.tot, s);
      await t(`${L}: nothing asked the rating service, and no street address was searched`,
        fnCalls.length === 0 && !asked.some(q => /rue de rivoli|75001/.test(q)), JSON.stringify({ fnCalls: fnCalls.length, asked }), s);
      const stored = (await readDb(s)).trips[0].items;
      await t(`${L}: the points and the miss are stored on the items as OpenStreetMap's, never as Google's record`,
        stored.filter(x => x.geo && x.geo.src === 'osm' && x.geo.status === 'ok').length === 2
          && stored.filter(x => x.geo && x.geo.status === 'notfound').length === 1 && stored.every(x => !x.place),
        JSON.stringify(stored.map(x => [x.title, x.geo, x.place])), s);

      // a Google Maps link is refused; a typed point is kept and measured
      const noodleSel = `#placesList .pl-row.pl-notfound`;
      await setValue(s, `${noodleSel} .pl-input`, 'https://www.google.com/maps/@48.853,2.347,17z');
      await clickSel(s, `${noodleSel} [data-pl="save"]`, { settle: 500 });
      const still = (await readDb(s)).trips[0].items.find(x => x.title === 'Imaginary Noodle Counter');
      await t(`${L}: a point from a Google Maps link is refused`, still && still.geo && still.geo.status === 'notfound', JSON.stringify(still && still.geo), s);
      await setValue(s, `${noodleSel} .pl-input`, `${NOODLE.lat}, ${NOODLE.lon}`);
      await clickSel(s, `${noodleSel} [data-pl="save"]`, { settle: 700 });
      const saved = (await readDb(s)).trips[0].items.find(x => x.title === 'Imaginary Noodle Counter');
      await t(`${L}: the typed point is saved as the traveller's own`, saved && saved.geo && saved.geo.src === 'manual' && saved.geo.lat === NOODLE.lat, JSON.stringify(saved && saved.geo), s);
      await escape(s);
      const full = await readDay(s, DG);
      const fullMi = (km(CENTRE, LOUVRE) + km(LOUVRE, ORSAY) + km(ORSAY, NOODLE)) / MI;
      await t(`${L}: with every stop located the day is complete (${fullMi.toFixed(2)} mi), not partial, and offers no fix`,
        full && Math.abs(footerMiles(full.tot) - fullMi) <= Math.max(0.03, fullMi * 0.05) && !/partial|not located|not found/.test(full.tot)
          && !(await evaluate(s, `!!document.querySelector('${card} [data-act="fix-places"]')`)), full && full.tot, s);

      // a reload asks for nothing: every answer rides with the trip
      const before = asked.length;
      await gotoHard(s, `${base}${APP}`, { settle: 1200 });
      await switchView(s, 'days');
      const again = await readDay(s, DG);
      await t(`${L}: after a reload the day is still measured and nothing more is searched`,
        again && Math.abs(footerMiles(again.tot) - fullMi) <= Math.max(0.03, fullMi * 0.05) && asked.slice(before).every(q => q === 'paris'),
        `${again && again.tot} ${JSON.stringify(asked.slice(before))}`, s);
    });
  }

  return R;
}
