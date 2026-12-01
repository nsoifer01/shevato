// Football H2H Tracker JavaScript

/**
 * Analytics shim. Resolves window.shevatoAnalytics at call time (the shared
 * helper is deferred, this is a classic script) and never throws, so a
 * tracking failure can never stop a match being saved.
 */
function track(method, ...args) {
    try {
        const a = typeof window !== 'undefined' ? window.shevatoAnalytics : null;
        if (a && typeof a[method] === 'function') a[method](...args);
    } catch (e) {
        /* analytics must never break the app */
    }
}

// Data structure for games
let games = [];
let currentEditId = null;

// Make games available globally for sidebar
window.games = games;

// Sorting state
let currentSortColumn = 'date';
let currentSortDirection = 'desc'; // 'asc' or 'desc'

// LocalStorage key
const STORAGE_KEY = 'footballH2HGames';
const PLAYERS_KEY = 'footballH2HPlayers';
const ICONS_KEY = 'footballH2HPlayerIcons';

// Set when the stored games blob could not be parsed. While true the app
// renders a visible notice and refuses to write the games key, so the
// unreadable data is never silently replaced by a fresh list.
let gamesLoadError = false;

// Player names (global variables)
let player1Name = 'Player 1';
let player2Name = 'Player 2';

// Player icons (global variables)
let playerIcons = {
    player1: '⚽',
    player2: '⚽'
};

// Team data for different leagues
const TEAMS_DATA = {
    'Premier League': [
        'Arsenal', 'Aston Villa', 'Brighton & Hove Albion', 'Burnley', 'Chelsea', 
        'Crystal Palace', 'Everton', 'Fulham', 'Liverpool', 'Luton Town',
        'Manchester City', 'Manchester United', 'Newcastle United', 'Nottingham Forest',
        'Sheffield United', 'Tottenham Hotspur', 'West Ham United', 'Wolverhampton Wanderers',
        'Brentford', 'Bournemouth'
    ],
    'La Liga': [
        'Athletic Bilbao', 'Atlético Madrid', 'Barcelona', 'Cádiz', 'Celta Vigo',
        'Getafe', 'Girona', 'Granada', 'Las Palmas', 'Mallorca',
        'Osasuna', 'Rayo Vallecano', 'Real Betis', 'Real Madrid', 'Real Sociedad',
        'Sevilla', 'Valencia', 'Villarreal', 'Alavés', 'Almería'
    ],
    'Bundesliga': [
        'FC Augsburg', 'Bayer Leverkusen', 'Bayern Munich', 'VfL Bochum', 'Borussia Dortmund',
        'Borussia Mönchengladbach', 'SV Darmstadt 98', 'Eintracht Frankfurt', 'SC Freiburg',
        'FC Heidenheim', 'TSG Hoffenheim', 'FC Köln', 'RB Leipzig', 'Mainz 05',
        'Union Berlin', 'VfB Stuttgart', 'Werder Bremen', 'VfL Wolfsburg'
    ],
    'Serie A': [
        'Atalanta', 'Bologna', 'Cagliari', 'Empoli', 'Fiorentina',
        'Frosinone', 'Genoa', 'Hellas Verona', 'Inter Milan', 'Juventus',
        'Lazio', 'Lecce', 'AC Milan', 'Monza', 'Napoli',
        'Roma', 'Salernitana', 'Sassuolo', 'Torino', 'Udinese'
    ],
    'Ligue 1': [
        'AC Ajaccio', 'Angers', 'Brest', 'Clermont', 'Le Havre',
        'Lens', 'Lille', 'Lorient', 'Lyon', 'Marseille',
        'Metz', 'Monaco', 'Montpellier', 'Nantes', 'Nice',
        'Paris Saint-Germain', 'Reims', 'Rennes', 'Strasbourg', 'Toulouse'
    ],
    'National Teams': [
        'Argentina', 'Australia', 'Belgium', 'Brazil', 'Canada',
        'Colombia', 'Croatia', 'Denmark', 'England', 'France',
        'Germany', 'Italy', 'Japan', 'Mexico', 'Morocco',
        'Netherlands', 'Poland', 'Portugal', 'Senegal', 'Serbia',
        'South Korea', 'Spain', 'Switzerland', 'Ukraine', 'United States',
        'Uruguay', 'Wales'
    ]
};

// Use global icon database
// Icons are now managed globally in assets/js/global-icons.js

// Player icons storage
let currentPlayerForIcon = null;

// Initialize app on page load
document.addEventListener('DOMContentLoaded', function() {
    // Initialize global pagination instance for Football H2H
    if (window.GlobalPaginationManager) {
        window.GlobalPaginationManager.createInstance('football-h2h-games', {
            localStorageKey: 'gameHistoryPageSize',
            updateCallback: updateUI
        });
    }
    
    // Initialize app data - always load, sync system will handle updates
    function initializeAppData() {
        loadPlayers();
        loadPlayerIcons();
        loadGames();
        updateUI();
    }
    
    // Always initialize data immediately
    // The sync system will handle keeping data up to date
    initializeAppData();
    
    // Also refresh data when sync system becomes ready (for first-time setup)
    if (!window.syncSystemInitialized) {
        window.addEventListener('syncSystemReady', () => {
            console.log('🔄 Sync system ready, refreshing Football data');
            // Give sync a moment to pull latest data, then refresh UI
            setTimeout(() => {
                initializeAppData();
            }, 1000);
        }, { once: true });
    }

    // Live remote-update channel: another device pushed a change.
    // 750 ms debounce coalesces the per-key burst the storage layer
    // emits when it flushes several keys back-to-back (e.g. just
    // after sign-in or after a reconnect).
    let __footballRemoteRefreshTimer = null;
    window.addEventListener('localStorageSync', (e) => {
        const key = e.detail?.key;
        if (typeof key !== 'string' || !key.startsWith('footballH2H')) return;
        if (e.detail?.source !== 'remote') return;
        clearTimeout(__footballRemoteRefreshTimer);
        __footballRemoteRefreshTimer = setTimeout(initializeAppData, 750);
    });

    // Cross-tab coherence: another tab on this origin wrote one of our keys.
    // Re-read storage and re-render; never write from here (tab-sync blocks
    // it). Two tabs used to each hold their own array, so the later Save
    // silently dropped the other tab's games. The undo stack is discarded
    // too: it would replay into data this tab never saw.
    if (window.ShevatoTabSync) {
        window.ShevatoTabSync.watch([STORAGE_KEY, PLAYERS_KEY, ICONS_KEY], () => {
            if (typeof resetActionHistory === 'function') resetActionHistory();
            initializeAppData();
        });
    }

    // Sortable headers are keyboard-operable: Enter / Space sorts like a click.
    document.querySelectorAll('.games-table th.sortable-header[data-sort]').forEach((th) => {
        th.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            sortGames(th.getAttribute('data-sort'));
        });
    });

    // Initialize sidebar after everything else is loaded
    setTimeout(() => {
        if (window.initializeSidebar) {
            window.initializeSidebar();
        }
    }, 100);
    
    // Initialize icon grids
    initializeIconGrids();
    
    // Initialize auto-backup (runs every 10 minutes)
    if (typeof initializeAutoBackup === 'function') {
        initializeAutoBackup();
    }
});

// Load player names from localStorage
function loadPlayers() {
    let players = null;
    try {
        players = JSON.parse(localStorage.getItem(PLAYERS_KEY));
    } catch (e) {
        console.warn('Football H2H: stored player names unreadable, using defaults', e);
    }
    if (!players || typeof players !== 'object') players = {};
    const logic = window.FootballMatchLogic;
    player1Name = logic.cleanPlayerName(players.player1, 'Player 1');
    player2Name = logic.cleanPlayerName(players.player2, 'Player 2');
    
    // Update any existing input fields
    const player1Input = document.getElementById('player1Name');
    const player2Input = document.getElementById('player2Name');
    if (player1Input) player1Input.value = player1Name;
    if (player2Input) player2Input.value = player2Name;
}

// Save player names to localStorage
function savePlayers() {
    const players = {
        player1: player1Name,
        player2: player2Name
    };
    localStorage.setItem(PLAYERS_KEY, JSON.stringify(players));
}

// Handle manual player name changes from input fields
function handlePlayerNameChange() {
    const player1Input = document.getElementById('player1Name');
    const player2Input = document.getElementById('player2Name');

    if (player1Input) player1Name = window.FootballMatchLogic.cleanPlayerName(player1Input.value, 'Player 1');
    if (player2Input) player2Name = window.FootballMatchLogic.cleanPlayerName(player2Input.value, 'Player 2');

    applyPlayerNameChanges(player1Name, player2Name);
    savePlayers();
    showToast('Player names updated', 'success');
}

// Render-only refresh used by `updateUI`. Must NOT write to localStorage:
// the live-sync listener calls updateUI on every remote delivery, so any
// writeback here pings Firestore and the peer receives a "new" write,
// triggering its own re-render → ours again → flicker loop. Reads input
// fields when present (so the user's in-progress edit isn't lost) but
// only updates in-memory state + DOM. Persistence happens at the
// user-initiated callsites (`handlePlayerNameChange`, `updatePlayerName`,
// `applyPlayerNameChanges` callers that explicitly call `savePlayers`).
function updatePlayerNames() {
    const player1Input = document.getElementById('player1Name');
    const player2Input = document.getElementById('player2Name');

    if (player1Input) player1Name = window.FootballMatchLogic.cleanPlayerName(player1Input.value, 'Player 1');
    if (player2Input) player2Name = window.FootballMatchLogic.cleanPlayerName(player2Input.value, 'Player 2');

    applyPlayerNameChanges(player1Name, player2Name);
    // Was a monkey-patch further down the file that reassigned this function
    // declaration to wrap it. Inlined here: same call order, and it no longer
    // depends on the reassignment happening before the first caller runs.
    // `updatePlayerIconDisplays` is a hoisted declaration, so this is safe.
    updatePlayerIconDisplays();
}

// Function to update player name from sidebar (called from sidebar.js)
function updatePlayerName(playerNumber, newName) {
    // Trimmed and capped: a whitespace-only name used to be stored as-is
    // and blank out every label; an unbroken 120-char name broke the icon
    // grid and clipped the stat cards.
    if (playerNumber === 1) {
        player1Name = window.FootballMatchLogic.cleanPlayerName(newName, 'Player 1');
    } else if (playerNumber === 2) {
        player2Name = window.FootballMatchLogic.cleanPlayerName(newName, 'Player 2');
    }

    applyPlayerNameChanges(player1Name, player2Name);
    savePlayers();
    showToast(`Player ${playerNumber} name updated`, 'success');
}

// Export to global scope
window.handlePlayerNameChange = handlePlayerNameChange;
window.updatePlayerName = updatePlayerName;

