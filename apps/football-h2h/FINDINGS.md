# Football H2H - Engineering findings

Living document: rewrite sections as understanding improves. Started
2026-08-15 during the data-integrity round that fixed audit defects 4-7.

## This app's base theme is Mario Kart's, and one file of it is load-bearing (2026-09-16)

`index.html` links six stylesheets from a sibling app before its own:
`../mario-kart/css/{utilities,base,theme,layout,forms,mario-kart-overrides}.css`.
The markup labels them "Import shared CSS modules". Its own three files are
5,552 lines carrying 538 `!important` (about one per 10 lines, against
trip-planner's one per 41) and 447 raw hex values against 199 `var()` uses.

Audited 2026-09-16 by cross-referencing every class and id this app's HTML and
JS actually use against those six files. The result was NOT what the shape of
it suggests:

- Most of the VISUAL coupling is already gone. `.stat-card`, `.games-table`
  and `.player-comparison-table` are fully self-sufficient in this app's own
  `refresh.css`, under a `--fh-*` token layer scoped to
  `body.football-h2h-tracker`, mirroring mario-kart's own `--mk-*` pattern.
- **One dependency is load-bearing and has no redundancy**: `base.css`'s
  universal reset (`* { margin:0; padding:0; box-sizing:border-box; font-family }`).
  This app has no equivalent, only two isolated `box-sizing` declarations, so
  dropping the import would shift the box model on every element of the page.
- Smaller real dependencies: `layout.css`'s flex-wrap and margins on
  `.action-buttons`, `.date-filter-controls` and `.custom-date-range` (mobile
  wrapping), `.sortable-header`'s outline and user-select, and
  `mario-kart-overrides.css`'s sticky-footer flex on the app wrapper (moot
  here, since this app has no footer element).

DELIBERATELY NOT UNTANGLED. There is no incident in the history, the cross-app
coupling has been navigated carefully each time it came up (commit `58045d4a`
measured utilities.css usage across all three consumers by two independent
methods before deleting 210 of 217 classes), and 5,552 lines of working,
already-differentiated styling is not broken. A migration would be a large
visual-regression surface for no user-visible gain.

What WAS missing is the thing that makes the coupling safe to live with: the
dependency was undocumented on five of the six shared files. `base.css` now
carries a header naming this app and the reset it provides, in the same form
`utilities.css` already used. The risk this closes is a future edit to
mario-kart's reset silently changing a second app whose visual coverage here is
incidental (`tests/browser/suites/visual.mjs` probes a couple of pinned buttons
and body text colour) rather than deliberate, and
`sync-system/tests/shared-ui-consistency.test.mjs` does not look at cross-app
`<link>` imports at all.


## The page carries its own explanation now (`.app-about`)

Measured on production before 2026-09-04, this page rendered almost nothing but
interface labels to a crawler - 264 words, of which roughly ten were sentences ("Control Panel", "Add Game", "Total Wins", "0"). Nothing on it said what the app was for,
so nothing could match a search for one. It now carries a 255-word
`.app-about` block below the app UI: shared styling lives in
`assets/css/main.css` and inherits colour from the app, so the block picks up
this app's palette rather than imposing one.

The block belongs on the app page itself, not on a separate "about" URL beside
it - that shape is a doorway page and it splits link equity across two URLs.
The copy is written from this app's README, so it describes the real data model: one rivalry between exactly two named players, no roster, and penalty results stored separately from the 90-minute score.

## penaltyWinner has exactly one canonical representation

The stored value is the NUMBER `1`, the NUMBER `2`, the string `'draw'`, or
`null`. History: a long-dead add/edit modal (`saveGame()` and friends,
removed 2026-08-15; its markup had already been deleted from `index.html`)
stored the raw select string `'1'` / `'2'`, and the two stats readers then
disagreed about it: the H2H aggregate read `'1'` as a player-2 win while
`playerStats.matchResult` read it as a draw.

Defense in depth, all three layers tested:

- Write paths (`submitSidebarGame`, the edit modal's `onSave`, and the
  import row normalizer in `match-logic.js`) only ever store canonical
  values; `FootballMatchLogic.normalizePenaltyWinner` is the shared rule.
