# MapTap Rivals - engineering findings

Living document: the current best understanding of how this app behaves and
where it bites. Rewrite sections rather than appending to them.

## A moved page clock starts at noon (2026-11-28)

The e2e check "a pending future day is not refetched inside the recheck
interval" moved the page clock 6 minutes forward from the REAL time to step past
the 5-minute recheck. Run within 6 minutes of local midnight, the move crossed
into the next day, Today shifted, and the tab it clicked was no longer the day it
had published: it failed on CI at 23:58 UTC on 2026-11-28 with "Not yet
verified" and no rows. It now anchors the page clock at noon of the test's day
before moving it, as the month/year/leap-day checks beside it always did.
Reproduced by starting the old check's page clock at 23:58 (same failure, same
message); the fixed check passes. Any check that moves a page clock should
anchor it first.

## Every MapTap profile link comes from one helper (2026-09-25)

A rival's maptap.gg profile is linked from the rival page header ("↗ MapTap",
a quieter sibling of Sync / Edit), an icon among the dashboard card's Sync /
Edit icons, a small icon after the name on the leaderboard, a live
"↗ View <name> on MapTap" line under the edit modal's username field, the
score cells of the recent-games and history tables, the "Their rivals"
discovery rows, and the profile card's own link. All of them go through
`mapTapProfileUrl()` in `app.js` (the leaderboard, card, header and modal via
the `mapTapProfileLink()` element builder, which also sets `target=_blank`,
`rel="noopener noreferrer"`, the "View <name> on MapTap" name, and a
`stopPropagation` so a link inside a clickable card or row opens only the
profile). The profile card and discovery rows used to concatenate their own
URLs, one of them unencoded.

- **Normalization was already there**: `normalizeMapTapUsername` (and its
  zero-dependency twin `normalizeHandle` in `network.js`) accepts a bare
  handle, `@handle`, and a profile URL with or without scheme, whitespace or a
  trailing slash / query, and `saveRivalFromModal` stores the normalized
  form. Nothing about that changed.