// Pure in-memory + DOM update. Does NOT persist — callers that represent a
// genuine user intent (typing in the name field, picking from the sidebar)
// must call `savePlayers()` themselves. See the comment on
// `updatePlayerNames` for why this matters for live sync.
function applyPlayerNameChanges(newPlayer1Name, newPlayer2Name) {
    // Update global variables
    player1Name = newPlayer1Name;
    player2Name = newPlayer2Name;

    // Update window globals for sidebar access
    window.player1Name = player1Name;
    window.player2Name = player2Name;

    // Refresh sidebar content if the function exists
    if (window.refreshSidebarPlayerContent) {
        window.refreshSidebarPlayerContent();
    }
    
    // Update stats section
    const player1Stats = document.getElementById('player1StatsName');
    const player2Stats = document.getElementById('player2StatsName');
    if (player1Stats) player1Stats.textContent = player1Name;
    if (player2Stats) player2Stats.textContent = player2Name;
    
    // Update table headers with icons
    const player1Header = document.getElementById('player1Header');
    const player2Header = document.getElementById('player2Header');
    
    if (player1Header) {
        const player1IconDisplay = playerIcons.player1 || '⚽';
        player1Header.innerHTML = `<span class="player-header-icon">${escapeHtml(player1IconDisplay)}</span> ${escapeHtml(player1Name)} <span class="sort-indicator" id="sort-player1"></span>`;
    }

    if (player2Header) {
        const player2IconDisplay = playerIcons.player2 || '⚽';
        player2Header.innerHTML = `<span class="player-header-icon">${escapeHtml(player2IconDisplay)}</span> ${escapeHtml(player2Name)} <span class="sort-indicator" id="sort-player2"></span>`;
    }

    // Re-render sort indicators since the header rebuild above replaced the spans
    updateSortIndicators();

    // Keep the Player Stats comparison headers in sync with renamed players
    const playerComparisonP1Header = document.getElementById('playerComparisonP1Header');
    const playerComparisonP2Header = document.getElementById('playerComparisonP2Header');
    if (playerComparisonP1Header) playerComparisonP1Header.textContent = (playerIcons.player1 || '') + ' ' + player1Name;
    if (playerComparisonP2Header) playerComparisonP2Header.textContent = (playerIcons.player2 || '') + ' ' + player2Name;

    // Update table headers
    const player1TeamHeader = document.getElementById('player1TeamHeader');
    const player2TeamHeader = document.getElementById('player2TeamHeader');
    if (player1TeamHeader) player1TeamHeader.textContent = `${player1Name}'s Team`;
    if (player2TeamHeader) player2TeamHeader.textContent = `${player2Name}'s Team`;
    
    // Refresh the games table to show updated names
    renderGamesTable();
}

// Assign dates to legacy games that predate the dateTime field. Spreads
// undated games across past days based on their position so history still
// renders in a sensible order. Returns true if any game was migrated.
// Tested via the vm harness in tests/importMigration.test.js.
function migrateGameDates(gamesArray) {
    let needsUpdate = false;
    gamesArray.forEach((game, index) => {
        if (!game.dateTime) {
            // Assign a fake date for old games (spread them out over past days)
            const daysBack = gamesArray.length - index;
            const fakeDate = new Date();
            fakeDate.setDate(fakeDate.getDate() - daysBack);
            game.dateTime = fakeDate.toISOString();
            game.lastModified = new Date().toISOString();
            needsUpdate = true;
        }
    });
    return needsUpdate;
}

// One-time normalization of legacy penaltyWinner values (same load-path
// migration pattern as migrateGameDates). The canonical representation is
// the NUMBER 1 / 2, the string 'draw', or null; a removed modal path used
// to store the raw select string ('1' / '2'), which the two stats readers
// interpreted differently. Returns true if any game was rewritten.
function migratePenaltyWinners(gamesArray) {
    let needsUpdate = false;
    gamesArray.forEach((game) => {
        if (game && (game.penaltyWinner === '1' || game.penaltyWinner === '2')) {
            game.penaltyWinner = Number(game.penaltyWinner);
            needsUpdate = true;
        }
    });
    return needsUpdate;
}

// Load games from localStorage
function loadGames() {
    const savedGames = localStorage.getItem(STORAGE_KEY);
    gamesLoadError = false;
    if (savedGames) {
        let parsed;
        try {
            parsed = JSON.parse(savedGames);
        } catch (e) {
            parsed = null;
        }
        if (!Array.isArray(parsed)) {
            // Unreadable blob: keep it on disk, show the notice, block writes.
            console.warn('Football H2H: stored games could not be read; leaving the stored data untouched');
            gamesLoadError = true;
            games = [];
            window.games = games;
            return;
        }
        games = parsed.filter((g) => g && typeof g === 'object' && !Array.isArray(g));
        window.games = games; // Update global reference

        // Migrate old games without dateTime, legacy string penaltyWinner
        // values, and rows without an id / gameNumber (older imports, or
        // rows stripped by sync). Single write-back if any fired. Inside a
        // cross-tab refresh the write is skipped: the other tab already
        // holds the same data and will heal it on its own next write.
        const datesMigrated = migrateGameDates(games);
        const penaltiesMigrated = migratePenaltyWinners(games);
        const idsHealed = window.FootballMatchLogic.assignIds(games) > 0;
        const inTabSyncHandler = !!(window.ShevatoTabSync && window.ShevatoTabSync.inHandler);
        if ((datesMigrated || penaltiesMigrated || idsHealed) && !inTabSyncHandler) {
            saveGames();
        }
    } else {
        // Start with empty games array - no example data
        games = [];
        window.games = games; // Update global reference
    }
}

// Save games to localStorage. Refused while the stored blob is unreadable
// (see gamesLoadError) so a broken list is never overwritten; Clear All
// Data passes force=true because replacing it is exactly what the user
// confirmed.
function saveGames(force = false) {
    window.games = games; // Update global reference
    if (gamesLoadError && !force) {
        if (typeof showToast === 'function') {
            showToast('Stored games could not be read. Clear all data before saving new games.', 'error', 5000);
        }
        return false;
    }
    gamesLoadError = false;
    // The write can throw (quota exhausted, Safari private mode, evicted
    // storage). It used to be unguarded, so the exception escaped mid-handler:
    // the in-memory list had already changed, the caller stopped, and the user
    // was told nothing at all. Report it instead; every caller that claims
    // something was saved checks the return value.
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(games));
    } catch (error) {
        console.error('Football H2H: could not write games to storage', error);
        if (typeof showToast === 'function') {
            showToast('Not saved: this device is out of storage space. Export a backup and clear some data.', 'error', 6000);
        }
        return false;
    }
    return true;
}

// Update the entire UI
function updateUI() {
    updatePlayerNames();
    
    // Always use filtered data if getFilteredGames is available
    if (window.getFilteredGames) {
        const filteredGames = window.getFilteredGames();
        updateUIWithFilteredData(filteredGames);
    } else {
        renderGamesTable();
        updateStatistics();
    }
    
    // Update undo/redo buttons if available
    if (typeof updateUndoRedoButtons === 'function') {
        updateUndoRedoButtons();
    }
}

// Format date and time for display
function formatDateTime(dateString) {
    const date = new Date(dateString);
    const options = {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
    };
    return date.toLocaleString('en-US', options);
}

// Sort games by column
function sortGames(column) {
    // Toggle direction if same column, otherwise default to ascending
    if (currentSortColumn === column) {
        currentSortDirection = currentSortDirection === 'asc' ? 'desc' : 'asc';
    } else {
        currentSortColumn = column;
        currentSortDirection = 'asc';
    }
    
    // Re-render table with new sorting
    renderGamesTable();
}

// Update sort indicators
function updateSortIndicators() {
    // Clear all indicators
    document.querySelectorAll('.sort-indicator').forEach(indicator => {
        indicator.textContent = '';
    });
    
    // Set current sort indicator
    const currentIndicator = document.getElementById(`sort-${currentSortColumn}`);
    if (currentIndicator) {
        currentIndicator.textContent = currentSortDirection === 'asc' ? ' ▲' : ' ▼';
    }

    // aria-sort mirrors the indicator for assistive tech.
    document.querySelectorAll('.games-table th.sortable-header[data-sort]').forEach((th) => {
        const active = th.getAttribute('data-sort') === currentSortColumn;
        th.setAttribute('aria-sort', active ? (currentSortDirection === 'asc' ? 'ascending' : 'descending') : 'none');
    });
}

// Render the games table
function renderGamesTable() {
    // Use filtered games if available, otherwise use all games
    const gamesToRender = window.getFilteredGames ? window.getFilteredGames() : games;
    // One comparator for every table render (match-logic.js), so "Game #"
    // sorts by the displayed gameNumber everywhere.
    renderGamesTableWithData(window.FootballMatchLogic.sortGames(gamesToRender, currentSortColumn, currentSortDirection));
    updateSortIndicators();
}

function updateStatistics() {
    // Use filtered games if available, otherwise use all games
    const gamesToAnalyze = window.getFilteredGames ? window.getFilteredGames() : games;
    updateStatisticsWithData(gamesToAnalyze);
}

// renderGamesTableLegacy (dead since 2026-08-15, the app's only Font
// Awesome usage) was removed 2026-08-23.

// The old add/edit "gameModal" path (showAddGameModal / closeGameModal /
// checkForDraw / saveGame and its team helpers) was removed 2026-08-15: its
// markup no longer exists in index.html, so it was unreachable, and its
// saveGame stored penaltyWinner as a raw string. The live add path is
// submitSidebarGame() in sidebar.js; the live edit path is editGame() below.

