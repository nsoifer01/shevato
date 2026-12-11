// Pure matching logic for tp-places. No I/O, so node:test can pin every
// decision that keeps a rating off the wrong restaurant.
//
// The assistant attaches a `mapsQuery` to every venue it proposes, and those
// strings are written for a human opening Google Maps, not for an exact-match
// API. They come in two flavours:
//   "Ichiran Ramen Shibuya Tokyo"          -> a real, findable venue
//   "Convenience Store (Konbini) Breakfast" -> a category, not a place
// Text Search will happily return SOME place for the second one. Showing
// "4.1 (2,318)" next to a generic breakfast suggestion is worse than showing
// nothing, because the traveller reads it as a fact about a specific shop, so
// both a pre-filter (cheap, saves a billed call) and a post-filter (correct)
// exist here.

// Words that describe a KIND of place or a meal slot rather than a specific
// venue. A query made only of these can never identify one business, so it is
// rejected before any upstream call is made.
const GENERIC_TOKENS = new Set([
  'a', 'an', 'and', 'at', 'by', 'for', 'in', 'near', 'nearby', 'of', 'on', 'or', 'the', 'to', 'with',
  'breakfast', 'brunch', 'lunch', 'dinner', 'supper', 'snack', 'snacks', 'drinks', 'drink',
  'coffee', 'tea', 'dessert', 'desserts', 'street', 'food', 'meal', 'takeaway', 'takeout',
  'restaurant', 'restaurants', 'cafe', 'cafes', 'coffeeshop', 'bar', 'bars', 'pub', 'pubs',
  'izakaya', 'bistro', 'diner', 'eatery', 'shop', 'shops', 'store', 'stores', 'market',
  'convenience', 'konbini', 'supermarket', 'bakery', 'stall', 'stand', 'kiosk', 'chain',
  'local', 'best', 'top', 'good', 'cheap', 'popular', 'traditional', 'authentic', 'famous',
  'area', 'district', 'neighborhood', 'neighbourhood', 'station', 'hotel', 'place', 'places',
  'spot', 'spots', 'venue', 'option', 'options', 'any', 'some', 'your', 'my',
  // Cuisines and dishes. A venue is often named after what it serves ("Ramen
  // Nagi", "Sushi Zanmai"), but the dish word alone never identifies it, and
  // "local ramen restaurant" must not buy a lookup.
  'ramen', 'sushi', 'sashimi', 'yakitori', 'udon', 'soba', 'tempura', 'curry', 'noodle',
  'noodles', 'dumplings', 'pizza', 'pasta', 'burger', 'burgers', 'sandwich', 'sandwiches',
  'bbq', 'barbecue', 'seafood', 'steak', 'steakhouse', 'tapas', 'kebab', 'falafel',
  'pastry', 'pastries', 'gelato', 'wine', 'beer', 'cocktail', 'cocktails', 'sake',
  'vegan', 'vegetarian', 'halal', 'kosher', 'gluten', 'free',
]);