- **The URL helper refuses what is not a single path segment** (whitespace,
  `/`, `\`, `?`, `#`, `.` / `..`), so a foreign URL typed into the field
  yields no link instead of `maptap.gg/u/https%3A...`. Everything else is
  `encodeURIComponent`-ed, so no stored value can point a link off
  `maptap.gg/u/`. MapTap's real nickname alphabet is unknown, so the check
  deliberately stops there rather than guessing an allow-list that could hide
  a real profile.
- **The username input used to be `maxlength=32`**, which silently truncated
  a pasted profile URL for any username longer than 12 characters
  (`https://maptap.gg/u/` is 20). It is 100 now; storage still holds only the
  normalized username.
- **Deliberately not linked**: the matrix (dense, and its row heads are
  comparison labels, not identities), the predictions rows (the name is
  already the finishes toggle and the row is tight at 390; the rival card
  with the link sits just below), the Records period cards (per-period
  tallies), and the rival switcher (an `<option>` cannot hold a link).
- At 390 the leaderboard icon drops to its own line under the name, the same
  way the name itself already wraps in that narrow column.

Covered by the `mapTapProfileUrl` tests in `tests/app-helpers.test.js` and the
"profile links" checks in `e2e/quality.mjs` (coordinate clicks prove the card
and the leaderboard row do not also navigate).

## The calendar heatmap was unreachable by keyboard, and colour-only (2026-09-16)

Each day in the rival calendar was a bare `<span>` with a class, a `title`, an
inline `grid-column`/`grid-row` and an `onclick`. No `role`, no `tabindex`, no
key handler. Two separate defects fell out of that:

- **Keyboard: nothing.** Tab never reached a day, so the live-region text a tap
  produces (`#heatmap-tap-tip`) had no keyboard path to it either. The tooltip
  was hover-only and `title` is not reliably announced anyway, so a screen
  reader met a coloured span with no text.
- **Colour only.** Win, loss and tie differed by `background` alone
  (`--good`/`--bad`/`--tie`), which is no difference at all to a reader who
  cannot separate the green from the red.

Worth noting why the existing gates missed it. The seeded axe scan (D10) passes
and always did: axe has no rule for "a non-interactive element has a click
handler but no keyboard equivalent" - that check lives in lint-time JSX tools,
not in a DOM ruleset. And the app already knew better twenty lines away: the
round-by-round heatmap prints the score as text AND an explicit W/L/T letter,
with a comment saying the colour must not be read as "is my score high?".

### The fix, and why it is shaped this way

- **One tab stop, not 560.** The grid spans up to about 80 weeks on a desktop,
  so putting every day in the tab order would make crossing the widget a few
  hundred key presses. `#heatmap-grid` is a `role="group"` with a label; each
  day is a `role="button"` with `aria-label` (the same sentence the tooltip and
  the tap tip use) and `tabindex="-1"`, except exactly one at `tabindex="0"`.
  Arrow keys move it: left/right by a week (a column IS a week), up/down within
  the week, Home/End to the ends. `focusin` hands the tabindex to whatever was
  clicked, so pointer and keyboard do not fight over where the tab stop is.
  Navigation goes through a `(col,row)` map rather than DOM order, because DOM
  order is week-major and has padding cells in it.
- **Enter and Space announce through the SAME live region a tap uses.** The
  announcement logic moved into one `announceDay()` helper rather than being
  duplicated for the keyboard path.
- **Outcome survives without colour by outline**, not by a letter: a cell is
  about 10px wide at 390px (26 weeks in a 326px card), so a glyph does not fit,
  but an inset outline does and costs no space. Solid for a loss, dashed for a
  tie, nothing for a win, which is the vocabulary the round-by-round heatmap in
  this same app already uses, so it is a second channel and not a second thing
  to learn. The legend swatches carry the same outlines, otherwise the legend
  would teach a convention the grid does not use.
- Padding cells before the first Sunday are `aria-hidden`: they are not days.
- Focus ring is OUTSIDE the cell (`outline-offset: 1px`) while the outcome
  outlines are inset, so focus can never be misread as a result.

Pinned by four new D19 checks in `e2e/audit-2026-08.mjs`, at 390: every day is
a labelled button and exactly one is tabbable; loss and tie carry a non-colour
outline and a win does not; ArrowLeft moves focus one week back and takes the
tabindex with it; Enter announces the focused day into the same live region.
`quality.mjs` is the pinned-count suite, not this one, so no check total moved.


## Chart.js is served from this site (2026-09-13)

`index.html` loaded Chart.js 4.4.1 from cdnjs as a synchronous script, so a
stalled cdnjs (accepted, never answered) kept the parser, DOMContentLoaded and
the deferred `js/app.js` from ever running. It now loads
`/assets/js/chart-4.4.1.umd.min.js`, byte-identical (same `integrity`), still
synchronously, so `renderCharts` keeps finding `window.Chart`; its guard stays
for a request that fails. The site-wide account is in the root `FINDINGS.md`,
"A stalled third-party CDN held every page".

## The page carries its own explanation now (`.app-about`)

Measured on production before 2026-09-04, this page rendered almost nothing but
interface labels to a crawler - 531 words, every one of them a button or a column header. Nothing on it said what the app was for,
so nothing could match a search for one. It now carries a 244-word
`.app-about` block below the app UI: shared styling lives in
`assets/css/main.css` and inherits colour from the app, so the block picks up
this app's palette rather than imposing one.

It shows on the Dashboard only (2026-10-15; it used to trail every tab). It
stays after the settings strip in the markup, and `setView()` sets its
`hidden` to `view !== 'dashboard'`, so the Dashboard looks exactly as before
and the identity/import/export strip is not pushed below the prose. That
`hidden` only works because `main.css` carries `.app-about[hidden]`; the
site's reset gives `section` `display: block`, which beats the UA rule.

The block belongs on the app page itself, not on a separate "about" URL beside
it - that shape is a doorway page and it splits link equity across two URLs.
The copy leads with the thing MapTap.gg itself does not do (tell you whether you beat your friends), because that is the only reason this app exists and the only angle a search for it can hang on.

## The game log stores a day once per rival

`maptapRivalsGames` holds one record per (day, rival) pair. A day played
against 3 rivals is 3 records that repeat the **same** `myScores`; only
`rivalId`, `theirScores` and `id` differ.

Consequences for anything that aggregates *my* side:

- Per-rival stats can iterate the log freely, since each rival sees its own
  records only.
- Anything cross-rival must dedupe by `date` first, or my rounds get counted
  once per rival. `myAvgByContinent` (js/stats.js) takes one qualifying game
  per date, first wins. Without that, a 3-rival day reports 15 rounds instead
  of 5. The averages themselves barely move (the duplicated rows carry
  identical scores), so the skew is invisible without a unit test: the round
  counts, and any weighting derived from them, are what break.

The same shape is why the log's SIZE grows as days x rivals, which is what
broke cloud sync - see the next section.

## The day's geography is stored once per day, not once per row (2026-08-31)

**The incident.** "Sync all rivals" over 9 rivals pulled 383 new games and
then could not persist them. The sync layer refused the write three times,
each attempt larger than the last:

```
Failed to flush writes for maptapRivalsApp:
Error: Refusing to flush maptapRivalsApp: payload ~760810B exceeds 716800B
```

**Root cause.** `cities` - the day's 5 puzzle locations as
`{ lat, lng, name }` - is a property of the DATE. MapTap plays the same five
places for everybody on a given day; the code has always known this
(`mergeMapTapSync` takes `syncCities(mine) || syncCities(theirs)`, either
side will do, and `computePositionHitRecords` builds a one-entry-per-date
`citiesByDate` map). But the log keys on (date, rival), so the array was
stored once per rival per day. Measured on the real shape:

| | inline `cities` | normalised |
| --- | --- | --- |
| bytes per row | ~500 B | ~215 B |
| 9 rivals x 172 days | 691 KB | 343 KB |
| 9 rivals x 365 days | 1468 KB | 729 KB |

57% of everything the app persisted was the same geography written nine
times, and the marginal cost of a tenth rival was another full copy of it.

**The fix.** `KEY.DAYS` (`maptapRivalsDays`) holds `{ 'YYYY-MM-DD': City[5] }`
and the game rows carry no `cities` on disk. The split is entirely at the
storage boundary - `splitGameCities` on the way out, `joinGameCities` on the
way back in - so `state.games` in memory, every renderer, every aggregate and
every exported backup see exactly the shape they always did. That is what
kept a change this wide from touching ten read sites.

Things worth knowing about it:

- **Hydration shares the array by reference** across every row of a day. Safe
  because `cities` is read-only everywhere: `mergeMapTapSync` reassigns with
  a fresh `slice()` rather than mutating in place. It is also what makes a
  1800-row log cheap in memory. If you ever mutate `g.cities[i]`, that
  assumption is what you broke.
- **A row whose geography disagrees with the day keeps its own copy inline.**
  Nothing produces that today, but normalising over a disagreement would
  silently rewrite one of the two, and no fix for a size problem is allowed
  to lose a byte of history. The comparison is made on the values as they
  will be STORED (non-finite coordinates read as `null`, which is what
  `JSON.stringify` writes): the iOS 4.04 payload shape has city names but no
  lat/lng, so freshly synced rows carry `NaN`, and `NaN !== NaN` would have
  reported two identical days as different and left the duplication in place
  for exactly those days.
- **The stored map is read through `Object.entries` into a `Map`.** Dates
  arrive verbatim from a synced payload; reading `obj['__proto__']` back off
  a plain object hands out `Object.prototype`. Same reasoning as
  `mapTapHistoryToRounds`.
- **Migration runs at boot AND on every remote delivery** (`normalizeStoredGames`
  in js/app.js). Boot alone is not enough: the pre-migration Firestore
  document wins the first snapshot of a session (remote wins on a fresh local
  revision map), so the fat copy lands back in localStorage right after the
  boot rewrite. Normalising on arrival is what makes the account converge.
  It is idempotent - afterwards no stored row carries `cities`, so the check
  is false and nothing is written.
- **Never on another tab's `storage` event (fixed 2026-09-13).** The
  migration used to run on every `storage` event for the log or the day map,
  which includes genuine cross-tab events. localStorage is last-writer-wins
  across tabs, and a hidden or busy tab can still be handling an event older
  than a write another tab has since made, so the rewrite re-persisted that
  tab's stale view over the newer data. The browser suite caught it: the long
  lived main page, hidden, was still handling the UTC+12 section's seed 27 ms
  after the sync section seeded its own games, and wrote the UTC+12 games back
  over them. Now `onExternalStorage` migrates only for an untrusted event,
  which is this page's own sync delivery bridged from `localStorageSync`; the
  tab that made a cross-tab write normalises it itself. Pinned in
  tests/app-helpers.test.js ("a cross-tab storage event reloads the log but
  never rewrites it").
- **Losing the day map costs geography, never games.** The two keys are
  independent revisions under per-key last-write-wins, so one can be dropped
  (see the site-level "sync is per-key LWW" finding). A game row survives
  intact without its geography, the continent band just goes quiet for those
  days, and the next MapTap sync backfills them (`mergeMapTapSync` counts
  that as `backfilled`). The map is grow-only and keyed by an immutable fact,
  which is what makes it safe to carry as a second key at all.

**Normalisation halves it; it does not make it unbounded.** 9 rivals x 365
days is still 729 KB normalised. The other half of the fix is in the sync
layer - see the next section.

## The sync layer stores an oversized value out of line (2026-08-31)

`storage-sync-robust.js` wrote one Firestore document per namespace, and
Firestore caps a document at 1 MiB. Any app whose data grows with use walks
into that, and the old guard (`MAX_FLUSH_BYTES`, 700 KB) turned it into a
hard wall: past that size the app could never sync again.

Raising the cap would have been the same architecture with a later failure
date, so instead a value past `MAX_INLINE_VALUE_CHARS` (128 K) is written as
an ordered run of part documents under `users/<uid>/apps/<ns>/chunks/`, with
a small manifest left inline:

```js
data[key] = { chunked: true, parts: N, rev, updatedAt, hash }
```

Details that matter if you touch it:

- **Parts are written before the manifest.** A peer whose listener fires
  between the two writes must never find a manifest pointing at documents
  that do not exist yet; in that order it simply reads the previous version.
- **The read verdict is taken from the manifest, before any part is
  fetched.** Firestore re-emits the whole document on every listener
  re-attach, and the manifest carries the same `rev`/`updatedAt`/`hash` an
  inline entry would, so `decideRemoteChange` short-circuits identically.
  Without that, every tab focus would refetch a megabyte and re-render every
  view.
- **Reassembly funnels back into `applyRemoteChange`.** Conflict resolution,
  the echo lock, the revision bookkeeping and the `localStorageSync` dispatch
  must not fork per storage format.
- **Splitting never lands inside a surrogate pair.** Firestore stores UTF-8;
  a lone surrogate does not survive the round trip and `JSON.parse` of the
  rejoined string would throw. Every app here stores emoji.
- **No rules deploy was needed.** The recursive
  `match /users/{userId}/{document=**}` in `firestore.rules` already grants
  the owner read/write over everything beneath their own user document.
- **Backward-compatible both ways.** A document written before this exists
  carries no `chunked` flag and reads as a plain inline value; a value that
  shrinks back under the threshold returns to inline storage and its parts
  are deleted.

`MAX_FLUSH_BYTES` stayed at 700 KB deliberately. After chunking no single
entry can reach it, and a flush carrying several keys is split across
commits (`planFlushBatches`) rather than refused - safe precisely because the
write is a `merge: true` of independently revisioned keys.

## A deterministic write rejection is not retried (2026-08-31)

The incident's second half: the flush was refused, `requeueFailedWrites` put
the batch back, and the retry ladder resent it - while "Sync all rivals" kept
appending games to the same key. 760810 B, then ~890928 B, then a silent give
up. Three network round trips spent on a write that could not possibly land,
and each one bigger than the last.

`isPermanentWriteError` (sync-helpers.mjs) splits the two cases. Our own
`payload-too-large`, and Firestore's `invalid-argument`, `permission-denied`,
`unauthenticated` and `not-found`, are deterministic: one attempt, no ladder,
the batch is not requeued but its keys stay dirty (the next sync start tries
once), and `syncWriteRejected` fires with `retryable: false`. Everything else
climbs the ladder; if it runs out, the batch is requeued and parked,
`syncWriteRejected` fires with `retryable: true`, and it is resent on the next
local change, `online`, the tab becoming visible or a sync start, never on a
timer of its own (2026-09-13, audit S-3). See the root FINDINGS.md sync failure
section.

## A sync walks BOTH histories, so one-sided days go both ways (2026-08-24)

`mergeMapTapSync` (js/stats.js) is the whole merge, pure and unit-tested; the
DOM half in `syncMapTapForRival` only fetches, calls it, and paints. It walks
the **union** of the two players' MapTap histories.

Before 2026-08-24 it walked the rival's dates only (`for (const date of
Object.keys(theirsByDate))`, with `if (!theirs) continue`). Days the rival
played and the user didn't were recorded; days the **user** played and the
rival didn't produced no row at all. Nothing downstream was wrong - the log
simply never learned that the user had played. What the owner saw:

- Today's predictions read `PRE-GAME` with my Actual column blank, i.e. "you
  haven't played yet", on a day I had played and no rival had.
- The day was missing from History and from every rival's games table.
- `myProfileRounds()` derives my per-round history from the game log, so a
  solo day also fed nothing to the predictor.

The three rules the merge holds to, in both directions:

1. A day only one side played stores only that side. Never write a 0 for the
   absent player - `iPlayed`/`theyPlayed` key off the field being *present*,
   and a zero would read as a 900-0 blowout in every record.
2. A one-sided row upgrades **in place** when the other side's history catches
   up. The row keeps its id, so a rival playing at 8pm turns this morning's
   me-only row into a head-to-head rather than adding a second row for the day.
3. A side already stored is never cleared by a pull that lacks it. MapTap
   gains days, it never loses them, so an absent side means "no news", not
   "didn't play". Rows the user typed (any note but `synced from MapTap`) keep
   their scores entirely; they still get `cities` backfilled, which is additive.

**Cost, and why it is accepted.** A me-only day is written once per rival, so
N rivals means N near-identical rows for that day (my score, no rival score).
That is the same shape the log already had - a day three rivals played and I
did not was already three rows - and every cross-rival aggregate already
dedupes by `date` for exactly this reason (see the section above). It does
mean the log grows faster for someone who plays far more often than their
rivals do; `maptapRivalsGames` syncs as a single Firestore document, so that
is the number to watch if sync ever starts failing.

**Trap found while doing it.** Both sides are indexed by date, and dates come
verbatim from a remote payload. `theirsByDate['__proto__']` on an object with
no such own key returns `Object.prototype` - a *truthy* "day" with no `scores`
on it, which crashed the walk on `.slice()`. The merge converts both payloads
to `Map`s up front. The pre-2026-08-24 loop had the same latent crash on the
`mine` side; nothing had ever fed it that date.

## "Sync all rivals" reports the run; the per-rival pills cannot (2026-08-24)

Each rival card gets its own status pill (`setRivalSyncStatus`) that clears
itself after 5 seconds. Over a five-rival run that is useless as a report: the
first pills have faded before the last rival finishes, and "nothing was stale"
looks identical to "nothing happened".

So `syncMapTapForRival` now RESOLVES to its outcome - `{ ok, added, updated,
backfilled }`, `{ ok: false, error }`, or `{ skipped: true }` when that rival
was already mid-sync from its own button and nothing was attempted - and
`syncAllRivals` totals them through `syncAllSummary` (pure, exported via
`window._testExports`). Two states render on the profile card, which is where
the button is:

- while running: `Syncing 2/5…` on the button, `Synced 2 of 5 rivals · now
  Bex…` under it. The counter is repainted BETWEEN rivals, so it always reads
  "how many are finished", never "how many have been started".
- after: `✓ Synced all · 5 rivals synced · 12 new games · 2 already up to
  date`, warn-tinted if some rival failed, err-tinted if all did. Two rules
  keep it from over-claiming: the counts describe what SYNCED, not what was
  attempted (a run where every rival failed opens with "2 rivals failed", not
  "2 rivals synced"), and a run with any failure in it spells the up-to-date
  count out instead of saying "all already up to date", which would read as a
  clean bill of health.

It deliberately does NOT self-clear: it is the only place the run's totals
exist, and the state is in-memory, so a reload drops it. The line is a
`.profile-status-line`, which is one of the few children the compact
(collapsed) card keeps visible - `.profile-info`, `.profile-hint` and
`.profile-meta-line` are the ones `.is-compact` hides.

Still native `alert()`: the "no rivals have a MapTap username yet" path. It is
close to unreachable, since the button is disabled at zero targets.

Known limitation, unchanged by this round: `renderProfileCard` rebuilds its
whole action row, and a sync-all run renders it twice per rival, so a keyboard
user who presses Enter on the button loses focus to `<body>` on the first
render and never hears the progress line. Restoring focus is not enough on its
own - the button carries `disabled` while the run is in flight, and a disabled
button cannot hold focus - so the fix is `aria-disabled` plus a no-op handler,
which is a bigger change than this round asked for.

**Harness trap.** The app POSTs `application/json` to `getPublicProfile`, so
the browser preflights it. A CDP `Fetch.fulfillRequest` stub that answers only
the POST, with `Access-Control-Allow-Origin` but no
`Access-Control-Allow-Headers: Content-Type`, fails CORS on the OPTIONS and
every rival reports a failure that is purely the harness's. Answer the
OPTIONS with 204 and both headers. Second trap: locally fulfilled responses
land in about a millisecond, so the progress states flash past unobservably -
`e2e/quality.mjs` wraps `window.fetch` in a delay and records the label
sequence with a `MutationObserver` rather than trying to sample at the right
moment.

## Pasting the same day twice updates it (duplicate defect fixed 2026-08-15)

`saveDay()` (js/app.js) now funnels every pasted day through
`upsertPastedGame(games, incoming)`: one record per `(rivalId, date)`. A
repeat paste UPDATES the existing record's four score fields in place instead
of appending a duplicate, the save bar reads "Updated N games" instead of
"Saved", and only newly added games count in the `games_logged` analytics
event (matching the sync path). This brought the paste path in line with the
other two writers, which always deduped on their own: profile sync indexes
existing games by date per rival and the WhatsApp importer skips existing
`(rival, date)` pairs in its preview.

Update semantics worth knowing:

- `id`, `createdAt` and any synced `cities` survive the update, so geo data
  is not lost when a synced day is corrected by hand.
- The `note` is reset to the incoming (empty) one ON PURPOSE: profile sync
  only refreshes scores on games whose note is `'synced from MapTap'`, so a
  hand-pasted correction must shed that marker or the next sync would
  silently clobber it back.
- The upsert updates the first match, and since 2026-09-13 there is only ever
  one: every game list is collapsed to one row per `(rival, date)` on its way
  into the app (next section), old backups and two-device merges included.
  The stats functions themselves stay id-agnostic and still count a pair
  twice (`overallRecord` reports `games: 2, wins: 2, days: 1` for one: the
  W-L-T tally counts rows, the DAY-based figures dedupe by date).
  `tests/stats.test.js` ("repeat paste") pins that, and it is why the
  collapse lives at the boundary rather than in each aggregate.

The upsert is unit-tested through the `window._testExports` seam
(`tests/app-helpers.test.js`) and at browser level (the repeat-paste check in
`tests/browser/suites/apps.mjs` asserts one record with the corrected
scores).

## Two devices, one day (fixed 2026-09-13, audit R-1)

The paste upsert and the sync merge keep one row per `(rival, date)` on ONE
device. Across devices they could not. Each device mints its own row id
(`uid()`), and since the 2026-09-05 sync rewrite `maptapRivalsGames` merges as
a record collection keyed by id (`mergeRecordCollections` in
`sync-system/sync-helpers.mjs`: an id on one side only, not in the base, is an
addition and is kept). Two devices that log the same day before seeing each
other's push therefore both kept their row. The audit's repro, two phones
pressing "Sync all rivals" the same morning, merged to 5 rows for 3 days and
`overallRecord` read 5 games, 3-2, with nothing on screen to say so. The old
"duplicates are never auto-pruned" stance predated that merge, when a
duplicate could only come from an old backup.

**Why not deterministic ids.** `${date}-${rivalId}` ids would make the engine
fold the rows, but by ITS rule: two contents under one id are a conflict,
settled by content hash, with the loser parked as a recovery copy and the sync
banner raised. Every synced row carries `createdAt: now + n`, so two devices
syncing the SAME MapTap day always differ: every shared day would raise a
banner and hand the choice of scores to a hash. Random ids keep both rows
visible to the app, which reconciles them deliberately.

**The rule** (`collapseDuplicateDays`, js/stats.js). `sanitizeBackup` applies
it, so boot, another tab, a sync delivery and a backup import all get it, and
`reassignGames` (app.js) applies it when orphans are reassigned onto a rival
who already has those days (the usual case: a rival deleted on one device and
re-added on another):
- the row kept, with its id and position: hand-entered (any note but
  `synced from MapTap`) before synced, then earliest `createdAt`, then smaller
  id, then content;
- each side separately: round scores from the first row in that order that has
  them, else its total, so round scores always beat a totals-only side;
- `cities`: the first row carrying all five;
- note: every distinct manual note, joined with " / "; `synced from MapTap`
  only when every row was synced, because that note is also what lets the next
  sync overwrite the scores, and a hand-entered side must keep that protection;
- `createdAt`: the earliest.

The group is read as a set, so two devices collapsing the same merged log write
identical rows. `normalizeStoredGames` then writes the collapse back, at boot
and on this page's own sync delivery but never on another tab's write (same
reason as the inline-cities migration): both devices drop the same duplicate
ids and hold identical survivors, so the next three-way merge sees no conflict
and resurrects nothing. An import discloses each merge in its "Repaired" line;
it is not counted as a skipped row.

What the rule cannot do: two rows with DIFFERENT round scores for the same side
keep one. MapTap reports a day identically to every device, so that pair only
comes from a hand edit on one of them, and the hand-entered row wins, exactly
as a paste over a synced day does on one device.

Pinned in `tests/app-helpers.test.js` (two devices through the real
`mergeMapTapSync` and the real `mergeValues`: one row per day and 2-1-0 on
both, the same stored rows, a second exchange that settles; re-paste and
re-sync after a collapse; a doubled stored log collapsing on boot; another
tab's write left alone; orphan reassignment) and `tests/stats.test.js` (the
rule, order independence, idempotence, the import disclosure).

## Geo data exists only on MapTap-synced games

`cities` (5 entries of `{ lat, lng, name }`) is written by the profile-sync
path. In memory it hangs off the game; on disk it lives once per date in
`maptapRivalsDays` and is re-attached on load (see "The day's geography is
stored once per day"). Games created from a manual paste have no `cities` at
all, and older records may carry totals only (`myScore`/`theirScore`, no
per-round array).
Every continent aggregate therefore starts by requiring
`Array.isArray(g.cities) && g.cities.length === N_LOCS` plus a matching
`myScores` array, and the UI hides its whole band or section rather than
render an empty shell.

**Null coordinates became Africa (fixed 2026-08-15).** `Number(null)` and
`Number('')` are `0`, not `NaN`, so a coordinate-less city used to arrive at
the classifier as the valid point (0, 0), land inside Africa's
`lat -35..38 / lng -20..52` box (the classifier's Africa rule at the time), and be averaged into the Africa chip and its
round count. The fix lives at the coercion, exactly where a `null` becomes a
`0`: `coordNum` (js/stats.js, exported) maps everything except actual numbers
and non-empty numeric strings to `NaN`, and BOTH continent aggregates -
`myAvgByContinent` (js/stats.js) and the per-rival `continentBreakdown`
(js/app.js) - now run `coordNum` on both fields and EXCLUDE any round without
a finite lat AND lng before calling the classifier. Sharing one helper is
what keeps the two views from drifting apart again. A genuine Gulf of Guinea
round at a literal `(0, 0)` still counts as Africa (that is why the fix could
never live inside the bounding-box table).

Behavior consequence, deliberate: `continentBreakdown` used to render
coordinate-less rounds as an `'Unknown'` row (e.g. iOS-fallback games, which
carry `NaN` coords); those rounds are now excluded from the per-rival
breakdown and its round count entirely, matching how the dashboard band
always treated them. `classifyContinent` itself still answers `'Unknown'`
for non-finite input as a contract backstop, and `CONTINENT_META` keeps the
entry for it.

Regression tests: `tests/stats.test.js` (the coercion contract, via a spy
classifier that must never see a non-finite pair) and
`tests/app-helpers.test.js` (the real `continentBreakdown` +
`classifyContinent` through the test seam).

The classifier stub in `tests/stats.test.js` keeps a box containing (0, 0),
standing in for the real Africa polygon, so the genuine-(0, 0) case stays
honest. Before 2026-08-15 the stub
answered `'Unknown'` for anything it did not like, which made the null case
look handled; a stub that cannot express a defect is worse than no test.

## The continent classifier stays in app.js, injected into stats.js

`js/stats.js` is a pure dual-export module (node `module.exports` +
`window.MapTapStats`) with no DOM and no geography. `classifyContinent` and
its bounding-box table live in `app.js` alongside `CONTINENT_META`, and
`myAvgByContinent(games, classify)` takes the classifier as an argument.

No Antarctica bucket, on purpose (owner call, 2026-08-15). The
`if (lat < -60) return 'Antarctica'` rule and the `'Antarctica'` entry in
`CONTINENT_META` were removed so sub-60S rounds fall through to `'Other'`: a
single polar round (the owner's real data had exactly one, avg 32.0) is noise
as its own chip and reads better folded into "Other". Nothing between the
deleted line and the final `return 'Other'` claims those coordinates, since
the lowest latitude floor left is South America's -56; verified for
(-70, 0), (-70, 170), (-89, -60), (-61, -70) and (-90, 0). Do not add the
bucket back without asking.

Why not move the table into stats.js: the rules are shared with the
per-rival `continentBreakdown` in app.js;
duplicating them would let the two views drift apart, and moving them would
drag a lump of presentation-adjacent geography into the pure module. The
injected form also lets the unit tests use a trivial stub classifier, which
keeps the bucketing tests about bucketing. The real table is unit-tested
directly through the `window._testExports` seam (`tests/app-helpers.test.js`).

Rule ORDER in the table is load-bearing. Iceland's box (63..67, -25..-13)
sits entirely inside Greenland's (>60, -75..-10), so Iceland must be tested
first; until 2026-08-15 the Greenland rule came first, the Iceland rule was
dead code, and every Icelandic round classified as North America (found the
day the seam tests reached the real table). The only other land in Iceland's
box is open sea; East Greenland's coast is west of -25 and still hits the
Greenland rule.

**Boxes could not draw the Old World (fixed 2026-09-13, audit R-1's sibling
R-2).** The table used to be rectangles in order, and two of them did most of
the damage. The Africa box (`lat -35..38, lng -20..52`) was tested before
Anatolia, Europe and Asia, so it swallowed the whole southern Mediterranean
rim and the Middle East: Gibraltar, Malta, Athens, Crete, Rhodes, Cyprus,
Israel, Jordan, Lebanon, Arabia, Yemen and Iran all came out Africa. The North
America box started at 7N and was tested before South America, so Colombia's
Caribbean coast and all of Venezuela came out North America. Smaller misses:
the 60E Europe meridian put Baku, Kazakhstan's Caspian coast and Ashgabat in
Europe, the Anatolia box put European Istanbul and Edirne in Asia, Kupang
(Timor) and Jayapura were Oceania, Palau and Guam were Asia, and Cape Verde,
Mauritius and the Seychelles fell outside every box. A city fixture of 69
boundary cities had 29 wrong; the comment claiming the table was "verified
against 250 real MapTap rounds" was not evidence of anything the rounds did
not happen to contain, and is gone.

Europe and Africa are now polygons (`EUROPE_POLYGON`, `AFRICA_POLYGON`,
sharing `MEDITERRANEAN_LINE` so no sea point belongs to both or neither), and
whatever the Old World leaves outside both is Asia. The Americas and Oceania
stay boxes with two carve-outs: South America's Caribbean coast (south of 12N,
and of 10N east of 62W, so Aruba, Curacao, Bonaire, Trinidad and Tobago stay
North America) and Micronesia (0..24.5N east of 129E). The boundaries follow
convention, and these are the calls a future reader might question:
- Istanbul is split at the Bosporus, so its historic centre is Europe;
- the Caucasus follows the Greater Caucasus ridge that Russia's southern
  border follows, so Sochi and Grozny are Europe, Tbilisi and Baku Asia;
- Kazakhstan west of the Ural River and the Caspian's northern shore up to it
  are Europe; Aktau, Aktobe and Ashgabat are Asia;
- Cyprus is Asia (it sits on the Levant, not in Europe's seas);
- the Canaries, Madeira, Cape Verde, the Seychelles and Mauritius are Africa;
- New Guinea splits at the 141E border, and Indonesia (Timor, Papua) is Asia;
  Australia's line with it is 11S.
The lines are traced to within about 20 km, so every city lands on the right
side while a cape or islet on a strait (Knidos, Kastellorizo, Punta Gallinas)
may not. Adjust a vertex only against `CONTINENT_CITIES` in
`tests/app-helpers.test.js`, which pins real cities on every boundary.

## Dashboard DOM order is the markup order

`index.html` fixes the dashboard order: profile card, network notices,
network card, record banner, `#dash-summary`, `#dash-continents`,
`#dash-rounds`, `#todays-card`, `.paste-section`, `.dash-controls`
(Rivalries), `#rival-grid`. Nothing re-parents these at runtime;
`#todays-card`, `#dash-continents` and `#dash-rounds` only toggle `hidden`, so
the paste panel still sits directly above Rivalries when the predictions card
is hidden.

`renderDashSummary()` owns the whole strip: it calls `renderDashContinents()`
and `renderDashRounds()` on both paths (including the no-rivals early return),
so every existing call site (initial render, post-save refresh, sync) keeps
both bands in step without new wiring.

## My average by round vs my rivals (2026-10-11)

The dashboard band under the continent band. It exists because a raw round
average says little on its own: across 4,365 public daily games in 2026
(50 players, sampled 2026-10-11) MapTap's rounds get steadily harder, from an
average of 95.1 on round 1 to 79.2 on round 5 (median miss 143 km against
744 km), and rounds 4 and 5 count x3. An 85 on round 5 is a good day; on
round 1 it is a bad one. Comparing against the rivals on the SAME days removes
that difficulty curve, and the day mix too, without fetching anybody new: the
benchmark is the people the user already tracks (owner call, 2026-10-11; a
sample of strangers' public profiles was the other option, rejected because
the app would then fetch profiles nobody asked it to, against the narrow
promises in `privacy.html`).

- **Each day weighs the same on both sides.** `myAvgByRound` (js/stats.js)
  groups the eligible head-to-head games by date: my rounds are taken once per
  day, and the rivals are averaged across everyone who played that day FIRST,
  then over the days. Averaging rows would count a day logged against five
  rivals five times on their side and once on mine, so the benchmark would
  drift towards whichever days had the most rivals. Pinned by the
  "counts once on my side, and once (averaged) on theirs" unit test.
- **Eligibility is the one rule** (`eligibleH2HGames`) plus a full, finite
  5-round array on BOTH sides. A row with a malformed round is skipped whole,
  never read as 0, since a 0 would read as a disaster round.
- **The numbers shown always add up on screen.** The gap badge and the
  insight sentence use the difference of the two averages AS SHOWN (one
  decimal each), and "about N points a day" is that gap times the weight.
  Subtracting first and rounding after printed "96.9 vs 94.7, +2.3"; and the
  seeded e2e fixture lands exactly on a raw -9.5 for round 5, which
  `Math.round` takes to -9 (and floating point to 9.4999...) while the
  sentence beside it says "3.2 behind at x3", i.e. about 10. `netPoints` stays
  raw: it is not derived from any number on screen.
- **Which round is "biggest"** is chosen on raw weighted points; a pick whose
  shown gap rounds to 0.0 gets no sentence.
- Nothing new is stored, synced or sent: the band is computed from the game
  log on every render, so `privacy.html` needed no change.

Covered by the `myAvgByRound` tests in `tests/stats.test.js` and the "round
band" checks in `e2e/quality.mjs` (values worked by hand from the seeded
fixture, colours compared against the `--good` / `--bad` / `--text` tokens,
chip containment at 390 and 1280). The e2e reseeds before those checks: by
that point earlier steps have added a game, which is how a first run reported
15 days instead of the fixture's 14.