// Edit game
function editGame(id) {
    // Every row carries an id (assignIds at load / import); a missing one
    // must never match a row, or the first such row would be edited.
    if (id === undefined || id === null) return;
    const game = games.find(m => m.id === id);
    if (!game) return;
    
    // Get current player names
    const currentPlayer1Name = window.player1Name || 'Player 1';
    const currentPlayer2Name = window.player2Name || 'Player 2';
    
    // Extract date and time from the game using local timezone
    const gameDate = game.dateTime ? new Date(game.dateTime) : new Date();
    // Use local date format (YYYY-MM-DD) to avoid timezone issues
    const year = gameDate.getFullYear();
    const month = String(gameDate.getMonth() + 1).padStart(2, '0');
    const day = String(gameDate.getDate()).padStart(2, '0');
    const formattedDate = `${year}-${month}-${day}`;
    const hours = String(gameDate.getHours()).padStart(2, '0');
    const minutes = String(gameDate.getMinutes()).padStart(2, '0');
    const seconds = String(gameDate.getSeconds()).padStart(2, '0');
    const formattedTime = `${hours}:${minutes}:${seconds}`;
    
    // Create penalty options
    const penaltyOptions = [
        { value: '', text: 'Select Result' },
        { value: '1', text: `${currentPlayer1Name} Won` },
        { value: '2', text: `${currentPlayer2Name} Won` },
        { value: 'draw', text: 'No Winner (Draw)' }
    ];
    
    // Determine current team types and teams
    function getTeamTypeAndTeam(teamName) {
        if (teamName === 'Ultimate Team') {
            return { teamType: 'Ultimate Team', team: '' };
        }
        
        // Check each league
        for (const [league, teams] of Object.entries(TEAMS_DATA)) {
            if (teams.includes(teamName)) {
                return { teamType: league, team: teamName };
            }
        }
        
        // If not found in any league, assume it's Other
        return { teamType: 'Other', team: teamName };
    }
    
    const player1TeamInfo = getTeamTypeAndTeam(game.player1Team || 'Ultimate Team');
    const player2TeamInfo = getTeamTypeAndTeam(game.player2Team || 'Ultimate Team');
    
    // Create team type options
    const teamTypeOptions = [
        { value: 'Ultimate Team', text: 'Ultimate Team' },
        { value: 'Premier League', text: 'Premier League' },
        { value: 'La Liga', text: 'La Liga' },
        { value: 'Bundesliga', text: 'Bundesliga' },
        { value: 'Serie A', text: 'Serie A' },
        { value: 'Ligue 1', text: 'Ligue 1' },
        { value: 'National Teams', text: 'National Teams' },
        { value: 'Other', text: 'Other' }
    ];

    // Create fields for the form
    const fields = [
        {
            id: 'date',
            type: 'date',
            label: 'Game Date',
            value: formattedDate,
            grid: true
        },
        {
            id: 'time',
            type: 'time',
            label: 'Game Time',
            value: formattedTime,
            placeholder: 'Optional',
            step: '1',
            grid: true
        },
        {
            id: 'player1Goals',
            type: 'number',
            label: `${currentPlayer1Name} Goals`,
            value: game.player1Goals !== undefined && game.player1Goals !== null ? game.player1Goals : '',
            min: '0',
            max: '99',
            onChange: 'checkEditModalForDraw()'
        },
        {
            id: 'player2Goals',
            type: 'number',
            label: `${currentPlayer2Name} Goals`,
            value: game.player2Goals !== undefined && game.player2Goals !== null ? game.player2Goals : '',
            min: '0',
            max: '99',
            onChange: 'checkEditModalForDraw()'
        },
        {
            id: 'penaltyWinner',
            type: 'select',
            label: 'Penalty Result',
            value: game.penaltyWinner !== null && game.penaltyWinner !== undefined ? String(game.penaltyWinner) : '',
            options: penaltyOptions
        },
        {
            id: 'player1TeamType',
            type: 'select',
            label: `${currentPlayer1Name}'s Team Type`,
            value: player1TeamInfo.teamType,
            options: teamTypeOptions,
            onChange: 'updateEditModalTeamOptionsHandler(1)'
        },
        {
            id: 'player1Team',
            type: player1TeamInfo.teamType === 'Other' ? 'text' : 'select',
            label: `${currentPlayer1Name}'s Team`,
            value: player1TeamInfo.team,
            options: player1TeamInfo.teamType === 'Other' ? undefined : [{ value: player1TeamInfo.team, text: player1TeamInfo.team || 'Select Team' }],
            placeholder: player1TeamInfo.teamType === 'Other' ? 'Enter team name' : undefined,
            maxlength: player1TeamInfo.teamType === 'Other' ? 15 : undefined,
            hidden: player1TeamInfo.teamType === 'Ultimate Team'
        },
        {
            id: 'player2TeamType',
            type: 'select',
            label: `${currentPlayer2Name}'s Team Type`,
            value: player2TeamInfo.teamType,
            options: teamTypeOptions,
            onChange: 'updateEditModalTeamOptionsHandler(2)'
        },
        {
            id: 'player2Team',
            type: player2TeamInfo.teamType === 'Other' ? 'text' : 'select',
            label: `${currentPlayer2Name}'s Team`,
            value: player2TeamInfo.team,
            options: player2TeamInfo.teamType === 'Other' ? undefined : [{ value: player2TeamInfo.team, text: player2TeamInfo.team || 'Select Team' }],
            placeholder: player2TeamInfo.teamType === 'Other' ? 'Enter team name' : undefined,
            maxlength: player2TeamInfo.teamType === 'Other' ? 15 : undefined,
            hidden: player2TeamInfo.teamType === 'Ultimate Team'
        },
        {
            id: 'note',
            type: 'text',
            label: 'Note (optional)',
            value: game.note || '',
            placeholder: 'e.g. First session back',
            maxlength: 80
        }
    ];
    
    // Create the modal
    createFormModal({
        icon: '✏️',
        title: 'Edit Game',
        fields: fields,
        onSave: (formData) => {
            // Validation
            if (!formData.date) {
                showFormError('Please select a date');
                return false; // Prevent modal from closing
            }
            
            if (!formData.player1Goals && formData.player1Goals !== '0') {
                showFormError(`Please enter goals for ${currentPlayer1Name}`);
                return false; // Prevent modal from closing
            }
            
            if (!formData.player2Goals && formData.player2Goals !== '0') {
                showFormError(`Please enter goals for ${currentPlayer2Name}`);
                return false; // Prevent modal from closing
            }

            // Goals must be whole numbers 0..99 written as digits: min / max
            // on the number inputs are only browser hints, so re-check
            // before storing (same shared rule as submitSidebarGame).
            const logic = window.FootballMatchLogic;
            const player1Goals = logic.parseGoals(formData.player1Goals);
            const player2Goals = logic.parseGoals(formData.player2Goals);

            if (player1Goals === null) {
                showFormError(`Goals for ${currentPlayer1Name} must be a whole number from 0 to ${logic.MAX_GOALS}`);
                return false; // Prevent modal from closing
            }

            if (player2Goals === null) {
                showFormError(`Goals for ${currentPlayer2Name} must be a whole number from 0 to ${logic.MAX_GOALS}`);
                return false; // Prevent modal from closing
            }

            // Check for penalty result if it's a draw
            if (player1Goals === player2Goals && !formData.penaltyWinner) {
                showFormError('Please select a penalty result for draw games');
                return false; // Prevent modal from closing
            }
            
            // Validate Other team names are not blank
            if (formData.player1TeamType === 'Other' && (!formData.player1Team || !formData.player1Team.trim())) {
                showFormError(`Please enter a team name for ${currentPlayer1Name}`);
                return false; // Prevent modal from closing
            }
            
            if (formData.player2TeamType === 'Other' && (!formData.player2Team || !formData.player2Team.trim())) {
                showFormError(`Please enter a team name for ${currentPlayer2Name}`);
                return false; // Prevent modal from closing
            }
            
            // Hide any previous errors
            hideFormError();
            
            // Process team information
            let player1Team = 'Ultimate Team';
            let player2Team = 'Ultimate Team';
            
            if (formData.player1TeamType === 'Ultimate Team') {
                player1Team = 'Ultimate Team';
            } else if (formData.player1TeamType === 'Other') {
                player1Team = logic.cleanTeamName(formData.player1Team, 'Other');
            } else {
                player1Team = formData.player1Team || formData.player1TeamType;
            }
            
            if (formData.player2TeamType === 'Ultimate Team') {
                player2Team = 'Ultimate Team';
            } else if (formData.player2TeamType === 'Other') {
                player2Team = logic.cleanTeamName(formData.player2Team, 'Other');
            } else {
                player2Team = formData.player2Team || formData.player2TeamType;
            }
            
            // Save the original game for undo/redo
            const originalGame = { ...game };
            
            // Check if date/time was actually changed
            const originalDate = game.dateTime ? new Date(game.dateTime) : new Date();
            const originalDateStr = `${originalDate.getFullYear()}-${String(originalDate.getMonth() + 1).padStart(2, '0')}-${String(originalDate.getDate()).padStart(2, '0')}`;
            const originalTimeStr = `${String(originalDate.getHours()).padStart(2, '0')}:${String(originalDate.getMinutes()).padStart(2, '0')}:${String(originalDate.getSeconds()).padStart(2, '0')}`;
            
            let newDateTime;
            
            // Only update date/time if it was actually changed
            if (formData.date !== originalDateStr || (formData.time && formData.time !== originalTimeStr)) {
                // Date or time was changed - create new date/time
                const [year, month, day] = formData.date.split('-');
                newDateTime = new Date(
                    parseInt(year),
                    parseInt(month) - 1, // Months are 0-based
                    parseInt(day)
                );
                
                if (formData.time) {
                    const [hours, minutes, seconds] = formData.time.split(':');
                    newDateTime.setHours(parseInt(hours), parseInt(minutes), parseInt(seconds || 0));
                } else {
                    // If time field is empty but date was changed, keep the original time
                    newDateTime.setHours(originalDate.getHours(), originalDate.getMinutes(), originalDate.getSeconds());
                }
            } else {
                // Date/time wasn't changed - keep the original
                newDateTime = originalDate;
            }
            
            // Update the game
            // Convert penalty winner to number if it's '1' or '2', keep as string if 'draw'
            let penaltyWinner = null;
            if (player1Goals === player2Goals && formData.penaltyWinner) {
                if (formData.penaltyWinner === '1') {
                    penaltyWinner = 1;
                } else if (formData.penaltyWinner === '2') {
                    penaltyWinner = 2;
                } else if (formData.penaltyWinner === 'draw') {
                    penaltyWinner = 'draw';
                }
            }
            
            const noteValue = logic.cleanNote(formData.note);
            const updatedGame = {
                ...game,
                player1Goals: player1Goals,
                player2Goals: player2Goals,
                player1Team: player1Team,
                player2Team: player2Team,
                penaltyWinner: penaltyWinner,
                dateTime: newDateTime.toISOString(),
                ...(noteValue ? { note: noteValue } : { note: undefined })
            };
            
            // Resolve the row AT SAVE TIME, by id.
            //
            // `game` was captured when the dialog opened, and the whole
            // `games` array is replaced whenever storage is refreshed: a
            // second tab writing, a remote sync delivery, the 10-minute
            // auto-backup, or the syncSystemReady refresh. Looking the row up
            // by identity then found nothing, the `if` had no else, and Save
            // silently did nothing while the dialog closed as if it had
            // worked.
            let gameIndex = games.indexOf(game);
            if (gameIndex === -1 && game && game.id !== undefined) {
                gameIndex = games.findIndex(m => m.id === game.id);
            }
            if (gameIndex === -1) {
                // Returning undefined lets createFormModal close the dialog
                // as usual; only an explicit `false` keeps it open.
                showToast('This game changed in another tab, so it was not edited. Reopen it and try again.', 'error', 6000);
                updateUI();
                return;
            }
            {
                games[gameIndex] = updatedGame;
                
                // Add to history for undo/redo
                if (window.addToHistory) {
                    window.addToHistory({
                        type: 'edit_game',
                        data: {
                            originalData: originalGame,
                            newData: updatedGame
                        }
                    });
                }
                
                saveGames();
                updateUI();
                showToast('Game updated successfully!', 'success');
                
                // Close the modal - the createFormModal handles this automatically
            }
        },
        onCancel: () => {
            // Modal closes automatically
        }
    });
    
    // Initialize dropdowns after modal is created
    setTimeout(() => {
        // Hide any previous form errors
        if (window.hideFormError) {
            window.hideFormError();
        }
        
        // Initialize team dropdowns with current team values
        updateEditModalTeamOptions(1, player1TeamInfo.team);
        updateEditModalTeamOptions(2, player2TeamInfo.team);
        
        // Check if penalty field should be shown
        checkEditModalForDraw();
        
        // Initially hide penalty field if goals are not equal
        const penaltyField = document.getElementById('form-penaltyWinner');
        if (penaltyField && game.player1Goals !== game.player2Goals) {
            penaltyField.closest('.form-group').style.display = 'none';
        }
    }, 100);
}

// Delete game
function deleteGame(id) {
    if (id === undefined || id === null) return;
    const game = games.find(m => m.id === id);
    if (!game) return;
    
    createConfirmationModal({
        icon: '❌',
        title: 'Delete Game',
        // `message` is HTML by contract (callers add <br>/<strong>), so the
        // stored names are escaped here.
        message: `Are you sure you want to delete this game? <br><strong>${escapeHtml(player1Name)} ${game.player1Goals} - ${game.player2Goals} ${escapeHtml(player2Name)}</strong>`,
        isDestructive: true,
        onConfirm: () => {
            // Re-resolve at CONFIRM time. The captured row is stale if storage
            // was refreshed while the dialog was open (another tab, a remote
            // sync delivery, the auto-backup). The filter then removed
            // nothing, yet an undo entry was still pushed and the toast still
            // said "Game deleted", so the row stayed on screen and pressing
            // Undo ADDED it back a second time, giving two rows with one id.
            const target = games.includes(game)
                ? game
                : games.find(m => m.id === game.id);
            if (!target) {
                showToast('This game was already removed in another tab.', 'error', 5000);
                updateUI();
                return;
            }

            // Add to undo history before deleting
            if (typeof addToHistory === 'function') {
                addToHistory({
                    type: 'delete_game',
                    data: target
                });
            }

            // Remove exactly this row, never "every row with this id".
            games = games.filter(m => m !== target);
            saveGames();
            updateUI();

            showToast(`Game deleted: ${player1Name} ${target.player1Goals} - ${target.player2Goals} ${player2Name}`, 'success');
        },
        onCancel: () => {
            // Modal closes automatically
        }
    });
}