- `migratePenaltyWinners()` rewrites legacy `'1'` / `'2'` once at load
  (same pattern as `migrateGameDates`).
- Both counters still coerce with `Number()` when comparing, so an
  un-migrated row (e.g. arriving via sync from a device running old code)
  reads identically on every tab.

`renderGamesTableLegacy()` was dead code from the 2026-08-15 round until it
was deleted on 2026-08-23 (with it went the app's only Font Awesome usage;
the stylesheet link in `index.html` is still loaded and harmless).

## Missing-score rows: one skip rule, shared by both counters

`playerStats.toScore` (null / undefined / '' / non-finite => missing) is
the single source of truth. `updateStatisticsWithData` calls it through
`window.FootballPlayerStats.toScore` so a malformed legacy row is skipped
by the aggregate exactly when `matchResult` returns null for it; goals/game
divides by the counted rows only (the NaN Goals/Game defect), while the
Total Games tile still shows every stored row, matching the history table.
The drift guard in `statsAggregates.test.js` enforces the agreement; any
new counter must use the same rule.

`updateMatchupResult` (Team Matchup lookup) and `buildSessionSummaryText`
(Session Summary) did NOT follow this rule until 2026-09-11: both compared
`g.player1Goals > g.player2Goals` directly instead of going through
`toScore`/`matchResult`. `3 > undefined` and `undefined > 3` are both
`false`, so an ungradeable row (a score that is `undefined`/`null`, reachable
via a legacy row or a sync delivery from an older device, not via any current
write path) fell through to the trailing `else` branch: the matchup lookup
silently counted it as a draw, and the session summary silently credited the
OTHER player with a win they did not have, plus `totalGoals += g.player1Goals
+ g.player2Goals` turned the running total to `NaN` for the whole summary,
not just the bad row. Both now call `window.FootballPlayerStats.matchResult`
(and `toScore` for the summary's goal total) and skip a `null` result exactly
like `updateStatisticsWithData` does; the row still counts toward the
matchup's "from N games" line (matching the Total Games tile convention
above) but toward none of the win/draw buckets. Regression tests: the new
`matchup: ...` block in `statsAggregates.test.js` and the new
`session summary: a game with a missing score is skipped...` test in
`textAndSummary.test.js`.

Separately, `renderGamesTableWithData`'s per-row `winner` computation added a
`player1-win`/`player2-win` class to the `<tr>` that no stylesheet in the app
ever selects (verified with `grep -rn "player1-win\|player2-win"` across
`apps/football-h2h/`), and treated a truthy `penaltyWinner` (including the
string `'draw'`) as `=== 1 ? 'player1' : 'player2'`, misclassifying a genuine
penalty-shootout draw as a `player2-win`. Deleted the dead block outright
rather than fixing logic nothing reads.

Consequence: `js/football-h2h.js` now requires `playerStats.js` to be
loaded first (index.html already did; the vm-harness test contexts must
mirror that order, and `sidebar.js` similarly needs `match-logic.js` for
`nextGameNumber`).

## gameNumber is max(existing) + 1, floored by games.length

