# Mario Kart Tracker - engineering findings

Living document: rewrite sections as understanding improves. Started
2026-08-22 from the site-wide audit; the fixes landed on 2026-08-23 and every
section below describes the behaviour as it now stands plus the regression
that pins it. `README.md` beside this file says what the app is; this file
says what we learned about it.

## The competing token namespaces, measured and mostly left alone (2026-09-16)

Audited after the 2026-09-15 portfolio review called this app's CSS "three
unreconciled UI eras". The facts check out; the conclusion does not entirely.

What is true:

- `css/theme.css:2-69` is a LIGHT-theme `:root` (`--bg-page: #ffffff`,
  `--text-primary: #1a202c`), and `js/theme.js:2` adds `body.theme`
  unconditionally with no removal path, no `prefers-color-scheme` query and no
  `#theme-toggle` in any markup. The dark look comes from a 716-line
  `body.theme` override block (`theme.css:393-1109`) that re-specifies colours
  selector by selector rather than redefining the variables.
- Four component files each invented a namespace (`--activity-*` in
  `charts.css`, `--history-*` in `race-history.css`, `--stat-*`/`--h2h-*` in
  `stats.css`, `--viz-*` in `visualizations-modern.css`), all defining the same
  light gradient verbatim and then their own dark override.
- The modern `--mk-*` system in `refresh.css:16-42` is used by 4 of 19 files.

What the audit got wrong, and why the light block STAYS: it is a deliberate
fallback, not neglect. `refresh.css`'s own header says it is scoped to
`body.mario-kart-app` or the legacy `body.theme` "so the older light theme
remains untouched if anyone ever toggles it". Deleting 68 lines of unreachable
variables delivers nothing a user can see and removes a recorded rollback path.
Checked before concluding that: every property of the 69 light `body X` rules
in `theme.css:70-392` has a covering `body.theme` rule, and the ~40 uses of
those variables elsewhere (confined to `sidebar.css` and `utilities.css`) are
covered by a later or higher-specificity override.

What the audit got right, and is NOT fixed here: there is one real, always
reachable visual seam. `js/main.js` `toggleView()` hides `.race-history` only
for the Help and Guide views, so on Stats or H2H the Race History panel sits
permanently below the active tab, and the two panels use different dark
surfaces: `stats.css` cards are `#1f2937` to `#111827`, Race History is
`#2d3748` to `#1a202c` (the same pair `charts.css` and
`visualizations-modern.css` already use, so the real split is three groups, not
four).

Left alone deliberately. The fix is small and known: collapse `stats.css`'s two
dark-gradient blocks (about 15-20 lines around `stats.css:608-632`) onto the
`#2d3748`/`#1a202c` pair the other three files share. It is not done here
because the difference is blue-grey against slate-grey on adjacent cards, a
polish issue rather than a defect, and a visual change in this repo has to be
screenshot-verified at 1280 and 390 before it counts. Worth doing in a round
that is already taking screenshots of this app; not worth a visual round of its
own.


## Two functions were declared twice in the shared scope, and nothing said so (2026-09-15)

`js/playerManager.js` declared a top-level `updatePlayerLabels` that
`js/updatePlayerLabels.js` also declared, and a top-level `getPlayerName` that
`js/playerNameManager.js` also declared. Classic scripts share one global
scope, so the file the page loads LAST owned each name. Neither is an error:
duplicate `var` and function declarations are legal and the second one simply
replaces the first, so there was no SyntaxError, no console line, and both
dead copies sat in their files looking live.

What each one actually did:

- `updatePlayerLabels`: `updatePlayerLabels.js` loads after `playerManager.js`
  (index.html lines 625 and 635), so ITS version ran. The copy in
  `playerManager.js` had been dead since the day the second file was added.
  That copy also rewrote three history-table headers with hardcoded
  `player1..3`; the live rewrite is `updateHistoryTableHeaders()` in `main.js`,
  which covers four players and carries `aria-sort` and sort indicators. Its
  name-input sync is done by `backup.js` and `dataManager.js`. Nothing was
  lost by deleting it; the behaviour had already been gone.