// Clear all data
function confirmClearData() {
    createConfirmationModal({
        icon: '🗑️',
        title: 'Clear All Data',
        message: 'Are you sure you want to clear all game data? <strong>This action cannot be undone.</strong>',
        isDestructive: true,
        onConfirm: () => {
            games = [];
            // The undo stack would replay deleted games into the cleared list.
            if (typeof resetActionHistory === 'function') resetActionHistory();
            saveGames(true);
            updateUI();
            
            createSuccessModal({
                icon: '✅',
                title: 'Data Cleared',
                message: 'All game data has been successfully cleared.'
            });
        },
        onCancel: () => {
            // Modal closes automatically
        }
    });
}

// Export data as JSON: the whole history (games, player names and icons) in
// one file named by the shared convention (assets/js/json-file.js).
// Exporting reads state and changes none of it.
function exportData() {
    if (games.length === 0) {
        createWarningModal({
            icon: '📤',
            title: 'No Data to Export',
            message: 'There are no games to export. Add some games first.',
            onConfirm: () => {},
            onCancel: () => {}
        });
        return;
    }

    const jsonFile = window.ShevatoJsonFile;
    const exportData = {
        app: 'football-h2h',
        players: {
            player1: player1Name,
            player2: player2Name
        },
        // Icons are part of the player setup the app stores, so a restore on
        // a new device brings them back too (older files simply lack them).
        playerIcons: { player1: playerIcons.player1, player2: playerIcons.player2 },
        games: games,
        exportDate: new Date().toISOString()
    };

    const exportFileDefaultName = jsonFile.downloadJson(jsonFile.exportFilename('football-h2h'), exportData);

    createSuccessModal({
        icon: '📤',
        title: 'Export Complete',
        message: `Successfully exported ${games.length} ${games.length === 1 ? 'game' : 'games'} to <strong>${escapeHtml(exportFileDefaultName)}</strong>`
    });
}

// The two player icons from an imported file, or null when the file carries
// none (every export before 2026-11-30). Same rule as loadPlayerIcons: a
// non-empty string, trimmed, at most 8 characters, else the default ball.
function importedPlayerIcons(data) {
    const raw = data && data.playerIcons;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const pick = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 8) : '⚽');
    return { player1: pick(raw.player1), player2: pick(raw.player2) };
}

function importErrorModal(message) {
    createErrorModal({ icon: '❌', title: 'Import Failed', message: escapeHtml(message) });
}

// Import data from JSON file. Replaces the games, player names and (when the
// file has them) player icons, after a confirmation that says so.
function importData() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';

    input.onchange = function(event) {
        const file = event.target.files[0];
        if (!file) return;
        window.ShevatoJsonFile.readJsonFile(file).then((read) => {
            if (!read.ok) {
                if (read.reason !== 'cancelled') importErrorModal(read.message);
                return;
            }
            handleImportedData(read.data);
        });
    };

    input.click();
}

function handleImportedData(importedData) {
            const wrongApp = window.ShevatoJsonFile.wrongAppMessage(importedData, 'football-h2h');
            if (wrongApp) {
                importErrorModal(wrongApp);
                return;
            }

            // Validate via the pure helper so the test suite covers the
            // same shape check the UI runs.
            const parsed = window.FootballMatchLogic.parseImportPayload(importedData);
            if (!parsed.ok) {
                createErrorModal({
                    icon: '❌',
                    title: 'Import Failed',
                    message: 'Invalid file format. Please select a valid Football H2H export file. Nothing was changed.'
                });
                return;
            }

            const incomingPlayer1 = parsed.players.player1;
            const incomingPlayer2 = parsed.players.player2;
            const incomingIcons = importedPlayerIcons(importedData);
            const gameCount = parsed.games.length;

            // A file with no usable games would replace the whole list with
            // nothing (and reset the player names). Refuse it outright.
            if (gameCount === 0) {
                createErrorModal({
                    icon: '❌',
                    title: 'Nothing to Import',
                    message: parsed.rejected > 0
                        ? `The file contains ${parsed.rejected} ${parsed.rejected === 1 ? 'row' : 'rows'} and none has valid scores. Nothing was imported.`
                        : 'The file contains no games. Nothing was imported.'
                });
                return;
            }

            const currentCount = games.length;
            const plural = (n) => n === 1 ? 'game' : 'games';
            let message = `The selected file contains ${gameCount} ${plural(gameCount)}.`;
            if (parsed.rejected > 0) {
                const dup = parsed.repairs.duplicates;
                const why = dup > 0 ? 'missing or bad scores, or a repeated id' : 'missing or bad scores';
                message += `<br>${parsed.rejected} invalid ${parsed.rejected === 1 ? 'row' : 'rows'} (${why}) will be skipped.`;
            }
            if (parsed.repairs.dates > 0) {
                message += `<br>${parsed.repairs.dates} ${parsed.repairs.dates === 1 ? 'row has' : 'rows have'} an unreadable date and will be dated by position.`;
            }
            if (currentCount > 0) {
                message += `<br>Importing will replace your current ${currentCount} ${plural(currentCount)}.`;
            } else {
                message += `<br>You currently have no saved games.`;
            }
            if (incomingPlayer1 !== player1Name || incomingPlayer2 !== player2Name) {
                message += `<br><br>Player names will change from "${escapeHtml(player1Name)}" and "${escapeHtml(player2Name)}" to "${escapeHtml(incomingPlayer1)}" and "${escapeHtml(incomingPlayer2)}".`;
            }
            if (incomingIcons && (incomingIcons.player1 !== playerIcons.player1 || incomingIcons.player2 !== playerIcons.player2)) {
                message += `<br>Player icons will change to ${escapeHtml(incomingIcons.player1)} and ${escapeHtml(incomingIcons.player2)}.`;
            }

            createConfirmationModal({
                icon: '📥',
                title: 'Import Data?',
                message,
                isDestructive: true,
                confirmText: 'Import',
                onConfirm: () => {
                    // All or nothing: the three keys and the in-memory state
                    // are put back exactly as they were if any write is
                    // refused (storage full), so a failed import never leaves
                    // the new games beside the old names.
                    const stored = [STORAGE_KEY, PLAYERS_KEY, ICONS_KEY].map((k) => [k, localStorage.getItem(k)]);
                    const before = { games, player1Name, player2Name, playerIcons, gamesLoadError };
                    const restore = () => {
                        // Only keys the import actually changed are written
                        // back: a write through the sync layer is a sync
                        // write, and an untouched key needs none.
                        for (const [k, v] of stored) {
                            try {
                                if (localStorage.getItem(k) === v) continue;
                                if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v);
                            } catch (e) { /* best effort */ }
                        }
                        ({ games, player1Name, player2Name, playerIcons, gamesLoadError } = before);
                        window.games = games;
                        window.playerIcons = playerIcons;
                    };
                    games = parsed.games;
                    migrateGameDates(games);
                    // saveGames reports its own failure (the storage toast).
                    if (!saveGames(true)) {
                        restore();
                        return;
                    }
                    try {
                        player1Name = incomingPlayer1;
                        player2Name = incomingPlayer2;
                        savePlayers();
                        if (incomingIcons) {
                            playerIcons = incomingIcons;
                            window.playerIcons = playerIcons;
                            savePlayerIcons();
                        }
                    } catch (error) {
                        console.error('Football H2H: import could not be stored', error);
                        restore();
                        importErrorModal('This device is out of storage space. Nothing was changed.');
                        return;
                    }
                    // The old undo stack belongs to the replaced list.
                    if (typeof resetActionHistory === 'function') resetActionHistory();
                    applyPlayerNameChanges(player1Name, player2Name);
                    if (incomingIcons) updatePlayerIconDisplays();

                    updateUI();

                    createSuccessModal({
                        icon: '📥',
                        title: 'Import Successful',
                        message: `Successfully imported ${games.length} ${games.length === 1 ? 'game' : 'games'}!`
                    });
                },
                onCancel: () => {}
            });
}

// Player Management Functions

// Load player icons from localStorage
function loadPlayerIcons() {
    let saved = null;
    try {
        saved = JSON.parse(localStorage.getItem(ICONS_KEY));
    } catch (e) {
        console.warn('Football H2H: stored player icons unreadable, using defaults', e);
    }
    const pick = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 8) : '⚽');
    playerIcons = (saved && typeof saved === 'object' && !Array.isArray(saved))
        ? { player1: pick(saved.player1), player2: pick(saved.player2) }
        : { player1: '⚽', player2: '⚽' };
    window.playerIcons = playerIcons;
    updatePlayerIconDisplays();
}

// Save player icons to localStorage
function savePlayerIcons() {
    localStorage.setItem(ICONS_KEY, JSON.stringify(playerIcons));
}

// Update player icon displays
function updatePlayerIconDisplays() {
    const player1IconDisplay = document.getElementById('player1IconDisplay');
    const player2IconDisplay = document.getElementById('player2IconDisplay');
    
    if (player1IconDisplay) player1IconDisplay.innerHTML = `<span class="team-logo">${escapeHtml(playerIcons.player1)}</span>`;
    if (player2IconDisplay) player2IconDisplay.innerHTML = `<span class="team-logo">${escapeHtml(playerIcons.player2)}</span>`;
    
    // Update display names (if elements exist)
    const player1DisplayName = document.getElementById('player1DisplayName');
    const player2DisplayName = document.getElementById('player2DisplayName');
    if (player1DisplayName) player1DisplayName.textContent = player1Name;
    if (player2DisplayName) player2DisplayName.textContent = player2Name;
    
    // Update table headers with icons
    const player1Header = document.getElementById('player1Header');
    const player2Header = document.getElementById('player2Header');
    
    if (player1Header) {
        const player1IconDisplay = playerIcons.player1 || '⚽';
        player1Header.innerHTML = `<span class="player-header-icon">${escapeHtml(player1IconDisplay)}</span> ${escapeHtml(player1Name)} <span class="sort-indicator" id="sort-player1"></span>`;
    }

    if (player2Header) {
        const player2IconDisplay = playerIcons.player2 || '⚽';
        player2Header.innerHTML = `<span class="player-header-icon">${escapeHtml(player2IconDisplay)}</span> ${escapeHtml(player2Name)} <span class="sort-indicator" id="sort-player2"></span>`;
    }

    // Re-render sort indicators since the header rebuild above replaced the spans
    updateSortIndicators();
}


