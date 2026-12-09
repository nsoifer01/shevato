// Trip Planner E2E: WHAT IS A STOP ON A ROUTE (owner report, 2026-12-08).
//
// Jan 23 2027, Railay. The day footer read "Gym: Railay Bay Resort & Spa not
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
// The expected values are not read from the app: leg counts, labels and route
// stops follow from the fixture by the rule, and distances are computed here
// with the haversine formula from the fixture's own coordinates.
import {
  recorder, freshIds, item, trip, dbOf, iso,
  openApp, tpErrors, closePage, evaluate, waitForExpr, clickSel,
  switchView, menuAct, escape, pressKey, setValue,
} from './helpers.mjs';
import { EXTERNAL_HOSTS } from '../../../tests/browser/cdp.mjs';
import TripLogic from '../js/trip-logic.js';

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
  [D1]: {
    legs: [[HOTEL_A, CAFE], [CAFE, HOTEL_A]],
    chips: ['Sunrise Cafe', 'Return to hotel'],
    stops: ['Cliffside Resort Railay Beach', 'Sunrise Cafe Railay Beach', 'Cliffside Resort Railay Beach'],
    pins: ['Cliffside Resort', 'Sunrise Cafe', 'Return to hotel'],
  },
  [D3]: cache === 'cold' ? {
    legs: [[HOTEL_B, REGGAE]],
    chips: ['Reggae Bar'],
    stops: ['Tonsai Bay Hotel Ko Phi Phi', 'Reggae Bar Ko Phi Phi'],
    pins: ['Tonsai Bay Hotel', 'Reggae Bar'],
  } : {
    legs: [[GEO['ko phi phi'], HOTEL_B], [HOTEL_B, REGGAE]],
    chips: ['Tonsai Bay Hotel', 'Reggae Bar'],
    stops: ['Ko Phi Phi', 'Tonsai Bay Hotel Ko Phi Phi', 'Reggae Bar Ko Phi Phi'],
    pins: ['Ko Phi Phi', 'Tonsai Bay Hotel', 'Reggae Bar'],
  },
});
const NOTE_TITLES = ['Gym: Cliffside Resort', 'Gym ideas', 'Gym: Tonsai Bay Hotel'];

const readDay = (s, date) => evaluate(s, `(() => {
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
// The footer's figures, in miles (the default unit): "🚶 0.6 mi · 🚕 21 mi".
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
      await t(`${tag}: the route reaches the lagoon from the hotel and nowhere else`,
        d2 && d2.gm.length === 1 && JSON.stringify(routeStops(d2.gm[0])) === JSON.stringify(['Cliffside Resort Railay Beach', 'Princess Lagoon Hike Railay Beach']),
        JSON.stringify(d2 && d2.gm.map(routeStops)), s);
      if (cache === 'cold') {
        await t(`${tag}: an activity nobody could locate is STILL named, and only it`,
          d2 && /· Unmapped Noodle Bar not located$/.test(d2.tot), d2 && d2.tot, s);
      } else {
        // a centroid stand-in is a point, so it is located but measures nothing
        await t(`${tag}: the unresolved activity sits on its city centroid and draws no leg`,
          d2 && !/not located/.test(d2.tot) && !d2.chips.includes('Unmapped Noodle Bar'), `${d2 && d2.tot} ${JSON.stringify(d2 && d2.chips)}`, s);
      }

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
      await waitForExpr(s, `!!document.querySelector('#assistPasteBox')`, { timeout: 6000 });
      await setValue(s, '#assistPasteBox', reply);
      await clickSel(s, '#assistPasteReview', { settle: 400 });
      await waitForExpr(s, `document.querySelectorAll('#assistMessages .assist-proposal').length === 2`, { timeout: 8000 });
      await waitForExpr(s, `[...document.querySelectorAll('#assistMessages .ap-dist')].some(e => e.textContent.trim())`, { timeout: 8000 }).catch(() => false);
      const cards = await evaluate(s, `[...document.querySelectorAll('#assistMessages .assist-proposal')].map(c => {
        const d = c.querySelector('.ap-dist') || {};
        return { type: c.dataset.type, text: (d.textContent || '').trim(), title: d.title || '', stop: !!(d.dataset && d.dataset.distLabel) };
      })`);
      const note = cards.find(c => c.type === 'note') || {};
      const act = cards.find(c => c.type === 'activity') || {};
      await t(`${L}: the suggested note carries no distance and is not a stop`,
        cards.length === 2 && note.text === '' && note.stop === false, JSON.stringify(note), s);
      const want = km(CAFE, VIEW) / MI;
      const shown = Number((act.text.match(/~([\d.]+) mi\b/) || [])[1]);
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

  return R;
}
