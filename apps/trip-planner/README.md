# Trip Planner

**A day-by-day itinerary builder: log flights, stays and activities, watch costs and night coverage add up, get warned about date collisions and uncovered nights, see the whole route on a map, and compare ways to get from A to B.**

## How it works

Everything lives in `localStorage` under the `trip-planner:*` keys and works without an account. Signing in on the site (Firebase Auth, shared header) additionally syncs `trip-planner:v1`, `trip-planner:timefmt`, `trip-planner:distunit` and `trip-planner:tempunit` across devices through the shared `sync-system/` (Firestore namespace `tripPlannerApp`); the geocode and venue-coordinate stores stay device-local on purpose. Those two hold automatic lookups AND the places, hotels and venues the traveller picked from a list: the automatic entries are a bounded cache, a pick is data that is never trimmed, expired or given up, outranks the item's stored place for position, and is never overwritten by a lookup or another tab; it stays on this device, so it does not reach another device, an export or a share (FINDINGS "Picked places are data"). Every other cache store is bounded, two abandoned ones and what the retired World Cup tools left (four caches and an API key) are removed at boot by exact name, and when the origin's shared quota is still full, saving the trip gives up disposable caches first, never a pick (FINDINGS "A full origin"), and so does which trip is open (`trip-planner:open-trip`; see Cloud sync below). A trip is a named list of items (`flight | stay | transport | local | activity | note`, where `local` is travel within a city), each with dates, optional times (including overnight arrivals like OMA to HND landing +1d), a status (`Booked / To book / No booking needed / Decide later / Cancelled`), a planning state for activities (Planned, Optional, Conditional or Alternative; see Planning state below), and an optional cost (which may be negative to record a refund or credit). An activity may also carry a `meal` category (`breakfast | brunch | lunch | dinner | drinks | cafe | snack | other`), which is what the form's **Food & Drink** type stores: the storage schema deliberately keeps six types and adds a FIELD rather than a seventh type, because every already-deployed copy of the app coerces an unknown type to `note` and sync treats the whole trip list as one value, so one stale tab would destroy both the category and the type - an unknown field rides through untouched. Every edit re-renders the summary chips, the night-coverage strip, the warnings panel and the totals instantly.