- `getPlayerName`: `playerManager.js` loads after `playerNameManager.js`, so a
  bare `getPlayerName()` call reached `playerManager.js`'s version, reading its
  local `playerNames`. But `window.PlayerNameManager.get` had captured the
  OTHER function object in its object literal before the overwrite, so
  `PlayerNameManager.get()` kept reaching `playerNameManager.js`'s version,
  reading `currentPlayerNames`. Two implementations, two stores, reachable
  under two different names. `getDisplayName()` in `playerNameManager.js` calls
  the bare name, so that helper was silently reading the other store than the
  `get()` beside it.

Both duplicates are deleted from `playerManager.js`; the remaining single
declaration of each name is the one that was already winning for
`updatePlayerLabels`, and for `getPlayerName` it is now `playerNameManager.js`
everywhere, which is the file that owns the stored names.

Why no gate caught it: `tests/static/classic-script-scope.test.mjs` existed
precisely for this hazard, but it detected only the clashes a browser REFUSES
(`const`/`let`/`class`, which throw "Identifier has already been declared").
Its own header recorded the measurement that `var`/`var` and
`function`/`function` do not throw. The unit estate could not see it either:
`tests/harness.js` builds a fresh `vm` context per test and loads only the few
files that test needs, so the colliding pair is never in one scope. And
`eslint.config.mjs` lists both names in `marioKartGlobals` to suppress
`no-undef` for cross-file globals, which by construction cannot tell "some file
declares this" from "exactly one file declares this".

That test now carries a second, complementary checker, `findSilentOverwrites`,
which reports the legal-but-dangerous half: a top-level `var` or function
declared by two co-loaded scripts. It measures the same way and just as
cheaply (instantiating a script creates its global bindings before its first
statement, and the probe throws there, so diffing the global object's own
property names around a lone instantiation yields exactly that script's `var`
and function declarations without running any of it). It runs against every
published page, not a hand-kept list, and across all 23 pages these two were
the only findings.

## Chart.js is served from this site (2026-09-13)

`index.html` loaded Chart.js 4.4.1 from cdnjs as a synchronous script in
`<head>`. With cdnjs stalled (accepted, never answered) the page rendered
nothing at all: the parser never got past that tag. It now loads
`/assets/js/chart-4.4.1.umd.min.js`, byte-identical to the cdnjs file (same
`integrity`), still synchronously, so the chart code keeps finding
`window.Chart` whenever it runs. The `window.Chart` guards in `js/charts.js`
stay: a failed request still leaves the accessible tables as the only
rendering. The site-wide account is in the root `FINDINGS.md`, "A stalled
third-party CDN held every page".

## The game-version toggle used to destroy the page's indexed title

`js/gameVersionManager.js` ran `document.title = 'MK8 Deluxe - Race Tracker'`
on every load, before any user interaction. Google indexes the RENDERED title,
so the page's real `<title>` ("Mario Kart Race Tracker | Mario Kart 8 Deluxe &
Mario Kart World") never reached the index and the search result named neither
the site nor what the page does. Removed 2026-09-04.

The toggle is in-page STATE, not a different page, so it now leaves the title
and the `h1` alone and writes the selected game into `.header-subtitle`
instead. The kart / globe glyph follows the selection through the
`mk8d-mode` / `mkworld-mode` body class the switcher already sets, as CSS
generated content on `.h1-text::before/::after` - so the glyph is not part of
the heading's text (it used to be, making the `h1` read
"(kart) Mario Kart 8 Deluxe Tracker (kart)"), and a no-break space keeps it
attached to the first and last word so it cannot orphan onto its own line when
the heading wraps at 390 px.

The eight help-panel headings were `<h4>` directly under the `h1`, jumping two
outline levels. They are `<h3>` under a `<h2 class="help-panel-heading">What this tracker does</h2>` now;
`.help-section h4` selectors in `layout.css`, `refresh.css` and
`help-styles.css` moved with them.

## Races have stable ids, and everything names a race by id