## Position after each round (2026-11-13)

The predictions card's round chips show each player's leaderboard position
after that round. Decisions a future change should keep:

- **One field for the whole day: everyone with an actual 5-round array for
  the selected day.** That is the same test the card uses for "played" (a
  totals-only or paste-without-rounds row has `actualTotal` null on the card,
  see `actualScoresForDay` / `actualScoresForRivalDay`), so the field is
  exactly the rows sorted by Actual and round 5 is always the final standing.
  The unit property test checks that against `weightedTotal`.
- **A round is ranked for everyone or for no one.** If any player in the
  field lacks a finite score for round k (null, NaN, a numeric string, a short
  array), round k and every later round are unranked for the whole field.
  Ranking only the players who have the round would compare people on
  different amounts of play, and reading the gap as 0 would invent a score.
  Stored arrays are validated to five numbers by `sanitizeGame`, so in
  practice this only guards malformed in-memory data.
- **Competition ranks (1, 1, 3), via `competitionRanksForDay`,** the same
  convention as the "Daily finishes" distribution, so a tie never reads as
  one player ahead of another by name. A shared place is shown as `T#2`
  (the slot's `tied` flag), because two rows both reading `#2` looked like a
  bug rather than a tie.
- **Movement is against the previous round of the same day;** round 1 has
  none. Because a round is ranked only if all earlier rounds are, the
  previous round is always ranked when the current one is.
- **A field of one shows nothing,** matching the solo-day rule of the finish
  positions: first of one is not a position.
- **Podium colours are by rank, not by field or row.** `podiumTier(rank)`
  maps 1/2/3 to gold/silver/bronze (`--rank-gold`, `--rank-silver`,
  `--rank-bronze` on `:root`) and everything else to neutral, so a tie shares
  a tier, a field of 15 colours exactly three places, and no gradient is
  derived from the field size. The tier tints the position text and the
  pill's outline and fill only; the movement span keeps its own colour, so a
  gold `#1` beside a green `↑3` reads as two facts.
- **Visuals.** The pill is neutral (dark fill, `--border-strong` outline,
  `--muted` position at weight 800 below the podium) on its own line under the
  scores, so the chip's green/red tint keeps meaning "prediction accuracy"; only
  the movement (weight 600) is coloured, and its arrow or `=` carries the
  meaning without colour. Unchanged is `=` rather than a dash. Pill text is
  0.76rem (0.74rem under the 480px typography floor): at 0.68rem it computed
  to 9.97px at 1280 and failed the 10px floor. The explanation is one line
  under the column headers (`.pred-rank-note`, `text-wrap: balance` so it
  does not leave a one-word orphan at 390), rendered only when a pill is.

## Prediction audit and accuracy statistics (2026-11-16)

Two read-only audits back-tested the predictor on the owner's real log (2,305
rows, 10 players, 2026-03-05 to 2026-11-16), every prediction made only from
rounds dated before its day. What they established, so it is not re-litigated:

- **The model is kept as it is.** On a held-out window (Sep 1 to Nov 16, 420
  predictions) it beat every simple baseline on daily-total MAE (57.8 vs 62.5
  to 69.5; player mean +5.0, 95% CI 2.3 to 7.0) and even a hindsight predictor
  that knew each player's median for that window (60.7). Its geography term is
  real signal (per-round correlation 0.46 with the actual deviation).
- **Nothing ranking-specific beat it.** Month-by-month nested walk-forward over
  Jun 1 to Nov 16 (settings chosen only from earlier months): Bradley-Terry,
  Elo, historical-average and field-share ranking, head-to-head records,
  per-player and per-round bias corrections, blends, volatility-aware Monte
  Carlo ranking and a max-expected-hits assignment were all equal or worse on
  exact place, pairwise order and rank error. REJECTED. The shrinkage change
  eps 25 -> 5, K 5 -> 1 cut score MAE by 1.05 (CI -1.70 to -0.45) but exact
  place fell 1.9 points (CI -3.6 to +0.1). REJECTED: parameters unchanged.
- **Why exact places are hard.** 54% of squared error is a shift the whole
  field shares that day (puzzle difficulty), unpredictable beforehand
  (day-to-day correlation -0.12). Adjacent predicted places are a median 11
  points apart against about 70 points of per-player noise, so close pairs
  are coin flips (51% when the gap is under 10 points). Exact place is
  easiest at the ends (winner 49%, last 46%) and hardest in the middle (23%,
  random 16%), and falls with field size.
- **Daily totals are left-skewed** (rounds under 50 are 3% of rounds and 28%
  of the weighted error; round 5 averages 75 against 94 for round 1), so the
  predictor sits near the median rather than the mean: it over-predicts the
  mean by about 29 points while players beat it on 47% of days. A round-slot
  correction removed that bias but made MAE worse. REJECTED.
- **Live updates are unproven.** Shifting not-yet-played players by the error
  of those already finished looked like 5 to 9 points of MAE in a simulation,
  but play times were not in the stored data, so the finishing order was
  assumed random, and the ranking gain for the remaining players was within
  noise. Not built.

### Missing coordinates were read as (0, 0)

`flattenRoundsForPrediction` and the target cities read `Number(c.lat)`, and
`Number(null)` is 0. Seven puzzle days (2026-08-11, 08-14, 09-20, 09-23,
10-03, 11-04, 11-12) stored names and no coordinates and were predicted from
the Gulf of Guinea, five identical rounds per player, and counted toward
Spot-on; their 245 history rounds sat at (0, 0) and
pulled every prediction for a West African city. Four synced rows (2026-06-15,
2026-08-05, two on 2026-08-23) also kept `{ lat: null, lng: null }` inline
while their day map had the real cities, and `joinGameCities` let the inline
copy win.

Now every coordinate goes through `validLatLng` (stats.js): `coordNum`, finite,
in range, so null, '', [] and text are missing while a real 0 is kept. A
puzzle with any unlocated city gets no prediction (`predictRoundsForPlayer`
returns null) and so no accuracy day; the card still shows that day's results
and says "No map coordinates for this puzzle, so there are no predictions".
An unlocated inline copy yields to a located day entry, the next persist
normalises the row, and `mergeMapTapSync` never trades located cities for
unlocated ones. A past day whose stored cities are unlocated predicts only
from a verified maptap.gg file, the same fallback as a day with no stored
cities. Measured effect on the 180-day badges: 25.9% -> 26.0% overall.