// Normalize for comparison: strip diacritics and punctuation, collapse space.
// Punctuation goes because the assistant writes "Ichiran (Shibuya branch)" and
// Google returns "Ichiran Shibuya".
export function normalizeQuery(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function tokens(s) {
  const n = normalizeQuery(s);
  return n ? n.split(' ') : [];
}

// Tokens that could actually name a business. Single characters are dropped:
// they carry no identifying signal in latin text, and CJK strings survive as a
// whole run anyway (see the substring check in matchConfidence).
function distinctiveTokens(s) {
  return tokens(s).filter(t => t.length > 1 && !GENERIC_TOKENS.has(t) && !/^\d+$/.test(t));
}

// True when the query names no specific business, only a category and/or a meal
// slot. Callers must skip the upstream lookup entirely for these: it costs
// money and can only produce a wrong answer.
export function isGenericQuery(s) {
  return distinctiveTokens(s).length === 0;
}

// The words an AREA contributes to a query, which are search hints rather than
// part of the venue's name. "Kata Beach" in a mapsQuery says WHERE to look; it
// does not claim the business is called that.
//
// `area.names` are the rest of the area's own place hierarchy as the client's
// geocoder states it ("Ao Nang" -> "Mueang Krabi District", "Krabi Province").
// A query names its area at any level ("Growth Club Ao Nang Krabi" on a row
// filed under Ao Nang), and Google cannot always confirm the level it used:
// for this place the API returns the district and province in Thai script
// even with languageCode=en (measured 2026-12-06), so "Krabi" was read as a
// second business name.
function areaWords(area) {
  const out = new Set();
  if (!area || typeof area !== 'object') return out;
  const names = Array.isArray(area.names) ? area.names : [];
  for (const v of [area.city, area.country, ...names]) {
    for (const w of tokens(v)) out.add(w);
  }
  return out;
}

// SPELLING VARIANTS OF ONE NAME (owner report, 2026-12-06). Google names a
// gym "Gold's Gym Hamamatsu-cho, Tokyo" and the itinerary row says
// "Hamamatsucho": the same word split by a hyphen, which tokenizing turns into
// two words that match nothing. Up to three adjacent tokens of `list` whose
// concatenation is a token of `other` are merged into that token, so both
// sides compare the same word. Only a span that spells an EXISTING token of
// the other side is merged; nothing is guessed.
function alignCompounds(list, other) {
  const set = other instanceof Set ? other : new Set(other);
  const out = [];
  for (let i = 0; i < list.length; i++) {
    let merged = false;
    for (let n = 3; n >= 2 && !merged; n--) {
      if (i + n > list.length) continue;
      const joined = list.slice(i, i + n).join('');
      if (set.has(joined)) { out.push(joined); i += n - 1; merged = true; }
    }
    if (!merged) out.push(list[i]);
  }
  return out;
}
const isDistinctive = t => t.length > 1 && !GENERIC_TOKENS.has(t) && !/^\d+$/.test(t);

// True when each name carries an identifying word the other lacks. See the
// note in matchConfidence: this is the chain-sibling signal.
//
// `address` is the candidate's own address text (addressTextOf). A QUERY word
// that the candidate's address contains is a locality the query used as a
// search hint ("Growth Club Ao Nang Krabi" -> an address in "Ao Nang"), not a
// name competing with the place's own. Only the query side is stripped: the
// place's name words always count, so "Starbucks - Patong" still contradicts a
// query for "Starbucks Kata" (Kata is not in the Patong branch's address).
export function hasCompetingDiscriminator(query, placeName, area, address) {
  const skip = areaWords(area);
  const addrRaw = tokens(address);
  const placeRaw = tokens(placeName);
  // Each side is aligned against the other (and the query also against the
  // address), so "hamamatsucho" and "hamamatsu cho" are one word here.
  const qAligned = alignCompounds(tokens(query), [...placeRaw, ...addrRaw]);
  const inAddress = new Set(alignCompounds(addrRaw, qAligned));
  const qTok = qAligned.filter(isDistinctive).filter(t => !skip.has(t) && !inAddress.has(t));
  const pTok = alignCompounds(placeRaw, qAligned).filter(isDistinctive).filter(t => !skip.has(t));
  if (!qTok.length || !pTok.length) return false;
  const qSet = new Set(qTok), pSet = new Set(pTok);
  const placeAdds = pTok.some(t => !qSet.has(t));
  const queryAdds = qTok.some(t => !pSet.has(t));
  return placeAdds && queryAdds;
}

// How much of the place Google returned is actually accounted for by the query.
// Scored over the PLACE's distinctive tokens, not the query's: the query is
// usually longer (it carries city, cuisine and neighbourhood as search hints),
// so scoring over the query would punish a perfect match. A returned place
// whose own name is mostly absent from the query is a different business.
export function matchConfidence(query, placeName, area, address) {
  const q = normalizeQuery(query);
  const p = normalizeQuery(placeName);
  if (!q || !p) return { score: 0, confident: false };

  // Whole-name containment covers scripts we cannot tokenize on whitespace
  // (Japanese, Chinese, Korean) and exact hits like "teamLab Planets TOKYO".
  if (q.includes(p) || p.includes(q)) return { score: 1, confident: true };
  // The same test with the spaces taken out, for a name whose only difference
  // is where a word breaks ("hamamatsucho" / "hamamatsu-cho").
  const qs = q.replace(/ /g, ''), ps = p.replace(/ /g, '');
  if (qs.includes(ps) || ps.includes(qs)) return { score: 1, confident: true };

  const qRaw = tokens(query);
  const pTokens = alignCompounds(tokens(placeName), qRaw).filter(isDistinctive);
  if (!pTokens.length) return { score: 0, confident: false };
  const qSet = new Set(alignCompounds(qRaw, tokens(placeName)));

  // COMPETING DISCRIMINATORS (owner report, 2026-09-05, found while verifying
  // the fix above against production).
  //
  //   asked for  "Coral Lagoon Hotel -SEASIDE- Kata Beach"
  //   got back   "Coral Lagoon Hotel -SUN- Kata Beach"
  //
  // A different hotel of the same chain, 350 m up the same beach. It scored
  // 0.80 and walked through, because four of the place's five distinctive
  // words ("coral", "lagoon", "kata", "beach") really are in the query. Chains
  // name their properties exactly like this - one word apart, and that word is
  // the whole identity: -SUN- / -SEASIDE- / -REEF- / -PALM-.
  //
  // The signal is MUTUAL disagreement. When the place carries a distinctive
  // word the query never asked for AND the query carries one the place does
  // not have, the two names are not a longer and a shorter form of one
  // business - they are two businesses whose discriminators contradict. One
  // sided extras stay fine, and that is what keeps the ordinary cases working:
  // "Nabezo Shinjuku" -> "Nabezo Shinjuku Sanchome" (only the place adds a
  // word) and "Ichiran (Shibuya branch)" -> "Ichiran Shibuya" (only the query
  // does) both still pass.
  //
  // The query's own AREA words are excluded before this is judged, because a
  // mapsQuery legitimately carries the city as a search hint rather than as a
  // discriminator - that is what stops "Royce' Chocolate Tokyo Station" being
  // read as contradicting "ROYCE' Chocolate World" over the word "Tokyo". That
  // one is a WRONG BRANCH, and the geographic gate is what answers it.
  if (hasCompetingDiscriminator(query, placeName, area, address)) {
    return { score: 0, confident: false, reason: 'competing_discriminator' };
  }

  // A DESCRIPTOR TAIL (owner report, 2026-12-05). Businesses put what they do
  // after a spaced separator in their Google name: "growth club - ice bath &
  // sauna". The query names the business, not its tagline ("Growth Club Ao
  // Nang Krabi"), so scored over the whole name it reached 2/5 and was refused
  // although Google's own top hit was the right place. The part before the
  // first spaced separator is the name; when the query accounts for ALL of its
  // distinctive words, that is a match. The competing-discriminator check above
  // has already run on the whole name, so a query naming a different branch or
  // business ("Starbucks Kata" -> "Starbucks - Patong") is still refused.
  const head = String(placeName || '').split(/\s+[-–—|·]\s+|:\s+/)[0];
  if (head !== String(placeName || '')) {
    const hTokens = alignCompounds(tokens(head), qRaw).filter(isDistinctive);
    if (hTokens.length && hTokens.every(t => qSet.has(t))) return { score: 1, confident: true };
  }

  const hits = pTokens.filter(t => qSet.has(t)).length;
  const score = hits / pTokens.length;
  // Strictly MORE than half the name, which is what separates the two cases
  // that matter: "dinner in Shibuya" -> "Gonpachi Shibuya" scores exactly 0.5
  // on the district alone and must be rejected, while "Nabezo Shinjuku" ->
  // "Nabezo Shinjuku Sanchome" scores 0.67 on the real name and must pass.
  return { score: Math.round(score * 100) / 100, confident: score > 0.5 };
}

// ---------- entity-type verification ----------
// THE FAILURE THIS SECTION EXISTS FOR (owner report, 2026-09-05).
//
//   asked for  "Maya Bay Ko Phi Phi"   - a beach, boat access, 7 km offshore
//   got back   "Maya Bay Tours"        - a tour desk, 100 m from the hotel
//
// matchConfidence scored it 0.67 and waved it through: two of the place's three
// distinctive words ("maya", "bay") really are in the query, and the extra one
// is one-sided, which the chain-sibling rule deliberately permits. The area
// gate then agreed enthusiastically, because the tour desk is nearer than the
// beach. Every gate said yes and the traveller got a shop instead of a lagoon.
//
// Proximity must never decide identity. What separates these two is not where
// they are, it is WHAT THEY ARE, and the name says so: a business that sells
// access to a landmark advertises itself with the landmark's name plus a word
// naming the trade. Those words are a closed list here, because the cost of a
// false positive is deleting a real venue whose name happens to contain one.

// Words that name the TRADE rather than the thing. A place whose name is the
// query plus one of these is a broker for the thing the query asked about, not
// the thing itself. Kept deliberately small and unambiguous: every entry is a
// word that no beach, temple, museum or restaurant is called on its own.
const BROKER_WORDS = new Set([
  'tour', 'tours', 'tour', 'tourism', 'excursion', 'excursions', 'trip', 'trips',
  'ticket', 'tickets', 'booking', 'bookings', 'reservation', 'reservations',
  'agency', 'agent', 'agents', 'travel', 'traveland', 'operator', 'operators',
  'rental', 'rentals', 'rent', 'hire', 'charter', 'charters',
  'transfer', 'transfers', 'shuttle', 'taxi', 'transport', 'transportation',
  'guide', 'guides', 'guiding', 'office', 'desk', 'counter', 'center', 'centre',
]);

// True when the PLACE advertises a trade the QUERY never asked for. One-sided
// on purpose and only in that direction: asking for "Maya Bay Tours" and
// getting "Maya Bay Tours" is a perfect match, and asking for "Phi Phi Tour
// Center" must still find it. Area words are stripped first for the same
// reason matchConfidence strips them - a city in a mapsQuery is a search hint.
export function addsBrokerWord(query, placeName, area) {
  const skip = areaWords(area);
  const qTok = new Set(distinctiveTokens(query).filter(t => !skip.has(t)));
  const pTok = distinctiveTokens(placeName).filter(t => !skip.has(t));
  if (!pTok.length) return '';
  for (const t of pTok) {
    if (BROKER_WORDS.has(t) && !qTok.has(t)) return t;
  }
  return '';
}

// ---------- coarse entity kinds, from Google's own place types ----------
// The `types` and `primaryType` fields ride the SAME billed Place Details call
// (Essentials and Pro respectively, both below the Enterprise tier the request
// already pays for), so this evidence is free. It is collapsed to a handful of
// coarse kinds because that is all the decision needs: a temple is not a cafe,
// a beach is not a booking office, and no finer distinction is worth the risk
// of refusing a real venue.
const KIND_BY_TYPE = new Map(Object.entries({
  // natural features and open-air landmarks
  beach: 'nature', natural_feature: 'nature', national_park: 'nature',
  hiking_area: 'nature', park: 'nature', state_park: 'nature', garden: 'nature',
  botanical_garden: 'nature', wildlife_park: 'nature', wildlife_refuge: 'nature',
  marina: 'nature', campground: 'nature', rv_park: 'nature',
  // places of worship
  church: 'worship', hindu_temple: 'worship', mosque: 'worship',
  synagogue: 'worship', place_of_worship: 'worship',
  // culture and sights
  museum: 'culture', art_gallery: 'culture', historical_landmark: 'culture',
  historical_place: 'culture', monument: 'culture', cultural_landmark: 'culture',
  observation_deck: 'culture', aquarium: 'culture', zoo: 'culture',
  amusement_park: 'culture', water_park: 'culture',
  // food and drink
  restaurant: 'food', cafe: 'food', coffee_shop: 'food', bar: 'food',
  bakery: 'food', meal_takeaway: 'food', meal_delivery: 'food',
  fast_food_restaurant: 'food', ice_cream_shop: 'food', dessert_shop: 'food',
  pub: 'food', wine_bar: 'food', bar_and_grill: 'food', food_court: 'food',
  // lodging
  hotel: 'lodging', lodging: 'lodging', resort_hotel: 'lodging',
  motel: 'lodging', hostel: 'lodging', guest_house: 'lodging',
  bed_and_breakfast: 'lodging', campground_lodging: 'lodging',
  // brokers: they sell access to the things above
  travel_agency: 'broker', car_rental: 'broker', car_dealer: 'broker',
  real_estate_agency: 'broker', insurance_agency: 'broker',
  taxi_stand: 'broker', tour_agency: 'broker', ticket_agency: 'broker',
}));

// THE FOOD TYPE, kept as Google's own word rather than as a verdict.
//
// `placeKind` above collapses every eatery to 'food', which is the right
// granularity for the question it answers (is this a restaurant or a dive
// shop?) and the wrong one for "is this a breakfast place or a steakhouse?".
// The daypart question needs the specific type, and Google has already
// answered it: `breakfast_restaurant`, `brunch_restaurant`, `bakery`,
// `steak_house`, `wine_bar` and the rest are Places types, not words scraped
// out of a name.
//
// What travels is the TYPE, never a fitness verdict. Two reasons, and the
// second is a bug avoided rather than a preference: a session cache entry is
// keyed by venue and area with the meal slot deliberately left out, so the
// same cafe serves a breakfast slot and a dinner slot from one entry - a
// verdict baked in here would be whichever slot looked it up first. The client
// maps type x meal per slot (TripLogic.mealFitness).
//
// Allowlisted so the payload cannot grow an arbitrary provider string, and
// ordered most-specific-first so a place typed both `breakfast_restaurant` and
// `restaurant` answers with the one that says something.
const FOOD_TYPES = new Set([
  // morning and all-day light
  'breakfast_restaurant', 'brunch_restaurant', 'bakery', 'cafe', 'coffee_shop',
  'bagel_shop', 'donut_shop', 'tea_house', 'juice_shop', 'acai_shop',
  'diner', 'deli', 'sandwich_shop', 'cafeteria',
  // sweet
  'ice_cream_shop', 'dessert_shop', 'dessert_restaurant', 'confectionery',
  'candy_store', 'chocolate_shop',
  // midday and volume
  'fast_food_restaurant', 'food_court', 'buffet_restaurant', 'meal_takeaway',
  // evening
  'fine_dining_restaurant', 'steak_house', 'bar_and_grill',
  'bar', 'pub', 'wine_bar', 'night_club',
  // the broad-menu middle: a real answer, and deliberately one that says
  // nothing about a daypart
  'restaurant',
]);

/**
 * Google's own most specific food type for this place, or '' when it has none
 * this module recognises (the normal case for the long tail, and never to be
 * read as evidence of anything). `primaryType` wins when it is one, because it
 * is Google's answer to "what IS this".
 */
export function foodTypeOf(place) {
  const primary = place && typeof place.primaryType === 'string' ? place.primaryType : '';
  if (FOOD_TYPES.has(primary) && primary !== 'restaurant') return primary;
  const list = place && Array.isArray(place.types) ? place.types : [];
  for (const t of list) {
    if (typeof t === 'string' && FOOD_TYPES.has(t) && t !== 'restaurant') return t;
  }
  // 'restaurant' is the answer of last resort: it is true of almost every
  // eatery and is exactly what "broad menu, no daypart opinion" looks like.
  if (primary === 'restaurant' || list.includes('restaurant')) return 'restaurant';
  return '';
}

/**
 * The coarse kind of a Places result, or '' when its types say nothing this
 * function has an opinion about. `primaryType` wins when it maps, because it is
 * Google's own answer to "what IS this"; otherwise the first mappable entry of
 * `types` is used. An empty answer is the normal case for the long tail and
 * must never be read as a mismatch.
 */
export function placeKind(place) {
  const primary = place && typeof place.primaryType === 'string' ? place.primaryType : '';
  if (primary && KIND_BY_TYPE.has(primary)) return KIND_BY_TYPE.get(primary);
  const list = place && Array.isArray(place.types) ? place.types : [];
  for (const t of list) {
    if (typeof t === 'string' && KIND_BY_TYPE.has(t)) return KIND_BY_TYPE.get(t);
  }
  return '';
}

// Which kinds a query is asking for. THE ONLY SOURCE IS THE ITINERARY'S OWN
// MEAL SLOT, and that restraint is the whole design.
//
// The obvious implementation - read kind words out of the query text ("bay",
// "temple", "park") - was written, measured against real fixtures, and thrown
// away. Those words are not categories, they are parts of names:
//
//   "The Mango Garden"        garden -> nature, so a restaurant is a mismatch
//   "Phi Phi Island Village"  island -> nature, so a hotel is a mismatch
//   "Temple Bar, Dublin"      temple -> worship, so a pub is a mismatch
//   "Long Beach Resort"       beach  -> nature, so lodging is a mismatch
//
// Every one of those is a correct answer this gate would have deleted, and
// deleting a real venue is the exact failure the whole round is about. A meal
// slot is different in kind: it is STRUCTURED metadata the itinerary assigned,
// not a word guessed out of prose, so it cannot be a coincidence of naming.
//
// What covers the rest is the broker rule above plus `broker` as a KIND, which
// need no guess about what the traveller meant: a booking desk is essentially
// never the right answer to a query that did not ask for one, whatever the
// thing being booked happens to be.
export function expectedKinds(query, meal) {
  const out = new Set();
  if (meal) out.add('food');
  return out;
}

// Does the query itself ask for the trade? "Maya Bay Tours" and "Phi Phi Dive
// Center" do; "Maya Bay" does not.
export function queryWantsBroker(query) {
  return distinctiveTokens(query).some(t => BROKER_WORDS.has(t));
}

// Kinds that can never be the same thing as the kind expected.
const INCOMPATIBLE = new Map(Object.entries({
  // `lodging` is deliberately absent from food's row: hotel restaurants and
  // resort breakfast rooms are real answers to a meal slot, and a gate that
  // refused them would delete correct recommendations to fix nothing.
  food: new Set(['nature', 'worship', 'broker']),
}));

/**
 * THE TYPE GATE. Returns '' when the candidate may stand, or the reason it may
 * not. Three checks, and any of them can refuse - but every one of them needs
 * POSITIVE evidence, so an absent `types` field, a query with no trade word
 * and an item with no meal slot all leave this silent. That also means a
 * deploy whose field mask predates `types` behaves exactly as it did before.
 *
 *   1. the place's NAME advertises a trade the query never asked for
 *      ("Maya Bay" -> "Maya Bay Tours"). Needs no provider types at all.
 *   2. Google says the place IS a broker and the query never asked for one
 *      ("Maya Bay" -> a travel agency that calls itself just "Maya Bay").
 *   3. the place's kind contradicts the itinerary's own meal slot (a beach
 *      offered as the 08:00 breakfast).
 */
export function typeMismatch(query, place, area, meal) {
  const broker = addsBrokerWord(query, (place && place.name) || '', area);
  if (broker) return 'broker_name';
  const kind = placeKind(place);
  if (!kind) return '';
  if (kind === 'broker' && !queryWantsBroker(query)) return 'broker_kind';
  const want = expectedKinds(query, meal);
  if (!want.size || want.has(kind)) return '';
  for (const w of want) {
    const bad = INCOMPATIBLE.get(w);
    if (bad && bad.has(kind)) return 'kind_mismatch';
  }
  return '';
}

// ---------- geographic verification ----------
// THE FAILURE THIS SECTION EXISTS FOR. On 2026-08-27 the assistant proposed
// "Royce' Chocolate (Tokyo Station)" for a Tokyo day. Text Search, asked
// globally with pageSize 1, answered with ROYCE' Chocolate World at New Chitose
// Airport in Hokkaido - the chain's flagship, 809 km away. matchConfidence
// scored it 0.67 ("royce" and "chocolate" of "royce chocolate world") and
// waved it through, so the card wore Hokkaido's rating, Hokkaido's cid link and
// Hokkaido's coordinates, and the distance chip printed 809 km from Tsukiji.
//
// The name gate was never wrong about names. It simply has no opinion about
// WHERE, and a chain is precisely the case where the name cannot decide: every
// Royce', every Starbucks, every Takashimaya and every Hilton shares a name
// with dozens of businesses on other continents. So the name gate keeps its
// job (is this the same BUSINESS?) and this one answers the other half (is it
// the same BRANCH, in the area the itinerary is actually about?).
//
// Both gates must pass. A candidate that fails this one is rejected outright
// rather than shown with a caveat: a rating, a distance and an opening-hours
// line about the wrong branch are three confident-looking lies, and the
// traveller has no way to tell.

// How far from the expected point a candidate may sit and still be "in the
// area". Deliberately generous: it has to hold every metropolitan area on
// earth (Tokyo's 23 wards span ~40 km, Greater London ~45 km, Los Angeles
// County ~120 km) plus the ordinary case of a city centroid that is a few tens
// of km off whatever suburb the venue is in. It is a WRONG-CONTINENT gate, not
// a walking-distance gate: 809 km, 4,000 km and 12,000 km are what it is here
// to stop, and every one of those is an order of magnitude past this.
export const AREA_MAX_KM = 150;
// The tighter radius used to BIAS the upstream search (not to judge the
// answer). Biasing is a hint, so it can be tight without excluding anything.
export const AREA_BIAS_KM = 30;

const EARTH_KM = 6371;
const rad = d => (d * Math.PI) / 180;

// Straight-line distance, the same haversine the client draws its chips with.
// Nothing here needs more precision than "is this the same metropolitan area".
export function areaDistanceKm(a, b) {
  if (!isPoint(a) || !isPoint(b)) return null;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const s = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(s)));
}