Most network calls are opt-in and key-free: place lookup via OpenStreetMap Nominatim (cities cached in `localStorage`, 1 request/second; each stay and activity is located by its name and city only when the traveller starts a lookup in Place locations, and the answer is stored on the item, see "Locating places"), city suggestions in the place fields via Open-Meteo's geocoding endpoint (a separate provider from Nominatim on purpose: Nominatim's usage policy forbids autocomplete against its public instance), typical weather from Open-Meteo, daily exchange rates from Frankfurter, the visa dataset from GitHub, and map tiles via OpenStreetMap. hotel suggestions on stay items and venue suggestions on activity items via Photon (OSM data again, but a separate provider from Nominatim for the same reason the city fields use Open-Meteo: Nominatim's usage policy forbids autocomplete, and Photon is built for it). The airport picker makes no network call at all: its table ships with the app under `data/`, and neither does booking import, which reads a confirmation entirely on the device. Leaflet itself is self-hosted under `vendor/leaflet/` (no CDN), loaded on demand the first time the Map view opens. The one keyed, billed call is Google venue ratings. On assistant suggestion cards they appear as a separate star-rating chip; on itinerary items with a Maps place (Timeline and Days views) they are on demand: nothing is fetched for a row until the traveller presses its own `☆ Check rating` (one place) or confirms the toolbar's `Load all Google ratings` (every place in the view, after a warning with the count). Stays with no saved position also wait for an explicit lookup; use Place locations for a free OpenStreetMap lookup. The score and review count are then merged into the item's own Google Maps link, so one element reads `Google Maps · ⭐ 4.7 (1,800)` and opens the resolved place. The same response now also carries the venue's opening hours (both hours fields sit in the same Place Details Enterprise SKU the rating already bills, so they cost nothing extra and add no request): activity rows in the Days view show a compact `Hours · 4:00 PM–11:00 PM` line for their own scheduled day, and every timed assistant venue suggestion is checked deterministically against those hours - a proposal whose start time falls at or after closing (or on a closed day) is visibly demoted as `Closed at ...`, one that falls BEFORE the doors open says so instead (`Opens at 6:00 PM`, because a 5:30 booking at a bar that opens at 6 needs a later hour rather than another venue), one that is technically open but leaves less than its venue type's minimum recommendation window before closing (45 min for breakfast, lunch and a meal with no kind named, 60 for brunch, dinner and museums, 45 for drinks and galleries, 30 for cafes and shops, 45 otherwise) is demoted in amber as `Closes at 11:00 PM · only 20 min remaining`, and BOTH states are excluded from the pick-one winner badges and cannot be accepted unchanged: the accept is refused with the verified hours quoted, and the offered way forward is the item form, prefilled, where the traveller changes the time and whatever they save is a manual item of their own. A venue with verified hours is never accepted as a timed assistant recommendation at a time outside those hours; only a deliberate manual edit can schedule against a listing, and the Days view then flags it in red. Hours that cannot be verified (no key, quota spent, offline, Google has none) simply paint nothing: unknown means UNVERIFIED, and unverified is never presented as open - the app never claims every venue is checked when Places data is unavailable. A travel LEG never gets a rating, on a card or a row: a rating answers "is this worth going to", which is a question about a venue you are choosing between, and nobody is choosing the ride home to a hotel they already booked. A leg that names a real destination gets a `Directions` action instead, opening Google Maps directions from where the leg actually starts in the mode its own distance implies (walking for a short local hop, transit for a longer one, and no mode at all for a flight or transport leg, whose mode the app does not know, so Google offers the ones that fit); on Timeline, which has no day chain to ask, the same link is destination-only and lets Maps ask for the starting point. That also spends nothing: a leg makes no Places call at all. Every place a traveller can walk into qualifies, not just the ones the assistant tagged: an item with no `mapsQuery` of its own derives one from its title and location, for stays and activities only (a flight, a between-cities leg, a local hop and a note are not places, so they derive nothing). It stays dormant until the owner configures a Places key (see below); with no key the assistant chips stay empty and invisible while the itinerary link simply reads `Google Maps` with no rating, at zero cost. Offline, the timeline works fully; the map, route lookup, weather and ratings degrade with clear messages. Data sources are credited on the page, with a note that none of them are official sources for entry requirements.

## Features

| Feature | What it does |
| ------- | ------------ |
| Timeline | Chronological board of all items with per-night rates, status pills (quick-change), duplicate/delete, an edit action, and a collapsible stay/day/item hierarchy; filters and search apply here and in Days view. Items with a Maps place show a single Google Maps link that carries the star rating and review count inline (`Google Maps · ⭐ 4.7 (1,800)`, upgrading its href to the resolved place) once ratings are configured AND that place has been looked up (its own `☆ Check rating`, the confirmed `Load all Google ratings`, or already held by the session), and a plain `Google Maps` link with `☆ Check rating` beside it otherwise; the same combined link and control appear in Days view and share one cache |
| Bulk actions | "Select items" in the toolbar puts the Timeline into selection mode: every row matching the current filters gets a checkbox, whether it sits at the top level or folded inside a stay, and a bar above the board reads "{n} selected" alongside Select all, a status control and Delete selected. A status change or a delete across the whole selection is one undo step. Parent and child are independent picks, so ticking a stay never reaches inside it and ticking every item inside one never ticks the stay; Select all expands any collapsed group holding a selection so a pick is never invisible; and a stay drawn only because something inside it matches still gets no checkbox of its own. With nothing selected both actions are disabled, and leaving selection mode, switching view or touching any filter clears the selection; a second picker CONVERTS the selected items' costs into another currency at the day's rates behind a confirm that names the count, the target and anything it cannot convert (which keeps its own currency and amount untouched), one undo step |
| Undo / redo | Every data change (add, edit, delete, duplicate, shift, status, import, trip ops) is undoable 50 steps deep: toolbar buttons or Ctrl+Z / Ctrl+Y; history resets when a remote sync merge lands |
| Multiple trips | Create, rename, duplicate and delete trips; per-trip currency (whatever the rates provider currently quotes, read from the live rate payload so the picker and the conversion can never disagree, falling back to a checked-in list until rates load; the 8 common ones are grouped first, and any code a trip already uses that the provider no longer prices is kept in its own "Saved with this trip (no live rate)" group so opening a picker never rewrites saved data) switchable from the totals footer picker, with the symbol shown in the Cost column header and as a prefix inside the Cost input |
| Trip essentials | 🆘 Trip essentials in the trip menu keeps the "if something goes wrong" details a buried note item cannot: emergency contact name and phone, insurance provider and policy phone, and free-text medical notes, all optional and all per trip. Blank on every field reads "Nothing saved yet" rather than an empty form, and the menu entry never carries a badge. It rides along in Export trip (JSON) and Export all trips (JSON) and is restored on re-import, and is deliberately kept OUT of CSV, calendar (.ics) and share links: these are the details you least want to hand to someone else along with an itinerary. Deleting a trip takes its essentials with it |
| Search across trips | A 🔎 next to the trip picker searches item titles, places, details and confirmation codes across EVERY saved trip at once, not just the open one, answering "which trip did I put that booking code in". Up to 20 matches list title, date and which trip they belong to, sorted by trip then date, with a "+N more" line past that; picking one switches trips, switches to Timeline, and flashes the row using the same jump-to-row highlight the warnings panel uses. It is hidden entirely on a read-only shared trip, where there is only one trip to search and it is not yours |
| Validation | Blocks bad input (missing title, check-out before check-in, arrival before departure, calendar-impossible or out-of-range dates); negative costs are accepted deliberately as refunds; timezone-aware: a flight may land the same day at an "earlier" local time. A single far-future date can no longer hang the app: day walks stop at a cap and the offending item is named as an error. A double-click on Save (or two rapid Enter presses) adds ONE item, not two: the second submit lands after the first has already saved and closed the dialog, so it is ignored rather than read as a second, independently valid item. An activity, meal or note keeps an imported end time its form has no field for; an edit that moves the start moves that end with it, keeping the length (a 30-minute slot moved to 19:00 ends at 19:30), and with no start time to measure from, an end that would now come before the start is dropped |
| Warnings | Date collisions (two stays covering the same night), uncovered nights up to the trip's end (a trip with no stay AT ALL reports its own nights, which is the one trip where every night is uncovered and the panel used to say nothing beside a chip counting "0 of 4 nights booked"), past items still "To book"; click-through from the warnings panel to the row. Also flags an impossible connection (a flight/transport/local leg that departs at or before the previous leg arrives) and a tight one (a positive gap under 45 minutes, stated in minutes); two legs with the same title, dates and times are named a likely duplicate instead (an entry added twice, typically the same booking read twice), not an impossible connection; legs more than 24 hours apart, a leg with no time, an overnight leg carrying a landing DATE but no landing TIME, or a hotel night landing between two legs are never treated as a connection. That overnight case is deliberate: the two arrival fields are independently optional, and composing the later date with the departure clock would invent an arrival the traveller never entered, so an unknown landing time stays unknown rather than being guessed at and then judged. What is compared is the two consecutive LEGS, not two adjacent rows: anything else logged in between - a note on the departure day, a coffee at the airport, the dinner booked for that evening - leaves the connection exactly as tight as it was, where it used to silence the warning altogether. And it nudges when two non-cancelled items share the exact same date and clock time, worded as a double-check rather than a certainty. Every such warning names both items so the jump-to-row link still works. It also looks BEYOND the open trip: if another saved trip covers any of the same calendar days, a line names it and its dates ("Overlaps with another trip: "Lisbon long weekend" (Jun 8 - Jun 15, 2027)"), computed from whichever trip you are looking at so opening either side names the other. The other trip's name is a link that switches to it and leaves your filters alone; trips are compared on their spans and share at least one calendar DAY to raise this, so a trip ending the 10th and one starting the 11th are adjacent and raise nothing, while ending and starting on the SAME day is a real conflict (you cannot fly home and check in somewhere else on the same date without noticing). A trip with no dated items can neither raise this nor be named by it. A warning's "show" moves keyboard focus to the row it flashes |
| Booking deadlines | Any item takes an optional "Book by" date under Status, for the bookings that have to happen before the trip date itself (prices spike, seats sell out). While the item is still "To book" the warnings panel counts it down inside a 7-day window as "book by {date}, 3 days left" (or "today" on the day itself), and calls it out as "booking deadline passed ({date})" once it is behind; both click through to the row like every other warning. Marking the item Booked, Decide later or Cancelled silences it regardless of the stored date, a Book-by date falling after the item's own date is refused inline, and an item carrying no deadline adds no warning and no UI anywhere |
| Night coverage strip | One cell per night, colored booked / decide later / to book / in transit / no stay (a trip with no stay yet draws every night as "no stay" rather than hiding the strip: those are the nights the uncovered-night warning's "show" rings, so a hidden strip made its own action do nothing); hover for details, click to jump. Every jumpable cell is a real control rather than a painted div: it takes keyboard focus with a visible ring, carries a screen-reader label matching its tooltip, and jumps on Enter or Space exactly as it does on a click, with focus following to the rebuilt cell. A cell with nothing to jump to stays unfocusable, so tabbing never stops on a dead square |
| Fill an uncovered night | A "No stay covers ..." warning is the one line in the panel that names nights rather than an item, so it now acts on them: "show" rings exactly those cells in the night-coverage strip for a couple of seconds, and "Add stay" opens the Add-item form already set to Stay with check-in on the first uncovered night and check-out the morning after the last one, read from the same coverage data the warning and the strip are drawn from, and carrying the CITY those nights are spent in (the stay being checked out of, or wherever a leg landed) so the only field left is which hotel. Saving it covers the gap and the whole line (control included) disappears; a trip with several holes offers one per line, each filling its own range. Cancelling creates nothing. Absent in a read-only shared view, where nothing can be added |
| Overnight legs | Flights and transport carry arrival date + time; overnight legs show a +1d badge and count as covered (booked) nights. The Days view also lists the landing on the landing day's card, first, as a "Lands" ("Arrives" for a train or a local leg) row with its time and the +Nd badge; that row repeats the booking like a check-out row does, so it is no route stop, carries no cost, no delete and no reorder grip, and a cancelled leg has none |
| Shift dates | Move one item, everything after it, or the whole trip by N days in one action |
| Duplicate a day | Each Days-view card copies every item that starts that day to a target date you pick, in one undoable step. Clones keep a "(copy)" title and a fresh id; start and end dates shift by the same delta, so a three-night stay stays three nights, and a blank or invalid end date is carried across unchanged. The source day is left untouched and anything already on the target date is kept, never overwritten; the action lives in the day header's `⋯` menu ("Copy to another date") and is disabled on a day with nothing starting on it |
| Place picker | The Place field on any item, and both fields in the route dialog, autocomplete against Open-Meteo's geocoding endpoint (keyless, built for typeahead; Nominatim forbids it and stays a one-shot lookup). Rows carry a second line that disambiguates namesakes - "Paris, Île-de-France, France" against "Paris, Texas, United States" - which is the whole reason the old `<datalist>` was not enough. Places already used in the open trip are offered first, tagged "in this trip". Ranking is population-dominant on purpose: "tok" means Tokyo, not the village of Tok, Alaska, though the village is still listed second. Only what the traveller typed is stored (the bare city name, which is also the day-card chip and the weather key), but PICKING a row seeds the geocode cache with that row's country and coordinates, so the map, weather and visa lookups skip Nominatim for it and the visa dialog may name the country outright - a human choosing "Nara, Japan" from a list that also offered Nara, Mali is exactly the certainty the confidence gate exists to look for. Typing without picking behaves as it always did |
| Airport picker | Flight items get From/To airport fields above the title, searching 3,271 IATA airports by city, airport name, code or alias. The table ships with the app (OurAirports, public domain, ~260 KB) rather than coming from an API: every airport API needs a secret key, which a static client-side app cannot hold, and a bundled file also works offline and is precached by the service worker. Aliases matter - Narita's municipality is "Narita", so without them a search for "tokyo" would never find NRT, and "new york" would never find EWR. Weak matches are word-anchored: a query under five characters must begin a word somewhere in the city, name or aliases, so "rome" no longer drags in Split (Saint Je-rome), Dover (Aird-rome) and Gustavia (Aé-rod-rome) while "orly" still reaches ORY through the airport name. Five characters and up an interior hit is usually deliberate and still counts ("eathrow"). Picking both writes the title as `City (CODE) to City (CODE)`, the same shape the day cards already parse for a travel day's departure city, so nothing new is stored on the item and a hand-written title is never overwritten. Editing an existing flight re-fills both fields from its title (To is the LAST airport, so "BOI to ATL to DTW to HND" lands at Tokyo), and re-picking an airport rewrites only a title in exactly the shape the pickers write; a multi-leg or hand-written title is left as it is. A NEW flight opens with From already set to wherever the itinerary has last flown to (right for the next leg of a multi-city trip and right for the flight home, which both leave from where the traveller now is); only that field, so nothing writes a title until the destination is picked |
| Hotel picker | Stay items search real lodging by name as you type: the Title field is already relabelled "Hotel / stay name" for a stay, and it becomes a combobox there and ONLY there (the other five types keep it a plain free-text title, checked per search because the type switches under an open form). Unlike the airport table this cannot be bundled - OpenStreetMap carries over a million lodging POIs against 3,271 airports in 260 KB - so it is a live lookup against Photon, which is the same OSM data, keyless, CORS-open and built for typeahead (Nominatim forbids autocomplete, Open-Meteo resolves settlements and never POIs). Rows show the town and a HOTEL / HOSTEL / GUEST HOUSE / MOTEL / APARTMENT pill. The city already in the Place field outranks Photon's own order, which is what makes "novotel" with "Bangkok" in the form answer Bangkok rather than Christchurch; a bare chain name with no city is the weak spot, and typing the city too fixes it. Photon's `location_bias_scale`, `zoom` and `bbox` were all tried and rejected - the first two made the bias worse and a bbox hard-filters, returning an EMPTY list for a hotel that is simply not in OSM. Only the bare name is stored, but picking a row seeds the geocode cache with THE HOTEL's coordinates instead of the city centroid every stay used to share, which is the real gain: map pins, leg distances and route legs all sharpen. An empty Place field is filled in from the pick; a filled one is left alone. One Google Places call fires on the pick (never per keystroke) to show the same star-rating chip the assistant cards use, and it stays invisible with no key configured |
| Venue picker | Activity items get the same treatment stays get, for the rest of the map: typing three characters into an activity's Title searches real venues by name and a pick fills the title, the Place field (when empty) and the venue's exact coordinates. Rows carry a category pill - Museum, Restaurant, Cafe, Park, Attraction, Castle, Beach, Lake, Station and eighty more - drawn from a curated allowlist of OSM classes, and two rows a traveller could not tell apart (same name, same town, same pill) are one row, so `Eiffel` offers the tower, a cafe and a station rather than six bus stops named Eiffel. Ranking is checked against the live service rather than against fixtures alone, which is how two things that a fixture could not show were found: a landmark and the shop named after it are different rows (the class is part of what makes two results the same result), and a mapped area outranks a point of the same name, so `Sagrada Familia` answers the basilica rather than the ice cream shop across the street. Same provider, debounce and failure posture as the hotel picker (Photon, 320ms, three characters, silent empty list when it is down), and ONE combobox on the field: which list it offers is decided per search, because the type switches under an open form. It is a NAME search and is not sold as anything else: `teamLab` with Tokyo in the Place field answers teamLab Planets, and `museum` answers places literally named Museum, because nothing in the response ranks by category. Lodging is deliberately absent (that is the stay picker's field), and so are cities, streets and buildings. The pick costs nothing: unlike a hotel pick it fires no Google ratings call at all, and the coordinates it stores are what stop a hand-added activity sitting on its city's centroid until some later lookup finds it |
| Food &amp; Drink | Restaurants, bars and cafes are their own top-level type in the item form rather than an `activity` whose CATEGORY the traveller had to type into the title as `Dinner: `. Choosing it reveals one compact Category select (Breakfast, Brunch, Lunch, Dinner, Drinks, Cafe, Snack, Other) and nothing else; every other type sees no trace of the control. The Title field is then the venue's NAME and only that (`Saba`, `Hot Tin`), which is what the place autocomplete searches - previously each keystroke of the `Dinner: ` prefix re-queried Photon with a string no venue is named, so classifying an item meant fighting the place search. Itinerary cards show the icon and the venue name and never repeat the category in words (`🍽️ Saba`, not `🍽️ Dinner: Saba`); the icon carries the category as its accessible name, so a screen reader still hears "Dinner" where a sighted reader sees the glyph, and the amber meal accent is unchanged. The `.ics` export is the one surface that keeps the words (`SUMMARY:Dinner: Saba`) because a calendar entry has no icon to carry them, and CSV gains a `category` column appended after the existing ones. Storage stays `type: activity` plus a `meal` field on purpose (see the data-model note above); a legacy `Dinner: Saba` is migrated to `meal: dinner` + `title: Saba` on load, on import and on share-link import, by the same deterministic split - only the four literal assistant-contract prefixes with a colon, so `Sunset dinner cruise` and `Dinnerware shopping` are never touched. Editing an old item therefore opens on Food &amp; Drink with its category chosen and only the venue in the title, and the assistant's wire contract is unchanged: the model still writes `Dinner: Narisawa`, and the accept path converts at the boundary |
| The form already knows | A blank Add-item form used to open on the same six empty fields whatever the trip contained, so adding the fifth thing to a Kyoto day meant retyping "Kyoto" and picking the date out of a calendar for the fifth time. It now derives what it can from items already entered: the TYPE (Flight on an empty plan, since the first thing anyone logs is how they get there; Activity once the trip holds anything, which is measured rather than assumed: activities are the largest group across the 13 example trips - 41% against 33% for food &amp; drink once that split off into its own type - and all 13 open with a flight), the DATE (the day card's own day when the + came from one, else today while the trip is running, else its first day - and nothing at all on a plan with no dated item, because today is a guess about intent rather than a reading of the itinerary), and the CITY (the stay covering that night, else where a leg LANDS that day, else the last located item at or before it). So logging a flight and then adding a hotel already says the city you are flying into, and a day card's + opens on that day in that day's city. Choosing Stay fills check-in and check-out from the first uncovered night (and on a trip with no stays yet, from the night you LAND rather than the night you left, since an overnight flight is that night's bed - two stacked red-eyes skip two nights, not one), and a blank flight form fills the From airport with wherever the itinerary has already flown to - only that one, so no title is composed on the traveller's behalf until they pick the destination themselves. Every value is a PREFILL, on screen and editable before anything saves, and the form tracks WHO filled each field: a value the app wrote stays revisable (choosing Stay improves on the app's own opening date; moving the date re-derives the city, and clears it on a day that cannot justify one), while a field the traveller has typed in - or filled by picking a row from a dropdown - is never written to again. An edit derives nothing at all (the item's own values are the answer), and a flight or a between-cities transport is never given a city, because those two keep their route in the title. Transport and Local travel also show two optional selects, "Leaves from stay" and "Arrives at stay": the trip's live stays, those booked around the leg's date first, after a "Not a hotel / read from the title" default. A pick stores the stay's id (`fromStay` / `toStay`), which survives load, sync, JSON export and import, share links and a trusted agenda restore, each of which moves it onto the stay's new id; an AI agenda cannot set it, the assistant is not sent it, and an id whose stay was deleted is ignored |
| Add the missing leg | The "No flight or transport is logged between Paris and Brussels" warning already knew both endpoints and the day, and used to make the traveller restate all three into a blank form. It now carries an "Add transport" beside the jump link, opening the form as a Transport titled `Paris to Brussels` - the same "A to B" shape the app writes and parses everywhere else - dated the day the previous stay ends. Saving it clears the warning that offered it. Absent in a read-only shared view, where nothing can be added |
| Clear filters | A `✕ Clear filters` control sits in the toolbar whenever any filter or search term is active, and resets the search box, the type, status and traveler filters together. It is hidden when nothing is filtered. Previously the only way out of a filter combination was the link inside the "nothing matches" empty state, which never appeared while a filter still matched something. The search box applies after a 150 ms pause in typing (Enter and an emptied box at once), so a long trip does not redraw on every key; the filters apply immediately |
| Read-only shared view | Opening a `share=` link renders someone else's itinerary and locks every action that would write to YOUR data. Only export trip (JSON / CSV / .ics), export route (GPX), copy trip as text, share, and the 12/24-hour and Miles/Kilometers toggles stay live in the trip menu; the other ten entries are visibly disabled rather than clickable-but-inert. "Export all trips (JSON)" is specifically among them, because in a shared view it would write a full-backup file containing only the stranger's trip, which would look like total data loss on restore. The trip picker, the status pickers and the currency picker are disabled too, the cross-trip search is hidden entirely, and the `n` keyboard shortcut no longer opens the Add-item dialog. The assistant cannot be opened there from anywhere (toolbar, day card or the phone More menu), because nothing it proposed could be saved and every message would spend the site's shared quota on a trip the visitor cannot edit; the More menu also drops Shift trip and Select items, and the visa checker reads the shared trip without its add-a-country field or its remove and reminder buttons. All of it works again after "Import as my trip" |
| Read a booking PDF | `📄 Read a booking PDF` in the trip menu takes a flight or hotel confirmation - a PDF, or pasted text - and offers the items it found as ordinary proposal cards. Deterministic, not AI: airport codes resolve against the bundled table, and dates, times, booking reference and price are read by pattern. **The file is never uploaded and never stored**; it is read into memory, turned into text, and dropped, so nothing lands in the documents pocket. Every reading shows the LINE it came from and a confidence, because a wrong read has to be visible rather than merely plausible in a form field. Accepting one goes through the same validation, undo and save path as an assistant suggestion. Its one extra privilege is transcription provenance: a confirmation code and a `booked` status survive from a document (they were copied, not invented) where they are stripped from a model, and a transcribed price counts as real cost rather than an estimate, so its card prints it as booked (no `~`). A card for something already on the plan at that time says so, and its button reads **Add anyway** instead of Add to trip; a duplicate that appears after the card was drawn relabels the button on the first press and adds only on the second. Dates are the delicate part: `08/12/2027` is read month-first by default, but a decisive date elsewhere on the page overrides that, and failing one, the reading that produces a possible trip wins - a confirmation whose dates imply a 31-day flight is being read the wrong way round. European document formats are read too: comma-decimal money ("EUR 148,00", "1.234,56 EUR") parses as the price it is rather than a hundredfold of it, a dotted date ("12.08.2027") or a price line is never mistaken for a clock time (a mistake that used to fabricate an overnight leg), and a "+1 800..." customer-service phone number no longer reads as a next-day arrival marker. Booking references require the letter inside the code itself (so a date next to the label is never a PNR), with one exception for the numbers hotels and rail print: the FIRST token directly after a confirmation, booking or reservation label (on its line, or alone on the next) may be 6 to 20 letters, digits and hyphens, all digits or lower case included, as long as it carries a digit and is not shaped like a date or a phone number. A stay's title drops a leading `Hotel:`, `Property:` or `Accommodation:` label, and its place comes from a City or Location line before an Address line. Uppercase day/month abbreviations that double as real airport codes (SAT, SUN, AUG) are ignored for bare-code route sniffing - the parenthesised "(SAT)" form still matches, so a genuine San Antonio flight keeps its route. Whichever settled it is stated on screen (and the day-order note only appears when an all-numeric date is actually on the page). A connection printed as repeated Depart/Arrive blocks (the airline "My Trips" layout) reads EVERY leg as its own flight - route, date, both times, flight number and seat per leg - instead of collapsing six flights into one; leg dates printed without a year ("Tue, Dec 8") resolve against the document's own full dates, exactly when one names the same day, otherwise by the only year that fits the document's dated span, and a date neither rule settles is left blank with a warning rather than guessed. An arrival date printed on the page always beats the wrapped-clock overnight inference, so an eastbound date-line crossing that lands earlier than it took off stays same-day. PDF text comes from pdf.js, vendored under `vendor/pdfjs/` like Leaflet and loaded only when a PDF is actually chosen (1.7 MB, deliberately NOT precached: the runtime cache picks it up after first use). It parses in-process rather than in a worker - a confirmation is one or two pages and takes about 10 ms, and skipping the worker removes a class of environment-dependent failure. A forty-line built-in reader remains as an offline fallback. A PDF that opens fine but contains no actual text (a scan, or a printer-driver "print to PDF" that draws every letter as shapes) is diagnosed as a picture of text: the dialog explains that no app can copy text out of such a file and points to the source email or booking page instead, rather than sending anyone off to try select-and-copy in a viewer where it cannot work |
| Route map | Numbered stops in visit order connected by a dashed route line (Leaflet + OSM, dark-mode tiles). Only route stops place a pin (stays, activities and travel legs, `isRouteStop`): a note and a cancelled item never do, so a note whose Place is spelled differently from the stay beside it ("Railay" beside "Railay Beach") no longer adds a stop of its own |
| How to get there | Between consecutive stays in different places: distance (in your chosen unit), compass heading, international-border flag, per-mode duration estimates, and pre-filled links to Google transit/driving, Google Flights and Rome2Rio. Opened from a leg it answers that leg straight away; opened from the toolbar it no longer opens two empty fields on a trip that already knows which two cities have nothing between them - it fills them from the trip (the first city change with no leg logged, else the first city change at all) and leaves the lookup UN-run with focus on the Check button, because a dialog merely opening is not a reason to spend a geocode |
| Import / export | Export trip (JSON) writes `trip-planner-<trip name>-YYYY-MM-DD_HH-mm-ss.json` and Export all trips (JSON) `trip-planner-full-backup-...json` (local time; root README, "JSON import and export"; the save-failure banner and the render error card download the same full backup), each marked `app: 'trip-planner'`. Both list their keys in the canonical order ("Canonical JSON order" below), so two exports of an unchanged trip are byte-identical apart from the timestamp in the file name, and an edit shows up as exactly the lines it changed. Import JSON accepts keys in any order, ADDS the file's trips and never replaces one: a trip identical to one already here (the same file imported twice, a backup restored onto a device that has some of its trips) is skipped and counted, a trip that differs is added alongside (named "<name> (imported copy)" when a trip with its id is still here, such as a sync conflict's saved copy), an empty, malformed or other-app file is refused by name, and a refused write takes every imported trip back out. "Import as my trip" on a share link skips a trip already here the same way. CSV export (includes per-item currency + converted columns, plus confirmation, travelers, bookBy and paymentMethod columns appended in that order so older spreadsheets keep their column order, the payment column carrying the picker's own wording rather than the stored token); import accepts trip files or full backups and re-normalizes traveler names against the trip roster. Attached documents are never included in exports |
| Calendar export | Export trip (.ics) in the trip menu: stays as all-day ranges, and ANY item carrying a clock time as a floating local-time event (overnight arrivals land on the right day) - a 7:30 PM dinner is a 7:30 PM entry rather than the all-day banner it used to be, and an untimed item is still all-day, which is the honest rendering of "some time that day". Every event carries the DTSTAMP the spec requires and lines fold at 75 octets without splitting a character; cancelled items excluded; imports into Google/Apple Calendar. A confirmation code rides along as a `Ref:` line in the event description, since the calendar entry is what a traveler opens at the gate, and a Book-by date and a payment method join it as `Book by:` (spelled out, not ISO) and `Payment:` lines whenever they are set. A Book-by date on an item that is STILL to book also gets a calendar entry of its own, so the deadline reminds you away from this app instead of only inside it: an all-day event on the deadline date titled `Book by: {item}`, carrying a `VALARM` that fires as that day begins. It is an all-day event rather than an alarm hung off the item, because `bookBy` is a date and RFC 5545 defines no date-valued `TRIGGER` at all (only a DURATION or a UTC date-time), and a relative trigger would have inherited the item's own clock, pinging a 23:55 flight's deadline at 23:55. Marking the item Booked, Decide later or Cancelled removes the entry, which is the same predicate the warnings panel counts down. Every event it writes also obeys RFC 5545 3.8.2.2 (`DTEND` never earlier than `DTSTART`): a flight landing the same day at an earlier local clock (a date-line crossing, which `validateItem` deliberately accepts) is written as a zero-length point event, the same rendering an item with no end time gets (an end time with no end date ends on the start date, as everywhere else in the app), because the app holds no timezone data and strict clients silently DROP an event whose end precedes its start |
| Calendar import | The Read a booking PDF dialog also reads .ics calendar files (file or paste, indented/quoted pastes included): each event becomes an approve-before-adding proposal card; recurring events import their first occurrence and say so |
| Route export (GPX) | Export route (GPX) in the trip menu writes one waypoint per located stop in visit order (route stops only, the same list as the Route map), for offline map apps; greyed out with an explanatory tooltip until the trip holds at least two items with a Place. It RESOLVES the coordinates it needs when clicked (through the shared, rate-limited geocoder, with a progress toast, and free for anything already cached), so which views you have opened no longer decides whether an export works - it used to spend only the cache the Map view happened to have filled, and said so in its own tooltip |
| Copy a day | "Copy day as text" in each Days-view card's `⋯` menu copies that day as message-ready text: emoji date header, timed rows with type icons, a row with only a time of day labelled with it ("Afternoon: "), untimed rows bulleted, the night's stay last; the menu item flashes a checkmark (the menu stays open for exactly this action so the flash is seen) and covered-but-empty nights copy their "Staying at" line |
| Copy the trip | "📋 Copy trip as text" in the trip menu is that same copy grown to the whole itinerary, for sending a ten-day trip to someone who will not open a web app: a 🧳 trip title and its date range, then every day in order, each one the exact text its own day card copies (it composes `dayShareText`, it does not re-read the itinerary, so the two can never describe a day differently). It follows the 12/24-hour preference the screen is using, and a day with nothing on it is dropped rather than printed as a bare header, since ten empty date lines is what makes a pasted itinerary unreadable; a day whose only content is the bed still prints, because "where am I sleeping" is half the point. A plan with no dated item at all reads "Nothing scheduled yet." rather than trailing off after the title. Trip essentials cannot reach it for the same structural reason they cannot reach a day's copy (the text is composed from ITEMS). It copies with the clipboard-then-`prompt` fallback the share link uses, and stays live on a read-only shared trip like the other exports, since it writes nothing |
| Spend over time | A weekly-bars block beside Cost by type shows WHEN the booked money goes, on trips spanning two-plus calendar weeks |
| Pace note | Four or more stays averaging under two nights each adds an informational "Fast pace" line to the issues panel, counted as a note, never a warning |
| Mark booked from a warning | Booking-deadline warnings that name a single to-book item carry a one-click "Mark booked" beside the jump link |
| Update prompt | A tab left open across a redeploy gets a "A new version of Trip Planner is ready." toast with Refresh and Dismiss, instead of silently running stale code |
| Installable PWA | manifest.webmanifest + sw.js (network-first: online loads always get the newest code; caches are an offline fallback only); timeline works offline after one visit, external APIs are never intercepted |
| Where a day IS | One resolver answers "which city is this day" for the day-card chip, its weather, the day route chain, the assistant's day list and its context, so a day can never be two cities on two surfaces. In order: the stay covering that night, else where the day's first leg LEAVES from, else where a leg LANDS that day, else the first located item. A city read off a travel title has to be trustworthy before it is shown - either the geocoder already knows it, or the title carries a parenthesised place code, which is proof enough offline and is why the answer no longer depends on how warm the cache is. Without that gate a brand new trip labelled the day you fly OUT of New York "Paris" (and drew Paris's weather on it), while the day you actually land had no city at all |
| Days view | Third view tab: one card per trip day with check-ins, check-outs, timed events (an untimed check-out is listed just before the first timed leg before 11:00 that leaves that hotel or the city; a check-in is listed where the day's route reaches the hotel: at the stay's optional planned arrival time, else right after a timed leg that arrives at it, else, for tonight's bed on a day with no flight, at the end of the day, with no time printed; a stay's optional planned departure lists its check-out at that time; a row with no time sits under "No time set" unless it has an optional time of day, Morning, Afternoon or Evening, shown as a tag (never as a clock) and listed after that part of the day's timed rows; the Timeline prints the same time of day and a stay's `arrive 5:30 PM · leave 10:30 AM`), a "Nothing planned, staying at {hotel}" line on days covered only by a stay, and honest "No plans yet" days with no bed; today highlighted; print-friendly (printing in Days view outputs just the cards). Every row is the same shape at every width - a small type tile, then the title with its city riding inline right after it ("Lunch: Konoba Hvaranin 📍 Split") and edit/delete at the row's end, then ONE compact fact line under the title (price, `~distance`, the combined `Google Maps · ⭐ 4.6 (1,517)` link, the hours) reading as quiet metadata text rather than a row of buttons, with `🧭 Directions` the one fact-line element that keeps a button shape, because it is the one action there. Edit and delete are revealed on row hover/focus on hover-capable devices and stay visible (dimmed) on touch, and each day header keeps only the assistant and add actions visible, folding copy-as-text / copy-to-another-date / delete-day into one `⋯` menu. On the rail, a booking's status dot is a filled disc while an activity's (sights, meals, drinks - plans, not bookings) is a ring in the same status colour, so a day of to-book lunches does not read as one amber wall next to the flights that actually need chasing. Cancelled rows carry a `Cancelled` badge and dim the two controls that are no longer actionable, keeping edit and delete at full strength. Activity rows also carry a compact opening-hours line for the card's own day (`Hours · 11:00 AM–2:00 PM, 5:00–10:00 PM`, via the 12/24-hour preference) once the same Places lookup that fetches the rating resolves the venue: amber `Closes at 11:00 PM` when the row's start time lands within an hour of closing, red `Closed at {time} · Hours: ...` when it falls outside the verified hours entirely, judged against the itinerary's scheduled date rather than today's real-world clock. Travel legs, notes, stays and cancelled rows get no hours line, and a venue whose hours could not be verified shows nothing rather than a guess. Each card's header also answers "what does this day cost": the confirmed (booked) spend starting on that day, converted to the trip currency, with a stay counted on its check-in day. It follows Cost by type's honesty rule rather than quietly under-reporting - an amount the day's rates cannot convert is counted out loud ("+ 1 not converted", in amber) - and a day with no booked money shows no subtotal at all |
| Order a day by hand | Rows that TIE (same date and the same clock time, "no time set" included, and the same time of day for rows with no clock) get a drag handle next to edit and delete, and dragging one above or below another stores that order. Only a tie is offered one: a row with a time of its own, a row that is the only one at its time, and both ends of a stay (drawn where the route reaches the hotel, or at a planned time, never at a typed row time) carry no handle at all, and a drag that wanders onto another day or onto a differently-timed row moves nothing. The handle is a real button: Arrow Up / Arrow Down move the row a step at a time and focus follows it, so the feature is not mouse-only, and it is built on pointer events so the same drag works with a finger. One drag is one undo step for the whole day, the order rides through JSON export/import and share links, and it is what the Timeline reads too. A trip nobody has reordered stores nothing and renders exactly as it did before; handles are also withheld while a filter is on, since half a group cannot be put in an order you can see |
| Budget | Optional per-trip budget in the trip dialog, entered as a pair of boxes ("from" and "to") that hold one value: leave BOTH blank for no budget at all, which is a first-class answer and says so in the dialog (no chip, no bar, no budget wording anywhere), fill "to" on its own for a plain ceiling, or fill both for a range like $3,000.00-$5,000.00. A lower figure above the upper one, a lower figure with no upper one, and a negative at either end are all refused inline with the same invalid-field pattern the rest of the dialog uses. The ceiling is what is STORED as the budget, so the verdict, the bar and every old single-number budget are unchanged and nothing migrates; the range only adds the lower end to what the chip prints. Summary chip shows confirmed-vs-budget and turns amber when exceeded. It never reads green over a total that silently excluded unconvertible money, and it reports a net refund honestly rather than painting green over a negative. The three summary chips that state a part-of-whole ratio in text (Progress, Nights booked, Budget) each carry a thin proportional bar under the value, reusing the same bar the Cost-by-type rows use, so the ratio reads at a glance instead of needing two figures and a division. The bar never introduces a number the chip's own text does not already state, never renders past 100% when spend exceeds budget, and renders at zero rather than negative on a refund; the chips carrying no ratio are untouched |
| Cost per traveler | Name two or more travelers (comma-separated, up to 6) in the trip dialog and each item's Booking section gains a "Who's this for" control. An item left as Everyone splits evenly across all travelers; pick some names to split it only among them. A "Cost per traveler" block under the totals bar shows each person's converted total, and a traveler owed an amount that could not be converted is flagged amber the same way the Confirmed total is, never silently under-counted. A trip that names no second traveler shows none of this and computes exactly as before |
| Uneven splits | Real shared costs are rarely even, so with two or more specific people picked on a costed item a "Split evenly / Split by amount" toggle takes exact per-person figures instead of an automatic divide. Switching to it prefills the even split and distributes the odd cent (a $100 item across three opens as 33.34/33.33/33.33), so the default always adds up. Amounts that do not sum to the item's cost, checked to the cent, block the save with "Split amounts must add up to {cost}" rather than storing a total that lies. Cost per traveler and Settle up both spend the real figures, so a $70/$30 item settles as $70/$30. Changing who the split is for keeps the numbers already typed and only fills one in for anyone newly added; dropping below two people discards them and reverts to an even split |
| Settle up | With two or more named travelers, each item's "Who's this for" section also asks who actually paid ("Paid by", defaulting to a blank "Not tracked"). A "Settle up" block under the per-traveler totals nets every Booked, convertible, payer-tagged cost down to the fewest possible payments and states them as "{debtor} owes {creditor} {amount}", so two people who each covered different bookings see one line, not two. Amounts are rounded to cents before pairing, so a stray sub-cent line can never appear. Nothing tagged yet reads "Add \"Paid by\" to a cost to see who owes whom" rather than a row of misleading zeroes, and everything squaring up reads "All settled up" in green with a ✅, visually distinct from that gray not-set-up-yet placeholder so the one piece of good news the card delivers does not read like a prompt to go do something. A payer is re-spelled or dropped when the roster is edited, so a name that left the trip never lingers |
| Cost by type | A "Cost by type" block under the totals bar breaks the trip's Booked, costed items down per type (Flight, Stay, Transport, Local travel, Activity, Note), biggest first, in the display currency. A type with nothing booked and costed gets no row at all rather than a $0.00 placeholder, and a row holding money that could not be converted is flagged amber with "+ N not converted", the same honesty rule the Confirmed total follows; a row with NOTHING converted shows that note alone rather than "$0.00 + N not converted", the Days card's rule, and Spend over time does the same per week. Each row carries a thin proportional bar sized against the largest row, so the line item eating the budget is obvious without comparing figures; an amber unconverted row keeps its normal bar color, leaving the honesty cue on the text alone. It is gated on cost data alone, so it shows on a solo trip too |
| Cash needed | Each item's Booking section takes an optional payment method (Not tracked, Cash, Card, Prepaid / already paid). Tag anything as Cash and a "Cash needed" block under the totals answers how much cash to carry per currency, in the currency actually entered and never converted, so a Japan-plus-Thailand trip reads its yen and its baht as separate lines. One row per currency, sorted by code, and a currency holding nothing gets no row rather than a $0.00 placeholder; a refund nets into its currency and is not hidden. Cancelling an item or untagging it drops the amount on the next render. It is gated on cash tags alone, so it shows on a solo trip too. This block and the Cost per traveler, Settle up and Cost by type blocks now read as one iconed group set apart from the totals bar, rather than a stack of identical cards |
| Filter by traveler | With two or more named travelers the toolbar gains a third filter next to type and status. Picking a name narrows Timeline and Days view to that person's agenda: their own items plus everything left as Everyone. It ANDs with the type, status and search filters, and it changes only which rows are drawn, never what is computed, so the night-coverage strip, the warnings panel and the totals bar all keep reading for the whole trip. Clearing filters resets it, and a name the next trip's roster lacks is dropped rather than silently hiding rows |
| Item count | An "Items" chip in the summary bar counts the trip's active itinerary items ("12 items", "1 item"). Cancelled items are out, since cancelling reads as removal from the plan, and restoring one puts it straight back. It is a whole-trip figure: filters and search never change it, and it shows on a read-only shared trip too, being purely informational. Derived from `tripStats` on every render, nothing stored |
| Up next | A live chip at the front of the summary row answers "what now" mid-trip. Items carrying both a date and a real clock time qualify (a stay's assumed check-in time is not a fact, so stays never do); inside a flight, transport or local leg it reads `Now: {title}`, otherwise it counts down the soonest item within 36 hours as `Up next: {title} in 2h`. Past that window, or with nothing left to time, it does not render at all. It repaints itself every 30 seconds, and clicking it jumps to that row on the Timeline |
| Packing list | 🎒 Packing list in the trip menu keeps a per-trip checklist with a "{checked} of {total} packed" counter. It is seeded once, on first open, from what the trip actually contains: universal basics always, a boarding-pass row only when the trip has a flight, and a warm-layer row only when a leg runs overnight. After that it is yours: it is never reseeded, adds and deletes and checks are each one undo step, and a list you empty completely stays empty instead of springing back. The seeding itself is deliberately NOT an undo step - the app laying down its own defaults is housekeeping, not an edit the traveller made, so merely opening the dialog never arms Undo (and can never be undone out from under the list you are looking at). It rides along with the trip through save and sync, and is deliberately kept out of share links |
| Per-traveler packing | On a trip naming two or more travelers each packing row can say who it is for, using the item form's own checkbox-per-traveler control on the add form; nothing ticked (and everybody ticked) means Everyone, which is what every row stored before this existed. The dialog gains a "Show" filter listing each traveler with their own tally, and picking one narrows the list to their rows plus every Everyone row, with the "{checked} of {total} packed" counter reading the filtered set rather than the trip. Rows are keyed by id, so checking one person's row never touches another's identical-text row. Below two travelers none of it is built at all: no filter, no picker, no tags, the list exactly as it was. The tag rides through JSON export/import (clamped to the receiving trip's roster), and editing the roster re-spells or drops it under the same rule "paid by" already follows, except that a row tagged ONLY to somebody leaving is deleted with them rather than handed to everyone else (a mixed tag keeps whoever is left, an Everyone row is never touched, and ticking a row off does not protect it), with the dialog stating both counts - how many rows the save will delete and how many it will only untag - before you confirm |
| Duplicate as template | Alongside Duplicate trip, "🧩 Duplicate as template" copies the SHAPE of a trip and drops the booking: every item keeps its title, type, place, times, details and relative day spacing, and every item comes back as "To book" with cost, estimate, cost note, confirmation, book-by date, payment tag, paid-by, who-it-is-for and hand-entered split cleared. The packing list comes across in full, rows and per-traveller tags alike, but NOTHING is pre-ticked: which boxes were checked is a fact about the trip that was taken, not about the plan, so a template can never open claiming the passport is already packed while the prices beside it have been stripped. Fresh item ids are what leave the source's attached documents behind (those are stored against the item id), and the source trip is not touched. The copy opens straight into Trip settings focused on a "Starts on" field: entering a date moves every date by the same delta through the same math "Shift entire trip" uses, keeping the gaps, and refusing a date that would push the trip off the calendar before anything moves. Closing the dialog leaves the template on the source's dates, editable like any other trip. The row is disabled in a read-only shared view, like every other writing action in that menu |
| Notes keep their formatting | An item's details show the structure they were written with, on Timeline rows and Days cards: line breaks and blank-line paragraphs, Markdown (`#` headings, `**bold**`, `*italic*`, lists, `[text](url)` links, code), and the plain-text habits people paste: a ranked line (`#1 GOLD'S GYM ...`) or a line in capitals is a section heading, a short line ending in a colon labels the list under it, and `Distance:`-style labels at a line start are bold. A bare link shows what it opens (`Directions to Gold's Gym Hamamatsucho Tokyo (transit)`, `<query> on Google Maps`, or a short host and path) and keeps the full URL as its target and tooltip. Everything is escaped and only http(s) links are made, and the stored text is never changed: the formatting happens at display time (`parseNote` in trip-logic, `noteHtml` in app.js). A note longer than 180 characters or four lines is clamped behind Show more |
| Confirmation numbers | Each item has an optional confirmation / reference field (up to 40 characters). When set it shows a `Ref:` tag on the timeline row and the Days-view check-in card (not on a stay's checkout row), search matches it alongside title, place and details, and it rides along in CSV export, the calendar (.ics) description and share links. The AI assistant is deliberately blocked from writing it, since a booking code is a fact only the traveler holds |
| Example trips | An empty plan offers thirteen ready-made trips (7 to 30 days, varying densities), listed A to Z; a trip name that matches a destination preselects it; the loader routes to the base app URL, not a stale hash. Every sample amount is written in one authored currency (`SAMPLE_BASE_CURRENCY`, USD) and keeps it whatever currency the trip is in, so the app's own conversion does the rest: adopting the trip's code instead turned a $310 flight into a ¥310 one. A handful of items pin a different currency on purpose (an authentic local price, and the trip's own home-currency booking) and every pin is a code the rates provider quotes, so no example ever lands money outside the totals. Every date is relative to the day you load it, and each template carries its OWN start offset rather than a shared one, deliberately spread: Iceland starts today, Portugal in a week, Morocco in a fortnight, the Netherlands in a month, and the rest fan out to 21, 45, 60, 75, 90, 120, 150, 180 and 210 days, so the library shows a trip in progress, one being packed for and one still being dreamt about. Twelve of the thirteen are two-city trips built on one intercity leg; the thirteenth, `USA (New York to San Francisco road trip)`, is a 30-day coast-to-coast drive through eighteen overnight stops and seventeen driving legs, and it exists to exercise the shapes a short trip never reaches: a month of day cards, a stay-per-night chain, and driving days whose load is deliberately cut so the leg has room |
| Deep-linkable views | `#timeline`, `#days` and `#map` boot straight into that view and survive a refresh; a share fragment is never overwritten. On an empty plan the Days and Map tabs are disabled and the view lands on Timeline, whose empty state holds the example loader: deleting a trip or loading an example while parked on `#map` can no longer leave a blank panel |
| Dialogs open at the top | Every dialog is existing markup toggled by a class rather than rebuilt, so its scroll position used to survive a close: scrolling down inside Add item and reopening it came back halfway down the form. Opening any overlay now resets whatever inside it is actually scrolled - the modal's own `.m-body`, the overlay itself (it scrolls too, when the modal is taller than the viewport) and any nested box such as the booking reader's results - so a dialog always starts where its heading is, through every entry point (the toolbar, the `n` key, a day card's +, a warning's action). The trip menu popover gets the same treatment, since below 560px it is capped and scrollable. Nothing animates and no frame is painted at the old position. Two scroll positions are deliberately left alone: the assistant thread, which pins itself to the bottom and lives in a panel rather than a dialog, and the trip search, which keeps its query on purpose. Under `prefers-reduced-motion: reduce` dialogs and toasts appear without the pop, and the jumps to a row or to uncovered nights scroll instantly. Every dialog body carries `data-back-to-top`, the site back-to-top button's opt-in: with the page scrolled, the button used to stay in the screen corner over an open dialog, on a phone right on top of the footer's Save (Add item, Trip essentials) or Close (Shortcuts), and took the tap; now it follows the dialog body and sits inside it, above the footer |
| Keyboard shortcuts | The shortcuts existed and were invisible. A `?` button in the toolbar's tools group, and the `?` key itself, open a static read-only overlay listing all of them: `n`, Ctrl+Z, Ctrl+Y, Escape, Enter/Space on a night-coverage cell, Tab's dialog trap, `?` itself, plus the `#timeline` / `#days` / `#map` fragments. The key is guarded exactly like `n` (a `?` typed into any input, textarea or select reaches the field instead), and unlike `n` it is NOT gated on shared mode: the list reads nothing and writes nothing, so a visitor to a shared trip gets the identical overlay. It closes like every other dialog (Escape, backdrop, Close) and hands focus back to whatever opened it. The Timeline / Days / Map tabs follow the ARIA tabs pattern: Tab reaches the selected one and Left/Right/Home/End move between them. Keyboard focus is never scrolled under the fixed site header, or at phone width the sticky toolbar under it |
| Route options | Opening a leg shows distance, per-mode duration, cost and CO2 estimates, badges, curated corridor facts and operator links, with a match-confidence note under each end and an explicit estimates-not-quotes caveat. The CARDS carry their own honesty too, because that is what gets read first: a leg between two countries with no land route between them (decided from the endpoints' country codes, not from a place-name regex) loses its train entirely and gains a ferry, and its road options say the crossing is not in the quoted time; a train with no known high-speed network says the line itself may not exist and that the time came from distance rather than a timetable. Fixed links are deliberately NOT treated as crossings, so London to Paris keeps its Eurostar and Singapore to Kuala Lumpur keeps its road, and two unknown country codes change nothing at all. An island endpoint is recognised from the geocoder's own answer (OpenStreetMap `place=island`) as well as from a name list of islands with no fixed link, so Athens to Santorini is a ferry leg rather than a Recommended train, and it is flown from 150km rather than 250km since there is no road competing. The ferry card, its flag and the last-sailing tip are capped at 600km, so a Tokyo to Sydney lookup no longer offers a boat. A train on a pair with no confirmed through line still shows its distance-derived estimate but is never badged Recommended, and two places that geocode to the same point are told they are the same place instead of being offered a 0m walk heading north |
| Money the totals leave out | A cost in a currency no rate could convert is named in the warnings panel rather than only counted, and the line says WHICH of the two things went wrong: a rate table that never arrived (offline, blocked, provider down) reads "Exchange rates could not be fetched ... Use Retry under the totals when you are back online", while a currency a live table does not quote keeps the advice that can actually help, "Re-enter it in a currency the rates cover". Telling a traveller to retype perfectly good money because their connection dropped is the failure this avoids |
| Multi-currency costs | Each item's cost can be entered in its own currency and converts into the trip's display currency using daily rates (api.frankfurter.dev, cached 24h); switching the display currency converts, never relabels; failed rate fetches show a note + Retry instead of fake 1:1 rates. The BUDGET is a number in a currency too, and carries one the same way a cost does: switching the trip currency stamps the code it was typed in (absent means the trip's own, so nothing migrates) and every comparison converts it first, where it used to be relabelled - $6,000-$8,000 silently becoming €6,000-€8,000 and the verdict then judging converted spend against an unconverted ceiling. A ceiling no rate can reach prints in its own currency and takes the amber "partial" state rather than reading green over a number it could not check; the trip dialog shows the budget in the currency its prefix names and converts the boxes when the picker moves |
| Share link | Share itinerary produces a URL with the whole trip compressed into the fragment (no server; `slimTripForShare` drops empty fields, timestamps and the real item ids, which are renumbered, and leaves out the packing list, the trip essentials and attached documents, but KEEPS confirmation codes, Book-by dates, payment tags, details, costs and estimates, the traveler roster with each item's split and payer, and each resolved place's id and point, which is why the share confirm warns about confirmation numbers before anything is copied); opens read-only with a banner and "Import as my trip", re-normalizing traveler names on import. A shared view owns the SCREEN and never the visitor's data: it holds no copy of their db, and Import re-reads storage at the moment it is pressed, so a trip saved in another tab (or synced from another device) while the link sat open survives the import instead of being overwritten by a snapshot from when it opened. Links over ~8k chars copy with a truncation warning; a 30k hard cap points to JSON export |
| Continuity warnings | Consecutive stays in different (geocoded) cities with no flight/transport between them raise a warning naming both cities, with an "Add transport" that fills the leg in (see "Add the missing leg") |
| Distance between stops | Every located row on a Days card after the first carries a `~0.7 mi` chip (or `~1.2 km`, per the Miles/Kilometers preference) next to its price: how far it is from the stop before it, with a tooltip naming that stop and saying out loud that it is a straight line, not a walking route. The day's chain starts at the stay the traveller slept in (the hotel's canonical coordinates when Google resolved it, then the hotel's OWN coordinates when it came from the hotel picker, otherwise its city), so a hotel-change day by train, car or ferry starts at the previous hotel (flight days too: see FLIGHTS below). A `transport` item has no mode field, so it is a TRANSFER (`data-dist-transfer`), even when it lands at a stay: the leg across it, into where it lands or into the next stop when it has no Location, is a distance of unknown mode, printed `~19 mi transfer` on the transport's own row and `⇄ 19 mi transfer` on the strip, never in the walk/ride figures and never inside a Google Maps route, which splits there as at a flight; a transfer with no time could sit between any two stops, so on its day every leg is a distance only (`No time set: <name>, so today's legs are distances only`), and a way back to a bed last reached before a transfer is a transfer too, and it ENDS at tonight's bed (`dayEndStay`: the last stay checked into today in card order, else the one already being stayed in; none when no stay covers the night or a flight or transport leaves today and lands later, so nothing is invented). The way back is derived, never stored: it is one more leg in the total, the walk/ride split, the Google Maps day route and the Day route map, carries no chip of its own, and adds nothing when the day already ends at that hotel. With no bed the night before the chain falls back to the morning city the header chip already names - EXCEPT on a day that opens with an arrival: a flight or transport leg landing that day (an overnight leg counts on the day it lands) anchors the chain at where you land instead (unless that leg is a flight that also left today: its row is on the card and the route reaches it from its departure airport), so the first stop's chip answers the question an arrival day actually starts with, "how far from the airport to the hotel" ("Keflavik (KEF)" to Hotel Borg, ~23 mi). An "(KEF)"-style code is placed exactly by the bundled airports table (no network call); a code-less arrival like "Reykjavik to Akureyri" falls back to the arrival city's centroid; and the rule stands down entirely when anything located happens earlier that day, so a morning of activities followed by an evening flight out still measures from the morning's own anchor, and a timeless leg claims nothing. Only ROUTE STOPS are on the chain (`isRouteStop`, the one rule every route surface asks): a stay, an activity, or a travel leg, which counts where it lands. A note is reference material whatever its Place says, and a cancelled plan is not happening, so neither gets a chip, adds a leg, is named as not located, or reaches the Day route map or the Google Maps day route; a note's Place still labels its row. A check-out row never gets one (it is the same booking a second time, exactly as the price and Maps cells are suppressed there), a row nothing can locate gets none rather than a guess, and NOTHING IS MEASURED ACROSS IT: the next located stop starts a new stretch instead of borrowing a leg from the stop before the gap (a leg nobody travels), the day's total says `partial` while any stop is missing, and a city centre standing in for a venue is never an end of a leg, in its own city or another. Two rows that both fell back to the same city centroid get none either: "0.0 km" is a fake fact. Every resolved point carries its PRECISION (`venue` or `city`) and the city it belongs to, and a leg whose DESTINATION is only a city centroid in the same city as its origin draws no chip at all: a centroid cannot resolve distances inside its own city, and "Return to hotel · ~14 km" for a 450 m walk is what happens when it tries (the origin may still be a coarse city anchor - "~4 mi from Tokyo" is an honest answer to a coarse question, and it is the documented fallback for a hotel that was typed rather than picked). A travel leg that returns to a stay is not an independent place at all: `legDestinationStay` resolves it AS that stay, so "Return to hotel" carries the hotel's own place key, place ID and coordinates rather than a second, separately-resolved location that could drift to the city centroid. The SAME rule runs on the assistant's proposal card and on the itinerary row it becomes, so accepting a suggestion can never move it. And a row located by another item refuses the centroid rung outright: if the stay cannot be located the leg draws no pin, no chip and no leg at all, because a centroid may stand in for a row nobody looked up but must never fabricate a hotel's position. Renaming a stay carries every travel leg that returns to it (bound by name and by the nights that booking covers), because a leg stores the hotel's name as text and that text is the only link between them: without this, correcting a hotel's name silently orphans its "Return to hotel". A stay the lookup could NOT identify says so where the stay is: `Location not verified` on its own row, `Could not locate <name>` in the header of every day it anchors (a stay is a row only on its check-in and check-out days, so the header is the only surface most nights have), and the day-route strip names what it could not place instead of counting it. Both warnings are buttons that open the stay's edit modal, because the only fix is the name. Nothing is guessed to make them disappear, and they clear themselves the moment a corrected name resolves. A resolved place's identity is kept on the item itself - written once when the lookup lands, for a row you typed as much as for one you accepted from the assistant, and never re-pointed afterwards by a later lookup (only its coordinates may be refreshed, and only for the same place). A row that RESOLVED to a Google place is located by that place and by nothing else: the canonical point is the top rung of the ladder, it is stamped on the row beside the canonical place ID, and no later fallback - a picker doorstep, a name search, a city centroid - may stand in for it. That is what keeps the Maps link, the Directions link, the distance chip and the Day route map describing one place instead of four (before it, a Ko Phi Phi restaurant whose Maps link opened the right venue was measured 344 km away against a cafe of the same name on Ko Tao). The remaining rungs answer only for rows nothing resolved. Venue coordinates come from a 29-day cache (`trip-planner:venuegeo:v2`, capped at 300, never synced; 29 rather than 30 because Google's grant counts calendar DAYS and a full 30x24h spans thirty-one dates) seeded by the Google Places call the ratings already pay for (`location` is a lower billing tier than `rating`, so nothing costs more) and topped up by Photon for venues that call did not cover, lazily and only for rows on screen. A failed background request pauses that tab's automatic Photon queue for 60 seconds, doubling on unsuccessful recovery probes up to five minutes; later distance repaints can try one probe after the cooldown, but an idle tab never polls. A valid no-match answer remains a session miss, not a service outage. The manual hotel/venue pickers are unchanged. Automatic points are accepted only when something can VOUCH for the area (a city centroid the app's own classifier called confident, or the day's own stay). Photon is a global NAME search: its first answer for "The Mango Garden Ko Phi Phi" is a cafe called exactly that on Ko Tao, so an unchecked hit is not a coarse answer but a precise wrong one, and the row keeps no point instead. Nominatim is never asked: its queue is one request a second and its policy forbids bulk. Offline, chips render from the caches and no lookup is attempted. Every PLACE row also carries its own `🧭 Directions` action: directions to THAT stop from the stop before it in the day's order (the first stop from the day's own anchor, arrival airport included; across a transfer, from the stop before the transfer), by place ID or by name when that stop has no position, opening in the mode its chip implies - walking under ~2 km, transit above. It is labelled `🧭 From my location` only when there is no stop before it at all, so a silent fall-back to wherever the phone is can no longer pass for a route. A day with at least one measured leg, or any stop to hand to Google Maps, gets a compact route strip at the bottom of its card: today's travel summed from the same legs the chips print, a single `📏 21 mi` total of straight-line ground distance, with no mode icon because the app does not know how the traveller will get there (the tooltip gives the short/long split), followed by what the figures are (`straight-line`, `partly to city centres` when a leg touches a city-centre stand-in, `incl. the way back` or `ends at tonight's stay`) and `<name> not located` naming every stop that resolved nowhere OR only to a city centre (a stand-in is not a position), so the total never pretends completeness; with nothing measured it says `Distances need located stops`, a `🗺 Day route` button opening a modal map of that day alone (numbered pins in schedule order, the trip map's Leaflet look, plus an ordered stop list with each leg's time and distance), and an `Open day route in Google Maps` link carrying EVERY stop in the day's order as origin → waypoints → destination: located stops by place ID or name, unlocated ones by name (Google finds them; a stop is never dropped because this app could not place it), a stay left and re-entered (bags dropped in the morning) once per visit, and consecutive entries for the same place collapsed. That external link carries `travelmode=walking` only when every hop is measured and walkable and none ends at a city-centre stand-in; otherwise it carries no mode, so Google shows the most relevant modes itself instead of the app silently choosing driving (transit takes no waypoints, so the per-row `Directions` links are the way to see train options), and it passes each stop's Google place ID when one is known so Maps opens the exact place. Its tooltip says all of this - the in-app Day route stays the source of truth for per-leg modes - and a day with more stops than one URL allows (9 waypoints, or 3 on a touch device, Google's mobile limit) is split into consecutive `part 1 of N` links rather than silently dropping stops. FLIGHTS are breaks between ground segments, never legs (`dayRoute`): a flight's two airports are read from its title's `(KIX)`-style codes and placed only by the bundled airports table, so the ground route runs to the departure airport (that leg's chip sits on the flight row, `~50 mi to KIX`), stops, and resumes at the arrival airport through the rest of the day to tonight's bed. No distance is ever measured between two airports a flight connects; a connection between two different airports (GMP to ICN) is real ground travel in its own segment. The strip's figures are ground travel only, both sides of the flight, and name each flight beside them (`✈ KIX → BKK`); each ground segment gets its own Google Maps link (Google cannot route across a flight); the Day route stop list shows each flight in its place as an unnumbered ✈ entry, and the map draws ground travel as dashed blue lines per segment and the flight as a separate dotted amber line between its airports. A flight that lands on a later date ends the day's ground route at its departure airport, with no way back. HOTELS ARE BEDS, NOT 15:00 STOPS (2026-12-09). A stay has two optional times, a planned arrival on its check-in day and a planned departure on its check-out day (`arriveTime`, `leaveTime`: when the traveller means to be there, not the hotel's hours, which the app does not record); each makes its row a timed stop on the route, so a planned departure after breakfast out goes back to the hotel. Without a planned arrival, tonight's check-in on a day with no flight is reached, and listed, at the END of the day, after the last stop (the traveller drops bags and goes out), unless a leg lands straight at it (then it is listed right after that leg); a `local` or `transport` leg lands at the stay picked in its "Arrives at stay" field and leaves from the one in "Leaves from stay" (stored as the stay's id in `toStay` / `fromStay`, so a renamed or abbreviated hotel stays linked), and with none picked, or the picked stay cancelled or deleted, a ground leg whose title names a stay covering that date lands there ("Old Lodge to Bayview Grand Hotel": the next stop is measured from the new hotel) or leaves from there ("Bayview Grand Hotel to Phuket Airport (HKT)": the leg starts at the hotel and lands at the airport, placed by the bundled table); a check-in such a leg already lands at is not visited twice. A title half that is only a city (some item's Location) never names a hotel, and two candidate stays name none. On a flight day a check-in with no planned arrival and no leg arriving at it (listed at an assumed 15:00; timed rows are never moved) is placed after the same-day flight whose arrival airport is nearest the hotel (after the last same-day flight when the hotel or a later flight's arrival airport is unknown, and where it sorts when the next departure airport is nearest), never earlier than it sorts; when two airports implying different places in the day are both within the hotel's area (a short hop, close airports) it is not placed at all and is named (`Side of the flight unclear: <name> not on the route`). Two flights that overlap in time (alternatives both left live) are never joined by a ground leg. After a flight the way back is measured only to a bed already reached since landing, or on a same-day round trip by air (the bed is where the day started and the last flight lands in the city the first one left from, as the airports table says: a shared city name or metro code, so out from Gimpo and back into Incheon, or from Haneda and back into Narita); otherwise the booking contradicts the flights, no way back is drawn, and the strip says `Tonight's stay <name> is not where today's flights end`. An airport the table cannot place (no code, or a code it does not list) is named as not located, and the ground route simply stops or resumes at the nearest known stop: no airport, mode or distance is invented. Order around a flight needs times: a flight with no time at all leaves the day's ground travel unmeasured, between flights included (`Set the flight time to see the ground route`); a flight with an arrival time but no departure time starts the route at its arrival airport and runs through the stops timed at or after the landing, naming those before it (`Before the flight lands: <name> not on the route`); and on ANY day a stop with no time is left off the route, the chips, the total and the Google Maps link, and named (`No time set: <name> not on the route`; the link's tooltip counts what it leaves out), because its place on the card says nothing about when it happens: measured after the last timed row, daytime sights in one town and a timed dinner in another drew a way back to the sights after dinner. A stop with a time of day is routed in its window, unless a flight or a transport leaves or lands inside that window, when its side is unknown and it is named instead (`Time of day only: <name> not on the route`). No separate link is offered for untimed places: any multi-stop link would claim an order, and each row's own Google Maps link opens its place. A transfer with no time keeps the rule above (every leg a distance). The assistant measures a suggestion on a day a flight lands from where it lands until check-in, as before, except one timed before the flight takes off, which is measured from where the day started |
| Locating places | A stay or activity is placed, best first, by: a point the traveller set (`geo.src: 'manual'`, or a candidate they chose, `confirmed: true`), which nothing automatic replaces; the Google place a rating lookup resolved (kept 29 days, Google's limit); the point an OpenStreetMap lookup stored on the item (`geo`, `src: 'osm'`, for the place key it was found for); the device's venue cache; the hotel picker's own point; and only then its city's centre, which is drawn but never measured. **📍 Fix locations** on a day card lists only that date's places. **Look up N places for [date]** searches only eligible unresolved places on that day. A place shared across dates keeps one result. **📍 Place locations** in the trip menu lists every place on the trip, missing ones first, with what is known: not looked up, not found on OpenStreetMap, several places match (the candidates, to choose from), saved Google location expired, or not a place. Its **Look up N places on OpenStreetMap** button covers the whole trip. Both Nominatim venue searches require an explicit press and share the same limits: one job per device, through the app's one geocode queue (one request at a time, at least 1.1 s apart, the queue held after a 429 or 503 for Retry-After when the browser can read it, a minute otherwise), at most 400 requests, stopped by a lease on the trip (`trip.geoJob`, synced) while another device runs one, and only while `data/geo-provider.json` (read with no-store at the start) leaves it enabled. Searches are by NAME (`osmQueriesFor`: the Maps query's head with the city, the head alone, the title's first place when the query has no address, and the building a venue is inside when the query's second part names one), with the city's country (`countrycodes`) and the place's other names (`namedetails`); never a street address, notes or booking text. `classifyOsmRows` accepts a row on its own only with ADDRESS evidence (the Maps query's postcode, a district word of the query's address, the search's branch words in the row's address, or the city when the name is exact; never a word of the row's own name or one many places share, `OSM_ADDR_NOISE`) and with the right country, lodging for a stay, within 150 km; a name with no such evidence (exact, or partial in the right city), or two equally supported places (same-name branches), is stored as `status: 'ambiguous'` with up to three candidates; nothing found is stored as `status: 'notfound'`. Both are kept on the item and synced, so no device asks the same question again; editing the Maps query or the city is a new question. A point can be typed as `lat, lon` or pasted as an openstreetmap.org link (a Google Maps link is refused: Google's terms do not let the app keep its coordinates), and is saved on every row naming that place; **Not a place** takes a row off the route. The day strip names each missing stop by case and offers **📍 Fix locations**; `Locate this day's places` (day menu) and `Check rating` remain the Google route |
| Distances in the assistant | Each recommendation card for a stop carries the same chip (a suggested note gets none, and is never the point the next card measures from), and it answers three questions on the card itself rather than in a tooltip: how long, how far, and from where. `🚶 ~20 min walk · ~0.8 mi from Kaiyoka Grand Lumio Bangkok`. The time comes from the same `modeOptions` speed table the route dialog's figures use (a straight line padded 25% for a real ground route), so there is one set of assumptions in the app and nothing is looked up: a hop you could walk names the walk, anything longer names the taxi, and a distance past every in-city mode names neither rather than inventing one. Minutes are spelled out ("20 min", never "20m") because the abbreviation reads as metres beside a distance. Every figure here is DERIVED from the straight-line distance at a fixed pace, never routed and never live: there is no traffic, no timetable and no directions API behind it, which is why the tilde stays and the tooltip says so. The straight-line caveat and whichever mode the chip did not name ride there too. The origin is picked per card and per CLOCK TIME, from the itinerary the scheduler already has: the last located thing already planned earlier that day, else where a leg landed, else the stay covering the night, else the morning city - and on an arrival day an evening suggestion measures from the hotel rather than the airport, because by then the traveller has landed and checked in. Earlier suggestions in the same reply count as origins too, so a `Return to hotel` at 21:30 reads as the leg home from the 20:00 bar rather than a zero-length hop; an alternative set is ONE place to be, so its candidates all measure from the same origin and whatever follows measures from the option currently picked. Accepting a card changes nothing about the number: it becomes an itinerary item and the same origin rule finds it, which is why the figure before the add equals the figure after it. Nothing resolves without coordinates, and two ends on the same city centroid still print nothing rather than a fake `0.0 km`. With two or more located ACTIVITY recommendations for a day (a travel leg is not a stop on a walk), a footer line under them reads `Shortest route: Hotel > B > A > C · ~3.4 mi total` and each named card gets a numbered order pill (the number is the signal, the accent fill is the redundant cue). The order is exact up to 8 stops and nearest-neighbour above that, always starting from that day's own origin, so a reply planning two days routes each from its own bed. Flipping the pick inside a set recomputes the order, the pills and the total; accepting or dismissing a card recomputes both, and the footer disappears below two located recommendations |
| Typical weather | Day cards show a typical temperature range for {place} that month, averaged over the last 5 years of Open-Meteo history (cached per place+month). The chip wears a `Typical` pill, the twin of the `Forecast` pill a near-term day gets, so the two are told apart without hovering anything - the tooltip and the note under the grid still spell the caveat out, but a phone can read neither |
| Near-term forecast | A trip day inside Open-Meteo's keyless 16-day forecast horizon shows the actual forecast for that day instead, on the same chip, tagged `Forecast` and carrying its own tooltip ("Forecast 24-34°C in Tokyo, overcast, 69% chance of rain, 70% average humidity. The forecast for this day, not a typical-for-the-month average."). The chip itself carries a condition icon (clear, partly cloudy, overcast, fog, rain, snow or thunder, mapped from the day's WMO `weather_code` and derived from the rain chance only when no code was served), the temperature range, the chance of rain whenever it is above 0% and the average humidity whenever the API supplies it. The two percentages take different markers, an umbrella for rain and a droplet for humidity, and each has its own tooltip, because a chip this small cannot afford to state which figure is which twice. It is a second source, not a replacement: the historical lookup still runs for those days, so a failed or timed-out (12s) forecast falls silently back to the climate chip rather than leaving a blank or a spinner, and a day past the horizon is untouched. Offline the chip is the climate one, cached forecast or not: a forecast that cannot be refreshed or checked is not one worth labelling as such. Cached in its own `trip-planner:forecast:v2` store keyed by place+DATE (the climate cache is place+month and never expires; a forecast expires after 3 hours and stale entries are dropped at load, never served; v1 entries predate the icon and the humidity and are retired outright rather than painted half-empty), and fetched one request per place covering its whole near-term run rather than one per day, with the code and the humidity riding along as daily variables in that same request. The Open-Meteo credit under the grid covers both sources, and gains a sentence about the tagged chips only once one has actually been painted. A chip this full no longer fits beside the header's action buttons, so a card carrying it restructures its header around one hierarchy: the day badge anchors the left edge spanning the full height, the date and the chip form a single left-aligned block (same left edge, chip snug under the date rather than a stray row beneath it), and the action cluster sits vertically centered opposite the block (on a phone it rides beside the date and the chip runs under it, keeping the city name on screen). The header's action buttons also run a size smaller than the in-row ones so the cluster reads lighter than the content, and above tablet width every day-card header gathers them into a single quiet segmented pill (the tablet range keeps its thumb-size buttons and the phone its 44px targets). On a desktop card wide enough to hold it (a container query on the card, 545px+, since the auto-fill grid hands out different card widths at the same viewport) the whole forecast header collapses onto ONE line at exactly the height of a forecast-less header, with the chip a step tighter and the tag in mixed case, so adjacent cards never disagree about how tall a header is; narrower cards keep the stacked block. Cards without a forecast keep the single row they always had |
| Sunrise and sunset | The day chip shows that day's sunrise and sunset (`🌅 07:05 🌇 17:07`, 24-hour, in the destination's own clock) for the same city the weather describes, so a travel day follows the weather's rule. Calculated on the device (`sunTimes`, NOAA's solar equations, a flat horizon with standard refraction): no request, works offline, any date. The city's point is the geocode cache's. Its time zone comes from its COUNTRY when the country has one zone (`countryZone`, the IANA tz database's zone.tab, built in: 216 of 247 countries, Japan and Thailand among them), so no weather answer is needed; only in a country with several zones is it the `timezone` Open-Meteo names in the climate and forecast answers already fetched (`timezone=auto`), kept per city in `trip-planner:tz:v1`, and a nautical `Etc/` zone (a point at sea) is refused. A sunset after midnight is that evening's, marked `+1` (its own tooltip says "The next day"); polar day and night read `Sun up all day` and `No sunrise`. The city's point is used only when the app trusts it (a low-confidence geocode can be another place of that name far away); otherwise the times are calculated at a place located that day in that city (the stay first, then the day's stops, by `sunPointFor`), the tooltip naming it, provided the zone's offset fits its longitude to 3.5 hours. With none of these, or no zone, the slot stays hidden: a time is never guessed. Picking the city from the suggestions makes its point trusted. It is painted as soon as the city's point is known, not after the weather answer. The tooltip and screen-reader text spell out both times and whose clock they are in |
| Visa reminders | Visa rows marked e-Visa/visa required offer "Add reminder", creating an "Apply for {country} visa" to-book note on the trip's first day carrying a Book-by date 30 days earlier. The deadline is what makes it a pre-trip task: the warnings panel counts it down inside its seven-day window and offers "Mark booked", while the trip's own dates, countdown, length, nights and day cards are untouched (dating the note itself 30 days early made it the trip's new first day and stretched every one of those figures by a month) |
| Documents pocket | Attach images/PDFs (booking confirmations, QR codes) to saved items; stored on-device in IndexedDB (2MB/file, 10/item), paperclip indicators, excluded from exports and sync. Each tile is a link that opens its document in a new tab (click or Enter; named "Open <file> in a new tab"), from an object URL revoked when the list is rebuilt or the dialog closes. Deleting an ITEM is final for its documents and the confirm says so; deleting a TRIP is undoable, so its documents are kept for exactly as long as the undo is - they come back with the trip, and any left orphaned are swept at the next boot, which is when the undo window closes anyway |
| Trip-in-progress | During the trip the countdown chip becomes "Day X of Y", past rows dim, and the page opens scrolled to today; afterwards it reads "Trip completed" |
| Visa requirements | 🛂 Visas: your passport is auto-guessed from the departure flight (and overridable, saved), and every country on the itinerary shows its requirement (visa-free with days, visa on arrival, e-Visa/eTA, visa required), derived from the maintained Passport Index dataset whose publication date is shown on the dialog (not implied to be live). A country is only named when its place geocodes confidently; an ambiguous match is said out loud as "country not confirmed" rather than guessed, so the dialog never states a requirement for the wrong country. That warning is suppressed in the one case where it could tell the traveller nothing: when the ambiguous place's best-guess country is already listed on the strength of a confident stop elsewhere on the trip (Masada on a trip already showing Israel via Tel Aviv and Jerusalem). The guess still never creates a row and is never attached to a country's place list, so a place guessing a country that is not otherwise on the trip warns exactly as before. Per-country Wikipedia verify links and an always-verify-officially caveat; countries can also be added manually (layovers, border crossings, road trips), stored per trip and removable. The same dialog takes an optional passport expiry date, since being turned away at the gate over passport validity has nothing to do with visas but lives in the same moment: an expiry on or before the trip's last day reads in red, one within 6 months of the return reads in amber with the honest caveat that each country sets its own rule and you should check it, and anything further out says nothing at all rather than a reassuring green tick. Like the passport country it belongs to the device rather than a trip, so it follows you between trips, and like the passport country it stays out of every JSON, CSV, calendar and share export: it is a personal fact, not trip data |
| Settings | 12/24-hour time format, Miles/Kilometers distance unit and Celsius/Fahrenheit temperature unit (each saved to its own key and synced; miles, 12-hour and Celsius are the first-run defaults, and a unit is a preference, never inferred from the destination). All three are checkbox rows (`role=menuitemcheckbox` + `aria-checked`, with a visible tick) naming the SETTING rather than the switch: a row labelled "Kilometers" with no tick is unambiguous in a way "Use kilometers" was not, which read equally as the current state or the pending change and exposed no state at all to assistive tech; the trip menu's actions are grouped under Trip, Import & export and Preferences captions, with Delete trip standing on its own at the bottom, whose confirm names what actually happens to the attachments (documents live against the item ids in IndexedDB and are KEPT for the undo window, so Undo hands the trip back complete; `purgeOrphanDocs()` sweeps every document whose item is in no saved trip at the next boot, which is the moment the undo window closes anyway - the earlier wording here said they were purged with the trip, which was the behaviour before the undo promise was made honest); the entry that opens the trip dialog reads "Trip settings" rather than naming two of the four things it edits (it takes the name, currency, budget AND traveller roster), and removing a traveller now says, before any of it happens, how many items lose their who-paid assignment, how many items that named them are reassigned to whoever is left (any hand-entered split among them reverting to an even divide), how many packing rows were only theirs and are deleted with them, and how many more only lose their tag - and the save actually cleans those fields on the items, so exports and share links never carry a name the trip no longer lists; Escape closes one layer at a time, topmost first (an open dialog, then the assistant panel, then the search panel, then the trip menu), so a popover can no longer be left stranded open underneath a dialog, and closing either header popover by any route returns keyboard focus to the button that opened it (the two deliberate exceptions being a search result, which hands off to the jumped-to row, and a menu action that opens a dialog, which hands off into that dialog); a small "build N" tag at the bottom of the trip menu identifies the loaded code version (staleness diagnostics for the PWA cache) |
| Cloud sync | Optional: sign in via the site header and trips/preferences sync across devices via Firestore (`sync-system/`), same as the other apps. Which trip is open is NOT synced: it is navigation kept on each device (`trip-planner:open-trip`), so another device's save never switches the trip on screen, a trip switch uploads nothing, and every dialog that writes to a trip keeps writing to the trip it was opened for, or refuses out loud ("That trip is no longer here, so nothing was saved") when that trip was deleted elsewhere. A device with no choice of its own opens the trip the synced value still names (its `activeTripId`, kept for copies of the app from before 2026-09-13), else the first trip; when the open trip is deleted on another device, this one moves to another trip and says so. Two tabs of the same browser also reconcile, signed in or not: a save in one reloads the other from storage (whose undo history resets, exactly as a remote merge does, while each tab keeps the trip it has open, unless the other tab deleted it, which is then said), so the later tab can no longer silently overwrite the earlier one's edits; an item form opened before another tab or device changed that item says so on the first Save and saves over it only on a second press. The observing tab never WRITES while reconciling (the handler runs through the shared `sync-system/tab-sync.js`, whose contract is exactly that): a tab that sees the last trip deleted elsewhere shows its empty default trip in memory only, rather than saving one - that save used to bounce back as a storage event in the deleting tab and wipe the undo history holding the trip it had just deleted, which made "You can undo this until you reload the page" false whenever a second tab was open |
| What the assistant is given | The trip the model sees is its own projection, not the share payload: it keeps each item's REAL id, so "move the 7:30 dinner" resolves to one row and stays resolved (the share projection renumbers to i1..iN, which matched nothing, so every edit a compliant model proposed by id failed), and it omits the booking facts a model has no use for and cannot act on - confirmation codes, who paid, how a cost is split, the payment tag and the booking deadline. An `update` never changes an item's status in either direction: whether something is booked is a fact about what the traveller did in the world, and a model can neither confirm nor un-confirm it |
| AI assistant | 🤖 A picker builds the request (slot types and counts, style, first-stop and return times, repeats, budget, free text) instead of the traveller typing prose. The day-start control is an ARRIVAL contract, labelled "First stop at" and backed by a real time input beside the quick picks: the chosen time is when the FIRST planned place should begin, with travel to it before, and the generated request says exactly that ("I want to be at my first planned stop at 8:45 AM, with any travel to it before that time") rather than the old "ready to head out" wording the model read as permission to schedule breakfast at departure time, and the same request feeds all three tiers. The budget row is optional and multi-select: each tier ($ to $$$$) toggles on its own, so one tier reads as itself, an unbroken run as a range ("$$-$$$" in the summary, "mid-range or upscale" in the request), and no tiers at all is a first-class answer - the request then says nothing about money. Replies come back as separate timed items rather than one blob, with alternatives per slot the traveller picks between before anything is added: the GUIDED picker asks for exactly 3 candidates per meal and drinks slot and a choice of 2 per other activity, which is the contract its bounded controls promise. Free-form chat does not inherit that and carries no option limit of its own: ask it for 5, for 10, or for "more", and it gives that many, defaulting to the same 3-and-2 only when no number is named. The one constraint it is told about is a reply-SIZE one rather than a count (the fenced JSON sits at the end of an answer, so an overrun loses the cards instead of shortening them), and it is told to handle that by covering what fits, saying how much that was and offering to continue, never by refusing or silently trimming. The two modes differ by one paragraph of the prompt, and the mode rides on each REQUEST rather than on the conversation, so a follow-up typed into the composer is free-form even in a thread the picker started. Transport, local hops, stays and notes stay single proposals in both; a candidate set is headed by the slot itself ("Lunch · 1:00 PM"), never by its internal group id. Edits arrive as accept/reject proposal cards (never auto-applied, never marked Booked or Cancelled, an update never un-books a real reservation, and every accept flows through undo). The one exception is a reply pasted back on the Copy & paste tier that is a plain agenda (only adds, no alternatives, no edits): Add the AI's reply imports it in one press, and Review one by one gives it the cards instead; see Paste a whole agenda. On that tier the guided picker's copied request asks for one complete agenda rather than options per slot. Inside a pick-one set, objective winner badges mark the candidates so the choice can be scanned instead of cross-read: `⚡ Shortest route` (shortest leg from the set's shared origin, the same straight-line figure its chip prints - a distance comparison, deliberately not called "fastest" since no duration is computed), `⭐ Highest rated` and `🔥 Most popular` (Google rating and review count, counted only for candidates whose rating the traveller checked on the card). Each badge has exactly one winner, ties keep the first candidate in rendered order, a badge with fewer than two resolved entrants is omitted rather than guessed, and one candidate may legitimately sweep all three. An accepted set stays reversible: the green stub names what was picked and offers `Change choice`, which reopens the original candidates (the second button becomes Cancel, which backs out without touching data). Picking another candidate REPLACES the one this set added earlier - found by its recorded item id, removed and re-added in one undo step, never duplicated - with two safety outs: an item the traveller deleted meanwhile is simply gone, and an item they EDITED meanwhile is kept, with the new choice added alongside and a toast saying so. Three tiers chosen from a privacy-labelled picker: (1) copy/paste a ready-made package into any AI and paste its reply back, no key and nothing sent; (2) bring your own OpenAI or Gemini key, stored only in this browser, calling the provider directly; (3) the site's free shared assistant (Google Gemini, rate-limited per day). The assistant refuses to state visa, passport, vaccination or customs rules and points at the destination government instead. Replies render Markdown; chat history is kept per trip in `localStorage` (capped at 40 messages) and can be cleared - and because a thread lives outside the trip db, undo can never bring one back, so "Clear chat" asks first through the same confirm dialog every other destructive action uses, counting the messages at stake and saying the trip itself is untouched; an already-empty thread clears with no question, since there is nothing to lose; a suggestion always carries a distance chip naming its origin, and a VENUE suggestion also carries a Google Maps verify link plus, when an owner Places key is configured, a `☆ Check rating` that fetches and shows its Google star rating on request (ratings are opt-in since 2026-11-30; see "How a rating gets onto a row"). A travel leg carries neither: it gets a Directions action instead and never a rating, because it is not a place anyone is choosing between. The model is told that the app measures distance itself and where the traveller is based that day, so it neither claims it cannot give distances ("no live GPS or real-time traffic" is true of a model and false of this product) nor invents a walking time or a fare in its prose. Opening hours are enforced by the APP, not trusted to the model: every timed venue suggestion is checked against the venue's Google opening hours for that exact date once the ratings lookup resolves it (a start at or after closing counts as closed, overnight hours like 18:00-02:00 count as open past midnight, and Google's dated holiday hours beat the weekly pattern where supplied). "Technically open" is also not the same claim as "worth recommending": each suggestion must leave at least its venue type's minimum window before the current opening interval closes - 45 minutes for breakfast, lunch or a restaurant with no meal named, 60 for brunch or dinner, 30 for a cafe, bakery or shop (there the published close is treated as an arrival constraint, not a finish-the-meal deadline), 45 for a bar or gallery, 60 for a museum, 45 for anything unclassified - judged inclusively (exactly the window remaining is still a normal recommendation) and against the end of the interval containing the proposed time, so split hours measure to the current sitting, not the evening close. A verified-closed candidate is demoted in red (`Closed at 11:00 PM · Hours: 4:00 PM–11:00 PM`); a closing-soon one in amber, with the reason on the card (`Closes at 11:00 PM · only 20 min remaining`). Both are excluded from every winner badge (a demoted card can never simultaneously read `Highest rated`, `Most popular` or `Shortest route`, however good its numbers) and CANNOT be accepted unchanged: pressing add is refused with the verified hours quoted - `Closed at that time` or `Too close to closing`, each in its own words - and the dialog's one action hands off to the Add-item form prefilled with the proposal so the traveller can change the time and save it as a manual item of their own (the form itself never gates on hours in either state - a person deliberately scheduling against a listing is allowed, and the Days view flags it instead). An open candidate carries its own compact hours line and adds without interrogation. The prompt also tells the model to respect hours, but that is defence-in-depth: the deterministic check is what stands between a hallucinated schedule and the trip. When hours cannot be verified, cards say nothing about hours at all - unknown means unverified, competes for badges like any other candidate, and is never dressed as open |
| Apply many suggestions at once | A reply holding two or more suggestions that a batch may apply gets a bar at its head that stays in view while the reply scrolls (desktop and phone): the counts (suggestions, to add, to update, to remove, cannot apply, need your review, selected), Select all, a checkbox per card, **Apply selected (N)**, **Apply all (N)**, **Dismiss selected** and **Dismiss all**; each card keeps its own Apply and Dismiss. Every press first shows a summary of the batch (how many of each, which items a removal deletes, how many stay as cards and how many no longer match) and applies nothing until it is confirmed; Dismiss all asks too. A batch is ONE save and ONE undo step: one Undo (the summary's, the toast's or the toolbar's) restores every item and puts every card back. A batch may apply only what a card would apply with no question asked, and only on items an AI agenda may already replace: unbooked activities, local legs and notes with no confirmation code (`isReplaceableAgendaItem`), and a removal also needs the item to carry no price or payment facts. A booked, cancelled or confirmation-carrying item, a flight, stay or transport leg (or an update that would turn an item into one), a duplicate, an add the agenda import would hold back, a venue whose verified hours refuse the time a change moves it to (a change to the notes alone is never held for hours), an update that would change nothing, and a booking reader card carrying booking facts each stay a card with the reason on it. Everything is checked again against the trip as it is at the moment of the press: an item deleted or edited since its card was drawn (in the fields the change writes) is skipped, never overwritten, and two suggestions changing or removing the same item, or adding the same thing twice, apply NEITHER and say so. A refused save applies nothing at all, in storage or in memory, marks no card done and says why (a full storage, after this app's and the FPL Planner's re-downloadable caches were already given up to make room, or the browser's own error), and the cards stay so Apply can be pressed again; the bar is disabled while a batch runs, so a second press does nothing. Finished cards fold into one line per reply ("128 changes applied · View details · Undo"). Update cards, in a batch or alone, show each changed field with its old and new value, and long text as a word diff trimmed to the words around each change, so one removed reference in a long note is what is in view; unchanged fields are left out. The booking reader's cards render through the same code, so a calendar file with several events gets the same bar |
| Paste a whole agenda | On the Copy & paste tier, "Bring the reply back" takes an entire agenda and **Add the AI's reply** imports it in ONE press, one save and one undo step, whatever its length or number of days: a single item, one day, a week, a 40-day trip, 2,000 items. It reads raw, minified or pretty-printed JSON, a ```json fence (any language tag or none), several fenced blocks on different dates (one per day), and JSON with the AI's explanation around it, in these shapes: `{"tripActions":[{"op":"add","item":{...}}]}` (the assistant contract), a Trip Planner export `{"version":1,"trip":{"items":[...]}}` (only its items are read; the trip's name, currency, budget and visa list are never touched), a backup holding exactly one trip, `{"items":[...]}`, a bare `[...]` list of items or add actions, or one item object. Fields (a `title`, `location`, `costNote` or `confirmation` longer than its cap loses nothing: the field keeps a shortened copy ending in an ellipsis and the whole text goes into `details`, the same rule repair applies on every load and the file import applies): `type` (flight, transport, local, activity, stay, note, any case; required), `title` (required, 120 characters), `startDate` (YYYY-MM-DD, required), `endDate` (required for a stay, after check-in), `startTime`/`endTime` (24-hour HH:MM, destination-local, never converted; a stay keeps no start time, and the notes say so), `location` (80 characters), `status` (booked, to-book, decide, cancelled; an AI agenda may set only to-book or decide, `AGENDA_AI_STATUSES`), `cost`/`costCurrency`, `estCost`/`estCostCurrency` (a plain number and a 3-letter code), `costNote` (80 characters), `details` (up to 5,000 characters, raised from 500 everywhere in the app; a note over 500 is STORED split, the first 500 on the item and the rest on the trip, so copies of the app from before build 89, which cut `details` to 500 on every load, never see one over their limit and keep the rest intact), `mapsQuery` (200 characters), `meal` (activity only: breakfast, brunch, lunch, dinner, drinks, cafe, snack, other, any case), `place`, `bookBy`, `confirmation`, `payment`, `travelers`, `paidBy`, `splitAmounts`, `order`, `createdAt`; `id` only recognises an item already in the trip, and every new item gets a fresh id. **An AI agenda versus your own data:** every paste is read as an AI agenda unless it is a Trip Planner export AND the traveller ticks "This is my own Trip Planner export". An AI agenda cannot mark anything Booked or Cancelled (either lands To book), cannot count money as spent (a `cost` becomes the estimate), cannot set a confirmation code (it is kept in details, labelled unverified) and cannot set a Google place or payment facts (left out); each change is listed. A trusted restore keeps every field as exported. **The summary predicts the stored result** ("the trip goes from 60 items to 79 items") and lists new items, unbooked plans replaced, exact duplicates skipped, possible duplicates held, conflicts, items outside the trip's dates and invalid items, with **Add only** (the default: nothing existing is removed) or **Replace unbooked agenda on the dates this import fills** (removes only to-book or decide-later activities, local legs and notes on a date that receives a new item or an exact duplicate, plus an unbooked plan of the same type whose id the import reuses on one of its own dates; an id reused from ANOTHER date would move that plan and is held until its own "Move it" box is ticked; stays, flights, between-city transport and anything Booked, Cancelled or carrying a confirmation code are never eligible, nor is any item a held-back entry points at; Add only never changes an existing item, so a reused id is a conflict there). **Nothing is imported in part without approval:** one invalid field blocks the whole import and names the item, title and field; exact duplicates are skipped without asking; anything else left out (a conflict, a possible duplicate, a move, an item outside the trip's dates) or any field too long to store (the summary shows the exact text that would be lost) needs the "Add the rest anyway" box ticked for that exact outcome, and pressing the button without it adds nothing, files no undo step and says why beside the box. **Duplicates** compare names with the meal prefix, accents, case, "&"/"and", punctuation and spaces removed, plus the maps query, Google place ID and coordinates; same type, day and city and the same start (or no start) is an exact duplicate, a name inside the other, a matching maps query or place within 150 m at an overlapping time (or, when either has no end time, a start within an hour) is a possible duplicate; two real spans that do not overlap are a sequence, so dinner at a market straight after browsing it is two plans held for a decision, each with its own "Add it as a separate item" box (a legitimate separate visit goes in under its own name), and the same venue on another day or later the same day is a repeat visit. A new stay overlapping a stay's nights, a flight or transport at the time of an existing one, and a reused id with different details are conflicts. **The scheduling check** runs the app's own warnings on the trip as it would be and lists only the ones the import adds, plus timed items that overlap or fall during a flight or train, plus a stop the travel alone cannot reach in the gap before it and a stop more than 150 km from that night's stay on a day with no travel (both from coordinates this device already holds, as straight-line estimates, and only between points that can carry the claim: two exact places, or a city centroid the app's geocode classifier vouched for measured against ANOTHER city, `warnablePair`; an unresolved stop located only by a `low` centroid, such as Nominatim's "Khao Lak" peak in Phatthalung or its "Ko Phi Phi" islet in Trat, is listed as not measured instead of 216 or 607 km away), plus opening hours for venues whose Google hours this session already holds, judged with the cards' minimum visit window (closed, not open yet, or closes too soon). Opening hours for everything else, places Google lists with no hours, and distances for items with no exact location are listed as not checked. **Check opening hours on Google (N places)** looks the unchecked places up only on that press, after a dialog with the count and the lookups left, through the same queue and quota as every lookup and without ratings; the summary then repaints with each verdict. Only places a press can actually send are offered and counted; a place already being looked up, one Google did not answer for (parked ten minutes by the queue), one with no confident match and one whose listed hours do not cover the planned time are each listed as not checked with that reason. Google lists weekly hours, and dated hours only for the coming days, so a holiday or seasonal closure on a later date is said to be unknown. (A place's Google hours reach the session through any lookup of it: the summary's hours check below, the assistant's cards, or "Check rating" on a Days-view activity row, which then shows them for its own date, with Google's dated holiday hours where supplied, for the rest of the session; Timeline rows never show hours.) The approval covers this trip in this state: switching trips, any change to the trip (another tab or device included), the mode, the trust choice or a per-item decision asks again. Reading the paste and building the summary make no network call; the one request it can make is the explicit hours check below. **Review one by one** beside the button opens any reply as the review cards instead, where each suggestion shows its distance and is checked against Google and its opening hours before it is added; an over-long title, place or cost note on a card follows the same keep-it-whole rule as this import. A card this import would hold back (a stay over a stay's nights, a flight or transport at the time of one already there, a date outside the trip's dates) says why in the import's own words, and its add asks "Add it anyway?" first; a booking read from a document is not gated this way. Limits: 3,000,000 characters per paste and 2,000 items per import, refused in words rather than truncated. **Copy for any AI** on this tier asks for ONE agenda (one stop per slot, no alternatives, add actions only: its contract paragraph offers no update, remove or group) and states the import format generated from the importer's own field list, enums and limits, with a worked example the tests import |

## Planning state: optional, conditional, alternative

Whether an activity is going to HAPPEN is a separate field from whether it is BOOKED. `status` stays the booking state; an activity (Food & Drink included) may also carry `plan`: `optional`, `conditional` (e.g. if the weather holds) or `alternative` (one of several for the same slot). No `plan` means Planned, which is every item saved before the field existed, so nothing is migrated or rewritten. An optional or conditional item is off the plan until `planActive: true`; an alternative is off until it is the chosen one (`planActive: true`). Alternatives form a group by `planGroup` (a label of up to 40 characters) or, when that is blank, by day, and only one per group is ever chosen: choosing one un-chooses the others in the same save, and `normalizePlanFields` (repair on every load and sync delivery, every import) keeps the first chosen one if storage, a file or another device ever holds two. There is no dependency engine: whether a conditional plan's condition holds is the traveller's call. A stay, a leg or a note is always planned (the form offers the control on activities only, and the logic ignores the field elsewhere). Logic: `planStateOf`, `isPlanOn`, `countsTowardPlan`, `planLabel`, `normalizePlanFields` in `js/trip-logic.js`; the form's Plan section and the row/card toggle (`planControlHtml`, `togglePlan`) in `js/app.js`.

"No booking needed" (a walk-in, a free viewpoint, a beach) is offered in every status control (form, row, bulk, filter) and stored as `status: 'to-book'` plus `noBooking: true`, not as a fifth status: every deployed copy of the app turns a status it does not know into To book and writes that back, while an unknown field rides along. It raises no past-date "still To book" line and no Book-by reminder, and counts in the money exactly as To book does.

| Surface | An item off the plan (optional or conditional not activated, alternative not chosen) |
| --- | --- |
| Days, Timeline | Drawn on its day with a dashed outline, a tag ("Optional: not on the plan", "Alternative (Boat day): chosen") and one button: Add to plan / Take off plan, or Choose / Unchoose. The shared view shows the tag without the button. |
| Route (`isRouteStop`) | Not a stop: no distance chip or leg, never "not located", not in the Google Maps day route, the Day route map, the trip Map view or GPX. Activated or chosen, it is a stop like any other. Its own Maps and Directions links stay. |
| Money | Confirmed counts every booked item whatever its plan: paid is paid. Full plan, the per-traveller shares and Cash needed count `countsTowardPlan` (on the plan, or booked), so a booked optional bar is in both totals and an unbooked one in neither, and two alternatives are never counted together. Cost by type, Spend over time, settle-up and a day's spend were already booked-only. |
| Warnings | No "Same time" clash, no "is in X before the leg lands", no past-date "still To book" line, no Book-by reminder; activating it brings them back. Up next skips it. |
| ICS | `STATUS:TENTATIVE`, the summary prefixed with the state ("Optional: Rooftop bar"), a `Plan:` line in the description, and no Book-by event. A chosen or activated item is an ordinary event with the `Plan:` line. |
| CSV, Copy day / Copy trip | The CSV appends a `plan` column (`planLabel`); copied text adds "(Optional, not on the plan)" and the like. |
| Share link, JSON export and import, sync | The fields ride along (`slimTripForShare`, `sanitizeItem`, the canonical order); an import keeps one chosen alternative per group. Sync carries them as part of the item. |
| Assistant | Sent the fields (`slimTripForAssistant`), so it can tell an optional bar from a firm plan. Its actions cannot set them: an added suggestion lands planned, because adding it is the traveller's choice, and an update leaves them alone. Its "pick one of these" proposal groups are a separate thing. |
| Agenda import | An AI reply may set `plan` and `planGroup` on an activity; `planActive` and `noBooking` are dropped with a note, because only the traveller chooses an alternative or says a place takes walk-ins. A trusted paste of the app's own data keeps all four. The copy-and-paste prompt does not mention the fields. |

## Canonical JSON order

Every JSON the app writes lists its keys in one order, whatever order the objects were built in (item form, file import, accepted or bulk-applied suggestion, pasted agenda, an older copy of the app, a hand-edited file): Export trip (JSON), Export all trips (JSON) and the save-failure and error-card backups (2-space indent), the stored db (compact; written in this order whenever the app saves anyway, never rewritten just to reorder), the share link payload and the trip JSON the assistant is given (compact), and the items of the worked example in the Copy & paste prompt. One utility owns it: `canonicalTrip`, `canonicalItem` and `canonicalTripFile` in `js/trip-logic.js` (the lists are exported as `CANONICAL_*_FIELDS`). The rules:

- Known keys first, in the order below. Any other key (a newer copy's field, a hand-added note) follows, sorted alphabetically (JavaScript itself always puts integer-like keys such as `"2"` first).
- Nested objects follow their own list; an object with no list (`splitAmounts`, which is keyed by traveller, and anything unknown) has its keys sorted, at every depth.
- Arrays keep their order: items, packing rows, travellers and visa countries are ordered on purpose.
- Nothing is added, dropped or changed: an absent key stays absent, `''` and `null` stay as they are, and no id or timestamp is touched.

| Object | Order |
| --- | --- |
| File envelope (export, backup, stored db, share payload) | `app`, `version`, `activeTripId`, `trip`, `trips` |
| Trip | `id`, `name`, `currency`, `budget`, `budgetFrom`, `budgetCurrency`, `travelers`, `visaExtras`, `essentials`, `packing`, `items`, `detailsOverflow` (storage only) |
| Item (every type) | `id`, `type`, `title`, `location`, `fromStay`, `toStay`, `startDate`, `endDate`, `startTime`, `endTime`, `order`, `meal`, `plan`, `planGroup`, `planActive`, `status`, `noBooking`, `bookBy`, `confirmation`, `cost`, `costCurrency`, `estCost`, `estCostCurrency`, `costNote`, `payment`, `paidBy`, `travelers`, `splitAmounts`, `mapsQuery`, `place`, `hoursOverride`, `details`, `createdAt` |
| Place record (`item.place`) | `id`, `city`, `lat`, `lon`, `verified`, `stale`, `at` |
| Essentials (`trip.essentials`) | `contactName`, `contactPhone`, `insurer`, `insurerPhone`, `medical` |
| Packing row | `id`, `text`, `done`, `who` |
| Long-notes overflow row (storage only) | `id`, `head`, `rest` |

The item order is one list for every type, grouped as identity, what, where (and a leg's chosen stays), when (and the hand-set same-day order, then the Food & Drink kind), planning state, booking state (with "no booking needed" right after `status`), money (and who it is for), place metadata, notes and provenance. A type simply has no key it does not use: a flight, stay or note reads `id, type, title, location, startDate, endDate, startTime, endTime, order, status, bookBy, confirmation, cost, costCurrency, estCost, estCostCurrency, costNote, payment, paidBy, travelers, splitAmounts, mapsQuery, place, details, createdAt`; a transport or local leg adds `fromStay, toStay` after `location`; an activity adds `meal` after `order`, and `plan`, `planGroup`, `planActive` after that when it is not simply planned; an item with no clock time and a time of day adds `daypart` after `endTime`, and a stay with a planned arrival or departure adds `arriveTime`, `leaveTime` there; an item marked No booking needed adds `noBooking` after `status`; an item whose time the traveller kept against its listed opening hours adds `hoursOverride` after `place`. A share link renumbers item ids to `i1..iN` and carries only its own subset of keys, in the same order.

The one intentionally dynamic part of an export is the timestamp in its file name; there is no `exportedAt` field. A full backup also carries the stored `activeTripId` as it stands. Import JSON accepts any key order. An import gives the trip, its items and its packing rows fresh ids (it adds trips and never replaces one), keeps each item's `createdAt`, and carries trip and item keys this app does not know as they were; known keys still go through their own validation, and the nested records (place, essentials, packing rows) are rebuilt by their own validators, which keep only their listed keys. Pinned by `tests/canonical-json.test.mjs` (through the shipped `app.js`) and block J of `e2e/core.mjs`.

## Site assistant setup (owner)

Tier 3 (the free shared assistant) is served by the Netlify function
`netlify/functions/tp-assist.mjs`, which proxies Google Gemini behind per-client
and global daily rate limits. Env vars are not injected into functions on this
site, so the shared key lives in a Blob, written once out-of-band:

```
# 1. Get a free Gemini API key at https://aistudio.google.com/apikey
# 2. Point the CLI at the project that serves shevato.com (blob stores are
#    per-project, so writing this while linked elsewhere silently does nothing):
netlify status
# 3. Store it (the key never travels over HTTP; it is set via the CLI):
netlify blobs:set trip-planner-assist config '{"geminiKeyV2":"<key>"}'
# Disable the shared assistant again:
netlify blobs:set trip-planner-assist config '{}'
```

With no key set the endpoint returns `503 not_configured` and the UI tells the
traveller to use Copy & paste or bring their own key ("Tier 1/2/3" is internal
shorthand only; the UI names the modes Free assistant / Copy & paste / My API
key, listed in that order). Tiers 1 and 2 need no setup.

Two failure modes look alike from the browser but are not: `503 not_configured`
means the key is missing from *this* project's store, while `502 upstream` means
the key was found and the upstream call failed: either Gemini rejected it (most
often a retired `GEMINI_MODEL` pin, see the note in `tp-assist.mjs`) or the call
outran the function's own upstream deadline (`ASSIST_UPSTREAM_TIMEOUT_MS`, 45s;
a plan-mode turn legitimately runs 8-14s, so this only fires on a genuinely hung
upstream). A `429` means a quota was hit, either this function's own daily
limits or Google's. The function logs the upstream status and body on an HTTP
error and the error name/message on a timeout or network failure; the key is
never logged.

**Google's free tier is the real ceiling, not our limiter.** Measured
2026-07-19 on a free key: `gemini-3.5-flash` allows 5 requests/minute and
250K tokens/minute, and the API refuses further calls once a
`generate_content_free_tier_requests` allowance of about 20 (apparently daily)
is spent. This function's own caps (10/client/hour, 30/client/day, 400/day
global, in `lib/tp-assist-quota.mjs`) are far above that, so on the free tier
travellers hit Google's wall first and see "at capacity". Check the real numbers
at https://aistudio.google.com/rate-limit; enabling billing on the Google Cloud
project raises the limits and costs fractions of a cent per turn.

## File structure

```
apps/trip-planner/
├── index.html            # App shell (shared site header/footer + app markup)
├── FINDINGS.md           # Engineering memory: invariants, traps, decisions.
│                         #   Read it (with this README) before working here.
├── manifest.webmanifest  # PWA manifest (installable, standalone)
├── sw.js                 # Service worker: network-first, offline fallback caches
├── css/styles.css        # All styles, scoped under the .trip-planner-app wrapper;
│                         #   page tokens and mode classes on body.tp-page
├── js/trip-logic.js      # Pure logic: dates, validation, coverage, stats, route,
│                         #   ICS builder, currency math, day cards, visa + doc guards,
│                         #   assistant reply parsing, action validation, prompt builders,
│                         #   booking-confirmation and .ics readers
├── js/app.js             # UI: rendering, modals, storage, geocoding, map, sync,
│                         #   share links, IndexedDB documents, weather, rates, assistant
├── data/airports.json    # 3,271 IATA airports (generated, committed, precached)
├── scripts/build-airports.mjs  # Rebuilds the above from OurAirports:
│                               #   npm run build:trip-planner:airports
├── tests/                # node:test suites. Domain (trip-logic.js): trip-logic,
│                         #   trip-logic-hardening, booking-extract, gpx-ics,
│                         #   day-share-spend, smart-defaults, food-drink,
│                         #   opening-hours, schedule-validity, place-resolution,
│                         #   canonical-coordinates, places-queue,
│                         #   discovery-replacement, assistant-canonical-identity,
│                         #   assistant-geo-regression, share-decode-bounds, and the
│                         #   audit-2026-08, audit-2026-08-22, audit-assistant,
│                         #   audit-data, audit-hours-beforeopen and qa-2026-08-19
│                         #   regressions. Service worker: sw-activate,
│                         #   sw-precache-completeness. app.js itself, booted in a
│                         #   fake DOM by app-harness.mjs: dialog-trip-pins,
│                         #   open-trip-device-local, shared-view-writes. Both:
│                         #   bulk-proposals (batch rules + one card's write),
│                         #   plan-states (planning state on every surface)
└── e2e/                  # browser E2E regression suites (headless Chromium via
                          #   the repo CDP harness): helpers.mjs + core, trips-sync,
                          #   share, views, ui, places, assistant, assistant-identity,
                          #   canonical-coordinates, schedule-slots, qa-fixes, pwa,
                          #   audit-2026-08, audit-fixes, bulk-proposals,
                          #   plan-states.
                          #   npm run test:trip-planner:e2e

netlify/functions/            # Server-side (unversioned): Tier 3 assistant + venue ratings
├── tp-assist.mjs             # Rate-limited Gemini proxy (origin guard, quota, no key leak,
│                             #   oversized-trip trimming, shared prompt imported from trip-logic)
├── lib/tp-assist-store.mjs   # Blob store handles (config + usage)
├── lib/tp-assist-quota.mjs   # Pure per-client / global daily quota math
├── tp-places.mjs             # Google Places ratings proxy (two-call strategy, owner-token tier)
├── lib/tp-places-lookup.mjs  # Resolve query (+ its area) -> place ID -> verified place; place-ID
│                             #   cache is 30d and AREA-KEYED, refusals 7d, no-match 7d;
│                             #   ratings/names/hours never cached; one billed Details
│                             #   call per PLACE per request, not per spelling
├── lib/tp-places-match.mjs   # The two gates: name confidence, and the wrong-branch
│                             #   geographic check (verifyArea) that both must pass
├── lib/tp-places-quota.mjs   # Compare-and-swap quota (public + separate owner buckets)
├── lib/tp-places-store.mjs   # Blob store handles (config + usage)
├── lib/blob-cas.mjs          # CAS usage accounting, shared by tp-places and tp-assist
└── tests/                    # node:test for the quota math, matching, handler guards,
                              #   and the full tp-assist handler path (blobs stubbed via
                              #   a node:module hook, see tp-assist-handler.test.mjs)
```

The Places ratings proxy is dormant until an owner writes a `placesKeyV2` (and,
optionally, an `ownerToken` for a higher personal rate tier) into the
`trip-planner-places` Blob, the same out-of-band way the assistant key is set
above. A key stored under the older `placesKey` name is deliberately not read
and the function answers `503 not_configured` (the field name is a version
gate, explained further down). Place IDs are cached 30 days **per area** (see below), and a REFUSAL is
remembered for 7 days beside the ID it refused, so a candidate the gates have
already rejected is never re-bought. Names, ratings, review counts, addresses
and hours are never cached at all, because Google's terms grant no caching
permission for them: ToS 3.2.3(b) forbids caching Google Maps Content except as
the Service Specific Terms allow, SST 14.3 allows exactly one thing for Places
(latitude/longitude, up to 30 consecutive calendar days - we hold 29, see
below), and SST A.3 allows the place ID indefinitely.
Re-derived field by field against the live terms on 2026-09-06; the field table
and the reasoning are in `FINDINGS.md`. **This is not a tuning knob** - there is
no rating TTL to find, and the layers that CAN be tuned are the place ID, the
no-match and the refusal, none of which holds any Google content.

### How a place recommendation is verified (and why it has to be)

Everything below exists because of one class of failure: **a real business name
does not identify a real place.** Every chain shares a name with dozens of
branches on other continents, so a text search for "Royce Chocolate" answers
with the flagship, not with the one on the traveller's day. On 2026-08-27 that
produced a Tokyo recommendation linked to a shop in Hokkaido, wearing that
shop's rating, that shop's Maps link and a distance chip reading 809 km.

**One identity, resolved once.** `placeLookupFor(item, ctx)` in trip-logic.js is
the only thing allowed to answer "which place is this row about". It takes an
item OR a proposal's fields - the same shape either way - and returns
`{ query, area, key }`. The recommendation card, its rating chip, its Maps link,
its opening-hours line, its distance chip, the itinerary row it becomes and the
Days-view row all read that one function, so no two surfaces can disagree about
which place they are describing. (They used to: the card keyed its rating on the
model's raw `mapsQuery` and its hours on a query derived from the title, and the
saved row derived a third. That is how a card could say "No rating match" while
the agenda row beside it showed a rating.)

**The area is part of the identity.** The cache key is
`normalized query + '@' + area token`, and the area travels to the server with
every lookup. So "Takashimaya" on a Kyoto day and "Takashimaya" on a Tokyo day
are two questions, two cache entries and two answers - never one shared entry
whose single answer is wrong for one of them. The area is taken from the
strongest thing available, in order: the recommendation's own `location`, then
the itinerary day's city (`dayMorningCity`), plus that city's cached coordinate
when the app has geocoded it. The geocode read is cache-only and never touches
the network.

**Three gates upstream, all mandatory** (`lib/tp-places-match.mjs`):

| gate | question | on failure |
| --- | --- | --- |
| `matchConfidence` | is this the same **business**? | `no_match / low_confidence` |
| `typeMismatch` | is it the same **kind of thing**? | `no_match / type_mismatch` |

`matchConfidence` also refuses a **chain sibling**: when the returned name and the query EACH carry an identifying word the other lacks (`Coral Lagoon Hotel -SEASIDE- Kata Beach` against the same chain's `-SUN-` property 350 m up the same beach), they are two businesses rather than one described at two lengths, and no geographic check can separate neighbours. One-sided extras still pass (`Nabezo Shinjuku` -> `Nabezo Shinjuku Sanchome`), and the query's own city is excluded from that judgement, because a `mapsQuery` carries the city as a search HINT rather than as part of the name - which is what keeps `Royce' Chocolate Tokyo Station` a question for the GEOGRAPHIC gate below rather than the name one. A query word the candidate's own address contains (`Ao Nang` in `Growth Club Ao Nang Krabi`) is excluded the same way, on the query side only. A Google name with a tagline after a spaced separator (`growth club - ice bath & sauna`) is matched on the part before it when the query names all of that part's words; the sibling check still reads the whole name first. A word split differently on the two sides (`Hamamatsucho` / Google's `Hamamatsu-cho`) is one word: adjacent tokens that spell a token of the other side are merged before any of this, and `by` is a connector, not a name word (`... by BCH`). The area's own hierarchy counts as a hint too: the client sends `areaNames`, the larger areas its Nominatim geocode recorded for the row's city (`Ao Nang` -> `Mueang Krabi District`, `Krabi Province`) plus the day's city, because Google may return a place's district and province in the local script even in English (Growth Club's come back in Thai), so its address cannot confirm them. They are never sent to Google, are not part of the cache key, and change the refusal signature (as a hash) so an earlier refusal is re-judged.
| `verifyArea` | is it the branch in **this itinerary's area**? | `no_match / wrong_area` |

`typeMismatch` is what stops **proximity deciding identity**. Asked for
"Maya Bay" - a beach 7 km offshore, boat access only - Text Search answered with
`Maya Bay Tours`, a booking desk 100 m from the hotel, and every other gate
agreed: the desk's name CONTAINS the query (so the name score is 1.00) and the
desk really is nearer. It refuses on three kinds of positive evidence and is
silent without them: the place's name advertises a **trade** the query never
asked for (`tours`, `tickets`, `booking`, `agency`, ...); Google's own
`primaryType` says the place IS a broker and the query never asked for one; or
the place's kind contradicts the itinerary's own **meal slot** (a beach offered
as the 08:00 breakfast). The meal slot is the only expectation read, and
deliberately so - deriving one from words in the query deletes `The Mango
Garden`, `Temple Bar` and `Long Beach Resort`, which is the failure this whole
subsystem exists to prevent.

`verifyArea` compares the resolved place's coordinates to the expected point
(`AREA_MAX_KM`, 150 km - a wrong-continent gate, not a walking-distance one:
Yokohama still counts as Tokyo-area, Hokkaido does not) and falls back to
looking for the expected city or country in the place's address and address
components when the trip has no coordinate for its city yet. When neither is
available the result is reported as **unchecked**, never as verified.

**A missing locality name is not evidence** (fixed 2026-09-05). The address
fallback may CONFIRM a branch; it may not refuse one. The itinerary's city is a
name a human wrote - "Railay Beach", "Kata Beach", "Ko Phi Phi" - while Google
addresses the same venue administratively ("Ao Nang, Mueang Krabi District,
Krabi"), and beaches, resort strips and islands are not administrative units. So
a locality that is absent from the address returns `city_unconfirmed`
(`ok: true, checked: false`), and only a **country** that is genuinely absent
refuses (`country_mismatch`). Refusing on the locality made the assistant answer
whole destinations with "I could not verify any places", while the rejected
venues scored 1.00 on the name gate. Because the coordinate branch is the one
that catches a wrong branch, the client now geocodes the day's city
(`warmAreaPoints`) BEFORE verifying a discovery batch, so `basis: 'point'` is
the normal case rather than whatever happened to be in a cache-only lookup.

**The anchor has to be trustworthy, or there must be no anchor** (fixed
2026-09-05). The coordinate branch above is only as good as the point it is
given, and the point comes from Nominatim, which answers "Ko Phi Phi" with an
islet in **Trat Province, 570 km away**. Measured against that, every real venue
on the island is correctly outside the 150 km radius, so the gate refused all of
them and a dense tourist destination came back with no restaurants. A wrong
anchor does not reject the wrong venues - it rejects every venue.

The app had already scored that geocode `low` (`classifyGeoMatch`) and was not
reading the score. Two rules now separate the two jobs a centroid does:

- as a **fallback** ("draw this row roughly here") any answer will do, and
  `cityPoint` is unchanged - Kata Beach and Railay Beach both score `low` and
  both have correct coordinates, so gating this would strip their chips.
- as **evidence** ("refuse this resolved place") only a `confident` geocode
  counts. `cityAnchor` is the one every rejecting caller reads: the area gate,
  the Photon venue-point check, and the persisted-record sanity check.

`areaAnchorFor` (trip-logic, pure, with injected cache readers so node can test
it) picks the anchor in this order: **the day's host stay's own doorstep**, then
a vouched-for city centroid, then the stay's city, then nothing. The hotel is
first because the traveller chose it and it is a building rather than a
polygon's middle; "nothing" is a real answer that resolves the place and shows
its rating, which is strictly better than a fabricated verdict that discards it.

The day's stay is resolved **before** the candidates it anchors (fixed
2026-09-06). A candidate lookup bakes the anchor into its own area at the moment
it is built, so an anchor that lands a second later is one nobody used - and on
the first assistant turn of a session the hotel's own row lookup is racing the
candidate batch. Without that ordering a Ko Phi Phi day ran the gate with no
anchor at all, and a same-named venue 150 km inland passed on its address text
alone: it showed up as a breakfast option wearing a ~94 mi distance chip.

**The search itself is constrained.** `places:searchText` is called with a
`locationBias` circle around the expected point. That is a request parameter,
not a field-mask entry, so it changes neither the SKU nor the price. A candidate
the gate rejects earns exactly **one** retry: the city is spelled into the query
and the search becomes a `locationRestriction` rectangle, which Google cannot
answer from outside. Two wrong answers end the question - the recommendation
comes back unresolved rather than being resolved wrongly.

**Nothing about a place comes from the model.** The assistant proposes *which*
place to consider and supplies the geography needed to find it (`location` = the
city, `mapsQuery` = branch + neighbourhood + city). The rating, review count,
opening hours, coordinates, place ID and Google Maps URL are all resolved
deterministically by tp-places; the prompt (`ASSIST_PLACE_FACTS`) forbids the
model asserting any of them.

**What gets persisted.** Add to trip does not re-resolve; it *keeps* what the
card resolved, as `item.place`:

```js
{ id: '<google place id>', lat, lon, at: <ms>, city: '<verified against>' }
```

Only a **verified** resolution is ever written (`placeRecordFrom` refuses the
rest), and every read and write goes through `normalizePlaceRecord`, which drops
a record with no ID, drops coordinates older than the 29 days we hold them for,
and drops a point that does not agree with the item's own city. The
combination `title: "Royce Tokyo Station"` + Hokkaido coordinates is therefore
not storable. Deliberately **not** persisted: the display name, the rating, the
review count and the opening hours - Google's terms permit storing the place ID
(indefinitely) and lat/long (30 calendar days, which we hold as 29x24h so the span can never cover thirty-one dates) and nothing else. The Maps URL is rebuilt
from the ID (`.../maps/place/?q=place_id:<id>`) rather than kept, so it can
never point at a branch other than the one that was resolved. The record travels
with share links and sync for the same reason it is stored at all: so the far
side links at the same entity instead of re-searching a name.

**One sentence per state**, so no surface claims more (or less) than it knows.
`placeStateLabel` (trip-logic) owns the wording, which is why a test can pin it:

| what happened | the slot says | the link says |
| --- | --- | --- |
| resolved, and Google has a rating | the rating chip - and the chip IS the link | (the chip replaces it) |
| resolved, Google has no stars yet | `No rating yet` | Open on Google Maps |
| a real business, in another city | `Different city` | Verify on Google Maps |
| a real business of the wrong kind (a tour desk named after the place) | `Different kind of place` | Verify on Google Maps |
| rated, but with no link we may show it with | `Rating unavailable` | Verify on Google Maps |
| Google returned a place, but its name is too different to be sure | `No close match on Google` | Verify on Google Maps |
| Google Maps search returned nothing | `Not found on Google` | Verify on Google Maps |
| the row names a kind of place, so nothing was looked up | `Too general to look up` | Verify on Google Maps |

The first three rows all mean the place WAS identified, and the row's saved
place ID says so - which is why a resolved place never reads as "not found",
however much metadata is missing. "No rating match" used to be printed for
every row below the first, including next to a Google Maps link that opened
exactly the right restaurant.

**A search URL is not a place.** `google.com/maps/search/?api=1&query=...`
always "works" when clicked, which is exactly why it was mistaken for a verified
match. It is the fallback navigation link and nothing more: an unresolved
recommendation keeps it, shows "Verify on Google Maps", and gets **no** rating,
distance or hours. A resolved one links at the place ID and says "Open on Google
Maps" - the two states cannot coexist.

**Categories are metadata, never title text.** The contract asks the model for
four literal title prefixes (`Breakfast: `, `Lunch: `, `Dinner: `, `Drinks: `),
and a model generalises: it invented `Shopping: ` and the app rendered it
verbatim. `cleanAssistTitle` now runs at the single validation boundary
(`sanitizeActionFields`): a prefix the app has a category for becomes
`item.meal` (the MEAL_META vocabulary, so `Snack: `, `Cafe: `, `Dessert: ` all
land somewhere real), a prefix from the closed unsupported list
(`Shopping: `, `Entertainment: `, `Sightseeing: `, `Evening: `, ...) is dropped,
and anything that is not a category word is left exactly as written - so
`teamLab: Borderless` and `Tokyo: A Walking Day` are untouched. The card then
shows the venue's name as its title and the kind on its meta line
("Drinks · Fri 31 Dec · 8:00 PM"), which is the same split the itinerary row
already uses (clean title + meal icon).

**The edit modal does not hunt for a venue.** Opening "Edit item" focuses no
field - `openOverlay` has already focused the dialog, so the Tab trap and the
screen-reader announcement are intact and the first Tab reaches the first field.
A NEW item still focuses its first useful field. Any programmatic focus goes
through `focusQuiet()`, which the place combobox recognises and does not search
for: a human clicking into a filled venue field is asking to see the matches,
the app moving the cursor is not. An edit that does not change the title or the
city keeps the item's resolved place exactly as it was.

**One URL for one place.** The rating chip, the card's Maps link and the
itinerary row all render `placeEntryUrl(entry)`, which prefers the place ID
(`/maps/place/?q=place_id:<id>`) and falls back to Google's `googleMapsUri`. The
ID wins because it is the form that is always available: a row rendering from
its saved record has the ID and, by Google's caching terms, cannot have kept the
URI.

**The retry costs a slot, so the batch reserves one.** `billableMax` is the
number of billable queries PLUS bounded headroom (`retryHeadroom`, capped at 4).
Without it a single-recommendation batch could never afford its own retry - the
first lookup had taken the only slot - and the rescue was dead code. The
headroom is an upper bound: every unspent slot is released in the same request.

### Discovery: a "find me places" answer contains only verified places

The verification above makes an unverifiable recommendation SAFE. For a
discovery turn it also has to make it ABSENT: the traveller asked for three
places, and a card for a venue the model may have invented is not one of the
three.

**Which turn is which comes from the traveller's own words**, not the model's
output - `assistDiscoveryIntent(text)` reads their message, which is ours, is
available before the reply lands, and cannot be hallucinated:

| | |
| --- | --- |
| **Discovery** - "find me 3 good places for nama chocolate" | they named nothing, so an unverifiable candidate is the model's invention. Reject it, replace it, show only verified places. |
| **Explicit place** - "add Royce Tokyo Station at 2pm" | they named it. Their words are the answer; keep them, marked unverified. |

`renderAssistAnswer` therefore has two shapes. An ordinary turn renders
immediately as before. A discovery turn with no place to look up (only edits,
removals or travel legs, e.g. a pasted edit reply after a guided request on the
Copy & paste tier) also renders immediately: prose as written, one card each.
Any other discovery turn holds the answer back behind one muted
"Checking these places..." line while `verifyDiscoveryProposals` runs:

0. geocode the day's city if it is not cached, so the geographic gate has a
   coordinate to judge with rather than an administrative name;
1. resolve every place-type candidate and wait (`DISCOVERY_WAIT_MS`, 12s);
2. keep the ones the server **resolved**, drop the rest;
3. if fewer than asked for, ask the PROVIDER for replacements - not the model;
4. verify those too, dedupe **by place identity**, rank, render.

**RESOLVED and VERIFIED are different questions**, and conflating them is what
emptied the answers. `isResolvedEntry` means Google returned a real entity whose
name the query accounts for - the anti-hallucination gate, and what decides
whether a place may be RECOMMENDED. `isVerifiedEntry` means the area was checked
and agreed - what decides whether a coordinate, a distance chip or a persisted
place record may be drawn, and it is exactly as strict as it ever was. A real
restaurant on a day whose city nothing could geocode is recommended without a
distance; a venue the model invented still comes back `not_found` /
`low_confidence` and is never substituted for.

**Replacement is deterministic.** `tp-places` has a `discover` mode: one free
`locationRestriction` search returns a page of candidate IDs, and each is
verified through the same `verifyArea` gate before it can be offered. The name
gate does NOT apply there and could not - nobody named these places, so
`matchConfidence("nama chocolate Tokyo", "Musee Du Chocolat")` is 0 by
construction. What replaces it is that the search itself cannot return outside
the area. A model turn was rejected as the replacement source: it costs a
request from the traveller's daily allowance, adds 8-14s, and produces another
name that might not exist either. The model's contribution is the search
*words* (`{"discovery":{"query":"nama chocolate","count":3}}`), which is the
one part of this it is genuinely good at.

**Bounded three ways**, all documented in trip-logic.js:

| bound | value | why |
| --- | --- | --- |
| `DISCOVERY_REPLACEMENT_ROUNDS` | 1 | a second pass asks the same restricted box the same question |
| `DISCOVERY_REPLACEMENTS_PER_ROUND` | 4 | billed Place Details per pass (the server caps it again at `DISCOVERY_DETAILS_MAX`) |
| `DISCOVERY_CANDIDATE_MAX` | 12 | total places one answer may look at, model-named and replacement together |

**Dedupe is by identity, never by display text** - two names for one place is
what this whole area is about. `placeIdentityOf` keys on the resolved place ID,
falling back to the area-aware lookup key. The `exclude` list sent to the
provider carries everything already offered AND already rejected, so a
replacement is never a place we just refused, and an excluded candidate is
never even fetched (looking costs $0.02).

**The prose is rebuilt around what survived.** `rebuildAssistProse` drops any
paragraph or list item that names a rejected venue and no surviving one,
corrects a count claim that is now wrong ("three excellent options" → "two"),
and returns an honest note when fewer verified than were asked for. A card
silently missing while the paragraph still recommends the place is worse than
showing the card - the traveller reads a confident recommendation and cannot
find what it refers to. A block naming both a kept and a rejected venue is
KEPT, because cutting it would take a good recommendation with it.

**Ranking** (`placeQualityScore`) weights a rating by the log of its review
count, so a 4.9 from six people does not outrank a 4.4 from three thousand,
with proximity breaking ties. Proposals carrying distinct start times are a
SCHEDULE and keep their clock order; ranking only applies within a tie.

**When a place cannot be verified**, what happens depends on who named it. In a
DISCOVERY answer it is dropped and replaced (above). Everywhere else - a place
the traveller named, a manual add, an edit - the recommendation is shown
unresolved rather than resolved wrongly: no rating, no distance chip, no hours
line, and a plain Google Maps search link. In a pick-one set it is also excluded
from every badge, so the traveller is choosing between the verified options.

**Debugging a resolution.** Client-side: `localStorage.setItem('trip-planner:debug','places')`
or `?tpdebug=places`, and every batch, rejected point and persisted record is
logged to the console. Server-side: set `TP_PLACES_DEBUG=1` and each decision
lands in the function log as one JSON line - the query, the expected area, the
candidate's name/address/coordinates, the verdict and why. Neither logs a key or
a client identifier, and neither is on by default.

### How a rating gets onto a row (and the opening hours with it)

**Google ratings are strictly opt-in (owner, 2026-11-30).** A rating is
requested from Google, and shown, only after the traveller asks for it for
that place: `☆ Check rating` on an itinerary row, the confirmed `Load all
Google ratings`, the confirmed `📍 Locate this day's places` in a Days card's
`⋯` menu (the same bulk load scoped to that card's rows, with the count, the
lookups left and, when the batch settles, one toast per day of what came back, even when several days run at once; a batch for a trip the traveller has since left is dropped silently), or
`☆ Check rating` on an assistant card (or the item form's
picked hotel). Every other lookup - resolving a stay's position, the
assistant's and Review-one-by-one cards, discovery, the import's opening-hours
check - sends no `ratings` flag, and `tp-places` then asks Place Details for
the same fields WITHOUT `rating` and `userRatingCount` (`detailsMaskFor`) and
answers with `ratingIncluded: false`. The client caches that as a resolved
place with `rated: false`; an explicit request for the same place is sent
again WITH the rating (`createPlacesQueue`, `knownRated`), including when the
rating-free lookup is still in flight. The price per lookup does not move: the
opening-hours fields are the same Place Details Enterprise SKU as the rating,
and a request bills once at its highest SKU, so a place first resolved
without a rating and then rated costs two lookups instead of one. Rows and
cards keep separate consent (`rowRatingAsked`, `cardRatingAsked`): a rating
checked on a Days row is not painted on an import card unasked, nor the
reverse, and the rated/popular badges on a pick-one set judge only the stars
the traveller asked for on those cards.

One queue owns every billed request (`createPlacesQueue` in trip-logic.js):

- **Itinerary ratings are on demand, one place at a time.** Opening Timeline
  or Days, scrolling, switching views, expanding a group and every re-render
  make no Places request for a row. Each row with a Maps place carries a quiet
  `☆ Check rating` beside its `Google Maps` link; pressing it looks up that one
  place (urgent lane) and the link becomes `Google Maps · ⭐ 4.4 (552)`. Its
  states are derived from the queue and the session cache every time
  (`rowRatingState`): `⭐ Loading…` (disabled), loaded (the button hides, the
  link carries the rating), a settled no-star answer (`No rating yet`, `No
  rating match`, inert), `Rating unavailable` (Google did not answer; the
  queue parks it 10 minutes, press again later) and `Rating unavailable (quota
  limit)`. The same place on several rows, in either view, is one lookup and
  one cached answer, and a rating the itinerary asked for is painted on every
  row of that place for free. A place the session resolved without a rating
  (a stay anchor, a card) keeps its upgraded Maps link and its hours and still
  offers `☆ Check rating`.
- **Bulk is a confirmed, one-shot option.** The toolbar's `⭐ Load all Google
  ratings` (beside the view tabs, hidden on the Map and on an empty plan)
  gathers every place in the view showing that is not already loaded,
  settled or in flight, deduplicated by place, and asks first: "Load Google
  ratings for all places in this view? This looks up N places on Google at
  once ... monthly quota ... You can load ratings individually instead", with
  `Cancel` and `Load all ratings (N)`. Cancel sends nothing. As it opens it
  asks the ratings function how many lookups this browser could make right
  now (a read-only `{ budget: true }` POST, answered by `lookupsLeft` across
  every bucket), and a second line reads `Google lookups left right now: 412.
  This would use 26 of them.`; in amber when fewer are left than the view
  needs (`Only about 3 of these 5 would load ...`), and with none left the
  confirm button is disabled and the line says when it refills. It is not a
  mode: rows drawn later ask for nothing until asked. While ITS lookups are in
  flight it reads `Loading ratings…` (a slow single click never locks it),
  and once every place in the view has its answer it becomes a green, inert
  `✓ All ratings loaded`.
- **A quota 429 is never retried for a row.** The queue still parks on a 429
  for explicit assistant verification, but every row lookup the traveller
  asked for that is still waiting is withdrawn (`createPlacesQueue().drop`)
  and reads `Rating unavailable (quota limit)`; a click while the quota is out
  sends nothing, and the bulk button reads `Ratings paused (quota limit)`.
- **What rides with a lookup:** its Days-view opening hours and its
  Places-grade coordinates come in the same billed response, rated or not, so
  they appear once that place is resolved (or already held by the session). A
  saved place record and the free Photon fallback still locate rows either
  way. The assistant's cards and the hotel picker resolve their places at
  once, without a rating.
- **Stays never spend Google quota on load.** A stay with a missing or expired
  point uses the existing safe location ladder: saved points, manual/OSM
  points and the free gated Photon fallback. Otherwise it remains unlocated
  until the traveller uses Place locations or explicitly requests a Google
  lookup. A location-only lookup never makes an unasked rating control show
  Loading or a no-rating result; an explicitly asked rating reports quota
  refusal rather than remaining in Loading.
- **Assistant candidate cards are resolved at once, without ratings:** their
  distance chips, hours gate and Add to trip need the place, not its stars.
  Each card offers `☆ Check rating` (the row control's wording and style,
  `data-act="check-rating"`); the `⭐ Highest rated` and `🔥 Most popular`
  badges appear only once at least two candidates of a set were checked.
  There is deliberately no background sweep of the trip.
- **A venue is reserved the moment it is planned**, not when its batch reaches
  the wire, so no number of re-renders, view switches or scrolls can put the
  same venue on the wire twice.
- **Batches are capped at 12** (the server's limit) and at most 2 are in flight
  at once, so a large trip arrives progressively instead of as a burst.
- **The session cache is the whole cache** for anything Google owns. Results
  live in memory for the life of the page and are never written anywhere;
  Timeline, Days, the stay picker and the assistant all read the same one, so
  switching views or trips repaints for free. It is also what makes a Google
  outage survivable: an `unavailable` result is never written to it, so a rating
  already on screen stays on screen, and a lookup that has never succeeded shows
  nothing rather than a fabricated star.
- **One billed call per PLACE, not per spelling.** A day plan names the same
  venue in several voices, and the free ID search maps them all onto one place
  ID. `resolveQueries` shares a single in-flight Place Details request per place
  ID for the length of a request, so three spellings cost one $0.02 call instead
  of three. Each query is still judged separately against the shared response -
  the gates read the query text and the meal slot, not just the place.
- **A refusal is remembered, so it is only paid for once.** A candidate the
  gates reject (wrong branch, different business, wrong kind of place) used to
  leave its rejected place ID in the cache and nothing else, so every later
  request fetched Details for it again, paid again, and refused it again for
  thirty days. The verdict now rides in the same entry for 7 days, keyed by a
  signature of the inputs the cache key does not carry (the meal slot, the exact
  anchor and radius) plus `JUDGE_VERSION` - **bump that constant whenever a gate
  changes its mind**, and every stored verdict retires on deploy. Forgetting is
  not possible: `netlify/functions/tests/tp-places-judge-version.test.mjs`
  hashes the gate sources (ignoring comments) and fails with instructions if
  they change.
- **Opening hours ride the same response.** `regularOpeningHours` and
  `currentOpeningHours` are Place Details Enterprise fields - the same SKU as
  the rating - so they are in both masks and the price of a lookup does not
  move. One response feeds the coordinates, the Days-view hours line, the
  assistant's closed-venue check and, when asked for, the rating chip;
  nothing about hours ever makes a second request, and a view switch repaints
  hours from the session cache like everything else. Like the rating, hours
  have no caching exception in Google's terms, so they are never persisted
  anywhere - the session cache is their whole life.
- **What the hours say, and when they are asked (2026-12-09).** The weekly
  pattern (`regularOpeningHours`) is the regular hours; the dated table
  (`currentOpeningHours`, today plus six days) beats it for the dates it
  covers; Google's `specialDays` (kept as `hours.exceptional`) marks a date a
  holiday or an event may change, and such a date is judged by its dated hours
  alone: no dated opening is a confirmed closure ("Closed that day (holiday or
  event)"), a dated opening outside the regular hours is open, and a flagged
  date with no dated hours at all is unknown ("Holiday hours unknown · verify
  before going"), never closed and never the weekly pattern. Lines and
  refusals on such a date say "Holiday hours" / "special hours". Hours this
  page fetched more than 24 hours ago (`HOURS_FRESH_MS`) read as unverified
  ("Hours unverified · last checked over a day ago") and gate nothing; a
  failed or refused lookup is unverified too. An assistant UPDATE is judged
  only when it changes what the hours judge (venue: title, Maps search,
  place; kind: type, Food & Drink kind; date; start time;
  `hoursSchedulingChanged`): a change to the notes, the price, the cost note
  or the end time is never refused or held for hours, alone or in a batch,
  and the Days view keeps showing any warning the item already had. A
  scheduling update the hours refuse asks, with **Keep this time** (applies
  it and stores `hoursOverride: { date, time, venue }` on the item, so the
  same visit is not asked about again; the Days line then ends "· kept by
  you") and **Edit the item**. An assistant ADD the hours refuse stays
  refused (**Edit time & add myself** only). A batch leaves a refused
  scheduling update as a card with the reason ("Google Maps lists it as
  closed at 11:30 PM (its regular hours)"), and an update that would change
  nothing as a card that says so, so "Applied N changes" counts only items
  that changed.
- **A 429 parks the queue, it does not empty it.** The response says which
  bucket rejected the batch and when it refills (`scope` + `resetAt` +
  `Retry-After`), the queue waits exactly that long and then serves the same
  venues. Retries are bounded, and a rejection that will not clear for hours is
  not re-asked every few seconds. The owner tier names its OWN buckets
  (`owner_day`, `owner_month`) rather than the public tier's: it spends against
  separate counters, so reporting `global_day` for an owner rejection pointed
  diagnosis at a pool that still had room.
- **Degrading is quiet.** A venue with no rating is an ordinary `Google Maps`
  link, exactly as it looks when no key is configured. If the allowance is gone
  for long enough to matter, the app says so once in a toast rather than putting
  an error badge on forty rows, and the toast names WHICH allowance ran out:
  an hourly or daily cap refills within the day, and only a monthly rejection
  means ratings are gone until the billing month turns.

### Schedule validity: what a slot may be filled with

A recommendation has to pass two independent gates before it can occupy a slot,
and they answer different questions:

| gate | question | where |
| --- | --- | --- |
| identity | is this the real Google place, in the right area, of the right kind? | server (`resolutionConfidence`, `verifyArea`, `typeMismatch`) |
| schedule | can it be used at the hour proposed for it? | `candidateScheduleTier` (client and server, one function) |

The second gate is why an 08:00 breakfast is never filled with a restaurant
that opens at 10:30. Three answers, and the middle one carries its weight:

- **open** - verified hours cover the proposed time with the slot's whole
  planned sitting left (breakfast 45 min, brunch and dinner 60, lunch 45,
  drinks 45, museum 60, gallery 45, cafe/snack/shop 30, 45 otherwise). A normal
  recommendation.
- **hours unknown** - a real place Google has no hours for (or a lookup that
  could not run). Never treated as open and never as closed: it may fill a slot
  only behind every confirmed-open candidate, and its card says
  `Hours unavailable · verify before going`. This is what keeps a beach, a
  viewpoint or a trailhead - none of which have business hours - from being
  deleted by an hours check.
- **verified closed** - the hours refuse the time. Ineligible for that slot, and
  **replaced rather than shown**.

A candidate that is open is not automatically appropriate, so the slot's own
meal kind is a ranking term too, on the evidence of Google's Places **type**
rather than of words in a venue's name: a breakfast slot prefers a place typed
`breakfast_restaurant`, `bakery` or `cafe` over an equally open `steak_house`,
and a dinner slot prefers the steakhouse. It is a nudge, not a filter. A
`restaurant` with a broad menu (and a place with no type at all) is never
demoted, nothing is excluded, and the nudge is sized to turn over a close call
and lose a clear one: a 4.6 brunch place takes an 08:00 slot from a 4.8
steakhouse, while a 4.9 institution keeps it from a 3.9 bakery.

When a slot loses a candidate this way, the app goes and finds another one: a
category search for that slot's own kind (`breakfast restaurant Ao Nang`,
`bar Tokyo`, `tourist attraction Krabi`) in the day's area, with the slot's
date, time and sitting length attached so the endpoint skips venues that are
shut then and keeps walking its (free) results page. Everything that comes back
goes through both gates again. The search is bounded: one round per slot, at
most 4 replacements in it, at most 6 replacement candidates and 3 searches for
a whole reply, and a scheduled search may spend at most 6 Place Details calls
looking past closed venues. A slot whose candidates are merely hours-unknown
buys nothing - nothing was learned against them.

A guided **Plan my day** request is treated as a discovery request whatever
words it happens to contain: the picker's answers travel to the pipeline as a
structured contract (the day, the first-stop hour, the return hour, which meals,
how many options each), not only as prose for the model. That contract is also
enforced: the day's first planned stop is pulled to the hour the traveller asked
for, before any venue is looked at, so a closed restaurant can never become a
reason to move an 08:00 (travel to the first stop is exempt - the request says
"with any travel to it before that time"). If a slot still cannot be filled, the
answer says so in its own words ("I could confirm one breakfast place open at
8:00 AM, not three") rather than quietly showing fewer cards, and that sentence
is kept distinct from "the lookup could not run at all".

A guided plan that comes back as prose with **no items at all** is treated as
the broken answer it is, rather than rendered as a paragraph over an empty
panel: the app asks the model once for the missing block (nothing appears in
the transcript, the typing indicator simply stays up), and if that also comes
back empty it says so plainly instead of leaving a promise on screen. This is
only ever applied to the guided planner, whose contract the app holds as data;
a free-form answer with no actions is an ordinary answer.

The older protections are all still in place as defence in depth for anything
that reaches a card another way: the red/amber demotion, exclusion from the
winner badges, and the accept refusal that will not write a known-closed venue
to the trip.

### The monthly budget (why ratings can stop, on purpose)

A rating is a Place Details Enterprise call: **1,000 free per calendar month
per Google project, then $0.02 each**. `MONTHLY_BUDGET` in
`lib/tp-places-quota.mjs` is a single **850-call ceiling shared by every tier**,
so owner and public traffic draw on one pot and cannot add up to a bill between
them. It is enforced inside the same atomic reservation the rest of the quota
uses, before any call to Google, and it resets at 08:00Z on the 1st (never
earlier than Google's own reset).

850 rather than 1,000 because our counter is not provably equal to Google's
billed number - see FINDINGS for the August 2026 reconciliation - so 15% is
held back. At the ceiling the cost is $0.00.

When it is exhausted the endpoint answers `429 {scope:"free_month"}` with
`Retry-After`; the client parks for the rest of the month, every row keeps its
plain `Google Maps` link, and the traveller is told once. Check where the month
stands with an owner-gated status read:

```
curl -s -H "X-TP-Owner-Token: <token>" -H "Origin: https://shevato.com" \
  "https://shevato.com/.netlify/functions/tp-places?status=1"
```

The monthly budget counts MONEY. The per-client and per-network caps (60 an
hour and 120 a day each, public tier) count upstream WORK, and a Text Search is
work even though Google bills it at $0.00: a lookup or a discovery request whose
search finds nothing gives its unused slots back to the budget but keeps one
slot on the caller's hourly and daily counters, so it cannot be repeated without
limit. A billed lookup takes one slot on each, never two, and a lookup answered
entirely from the place-id cache costs nothing at all.
`netlify/functions/tests/tp-places-handler-accounting.test.mjs` pins this
through the real handler for both the named and the discovery path.

Local `netlify dev` will NOT spend against the real card on a key alone: it also
needs `TP_PLACES_ALLOW_LOCAL_SPEND=1`, and the production key is no longer in
`.env` at all. For paid local testing, create a SEPARATE dev key in Google Cloud
restricted to `places.googleapis.com`.

**The credential lives in exactly one place**: the `trip-planner-places` config
blob, under `placesKeyV2`. The field name is a version gate - every function
version deployed before that field existed reads `placesKey`, so old Netlify
deploy permalinks (which stay live forever and would otherwise run pre-guard
code against the live blob) resolve nothing and answer 503. Google also enforces
a **500/day** cap on `GetPlaceRequest` for the whole project, which bounds any
path that somehow avoids the guard.

## Tests

Three layers, lowest appropriate layer wins:

```
npm run test:trip-planner        # unit/domain: node --test against trip-logic.js, and
                                 #   against app.js itself via tests/app-harness.mjs
npm run test:trip-planner:e2e    # browser E2E: headless Chromium over the real app
npm run test:trip-planner:e2e:headed   # same, in a visible browser for debugging
```

Every external origin this app fetches (Nominatim, all three Open-Meteo hosts,
Photon, Frankfurter, GitHub raw, OpenAI, Gemini) also has to be listed in
`connect-src` in the repo-root `netlify.toml`, which is the only place the
site's CSP is defined. `tests/static/csp-connect-src.test.mjs` (part of the
root `npm test`) parses that header and fails if one is missing, because the
policy is Report-Only and a missing origin otherwise costs nothing but a
console warning nobody reads. See FINDINGS "Every provider origin has to be in
the site CSP".

Pure-logic tests via `node --test` against `js/trip-logic.js` (dual-exposed as
`window.TripLogic` and a CommonJS module). No installs, no config.
`tests/smart-defaults.test.js` owns the automation layer: what a blank form
derives (`newItemCity` / `newItemDate` / `newItemType` / `newItemDefaults` /
`stayDatesFrom` / `flightOriginCode`), the two prefilled warning fixes
(`transportPrefillForGap`, `stayPrefillForGap` with a trip), and the venue
picker's ranking and class allowlist - including the invariant that every key
excluded on the wire is one the class list rejects anyway, so an exclusion can
never quietly hide a row a traveller could have picked. The Tier 3
function's quota math and request guards have their own suite (run by the root
`npm test`, or on their own with `npm run test:tp-assist-quota`), and
`tp-assist-handler.test.mjs` drives the handler's blob/quota/upstream steps
end-to-end locally by redirecting `@netlify/blobs` to an in-memory CAS stub
through a `node:module` register() hook (no Netlify context needed).

`tests/audit-2026-08.test.js` owns the pure-logic findings of the 2026-08-22
site-wide audit: the date CLUSTER that `tripStats` anchors its rendered span
on (so an item typed a year early is the one named as the outlier, instead of
becoming the trip), the ferry distance ceiling and geocoder-driven island
detection, the unverified-rail badge rule and the same-point route guard.
Its browser half is `e2e/audit-2026-08.mjs`, which pins the cross-tab undo
contract (two pages), the documents-survive-undo window (IndexedDB-seeded),
`repairTrips` coercion, duplicate-name and focus behaviour in the trip
dialog, seeded axe scans of the open trip menu / assistant panel / Route and
Visa dialogs at 1280 and 390, the offline-Map wording, the phone toolbar and
one-tap stay expansion, per-day subtotals, shift validation, post-save focus,
and the assistant / exchange-rate failure wording.

Bulk approval of the assistant's suggestions has both halves:
`tests/bulk-proposals.test.mjs` pins the batch rules in trip-logic (which items
a batch may touch, conflicts, stale items, the word diff) against the rule
written out in the test, and one card's write through the harness (field diff,
storage full, an item edited after its card was drawn);
`e2e/bulk-proposals.mjs` drives the bar itself: updates only with protected
items, mixed adds/updates/removes with Apply selected, conflicts and every
dismissal, stale and deleted targets from a second tab, storage full, repeated
presses, a trip switch, a calendar file in the booking reader (and its trip
deleted under the open dialog), a 320-card reply at 390 px with one undo, and
(block L) Chromium's REAL quota: an origin filled to its limit, 40 updates of
4,600-character notes with every Photon request held, room taken only from
derivable caches, a refusal when none is left, and the retry after room frees.
`tests/storage-room.test.mjs` pins the write itself against a modelled
character budget: which caches go and in what order, nothing else touched
(the geocode and venue stores included),
non-quota errors named, the cache lists held to the code that owns each key,
and the real `sync-immediate.js` forwarding nothing for a refused write; it
also pins the dead stores and retired tools' keys dropped at boot (by
exact name, idempotent, every other key kept whole, no source file still using
one) and the typical-weather cap.
`tests/cross-app-storage.test.mjs` runs the real FPL Planner client and this
app on ONE storage with Chromium's quota and the owner's measured mix of other
apps' data: a season of FPL visits between trip edits, an old FPL client's
2M with a full origin and a 28-update long-notes import, 50 switches between
the apps, and a genuinely full origin.
`tests/picked-places.test.mjs` holds picks to surviving both stores' caps, the
venue store's 29-day expiry, a later automatic answer for the same place, a
reload, and quota recovery that succeeds or fails, and `e2e/ui.mjs` blocks H
and V check a real pick is stored marked.
Set `TP_BULK_SHOTS=<dir>` to keep its desktop and phone screenshots.

The planning state has both halves too: `tests/plan-states.test.mjs` pins the
rules (route, money, warnings, ICS, CSV, share and assistant projections, the
agenda import) against values written out by hand, and drives the shipped
app.js for the toggles, the form, the filter, repair on load, JSON export and
import, a share link, a sync delivery, and the previous production build
booting on the new fields; `e2e/plan-states.mjs` clicks the Days and Timeline
toggles at 1280 and 390 and reads back the route, the Google Maps day route,
the money, the issues panel, the form, bulk "No booking needed" and a share
link. Set `TP_PLAN_SHOTS=<dir>` to keep its screenshots.

Locating places: `tests/osm-locations.test.js` pins which searches an item
sends, which Nominatim answer is accepted, offered to confirm or refused
(same-name branches, the same hotel name in a nearby city, a wrong country, a
far attraction, a venue inside a store or hotel, a name in another script),
the four stored record forms, typed points, the provider file, Retry-After
and the cross-device lease; `tests/osm-locate-app.test.mjs` runs the shipped
app.js against a stub Nominatim (nothing searched until the lookup is started,
no Google call, one search per place, misses stored on the item, an outage, a
429, the provider switched off, another device's lease, a typed point beating
Google's and surviving a later lookup, "Not a place");
`e2e/route-stops.mjs` block G drives Fix locations, the lookup, a refused
Google link and a typed point, then reads the measured strip and a reload.
Sunrise and sunset: `tests/sun-times.test.js` compares `sunTimes` with the U.S.
Naval Observatory's published times (Kyoto, Tokyo, Bangkok, Quito, London,
Sydney, New York on both sides of a DST change, Reykjavik's after-midnight
sunset) within two minutes, plus polar day and night, the browser's own zone
and refused zones; `e2e/views.mjs` S3 checks the chip at 1280 and 390.

The E2E suites under `e2e/` run on the repo's zero-dependency CDP harness
(`tests/browser/`, the same one `npm run test:browser` uses, which also runs
them in CI on every pull request). The runner starts its own static server
(port 8099) and headless Chromium, runs the suites, and tears both down;
nothing needs to be running beforehand. Chromium or Chrome on `PATH` (or
`CHROME_BIN`) is the only requirement. They cover the workflows a DOM-free
test cannot: bootstrap, create-and-reload persistence, the item lifecycle,
undo/redo wiring, double-submit guards, multi-trip separation, stale-dialog
guards, two-tab reconciliation, read-only shares, import-as-mine, XSS
rendering, filters, warnings navigation, dialog mechanics, keyboard
shortcuts, Days view, responsive smoke at 1280/390/360, a ~340-item trip,
an offline reload against the service worker's precache, and the assistant's
suggestion cards: distance before the add agreeing with the itinerary after
it, origin selection across arrival / check-in / previous-stop / earlier
suggestion, the visible walk-or-taxi estimate, a five-candidate slot rendering
five, travel-leg semantics (no rating, Directions with the right origin and
mode, its own cost kept), the no-coordinates and same-centroid cases, mobile
chip wrapping at 390px, and guided vs free-form mode read off the actual
request body. They also cover the degraded and repair paths: a malformed
seeded db booting repaired (repairDb) without arming Undo, the hotel picker
against canned Photon responses (city-biased ranking, lodging-only rows,
pick seeding the geocode cache) and against a dead Photon (silent empty
dropdown, per the picker's design), the venue picker on the same footing
(city-biased ranking, excluded classes and lodging kept out of an activity
field, the two pickers told apart by their own tag parameters on the wire, a
pick seeding the venue-coordinate store under the key the SAVED item asks for,
a retyped title dropping those coordinates rather than moving them, and a dead
Photon still saving the typed text), the contextual defaults a blank form
derives (a day card's date and city, Activity on a trip that holds anything,
Stay filling the uncovered range, a typed value surviving a type change, an
edit deriving nothing at all) and both prefilled warning fixes end to end (Add
transport writing the leg and then clearing its own warning, Add stay carrying
the city), the failed-exchange-rates note + Retry
with no fake 1:1 conversion, the Map view's truthful could-not-locate
message with tiles and geocoding blocked, and the booking-import dialog
rendering proposal cards with no distance chips (chips belong to the
assistant log alone). External
providers (Photon, Open-Meteo, Nominatim, Frankfurter, Google, Firebase) are
blocked per page by default so runs are deterministic; a failing check drops
a screenshot into `.screenshots/e2e-trip-planner/` (gitignored). Suites wait
on real DOM/storage conditions (`waitForExpr`) rather than fixed sleeps; the
only remaining fixed waits sit on NEGATIVE claims (nothing may happen), each
commented as such. See
FINDINGS "Browser E2E suite" for the architecture and the traps.