**Why those seven days had no coordinates (corrected 2026-11-17).** The first
write-up blamed MapTap's iOS history shape, which was half the story. The
owner's own history has that shape on those days, but every rival's copy of
the same days carries the coordinates (re-fetched 2026-11-17). The sync merge
took the owner's copy whenever it existed (`syncCities(mine) ||
syncCities(theirs)`), backfilled only rows with no cities at all, and the day
map kept the first copy it met. Now `mergeMapTapSync` takes the located copy
(the owner's when located, else the rival's), upgrades a row whose cities are
unlocated once a located copy arrives (scores untouched), and
`splitGameCities` makes the first LOCATED copy the day's entry. On the owner's
log the next "Sync all rivals" fills those 7 days (63 rows), which gives them
predictions and Spot-on days again; no score changes.

### 2026-06-03: two hand-entered rows (verified against MapTap)

The only two rows in the log not written by sync (Emmett and Gal, entered on
the day, note '') stored 6,3,26,21,14 (166) for BOTH sides. MapTap's own game
history, fetched for this audit, records Nikita 95,96,88,79,57 (775), Emmett
96,98,99,77,47 (764), Gal 97,100,94,78,96 (907). Every other row for those
three players matches MapTap exactly (a check that has to read both history
shapes, web `roundData` and the `rounds`/`roundNumber` one).

The profile aggregate is consistent with that, and its 253 vs 250 is not a
discrepancy: the history has 253 entries, of which 3 (2026-03-15, 03-18,
03-20) are abandoned games with `finalScore` 0 and 1, 2 and 4 rounds, which
sync skips because it needs all five. 253 x 807.336... = 204,256, the exact
sum of the 250 logged totals with June 3 = 775.

`mergeMapTapSync` never touches a row whose note is not `SYNC_NOTE`, so sync
cannot repair these.

The procedure was replayed on a copy of the real log (revision 585) with the
real MapTap histories, through the shipped merge and persist code: deleting the
two rows by id (`mq0mqtfwncvfr0` Emmett, `mq0mqtfwuib14o` Gal, both
2026-06-03, 166-166, note '') and syncing Emmett then Gal removes exactly
those two and adds two synced rows, 775-764 and 775-907. On master's code no
other row changes at all (scores, notes, dates, cities, day map). On this
branch's code the same two sync runs also fill the located cities of the seven
days above for those rivals (no score changes). The correction is made in the app: delete the two rows
(History) and sync Emmett and Gal, which writes MapTap's values as synced rows
(pinned in `tests/stats.test.js`). It goes through the normal sync engine, a
three-way merge that honours deletions on every device. Until the owner does
that, the card counts 166.

### Spot-on and ties

Spot-on used to compare indexes in two name-tie-broken orders, so a tied
player's hit or miss was decided by which name sorts first (94 of 256 days
have an actual tie, 34 a predicted tie among the players who played), and a
field of one was an automatic hit. The rule now (`rankAccuracyForDay`) uses
competition ranking on BOTH sides and never a name: k players level on a total
occupy the slots c..c+k-1. A player's hit is the share of their predicted
slots that lie inside their actual span: 1 or 0 without a predicted tie, and
for players predicted level, what an unbiased coin ordering them would score
on average (two predicted level for 2nd/3rd who finish 2nd and 4th get 0.5
each). Strict competition-rank equality was considered and not used: two
players tied for 1st and predicted 1st and 2nd would score one hit and one
miss although the prediction put exactly those two in exactly those places.
The random baseline uses the same rule (k / N per day, so it carries the same
days, field sizes and ties). The Order chip counts each player's head-to-heads
with players they did not tie with on the day; a pair predicted level counts
0.5; a coin flip gets 50%. Counts can therefore be fractional, and the
tooltips show one decimal when they are. The card itself still lists level
predictions in name order; only the measurement is name-free (renaming any
player leaves every figure unchanged, pinned by a test).

Owner's log, computed by the shipped code (positionHitRecords, 180-day window):

| | Spot-on | random | Order |
|---|---:|---:|---:|
| master | 25.9% (324/1249) | | |
| this change | 28.1% (338/1204) | 15.6% | 68.1% (5060/7428) |
| after the June 3 correction and the located-cities sync | 27.9% (349/1249) | 15.6% | 68.5% (5266/7682) |

All history with the same code: 31.2% exact vs 17.3% random, 69.3% pairwise.
Every change from master is a measurement correction (ties counted without
names, solo days and coordinate-less days no longer counted, a wrong
historical score corrected, seven days' coordinates restored), not better
prediction. The 180-day window is unchanged; "avg %" still covers all days.

### Pre-game prediction snapshots

**When a snapshot is pre-game.** A day is played on each player's local date,
and the first local date on Earth is UTC+14, so day D cannot have started
anywhere before 10:00 UTC on D-1 (`preGameCutoffMs`, identical in every
timezone: pinned by a test that runs it under six). Nothing captured later is
labelled pre-game, the rule is re-checked on every read (`sanitizeSnapshots`),
and a snapshot is never edited or removed by the app.

**What one holds.** `source` ('device' or 'scheduled'), `model`
(`PREDICTION_MODEL_VERSION`), `through` (latest result date in its inputs),
`puzzle` (fingerprint of the five coordinates), `puzzleDated` (the file's city
ids named the date when it was taken), coverage (`roster`: players the app
had, the user and every rival; `unread`: players whose newest games could not
be read; `historyAt`: when the app's history was last uploaded), and per
player key `r` (rounded rounds), `t` (their weighted total) and `p` (the
competition rank of `t`: equal totals share a place, never a name or key
order; `sanitizeSnapshots` refuses any other `p`). Scoring reads `t`, ranking
only the players who had a prediction AND played, with the tie rule above.

**Which ones are scored** (`canonicalSnapshots(map, playedCities)`): the
earliest that is complete (`unread` empty; partial ones only with
`includePartial`), matches the cities actually played when those are known,
and, if it was taken from an undated file, has had that match confirmed: an
undated snapshot is never scored on its own.

**Two capture paths.**

- *Device* (`capturePreGameSnapshots`): whenever the card renders a window day
  that is verified and still before its cutoff, from the log the card reads.
  Complete by construction.
- *Scheduled* (netlify/functions/maptap-snapshot-capture.mjs, 03:17, 06:17 and
  09:17 UTC, accounts in `MAPTAP_SNAPSHOT_UIDS` only). Each run targets
  D = tomorrow (UTC). Its inputs are the app's own: on each page load an
  enabled account uploads every player by rival id (a MapTap username where it
  has one) and the round history the card reads, exactly as
  myProfileRounds / rivalRounds return it (`encodeRoundsHistory`, about 80 KB
  for the owner's log, re-sent only when it changes). The run adds, per player,
  each newer day from the public MapTap profile that the upload does not hold
  (`mergeLoggedAndFresh`: the log always wins a day it holds), which is what
  the app's next sync would add, and predicts with the app's own predictor
  (moved verbatim into stats.js). Netlify, not GitHub, because GitHub fires
  this repository's schedules 5 to 8 hours late and the cutoff is 10:00 UTC.

**Parity, measured on the owner's log (2026-11-17).** The decoded upload
predicts bit-identically to the card on all 2,500 player-days with located
cities (row order is preserved, so even summation order matches). A scheduled
capture of 2026-11-18 from the real log and the real profiles equals the card
for all 10 players, including Dean, whose public profile now returns 43 of the
125 days the log holds, and stays 10 of 10 when Dean has no username or when a
profile comes back empty. A rival with no MapTap username is predicted from the
log alone, exactly as the card does (the card cannot see newer games of theirs
either). An earlier version that predicted from public profiles only matched
8 of 10 and is not what shipped.

**Failures.** A run that cannot read a profile waits for the next run; the
09:17 run captures anyway with that player in `unread` (from the uploaded log)
and the snapshot is partial, never scored as the card's leaderboard. No
puzzle file, an unreadable one, or no predictable player stores nothing. A
second run the same morning finds the snapshot and stores nothing (`onlyIfNew`
per day and puzzle; a file rewritten before the cutoff gets a second one).
Failures are visible three ways: the function log (statuses and counts only),
the per-account `status/<uid>` record that the profile card shows ("last run
...: puzzle unavailable", "(some players not refreshed)"), and a day with no
snapshot. A store that cannot be read throws and Netlify marks the run failed.

**Puzzle timing, measured.** maptap.gg dates a file 1 to 2 days ahead
(2026-11-15: November 16-17 dated; 2026-11-17: November 18 dated, 19-21 not at
05:31 and 06:09 UTC). A capture that finds D undated still predicts it and
waits for the played cities to confirm it. The file's first five coordinates
and MapTap's recorded ones are the same numbers (every located day from
November 8 to 16, 2026), so the check is exact.

**Opt-out and deletion.** The profile card shows "Scheduled predictions: on /
off" for an enabled account. Off (`DELETE`) removes the roster, history, run
status and every stored snapshot and keeps `optout/<uid>`, which refuses any
device's roster (409) until "Turn on" sends `optIn`. Account deletion runs
`eraseScheduledPredictions` (sync-system) while the auth user still exists:
`DELETE ?scope=account` writes `gone/<uid>` first, then removes everything,
marker included; a roster sent after that is refused (410); a roster write or
a capture that lands during a delete re-checks the markers and removes what it
wrote; the next run a day later sweeps `gone/<uid>` and anything left under
it. Tabs also skip registering while the sync layer's deletion latch is set
(`window.__shevatoAccountDeletionLatched`). Deleting works for any signed-in
account, enabled or not, and repeats safely. If the function cannot be
reached, account deletion fails by name and keeps the credential so the user
can retry, like every other deletion step.

**Limits.** Daily capture has not been observed in production (the feature is
off until `MAPTAP_SNAPSHOT_UIDS` is set). A snapshot is only as fresh as the
upload for rivals without a username, and for anyone whose profile cannot be
read (recorded as `unread`). Rows the app would correct on its next sync
(a changed MapTap score on an already-logged day) are not re-read from MapTap.

**Backups.** The JSON export carries `snapshots` (only readable entries, byte
for byte). Import adds them with `mergeSnapshotMaps` while rivals and games are
replaced as before: nothing stored is removed, an id already present keeps its
stored entry, a repeated import adds nothing, an older backup without the
field changes nothing, and unreadable entries are counted and skipped.

## Past days in the predictions window (2026-11-15)

The day tabs run 3 days back, Today (4th, selected by default), 3 days ahead
(`PREDICT_PAST_DAYS` in `js/app.js`). Before this they ran Today plus six days
ahead. What a past tab shows, and where each number comes from:

- **A past tab reconstructs its prediction.** Pre-game snapshots exist since
  2026-11-17 (see "Pre-game prediction snapshots") but cover only days captured
  ahead of time, so a past tab still computes the prediction the same way the
  Spot-on badge does: `predictRoundsForPlayer` with `asOfISO` set to
  that day, which drops every round dated that day or later
  (`flattenRoundsForPrediction`). Games played after the day cannot move it
  (pinned in `e2e/quality.mjs`). What can move it is a round dated BEFORE the
  day that was synced or edited afterwards, because the predictor reads the
  game log as it is now. That is the same limitation the Spot-on rate has.
- **The puzzle comes from the synced games first.** `storedPuzzleCities`
  takes the cities stored on that day's synced games, the same order
  `citiesForPastDay` uses for Spot-on, and only falls back to the fetched
  maptap.gg file. Synced cities are year-safe: they come from MapTap's own
  `gameHistory`, keyed by the full `YYYY-MM-DD` and recorded at play time.
- **Actuals and ranks** are the logged games for that day, through the same
  `actualScoresForDay` / `actualScoresForRivalDay` / `roundRanksForDay` path
  as today.
- **No puzzle at all** (no stored cities and the fetch fails) shows "Puzzle
  unavailable" with a past-day message and no rows. A day with a puzzle that
  nobody logged shows predictions with empty Actual cells and reads "Not
  logged", as before.

## The daily puzzle file has no year (2026-11-15)

`this_day_in_history/<Month><Day>.js` is named by month and day and MapTap
rewrites it each year, so one URL serves different years' puzzles. Census of
all 366 files on 2026-11-15:

- **109** (August 1 to November 17) carry city ids `2026-MM-DD-<slug>`, each
  matching its filename.
- **26** (November 18 to December 13) carry no ids, only a comment
  `// ===== 2025 =====` AFTER the live array, above last year's archived
  version. That is an authoring comment, not data, so it is not trusted.
- **231** (January 1 to July 31, December 14 to 31) carry no year at all.
  December 14 to 31 still held 2025's puzzles; January to July hold 2026's.