// Open icon selector for a player
function openIconSelector(playerNumber) {
    currentPlayerForIcon = playerNumber;
    const playerName = playerNumber === 1 ? player1Name : player2Name;
    const iconModalTitle = document.getElementById('iconModalTitle');
    if (iconModalTitle) {
        iconModalTitle.textContent = `Select Icon for ${playerName}`;
    }
    
    // Show sports icons by default
    showIconCategory('sports');
    
    const iconModal = document.getElementById('iconSelectorModal');
    if (iconModal) {
        iconModal.classList.add('active');
        lockBodyScroll();
        const dialog = iconModal.querySelector('.modal-content') || iconModal;
        iconSelectorReleaseFocusTrap = trapFocus(iconModal, dialog);
    }

    document.addEventListener('keydown', iconSelectorEscHandler);
}

// Focus-trap teardown for the static icon selector modal
let iconSelectorReleaseFocusTrap = null;

// Close icon selector on Escape key
function iconSelectorEscHandler(e) {
    if (e.key === 'Escape') {
        closeIconSelector();
    }
}

// Close icon selector
function closeIconSelector() {
    const iconModal = document.getElementById('iconSelectorModal');
    if (!iconModal.classList.contains('active')) return;
    iconModal.classList.remove('active');
    currentPlayerForIcon = null;
    document.removeEventListener('keydown', iconSelectorEscHandler);
    if (iconSelectorReleaseFocusTrap) {
        iconSelectorReleaseFocusTrap();
        iconSelectorReleaseFocusTrap = null;
    }
    unlockBodyScroll();
}

// Show icon category
function showIconCategory(category) {
    // Update tab states
    document.querySelectorAll('.category-btn').forEach(btn => btn.classList.remove('active'));
    document.getElementById(category + 'Tab').classList.add('active');
    
    // Hide all grids first
    document.getElementById('sportsIconGrid').style.display = 'none';
    document.getElementById('animalsIconGrid').style.display = 'none';
    document.getElementById('generalIconGrid').style.display = 'none';
    
    // Show selected grid
    document.getElementById(category + 'IconGrid').style.display = 'grid';
}

// Initialize icon grids
function initializeIconGrids() {
    // Check if global icons are available
    if (!window.GlobalIcons) {
        console.error('Global icons not loaded');
        return;
    }
    
    // Populate sports icons
    const sportsGrid = document.getElementById('sportsIconGrid');
    sportsGrid.innerHTML = '';
    window.GlobalIcons.SPORTS.forEach(icon => {
        const iconDiv = document.createElement('div');
        iconDiv.className = 'icon-item';
        iconDiv.innerHTML = `<span class="team-logo">${icon}</span>`;
        iconDiv.onclick = () => selectIcon(icon);
        sportsGrid.appendChild(iconDiv);
    });
    
    // Populate animal icons
    const animalsGrid = document.getElementById('animalsIconGrid');
    animalsGrid.innerHTML = '';
    window.GlobalIcons.ANIMALS.forEach(icon => {
        const iconDiv = document.createElement('div');
        iconDiv.className = 'icon-item';
        iconDiv.innerHTML = `<span class="team-logo">${icon}</span>`;
        iconDiv.onclick = () => selectIcon(icon);
        animalsGrid.appendChild(iconDiv);
    });
    
    // Populate general icons
    const generalGrid = document.getElementById('generalIconGrid');
    generalGrid.innerHTML = '';
    window.GlobalIcons.GENERAL.forEach(icon => {
        const iconDiv = document.createElement('div');
        iconDiv.className = 'icon-item';
        iconDiv.innerHTML = `<span class="team-logo">${icon}</span>`;
        iconDiv.onclick = () => selectIcon(icon);
        generalGrid.appendChild(iconDiv);
    });
}

// Select an icon
function selectIcon(icon) {
    if (currentPlayerForIcon) {
        playerIcons[`player${currentPlayerForIcon}`] = icon;
        savePlayerIcons();
        updatePlayerIconDisplays();
        closeIconSelector();
        
        // Safely get player name
        const playerNameElement = document.getElementById(`player${currentPlayerForIcon}Name`);
        const playerName = playerNameElement ? playerNameElement.value : '';
        const displayName = playerName || `Player ${currentPlayerForIcon}`;
        // Icon updated silently
    }
}

// Close modal when clicking outside
window.onclick = function(event) {
    const iconModal = document.getElementById('iconSelectorModal');

    if (event.target === iconModal) {
        closeIconSelector();
    }
}

// Helper functions for edit modal
function checkEditModalForDraw() {
    const player1Goals = document.getElementById('form-player1Goals')?.value;
    const player2Goals = document.getElementById('form-player2Goals')?.value;
    const penaltyField = document.getElementById('form-penaltyWinner');
    
    if (penaltyField) {
        const penaltyGroup = penaltyField.closest('.form-group');
        if (window.FootballMatchLogic.isDraw(player1Goals, player2Goals)) {
            penaltyGroup.style.display = 'block';
        } else {
            penaltyGroup.style.display = 'none';
            penaltyField.value = '';
        }
    }
}

function updateEditModalTeamOptions(playerNumber, currentTeam = null) {
    const teamTypeSelect = document.getElementById(`form-player${playerNumber}TeamType`);
    let teamSelect = document.getElementById(`form-player${playerNumber}Team`);
    const teamSelectGroup = teamSelect ? teamSelect.closest('.form-group') : null;
    
    if (!teamTypeSelect || !teamSelect) return;
    
    const selectedType = teamTypeSelect.value;
    // If currentTeam is not provided, try to get it from the current value
    if (!currentTeam) {
        currentTeam = teamSelect.value || teamSelect.getAttribute('data-original-team');
    }
    
    // Clear existing options
    teamSelect.innerHTML = '';
    
    if (selectedType === 'Ultimate Team') {
        // Hide the team select for Ultimate Team
        if (teamSelectGroup) {
            teamSelectGroup.style.display = 'none';
        }
        // Just add Ultimate Team option (even though it's hidden)
        teamSelect.innerHTML = '<option value="Ultimate Team" selected>Ultimate Team</option>';
    } else if (selectedType === 'Other') {
        // Show the team select for other options
        if (teamSelectGroup) {
            teamSelectGroup.style.display = 'block';
        }
        // Convert to text input for Other teams. Built as a DOM node, not
        // markup, so a stored team name containing `"` or `<` cannot
        // truncate the value or inject elements.
        if (teamSelect.type !== 'text') {
            const input = document.createElement('input');
            input.type = 'text';
            input.id = teamSelect.id;
            input.className = 'form-input';
            input.placeholder = 'Enter team name';
            input.maxLength = window.FootballMatchLogic.MAX_TEAM_LENGTH;
            input.value = currentTeam || '';
            teamSelect.replaceWith(input);
        }
    } else if (TEAMS_DATA[selectedType]) {
        // Show the team select for league selections
        if (teamSelectGroup) {
            teamSelectGroup.style.display = 'block';
        }
        
        // If the current element is a text input, convert it back to select
        if (teamSelect.type === 'text') {
            const currentValue = teamSelect.value || '';
            teamSelect.outerHTML = `<select id="${teamSelect.id}" class="form-input"><option value="" disabled>Select Team</option></select>`;
            // Re-get reference after replacing element
            const newTeamSelect = document.getElementById(teamSelect.id.replace('form-', '').replace(/^/, 'form-'));
            if (newTeamSelect) {
                teamSelect = newTeamSelect;
            }
        } else {
            // Clear existing options
            teamSelect.innerHTML = '<option value="" disabled>Select Team</option>';
        }
        
        // Add all teams for this league
        TEAMS_DATA[selectedType].forEach(team => {
            const option = document.createElement('option');
            option.value = team;
            option.textContent = team;
            if (team === currentTeam) {
                option.selected = true;
            }
            teamSelect.appendChild(option);
        });
        
        // If no team was selected (currentTeam not found in the list), select the first team
        if (teamSelect.selectedIndex === 0 && TEAMS_DATA[selectedType].length > 0) {
            teamSelect.selectedIndex = 1; // Skip the "Select Team" option
        }
    }
}

// Handler for team type changes in edit modal
function updateEditModalTeamOptionsHandler(playerNumber) {
    // When team type changes, don't pass current team (let it reset)
    updateEditModalTeamOptions(playerNumber, null);
}

// Function to update UI with filtered data (similar to Mario Kart's updateDisplay)
function updateUIWithFilteredData(filteredGames) {
    const sortedGames = window.FootballMatchLogic.sortGames(filteredGames, currentSortColumn, currentSortDirection);
    // Update the table with sorted filtered games
    renderGamesTableWithData(sortedGames);
    
    // Update sort indicators
    updateSortIndicators();
    
    // Update statistics with filtered games
    updateStatisticsWithData(filteredGames);
}

/**
 * Show or hide the first-run call to action (2026-09-05 audit F17).
 *
 * The empty state used to be seven zero-valued stat cards and, far below
 * them, a sentence pointing at a sidebar the visitor had not opened. The
 * primary action now sits ABOVE the statistics it produces, and only while
 * there is nothing to show: one game and it is gone, so a returning user
 * never meets it again.
 *
 * A read failure is deliberately NOT a first run: telling somebody whose
 * saved games could not be read to "log your first match" would be wrong
 * about what happened and would invite them to write over it.
 */
function updateFirstRunCta(hasGames) {
    const cta = document.getElementById('first-run');
    if (!cta) return;
    cta.hidden = hasGames || gamesLoadError;
}