function isPoint(p) {
  return !!p && Number.isFinite(p.lat) && Number.isFinite(p.lon)
    && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
}

// The area a query is expected to resolve inside, normalized from whatever the
// client could supply. Every field is optional and the object is only as strong
// as its strongest field, which is the point: a trip that has geocoded its
// city gets a coordinate check, one that has not still gets the address check,
// and a query with no context at all is reported as unchecked rather than
// quietly treated as verified.
export function normalizeArea(raw) {
  const a = raw && typeof raw === 'object' ? raw : {};
  const str = (v, n) => (typeof v === 'string' ? v.slice(0, n).trim() : '');
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const lat = num(a.lat), lon = num(a.lon);
  const point = isPoint({ lat, lon }) ? { lat, lon } : null;
  const radiusKm = Number.isFinite(a.radiusKm) && a.radiusKm > 0
    ? Math.min(AREA_MAX_KM * 4, a.radiusKm) : AREA_MAX_KM;
  const city = str(a.city, 80);
  const country = str(a.country, 80);
  if (!point && !city && !country) return null;
  const out = { city, country, point, radiusKm };
  // The area's own hierarchy, as search hints only (see areaWords). Bounded,
  // because the body is attacker-controlled.
  const names = (Array.isArray(a.areaNames) ? a.areaNames : Array.isArray(a.names) ? a.names : [])
    .map(v => str(v, 80)).filter(Boolean).slice(0, 8);
  if (names.length) out.names = names;
  return out;
}