Before the fix the app took any file that parsed. A future tab could show
last year's puzzle as this year's (December 29 to 31 2026 from 2025's files;
January 1 to 3 2027 from January 2026's, reproduced in the browser), and
because a past day's cache entry was trusted forever, a file fetched while
its day was still ahead stayed that day's puzzle permanently, including in
the Spot-on back-test (`citiesForPastDay`). The location names had the same
gap.

`dailyFileIsFor(src, iso, fetchedOnISO)` accepts a file only when it was
fetched ON `iso` (by provenance it is then exactly what MapTap serves players
that day; that MapTap plays this file's first five cities was verified in May
2026, per the comment above `parseDailyCitiesText` in `js/app.js`) or when every `id` inside the played `cities = [...]` array
starts with `iso` (ids in `secretMessages` or the archive below do not count).
Everything else is never cached and never used. Cache entries are v3
and written only after acceptance; a legacy v2 entry is trusted only when its
`cachedAt` falls on its own day (the cache is device-local, never synced).
Consequence: a future day whose file has no ids (on 2026-11-16: November 18
and 19) cannot be shown until it carries ids or becomes today.

**Pending is not an error (2026-11-16).** Until then every refusal set the
tab's `is-error` class, so November 18 and 19 were orange and read "Couldn't
load this day's puzzle" although both files downloaded and parsed (HTTP 200).
`fetchDailyCities` now resolves `{ status, cities }`: `ok` (accepted),
`pending` (200 and parsed, but `dailyFileIsFor` refused it, so it may be last
year's or this year's without ids; the wording never claims it is
unpublished), `error` (no URL, non-200, network failure, or fewer than five
parsed cities). Pending tabs are neutral (`is-pending`: dashed
`--border-strong`, `--muted-2` text, which is AA on every surface) and read
"Not yet verified"; orange is left to `error`. An entry used to be fetched
once per local day, so a pending or failed day stayed so until midnight or a
reload. Now `ensureSevenDayWindowLoaded` rechecks a `pending`/`error` entry on
any render at least `PREDICT_RECHECK_MS` (5 minutes, the file's own
`max-age=300`) after its last check, keeping its status while in flight (no
loading flicker, one request per due check; a past day showing the puzzle
stored on its synced games is never rechecked, since the file cannot change
what it shows), and `schedulePredictRecheck`
re-renders a selected pending/error day once the interval passes. The
acceptance rule itself is unchanged.

**An expired cache entry is still proof (issue #674, 2026-11-16).** An `ok`
entry for today or a future day is refreshed once it is 6 hours old. Until
then a failed refresh (network, non-200, unparseable) returned `error` and a
non-verifiable one `pending`, discarding the cached cities, so a morning visit
followed by an evening reload while maptap.gg was unreachable showed "Puzzle
unavailable" for a day whose verified puzzle was still in storage. The cached
cities were never the problem: the key carries the full `YYYY-MM-DD`, the
cache is device-local (not in the synced key list, and `fetchDailyCities` is
its only writer), and an entry passes `cachedDailyCities` only as v3 (written
after `dailyFileIsFor` accepted the file for that date) or as a v2 cached on
its own day. Expiry is a refresh schedule, not a loss of that proof. Now a
refresh replaces the entry only with a newly verified file; otherwise
`fetchDailyCities` returns the cached cities as `ok` with `stale: true`, the
entry is left byte-for-byte as it was, and the day window refreshes a stale
day on the `PREDICT_RECHECK_MS` schedule until a refresh verifies a file.
Past days are never refreshed (their entries never expire), so this only
affects today and the days ahead. A malformed, unversioned, early-v2 or
other-year entry is not proof and never stands in.

`cachedDailyCities` used to check only that `cities` was a 5-long array. Once
the fallback served expired entries, a damaged one (string or empty
coordinates, a `null` city) would have shown nonsense predictions or thrown in
the predictor and left the card on "Loading…", where before it failed safe as
"Puzzle unavailable" (both measured; the same entry under 6 hours old already
did this on master). It now also requires every city to have finite `lat` in
[-90, 90] and `lng` in [-180, 180], the rule `parseDailyCitiesText` applies to
everything it stores, so a damaged entry is ignored, fresh or expired, and the
next verified download overwrites it. Spot-on (`citiesForPastDay`) reads the
same rule.

Harness trap when probing this in a browser: `tests/browser/cdp.mjs`'s
`newPage()` answers every `this_day_in_history/*.js` from
`tests/browser/third-party.mjs`'s fixed, UNDATED "Lima" puzzle, so every day
but today renders pending there. To see live behaviour, serve the real files
through an `interceptNetwork` rule (consulted first).

**Why "fetched on the day" is evidence of the year** (checked 2026-11-15
against maptap.gg's own client). `js/jjbasics.js` builds `playDay` from the
player's local month and day and keys the game by that local day's full ISO
date; `js/data-loader.js` (`loadDailyGameScript`) runs
`data/this_day_in_history/<playDay>.js` and never reads the ids. So the puzzle
of a date IS the file served on that date: if MapTap has not rewritten a file
by its day, every player plays the old content that day and MapTap records it
under the new year. Accepting it is correct, and rejecting it would only hide
the real puzzle. Translated `<lang>/<playDay>.js` files exist for current days
and match the English coordinates and ids, and they 404 on undated days, where
MapTap falls back to English. On 2026-11-15, November 18's live array was its
2026 rewrite, not the archived 2025 puzzle below it.

What makes the provenance hold: the fetch uses `cache: 'no-cache'`. The file
is served `cache-control: max-age=300`, so a default fetch just after
midnight could return the previous evening's bytes (from that day's
future-tab fetch) labelled as fetched on the new day. That case follows from
the header and the HTTP cache rules; it was not reproduced in a browser.

Not verifiable: a file MapTap edits DURING its own day. Seven files around
2026-11-15 were byte-identical across an hour, and files are written days
ahead (November 16-17 already carried ids), but nothing proves a day is never
edited mid-day. A same-day download is refreshed every 6 hours while the day
is today and kept once the day passes. Synced games outrank it everywhere
(past tab via `storedPuzzleCities`, Spot-on via `citiesForPastDay`), because
MapTap's `gameHistory` records the cities each player actually played under
the full date.

## Dashboard width budget (why the continent band is a three-tier grid)

Two numbers govern every "make it fill the row" request on this dashboard:

- `.page` is `max-width: 1200px` with `1.25rem` side padding, so the content
  column tops out around 1157-1163px however wide the monitor is. Every
  dashboard block (profile card, network card, `#dash-summary`, the band,
  the predictions card, the rivalry grid) shares those two edges.
- The sitewide `assets/css/main.css` steps the root font by viewport:
  13pt above 1680px, 11pt from 981 to 1680, 12pt from 481 to 980, 11pt at
  480 and below. Everything here is sized in rem, so a wider monitor makes
  the cards BIGGER while the column stays the same. Wide is not roomier.

Measured consequence for the continent chips: one chip needs **14.5rem** to
keep a two-word name ("South America") on one line, so seven of them would
need ~1560px of row, which the column never provides. The band therefore
uses a grid with three tiers: `grid-auto-flow: column` (one row, equal
columns, flush to both edges) between 1160px and 1680px, the
`repeat(auto-fit, minmax(14.5rem, 1fr))` base outside that, and 2-up inside
the existing 480px block. The 1160px bound is measured, not guessed: a
seven-column row overlaps the score at a 1120px viewport and clears from
1140px (1160 is the shipped bound, for slack). In the one-row tier the two
American names wrap to a second line, which makes every card in that row one
text line taller; grid stretches all cards in a row to the same height, so
the row still reads uniform. The owner accepted that wrap on 2026-08-15 as
unavoidable inside 1160-1680.

**The rem-versus-px trap that cost a round.** The first version of this rule
shipped `minmax(12.5rem, 1fr)`, derived by taking a px measurement of the
widest chip and dividing by 16. The root font is only 16px in the 481-980
band; it is 14.667px (11pt) up to 1680 and 17.333px (13pt) above it, so the
tracks came out 26.4px short at 11pt (183.33 vs 209.78) and 30.5px short at
13pt (216.67 vs 247.20), and both American names wrapped almost everywhere -
cards 57.55px or 67.64px tall instead of their natural height. Always divide a chip measurement by the root font
*measured at that viewport*, never by 16. Because the chip is sized entirely
in rem, its natural width is one constant in rem across all three tiers
(measured with a worst-case "100.0" average: 209.78px at 11pt, 228.47px at
12pt, 247.20px at 13pt = 14.30 / 14.28 / 14.26rem), which is exactly why rem
is the right unit here.

Layout the current rule produces (7 continents, chips flush to
`#dash-summary`'s left and right edges at every width, no horizontal
scroll anywhere): 2+2+2+1 at 390-480, 3+3+1 at 768, 4+3 at 1024, 5+2 at 1159,
one row of 7 from 1160 to 1680 (the accepted wrap), and 4+3 above 1680.
Unwrapped card height is per font tier, not one number: 43.11px at 11pt,
46.84px at 12pt, 50.58px at 13pt.

## Paste panel: every writer of pasteState must refresh the save bar (fixed)

`refreshPasteSaveBar()` reads *all* of `pasteState`, so any input that mutates
it has to call the bar, not just the row it changed. A rival row's `input`
listener used to call `refreshPasteRivalRow()` alone, which made the bar a
snapshot of the state as of the last time my own textarea fired `input`. Two
symptoms, both live on production until 2026-08-15:

- Typing *my* score first and a rival's second left "Save day's games" disabled
  under "Paste at least one rival's score to save", even though the row already
  showed a correct `W +380` preview. Touching my own box again fixed it.
  Rival-first, mine-last always worked, which is why it survived so long.
- The mirror case: with the bar enabled, clearing the *rival's* box left the
  button enabled and the summary still claiming "Will save 1 game · 1W" while
  the row chip fell back to its empty dash. Clicking it did nothing, since `saveDay()`
  returns early on an empty target list.

Fixed by adding `refreshPasteSaveBar()` after `refreshPasteRivalRow(rival.id)`
in that listener (`js/app.js`, in `makePasteRivalRow`), the same row-then-bar
pairing `refreshAllPasteResults()` already used.

The other three writers were audited and are fine: `renderPasteSection()`
(prunes deleted rivals' entries, then goes through `refreshPasteMineUI()` and
`refreshAllPasteResults()`), `refreshPasteMineUI()` and `saveDay()`'s clear.
Rival add/delete and a cross-tab `storage` event both land in
`renderDashboard()` and therefore in `renderPasteSection()`. `#paste-date` has
no listener at all and the bar never reads the date, so nothing is needed
there.

Contrast (2026-08-15, was defect 28): `.paste-collapse-hint` uses
`var(--muted)`, not `var(--muted-2)` - the darker step measured 3.63:1 on the
card at 0.72rem (axe serious fail). The a11y browser suite scans this app's
root and fails on any serious violation, so keep hint-sized text off
`--muted-2`.

## One definition of a countable game (dashboard strip vs banner, fixed 2026-08-22)

Every figure that describes MY overall record reads the game log through
`eligibleH2HGames(games, knownRivalIds)` (js/stats.js): a real object with a
string `rivalId` and a valid `YYYY-MM-DD` date, both sides played, and the
rival still on the list. `overallRecord` builds the W-L-T, win %, per-game
and per-day averages on top of it; `periodRecords` applies the same rule for
the Records view. Callers: `renderDashSummary` (the strip), `renderRecordBanner`
(via `periodRecords`), the profile card's "Tracked H2H games" / "Your H2H
avg", and `actualScoresForDay` for the predictions card.

Why it had to be one function: the 2026-08-22 audit seeded a game whose rival
had been deleted (reachable because the rival list and the game log sync under
separate keys) and the strip read `5W · 4L · 1T over 10 games` while the banner
right above it read `5W · 3L · 1T`. The strip filtered on `bothPlayed` alone;
the profile card counted `state.games.length` ("11 games where both players
played" with a rival-only day in the log) and averaged `getMyTotal` over
rival-only rows as zeros (618 instead of 744). Three views, three private
definitions of "a game". Do not add a fourth: new aggregates take the eligible
list.

The History view still lists orphaned rows on purpose (with their delete
button), so a stranded game is visible and removable rather than invisible.

## Dates are local calendar days (UTC+ drift fixed 2026-08-22)

A day in this app is the user's LOCAL calendar day: the day MapTap showed
them, the day on a game row, the day a heatmap cell stands for. The helpers in
js/stats.js ("local calendar dates") are the only place date arithmetic and
formatting happen:

- `todayISO()` / `localDateISO(Date)` read local components.
- `addDaysISO`, `daysBetweenISO`, `dayOfWeekISO` work on the parsed parts
  through `Date.UTC`, so they are timezone-free.
- `formatDate(value, style)` accepts a `YYYY-MM-DD` day OR a full ISO datetime
  (the profile card's `verifiedAt` is `toISOString()` output, MapTap's
  `joinDate` is a datetime too), a Date or an epoch, and returns `''` for
  anything it cannot read. A datetime formats as the local day it falls on.

The trap that motivated this: `Date#toISOString` is always UTC, so a local
midnight east of Greenwich is the previous day. app.js used that in
`addDaysISO`, the calendar heatmap's day walk and the 7-day prediction window,
which for a Berlin user put "Fri 21" before "Today 22" in the day tabs and
ended the heatmap on yesterday (today's game never appeared). Separately, the
old `shortDate` appended `T00:00:00` to whatever it got, so the profile card's
"Last verified" and "joined" rendered empty. `tests/stats.test.js` runs the
helpers in child processes pinned to America/Chicago, UTC, Europe/Berlin and
Pacific/Auckland and requires the same local day from all four (and proves the
legacy expression disagreed).

Rule for new code: never build a Date from a bare `iso + 'T00:00:00'` and then
call `toISOString()`; never `Date.parse` a day string to do arithmetic. Use the
helpers. The only `toISOString()` calls left in app.js produce timestamps
(`verifiedAt`, `exportedAt`), which is what they are for.

## Backup import is validated before it replaces anything (fixed 2026-08-22)

`importData` parses the file, then hands the object to `sanitizeBackup`
(js/stats.js) and only replaces state after the user confirms the cleaned
counts. The contract (documented above the function): every rival and game is
rebuilt as a fresh plain object with only the known fields; a row that cannot
be made safe (no string id, no valid date, no side played, not an object) is
dropped and counted; score arrays must be five finite 0-100 numbers or they are
dropped as a field; scalar totals must be finite 0-1000; `cities` survive only
as five `{lat, lng, name}` entries with `coordNum`-coerced coordinates; a file
that is not `{rivals: [], games: []}` is refused outright with "Nothing was
changed". String ids are accepted verbatim (`__proto__` included: every
consumer keys by Map or null-prototype object).

Before this, a backup containing `null` rows or a game without a date was
persisted as-is and five of the six views threw on every render until a good
file was imported; "Clear games" would not have fixed the rival list.

### The regression test for it could not fail (2026-09-06)

`e2e/audit-2026-08.mjs` D1 proved the sanitiser by asserting the state left
AFTER a junk import: two rivals, one game. The "one game" half is the load-
bearing one - it says the four junk games were dropped - and it was written as
`JSON.parse(after).length === 1` against a fixture seeded with
`seed.games.slice(0, 3)`. Nothing in the assertion tied it to that 3. Reseed the
block with a single game, or let the seed drift, and the check passes while
proving nothing at all.

The block had already read the pre-import state into `before` on its first line,
and then discarded it with `void before;` thirty-seven lines later - so the
value that makes the assertion falsifiable was computed, paid for, and thrown
away. It is now part of the check (`JSON.parse(before).length === 3`).

**The general shape, worth recognising elsewhere:** an assertion about a final
count is only a test if something pins the initial count. A `void x;` sitting on
a read that the nearby assertion obviously wants is a strong signal that the
check was weakened during a refactor rather than deliberately narrowed - this
repo leaves `no-unused-vars` OFF on purpose, so those statements are never
required and are only ever camouflage.

## WhatsApp exports: formats and day/month inference (rewritten 2026-08-22)

Parsing lives in js/whatsapp.js (pure, unit-tested). The header regexes read
Android (`8/10/26, 21:05 - Name:`) and iPhone (`[8/10/26, 21:05:12] Name:`)
shapes with optional seconds, optional AM/PM (including `a.m.`), `/`, `.` or
`-` separators, 2- or 4-digit years, year-first dates, and the U+200E/U+200F/
U+202F/U+00A0 characters iOS puts around the time. The old importer matched
exactly one shape (24-hour Android, month-first), so a US phone with a 12-hour
clock or any iPhone produced "No WhatsApp messages found".

Day/month order is never assumed. `detectDateOrder` weighs evidence across
the file: a first field above 12 (day-first), a second field above 12
(month-first), a 4-digit first field (year-first), and the month named inside
a MapTap share body ("Aug 10" settles whether 8 is the month). With no evidence
the result is flagged uncertain and the modal shows a month/day vs day/month
select with a warning instead of guessing; contradictory files go with the
majority but stay flagged. The old heuristic compared the body month to a
header "month" that was really a day, which dated DD/MM exports a year off.

`dayBucketDate` decides the calendar day: the body's own date wins over the
header (a 1am share is yesterday's puzzle), the year comes from the header
and steps across New Year in either direction, and a body day the year does
not have (Feb 29 in a common year) yields null. Such shares are counted as
"undated" and reported in the modal, never rolled over to Mar 1. The same
rule protects the paste panel: `parseMapTapScore` exposes `dateParts` and
refuses to stamp a non-existent day.

## Accessibility: the empty-state scan lie (fixed 2026-08-22)

The shared a11y suite scanned this app at its root with fresh storage. That
state has no leaderboard rows, no prediction chips and no matrix cells, so two
critical and several serious violations shipped unnoticed: `aria-sort` on
`th[role=button]` (not allowed on a button), a `.pred-day-tabs` `tablist`
whose children were plain buttons, `aria-label` on a `span.row-note-pill`
(prohibited on a generic element), unlabeled `#history-rival-filter` /
`#history-result-filter`, scrollable wraps that keyboard users could not
focus, and `--muted-2` (#6b7280) at 3.63:1 under every small label it carried.

What changed, and the rule each one leaves behind:

- Sortable headers: `aria-sort` stays on the `<th>` (valid on a column
  header); the control is a real `<button class="lb-sort-btn">` inside it that
  fills the cell. Never put `role=button` + `aria-sort` on the same element.
- The prediction day strip is `role=group` with `aria-pressed` buttons. ARIA
  tabs need tab panels; toggle buttons that select a day are not tabs.
- Icon-only pills use `role=img` + `aria-label`; `aria-label` on a bare span
  is ignored by assistive tech and flagged by axe.
- Every horizontal scroller (`.matrix-wrap`, `.games-table-wrap`,
  `.leaderboard-wrap`) has `tabindex=0`, `role=region` and a label.
- `--muted-2` is now #8e96a8 (5.7:1 on `--surface`, 4.5:1 on `--surface-3`),
  the records toggle's active colour is #a5b4fc (6.6:1 on its soft accent),
  and the leaderboard header text uses `--muted`. Keep hint-sized text on
  those tokens; do not reintroduce a darker step.
- Modals share one `openModal` / `closeModal` pair: focus moves in, Tab and
  Shift+Tab cycle inside the panel, Escape closes the top-most dialog, and
  focus returns to the element that opened it. The delete-rival confirmation
  is a styled modal like delete-game and clear-games; `window.confirm` is
  gone from the rival path.
- Rival pages are reachable by keyboard: the card name is a real link
  (`#rival/<id>`), as is the leaderboard name cell; the card and the row stay
  clickable for pointer users.
- Every control shows a focus ring via a scoped `:focus-visible` rule
  (main.css zeroes outlines on some controls, hence `!important`).
- The suite now also scans two SEEDED MapTap Rivals states and waits for
  rendered rival cards and prediction rows before injecting axe; the app's own
  `e2e/quality.mjs` scans every rendered view. A green scan of an empty page
  is not coverage.

The share toast is `pointer-events: none` by design (it floats over tables).
The Undo toast is the same element with a button, so `.has-action` restores
`pointer-events: auto` and the toast carries `z-index: 2000`; without both the
button rendered but a coordinate click landed on the footer link beneath it.
Hit-test interactive overlays with `elementFromPoint`, never `element.click()`.

## Responsive containment (390-1160, fixed 2026-08-22)

- Horizontal scrollers announce themselves. app.js stamps
  `data-scroll="none|start|middle|end"` on `.view-tabs`, `.pred-day-tabs`,
  `.matrix-wrap`, `.games-table-wrap` and `.leaderboard-wrap` (scroll, resize
  and a MutationObserver on `main`), the tab strips fade the edge with more
  content through a mask, and the bordered wraps paint scroll shadows with the
  `background-attachment: local/scroll` technique. At 390px three of the six
  view tabs used to sit off-screen behind a hidden scrollbar with nothing
  hinting they existed.
- At 480px and below the seven prediction day tabs share the row (`flex: 1`)
  instead of scrolling, and nothing in the predictions card or the card chrome
  drops under ~0.72rem (10.5px at the 11pt phone root). Density comes from
  padding, not from text size.
- The matrix keeps its natural width on phones (`table-layout: auto; width:
  max-content; min-width: 100%`) and scrolls inside its wrap; squeezing the
  fixed-layout table to 390px made cells overlap. The rival chips ellipsize
  their text.
- Long rival names (the audit used 57 characters) wrap inside every card
  (`overflow-wrap: anywhere` on summary values, card names, the rival header,
  drama lines, record rows) and single-line labels (`.continent-scores .col
  .k`, `.lc-avg-them`) ellipsize with the full name in `title`. A long name in
  the "Toughest rival" summary card used to widen the page by up to 53px at
  1024-1160px.
- Touch targets: finish-position rows, name toggles, day links and score
  links get ~2rem hit areas under `(hover: none)` or 768px and below, through
  padding/negative-margin pairs that leave desktop layout unchanged.

The continent band's three-tier grid (section above) is untouched.

## Narrative copy must be mathematically true (2026-08-22)

`streakDrama`: a current win streak EQUAL to the previous best is one win
short of a record, so the line reads "level with your record: win today to
break it" (it said "match your record"); the losing-streak mirror reads "level
with your worst slump". `consistencyLabel` bands σ of the DAILY total at
60/110: the old 10/20 cut-offs were round-score numbers, so every real history
read "Streaky". The trend chart's y-axis floors at 0 (a short history started
it at -50). "Biggest swings" reads totals through `getMyTotal` /
`getTheirTotal`; a game that carries only round arrays rendered
`undefined–undefined`. Copy that counts things goes through `countNoun` ("1
game without geo data"), which avoids verb agreement altogether ("1 game have").

"Leave network" while signed out clears the local cache only; its status line
now says exactly that and tells the user to sign in and leave again to remove
the published profile (`leaveNetworkMessage`). It used to claim "You left the
rival network". A sync attempt without an own username opens the profile card
for editing and focuses the username input (`focusProfileUsername`); the old
message pointed at a Settings field that no longer exists.

## Dialogs live above the shared site chrome (fixed 2026-08-23)

The site's stacking ladder, and where this app sits on it:

| z-index | what | where |
|---|---|---|
| 9000 | back-to-top button | `assets/css/back-to-top.css` |
| 10001 | fixed `#header` | `assets/css/main.css` |
| 10002-10004 | skip link, slide-out `#menu`, sign-in / sign-out / delete-account dialogs | `main.css`, `firebase-auth.css` |
| **10010** | **every `.modal` in this app** | `css/styles.css` |
| **10020** | **`.share-toast`** | `css/styles.css` |
| 10100 | offline banner | `assets/css/sync-status.css` |

App styles must not restyle shared chrome, so the app layer rises rather than
the header dropping; 10010 is the number fpl-planner's player drawer already
uses for the same reason, which keeps one ladder across the site. The five
dialogs (`rival-modal`, `delete-rival-modal`, `delete-game-modal`,
`clear-games-modal`, `wa-modal`) all hang off `.modal`, and both `.modal` and
`#header` are children of `<body>` with no stacking context in between, so the
comparison is direct.

Until 2026-08-23 `.modal` was `z-index: 100` (from the app's first commit,
`0bf855c`). The header strip therefore stayed lit above the backdrop and
`document.elementFromPoint(5, 5)` returned the site `logo`: a click at the top
of the screen NAVIGATED AWAY from the app with the dialog still open. No data
was lost, which is why it survived so long; the 2026-08-22 audit saw a
"backdrop click closes" probe fail up there and mis-attributed it to the probe.

The `.share-toast` correction shipped with it: the base rule said 9999 and a
later rule added in the 2026-08-22 pass re-declared it as 2000, silently
LOWERING the toast under the header. It went unnoticed because the toast sits
at the bottom of the viewport. There is now one declaration (10020, on the base
rule) and the later block carries only the `pointer-events: auto` that
actionable toasts need; do not re-declare the z-index there.

### A route change closes open dialogs (fixed 2026-08-23)

Raising the dialog layer exposed a second, older defect. `applyUrlHash` is the
single route entry point (init and the `hashchange` listener both call it), and
it re-rendered the view UNDER whatever dialog was open. Reach it with browser
Back/Forward, a hand-edited URL, or a restored tab: the rival editor would sit
over a different rival's page still holding the FIRST rival's name, colour and
icon, and Save would write to the rival the user was no longer looking at.

Invisible before the stacking fix, because a dialog at z-index 100 did not
block the page beneath it - you could simply click past it. It also silently
broke the audit's own network probe, whose delete sequence had been passing
only because a stale dialog let clicks through to the page.

`applyUrlHash` now calls `closeAllModals()` first, which routes each open
dialog out through its OWN closer (`modalCloser(id)`), not bare `closeModal`,
so editing state, the WhatsApp draft and any pending delete are cleared too.
Add a dialog and `tests/stacking.test.js` fails until `modalCloser` has a
branch for it.

Two layers of regression cover this:

- `e2e/quality.mjs` pins the behaviour by hit-testing, not by screenshot: for
  each of the five dialog types it asserts `modalZ > headerZ`, that
  `elementFromPoint` at the header strip AND at the logo's own centre lands
  inside the modal, that no `#header` descendant is reachable, and that the
  panel wins over its own backdrop, at 1280 and at 390. A real coordinate
  click over the logo must leave `location` unchanged. Computed z-index alone
  would not catch an ancestor stacking context swallowing the raise, which is
  the failure mode worth guarding.
- `tests/stacking.test.js` is the cheap half, so a regression also fails in
  `npm test` on every PR rather than only in the slower browser job. It parses
  the SHIPPED stylesheets (app, `main.css`, `sync-status.css`) instead of a
  hardcoded table, so raising `#header` in the shared chrome fails here too;
  it asserts `.share-toast` declares its z-index exactly once; and it pins the
  `closeAllModals()` call and a closer per dialog id. Every guard here was
  proven to fail against the pre-fix code before being kept.

## "Path to parity" counts future wins, not rewritten history (fixed 2026-08-23)

The rival page's parity card used to report `ceil((losses - wins) / 2)` and
call the result "flipped results to reach parity". The arithmetic answers a
real question - how many PAST losses would have to be rewritten as wins for
the record to even out - but that is not a thing a player can do, and nobody
reads it that way. At 26W/128L/1T it said **"Need 51 flipped results"** when
the honest answer is **"win your next 102"**.

The halving is the whole bug: rewriting a past loss moves the gap by TWO (one
off the losses, one onto the wins), while a future win moves it by ONE. So the
old figure was exactly half the distance a player actually faces.

`parityOutlook(record)` in js/stats.js is now the single source for this, and
it is total rather than only defined when behind:

| Record | Card |
|---|---|
| 26W · 128L · 1T | Path to parity - "Need 102 more wins to even the record" |
| 9W · 10L | Path to parity - "Need 1 more win to even the record" |
| 64W · 64L · 3T | Record balance - "The record is even" |
| 0W · 0L | Record balance - "No decided games yet" |
| 12W · 5L · 2T | Record balance - "Ahead by 7 wins" |

Notes that matter:

- **Ties never move the distance.** A tie is neither a win nor a loss, so it
  cannot close the gap; it is still printed in the record line so the sub-text
  adds up to the games played. `4W/9L` needs 3 more wins whether there are 0
  ties or 100.
- **Never a negative or fractional ask.** `winsNeeded` is `max(0, losses -
  wins)` over floored, non-negative counts, and the tests sweep every
  0-20 x 0-20 record asserting `wins + winsNeeded === max(wins, losses)`.
- **The title changes with the state.** "Path to parity" only describes the
  behind case; even and ahead render under "Record balance". A single title
  would have to lie in two states out of three.
- **This is W/L parity, not a 50% win rate.** They differ once ties exist: at
  26W/128L/1T, 102 more wins gives 128W/128L/1T (even record, 49.8% overall),
  and 103 gives exactly 50.0%. The card is about the record, and says so.

The figure appeared in exactly one place; there is no second copy to keep in
step. `tests/stats.test.js` covers the five reported cases plus junk input,
and `e2e/quality.mjs` pins the rendered card - text, tone class and that it
fits its column without clipping - at 1280 and 390 for behind, even and ahead.
Both were proven to fail against the old halved figure before being kept.

## Deliberate behaviour, not open defects

Collected so a future audit does not re-file them. Each was verified, judged
and kept as-is:

- **Duplicate `(rival, date)` rows are merged, not listed.** This used to
  read "never auto-pruned"; it was reversed on 2026-09-13 once the sync
  record merge made duplicates an ordinary two-device outcome. See "Two
  devices, one day". Orphaned games (below) are a different case and still
  stay visible.
- **A stale rival id in the saved matrix selection is left alone.**
  `confirmDeleteRival` prunes the deleted id from `state.matrixSelection`, but
  only on the device that did the delete: the rival list and the selection sync
  under separate keys, so another device can boot with a selection naming a
  rival that is gone. `matrixRivals()` filters the selection THROUGH
  `state.rivals` rather than trusting it, so the stale id is inert. Pruning it
  on load would let one device's delete quietly rewrite another's saved view.
  Pinned in `e2e/quality.mjs`.
- **Orphaned games (rival deleted elsewhere) stay in History.** They are
  excluded from every aggregate by `eligibleH2HGames` and shown in History
  with their delete button, so a stranded row is visible and removable rather
  than invisible. Auto-pruning would let one device's delete destroy another
  device's data under per-key last-writer-wins sync.
- **Rival deletion has Undo, not a recycle bin.** `confirmDeleteRival` keeps an
  in-memory `state.lastDeletedRival` snapshot (rival, its games, its index in
  the list); the toast offers Undo for 8s and `undoDeleteRival` splices the
  rival back at its original index, re-appends the games and re-links the
  network pair. The snapshot is memory-only, so it does not survive a reload.
  A persistent trash would be a second storage key to sync, reconcile and
  garbage-collect for an action that already asks for confirmation and shows
  the rival's name and game count before it happens.
- **The shared auth modal stays light-themed.** `assets/css/firebase-auth.css`
  pins `color-scheme: light` for a Chrome-autofill reason; theme it
  accent-only, scoped, and never darken it.

## Audit recommendations deliberately not taken (2026-08-22)

- Rival-vs-rival predictions: the matrix already compares rivals on shared
  days and the predictions card ranks everyone on the day's puzzle; a third
  surface would add density, not information.
- Notifications or any "your rival just posted" push: no backend for it, and
  the drama line already says "Ari already posted today, your move".
- Forbidding near-duplicate rival names: two real friends can share a name;
  the modal warns ("You already have a rival named Ari") and the icon/colour
  tell them apart.
- Blocking future or far-past paste dates: both are legitimate (logging a
  missed week, fixing a wrong year); the hint makes the date unmissable
  instead.
- Export carrying the MapTap username/profile: the backup is the game data;
  re-verifying on a new device is one click and keeps the profile snapshot
  honest.

## What the unit tests reach, and what they still cannot

`tests/stats.test.js` and `tests/network.test.js` `require()` the two dual-
export modules directly. `js/app.js` is one big IIFE with no module exports,
but since 2026-08-15 it ends with a `window._testExports` block (rising-shows
`_rsTestExports` precedent) exposing pure helpers for node:
`classifyContinent`, `continentBreakdown`, `computeMatrixCell`,
`mergeMatrixCells`, `matrixCellViewModel`, `rivalSummary`, `upsertPastedGame`.
`tests/app-helpers.test.js` loads app.js with `node:vm` into a sandbox
(document stuck at `readyState: 'loading'` so `init()` never runs, a
never-settling `fetch`, Map-backed localStorage seeded per context so
`rivalSummary` and `streakDrama` see a known game log; `document.baseURI`
must exist because `FIRESTORE_MODULE_URL` is computed at parse time, and
`window.MapTapWhatsApp` must be provided like the other two modules). vm-realm objects fail
`assert.deepEqual` from `node:assert/strict` on prototype identity, so the
harness JSON-projects them (`plain()`) before comparing.

Since 2026-08-24 `_testExports` also carries `syncAllSummary`, and the MapTap
sync merge itself moved into `js/stats.js` as `mergeMapTapSync` (pure, `makeId`
and `now` injected the way `sanitizeBackup` takes `makeId`), so both halves of
the sync round are covered in `npm test` rather than only in a browser.

Still outside unit-test reach: the paste panel DOM flow around `saveDay`,
`locationStats` / `carryChoke`, the predictions card assembly, the fetch half
of the sync (`syncMapTapForRival`), the network Firestore calls, and every
render path. Since 2026-08-22 the WhatsApp parser (`js/whatsapp.js`), the
backup validator and the date helpers are pure and unit-tested, and
`e2e/quality.mjs` covers the rendered paths the audit found broken (seeded
axe at 1280 and 390, keyboard reachability, modal focus, delete/Undo,
paste-date reset, refused imports,
WhatsApp formats, overflow at 390/1100, and since 2026-08-23 the dialog
stacking block); the `.features/` plans hold the rest.

Two gaps the 2026-08-23 pass closed, both in `e2e/quality.mjs`:

- **Every breakpoint, not just the ends.** The overflow sweep runs six views at
  390, 480, 768, 1024, 1159, 1160 and 1280, so the 1159/1160 pair that brackets
  the continent band's grid switch is checked from both sides.
- **A positive-UTC RENDERED page.** A second page runs under CDP's
  `Emulation.setTimezoneOverride` at `Pacific/Auckland` (UTC+12) and asserts
  the day tabs put the local Today 4th, the summary counts today's game, and the
  heatmap ends on the browser's own local day. Use the CDP override, NOT the
  `TZ` env var: snap-confined Chromium ignores `TZ`, so the audit's Berlin
  probe silently ran in the host zone and only its own precondition check
  noticed. The probe asserts the zone took effect before trusting anything
  else. The helpers themselves stay pinned by the four-zone child-process test
  in `tests/stats.test.js`, which is date- and host-independent.

`e2e/quality.mjs` is 126 checks and is PINNED in `tests/browser/run.mjs`
(`EXPECTED_CHECKS`), the only app-owned suite that is. Two reasons it needs the
pin: a suite that returns early "passes" everything it did run, and since
2026-08-23 an axe scan that exceeds the driver's 45s send timeout records its
own FAIL instead of unwinding to the outer catch. Containing the throw keeps
one slow scan from dropping the other 50-odd checks (it turned a run into
19-of-71 on a loaded machine), but it also means a shrunken run would look
green without the pin. Change the number in the same commit as the checks.

Two separate causes were behind the aborts this suite kept hitting, and only
one of them was environmental:

- **Contention.** Several Chromium instances from other checkouts on the same
  box slow every CDP round trip. Do not raise the shared 45s timeout in
  `tests/browser/cdp.mjs` to chase it: that value bounds every suite in the
  repo and a real hang should still fail. Two runs of `tests/browser/run.mjs`
  at once also share CDP 9222 and poison each other; wait one out.
- **`goto()` on a fragment-only URL, which was the real one.** `Page.navigate`
  to a URL differing only in the hash is a SAME-DOCUMENT navigation, so
  `Page.loadEventFired` never arrives and `goto` waits out its full 20s guard.
  At ~16 view changes that is over five minutes of dead wait, and a session
  kept alive that long starts timing out its own `Runtime.evaluate` calls -
  which is why the aborts moved around and looked random. The suite now uses a
  local `hashTo()` that assigns `location.hash` in-page. Faster, and it drives
  the REAL `hashchange` route rather than a synthetic navigation, so it also
  exercises the dialog-closing fix above. Reserve `goto()` for genuine
  cross-document loads (the seed page, the first app load).

**One sanitiser guards every entry path (fixed 2026-08-22).** `importData`
used to check only `Array.isArray(parsed.rivals)` / `Array.isArray(parsed.games)`,
assign them verbatim, persist, and only then render, so a junk backup was
already in storage when the render threw and the `catch` labelled it "Could
not parse backup file" - every view, and through `applyUrlHash` every
subsequent page load, stayed broken until storage was cleared. Now a pure
`sanitizeBackup(parsed)` (exported through `_testExports`) runs BEFORE
anything is written, by all three readers of stored lists: `importData`, the
module-level boot (`state.rivals` / `state.games`) and the cross-tab
`onExternalStorage` handler. It returns `{ data, rejected[], repaired[] }`:

- rejects non-objects, rivals without a name, duplicate rival ids, games
  without a `rivalId`, dates that are not a real calendar day (`2026-02-30`
  parses in JS and used to roll to Mar 2), round arrays that are not five
  numbers in 0-100, and non-numeric `myScore`/`theirScore`;
- repairs what is safe: assigns ids where missing, coerces numeric strings,
  fills colour/icon/createdAt, derives a missing total from the rounds;
- keeps legitimate legacy shapes untouched - a totals-only record
  (`myScore`/`theirScore`, no arrays) and a rival-only synced day both
  round-trip byte-for-byte, and a clean export reports zero repairs.

The import dialog is honest about the outcome: the confirm names how many
entries will be skipped and the result reads "Imported N rivals, M games.
Skipped K invalid entries: <reasons>." A file where nothing survives is
refused outright and current data is left alone. At boot, a corrupted
`maptapRivalsGames` (`{"a":1}`, null entries) no longer crashes rendering:
the surviving entries load and a toast says how many were skipped.

Two NaN paths were closed at the same time, because sanitising new writes
does not clean logs already on disk: `weightedTotal` treats a non-finite
slot as 0, and `average`/`stdDev` filter non-finite values, so one bad
record can no longer blank the dashboard "Avg score" or print a literal
"NaN" in the rival view and leaderboard. Renderers that format a number
(`rivalryScore`, avg delta, the profile card's MapTap figures) guard with
`Number.isFinite` as a second line of defence; `renderProfileCard` no longer
throws when a stored snapshot has no `avgScore`.

Regressions: `tests/app-helpers.test.js` (sanitizeBackup junk / `__proto__` /
legacy / round-trip / stringy-number cases, plus a boot test that seeds a
corrupted log), `tests/stats.test.js` (the NaN contract) and
`apps/maptap-rivals/e2e/audit-2026-08.mjs` (the real `#import-file` input
with fixtures written under `.screenshots/`).

Where a defect lives in app.js but is *visible through* a pure function's call
contract, the test file states the contract in a comment and stubs the app.js
side faithfully rather than conveniently (see the classifier stub above).
Tests asserting the correct behavior of a still-shipped defect carry
`{ todo: 'KNOWN DEFECT: <summary>' }`; as of 2026-08-23 the maptap suites
carry ZERO todos and ZERO skips. The three that once existed (null-coordinate
Africa bucket, two `'__proto__'` player-key cases) were fixed on 2026-08-15
and their tests flipped to plain regressions, and nothing has been added
since: there is no shipped defect this suite is asserting around.

The `'__proto__'` fix pattern: every accumulator keyed by an id that can come
verbatim from untrusted data (rival ids via backup import, dates via a remote
profile payload, network uids via a hand-seeded cache) either builds in a
`Map` and returns through `Object.fromEntries` (stats.js:
`positionHitsForDay`, `accumulatePositionHits`, `finishPositionsForDay`,
`fieldSharesForDay`, `competitionRanksForDay`, `accumulateFinishPositions`,
the `runningRivalPeriodRecords` snapshots, `mapTapHistoryToRounds`) or is
`Object.create(null)` (app.js: the calendar `dayMap`, `netStringMap`, both
network `directory` builders). `Object.fromEntries` defines own data
properties, so `'__proto__'` lands as data and the plain-object return shape
(which `assert.deepEqual` and all callers rely on) is preserved.

## Verifying the dashboard in headless Chrome

The repo's screenshot helper writes its probe into the primary tree's repo
root, so it is the wrong tool inside a worktree. What works: serve the
worktree root (`python3 -m http.server 8082 --directory <worktree>`), put a
seed page under the gitignored `.screenshots/` that writes
`maptapRivalsRivals` / `maptapRivalsGames` / `maptapRivalsMe` into
`localStorage` and then `location.replace()`s to
`/apps/maptap-rivals/index.html#dashboard` (same origin, so the seed sticks),
and point chromium at the seed page.

Second trap (cost an hour on 2026-08-22): a long-lived headless profile
serves a CACHED `index.html` / `app.js` across navigations, so a probe can run
against markup from before your edit (elements "missing", handlers absent).
Send `Network.setCacheDisabled` on every CDP session, or use a fresh
`--user-data-dir` per run.

Probe trap: the paste panel's inputs (`#paste-mine-input`, `#paste-date`) are
static markup, so polling for them says nothing about whether `init()` has run
and attached its listeners. Poll for rendered content instead
(`.paste-rival-row`, `#dash-summary .dash-summary-card`), otherwise the probe
dispatches events into a page with no listeners and reports a phantom bug.
`--dump-dom` prints the top document only, so an iframe probe has to copy its
findings into the parent document to be readable.

Three more probe gotchas from the 2026-08-22 audit:

- File inputs: `DOM.setFileInputFiles` on `#import-file` / `#wa-import-file`
  does not fire `change` on its own, and the snap Chromium cannot read files
  under `/tmp` (`files.length` stays 0, no error). Write fixtures under the
  gitignored `.screenshots/` and dispatch `new Event('change',
  {bubbles:true})` after setting the files.
- Hash URLs and `seedAndReload`: `Page.navigate` to a URL that differs only
  in the fragment is a same-document navigation, so `seedAndReload(s, APP +
  '#rival/r1', ...)` never reloads and the view keeps the pre-seed state.
  Seed on the bare app URL, then `goto` the hash.
- The MapTap profile endpoint is a CORS-preflighted POST
  (`MAPTAP_PROFILE_URL`, body `{data:{nickname}}`, JSON content type):
  `Fetch.fulfillRequest` stubs must also answer the OPTIONS preflight with
  `Access-Control-Allow-Headers: content-type` or every stubbed verify
  reports "Failed to fetch". The real endpoint answers localhost origins, so
  an un-intercepted probe hits production data (read-only).

Two more, learned while writing `e2e/audit-2026-08.mjs`:

- **The paste panel is a collapsed `<details>`.** Chromium keeps reporting the
  last-known geometry for content inside a closed one
  (`content-visibility: hidden`), so `#paste-save-all`'s rect looks plausible
  while `elementsFromPoint` at its centre returns the site footer that is
  actually painted there. A coordinate click then does nothing and
  `element.click()` "works", which reads as an app bug and is not one: open
  the panel (`.paste-collapse-summary`) before typing or clicking.
- **`scrollIntoView` is a no-op on these pages** (the site chrome sizes
  `<html>` to the viewport), so `clickSel`, which scrolls and reads the rect
  in one evaluate, clicks stale coordinates for anything below the fold.
  Scroll with `window.scrollTo(0, rect.top + scrollY - innerHeight/2)`, settle,
  then click.
- Pages in one browser share an origin and therefore one `localStorage`:
  clear the `maptapRivals*` keys before each seeded block or the previous
  block's games leak into the next one's assertions.

## Orphan games count nowhere (fixed 2026-08-22)

A game whose `rivalId` has no rival is reachable through per-key sync: two
devices carry the rival list and the game log as independent keys, so a
delete on one can be half-undone by the other. Until 2026-08-22 only
`periodRecords` (Records, via `liveRivalIds()`) and the Leaderboard ignored
those games, while `renderDashSummary`, the record banner and `renderHistory`
counted them - the dashboard said "across 2 rivals / over 4 games" with two
ghosts included, and History showed rows with an empty rival cell that the
filter could neither isolate nor exclude.

One selector now decides it everywhere: `liveGames(games, rivals)` (exported
through `_testExports`), used by the dashboard summary, the record banner's
period records, History and both predictions-accuracy passes. Its twin
`orphanGames()` feeds a notice at the top of History - "N games without a
rival ... not counted anywhere until you reassign or delete them" - with a
rival picker plus Reassign and a confirmed Delete. Nothing is auto-pruned:
the owner decides, which is the rule the sync design already implies.

Regressions: `tests/app-helpers.test.js` (`liveGames` / `orphanGames`) and
the D2 block in `e2e/audit-2026-08.mjs` (summary counts, History rows, the
notice, and a Reassign that persists).

## Every ISO date walk goes through `localISO` (fixed 2026-08-22)

`toISOString()` on a local-midnight `Date` reports the UTC date, which in any
UTC+ zone is the previous day. `todayISO` compensated for the offset;
`addDaysISO` and the heatmap walk did not, so in Asia/Jerusalem or
Pacific/Kiritimati the same seed rendered a blank leading week and stopped at
yesterday while the paste date, predictions and "Today" said today.

`localISO(date)` is now the single serialiser and `todayISO`, `addDaysISO`
and the heatmap all call it. The week walk itself moved into a pure
`buildHeatmapWeeks(firstGameISO, today)` (exported), unit-tested under
`TZ=America/Chicago`, `Asia/Jerusalem` and `Pacific/Kiritimati`: the first
column is always a full Sunday-started week and the last day is always today.

Two more heatmap fixes ride along:

- Dates are filtered through `isValidISODate` before the walk. A record
  whose `date` does not parse used to throw `RangeError` inside
  `toISOString` and abort the rest of `renderRival`; the section now skips
  those records (and hides itself when none are left).
- On narrow viewports (wrap under 520px) the grid shows the last
  `HEATMAP_MOBILE_WEEKS` (26) columns instead of up to 80, which keeps cells
  above 10px, and tapping a cell writes its day summary into a live region
  under the grid - hover tooltips do not exist on touch screens.

## What else the 2026-08-22 audit round changed

- **Signed-out "Join rival network" was silent** (`joinNetwork()` returned
  early when the user was not registered). The button is no longer disabled:
  it opens the shared sign-in modal via `window.authUI.showAuthModal()`, and
  falls back to a status line when that global is not loaded. Signed-in users
  with no linked profile get "Look up your MapTap profile first." (the
  wording since 2026-09-05 F03) instead of nothing.
- **Accessibility with data present.** The a11y browser suite scans this app
  with EMPTY storage, which is why it read zero while seeded views carried
  serious and critical violations. Fixed at the source: `.pred-day-tabs` is
  `role="group"` (its children are toggle buttons with `aria-pressed`, never
  tabs owning panels); the nine sortable leaderboard `<th>`s dropped
  `role="button"` and kept `aria-sort` (which is not allowed on a button);
  both History filter selects carry an `aria-label`; `.row-note-pill` is
  `role="img"` so its `aria-label` is legal; `#matrix-wrap` is focusable with
  a label so a keyboard can reach its scroll. Contrast was fixed at the token
  rather than at 38 call sites: `--muted-2` went `#6b7280` (3.63:1) to
  `#8a91a6` (5.59:1 on `--surface`, 4.99:1 on `--surface-2`), which keeps the
  muted/muted-2 hierarchy intact, and the active Records unit button uses
  `#a5b4fc` (6.6:1) instead of `--accent-2` (4.4:1). The e2e suite now runs
  seeded axe scans over all six views at 1280 and 390.
- **Focus.** The rival modal and my-icon flyout restore focus to their
  opener, and Tab/Shift+Tab are trapped inside whichever modal is open
  (`trapFocusIn`, wired once in the document keydown handler). The view tabs
  have a real `:focus-visible` ring: the UA default computed to
  `auto 1px rgb(16,16,16)` and was invisible on this background.
- **Name collisions** are hinted, never blocked (ids keep the data right, so
  this is a clarity problem): `rivalNameHint()` warns in the modal when a
  name duplicates an existing rival case-insensitively or equals my own name,
  and the settings strip warns when my name matches a rival's.
- **Dates in the paste panel.** `parseMapTapScore` no longer stamps the
  current year unconditionally: a share dated more than a day ahead of today
  belongs to last year ("Dec 31" pasted on Jan 1), and a day that does not
  exist in its month ("Feb 30", which used to roll to Mar 2) yields no date
  at all. A future `#paste-date` is called out in the save bar before saving.
- **WhatsApp import** understands every export shape in the wild, not just
  US-locale Android 24h: one `WA_HEADER_RE` covers the iOS bracket form with
  seconds, AM/PM (including the U+202F and U+00A0 separators current Android
  writes) and DD/MM headers. Day/month order is decided per file - any first
  number above 12 means DD/MM, any second above 12 means MM/DD - and when a
  file settles neither, US order is assumed, `ambiguousOrder` is set, and the
  modal offers a checkbox that re-parses the kept raw text. `parseWhatsAppText`
  and `dayBucketDate` are exported and unit-tested against all six audit
  fixtures.
- **Phones.** The matrix table gets a computed `min-width` so the wrap
  scrolls instead of squeezing cells to 40px of overlapping text; touch
  targets under a coarse pointer grow (swatches, modal close, my-icon,
  settings buttons, pager); the tab strip fades its right edge while more
  tabs sit off-screen (`is-scrollable` / `is-scroll-end`, toggled on scroll
  and resize).

Still open from that audit, deliberately: the backup export still omits the
linked MapTap profile and the matrix preferences (a restore on another
device lands unlinked); "Sync all rivals" still uses native `alert()`
while every other confirmation is a styled modal; predictions still show
"avg 0%" for a single-loss rival and Reveal buttons to users with no
linked profile. (The leaderboard and History tables still scroll sideways
on phones, but no longer unhinted: `updateScrollEdges` stamps `data-scroll`
on `.leaderboard-wrap` and `.games-table-wrap` so the edge with more content
fades; see "Responsive containment".)

## The heatmap walk broke in DST-at-midnight zones

`buildHeatmapWeeks` was the last date walk still using a local `Date` and
`setDate()`. In every zone whose DST change happens AT midnight
(America/Santiago, America/Havana, Asia/Beirut, Atlantic/Azores, Africa/Cairo)
the cursor lands on 01:00 on the spring-forward day and stays an hour ahead for
the rest of the year, so `cur <= end` is false on the last day and TODAY never
gets a cell. Measured over a year of weekly samples: Santiago failed 51 of 52,
Havana 25, Beirut 22, Azores 22, Cairo 19. The existing timezone tests all pin
zones whose DST changes at 02:00 or 03:00 (Chicago, Jerusalem, Kiritimati,
Berlin, Auckland), which is why they passed.

It now snaps to Sunday with `dayOfWeekISO` and walks with `addDaysISO`, both
timezone-free, matching the rule the rest of the app already follows. All 16
sampled zones now report 0 of 52 failures.

## "10 August 2026" was filed on August 20

`parseMapTapScore` tries the Month-Day regex before Day-Month, and its day
group `(\d{1,2})` was unbounded on the right, so a Day-Month-YEAR line bound
the month's day to the first two digits of the year. MapTap's own share writes
"Aug 10", which is why every canonical fixture passed; the WhatsApp importer
feeds arbitrary chat lines to the same function. The day group is now bounded
on both sides with `(?!\d)`.

- **A game whose scores are out of range is dropped silently.** The data model
  is 0-100 raw per location with round weights [1, 1, 2, 3, 3], so a daily
  total is 0-1000. Seeding `maptapRivalsGames` with plausible-looking
  four-digit totals (8420 vs 7310) stored fine and read back fine, but every
  summary reported "No games yet" and `0W - 0L - 0T across 3 rivals`: the
  rivals had loaded, the games had not. There is no console warning and no
  visible error, so the failure looks like a seeding bug rather than a
  validation one. Anything writing games directly - a fixture, a preview seed,
  an import - has to respect the 0-1000 scale, and is better off supplying the
  `myScores`/`theirScores` arrays of five 0-100 values and letting the totals
  follow.
- **The apps-hub preview is generated, not art: do not hand-edit it.**
  `images/app-previews/maptap-rivals.webp` comes from
  `tests/app-previews/build-previews.mjs`, which seeds three rivals and
  twelve games and clips the **Matrix** tab. The dashboard's rivalry cards are
  the obvious subject and were tried first, but they cannot be framed: the
  card grid is 3.8:1 at desktop width, and at the narrower width where it
  wraps to 2 + 1 the only ways to reach 16:9 are to drag in the collapsed
  "paste daily scores" bar above it or to slice the third card. The confusion
  matrix is one self-contained titled panel that already fills the frame.
## A connection one person could grant themselves (2026-09-05 F03)

"Only connected rivals can read your profile" was a condition the attacker
satisfied on their own. `maptapRivalsLinks` create required only that the
caller be one of the two uids, and `isLinkedTo()` then granted profile access
on the document's existence. The audit reproduced it end to end: profile read
403, attacker-created pair 200, profile read 200.

A link is now an INVITATION. It records who has accepted it, and only a
mutually accepted link grants a read; the document id must be the canonical
`{lower}__{higher}` pair key, so a forged id cannot exist; and the only
permitted update is the other side adding itself, so the inviter cannot accept
on the invitee's behalf.

**Naming somebody as a rival IS your consent.** `tryLinkRival` runs for a rival
the user typed a MapTap username for, so when it finds a pending invitation
from that person it accepts it rather than queueing a second confirmation of a
decision already made. What reaches the "Connection requests" list in the
network card is therefore only people the user has not named.

**Links written before consent existed are honoured.** They carry no
`acceptedBy` and read as accepted, in both the rules and the client. Breaking
every existing connection to close a hole that is already closed for new links
would have cost real people their rival network; the create rule is what stops
a new unilateral link.

## "Verified" was a word we had not earned (2026-09-05 F03)

The Verify button fetched a public maptap.gg profile. That proves the ACCOUNT
EXISTS. It proves nothing about who is holding this browser, and handle claims
were first-come for any handle at all - anyone could claim an unclaimed one.

Establishing ownership needs a server that can challenge maptap.gg, and this
app has none. So the product stopped claiming it: the button reads "Look up
profile", the card reads "Linked" and "Last checked", the network hint spells
out that first claim wins and that deleting a claim releases it, and
privacy.html says the same. The contract is now exactly what the code does.

## Leaving took nothing with it (2026-09-05 F18)

`leaveNetwork` deleted the handle claim and the published profile and left
every pair document behind: an invisible connection no surface listed, that the
peer's client still counted, and that would silently reconnect the moment the
user rejoined. It now deletes the links too, read from Firestore rather than
from the local cache so a device that has been offline still sweeps the ones it
never saw, and reports a partial failure honestly.

## A secret message read as round 1 (2026-10-11)

`parseDailyCitiesText` scanned the whole daily file for lat/lng pairs, and two
shapes of file defeat that. Some carry a pin ahead of `cities`, usually
`secretMessages = [ { lat, lng, message } ]` (July 13, July 23, August 8,
August 28, October 9; April 17 has a different block there), so that pin
became round 1 and the real five shifted by one. Others park a commented-out
draft city after the array (November 6-9, 12, 16, 20, 21 and 25, December 13:
four real cities, then a `/* PARKED DRAFT */` block), which the scan counted as
round 5. Every prediction those
days was wrong, with no warning, while the revealed names (secret messages
have no `name:`) still looked right.

MapTap's own loader reads exactly `cities = [ ... ];`. Both parsers now read
that span (`dailyCitiesSection`): from the assignment to the first `];`, or to
the end of the file when the array closes on a bare `]` (January 1), and the
whole file only when there is no assignment at all. Measured 2026-10-11 by
evaluating every one of the 366 daily files as JavaScript in an isolated
`node:vm` context: 361 evaluate, and the parser now agrees with all 361 (the
old one with 345). Ending the span at the first line holding only `]` was
tried and REJECTED: nested arrays close that way, and it cut 145 files after
their first city. Four-city days now give no prediction rather than a wrong
one. Five future files (October 17, 21 and 25, November 5, February 29) do not
evaluate at all; those are MapTap's own data errors.

Cached coordinates carry `v: 2`, so entries parsed the old way are fetched
again rather than trusted forever. Only the predictions card read those
coordinates: synced game rows take theirs from the MapTap profile payload, so
no stored game was affected.

## Rounds are MapTap's round numbers, not array positions (2026-10-12)

MapTap's own scorer (`deriveDailyScoreFromRounds`, maptap.gg `js/ui.js`) reads
a saved day by each entry's `round` field (`roundNumber` on iOS), keeps the
FIRST entry per round, and gives up unless all five rounds are there; its
comments describe double-counted rounds that needed a repair script, so
irregular arrays are a real shape of the data. `roundsFromRoundData` and
`roundsFromRounds` read the array by POSITION, which:

- put an out-of-order day's scores (and their cities) on the wrong rounds, and
  so also weighted its daily total wrongly: the sync e2e's shuffled day was
  stored as 74,78,70,76,72 for 736 instead of 70..78 for 752, which moves a
  win or loss, every round average and the round band built on them;
- accepted a day with a round missing and a repeat in its place;
- dropped a six-entry day carrying a repeated round that MapTap itself scores.

`inRoundOrder` now orders entries by round number with first-entry-wins (an
entry whose score is unreadable does not claim its round, as in MapTap) and
rejects anything without all five; an array with no round numbers at all
keeps its order. A synced row stored the old way is corrected by the next
sync: the merge re-derives its scores, and now moves the row's cities with
them (`mergeMapTapSync`), but never replaces cities that have coordinates with
an iOS side's name-only ones, which would drop the day from the continent
figures. Pinned by the round-order tests in
`tests/stats.test.js` and the "out of order" check in `e2e/quality.mjs`
(both fail on the position-based parser). No stranger's profile was fetched
to find this: the evidence is MapTap's public client code and synthetic
fixtures.

## JSON export and import (2026-11-30)

- The import persisted rivals, the day map, games, name, icon and snapshots
  one key at a time and its catch said "Nothing was changed" even when a
  write had already landed (storage full part-way). It snapshots those keys
  and the in-memory state first and puts both back on any throw, writing
  back only keys whose text changed (each write is a sync write).
- A Football H2H export also has a `games` list. `sanitizeBackup` already
  refused it (no `rivals` list); the shared `wrongAppMessage` now names it
  ("That file is a Football H2H export...") instead of the generic refusal.
- Your own MapTap profile link (`maptapRivalsMyMapTap`) stays out of the
  backup, per "Audit recommendations deliberately not taken (2026-08-22)" above.
- Export: `maptap-rivals-YYYY-MM-DD_HH-mm-ss.json` through the shared helper
  (it was `maptap-rivals-data-<local date>.json` on a detached anchor whose
  URL was revoked synchronously), marked `app`, with an "Exported to <file>"
  toast. Native `confirm`/`alert` remain this app's dialogs for import, as
  for its other confirmations.
- Pinned by `tests/json-backup.test.js` and
  `tests/browser/suites/json-transfer.mjs` (the click-through round trip).