// Function to render games table with specific data
function renderGamesTableWithData(gamesData) {
    const tbody = document.getElementById('gamesTableBody');
    const noGamesDiv = document.getElementById('noGames');

    // Driven by the WHOLE game list, not the filtered slice: a date filter
    // that happens to match nothing is not a first run.
    updateFirstRunCta(games.length > 0);

    if (!tbody) return;
    
    if (gamesData.length === 0) {
        tbody.innerHTML = '';
        if (noGamesDiv) {
            noGamesDiv.style.display = 'block';
            // Three empty states, three messages: unreadable storage, a
            // filter that hides every game, and a genuinely empty list.
            const p = noGamesDiv.querySelector('p') || noGamesDiv;
            if (gamesLoadError) {
                p.textContent = 'Your saved games could not be read. The stored data has been left untouched: export it from your browser storage or use Clear All Data to start again.';
            } else if (games.length > 0) {
                p.textContent = `No games match the current date filter (0 of ${games.length} ${games.length === 1 ? 'game' : 'games'}). Choose "All Time" in the sidebar to see every game.`;
            } else {
                p.textContent = 'No games recorded yet. Use "Add your first game" at the top of the page, or "Add Game" in the sidebar.';
            }
        }
        // Remove pagination if no data
        const existingPagination = document.querySelector('.pagination-container');
        if (existingPagination) {
            existingPagination.remove();
        }
        return;
    }
    
    if (noGamesDiv) noGamesDiv.style.display = 'none';
    
    // Get paginated subset if pagination is available (data is already sorted)
    const gamesToDisplay = window.GlobalPaginationManager
        ? window.GlobalPaginationManager.getPaginatedItems('football-h2h-games', gamesData)
        : gamesData;
    
    tbody.innerHTML = '';
    
    gamesToDisplay.forEach(game => {
        const row = document.createElement('tr');

        const date = new Date(game.dateTime);
        const formattedDate = date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
        const formattedTime = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
        
        // Score styling and penalty display
        let player1ScoreClass = '';
        let player2ScoreClass = '';
        let player1PenaltyText = '';
        let player2PenaltyText = '';
        
        if (game.player1Goals === game.player2Goals) {
            // Draw game - check for penalty winner
            if (game.penaltyWinner === 'draw') {
                // Both players get yellow circles for a penalty draw - no text needed
                player1ScoreClass = 'penalty-draw';
                player2ScoreClass = 'penalty-draw';
                // No penalty text for draws
            } else if (game.penaltyWinner === 1) {
                // Player 1 wins on penalties - green circle, player 2 gets red
                player1ScoreClass = 'penalty-winner';
                player2ScoreClass = 'penalty-loser';
                player1PenaltyText = '<small class="pen-label">(penalties)</small>'; // Winner gets the text
            } else if (game.penaltyWinner === 2) {
                // Player 2 wins on penalties - green circle, player 1 gets red
                player1ScoreClass = 'penalty-loser';
                player2ScoreClass = 'penalty-winner';
                player2PenaltyText = '<small class="pen-label">(penalties)</small>'; // Winner gets the text
            } else {
                // Regular draw (no penalties) - no penalty text
                player1ScoreClass = 'penalty-draw';
                player2ScoreClass = 'penalty-draw';
                // No penalty text for regular draws
            }
        } else {
            // Regular win/loss (not a draw)
            if (game.player1Goals > game.player2Goals) {
                // Player 1 wins
                player1ScoreClass = 'penalty-winner';
                player2ScoreClass = 'penalty-loser';
            } else {
                // Player 2 wins
                player1ScoreClass = 'penalty-loser';
                player2ScoreClass = 'penalty-winner';
            }
        }
        
        const noteHtml = game.note ? `<div class="game-note">${escapeHtml(game.note)}</div>` : '';
        // Display-only fallback: games saved before gameNumber existed would
        // otherwise print "undefined". Show the positional number (1-based
        // index in the full games list, the same value the migration assigns).
        // Not persisted; purely what is rendered.
        const displayGameNumber = game.gameNumber != null
            ? game.gameNumber
            : games.indexOf(game) + 1;
        row.innerHTML = `
            <td class="game-number">${displayGameNumber}</td>
            <td class="game-date">${formattedDate}<br><small>${formattedTime}</small>${noteHtml}</td>
            <td class="player-score player1-score ${player1ScoreClass}">
                <span class="score-number">${game.player1Goals}</span>${player1PenaltyText}
            </td>
            <td class="player-score player2-score ${player2ScoreClass}">
                <span class="score-number">${game.player2Goals}</span>${player2PenaltyText}
            </td>
            <td class="team-name">${escapeHtml(game.player1Team)}</td>
            <td class="team-name">${escapeHtml(game.player2Team)}</td>
            <td class="actions">
                <button class="edit-btn" onclick="editGame(${Number(game.id)})" title="Edit game" aria-label="Edit game ${displayGameNumber}">✏️</button>
                <button class="delete-btn" onclick="deleteGame(${Number(game.id)})" title="Delete game" aria-label="Delete game ${displayGameNumber}">🗑️</button>
            </td>
        `;
        
        tbody.appendChild(row);
    });
    
    // Add pagination controls if available
    if (window.GlobalPaginationManager && gamesData.length > 0) {
        const paginationHtml = window.GlobalPaginationManager.createPaginationControls('football-h2h-games');
        const tableContainer = document.querySelector('.table-container');

        // Remove existing pagination if any
        const existingPagination = document.querySelector('.pagination-container');
        if (existingPagination) {
            existingPagination.remove();
        }

        // Insert pagination after the table container
        if (tableContainer) {
            tableContainer.insertAdjacentHTML('afterend', paginationHtml);
        }
    }
}

// Function to update statistics with specific data
function updateStatisticsWithData(gamesData) {
    let player1Wins = 0;
    let player2Wins = 0;
    let player1Wins90 = 0;  // Wins in 90 minutes (excluding penalties)
    let player2Wins90 = 0;  // Wins in 90 minutes (excluding penalties)
    let player1PenaltyWins = 0;  // Wins from penalties only
    let player2PenaltyWins = 0;  // Wins from penalties only
    let draws = 0;
    let totalGoals = 0;
    let penaltyShootouts = 0;
    let countedGames = 0;

    gamesData.forEach(game => {
        // Defensive guard: a legacy-stored row missing a score (imports were
        // once envelope-validated only) is skipped rather than letting
        // undefined NaN-poison every counter below. Missing-score rule
        // matches playerStats.toScore (null / undefined / '' / non-finite)
        // so this counter and matchResult always skip the same rows.
        const p1 = window.FootballPlayerStats.toScore(game && game.player1Goals);
        const p2 = window.FootballPlayerStats.toScore(game && game.player2Goals);
        if (p1 === null || p2 === null) return;
        countedGames++;
        totalGoals += p1 + p2;

        if (p1 > p2) {
            player1Wins++;
            player1Wins90++;  // Also count as 90-minute win
        } else if (p2 > p1) {
            player2Wins++;
            player2Wins90++;  // Also count as 90-minute win
        } else {
            // Number() coercion keeps a legacy string '1' / '2' in agreement
            // with playerStats.matchResult ('draw' and null coerce to NaN / 0,
            // which never equal 1 or 2).
            const pw = Number(game.penaltyWinner);
            if (pw === 1 || pw === 2) {
                penaltyShootouts++;
                // Count penalty winner as a win (but NOT as 90-minute win)
                if (pw === 1) {
                    player1Wins++;
                    player1PenaltyWins++;
                } else {
                    player2Wins++;
                    player2PenaltyWins++;
                }
            } else {
                draws++;
                if (game.penaltyWinner === 'draw') {
                    penaltyShootouts++;
                }
            }
        }
    });

    const totalGames = gamesData.length;
    const goalsPerGameValue = countedGames > 0 ? (totalGoals / countedGames) : 0;
    const goalsPerGame = goalsPerGameValue % 1 === 0 ? goalsPerGameValue.toFixed(0) : goalsPerGameValue.toFixed(1);
    
    // Update DOM elements
    const elements = {
        totalGames: document.getElementById('totalGames'),
        player1Wins: document.getElementById('player1Wins'),
        player2Wins: document.getElementById('player2Wins'),
        player1Wins90: document.getElementById('player1Wins90'),
        player2Wins90: document.getElementById('player2Wins90'),
        player1PenaltyWins: document.getElementById('player1PenaltyWins'),
        player2PenaltyWins: document.getElementById('player2PenaltyWins'),
        totalDraws: document.getElementById('totalDraws'),
        goalsPerGame: document.getElementById('goalsPerGame'),
        penaltyShootouts: document.getElementById('penaltyShootouts'),
        player1StatsName: document.getElementById('player1StatsName'),
        player2StatsName: document.getElementById('player2StatsName'),
        player1StatsName90: document.getElementById('player1StatsName90'),
        player2StatsName90: document.getElementById('player2StatsName90'),
        player1StatsNamePen: document.getElementById('player1StatsNamePen'),
        player2StatsNamePen: document.getElementById('player2StatsNamePen')
    };

    if (elements.totalGames) elements.totalGames.textContent = totalGames;
    if (elements.player1Wins) elements.player1Wins.textContent = player1Wins;
    if (elements.player2Wins) elements.player2Wins.textContent = player2Wins;
    if (elements.player1Wins90) elements.player1Wins90.textContent = player1Wins90;
    if (elements.player2Wins90) elements.player2Wins90.textContent = player2Wins90;
    if (elements.player1PenaltyWins) elements.player1PenaltyWins.textContent = player1PenaltyWins;
    if (elements.player2PenaltyWins) elements.player2PenaltyWins.textContent = player2PenaltyWins;
    if (elements.totalDraws) elements.totalDraws.textContent = draws;
    if (elements.goalsPerGame) elements.goalsPerGame.textContent = goalsPerGame;
    if (elements.penaltyShootouts) elements.penaltyShootouts.textContent = penaltyShootouts;
    if (elements.player1StatsName) elements.player1StatsName.textContent = player1Name;
    if (elements.player2StatsName) elements.player2StatsName.textContent = player2Name;
    if (elements.player1StatsName90) elements.player1StatsName90.textContent = player1Name;
    if (elements.player2StatsName90) elements.player2StatsName90.textContent = player2Name;
    if (elements.player1StatsNamePen) elements.player1StatsNamePen.textContent = player1Name;
    if (elements.player2StatsNamePen) elements.player2StatsNamePen.textContent = player2Name;

    // Update border colors based on win comparison
    const player1Card = document.querySelector('.player1-card');
    const player2Card = document.querySelector('.player2-card');
    const player1Card90 = document.querySelector('.player1-90min-card');
    const player2Card90 = document.querySelector('.player2-90min-card');

    if (player1Card && player2Card) {
        // Remove all existing state classes
        player1Card.classList.remove('winning', 'losing', 'tied');
        player2Card.classList.remove('winning', 'losing', 'tied');

        // Apply new classes based on win counts
        if (player1Wins > player2Wins) {
            player1Card.classList.add('winning');
            player2Card.classList.add('losing');
        } else if (player2Wins > player1Wins) {
            player2Card.classList.add('winning');
            player1Card.classList.add('losing');
        } else {
            // Tied - both get yellow borders
            player1Card.classList.add('tied');
            player2Card.classList.add('tied');
        }
    }

    // Update border colors for 90-minute wins
    if (player1Card90 && player2Card90) {
        // Remove all existing state classes
        player1Card90.classList.remove('winning', 'losing', 'tied');
        player2Card90.classList.remove('winning', 'losing', 'tied');

        // Apply new classes based on 90-minute win counts
        if (player1Wins90 > player2Wins90) {
            player1Card90.classList.add('winning');
            player2Card90.classList.add('losing');
        } else if (player2Wins90 > player1Wins90) {
            player2Card90.classList.add('winning');
            player1Card90.classList.add('losing');
        } else {
            // Tied - both get yellow borders
            player1Card90.classList.add('tied');
            player2Card90.classList.add('tied');
        }
    } else {
        console.warn('90-minute cards not found:', { player1Card90, player2Card90 });
    }

    // Update border colors for penalty wins
    const player1CardPen = document.querySelector('.player1-penalty-card');
    const player2CardPen = document.querySelector('.player2-penalty-card');

    if (player1CardPen && player2CardPen) {
        // Remove all existing state classes
        player1CardPen.classList.remove('winning', 'losing', 'tied');
        player2CardPen.classList.remove('winning', 'losing', 'tied');

        // Apply new classes based on penalty win counts
        if (player1PenaltyWins > player2PenaltyWins) {
            player1CardPen.classList.add('winning');
            player2CardPen.classList.add('losing');
        } else if (player2PenaltyWins > player1PenaltyWins) {
            player2CardPen.classList.add('winning');
            player1CardPen.classList.add('losing');
        } else {
            // Tied - both get yellow borders
            player1CardPen.classList.add('tied');
            player2CardPen.classList.add('tied');
        }
    }

    renderPlayerStatsTab(gamesData);
    renderStreakBadge(gamesData);
    renderFormStrip(gamesData);
    populateMatchupDropdowns();
}