// Does this address text account for the expected city (or, failing that, the
// expected country)? Both sides are folded through normalizeQuery, so
// "Chūō City, Tokyo 104-0045, Japan" and "tokyo" meet on the same ground.
//
// Substring rather than token equality on purpose: administrative naming is
// not consistent enough for anything stricter ("Kyoto" appears as "Kyoto",
// "Kyoto City" and "Kyoto Prefecture"; "New York" is two tokens). The check is
// only ever used to CONFIRM, never on its own to reject a place that a
// coordinate already vouched for.
export function addressMentions(address, term) {
  const hay = normalizeQuery(address);
  const needle = normalizeQuery(term);
  if (!hay || !needle) return false;
  if (hay.includes(needle)) return true;
  // A multi-word expectation counts when its distinctive words are all present
  // ("Chuo City Tokyo" contains the "Tokyo" of "Tokyo Station Tokyo").
  const words = needle.split(' ').filter(w => w.length > 2 && !GENERIC_TOKENS.has(w));
  return words.length > 0 && words.every(w => hay.includes(w));
}

// The address text a Places result offers, in one string: the formatted
// address plus every administrative component's long and short name. Google
// localises formattedAddress but keeps the components, so a Japanese-language
// address still yields "Tokyo" through the components.
export function addressTextOf(place) {
  const parts = [];
  if (place && typeof place.address === 'string') parts.push(place.address);
  const comps = place && Array.isArray(place.addressComponents) ? place.addressComponents : [];
  for (const c of comps) {
    if (!c || typeof c !== 'object') continue;
    if (typeof c.longText === 'string') parts.push(c.longText);
    if (typeof c.shortText === 'string') parts.push(c.shortText);
  }
  return parts.filter(Boolean).join(', ');
}