`games.length + 1` re-issued numbers after a delete. But pure
max(gameNumber) + 1 is not enough either: rows WITHOUT a gameNumber used to
render their 1-based position in the history table, so
`FootballMatchLogic.nextGameNumber` floors the max at `games.length` to
clear the positional range too. The protection only covers numbers BELOW the
current max: deleting the highest-numbered game frees its number, and the
next add receives it again (verified 2026-08-22: delete #3 of 1..3, add, the
new game is #3). Since 2026-08-23 every row carries a gameNumber after load
(`assignIds`, below), so the positional fallback in the renderer is only a
belt-and-braces path. "Game #" sorts by `gameNumber` (id fallback) through
the one comparator in `match-logic.js`; the two inline sorters that sorted
by `id` were replaced by calls to `FootballMatchLogic.sortGames`.

## One rule per value, enforced in match-logic.js

Every write path (sidebar add, edit modal, import, load-time heal) goes
through the same helpers, so the browser attributes (`min`/`max`,
`maxlength`) are hints only:

- `parseGoals`: plain digits, 0..99. `1e2`, `2.0`, negatives and a 21-digit
  value are rejected (the last one used to render `1e+21`). `02` is 2.
- `isDraw(a, b)`: numeric comparison of the parsed values, used by BOTH the
  penalty-field visibility checks (sidebar, edit modal, and the fallback
  inside `createFormModal`) and the submit rules. The visibility checks
  used to compare raw strings, so `02` vs `2` demanded a shootout result in
  a hidden field. The sidebar check is bound to `input`, not `change`.
- `cleanPlayerName` (trim, 30 chars, default on blank), `cleanTeamName`
  (trim, 40), `cleanNote` (trim, 80, undefined on blank). Whitespace-only
  names used to be stored and blank every label; `  Spurs  ` and `Spurs`
  were two matchup teams; an unbroken 120-char name broke the icon grid.
- `assignIds(games)`: every row gets a finite numeric id (existing ids kept,
  repeated ids re-keyed) and a gameNumber. Runs in `loadGames` (written
  back once, like the date / penalty migrations) and at the end of
  `parseImportPayload`.

## Import validates rows, not just the envelope

`parseImportPayload` drops rows whose scores fail `parseGoals` and rows
whose id repeats an earlier row's, and returns `rejected` plus
`repairs: { dates, ids, duplicates }`. An unparseable `dateTime` is removed
so `migrateGameDates` stamps one, and the confirm dialog discloses the
count ("1 row has an unreadable date and will be dated by position"). A
file with zero usable games is refused outright ("Nothing to Import"): it
used to replace the whole list and reset both names behind a confirm that
merely said "0 games". Rows are copied, never mutated, so a cancelled import
leaves the caller's parsed JSON intact. `importMigration.test.js` carries a
real older-shape export (no players block, no ids, no gameNumbers, string
penalty winners, an undated row) and asserts it imports intact.

## The modal layer escapes in the renderer

`createFormModal` renders every field through `renderFormFieldsHtml`
(exposed on `window` for the node tests), and every value, label, option
text, placeholder and attribute goes through the shared `escapeHtml`
(`assets/js/escape-html.js`, which escapes `"` and `'` as well as `<>&`).
`createModal` escapes icon, title and button text; `showToast` sets the
message with `textContent`; the delete confirm escapes the player names in
its HTML `message`; the "Other" team input that replaces the select in the
edit modal is built with `createElement` and `.value`. History: until
2026-08-23 the modal layer interpolated stored strings raw, so a `"` in a
note or custom team truncated the field on every Edit and a no-op Save
stored the truncated value, and stored HTML in a note / team / player name
executed when the edit or delete modal opened. Import and cloud sync deliver
strings this page never typed, so the renderer is the only boundary that
holds. Regression: `modalRenderer.test.js` renders through the real
renderer with hostile and quoted strings (no element created, value attribute
round-trips, the edit save path keeps the text on a second edit) and
`e2e/audit-2026-08.mjs` repeats it in Chromium. The vm harness now loads the
REAL `escape-html.js`; the old pass-through stub is why no test could fail.

## Cross-tab refresh through sync-system/tab-sync.js

`index.html` loads `../../sync-system/tab-sync.js` before the app scripts
and `football-h2h.js` watches the three `footballH2H*` keys. A foreign
change discards the in-memory undo stack (it belongs to data this tab never
saw) and re-runs `initializeAppData` (re-read + re-render). The handler
never writes: `loadGames` skips its migration write-back while
`ShevatoTabSync.inHandler` is true. Before this, two tabs each held their
own array and `saveGames()` wrote the whole thing, so the later writer
dropped the other tab's additions. The `localStorageSync` listener for
`source: 'remote'` deliveries is unchanged; storage events also fire when
the sync layer writes a remote change in another tab, so that path now
refreshes every open tab. Pinned by the two-page check in
`e2e/audit-2026-08.mjs` (add in A, add in B, delete in B, write in A).

## Unreadable storage is reported, never overwritten

`loadGames` parses inside try/catch and requires an array. On failure it
sets `gamesLoadError`, renders a notice in the `#noGames` slot ("Your saved
games could not be read...") and `saveGames()` refuses to write (returns
false, shows an error toast) until Clear All Data, which passes
`force=true` because replacing the blob is exactly what the user confirmed.
`loadPlayers` / `loadPlayerIcons` fall back to defaults on bad JSON or the
wrong shape. Before this both init paths threw uncaught `SyntaxError`s and
the next Add replaced the unreadable blob with a one-game list.

## Undo stack resets on clear, import and cross-tab refresh

`resetActionHistory()` (sidebar.js) empties the stack and disables the
buttons. Clear All Data and the import apply step call it; so does the
tab-sync handler. The stack used to survive a clear, so "Undo: delete game"
pushed a deleted game into the emptied list.

## Pagination clamps the page

`assets/js/pagination.js` `getPaginatedItems` clamps `currentPage` to
`[1, max(1, totalPages)]` whenever the item count changes. Shared with
mario-kart; tested from `apps/football-h2h/tests/pagination.test.js` (the
file had no tests). Before: page 5 of 250, then a filter leaving 6 rows,
rendered zero rows under "Showing 201-6 of 6".

## Mobile, keyboard and a11y decisions (2026-08-23)

- Modals above the sidebar: `#iconSelectorModal` and `.modal-overlay` are
  z-index 1005 (sidebar 1001), scoped under `body.football-h2h-tracker` in
  `refresh.css`. The picker used to open three-quarters under the 280px
  sidebar on phones. The picker body scrolls; a hit-test must
  `scrollIntoView` each icon first.
- History table at <=480px: `min-width: 0`, fixed layout, game-number column
  hidden, date wraps, "(penalties)" is a `<small class="pen-label">` block
  under the score. Scores and actions fit 360 and 390 with no horizontal
  scrolling (asserted by geometry in the e2e).
- The closed sidebar carries `inert` (set in the markup and toggled by
  `openSidebar` / `closeSidebar`), so Tab from the toggle skips it.
  `closeSidebar` moves focus to the toggle BEFORE setting inert.
- Sortable headers: `data-sort`, `tabindex="0"`, `aria-sort` (maintained by
  `updateSortIndicators`), Enter / Space handled by a keydown listener
  installed on DOMContentLoaded. Matchup selects are named by `label for`.
- Contrast: `.sidebar-section-title` and the player-settings `h4` use
  `--fh-muted` (#a4adbd), not `--fh-muted-2` (#6f7785, 4.04:1 on the panel).
- Focus: opening Add Game focuses `#sidebar-player1-goals`; Enter in any
  field submits (keydown on `#sidebar-game-inputs`, selects excluded);
  after Save focus goes to `#sidebar-add-game-btn` (the form is torn down).
- Toasts on <=768px sit at the bottom of the viewport (they covered the app
  title and, with the sidebar open, its clear / close buttons).
- Empty states: unreadable storage, "No games match the current date filter
  (0 of N games)", and the first-run message are three different texts in
  the same `#noGames` slot. The Team Matchup heading says "(all time,
  ignores the date filter)" because the lookup reads `window.games`.
- Session Summary lists matches chronologically (`sortGames(..., 'date',
  'asc')`), matching the table and every stat.

## Probe-authoring note

`cdp.evaluate` wraps the expression in parentheses, so a multi-statement
string like `a(); b()` is a silent syntax error (an eval error object comes
back and the page does not change). Wrap in an IIFE. Three of the 2026-08-22
audit's first-pass mobile/keyboard probes were invalidated by this.

## Edit and delete must re-resolve the row, not trust the captured object

`games` is REPLACED wholesale whenever storage is re-read: a second tab
writing, a remote sync delivery, the 10-minute auto-backup, the 1 s
`syncSystemReady` refresh. Both dialogs captured the row OBJECT when they
opened and looked it up by identity at commit time.

- `editGame` did `games.indexOf(game)` and its `if (gameIndex !== -1)` had no
  else, so Save silently did nothing while the dialog closed as if it worked.
- `deleteGame` did `games.filter(m => m !== game)`, which removed nothing, yet
  still pushed an undo entry and still toasted "Game deleted". The row stayed
  on screen, and pressing Undo then ADDED it back, giving two rows with one id.

Both now re-resolve by id at commit time and say so when the row is gone. The
regression tests replace the whole array between opening the dialog and saving.

## `saveGames()` results have to be checked

`saveGames` wrote `localStorage.setItem` unguarded, so a quota error escaped
mid-handler with the in-memory list already changed and nothing shown to the
user. It now catches and reports. Separately, `submitSidebarGame` ignored the
return value entirely, so adding a game while the stored blob was unreadable
produced the error toast AND "Game added successfully!" one after the other,
and the game was gone on reload; it now rolls the push back and stops.

## Dialogs and toasts had no semantics

The focus trap and the Escape handler were correct, but nothing told assistive
technology a dialog had opened: `createModal` built `div.modal-overlay >
div.modal-dialog` with no role, no `aria-modal` and no accessible name, and the
toasts had no live region. This was the only app in the repo with zero
`aria-modal` attributes. `createModal` now sets `role` (`alertdialog` for
`createErrorModal`), `aria-modal` and `aria-labelledby` against a per-dialog
title id; toasts are `role=status`/`aria-live=polite`, or `alert`/`assertive`
for errors; `#iconSelectorModal` carries the same attributes and its close
button has a label.

- **The apps-hub preview is generated, not art: do not hand-edit it.**
  `images/app-previews/football-h2h.webp` comes from
  `tests/app-previews/build-previews.mjs`, which seeds two players and
  twelve games and clips `#h2h-stats` - total wins, current streak, and the
  90-minute and penalty splits. That section measures 812x462 at a 1200px
  viewport, which is within a hair of the hub's 16:9 frame, so the capture is
  very close to the section's own bounds and needs no invented crop.

## The auto-backup raised sync conflicts nobody could act on (2026-10-11)

`footballH2HAutoBackup` is synced, and every open tab rewrites it every 10
minutes with a fresh `backupDate`, so two devices disagree on it as a matter of
course. It was on the default sync policy, which treats a plain object as user
input: a disagreement with an unsent local copy raised a conflict banner and
kept the losing backup, a full copy of the game log, as a recovery copy
(reproduced in `sync-system/tests/storage-sync-conflicts.test.mjs`,
"AUTO-BACKUP"). Nothing in it is the user's own input: the games, names and
icons it copies are synced under their own keys, the games with the per-record
merge. It is now declared `derived` in `APP_SYNC_CONFIG`, so both ends still
converge on one winner, without a copy or a banner. The Mario Kart backups had
the same shape and got the same policy.

## JSON export and import (2026-11-30)

- The export dropped the player icons although they are stored setup like the
  names, so a restore on a new device came back with two footballs. The file
  now carries `playerIcons`; an import restores them only when present, so
  every older file leaves the current icons alone.
- The confirm step wrote names and icons before the games, unguarded; a
  write refused by a full storage left part of the file applied. It now
  snapshots the three keys and the in-memory state, and any refused write
  (games, names or icons) puts all of them back and says "Nothing was
  changed". The rollback also restores `gamesLoadError` (saveGames clears
  it before writing), so an unreadable stored list is still protected from
  the next save, and it writes back only keys whose text changed: every
  write is a sync write, and an untouched absent key would otherwise be
  queued as a remote delete.
- The export was a `data:` URI on a detached anchor named with the UTC date
  (`football-h2h-data-YYYY-MM-DD.json`, a day off for an evening export in the
  Americas). It is the shared helper's Blob download and local-time filename
  (`assets/js/json-file.js`, root README "JSON import and export").
- Reading, empty/malformed/other-app refusals and their wording come from the
  shared helper; the row validation stays in `parseImportPayload`. Pinned by
  `tests/json-export-import.test.js` (each defect case shown failing against
  master's `football-h2h.js`) and `tests/browser/suites/json-transfer.mjs`.