// Descriptor for each row in the Player Stats comparison table. `direction`
// drives the green/red/amber tinting in compareStat; `format` tells the
// renderer how to stringify the raw numeric stat values.
// Only uses fields already produced by computePlayerStats — no new data.
const PLAYER_STAT_ROWS = [
    { key: 'totalGoals',              label: 'Total Goals',            direction: 'higher',  format: 'count' },
    { key: 'goalsPerGame',            label: 'Goals / Game',           direction: 'higher',  format: 'decimal' },
    { key: 'highestScore',            label: 'Highest Score',          direction: 'higher',  format: 'count', matchKey: 'highestScoreGame' },
    { key: 'median',                  label: 'Median Score',           direction: 'higher',  format: 'decimal1' },
    { key: 'scoringRate',             label: 'Scoring Rate',           direction: 'higher',  format: 'percent' },
    { key: 'multiGoalRate',           label: 'Multi-Goal Games',       direction: 'higher',  format: 'percent', hint: '(% with 2+ goals)' },
    { key: 'currentWinningStreak',    label: 'Current Winning Streak', direction: 'higher', format: 'count' },
    { key: 'currentLosingStreak',     label: 'Current Losing Streak',  direction: 'lower',  format: 'count' },
    { key: 'currentScoringStreak',    label: 'Current Scoring Streak', direction: 'higher', format: 'count' },
    { key: 'currentScorelessStreak',  label: 'Current Scoreless Streak', direction: 'lower', format: 'count' },
    { key: 'longestWinningStreak',    label: 'Longest Winning Streak', direction: 'higher', format: 'count', rangeKey: 'longestWinningRun' },
    { key: 'longestScoringStreak',    label: 'Longest Scoring Streak', direction: 'higher', format: 'count', rangeKey: 'longestScoringRun' },
    { key: 'longestScorelessStreak',  label: 'Longest Scoreless Streak', direction: 'lower', format: 'count', rangeKey: 'longestScorelessRun' },
    { key: 'recentFormLast3',         label: 'Last 3 Avg',             direction: 'higher',  format: 'decimal' },
    { key: 'recentFormLast5',         label: 'Last 5 Avg',             direction: 'higher',  format: 'decimal' },
    { key: 'stddev',                  label: 'Consistency',            direction: 'lower',   format: 'decimal', hint: '(σ, lower = steadier)' }
];

function formatStatValue(format, value) {
    const api = window.FootballPlayerStats;
    switch (format) {
        case 'count':    return String(Math.round(Number(value) || 0));
        case 'decimal':  return api.formatNumber(value, 2);
        case 'decimal1': return api.formatNumber(value, 1);
        case 'percent':  return api.formatPercent(value);
        default:         return String(value);
    }
}

function renderPlayerStatsTab(gamesData) {
    const api = window.FootballPlayerStats;
    if (!api) return;
    const tbody = document.getElementById('playerComparisonBody');
    if (!tbody) return;

    const p1Header = document.getElementById('playerComparisonP1Header');
    const p2Header = document.getElementById('playerComparisonP2Header');
    if (p1Header) p1Header.textContent = (playerIcons.player1 || '') + ' ' + player1Name;
    if (p2Header) p2Header.textContent = (playerIcons.player2 || '') + ' ' + player2Name;

    const stats1 = api.computePlayerStats(api.scoresInOrder(gamesData, 'player1Goals'));
    const stats2 = api.computePlayerStats(api.scoresInOrder(gamesData, 'player2Goals'));

    // Match-based current streaks. matchResultsInOrder applies the penalty
    // rule per game (regulation tie + penalty winner counts as the match
    // winner) so streaks reflect actual outcomes, not just regulation scores.
    const p1Results = api.matchResultsInOrder(gamesData, 'player1Goals', 'player2Goals', 1);
    const p2Results = api.matchResultsInOrder(gamesData, 'player2Goals', 'player1Goals', 2);
    Object.assign(stats1, api.computeMatchStreaks(p1Results));
    Object.assign(stats2, api.computeMatchStreaks(p2Results));

    // Longest match-based winning runs (penalty-aware) with date spans.
    const isWin = (r) => r === 'W';
    stats1.longestWinningRun = api.longestMatchRun(gamesData, 'player1Goals', 'player2Goals', 1, isWin);
    stats2.longestWinningRun = api.longestMatchRun(gamesData, 'player2Goals', 'player1Goals', 2, isWin);
    stats1.longestWinningStreak = stats1.longestWinningRun.length;
    stats2.longestWinningStreak = stats2.longestWinningRun.length;

    // Longest goal-based runs (still useful as a separate stat — independent
    // of who won the match — so they remain alongside the match-based rows).
    const isScoring = (s) => s > 0;
    const isScoreless = (s) => s === 0;
    stats1.longestScoringRun   = api.longestRun(gamesData, 'player1Goals', isScoring);
    stats1.longestScorelessRun = api.longestRun(gamesData, 'player1Goals', isScoreless);
    stats2.longestScoringRun   = api.longestRun(gamesData, 'player2Goals', isScoring);
    stats2.longestScorelessRun = api.longestRun(gamesData, 'player2Goals', isScoreless);

    // Best single game (highest score + opponent score + date) for the Highest
    // Score row. Second key is the opponent's score field from this player's
    // perspective so the displayed "me–opp" pair matches who the row is about.
    stats1.highestScoreGame = api.highestScoreGame(gamesData, 'player1Goals', 'player2Goals');
    stats2.highestScoreGame = api.highestScoreGame(gamesData, 'player2Goals', 'player1Goals');

    tbody.replaceChildren();
    for (const row of PLAYER_STAT_ROWS) {
        tbody.appendChild(buildComparisonRow(row, stats1, stats2));
    }
}

function buildComparisonRow(rowDef, stats1, stats2) {
    const api = window.FootballPlayerStats;
    const tr = document.createElement('tr');
    tr.className = 'pc-row';

    const statCell = document.createElement('td');
    statCell.className = 'pc-cell-stat';
    const label = document.createElement('span');
    label.className = 'pc-stat-label';
    label.textContent = rowDef.label;
    statCell.appendChild(label);
    if (rowDef.hint) {
        // Inline span so the hint flows on the same line as the label,
        // keeping every body row at the same height. Falls back to wrapping
        // gracefully on very narrow screens.
        const hint = document.createElement('span');
        hint.className = 'pc-stat-hint';
        hint.textContent = rowDef.hint;
        statCell.appendChild(hint);
    }
    tr.appendChild(statCell);

    const rawP1 = stats1[rowDef.key];
    const rawP2 = stats2[rowDef.key];
    const cmp = api.compareStat(rowDef.direction, rawP1, rawP2);

    // Neutral and tie both render amber per task spec; only clear win/loss
    // earns green/red.
    const p1Class = cmp.winner === 'p1' ? 'pc-cell-winning'
        : cmp.winner === 'p2' ? 'pc-cell-losing'
        : 'pc-cell-tied';
    const p2Class = cmp.winner === 'p2' ? 'pc-cell-winning'
        : cmp.winner === 'p1' ? 'pc-cell-losing'
        : 'pc-cell-tied';

    // A row can optionally carry a parenthesised detail string next to the
    // value: either a date range (longest-streak rows) or a match score
    // (highest-score row). Both paths return null on missing data so the
    // display falls back to the bare value.
    let detailP1 = null;
    let detailP2 = null;
    if (rowDef.rangeKey) {
        detailP1 = api.formatRangeText(stats1[rowDef.rangeKey]);
        detailP2 = api.formatRangeText(stats2[rowDef.rangeKey]);
    } else if (rowDef.matchKey) {
        detailP1 = api.formatMatchText(stats1[rowDef.matchKey]);
        detailP2 = api.formatMatchText(stats2[rowDef.matchKey]);
    }
    tr.appendChild(buildValueCell(formatStatValue(rowDef.format, rawP1), p1Class, detailP1));
    tr.appendChild(buildValueCell(formatStatValue(rowDef.format, rawP2), p2Class, detailP2));
    return tr;
}

function buildValueCell(mainText, className, rangeText) {
    const td = document.createElement('td');
    td.className = 'pc-cell-value ' + className;

    const mainSpan = document.createElement('span');
    mainSpan.className = 'pc-value-main';
    mainSpan.textContent = mainText;
    td.appendChild(mainSpan);

    if (rangeText) {
        const rangeSpan = document.createElement('span');
        rangeSpan.className = 'pc-value-range';
        rangeSpan.textContent = rangeText;
        td.appendChild(rangeSpan);
    }
    return td;
}

// Valid stats-tab IDs that may appear in the URL hash. Anything else
// (random fragment, stale link) falls back to the default tab.
const FOOTBALL_STATS_TABS = new Set(['h2h', 'general', 'player']);