// THE GATE. Returns the verdict plus the evidence behind it, because the
// evidence is what makes a rejection debuggable in a function log six weeks
// from now ("rejected: 809 km from the expected point" reads; "rejected" does
// not).
//
//   basis 'point'   - a coordinate was compared, the strongest answer
//   basis 'address' - the city/country was looked for in the address
//   basis 'none'    - no usable context was supplied; nothing was checked
//
// `ok` is false ONLY when something was actually checked and disagreed. An
// unchecked candidate comes back ok:true with checked:false, so the caller can
// decide what an unverifiable place is worth without this function pretending
// to have verified it.
export function verifyArea(place, area) {
  if (!area) return { ok: true, checked: false, basis: 'none', reason: 'no_area' };
  const at = isPoint(place) ? { lat: place.lat, lon: place.lon } : null;

  if (area.point && at) {
    const km = areaDistanceKm(area.point, at);
    const ok = km != null && km <= area.radiusKm;
    return {
      ok, checked: true, basis: 'point', km: km == null ? null : Math.round(km),
      reason: ok ? 'in_area' : 'outside_radius',
    };
  }

  const text = addressTextOf(place);
  if (text && (area.city || area.country)) {
    if (area.city && addressMentions(text, area.city)) {
      return { ok: true, checked: true, basis: 'address', reason: 'city_match' };
    }
    if (area.country && addressMentions(text, area.country)) {
      // WHY THIS IS NOT A REJECTION (fixed 2026-09-05, reported by the owner).
      // It used to be, and that is what made the assistant unusable across most
      // of the world's resort and island destinations.
      //
      // The expected city is a name a HUMAN wrote on an itinerary - "Railay
      // Beach", "Kata Beach", "Ao Nang", "Phi Phi". Google addresses that place
      // by its ADMINISTRATIVE chain - "Ao Nang, Mueang Krabi District, Krabi",
      // "Karon, Mueang Phuket District, Phuket". The two agree only when the
      // traveller happens to have typed the name of an administrative unit, so
      // for a beach, a resort strip, an island or any sub-locality they never
      // agree, and every real venue in the area was refused as `wrong_area`
      // with a name score of 1.00.
      //
      // A locality name that does not appear in an address is not EVIDENCE of
      // anything. It is the absence of evidence, and the module's own contract
      // (see addressMentions) says this check may only ever CONFIRM. So the
      // honest verdict is "could not check", which is a real state this
      // function already has: the caller gets an unverified resolution, which
      // carries no coordinate, draws no distance chip and links as "Verify on
      // Google Maps" rather than "Open". A wrong BRANCH is caught by the point
      // basis above, which is the branch that runs whenever a chip could
      // actually be drawn - and by the second look the caller now takes.
      return area.city
        ? { ok: true, checked: false, basis: 'address', reason: 'city_unconfirmed' }
        : { ok: true, checked: true, basis: 'address', reason: 'country_match' };
    }
    // A country that was expected and is genuinely absent from the address IS
    // evidence, and it is the wrong-continent case this gate exists for.
    if (area.country) {
      return { ok: false, checked: true, basis: 'address', reason: 'country_mismatch' };
    }
    // Only a city was expected and the address does not name it. Nothing
    // corroborates and nothing contradicts; see the note above.
    return { ok: true, checked: false, basis: 'address', reason: 'city_unconfirmed' };
  }

  // Context existed but the place carried nothing to compare it against
  // (no coordinates, no address). Unverifiable, not wrong.
  return { ok: true, checked: false, basis: 'none', reason: 'no_evidence' };
}

// One number for "how sure are we that this Maps entity is the place the
// recommendation meant". The name score is the base; the area verdict scales
// it.
//
// UNCHECKED_MAX is the ceiling on a candidate nothing could verify, and it sits
// deliberately below any score a CHECKED candidate can reach (the weakest
// passing name score is just over 0.5, scaled by 0.8 at worst, so a checked
// result lands at 0.4+ - and every checked result also carries verified:true,
// which is the field callers actually gate on). The cap is what stops a
// confident-looking 1.0 being attached to a resolution nobody could confirm.
export const UNCHECKED_MAX_CONFIDENCE = 0.5;
export function resolutionConfidence(nameScore, area) {
  const base = Math.max(0, Math.min(1, Number(nameScore) || 0));
  if (!area || !area.checked) return Math.round(Math.min(base, UNCHECKED_MAX_CONFIDENCE) * 100) / 100;
  if (!area.ok) return 0;
  // A point check is worth more than an address mention, and an address
  // mention of the country alone is worth less than one of the city.
  const weight = area.basis === 'point' ? 1 : (area.reason === 'city_match' ? 0.95 : 0.8);
  return Math.round(base * weight * 100) / 100;
}
