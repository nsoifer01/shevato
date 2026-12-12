# Trip Planner - engineering findings

Living document. State the best current understanding; rewrite rather than
append. Read together with `README.md` (what the app is) - this file is the
why, the traps, and the invariants.

## Places are located from OpenStreetMap, not by "Check rating" (2026-12-09)

**Report.** Days read "<first place> and 5 more not located ·
Distances need located stops" and changed only after "Check rating" was
pressed on each row, while each row's Google Maps link and Directions worked.

**Root cause (confirmed in the code, not assumed).** A row's distance needs
coordinates; its Maps link and Directions do not, because they hand Google
the TEXT (`mapsQuery`, else title and city) and Google searches it. The only
per-venue coordinates the app kept came from the billed rating lookup:
`persistResolvedPlaces` writes the resolved Google place (with its point)
onto the item as `place`, so pressing Check rating is exactly what made a row
"located". Two other sources existed and neither worked: the Photon top-up
(`wantVenue`) refused every connection that day (photon.komoot.io,
ECONNREFUSED from two networks; its README offers the public instance for
"very occasional searches" with no availability guarantee), and the venue
cache is per device and expires with Google's 29-day limit. Titles were not
the problem: real items carry an explicit Maps query, often a full street
address. PR #723 EXPOSED it rather than caused it: it started naming
city-centre stand-ins as "not located" (before, they were drawn at the
centre and skipped without a word), so every unrated row became visible.

**Photon outage handling (2026-12-10).** Chrome reported repeated `ERR_CONNECTION_TIMED_OUT` failures about ten seconds after loading Days. The automatic distance queue waited 1.5 seconds, allowed two requests at once, and advanced to the next queued request after each failure; a failed request was not a session miss, so another repaint could queue it again. The public server's actual availability was not established by the console. The automatic queue now pauses after the first transport, timeout, HTTP or invalid-response failure; it drops pending jobs without marking them as not found, keeps successful in-flight results, and retries one probe on later demand after a 60-second cooldown (doubling after failed probes, capped at five minutes). A valid search with no acceptable point is still a session miss; a successful probe reopens the queue. There is no periodic retry, change to cached/picked coordinates, paid fallback, or change to the manual Photon pickers. The browser may still log the first failed requests; application catches cannot suppress Chrome's own network errors.

**Decision: Nominatim by name and city, started by the traveller, answers
stored on the item (2026-12-09, revised 2026-12-10).** The app already used
Nominatim for cities. Searching by name and city can identify a venue,
but an English name may miss one mapped only under its Japanese name.
`osmQueriesFor` sends the
head of the Maps query with the city, then alone, then the title's first
named place only when the query is a bare name (an address already says
which place it is, and a one-word title like "Ramen" would find any ramen
shop), and last the building a venue is inside when the query's second part
names one ("Name, Grand Store, Tokyo"; a segment that is a street is not a
building). Each request carries `countrycodes` (the city's country) and
`namedetails=1` (the local-script, English and alternative names, which is
what lets "Kinkakuji" match a temple mapped as 鹿苑寺). Answers are ODbL data
that may be kept with attribution, so they are stored on the item as `geo`
and sync with the trip: a point (`status: 'ok'`), up to three candidates
(`ambiguous`), or `notfound`; a typed point is `src: 'manual'`, and "Not a
place" is `{ src: 'manual', status: 'none' }`. `geo` is separate from
`place` on purpose: Google's record keeps its own 29-day rule, and nothing
automatic writes or overwrites it. The key is `query@city`, so editing the
Maps query or the city makes it a new question.

**Japanese addresses.** A previous measurement on 2026-12-11 (not repeated
for this change) examined 21 unresolved Japanese stops with romanized street
addresses. The app's name search resolved 15. Of the six remaining, an
address-only search returned a point of interest at the exact house number
for three. Two were the intended venue and one was a different business in
the same building. Two searches returned only the district and one returned
nothing. Nominatim can sometimes locate a Japanese address, but even a house
number match cannot reliably identify a venue. We intentionally omitted an
address fallback for that reason. Use **Save point** for a verified location.

**Day scope.** The day card's **Fix locations** used the date only to scroll
the whole-trip list. Pressing lookup could silently start several minutes of
work for unrelated days. The list, count and job now use the place keys whose
dates include that day. A shared key still saves to all matching rows. The
job keeps its original scope when the dialog changes. **Place locations**
in the trip menu still covers the whole trip.

**Why it no longer runs by itself (review, 2026-12-10).** The first version
searched every unlocated place after each render. The policy accepts use
"directly triggered by the end-user", says "periodic requests from apps are
considered bulk geocoding and as such are strongly discouraged", and
measures the limit "per website/application" summed over all users. A pass
on render is neither a user's search nor obviously periodic, so it was the
ambiguous case; a button the traveller presses is the clear one. Misses also
moved from a device-local list to the item, so another device does not
repeat them (the old `trip-planner:osm-miss:v1` key is removed on boot).

**What counts as the place (`classifyOsmRows`).** A distance is never the
proof. A row must be the NAMED place (some name it is known by matches the
search word for word in either direction, or in compact form) and must not be
a city, district, boundary, road or river. Then: a different country
(`address.country_code`) is refused; a postcode differing from the Maps
query's is refused; farther than `PLACE_AREA_MAX_KM` (150 km) from a position
the app trusts is refused unless the postcode matched; a stay must be
lodging. A row is accepted on its own only with ADDRESS evidence: the
postcode matches, a district word of the Maps query's address names the row's
area, the search's own branch words are in its address, or the address names
the city AND the name is exactly the one searched. The city alone does not
vouch for a partial name: on the 40-day run (2026-12-10) a chain's other
hotel, 30 km from the branch the search named, and a residential estate
across the city whose name merely contained the host building's were both
accepted that way; both are now offered to choose. A district word counts only
when it is not part of the row's own name or of the searched name (the estate
"matched" its own name), and never when it is one many unrelated places share
(`OSM_ADDR_NOISE`: Thai khlong, nuea, ban, moo; Japanese kita, minami;
compass words), which is how one "Khlong ..." subdistrict vouched for
another. An
exact name with none of these
(Disneyland Paris is addressed to Chessy; a hotel of the same name sits in
Nara, 35 km from Kyoto) is a candidate to CONFIRM, never accepted on
distance: the first version accepted any exact name within 40 km, which is
how a namesake in the next town could pass. Rows within 300 m are one place.
Among supported candidates the best wins (postcode, then a branch word of the
search found in the address, then a district, the city, the exact name);
tied candidates (two branches of one chain with nothing to tell them apart)
are `ambiguous`, and the traveller chooses.

**Rejected.** Google Place Details with a location-only field mask: an
Essentials SKU, free only up to a monthly cap and billed past it, and the
owner forbids any new paid usage or silently spending a paid quota; a
trip-wide Google lookup was also refused explicitly on 2026-12-10. Text
Search IDs Only is free but returns no coordinates. Photon as the main
source: down, and not offered for this volume. Scraping anything: never.
Copying a point out of Google Maps by hand: Google's terms do not let the
app keep Google's coordinates beyond 29 days, so a Google Maps link is
refused in the typed-point field (`parseManualPoint`).

**Other free sources, evaluated for venue coordinates (2026-12-10).**
- Overture Maps Places (docs.overturemaps.org/guides/places, read
  2026-12-10): CDLA Permissive 2.0 and Apache 2.0 "depending on the source",
  no OSM data; "tens of millions" of places (about 88 million in the November
  2026 release); distributed only as monthly bulk files on S3 and Azure read
  with tools like DuckDB, with no hosted search API; the page itself warns of
  duplicates, "a high junk rate, and low property completeness". Using it
  means downloading and indexing a release on our side, which this static
  site has no place for. Not used.
- OSM extracts (Geofabrik, read 2026-12-10): ODbL 1.0, the same data
  Nominatim searches, no rate limit, but japan-latest.osm.pbf is 2.4 GB and
  thailand-latest.osm.pbf 316 MB, and searching them needs a geocoder of our
  own (a Nominatim or Photon install). Not used for a one-person app.
- Wikidata: coordinates for landmarks and larger temples and museums, rarely
  for restaurants or small hotels, so it would mostly duplicate what OSM
  finds by name. Its query service limits each client to 60 seconds of
  processing a minute and 5 parallel queries, and its v1 service is announced
  to degrade from February 2027 (mediawiki.org, Wikidata Query Service user
  manual, read through a summary of the page, not verbatim). Not used.
- Official venue sites: no common format, and reading them means scraping.
  Never.
- The traveller's own coordinates: supported (Place locations, typed or an
  openstreetmap.org link), stored on the item, never replaced automatically.

**Nominatim's usage policy, classified (zero-cost rule; policy at
operations.osmfoundation.org/policies/nominatim/, read 2026-12-10).**
- Explicit, quoted: "an absolute maximum of 1 request per second"; "Provide
  a valid HTTP Referer or User-Agent identifying the application";
  attribution "as suitable for your medium"; data under the ODbL "which
  requires to share alike"; "the usage limits above apply per
  website/application" and "the sum of traffic by all your users should not
  exceed the limits"; "Apps must make sure that they can switch the service
  at our request at any time (in particular, switching should be possible
  without requiring a software update)"; "periodic requests from apps are
  considered bulk geocoding and as such are strongly discouraged"; bulk:
  "Smaller one-time bulk tasks may be permissible" with "a single thread",
  "1 machine only", "Results must be cached on your side", and "Scripts
  running longer than a day and scripts that are run at regular intervals
  are restricted to 4 requests per minute"; "Clients sending repeatedly the
  same query may be classified as faulty and blocked"; auto-complete "must
  not" be implemented client side; "Please do not submit personal data or
  other confidential material".
- Not in the policy: HTTP 429 or `Retry-After`. Honouring them is ordinary
  HTTP practice, not a policy term.
- How we comply: one queue, one request in flight, at least 1.1 s apart
  (`pumpGeo`; the provider file cannot lower it); the browser sends the page's
  origin as Referer (`Referrer-Policy: strict-origin-when-cross-origin` in
  netlify.toml, so `https://shevato.com/`), which identifies the site; the
  app does not set a User-Agent;
  the OpenStreetMap / ODbL credit is in the page footer and the Place
  locations dialog; venue lookups only when the traveller starts one; every
  answer, misses included, stored on the item, so the same query is not sent
  twice by any device; a lease on the trip (`trip.geoJob`, three minutes,
  renewed with each save) stops a second device starting a job; the job is
  one-off and minutes long, so the 4-per-minute clause (for scripts running
  over a day or at regular intervals) does not apply; `data/geo-provider.json`
  is read with no-store when a job starts and can turn lookups off
  (`enabled: false`) or point them elsewhere with a deploy of that file and
  no app update; only names, the city and a country code are sent.
- Our conservative interpretation: at most 400 requests per job; a failed
  request or a 429/503 stops the job and holds the queue for a minute, or for
  `Retry-After` when the browser can read it. It usually cannot: Nominatim
  sends `Access-Control-Allow-Origin: *` but no
  `Access-Control-Expose-Headers` (checked 2026-12-10), so a script never sees
  `Retry-After` and the minute floor applies.
- Ambiguous: whether a lease in a synced document fully prevents two devices
  overlapping. Sync is eventual, so two devices pressing the button within
  the same few seconds could both start; the cost would be one duplicated
  job, still single-threaded per device.

**The strip says which case a missing stop is**, and a day with one gets
**📍 Fix locations**: `Locating N places...` while a job runs, `X not found on
the map`, `X: check the map match` (candidates to choose from), `X not
located (map search unavailable)`, `X: saved location expired`, plain `X not
located` (not looked up). Optional, alternative, untimed, flight, transfer and
hotel rules are untouched: the job reads the same `isRouteStop` /
`isTravelLeg` / `isPlaceType` predicates the route uses, and "Not a place"
leaves `isRouteStop`.

**Distances across a gap (2026-12-10).** An unlocated stop used to be
skipped and the stops either side measured to each other: a leg nobody
travels, summed into the total. Now nothing is measured across it (the next
located stop starts a new stretch), the total reads `partial` while any stop
is missing, and a city centre standing in for a venue is never an end of a
leg, between cities included. The day's own start at its city's centre (no
located stay) is unchanged: it is labelled with the city, a decision of
2026-09-05 kept on purpose.

**What it does not solve.** A venue OpenStreetMap does not have, or has only
under a name the search cannot reach, stays "not found on the map"; small
restaurants are the usual case, and the typed point is the answer.

**Automatic lookups.** On render, `wantVenue` and `queueVenueLookups` still
top up missing points through Photon in the device-local venue cache.
PR #731 removed the automatic Google stay lookup on load. At 29 days from
lookup, `normalizePlaceRecord` drops the Google coordinates and retains the
place ID as stale. Loading the trip no longer refreshes those coordinates
through a billed stay lookup.

**Test traps.** The browser suites refuse Nominatim by default and nothing
is searched until a test presses the lookup button, so a cold cache reads
plain "not located". The node harness (`app-harness.mjs`) takes
`online: true` plus a stub `fetch`, and `clickPlaces` in
`tests/osm-locate-app.test.mjs` drives the dialog's delegated handler. A
harness test must not leave a queue held after a 429 with more jobs queued:
`runTimers` runs a re-armed timer at once, so a hold would loop.

## Sunrise and sunset are calculated, not fetched (2026-12-09)

`sunTimes` (trip-logic) implements NOAA's General Solar Position equations
(after Meeus): no request, offline, any date, a flat horizon with standard
refraction (zenith 90.833 degrees). Against the U.S. Naval Observatory's
published times for eleven cases (Kyoto 2027-01-14: 07:05 / 17:07 JST; Tokyo,
Bangkok, Quito, London in BST, Sydney in AEDT, New York either side of a DST
change, Reykjavik's 00:04 sunset, Tromsø's polar night and midnight sun) the
largest difference was one minute; the tests allow two.

- **The day is the solar day around the date's LOCAL noon**, so a sunset after
  midnight belongs to that evening and is marked `+1` instead of being
  swapped for the previous evening's.
- **Time zone.** The times must be the destination's clock, never the
  browser's. FIRST from the city's country (`countryZone`): the IANA tz
  database's zone.tab lists one zone for 216 of its 247 country codes
  (release 2026f, generated into trip-logic, checked in the tests against the
  system's own zone.tab), and for those the country IS the answer, offline,
  with no weather request; Japan and Thailand are both single-zone. A country
  with several zones is absent from the table on purpose (no nearest-city
  guess near a zone border), and uses Open-Meteo's `timezone` field from the
  climate and forecast requests already made (`timezone=auto`), kept per
  city in `trip-planner:tz:v1`. Open-Meteo answers a point at sea with a
  nautical `Etc/GMT+2`, a real offset but not anyone's civil time, so
  `validTimeZone` accepts Area/City zones only. A coordinate-to-zone library
  (tz boundary polygons) was not added: it would ship a boundary dataset for
  a question the country already answers for every single-zone country,
  Japan and Thailand included.
- **SunCalc, evaluated and not used.** mourner/suncalc 2.1.4 (npm, released
  2026-11-10; 2.0.0 in June 2026 after four years at 1.9.0), BSD-2-Clause
  text in its LICENSE though its package.json names no licence, `index.js`
  about 25 KB. It matched USNO to the same minute in every case above, but it
  has no zone or local-day handling and returns invalid dates for polar
  cases, so it needed the same wrapper; the repo takes no runtime
  dependencies, and the equations are about seventy lines.
- **Never guessed.** No point or no usable zone hides the slot; polar days say
  `Sun up all day` / `No sunrise` with no times. The point must be one the app
  TRUSTS (`conf: 'confident'`, the bar matching uses as an anchor): on the
  40-day run two destinations were geocoded, with low confidence, to a
  namesake islet on the opposite coast (about 600 km away) and to a namesake
  peak in another province, so their times were wrong by up to about 15
  minutes (computed for one January day: sunset 20 minutes early at the
  islet, 5 at the peak) while agreeing with SunCalc for the wrong point.
  Picking the city from the location suggestions stores a confident point.
  Hiding alone cost days whose point was in fact right, so an untrusted city
  falls back to a place LOCATED that day in that city (`sunPointFor`: the
  stay covering the date first, then the day's stops; only points
  `canonicalPointFor` trusts), named in the tooltip: the sun at the hotel is
  the answer anyway. Its zone is still the city geocode's country, which an
  OpenStreetMap match shares by construction (`countrycodes`); for a point the
  traveller typed, the only check is that the zone's offset is within 3.5
  hours of the longitude's solar time. A first idea, showing a nearby
  low-confidence city point marked approximate, was dropped: telling "nearby"
  needs a located place that day, and that place is the better point. On the
  40-day run this restored 3 of the 8 hidden days; the rest have no located
  place yet. The climate line still uses the city point (unchanged here).
- **Painted when the point arrives, not when the weather does.** The slot was
  repainted only after a climate or forecast answer, so with an empty geocode
  cache and a failed weather request the sun never appeared although the
  point (and, in a single-zone country, the zone) was known. Fixed by
  painting right after the city is geocoded; `tp-views S4` (cold cache,
  weather refused) failed on the old order.

## A full origin: the trip outranks the caches (2026-12-09)

The owner's report: a 28-update reply (gym logistics, notes up to 4,112
characters) was recognized, "Apply all (28)" said "Could not save (this
device's storage is full), so none of the 28 changes was applied", and the
console showed a Photon request timing out.

**Root cause, measured.** The storage really was full. A read-only copy of the
owner's Chrome profile held 478 shevato.com localStorage keys totalling
5,241,774 characters, against Chromium's limit of about 5 MiB per origin,
which every app on the site shares. Re-running the real file over that exact
state reproduced the refusal: `setItem('trip-planner:v1', ...)` threw
`QuotaExceededError` for a 163,246-character value (150,585 stored). Over an
empty origin the same file applied all 28. Most of the origin was derivable
caches: the FPL Planner's client cache (2.0M: three finished gameweeks' live
data at about 0.5M each, plus fixtures), this app's visa dataset (370K) and a
venue store no build reads any more (`venuegeo:v1`, 27K). The trip itself was
150K. The FPL cache wrote until a write failed and only then trimmed its own
entries (`apps/fpl-planner/js/data/api.js`, `writeCache`), and each finished
gameweek's live data was never read again, so it filled whatever room existed;
freeing room once would have been undone by the next FPL visit. It now has a
budget (FPL FINDINGS, ledger row 59, and the root FINDINGS, "One localStorage
origin, one budget"), so the reclaim below is the fallback, not the routine.

**The fix.** `writeDb` is the one write of the trip (save and undo/redo both
go through it), and it calls `setItemMakingRoom` (trip-logic). On a GENUINE
quota refusal (`isQuotaError`: `QuotaExceededError`,
`NS_ERROR_DOM_QUOTA_REACHED`, codes 22/1014) it gives up derivable caches one
at a time and retries after each, stopping as soon as the write fits:
dead stores first (`venuegeo:v1`, `weather:v1`), then the largest of this
app's caches (visa, forecasts, climate normals, rates) and of the keys under
the FPL Planner's `CACHE_PREFIX`. Nothing else is ever a candidate: no other
app's data, no `shevato:*` sync key, no setting, and neither the geocode nor
the venue store, because both hold places the traveller picked (see "Picked
places are data" below). None of the candidates is in a sync namespace, so giving
one up is never a delete on another device. On the owner's state the dead
`venuegeo:v1` alone made room and all 27 still-pending changes applied (the
28th already matched the trip, so it stays a card reading "changes nothing").

**The other half: the message was a guess.** `save()` caught every exception
and every caller said "storage is full". It now records why (`saveFailure`:
`'quota'` or the exception's name, logged to the console), and every message
reads it (`saveFailureText`): the batch, one card, the agenda and JSON
imports, the banner, the first-failure toast and display preferences. On
the owner's report the claim happened to be true; a serialization error or a
`SecurityError` would have been reported as a full storage too.

**What was verified, and how.**
- *The batch is one write.* `bulkCommit` applies every proposal to a copy of
  the items and calls `save()` once (`commitProposalWrite`); undo history is
  in memory only, so no intermediate write or snapshot reaches storage. One
  card and a batch share `commitProposalWrite`, so they share the write path.
- *A refusal is atomic.* `commitProposalWrite` puts the items array back,
  the cards stay pending, and the stored value is untouched (the browser
  keeps the old value when `setItem` throws).
- *Local and cloud agree.* `sync-system/sync-immediate.js` calls the native
  `setItem` BEFORE forwarding, so a refused write never reaches the sync layer;
  `storage-room.test.mjs` runs that script for real to pin it.
- *Photon is independent.* Venue lookups (`fetchVenuePoint`, 7-second abort)
  run from the Days view's distance chips after a render; nothing on the save
  path awaits them. Block L of `e2e/bulk-proposals.mjs` holds every Photon
  request unanswered while it applies 40 updates.

**Bounded caches of its own.** Two of this app's stores only ever grew:
`venuegeo:v1` and `weather:v1`, renamed away and read by no build, are
removed at boot (`DEAD_CACHE_KEYS`; caches, never the traveller's data), and
the typical-weather store `weather:v2` (one ~70-character entry per place and
month, never expired) keeps its newest 300 by `at` (`newestByAt`). The other
stores were already bounded: automatic geocodes 500, automatic venue points
300, forecasts by age, the visa dataset one copy refreshed monthly. These are
entry caps, not character limits: about 0.49M at today's entry sizes, nearly
all of it the visa dataset.

**Picked places are data, not cache (2026-12-10).** Two stores mix the
traveller's choices with automatic lookups under the same keys every reader
uses. `geo:v3` holds the free geocoder's answers (Nominatim) AND the hotels
and places picked from the Stay and Place lists (`rememberPickedHotel`,
`rememberPickedPlace`, Photon and Open-Meteo points); it holds no Google
coordinate, its only writers are those three. `venuegeo:v2` holds Google's
and Photon's venue points AND venues picked from the activity title list
(`rememberPickedVenue`, stored when the item is saved). Before, a pick was
just another line: a cap could drop it, the venue expiry did, a Google answer
overwrote it, both stores were reclaim candidates, and four more ways lost or
ignored it (below). Now:
- a pick is written with `picked: true`;
- only entries KNOWN to be automatic are trimmed: a geocode entry carrying
  `kind` (every Nominatim answer since 2026-08-23, never a pick;
  `trimGeoCache`, used by every write), a venue entry without the marker
  (`rememberVenue`, `normalizeVenueCache`);
- a picked venue never expires and an automatic answer never replaces it;
- **a lookup already in flight cannot overwrite a pick.** `pumpGeo` re-reads
  the entry when Nominatim answers and keeps a non-automatic one (a refresh
  only adds `admin` where it was missing). Before, a pick made while the
  place's own lookup was out was replaced by it seconds later, and a route
  measured from the prefecture instead of the pick;
- **a write merges with what another tab stored.** Both stores are written by
  `writeGeoStore` / `writeVenueStore`, which read the stored object and merge
  it with this page's per key (`mergeLocationStore`): keys this page changed
  win unless the stored entry ranks higher (pick 2, unknown 1, automatic 0),
  and every other key keeps the stored entry unless this page's ranks higher.
  Before, each write was the whole in-memory object, so a stale tab's next
  write erased the other tab's picks. Last write still wins between two
  picks of the same key, which is the later choice;
- **a pick the browser refuses is said, kept, and retried.** It is written
  with `setItemMakingRoom`; on failure a toast names the place and the cause
  (the site's shared storage being full, or the browser's error name), says
  it is still used on this page, and the pick is held in `unsavedGeoPicks` /
  `unsavedVenuePicks`. Every later write of the store, and every successful
  trip save (`retryUnsavedPicks`), tries again; success says so once. Before,
  a refusal was one console line;
- **a pick outranks the trip's stored place for position.** `placePoint` asks
  for a picked venue (`pickedVenuePoint`) and a picked hotel by name
  (`pickedNamedPoint`) BEFORE `item.place`, each only when plausible for the
  day (`plausiblePlacePoint`, and the doorstep rung's same-spot check). A
  record's `place` is filled by a background lookup checked only against the
  area, so it can be another branch tens of km away; a pick is what the
  traveller chose. Only the position changes: the record's place id still
  builds the links and the travel lookups;
- **expired automatic venue points leave storage and open pages.** Boot
  rewrites the store without them; `venueRec` refuses one that expired while
  the page stayed open and sweeps the store. Before, an expired entry stayed
  in storage until some later write, and `venuePoint` used it at any age;
- **a full origin thins the two stores before giving anything else up.**
  `setItemMakingRoom`, after dead stores and whole caches, rewrites each
  store keeping only non-automatic entries (`keepNotAutomatic`), geo first;
  picks and unmarked entries are never dropped. Neither store is a whole-key
  reclaim candidate.

What could not be settled, and how it is handled: picks are OLDER than `kind`
(the pickers date from 2026-07-26/27), so a geocode entry with neither `kind`
nor `picked` may be an old pick or an old lookup. It is never trimmed or
given up, and since the store holds no Google data, keeping it carries no
licensing term. An unmarked VENUE entry cannot be told from Google's
coordinates, which Service Specific Terms 14.3 lets us keep only 30 days, so
unmarked venue entries keep the 29-day expiry they always had; a venue picked
before this change therefore still lapses on that schedule, and the row falls
back to its normal lookup. A pick is Photon's (OpenStreetMap) point, not
Google's, which is why a marked pick may be kept.

Where a pick survives: a reload in the same browser, yes. Another device,
cloud sync, Export JSON and import, and a share link: no. Picks live only in
the two device stores, which are not synced (the sync keys are `trip-planner:v1`
and the three unit settings) and not part of an item (`CANONICAL_ITEM_FIELDS`
carries `place`, the Google record, not a pick). What does travel everywhere
is `item.place`. The smallest way to carry a pick would be an optional item
field holding the pick's coordinate; that sends an OpenStreetMap point to
Firestore and into exports and shares, which needs a privacy.html change and
an attribution line, so it is the owner's decision and is not built.

Guards: `tests/picked-places.test.mjs` (20 behavioural tests through the
booted app: the held-lookup race, two tabs, refusal for quota and for another
error with retry and reload, precedence shown by the route and the agenda's
warnings, venue expiry with a moving clock, the thinning order; 13 of the 20
fail on the code before round 5, two of them only because the helpers are
new), and `e2e/ui.mjs` blocks H and V assert a real pick is stored marked.

**What the retired World Cup tools left goes at boot too.** `wcf-players`,
`wcf-squads`, `wcf-rounds`, `sp-wc-cache` (0.84M on the owner's device) and,
with the owner's approval, the odds-provider API key `sp-wc-key` were written
by the tools removed on 2026-07-19 and are read, written or synced by nothing
now (`storage-room.test.mjs` searches every source file). They are removed by
exact name (`RETIRED_TOOL_KEYS`), never by prefix: the same tools kept a
saved squad (`wcf-squad`), two settings and kickoff odds with their results
under the same prefixes, and the owner chose to keep those. The removal
lives here because this is the app the full origin hurt and its boot already
drops dead stores; `assets/js/main.js` would reach every page, but it is an
unversioned jQuery-wrapped script with no unit harness.

**Across apps.** `tests/cross-app-storage.test.mjs` runs the real FPL client
and this app on ONE quota-limited storage seeded with the owner's measured
mix: a season of FPL visits between trip edits, the owner's pre-fix state (an
old FPL client's 2M and a full origin) with a 28-update long-notes import,
50 back-and-forth switches, and a genuinely full origin. Against master's code
three of its four fail.

**Trap for tests:** a fake full storage must throw a real
`DOMException(..., 'QuotaExceededError')`. Three older tests threw
`new Error('QuotaExceededError')`, whose `name` is `Error`, which is exactly
the misclassification this round removed; they were corrected.

**Not this app's:** `shevato:sync-conflict:*` copies are user data and never
a candidate; the sync engine bounds them itself (root FINDINGS, "One
localStorage origin, one budget"). The World Cup keys the owner kept are
never touched.

## Planning state is not booking status (2026-12-09)

**Report.** An optional bar, the boat trip not chosen and a beach club that
depends on the weather were ordinary To book stops: on the route, in every
distance, the Google Maps day route and the Full plan total, and clashing with
each other at the same hour. Travellers worked around it in the TITLE
("(optional)", "Option B", "(conditional)"). Separately, every walk-in
activity had to be To book, so once its date passed it raised "is in the past
but still marked To book" (audit TP-10 and TP-39).

**Decision: a separate field, not more statuses.** `status` answers "is it
booked"; `plan` answers "is it going to happen". Absent `plan` is Planned, so
every existing record keeps its meaning with no migration write (a boot over
old data writes nothing; pinned). `plan` is `optional | conditional |
alternative`, `planActive: true` means activated (optional, conditional) or
chosen (alternative), and `planGroup` names an alternative group; blank groups
by day, which is how the alternatives travellers actually wrote sit. One
choice per group is an invariant held at the persistence boundary
(`normalizePlanFields` in `repairTrips`, which every load, sync delivery and
undo snapshot passes, and in every import), and by the two writers that can
choose (the toggle and the form, both with `keepId` so the new choice wins).
The predicate stays per item (`isPlanOn`), which is what let `isRouteStop`
and a dozen filters take it without a list in hand. Read on activities only:
an optional stay or leg would reach the stay-anchor, coverage, connection and
leg-endpoint logic, a much larger change than any real case asked for, and
the real trip's titled cases are all activities. No dependency engine: a
conditional plan's condition is free text in its details.

**"No booking needed" is a field too, for the same reason `meal` is.**
Every deployed copy coerces a status it does not know to To book in
`repairTrips` and writes it back, so a fifth status would be destroyed by one
stale tab and then synced. It is stored as `status: 'to-book'` plus
`noBooking: true`; the UI shows it as a fifth choice (`STATUS_CHOICES`,
`statusKeyOf`, `applyStatusKey`). An older copy reads it as To book, which is
exactly the old behaviour. Measured with the previous production build
(`legacySources`, build 88): it boots on the new fields without a write and
keeps them through a Timeline status change, but its ITEM FORM rebuilds the
item from its own fields and drops `plan`, `planGroup`, `planActive` and
`noBooking` on save (the item goes back to Planned / To book). Only updating
that copy fixes it; nothing on this side can.

**Money.** Paid is paid: Confirmed counts every booked item whatever its plan.
Full plan, the per-traveller shares and Cash needed count `countsTowardPlan`
(not cancelled, and on the plan OR booked), so a booked optional bar is in
both totals and an unbooked one in neither, and two alternatives can never be
summed together. The booked-only blocks (Cost by type, Spend over time,
settle-up, a day's spend) needed no change. No separate "optional extras"
figure was added: summing every alternative of a group is a number nobody
will spend.

**Every surface, and what asks the rule.** Route: `isRouteStop` (Days row
stamps, so chips, totals, "not located", the Google Maps day route and the Day
route map; `mapStops` for the Map view and GPX; the assistant's cards and
origins; the agenda distance check). Warnings: `sameTimeCollisions` and
`arrivalConflicts` skip off-plan items (an inactive alternative never clashes),
`openBookingDeadline` skips them and no-booking items (so does the ICS Book-by
event), `computeIssues` drops the past-date To book line for both, and
`nextUpEvent` skips them. ICS: `STATUS:TENTATIVE` (RFC 5545 3.8.1.11) plus a
summary prefix, because most calendars draw TENTATIVE no differently. CSV: an
appended `plan` column. Copy day / trip: a suffix. Share link, JSON, sync:
the fields ride along like any other (`slimTripForShare`, `sanitizeItem`,
canonical order `... order, meal, plan, planGroup, planActive, status,
noBooking, bookBy ...`). Assistant: sent the fields (privacy.html says so),
never writes them (an added suggestion is planned because adding it is the
traveller's choice; an update copies only its own keys). Agenda import: an
AI may say `plan`/`planGroup`; `planActive` and `noBooking` are dropped with a
note in AI mode, kept in a trusted paste. The copy-and-paste prompt was left
alone: it deliberately asks for ONE agenda with alternatives in prose, and
its text is pinned by the acceptance prompt fixture.

**Not built, on purpose.** No automatic or suggested conversion of titles
like "(optional)" or "Option B": on the owner's trip (counts only) 1 title
says optional, 1 conditional and 3 say Option B on 2 days, and on one of
those days the only other activity is the other "Option B", so which items
form a group is not readable from titles; the form converts each in a few
clicks. No plan filter in the toolbar, and no plan state for stays, legs or
notes (above).

**Evidence.** `tests/plan-states.test.mjs` (26 tests; 25 fail on the
pre-change code, the 26th is the build-88 compatibility guard, which holds
either way) and `tests/canonical-json.test.mjs` with the fields in its fixture
and its order list (3 of 19 fail on the pre-change code). `e2e/plan-states.mjs` (60 checks at
1280 and 390; 45 fail before, the rest are page-error and unchanged-behaviour
guards). The toggle's colour is checked against main.css's `#555`, and the
form's checkbox by `elementFromPoint`: main.css hides native checkboxes, and
the first build of the form drew a "Chosen" label with no box (caught by the
390 screenshot, fixed with the app's own drawn box).

## Bulk approval of assistant proposals (2026-12-09)

The owner's report: a planning agent's reply held 128 `update` actions, each
removing an internal reference from one item's notes. The panel rendered 128
cards, each needing its own "Apply change", and the cards showed the item's
name, date and time, not what the change did to it.

**The design.** One code path for one card and for a batch, so a batch can be
no less careful than the card:
- `proposalVerdict(pid, card, opts)` is everything `acceptProposal` checks
  before writing (the card's trip, re-validation against the CURRENT trip,
  the item unchanged since the card was drawn, a duplicate's "Add anyway", a
  held-back clash, verified-closed hours), returned as a verdict instead of a
  dialog. The single card turns a verdict into its dialog; the batch leaves
  any card that would need one as a card.
- `commitProposalWrite(trip, write)` is the write: the items array is copied,
  an updated item is replaced by an updated COPY (`applyProposalTo`), then ONE
  `save()`. A refused save puts the original array back, so nothing in memory
  claims a change storage does not hold, and the caller says so. Before this
  the single card mutated the live item and marked itself "Updated" even when
  `save()` returned false (storage full): the change existed in memory only,
  the next successful save of anything stored it unannounced, and the card
  had already said it was done. Both paths now refuse in words and leave the
  card pressable.
- The pure rules are in trip-logic: `proposalAttention` (why a proposal needs
  its own card), `proposalBase` (what the card showed as "before"),
  `planProposalBatch` (apply / stale / conflicts / attention, a total
  partition), `itemFieldChanges`, `wordDiff`, `diffExcerpt`.
- The bar is mounted by `renderProposals` and `renderResolvedProposals` when a
  reply holds two or more cards a batch may apply, so the assistant, the
  discovery path and the booking reader all get it. Per-reply state lives in a
  WeakMap keyed by the container, so a cleared thread or a switched trip drops
  it with the DOM.

**What a batch may touch, and why it is this rule.** The app already had a
rule for "what may an AI change without asking": the agenda import's
`isReplaceableAgendaItem` (activities, local legs and notes; To book or Decide
later; no confirmation code). A batch uses exactly that and adds one clause: a
removal also needs no price or payment facts, because a removal takes them
with it (an update cannot reach a price: `validateTripAction` routes a model's
number to the estimate). Flights, stays, transport legs, Booked and Cancelled
items, an update that would turn an item into one of those types, duplicates,
held-back adds, closed-hours refusals and a booking reader card carrying a
confirmation, a price or a booked status all stay individual cards with the
reason printed on them ("Not included in Apply all: its item is booked").
Nothing a single card protects was loosened: an update still never changes a
status, never writes a confirmation and never touches a typed price.

**Stale means "changed since the card showed it", per field.** Each update
card stores `proposalBase` (the target's values for the fields this change
writes) and a removal stores all its editable fields. A press compares that
against the trip at that moment. The card's own button applies the same
check, which is a behaviour change: before it, an item edited in another tab
after the card was drawn was silently overwritten by the card's older idea of
it. An edit to a field the change does not write (the time, when the change is
to the notes) does not make the card stale.

**Conflicts apply neither side.** Two proposals changing or removing the same
item, or adding the same thing (type, title, date, time) twice, are all held
back in that batch with the reason, and the traveller decides on the cards.
Picking a winner (first, last, the removal) would be the app overruling an
ambiguity it cannot resolve. Once one of them is dismissed, the other is a
normal card again.

**One save, one undo, one render.** The batch's undo is one history entry
(`rememberCardRestore` puts every consumed card back on that entry through the
existing `assistUndo` map), reachable from the summary line, the toast and
the toolbar. The summary's Undo is live only while the batch is still the
latest save (the guard every Undo toast has). Measured on the real trip (178
items, 128 description-only updates): cards and bar render in about 0.3 s and
the batch applies in about 0.1 s; the synthetic 320-card reply at 390 px is
pinned to under 5 s each in the e2e suite.

**Repeated presses.** The press runs a tick after "Applying N changes..."
paints, with every bar control disabled from the press until it finishes; the
confirm's Yes clears `ui.confirmAction` on its first press; and every card is
asked again at write time, so a card already applied has no action left.

**The confirm opened behind the booking dialog.** Every overlay shares
z-index 90, and `#confirmOverlay` comes before `#importBookingOverlay` in the
markup, so a confirm raised from the booking reader's cards opened BEHIND it,
unseen and unclickable (found by the new e2e on its first run). By the same
stacking, any confirm raised from those cards (a closed-hours refusal) would
have opened behind it too. `#confirmOverlay` now sits at 91. Confirming still closes every overlay (`closeAllOverlays` on
Yes, unchanged), so Apply all from the booking reader closes the reader; the
toast reports the batch.

**Field-level diff on update cards.** The "after" is computed by the write
path itself (`applyProposalUpdate` on a copy), so the card cannot promise a
different result than the press produces. Long text uses a word diff (common
head and tail cut first, LCS on the middle, bounded at 250,000 cells so a
fully rewritten 5,000-character note costs a whole-middle replace), refined so
a replaced run gives shared characters back ("min (REF)." to "min." strikes
" (REF)", not the word), never splitting a surrogate pair, and trimmed to
eight words either side of each change. Screen readers get "removed:" /
"added:" / "was" / "now" from visually hidden text.

**Other repeated-action workflows checked.** The Timeline already has
selection mode (status and delete in bulk), ratings have "Load all Google
ratings", and an adds-only agenda is one press through the agenda import. A
pick-one set is a decision per slot and stays one; "Dismiss all" covers it.
The booking reader renders through `renderProposals`, so a calendar file with
several events gets the bar; a PDF booking reads as flights and stays, which
stay individual by the rule above, so it does not.

**Tests.** `tests/bulk-proposals.test.mjs` (rules against the rule written out
in the test, plus one card through the harness: diff, storage full, stale) and
`e2e/bulk-proposals.mjs` (the bar end to end). Each new test was run against
the pre-change copy: all fail there except "an edit to a field the change does
not write leaves the card applicable", which guards the new stale check
against over-refusing and passes on both by design.

## Canonical JSON order (2026-12-09)

Owner spec: two exports of the same trip listed item keys in different
orders (one item opened with `startDate, location, mapsQuery`, the next with
`id, type, title`), so an unchanged item looked changed in a diff. Measured on
the owner's real export: 40 distinct first-four-key prefixes over 178 items.

**Why the orders differed.** Every writer builds an item in its own key
order and JSON keeps insertion order: the item form rebuilds the whole object
(`endTime` before `startTime`, `createdAt` appended), `sanitizeItem` (import,
share link, pasted agenda) writes its own literal order and appends optional
fields, an accepted proposal or a bulk update deletes and re-sets fields
(which moves them to the end), an older copy of the app and a hand-edited
file each have their own. Nothing normalised the order on the way out.

**Design.** One utility in `trip-logic.js`: `canonicalValue(value, shape)`
behind `canonicalItem`, `canonicalTrip`, `canonicalTripFile` (the envelope:
export, backup, stored db, share payload) and `canonicalKey` (a comparison
string, every key sorted). The orders are the `CANONICAL_*_FIELDS` lists,
documented in the README ("Canonical JSON order"). Known keys first, then
unknown keys sorted; objects with no list (`splitAmounts`, anything unknown)
sorted at every depth; arrays untouched; a NEW object, never the input. Keys
are set with `defineProperty`, so an own `"__proto__"` key from `JSON.parse`
stays a key instead of becoming the prototype. The item order follows the
owner's illustration (`startDate, endDate, startTime, endTime`, then `meal`
after the times, `mapsQuery` before `details`) and is one list for every type,
so the same field sits at the same place in every item and a type just lacks
the keys it does not use. It is applied at the boundary only: the two JSON
exports, `serializeDb` (so storage gets the order on the saves that happen
anyway; nothing is written just to reorder, and `repairDb` compares content,
not bytes, so boot does not write either), `slimTripForShare` (and through it
`slimTripForAssistant`, whose id swap keeps the key in place; the server's
`tp-assist.mjs` uses the same function), and the worked example's items in the
Copy & paste prompt. In-memory objects keep whatever order they were built in.

**Comparison hazards found (each now compares content, not bytes, and has a
test in `tests/canonical-json.test.mjs`):**
- `historyKey` (`JSON.stringify(db.trips)`): an item-form Save that changed
  nothing filed an Undo step, because the form rebuilt the item in another
  key order. Same key decides whether `repairDb` writes back.
- `itemEditKey` (the stale-form check): another tab or device delivering the
  same item in another key order made Save ask "changed in another tab".
- the remote-delivery notice (`beforeTrip`/`afterTrip`): a key-order-only
  delivery toasted "Updated from another device".
- `onForeignStorageChange` (`raw === lastSaved`): a key-order-only write by
  another tab (an older copy of the app) reloaded the db and threw this tab's
  Undo history away. It now also compares the canonical form before reloading.
- the essentials dialog's "changed" check: saving unchanged essentials stored
  in another key order offered an Undo of nothing.
- `combineAgendaPayloads`: two pasted blocks identical except for key order
  were read as two blocks covering the same date and the whole paste was
  refused as ambiguous.
- the agenda approval key (`textHash` of the trip's items): a key-order-only
  delivery invalidated an approval. Not separately tested.
Already order-insensitive, pinned by the same file: import duplicate
detection (`tripContentKey` sorts keys) and the sync engine's `hashValue`
(`sync-system/sync-helpers.mjs` sorts keys). `proposalBase` and
`assistItemFingerprint` list their fields explicitly, so order cannot leak.

**Import, changed with it.** Import JSON used to regenerate every
`createdAt` and drop every key it did not know. The spec asks that an
imported-and-re-exported trip keep its data, so `buildImportedTrip` now keeps
an item's `createdAt` when it is a parseable date and carries unknown trip
and item keys as they were (`keepUnknownKeys`; never `"__proto__"`, and
never the envelope's own `app`/`version`/`trip`/`trips`/`activeTripId`, which
a bare `{items}` file carries at its top level). Known keys still go through
their own validators, and the nested records keep their whitelists on
purpose: `normalizePlaceRecord` must never store a Google field beyond the ID,
point and city, and essentials and packing rows are clamped. Ids (trip, item,
packing row) are still regenerated: import ADDS trips and never replaces one,
so a re-imported trip must not collide with the one it came from. The pasted
agenda path is unchanged (it calls `sanitizeItem` directly and keeps
reporting unknown fields as ignored). The item form still rebuilds an item
from known fields, so an unknown key does not survive an edit there; that is
the pre-existing behaviour old copies of the app share (see "details longer
than 500").

**Tests.** `tests/canonical-json.test.mjs` covers the spec's ten automated
cases through the shipped `app.js`; 16 of its 18 tests fail on the pre-change
code (the two that pass before are the already-correct storage-to-export
round trip and import duplicate detection). `e2e/core.mjs` block J does the
same in a browser (two exports, one edit, re-import) and fails 3 of 4 checks
on the pre-change code. Three existing tests compared stored bytes with a
non-canonical seed and now compare with its canonical form
(`agenda-import-app.test.mjs`, `e2e/agenda-import.mjs`), the share-payload
pin in `trip-logic.test.js` keeps its byte count and content with the new
order, and `copy-for-any-ai-prompt.txt` was regenerated (two lines, the trip
JSON and the example, differ only in key order).

**Real export (owner's 178-item trip, local probe outside the repo).** Import
then two exports: byte-identical, and identical again after a page reload;
178 of 178 items and 19 of 19 place records in the canonical order (40
different first-four-key orders in the file, 1 in the export); the export
equals the stored trip; against the file, nothing lost and no value changed
(createdAt included), only the trip and item ids are new and two items that
had no `bookBy`/`confirmation` key gained `''` (the sanitizer writes its fixed
field set on every import; a grep found no reader that treats `''` and
absent differently for either). One item-form
edit of `costNote` changed exactly that line. Two remaining form behaviours
show up as real changes, not ordering noise: Save drops a `costCurrency` on an
item with no cost (one item in that export carries one), and drops unknown
keys (see above).

**Trap for probes.** In a browser, the two "Exported to" toasts sit over the
item dialog's Save button: a scripted Save right after two exports did not
register until the toasts were removed (block J removes them first). Not
hit-tested further.

## Cross-device sync, tested against the emulators (2026-12-09)

Five "Trip Planner:" scenarios in `tests/sync-emulator/run.mjs`: two devices
signed in to one emulator account (two origins, so separate storage), the
real app, engine and SDK, a synthetic 52-item trip, edits made through the
real assistant cards (Copy & paste tier, "Review one by one", "Apply change"
or the bulk bar's "Apply all"). Server state is read with the emulator's
admin bypass. Measured behaviour:

- **A conflict is whole-value for this app, never a per-item merge.** The
  engine merges the top-level keys of `{version, activeTripId, trips}`
  (`mergeValues`), so when both devices changed `trips` they conflict, whether
  they edited different items or the same field. The device that reconnects
  second writes nothing to the server; `resolveConflict` keeps the cloud's
  value live (`preferRemote`) and saves this device's WHOLE planner value as
  one recovery copy (`shevato:sync-conflict:*`, reason `record-conflict`,
  recordIds `["trips"]`). That device shows the conflict banner ("This was
  edited in another session too...") with **Download the saved copy**, and
  the app's "Updated from another device" toast. Nothing is silently lost, but
  the second device's edit is live nowhere until the traveller restores it
  from the copy. Restoring is Import JSON of the downloaded copy: trips it
  holds unchanged are skipped as already here, and the trip that differs lands
  beside the live one as "<name> (imported copy)" (a trip whose id is still
  here; until 2026-12-09 it kept the identical name, so the two could not be
  told apart). Pinned by `tests/conflict-copy-recovery.test.mjs`. Merging the
  two by hand is the traveller's job; no automatic per-item merge exists.
- **A 50-item "Apply all" is one save, one server commit (`writeRev` + 1) and
  one delivery.** The other device shows all 50, toasts once, writes nothing
  back, and its Undo history is reset by the delivery handler (Sync model).
  The sending device's own echo leaves its batch Undo live.
- **Canonical bytes survive sync**: after a sync both devices' stored
  `trip-planner:v1` are byte-identical, in the canonical order. That holds
  because the emulator and SDK return map keys in the order written and the
  engine stores `JSON.stringify` of the delivered value; production
  Firestore's key order was not measured. A delivery that differs only in key
  order, with the honest hash (`hashValue` sorts keys), is deduped by the
  engine and the page sees nothing. Under a hash that does not match (no
  current writer produces one) the engine stores the delivered bytes, and the
  app's canonical comparison suppresses the toast, writes nothing and keeps
  the selection and the Undo history (the handler returns before resetting
  them when the whole planner value is canonically unchanged); the
  non-canonical bytes stay until the next real save, because no write is made
  only to reorder.
- **`plan` and unknown item keys travel intact** through boot repair, the
  server, the other device and a card edit of another field there
  (`applyProposalTo` edits a copy of the whole item). The item form still
  drops unknown keys (Canonical JSON order); not covered by these scenarios.
- A write the page makes synchronously inside the delivery handler never
  reaches the server (the echo lock, Sync model "Known remaining edge"):
  seen while checking that the bulk scenario fails on a write-back.

Each scenario was run against a broken copy and fails there: the pre-#697
engine and rules (A's edit overwritten, no copy, no notice), a disabled
`preserveConflictCopy`, a write-back on receipt, the pre-canonical notice
comparison, a non-canonical `serializeDb`, an engine that stores indented
JSON, a repair that drops `plan`, and an edit path that keeps only known keys.

## Untimed stops and hotel visits (2026-12-09)

Owner spec, round 3, sections 4 and 5. Pinned by
`tests/untimed-hotel-visits.test.mjs`, `e2e/route-stops.mjs` blocks H and K,
and `e2e/views.mjs` block O5; every new check was run against a pristine copy
of the app and failed there (11 unit tests, 14 route-stops checks, 9 views
checks), then passed.

**What was wrong.**
- A stop with no time was measured after the last timed row on any day
  without a flight. On a hotel-change day with two untimed sights in the old
  town and a timed dinner in the new one, the synthetic block K1 drew
  `📏 38 mi`: dinner, back to the old town for the sights, then the new hotel,
  and the Google Maps link carried that as the day. On the real trip, Jan 15
  had three untimed activities after its last timed row, one measured as a
  27 mi leg.
- A check-in with no time was LISTED at an assumed 15:00 and REACHED at the
  end of the day, so its row carried "End of the day on the route" to undo
  its own position (Jan 8, Jan 10, Jan 26 of the real trip). On flight days it
  could also sit above the leg that brings the traveller to the hotel (Jan 16:
  the afternoon airport-to-hotel ride was listed below the check-in).

**The model.**
- A stop with no time is NOT on the route, on any day: no chip, no leg, not in
  the total, not in the Google Maps link, and named on the strip
  (`No time set: X not on the route`). The link's tooltip counts what it
  leaves out. Its row stays under "No time set". This is the flight-day rule
  (2026-12-08) applied to every day. A transfer with no time keeps its own
  rule (every leg of the day a distance, no Maps link); on a day with no
  flight it stays in the chain, unchanged.
- `daypart` (morning, afternoon, evening) is an optional time of day for an
  item with no clock time, not a stay and not a flight. It sorts just after
  the last timed minute of its window (`DAYPART_SORT`: "11:59~", "16:59~",
  "23:59~"; '~' sorts after every digit) and is never printed as a clock:
  the Days row shows it as a tag, the Timeline in words, Copy day as
  "Afternoon: ". The end of the window was chosen over its start because a
  timed meal usually opens a window ("morning: temple" after an 08:00
  breakfast, "afternoon: museum" after a 12:30 lunch). Order against a timed
  row inside the same window is a guess either way; order against another
  CITY is not, so a time of day whose window a live flight or transport
  leaves or lands in (`dayCards` sets `unordered`) is off the route and named
  (`Time of day only: X not on the route`): which side of the train it is on
  is unknown. It is in the tie key, so two items with the same time of day
  can be dragged past each other and nothing else can.
- `arriveTime` / `leaveTime` on a stay are the traveller's planned arrival
  (check-in day) and departure (check-out day), optional, in the stay's form.
  New fields rather than `startTime` / `endTime`: an AI agenda can already
  leave a stay's `endTime` (its validation drops only `startTime`), most
  likely an official check-out hour, and reading that as the traveller's plan
  would change existing data. A planned arrival lists the check-in at that
  time and makes it an ordinary timed stop (not a check-in for `dayRoute` to
  place against flights); a planned departure lists the check-out at that
  time and makes it a stop too, so breakfast out and back for the bags is
  measured. Official hours are still not recorded anywhere.
- WHERE A CHECK-IN WITH NO PLANNED ARRIVAL IS LISTED is decided once, in
  `dayCards` (`ev.visit`), and the chain reads it (`data-dist-visit`):
  - `leg`: right after the first timed ground leg that arrives at the stay
    (`legDestinationStay`: "Arrives at stay", the title, the Maps query), on
    any day, flight days included; the leg already lands there, so the
    check-in is no second stop. Its Directions start where that leg starts.
  - `leg` too, for tonight's bed on a day with no flight: right after a timed
    ground leg that lands nowhere of its own (no stay, no Maps query, no
    airport code) when that leg is the last route row before 15:00 and comes
    after the day's check-out. That is the old `landsHere` rule, which read
    the row before a 15:00 check-in in the DOM, restated on the data; the
    check-out condition is new (an errand at 09:00 before an 11:00 check-out
    is not the way to the new hotel; `checkout-row-order.test.js` caught it).
  - `end`: tonight's bed on a day with no flight otherwise: listed after
    every timed and time-of-day row, no time printed, reached by the way back.
    The tag's tooltip says how to place an earlier visit.
  - `''`: a flight day, or a second check-in the same day (a day-use room):
    the assumed 15:00, and `dayRoute` places it against the flights as before.
- Bag drop and collection stay expressed by legs (`toStay` / `fromStay`), and
  a bag-drop morning now lists the check-in right after the drop. When the
  room is only taken in the evening, a planned arrival says so.

**Rejected, with the evidence.**
- Listing a flight day's check-in after the day's last flight, so the list
  always matches the usual route: `dayRoute` never moves a check-in EARLIER
  than it is listed, so a bed the flights contradict (a Kyoto stay still
  covering the night of a KIX to BKK flight) would become a ground leg from
  the arrival airport. Measured with `dayRoute`: listed before the flight it
  is `Kyoto Inn -> Kyoto Hotel B 1 km`, `-> KIX 80 km` and `returnBlocked`;
  moved after it, `BKK -> Kyoto Hotel B 4,231 km`. The list cannot know the
  airports' coordinates, so flight days keep the assumed position unless a
  leg or a planned arrival places the row.
- A separate "places without a time" Google Maps link: any multi-stop link
  claims an order, which is the very thing those places lack, and each row
  already has its own Google Maps link.
- Printing the time of day in the time column: the rail is 54 to 86 px wide
  and "Afternoon" does not fit at 24-hour widths; it is a tag instead.

**Surfaces.** Days rows and strip, Directions origins, the Google Maps link,
the Day route map (it draws the chain), the Timeline (time of day, and a
stay's `arrive 5:30 PM · leave 10:30 AM`), the stay and item forms, Copy day,
JSON export and import (`CANONICAL_ITEM_FIELDS`), share links (and so the
assistant's trip), the agenda import (validated: a time of day on a timed
item, a stay or a flight is dropped with a note; planned times only on a
stay), load repair (an invalid value is deleted). The .ics export is
unchanged: an item with only a time of day stays an all-day event, so no
time is invented.

## Hotels are beds; a day's route is the order of its stops (2026-12-09)

Owner audit against a real 178-item trip export. Hotels, codes and dates in
these notes are given on the synthetic fixture's calendar (Oct 5 to Nov 13),
not the real trip's. Everything below was measured on a disposable copy of that export,
with every external host blocked, and is pinned with synthetic fixtures
(`tests/route-hotel-legs.test.mjs`, `e2e/route-stops.mjs` block H).

**Oct 15 (bags dropped at the new hotel at 09:00).** The untimed check-in
sorted at the assumed 15:00 and became a mid-day stop: legs of +3.6 and
6.6 mi to and from it, a Google Maps waypoint in the middle of the day. The
09:00 leg "<old hotel> to <new hotel>" (no Location, no
Maps query) did not land anywhere, so the 10:00 aquarium was measured from the
OLD hotel (1.8 mi instead of 0.3). Oct 17 was the same shape the other way:
the 15:00 check-in sorted before the 16:40 train, so the strip read
"🚕 228 mi" and Google Maps was handed a Tokyo to Kyoto DRIVING route.

**The hotel model.** What a traveller usually writes is the leg: "X to
<hotel>"; a stay's planned arrival and departure are optional and most stays
have neither (see "Untimed stops and hotel visits (2026-12-09)"). So:
- tonight's check-in, on a day with no flight and no planned arrival, is
  reached and LISTED at the END of the day (`dayCards` gives it
  `visit: 'end'`, `dayCardChain` defers it into the way back), unless a leg
  lands at it (then it is listed right after that leg);
- a ground leg's title halves are matched to stays (`legTitleStay`): the half
  must contain the stay title's first distinctive word (generic words such as
  "hotel" and "the" skipped) and every word of the half must be in the title,
  the stay must be live and cover the leg's date, and exactly one may match.
  A half that IS some item's Location is a city, not a hotel: "Kyoto to
  Kansai Airport" leaves the city, not "Kyoto Inn". An explicit Maps query
  that names no stay still wins over the title;
- a check-in a strict leg already lands at is not a second stop;
- a ground leg ending "(HKT)" or "(KIX T1)" lands at that airport
  (`legArrivalIata`, bundled table, no network).
Flight days keep the 2026-12-08 placement rule below.

**Explicit endpoints: `fromStay` / `toStay` on a leg.** The title match breaks
on exactly what real titles do: a hotel renamed after the leg was written, an
abbreviation ("GB Harbour" never contains the brand word
"Grandbay"), and two stays with similar names ("Hilton Tokyo" and
"Hilton Tokyo Bay" both contain every word of "Hilton Tokyo", so it names
neither). So a `local` or `transport` leg may carry the id of the stay it
leaves from and the one it arrives at, picked in the item form ("Leaves from
stay", "Arrives at stay"). An id naming a live stay wins over the title and
the Maps query (`legDestinationStay`, `legOriginStay`); a cancelled or deleted
stay's id is ignored, and the title match is the fallback, which is how every
record from before this field still reads. Ids are local to a trip, so every
path that issues fresh ids moves them (`remapLegStayRefs`: JSON import, share
link, trusted agenda restore, duplicate trip, template); an AI agenda cannot
set them (listed as changed, like `place`), and the assistant is not sent
them, because the share projection it is built on renumbers ids. A stay
needs no time: the leg's own time is when the traveller reaches the hotel,
and a planned arrival is optional.

**Google Maps day route and Directions follow `seq`.** `dayRoute` now also
returns `seq`: every stop in order with its query, place ID, whether it was
located, whether its point is only a city centre, and `rseg`, the Google Maps
route it belongs to (a new one after a flight, at a transfer, and when the way
back crosses one). Before, the links were built from measured LEGS, so a stop
with no position, or one on a city-centre stand-in, silently vanished: on the
warm cache Oct 16's link carried 3 of 8 stops with no "not located" note.
Directions used the previous LEG's origin, which for a stop after an
unlocated one was two stops back, and with no leg at all fell back to the
phone's position under the same "Directions" label. Now each Directions link
starts at the previous `seq` entry (by place ID or by name), and only a
first-of-day stop with nothing before it says `From my location`.

**The strip's words.** 🚕 claimed a taxi nobody booked, and `🚆/🚕` still
implied modes the app does not know. The strip is now one `📏` straight-line
total; the tooltip gives the short/long split (`WALKABLE_KM`) and says it is
not routed. The strip says whether the way back or tonight's new stay is
included and when a leg touches a city-centre stand-in. Stand-ins are named
as not located beside the totals, because a centroid is not a position.

**Route mode is the traveller's, not ours.** The day's Google Maps link used
to say `travelmode=driving` whenever a hop was too long to walk. Google's Maps
URLs page: "If no travelmode is specified, the Google Map shows one or more of
the most relevant modes". So `dayRouteMode` returns `''` and the link omits
the mode unless every hop is walkable. Transit takes no waypoints, so the
tooltip points to the per-row `Directions` links for trains. The same page
allows "up to three waypoints supported on mobile browsers, and a maximum of
nine waypoints supported otherwise", so a coarse pointer chunks at 3
(`ROUTE_URL_MAX_WAYPOINTS_MOBILE`). Links pass `origin_place_id`,
`destination_place_id` and `waypoint_place_ids` (only when every waypoint has
one) so Maps opens the exact venue, not a text match.

**Saved locations expire; place IDs do not.** Google's Places policies: you
may cache latitude/longitude "for up to 30 consecutive calendar days", while
"The place ID ... is exempt from the caching restrictions". So
`PLACE_RECORD_TTL_MS` is 29 days and `normalizePlaceRecord` drops aged
coordinates but keeps the place ID and now records `stale: true`, so the app
can say "saved location expired" (`placeCoordsExpired`, `data-dist-expired`)
instead of silently falling back to a city centre. Nothing re-looks them up
in the background: the day's `⋯` menu has "📍 Locate this day's places", the
same confirmed, quota-counted bulk load scoped to one card. The real trip's
19 place records lapse between 2026-12-10 and 2027-01-07, before the trip.
The Service Specific Terms page could not be read; the two quotes above are
from the Places policies and Maps URLs pages.

**Per-day batches.** One pending summary was overwritten when a second day's
lookup started, and a repeated click said "already been checked". Each
batch now carries its own day, trip and keys: each settles into its own
toast, one for a trip the traveller has left is dropped, and rows still
loading are counted as "still being looked up", not "already checked".

**Found on the way, fixed.**
- `normalizePlaceRecord` dropped `verified` on every read, although
  `placeRecordFrom` writes it and the comment says it rides along. Nothing
  reads it on items today; it is kept now.
- The import's overlap check called a stop during a GROUND transfer a clash.
  A viewpoint on the drive is often the plan (Oct 29), so for `transport` it
  now asks ("fine if it is a stop on the way"); in the air it stays a clash.
  The issues panel itself raises no overlap warning for it.

**Real-trip audit fixes (accessibility, performance).** Guarded by `e2e/ui.mjs`
blocks A and A2 and two checks in `e2e/views.mjs` block L, each shown failing
on the pre-fix code.
- Focus under sticky chrome (WCAG 2.4.11): at 390 px, Shift+Tab on the Days
  view left 8 of 40 stops (11 with the filter row open) fully under the 44 px
  site header plus the 174 px sticky toolbar; nothing set `scroll-padding-top`.
  Now `html:has(> body.tp-page)` carries it per breakpoint (3.25rem header
  above 980 px, 44 px below, plus the toolbar at 560 px and below). The
  toolbar's height changes (filter row, ratings row), so a `ResizeObserver`
  in app.js writes it to `--tp-toolbar-h`; the unit harness stubs
  `ResizeObserver`.
- Search typing: every key re-rendered the whole view synchronously (Days up
  to ~150 ms per key on this trip). The search box now waits 150 ms for a
  pause (`applyToolbarFilters`); the type and status filters, Enter and an
  emptied box still apply at once.
- The view tabs (a real tablist with tabpanels) now follow the ARIA tabs
  pattern: roving tabindex in `applyView`, Left/Right (wrapping), Home and End
  select and focus a view.
- A warning's "show" redrew the panel and dropped focus to `<body>`; focus now
  moves to the flashed row (`tabindex=-1`), only for that entry point
  (`ui.flashFocus`).
- Leaflet makes both map containers focusable; they are now named regions
  ("Trip map", "Day route map").
- The Days row "Google Maps" link was 84x17 px; `min-height: 24px`.
  The night-strip cells (7x16 px) were left as they are.
- `prefers-reduced-motion: reduce` turns off the dialog and toast pop, and
  the two smooth scrolls (row flash, gap nights) become instant
  (`scrollMotion`).

**Real-trip audit fixes (data).** Guarded by `tests/real-trip-audit-data.test.js`,
the rewritten all-digit case in `tests/booking-extract.test.js`, and blocks
`review long` (`e2e/agenda-import.mjs`), 7b (`e2e/assistant.mjs`) and F2
(`e2e/ui.mjs`), each shown failing on the pre-fix code.
- .ics: an item with an end time and no end date (132 of the 178 real items)
  was written as a zero-length event. `icsEvent` now reads a missing end date
  as the start date, as `legArrival` and the rest of the app do; an end clock
  at or before the start still writes the point event.
- Review one by one cut a title at 120 and a place at 80 with no ellipsis and
  nothing kept: `sanitizeActionFields` clamped them before `keepWholeText`
  could run. It now only bounds them (`DETAILS_MAX`), and `proposalToItem`,
  `applyProposalUpdate` and the "Edit time & add myself" hand-off apply the
  bulk import's `TEXT_KEPT_WHOLE` rule. `readStay` cut the hotel name and
  place at 80 the same way and now hands them on whole. Side effect: a
  re-suggested title over 120 characters no longer matches its stored
  shortened copy, so its card is not marked "Already on your plan".
- Booking reader: a leading `Hotel:` / `Property:` / `Accommodation:` (optional
  `name`) label is stripped from a stay's title, and a City or Location line
  wins over an Address line. A city is NOT cut out of an address: no rule is
  safe across formats ("..., Tokyo 104-0061, Japan" ends in the country).
- Hotel confirmation numbers (all digits, hyphen groups, lower case, up to 20
  characters) were never read. `labelledNumber` accepts 6 to 20 letters,
  digits and hyphens as the FIRST token after a confirmation, booking or
  reservation label (or alone on the next line) when it has a digit and is not
  date-shaped (`parseDate`, `d-m-y` hyphen triples, an 8-digit YYYYMMDD /
  DDMMYYYY / MMDDYYYY) or phone-shaped (`555-123-4567`, a leading `+` or `(`).
  This deliberately reverses the old "an all-digit number beside the label is
  never a code" test for that one position; anywhere else, and after record
  locator / PNR / airline reference, the letter-in-the-token PNR rule holds.
- The same booking read twice: the card's add now reads "Add anyway" when it
  is "Already on your plan" (a duplicate found only at accept time relabels
  the button and waits for a second press, no dialog, because `confirmYes`
  closes every overlay including the reader); a transcribed price prints as
  booked, without "~" (`displayFor(..., !transcribed)`); and
  `connectionWarnings` gives two legs with the same title, dates and times the
  kind `duplicate` ("Likely duplicate"), not "Impossible connection". The
  pair still also raises the existing "Same time" line.
- Flight form: `parseFlightAirports` gives To as the LAST airport, and
  `syncFlightPickers` marks a title as picker-written only when it equals
  `flightTitleFromAirports(from, to)`, so a multi-leg or hand-written title is
  never rewritten by a re-pick.

**Real-trip audit fixes (forms, days, documents).** Guarded by
`tests/hidden-end-time.test.mjs`, `tests/day-arrivals.test.js`,
`tests/dialog-back-to-top.test.mjs`, `tests/breakdown-unconverted.test.mjs`,
`tests/assist-held.test.js` and blocks O4 (`e2e/views.mjs`), P "scrolled page"
(`e2e/ui.mjs`), DOC-OPEN (`e2e/audit-fixes.mjs`) and `review held`
(`e2e/agenda-import.mjs`), each shown failing on the pre-fix code.
- Activity, Food & Drink and Note forms have no end field, and since an
  earlier round CARRY an imported end so a no-op edit keeps it (135 of 144
  real activities have one). Moving the start therefore saved "7:00 PM ->
  6:30 PM". `carryHiddenEnd` moves a carried end with the start, keeping the
  length (across midnight it gains the next date); with no start time to
  measure from, a clock that would now precede the start is dropped. An
  unmoved start keeps the end byte for byte. A visible end field was not
  added: `validateItem` deliberately accepts an "earlier" same-day end (time
  zones), so refusing one for these types would be a new rule for imports too.
- Days never showed an overnight leg's landing (Nov 13 read "No plans yet").
  `dayCards` now returns `arrivals` per day, kept out of `events`, so the
  landing is no stop for `dayCardChain` (the row has no `data-dist-*`), no
  cost in the day's spend, nothing "clear day" deletes; cancelled legs and
  same-day legs have none.
- With the page scrolled, the site back-to-top button sat over an open
  dialog's footer and took the tap (Add item Save, Trip essentials Save,
  Shortcuts Close at 390 px). Every `.m-body` now carries `data-back-to-top`,
  the opt-in the assistant panel already used.
- Attached documents could not be opened. Each tile is now an `<a
  target=_blank>` to an object URL of the stored blob (images and PDFs alike),
  revoked with the rest by `revokeDocUrls`. Checked in Chromium under the
  enforced `object-src 'none'` CSP, which a blob document inherits: the PDF
  viewer still renders. Not checked in Firefox or Safari.
- With rates down, Cost by type and Spend over time printed "$0.00 + N not
  converted"; a row with nothing converted now shows the note alone
  (`breakdownValHtml`, the `daySpendHtml` rule). Rows still rank and size by
  the converted part, since an unconverted amount has no value to rank by.
- Review one by one added what the agenda import holds back. The import's
  stay-overlap and same-leg checks and its outside-the-dates check are now
  `agendaClash` and `agendaOutside`, called by `planAgendaImport` and by
  `validateTripAction`, which puts their reasons on the proposal as `held`;
  the card prints them and `acceptProposal` asks "Add it anyway?" first (the
  pid is stamped on the card, so another option in a set asks again). The
  reasons are the import's verbatim, including its "is on <check-in>,
  outside the trip's dates" for a stay whose check-OUT is the part outside.
  A booking read from a document (`source: 'document'`) is not gated: it is
  the traveller's own fact, not an AI agenda (gating it also turned the
  reader's accept in `tests/dialog-trip-pins.test.mjs` into a dialog).

**Real-trip audit fixes (day-by-day visual audit).** All 40 days of the real
trip were screenshotted at 1280 and 390 before and after and read against the
trip's items. Guarded by `tests/trip-logic-hardening.test.js`,
`tests/checkout-row-order.test.js` and two checks in block H of
`e2e/route-stops.mjs`, each shown failing on the pre-fix code.
- A transport or flight row's own Directions opened with
  `travelmode=driving` (`legTravelMode`), so a train row linked a car route.
  It now carries no mode (`directionsUrl` omits `travelmode` for `''`); a
  local hop still walks or rides transit by distance.
- `dayRouteMode` chose walking when every hop was short even when a hop ran
  to a city-centre stand-in (0.3 mi to a town centre for a temple about 15 km
  out). A leg marked `approx` now never makes a walking route.
- An untimed check-out sorted at the assumed 11:00, below the 08:30 ride away
  from that hotel. `dayCards` moves it to a minute before the first timed leg
  before 11:00 that leaves: a flight, a transport, or a leg whose origin stay
  is that hotel. Check-out rows are never route stops, so no route changed.
- An untimed check-in was LISTED at 15:00 with an "End of the day on the
  route" note undoing its own position. Superseded the same day: the row is
  now listed where the route reaches the hotel and the note is gone (see
  "Untimed stops and hotel visits (2026-12-09)").
- The strip tooltip said unlocated stops are left out of the distances, while
  a stop known only by its city is counted from the city's centre; it now says
  both. A day with only a transfer no longer reads "0.0 mi ... 0.0 mi".
- Seen and left: transfer rows' Directions have no 🧭 (that icon marks a
  place row's link on purpose), the site's back-to-top button floats over
  content on phones (shared chrome, and dialogs now opt out), and mid-word
  breaks of long slash-joined names at 390 px (pre-existing).

**Real-trip audit fixes (resilience).** Guarded by
`tests/resilience-audit.test.mjs` and blocks `P0 unreached`
(`e2e/places.mjs`) and PP-02b (`e2e/audit-fixes.mjs`), each shown failing on
the pre-fix code.
- A tp-places hang (12 s abort) or unreadable reply pauses the queue with
  scope `network`, and every pause with a scope was read as a quota: "Rating
  unavailable (quota limit)". Rows withdrawn by a `network` pause now go to
  `rowRatingUnreached` and read "Google ratings could not be reached, try
  again" (so does the bulk button, enabled), and a press is queued, not
  refused: that pause is a seconds-long backoff, not an allowance. Both
  labels wrap (the row in that state, the bulk button in the phone layout):
  on one line they widened the page to 463 px at 360 and 390.
- With storage full, `assistClientId` threw inside the fetch `try`, so the
  assistant said "Network error" and Check rating "quota limit" with nothing
  sent. A refused write now keeps the id in memory for the page.
- The 12/24h, temperature and distance toggles threw QuotaExceededError and
  did nothing. They apply first; `storePref` writes and, when refused, says
  the choice is "for this visit" and could not be saved on this device.
- A stale edit form (opened before another tab or device changed the item)
  replaced the newer item whole. The form remembers the item as it opened
  (`itemEditKey`, without `place`, which a lookup in this tab can attach and
  the form carries anyway); if it changed, the first Save says so in the form
  and a second press saves. Chosen over a field merge, which would have to
  re-derive `place`, `order` and the split from fields the other tab changed,
  and over `confirmDialog`, whose Yes closes every overlay including the form.
- A failing near-term forecast was re-requested on every Days render; it now
  shares the typical-weather 60 s failure memo (`weatherFailAt`, key
  `forecast:<id>`).
- A refused save (storage full) was announced only by the banner at the top
  of the page. The first failure of a streak also raises an error toast; it is
  queued as a microtask so a caller that takes its change back and resets the
  state (JSON import, the agenda import, which now does) speaks for itself.
  Toasts sit above dialogs, so for its 2.6 s this one can cover a reopened
  form's footer.
- A trip deleted in another tab switched this tab silently; it now says "The
  trip you had open was deleted in another tab".
- An assistant request that hangs ends at 60 s with "did not answer in time"
  (site and own-key tiers) instead of "Network error"; the abort is the
  timer's alone, so `ctrl.signal.aborted` tells them apart.
- README's share row claimed confirmation codes, Book-by, payment tags,
  travellers and splits were stripped from links; `slimTripForShare` keeps
  them (and the share confirm says so). Corrected; sharing is unchanged.

**Measured, not changed.**
- Import of the real file: 178 items, a second import of the same file says
  "That trip is already here". The JSON export of the imported copy differs
  from the file only in ids and `createdAt` (import mints both, by design),
  two `confirmation`/`bookBy` fields written as `""` where the file had none,
  and the `verified` flag above.
- Coordinates on `item.place` expire 29 days after the lookup (Google's
  caching terms). On this trip the 19 place records were written between
  2026-11-11 and 2026-12-09, so their positions lapse between 2026-12-10 (7
  of them) and 2027-01-07 (the last 7): every one before the trip's middle
  week. A route that relied on them then needs "Check rating" (or the new day
  action) again, about one billed lookup per place per 29 days. That is the terms, not a bug,
  but it means a route checked weeks ahead degrades mid-trip.
- Oct 5's "🚕 7.1 mi" from the home city's centroid to its airport is the documented
  centroid fallback for a first day with no bed (2026-12-08 section).

## What is a stop on a route: `isRouteStop` (2026-12-08)

**Report.** The Oct 30 day footer read "Gym: Railay Tidewater Resort & Spa not
located". That item is a `note` listing gyms with Maps and directions links. It
is not a visit.

**Root cause.** Every Days-view row except a check-out row was stamped with
`data-dist-*` (`dayEventHtml` -> `itemDistAttrs`), and `dayCardChain` makes a
stop of every stamped row. `itemMapsQuery` correctly gives a note no query, but
its Location ("Railay") still reached `placePoint`'s city-centroid rung. With
the city not in the geocode cache the stop had no point, and `paintDayRoute`
names any point-less stop with a query OR a city. With it cached, the note
became a centroid stop: an extra leg in the chip and the total, an extra
destination on the Google Maps day route, an extra Day route pin. The leg was
visible whenever the note's spelling differed from the stop before it
("Railay" after "Railay Beach", "Phi Phi" after "Ko Phi Phi"); with the same
spelling `unmeasurableLeg`/`sameSpot` dropped it, so the defect hid. The trip
Map view and GPX (`mapStops`, grouping by Location) made the same note a
separate city stop, and the Map view geocoded it.

**The audit, per type and status.** A stop is somewhere the traveller goes.

| item | stop? | why |
| --- | --- | --- |
| stay, activity | yes | places you go to |
| flight, transport, local | yes | legs; each counts where it lands (`legDestinationStay`, arrival anchors), unchanged |
| note | no | reference material, whatever its Location says |
| any type, `cancelled` | no | not happening. The Days chain was the one route surface still counting them: a cancelled activity got a chip, a leg and a Google Maps waypoint |
| booked / to book / decide later | yes | still a plan |

The rule is `TripLogic.isRouteStop`, a positive list, so a type added later is
not a stop until someone decides it is (`tests/route-stops.test.mjs` fails if
the stored type list changes).

**Surfaces that ask it.** The Days-view row stamp (so chips, the total, the
"not located" list, both day-route links and the Day route map all follow),
`mapStops` (Map view, GPX, the GPX menu row's readiness, and their empty-state
wording, which now names stays, activities and travel), the assistant's
proposal cards (`proposalDistAttrs`: a suggested note gets no chip and is never
the origin the next card measures from), `dayArrival`'s "a
stop happened before landing" check, `proposalOrigin`'s "where is the traveller
at this hour", and `agendaDistanceChecks` (a pasted note no longer counts as
an item whose distance went unchecked).

**Deliberately NOT route questions, left as they were.** A note's Location
still labels its row, still feeds `dayMorningCity`'s last rung (the day's city
chip and weather on a day with nothing else located), and still counts for the
visa destinations list (`locatedStops(trip, not cancelled)`, so a visa reminder
note keeps naming its country). A stay row's own `Location not verified`
warning is unchanged.

**Evidence.** `e2e/route-stops.mjs` (58 checks: every surface, cold and
populated geocode cache, matching and differing note cities, a cancelled plan,
assistant cards, legitimate controls incl. an unlocatable activity that must
still be named, and the visa list that must still count a note) failed 36 of
58 against unchanged code (the visa check passes there by design: it guards
what must not change); `tests/route-stops.test.mjs` failed 5 of 9. Both pass in full with the fix. On the owner's real trip (9 gym notes),
only the 9 note days changed, all other 31 days and the stored data were
identical, and the one legitimate warning ("growth club - ice bath & sauna not
located", cold cache) stayed.

## A day's route starts and ends at a bed (2026-12-08)

**Report.** Oct 12 read "Ebisuvista Hotel -> Usagi Ramen (1.9 km)" and
stopped: the way back was never counted.

**Before.** The chain had a start (`dayAnchor`) and no end. Only an
itinerary row that happened to be a "Return to hotel" leg brought the day
home. A hotel-change day with a timed transfer was anchored at where the
transfer LANDED (the arrival rule), so the trip from the old hotel to the pier
or the airport did not exist either.

**The rule.**
- **Start.** Every day asks where the traveller slept:
  `dayEndStay(previous day)`, flight days included. A day with no bed the
  night before (the first day, a night flight or train) opens at its arrival.
  So a hotel-change day by train, car or ferry starts at the old hotel.
- **Transfers (review, 2026-12-09).** A `transport` item has no mode field;
  a boat is only words in its title or details. The owner's Nov 2 ferry
  ("Railay Beach to Ko Phi Phi", no Location) was passed over, so the Railay
  hotel to the Phi Phi hotel became one Google Maps DRIVING route and
  "🚕 19 mi". Now every transport is a transfer (`data-dist-transfer`), even
  one that lands at a stay (a ferry to the new hotel is still a ferry): it
  starts a new segment, and the leg across
  it (into its Location, or into the next stop when it has none) carries
  `transfer` and the transport's own id. It is printed as a distance
  (`~19 mi transfer`, `⇄ 19 mi transfer`), never walked or driven, and never
  inside a Google Maps route, which splits there. Reading "ferry" or "boat"
  out of the text was not done: it would be a guess, and a train or a private
  car of unknown kind is just as unknown. A transfer with NO time (the
  owner's Oct 30 longtail) could sit between any two stops, so on its day
  every leg is a transfer and there is no Google Maps route at all. A way
  back to a bed last reached BEFORE a transfer crosses it, so it is a
  transfer too (a ferry out to an island and the way home; a train out after
  checking in on a flight day). It keeps the id `'return'`, so the strip
  still says "Includes the way back".
- **End.** `dayEndStay(items, date)` is tonight's bed. These are the stays
  covering the night that are not cancelled and have a Location. When several
  check in today, the one the day card lists last wins (the same
  `eventSortKey` the card sorts with). The next morning reads the same
  function, so two days always meet at one hotel. It is null when no stay
  covers the night, or when a flight or transport leaves today and lands on a
  later date: that night is in transit even if a stay nominally covers it.
  Notes play no part (`isRouteStop`).
- **How it is drawn.** The card stamps `data-ret-*` (the same shape as
  `data-anchor-*`). `dayCardChain` appends it as one last stop with id
  `'return'`, and `dayDistanceChain` measures it like any other stop. So the
  total, the walk/ride split, the Google Maps day route, the Day route pins
  and the stop list's per-leg time all include it, from one place.
  The chain's own rules keep it honest:
  - a day that already ends at that hotel (its check-in row, a "Return to
    hotel" leg) has the same point, so no duplicate stop is added;
  - a hotel located only to its city's centre adds no leg in that city;
  - a leg FROM a same-city stand-in centroid is not measured
    (`unmeasurableLeg`), so after a stop placed only at its city's centre the
    way back is left out rather than guessed.
  On the Day route map, a hotel visited twice is ONE marker labelled "1·3"
  with both entries in its popup. Found in a screenshot: the way back was
  drawn exactly on top of pin 1 and hid it.
  The return has no row, so it carries no chip and is never "not located".
  The stay's own row and the anchor warning say that. The strip's tooltip
  names it ("Includes the way back to ..."). Nothing is written to the trip.

**Flights split the route (owner, 2026-12-08).** The first attempt applied
the bed rule to flight days too and turned Oct 23 into a single "🚕 2,636 mi"
leg with a Google Maps DRIVING route from Kyoto to Bangkok: a flight row had
no point, so the chain measured hotel to hotel straight across it. Excluding
flight days (opening them at the arrival airport) hid the morning's ground
trip instead, and the owner rejected that. The model now:
- A flight stores no airports; its title is the only source ("Osaka (KIX) to
  Bangkok (BKK)"). `flightEnds` splits it at the first and last " to " and
  reads a three-letter code from each half. Only the bundled airports table
  places a code (`airportPointByIata`): never a geocoder, never the city's
  centroid. "(KIX T1)" is not a code, which is why the owner's Oct 23 transfer
  row "Kyoto to Kansai Airport (KIX T1)" has no point; the hotel-to-KIX leg
  crosses it, so it is that transfer's leg (on its row), not a drive.
- `dayRoute(anchor, stops)` returns the ground `legs` (each with its segment
  `seg`) and the whole `path` (pins and flights in order).
  `dayDistanceChain` is its `legs`, so every older caller is unchanged. A
  flight stop measures a ground leg to its departure airport (`toAirport`),
  then breaks: the next segment starts at the arrival airport, or nowhere
  when that airport is unknown or the flight lands on a later date. Nothing
  ever measures between two airports a flight connects.
- A check-in with no planned arrival and no leg arriving at it sorts at an
  ASSUMED 15:00 on a flight day (`ASSUMED_CHECKIN_TIME`; never printed, and
  timed rows are never moved), so before
  any flight departing later than that (e2e block F: a 16:00 flight into
  Bangkok lists the Bangkok check-in above it), and can fall between two
  flights. `dayRoute` places each check-in after the same-day flight whose
  arrival airport is nearest the hotel (coordinates the app already holds),
  when that flight is later on the card; it never moves one earlier, and a
  hotel nearer the next flight's DEPARTURE airport (a day-use room before
  the flight) stays where it sorts. When
  the hotel has no point, or any same-day flight later than the check-in has
  an unknown arrival airport (an unknown code, or the card's first paint
  before `airports.json` loads), the hotel could be at that destination, so
  it goes after the day's last same-day flight. Later review passes found the
  nearest-airport rule alone put "Temple -> Bangkok hotel 4,244 km" back on
  such a day, and "Seoul (GMP) -> Jeju hotel 452 km" out and back when only
  the second flight's arrival was unknown. So a
  destination hotel is never a ground leg from the departure side, and a
  check-in genuinely between two flights stays there. The first version took
  every check-in after the LAST flight, and the review found an
  "Osaka (KIX) -> Seoul hotel 821 km" leg. On the card the check-in row still
  sits where it sorts; its chip is the leg from the arrival airport.
  Proximity cannot decide when airports are close: when the nearest airport
  and the nearest one implying a DIFFERENT place in the day are both within
  `PLACE_AREA_MAX_KM` of the hotel (Phuket to Krabi is 74 km), the check-in
  is not placed (`unplaced`), named "Side of the flight unclear", and no way
  back to it is drawn.
- After a flight, the way back is measured only when the bed was already
  reached in the current segment (checked into after landing, which holds
  even with an unknown arrival airport or before the table loads), or on a
  same-day round trip by air: the bed is the point the day started at, and
  the last flight lands in the city the first one left from, as the airports
  table says (`sameCityAirports`): one city field contains the other's (GMP
  and ICN are both "Seoul"; SAW is "Pendik, Istanbul"), or both list the same
  metro code in `alt` (HND "TYO", NRT "TYO Tokyo New"). The table is not
  complete here: LIN ("Segrate") and MXP ("Ferno", "MIL"), or TSA and TPE
  ("Taoyuan"), share neither, so such a round trip gets no way back and the
  contradiction note. Distance is deliberately not used to fill the gap. Otherwise the booking contradicts the flights (a Kyoto stay
  still covering a Bangkok night, a Phuket bed after a hop to Krabi) and
  nothing is drawn; `returnBlocked` names the bed and the strip says
  "Tonight's stay <name> is not where today's flights end". An earlier
  version also came home when the bed's nearest airport was within 150 km of
  where the segment resumed; the owner rejected it (2026-12-09): nearness and
  a road do not say the traveller goes back.
- `routeAnchor` is `dayAnchor` except for one case: with no bed last night,
  an arrival that happens today on a day a flight also leaves is not the
  anchor. That covers the flight's own arrival and a train or bus that lands
  after it (`dayArrival` picks the LAST landing; the review found
  "Otaru -> Tokyo (HND) 856 km" on a fly-then-train first day).
- The assistant (`proposalOrigin`) asks a different question: where the
  traveller is at a suggestion's hour. On a day a flight lands it answers
  with where it lands until check-in, as before this PR, except for a
  suggestion timed before the flight takes off, which is measured from where
  the day started (last night's bed). Taking the route's new start for every
  hour measured an untimed Bangkok suggestion ~2,600 mi from the Kyoto hotel;
  taking the arrival for every hour measured a 09:00 Kyoto suggestion from
  Bangkok on a day with an 18:00 flight.
- ORDER needs times. A row with no time is listed in "No time set" after
  every timed row, so its card position says nothing about which side of a
  flight it is on. A flight with no time at all leaves the day's ground
  travel unordered: any leg, even between two timed stops or two flights,
  could straddle it, so nothing is measured (each flight is `isolated`) and
  the strip says "Set the flight time to see the ground route". A flight
  with an ARRIVAL time but no departure time fixes one fact: from its
  landing on, the order is known. The route starts at its arrival airport
  and runs through stops timed at or after the landing; stops before it are
  named ("Before the flight lands: X not on the route"), flights before it
  are isolated, and a check-in (no explicit time) is placed by the rule
  above. An untimed stop is left off the route and named ("No time set: X
  not on the route"), on a flight day as on any other since 2026-12-09. The
  review found an untimed flight drawing "Kyoto hotel -> Bangkok dinner
  4,245 km".
- Two flights that overlap in time (the later leaves before the earlier
  lands: alternatives both left live, e.g. KIX->BKK and ITM->BKK) cannot
  both be flown, so no ground leg joins them; the review found a
  "Bangkok -> Itami ~4,000 km" leg. Each flight row stamps its times
  (`data-flight-dep-time`, `data-flight-arr-time`, the latter only for a
  same-day landing) for this. A later, non-overlapping connection between
  two airports (LHR to LGW) is still ground travel.
- Surfaces: the flight row's chip reads `~50 mi to KIX`; the strip sums ground
  legs only and adds `✈ KIX → BKK`; one Google Maps link per ground segment
  (each picks its own walking/driving mode); the Day route list shows an
  unnumbered ✈ entry ("Flight, not ground travel", plus "lands <date>"); the
  map draws ground lines per segment in dashed blue and the flight in dotted
  amber (`FLIGHT_LINE_OPTS`), and a transfer leg in dotted grey
  (`TRANSFER_LINE_OPTS`, its list entry "transfer, mode not set"). An airport the table cannot place is named "not
  located" once the table has loaded (a code-less title as "the airports of
  <title>").
- A day with no hotel and no arrival opens at its morning city, as before. On
  the owner's Oct 5 that is "Omaha": a chip "to OMA" appears only when
  the traveller's own geocode cache holds Omaha's city centre, measured
  from that centre under the documented city-anchor fallback (see
  `unmeasurableLeg`) and labelled with the city. The "~7.1 mi" figure seen in
  review came from a simulated centroid in a throwaway probe, not from any
  fixture or production data; it is not a verified distance.

**Evidence.**
- `tests/route-stops.test.mjs` covers `dayEndStay` and `dayAnchor` for:
  - a quiet day;
  - a hotel change with a timed transfer;
  - two check-ins in either card order, and a day-use room;
  - a flight home and a night train, with and without a covering stay;
  - a cancelled stay or train;
  - arrival days;
  - notes.
  It covers `dayRoute` for a flight day with ground travel on both sides,
  an unplaced departure or arrival airport, an overnight flight, connections
  through one airport and through two, a check-in that sorts before its
  flight or between two flights, a check-in between close airports,
  overlapping alternative flights, a bed the flights contradict (a short hop
  included), same-day round trips by air (one airport, and two in one city),
  transfers with and without a Location (to an airport too), and the
  assistant before a late flight. Expected distances are haversines computed in the test.
- `e2e/route-stops.mjs` block E checks each scenario on every surface, and
  that storage is unchanged. Blocks A and B carry the way back on D2 and D3.
  Block F does the same for flight days (both sides of a flight, an overnight
  flight, two connections across two airports, an unlisted code, a title with
  no code, an untimed flight and an untimed stop, overlapping alternative
  flights, a bed the flights contradict, a flight with only an arrival time
  on a round trip, a transfer with no time, and the morning after an
  overnight flight). Blocks A and E check that a transfer's leg is a
  distance on its own row and outside the Google Maps route. Against the previous
  head it fails 37 checks, including a "🚕 2,639 mi" Kyoto to Bangkok leg.

## A `?v=` pin now has to move when its file does (2026-09-16)

The shell is versioned per FILE (`css/styles.css?v=69`, `js/trip-logic.js?v=54`,
`js/app.js?v=82`) and the pin is part of the service worker's cache key. That
gives a pin two jobs, and only one of them was guarded:

- **index.html vs sw.js must name the same pin**, or an offline load asks for a
  URL the precache does not hold. Guarded since the v=67-vs-v=66 drift, by
  `tests/sw-precache-completeness.test.mjs`.
- **What a precached script imports must be precached too**, or the script
  does not run offline at all (a module whose import fails never executes).
  Until 2026-12-04 `firebase-config.js`, `firebase-firestore.js` and
  `storage-sync-robust.js` were precached without `sync-helpers.mjs`,
  `cross-tab-channel.mjs` and `firebase-emulator-flag.mjs`, so a first visit
  followed by an offline load lost auth and sync; the two-step verification
  PR added `account-security-core.mjs` to the same gap and found it. Guarded
  by `tests/static/sw-precache-imports.test.mjs`, which follows imports
  transitively for every worker on the site.
- **The pin must MOVE when its file changes**, or an installed worker keeps
  serving the old file from a cache key that still matches. Nothing guarded
  this, and PR #550 (2026-09-15) shipped exactly it: app.js and trip-logic.js
  changed, every pin stayed, and PR #551 half an hour later was a pure pin
  bump. Nothing was red in between, because agreeing with each other is all the
  parity test was asking and the two files still did.

`tests/asset-pin-drift.test.mjs` closes it, on the shape gym-tracker already
uses for `CACHE_VERSION`: content hashes live in a committed fixture
(`tests/fixtures/asset-pins.json`), and a pinned file whose hash moved without
its pin moving fails by name. It also asserts the reverse, so a stale fixture
cannot silently stop comparing anything, and it pins `TP_BUILD` against the
`?v=` on app.js - app.js:22 has always stated that as THE RULE in a comment and
the status panel prints it as "build N", but nothing enforced it.

Bumping a pin means editing index.html AND sw.js (and `TP_BUILD` for app.js),
then running `node apps/trip-planner/scripts/update-asset-pins.mjs` in the same
change.


## "Not found on Google" beside a link that finds it (2026-12-05)

**The report.** The agenda row "growth club - ice bath & sauna" (Krabi) read
"Not found on Google", while its Maps link, a search for `Growth Club Ao Nang
Krabi`, opened the right business (5.0, 709 reviews, Ao Nang).

**Evidence.** One live POST to production `tp-places` (ratings off) with that
query and city Krabi answered `no_match / low_confidence`; the same request
spelled with Google's display name answered `ok`, place
`ChIJ9S9RKbOVUTARYZ3foplW4Cs`, name `growth club - ice bath & sauna`, address
in Ao Nang. So the search worked and the NAME GATE refused Google's answer.
The candidate ID behind the first refusal is not in the response, so "Text
Search returned this same place" rests on the Maps link opening it, not on a
logged ID. Running `matchConfidence` on that name reproduces the refusal for
every area the row can send (Krabi, Ao Nang, none), for two reasons:

1. **Competing discriminator.** The query adds `ao nang` (a locality, but not
   the area city, so not stripped), the name adds `ice bath sauna`, so the
   chain-sibling rule refused it.
2. **Score over the whole name.** Even without (1), the query covers 2 of the
   name's 5 words (0.4, below the 0.5 bar). Google names often carry a tagline
   after a separator, and the query names the business, not the tagline.

**Systemic, not isolated.** Any place whose Google name is `Brand - what it
does` and whose row query is `Brand <locality>` fails the same way, by code.
Nothing about Krabi or this business is special.

**Fix (JUDGE_VERSION j2).** `matchConfidence` now takes the candidate's address
(`addressTextOf`): a QUERY word the address contains is a locality hint, not a
competing name (query side only, so `Starbucks - Patong` still contradicts
`Starbucks Kata`). And a name with a spaced separator (` - `, ` – `, ` — `,
` | `, ` · `, `: `) is matched on its head when the query names ALL of the
head's distinctive words; the competing check still runs on the whole name
first. A hyphen inside a name (`-SUN-`) is not a separator. The j2 bump
retires the stored j1 refusal for this query on deploy; the client's answers
are in memory only, so a reload re-asks. Pinned by
`netlify/functions/tests/tp-places-descriptor-name.test.mjs` (the exact case,
each separator, and five refusals that must survive: chain sibling, partial
head, other branch, locality not in the address, one shared word).

**The label was wrong too.** `placeStateLabel` printed "Not found on Google"
for `low_confidence` (Google returned a place we refused) and `generic_query`
(no lookup was made), as well as for `not_found`. Each now has its own
sentence: `No close match on Google`, `Too general to look up`, and `Not found
on Google` only for an empty search. API failures were never shown this way:
`unavailable` answers are not cached and read "Rating unavailable".

**Correction (2026-12-06).** The tests above first used the address the
owner's Maps PAGE shows. The API returns a different one (next section), so
"every area the row can send" was not proven for the real data, and a row
filed under "Ao Nang" was in fact still refused after #714 merged.

**Remaining limits.** A tagline with no separator (`Growth Club Ice Bath
Sauna`) is still scored over the whole name and refused. Accepting on the head
means a query naming only a brand (`Starbucks Phuket`) accepts `Starbucks -
Patong`, which Google ranked first in that area, where the same name without a
separator (`Starbucks Patong`, 1 of 2 words) is still refused. The area gate
still applies to both.

## Name variants and the area hierarchy (2026-12-06)

**The reports.** After #714 deployed, production still refused three kinds of
row (read from the `trip-planner-places` ID cache, where every refusal is
stored with its judge version):
- `Growth Club Ao Nang Krabi` with the row's city `Ao Nang` (low_confidence);
- `Gold's Gym Hamamatsucho Tokyo` and `Gold's Gym Hamamatsucho` (a real row,
  low_confidence under j2);
- `Baycrest Tokyo Shinagawa`, refused on 2026-12-01 under j1.

**Google's own data, not the Maps page.** A temporary draft deploy of master's
function, with one line returning the Details fields it already reads, showed
(then the deploy was deleted):
- Growth Club's `formattedAddress` is `1380 Village No. 2, Ao Nang
  Subdistrict, 1380, Subdistrict, ตำบล อ่าวนาง อำเภอเมืองกระบี่ กระบี่ 81000,
  Thailand`, and its locality, district and province components are Thai
  script (`languageCode: "th"`), although the request sends `languageCode=en`.
  Google has no English names for them; its Maps page shows English anyway.
  So no address field the API returns contains "Krabi" in Latin letters, and
  the query word `krabi` read as a second business name.
- Gold's Gym's Google name is `Gold's Gym Hamamatsu-cho, Tokyo` (same place
  ID as the refused rows); the row says `Hamamatsucho`. One word split by a
  hyphen became two tokens that matched nothing.
- The Baycrest's current name is `Baycrest Tokyo Shinagawa by
  IHG` and it resolves (ok, verified) with no change. Its cache keys include
  `... ex the harbour` and older `the harbour by baycrest tokyo` rows
  with the same place ID, so the hotel was renamed. The Dec 1 refusal is
  consistent with Google still showing the former name; that name on Dec 1 is
  inferred, not observed. Under the former name the gate scored 2/4 because
  `by` counted as a name word.

**Fix (JUDGE_VERSION j3).**
- `alignCompounds` (tp-places-match): up to three adjacent tokens whose
  concatenation is a token on the other side are merged into it, and whole
  names are also compared with spaces removed. Only spellings that exist on
  the other side merge, so `Hamamatsucho` vs `Harajuku` still refuses.
- `by` joins the connector words (`Courtyard by Marriott`, `... by BCH`).
- **Area hierarchy.** The client's Nominatim geocode (English,
  `addressdetails=1`) now keeps `admin` (district, province and so on; for
  `Ao Nang`: `Mueang Krabi District`, `Krabi Province`). `placeLookupFor`
  sends them, plus the day's city when the row names another place, as
  `areaNames`; the name gate reads them as search hints like the city. They
  are never sent to Google and not part of the cache key; the refusal
  signature carries a 12-character hash of them, so a refusal reached without
  them is re-judged once they arrive. A geocode cached before `admin` existed
  is refreshed once (queued, one a second) by the first lookup batch that
  names that city.
- Guards that still refuse: chain siblings, a different branch whose city is
  in the hierarchy (`Starbucks Kata` vs `Starbucks - Patong` with `Phuket
  Province` as a hint), joined words that spell nothing on the other side.

**Limits.** With no area at all (only context-free one-off lookups send
none), an address that names its province only in a non-Latin script cannot
tell the gate the query's province word is a place, so it refuses. A locality
the query names that is BELOW the row's city, absent from a non-Latin
address, and not one of the trip's own place names is still unknown.

## Item notes keep their structure (2026-12-06)

**Report.** A gym ranking pasted into an item's notes (sections `#1 GOLD'S GYM
HAMAMATSUCHO TOKYO`, `- Distance: ...` fields with wrapped lines, a
`Directions:` list of long Maps URLs) showed as one wall of text.

**Root cause (rendering only).** Storage, the JSON import (`sanitizeItem`),
the agenda import (`clampStr(...).trim()`) and the edit form all keep every
`\n`. The row printed the text through `linkify` into a `<span>` with no
`white-space` rule, so HTML collapsed every line break and blank line.

**Fix.** `parseNote` (trip-logic, pure data) wraps `parseMarkdown` and adds the
plain-text habits people type: an unindented `#1 ...` line or a line whose lead
(before any parenthesis) is in capitals is a section heading; a short line
ending in a colon labels what follows; `Label: value` at a line or list-item
start shows a bold label; a bare URL shows as what it opens (`describeLink`:
`Directions to <destination> (<mode>)`, `<query> on Google Maps`, or the host
and path), with the full URL as target and tooltip. `noteHtml` (app.js)
escapes every string, and only http(s) links exist in the parse. Emphasis no
longer pairs across lines (found visually: `window.__x` on two lines lost its
underscores). `isLongDetails` also clamps notes of more than four lines. The
styles are pinned under `.trip-planner-app .det-text`, because main.css gives
`p`/`ul` 2rem margins, lists no bullets and `b`/`strong` a #555 that vanishes
on the dark surface. Stored notes are never rewritten. Pinned by
`apps/trip-planner/tests/item-notes.test.js` (the owner's note verbatim as a
fixture).

## A whole agenda in one paste (2026-11-29)

**What production did.** "Add the AI's reply" (`handleAssistPaste`) ran
`extractTripActions`, which recognises ONE shape, `{"tripActions":[...]}`.
Everything else (a Trip Planner export, a bare item list, `{"items":[...]}`)
produced zero actions and was appended to the thread as prose (a 41 KB export
became one chat message). A recognised reply became one card per action,
accepted separately. Measured on `master`: one press on the 19-item Kyoto reply
stored 0 items.

**The pipeline now.** `findAgendaPayloads` (whole text, fences of any tag,
balanced JSON in prose) -> `combineAgendaPayloads` -> `agendaNeedsReview`
(a `group` or an `update`/`remove` keeps the card flow) -> `planAgendaImport`
-> `applyAgendaImport`, which builds items through the file import's own
`sanitizeItem` and commits them in ONE `save()` (one undo step; a failed write
restores the previous `items` array). The summary is recomputed on input
(200 ms debounce) and again at the press, never trusted from the preview.

### What the owner review of round one found, and what each became

Round one held conflicts and out-of-range items back and imported the rest,
called that atomic, trusted every pasted `booked`/`cost`/`confirmation`, cut
details at 500 characters with a collapsed note, and could delete on a date
whose only entries were held back. Each is fixed by design, not patched:

- **No partial import without approval of that exact outcome.**
  `planAgendaImport` returns `ready`. Invalid input blocks everything. Exact
  duplicates are skipped without asking. Anything else left out (conflict,
  possible duplicate, outside the trip's dates) or shortened adds a line to
  `approvalRequired`, and the import waits for the "Add the rest anyway" box.
  The tick stores `agendaApprovalKey(plan)` (which items are left out, which
  fields are cut); the press recomputes the plan and only a matching key
  counts, so an approval never carries over to a different outcome. A refused
  press adds nothing, files no undo step and writes nothing. The summary's
  `finalCount` is what is stored (the browser suite compares them).
- **AI agenda vs trusted restore.** A paste cannot prove where it came from,
  so the default is "AI agenda": `booked` lands as `to-book`, a `cost` becomes
  `estCost` (both given: the estimate wins and the other price moves into
  details), a `confirmation` moves into details as "not verified", and `place`,
  `payment`, `paidBy`, `splitAmounts` are left out, each change listed. Only a
  payload in the app's own export shape offers the "This is my own Trip
  Planner export" box, which keeps every field (`opts.trusted`).
- **Replace never deletes without inserting.** A date is replaced only when
  the import puts something on it (a new item, or an exact duplicate standing
  for one already there). An existing item that a held-back entry points at
  (the stay a new stay overlaps, the leg a flight may duplicate, the item a
  possible duplicate may be) is never removed.
- **A reused id never reaches outside the import's scope (round 3).** Add only
  never modifies anything: a reused id is a conflict. In Replace, an unbooked
  plan of the same type on one of the import's own dates is replaced; one on
  ANOTHER date would be moved, which is held (`moves`) until its own "Move it"
  box is ticked (`allowMoves`); a protected item or a change of type is a
  conflict no box overrides; and a second entry claiming an id already claimed
  in the same paste is a conflict that does NOT protect the item, or the first
  entry's replacement went in beside the original (found by its unit test).
  Replacement is by START date: an overnight import does not reach into the
  next date, and an existing item spanning dates is judged by where it starts.
- **Details are 5,000 characters, app-wide** (`DETAILS_MAX`: form maxlength,
  `sanitizeItem`, both assistant paths; repair keeps up to `DETAILS_STORE_MAX`,
  10,000, so a note joined after an old copy rewrote it is never cut). The 500
  had no recorded reason: sync chunks values at 128K characters, the shared
  assistant already trims details to fit its own request cap
  (`fitAssistContext`), and the ICS/CSV writers take any length. Storage is the
  real ceiling (localStorage, about 5M characters per origin in Chromium), and
  a write that does not fit fails atomically with a message. The other caps
  (title 120, location 80, cost note 80, maps query 200, confirmation 40) stay:
  they match the form and the layouts. Over any cap, the summary quotes the
  exact text that would be lost and the import needs approval.
- **Old copies of the app can no longer cut long notes (round 3).** Build 88
  and earlier cap `details` at 500 in `repairItemFields` on EVERY boot and
  every delivery and write that back, which the sync engine accepts as an
  ordinary newer write; and their item form rebuilds the item from known
  fields (`trip.items[idx] = it`), dropping any new item field. So a note over
  500 is STORED split (`packDetailsForStorage` / `unpackDetailsFromStorage`):
  the first 500 on the item (never ending on whitespace, because the old form
  saves `details` trimmed; never splitting a surrogate pair) and the rest at
  TRIP level in `detailsOverflow: [{id, head, rest}]`, where `head` is a hash
  of the part it continues. Old code edits trips in place and keeps unknown
  trip keys, so the overflow survives its boots, deliveries and item edits.
  New code packs at every storage write (`serializeDb`: save, the saved-state
  marker the change handlers compare against, undo/redo restore) and unpacks
  on load; matching is by item id, then by head hash (an old copy's
  duplicated trip or item). If an old copy REWROTE the visible part, both
  texts are kept (the continuation joined below a label) and a toast says so.
  An old export (split) imports whole by file or paste. Verified against the
  REAL build-88 source (`tests/fixtures/legacy`, `tests/legacy-long-notes.test.mjs`:
  boot, delivery, edit of another field, rewrite, duplicate trip, delete, an
  old tab watching) and over real sync (below). What stays possible: an old
  copy SHOWS only the first 500 characters, and a trip duplicated, exported or
  shared from an old copy carries the split form those copies understand.
- **The bug the cross-version test found.** The rewritten-note counter was
  declared after the first `loadDb()`; the reference threw inside `loadDb`'s
  catch, which answers an EMPTY db, and boot saved a fresh "My trip" over
  every trip. Fixed by declaration order, and the join is now isolated:
  if it ever throws, the stored value is used as stored and its overflow is
  carried back out unchanged. Pinned by the rewrite test (it fails on the old
  order).
- **Possible duplicates are decided one at a time (round 3)**: each has its
  own "Add it as a separate item" box (`addPossible`), so a legitimate second
  visit goes in under its own name and the others stay held. The approval key
  covers the trip id and a hash of its items as well as the mode, the trust
  choice and every per-item decision, so a change anywhere asks again.
- **Duplicates in two tiers** (`agendaMatch`). Names are compared with the meal
  prefix, accents, case, "&"/"and", punctuation and spaces removed. Exact (skip):
  same type, date, city and start (or no start), and the same name, place ID
  or maps query. Possible (hold, show, ask): same type, date and city, an
  overlapping or within-60-minutes time, and one name inside the other, the
  same maps query or place, or coordinates within 150 m. Repeat visits (another
  day, or later the same day with no overlap) match nothing. Run-together
  containment ("Kinkakuji" in "Kinkaku-ji Temple") never applies to a name
  with a digit: the 2,000-item test caught "Stop 10" inside "Stop 100".
- **Scheduling, said before anything is added** (`agendaScheduleCheck` in
  app.js). The app's own `computeIssues` runs on the trip as it would be and
  only the warnings the import ADDS are listed. `agendaScheduleClashes`
  covers what that panel does not: spans that overlap, and anything timed
  during a flight or train, in absolute minutes so an overnight leg covers the
  right hours (identical start times are left to the panel's own warning).
  Opening hours are judged only from Google data this session already holds
  (`placesCache`), with no lookup. From coordinates the device already holds
  (`placePoint`: a resolved place, the venue cache, the geocode cache), a stop
  the travel alone cannot reach (`impossibleHops`, the assistant cards' own
  check) and a stop over 150 km from that night's stay on a day with no
  flight or transport are listed as straight-line estimates. Everything else
  is stated as "not checked". "Check rating" is what fetches a place's Google
  hours: it paints them on that Days-view activity row only, for its own date,
  for the session; Timeline rows never show hours.
- **The copy prompt is generated, not written.** `assistImportFields()` and
  `assistImportFormat()` read `AGENDA_TYPES`, `MEAL_META` and
  `AGENDA_TEXT_CAPS`; a test holds every offered field against `AGENDA_FIELDS`
  and imports the prompt's own worked example. On the copy tier the picker
  asks for ONE agenda (`buildPlanRequest(..., { agenda: true })`, package
  mode `'agenda'`: no groups mechanic, no option counts, no `cost` schema),
  because its reply is imported rather than picked from. The other two tiers
  keep their option contract and the server prompt is unchanged.

### Earlier decisions that still hold

- **Fresh ids always.** AI ids ("1", "2") would collide across unrelated
  imports. A pasted id matching an existing item with different details is a
  conflict in Add only (which never modifies) and a replacement in Replace.
- **Conflicts with bookings are detected, not trusted to the prompt**: AI
  agendas routinely restate the traveller's flight under another title.
- **The trip never silently grows**: items outside its current dates are held
  unless ticked, because the trip's dates are derived from its items.
- **Overnight**: an activity, local leg or note ending at an earlier clock
  with no end date gets `endDate = startDate + 1` (noted). Flights and transport
  keep what they were given (a same-day earlier landing is a time zone). The
  real export holds Zojo-ji 22:00 to 01:30 with NO end date, which the old card
  path stored; existing items are never rewritten.
- **Ambiguity is refused**: identical repeated blocks collapse, blocks on
  disjoint dates join, blocks sharing a date are refused, unreadable JSON next
  to readable JSON blocks the import, a backup of several trips is refused.
- **The card flow stays one press away.** The first full browser run of round
  one failed 44 checks in seven suites that inject replies through the paste
  box and expect cards. **Review one by one** (`#assistPasteReview`) runs the
  old path unchanged and those suites press it.
- **No network on the bulk path**, so no Places quota is spent.
- **Limits**: 3,000,000 characters and 2,000 items, far above a 40-day trip at
  15 a day. A truncated payload stops the bare scan after 50 unterminated
  brackets.

**Real sync, against the emulators.** Round 3 verified by hand (23 of 24
checks) that an import reaches a second device whole (a 3,540-character
note), build 88 receives it and keeps the overflow through its repair and an
edit through its own form, Undo and Redo cross devices, sign-out and sign-in
keep everything, and an offline import reads "Offline", never "Synced". The
one failure was the shared engine's offline-replay overwrite, which round 4
fixed in the engine and in `firestore.rules`; the account, the fix and the CI
suite that now covers Trip Planner imports against stale devices
(`npm run test:sync:emulator`) are in the root `FINDINGS.md`, "Sync writes are
revision-checked". Concurrent edits to the same trip on two devices are one
record (`trips`) to the engine: the cloud's version stays live and the late
device's version is its recovery copy, with Download the saved copy; Import
JSON reads that file.

**Found on the way.** `sanitizeItem` and `repairTrips` tested
`TYPE_META[raw.type]` / `STATUS_META[raw.status]`, which are truthy for
`"constructor"`, `"toString"` and `"__proto__"`; both now use own-property
checks, and the ignored-field tally is a Map for the same reason.

**Traps.** main.css hides every radio and checkbox and paints `<strong>` #555,
so the summary restores both under `.trip-planner-app .af-summary`. An error
toast sits over the panel's buttons at 1280 px, so a refused press is
explained beside the approval box and focuses it instead (the coordinate
click in the browser suite hit the toast). The prompt guard in
`trip-logic.test.js` bans "at most N" anywhere in a package, so limits read
"120 characters or shorter". An e2e that pastes twice must clear the box and
wait for the summary to hide, or it reads the previous summary through the
debounce. In the e2e helpers, `evaluate` of an async probe returns the
unawaited promise; use `evalAsync`.

**Tests.** `tests/agenda-import.test.js` (pure logic), `tests/agenda-import-app.test.mjs`
(the real app.js in the harness), `tests/legacy-long-notes.test.mjs` (build 88
and the new build on the same storage), `tests/acceptance-files.test.mjs` (the
owner's acceptance files and the copied prompt), `e2e/agenda-import.mjs` (the
real paste in Chrome at 390, 768, 1280 and 1440). `tests/app-harness.mjs` can
boot build 88 (`legacySources()`) and records clipboard writes. Fixtures: `tests/fixtures/synthetic-40-day-trip.json`
(a synthetic trip), `tests/fixtures/acceptance/kyoto-2027-10-21-22-reply.txt` (10
items on Oct 21, 9 on Oct 22) and `tests/fixtures/ai-replies/` (hand-written
Claude-, ChatGPT- and Gemini-style replies and a fabricated-booking reply; not
captured from live services, see its README), plus `tests/fixtures/acceptance/`
(the owner's acceptance files, see its README) and `tests/fixtures/legacy/`
(build 88's app.js and trip-logic.js, gzipped). An ad-hoc mutation run of 26
mutations of the planner was killed in full.

## The page carries its own explanation now (`.app-about`)

Measured on production before 2026-09-04, this page rendered almost nothing but
interface labels to a crawler, because the differentiators that make someone choose this over Wanderlog or TripIt - no account, nothing uploaded, night coverage, collision and gap warnings - all existed only inside `hidden` modals, which Google discounts and a first-time visitor never opens. Nothing on it said what the app was for,
so nothing could match a search for one. It now carries a 289-word
`.app-about` block below the app UI: shared styling lives in
`assets/css/main.css` and inherits colour from the app, so the block picks up
this app's palette rather than imposing one.

The block belongs on the app page itself, not on a separate "about" URL beside
it - that shape is a doorway page and it splits link equity across two URLs.
A first draft of that copy over-promised against `privacy.html`, which is binding: it implied nothing ever leaves the device. The assistant and the venue-ratings lookup DO send trip contents to Google, and the block now says so. Check new marketing copy against privacy.html the way code is checked against it.

## Architecture facts that bite

- **Two files, one contract.** `js/trip-logic.js` is pure and DOM-free
  (`window.TripLogic` + CommonJS for `node --test`); `js/app.js` owns DOM,
  storage, network. Anything computable belongs in trip-logic so it can be
  pinned by tests. app.js destructures ~120 names from TripLogic at the top;
  a new export must be added there to be usable.
- **`save()` is the single write choke point.** It writes localStorage FIRST,
  then books undo history, keyed on `JSON.stringify(db.trips)` (not the whole
  db) so trip switches are navigation, not undo steps. `outsideHistory` saves
  (repairs, `ensureTrip`, packing seed) move the baseline without an undo
  step. Every new mutation path must go through `save()` or it is invisible
  to undo, sync and the quota banner.
- **Versioned asset pins are load-bearing.** `TP_BUILD` in app.js must equal
  the `?v=` on `js/app.js` in BOTH `index.html` and `sw.js` PRECACHE, and any
  change to sw.js's precache list needs a `CACHE_VERSION` bump or old entries
  are never evicted. `styles.css?v=` and `trip-logic.js?v=` follow the same
  rule (index.html + sw.js in step).
  **Nothing checks that a pin MOVED when its file changed.**
  `tests/sw-precache-completeness.test.mjs` only proves index.html and sw.js
  agree with each other, so an edit to app.js or trip-logic.js with every pin
  left alone is green everywhere. PR #550 (2026-09-15) shipped exactly that
  and was caught only at deploy time, by comparing the live `?v=53` with the
  diff; the bump went out as a separate PR before production. It matters twice
  over when a change MOVES a name between the two files (#550 moved
  `placesPauseReason` into trip-logic.js): an installed worker keeps serving
  the old pair, and any path that pairs a new app.js with an old trip-logic.js
  destructures `undefined`. Bump both pins, TP_BUILD and `CACHE_VERSION`
  whenever either file changes.
- **The trip db schema has no version migrations** - `repairDb()` normalizes
  on load instead (types, statuses, money via `parseMoney`, `order` bounds,
  currency stamps, and since 2026-08-22 every string/clock/enum field a
  renderer reads without checking: see `repairItemFields`). New fields must be tolerated absent forever; never write
  a migration that rewrites items destructively.
- **A shared view owns the screen, not the data.** Entering shared mode
  replaces `db` with the stranger's trip and `save()` returns false, and both
  reconcile listeners stand down so a remote change cannot overwrite what the
  visitor is reading. It therefore holds NO copy of the visitor's own db:
  `importSharedTrip` re-reads storage (`loadDb` + `repairDb` + history reset,
  the same handling a remote merge gets) and pushes the imported trip onto
  THAT. The old `realDb` snapshot was taken on entry and written back on
  import, so anything saved meanwhile - another tab, or this device's own sync
  applying a merge - was published over and gone, with nothing to undo from in
  the tab that made the edit. Never reintroduce a parked copy of the db;
  storage is the owner for exactly as long as the view is not.
- **Closing a control in the shared view means closing the FUNCTION, not only
  hiding it.** The phone More menu proxies a programmatic `click()` to toolbar
  controls, and a `display:none` button still fires on a programmatic click (a
  disabled one does not), so the assistant and the whole-trip shift stayed
  reachable on every shared link until 2026-09-13 (audit T-4): "Add to trip"
  painted an item that existed nowhere, and each message spent the site's
  shared assistant quota on a trip the visitor cannot edit. `openAssist`,
  `sendMessage`, `acceptProposal`, `openShiftModal` and the visa checker's add,
  remove and reminder writes refuse in shared mode, and CSS hides the matching
  More menu rows and the add-a-country field. Pinned by
  `tests/shared-view-writes.test.mjs`.
- **Share links are code**: the whole trip rides deflate+base64url in the URL
  fragment. `slimTripForShare` is an explicit field allowlist; essentials,
  packing, documents and passport data stay out BY that allowlist, so adding
  a trip-level field means deciding its share/export story at the same time
  (see the table in README's import/export rows).
- **Provider split is deliberate**: Nominatim = one-shot geocode only (policy
  forbids autocomplete; 1 req/1.1s serialized queue in `pumpGeo`, now with
  in-flight dedup), Open-Meteo geocoding = city typeahead, Photon = hotel,
  venue and activity typeahead plus venue coordinates, bundled OurAirports
  table = airports (offline). Never move a lookup between providers without
  re-reading their usage policies. The quotes that decide it, so a future
  session does not re-derive them (all re-verified 2026-08-18):
  - **Photon** (github.com/komoot/photon, and photon.komoot.io itself): "You
    are welcome to use the API for your project as long as the number of
    requests stay in a reasonable limit. Extensive usage will be throttled or
    completely banned. We do not give guarantees for availability and reserve
    the right to implement changes without notice." Plus: "If you have a larger
    number of requests to make, please consider setting up your own private
    instance." No key, no stated commercial restriction, `Access-Control-Allow-Origin: *`
    observed on the live service, and `Cache-Control: max-age=3600` on its own
    answers. There is NO published request-per-second number, which is exactly
    why every Photon caller in this app is bounded by construction rather than
    by a limit to aim at: 3-character minimum, 320ms debounce, abort-in-flight,
    a per-query+city memo cache, and the distance top-up's separate ceilings
    (2 concurrent, 6 per repaint, 40 per session).
  - **Nominatim** (operations.osmfoundation.org/policies/nominatim/): auto-complete
    search "is not yet supported by Nominatim and you must not implement such a
    service on the client side using the API", it is listed under "The following
    uses are strictly forbidden and will get you banned", and the absolute
    maximum is "1 request per second". That is the whole reason two other
    providers exist here.
  - **Overpass** (dev.overpass-api.de/overpass-doc/en/preface/commons.html):
    lists "Setting up an app for more than just OSM mappers and relying on the
    public instances as backend" among the things not to do. So the one thing
    Photon cannot answer - "find me a museum NEAR here", a category search
    rather than a name search - stays unanswered rather than answered against a
    service that has asked us not to. Rejected on policy, not on capability.
  - The OSM data itself is ODbL and is credited on the page (the attribution
    block names OpenStreetMap, the licence, Nominatim and Photon); the Photon
    software is Apache-2.0, which is irrelevant to using the hosted instance.
- **Every provider origin has to be in the site CSP** (`connect-src` in
  `netlify.toml`, the only place a CSP is defined - no `_headers` file, no
  `<meta http-equiv>`, no generated copy). The policy ships as
  `Content-Security-Policy-Report-Only`, so a missing origin does not break
  the app: it logs a console violation and works anyway. That silence is why
  three of this app's own origins - `photon.komoot.io` (hotel picker),
  `api.open-meteo.com` (near-term forecast) and
  `geocoding-api.open-meteo.com` (city typeahead) - were still missing on
  2026-08-18, the second time this list drifted after the 2026-07-20 audit.
  `tests/static/csp-connect-src.test.mjs` now parses that header and fails
  when a browser fetch origin is not covered, in both directions (header
  trimmed, or a new fetch origin added without the header). The three
  Open-Meteo products are three separate HOSTS behind one brand and are listed
  one by one; `*.open-meteo.com` is explicitly rejected by the test.
- **A repeated CSP console warning is not a repeated request.** Chromium fires
  `securitypolicyviolation` (and logs the console line) TWICE per blocked
  request under a report-only policy - measured at exactly 2:1 on 2026-08-18,
  1 request -> 2 reports, 4 requests -> 8 reports. On top of that, the place
  combobox legitimately queries once per keystroke that survives its 220ms
  debounce, so typing "Kyoto" is four DIFFERENT queries (`Ky`, `Kyo`, `Kyot`,
  `Kyoto`), each aborting the one before. Before "fixing" a duplicate-looking
  warning, count `Network.requestWillBeSent` URLs: the app already caches per
  query key and aborts in flight, and there is nothing to dedupe.
- **Google Places legal lines** (re-derived field by field against the LIVE
  terms 2026-09-06; earlier checks 2026-07-20 and 2026-08-17 agreed). Place IDs
  cacheable indefinitely, lat/lon cacheable for 30 consecutive CALENDAR days -
  held as **29 x 24h** (`trip-planner:venuegeo:v2` cap 300, and the item's own
  `place` record), because a full 30 x 24h from any start time after midnight
  spans thirty-ONE dates and is over the line; see "The two 30s" below - and
  **nothing else at all**: names, ratings, review counts,
  addresses, opening hours, types and the Maps URI are never stored. The
  server's rating layer was found still persisting `pd:` details blobs (unread,
  unbounded); the CODE was removed 2026-08-13 but 201 stale `pd:` blobs were
  still sitting in the production store on 2026-08-17 and had to be purged
  separately. Removing a cache is two jobs: the writer and the data.
  The sources, quoted, so a future session does not have to re-derive them:
  - Maps Platform ToS 3.2.3(b): "Customer will not cache Google Maps Content
    except as expressly permitted under the Maps Service Specific Terms."
  - Maps Platform ToS 3.2.3(a): "Customer will not: (i) pre-fetch, index,
    store, reshare, or rehost Google Maps Content outside the services; ...
    (iii) copy and save business names, addresses, or user reviews". Names and
    addresses are named OUTRIGHT here, not merely left out of an exception.
  - Service Specific Terms 14.3 (Places API, Legacy and New): "Customer may
    temporarily cache latitude and longitude values from the Places API for up
    to 30 consecutive calendar days, after which Customer must delete the
    cached latitude and longitude values." Section 14 grants no other caching
    permission of any kind.
  - General Service Terms A.3 (Google ID Caching): place_id may be cached; the
    Places policies page says so too ("You can therefore store place ID values
    indefinitely").
  **The omission is deliberate, and SST 16.2 is the proof.** One section past
  Places, the Pollen API gets a TABLE of per-content caching periods (365 days
  for today's forecast, 24 hours for forecasts and heatmaps). Google writes
  field-level caching grants when it means them; for Places it wrote one, and
  it covers lat/lng. So do not re-litigate this as a product trade-off - the
  answer is not a TTL, and the sweet spot people reach for (days) does not
  exist. `RATING_TTL_MS` is 0 and stays 0. Holding a response in memory to
  paint the elements that asked for it is not caching (the DOM holds the same
  rating); writing it anywhere that outlives the request is.
  **What this leaves free to optimise** is everything that is NOT Google Maps
  Content: our own query string, our own verdict about it, and the place ID.
  That is exactly what the rejection tombstone stores (below), and it is why
  its TTL is an engineering choice while the two above are not.

## The billed call: one per PLACE, and never twice for the same refusal

Two measured defects, both found on 2026-09-06 by driving the real pipeline
(`resolveQueries` with injected spies) rather than by reading it. Both were pure
waste: neither changed a single answer, both charged for it.

**1. One venue, one place, three bills.** A day plan names the same venue in
more than one voice - "The Mango Garden", "Mango Garden restaurant", "The Mango
Garden, Ko Phi Phi". The client dedupes on ITS key before sending, which catches
the same string twice and misses this entirely: three keys, three free ID
searches, all three resolving to one place ID, and then **three** Place Details
calls at the Enterprise SKU. $0.06 for one rating.

`resolveQueries` now shares one in-flight Details promise per place ID for the
length of the request. The joiners still run their own gates over the shared
response - two queries can resolve to one place and be judged differently,
because the gates read the query text and the meal slot, not just the place. It
caches nothing and stores nothing: it lives exactly as long as the response
object it feeds.

**The claim moved with it.** The budget slot used to be taken before the free ID
search, i.e. before anyone knew whether the query would need one. Two spellings
took two slots to make one call, and in a partially granted batch the second
slot came out of a DIFFERENT venue that then had to answer `unavailable`. The
claim now sits against the billed call, so a slot means exactly one Place
Details request. The price is that a batch which runs out of budget mid-way
still finishes its free searches - the unlimited $0.00 Essentials SKU - and a
batch granted nothing never reaches the pipeline at all (the handler 429s first).

**2. A refused candidate was re-bought on every request, forever.** This is the
worse one. When a candidate was rejected by a gate, the pipeline cached the
REJECTED place ID and nothing else. So the next request skipped the free search,
went straight to Place Details for a candidate we already knew we would refuse,
paid $0.02, and answered `no_match` again - once per page load, for the thirty
days of the ID TTL. Measured: one wrong-area venue, one billed call per request,
with no expiry that would ever stop it.

The entry now also carries the verdict: `{ placeId, at, rejected: [...] }`, where
each rejection is `{ reason, sig, at }`. Nothing in that is Google Maps Content -
the key is our own query, the reason is our own word, and the place ID is the one
value SST A.3 lets us keep indefinitely - so **the TTL here is an engineering
choice, not a legal one**, which is the opposite of the two TTLs above it.

Three things make a seven-day window safe rather than merely cheap:

- **The signature.** `idCacheKey` carries the query and a COARSE area (city, or
  the point to ~11 km). The gates also read the meal slot and the exact
  point/radius, which it does not. A verdict is only replayed when those match,
  so a venue refused as the wrong KIND for breakfast does not answer for a
  traveller who named no meal, and a re-anchored day is re-judged.
- **`JUDGE_VERSION`, and a test that will not let you forget it.** The version
  rides in the signature, so changing a gate (`matchConfidence`, `verifyArea`,
  `typeMismatch`, `judge`) retires every stored verdict on deploy. **Bump it
  whenever a gate changes its mind.** Without it the choice would be between
  paying to re-learn the same refusal every day and shipping a gate fix that
  takes a week to reach a traveller - and the Ko Phi Phi round is exactly the
  case that matters, where a bad anchor made the gates refuse every correct
  venue in a region.
  That used to rest on one human remembering, and a forgotten bump is SILENT:
  no test fails, nothing looks wrong, and travellers keep seeing a refusal the
  current code would not reach. `tests/tp-places-judge-version.test.mjs` now
  hashes `tp-places-match.mjs` plus `judge()` (comment-only lines stripped, so
  prose churn is free) and fails with instructions if either moves. Verified
  2026-09-07 to fail on a real gate change (`AREA_MAX_KM` 150 -> 200, and a
  reason string inside `judge`) and to pass on pure comment edits. Scope is
  deliberately narrow: the rest of the lookup module is caching and budget work
  that changes for reasons a verdict does not care about, and including it would
  make the check fail so often that people would learn to ignore it.
- **Three signatures per entry, newest first.** One slot thrashed: the same
  restaurant arrives as a food candidate carrying a meal slot and as a plain row
  carrying none, and the two overwrote each other turn by turn, so every other
  request paid to reach a refusal it had already reached.

`unrated` is deliberately NOT tombstoned. It is a successful resolution that
happens to have no star, it carries the identity, coordinates and hours the
client needs, and replaying it as a bare tombstone would blind the rows that
depend on them. It is also the one negative result whose content is genuinely
Google's ("this place has no rating") rather than ours, so the compliance
argument for storing it is weaker than for a gate verdict, and the saving is
small.

**What did NOT change, having been checked:** the field mask is already optimal
(every field in it below the Enterprise tier the rating forces rides free, so
trimming `displayName` or `types` would save exactly $0.00); the client's session
cache is already correct on stale-on-error (an `unavailable` result is never
written, so a previously painted rating survives a later Google failure, and a
failed first lookup fabricates nothing); and no cross-request rating reuse is
available at any price, because the terms forbid the storage it would need.

## The two 30s, and why only one of them is 30

Two numbers in this app were both "30 days" and they answer completely different
questions. Conflating them is how the wrong one gets changed.

**The query -> place ID mapping (`PLACE_ID_TTL_MS`, 30 days, unchanged).** Not a
storage limit - SST A.3 permits a place ID indefinitely, and the ID stamped on an
itinerary item genuinely never expires. What expires here is our INFERENCE that
a piece of free text, in an area, means that place. That stops being true in
ways a stored ID cannot notice: a different business takes the same address with
a NEW place ID, a second branch opens and the query now names it better, a venue
closes while Google keeps serving the entity, a name changes, an ambiguous query
becomes resolvable. Re-searching is the only fix for any of them.

Why not lengthen it, given Google would allow it? **Because it buys nothing.**
Measured 2026-09-06: a hot mapping and a cold one both bill exactly ONE Place
Details call on the next request. This TTL moves only the Text Search, which is
the free unlimited Essentials (IDs Only) SKU; the billed call happens either way
because a rating may not be cached. Lengthening it is a pure loss - no money
saved, a strictly wider stale-inference window. It is also 12x more often than
Google's own guidance asks (place-id docs: "Place IDs may change over time",
refresh those older than 12 months, free), so there is no compliance pressure in
the other direction either. Pinned by a test that asserts billed spend is
identical hot and cold.

**The coordinate window (`VENUE_TTL_MS` and `PLACE_RECORD_TTL_MS`, now 29 days).**
This one IS a legal limit, and it was quietly one day over. SST 14.3 grants "up
to 30 consecutive calendar DAYS". A calendar day is a date, not a 24-hour
period, and the two are not the same measurement: an entry written at 23:00 on
1 January and held a full 30 x 24h is still served at 22:59 on 31 January, by
which time it has existed on **thirty-one distinct dates**. Only an entry
written exactly at midnight stayed inside the grant. 29 x 24h is the largest
window that cannot exceed it from any start time - 1 January to 30 January is
exactly thirty dates, the whole allowance and not one date more.

The day costs nothing: these coordinates arrive free on the Places call the
ratings already pay for, so an entry expiring a day earlier is re-seeded by a
lookup that was going to happen anyway. Both stores take the same boundary, and
`tests/trip-logic.test.js` now enumerates the actual dates a window can touch
rather than trusting the arithmetic.

**The split to keep in mind:** an item's saved place keeps its `id` for ever and
loses only its `lat`/`lon` on that schedule (`normalizePlaceRecord`). Identifier
and coordinate have different rules and must never be given one lifetime.

## Sync model (and its sharp edges)

- One synced key for the whole planner (`trip-planner:v1`) plus the time,
  distance and temperature preferences, through `sync-system/`. Since
  2026-09-05 the engine orders writes by revision, resolves a disagreement
  with a three-way merge, keeps the losing side as a recovery copy under
  `shevato:sync-conflict:*` and raises a conflict notice (root FINDINGS). For
  THIS app that merge works on the top-level keys of `{version, activeTripId,
  trips}`, so `trips` is ONE value: two devices editing different trips
  concurrently still cannot both keep their edits, but the lost side is now
  recoverable and announced instead of silently gone. A per-trip merge would
  need the trips stored as a record collection, which this schema is not.
  Softening on the receive side: db reload, undo-history reset, and dialogs
  stay open while every SAVE path re-checks its target by id (next bullet).
- **A dialog writes to the trip it was opened for, or to nothing (2026-09-13,
  audit T-1).** `ui.editingId` (items) and `ui.tripEditId` (trip settings)
  were the first guards and `ui.packingTripId` followed on 2026-08-22, while
  the rest still read `activeTrip()` at the moment Save was pressed:
  essentials, shift (whole trip, and one item, whose missing anchor closed the
  dialog in silence), copy day, visa (add or remove a country, add a
  reminder), the item form's ADD path, and accepted proposal cards, where the
  booking reader's cards had no guard of any kind. After a delivery that
  switched the open trip, or deleted it, each of those saved onto a bystander
  trip. They all go through `tripForWrite(id, overlay)` now: the id is pinned
  when the dialog opens (a proposal card carries `data-trip-id` from the render
  that validated it) and resolved at the write, and a trip that is gone refuses
  with "That trip is no longer here, so nothing was saved" and writes nothing.
  A new dialog that writes to a trip uses it too. Pinned by
  `tests/dialog-trip-pins.test.mjs`, which drives the real app.js (see Testing).
- **Which trip is open is device-local navigation (2026-09-13, audit T-2).**
  It used to be `activeTripId` inside the synced value, so any save on another
  device silently switched the trip on this screen (which is also what made
  the wrong-trip writes above reachable without any deletion), and every trip
  switch was itself an upload. The page now holds `openTripId`, remembered
  under `trip-planner:open-trip`, which is deliberately NOT in
  app-sync-init.js's key list (the engine queues only registered keys). When
  it is unset or names a trip that is gone, `openTripFallback()` takes this
  device's last choice, then the synced `activeTripId`, then the first trip: a
  device with no choice of its own opens the trip the value names, and a
  device whose open trip is deleted elsewhere moves and says so ("The trip you
  had open was deleted on another device"). Receiving a value never writes the
  synced key. Compatibility is why `activeTripId` is still in the value: copies
  of the app from before this read it, and their `ensureTrip()` rewrites a
  missing or dangling one on receipt. New code leaves it exactly as it arrived,
  so it never moves an old-code device and ignores what one writes there, and
  `save()` repairs it only when it names no trip. Tabs of one browser no longer
  follow each other's switches either: the key only decides the NEXT page load
  on the device. Never add `trip-planner:open-trip` to the synced list, and do
  not drop `activeTripId` from the value while a pre-2026-09-13 copy can still
  be running. Pinned by `tests/open-trip-device-local.test.mjs`.
- Same-device multi-tab (esp. signed out) is covered by a foreign-change
  handler (added 2026-08-13 as a raw `storage` listener) that mirrors
  remote-merge handling. The `localStorageSync` event only fires signed-in
  after a Firestore flush.
- **A foreign-change handler MUST NOT WRITE.** Since 2026-08-22 the handler
  is registered through `ShevatoTabSync.watch` (`sync-system/tab-sync.js`,
  loaded before app.js and precached by sw.js), whose contract is exactly
  that, and whose guard blocks and logs any write that slips through. The
  raw listener is kept only as the fallback when the helper did not load.
  What it cost before: tab A deleted its last trip, tab B's handler ran
  `ensureTrip()` and SAVED a fresh "My trip", that write fired `storage`
  back into A, and A's handler wiped the undo history holding the deleted
  trip. The confirm promised an undo the app could not keep whenever a second
  tab was open. `ensureTrip(persist)` now takes a flag: the observing tab
  calls `ensureTrip(false)` and renders its floor trip in memory only (the
  first real edit there saves it like any other), and `repairDb(true)` skips
  its write-back for the same reason. Pinned by `e2e/audit-2026-08.mjs`
  block A (two pages: delete the only trip in A, storage still holds exactly
  one empty floor trip, Undo in A restores it, B renders it back).
- **Trip delete keeps its documents for the undo window.** The delete no
  longer calls `deleteDocsForItem` (that made Undo hand back a trip with no
  attachments while the confirm promised a full undo). The confirm says what
  actually happens - undoable until you reload, documents included - and
  `purgeOrphanDocs()` sweeps every document whose item is in no saved trip at
  the next boot, which is the moment the undo window closes anyway. Undo also
  now SWITCHES to a trip the step brought back (`restoreSnapshot` detects the
  restored id), instead of leaving the picker on a bystander trip. Pinned by
  `e2e/audit-2026-08.mjs` block B (IndexedDB-seeded).
- A remote merge can orphan per-trip side stores. Chat threads are pruned by
  `pruneOrphanChats()` on remote merges; the collapse store prunes via
  `dropCollapse` on local delete and skips persistence entirely in shared
  mode (a shared trip's id is fresh per visit).
- Known remaining edge (documented, not fixed): a repair write during remote
  apply is swallowed by the sync echo lock, and the next reconcile can fire a
  spurious `remote` event that clears undo history. Rare, self-heals.
- FIXED 2026-09-16 (was audit F9, P3): the confirm dialogs for an item delete,
  clear day, bulk delete and bulk currency change captured the trip and item
  OBJECTS when they opened. A delivery before Yes replaced the db, so the
  action mutated orphans, `save()` wrote the new db unchanged, and the success
  toast still fired: a delete that did not happen read as done. All four now
  carry only the trip id across the wait and re-resolve through
  `tripForWrite(tripId)` when Yes is pressed, which is what the other dialogs
  already did; the bulk currency confirm carries item IDS rather than item
  objects for the same reason, and reports the count it actually converted.
  A trip that went away reports `TRIP_GONE` instead of a false success.
  Pinned by `tests/confirm-resolves-by-id.test.mjs`, which drives a real
  `deliverRemote` between opening the confirm and pressing Yes; all three of
  its cases fail against the previous code.
- **The floor trip is a placeholder, and an early edit never overwrites unread
  trips (2026-09-13, audit T-3).** On a fresh device `ensureTrip()` saves "My
  trip" at boot, before any user gesture, so the sync engine records it as the
  app's own write: at the first sign-in the account's trips replace it with no
  conflict notice and no recovery copy. An edit made after sign-in but before
  the first cloud snapshot arrived used to be flushed at 500 ms and replace
  every trip in the account with the floor. The engine now sends nothing until
  that snapshot is reconciled; the cloud's trips stay live, and the early edit
  is kept as a recovery copy with a conflict notice (with no agreed base, the
  cloud is the established state). Engine side: root FINDINGS, "The account
  boundary".

## Money invariants

- `cost` is typed by the traveller; `estCost` is a model/import guess and is
  displayed with a tilde, never summed. Transcribed document prices count as
  real cost (provenance: `action.source === 'document'`).
- Negative cost = refund, deliberately legal everywhere; display always says
  "Refund" with magnitude (`refundParts`), storage keeps the sign.
- `roundMoney` is symmetric half-away-from-zero; every entry point rounds to
  cents, so within ONE currency displayed rows always sum to displayed totals.
- Mixed currencies are a stated property, not a bug: each foreign row is
  converted and shown rounded, while the total sums the unrounded conversions
  (`sumInCurrency`; the CSV's `costIn<base>` is `toFixed(2)` per row). Measured
  in the 2026-09-12 audit over 200 random trips at live-shaped rates: 10
  all-foreign items drift by up to 3 cents, 40 by up to 5, 100 by up to 9 and
  340 by up to 18; trips priced mostly in their own currency drift far less.
  Summing rounded rows instead would disagree with a converted budget by the
  same cents. Leave it.
- Unconvertible amounts are NEVER silently dropped from a claim: every block
  (Confirmed, per-traveler, cost-by-type, budget verdict) carries an
  `unconverted` side channel and flags amber.
- Roster edits clean money fields ON the items: `paidBy` respelled/dropped,
  `travelers` assignments respelled/dropped, invalid `splitAmounts` dropped
  (back to even divide), all counted in the Trip-settings warning BEFORE
  save. Read paths (`assignedTravelers`, `customSplitShares`) still tolerate
  stale names because imports/share links can carry them.

## Booking parser (trip-logic 5231-6300)

- Built originally against US-format documents; the 2026-08-13 round added
  European formats: comma-decimal money ("EUR 148,00", "1.234,56 EUR"),
  dot-date/time disambiguation (a dotted date or a price is never a clock
  time), and a `+1` overnight marker that no longer matches phone numbers.
- PNR detection requires the letter inside the TOKEN, iterates tokens past
  stopwords, and bare "Reservation"/"Confirmation" need a qualifier or colon.
  The one exception is the first token after a confirmation/booking/
  reservation label (`labelledNumber`, 2026-12-09 section above).
- Uppercase day/month abbreviations (SAT, SUN, AUG...) are real IATA codes;
  they are stopworded in EVERY bare-code pass, explicit "A to SAT" separators
  included (a shouty ticket writes "DEPARTS SAT 21:30" as readily as a real
  route names San Antonio). Only the parenthesised "(SAT)" form is exempt,
  which is how a genuine San Antonio flight still gets its route.
- ICS import skips nested VALARM components, counts truncated files as
  unreadable (not empty), tolerates unquoted TZID-with-colon, and derives
  DTEND from DURATION.
- Date-order inference: document evidence > plausibility tiebreak > default
  month-first; the chosen order and its source are always printed in the
  dialog. Keep `dateOrderNotes` in step with any inference change.

## Server functions

- **A reservation covers two costs, and only one of them is money (named
  path fixed 2026-09-11, discovery path fixed 2026-09-13).** `releaseQuota`
  takes two refunds: `amount` (money: the shared pools and `billedMonth`) and
  `rateAmount` (the per-client and per-network counters, which bound how much
  upstream work one caller can cause and are not a billing ledger).
  `rateAmount` DEFAULTS to `amount`, so a call site that passes one number
  silently refunds both, and that default is how the bug happened twice.
  - Named path: `spent` counts BILLED Place Details calls, so a query whose
    free Text Search ran and found nothing reported zero and got its whole
    reservation back off every counter. Measured before the fix: 40 batches of
    never-resolving queries all admitted, **480 Text Searches and 480 blob
    keys, every counter at zero**; after, 5 admitted and 35 refused.
    `resolveQueries` returns `searched` alongside `spent`; the handler refunds
    `granted - spent` (money) and `granted - max(spent, searched)` (rate).
  - Discovery path: the same bug survived one day longer in the other branch
    (2026-09-12 audit F-1). `discoverPlaces` always runs one restricted Text
    Search before it can answer `no_candidates`, reported only `spent: 0`, and
    the handler passed one refund, so **1,000 discover requests were admitted
    against a 60/hour per-client cap**. `discoverPlaces` now returns
    `searched: 1` on every outcome that reached Google (found, found nothing,
    all shut at that hour, or the search itself failed, matching `resolveOne`,
    which also counts a thrown search), and the handler refunds the two
    dimensions separately exactly like the named path. A no-result discovery
    now costs one rate slot and no money; the 61st in an hour is a 429.
  - What stayed free, deliberately: a fully cached named batch (a cached
    place-id "no match" or a remembered rejection) searches nothing, so both
    refunds are the whole reservation and re-opening an itinerary costs
    nothing. Discovery has no cache at all (a category's answer changes with
    the world), so it has no free case. A billed lookup is charged money once
    and rate once, never search plus details.
  - Why a library test was not enough: `tests/tp-places-search-accounting.test.mjs`
    proved the arithmetic both times the call site was wrong.
    `tests/tp-places-handler-accounting.test.mjs` drives the real handler
    through the `@netlify/blobs` stub and reads the counters it wrote: no-result
    discovery, the per-client and per-network caps refusing repeats, a failed
    search, a successful discovery (no double charge), the named path, a cached
    named lookup, and named-vs-discovery parity. Dropping the seventh
    `releaseQuota` argument on either branch fails it (checked by mutation).
    The same file and `tp-assist-handler.test.mjs` also pin the two fail-closed
    boundaries no handler test used to reach: sustained CAS contention (a store
    whose etag changes between every read and write) is a 429
    `scope:"contention"` with `Retry-After: 2` and no upstream call, and a
    store that throws on `getStore()` or on the config read is a JSON 503
    `store_unavailable`.
  - Trap for anyone re-measuring this: a cached itinerary looks like it stops
    billing after the first pass. That is the REJECTION cache, not a quota bug.
    A refused candidate is remembered against its signature, and re-fetching
    its Details cannot change the answer, so later passes short-circuit before
    both the search and the billed call.
- Quota counter maps are null-prototype objects (`bareMap`): clientId is
  attacker-minted and `"__proto__"` on a plain object bypassed every
  per-client cap (read coerces NaN, increment no-ops). Regression tests pin
  this in both quota suites.
- **Netlify's synchronous function limit is 60s, not 10s.** The 10s belief
  (which sized every upstream deadline at 9s) is stale: current Netlify docs
  (build/functions/configuration, "Synchronous execution limit", verified
  2026-08-16) say 60s, streamed responses also 60s. The 9s deadline stays the
  `upstreamSignal()` DEFAULT because tp-places' lookups run well under a
  second; tp-assist passes its own 45s budget (`ASSIST_UPSTREAM_TIMEOUT_MS`).
- **The Free assistant "plan my day" 502 (fixed 2026-08-16, PR #403, merged
  b9631ec) was that 9s deadline, not Gemini.** Verified on production
  2026-08-17 after the deploy: API-level plan turns completed in 8.6-24.5s
  with full tripActions blocks (17-22 parsed actions), and the real UI flow
  (Free assistant -> Send to the assistant) rendered proposal cards with no
  error. A plan-mode turn produces ~3,000-4,000 output
  tokens and measured 8.3-14.1s against live `gemini-3.1-flash-lite` (5
  runs), so the abort fired on most plan turns while short chat turns
  (2-5s) kept working, which is why the endpoint looked "sometimes fine".
  Triage note: the timeout path used to log NOTHING (only HTTP-error
  responses were logged), which made the 502 undiagnosable from function
  logs; the handler's catch now logs the error name/message. When timing an
  assistant change, measure a PLAN turn, not a chat turn.
- tp-places: reservation-before-spend via etag CAS; resolve step is wrapped
  so a Blobs I/O failure returns the JSON contract (batch `unavailable`) and
  keeps the reservation (never under-count spend). Known accepted edges: two
  sequential 9s upstream deadlines sit inside the (60s) platform limit but a
  slow pair still burns the reservation until rollover; a failed Place
  Details call counts as spent;
  per-client caps are advisory (clientId rotation) - the global/monthly pools
  are the real cost control.
- **A 429 from tp-places is ALWAYS ours, never Google's.** An upstream
  rejection is caught in `resolveOne` and returned as HTTP **200** carrying
  `{ status: 'unavailable', reason: 'upstream' }`, so a Google throttle cannot
  reach the browser wearing a 429. When a 429 shows up in the console, read its
  `scope`: it names one of our own buckets and nothing else can produce it.
- **The owner tier reports `owner_day` / `owner_month`, not the public names.**
  Fixed 2026-09-06 after a live console 429 on shevato.com. `poolKeys` sent the
  owner tier's counters to `ownerDay`/`ownerMonth` but left the SCOPE strings
  as `global_day`/`global_month`, so the one line a rejection logs named a
  bucket that was 44 of 150 full while `ownerDay` sat at exactly 300 of 300.
  Diagnosis meant reading the usage blob by hand (`netlify blobs:get
  trip-planner-places usage`) - the same blind spot `quotaExceeded` was written
  to close. `resetAtFor` and the client's `placesRetryDelay` both learned the
  two new names; either falling through to its default would have turned a
  day-pool pause into a 15-minute retry loop.
  **Reading the blob is the fastest diagnosis** for any live 429: the counters
  are current-bucket only, so the exhausted row is visible directly.
- **The quota toast must name the allowance that actually refused.** Every
  pause once said "the free lookup allowance is used up" whatever refused it;
  on the 2026-09-06 daily cap that was false, with 411 of the 850 monthly
  lookups unspent and ratings back the same evening. `placesPauseReason`
  (trip-logic.js, pinned in `tests/places-queue.test.js`) keys the wording on
  `status().scope`. On 2026-09-15 it was still wrong twice, because the
  monthly claim was its `default`: `owner_month` (the owner tier's 600
  sub-ceiling, hit while `billedMonth` sat at 761 of 850 and the public tier
  at 161) told the owner the month's free allowance was gone, and a pause with
  no quota scope (a 5xx, or a 429 with no body, which parks the default 15
  minutes and so clears the toast's 5-minute bar) blamed a quota that never
  spoke. Every quota scope is now named explicitly and the default blames
  none. An `owner_month` pause lifts at the shifted month boundary (08:00Z on
  the 1st); a browser without the owner token draws on the public tier
  instead, which spends what is left for visitors.
- **The public $10/month and owner $40/month ceilings are NOT additive with two
  free allowances.** Google's 1,000 complimentary Place Details Enterprise
  calls are per SKU per PROJECT, and both pools (globalMonth 1500 + ownerMonth
  3000) draw on that one allowance. Draining both is 4,500 lookups = 1,000 free
  + 3,500 paid = **$70/month**, not $50. The $10 figure remains correct for
  what the PUBLIC tier alone can cost, which is what it was always about.
- tp-assist deliberately does NOT refund quota on upstream failure (fails
  closed); Google's own free-tier limits bind before ours anyway. Pinned by
  tests/tp-assist-handler.test.mjs.
- The origin check is defense-in-depth only (no CORS enforcement, header is
  forgeable); quotas are the actual control.
- The whole tp-assist handler (config blob -> quota CAS -> Gemini -> reply
  guards) IS locally testable despite `@netlify/blobs` not being installed:
  the store import is lazy (inside the handler), so a `node:module`
  register() hook in the test process redirects that one specifier to an
  in-memory CAS stub (tests/tp-assist-blobs-stub.mjs + -hooks.mjs) and global
  fetch stands in for Gemini. The older belief that steps past the body clamp
  "need a live Netlify Blobs context" is obsolete.

## PWA / offline

- Network-first; offline fallback checks RUNTIME cache before precache (the
  precache is older by construction after any deploy that didn't byte-change
  sw.js). Precache now includes the sync shell (sync-system/*, firebase
  config, sync-status.js, back-to-top) because the FIRST visit runs
  uncontrolled and can't runtime-cache them.
- pdf.js (1.7MB) is runtime-cached on first use, deliberately not precached.
- The update toast needs the worker to activate over a PREVIOUS install;
  stale own-prefix caches are the proof. One offer per tab, suppressed in the
  first 10s after load.

## A one-frame `scrollTo(bottom)` is not "scrolling", and it hid behind page height

`apps/trip-planner/e2e/places.mjs` checked that scrolling a 50-venue trip buys
the ratings that come into view. Its helper was:

    window.scrollTo(0, document.body.scrollHeight)

That teleports to the bottom of the DOCUMENT in a single frame. Rating slots
hydrate from an `IntersectionObserver`, which only fires for elements that
actually intersect the viewport, so a one-frame jump past forty venues hydrates
none of them. The check passed only because the page happened to be short
enough that the last venues were still on screen once you hit the bottom.

On 2026-09-11 a single sentence added to the `.app-about` block pushed them out
of view, and the suite reported `9 -> 9`: "scrolling fetches nothing". That
reads as an app bug and is a test-mechanism bug. It cost a while to find,
because the diff provably did not touch the venue path at all.

Two things settled it, and both are the method to reuse:

- **The saved screenshot.** It showed the footer and the prose block, not the
  board, which said immediately that the scroll had overshot rather than that
  the fetching was broken.
- **A worktree on master, same machine, same suite.** 110/110 there against
  109/110 on the branch isolated the change as the cause without guessing.

The helper now steps by 80% of a viewport with a pause per step, ends at the
BOARD's bottom rather than the document's, and caps its iterations. Runtime is
unchanged (114s). Anything below the board can now grow freely.

The general rule: an `IntersectionObserver` cannot be driven by a jump. If a
check depends on things scrolling INTO view, it has to move through them, and
it must anchor to the element it cares about, never to the document.

## Headless-probe traps specific to this app

- App state is closure-scoped: seed `trip-planner:v1` in localStorage and
  reload; you cannot poke internal state from outside.
- The trip menu's shared-mode disabling is applied when the menu OPENS
  (`syncTripMenuShared`), so probing button state without opening reads 0
  disabled; the click handler's `SHARED_MENU_ACTS` allowlist is the backstop.
- `getComputedStyle` lies after class swaps; trust pixels (screenshots) and
  DOM facts. Serve on 8081+ (8080 is the owner's).
- Snap chromium ignores `child.kill()`; a second `launch()` on the same
  debugging port silently attaches to the OLD browser with its app tabs still
  open, and those same-origin tabs write back on every storage event (which
  fakes the two-tab scenario above). Kill by port before and after every
  run: `pkill -f 'remote-debugging-port=930[2]'` (the bracket keeps the
  pattern from matching the shell that runs it), and CHECK the port is free
  (`ss -ltn | grep :<port>`) before trusting a run: a launcher that finds the
  port already bound quietly drives the stale browser instead, which shows up
  as "the seeded trip did not survive boot".
- **Chromium flags change results, so run the suites with the repo's own.**
  `--hide-scrollbars` (which the ad-hoc audit launcher passes) moves the
  backdrop-click coordinate in `tp-ui M` and made three checks fail on
  UNMODIFIED sources. When a suite fails only under a private runner, re-run
  it with `tests/browser/run.mjs`'s exact flags before believing it.
- One browser, one heavy suite at a time. Chaining two or three of the big
  suites (`views` + `ui` + `assistant`) into a single chromium reliably
  stalls it mid-run (`timeout: Runtime.evaluate`, then `ECONNREFUSED`); the
  repo runner restarts nothing, so a local sweep should relaunch the browser
  between suites.
- **`a11y state trip-planner days-view` has flaked once on CI with a single
  serious `color-contrast` violation `@ span` (2026-09-17, PR #563).** Treat a
  lone sighting as a flake until it repeats: that PR changed Markdown only, the
  same commit's previous CI run and master 14 minutes earlier were both green,
  the next CI run on the same tree was green, the whole a11y suite passed
  locally (90/90, the same check count CI runs), and a probe that reproduced
  exactly that state (example trip loaded, Days view, axe over the document)
  six times at settles of 300-2500 ms found no violation at all. Nothing in
  the app was changed for it. Not seen again in the 60 green PR runs since, to
  2026-10-17. Since 2026-10-17 a new violation's failure message carries the
  first three nodes' HTML and, for color-contrast, the foreground, background,
  ratio and font axe measured (`suites/a11y.mjs` `evidence`), so a repeat
  names the element and the two colours instead of just "span".

## An optional field pair is two questions, not one (`legArrival`, fixed 2026-09-11)

The item form makes a leg's two arrival fields independently optional: "Lands
on (optional, for overnight legs)" and "Landing time (optional)". `legArrival`
treated them as one question and fell back per-field, taking the DAY from
`endDate` and the CLOCK from `startTime` whenever `endTime` was blank. On a
same-day hop that fallback is free. On a leg known to cross midnight it
composes two different days into one timestamp: a JFK-LHR leg departing 23:00
on the 1st and landing on the 2nd read as arriving **23:00 on the 2nd**, a full
day in the air, and the next morning's 08:00 train was then reported as an
"Impossible connection ... before it arrives (Jun 2 at 11:00 PM)" against a
number nobody entered. The function's own docstring already said it refuses to
guess; this was the path where it did.

The fix scopes the fallback rather than removing it: when `endDate > startDate`
and no `endTime` was given, return null. Every consumer already handles null by
raising no warning, which is the honest outcome for an unknown arrival.

Why 1,398 green tests missed it: every existing connection fixture supplies an
`endTime`, so the blank-time branch was never exercised on a date-crossing leg.
The four tests added with the fix pin both directions - the two overnight cases
AND the same-day fallback that must keep working - because deleting the
fallback outright would have been the easy wrong fix.

The generalisable lesson: when a form offers two optional fields that together
describe one quantity, the per-field fallback is only safe while the fields
cannot disagree. Check the case where one is present and the other is not.

## A date-only field has no place in a calendar TRIGGER (`buildIcs`, 2026-09-11)

`bookBy` is a DATE. The traveller typed "June 1", never "June 1 at 09:00", and
putting that deadline into the exported `.ics` as something that actually
notifies is therefore a question about what RFC 5545 will accept, not about
what reads nicely.

**RFC 5545 3.8.6.3 defines exactly two `TRIGGER` forms**: a `DURATION`
(relative to `DTSTART`), or a `DATE-TIME` that "MUST specify a UTC-formatted
DATE-TIME value". There is no `TRIGGER;VALUE=DATE` in the grammar. So the
obvious-sounding "just use a date-valued trigger" is not an option that exists,
and the UTC date-time form needs an instant this app does not have and must not
invent.

The relative `DURATION` form IS legal, and it is the trap. Hung off the item's
own `VEVENT` it is measured from that event's `DTSTART`, so it inherits the
ITEM's clock: a `-P7D` on a 23:55 flight fires at 23:55 on the deadline day.
That is a hardcoded 09:00 by another route - a time nobody entered, derived
from a field that has nothing to do with the deadline.

**What ships**: the deadline gets its OWN all-day `VEVENT` on the `bookBy`
date - `DTSTART;VALUE=DATE` with an exclusive `DTEND` the next day, which is
the same construct the stay branch already writes and the one shape every
client renders as "this whole day, no clock time". It carries one `VALARM`
(`ACTION:DISPLAY` needs `DESCRIPTION` and `TRIGGER`, RFC 5545 3.6.6 dispprop)
triggering at the relative `PT0S`: the start of the deadline day, the earliest
instant the stored date justifies, and derived from the deadline itself.
Google, Apple and Outlook additionally apply the READER's own all-day
notification preference to such an event, which is a better answer than
anything this app could pick for them.

Two consequences worth knowing:

- **The UID is `<id>-bookby@...`, not the item's.** Two `VEVENT`s sharing a UID
  is a same-event update, and the deadline is not an update of the item.
- **A round trip re-imports it.** `parseIcsToProposals` reads the deadline
  event as a third proposal ("Book by: Ferry to Hvar", all-day, on the deadline
  date). That is not a defect worth code: every proposal is approve-before-
  adding, and the import dialog is deliberately a review surface. Do not "fix"
  it by teaching the reader to recognise our own UIDs - that would make the
  reader trust a string in a file a stranger can write.

**Which items qualify is not re-derived.** `openBookingDeadline(it)` was
extracted out of `bookingDeadlines` and is now the single rule both surfaces
read: still `to-book`, a real `bookBy`, a real `startDate`. Booked is done,
Decide later is a deliberate maybe, Cancelled is off the trip. A test asserts
the export writes a deadline for exactly the items that predicate accepts, so
the warnings panel and the calendar can never drift.

### The nearby bug this uncovered: `DTEND` before `DTSTART`

`icsEvent` composed `DTEND` from `endDate` + `endTime` whenever both were
present, with no ordering check. `validateItem` deliberately ACCEPTS a flight
landing the same day at an earlier local clock (a date-line crossing, or any
westbound hop that gains hours), so a perfectly valid item wrote

```
DTSTART:20270601T193000
DTEND:20270601T074500
```

RFC 5545 3.8.2.2 requires `DTEND` to be later than `DTSTART`, and strict
clients do not warn about a violation - they DROP the event. The flight home
simply was not in the calendar, silently, with a green test suite.

The fix is the rendering the file already had for the no-end-time case: when
the composed end is not strictly after the start, emit the zero-length point
event. The app stores no timezone data and so cannot turn two wall clocks in
two different zones into a real duration; a point event is the honest reading
of "it leaves at 19:30 and the arrival clock is in another zone". The two
strings are the same fixed-width `YYYYMMDDTHHMMSS` shape, so the comparison is
a plain string compare.

Why the tests missed it: every `.ics` export fixture used an end time later
than its start. The generalisable lesson is the same one `legArrival` taught in
the same branch - **when the validator deliberately accepts a "backwards" pair,
every consumer that composes those two fields needs its own rule for it.**

## Copying the trip is composition, never re-interpretation (`tripShareText`, 2026-09-11)

`dayShareText` was good and had exactly one caller, the day card's `...` menu,
so pasting a ten-day itinerary meant opening ten day menus and joining ten
fragments in the right order. `tripShareText` is the whole-trip version and it
is deliberately nothing but composition: trip title, the span, then
`dayShareText`'s output verbatim for each `dayCards` entry. A test asserts each
day's block appears in the trip text byte-for-byte, which is what stops the two
surfaces ever describing the same day differently.

Three decisions inside it:

- **The span comes from `renderStart`/`renderEnd`, not `start`/`end`.** Same
  reason every other per-day view walks those: one mistyped year must not print
  a header claiming the trip runs to 2913 above days that stop at the cap.
- **An empty day is dropped.** Ten bare `date` headers is precisely what makes
  a pasted itinerary unreadable. A day whose only content is the bed still
  prints, because "where am I sleeping" is half of what the paste is for -
  which is the same wider gate the day card's own copy button uses
  (`canClear || shareHostStay(...)`).
- **No dated item at all reads "Nothing scheduled yet."** A title alone reads
  like a truncated message.

Trip essentials cannot leak into it, structurally rather than by a filter:
`dayShareText` is handed ITEMS, and the emergency contact, the insurer and the
medical note live on the trip. A test pins that too, because the structural
argument stops being true the moment someone passes the trip down.

## The 2026-08-22 site-wide audit round (fixed)

Cross-tab undo and trip-delete documents are in "Sync model" above. The rest:

- **The rendered span is the CLUSTER, never the earliest date.** `tripStats`
  used to anchor `renderEnd` on the earliest dated item, so one activity
  typed a year early became the trip: every CORRECT item was flagged "far
  outside the rest of the trip", the typo was the one item never named, and
  Days/strip rendered 400 days from it ("735 days / 734 nights"). It now
  returns `renderStart` as well, computed by `dateCluster()` (the largest run
  of items whose consecutive start dates are within `MAX_TRIP_DAYS` of each
  other; ties go to the earlier run, which is the old behaviour for two lone
  items). `start`/`end` stay honest so the issues list can still name the
  outlier, and `computeIssues` now names anything outside the cluster on
  EITHER side. Every per-day surface walks `renderStart..renderEnd`
  (`dayCards`, the night strip, the summary chips, `newItemDate`), so a lone
  typo no longer pads the view to the cap - the cap only bites when the
  cluster itself is longer than `MAX_TRIP_DAYS`. Pinned by
  `tests/audit-2026-08.test.js` (early outlier, far-future outlier, genuinely
  long trip, two-item tie) and by the two updated cap tests in
  `tests/trip-logic.test.js`.
- **`repairTrips` normalises every field a renderer calls a string method
  on.** Was: title, startDate, endDate, endTime, cost, currencies, order,
  meal, mapsQuery. A non-string `startTime` took the Timeline down with
  `t.split is not a function`, `confirmation` the same via `.trim`, and
  `location` threw uncaught out of `dayMorningCity` and left the Days view
  blank. `startTime`, `confirmation`, `location`, `details`, `costNote` and
  `bookBy` are now coerced to `''` when present and non-string (absent stays
  absent). Pinned by `e2e/audit-2026-08.mjs` block C (repairTrips lives in
  app.js, so this is a browser check by construction).
- **Island detection reads the geocoder, and the ferry has a ceiling.**
  `ISLANDISH` (Thai resort names) is joined by `ISLAND_NAMES` (islands with
  no fixed link: Santorini/Mykonos/Crete class) and by `isIslandPlace(text,
  kind)`, which also believes Nominatim's own `place=island` (`kind` is now
  recorded on each geocode hit; older cache entries lack it and fall back to
  the name lists). `FERRY_MAX_KM = 600` gates the ferry card, the ferry flag
  and the last-sailing tip, so Tokyo to Sydney (7,800 km) no longer offers a
  boat; an island leg is also flown from 150 km rather than 250 km, since
  there is no road to compete with. A rail card on a pair with no confirmed
  through line carries `unverified: true` and `routeBadges` never calls it
  Recommended (it still competes for Fastest/Cheapest on its estimate).
  `modeOptions` returns `[]` under 0.1 km, so two geocodes on the same point
  no longer produce "0.0 mi, heading north, Walk 0m"; `checkRoute` says "the
  same place" instead. Pinned by `tests/audit-2026-08.test.js`.
- **Smaller honesty fixes from the same round**, each pinned in
  `e2e/audit-2026-08.mjs`: a duplicate trip name gets a hint with a suffix
  suggestion (D); the trip dialog focuses the field it refused, like the item
  form (D); axe over the open trip menu, the assistant panel and the Route
  and Visa dialogs at 1280 and 390 is clean (E: the three preference rows
  needed a `role=menu` wrapper, `#buildTag` moved to `--text-dim`, the meal
  chips to `--text`/`--seg-on-fg`, `#summary` became a focusable labelled
  region); an unreachable geocoder on the Map view says so instead of blaming
  the traveller's place names (F); the Shift dialog clears its error on
  reopen (I); focus lands on the saved row after an Enter-save instead of
  `<body>` (J); a non-JSON 200 from the assistant reads "sent back something
  unreadable" rather than "check your connection" (K); a Frankfurter body
  whose `base` is not the currency asked for fails like a 500 with a Retry,
  instead of being stored and reported as unconvertible items (L).
- **Phone layout (same round).** At 390 the toolbar folded to one action row
  (Add item, undo/redo, More) plus the view tabs: `#selectBtn`, the four trip
  tools, the shortcuts button and the filter row live behind `#tbMoreBtn`,
  whose rows PROXY clicks to the real (hidden) controls so there is still one
  handler per action. The filter row also unfolds by itself whenever a filter
  is active, so nothing can be filtered invisibly. The toolbar is sticky
  under the 44px site header. Opening a stay on a phone opens the day groups
  inside it (one tap to a row, not two). Each is pinned in block G, which
  also asserts the first itinerary row is above the fold at 390.
- **Per-day spend.** The Days card header carries the day's confirmed
  (booked) spend in the trip currency, under Cost by type's honesty rule: an
  amount the rates cannot convert is counted out loud ("+ 1 not converted",
  amber) rather than silently dropped, and a day with no money shows nothing.
  A stay counts on its check-in day. Pinned in block H.

## Assistant: send modes (UI)

- The Step 2 "Send it" segmented control lists Free assistant, Copy & paste,
  My API key, in that order (Free assistant first since 2026-08-16). The
  order is presentation only: every handler, CSS rule and test keys off the
  radio VALUE (`site`/`copy`/`byok`), and the default tier is an explicit
  `'copy'` where `assistTier` is initialised, never derived from position.
- "Tier 1/2/3" is internal shorthand and must never reach the traveller:
  user-facing fallback copy names the segmented labels themselves ("use
  Copy & paste"), pinned by the e2e assistant suite (block 6b).
- restoreChat() re-collapses the setup block whenever a thread has history,
  so any probe clicking the tier radios mid-conversation must reopen setup
  via `#assistSetupChange` first or the click lands on a zero-rect input and
  silently no-ops.

## One day, one route chain (2026-08-17 pass)

Shipped as PR #407 (merge 173e284), verified on production 2026-08-17 with
live probes: per-stop Directions endpoints and modes, the return-to-hotel
chip ("~10 min by taxi · ~3.5 mi from Dinner: Kyubey", stay-name rung
confirmed live), all three pick-one badges from real Places ratings, Change
choice replacing by id, the unit preference persisting, the Day route modal
rendering real OSM tiles over its pins, and Google Maps resolving the full
waypoint day-route URL with every stop in order in driving mode.

The invariant this round exists for: `previous stop -> current stop` has ONE
implementation. `dayCardChain` (app.js) reads a day card's anchor + rows and
runs `dayDistanceChain`; every Days-view route surface consumes THAT chain -
the per-row chips, each place row's Directions link, the day totals strip
(`dayTravelTotals`), the Day route modal and the external Google Maps route
(`directionsRouteUrl` + `routeUrlChunks`). The assistant side consumes the
same builder through `paintAssistDistances`/`suggestionOrigins`. Do not add a
new surface that re-derives a leg; read the chain.

- **Day origin** = `dayAnchor` (arrival leg that day, else host stay, else
  morning city), resolved by `readPoint(cardEl, 'anchor')` against the
  caches. The first row's leg starts there, arrival airport included, and the
  first stop's Directions link inherits it via `leg.fromQuery`.
- **Per-row Directions**: place rows render destination-only (`dc-dir`,
  `data-dir-type="place"`); `writeDistChip` upgrades origin + travelmode from
  the row's own chain leg. `place` maps to `legTravelMode('local', km)`
  (walk/transit by the hop judgement); item-type modes are for LEGS only, so
  a place must never inherit a flight's `driving`.
- **Return-to-hotel** is not special-cased: it is the last chain leg (its
  destination rides on the action's mapsQuery). Its earlier failure mode was
  RESOLUTION, not chaining: a leg proposal's destination only had the venue
  and city rungs, while a picker-chosen hotel's coordinates live in the
  geocode cache under its NAME. `legDestStayName` now stamps the stay's title
  as the name rung when a leg's destination matches a stay - the same offer
  `itemDistAttrs` makes for the stay's own row.
- **Totals** (`dayTravelTotals`) sum the chain legs by the same `hopTravel`
  walk/ride split the chips print. "Partial" means a stop resolved NOWHERE:
  a city-centroid fallback counts as located (the chips already print such
  legs), so a genuinely unplaced stop needs BOTH rungs empty - probes must
  clear `location` too, not just the venue entry.
- **External day route**: Google's URL API takes one travelmode for the whole
  waypoint route and transit supports no waypoints at all, so `dayRouteMode`
  is walking only when EVERY leg is walkable, else no mode at all (Google then
  picks the relevant modes; see "Route mode is the traveller's" above), and
  the link's tooltip says so. `routeUrlChunks` splits past 9 waypoints into consecutive
  parts (each starting where the previous ended); stops are never dropped.
- **Distance unit** is `trip-planner:distunit` ('mi' default | 'km'), the
  exact TIMEFMT architecture: device key, synced (app-sync-init.js allowlist,
  privacy.html names it), reconciled in the same storage/tp-sync:applied
  listeners, applied via `TripLogic.setDistanceUnit` so `fmtDist` - the ONLY
  distance formatter - flips every surface at once. The `fmtKmMi` dual
  "km / mi" form is deleted; never reintroduce a second formatter.
- **Pick-one badges** (`candidateBadges`, same discipline as routeBadges):
  '⚡ Shortest route' = smallest chip leg km (labelled shortest, not fastest:
  it is a distance comparison and no duration is computed; the internal id
  stays `fastest`), rated = highest rating, popular = highest
  review count; one winner each, ties keep rendered order, fewer than two
  resolved entrants = no badge (a single resolved candidate is missing data
  wearing a badge, not a comparison). Since the 2026-08-21 hours round a
  verified-closed candidate is not an entrant at all (the `closed` input;
  see "Opening hours" above) - exclusion can therefore also drop a badge to
  fewer than two entrants and omit it. Painted idempotently from chip
  `dataset.km` + placesCache by BOTH the distance pass and paintPlaces, so
  whichever data lands last completes them.
- **Change choice** maps set -> added item through `assistChoice` (WeakMap:
  card -> { addedId, fingerprint, title, restore }). Replacement is by
  recorded id in the SAME save as the new add (one undo step). Fingerprint
  mismatch (traveller edited the item) KEEPS the item and adds alongside
  with a toast; a deleted item is simply gone. After reopening, the skip
  button becomes Cancel (back to the stub, or removes the card if the item
  no longer exists - a stub may not claim "Added" over a deleted item).

Probe traps this round minted:
- `/~([\d.]+) mi/` matches "~9 **mi**n walk" - a chip regex needs `mi\b`.
- The rates/weather failures re-render the day list a beat after a view
  switch. Wait for the COMPLETE end state (last leg's Directions upgraded AND
  the strip present), then take every fact in ONE atomic evaluate; reads
  spread over several evaluates straddle rebuilds and produce impossible-
  looking mixed states.
- A stay STARTING mid-trip inserts a check-in row at the assumed 15:00, which
  is a chain stop: an evening suggestion then measures from the hotel, not
  from lunch. Correct behaviour; fixtures that want a pure
  anchor->stops chain start the stay the night before.

## A place is an ENTITY, not a string (2026-08-27 round)

The owner asked the assistant for three Nama-chocolate shops in Japan. What
came back:

| card | what was wrong |
| --- | --- |
| "Shopping: Royce' Chocolate (Tokyo Station)" | resolved to ROYCE' Chocolate World, New Chitose Airport, **Hokkaido**; the chip read **809 km** from Tsukiji, and the wrong POI's rating and cid link were rendered as fact |
| "Shopping: Royce' Chocolate (Kyoto Takashimaya)" | **"No rating match"** on the card, a rating on the agenda row for the same recommendation |
| "Shopping: Mary's Chocolate (Shinjuku)" | `Shopping` is not one of this app's categories; the model invented the prefix and the app rendered and stored it verbatim |

Four symptoms, **one cause with two halves**.

### Half one: the identity had no geography

`matchConfidence(query, placeName)` was the whole gate, and it is a gate about
NAMES. Run it on the actual failure:

```
matchConfidence("Royce' Chocolate Tokyo Station", "Royce' Chocolate World")
  -> { score: 0.67, confident: true }
```

That is not a bug in the function - "royce" and "chocolate" genuinely are two of
the three distinctive tokens of "Royce' Chocolate World". It is a **category
error**: a chain's name cannot answer a question about WHICH BRANCH, and every
chain on earth is this case. `findPlaceId` made it worse by asking Text Search
globally with `pageSize: 1`, so Google's answer to a chain name is its most
famous location. The client cache key was the bare query lowercased, so the
Hokkaido answer was then stored under `royce chocolate ...` for **30 days** and
served to every city.

Fixed by making the AREA part of the identity, end to end:

- `verifyArea` (lib/tp-places-match.mjs) is a SECOND mandatory gate. Coordinate
  check first (`AREA_MAX_KM` = 150 km), address/administrative-component check
  as the fallback when the trip has not geocoded its city. Both gates must pass;
  a failure is `no_match / wrong_area` and carries **no** rating, coordinates,
  hours, place ID or Maps URI.
- `AREA_MAX_KM` is deliberately generous. It is a wrong-continent gate, not a
  walking gate: Tokyo's wards span ~40 km, Greater London ~45, LA County ~120,
  and Yokohama must still count as Tokyo-area. The failures it exists for are
  809 km, 4,000 km and 12,000 km.
- The search is BIASED (`locationBias` circle) towards the expected point. That
  is a request parameter, not a field-mask entry, so the SKU and the price are
  unchanged.
- A rejected candidate earns **exactly one** retry: the city spelled into the
  query and `locationRestriction` (a rectangle Google cannot answer outside).
  The retry costs one more Place Details call and takes its own budget slot, so
  a quota-exhausted batch simply refuses instead of retrying. Two wrong answers
  end the question - unresolved beats resolved-wrongly.
- `formattedAddress` + `addressComponents` were added to `DETAILS_FIELD_MASK`.
  Both are **Place Details Essentials** fields, two tiers below the Enterprise
  tier the call already bills at, so the address rides the existing billed call
  for $0.00 - the same way `location` does. Do not add anything from
  Enterprise+Atmosphere; that WOULD move the SKU.
- Cache keys carry the area on both sides: `idCacheKey(query, area)` server-side
  (`id:<query>@<city>`), `placeCacheKey(query, area)` client-side
  (`<query>@<city>`). Same business name, two cities, two entries, two answers.

### Half two: three derivations of "which place is this"

This is what produced the Kyoto contradiction, and it is worth being precise
about because it looked like a caching bug and was not:

| surface | key it used, before |
| --- | --- |
| card rating chip + Maps link | `placeCacheKey(p.display.mapsQuery)` - the model's RAW string |
| card hours slot + distance chip | `placeCacheKey(itemMapsQuery({type,title,location,mapsQuery}))` - a DERIVED string |
| itinerary row (Timeline + Days) | `placeCacheKey(itemMapsQuery(it))` - derived again, after the accept path had rewritten the title |

Whenever those strings differed - a model that omitted `mapsQuery` on a
place-type add, a title carrying a prefix `stripTitlePrefixes` did not know
about, a `note` carrying a mapsQuery - the card and the row asked DIFFERENT
questions and got different answers. Neither was lying about the string it held.

`placeLookupFor(itemLike, ctx)` is now the only answer. It takes an item or a
proposal's fields (identical shape) plus injected, cache-only geography, and
returns `{ query, area, key }`. Every surface reads it. **Never re-derive a
place query at a call site** - that is the bug, in its general form.

### Add to trip HANDS OVER the resolution; it does not repeat it

`item.place = { id, lat, lon, at, city }`, written by `attachResolvedPlace` from
the session entry the CARD resolved. Rules that keep it honest:

- Only a **verified** entry is ever persisted (`placeRecordFrom` returns null
  otherwise). An unverified guess must not become a durable fact.
- `normalizePlaceRecord` is the persistence boundary and runs on every write,
  every read and every import (`repairDb`, the share/import sanitizer,
  `itemPlaceRecord`). It drops a record with no ID, drops coordinates past the
  29 days we hold them for (Google allows up to 30 consecutive calendar days;
  we stop a day early - see "The two 30s") while keeping the ID, which may be
  kept indefinitely, and drops a point that disagrees with the item's own city.
  **`title: "Royce Tokyo Station"` + Hokkaido coordinates is now unstorable.**
- What is NOT persisted: display name, rating, review count, opening hours,
  Google's `mapsUri`. No caching exception covers any of them. The Maps URL is
  rebuilt from the ID (`/maps/place/?q=place_id:<id>`), which also means it can
  never point at a branch other than the resolved one.
- An edit that does not move the venue keeps the record byte for byte; an edit
  that changes the title or the city drops it, because it is no longer this
  row's place.
- `placesLocationUpdates` only stores a coordinate when `verified === true`, and
  `placePoint` re-checks every venue point against the row's own city before it
  can reach a chip. The Photon fallback goes through the SAME check - a free
  answer is not a licence to store an unchecked point.
- **A `wrong_area` refusal suppresses the city-centroid fallback too.** Normally
  a row with no venue point falls back to its city's centroid, which is the
  honest "roughly here" answer for anything nobody looked up. `wrong_area` is
  different: it is positive evidence that the only candidate for this name was
  somewhere else entirely, so we do not know that the venue is in this city at
  all, and a confident "2.1 km away" on top of that is the same lie in smaller
  numbers. The other no-match reasons (`low_confidence`, `not_found`,
  `generic_query`) keep the centroid - they mean we never learned the position,
  which is exactly what that rung has always been for, and suppressing them
  would strip chips from every landmark whose official name nobody types.

### Categories are structured metadata, never title text

`ASSIST_KINDS` mandates four literal title prefixes ("Dinner: "). A model
generalises from four examples, invented "Shopping: ", and `stripTitlePrefixes`
only knew the four - so the fake category was rendered on the card, stored on
the item, AND folded into the derived Maps query, where "shopping" is a word no
business is named after.

`cleanAssistTitle` runs at `sanitizeActionFields`, the single boundary where
model text becomes app data:

- a prefix the app HAS a category for -> `item.meal` (the full `MEAL_META`
  vocabulary, so `Snack: `, `Dessert: `, `Cafe: `, `Coffee: `, `Brunch: ` all
  land somewhere real), title cleaned;
- a prefix on the closed `DROPPED_TITLE_PREFIXES` list -> dropped;
- **anything else -> untouched.** The list is closed for exactly this reason:
  "teamLab: Borderless" and "Tokyo: A Walking Day" are names, and eating half
  of one would be a worse bug than the one being fixed.

The card's own rendering follows: the title is the venue's name, and the KIND
moved to the meta line beside the date and time ("Drinks · Fri 31 Dec · 8:00
PM"), which is where the itinerary row already carries it as an icon. Before
this the card said "Drinks: Above Eleven" and the row it became said "Above
Eleven" - the two surfaces disagreed cosmetically about the same item, and
`data-dist-label` (which names the origin on the NEXT card's chip) inherited the
prefix, so a chip read "from Drinks: Above Eleven".

`mealTitlePrefixes()` is now read from a data constant that ASSIST_KINDS is
BUILT from, not from a regex over the prompt text. The old regex
(`/"[A-Z][a-z]+: "/g`) scanned prose, and the prompt now also NAMES the prefixes
a model must not invent - a scanner cannot tell a mandate from a prohibition.

### What the model may assert

`ASSIST_PLACE_FACTS` (shipped in both modes) forbids the model producing a
rating, a review count, opening hours as fact, a Google Maps URL, a place ID or
coordinates, and requires `location` to be the CITY and `mapsQuery` to name the
branch plus neighbourhood plus city. The model chooses WHICH place; every fact
about it is resolved deterministically. This is the same split `ASSIST_DISTANCE`
already made for distances.

### Three states, three honest labels

The reported contradiction was "Verify on Google Maps" sitting beside
information the app had already verified. Fixing the link exposed a second one
in the rating slot, and both come from the same habit of collapsing distinct
answers into one string:

| what happened | slot | link |
| --- | --- | --- |
| resolved, Google has a rating | the rating chip (which IS the link; CSS hides the separate one) | - |
| resolved, Google has no rating | "No rating yet" | "Open on Google Maps" |
| name matched nothing close enough | "No rating match" | "Verify on Google Maps" |
| matched, but in the wrong city | "No rating match" (tooltip says which) | "Verify on Google Maps" |

"No rating match" against a place we had resolved, whose position we were
drawing a chip from and whose listing the link opened, read as "we could not
find this". No new UI: the same one-line slot, the same styles, different words
and a reason-aware tooltip.

### The edit modal stopped hunting for a venue (same round)

`focusFirstField(isEdit)` had said "only for a NEW item" in its own comment
since it was written, and focused `#inTitle` either way. `#inTitle` is a place
combobox whose `focus` listener searches whenever the field already holds text,
so opening "Edit item" on a saved venue opened the autocomplete over the form,
under a name the traveller had no intention of changing - the dialog read as
though it were replacing the venue.

Two fixes, because either alone leaves a hole:

- an EDIT focuses no field. `openOverlay` has already focused the `.modal`
  itself, which is what the Tab trap and the screen-reader announcement need,
  so the first Tab lands on the first field and nothing searches. A NEW item
  still focuses its first useful field (the airport pair on a flight, Title
  otherwise), because there the traveller is about to type.
- `focusQuiet()` marks a focus as PROGRAMMATIC and the combobox skips its search
  for those. A human focusing a filled field is asking to see the matches; the
  app moving the cursor is not. This also covers the blocked-save path, which
  focuses the first invalid field and could land on `#inTitle`.

An unrelated edit also keeps the resolved place byte for byte (the item-form
save carries `prev.place` when the title and city are unchanged); changing
either drops it, because the old place ID is no longer that row's.

### Traps found while fixing this

- **app.js destructures ~120 names from TripLogic.** A new export is invisible
  until it is added there, and the failure is a `ReferenceError` at RENDER time,
  not at load - `node --check` and the whole node:test suite pass, and only the
  browser E2E catches it. (`dayMorningCity` was already in that list; adding it
  twice is a `SyntaxError`, which at least fails loudly.)
- **`placeContextFor` calls `dayMorningCity` per row per render.** That walks and
  sorts the whole trip, so it is memoized per (trip, date) and the memo is
  cleared at the top of `render()`. A memo that outlived a render would serve a
  stale city after an edit.
- **Every E2E fixture that seeds `trip-planner:venuegeo:v2` had to change.** The
  store is area-keyed now, so a fixture seeded under a bare query is simply never
  found and the suite reads as a distance regression rather than a stale
  fixture. Seed through `placeCacheKey(q, { city })`.
- **The retry condition is not "the query changed".** The commonest real
  `mapsQuery` already names the city ("Royce' Chocolate Tokyo Station"), so
  gating the retry on a changed query skipped the exact case that failed. It is
  gated on "the query changed OR we now have a restriction to apply".
- **A mock that ignores `locationRestriction` proves nothing.** The Places
  double in the geo tests filters candidates by the box, because the whole
  mechanism the retry leans on is that a restricted search cannot return the
  wrong region.
- **Every tp-places mock in the E2E suites had to echo `id`.** A mock that
  returns a fixed result list keyed only by query text no longer lands at all,
  because the client re-keys responses on the id it sent. The symptom is silent:
  no ratings, no badges, and a duplicate lookup on the next render (the cache
  never filled, so the reservation never held).
- **`#assistBtn` is inside the overflow menu at 390px**, so a selector click on
  the hidden original does nothing and the panel never opens. Drive it with a
  programmatic `.click()` on the real button, or go through the menu proxy.

### privacy.html moved with the code (it always has to)

Two promises changed, and both are checked by
`tests/static/trip-planner-assistant-privacy.test.mjs`:

- **The Places paragraph** said the function "receives the venue search text
  ... not the whole trip". It now also receives the item's CITY, the trip's
  country when known, and that city's cached centre point - the geography the
  whole wrong-branch fix turns on - so the paragraph says so, says why (without
  it the rating and hours shown belong to a place you were never told about),
  and says what is still not sent. It also now discloses that the resolved
  place ID and coordinates are STORED with the item, and therefore synced and
  included in a share link.
- **The logging paragraph** gained the `TP_PLACES_DEBUG` diagnostic mode: off by
  default, records the query, the expected city and the candidate's name,
  address and coordinates, and never records who asked.

And `place` joined `ASSIST_OMITTED_FIELDS`, because `slimTripForShare` is also
the assistant's projection: a place ID and a coordinate are useless to a model
(it cannot look either up), they compete for the trip's size budget, and
shipping them would have quietly widened what "the trip contents" means in the
paragraph about what reaches Gemini. The model's cue that an item already has a
place is its `mapsQuery`, which still travels.

### Two bugs the live validation found that the tests had not

Both were found on 2026-08-27 by driving the REAL handler and the REAL app
against provider data instead of fixtures, and both are the same lesson: a test
that injects its own value cannot see a bug in how that value is produced.

**1. The retry was dead code.** The handler reserves quota with
`billableMax = <number of non-generic queries>` - one slot per query. A query's
own first Place Details call took that slot, so the retry's `claim()` always
failed and the geographically constrained second look never happened. The
pipeline tests all passed because they call `resolveQueries` directly with
`budget: 10`. It was invisible in every mock and obvious the moment a real
handler's upstream call log was read: search, details, and then nothing.

It mattered most in the commonest batch of all - ONE recommendation - which is
exactly the shape of the report the retry was written for. Fixed by reserving
bounded headroom (`retryHeadroom`, capped at `RETRY_HEADROOM_MAX` = 4) on top of
the first lookups. The headroom is an upper bound, never a charge: step (7)
already releases every unspent slot, so a clean batch still costs exactly what
it used, and the cap keeps a 12-query batch from reserving 24 against the
monthly ceiling while it is held. Pinned by
`netlify/functions/tests/tp-places-retry-budget.test.mjs`, which drives the
whole handler so the budget is the real one.

**2. Three surfaces, two URLs.** The rating chip on a card rendered Google's own
`googleMapsUri`, while the card's Maps link and the itinerary row both preferred
the place ID. Both forms are valid Google Maps URLs pointing at the same entity,
so nothing was WRONG - but one recommendation showed two different URLs for one
place, and the Maps URL was supposed to survive from card to itinerary
unchanged. That is the same "two surfaces, two answers" shape the whole round is
about, surviving in the one spot nobody had unified.

`placeEntryUrl(entry)` is now the single definition and all three read it. The
place ID wins because it is the form we can ALWAYS produce: a row rendering from
its saved record has the ID and, by Google's caching terms, may not have kept
`mapsUri` at all - so preferring `mapsUri` anywhere makes that row the odd one
out by construction.

### The follow-up round: discovery answers hold only verified places

The round above made an unverifiable recommendation SAFE. The owner's next ask
was that it also be ABSENT from a "find me places" answer: three requested
places should be three real places, not two real ones and a card for something
the model made up.

**The distinction is drawn from the TRAVELLER'S words.** `assistDiscoveryIntent`
reads their message, not the model's output - it is our own text, it exists
before the reply arrives, and it cannot be hallucinated. "Find me 3 chocolate
shops" is discovery (they named nothing, so an unverifiable candidate is an
invention); "add Royce Tokyo Station" is not (they named it, so their words ARE
the answer and swapping in a different business would answer a question nobody
asked). The model may also declare it, but that is the weaker signal and it
only ever ADDS discovery, never removes it.

The verb pattern is a closed list on purpose: a false positive here silently
deletes a venue the traveller typed. It cost one iteration to get right -
"find me some good ramen spots" has three filler words between the verb and
the noun, and a fixed adjective slot could not reach past them.

**Render order inverts for discovery.** Ordinary turns render cards and paint
ratings in as they land; a discovery turn cannot, because the unverifiable card
would already be on screen as a normal actionable recommendation. So it holds
the answer behind one muted line, resolves, replaces, and renders once. The
cost is a wait; the trade is right for a question whose entire value is that
the answers are real. `DISCOVERY_WAIT_MS` (12s) bounds it, and anything
unresolved when it expires counts as unverified - the honest reading.

**Replacement is deterministic, and that was the important design call.** The
obvious implementation is another model turn ("that one was not real, suggest
another"). It was rejected: it spends a request from the traveller's 30/day
allowance, adds 8-14s to an answer that has already been waiting, needs its own
loop guard, and produces another invented name at the same rate as the first.
Instead `tp-places` gained a `discover` mode - one free `locationRestriction`
search returns a page of candidate IDs and each is verified through the same
`verifyArea` gate. We already know the category and the city; the provider can
answer that directly with real places.

**The name gate does not apply to discovery, and could not.** A named lookup
asks "is this the same business the model named?"; discovery asks "which places
are these?" and nobody named one, so `matchConfidence("nama chocolate Tokyo",
"Musee Du Chocolat Theobroma")` is 0 by construction and would reject every
correct answer. What replaces it is that the SEARCH is restricted rather than
biased - a biased discovery search is the original bug with a wider net.

**An unrated place is not offered as a replacement**, though a named lookup
keeps one. The traveller asked for GOOD places and this candidate is only being
offered because another failed; "we found you something, we just cannot say if
it is any good" is not a recommendation.

**Prose is sanitized, not regenerated.** Regenerating needs another model turn
to rewrite text that is mostly correct, and the sentences about the surviving
places are worth keeping as written. `rebuildAssistProse` drops blocks naming a
rejected venue and no surviving one, corrects the count claim, and adds an
honest note. Two rules keep it from eating good text: a block naming BOTH a
kept and a rejected venue is kept (the corrected count is what stops the answer
over-claiming), and a name must share TWO distinctive tokens before it matches -
"chocolate" alone must never delete a paragraph about a different shop, which is
why PROSE_STOPWORDS exists.

**Seeding is how a replacement reaches its card.** The discovery response IS
the resolution, so `createPlacesQueue.seed(key, entry)` files it under the key
the card will ask for. Without it the card would re-resolve by name: a second
billed call, and one the name gate could refuse, because the model never named
this place.

**Dedupe is by identity, never display text** (`placeIdentityOf`: place ID
first, area-aware key as fallback), and the `exclude` list sent to the provider
carries the rejected candidates as well as the kept ones - so a place we just
refused cannot come back as its own replacement, and an excluded candidate is
never even fetched, because looking costs $0.02.

### Two defects the live pass caught in this round too

Both were invisible to the unit tests and to the E2E, and both were found by
looking at what the real app actually rendered.

**1. A silent fallback hid a missing import for a whole E2E run.**
`placesCacheUpdates` is used by `proposalFromDiscovery` but was never added to
app.js's `window.TripLogic` destructuring, so every discovery answer threw a
ReferenceError - straight into the `.catch` that falls back to the ordinary
render. The only symptom was that discovery quietly did not happen: cards
appeared instantly, the invented venue among them, exactly as before the round.
The fallback now `console.error`s as well as debug-logging, because a fallback
that hides its own cause is how a feature silently stops existing. app.js
destructures ~120 names from TripLogic and a missing one is a RUNTIME error in
one branch - `node --check` and the whole node:test suite pass. There is now a
sweep for it in the round's notes; run it after adding any TripLogic export.

**2. A replacement card could not be accepted.** `validateTripAction` does not
assign `pid` - `validProposalsFrom` does - so a proposal built from a discovered
place rendered with `data-proposal-id="undefined"` and no entry in
`assistActions`. Its "Add to trip" button did nothing at all, on the one card
the traveller is most likely to press, because it is the one we went and found
for them. Replacements now take a pid and register their action exactly as
model-authored proposals do.

**3. A reply with no place in it crashed into the same fallback (owner report,
2026-11-30).** On the copy tier `assistLastPlan` and `assistLastRequest` outlive
the guided request that set them, so ANY reply pasted afterwards is a discovery
turn, including one that only edits existing items. `verifyDiscoveryProposals`
found no place to look up and returned the bare proposals as `kept`, whose
entries are `{proposal, lookup}` everywhere else; the success path read
`k.proposal` (undefined) and `proposalCard` threw on `.pid`. The cards still
appeared, through the fallback, so the only symptom was the console line.
`renderAssistAnswer` now renders a discovery turn whose valid proposals hold no
place (`discoveryLookup`) the way the fallback did: prose as written, one card
each. It does not take the ordinary branch, because `planReplyIncomplete` would
call a pure-update reply to a remembered plan "did not send any items". The
early return now has the right shape too. Pinned in
`tests/agenda-import-app.test.mjs` through the real app.js.

### What these rounds deliberately did NOT do

**Replacement never spends a model turn.** The obvious way to replace an
unverifiable recommendation is to ask the model for another one. It is not what
happens, and the reasons are worth keeping: a second Gemini turn spends a
request from the traveller's 30/day allowance silently, adds 8-14s to an answer
that has already been waiting behind verification, needs its own loop guard, and
invents names at the same rate the first turn did - so the replacement can fail
verification too and the loop earns nothing. The provider already knows which
real places match a category in a city, which is the actual question.

**Only DISCOVERY answers replace.** A place the traveller NAMED is never swapped
for a different business, however unverifiable it is. Their words are the
answer; substituting a shop we happened to find would be answering a question
nobody asked. Those keep the honest unresolved state - "No rating match", a
plain search link, no rating, no distance, no hours.

**Unrated places are still recommendable in a named lookup** (unrated is not
unverified), and still excluded from every pick-one badge, because
`candidateBadges` counts only resolved entrants.

## The 2026-09-05 round: the gate that emptied the assistant, and the hotel with two locations

Three symptoms, reported together with screenshots. Two of them share a cause;
the third is independent.

### 1. "I could not verify any places for this on Google Maps"

Whole days in Krabi and Phuket came back with zero places, including turns where
the traveller named a real restaurant outright.

**Cause: `verifyArea` treated an absent locality name as proof of a wrong
branch.** With no coordinate for the expected city, the gate fell to comparing
the itinerary's HUMAN name for a place against Google's ADMINISTRATIVE address,
and a miss returned `ok: false` -> `no_match / wrong_area`:

| the itinerary says | Google's address says                            |
| ------------------ | ------------------------------------------------ |
| `Railay Beach`     | Ao Nang, Mueang Krabi District, Krabi, Thailand   |
| `Kata Beach`       | Karon, Mueang Phuket District, Phuket, Thailand   |
| `Ko Phi Phi`       | Ao Nang, Mueang Krabi District, Krabi, Thailand   |

Beaches, resort strips and islands are not administrative units, so the two
never agree, and every real venue in the area was refused **while scoring 1.00
on the name gate**. The replacement loop applied the same rule to its own
candidates, so it could not rescue the answer either: zero places, deterministically, for a
whole class of destination.

Why it was intermittent rather than constant: the coordinate branch is the one
that normally answers, and `cityPoint` is **cache-only**. On the first assistant
turn of a session the day's city has not been geocoded, so there was no point
and the brittle text branch decided.

**Fix, in three parts.**

- `verifyArea`: a locality miss with the country agreeing is now
  `{ ok: true, checked: false, reason: 'city_unconfirmed' }` - "could not
  check", not "wrong". A country that is genuinely absent IS evidence and still
  refuses (`country_mismatch`). The coordinate branch is unchanged and still
  rejects at 150 km, which is what catches the 809 km case.
- The client separates two questions that had been conflated into one flag:
  **`isResolvedEntry`** (Google returned a real entity whose name the query
  accounts for - the anti-hallucination gate, and what decides whether a place
  may be RECOMMENDED) from **`isVerifiedEntry`** (the area was checked and
  agreed - what decides whether a coordinate, a distance chip or a persisted
  place record may be drawn). Discovery now gates on the former. A hallucinated
  venue still comes back `not_found` / `low_confidence` and is never substituted.
- `warmAreaPoints` geocodes the day's city **before** a discovery batch is
  verified, so `basis: 'point'` is the normal case rather than the exception.
  Safe because `placeAreaKey` is city-first: a coordinate arriving later cannot
  re-key a lookup.

`discoverPlaces` additionally tracks whether its search was actually
constrained (a rectangle, or the city spelled into the query text). An unchecked
verdict is accepted only when it was; a genuinely global search still refuses.
Note the old `biasFor(area, true)` returned **null** with no point, so the
search documented as "RESTRICTED, not biased" was in fact unrestricted.

**THE DECISION HIERARCHY**, strongest evidence first. Only rungs 1 and 4 may
ever REJECT, and both of them reject on real evidence rather than on wording:

| # | evidence | verdict | effect |
| - | -------- | ------- | ------ |
| 1 | a coordinate for the expected area | `point`, ≤150 km | **verified**; >150 km **rejected** (`wrong_area`) |
| 2 | no coordinate, address names the expected city | `city_match` | **verified** |
| 3 | no coordinate, address names the country but not the city | `city_unconfirmed` | **resolved, NOT verified** |
| 4 | no coordinate, address names neither, a country was expected | `country_mismatch` | **rejected** |
| 5 | no usable context at all | `no_area` / `no_evidence` | unchecked, never verified |

The name gate is orthogonal and untouched: `matchConfidence` must account for
more than half of the returned place's own distinctive tokens or the candidate
is `low_confidence`, whatever its geography.

This is what separates the two cases that were being conflated. "Railay Beach"
against an Ao Nang address is rung 3 at worst and rung 1 (5 km, verified) as
soon as the day's city is geocoded - which `warmAreaPoints` now makes the normal
case. A same-named restaurant 700 km away is rung 1 (rejected on distance), or
rung 4 if it is in another country. Rung 3 is the only relaxation, and what it
buys is a *recommendation without a coordinate*: the venue is shown, but it
draws no distance, persists no place record, and links as "Verify on Google
Maps" rather than "Open".

### 2. "~27 min by taxi, ~14 km" for a 450 m walk

The Day Route map for the reported day drew stop 1 (the hotel) and stop 2
(dinner) together on Kata Beach, and stop 3 - labelled "Return to hotel",
meaning **the same hotel** - about 14 km NORTH of both.

**Cause: the hotel had two independently resolved locations, and the leg got the
worse one.** `itemDistAttrs` and `resolveOriginPoint` offered the hotel-picker
rung (`cityPoint(displayTitle(item))`, a doorstep the traveller chose, seeded
locally by `rememberPickedHotel`, needing no network) only when
`isStay(item)`. A "Return to hotel" is type `local`, so it was denied that rung,
its own Places lookup had stored no coordinate, and it fell all the way to the
city anchor - and Nominatim answers **"Phuket" with the PROVINCE**, centroid
7.9366, 98.3529, which is 14.2 km north of Kata Beach. Traced values:

| stop                | point                | identity                          | source                       |
| ------------------- | -------------------- | --------------------------------- | ---------------------------- |
| 1 Coral Lagoon      | 7.8233, 98.3008      | `c:coral lagoon hotel -seaside...`| hotel-picker rung            |
| 2 Kata Ember Grill      | 7.8210, 98.3000      | `v:kata ember grill...@phuket`        | Google Place Details         |
| 3 Return to hotel   | **7.9366, 98.3529**  | **`c:phuket`**                    | **city anchor (province)**   |

The two rows did not even share a place key: the stay's `itemMapsQuery` appends
its location (`...kata beach phuket@phuket`) while the leg uses the model's raw
`mapsQuery` (`...kata beach@phuket`), so they were two separate Google lookups
of the same building. Everything that measured the day - the card chip, the day
footer total and the route line - inherited the wrong point, which is why the
modal and the day card agreed with each other and both were wrong.

**Fix.** `legDestinationStay` / `distanceTargetFor` (trip-logic, exported and
shared) make a travel leg that ends at a stay resolve **as that stay**: same
key, same place ID, same coordinates. A leg is not an independent place and is
never geocoded, looked up or centroid-ed on its own. `itemDistAttrs`,
`resolveOriginPoint`, `primeOrigin` AND `proposalDistAttrs` all route through
it - the last one matters most, because the pre-add card and the row it became
used to derive a leg's location by different rules (the card had a hotel rung of
its own, `legDestStayName`, and the row had none), which is precisely why the
number was right until the traveller pressed Add. That helper is now deleted;
there is one rule and both sides read it.

**And a derived row refuses the centroid.** `distAttrs` stamps `data-dist-strict`
on a row whose place comes from another item, and `placePoint` returns **null**
rather than the city anchor for such a row. A city centroid is a fair answer for
a row nobody looked up; it must never fabricate a *hotel's* position. So an
unlocatable stay now yields no pin, no chip and no leg - an explicit unknown -
instead of a confident wrong number. Everything that measures a day reads this
one ladder (`readPoint` -> `placePoint`), so the card chips, the day footer
totals, the Day Route list and its map pins all move together.

**Defence in depth: `unmeasurableLeg`.** Points now carry `precision`
(`venue` | `city`) and a `cityKey`, and `dayDistanceChain` drops a leg whose
DESTINATION is a city centroid in the same city as its origin. Only the
destination is judged, and the asymmetry is deliberate: an origin that is openly
the city ("~4 mi from Tokyo") is a long-standing honest answer to a coarse
question, and suppressing it strips the chip from every trip whose hotel was
typed rather than picked - the trip-planner E2E `MV-01` block catches exactly
that over-reach, and did. A coarse DESTINATION is different: "Return to hotel -
14 km" is a claim about one named building.

### 3. An unasked-for paragraph about entry requirements

A day-planning answer opened with "Regarding your question about entry
requirements, I cannot confirm visa, passport, or health-related entry rules for
Thailand..." when no such question was asked.

**Cause: `ASSIST_HONESTY` is in every system prompt, and its entry-requirements
clause read as an instruction to DELIVER a paragraph** ("If the traveller asks
about any of them, say plainly that...") rather than as a limit on what may be
asserted. The model discharged it unprompted. The clause now says explicitly
that it is a limit on assertions, not a disclaimer to volunteer, that the
subject must not be raised unless the CURRENT message raises it, and that
earlier turns are context for the current request rather than a topic to
continue.

### 4. The chain sibling (found by verifying the fix on production)

Verifying the round against the live site turned up a fourth defect of the same
family. Asked for the hotel from the owner's own screenshots:

    query   "Coral Lagoon Hotel -SEASIDE- Kata Beach"
    got     "Coral Lagoon Hotel -SUN- Kata Beach"     score 0.80, accepted

A DIFFERENT hotel, of the same chain, 350 m up the same beach. Four of the
place's five distinctive words really are in the query, so the name gate was
not being unreasonable - and geography cannot help at all here, because the two
buildings are neighbours. Chains name properties exactly like this: `-SUN-`,
`-SEASIDE-`, `-REEF-`, `-PALM-`, one word apart, and that word is the whole
identity.

**The signal is MUTUAL disagreement.** When the place carries a distinctive word
the query never asked for AND the query carries one the place does not have, the
names are not a longer and a shorter form of one business; they are two
businesses whose discriminators contradict. `hasCompetingDiscriminator` returns
true only for that shape, so one-sided extras keep working, which is what
protects the ordinary cases:

| query | place | verdict |
| ----- | ----- | ------- |
| `Nabezo Shinjuku` | `Nabezo Shinjuku Sanchome` | pass - only the PLACE adds |
| `Ichiran (Shibuya branch)` | `Ichiran Shibuya` | pass - only the QUERY adds |
| `Hilton Tokyo` | `Hilton Tokyo Bay` | pass - one-sided |
| `Coral Lagoon ... -SEASIDE- ...` | `Coral Lagoon ... -SUN- ...` | **refused** - mutual |

**The area is excluded before judging, and that is load-bearing.** A mapsQuery
legitimately carries the city as a search HINT ("Anna's Restaurant Ao Nang"),
not as part of the name. Without excluding it, `Royce' Chocolate Tokyo Station`
would read as contradicting `ROYCE' Chocolate World` over the word "Tokyo" and
be refused on the NAME - which would be the right answer for the wrong reason,
and would stop the geographic gate ever being reached. `judge` therefore passes
its `area` into `matchConfidence`, and the 809 km case still resolves the way it
is documented to: name says yes, geography says no.

### What the tests had missed

Every address-basis fixture in `tp-places-geo.test.mjs` used a city Google
actually prints ("Tokyo", "Paris", "Kyoto"), so the address branch's **rejection
power was never exercised against a legitimate place**. One assertion there
(`verifyArea(ROYCE_HOKKAIDO, {city:'Tokyo'}).ok === false`) encoded the bug and
had to be revised; it now pins the protection it was reaching for - that an
unconfirmed candidate is not VERIFIED - instead of the over-rejection.

New coverage: `netlify/functions/tests/tp-places-locality.test.mjs` (the gate,
the discovery constraint, distinguishable failure reasons, a batch surviving one
bad candidate) and `apps/trip-planner/tests/assistant-geo-regression.test.js`
(the return-to-hotel invariant, precision-tagged legs, coordinate transposition,
hotel-by-date, prompt contract). The locality fixtures are Thai, Greek,
Indonesian and Japanese on purpose: nothing about the fix is country-specific.

## The 2026-09-05 follow-up: the anchor was wrong, not the gate

The round above relaxed `verifyArea` and the assistant got visibly better - a
realistic Ko Phi Phi day, real venues, correct Google Maps links. It still said
**"No rating match"** on The Mango Garden, a restaurant Google rates 4.8 from
3,770 reviews, next to a link that opens exactly that restaurant.

The gate was not the problem this time. **The app was telling it the wrong place
to look.**

### The measurement that ended the argument

The production endpoint, asked the way the browser asks it:

```
POST /.netlify/functions/tp-places
  { q: "The Mango Garden Ko Phi Phi", city: "Ko Phi Phi",
    country: "Thailand", lat: 11.8237522, lon: 102.4463456 }   <- what the app sent
  -> { status: "no_match", reason: "wrong_area" }

  { q: "The Mango Garden Ko Phi Phi", city: "Ko Phi Phi", country: "Thailand" }
  -> { status: "ok", name: "The Mango Garden", rating: 4.8,
       userRatingCount: 3770, placeId: "ChIJvb7PGeDeUTARJoM-VdbMTRg",
       lat: 7.7387722, lon: 98.7714123, hours: {...} }
```

Same query, same key, same field mask. Google had already returned the rating,
the review count, the Maps URI, the coordinates and the opening hours **in
full**, on the first attempt. The app threw all of it away because of the two
numbers it had attached to the question.

`11.8237522, 102.4463456` is **Ko Phi, an islet in Ko Kut District, Trat
Province** - Nominatim's top hit for the string "Ko Phi Phi", 570 km away on the
Cambodian side of the country. Measured against it, every real venue on Phi Phi
Don genuinely is outside the 150 km radius, so the gate refused all of them,
correctly, one after another.

**A wrong anchor does not reject the wrong venues. It rejects the right ones,
and it rejects every single one**, which is why the failure looked like a dense
tourist island with no restaurants in it rather than like a bad coordinate.

### The app already knew the geocode was untrustworthy

`classifyGeoMatch` scored that answer `low` when it was written to the cache
(addresstype `islet`, importance 0.127). Nothing read the score. Measured
against the live geocoder on 2026-09-05:

| the itinerary says | Nominatim's top hit | conf | coordinate |
| ------------------ | ------------------- | ---- | ---------- |
| `Ko Phi Phi`   | Ko Phi, Trat Province      | `low`       | **570 km wrong** |
| `Phi Phi Don`  | Ban Phai Lom, Don Thong    | `ambiguous` | **750 km wrong** |
| `Kata Beach`   | Kata Beach, Karon          | `low`       | correct |
| `Railay Beach` | Ao Rai Le, Railay          | `low`       | correct |
| `Ao Nang`      | Ao Nang, Krabi             | `confident` | correct |
| `Phuket`       | Phuket **Province**        | `confident` | 14 km off (the centroid bug) |
| `Tokyo`        | Tokyo                      | `confident` | correct |

**This is why islands and beaches were hit and cities were not**, and it is not
about islands: settlements come back `confident`, sub-localities come back as
`islet` / `beach` / `hamlet` kinds with importance under `GEO_WEAK_IMPORTANCE`,
which is the definition of `low`. Islands are simply where "the geocoder is
unsure" is the norm rather than the exception.

### The rule: a centroid may only REJECT when the app vouched for it

`cityPoint` was doing two jobs with one answer, and they have opposite risk
profiles:

- as a **fallback**, to draw a row roughly where it probably is. A guess is
  fine: the alternative is no pin at all.
- as **evidence**, to refuse a resolved place. A guess here is catastrophic.

They are now two functions. `cityAnchor` (app.js) returns the point only when
`classifyGeoMatch` called it `confident`; `cityPoint` is unchanged and still
feeds the "roughly here" rung, so **Kata Beach and Railay Beach keep their
chips** - both score `low` and both have correct coordinates, and gating the
display rung on confidence would have stripped them to fix an unrelated bug.

Everything that REJECTS now reads `cityAnchor`: the area gate's own anchor, the
Photon venue-point plausibility check (which was also refusing every correct
Phi Phi coordinate for being 570 km from the "city"), and the persisted-record
sanity check.

### The ladder, and why the hotel is now first

`areaAnchorFor` (moved into trip-logic; see the testability note below):

1. **the day's host stay's own doorstep**, from the geocode cache under the
   hotel's name (the picker seeds it and marks it confident, because a human
   chose that row) or from the venue cache. Offered only when the item named no
   city of its own - "Nikko" on a Tokyo day is a claim about Nikko.
2. **the named city**, and only if it was vouched for.
3. **the host stay's city**, same condition.
4. **nothing**, which downstream is "could not check" - the place still
   resolves and still shows its rating.

The stay was previously rung 3 and unreachable: the city rung won outright
whenever the geocoder had an answer *of any quality*. The traveller's own hotel
is the better anchor in every case - a building rather than a polygon's middle,
chosen by hand, and where the day actually starts.

### Two more failures the same investigation surfaced

**Maya Bay became Maya Bay Tours, and every gate agreed.** Confirmed against
master: `resolveQueries` answered `"Maya Bay Ko Phi Phi"` with a tour desk,
`status: ok`, `verified: true`, wearing the desk's 4.6 rating and its pin.
`matchConfidence` scores whole-name containment 1.00 (`"maya bay tours"`
contains `"maya bay"`), and the desk is 100 m from the hotel while the beach is
7 km offshore, so proximity *favoured* the wrong answer. **Proximity must never
decide identity.** A third gate now runs before geography:

- the place's NAME advertises a trade the query never asked for (`tours`,
  `tickets`, `booking`, `agency`, `charter`, ...) -> `broker_name`
- Google's own `primaryType` says it IS a broker and the query never asked for
  one -> `broker_kind`
- the place's kind contradicts the itinerary's own meal slot -> `kind_mismatch`

`types` and `primaryType` joined the details field mask to make this possible.
Both sit **below** the Enterprise tier the request already bills at (`types` is
Essentials, `primaryType` is Pro), exactly like `location` and
`formattedAddress`, so the SKU, the price and the request count are unchanged.

**REFUSED, with the measurement:** deriving the expected kind from words in the
query. It was written and thrown away, because those words are parts of names,
not categories - `The Mango Garden` (garden -> nature), `Phi Phi Island Village`
(island -> nature), `Temple Bar, Dublin` (temple -> worship), `Long Beach
Resort` (beach -> nature). Every one is a correct answer the gate would have
deleted, which is the exact failure this whole round is about. The only
expectation source is the itinerary's own **meal slot**, which is structured
metadata rather than a word guessed out of prose. `expectedKinds` carries the
list; a test named `REFUSED BY DESIGN` fails if anyone reintroduces the table.

**A provider that never answered was reported as an empty neighbourhood.**
`discoverPlaces` had always distinguished `upstream` from `no_candidates`; the
handler dropped the reason on the way out and the client's
`fetchDiscoveryCandidates` collapsed network errors, HTTP errors, malformed
bodies and genuine emptiness into one `[]`. Worse, `verifyDiscoveryProposals`
never asked whether the lookup queue was **switched off**: with no Places key
configured (the *default* state of this feature) it polled a cache that could
never fill for the full 12 s, rejected 100% of the candidates, and told the
traveller nothing could be verified. That turn now degrades to an ordinary one -
every candidate shown, honestly unverified. `rebuildAssistProse` takes a
`providerFailure` and says "I could not check", never "there is nothing here".

### Identity and position are separate claims

`placeRecordFrom` demanded `verified === true` or persisted **nothing**, so a
place that resolved perfectly - one Maps entity, name gate agreed - was stored
as nothing at all whenever the locality could not be confirmed. On every island
and beach that is the normal case, so Add to trip silently dropped the place ID
of a correctly identified venue, and the row re-resolved itself by name on every
reload.

They are now stored on their own evidence: **the ID whenever the place
RESOLVED** (a place ID cannot be off by 809 km - it is an identity, not a
position, and Google's terms single it out as the one value that may be kept
indefinitely), **lat/lon only when the area was VERIFIED**.

### Everything else this round changed

| symptom | cause | fix |
| ------- | ----- | --- |
| "No rating match" on four different answers at once | one string for "unresolved", "wrong city", "wrong kind" and "no star" | `placeStateLabel`, a pure function with one sentence per state; a place with a `placeId` never reads as "not found" |
| a stale answer rendering under a newer one | `assistSending` guards the request, but a discovery turn returns as soon as it has *started* verifying | a per-turn number taken before the request; both the `.then` and the `.catch` refuse to write unless it is still current |
| trip A's cards rendered into trip B's thread | the `.catch` fallback had no trip guard at all | same guard on both arms |
| a wedged endpoint lost the turn silently | `fetchDiscoveryCandidates` had no `AbortController` and no timeout | 12 s deadline, and a hang now surfaces as `timeout` prose |
| candidates rejected as unverified, then re-bought | `request()` skips a key the queue already holds, so an urgent candidate stayed in the slow lane | `promote()` before `request()`, and a final re-read that rescues late resolutions |
| a "Return to hotel" copied to another date pinned the old city | `legDestinationStay` matched by NAME across the whole trip, first hit in storage order | the day's host stay is consulted first; a named match prefers one whose own dates cover the leg |
| the 14 km phantom, roles swapped | `unmeasurableLeg` judged only the destination, so an unresolved activity became a confident-looking ORIGIN | a centroid **standing in for a named venue** cannot start a leg either; an openly-coarse day anchor still can |
| a hotel named after its own beach got the centroid tagged `venue` | `geoCache` is one flat namespace for cities, picked cities and picked hotels | a "doorstep" that is the same point as the city's own is not a doorstep |
| "try again" advised for a revoked key | every upstream failure was one `{error:'upstream'}` | `upstreamReason` classifies timeout / network / auth / model / upstream / empty; the UI stops telling people to retry what cannot succeed |
| 12:30 lunch, 12:40 at a museum 8 km away | nothing compared the printed distance with the printed times | `impossibleHops` - **travel time only**, never a guess about how long a meal takes, so it flags a day that cannot work rather than a day that looks busy |
| a day route that measured a doorstep opened Maps on a centroid | leg queries degrade to the bare city name | `data-dist-place` carries the canonical ID; `directionsUrl` takes `origin_place_id` / `destination_place_id` |

### Why the tests missed all of it

**Every existing test treated the itinerary's own area as ground truth and
varied the candidate.** All three production failures inverted that premise.
`tp-places-geo.test.mjs` has 30 tests and every one of them supplies the
*correct* point for the destination; the one whole-batch survival test
(`tp-places-locality.test.mjs`) deliberately withholds the point from its eight
survivors, so it exercised the address branch and never the point branch. Adding
a wrong `lat`/`lon` to those eight queries reproduces production exactly.

The second reason is structural: **the decision lived somewhere node could not
load.** `cityPoint` -> `areaPointFor` -> `placeContextFor` are all in `app.js`,
which is not a module, and the E2E suites that *can* load it seed `geoCache` by
hand with known-good coordinates and block the network. So the one harness able
to exercise the real geocode path explicitly stubbed it out with the right
answer. That is why `areaAnchorFor` moved into trip-logic with injected cache
readers: the boundary that failed is now the boundary that is tested.

New coverage: `netlify/functions/tests/tp-places-identity.test.mjs` (the wrong-anchor
repro, the type gate, provider failure vs zero results, one bad candidate among
eight good ones, metadata belonging to one identity, and a call-count pin so the
gate cannot get expensive), `apps/trip-planner/tests/assistant-canonical-identity.test.js`
(the anchor ladder, hotel-by-date, the standin-centroid leg, identity through
add and reload, the model-supplied-rating allowlist, the four honest labels,
schedule feasibility) and `apps/trip-planner/e2e/assistant-identity.mjs` (the
whole traveller lifecycle on Phi Phi, Kata, Maya Bay, Tokyo, a partial failure
and a 390 px phone, against a double that implements the real server's gates).

Every new test was **proven to fail against master** before being kept.

## The anchor was there and arrived too late (2026-09-06, pre-merge)

A companion to the round below, found by running the real Ko Phi Phi flow
against production. A breakfast card offered **Phi Phi Bakery** at 08:00 with a
chip reading **~94 mi from the hotel**: the hours were right, the rating real,
the Maps link opened that exact entity, and the venue was not on the island.
`PLACE_AREA_MAX_KM` is 150 km, which is **93.2 mi**, so it sat just outside the
radius the coordinate branch exists to enforce - and that branch never ran,
because the day had no anchor.

**The loop that caused it is fixed below, not here.** The round below keeps a
resolved place's own coordinate instead of withholding it until the area is
verified, which is what lets the venue cache fill on an island at all; once it
fills, `areaAnchorFor`'s existing hotel rung reads it. An earlier version of
this round added a THIRD source to that rung, reading the same coordinate out
of the places session cache directly. It was removed on reconciliation: two
mechanisms for one fact is how a ladder rots, and the surviving one is the one
that also fixes the row's own position.

**What is left is ordering, and it is not redundant.** A candidate lookup bakes
the anchor into its own `area` at the moment it is built, so an anchor that
lands a second later is an anchor nobody used - and on the first assistant turn
of a session the hotel's row lookup (normal priority, IntersectionObserver) is
racing the candidate batch (urgent). `warmStayAnchors` resolves the day's host
stay FIRST, bounded at 4 seconds, free whenever the row already resolved it,
and then the existing rebuild pass re-derives every candidate lookup. Pinned in
the browser (`e2e/schedule-slots.mjs`): the hotel is looked up before the
candidates, and the candidates then go out carrying its coordinate rather than
city and country alone.


### The other thing that live run found: a plan that never arrived

A guided plan answered with a paragraph - "Here is a plan for your day on
October 6th" - and no fenced block. No cards, nothing to add. The panel renders
the promise and falls silent, which is worse than an error, because the
sentence says the work was done.

> **THE PROVENANCE OF THIS SECTION WAS WRONG, AND THE CORRECTION IS THE MORE
> USEFUL FINDING.** It was written up as "seen twice in three live production
> runs". It was not seen at all. The live harness leaked a headless Chrome on a
> fixed CDP port; every later run attached to that same browser, and the app
> was faithfully restoring the FIRST run's chat history - which persists the
> assistant's prose and deliberately does NOT persist the proposal cards. Those
> runs made zero model calls. The identical byte-for-byte prose across "three
> runs" was the tell and it was read past twice, including once while
> explicitly hunting for the cause.
>
> **The lesson that generalises: a replayed chat thread is indistinguishable
> from a model that answered with prose and no actions.** Anything driving this
> app against a live model must use a fresh profile AND a fresh trip id per
> run, or it will manufacture exactly this bug. `e2e/helpers.mjs` gets this
> right by construction (one profile per suite, seeded db); a hand-rolled probe
> does not.

It is also **not reply-size truncation**, which is the other thing it looks
like and the first thing assumed. `maxOutputTokens` is 12,000 and tp-assist
appends `TRUNCATION_NOTE` on a `MAX_TOKENS` finish; neither was present.

**What is kept, and why.** The defence stands on its own merits rather than on
that story: a guided plan whose reply carries nothing to add IS a failed turn
from the traveller's side, the picker had already supplied everything the model
needed, and the response is proportionate. The fenced block sits at the END of
the answer, which is the reason `TRUNCATION_NOTE` and a 12,000-token cap exist
at all, so the shape is reachable. What must not be claimed is that anyone has
measured it happening.

Three layers, cheapest first:

- **The prompt.** The plan-mode rules now say the block is not optional and
  that a paragraph promising a plan with nothing behind it is a failed answer.
  Plan mode only: a free-form "what time should I leave for the airport" is
  legitimately prose with no actions.
- **One repair turn** (`sendMessage`). A plan turn whose reply carries no `add`
  action is asked once, with `PLAN_REPAIR_REQUEST`, for the fenced block alone
  and explicitly no second paragraph. The typing indicator stays up; nothing
  appears in the traveller's transcript, because this is the app fixing its own
  turn rather than a question anyone asked. The repair's block is appended to
  the original prose, so `extractTripActions` reads the combined text and what
  renders is the single answer the turn should have been. Bounded to one, and
  never attempted on the copy/paste tier, which has no model to ask.
- **The honest note** (`renderAssistAnswer`). If the repair also comes back
  empty - or could not run - the answer says so: "That answer described a plan
  but did not send any items, so nothing was added." A promise with nothing
  behind it is the one thing that must not be rendered silently.

The certainty comes from the picker's contract travelling as data
(`planReplyIncomplete(actions, plan)`), which is the same threading the
schedule round added for a different reason. Without it the app could not tell
a broken plan from an ordinary conversational answer, and would have to guess
from the prose.

## The 2026-11-30 round: the agenda import's own distance check, and opt-in ratings

**The report.** The owner pasted a one-day-per-stop agenda (43 items, Tokyo to
Phuket) into "Add the AI's reply". The summary said every new stop on the
Khao Lak day was "about 216 km from that night's stay, Z42 Khaolak Resort"
(the resort's own pool included), every Phi Phi stop "about 607 km" from
Talayon Phi Phi Hotel And Resort, raised two impossible-travel lines on the
same numbers, left 41 timed places "not checked", and held one item back.

**Root cause 1: a new path that bypassed the centroid rules.** Reproduced from
live Nominatim answers (2026-11-30) scored by the app's own `classifyGeoMatch`:

| name | Nominatim's top answer | conf | distance to the real stay |
| --- | --- | --- | --- |
| `Khao Lak` | a peak in Phatthalung Province | `low` | 215.6 km |
| `Ko Phi Phi` | Ko Phi, an islet in Trat Province | `low` | 607.1 km |

The stays were right (their persisted Google records). The new stops had no
record yet, so `placePoint` handed each one its city centroid as a `standin`,
which is the honest "roughly here" rung for a chip. PR #697's
`agendaDistanceChecks` then measured that centroid against the stay with a raw
`distKm` and fed it to `impossibleHops`, reading no precision, no `standin` and
no confidence. The Days chain never had this bug: `unmeasurableLeg` refuses a
centroid inside its own city, so the same rows drew no chip. The 2026-09-05/06
fixes were correct and still hold; the import was a new consumer that rebuilt
the ladder's inputs itself (`cachedPointOf` also passed every activity's title
to the hotel-picker rung, which only a stay may use) instead of going through
the path the rows use. Not stale data, not a regression of an old fix: an
overlooked new path.

**Fix: one rule for any distance WARNING, one derivation of where an item is.**
`warnablePair` (trip-logic) decides whether two points may carry a claim: two
venue points always; a city centroid only when `classifyGeoMatch` vouched for
it (`confident`) AND the other end is in a different city. `impossibleHops`
applies it, so the assistant cards' schedule line (which passed only lat/lon
and had the same hole) and the import both inherit it; the import's
far-from-stay check applies it directly and counts what it could not measure.
`itemLocation` (app.js) is now the one derivation of an item's placePoint
inputs, used by the Days rows (`itemDistAttrs`) and the import
(`cachedPointOf`). Chips are unchanged: a weak centroid stays the labelled
"roughly here" estimate the 2026-09-05 round chose (Kata Beach and Railay
Beach score `low` with correct points), and same-city legs on one stay
refused. A WARNING is a claim, so it is held to the stricter rule. Remaining
limitation: a chip for a leg BETWEEN two cities can still be measured from a
`low` centroid, as it was before this round.

**Root cause 2: the held item was a rule bug.** "Bang Niang Market" 17:00-18:00
and "Bang Niang Market - street food" 18:00-19:30 were held as a possible
duplicate because `agendaTimeRelation` called any two starts within 60
minutes "near", spans or not, contradicting its own comment and the README
("later the same day with no overlap is a repeat visit"). Two real spans that
do not overlap are now a sequence; the hour window applies only when an
entry's length is unknown.

**Root cause 3: "41 not checked" was by design, and now has a door.** The import
made no lookup, so hours existed only for places this session had already
resolved. The summary now offers **Check opening hours on Google (N places)**:
one press, a dialog with the count and the lookups left (the bulk-ratings
pattern), then the same queue, dedupe and quota as every lookup, without
ratings. Verdicts use the cards' minimum visit window (`recommendWindowMin`);
the import used to count "closes too soon" as open. Google's dated hours cover
only the coming days, so a later holiday or seasonal closure is said to be
unknown, never implied checked.

**Google ratings are opt-in (owner, 2026-11-30).** Before: every assistant card,
Review-one-by-one card, stay anchor, hotel pick and discovery request fetched
`rating,userRatingCount`, and any rating in the session cache was painted on
every surface. Now a query carries `ratings: true` only for an explicit
"Check rating" (row, card, form hotel) or the confirmed bulk load, and
`tp-places` uses `detailsMaskFor(false)` otherwise. Measured on the request
(the field mask a fake Google honours), not on the UI.

- **Cost.** No saving per lookup: `regularOpeningHours`/`currentOpeningHours`
  are Place Details Enterprise, the same SKU as `rating` (Google's data-fields
  table, re-read 2026-11-30), and a request bills once at its highest SKU. A
  place resolved without a rating and then rated costs TWO lookups where it
  used to cost one. What changes is that no rating is requested that nobody
  asked for.
- **Consent is per surface family.** `rowRatingAsked` (rows, bulk load) and
  `cardRatingAsked` (cards, the form's hotel) are separate, so a rating checked
  on a Days row never appears on an import card unasked, nor the reverse. A
  row whose place holds a rating it did not ask for reads `idle`, not `loaded`
  (found by the Places e2e: the button hid with no star beside it).
- **Discovery** no longer drops unrated candidates (it cannot know), and
  `placeQualityScore` ranks without a rating unless one was asked for.
- **Server sharing** of one Details call inside a request is keyed by the
  rating question: a rated call may answer a query that did not ask (the star
  is stripped for it), never the reverse. In a mixed batch where the rating-free
  query happens to start first, the place is fetched twice.

**The import contract audit** (same round): `meal` is case-insensitive like
`type` (one `"Dinner"` used to block a whole agenda); an AI paste marked
`cancelled` lands To book and says so, like `booked`; a stay's dropped start
time is noted; the agenda copy prompt's contract offers adds only (the general
one offered update, remove and group, which the import format then forbade)
and takes its status list from `AGENDA_AI_STATUSES`. `costNote` is 80
characters everywhere (form, sanitizer, importer, prompt); there is no 110
limit anywhere in the code or history (`git log -S`). A `costCurrency` with a
null `cost` is still stored as given; nothing was found reading it.

**Found in the final review (independent read of the whole diff).** The hours
check offered and counted places a press could not send (already in flight,
or parked ten minutes after an `unavailable` answer), so its dialog promised
lookups that never happened, and a `no_match` place read "not looked up on
Google yet". `agendaScheduleCheck` now gives each unchecked place its real
reason and offers only sendable ones (`createPlacesQueue().isDeferred`). And a
`no_match / unrated` entry, which only a RATING request produces, crossed
consent: a card's check made the itinerary row read "No rating yet" unasked.
`rowRatingState` and `paintRatingSlot` now treat it as a rating answer.

**Short text fields never lose their overflow (fixed after #703).** The owner's
real export carried a 103-character `costNote` ("...to cancel the KP4WZR Oct 25
leg only"). `repairItemFields` (2026-08-22) capped `costNote` at 80 on EVERY
load and wrote the repair back, so one boot stored "...to cancel the" with no
notice, and the JSON file import and share links (`sanitizeItem`) sliced the
same four fields silently too. How a 103-character note reached storage was not
established (the form, the importer and the assistant all cap at 80).

The category is fixed, not the field: for `title` (120), `location` (80),
`costNote` (80) and `confirmation` (40) (`TEXT_KEPT_WHOLE`), `keepWholeText`
keeps a shortened copy ending in an ellipsis and appends the WHOLE original to
`details` as "<Field> in full: ...". It runs in repair (every load and every
remote delivery) and in `sanitizeItem` (file import, share link, pasted
agenda). Chosen over a `detailsOverflow`-style split for `costNote` because it
changes no storage format and no cap: `details` is already protected from
older app copies by that split, and once moved the field is within its cap, so
a later load writes nothing. A pasted agenda now lists such a field as a note,
not as "would be lost" with an approval. An older copy that loads the
over-long value BEFORE any new copy has repaired it still cuts it; that code
is already running and cannot be changed.

## The 2026-09-06 round: identity without position is still a guess

**The report.** Nov 3 2027, Ko Phi Phi. TalaYon Hotel Phi Phi Island -> The
Mango Garden is a 258 m walk; Google's own directions say 210 m and three
minutes. The row printed `~344 km`, the day footer printed `🚕 344 km`, and the
Day route map plotted the two pins on opposite sides of the Gulf of Thailand -
beside a Maps link that opened the correct restaurant on the correct island.

**The two coordinates, both wrong, both from a different hole.** Reproduced
exactly (344.4 km) from live provider captures:

| endpoint | what the app used | where it came from | error |
| --- | --- | --- | --- |
| TalaYon Hotel (origin) | 11.823752, 102.446346 | `cityPoint('Ko Phi Phi')` - Nominatim's first answer is เกาะผี, an islet in **Trat Province** | 606 km |
| The Mango Garden (destination) | 10.0941684, 99.8293127 | Photon's first answer for `The Mango Garden Ko Phi Phi` - a cafe named **exactly** that on **Ko Tao** | 286 km |

**Why the links were right and the map was wrong.** They read different things.
Identity came from `item.place.id` (`canonicalPlaceId` -> `placeMapsUrl`), which
is the Google place ID Add to trip accepted. Position came from `placePoint`,
a ladder of cache lookups keyed by a **text query** that never once read
`item.place`. One row, two location models, and nothing compared them. That is
the split identity in its purest form: the app HELD the right answer and did not
look at it.

**Three defects, in the order they compound.**

1. **`placeRecordFrom` withheld the coordinate unless the area was VERIFIED.**
   The 2026-09-05 round separated identity from position, which was right, and
   then made the position wait for a second opinion, which was not. `verified`
   does not mean "Google returned a point" - it means the locality could be
   CHECKED, and on any island, beach or resort strip nothing can check it (the
   only anchor is a geocode the app itself scores `low`). So the coordinate of a
   place that resolved perfectly - one Maps entity, name gate agreed, 4.8 from
   3,769 reviews - was thrown away for want of corroboration nobody could give.
   **Discarding evidence does not produce silence. It produces a guess**, and
   the guess that filled the hole was a free global name search.

2. **The Photon gate was open exactly where it mattered.** #484 changed
   `plausiblePlacePoint(hit, cityPoint(job.city))` to `cityAnchor(job.city)` -
   correctly, because a wrong centroid must not reject a right venue - but
   `plausiblePlacePoint` returns **true** for a null anchor ("silence is not
   evidence"). Combined, that means: where no centroid can be trusted, *nothing
   is checked at all*. Photon answers every query with something, so the Ko Tao
   cafe was stored in the venue cache (30 days at the time; 29 since 2026-09-06)
   and repeated on every render.

3. **`standin` and `placeId` never survived `distancePoint`.** Both were added
   by #484 - `standin` so `unmeasurableLeg` could refuse a leg STARTING on a
   centroid handed out in place of a named building, `placeId` so a leg could
   carry canonical endpoints - and `distancePoint` rebuilds a point field by
   field. Neither field was in the list. **The guard shipped dead and had never
   fired in production**, and every leg's `fromPlaceId`/`toPlaceId` was `''`.
   A guard that is not carried is a guard that does not exist; anything a
   consumer of that shape reads MUST be named in it.

**#485 neither caused nor exposed this.** `git log -S` puts `standin`,
`fromPlaceId` and the `cityAnchor` gate swap all in `35d4dc4` (#484), the commit
BEFORE it. Before #484 the Ko Tao point was rejected - by the wrong centroid,
for the wrong reason, but rejected. #484 removed the accidental protection and
added the intended one dead.

**The fix, structurally.**

- **The canonical rung is the FIRST rung.** `placePoint` takes a `canon` point
  and returns it above every fallback. A resolved place's own coordinate
  outranks a name search, a picker doorstep and a centroid; none of them may
  stand in for it. The point rides on the row in `data-dist-plat`/`plon` beside
  `data-dist-place`, so the surfaces that read the DOM reach the same place.
- **Position follows identity.** `placeRecordFrom` and `placesLocationUpdates`
  keep the coordinate whenever the place RESOLVED. `verified` stays, as what it
  actually is: a note on corroboration, not a licence to exist.
- **The defence moved to where evidence lives.** `normalizePlaceRecord` still
  measures every point against a VOUCHED-FOR anchor on read and drops it beyond
  `PLACE_AREA_MAX_KM`. A confident Tokyo anchor still refuses a Hokkaido branch
  (the 809 km chip is exactly as impossible); an untrusted one refuses nothing,
  which is the rule the rest of the file already follows.
- **`canonicalPointFor` mirrors `canonicalPlaceId`.** A HAND-ADDED stay never
  gets `attachResolvedPlace` (it runs only on the assistant's accept path), so
  the saved record is consulted first and this session's resolution second -
  through the same two boundaries. Stamping the ID but not the point is what let
  the links and the map disagree in the first place.
- **The Photon gate demands evidence, and refuses without it.** `venueGateAnchor`
  tries the vouched-for centroid, then the itinerary's own `areaAnchorFor`
  ladder (the day's stay is a building the traveller chose). With neither, the
  hit is refused. This does NOT restore #484's empty island: a place that
  resolved now carries Google's own point, and this rung only ever answered for
  rows nothing resolved.
- **`trip-planner:venuegeo:v1` -> `v2`.** Points that entered through the open
  gate lived 30 days (the store's TTL at the time; 29 since 2026-09-06), so a
  traveller already carrying one would keep seeing
  344 km after the fix. Renaming the store is the only way to be sure. Cost: one
  re-lookup per venue on screen. Every E2E fixture seeding the old key moved.
- **Impossible geography is said out loud, never hidden.** `contradictoryPair`
  stamps `suspect: 'same-city-far'` on a leg whose two ends the app itself puts
  in ONE city and then measures past `PLACE_AREA_MAX_KM`; `paintDayDistances`
  logs it through `placesLog` with both endpoints. The number still renders -
  suppressing it would hide the fault from the next session too.

**What made this findable, and what nearly hid it.** The 344 km was reproducible
from two `curl`s: Photon for the venue, Nominatim for the city, then the app's
own `distKm` over the two answers - 344.4 km on the first try, against a reported
"344 km". Provider captures beat reasoning about provider behaviour. What nearly
hid it: `e2e/assistant-identity.mjs` block A is the SAME island, the same
restaurant and the same day, and it passes - because it seeds the hotel into the
geocode cache as a confident doorstep. The owner typed their hotel instead of
picking it, so nothing on the day had a trustworthy coordinate. **A fixture that
seeds the good case is a fixture that cannot see the bug**;
`e2e/canonical-coordinates.mjs` removes exactly that one seed and reproduces the
failure byte for byte (chip `~214 mi` = 344.39876 km, footer `🚕 214 mi`).

**What reviving the standin guard flushed out.** `e2e/audit-fixes.mjs` MV-01
seeded its two hotels under `'<title> <city>'`, and `itemMapsQuery` does not
repeat a city already spelled inside the title ("Hotel Ryumeikan Tokyo" in
Tokyo), so both entries were keyed `hotel ryumeikan tokyo tokyo@tokyo` and no
read path ever asked for them. The day therefore anchored on the Tokyo centroid
while the chip was LABELLED with the hotel's name - the same false statement
about a specific building that the guard exists to refuse, sitting green in the
suite for as long as the guard was dead. Seeding the key the app actually
derives makes MV-01 measure ~1.1 mi from the hotel's own doorstep, which is what
it always meant to assert.

**And the cost #484 feared did not arrive.** That round worried that judging a
coarse ORIGIN would "strip the chip from every row of a trip whose hotel was
typed rather than picked". That was true when the only rungs were a picker
doorstep and a centroid. It is not true now: a typed hotel that Google resolves
carries its own canonical point, so what loses its chip is only a stay nothing
can locate at all - which genuinely has no position, and whose first leg was
never a measurement.

### The follow-up: a row the traveller TYPED keeps its resolution too

Read off the owner's own synced trip on 2026-09-06, which is the only reason it
was found: every activity on the Ko Phi Phi day carried a canonical record, and
`TalaYon Hotel Phi Phi Island` - the stay they had typed, and the ANCHOR of the
whole day - carried `place: NONE`.

`attachResolvedPlace` runs on the assistant's accept path and nowhere else, so
anything added through the form never kept the identity the app had already paid
Google for. Nothing looked wrong, because the session lookup feeds
`canonicalPointFor` and the row resolves correctly while the tab is open. It
simply re-resolved from a text query on every load, and until that landed the
day had no anchor at all.

`persistResolvedPlaces(results)` now runs when a Places batch lands. Three
guards keep it from becoming write churn: it only considers items whose lookup
is IN THAT RESPONSE (a warm repaint writes nothing), it saves once for the whole
batch, and it saves `outsideHistory` so a background resolution never becomes an
Undo step. `save()` already refuses in shared mode.

**IT FILLS A HOLE. IT NEVER OVERWRITES AN IDENTITY, and the first draft did.**
That draft compared the whole record and wrote on any difference, so a lookup
landing on boot quietly replaced a stored place ID with whatever the batch
answered - the "the app changed the place under me" failure of this very round,
reintroduced from the other end. `e2e/places.mjs` P13 caught all three symptoms
(a saved record not surviving boot, an unrelated time edit rewriting it, a
rename re-pointing it). The rule now is:

  - no record at all -> write it. This is the case the report was about.
  - a record with a DIFFERENT id -> never touched. A saved identity is the
    traveller's; a background re-resolution is not a licence to replace it.
  - a record with the SAME id but no usable coordinates, or coordinates aged
    past the 29 days we hold them -> position refreshed, identity untouched.

**One existing assertion changed, deliberately.** P13's third check asserted
`!place` after a rename. That tested ABSENCE as a proxy for "the old identity
did not follow the new name", which was the only way to express it while records
could arrive solely through the assistant. A renamed row now legitimately
re-resolves under its new name, so the check asserts the invariant directly
(`place.id !== 'PID_KEEPME'`) and a second one requires any record present to
belong to the new name. Strictly more specific than what it replaced.

**`privacy.html` was already wrong before this round touched it.** It still
described the pre-2026-09-06 rule ("coordinates only when the lookup could
confirm the city"), which the canonical-coordinate round had already replaced
and had failed to update - a binding document left stating something false for
the length of one PR. It now describes what actually happens: the coordinates
are kept whenever Google returns them, dropped on read when a TRUSTED city
position says they are far outside it, expiring at twenty-nine days, and applying to
a row whether it was typed or accepted. `Last reviewed` moved with it. Checking
that page is part of the diff, not a follow-up, and this is the second time this
codebase has learned it.

**Coverage.** `tests/canonical-coordinates.test.js` (18 pure tests: the carried
fields, the revived standin guard, resolution-keeps-its-point, the 809 km
refusal, the reported day, the contradiction detector, a **generic** small-island
lifecycle with no Thai place names at all, and return-to-hotel) - 11 of the 18
fail against master. `e2e/canonical-coordinates.mjs` (19 checks over the real
flow: Add to trip, reload, chip, footer, Day route pins, both links, cache
hygiene) - 9 fail against master. Two older tests that pinned "an unverified
resolution loses its coordinate" were REWRITTEN rather than deleted: they now
pin the rule that replaced it, and the 809 km case they were protecting is
asserted directly.

## A hop too short to offer modes is still a walk (2026-09-06)

Owner report, from their own Nov 3 on Ko Phi Phi: dinner at Acqua Restaurant is
**93 m** from their hotel, and that walk home was totalled in the day's **taxi**
column.

`modeOptions` refuses anything under 100 m, deliberately: "two geocodes on the
same point are not a journey", and offering "a 0 m walk heading north" for a
duplicate pin would be worse than offering nothing. That is the right answer for
the route modal, where the question is *how would you travel this*.

`hopTravel` asks a different question - *this leg exists, which column does it go
in* - and it inherited the refusal. It returned `null`, and `dayTravelTotals`
buckets a null hop as a ride:

```js
byMode[hop && hop.key === 'walk' ? 'walk' : 'ride'] += leg.km;
```

So the SHORTEST legs on a trip, the ones that are unambiguously walks, were the
ones counted as taxi rides. It is invisible in the total (93 m inside 14 km) and
wrong in the only way that matters: the footer said the traveller took a taxi
across the street.

`hopTravel` now answers `walk` below the floor, with the same arithmetic
`modeOptions` uses for one. `modeOptions` itself is untouched and a test pins
that it still returns `[]` for the same distance, because the two callers want
different answers and that is the whole point.

**The general shape:** a guard written for one caller was inherited by a second
caller asking a different question. Worth looking for wherever a helper wraps a
stricter primitive - the inherited refusal does not announce itself, it just
falls into whatever the `else` branch happens to be.

## An unlocated stay has to say so, where the stay is (2026-09-06)

**The problem.** A stay entered under an informal name may have no
confident match. Refusing to guess protects the traveller from distances
measured from the wrong building. The failure was silent on the stay itself.

A small `1 not located` in the day footer did not identify the missing stop.
When the stay anchors the route, the traveller needs to know why the first
leg has no reliable distance and which name to correct.

**The app already knew how to say this.** `paintRatingSlot` renders
`placeStateLabel` on the assistant's own cards - "Not found on Google",
"Different city", "Different kind of place". It simply stopped saying it the
moment a place became a saved itinerary row: `paintTripMapsLink` returns early
unless `status === 'ok'`, so an unresolved row is pixel-identical to one whose
lookup has not landed yet.

**Three surfaces, ONE definition of located.** `stayIsLocated(item, lookup)`
asks `placePoint({ strict: true })` - which is already the app's word for "a real
position or nothing", the rung that refuses a city centroid standing in for a
named building. The row warning, the day-header warning and the footer all ask
it, so they cannot disagree with each other or with the chips: if it says
located a chip can be drawn, and if it says not, no chip could have been.

The naive test - `chain.anchor === null` - is WRONG and was the first attempt.
The anchor is deliberately non-strict, so an unlocated stay still yields the city
centroid: a point, tagged `city` and `standin`, that `unmeasurableLeg` then
refuses to draw a leg from. The chain HAS an anchor and the day has no chips, so
testing for null reports "located" about a hotel nobody found.

**Where it renders, and why both places are needed.** A stay is a ROW only on
its check-in and check-out days (`dayEventsFor` pushes `checkin` on startDate and
`checkout` on endDate). On every night in between it is the day's ANCHOR and
nothing else. The stay row alone cannot show a warning on those days.
So:
  - the stay's own row carries `Location not verified` (check-out is suppressed,
    as its cost and Maps cells already are: it repeats a booking);
  - the day HEADER carries `Could not locate <name>` on every night the stay
    anchors, because the day is broken on every one of them;
  - the footer NAMES what it could not locate instead of counting it, and now
    includes the anchor - previously the one failure that silently breaks every
    distance on the day was the one the strip never mentioned.

Both are `<button data-act="edit">`: the only fix is to correct the name, and
that is the existing route to the modal. Amber, not red - nothing is broken and
no data is lost, the app simply does not know where this is. `color` is pinned
`!important` because `assets/css/main.css` sets `button { color:#555 !important }`
site-wide and would silently grey it out.

**Silence is not a verdict.** Only a LANDED answer may paint. A batch in flight
must read as silence or every stay flashes a warning on load and the warning
stops meaning anything; `placeUnresolved(null)` is false for exactly that reason.
The slot is also REPAINTED rather than painted once, so it can go back to hidden
the moment a corrected name resolves.

**Nothing is invented to make it disappear.** The e2e asserts no `place` record
appears and no `data-anchor-plat` is stamped while the stay is unresolved.

### A renamed stay takes its return legs with it (2026-09-07)

Found in the owner's own synced trip while verifying the warning above, and it
is the warning's own advice biting: they corrected an unidentifiable hotel name,
and their `Return to hotel` kept the OLD one.

A return leg stores the hotel's name as **text**. That text is the only link
`legDestinationStay` has - it matches a leg to a stay by `named(s)`, comparing
the leg's query against the stay's title and mapsQuery. So a rename orphans
every leg that returned to it: `named(host)` fails, no stay matches, the
function returns null, and the leg falls back to resolving a hotel that is no
longer anywhere in the trip. It loses its position, its chip and its place ID.

**Loosening the matcher would be wrong** and was rejected. A leg naming a place
that is not a stay in this trip is a claim about that place, and the day's bed
is not a safe answer for it - "Taxi to the airport hotel" must not silently
become the hotel you are already booked into. The link is text, so the fix is to
keep the text in step at the one moment it moves.

`legsBoundToStay(items, stay)` (trip-logic, pure) returns the legs bound to a
stay by name AND by date; `carryReturnLegs` (app.js, on the item save path)
rewrites their `mapsQuery` and DELETES their stored `place`, because an identity
must never follow a name it was not resolved for. The date bound is what stops
two bookings of one chain dragging each other's legs.

**The order matters and is easy to get wrong:** the bound legs are computed
against the item as it was BEFORE the replacement, because the old name only
exists until `trip.items[idx] = it` runs.

The leg then re-resolves under the corrected name and stores the RIGHT record,
which is the system working - the e2e asserts "no stale identity", not "no
identity", and asserting the latter fails against correct behaviour.

### An element that sets `display` must restate `hidden`

The warning slot renders empty and `hidden`, and `.tp-place-warn { display:
inline-flex }` BEATS the user agent's `[hidden] { display: none }` - same
specificity fight `[hidden]` always loses when a rule sets `display` on the
element itself. So an empty amber chip rendered on every stay row and every day
header until a lookup painted it, and an empty `<button>` has no accessible
name: the a11y scan caught it as `button-name`, critical, twelve times, in a
suite that has nothing to do with places. `[hidden] { display: none !important }`
is restated beside the rule that broke it.

### Two traps this round walked into

- **A test double's refusal must be block-scoped.** Teaching the shared double to
  refuse the hotel name broke blocks A, B and C in the same file, which all use
  that stay as their anchor. `net(log, refuse)` takes the pattern per block.
- **`\s` inside a template literal is `s`.** The e2e read `textContent.replace(/\s+/g,' ')`
  inside a backtick string passed to `evaluate`; JS drops the unknown escape, so
  the regex became `/s+/g` and every "s" was replaced with a space. The assertion
  failed on `TalaYon Hotel Phi Phi I land` and looked exactly like an app bug
  mangling the name. Escapes bound for an evaluated string need doubling.

## Places billing: the free allowance is the real ceiling (2026-08-18)

**Google's billing, not our counters, is the source of truth, and they did not
agree.** Verified in Cloud Billing for project `shevato-site`, SKU
`Places API Place Details Enterprise` (`2D9A-3DE0-3766`):

| | |
|---|---|
| August 2026 usage | **2,915 calls**, $38.30 gross, -$38.30 promotional credit, **$0.00 net** |
| July 2026 | $9.24 gross, -$9.24 credit, $0.00 net |
| `GCP Free Credit` | $300 original, **$251.24 remaining**, one-time, **expires 2026-10-18** |
| `Text Search Essentials (IDs Only)` | 705 calls, **$0.00** (unlimited free; not the expensive one) |

These are HISTORICAL OBSERVATIONS, not constants to build on. **The net $0 is a
temporary promotional credit, not a free tier.** After 2026-10-18 the same
2,915 calls would be a $38.30 invoice. Everything below is designed as if the
credit does not exist.

**Pricing, re-verified:** 1,000 Place Details Enterprise calls free per calendar
month, per SKU, **per project**; $20/1,000 (i.e. $0.02) past that.

### Why 2,915 when our counter said 1,521

Traced, not assumed. Cloud Monitoring
(`serviceruntime.googleapis.com/api/request_count`, service
`places.googleapis.com`) gives the authoritative shape:

- **August 1-18: 2,987 `GetPlace` + `SearchText` split as 2,987 / 1,059**, and
  5,556 Places requests overall since July. 11 of those were answered **429 by
  Google itself** - a reminder that an upstream 429 exists and is invisible to
  the browser, because `resolveOne` turns it into a 200 `unavailable`.
- **Aug 17 alone was 1,651 `GetPlace` and 651 `SearchText`**, over half the
  month. The 07:00-08:00Z hour was 753 details + **555 searches**, and a search
  only fires on a cold place-ID cache, so that hour was ~555 venues nobody had
  ever looked up. That is the day the 30-day `usa` sample template shipped -
  **141 rating-eligible items in one trip, 422 distinct venues across all 13
  templates** - and under the old architecture every page load re-billed every
  venue in view.

Confirmed channels that spend real money and are INVISIBLE to the production
counter:

1. **Local `netlify dev`.** `.env` carries a real `TP_PLACES_KEY`, localhost
   passes the origin guard, and functions run against `.netlify/blobs-serve` -
   a LOCAL store with its own counters. Its August total was **129 owner
   lookups** that production had never seen, and the directory is wiped with
   the checkout, so its historical total is unknowable. Now gated behind
   `TP_PLACES_ALLOW_LOCAL_SPEND=1`: a key alone can no longer bill the card
   from a laptop.
2. **Anything sharing the key outside this deployment.** Only one Places key
   exists (`tp-places-ratings`), and only one Netlify site is on this account,
   but a second Netlify project (`shevato-site`, on the other account) builds
   the same repo and would have its own blob store.

**~1,265 calls could not be reconciled from data that still exists**, because
the usage blob keeps only the current hour/day/month with no history. That is
precisely why the budget carries a buffer instead of trusting the counter.

### The guard

`MONTHLY_BUDGET = 850` in `tp-places-quota.mjs`, checked for **every** billable
lookup in **every** tier via the `billedMonth` counter and reported as scope
`free_month`.

- **One pot.** The old design had two independent monthly pools (public 1,500 +
  owner 3,000) against ONE 1,000-call allowance: 4,500 authorised calls where
  1,000 were free. `billedMonth` is the sum both tiers move, and no tier limit
  may exceed it (pinned by a test). Owner traffic cannot bypass it.
- **850, not 1,000**, because our counter is not provably equal to Google's
  (see the 1,265 above). The 150-call buffer also absorbs the month-boundary
  skew, manual/dev calls, and the deliberate over-count of a failed Place
  Details request. At 850 the worst case is **$0.00**: 850 < 1,000 free.
- **Owner month sub-cap 600**, which protects VISITORS rather than the card:
  the owner was 1,202 of 1,521 lookups in August, so without it one heavy
  planning day would leave the site's real visitors with no ratings for the
  rest of the month. At least 250 always stays for the public.
- **The month boundary is shifted 8 hours later than UTC** (`BILLING_SHIFT_MS`),
  so the budget rolls over at 08:00Z on the 1st: 00:00 PST exactly, 01:00 PDT
  (an hour late), and 8 hours late if the account's zone were UTC. The rule:
  **never reset before Google does**, because resetting early hands out a fresh
  850 while Google is still counting the old month. A naive UTC month would
  have reset 7-8 hours early every single month.
- **Atomic.** The reservation runs inside the existing etag CAS
  (`updateUsage`), so 50 concurrent batches arriving with 10 calls left
  authorise 10, not 600. Pinned by a barrier test that makes every writer read
  the same counters and etag before any of them writes.
- **Persistent.** Counters live in the Blob store, so a restart, a redeploy or
  a cold start reads the same month. Pinned by a test.
- **Exhausted behaviour:** 429 `free_month` with `Retry-After` and `resetAt`
  pointing at the next boundary. The client parks the queue for the rest of the
  month rather than retrying, rows keep their plain `Google Maps` search links,
  the app is otherwise untouched, and the traveller is told once.

### Credential isolation: what may use the Places key (2026-08-18)

The 850 guard only governs calls that pass THROUGH the guarded function. Audited
what else could use the same credential, and two paths were live:

| caller | could spend outside the guard? | how it was closed |
|---|---|---|
| current production (`shevato`, fe5f021f) | no, it IS the guarded path | - |
| **any old deploy permalink** | **yes** - Netlify keeps every deploy alive forever, and old code reads the LIVE config blob | field rename (below) |
| **this laptop's `.env`** | **yes** - held the SAME key as production, verified by sha256 | key removed from `.env`, credential rotated |
| deploy previews | yes, but they run current code, so guarded | - |
| second Netlify project `shevato-site` (other account) | **no** - probed live, answers `not_configured`, it has no key | - |
| any other copy ever pasted anywhere | unknown | credential rotated |

**The field name is a version gate.** `resolvePlacesKey` reads
`cfg.placesKeyV2`, with NO fallback to `cfg.placesKey`. Every function version
ever deployed before that change looks up `placesKey`, so once that field is
removed from the blob they all resolve nothing and answer 503 `not_configured`
forever, spending nothing. A fallback would reopen exactly the hole this
closes; a test asserts the old field can never configure the endpoint.

**Rotation.** A new key (`tp-places-ratings-v2`, restricted to
`places.googleapis.com`) replaced the old one. Rotation is what kills copies
that live OUTSIDE the blob - a laptop, a note, an old paste - because those hit
Google directly and never read a field name.

**A Google-enforced backstop.** The project's `GetPlaceRequest` daily quota was
lowered from the default **100,000/day to 500/day**. This is enforced by Google
for every credential and every path, so it cannot be bypassed by anything. 500
sits just above the app's own maximum guarded draw (owner 300 + public 150 =
450/day) and cuts a runaway from roughly $2,000/day to $10/day. It is a
blast-radius cap, NOT a monthly bound: a daily quota tight enough to bound a
month under 1,000 would be about 32/day, far below what one legitimate day
needs. Do not mistake it for the monthly guarantee - `MONTHLY_BUDGET` is that.

**What this cannot do.** A Google API key used for server-to-server REST calls
cannot be bound to a particular deployment: there is no application restriction
that fits (referrer restrictions are for browser keys and are not sent on
server calls; an IP allowlist needs stable egress IPs, which Netlify Functions
do not have on this plan). So the control is POSSESSION plus the daily quota:
the credential exists only in the production config blob, and anyone who
extracted it from there could use it elsewhere, bounded at 500 calls/day.

### August 2026 is a TRANSITION month - do not reconcile against it

The guard shipped mid-month, so August's numbers cannot be used to validate our
accounting against Google Billing, in either direction:

- `billedMonth` deliberately started at **0** on deploy rather than being
  seeded with the 2,915 calls Google had already billed. Seeding it would have
  switched ratings off until September for no saving, because August's Places
  charges are absorbed by the promotional credit either way.
- `ownerMonth` was reset from **1,234 to 0** once, on 2026-08-18, as migration
  cleanup: it had accumulated under the old two-pool architecture and would
  otherwise have held the owner's own browser against the new 600 sub-cap for
  no reason. This is a ONE-TIME action; nothing about the design needs a
  recurring or manual reset, and the shared `billedMonth` ceiling governed all
  production traffic throughout regardless. Public `globalMonth` (319) was
  deliberately left alone - it is real public usage and leaving it is the
  conservative choice.
- Therefore August's Google total will exceed our `billedMonth` by design.

**September 2026 is the first clean month**: it opens at 08:00Z on 2026-09-01
with `billedMonth`, `ownerMonth` and `globalMonth` all at 0, entirely governed
by the 850 ceiling. That is the month to compare our counter against Google's
Place Details Enterprise usage, and the comparison is what would justify
raising `MONTHLY_BUDGET` closer to 1,000 later.

**Inspecting it without opening Cloud Billing** (whose figures lag a day):

```
curl -s -H "X-TP-Owner-Token: <token>" -H "Origin: https://shevato.com" \
  "https://shevato.com/.netlify/functions/tp-places?status=1"
```

Returns month, budget, `billedMonth`, remaining, `exhausted`, `resetsAt` and
the per-tier day/month split. Owner-gated, and it carries no key, no token and
no client ids. To change the ceiling, edit `MONTHLY_BUDGET` - and read the
paragraph above it first, because the number is an argument, not a preference.

## Itinerary ratings are on demand, one place at a time (2026-09-28)

Owner request, reached in three steps on one day, and the last one is the
design. Pages with many places were exhausting the monthly Places allowance
and running into 429s even after the 2026-08-17 round below made demand
follow the eye: that bounded what a LOAD cost, but every row that scrolled
within 600px of the viewport was still a billed Place Details call nobody
asked for. Step one (PR #571) put that observer behind a session on/off
switch; the owner then rejected the switch as too coarse, because On still
rated every place on the page as it scrolled. Now:

- **Nothing is looked up for a row until the traveller asks.** Opening
  Timeline or Days, scrolling, view switches, expanding a group and every
  re-render request nothing. The IntersectionObserver is gone, and
  `hydrateRatings` no longer requests rows at all.
- **One place per click.** `tripMapsRatingHtml` renders a `.tpm-check`
  button BESIDE the `.tp-maps-link` (a button cannot live inside an anchor),
  carrying the same `placeHooks`. `requestPlaceRating` asks for that one
  lookup, urgent lane (a click is someone waiting), with `promote` in case a
  bulk load queued it.
- **Bulk is confirmed and one-shot.** `#ratingsLoadAll` gathers every
  `.tpm-check` in the view showing (`ratingView()`: board or `#daysList`)
  that has client rects (a folded group is not "in view"), skips loaded,
  settled and in-flight keys, dedupes by key, and opens the existing
  `confirmDialog` with the count before sending anything, normal lane.
  The dialog also shows how many lookups this browser has LEFT right now:
  `fetchLookupsLeft` POSTs `{ budget: true }` as the dialog opens and fills
  `#confirmNote` when it answers (a stamp stops a late answer landing in a
  reopened dialog). Server side, `lookupsLeft` (tp-places-quota.mjs) is the
  smallest room across every bucket `checkQuota` would charge, read-only;
  both read ONE `quotaRoom`, so the number shown can never be computed
  differently from the one enforced (pinned by a test comparing them). A 0
  disables the confirm; the answer is null on any failure and the line says
  so rather than guessing. The owner status GET stays owner-only; this
  answers only the caller's own figure.
- **The bulk button's own states:** `Loading ratings…` only while keys from
  the LAST BULK load (`rowRatingBulk`) are in flight, because keying it on
  every asked key let one slow single click lock the bulk option (found
  while screenshotting); `✓ All ratings loaded`, green and disabled, once
  every shown row is loaded or settled. "Shown" is measured on the row's
  Maps link, never on the control (`rowShown`): a loaded row's control is
  hidden on purpose, and measuring it dropped exactly the finished rows, so
  the done state could never be reached (caught by P0 on its first run).
  `confirmDialog` gained an optional `{ icon, tone: 'primary' }` so a
  non-destructive question does not wear the delete dialog's red 🗑; every
  call resets both, so a later delete cannot inherit the blue look.
- **States are derived, never stored** (`rowRatingState`), from the cache,
  the queue and two session Sets (`rowRatingAsked`, `rowRatingQuota`): loaded
  (button hidden, the link carries the rating), settled (a cached no-star
  answer, labelled by `placeStateLabel` like the cards), loading, quota,
  failed, idle. `syncRowRatings` repaints every control and the bulk button
  from `hydrateRatings` and from the queue's `onUpdate`, which fires on every
  landing, pause and switch-off.
- **Cached ratings paint on every row, whoever paid.** The earlier switch hid
  cached entries while Off; that was a cost-free rating being thrown away.
  Now a place loaded in Days shows in Timeline at once, and the assistant's
  or a stay anchor's lookups show on their rows.
- **A quota 429 is never retried for a row.** The queue parks on a 429 and
  re-sends when the bucket refills, which is right for explicit assistant
  verification. For a place the traveller clicked it is not: an hour (or a
  month) later it would go out unasked. `withdrawQuotaRefusedRows` (from
  `onUpdate`) `drop`s every still-waiting key in `rowRatingAsked` and marks it
  quota; a click while `status().paused && scope` sends nothing and marks
  the row. `createPlacesQueue().drop(keys)` replaced the lane-wide
  `cancel(priority)` of the switch round, which nothing needs now.

**The trace, for whoever touches this next.** Timeline (`render` -> `board`)
and Days (`renderDays` -> `#daysList`) render the same combined row link
through `mapsHtmlFor` -> `tripMapsRatingHtml` and hand their container to ONE
function, `hydrateRatings`, which paints from the session cache, requests the
assistant's `.ap-rating` candidates (urgent) and syncs the row controls. Both
views' click handlers route `button.tpm-check` to `requestPlaceRating` before
the shared-mode gate: a lookup writes nothing.

**What goes with a row's rating.** The same billed response carries the Days
hours line and the Places-grade point that tops the distance ladder, so both
arrive when that place is loaded. Rows still locate from a saved `it.place`
record and from the free Photon top-up (`queueVenueLookups`). A free
alternative for hours does not exist: they are the Enterprise SKU.

**Stays do not spend Google quota on load (owner, 2026-12-10).** This
supersedes the automatic stay-anchor exception introduced in #572. A
production page sent a Google Places request without a rating click and
returned 429 because the owner-month bucket was exhausted. `render` called
`anchorStays` for missing/expired hotel points, and `rowRatingState` treated
any pending place lookup as a rating lookup. The result was a hotel stuck
on Loading even though the traveller never requested a rating. An unrated
Google Places lookup still consumes the same Enterprise quota because it
asks for hours. The render-time call is removed, and the rating state checks
explicit row consent first. An explicitly requested rating blocked by a quota
pause says quota, even if a request remains pending. Hotels retain the saved,
manual, OpenStreetMap and safe free Photon location paths; unknown points
stay unknown. No quota counter, cap, paid provider or assistant verification
policy changes. Incognito may have different cached coordinates or the
public tier; the absence of a 429 there does not establish zero requests.

The first CI run exposed a separate route repaint bug (assistant-identity B2
and canonical-coordinates E6). A confirmed Google lookup can persist a stay
after Days has rendered. The route DOM still carried the original empty
canonical ID and coordinates, even though the cache and stored item were
correct. The route chain now refreshes the anchor, return, row destination
and departure attributes from the current item's canonical record before
reading them, with a matching lookup key. This is a cache-only operation,
does not rebuild the view, and preserves all existing location precedence
and expiry checks. The same assertions still require the correct hotel
identity and coordinates after an explicit lookup, without a view switch.
Tests also assert that opening Days and renaming a hotel do not request its
Google record before the traveller asks.

The next CI run passed both B2 and E6 but exposed a flaky coordinate click
in route-stops C. The two failure screenshots showed the original paste
still in the textarea, the newly rendered agenda summary, and no proposal
cards. The test pressed Review immediately after the input event, racing the
200 ms preview inserted above that button. Wait for the two-item preview
and a reachable Review button, then perform one real click and require the
paste to be consumed and both typed cards to render with the activity
distance. The original note exclusion and independent haversine distance
assertions remain unchanged; a missed click or a missing card fails with
a direct diagnostic instead of timing out silently and crashing on
`undefined.match`. No production or quota behavior changes in this round.

**Not on demand, on purpose:** the assistant (`.ap-rating` urgent requests,
the discovery pre-verification, `warmStayAnchors` resolving the day's stay as
a CHAT anchor) and the hotel picker's `#stayRating`. Those are comparisons
the traveller explicitly asked for.

**Tests.** `e2e/places.mjs` P0 pins the owner's fourteen points (zero requests
opening Timeline and Days and scrolling; one click, one place; others stay
unloaded; a second click, only that place; a place on four rows is one lookup
rated on all four; six fast clicks, one lookup; Days shows loaded ratings at
once; re-renders ask nothing; the bulk warning appears before any request,
offers only the unloaded places, Cancel sends nothing, confirming loads the
rest once each in batches of 12; Loading on a held request; a quota 429 is
not retried and a click during it sends nothing; chat rates its cards with no
itinerary lookup), P0b the stay anchor, P1 a 50-place bulk load.
`tests/places-queue.test.js` pins `drop`, `tests/stay-anchor.test.js` the
predicate. Every browser block that asserts a painted rating, hours line or
Places-grade distance on a ROW calls `loadAllRatings(s)` (e2e/helpers.mjs)
for the view it reads, exactly as a traveller would. It is one-shot, not a
mode: a block that reads Days after loading Timeline, or adds a row, loads
again. A block that forgets fails as "nothing painted", which looks like a
lookup bug and is not. The first run of the switch round is what exposed how
much rode on the automatic row lookups: 19 `canonical-coordinates` checks, 3
`assistant-identity` B checks and 6 `audit-fixes` HR-01/PP-04 checks.

## Places ratings: the 2026-08-17 429 round

Reported as "POST /.netlify/functions/tp-places 429" on trips of every size,
including a 2-item test trip. Written up in full because almost every intuition
about it was wrong.

**The 429 was ours, and it was PER-CLIENT.** Read straight off the production
counters blob (`netlify blobs:get trip-planner-places usage`) while the fault
was live: `globalDay` 103/200 and `globalMonth` 313/1500, i.e. the site was at
7% of the pools that exist to protect the card - while `clientHour` for one
browser sat at exactly 30/30 (the public hourly cap) and `clientDay` for the
owner's browser sat at exactly 600/600 (the owner daily cap). A zero-cost
production probe confirmed the branch: POSTing with an over-cap clientId
returns `{"error":"quota_exceeded","scope":"client_day"}` and never reaches
Google at all. **Nobody was near the cost ceiling; individual travellers were
being cut off by a limiter that had been sized for a much smaller feature.**

**Why a 2-item trip could fail.** `clientId` is a persistent localStorage value
(`trip-planner:assist:clientId`), so the hour and day counters follow the
BROWSER, not the trip. Open a 40-venue trip, spend the 30/hour, then open a
2-item trip in the same hour and the very first batch is refused. The trip size
in front of you has nothing to do with it; the trip size an hour ago does.

**Why the demand was so large in the first place.** Ratings may not be cached
(see the legal lines above), so every rating shown is a billed Place Details
call, and the client asked for EVERY rating-eligible item in the whole trip on
every page load. Measured on master with a 250ms round trip: a 40-venue trip
issued 4 POSTs and 40 billed lookups on load; a 55-venue trip issued 48 and
then took a 429 with 7 venues never asked about at all. The limiter was written
when ratings appeared on assistant candidate cards alone; they now paint across
Timeline, Days, stays and candidate sets, and the quota was never revisited.

**A second, measured amplifier: the in-flight dedup gap.** `fetchRatings`
marked a batch in flight only when its turn came, so batches 2..N were
invisible to a planner running in between. Forcing a re-render mid-lookup on a
41-venue trip produced **7 POSTs, 70 lookups for 41 venues - 29 duplicates**,
every one of them billed. This is the likeliest explanation for the owner's
600-lookup day.

**And the failure was self-amplifying in the UI.** One 429 abandoned every
remaining batch AND set a flat 3,600,000ms pause, so a partial set of ratings
looked permanent for the session - and because a `client_hour` rejection at
10:59 waited until 11:59, most of the hour it was waiting for was thrown away.

What changed:

- **One queue owns every billed request** (`createPlacesQueue`, trip-logic.js,
  pure and injectable). A key is reserved when it is PLANNED, which is what
  closes the duplicate hole; `planPlacesLookup` still does the normalization
  and the queue's `known` predicate spans cache + queued + in-flight + deferred.
- **Demand follows the eye.** Itinerary rows register with an
  IntersectionObserver (600px lookahead); assistant candidate sets are still
  fetched eagerly, because a half-resolved set makes the winner badges a lie.
  There is deliberately NO background sweep of the rest of the trip: that is
  precisely the pattern that produced the 429s, and it buys nothing visible.
- **Two priority lanes, and they mean something.** `urgent` is a comparison the
  traveller is actively waiting on (an assistant candidate set, a hotel just
  picked from the picker) and `normal` is an itinerary row that scrolled into
  view. Both are on screen; the difference is that an unrated row is just a
  plain link while a half-resolved candidate set renders WRONG badges. An
  urgent request also `promote()`s any key a row already queued, so overtaking
  never costs a second lookup. A batch already on the wire cannot be un-sent,
  so the overtaking is of the waiting queue only - the test says so explicitly,
  because the first version of it asserted the impossible.
- **Concurrency 2, batch 12.** Two in flight is enough to halve the wall clock
  on a long trip without bursting; the batch cap is the server's.
- **A 429 parks the queue, it does not empty it.** The server now returns
  `scope` + `resetAt` + a `Retry-After` header (`resetAtFor`), and the client
  waits for the bucket that actually refills. Retries are bounded
  (`PLACES_MAX_ATTEMPTS`), `unavailable` results are parked for 10 minutes
  rather than re-asked by the next repaint, and `global_month` parks until the
  month turns instead of being retried all day.
- **Server-side coalescing of concurrent identical lookups was investigated and
  deliberately NOT built.** Netlify runs one instance per request, so an
  in-process map would only dedup within one instance and anything real would
  need distributed locking over the Blobs store. With the client now coalescing
  by key, a single browser can no longer produce concurrent identical lookups
  at all; what remains is two DIFFERENT visitors asking for the same venue in
  the same second, which costs one extra $0.02 Details call. That is not worth
  a lock.
- **Per-client caps were raised; the POOLS were not.** Public 30/60 became
  60/120, owner 300/600 became 500/1200, while `globalDay` 200, `globalMonth`
  1500, `ownerDay` 1000 and `ownerMonth` 3000 are untouched. That keeps the
  public tier's $10/month worst case exactly where it was. Raising a per-client
  cap cannot raise spend - clientId is client-minted, so those caps were only
  ever advisory smoothing.
- **The owner's per-client day cap is now ABOVE the owner pool**, so it can
  never be the limit that speaks. A per-client cap is no defence for a bearer
  token anyway (a thief rotates clientId); the pool is the ceiling that means
  something. Pinned by a test.

Measured after, same harness, 250ms round trip, 1280x900:

| venues | POSTs on load | billed on load | after a full read | 429s |
|--------|---------------|----------------|-------------------|------|
| 2      | 1             | 2              | 2                 | 0    |
| 10     | 1             | 10             | 10                | 0    |
| 40     | 1             | 11             | 28                | 0    |
| 55     | 1             | 11             | 28                | 0    |

Zero duplicates in every case, and zero 429s even when the fake server is held
at the OLD 30/hour cap - the architecture, not the raised limit, is what fixed
it. Time to the first rating is ~350ms regardless of trip size.

**The owner tier works, and it is per-BROWSER, not per-person.** Audited end to
end this round: `ownerToken` lives in the config blob, the owner pastes it into
`localStorage['trip-planner:places:ownerToken']` once per ORIGIN, and
`placesRequestBody` attaches it to every request. It has nothing to do with
being signed in - the site's Firebase auth and this bearer secret never meet.
Production counters confirm it is live (`ownerDay`/`ownerMonth` were moving
while `globalDay`/`globalMonth` stayed put), and the bucket separation holds in
both directions (pinned by tests: a maxed owner cannot lock visitors out, and a
maxed public pool does not throttle the owner). The ergonomic consequence is
worth knowing before diagnosing a "why am I rate-limited" report: the owner's
phone, a second browser, a private window and shevato.com-vs-localhost each
need their own paste, and any of them without it is an ordinary public visitor
on 60/hour. Binding that to real auth instead of a pasted bearer secret is the
obvious improvement and was deliberately NOT done here - it is an auth change,
not a rate-limit change. (The configured token is also 43 characters against
the 64+ the setup note asks for; harmless, but rotate it longer next time.)

**Quota rejections now log.** A 429 used to write nothing to the function log,
so "which bucket refused this?" could only be answered by reading the counters
blob by hand - the same blind spot that made the tp-assist 502 undiagnosable.
`quotaExceeded` now `console.warn`s the scope and the shut duration. No
clientId: it is attacker-minted and not ours to record.

Traps this round minted:

- **A Netlify deploy preview CANNOT exercise ratings through its own UI.**
  `originAllowed` accepts `shevato.com` and localhost only, so a page served
  from `deploy-preview-N--shevato.netlify.app` gets 403, which the client reads
  as "not configured" and switches ratings off for the session - silently, and
  indistinguishably from having no key. To verify a preview end to end: serve
  the repo on localhost and proxy `/.netlify/functions/*` to the preview with
  `Origin: https://shevato.com`. The real app then runs against the deployed
  function (the guard is defence-in-depth and forgeable by design; the quotas
  are the actual control). Note the preview shares the SITE's blob store, so a
  preview lookup spends real money and moves the production counters.
- **Zero-cost ways to probe tp-places in production**, worth knowing before
  anyone spends to reproduce a bug: a query that `isGenericQuery` rejects never
  reaches Google, and a clientId already over its cap returns 429 from the
  quota branch without an upstream call or a blob write. Both exercise the real
  deployed path for $0.00.
- **`netlify blobs:delete` rate-limits bursts.** A first pass deleted 112 keys
  in a row and then failed every remaining call until left alone for a minute;
  running it under `xargs -P` made every invocation hang instead. Purging a
  store means serial calls with a pause and a retry. (`while read` also drops a
  final line with no trailing newline - 85 of 86 keys went, and the survivor
  looked like a failure that was not.)
- **The E2E profile leaks localStorage between blocks**, so `openApp`'s first
  navigation boots the app on the PREVIOUS block's trip and legitimately looks
  its venues up before the clear-and-seed. Counting those as the current
  block's requests invented "duplicates" the app never made. Every count in
  `e2e/places.mjs` is scoped to that block's own venue-name prefix.
- **`clickSel` on a wrong selector is swallowed by `.catch(() => {})`**, which
  is how two early probe runs "proved" that view switching was free: the view
  never switched. The view controls are `#viewTimeline` / `#viewDays` /
  `#viewMap`, not `[data-view=...]`.
- A jump straight to the bottom of a long board does NOT fetch the rows it flew
  past; IntersectionObserver only fires for what actually intersects. That is
  correct (nobody read them) but it makes "after scroll" counts depend on how
  the scroll was performed.
- The unit tests and the browser disagreed on duplicate counts for a while, and
  the unit tests were right. When they diverge, print the actual POST bodies
  before changing the implementation.

## Opening hours only judge scheduling changes (2026-12-09)

The owner's report, made generic: a restaurant visit starts at 10:20, the
place opens at 11:00, its notes say 10:20 is the queue, and an assistant
update that changed ONLY the notes was refused as "Not open yet". Root cause:
`closedHoursFor` judged every update by the item's merged date and time,
whether or not the update touched them, so a warning the item already
carried blocked any edit to it, on the card and in a batch alike.

**The rule.** Hours answer "can this venue be visited on this date at this
time". An update is judged only when it changes one of those inputs:
`hoursSchedulingChanged(before, after)` over type, Food & Drink kind, title,
Maps search, place text (venue identity), start date and start time. The end
time is not an input: the gate reads the start and the category window, never
the end. "After" is the write path's own result (`applyProposalUpdate` on a
copy), so the gate, the card's hours line and the write cannot disagree. A
notes, price, cost-note or end-time change is never refused or held for hours,
by the card or by a batch. The warning itself is not touched: the Days view
paints it exactly as before.

**Intentional early arrival vs an impossible visit.** Decided as an explicit
traveller choice on the item, not a reading of the notes: parsing "queue" or
"arrive early" out of free text would be guessing, would differ by language,
and would let a model's own wording switch the gate off. The verdict already
tells "not open yet" (beforeOpen, with the opening time) from "closed"; the
refusal now offers, for an UPDATE, **Keep this time**, which applies the
change and records `hoursOverride: { date, time, venue }` on the item
(`venue` is an 8-hex FNV-1a fingerprint of title, Maps search and place
text). A later scheduling update matching all three is not asked again; moving
the visit or changing the venue asks again. The override never hides
anything: the Days line keeps its red/amber state and ends "· kept by you".
It is validated at every boundary (`normalizeHoursOverride` in `sanitizeItem`
on import and `repairItemFields` on boot; junk is dropped), sits after `place`
in the canonical order, rides an item-form edit that kept the same venue,
date and start, and is not carried by a share link (a read-only copy has no
gate to answer). The dialog's second button is a new optional `alt` on
`confirmDialog` (`#confirmAlt`), used here for **Edit the item**.

**Adds stay refused.** An assistant ADD at closed hours still has no "keep"
or "add anyway": nothing on the plan stands behind a new recommendation, and
accepting it unchanged is exactly the claim the 2026-08-21 gate exists to
stop. The item form ("Edit time & add myself") remains the way to schedule
against a listing on purpose.

**Holiday, event and regular hours.** `normalizeGoogleHours` now keeps
`currentOpeningHours.specialDays` as `hours.exceptional` (sanitized ISO dates,
at most 14). The documented meaning is only "days that could impact the
business hours" (developers.google.com Places API `OpeningHours.specialDays`,
read 2026-12-09); the model built on it is OUR reading: a flagged date is
judged by the dated table alone. No dated opening on it = closed all day
(`special: true`, "Closed that day (holiday or event)"); a dated opening
outside the regular hours (an evening event) is open; a flagged date when
Google returned no dated hours at all is UNKNOWN ("Holiday hours unknown ·
verify before going"), never closed and never the weekly pattern. Refusals and
batch notes say "special hours for a holiday or event" or "its regular hours".
Whether Google returns a period for a flagged date whose holiday hours the
business never confirmed is not documented and not verified live.

**Stale hours.** The queue stamps `hoursAt` when hours land and `get()` drops
hours older than `HOURS_FRESH_MS` (24 h), returning `hoursStale: true`; every
surface then treats the venue as unverified ("Hours unverified · last checked
over a day ago"), and the gate refuses nothing. 24 h because the dated table
is "today plus six days" as of the fetch and Google's terms allow no caching
of hours at all; the session cache only exists so one sitting does not pay
twice. A stale entry is not re-fetched within the page (the queue still holds
the key); a reload is.

**Two write-path bugs the echo case exposed.** A planning agent echoes the
whole item. `applyProposalUpdate` treated any present title, location or Maps
search as a move and re-resolved the place (losing a saved place ID whenever
the session cache did not hold it), and deleted `meal` whenever a title was
present, including the `meal` the same update had just set from "Dinner:"
(sanitizeActionFields lifts the prefix into `meal`). Both now act only on a
value that differs from the item's own, and a named kind is kept.

**A mixed batch, exactly.** `bulkSort` asks each card what its own button
asks, in this order, and every card lands in one place:
- invalid at render (no matching item, bad fields): an `invalid` card, never
  part of the batch, counted "cannot apply";
- stale (its item changed in the fields it writes, or is gone): skipped, the
  card says "could not be applied";
- needs attention: duplicate, held add, a scheduling change the hours refuse
  (note: "Google Maps lists it as closed at 11:30 PM (its regular hours)"),
  an update that would change nothing ("it changes nothing on the item"), a
  protected item, a conflict: left as a card with the reason;
- everything else: written together in ONE save.
"Applied N changes" (status line, toast, summary) is `sorted.apply.length`,
and because no-op updates are now held, N equals the items that changed in
storage. A refused save writes nothing anywhere and says "none of the N
changes was applied". Pinned in `e2e/bulk-proposals.mjs` blocks I and J by
diffing storage before and after against the number the bar printed, at 1280
and 390, with storage full, and with Places failing (unverified: the move
applies, no override written).

**Tests.** `tests/hours-scheduling.test.mjs` (17: the hours model in
trip-logic, the queue's freshness, the scheduling diff and the override, and
the single card through app-harness with a mocked `tp-places`, which the
harness reaches through the card's own Check rating because it parses no
markup) and `e2e/bulk-proposals.mjs` blocks I-J (mocked Places via the net
handler). Against the pre-change copy 14 of the 17 unit tests fail; three
pass on both by design: "ordinary weekly hours" (the regular verdict did not
change), "failed provider request" (unknown never blocked) and "an assistant
ADD ... is still refused" (the protection kept). The live Google response
for `specialDays` and holiday periods was not exercised.

## Opening hours: the closed-venue gate (2026-08-21)

The reported failure: the assistant scheduled `Drinks: Above The Grid` at
23:00 on a day the bar CLOSES at 23:00, and the app presented it as an
ordinary recommendation. Root cause is a combination: the model was never
given hours information (and could not be trusted with it if it were), and
the app accepted a timed venue action with no deterministic check - the
Places pipeline was already resolving every candidate for ratings, so the
venue identity existed; hours were simply never requested. The fix requests
them on the SAME lookup and validates deterministically. The invariant:

> A venue with verified hours must never be accepted as a normal timed
> assistant recommendation when the proposed time falls outside those hours,
> and absence of hours data is never read as proof of being open: unknown
> means UNVERIFIED, and the app never claims a venue was checked when Places
> data is unavailable.

- **Where hours truth comes from.** `regularOpeningHours` (weekly pattern) +
  `currentOpeningHours` (dated periods for the next ~7 days, holiday-aware)
  on the EXISTING Place Details call. Both are "Place Details Enterprise"
  fields (verified against the data-fields doc 2026-08-21) - the tier
  `rating` already bills - so the field-mask addition changes neither the SKU
  nor the price nor the request count. Zero new requests by construction:
  every surface paints from the session cache entry the ratings lookup
  already creates, and `tests/tp-places-hours.test.mjs` pins the mask, the
  single billed call and the id-only blob cache. Do NOT add any
  "Enterprise + Atmosphere" field (reviews etc.); that WOULD raise the SKU.
- **One normalized shape, one validator.** The server normalizes Google's
  shape through `TripLogic.normalizeGoogleHours` (trip-logic is dual-exposed;
  tp-assist already imports it the same way) and the client re-validates the
  wire payload with `sanitizeHours`, so the two cannot drift and malformed
  network data collapses to null = unknown. Times are minutes past midnight
  in the VENUE'S OWN local time, which is also what every itinerary time is
  (floating local times, venue in that day's city), so no timezone math
  exists anywhere in the feature.
- **The boundary rule** (`hoursVerdict`): open <= t < close. A start AT the
  closing minute is CLOSED (the reported case: 23:00 at a 23:00 close);
  22:59 is open. Overnight periods (18:00-02:00) cover past midnight into
  the next calendar day - the dd/dl walk in `weeklyCovering` handles
  overnight, week-wrap (Sat->Sun) and multi-day periods with no special
  cases. Google's no-close convention = open 24 hours. Dated periods beat
  the weekly pattern for the dates they name; a date they name with no
  covering period is closed BY them; a date they never mention falls back to
  weekly (absence from a 7-day window is not evidence).
- **closingSoon: "technically open" is not "worth recommending" (2026-08-21
  refinement).** `hoursVerdict` takes an optional fourth argument, the
  minimum recommendation window in minutes: a covered time whose interval
  closes in LESS than that window answers `closingSoon` instead of `open`.
  The verdict states are open / closingSoon / closed / unknown, and
  closingSoon is a recommendation-quality state, never another definition of
  closed - the hard closed rule above is untouched. The boundary is
  INCLUSIVE (remaining == window is open: a 30-window restaurant closing
  23:00 is open at 22:30, closingSoon at 22:31), and the remaining time is
  measured to the close of the interval CONTAINING the proposed time - the
  covering hit's own `closesMin` - so split hours measure to the current
  sitting (13:31 in an 11:00-14:00 sitting is closingSoon even though the
  venue reopens 17:00-23:00) and overnight intervals measure through
  midnight (`closesMin` is relative to the queried date, 02:00 next day =
  1560). Without the argument (or 0) the verdict is exactly the pre-window
  one, which is what every Days-view slot passes: manual rows keep the
  purely advisory `Closes at X` line and are never demoted or blocked.
- **The category -> window mapping** lives in `RECOMMEND_HOURS_WINDOWS` +
  `recommendWindowMin` (trip-logic): meals 30 (the published close is an
  ARRIVAL constraint, not a finish-the-meal deadline - deliberate), drinks
  45, museum 60, gallery 45, cafe/bakery 30, shop/market 30, and a
  45-minute default for any other visitable activity. Classification is
  STRUCTURED first - the meal/drinks title prefixes of the assistant
  contract, read through the same `mealKind` every surface uses - and only
  then unambiguous category words in the title/maps query ("museum",
  "gallery", "cafe", "market"...); a name that says neither ("Louvre",
  "Tokyo Tower") gets the default rather than a guess, which at worst
  under-buffers an unnamed museum by 15 minutes and never invents a
  category. Activities only: travel legs and notes are not visits, and a
  stay keeps closed-only verdicts (`recommendWindowMin` returns null).
- **Unknown is a first-class verdict and it means SILENCE, worded as
  UNVERIFIED.** No key, spent quota, offline, a failed request, an
  unresolved place, or a place Google has no hours for: all paint nothing
  and block nothing. Blocking on unknown would switch the assistant off
  whenever the ratings budget runs out, and painting "open" would be a lie;
  the absence of the hours line IS the unverified state, and no wording
  anywhere may imply that every venue was checked. Decided and deliberate:
  only VERIFIED-closed demotes, refuses or excludes.
- **Three enforcement points, all deterministic, and both demoted states go
  through all three.** (1) Paint: `paintHoursSlot` stamps the verdict on
  the `.ap-hours` slot and demotes the card/option - closed in red
  (`is-closed` / `is-closed-time`), closingSoon in amber (`is-closing` /
  `is-closing-time`) with the reason on the card ("Closes at 11:00 PM ·
  only 20 min remaining") - so neither reads as a normal recommendation;
  the radio stays clickable for transparency only. The two states demote in
  different colours on purpose: "shut" and "too tight to recommend" are
  different claims. (2) Badges: `candidateBadges` takes a per-candidate
  `closed` array (fed from the painted verdicts, closingSoon included) and
  drops demoted candidates from EVERY winner contention - a demoted card
  must never simultaneously be promoted as `Highest rated`/`Most popular`/
  `Shortest route`; exclusion that leaves fewer than two open entrants
  omits the badge, exactly as unresolved data does, and unknown-hours
  candidates still compete (they are unverified, not closed). (3) Write:
  `acceptProposal` runs `closedHoursFor` at accept time (so a verdict
  landing after the cards painted still gates; it re-derives the same
  category window) and REFUSES - there is no "add anyway" for an assistant
  recommendation. The refusal names its state ("Closed at that time" /
  "Too close to closing", the latter saying how many minutes remain and
  what the category needs) and its one action hands off to the item form
  (prefilled via `openItemModal`'s preset, now carrying
  `startTime`/`details`), where the time sits in front of the traveller to
  change and whatever they save is a MANUAL traveller item. The manual
  boundary is deliberate and sharp: the item form never gates on hours in
  any state - a person scheduling against a listing is a deliberate act the
  app only flags (Days-view line), never blocks - so traveller-created
  items are entirely unaffected by the restriction. Updates are gated only
  when they change what the hours judge, and a refused one can be kept on
  purpose (see "Opening hours only judge scheduling changes", 2026-12-09);
  existing traveller items are never auto-moved. The PROMPT also tells the model to
  respect hours (`ASSIST_HOURS`), but that is defence-in-depth only - model
  knowledge of hours is not evidence.
- **~~Why no automatic replacement of a closed candidate.~~ REVERSED
  2026-09-06, and the reversal is the point of the round below.** The
  original reasoning was: a constrained retry would double latency and spend
  "for a case the demotion already communicates", and the traveller can ask
  for a replacement in one message. It ended with "revisit only if closed
  candidates turn out to be common in practice". They turned out to be
  common in practice - see the section that follows - so the demotion is no
  longer the end of the story.
- **Display.** Days view: activity rows only (travel legs, notes, stays,
  cancelled rows get nothing - a leg's hours are a category error and a
  hotel's "Open 24 hours" is noise), always against the row's SCHEDULED
  date, never the real-world clock, and never a green "open" badge. Formats
  through `fmtTime` via injected-formatter `hoursLineText`, so the 12/24
  preference applies and no second time formatter exists. `Closes at X`
  warns when the start sits within `HOURS_CLOSING_SOON_MIN` (60) of closing.
  Timeline deliberately carries no hours line (Days is where a day is read);
  the chips sit beside the visible `Google Maps` wordmark element, which is
  what visually groups them with the rest of the Google-sourced content.
- **What this still cannot guarantee.** Provider hours can themselves be
  stale or incomplete. Beyond that: holiday/special closures outside
  Google's ~7-day dated window; a full-day closure inside that window on a
  date Google does NOT flag in `specialDays` (no dated period is still read
  as "not covered", and the weekly pattern is trusted - conservative in the
  direction of never wrongly demoting; a flagged date is read as closed,
  see the 2026-12-09 section);
  last-entry times, kitchen-closing times, reservation-only seatings and
  other venue-specific restrictions that no hours field represents (a
  museum whose doors close at 17:00 may refuse entry from 16:15, and the
  data cannot say so); venues the confidence gate refuses to match
  (unverified, silent); and anything proposed while hours are unverifiable.
  The traveller-facing mitigation is the same one ratings use: the card's
  own Google Maps link for self-verification.

## Schedule validity: a verified place is not a usable one (2026-09-06)

The reported failure: a guided **"I want to be at my first planned stop at
8:00 AM"** day came back offering breakfast at 08:00 at **Only Noodles**,
which Google lists as opening at **10:30**, next to a second restaurant that
opened at 12:00. Nothing was wrong with the venues: right business, right
branch, right island, 4.7 stars from 1,481 real reviews. They were simply
unusable at the hour they were proposed for, and the app had no way to act on
that during SELECTION - it painted the cards red afterwards, dropped them from
the winner badges, refused the add, and left the traveller holding a breakfast
slot with nothing in it and no alternative offered. **Zero searches were ever
made for a place open at 08:00.**

This section supersedes the "why no automatic replacement" decision recorded in
the 2026-08-21 round above. That decision was explicitly conditional ("revisit
only if closed candidates turn out to be common in practice") and the condition
has now been met by real usage.

### The distinction the pipeline was missing

> **IDENTITY VALIDITY** "is this the real Google place?" (resolutionConfidence,
> verifyArea, typeMismatch)
> **SCHEDULE VALIDITY** "can it be used at the hour proposed for it?"
> (`scheduleEligibility` / `candidateScheduleTier`)
>
> Both are asked before a candidate may occupy a slot. A candidate that fails
> the second one is REPLACED, not decorated.

Only identity was ever a selection criterion. `REJECTION_STAGES` had nine
stages and none of them was about time; `placeQualityScore` and
`rankVerifiedPlaces` scored rating, review count and distance; `hoursVerdict`
had exactly two call sites in the whole client, `paintHoursSlot` (after render)
and `closedHoursFor` (at accept). Hours were post-render decoration and a
write-time veto, which together mean "we will tell you our recommendation is
useless, twice".

### Three tiers, and the middle one is why it is not a boolean

| tier | means | what happens |
| --- | --- | --- |
| `open` | verified hours cover the time **with the slot's whole planned duration left** | a normal recommendation |
| `unknown` | real place, no usable hours (or no lookup) | admissible only BEHIND every open candidate, and the card says the hours are unconfirmed |
| `invalid` | verified hours refuse the time | ineligible for that slot; replaced, never shown |

`unknown` is what keeps a beach, a viewpoint or a trailhead alive: Google
returns no hours for natural features, and a boolean gate would have deleted
every one of them. Absence of hours is never evidence, in either direction.
The reasons are named (`opens_after_slot`, `closes_before_slot`,
`closed_at_requested_time`, `hours_unknown`) and roll up per slot in the
rejection tally, so "breakfast: 0 accepted, 2 opens_after_slot" is one line in
the places debug log.

### The pipeline now

```
enforce the traveller's own first-stop hour   (no hours are read yet, deliberately)
-> verify IDENTITY
-> validate SCHEDULE against the proposed date/time/duration
-> group survivors by SLOT
-> for every slot a verdict emptied: ask the provider for more real places of
   that CATEGORY that are open then, and put those through both gates too
-> rank inside the slot (open ahead of hours-unknown, then quality)
-> trim to what was asked for, and say honestly what could not be filled
```

- **A SLOT is the unit**, not the reply. "Three breakfast options" is a promise
  about a slot. Slots are the model's own `group` id (`proposalSlotKey`); an
  ungrouped proposal is a slot of one, which is what keeps a single "Return to
  hotel" card single and stops a lone museum suggestion growing a second option
  nobody asked for.
- **A GUIDED PLAN IS A DISCOVERY REQUEST**, whatever words it used. This was
  the load-bearing bug: `assistDiscoveryIntent` is a regex over what the
  traveller TYPED, the picker's own wording contains no "find"/"recommend"/
  "suggest", so `discovery` was false and the guided path skipped verification
  entirely - cards first, hours later, no replacement path in reach. The regex
  is deliberately NOT widened (a false positive there silently deletes a venue
  the traveller typed). Instead the picker's constraints travel as DATA:
  `planConstraintsFrom(prefs)` -> `sendMessage(text, 'plan', plan)` ->
  `renderAssistAnswer({ plan })`, and `discovery = intent.discovery || !!hint
  || !!plan`. The copy/paste tier remembers the same object in
  `assistLastPlan`, because the reply comes back through someone else's chat
  window and this side never sees the request again.
- **The replacement search is CATEGORY-first** (`slotDiscoveryQuery`:
  "breakfast restaurant Ao Nang", "bar Tokyo", "tourist attraction Krabi"). The
  model has already proved it cannot be relied on to name a venue that is open,
  and a category is what Text Search is good at. The traveller's own words
  (`discoveryQueryFrom`) remain the fallback for a free-form turn.
- **The hours question travels with the search.** `discover.schedule =
  { date, time, windowMin }` reaches `discoverPlaces`, which runs the SAME
  `TripLogic.hoursVerdict` on the hours already inside the Place Details
  response it is paying for, and walks further down the free ID page instead of
  handing back another shut restaurant. The client re-runs the identical check
  on the identical normalized hours when the answer lands: the server filter is
  a saving, never a source of truth.
- **`no_open_candidates`** is a third answer beside `no_candidates` (the area
  really is empty) and `upstream` (nothing was checked). "This street has
  nothing" and "this street has plenty and none of it opens at eight" are
  different sentences.

### The bounds, and why each one exists

| bound | value | what it protects |
| --- | --- | --- |
| `DISCOVERY_REPLACEMENT_ROUNDS` | 1 | a second pass asks the same box the same question |
| `DISCOVERY_REPLACEMENTS_PER_ROUND` | 4 | per slot, per round |
| `DISCOVERY_CANDIDATE_MAX` | 12 | total candidates one slot may examine |
| `SLOT_REPLACEMENT_BUDGET` | 6 | **replacement candidates the whole reply shares** |
| `SLOT_REPLACEMENT_SEARCHES` | 3 | **slots per reply that may go shopping** |
| `DISCOVERY_SCAN_MAX` / `DISCOVERY_SCAN_HEADROOM` | 6 / +3 | Place Details a SCHEDULED search may spend looking past closed venues |

The last one is the non-obvious one. A venue is only discovered to be shut by
paying for its Details call, so a search for two open breakfast places that
stops after two closed ones reports an empty street. The reservation is an
upper bound that step (7) of the handler releases unspent, so a search whose
first candidates are open costs exactly what it used.

The whole-reply bounds matter because a guided day has five or six slots. Four
replacements each would be twenty-four extra billed calls for one press of
"Plan my day"; six shared, across at most three searches, is the ceiling.
Slots are served in the order the day runs, so the morning the traveller asked
about is filled before the evening.

### What triggers a search, and what deliberately does not

`slotReplacementNeed` adds two independent reasons rather than conflating them:
the slot is SHORT of cards (whatever the cause), and/or hours REFUSED one of
the cards it has. **A slot whose candidates are merely hours-unknown asks for
nothing**: nothing was learned against them, and buying a replacement for a
venue we have no complaint about is exactly the cost the old design was right
to avoid.

### The first stop is a constraint now, not a hope

`firstStopShiftPlan` is deterministic and runs BEFORE any lookup, which is the
whole design: hours cannot reach it, so "the restaurant opens at 10:30" can
never become a reason to call the traveller's 08:00 negotiable. When a venue
cannot serve the hour the answer is a different venue. It pulls the day's
earliest timed ACTIVITY to the requested hour (travel legs are exempt by type -
the request says "with any travel to it before that time"), refuses to move
anything if the second stop would collide, and re-validates the action rather
than patching display strings, so a card can never say 09:00 while the item it
would create says 08:00.

### The sitting length, corrected

`RECOMMEND_HOURS_WINDOWS` used a flat `meal: 30` on the reasoning that a
published closing time is an ARRIVAL constraint. That is true of a coffee and
false of a dinner, and it stopped being harmless the moment the window decided
whether a venue is REPLACED rather than merely coloured red: an under-tight
window keeps an unusable venue in a slot that had alternatives. Now per kind:
breakfast 45, brunch 60, lunch 45, dinner 60, generic meal 45, drinks 45,
museum 60, gallery 45, cafe/snack 30 (grab-and-go genuinely IS an arrival
constraint), shop 30, default 45.

Two related bugs found while auditing it: `proposalHoursHtml` and
`closedHoursFor` each built their own probe object and BOTH dropped `meal`, so
every Food & Drink proposal was judged by the generic default instead of its
own sitting - `sanitizeActionFields` lifts "Dinner:" out of the title, which
leaves the title-prefix fallback nothing to read. One derivation now:
`recommendWindowForFields`.

### Timezones: audited, and the answer is that there is no timezone math

Every itinerary time is a floating local time for the destination, and every
hours period is minutes past midnight in the venue's own local time. They are
therefore directly comparable and nothing converts anything. The one place a
machine's clock could have leaked in is the weekday, and `hoursDow` parses the
ISO date at UTC midnight (`new Date(date + 'T00:00:00Z').getUTCDay()`), so
"2027-11-03" is a Wednesday in Chicago, in Bangkok and on a Frankfurt build
server alike. Pinned by a test that runs the same fixture under five values of
`process.env.TZ` either side of the date line. **"Open now" is never asked and
would be the wrong question**: these itineraries are for future dates, and the
weekly pattern for the requested weekday is what decides.

### What the traveller sees

- A verified-closed candidate is **not among the choices at all**. The
  demotion, the badge exclusion and the accept refusal all remain, unchanged,
  as defence in depth for anything that reaches a card by another route (an
  explicit-place turn, a late verdict, a provider that answered after render).
- An hours-unknown candidate that survives into a schedule-checked slot paints
  **"Hours unavailable · verify before going"** in amber. Everywhere else
  unknown hours stay silent, which is still right: nobody claimed anything
  either way there. The state rides on `data-hours-unconfirmed`, set only by
  the pipeline.
- The shortfall sentence is separate from the identity one:
  `scheduleShortfallNote` says "I could confirm one breakfast place open at
  8:00 AM, not three", where `rebuildAssistProse` would have said "I could
  verify one good match for this area" - a claim about existence, which is the
  wrong explanation when three real restaurants were found and two were shut.
  A provider failure still outranks both: nothing was learned, so no count may
  be claimed. Nothing is said about a slot that went fine.

### A prose bug found by the new e2e

`proseMentions` tested `hay.includes(word)`, a SUBSTRING match. "Morning Star
Kitchen" (a surviving replacement) matched the word "start" in "Only Noodles is
a great start to the morning", which made the block count as naming a kept
venue and kept a REJECTED venue's recommendation in the answer with no card
under it. The same shape gives "Anna" a hit inside "banana". Now a word-set
membership test, which `foldWords` already makes trivial.

### Meal fitness: open is not the same as appropriate (2026-09-06, pre-merge QA)

Schedule validity answers "is it open at eight". It has no opinion about
whether a steakhouse that happens to open at eight is a BREAKFAST
recommendation, and with rating as the only other term it led a lower-rated
brunch place - while the category search that went looking for "breakfast
restaurant" had its own relevance ordering discarded on arrival.

- **The evidence is Google's Places TYPE, never a word from the venue's name.**
  `DETAILS_FIELD_MASK` already fetched `types,primaryType` for the mismatch
  gate; `fromDetails` simply never passed them on. `foodTypeOf` now picks the
  most specific allowlisted food type (`breakfast_restaurant`, `bakery`,
  `steak_house`, `wine_bar`...) and it travels as one short word, passed
  through and never stored, exactly like hours.
- **The type travels, the VERDICT does not, and that is a bug avoided rather
  than a preference.** A session cache entry is keyed by venue and area with
  the meal slot deliberately left out, so one entry serves a breakfast slot and
  a dinner slot; a fitness verdict baked in server-side would be whichever slot
  looked it up first. `TripLogic.mealFitness(foodType, meal)` maps per slot.
- **Only positive evidence moves anything.** `restaurant` and an absent type
  are the same answer - no opinion - so a trattoria with a broad menu is never
  demoted. A candidate is promoted only when Google says it IS a place of that
  daypart, and demoted only on outright contradiction (a night club at 08:00).
  Cuisine types are deliberately absent: a `thai_restaurant` is not a daypart.
- **It is a score, not a gate**, and sizing it needs BOTH axes. The first
  attempt (0.35) was calibrated against the star rating alone and the
  review-count weight ate it: 4.6-from-640 sits 0.40 below 4.8-from-2,000, not
  0.16. The browser block caught it. At 0.5 the measured boundaries are:

  | comparison | score gap | outcome |
  | --- | --- | --- |
  | 4.8/2,000 steakhouse vs 4.6/640 bakery | 0.40 | the bakery takes the slot |
  | 4.9/1,000 restaurant vs 4.3/1,000 breakfast place | 0.48 | the breakfast place takes it |
  | 4.9/1,000 restaurant vs 4.0/1,000 breakfast place | 0.72 | quality wins |
  | 4.5/3,000 restaurant vs 4.4/150 cafe | 1.04 | quality wins |
  | 4.9/5,000 institution vs 3.9/200 bakery | 1.53 | quality wins |

- **Nothing is excluded and the badges do not move.** The steakhouse is still
  offered, and it still wears `Highest rated` if that is what it objectively
  is: the badge is a fact about the set, not a recommendation. Only the ORDER
  of the slot changes.

### Cost, measured

For the reported shape (three breakfast candidates, two shut, replacements
found) the turn costs **the three named lookups it always cost, plus one free
ID search, plus 2-4 Place Details for the replacement scan**. The scan stops
the moment the slot is full. A day where nothing is refused costs exactly what
it did before this round: no search is issued at all.

### What this still cannot guarantee

Everything the 2026-08-21 section already lists (stale provider hours, holiday
closures outside the dated window, last-entry and kitchen-closing times,
reservation-only seatings) plus: a category search is only as good as Google's
Text Search ranking for that category in that area, and a slot in a genuinely
empty area still ends up short - honestly labelled, which is the point.

## Food & Drink is a FIELD, not a seventh type (2026-08-21)

The reported problem: `Dinner: Saba` stored its CATEGORY inside free-form
title text. That duplicated the icon on every card, made `activity` mean both
"museum" and "restaurant", and - the sharpest edge - fought the venue
autocomplete: the picker searches `#inTitle`, so every keystroke of the
`Dinner: ` prefix fired another Photon query for a string no venue is named,
and the traveller had to type the classification *through* the place search.

**The decision that shapes everything else: storage keeps six types and gains
a `meal` FIELD; `food` exists only in the form and in display groupings.** A
seventh storage type looks obviously right and is a data-loss bug:

- `repairTrips` coerces an unknown `type` to `'note'` - in EVERY already
  deployed copy of app.js, including the one in a tab someone left open.
- Sync treats the whole trip db as one value (see "Sync model"), so whichever
  side a disagreement resolves to replaces the other's items wholesale.

So one stale client seeing `type: 'food'` would rewrite the item to a note,
losing the type AND the category, and sync would push that back over the good
copy. An unknown FIELD survives all of it: old `repairTrips` never looks at
`meal`, old saves round-trip it, old sync carries it. The cost is one
indirection (`storageTypeOf`, `MODAL_TYPE_META`) and it is worth it.

- **`itemMealKind(item)` is the ONE question every surface asks.** Structured
  field first, legacy title prefix second. The fallback is not belt-and-braces:
  a read-only SHARED trip is rendered without ever passing through repairDb,
  so its items reach the renderer un-migrated and the prefix is the only thing
  that can answer.
- **The migration is deterministic and narrow.** `normalizeMealItem` runs in
  `repairTrips` (boot, sync merge, undo reload), in `sanitizeItem` (file
  import + share import) and in `expandSampleItem` (the template library), so
  the three cannot drift. It splits ONLY the four literal assistant-contract
  prefixes, colon required - `Sunset dinner cruise` and `Dinnerware shopping`
  are the tests that stop it becoming a fuzzy match on the word "dinner". A
  title that is nothing but the prefix keeps the kind word as its name, or
  `validateItem` would reject the row and the next save would destroy it.
- **`meal` is validated as an OWN property** (`isMealKind`, not `in`), the
  same `__proto__` discipline the quota counters needed: `meal` arrives from
  imports and share links, which are attacker-authored strings.
- **The assistant contract is deliberately UNCHANGED.** The prompt still
  mandates `"Dinner: "` and the model still writes it; `proposalToItem` and
  `applyProposalUpdate` convert at the boundary. Changing a prompt contract is
  a different risk (re-tuning every reply shape) from changing storage, and
  a test asserts the prompt still states the prefixes so the two cannot drift
  into each other by accident.
- **The category is displayed ONCE.** Icon + accent on cards (`rowLook` reads
  `itemMealKind`), and the icon's `aria-label` carries the word, so an
  icon-only category is still spoken. The two deliberate exceptions, both
  because the surface has no icon to carry it: the `.ics` `SUMMARY` (a
  calendar entry is read in another app) and the CSV `category` column
  (appended last, the running column-order contract).
- **`costsByType` emits a `food` row** - a display grouping, not a stored
  type - because dinners and museums are different money. Same reason the
  toolbar filter splits: `Activities` now means "activity WITHOUT a meal
  kind", or picking it would hand back every dinner on the trip.
- **The type picker is 4 columns, not 7.** Seven across a 600px modal leaves
  78px a cell, where "Local travel" and "Food & Drink" each wrap to two lines
  while "Note" sits alone on one. Four columns give every label its own line
  and cost exactly two rows (4 + 3) at BOTH widths - the phone override that
  used to drop to 3 columns was removed, because 3 columns and 7 types is
  three rows with an orphan, i.e. the tallest picker on the smallest screen.
  Measured: desktop cells 130x58, phone 79x62, no clipping or overflow at 390.

Probe traps this round minted:
- **The toolbar filter selects listen for `input`, not `change`.** A probe
  dispatching `change` on `#filterType` changes nothing and the board renders
  exactly as before - which reads as "the filter is broken" rather than "the
  probe is". Two of the first three probe failures this round were that.
- The venue dropdown's option class is `.cb-opt` (with `role="option"` on the
  same element); there is no `.cb-list` wrapper to query through.

## Day-card presentation contract (2026-08-21 polish round)

A pure presentation round (no trip logic touched): the day/stop cards were
carrying five button-shaped elements per stop and five equal header icons per
day. The rule the round settled on, keep it when adding anything to a card:
**actions look like actions, information looks like information.** A stop is
title (strongest), one quiet fact line, optional two-line description; the
only bordered chips on a row are genuine actions (Directions; edit/delete).

- **The fact line is text, not pills.** `.dc-cost` (bold text), `.dc-dist`
  (dim text), the combined Maps+rating link and the hours line sit on one
  wrapping flex line. The ONLY generated separator is the middot between
  price and distance (inside `.dc-dist::before`, so an absent price takes the
  dot with it). Dots in front of the Maps link and the hours were tried and
  reverted: both elements carry their own internal middots, and a generated
  dot LED THE LINE whenever the facts wrapped - which element wraps is not
  knowable from CSS, so the only wrap-proof dot is one glued inside an
  element that never starts the line.
- **The Google attribution constraint shapes the restyle, not the other way
  round.** The rating may only appear inside the combined element with the
  verbatim "Google Maps" wordmark linking to the place (see the Places legal
  lines above). So the element was requieted (no border, no fill, hover
  underline), never split into a bare "⭐ 4.6" chip; the wordmark keeps its
  never-wrap/never-truncate rules. Clicking the rating IS the Maps link,
  which is also why a separate big "Google Maps" button could go.
- **Facts sit under the title at EVERY width now.** The old container query
  (>520px card: facts beside the title) was removed rather than retuned: with
  hours on the line it squeezed the title into wrapping, ellipsized the
  review count and clipped the Directions chip at exactly the widths with the
  most room. One anatomy per row everywhere is also what the phone always did.
- **Edit/delete hide until row hover/focus-within - but ONLY under
  `(hover: hover) and (pointer: fine)`;** touch keeps them visible at 0.55.
  Two headless traps: this chromium's `--headless=new` reports hover:none
  (so every harness screenshot shows the TOUCH state, buttons visible), and
  CDP `Emulation.setEmulatedMedia` does NOT support the hover/pointer
  features - verified live, `matchMedia` stays false after the call. To see
  what a desktop sees, inject the media block's rules verbatim minus the
  wrapper (the shots harness does this); to trust the real thing, check in a
  headed browser. e2e clicks on the hidden buttons still work: opacity:0
  keeps layout and hit-testing, and clickAt's mouseMoved hovers first anyway.
- **The day header is two visible actions (🤖 ask, + add) plus a `⋯` menu**
  (copy day as text / copy to another date / delete day's items, same
  data-acts, same disabled reasons; shared mode renders neither the edit
  actions nor the menu, exactly as before). Menu state is DOM-held only - a
  re-render simply comes back closed. Two structural traps its CSS handles:
  `.day-card` is `overflow: hidden` AND a stacking context (container-type
  sets layout containment), so an open menu would be clipped by its own card
  and painted over by the next card - `.day-card.has-open-menu` lifts both
  for exactly as long as the menu is open. Escape is integrated at the TOP of
  the one global keydown chain (menus are mutually exclusive with every layer
  below it, since opening any of them closes the menu). The outside-click
  closer skips clicks inside `.dc-menu-wrap`, which is what lets "Copy day as
  text" keep its menu open for the ✅ flash on the item's own `.dm-ico` (the
  flash targets that span now - the old code swapped the BUTTON's
  textContent, which would wipe a labelled menu item).
- **e2e consequence:** anything driving duplicate-day/clear-day/share-day
  must click `[data-act="day-menu"]` first - a hidden menu item is a
  zero-rect and `clickSel` refuses it (core.mjs E does this).
- The icon tile is 24px (was 28) and the rail geometry derives from it: rail
  height 38px centres the dot on the tile (7px card padding + 12), connector
  top 28 / lead-in 14. Change the tile size and these three move with it.
- Days-view descriptions clamp at TWO lines (`.dc-details` overrides the
  shared `.det-body` clamp of 3); the timeline keeps 3.

## Assistant: modes, and where a suggestion is measured from

Two failures reported together on 2026-08-14, with one shape between them:
something that belongs to the GUIDED picker had been written into the shared
layer, and something the app already knew had not been given to the layer that
needed it.

- **Two different things get called "the option count", and only one is the
  traveller's to choose.** How many SLOTS a day gets (Activities 1-2 / 2-3 /
  3-4, Drinks Skip / 1-2 / 2-3, which meals) is picked in the UI and carried by
  `buildPlanRequest`, which prints it back verbatim ("I would like 3-4
  activities", "Do not suggest breakfast, lunch or drinks"). How many
  CANDIDATES each slot offers (3 for a meal or drinks slot, 2 for anything
  else) is fixed, is not exposed anywhere in the picker, and is what the
  pick-one card is built around. `ASSIST_OPTIONS_PLAN` states only the second
  and scopes itself to "the slots the traveller asked for", so it cannot
  override the first; pinned by tests, because "guided respects the controls"
  and "guided counts stay 3 and 2" are both true and easy to conflate.
- **A cap on free-form chat is a product rule wearing a technical costume.**
  The first cut of this replaced "exactly 3" with "up to 8 per slot", which is
  the same unexplained refusal with a bigger number in it - a traveller asking
  for ten restaurants is not asking for anything the app cannot render. The
  chat rule now carries NO number. The real ceiling is reply SIZE, not count:
  `GENERATION_CONFIG.maxOutputTokens` bounds a Gemini turn and the fenced JSON
  sits at the END of the answer, so an overrun truncates exactly the part that
  becomes the cards. That is handled where it lives (the server appends
  `TRUNCATION_NOTE` on `MAX_TOKENS`) and stated in the prompt as the
  degradation to prefer: cover what fits, say how much, offer to continue.
- **A travel leg is not a venue, and it was dressed as one.** The reported
  "Return to hotel" card carried the hotel's own 4.8 (958) star rating, because
  `proposalCard` and `mapsHtmlFor` both keyed off "does this have a mapsQuery"
  rather than "what is this". A leg HAS a real mapsQuery on purpose (see
  ASSIST_MAPSQUERY: the return action carries the hotel's actual name so the
  distance chip has something to measure to), which is exactly why the TYPE has
  to be what decides. `isPlaceType` / `isTravelLeg` own that split now: a place
  gets the rating and the listing, a leg gets `Directions` from where it starts
  in the mode its distance implies, and no rating anywhere. A leg's estimated
  COST stays, because a taxi fare describes the leg; a rating describes a
  choice nobody is making. Side benefit: a leg makes no billed Places call.
- **`dayDistanceChain` legs carry `fromQuery`/`toQuery`** alongside the labels,
  because a label is an item title ("Return to hotel") and routes nowhere. That
  is what lets a Days-view leg row open directions from the previous stop;
  Timeline has no chain and stays destination-only, which is honest rather than
  guessed.
- **The picker's option counts are the picker's, not the assistant's.**
  "EXACTLY 3 candidates per meal or drinks slot" lived in
  `buildAssistSystemPrompt`, which every tier and every turn builds, so a
  free-form "give me 5 options, not 3" was answered with "my instructions
  require exactly 3". The prompt now splits into `ASSIST_GROUPS_MECHANIC` (how
  a set is expressed - permanent contract, the pick-one card is built on the
  shared group id) and `assistOptionRules(mode)` (how many - `plan` keeps the
  fixed counts, `chat` honours the traveller's number up to
  `ASSIST_MAX_OPTIONS`). **The default is `chat` everywhere**, client and
  server: an unknown or missing mode must never inherit the bounded counts.
  Mode is per REQUEST, not per conversation, so a follow-up typed into the
  composer is free-form mid-thread. `runPlanRequest` is the ONLY caller that
  passes `'plan'`. Nothing downstream ever capped the count - `groupProposals`
  and the set card render N candidates - so this was a prompt bug alone.
- **`dayAnchor` and `proposalOrigin` answer different questions.** dayAnchor is
  "where does this DAY open" and the Days-view chain needs it to be the airport
  on an arrival day (the first chip is "gate to hotel"). A SUGGESTION lands at
  an hour: `proposalOrigin(items, date, time, isResolved)` walks the day's own
  plans for the last one placed before that hour, and a leg is ordered by when
  it LANDS, never when it leaves (at 10:00 on a flight that departs 09:00 and
  lands 13:30 the traveller is in the air). Once the day has a bed, a leg that
  arrived earlier stops being the origin. `dayBaseOrigin` is a third question -
  "where is the traveller BASED that day" - and exists only for the prompt,
  which needs one place to reason about a whole day from.
- **Why the reported card had no distance at all.** All three of: the anchor
  came from the focus day rather than the card's own day and time, so an
  arrival-day evening measured from an airport whose table
  `paintAssistDistances` never loaded; the anchor's own venue query was never
  queued for a lookup (paintDayDistances does queue it, the assistant path did
  not); and the airport then fell back to the city centroid the suggestion also
  fell back to, which `sameSpot` correctly drops as a fake 0.0 km. Cache-cold
  plus same-centroid renders NOTHING, which is right, and was indistinguishable
  from broken.
- **The model has to be told the app measures distance.** Without
  `ASSIST_DISTANCE` it volunteered "I do not have access to live GPS or
  real-time traffic data, so I cannot calculate the travel distance" - true of
  the model, false of the product, and it talked the traveller out of a figure
  already on screen. The same paragraph forbids inventing one in prose, which
  is the failure mode the first half invites.
- The pre-add and post-add figures agree BY CONSTRUCTION, not by a second
  implementation: an accepted proposal is an ordinary itinerary item and
  `proposalOrigin` finds it like any other plan for that hour. The old
  `assistAcceptedPoint` (a "last accepted place" the panel carried alongside
  the trip) was deleted for exactly that reason - it was a parallel copy of
  state that had to be kept in step with the day, the clock and the focus.
- A route line is the order to visit a day's PLACES in, so only `activity`
  proposals are stops. Routing a `local` "Return to hotel" put a numbered "1"
  on the ride home and walked home first.
- Distance wording is NOT split like the weather chips, and that was a
  correction: the first cut left the travel estimate in the tooltip, which is
  invisible on a phone and needs a hover on a desktop, so in practice the
  traveller saw a distance and no time. The chip now carries the time, the
  distance and the origin (`🚶 ~20 min walk · ~1.3 km / 0.8 mi from Hotel
  Borg`); only the straight-line caveat and the mode it did not name stay in
  the tooltip. Minutes are spelled out because `fmtDur`'s "20m" reads as
  twenty METRES beside a distance - `fmtMins` exists for exactly that, and
  `fmtDur` is left alone for the route dialog, where there is no distance next
  to it.
- Which mode gets named is a judgement, not a threshold for its own sake:
  under `WALKABLE_KM` the walk is the useful answer for an evening out, above
  it the walk is computable and useless ("1 hr 3 min on foot" is not how anyone
  crosses a city) so the ride is named instead. The directions link uses the
  SAME judgement, so a card cannot promise a walk and hand over driving.

## The automation round (2026-08-18): what a form may answer for itself

The whole round is one product rule with a hard edge: **derive, prefill, never
overwrite.** Everything below is a consequence of it.

### Where the inference lives

`newItemCity` / `newItemDate` / `newItemType` / `newItemDefaults` /
`stayDatesFrom` / `flightOriginCode` / `routeSuggestion` /
`transportPrefillForGap` are pure and in trip-logic, with `tests/smart-defaults.test.js` over them. app.js contributes
exactly three things and no logic: the DOM reads, the rule that a derived value
only ever lands in an EMPTY field, and `iataCity`, the injected
airports-table probe (the same injection style `dayMorningCity` and
`suggestedPassport` already use to stay pure).

- **`openItemModal` precedence is: the item being edited > the preset > the
  derived default.** An edit passes `auto = null` and every field short-circuits
  on the item's own value, so an edit can never be handed a guess. This matters
  more than it looks: the form REBUILDS the item from its fields on save, so a
  default leaking into an edit would silently rewrite stored data.
- **A trip with no dated item derives no date at all.** Today is a guess about
  intent rather than a reading of the itinerary, and a first item silently dated
  today defines the trip's whole span - which is then wrong on the night strip,
  the day cards, the coverage warnings and the totals. The field opens blank, as
  it did before any of this existed. The same reasoning stops "choose Stay" from
  inventing a stay on today's date on an empty plan.
- **The type default is measured, not guessed.** Across the 13 sample
  templates: 382 of 529 items (72%) are activities, and 13 of 13 open with a
  flight. Hence flight on an empty plan, activity thereafter, and a test over
  the library pins both halves so the rule fails loudly if that corpus ever
  changes shape. **Re-measured on 2026-08-21**, when Food & Drink split off
  what had been counted inside that 72%: excluding the boilerplate note, the
  516 sample items are 41.3% activity (213), 32.8% food & drink (169) and
  25.9% everything else. Activity is still the plurality, so the default is
  unchanged - but it is now a 8-point lead rather than a landslide, and a
  future library that leans further into meals should move it.
- **`applyTypeDefaults` is deliberately NOT inside `setModalType`.**
  `openItemModal` calls setModalType BEFORE it writes the date fields, so a
  default applied there is overwritten by the very open that asked for it. The
  type picker's click handler is the only place a type changes under a form
  already on screen, so that is where it runs.
- **A flight and a between-cities transport never get a `location`**
  (`PLACE_DEFAULT_TYPES` = stay, activity, local). Their route lives in the
  TITLE, which is what `parseTravelOrigin` / `parseTravelArrival` read; giving a
  flight a city would make `dayMorningCity` read a departure day as its
  destination. The sample library has always stored them this way and the
  prefill follows it rather than inventing a second convention.
- **A bare IATA code is never offered as a city.** `stripPlaceCode` only removes
  a PARENTHESISED code, so an imported or hand-typed "OMA to HND" leaves "HND"
  sitting in the arrival-city slot. `BARE_IATA_RE` catches it and either
  translates it through the airports table or skips the rung. Found while
  smoke-testing the rung, not in review: it looked completely correct against
  every title the app writes itself.
- **With no stays yet, the first bed is needed the night you LAND.** An
  overnight flight is that night's bed - `tripStats` has always counted it as
  one - so opening a stay on the departure date was a day early on every
  red-eye, which is the commonest two-item sequence in the app (log the flight,
  book the hotel). `stayDatesFrom` answers that case before it looks at
  coverage, because `coverageGaps` returns [] for an empty stay list and the
  gap branches are dead there anyway. It LOOPS over overnight legs rather than
  skipping one, because a long-haul through an overnight layover is two stacked
  red-eyes and skipping one still books a night spent in the air.
- **`stayDatesFrom` and `stayCheckoutFor` answer different questions and are
  not interchangeable.** The first is "where does the next hole START" and is
  right only when the form has no date the app must respect; the second is "how
  long is the hole that begins HERE" and is what a check-in already on screen
  needs. Using the first for both wrote a four-night stay straddling two
  existing bookings (trip covered the 5th-8th and the 10th-12th, form opened on
  the 6th). Which one runs is decided by field OWNERSHIP, below.
- **`stayDatesFrom` must always return a range `validateItem` accepts**, or
  choosing Stay would open a form that cannot be saved. A trip with full
  coverage (or no stays at all) therefore falls back to one night from the day
  in hand rather than to null. Pinned by a test that runs every branch through
  `validateItem`.
- **Field ownership is the invariant, not "only write into an empty field".**
  `autoFilled` (a Set on the item form) records which fields the APP filled on
  this open; `appOwns(key, el)` is true for those and for anything still empty,
  and an `input` on the field deletes its key for good. A pick from a dropdown
  counts as HUMAN and hands the field over too. The blunt earlier rule ("write
  only into an empty field") failed in both directions and both failures were
  found by walking a real journey rather than by reading the code:
  - a derived date BLOCKED a better derived date, which is how the red-eye fix
    became unreachable from the UI - the date field was already populated by
    the opening default, so choosing Stay took the typed branch and booked the
    night on the plane after all;
  - a derived city was STRANDED on the wrong day, because the toolbar's Add
    opens on the trip's first day and nothing re-derived the city when the
    traveller moved the date to the one they meant.
  `syncDerivedCity` is the single implementation of "what city belongs in this
  form now", called both when the type changes and when the date changes, so
  the two paths cannot drift. It also CLEARS an app-written city on a day that
  cannot justify one, which is the honest half of the same rule.
- **The venue coordinate is keyed BY CONSTRUCTION, not by convention.** A picked
  venue's lat/lon is not stored on the pick; it is held in `venuePick` and
  written on SAVE under `placeCacheKey(itemMapsQuery(it))`, computed from the
  item that was actually saved. Every read path derives the same key from the
  same function, so the two cannot drift. The `wrote` guard (the same one
  `flightPick` uses) means a retyped title drops the coordinates rather than
  stamping them onto a different place.
- **privacy.html is part of the diff, not a follow-up.** Its Photon paragraph
  made a NARROW, checkable promise ("what you type into a stay's name field"),
  and the venue picker widens it to activity titles. The prose now names both
  fields, what each is answered with, that nothing is sent before the third
  character, and that the other four types send nothing at all. Widening what a
  provider receives without touching that page would have left the policy
  stating something false.
- **Prefilling the city has a downstream consequence worth knowing.** A
  hand-added activity used to carry no `location` unless the traveller typed
  one, so it was not a Map-view stop and nothing geocoded it. It now usually
  carries the day's city, which is the shape the sample library has always used
  (every sample activity has one) and is what puts it on the map. The added
  geocoding load is ~zero because the string comes FROM another item on the same
  trip and `geoCache` is keyed by that string; the one case that can introduce a
  new string is the arrival rung reading a city out of a leg title before any
  stay exists, which costs one cached Nominatim call the first time the Map is
  opened.
- **A prefill must not spend a request.** `openRouteModal` grew an
  `autoCheck` opt-out for exactly this: clicking a specific leg is a question
  and still gets answered immediately, but the toolbar's prefilled pair leaves
  `checkRoute` un-run with focus on the Check button. The general rule for this
  round: deriving a value is free, acting on it is the traveller's call.
- The coordinate goes in `trip-planner:venuegeo:v2`, sharing that store's
  29-day TTL. An OSM coordinate is under no such obligation - the TTL exists for
  Google's terms, and is 29 rather than 30 because the grant counts calendar
  days (see "The two 30s") - but sharing one store is worth more than a second
  one, and expiry just means the row is looked up again later.

### The venue picker, and what it is not

Photon is a **name** search. Measured against the live service on 2026-08-18:
`teamLab` biased to Tokyo answers teamLab Planets then teamLab Borderless;
`Louvre` answers the museum; `Eiffel` answers the tower; `Central Park` answers
the park - the best answer was first in every case. But `pizza` answers eight
places literally NAMED "Pizza" and `museum` answers Museum Square. So the
feature completes a venue the traveller can already name and is described that
way in the UI hint; "find me a museum nearby" is a category search, needs
Overpass, and is refused on Overpass's own policy (quoted above).

- **Exclusions on the wire, an allowlist in the code, and the exclusions must be
  a SUBSET of what the allowlist rejects.** Photon's `osm_tag` include filter
  hard-filters, so an include list that misses one class answers an EMPTY list
  for a real place - the same trap the hotel picker's rejected bbox fell into.
  `osm_tag=!highway` and friends are safe because they only remove classes
  `VENUE_CLASSES` would have dropped anyway; a test asserts that, because
  Photon answers 200 with a shorter list and nothing would ever look broken.
  Measured: a bare "Eiffel" returns six bus stops in its top eight; with the
  exclusions it returns the tower, a cafe and a station.
- **Two ranking bugs found by running the ranker over LIVE payloads rather
  than over fixtures, and both were invisible in a fixture.** Fixed together;
  "Sagrada Familia" near Barcelona is the case that shows both.
  1. **The dedup key has to include the CLASS.** The hotel picker collapses on
     name+town+country, which is right there (within lodging, one name in one
     town is one hotel). Barcelona holds a basilica, an ice cream shop, a
     supermarket, a hotel and six railway stops all called "Sagrada Família",
     so on that triple the whole lot collapsed into whichever Photon returned
     first - the ice cream shop - and the basilica was never offered at all.
  2. **`extent` is the landmark signal.** Photon returns one for a mapped AREA
     (an OSM way or relation) and nothing for a point, and that is the only
     field in the response that separates a landmark from the things named
     after it: the basilica, the Eiffel Tower and the Louvre all carry one
     while the shops and bus stops sharing their names do not. Worth 80 points,
     as a BONUS and never a filter, because teamLab Planets is a bare node.
- **The position weight had to come DOWN from the hotel picker's.** This picker
  asks for 15 rows against 12 and spans many classes, so at 25 a position the
  positional spread swamped city, class and area alike (three Sagrada
  candidates tied on 440). Swept over nine cached live payloads: 20 puts an ice
  cream shop above the basilica, 6 and 10 let a same-named different restaurant
  overtake the real second Kyubey, and **14** puts the right answer first in all
  nine while still letting Photon break same-class ties. Re-run that sweep
  before touching any of these constants.
- **The class list is evidence-driven, and two omissions were product bugs.**
  Swept over 24 realistic live queries and counted every class the allowlist
  dropped: `railway:stop` led at 43 occurrences and made "Amsterdam Centraal"
  answer an EMPTY dropdown, because all fifteen rows Photon returned were the
  track node rather than the station; `water:lake` was next and dropped Lake
  Bled, Lake Como and Loch Ness, each of which the service returned at position
  0. Both are now named. Everything else the sweep dropped is correctly dropped
  (lodging, subway entrances and platforms, villages and suburbs, parking,
  dentists, police stations).
- **Dedup on the LABEL, not the raw tag.** `station`, `halt` and `stop` all
  render "Station", so keying the dedup on the tag put two rows reading exactly
  "Tsukiji  Station" side by side. Two rows a traveller cannot tell apart are
  one row; two rows they can (the basilica and the ice cream shop) are two.
- **A pill may generalise but never upgrade.** `beach_resort` reads "Beach
  resort" rather than "Beach" and `aerialway:station` reads "Cable car station"
  rather than "Cable car", because the pill is our wording for somebody else's
  tag and a traveller reading "Beach" would expect sand.
- **City context is load-bearing, and it works two different ways.** Measured
  on live payloads: the lat/lon bias (sent only when the geocode cache knows the
  typed city) is the dominant lever - "Hard Rock Cafe" biased to Rome answers
  Rome, biased to Amsterdam answers Amsterdam. When the cache is cold no bias is
  sent and only the city-name bonus can reorder what came back; that still moved
  6 of 8 test queries, each to the right answer. It cannot promote a row Photon
  did not return at all, which is the honest ceiling.
- **15 asked for, 8 shown.** Rows are dropped AFTER the response, so the fetch
  limit has to exceed the display cap or a noisy query returns two rows.
- **Lodging is excluded from the venue picker on purpose** - it has its own field
  and its own type - and so are cities, towns and villages, which belong in the
  Place field. A `place:square` or `place:island` IS a stop and is allowed.
- **One combobox on `#inTitle`, not two.** Two would bind two sets of listeners
  to one input and open two popups. Which list it offers is decided per search
  (the type switches under an open form), and each row carries `src` so a pick
  landing after a type switch is still handled by the code that fetched it.
- **A venue pick fires NO Google Places call**, unlike a hotel pick. Activities
  outnumber stays several to one, so the hotel pick's one-rating-on-commit does
  not generalise; the row gets its rating from the itinerary's own
  IntersectionObserver queue like every other row. This round adds zero billable
  requests. Filling `location` more often does not add demand either, because
  `itemMapsQuery` already derived a query from the title alone.

### Rejected this round, with the reason

- **Destination currency for a new trip.** The trip currency is the one the
  traveller THINKS in, which is normally home, not destination; per-item
  currencies with conversion already handle spending abroad. Inferring it would
  be wrong more often than right and would silently relabel money.
- **Per-item timezones (the TripIt mechanic).** Genuinely the biggest missing
  convenience a competitor has, and bundleable offline from timezone polygons.
  Rejected as a data-model change wearing an automation costume: this app's
  times are deliberately floating local times (the ICS builder writes them that
  way, and "a flight may land the same day at an earlier local time" is a
  documented feature). Worth doing on purpose, not as a side effect.
- **One-click "optimize this day's route".** Wanderlog and Roadtrippers both
  have it and `shortestRoute` already exists here. It does not fit the data
  model: rows are ordered by their own clock times and the manual `order` field
  only breaks TIES, so reordering geographically would mean rewriting times the
  traveller chose. Deferred, not dismissed.
- **Writing `mapsQuery` on a venue pick.** `itemMapsQuery` already derives
  "<title> <city>", which is the same string; writing it would freeze a field
  the form does not own and add a share/export decision for no gain.
- **A category label stored on the item.** The pill is useful while choosing and
  useless afterwards; storing it would mean a new field in export, share, CSV,
  ICS and repairDb for a word the title usually already says.
- **Prefilling the To airport on a new flight** (only From is filled). Guessing
  the destination would compose a whole title from a guess; guessing the origin
  only fills a field and writes nothing.
- **Overpass, Foursquare, Geoapify, LocationIQ and friends** for POI search: the
  first on its own usage policy, the rest because a key that can be exhausted
  or billed is a bill waiting to happen. Photon was already approved, already in
  the CSP and already this app's venue-coordinate source, so the strongest
  option was also the one that adds no new dependency at all.

## Dialogs reopen at the top (2026-08-18)

Reported against Add item: scroll down inside it, close it, open it again and it
came back exactly where it was left, halfway down a form that is supposed to be
fresh.

- **Root cause is DOM reuse, not the dialog.** Every overlay is markup that
  already exists and is toggled with a class (`.overlay` display:none,
  `.overlay.open` display:flex). Nothing is recreated, and a scroll container
  keeps its offset across that toggle, so the browser hands the old position
  back on the next open. It applies to all twelve overlays equally, which is why
  the fix is one call in `openOverlay` and not twelve.
- **TWO containers hold an offset per dialog, not one.** `.m-body` is the
  modal's own scroller AND `.overlay` itself scrolls when the modal is taller
  than the viewport (measured: 1043px on `.m-body` and 32px on the overlay for
  Add item at 900x620). A fix that reset only `.m-body` would have left every
  tall dialog ~30px down. Nested ones exist too (`#importBookingResult`), so
  `resetScrollWithin` resets whatever is ACTUALLY scrolled rather than a list of
  selectors that would have to be kept in step with the CSS.
- **Reset AFTER `.open` is added.** A display:none element has no layout: the
  write is dropped and the retained offset comes back with the paint.
- **Read all offsets, then write.** Reading `scrollTop` flushes layout, so
  interleaving reads and writes would flush once per element.
- **No frame is ever painted at the old offset**, verified rather than assumed:
  the value reads 0 in the same task that opens the dialog and 0 again on the
  next animation frame. Nothing in this app's CSS sets `scroll-behavior`, so
  there is no smooth-scroll to animate either.
- **The trip menu is a popover, not a modal, and needed its own call.** Below
  560px the panel is capped and scrollable (see the media query) and it is
  toggled rather than rebuilt, so it had the identical defect: scrolled to 260,
  reopened at 260.
- **Two scroll positions are intentional and are deliberately NOT touched**,
  both verified from the code rather than assumed: the assistant thread pins
  itself to the bottom (`scrollMessages`) and lives in an `<aside>` panel, not
  an overlay, so `resetScrollWithin` cannot reach it; and the trip SEARCH panel
  keeps its query on purpose ("the query survives a close so you can pick a
  second result"), with results rebuilt through `innerHTML`, which resets that
  scroller by construction.
- **The page behind does not move**, checked because a body-scroll lock is the
  classic way to break it: 300 before, 300 while open, 300 after. `body.tp-modal-open`
  sets `overflow: hidden` on the BODY while `html` is the scrolling element, and
  measured in isolation that combination preserves the offset.

Probe traps this round minted, both of which produced convincing false results:
- **A hidden overlay reports every scrollTop as 0.** Two draft checks "passed"
  or "failed" for that reason alone: one clicked a toolbar button while a dialog
  covered it, so the click hit the backdrop and dismissed the dialog being
  measured. Any assertion about a dialog's scroll must also assert it is OPEN.
- **`clickSel` calls `scrollIntoView` before clicking**, which moves the PAGE.
  An early reading of "opening a modal scrolls the page to the top" was entirely
  that: driving the same flow with the `n` shortcut, which scrolls nothing,
  showed the page never moves.
- **Keyboard shortcuts are dead while a dialog is open** (the keydown handler
  returns early once `topOverlay()` is truthy), and the app has no
  overlay-over-overlay path at all today: every `confirmDialog` call comes from
  the board or the assistant panel, never from inside an open dialog. A test
  that stacks two overlays is testing something the product cannot do.

## Decisions from the 2026-08-13 audit round

- Assistant replies land only in the thread of the trip that asked
  (`handleAssistantReply` guards on trip id; history is keyed by trip id so
  nothing is lost).
- Rejected feature ideas, on purpose: a "trip readiness" dashboard (the
  warnings panel + Progress chip already answer it; a second surface would
  dilute both), a today-view (trip-in-progress mode + Up next chip cover it),
  a light theme (site rule), calendar-grid visualization (Days view is that).
  The app is feature-saturated; additions need a traveler problem the
  existing surfaces demonstrably fail.
- The geocode cache (`trip-planner:geo:v3`) is capped at 500 entries,
  oldest-inserted evicted first (entries carry no timestamp; do not add one
  without bumping the key version).

## The example library is the app's shop window AND its fixture

- `SAMPLE_TRIPS` in trip-logic.js is not decoration. Every template is
  asserted over in `trip-logic.test.js`: no uncovered nights, no collisions,
  no continuity gaps, no rotting into the past, a mapsQuery on every venue,
  and the six fixture features (estimate, foreign currency, long details,
  untimed row, cancelled row, `local` leg) present in each one. A template
  that renders a warning is a bug in the first thing a new visitor sees.
- **The library used to assume every example was a TWO-city trip.** The
  30-day `usa` template (added 2026-08-17) broke that assumption and the two
  places it was written down were both in the tests, not the app:
  `assert.equal(stays.length, 2)` in the intercity-leg test, and
  `Math.max(...lengths) === 14` in the shape test. Both were generalised
  (per-hop connectivity, 7 to 30 days) rather than special-cased. **The app
  code needed no change at all** - `coverageGaps`, `transportGaps`,
  `tripStats`, the Days grid and the Timeline stay-grouping all handled 18
  stays, 17 legs and 161 items on the first run. `MAX_TRIP_DAYS` is 400, so
  nothing near a month is capped.
- Each template also declares a DENSITY the suite measures day by day
  (`sparse | moderate | relaxed | packed | split | road`). `road` is the
  road-trip shape: no blank days (the driving is the day), more driving days
  than not, and a dedicated test asserting that a leg scheduled for six hours
  or more carries at most five other things AND at least one stop located in
  neither endpoint city. That last assertion is the one worth keeping: "drive
  eight hours, then do six attractions" is the failure mode an itinerary
  falls into, and it reads as a bug rather than an ambitious day.
- **Ambiguous US place names must carry their state in `location`, not just
  in `mapsQuery`.** `location` is what `geocode()` hands raw to Nominatim, so
  `Clarksdale`, `Lafayette` and `Cambria` are stored as `Clarksdale,
  Mississippi` and so on. The stay-to-stay connectivity test compares leg
  titles to stay locations verbatim, so the legs read `Memphis to Clarksdale,
  Mississippi` - clunky, and correct.
- **Map-view cost scales with DISTINCT locations, not items.** The USA
  example names 40 of them, and `pumpGeo` is a serialized 1.1s queue, so the
  first Map render takes about 45 seconds behind its "Locating places: n of
  40" progress line (cached thereafter, and the Map is not the default view).
  Every other template names roughly a dozen. This is the honest cost of a
  road trip that stops in Luling, Yermo and Oro Grande; do not "fix" it by
  stripping the roadside stops of their `location`, which is what puts them
  on the map at all.
- **A 30-day example lands between the two share-link thresholds**, which is
  the useful thing about it: `slimTripForShare` + deflate + base64url puts it
  at roughly 20,000 URL characters, under the 30,000 hard stop that refuses
  and points at JSON export, over the 8,000 advisory that warns the link may
  be truncated by a chat app. So the library now contains a trip that
  exercises the warning path, which nothing under 14 days did (Japan, the
  next biggest, is about 3,300).
- Screenshot harness caveat: the iframe probe runs under
  `--virtual-time-budget`, which collapses timers but does NOT advance real
  network time, so the Map view stalls partway through the geocode queue no
  matter how large `--wait-ms` is. Verify the Map with the CDP browser suite
  (`npm run test:trip-planner:e2e`), not with screenshot.sh.

## WCAG AA contrast decisions (2026-08-15 round, was defect 28)

- Days view had 32 axe `color-contrast` serious violations, all traced to
  four causes; the fixes are token-level, so keep them in mind before
  re-darkening anything:
  - `--accent` is `#5d95ff` (was `#4f8cff`, which measured 4.41:1 on the
    accent-soft chip surface). `--accent-soft` carries the matching rgb.
  - `--purple` is `#b8a3fc` (was `#a78bfa`, 4.09:1 as `.dc-tag` text on
    purple-soft over `--bg-raised`). `--purple-soft` matches.
  - `.dc-daynum small` carries NO opacity (0.75 pulled the accent under
    4.5:1), and `.dc-daynum b` pins `color: inherit` because main.css paints
    every `strong, b` `#555555` (1.9:1 here) - the same class of counter-pin
    the leaflet popup and assistant prose already carry.
  - `.dc-event.is-cancelled .dc-item` carries NO blanket opacity (0.82
    multiplied into every text colour inside: title 4.44:1, description
    3.79:1, Maps label 3.9:1, CANCELLED tag 3.65:1). The faded reading now
    comes only from the explicit colour steps (line-through --text-dim
    title, 0.62 `.dc-facts` fade whose base is bright --text, gray tag).
- The a11y browser suite scans the Days view with the example trip loaded
  and FAILS on any serious/critical violation (its quarantine entry was
  removed); a new sub-4.5:1 token combination will fail CI-adjacent runs,
  not just look dim.

## The 2026-08-22 audit round: what the fixes actually settled

A full black-box audit (AUDIT-2026-08-22.md, kept beside this file) produced two
High and eleven Medium findings. The first round of fixes covers the core
correctness set; what is worth keeping from it:

**A connection is between two LEGS, and a test said otherwise for months.**
`connectionWarnings` walked the whole sorted item list and skipped any pair
whose ends were not both travel, so ONE note, meal or activity between two legs
broke the pair and the warning vanished - on exactly the trips that have things
planned in them. The unit test that should have caught it instead pinned the
bug, with the reasoning "an activity between the two legs means they are not
back to back". That premise is wrong (a 30-minute change is 30 minutes whether
or not you also planned a coffee in it) and it is the reason the defect
survived. The walk now filters to legs first; every suppression rule that
SHOULD fire - a timeless leg, a stopover bed, a cancelled leg, more than 24
hours apart - is unchanged and separately pinned.

**"No stays" is not "every night is covered".** `coverageGaps` measures from the
first check-in and answered `[]` with no stay to measure from, so a trip with no
booking at all showed no warning and no strip while the summary chip counted "0
of 4 nights booked". It takes an optional `tripStart` for that case only (the
two stay-prefill callers deliberately pass nothing and keep the old answer), and
`renderStrip` lost its `!stays.length` gate - which mattered twice, because the
warning's own "show" action rings strip cells that were never drawn.

**repairTrips now covers every field a renderer trusts, and only the ones
present.** `location: 123` threw inside `dayMorningCity` and emptied the whole
Days view; `startTime: 5` emptied the Timeline too. The caps and the rules match
`sanitizeItem` so the import/share path and the storage/sync path normalize
identically, and `CLOCK_RE` is now a real clock (`99:99` matched the old
shape-only test). Deliberate: absent keys stay absent. Adding a field to every
legacy item would rewrite the whole db on the first boot after a deploy, and a
repair write landing during a remote apply is the one thing the sync model asks
us not to make more common (see the known edge above).

**One owner for "which trip am I looking at".** `setActiveTrip` sets the id and
drops the selection, because a selection is made from the rows of the board it
was made on. Only the trip picker used to do that, so a cross-trip search jump,
the overlap warning's link, a duplicate, a template, an import or a restore
landing elsewhere left the bulk bar over another trip's board reading "0
selected". Filters are deliberately NOT reset by it.

**A dialog belongs to the trip it was opened for.** The packing dialog read
`activeTrip()` on every write, so after another tab deleted that trip it either
edited a stranger's list or threw on `undefined.push` and saved nothing in
silence. It now records `ui.packingTripId` and re-checks it on every write, the
same contract `ui.editingId` and `ui.tripEditId` already follow: the dialog stays
open, the WRITE re-checks its target. Six more writing paths still had the bug
until 2026-09-13; they all share `tripForWrite` now (see "Sync model").

**A promise an undo cannot keep.** Deleting a trip used to purge its attached
documents immediately (they live in IndexedDB against the item ids), while the
confirm said only "You can undo this until you reload the page". This round
made the confirm name that cost; the D2 fix after it removed the cost instead:
the delete keeps the documents and `purgeOrphanDocs()` sweeps them at the next
boot, so Undo hands the trip back with its attachments (see "Sync model").

**Two failures wearing one symptom.** "No exchange rate for JPY ... re-enter it
in a currency the rates cover" was printed when the rate table had simply never
arrived, sending travellers off to retype money that was fine. The line now
branches on `ratesFailed` and points at the Retry the totals already offer.

**Harness trap this round minted, and it nearly invalidated the round.** A
server that is already listening on `BROWSER_TEST_PORT` is not ours: our python
server fails to bind, `httpOk` answers from the stranger, and every suite runs
against whatever THAT serves. A stale server on 8099 pointed at another checkout
made a full trip-planner run report 512/512 green against code that did not
contain the change under test. `run.mjs` now bind-tests the static and CDP ports
first and refuses to start. If a suite ever looks impossibly green, check which
tree the port is serving before believing it.

The CDP half of that guard has to test BOTH stacks. A leftover headless Chrome
listens on `::1` while `127.0.0.1` still binds, so an IPv4-only probe calls the
port free, the runner attaches to a browser it does not own, and the estate dies
mid-run when that process finally exits (`timeout: Runtime.evaluate`, then
ECONNREFUSED for every suite after it). Measured while chasing exactly that:
with a listener on `::1` alone, an IPv4 bind test answers "free" and an IPv6 one
answers "taken". A related hazard worth knowing: snap chromium orphans survive a
killed runner, so `ps -eo pid,args | grep headless=new` before blaming a suite -
four of them, one four hours old, were what made two full-estate runs collapse
at different points while master ran clean.

## The 2026-08-22 fix round, part two

Everything below shipped in the same PR as the core round above. What is worth
keeping:

**A model may not touch what the traveller has booked.** `validateTripAction`
ran a model-supplied status through `forceProposalStatus`, which can never
return 'booked', so an `update` that so much as mentioned status demoted a
Booked flight - and its money - to "To book" over a change of address. An update
now carries the TARGET's status, full stop, and `applyProposalUpdate` writes no
status at all: the field is a fact about the world, and the model can neither
observe nor change it. `forceProposalStatus` stays for adds, where it stops a
model claiming a booking it invented (a document transcription keeps its
provenance). The old unit test asserted the demotion as correct behaviour; that
is why the bug survived a full audit round.

**The assistant needs its own projection, and always did.** It was handed
`slimTripForShare`, which renumbers ids to `i1..iN` because a share link becomes
a new trip - while the prompt tells the model it may "update with a match (by id
or exact title)". Every id-matched edit therefore failed with "No matching item
found". `slimTripForAssistant` keeps the real id and drops the booking facts a
model has no use for (confirmation, paidBy, splitAmounts, payment, bookBy).
Resolving `iN` by POSITION was considered and rejected: validate runs again at
ACCEPT time, so a row deleted in between would have moved the edit onto whatever
slid into that position. A real id resolves to one row or to none.

**"Not open yet" is not "closed" (HR-01).** `hoursVerdict` collapsed both into
'closed', so a 17:30 row at a bar open 18:00-02:00 read "Closed at 5:30 PM".
There is a fourth verdict now, `beforeOpen`, carrying `opensMin`, and
`nextOpeningMin` is the one place that answers "does it open again later today"
(dated hours authoritative for the dates they name). Every consumer reads that
one verdict: the Days row, the assistant card, the badge exclusion and the
accept refusal, which has its own heading and sentence because the way forward
is a later hour, not another venue. Both demoted states still demote; only the
sentence differs. Boundaries: exactly at opening is open, exactly at closing is
closed, between two sittings names the next sitting, an overnight range is open
past midnight and `beforeOpen` again after it closes if the venue reopens that
day, `closed` if it does not.

**A day has two beds and they are two questions.** `dayHostStay` answers "which
bed is this NIGHT booked in" (night coverage, the staying-at line, the day's
city). `dayAnchor` was using it for "where does this DAY START", which is the
same hotel on every day except a handover: check out of Tokyo, train at 10:30,
check into Kyoto, and an 8:00 Ginza breakfast was measured from the Kyoto hotel
(~232 mi, with Directions from the wrong end of the country). `dayMorningStay`
answers the morning; the chain hands over by itself because the intercity leg is
a stop on it. One filter, two orders of preference, so they cannot drift.

**A budget is a number in a currency.** Switching the trip currency converted
every cost and RELABELLED the budget. `budgetCurrency` is stamped when the
currency moves, exactly as `stampCostCurrencies` stamps items, absent means the
trip's own so nothing migrates, and `tripBudgetIn` converts through the same
`convertAmount` the totals use. Unreachable rates print the ceiling in its own
currency and force the amber "partial" verdict rather than a green tick over a
number nothing could compare.

**A pre-trip task is a deadline, not a trip day.** The visa reminder was a note
DATED thirty days before the trip, and `tripStats.start` is the minimum over all
items, so the trip grew a month of empty day cards and counted down to the
reminder. `bookBy` already models "do this before" and the warnings panel
already counts it down.

**Hidden-until-hover is a mouse affordance.** Timeline row actions had no
pointer gate, so on a touch device WIDER than the 900px fold there was no way to
reveal them at all. The Days view had always gated its own pair; both do now.
Related: `@media print` redefines the colour tokens rather than trusting
backgrounds the printer will not lay down (measured 18.9:1 on titles with
background graphics off), and the assistant panel makes room above 1200px
instead of covering Undo, the trip picker and the menu.

**Failures deserve a memo too.** Successes were cached and misses were
remembered, but a 500 or a timeout was not, so during an outage every consumer
re-asked and every render re-fired: 11 geocode requests for 4 places in one Map
render, 6 weather requests per Days render. Both now hold a 60-second per-key
memo, and a valid-but-empty weather answer counts as a failure for it.

**Where the docs sat two rounds behind.** privacy.html still said the assistant
defaulted to copy-and-paste after the 2026-08-19 round deliberately moved it to
the free tier. The page is binding, so it was the page that was wrong, and
`tests/static/trip-planner-assistant-privacy.test.mjs` now pins the default
literal and the omitted-field list against the prose so neither can drift alone.

**Two audit findings did not reproduce.** MV-B3's "full-width bar at 0" is the
empty track behind a zero-width fill (`typeBarShares` already returns 0 when
every row is 0), and DM-12's single-bar spend chart is the documented
two-calendar-week gate doing what it says.

## The 2026-08-19 exploratory QA round (TP-01..TP-23)

A black-box pass: the app was used as a first-time traveller would, and the
source only opened once something had been reproduced. Twenty-one findings
reached implementation. What is worth keeping from it:

**Three findings were the SAME root cause, and it was not the obvious one.**
TP-02 (a day labelled with the wrong city), TP-03 (hotel search offering
Sarajevo for a Rome trip) and TP-21 (a GPX export that needed the Map view
opened first) all came from one thing: **the geocode cache was only ever filled
as a side effect of rendering the Map**. Every consumer that wanted coordinates
either got them by luck or silently degraded:

- `pickerCityBias()` already passed `lat`/`lon` to Photon. The bias was never
  broken; the cache it read was empty, so it passed nothing. It now warms the
  ONE city the form is about (debounced, skipped when cached or already missed),
  which is a single request on a deliberate action.
- The GPX export read `geoCache` directly and shipped whatever happened to be
  in it. It now resolves what it needs through the same shared, rate-limited
  queue, with a progress toast.
- `dayMorningCity` gated its travel-origin rung on a cache-only probe, so on a
  cold cache it fell through to whatever activity sat on the day. See below.

The lesson for the next round: when a feature "works sometimes", check whether
it depends on a cache another view happens to fill. Nominatim's 1 req/sec
policy is why nothing warms speculatively, and that constraint is what pushed
the geocoding into one view in the first place.

**TP-02: the gate was load-bearing and had to survive the fix.** The obvious
fix - trust any parsed travel origin - breaks a real, tested safeguard:
`transport` items titled "Return to hotel" and "Travel to Shibuya" are
assistant-contract phrasings, and a naive split names the day "Return", then
fetches that non-place's weather. The gate stays. What was added is a SECOND
way to say yes: a parenthesised place code ("New York (JFK) to Paris (CDG)")
is proof the half is a place, available offline and before any geocode. Junk
titles carry no code, so they are still refused, and the day label no longer
depends on cache warmth. An `arrival` rung was also added between
travel-origin and location: before it, the day you actually LAND had no city,
no weather and no assistant context at all.

**TP-01: "Set currency" was a relabel, and that is a data-loss bug.** It wrote
`costCurrency` and left the number alone, so $480 became €480, a trip total
moved by hundreds with no confirmation, and the source currency of every
mixed-currency item was overwritten. It is now a CONVERSION through the same
`convertAmount` every total uses, planned in full before anything is written
(a half-converted selection is the same bug in a new shape) and confirmed with
the count, the target and anything that cannot be converted. Worth knowing:
**the undo stack is memory-only and is empty after a reload**, which is what
turned this from recoverable into permanent. Any future unconfirmed bulk write
inherits that same exposure.

**TP-04 / TP-07: currency has to have ONE meaning per number.** Sample costs
took the trip's currency, so the same literal `310` meant dollars in a USD trip
and yen in a JPY one (a ¥310 international flight next to a ¥3,800 museum
ticket that really was yen). Samples now carry `SAMPLE_BASE_CURRENCY` and the
app's own conversion does the rest. Separately, the hardcoded picker list had
drifted from the provider: BGN sat there after the ECB stopped publishing it,
so a 100 BGN cost added exactly nothing to every total. The selectable set is
now read from the live rate payload, with the checked-in list as the floor, and
three sample pins in currencies the provider does not quote (MAD, PEN, VND)
were re-authored. `tests/qa-2026-08-19.test.js` asserts every example stays
inside the provider's set - that is the test that stops this drifting again.

**TP-05: do not replace one fake certainty with another.** London to Dublin
offered a 5h 31m train across the Irish Sea because "is this an island leg" was
a regex over the PLACE NAME (`koh`, `samui`, `beach`), which never fires for
Dublin. It is now decided from the endpoints' country codes, which the geocoder
already records. Two things were deliberately NOT done: no routing service was
added (there is no free one that fits the app's constraints), and no country
adjacency dataset either. `NO_LAND_LINK` lists only countries with no land
border AND no fixed link, which is why GB is absent (Channel Tunnel) and
Singapore is absent (Johor causeway) - a naive "island nation" rule would have
deleted the Eurostar. Unknown country codes change nothing, because
unverifiable is not the same as "crosses water". Where availability still
cannot be established the CARD says so, since that is what gets read before any
footnote.

**The bias fix needed a second round, and the PROD smoke is what caught it.**
Warming the city (above) made `pickerCityBias` able to send coordinates, and
the e2e passed - because in that suite the geocoder answers instantly, so the
city was already cached by the time a hotel name was typed and the very first
lookup carried the bias. Against a real network the order is the other way
round: the first keystrokes go out unbiased while the city is still resolving,
and both suggestion caches keyed on `query|city` alone. The cold answer was
therefore stored under the key a later biased lookup would hit, and Rome kept
being offered Sarajevo no matter how warm the cache got. The key now carries
the bias itself (`biasKey`), so a cold answer can never satisfy a warm lookup.
The lesson: a cache keyed on the INPUTS a request is built from has to include
every input, and an async-warmed one is an input that changes under you.

**Two of the report's own findings were partly wrong, and the probes were why.**
Worth repeating because both are easy to make again:

- TP-10 claimed overlapping stays produced "no warning sentence". They always
  had one - `computeIssues` gives every issue a `text` - but the panel is a
  `<details>`, collapsed by default, and the probe read `document.body.innerText`,
  which skips collapsed `<details>` content. The real defect was narrower: the
  ROW carried colour only. It now carries a marker whose accessible name IS the
  warning sentence.
- TP-14 claimed the weather chip had no tooltip. It has one, on the chip
  CONTAINER; the probe checked `.dc-chip-temp`. The real defect was that a
  tooltip is hover-only and a phone cannot show one, so the chip now wears a
  visible `Typical` pill, the twin of the existing `Forecast` pill.

**TP-13's root cause was cancelled items, not notes.** The Items chip excludes
cancelled rows (`tripStats` filters them) while selection includes them, so a
trip could read "41 items" and "42 selected" at once, and then offer to delete
42. The chip now discloses what it leaves out.

**Reproductions that came back clean, and were dropped rather than "fixed":**
the `setItem`/`removeItem` keys visible in `Object.keys(localStorage)` are the
sync layer's own monkeypatch, not stored data (`localStorage.length` is
correct); the venue coordinate cache is properly qualified (`"colosseum rome"`,
not `"colosseum"`); assistant-added items keep `estCost` through an edit; and
missing ratings on localhost are the unconfigured Places key (503), not a
product defect - production returns them correctly.

## Testing

- Three layers, keep each test at the lowest one that can catch its bug:
  `npm run test:trip-planner` (node:test against trip-logic.js - all math,
  parsing, validation, history semantics), the function suites (from
  `netlify/functions` or root `npm test`), and `npm run test:trip-planner:e2e`
  (browser E2E under `e2e/`, below). Never move a pure-logic assertion into
  E2E just because E2E exists.
- **app.js is no longer browser-only to test.** `tests/app-harness.mjs` boots
  the REAL `js/app.js` and `js/trip-logic.js` in a small fake DOM under
  node:vm, for decisions that live only in app.js: which trip a dialog writes
  to, what a sync delivery or another tab does to the open trip, what a shared
  view may do. It drives the listeners a click reaches and observes storage,
  the innerHTML strings the app assigns and the toasts it appends, never
  layout. Timers run only on `runTimers()`, fetch is recorded and refused, and
  the device is offline, so a run is deterministic. Its `target()` answers
  `closest()` for the exact selector strings a handler asks for, so renaming a
  selector in app.js fails those tests loudly rather than passing them
  vacuously. Layout, focus and real CSS still belong to e2e.
- When touching an item field, walk the full pathway list: render (both
  views), edit modal round-trip, duplicate, undo, JSON/CSV/ICS export,
  share link, sync, filters, search, AI proposals, templates, repairDb.

## Browser E2E suite (e2e/, added 2026-08-13)

- **Framework: the repo's own zero-dependency CDP harness** (`tests/browser/`),
  NOT Playwright/Cypress. Deliberate: the repo rule is zero npm deps and no
  build step, the harness already runs in CI on every PR
  (the `browser-shard` jobs of `.github/workflows/ci.yml` -> `npm run test:browser`), and one
  browser-testing stack is enough to maintain. The runner gained repo-relative
  suite paths, `--only=<substring>` and `--headed`; the driver gained
  `evalAsync`, `waitForExpr`, key modifiers, `interceptNetwork` (CDP Fetch),
  `setOffline`, and service-worker target attachment. Suites live with the app
  (`e2e/core|trips-sync|share|views|ui|assistant|pwa.mjs` + `helpers.mjs`) and
  are registered in `tests/browser/run.mjs` SUITES. The assistant suite drives
  the Tier 1 paste flow, which reaches the same extract -> validate ->
  renderProposals -> refreshDistances path a live reply takes with no network
  and no key, and reads guided-vs-free-form mode off the intercepted POST body.
- **State seeding**: app state is closure-scoped, so `openApp()` seeds
  `trip-planner:v1` and reloads (never pokes internal state). Fixtures build
  deterministic dbs with dates relative to today (`iso(offset)`), ids
  `e2e-NNN` (call `freshIds()` per block). Every mutation assertion reads
  BOTH the DOM and `localStorage` back.
- **Network rules**: every external provider is refused per-page by default
  (`EXTERNAL_HOSTS` in cdp.mjs) so runs are deterministic and offline-safe;
  the app is expected to degrade cleanly. A test needing a canned success /
  failure / timeout passes its own `net` rules to `openApp`. Do not mock
  same-origin requests except through the offline path.
- **Share links** are built in-page with the app's own primitives
  (`TripLogic.slimTripForShare` + CompressionStream('deflate') +
  `TripLogic.bytesToBase64url`) - headless Chrome cannot grant clipboard, so
  never drive `shareTrip()` itself.
- **Waiting discipline**: suites wait on the real observable condition
  (`waitForExpr` over DOM or localStorage) rather than fixed sleeps. The only
  legitimate fixed waits are on NEGATIVE claims (a shortcut that must stay
  inert, a dropdown that must not open, a request that must not fire), where
  there is nothing to wait for; each carries a comment saying so. When a wait
  cannot key on the asserted thing itself (e.g. "the chip does NOT change"),
  key it on a sibling effect that proves the action landed (the filtered
  board), then read the claim.
- **Traps that produced convincing false failures while building this** (all
  are handled in helpers - keep them handled):
  - **`closePage` takes `(cdpPort, session)`; called with one argument it is
    a SILENT no-op** (both internal statements throw and are swallowed). The
    assistant suite did exactly that at every call site, leaking all of its
    tabs; the leaked pages' storage listeners then reacted to later blocks'
    seeds, which surfaced as two intermittent "distance chip is empty"
    failures in the 2b origin checks (diagnosed 2026-08-15: harness bug, not
    a product bug - three consecutive green runs after the fix). Close every
    page in a `finally`, with the port.
  - `Page.navigate` from the app to the same URL with a different fragment is
    a HASH CHANGE, not a reload: share-link entry and deep-link boots silently
    do not run. Use `gotoHard()` (bounces through about:blank).
  - A leaked tab poisons later blocks: same profile = same localStorage, and
    its `storage` listener reacts to (and its `ensureTrip` can even write
    over) the next block's seeds. Always close pages in `finally`.
  - Timeline rows inside a stay are collapsed by default and unreachable;
    `expandTimeline()` first. While a FILTER is on, groups force-open, and a
    stay whose child matches keeps a wrapper row - assert on which items are
    visible, not on bare row counts.
  - Chrome's `innerText` applies `text-transform`: "Check in" reads back as
    "CHECK IN". Match case-insensitively.
  - Double-submit is reproduced with two synchronous `form.requestSubmit()`
    calls - same handler a double-click reaches, but deterministic.
  - **`openApp`'s seed can be clobbered by the app it is seeding.** The seed
    must be written on the app's origin, so a page is already running while we
    clear and re-write under it, and `ensureTrip` then creates an empty default
    trip and saves it AFTER our `setItem`. A suite whose first assertion needs
    an ITEM fails; one that only counts rendered cards passes, which is what
    made it intermittent and very hard to read. `openApp` now verifies the item
    count the rebooted app actually holds and re-seeds up to three times.
  - **`waitReady` cannot tell a reloaded page from the one already open**:
    `__TP_BUILD` and `#board` are equally true of both. Anything that must be
    read AT BOOT (the geocode and venue caches are read into closure state
    exactly once) therefore cannot be warmed by write-then-reload and verified
    by reading localStorage back - the read-back passes on the stale page too.
    Pass it through `openApp`'s `stores` option instead, which lands before the
    app's first load; compute cache keys in Node with the app's own
    `placeCacheKey` so a fixture key can never drift from what the app writes.
  - Offline must be emulated on the page target AND the service-worker
    target(s); page-only lets the worker fetch from the network.
- **`e2e/places.mjs`** covers the ratings subsystem: fanout on a 50-venue trip,
  duplicate-freedom across renders/scrolls/view switches, a free view switch,
  travel legs never billed, a 429 that does not storm, partial responses, and
  trip switching. It mocks tp-places at the network layer, so a green run costs
  $0.00 and never touches the real endpoint. Counts are scoped per block (see
  the leaked-storage trap in the Places section).
- **What stays out of E2E**: activate-event cache eviction and update-toast
  messaging (tests/sw-activate.test.mjs, driving a real redeploy is flaky),
  cross-DEVICE sync (the whole trip db is one synced value, a structural
  limit, see "Sync model"; E2E covers the same-browser two-tab reconciliation
  and the stale-dialog guards, and the app-harness suites deliver another
  device's value to the real app.js in node), and anything computable
  (trip-logic tests own it).
- Failure artifacts: one screenshot per failing check in
  `.screenshots/e2e-trip-planner/` (gitignored), path printed in the result
  detail. Green runs write nothing.
- **Rate-fetch failure sequencing (fixed 2026-08-15, was defect 19)**: a
  failed exchange-rate fetch used to leave the stale "Fetching exchange
  rates..." note on screen because `ensureRates()` rendered from `.catch()`
  while `ratesFetching` was still true (the `.finally()` that cleared the
  flag ran after that render). The flag now clears via a `settle()` helper
  BEFORE every render in both the success and failure paths, so the failed
  fetch itself repaints the honest "Could not fetch..." note + Retry. A
  shaped-but-invalid response (no `base`/`rates`) now also flips
  `ratesFailed` and renders instead of silently doing nothing. `tp-views T:
  ... unprompted` is a plain assertion on this; if it fails again, the flag
  ordering regressed.
- The booking-import dialog's proposal cards carry the EMPTY `.ap-dist`
  scaffold span every card gets (`proposalDistHtml`); the paint pass only
  fills chips under `#assistMessages`. Assertions about "no chips in the
  dialog" must therefore check painted TEXT, not element existence.

## Exports carry text a stranger chose

A share link is a URL fragment anyone can send, and its titles, places, details
and notes reach the CSV and ICS exports unchanged.

- **CSV formula injection.** `csvCell` quoted and doubled quotes, which does
  not stop a cell whose text begins with `=`, `+`, `-` or `@` being evaluated
  by Excel, Sheets and LibreOffice. There are now two escapers: `csvCell` for
  machine-written columns (dates, numbers, enum labels) and `csvTextCell`,
  which prefixes an apostrophe, for the columns a person can put words in.
  The split matters: a refund is a real negative number and the
  "spreadsheet SUM equals the app total" property depends on the cost columns
  staying bare.
- **ICS bare carriage return.** `icsEscapeText` folded `\r\n` and `\n` but
  not a lone `\r`, which is a line break inside a VEVENT, so a title could
  inject a calendar property (ATTENDEE, URL) into the exported file. The regex
  is now `/\r\n?|\n/g`.

## CORRECTION: the tp-places / tp-assist quota CAS was NOT atomic

This file said, of the reservation: "Atomic. The reservation runs inside the
existing etag CAS ... 50 concurrent batches arriving with 10 calls left
authorise 10, not 600. Pinned by a barrier test." That was false in production
for the 25 days after the CAS landed, and the barrier test could not see it
because it stubs the store with conditional-write semantics the shipped client
did not have. `@netlify/blobs` was pinned `^8.1.0`, whose `setJSON` has no
conditional write at all. Against the real 8.2.0 client, 50 barrier writers
were ALL told "reserved" and 49 reservations were lost. See the root
`FINDINGS.md` entry and `netlify/functions/tests/blobs-version.test.mjs`; the
package is now `^10.7.13`, the first version whose `setJSON` puts the condition
on the wire, and the claim above is true as of that bump.

- **The apps-hub preview is generated, not art: do not hand-edit it.**
  `images/app-previews/trip-planner.webp` comes from
  `tests/app-previews/build-previews.mjs`, which loads the app, clicks "Load
  an example trip" in the Timeline empty state, hides the resulting toast, and
  clips a 16:9 window over `#board`. The clip snaps to whole itinerary rows:
  it starts at the top of the first row and ends at the first row boundary AT
  OR PAST the 16:9 height, never one short of it. Stopping short is the
  tempting bug, and it is what the first version did: a shorter clip forces a
  narrower one to keep 16:9, and since `#board` fills the column that narrower
  window crops the rows horizontally, cutting the type icons off one edge and
  the prices off the other. Going long instead pads with page background,
  which is uniform, so it costs nothing. Before 2026-09-07 this preview was a
  hand-captured whole-page screenshot including the site nav, at a scale where
  no row was readable.
## The offline promise, and the install that accepted half a shell (2026-09-05 F06)

`index.html` asked for `css/styles.css?v=67` while `sw.js` precached `?v=66`.
The query string is part of the Cache API key, so those are two different
entries: a first online visit followed by a cold offline reload asked for v=67,
found nothing, and rendered a white unstyled page with menus that should have
been hidden. Nine passing PWA browser checks did not see it, because none of
them asserted that the cached URL is the URL the document asks for.

Aligning the version is the smaller half. The durable defect was the install:
every URL was added with `cache.add(u).catch(() => {})`, so a shell missing its
stylesheet still RESOLVED - and `activate` then deleted the previous version's
caches, which were the last working shell on the device. The shell now installs
with `addAll`, which is atomic: one 404 rejects the install, the new worker
never activates, and the device keeps what it had. Everything else (the airport
table, Leaflet, the icons, the sync scripts) stays best-effort, because a
missing one of those degrades a feature rather than the page.

`firebase-auth.css` joined the shell for the same reason it was found: it is
linked unconditionally, so without it an offline load paints an unstyled auth
card over the app.

Network-first reads also carry a 6 s deadline. `fetch` on a hung-but-not-refused
connection does not reject - it waits for the browser's own multi-minute
timeout - so lie-fi held the page while a perfectly good precached copy sat on
disk.

`tests/sw-precache-completeness.test.mjs` pins all of it, and fails on the
exact v=66/v=68 pair that shipped.

## Reserving the board, not shrinking it (2026-09-05 F07)

At 390x844 under Fast-3G-ish throttling the planner measured 0.253
session-window CLS - Google's "good" threshold is 0.1 - and the mover was
`section.app-about`, pushed down as the timeline rendered above it. The content
region simply had no size until its content arrived.

`.tp-wrap { min-height: 100svh }` reserves it. One viewport and no more: a
rendered trip is always taller, so it costs nothing once loaded and cannot
leave a band of empty space. `svh` rather than `vh` because a phone's dynamic
toolbars make `vh` the LARGEST viewport, which would over-reserve. Measured
after: 0.000.

The twelve `.overlay` dialogs also gained the `hidden` ATTRIBUTE alongside the
`display: none` rule they already had. The rule only applies once the
stylesheet has parsed; the attribute applies from the UA stylesheet, which is
in force from the first byte of markup - so the dialogs never lay out in flow
(8,173px of them) before the CSS arrives. `.overlay.open` outranks the
attribute (0,2,0 against 0,1,0), so opening a dialog is still exactly "add the
class" and nothing has to remember to clear anything.

## Open-Meteo's two date limits (2026-10-11)

Both weather lookups had a date edge that failed silently, measured against the
live APIs on 2026-10-11:

- **The archive refuses a future `end_date`** ("out of allowed range from
  1940-01-01 to 2026-10-11"). The "Typical" window used to end on the trip
  month of trip-year-minus-one, which is still in the future for any trip a
  year or more out, so the chip never appeared for those days and the 60 s
  failure memo re-asked forever. `climateEndYear` (trip-logic.js) now clamps
  the end to the latest year whose month is complete; the cache key is place
  plus month, so any complete year answers the same question.
- **The forecast horizon counts from the UTC date** (UTC + 15). A device ahead
  of UTC counted one day further, and because one request covers a city's
  whole near-term run, that single day made the request 400 and every day of
  that city fell back to "Typical". `forecastEligible` takes the UTC date as an
  optional third argument and `loadWeatherForDays` passes it.

## The assistant, verified against live Gemini (2026-10-12)

Real requests, with the owner's go-ahead to spend credits:

- **Through production**, the hosted assistant answered a "one dinner near my
  hotel" turn twice (1280 and 390) with HTTP 200 in 5.6-7.1 s; the reply
  carried a `tripActions` block that `validateTripAction` accepts, and the UI
  rendered it as a proposal card (the right venue type, date and time). Places
  was stubbed out for the test (a separate paid API), and the UI fell back to
  "Verify on Google Maps" as designed.
- **Directly**, with the configured key never printed: the server's exact
  configuration (`gemini-3.1-flash-lite`, `thinkingLevel: 'low'`,
  `maxOutputTokens` 12000) and the "My API key" request shape on
  `gemini-3.5-flash` both returned 200 / STOP. OpenAI's "My API key" path was
  not exercised (no OpenAI key available).

What Gemini answers when something is wrong, measured the same day: an invalid
key is **400** `INVALID_ARGUMENT` with reason `API_KEY_INVALID`; a missing key
403 `PERMISSION_DENIED`; an unsupported parameter or a malformed body **400**
`INVALID_ARGUMENT` with no reason; an unknown model 404 `NOT_FOUND`. Both
paths used to treat every 400 as a bad key. The hosted path now reports a 400
as `auth` only with `API_KEY_INVALID` and as the new `request` class otherwise
(`upstreamReason`; the UI's advice for it is the same "retrying will not help"
as auth and model). The "My API key" path reads the body too
(`TripLogic.byokErrorMessage`), so a refused request no longer tells the
traveller their working key looks invalid.

## JSON export and import (2026-11-30)

- **Re-importing duplicated trips.** Import always pushed new trips, so the
  same file twice (or a full backup restored onto a device that still had its
  trips) gave two copies of everything. `tripContentKey` runs both the stored
  and the incoming trip through `buildImportedTrip` and compares them without
  the ids and `createdAt` stamps an import regenerates; an identical trip is
  skipped and counted ("Imported 1 trip (1 already here, skipped)"). A trip
  that differs at all is still added alongside, never over the stored one.
  Matching is one for one (a count per content key): a first version used a
  set that also held the file's own trips, so a backup with two identical
  trips (a duplicated trip renamed back) restored only one onto an empty
  device (found in the regression review, 2026-11-30).
- `json-file.js` is in the worker's ESSENTIAL list, not the optional one:
  every download goes through it, including the save-failure banner's backup,
  which must work offline when storage is failing.
  Attachments are local-only and never in a file, so they do not make a
  re-import look different.
- **A refused import write is undone.** Import pushed trips and then saved; a
  refused save left them in memory under the "NOT being saved" banner. All
  trips land in one save now, and a refused one takes them back out and
  puts the save banner back to its state before the import: an edit that
  had already failed to save is still only in memory, so its warning must
  stay (clearing it unconditionally was caught by the independent audit).
- "Import as my trip" on a share link uses the same duplicate rule: the same
  link imported twice opens the copy already here instead of adding another.
  That branch still saves (outside the undo history), so `repairDb`'s
  normalization is written exactly as master wrote it.
- Three copies of "download every trip" existed (the menu row, the
  save-failure banner, the render error card), each writing
  `trip-planner-backup.json`. All three call `exportAll()` now and get the
  standard name. Every download (JSON, CSV, ICS, GPX) goes through the shared
  `downloadText`, which attaches the anchor and revokes the URL a second
  later; CSV/ICS/GPX keep their `<trip>.<ext>` names.
- Export trip (JSON) was named `<trip slug>.json` with no app or date. The
  `app` field is additive: trip-logic's `agendaShapeOf` still reads the
  export as shape `export`, so pasting an export into the assistant works as
  before (pinned).
- Pinned by `tests/json-import-export.test.mjs` (app-harness now carries the
  helper, a FileReader and download capture) and
  `tests/browser/suites/json-transfer.mjs`.