// Drive the active tab from the URL hash. Called on initial load and
// whenever the user hits browser back/forward between tabs.
function syncStatsTabFromHash() {
    const raw = (window.location.hash || '').replace(/^#/, '').trim();
    if (!FOOTBALL_STATS_TABS.has(raw)) return;
    switchStatsTab(raw, { fromHash: true });
}

// Switch between stats tabs. The {fromHash} flag suppresses the
// history.replaceState write when we're already responding to a
// hashchange — otherwise we'd briefly re-stamp the same hash, which
// is harmless but pointless.
function switchStatsTab(tabName, { fromHash = false } = {}) {
    // Which stats tab people actually read. trackView dedupes, so the
    // boot-time call and the hash sync do not double-report the same tab.
    track('trackView', tabName);

    // Remove active class from all tabs and contents
    document.querySelectorAll('.stats-tab').forEach(tab => {
        tab.classList.remove('active');
        tab.setAttribute('aria-selected', 'false');
    });
    document.querySelectorAll('.stats-tab-content').forEach(content => {
        content.classList.remove('active');
        content.style.display = 'none';
    });

    // Add active class to selected tab and content
    const activeTab = Array.from(document.querySelectorAll('.stats-tab')).find(tab =>
        tab.getAttribute('onclick').includes(tabName)
    );
    const activeContent = document.getElementById(`${tabName}-stats`);

    if (activeTab) {
        activeTab.classList.add('active');
        activeTab.setAttribute('aria-selected', 'true');
    }
    if (activeContent) {
        activeContent.classList.add('active');
        activeContent.style.display = 'block';
    }

    // Mirror the active tab into the URL hash so reload + deep-link
    // preserve which sub-view the user was on. replaceState (no
    // hashchange firing, no back-stack growth) matches the convention
    // mario-kart and gym-tracker use.
    if (!fromHash && FOOTBALL_STATS_TABS.has(tabName)
            && typeof history !== 'undefined'
            && typeof history.replaceState === 'function') {
        try { history.replaceState(null, '', '#' + tabName); }
        catch (_) { /* sandboxed origins can throw; harmless */ }
    }
}

// ── Feature 1: Streak badge ────────────────────────────────────────────────

function renderStreakBadge(gamesData) {
    const badge = document.getElementById('streakBadge');
    const text = document.getElementById('streakText');
    if (!badge || !text) return;

    const api = window.FootballPlayerStats;
    if (!api) return;

    const p1Results = api.matchResultsInOrder(gamesData, 'player1Goals', 'player2Goals', 1);
    const p2Results = api.matchResultsInOrder(gamesData, 'player2Goals', 'player1Goals', 2);
    const s1 = api.computeMatchStreaks(p1Results);
    const s2 = api.computeMatchStreaks(p2Results);

    badge.className = 'streak-badge';

    if (s1.currentWinningStreak > 0) {
        const n = s1.currentWinningStreak;
        text.textContent = `${player1Name} – ${n} match winning streak`;
        badge.classList.add('streak-win');
    } else if (s2.currentWinningStreak > 0) {
        const n = s2.currentWinningStreak;
        text.textContent = `${player2Name} – ${n} match winning streak`;
        badge.classList.add('streak-win');
    } else if (s1.currentLosingStreak > 0) {
        const n = s1.currentLosingStreak;
        text.textContent = `${player1Name} – ${n} match losing streak`;
        badge.classList.add('streak-lose');
    } else if (s2.currentLosingStreak > 0) {
        const n = s2.currentLosingStreak;
        text.textContent = `${player2Name} – ${n} match losing streak`;
        badge.classList.add('streak-lose');
    } else {
        text.textContent = 'No current streak';
        badge.classList.add('streak-none');
    }
}

// ── Feature 2: Recent form strip ──────────────────────────────────────────

function renderFormStrip(gamesData) {
    const section = document.getElementById('formStripSection');
    if (!section) return;

    if (gamesData.length === 0) {
        section.style.display = 'none';
        return;
    }

    section.style.display = 'flex';

    const api = window.FootballPlayerStats;
    if (!api) return;

    function buildDots(results) {
        const last5 = results.slice(-5);
        const container = document.createDocumentFragment();
        for (const r of last5) {
            const dot = document.createElement('span');
            dot.className = 'form-dot form-dot-' + (r === 'W' ? 'w' : r === 'L' ? 'l' : 'd');
            dot.textContent = r === null ? '?' : r;
            dot.title = r === 'W' ? 'Win' : r === 'L' ? 'Loss' : r === 'D' ? 'Draw' : 'Unknown';
            container.appendChild(dot);
        }
        return container;
    }

    const p1Results = api.matchResultsInOrder(gamesData, 'player1Goals', 'player2Goals', 1);
    const p2Results = api.matchResultsInOrder(gamesData, 'player2Goals', 'player1Goals', 2);

    const dots1 = document.getElementById('formStrip1Dots');
    const dots2 = document.getElementById('formStrip2Dots');
    const name1 = document.getElementById('formStrip1Name');
    const name2 = document.getElementById('formStrip2Name');

    if (name1) name1.textContent = player1Name;
    if (name2) name2.textContent = player2Name;
    if (dots1) { dots1.innerHTML = ''; dots1.appendChild(buildDots(p1Results)); }
    if (dots2) { dots2.innerHTML = ''; dots2.appendChild(buildDots(p2Results)); }
}

// ── Feature 4: Team matchup lookup ────────────────────────────────────────

function populateMatchupDropdowns() {
    const sel1 = document.getElementById('matchupTeam1');
    const sel2 = document.getElementById('matchupTeam2');
    const lbl1 = document.getElementById('matchupP1Label');
    const lbl2 = document.getElementById('matchupP2Label');
    if (!sel1 || !sel2) return;

    if (lbl1) lbl1.textContent = player1Name + "'s Team";
    if (lbl2) lbl2.textContent = player2Name + "'s Team";

    const allGames = window.games || [];
    const teams1 = [...new Set(allGames.map(g => g.player1Team).filter(Boolean))].sort();
    const teams2 = [...new Set(allGames.map(g => g.player2Team).filter(Boolean))].sort();

    function rebuild(sel, teams) {
        const current = sel.value;
        sel.innerHTML = '<option value="">Any</option>';
        for (const t of teams) {
            const opt = document.createElement('option');
            opt.value = t;
            opt.textContent = t;
            if (t === current) opt.selected = true;
            sel.appendChild(opt);
        }
    }

    rebuild(sel1, teams1);
    rebuild(sel2, teams2);
    updateMatchupResult();
}

function updateMatchupResult() {
    const sel1 = document.getElementById('matchupTeam1');
    const sel2 = document.getElementById('matchupTeam2');
    const result = document.getElementById('matchupResult');
    const grid = document.getElementById('matchupResultGrid');
    if (!sel1 || !sel2 || !result || !grid) return;

    const t1 = sel1.value;
    const t2 = sel2.value;

    if (!t1 && !t2) {
        result.style.display = 'none';
        return;
    }

    const allGames = window.games || [];
    const filtered = allGames.filter(g => {
        const match1 = !t1 || g.player1Team === t1;
        const match2 = !t2 || g.player2Team === t2;
        return match1 && match2;
    });

    let p1Wins = 0, p2Wins = 0, draws = 0;
    for (const g of filtered) {
        // Same missing-score guard as updateStatisticsWithData: a raw
        // `player1Goals > player2Goals` compare treats an ungradeable row
        // (undefined/null score) as a draw instead of skipping it, because
        // `3 > undefined` and `undefined > 3` are both false.
        const outcome = window.FootballPlayerStats.matchResult(g.player1Goals, g.player2Goals, g.penaltyWinner, 1);
        if (outcome === null) continue;
        if (outcome === 'W') p1Wins++;
        else if (outcome === 'L') p2Wins++;
        else draws++;
    }

    if (filtered.length === 0) {
        grid.innerHTML = '<span class="matchup-no-data">No games found for this matchup</span>';
    } else {
        grid.innerHTML = `
            <div class="matchup-stat"><span class="matchup-stat-label">${escapeHtml(player1Name)}</span><span class="matchup-stat-value">${p1Wins}</span></div>
            <div class="matchup-stat matchup-stat-draw"><span class="matchup-stat-label">Draws</span><span class="matchup-stat-value">${draws}</span></div>
            <div class="matchup-stat"><span class="matchup-stat-label">${escapeHtml(player2Name)}</span><span class="matchup-stat-value">${p2Wins}</span></div>
            <div class="matchup-games-played">from ${filtered.length} game${filtered.length !== 1 ? 's' : ''}</div>
        `;
    }

    result.style.display = 'block';
}

// ── Feature 5: Session summary ────────────────────────────────────────────

function buildSessionSummaryText(gamesData) {
    const p1 = player1Name;
    const p2 = player2Name;

    if (gamesData.length === 0) {
        return `${p1} vs ${p2}: No games recorded.`;
    }

    const lines = [];
    let totalGoals = 0;
    let p1Wins = 0, p2Wins = 0, draws = 0;

    // Chronological, like the history table and every stat; storage order
    // is arbitrary after imports and undo restores.
    const ordered = window.FootballMatchLogic.sortGames(gamesData, 'date', 'asc');
    for (const g of ordered) {
        // Same missing-score guard as updateStatisticsWithData: an
        // ungradeable row (undefined/null score, e.g. a legacy row from an
        // older device) is skipped instead of letting `player1Goals >
        // player2Goals` silently misattribute the win and NaN-poison the
        // running goal total.
        const s1 = window.FootballPlayerStats.toScore(g.player1Goals);
        const s2 = window.FootballPlayerStats.toScore(g.player2Goals);
        if (s1 === null || s2 === null) continue;
        totalGoals += s1 + s2;
        const scoreStr = `${g.player1Goals}–${g.player2Goals}`;
        let suffix = '';
        const outcome = window.FootballPlayerStats.matchResult(s1, s2, g.penaltyWinner, 1);
        if (s1 === s2) {
            if (outcome === 'W') { p1Wins++; suffix = ` (${p1} wins pens)`; }
            else if (outcome === 'L') { p2Wins++; suffix = ` (${p2} wins pens)`; }
            else { draws++; suffix = ' (draw)'; }
        } else if (outcome === 'W') {
            p1Wins++;
        } else {
            p2Wins++;
        }
        const dateStr = g.dateTime ? new Date(g.dateTime).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '';
        const noteStr = g.note ? `, ${g.note}` : '';
        lines.push(`${scoreStr}${suffix} (${dateStr})${noteStr}`);
    }

    let winner = '';
    if (p1Wins > p2Wins) winner = `Winner of the session: ${p1}`;
    else if (p2Wins > p1Wins) winner = `Winner of the session: ${p2}`;
    else winner = 'Session result: level';

    const header = `${p1} vs ${p2}`;
    const record = `${p1}: ${p1Wins}W  ${p2}: ${p2Wins}W  Draws: ${draws}`;
    const goals = `Total goals: ${totalGoals}`;

    return [header, record, goals, winner, '', ...lines].join('\n');
}

function showSessionSummary() {
    const filteredGames = window.getFilteredGames ? window.getFilteredGames() : (window.games || []);

    const summaryText = buildSessionSummaryText(filteredGames);

    const content = `
        <div class="session-summary-text" id="sessionSummaryText">${escapeHtml(summaryText).replace(/\n/g, '<br>')}</div>
    `;

    const modal = createModal({
        icon: '📋',
        title: 'Session Summary',
        content,
        buttons: [
            {
                id: 'copy-summary-btn',
                text: 'Copy',
                type: 0,
                onClick: () => {
                    navigator.clipboard.writeText(summaryText).then(() => {
                        showToast('Summary copied!', 'success');
                    });
                    return false;
                },
                closeOnClick: false
            },
            {
                id: 'close-summary-btn',
                text: 'Close',
                type: 1,
                onClick: () => {}
            }
        ]
    });
}

// Export player names, teams data and functions to global scope
window.player1Name = player1Name;
window.player2Name = player2Name;
window.playerIcons = playerIcons;
window.TEAMS_DATA = TEAMS_DATA;
window.getCurrentPlayerNames = function() {
    return { player1: player1Name, player2: player2Name };
};

// Export functions to global scope
window.switchStatsTab = switchStatsTab;
window.editGame = editGame;
window.deleteGame = deleteGame;
window.confirmClearData = confirmClearData;
window.exportData = exportData;
window.importData = importData;
window.migrateGameDates = migrateGameDates;
window.migratePenaltyWinners = migratePenaltyWinners;
window.sortGames = sortGames;
window.openIconSelector = openIconSelector;
window.closeIconSelector = closeIconSelector;
window.showIconCategory = showIconCategory;
window.selectIcon = selectIcon;
window.updateUIWithFilteredData = updateUIWithFilteredData;
window.renderGamesTableWithData = renderGamesTableWithData;
window.updateStatisticsWithData = updateStatisticsWithData;
window.updatePlayerName = updatePlayerName;
window.loadPlayers = loadPlayers;
window.savePlayers = savePlayers;
window.loadPlayerIcons = loadPlayerIcons;
window.savePlayerIcons = savePlayerIcons;
window.checkEditModalForDraw = checkEditModalForDraw;
window.updateEditModalTeamOptions = updateEditModalTeamOptions;
window.updateEditModalTeamOptionsHandler = updateEditModalTeamOptionsHandler;
window.updateMatchupResult = updateMatchupResult;
window.showSessionSummary = showSessionSummary;

// Duplicate definitions of loadPlayers / savePlayers / loadPlayerIcons /
// savePlayerIcons / updatePlayerName / openIconSelector / closeIconSelector /
// showIconCategory / selectIcon / initializeIconGrids used to live below
// this point. JS function-declaration hoisting let them silently override
// the original definitions earlier in the file. The shadowing loadPlayers
// in particular dropped the input-field refresh, so when the live-sync
// listener called loadPlayers() and then updateUI(), updatePlayerNames()
// read the still-stale `<input id="player1Name">` value and savePlayers()
// wrote it back to localStorage — overwriting the just-arrived remote
// change and creating a flicker loop in cross-browser sync.

// Initialize the application
function initializeApp() {
    // Load players first
    loadPlayers();
    
    // Load games (parse guarded + legacy heal live in loadGames)
    loadGames();
    
    // Load player icons
    loadPlayerIcons();
    
    // Initialize icon grids
    setTimeout(() => {
        if (window.GlobalIcons) {
            initializeIconGrids();
        }
    }, 100);
    
    // Update UI
    updateUI();
    
    // Update global exports
    window.player1Name = player1Name;
    window.player2Name = player2Name;

    // Stats-tab routing. The default tab markup already has h2h active,
    // so we only switch if the hash names a different valid tab.
    syncStatsTabFromHash();
    window.addEventListener('hashchange', syncStatsTabFromHash);
}

// Run initialization when DOM is loaded
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeApp);
} else {
    initializeApp();
}