`races` is REPLACED whenever storage is re-read: a second tab writing
(`ShevatoTabSync`), a cloud delivery (`localStorageSync`, `source: 'remote'`),
Import, Restore, a game-version switch. Until 2026-09-13 the history buttons
carried an array index, the edit and delete dialogs committed with the index
captured when they opened, and undo entries stored it. A foreign write while a
dialog was open therefore edited the wrong slot (the edited race then existed
twice), deleted the neighbour, or deleted nothing behind "Race removed
successfully!" while recording an undo entry for `undefined` whose Undo wrote a
`null` row to storage. Football had this class fixed on 2026-09-03 ("Edit and
delete must re-resolve the row"); Mario Kart could not copy that fix because
its races had no id.

How it works now (`dataManager.js`, top of the file):

- Every race carries a string `id` matching `/^[A-Za-z0-9_-]{1,64}$/`
  (`isValidRaceId`). The history row buttons pass it (`editRace('<id>')`, so
  it is safe inside the inline handler), and `editRace`, `deleteRace` and
  `performDeleteRace` re-resolve it with `findRaceIndexById` at Save/Confirm
  time. A race that is gone is refused with "That race is no longer in the log
  (it was changed in another tab or on another device)": no success message,
  no undo entry. Edit applies the dialog's values onto the FRESH row, so a field
  the dialog does not manage (a course tag another tab changed) survives.
- A new race gets a random id: `mk-<crypto.randomUUID()>`, or
  `mk-<time36>-<random>` where `randomUUID` is missing.
- A race without a valid, unique id (everything stored before 2026-09-13, an
  old export, a hand-made file) gets a DETERMINISTIC id from `assignRaceIds`:
  `lg-` plus a 53-bit cyrb53 hash (`raceContentHash`) of
  `[date, timestamp, player1..4, courseId, course]`, read in that fixed order
  with undefined as null, and `-2`, `-3`, ... for further races that hash the
  same (two identical races are still two races). Valid ids are collected in a
  first pass, so a healed race never takes an id a later race already owns. It
  runs in `migrateRaceData` (load path, written back once, skipped inside a
  tab-sync handler) and at the end of `sanitizeRaceData` (import and Restore;
  valid ids in a file are kept, so re-importing an export changes none).

**Why legacy ids are deterministic, not random.** `marioKartRaces` is a synced
key. `mergeRecordCollections` (`sync-system/sync-helpers.mjs`) merges an array
per record only when EVERY entry has a unique `id`; the id-less log used to fall
back to a whole-value winner. After the upgrade each device's first load writes
its healed log back, so both devices hold a changed value and the conflict path
merges them per id. Had each device given the same legacy race its own random
id, the merge would see two different records and keep both: every legacy race
duplicated and every stat doubled, the class MapTap hit as R-1. Ids derived
from content make both devices produce identical records, which the merge
collapses. Pinned by "M-1 ids: legacy races get the same ids on every device"
(two independent loads, reordered keys, two identical races, a reload).

Known limit: two devices whose id-less logs had ALREADY diverged before either
one upgraded (a race edited offline on one of them) derive different ids for
that race, so the merge keeps both versions; before ids it was a whole-value
conflict where one side lost everything. Likewise, if one device deleted one of
two identical races before upgrading, the other device's `-2` copy survives the
merge. Both leave a visible extra row that can be deleted, never a lost race.

## Undo/redo replays by id against the live `races` array

`undoRedo.js` `applyHistoryStep` resolves the race named by the entry at the
moment of the step. ADD removes (undo) or re-pushes (redo) by id; DELETE
re-inserts at the recorded index, which is only a placement hint (clamped), and
refuses when the id is already present; EDIT swaps the row with that id;
CLEAR_DATA restores its deep-copied snapshot. A step whose race is not where it
needs to be changes nothing, drops the whole stack and says "Nothing undone:
that race was changed in another tab or on another device." Anything that
replaces the log wholesale still drops the stack: Import, Restore, a
game-version switch and both refresh handlers call `resetActionHistory()`.

- `clearData()` records `CLEAR_DATA` with a snapshot of the log (after
  refreshing the auto-backup, so Restore also works after a reload). Before
  2026-08-23 Undo after "Delete Everything" wrote `[null, null, ..., {race}]`
  to storage and Stats threw on reload.
- The stack is memory-only: `marioKartActionHistory` was never written and is
  no longer listed in the sync config.
- `migrateRaceData` (load path) drops null/non-object rows, so a log left
  sparse by the old bugs heals on the next load.

Pinned by `tests/audit-2026-09.test.js` (M-1: dialogs and undo across a
foreign write, driven through the real rendered row buttons),
`tests/audit-2026-08.test.js` ("D1 ...") and the clear+undo block of
`e2e/audit-2026-08.mjs`.

## Every write of the log is checked (`persistRaces`)

`addRace`, `editRace`, `performDeleteRace` and `clearData` used to catch a
failed `localStorage.setItem`, `console.error` it, and toast success anyway; a
production probe on 2026-09-12 showed two rows on screen, one in storage, and
the race gone after reload. Undo/redo wrote with no try/catch and threw out of
the click handler after `races` and `historyPosition` had already moved.
Quota is reachable: 1 MB icon uploads, the auto-backup snapshot and both games'
logs share one origin.

`persistRaces()` is now the one write for every user action (add, edit,
delete, clear, import, Restore, undo, redo). On failure it shows Football's
wording, "Not saved: this device is out of storage space. Export a backup and
clear some data.", and returns false. Every caller then rolls its in-memory
change back and records no undo entry: add pops the race and keeps the form
filled in, edit restores the row and keeps the dialog open, delete splices the
race back, clear/import/Restore put the previous array back (Restore before it
touches names or symbols), undo/redo put the array back and leave
`historyPosition` where it was. The load-path write-back in `migrateRaceData`
is wrapped too: `loadSavedData` turns any throw into an EMPTY log, and since
ids heal every legacy log on its first load, an unguarded throw there on a full
device would show no races and let the next add overwrite them. Pinned by the
M-2 tests (storage throwing `QuotaExceededError`, then a reload from storage).

## One validator for every wholesale replacement of the log

`sanitizeRaceData()` in `dataManager.js` is used by import and by Restore
(and its per-race `healRace` by the load path). Repairs that cannot change a
result are applied and listed in the success toast ("repaired: healed a 24:MM
midnight time x2, ..."): legacy `slav/mike/nikita` keys, `24:MM:SS` stamps,
empty entries, unreadable timestamps/course tags (dropped), over-long course
names (80 chars), whole-number text positions. Anything that would change a
result rejects the whole payload with a message naming the race: a date that
is not a real `YYYY-MM-DD` day, a non-integer, out-of-range or duplicate
position. Nothing is persisted before the validator says ok. Player names
from a file go through `sanitizePlayerNames` (strings only, trimmed, 40
chars) and symbols must be short strings. Import error messages never carry
engine text (the old `Cannot read properties of null` / raw SyntaxError).
A real 2024-shape export with legacy keys and a `24:` stamp is a test
fixture; keep it importing.

Import then asks before it replaces anything (2026-09-13; Delete, Clear and
Restore already did). A file with no valid races after validation
(`{"races":[]}`, `{"races":[null]}`) is refused with "Import failed: this file
has no races to import"; it used to replace the whole log behind "Successfully
imported 0 races!". Otherwise `confirmImport` says "This will replace your N
races with M races from the file" (Cancel writes nothing), and `applyImport`
refreshes the auto-backup BEFORE replacing, exactly as `clearData` does, so
Restore is the way back. Pinned by the M-3 tests.

## Renderers escape every stored string

`window.escapeHtml` (shared `assets/js/escape-html.js`) is applied at every
innerHTML sink that interpolates a name, symbol, timestamp, date or course:
the two H2H tables in `statistics.js` (`h2hEsc`/`h2hName`, including the
`data-vs` attribute the phone layout reads), the history table and mobile
cards, the sort headers and stat cards in `main.js`, the edit/delete modal
labels, meta line and `value` attributes in `dataManager.js`, the Trends
summary line, the sidebar race form and Manage Players. Player names are
capped at 40 characters at the manager and the input. Tooltips and icon
chips already used `textContent`. Regression: `audit-2026-08.test.js`
("D3 ...") renders through the real functions with
`<img src=x onerror=...> "Bob" & 'Cara'` and asserts the escaped text
round-trips; the e2e walks every view plus both modals and asserts no `<img>`
is created and `window.__pwn` stays unset.

## Modals go through `presentModal` (modalUtils.js)

Edit, delete, clear, restore and `createModal` all mount through one helper:
`role="dialog"`, `aria-modal`, `aria-labelledby` on the `.modal-title`, one
document keydown listener removed on every close path (Escape, buttons,
backdrop; the old copies removed it only on the Escape path, so each
cancelled modal left a listener that threw `NotFoundError` on the next
Escape), a Tab/Shift+Tab trap, initial focus on a sensible control (date
field; Cancel for destructive confirms) and focus restored to the opener.
Callers escape their strings before passing `html`. Under `node:vm` the unit
tests stub `presentModal` and drive the button handlers directly; the e2e
covers the real lifecycle.

## Two tabs: `ShevatoTabSync` re-reads, never writes

`index.html` loads `sync-system/tab-sync.js` before the app scripts and
`main.js` watches every `marioKart*` key. The handler (debounced 120 ms)
re-initialises the name and symbol managers, calls `loadSavedData()`,
resets the undo stack and re-renders. It never writes (the helper blocks and
logs writes from inside a handler), so an add in A, an add in B and a delete
in B all end up in storage and on both screens, and A's next add cannot
resurrect what B deleted. The cloud path (`localStorageSync` events with
`source: 'remote'`) keeps its own 750 ms refresh. Pinned by the two-page
block of the e2e.

## Player names, symbols and count are per game version

`PlayerNameManager`, `PlayerSymbolManager` and the count in `loadSavedData`
resolve their key through `getStorageKey` at every access, so MK World uses
`marioKartWorldPlayerNames` / `...Symbols` / `...Count` and the sync key list
in `sync-system/app-sync-init.js` is now true. The base MK8D key is a
read-only fallback when the World key is absent, so an existing roster
carries over the first time MK World is opened and diverges at the first
write there. `switchGameVersion` re-initialises all three, resets the undo
stack, regenerates the sidebar race form (clears stale inputs, applies
`max=24`) and refreshes icons. Manage Players reads the in-memory count via
`window.getPlayerCount()` instead of storage, which is what showed "3"
selected beside a four-wide form. `sidebarOpen` is no longer written or
synced (device-local UI state that was flipping the other device's sidebar).

Decreasing the count used to throw `ReferenceError: allPlayers is not
defined` (a local of `rosterForCount` referenced from `updatePlayerCount`),
aborting before the form/bars/toast updated; fixed, pinned by "D2 ...".
The roster union (`rosterForCount`) still keeps removed players' recorded
results visible in history and stats.

## Dates: the rolling filters are local calendar windows

"Last 7 Days" is today plus the six previous LOCAL calendar days, "Last 30
Days" today plus 29, compared as `YYYY-MM-DD` strings
(`localDateDaysAgo` in `dateFilter.js`). The old code parsed `race.date`
with `new Date('YYYY-MM-DD')` (UTC midnight) and compared it with
`now - 7*24h`, losing the oldest day after 19:00 CDT. `dateFilter.test.js`
now pins `TZ=America/Chicago` (under UTC the bug could not show, which is
how the suite used to protect it) and checks 00:30 and 20:30 on the same day
give the same window.

## History order and sort indicator

`orderRacesForDisplay` in `main.js` is the only place rows are ordered: with
no sort column the table is chronological newest-first (an edited date moves
to where it belongs); with one, rows follow that column in the chosen
direction, so "↑"/`aria-sort="ascending"` means ascending (the old code
sorted ascending and then reversed the list). "Race #" still numbers by
insertion order. Absent positions (null or a missing key after the roster
widened) render "-" via `isFinitePosition`, never "undefined", and sink to
the bottom when sorting by a player column. After a sort the re-rendered
header keeps keyboard focus (`data-sort` attribute).

## Positions are whole numbers everywhere

The sidebar form, the edit modal and `addRace` reject anything but
`/^\d+$/` with "Positions must be whole numbers"; inputs carry `step="1"`
and `inputmode="numeric"`. `parseInt` used to turn "1.5" and "1e1" into 1
silently, and the validator now rejects a stored 2.5 on import.

## Layout facts

- The mobile sidebar is 280 px wide and the race-form position picker
  206 px. The grid uses `repeat(4, minmax(0, 1fr))` (a plain `1fr` track is
  floored at the button's min-content width, which is how 4 x 53 px clipped
  positions 4/8/12 at 390) and the 3-column rule applies up to 430 px. The
  e2e asserts every button's box sits inside the picker at 360/390/412 and
  taps position 4 by coordinates.
- H2H on phones (<= 768 px): the same table markup renders as stacked
  cards, one per player, each opponent cell a labelled line whose label is
  the escaped `data-vs` attribute; no sideways scroll, no truncated streak
  text.
- The fixed sidebar toggle slides off-screen while scrolling down (class
  `scrolled-away`, <= 900 px) and returns on the first scroll up, so it never
  covers the pagination "previous" button.
- Touch targets: sidebar close/trash 40 px, pagination buttons 40 px (scoped
  override of the shared CSS), course clear 28/32 px (inside a 40 px tall
  field). Contrast: `.sidebar-section-title` uses `--mk-muted` (was
  `--mk-muted-2`, 4.04:1); the Trends summary uses `.trends-summary` (was an
  inline #718096 on #2d3748, 2.98:1).
- Toasts sit bottom-centre with `role="status"`, one at a time (`.mk-toast`).
- Every empty state and the first-run Help view carry an "Add your first
  race" button (`startAddRace()` opens the sidebar and the form).
- The tablist handles Left/Right/Home/End; `label.player-name-label` no
  longer carries `role="button"`/`tabindex` (it has no handler).
- The closed sidebar carries `inert` (set in `index.html`; `openSidebar`
  removes it, `closeSidebar` moves focus to the toggle FIRST and then sets it).
  The panel is hidden only by `transform: translateX(-100%)`, so without it Tab
  from the toggle walked about 15 off-screen controls and screen readers read a
  "Control Panel" that was not on screen (Football fixed the same on
  2026-08-23). The open-panel Tab trap counts only visible, enabled controls
  (`offsetParent !== null`, `:not([disabled])`), as Football's does, so a
  `display:none` input or a disabled Undo is never a trap endpoint. Open the
  panel through `openSidebar()`: adding the `open` class alone leaves it inert
  and unclickable. Pinned by the M-4 unit tests and the "closed sidebar is
  inert" block of the e2e.

## Still open

- Pagination does not clamp `currentPage` when the item count shrinks
  (shared `assets/js/pagination.js`, owned by the football-h2h round).
- DST edits keep the original zone suffix ("CDT") on a November timestamp;
  cosmetic, the stamp is parsed by wall-clock only.
- Stats cards use a 3-column grid, so a fourth player sits alone on a
  second row; mobile race cards are tall (about 360 px each, 10 per page).

## The cloud-sync refresh has to drop the undo stack too

The cross-tab handler always called `resetActionHistory()` after
`loadSavedData()`, for the documented reason: `races` is replaced wholesale and
the stack describes the OLD array. The `localStorageSync` (cloud) handler did
not. Undo after a remote sync therefore popped whichever race was last in the
OTHER device's log and wrote the result back, and per-key last-writer-wins
propagated that deletion everywhere: pressing Undo deleted someone else's race.
Both handlers now reset the stack. Pinned by `tests/syncHandlers.test.js`,
which asserts the shape of both callbacks (main.js registers them inside DOM
bootstrap, so the listener itself needs the whole page to drive).

## REJECTED: "the stat counts render black on a dark card"

A 2026-09-03 audit reported `theme.css` `body.theme .stat-count { color:
#000000 !important }` as a contrast defect beating `stats.css`'s `#e2e8f0`,
and it looked convincing in source. It is wrong, and the measurement is worth
keeping so it is not re-raised.

`.stat-item` does not composite to a dark surface. Compositing every ancestor
background in a real render at 1280 gives `rgb(166, 172, 183)`, a light grey
card. Against that:

| colour | composited background | ratio |
|---|---|---|
| `#000000` (shipped) | `rgb(166,172,183)` | 9.21:1, passes AA |
| `#e2e8f0` (the "fix") | `rgb(166,172,183)` | 1.85:1, fails |

Removing the black pin made the counts nearly invisible. Reverted. Measure the
COMPOSITED backdrop (walk the ancestors and blend, including translucent
layers), never the element's own `backgroundColor`, which here is
`rgba(255,255,255,0.1)` and tells you nothing.

- **The apps-hub preview is generated, not art: do not hand-edit it.**
  `images/app-previews/mario-kart.webp` comes from
  `tests/app-previews/build-previews.mjs`, which seeds 14 races across three
  players and clips the **Stats** tab: four titled panels, each with one big
  number per player. Two other screens were tried and rejected on the
  rendered thumbnail, and the reasons generalise to any small rendering of
  this app. Trends is the showiest screen but plots 14 races x 3 players as
  overlapping lines that collapse into unreadable spaghetti at 290px. Race
  History is honest and reads well full size, but its position pills shrink
  into a field of anonymous coloured dots. The Stats panels are the only
  screen whose largest elements survive the shrink.
## Per-course statistics (2026-09-11)

Every race has always stored `courseId`/`course` (`dataManager.js` `addRace`),
but `statistics.js`/`charts.js`/`achievements.js` never read it back: its only
uses were display labels in the history table/cards. The Courses tab
(`js/statistics.js` `calculateCourseStats`/`getCourseRankings`/
`generateCourseStatsView`, wired in `js/main.js` `createCourseStatsView`)
aggregates it: best/worst courses by average finish, per-course/per-player
average, and wins/podiums per course (top-3, matching `calculateStats` -
deliberately NOT scaled by `MAX_POSITIONS`).

- **Minimum sample: 3 races.** `MIN_COURSE_RACES_FOR_RANKING` in
  `statistics.js`. A course under 3 races is excluded from the best/worst
  lists entirely (a course raced once can never top "best courses") but still
  shows in the full "All Courses" table with its real race count, labelled
  "not enough races yet (n/3)" - visible in the UI, not just enforced in
  code. 3 was chosen as small enough to reach within a normal session or two,
  large enough that one outlier result can't swing a course from best to
  worst alone.
- **Course-less races are excluded, not bucketed as "undefined".**
  `calculateCourseStats` skips any race whose `course` is missing, not a
  string, or blank after `.trim()` (this happens for real: the import
  validator drops an unreadable course tag but keeps the race).
- **Grouping key is `courseId || course`.** Handles older rows that predate
  `courseId` (grouped by name) without merging two different ids that happen
  to share a name.
- **No cross-version leakage by construction.** `races` is swapped wholesale
  on a game-version switch (`gameVersionManager.js`), so whatever raceData
  `calculateCourseStats` receives is already scoped to one version - same
  assumption `calculateStats` already makes. Average finishing position is
  therefore only ever compared within one call.
- Rendering reuses existing markup wholesale: best/worst cards are the
  Analysis tab's `best-day-item`/`worst-day-item`, the breakdown table is the
  Activity tab's `weekly-breakdown-table` skin. Only new CSS is
  `.course-unranked-badge` (the visible "not enough races" flag) and
  `.chart-unavailable-message` (see below). No charting library was added.

## Chart.js CDN guard was missing on the Activity tab's doughnut chart

`createTrendCharts` (~172) already guarded its `new Chart(...)` with
`if (window.Chart)`; `createHeatmapView`'s doughnut chart (~336) did not, and
it runs unconditionally from `updateDisplay()` on every data mutation while
the Activity tab is open. Fixed by mirroring the same guard, plus a visible
`.chart-unavailable-message` that replaces only the canvas's own
`.activity-chart-wrapper`, leaving the weekly table (which needs no Chart.js
at all) intact - an improvement over the pre-existing generic catch block,
which replaced the entire tab's content on any chart error. Pinned in
`tests/charts.test.js` with a small dedicated DOM harness
(`loadChartsWithDom`), since the existing pure-function tests in that file
load `charts.js` with no `document` at all.

## Two bare position constants in charts.js did not scale with MAX_POSITIONS

`calculateComebackAnalysis` (~610) and `generatePatternAnalysis`'s "close
races" line (~789) both hardcoded `5` as a finish/spread threshold, tuned for
MK8D's 12 positions. In Mario Kart World (24 positions) that silently
tightened both definitions: "comeback" meant top-5-of-24 (~21%) instead of
the intended top-5-of-12 (~42%), and "close race" meant an 11-place spread
never counting as close even though it is proportionally as tight as a
5-place spread in a 12-position game.

Both now scale as `getGoodFinishThreshold() - 1` (one better than the
top-half line): MK8D (threshold 6) reproduces the original hardcoded `5`
exactly; MK World (threshold 12) scales to `11`. The close-races UI copy
("position spread ≤ N places") now reads the same dynamic value instead of a
hardcoded "5". Both game versions are pinned in `tests/charts.test.js`.

- **The stat panel titles are `div.stat-title`, not headings.** A capture or
  test that locates a panel by looking for an `h2`/`h3` whose text is
  "Average Finish Position" finds nothing and reports the element missing.
  The grid of all four panels is `.stats-container`.

## MK8 Deluxe was missing a third of its base game (2026-10-11)

The vendored `mk8d` list stopped at the Lightning Cup: 8 cups, 32 courses. The
Egg, Triforce, Crossing and Bell cups (16 courses, Wii U DLC that ships in the
Deluxe base game) were missing, so races on Mute City or Big Blue could not be
tagged, and the `todo` note blamed only the Booster Course Pass. They are now
vendored, giving the 48 base-game courses in 12 cups; the 48 Booster Course
Pass tracks are still not.

## Backup keys are a derived sync policy (2026-10-11)

`marioKartAutoBackup` and `marioKartWorldAutoBackup` copy the races, names and
symbols that are synced in their own right, and are rewritten every 10 minutes
by every open tab, so two devices routinely disagree on them. On the default
policy that disagreement raised a sync-conflict banner and kept a whole race log
as a recovery copy. They are declared `derived` in `APP_SYNC_CONFIG`: both ends
still converge on one deterministic winner, and the Restore button still finds
a backup. The same fix as Football H2H's (its FINDINGS has the reproduction).

## JSON export and import (2026-11-30)

- **Export no longer rewrites the auto-backup.** Export used to refresh the
  auto-backup too (absorbed from the old "Download Backup" button). That
  replaced the snapshot Restore brings back with whatever was on screen, so
  exporting right after a mistake destroyed the way back. Exporting now reads
  and writes nothing; the 10-minute timer, Clear and Import still refresh it.
- Filename: `mario-kart-YYYY-MM-DD_HH-mm-ss.json` in local time through the
  shared helper (`assets/js/json-file.js`), replacing the UTC-dated
  `mario-kart-data-YYYY-MM-DD.json`. Payload unchanged apart from `app`.
- **Pictures and the game now travel with the file.** Uploaded player
  pictures (`marioKartPlayerIcons`) were never exported although the import
  has restored `playerIcons` since file version 1.2, so a round trip lost
  them; the export writes them now, and the import accepts only
  `data:image/(png|jpeg|svg+xml);base64` strings for player1..4 (it used to
  store any string). Races are stored per game, but a file did not say which,
  so a Mario Kart World export imported silently into the MK8 Deluxe log. The
  file carries `gameVersion` and names it (`mario-kart-world-...`); a file
  for the other game is refused until you switch, and older files go into the
  game on screen as before. The confirmation names the names, symbols and
  pictures it replaces.
- The import button's `aria-describedby="import-help"` pointed at no element;
  it is a `title` now, as on the export button.
- `importData` reads through `readJsonFile`, which resolves a Promise, so the
  vm tests await `settle()` (tests/harness.js) after `importData()`. The
  harness loads the real json-file.js and mirrors it onto its separate
  `window` object. Pinned by `tests/json-export-import.test.js` and
  `tests/browser/suites/json-transfer.mjs`.
